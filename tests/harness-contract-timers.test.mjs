import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

test("the Harness contract releases its readiness and shutdown deadlines", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "desk-contract-timers-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, "scripts");
  const bin = join(root, "node_modules", "@deepseek-ai", "dsh", "lib");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const script = join(scripts, "test-harness-contract.mjs");
  copyFileSync(new URL("../scripts/test-harness-contract.mjs", import.meta.url), script);
  writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { "@deepseek-ai/dsh": "1.2.3" } }));
  writeFileSync(join(bin, "bin.js"), `
    if (process.argv.includes("--version") && process.env.FIXTURE_MODE === "slow-version") {
      process.on("SIGTERM", () => {});
      setTimeout(() => console.log("1.2.3"), 5000);
    } else if (process.argv.includes("--version")) console.log("1.2.3");
    else if (process.env.FIXTURE_MODE === "early-exit") process.exit(7);
    else {
      if (["ready", "slow-version"].includes(process.env.FIXTURE_MODE)) console.log("dsh web: http://127.0.0.1:1234/?token=fixture");
      setInterval(() => {}, 10000);
    }
  `);
  const preload = join(root, "preload.mjs");
  writeFileSync(preload, `
    globalThis.fetch = async () => ({ status: 200 });
    const active = new Map();
    const start = globalThis.setTimeout;
    const stop = globalThis.clearTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => {
      const handle = start(() => { active.delete(handle); fn(...args); }, ms);
      if (ms === Number(process.env.DSH_CONTRACT_TIMEOUT_MS) || ms === 3000) {
        active.set(handle, ms);
        // Report orphaned timers immediately instead of waiting for them to expire.
        handle.unref();
      }
      return handle;
    };
    globalThis.clearTimeout = (handle) => { active.delete(handle); return stop(handle); };
    process.once("exit", () => console.log("pending-deadlines=" + JSON.stringify([...active.values()])));
  `);

  for (const mode of ["ready", "early-exit", "never-ready", "slow-version", "zero-budget"]) {
    await t.test(mode, () => {
      const timeout = { "zero-budget": "0", "never-ready": "1500", "slow-version": "1500" }[mode] ?? "45000";
      const probe = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, script], {
        cwd: root, encoding: "utf8", timeout: 15000,
        env: { ...process.env, FIXTURE_MODE: mode, DSH_CONTRACT_TIMEOUT_MS: timeout },
      });
      assert.ifError(probe.error);
      assert.equal(probe.status, mode === "ready" ? 0 : 1, probe.stderr);
      if (mode === "ready") assert.match(probe.stdout, /"status":\s*"compatible"/);
      if (mode === "early-exit") assert.match(probe.stderr, /runtime exited before ready \(7\)/);
      if (mode === "never-ready") assert.match(probe.stderr, /runtime did not become ready in 1500ms/);
      if (mode === "slow-version") assert.match(probe.stderr, /--version did not finish in 1500ms/);
      if (mode === "zero-budget") assert.match(probe.stderr, /DSH_CONTRACT_TIMEOUT_MS must be an integer/);
      assert.match(probe.stdout, /^pending-deadlines=\[\]$/m, mode + ": " + probe.stdout);
    });
  }
});
