import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const projectRoot = resolve(import.meta.dirname, "..");
const runtimeRootIndex = process.argv.indexOf("--runtime-root");
const runtimeRoot = runtimeRootIndex === -1
  ? null
  : resolve(projectRoot, process.argv[runtimeRootIndex + 1] ?? "");

const packageJson = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
const expectedVersion = packageJson.dependencies["@deepseek-ai/dsh"];
const node = runtimeRoot
  ? join(runtimeRoot, "node", process.platform === "win32" ? "node.exe" : "bin/node")
  : process.execPath;
const entry = runtimeRoot
  ? join(runtimeRoot, "node_modules/@deepseek-ai/dsh/lib/bin.js")
  : join(projectRoot, "node_modules/@deepseek-ai/dsh/lib/bin.js");
const toolBin = runtimeRoot
  ? join(runtimeRoot, "tools/bin")
  : join(projectRoot, "node_modules/.bin");
const timeoutMs = Number(process.env.DSH_CONTRACT_TIMEOUT_MS ?? 45_000);
if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
  fail("DSH_CONTRACT_TIMEOUT_MS must be an integer from 1 to 2147483647");
}
const home = mkdtempSync(join(tmpdir(), "dsh-desk-contract-"));

function fail(message) {
  throw new Error(`Harness contract failed: ${message}`);
}

function isHealthyHarnessStatus(status) {
  return status >= 200 && status < 400;
}

function parseReadyUrl(line) {
  if (!line.startsWith("dsh web: ")) return null;
  const value = line.slice("dsh web: ".length).split(/\s+/, 1)[0];
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) {
    fail(`runtime escaped strict loopback policy: ${value}`);
  }
  if (!url.searchParams.get("token")) {
    fail("runtime ready URL is missing the launch token");
  }
  return url;
}

function verifyVersion() {
  const result = spawnSync(node, [entry, "--version"], {
    cwd: projectRoot,
    encoding: "utf8",
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    env: {
      ...process.env,
      DSH_HOME: home,
      PATH: `${toolBin}${delimiter}${process.env.PATH ?? ""}`,
      NO_COLOR: "1",
    },
  });
  if (result.error?.code === "ETIMEDOUT") fail(`--version did not finish in ${timeoutMs}ms`);
  if (result.error) fail(result.error.message);
  if (result.status !== 0) fail(`--version exited ${result.status}: ${result.stderr}`);
  const actualVersion = result.stdout.trim();
  if (actualVersion !== expectedVersion) {
    fail(`package.json pins ${expectedVersion}, executable reports ${actualVersion}`);
  }
}

function verifyPackagedNativeVariants() {
  if (!runtimeRoot) return;
  const manifest = JSON.parse(readFileSync(join(runtimeRoot, "runtime-manifest.json"), "utf8"));
  if (process.platform !== "linux" || process.arch !== "x64") return;

  for (const [packageName, glibcPath, muslPath] of [
    ["@koromix/koffi-linux-x64", "linux_x64/koffi.node", "musl_x64"],
    ["@deepseek-ai/node-addon-system-linux-x64", "bin/glibc/system.node", "bin/musl"],
  ]) {
    const packageRoot = join(runtimeRoot, "node_modules", packageName);
    if (!existsSync(packageRoot)) continue;
    const muslVariant = `${packageName}/${muslPath}`;
    if (!manifest.prunedNativeVariants?.includes(muslVariant)) {
      fail(`runtime manifest does not record pruned native variant ${muslVariant}`);
    }
    if (existsSync(join(packageRoot, muslPath))) {
      fail(`glibc runtime still contains incompatible variant ${muslVariant}`);
    }
    if (!existsSync(join(packageRoot, glibcPath))) {
      fail(`glibc runtime is missing ${packageName}/${glibcPath}`);
    }
  }
}

async function stopProcess(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-child.pid, "SIGINT");
  } catch {
    child.kill("SIGINT");
  }
  let shutdownTimer;
  try {
    await Promise.race([
      new Promise((resolveExit) => child.once("exit", resolveExit)),
      new Promise((resolveDelay) => { shutdownTimer = setTimeout(resolveDelay, 3_000); }),
    ]);
  } finally {
    clearTimeout(shutdownTimer);
  }
  if (child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

async function waitForHealthyUrl(child) {
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-12_000);
  });

  const readyUrl = new Promise((resolveUrl, rejectUrl) => {
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      try {
        const url = parseReadyUrl(line);
        if (url) resolveUrl(url);
      } catch (error) {
        rejectUrl(error);
      }
    });
    child.once("error", rejectUrl);
    child.once("exit", (code, signal) => {
      rejectUrl(new Error(`runtime exited before ready (${code ?? signal})\n${stderr}`));
    });
  });

  let startupTimer;
  const timeout = new Promise((_, rejectTimeout) => {
    startupTimer = setTimeout(() => rejectTimeout(new Error(`runtime did not become ready in ${timeoutMs}ms\n${stderr}`)), timeoutMs);
  });
  const url = await Promise.race([readyUrl, timeout]).finally(() => clearTimeout(startupTimer));

  const deadline = Date.now() + 10_000;
  let lastError = "no response";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(1_500),
      });
      if (isHealthyHarnessStatus(response.status)) return url;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = String(error);
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
  }
  fail(`runtime reported ready but health check failed: ${lastError}`);
}

let child;
try {
  verifyPackagedNativeVariants();
  verifyVersion();
  child = spawn(node, [entry, "web", "--host", "127.0.0.1", "--port", "0", "--no-open"], {
    cwd: projectRoot,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      DSH_HOME: home,
      PATH: `${toolBin}${delimiter}${process.env.PATH ?? ""}`,
      NO_COLOR: "1",
    },
  });
  const url = await waitForHealthyUrl(child);
  console.log(JSON.stringify({
    status: "compatible",
    harness: expectedVersion,
    carrier: runtimeRoot ? "packaged-runtime" : "development",
    origin: url.origin,
  }));
} finally {
  if (child) await stopProcess(child);
  rmSync(home, { recursive: true, force: true });
}
