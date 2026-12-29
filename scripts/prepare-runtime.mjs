import {
  cpSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDir, "..");
const runtimeRoot = resolve(projectRoot, "resources", "runtime");
const expectedSuffix = ["resources", "runtime"].join(sep);

if (!runtimeRoot.endsWith(expectedSuffix) || runtimeRoot === projectRoot) {
  throw new Error(`Unsafe runtime output path: ${runtimeRoot}`);
}

const nodeVersion = process.versions.node;
if (Number(nodeVersion.split(".")[0]) !== 24) {
  throw new Error(`Release runtime must be prepared with Node 24, got ${nodeVersion}`);
}

const platformKey = `${process.platform}-${process.arch}`;
const stagingRoot = mkdtempSync(join(tmpdir(), `dsh-desk-runtime-${platformKey}-`));
const nodeBinDir = dirname(process.execPath);
const env = {
  ...process.env,
  PATH: `${nodeBinDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
};

function makeSymlinksPortable(root, sourceRoot, destinationRoot) {
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      makeSymlinksPortable(path, sourceRoot, destinationRoot);
      continue;
    }
    if (!stat.isSymbolicLink()) {
      continue;
    }

    const target = readlinkSync(path);
    if (!isAbsolute(target)) {
      continue;
    }

    const canonicalTarget = realpathSync(path);
    const sourceRelative = relative(sourceRoot, canonicalTarget);
    if (sourceRelative.startsWith("..") || isAbsolute(sourceRelative)) {
      throw new Error(`Runtime symlink escapes deployed modules: ${path} -> ${target}`);
    }

    const portableTarget = relative(dirname(path), join(destinationRoot, sourceRelative));
    rmSync(path);
    symlinkSync(portableTarget, path);
  }
}

function pruneIncompatibleNativeVariants(modulesRoot) {
  if (process.platform !== "linux" || process.arch !== "x64") return [];

  const pruned = [];
  for (const [packageName, glibcPath, muslPath] of [
    ["@koromix/koffi-linux-x64", "linux_x64/koffi.node", "musl_x64"],
    ["@deepseek-ai/node-addon-system-linux-x64", "bin/glibc/system.node", "bin/musl"],
  ]) {
    const packageRoot = join(modulesRoot, packageName);
    if (!existsSync(packageRoot)) continue;
    const glibcBinary = join(packageRoot, glibcPath);
    if (!existsSync(glibcBinary)) {
      throw new Error(`glibc binary missing from Linux runtime: ${glibcBinary}`);
    }
    const muslVariant = join(packageRoot, muslPath);
    if (!existsSync(muslVariant)) continue;
    rmSync(muslVariant, { recursive: true, force: true });
    pruned.push(relative(modulesRoot, muslVariant).split(sep).join("/"));
  }
  return pruned;
}

function runPnpm(args, options) {
  const pnpmCli = process.env.npm_execpath;
  if (!pnpmCli || !existsSync(pnpmCli)) {
    throw new Error(
      "prepare:runtime must be started through pnpm so npm_execpath points to the pnpm CLI",
    );
  }

  // pnpm 12's npm_execpath is a native binary. Feeding it to Node parses Mach-O/PE as JS.
  const jsCli = /\.(cjs|js|mjs)$/i.test(pnpmCli);
  return spawnSync(jsCli ? process.execPath : pnpmCli, jsCli ? [pnpmCli, ...args] : args, options);
}

let preparedRoot;
try {
  const deploy = runPnpm(
    [
      "--config.node-linker=hoisted",
      "--filter",
      "dsh-desk",
      "deploy",
      "--prod",
      stagingRoot,
    ],
    { cwd: projectRoot, env, stdio: "inherit" },
  );
  if (deploy.error) {
    throw new Error(`pnpm deploy could not start: ${deploy.error.message}`);
  }
  if (deploy.status !== 0) {
    throw new Error(`pnpm deploy failed with status ${deploy.status}`);
  }

  const deployedModules = join(stagingRoot, "node_modules");
  const harnessEntry = join(deployedModules, "@deepseek-ai", "dsh", "lib", "bin.js");
  if (!existsSync(harnessEntry)) {
    throw new Error(`Harness entry missing after deploy: ${harnessEntry}`);
  }

  // Build and validate the complete candidate beside the output, on the same
  // filesystem. A failed preparation must not erase the last usable bundle.
  mkdirSync(dirname(runtimeRoot), { recursive: true });
  preparedRoot = mkdtempSync(join(dirname(runtimeRoot), ".runtime-prepare-"));
  const bundledModules = join(preparedRoot, "node_modules");
  cpSync(deployedModules, bundledModules, {
    recursive: true,
  });
  makeSymlinksPortable(bundledModules, realpathSync(deployedModules), bundledModules);
  const prunedNativeVariants = pruneIncompatibleNativeVariants(bundledModules);

  const bundledNode = process.platform === "win32"
    ? join(preparedRoot, "node", "node.exe")
    : join(preparedRoot, "node", "bin", "node");
  mkdirSync(dirname(bundledNode), { recursive: true });
  cpSync(process.execPath, bundledNode);

  const nodeLicense = resolve(nodeBinDir, "..", "LICENSE");
  if (existsSync(nodeLicense)) {
    cpSync(nodeLicense, join(preparedRoot, "node", "LICENSE"));
  }

  const toolsBin = join(preparedRoot, "tools", "bin");
  mkdirSync(toolsBin, { recursive: true });
  if (process.platform === "win32") {
    writeFileSync(
      join(toolsBin, "pnpm.cmd"),
      '@echo off\r\n"%~dp0\\..\\..\\node\\node.exe" "%~dp0\\..\\..\\node_modules\\pnpm\\bin\\pnpm.mjs" %*\r\n',
    );
  } else {
    const pnpmLauncher = join(toolsBin, "pnpm");
    writeFileSync(
      pnpmLauncher,
      '#!/bin/sh\nSCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$SCRIPT_DIR/../../node/bin/node" "$SCRIPT_DIR/../../node_modules/pnpm/bin/pnpm.mjs" "$@"\n',
    );
    chmodSync(pnpmLauncher, 0o755);
  }

  const packageJson = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
  const pnpmEntry = join(bundledModules, "pnpm", "bin", "pnpm.mjs");
  if (!existsSync(pnpmEntry)) {
    throw new Error(`Bundled pnpm entry missing: ${pnpmEntry}`);
  }
  const pnpmCheck = spawnSync(bundledNode, [pnpmEntry, "--version"], {
    env: { ...env, COREPACK_ENABLE_NETWORK: "0" },
    encoding: "utf8",
  });
  if (pnpmCheck.error) {
    throw new Error(`Bundled pnpm could not start: ${pnpmCheck.error.message}`);
  }
  if (pnpmCheck.status !== 0) {
    throw new Error(
      `Bundled pnpm is not usable offline: ${(pnpmCheck.stderr || pnpmCheck.stdout).trim()}`,
    );
  }
  const bundledPnpmVersion = pnpmCheck.stdout.trim();
  if (bundledPnpmVersion !== packageJson.dependencies.pnpm) {
    throw new Error(
      `Bundled pnpm reported ${bundledPnpmVersion}, package.json pins ${packageJson.dependencies.pnpm}`,
    );
  }

  // Verify the staged executable before replacing the previous usable bundle.
  const harnessPin = packageJson.dependencies["@deepseek-ai/dsh"];
  const harnessCheck = spawnSync(bundledNode, [join(bundledModules, "@deepseek-ai", "dsh", "lib", "bin.js"), "--version"], {
    cwd: preparedRoot,
    env: { ...env, DSH_HOME: join(stagingRoot, ".version-check-home"), COREPACK_ENABLE_NETWORK: "0", NO_COLOR: "1" },
    encoding: "utf8",
    timeout: 30_000,
  });
  if (harnessCheck.error) throw new Error(`Bundled Harness version check failed: ${harnessCheck.error.message}`);
  if (harnessCheck.status !== 0) throw new Error(`Bundled Harness version check exited ${harnessCheck.status}`);
  const bundledHarnessVersion = harnessCheck.stdout.trim();
  if (bundledHarnessVersion !== harnessPin) {
    throw new Error(`Bundled Harness reported ${bundledHarnessVersion}, package.json pins ${harnessPin}`);
  }

  writeFileSync(
    join(preparedRoot, "runtime-manifest.json"),
    `${JSON.stringify({
      schema: 1,
      platform: platformKey,
      node: nodeVersion,
      harness: bundledHarnessVersion,
      prunedNativeVariants,
    }, null, 2)}\n`,
  );

  // All deterministic bundle checks passed. Only replace the generated
  // entries, keeping .gitkeep and unrelated files. I/O failures during this
  // promotion still fail the build and are not claimed to be atomic.
  mkdirSync(runtimeRoot, { recursive: true });
  for (const name of ["node_modules", "node", "tools", "runtime-manifest.json"]) {
    const target = join(runtimeRoot, name);
    rmSync(target, { recursive: true, force: true });
    renameSync(join(preparedRoot, name), target);
  }
  console.log(`Prepared ${platformKey} runtime at ${runtimeRoot}`);
} finally {
  if (preparedRoot) rmSync(preparedRoot, { recursive: true, force: true });
  rmSync(stagingRoot, { recursive: true, force: true });
}
