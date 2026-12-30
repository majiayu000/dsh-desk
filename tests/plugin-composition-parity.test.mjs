import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, join, sep } from "node:path";
import test from "node:test";

test("plugin parity compares the composed Web profile after each mutation", async (t) => {
  let drift, root;
  const phases = new Map();
  const originalRead = fs.readFileSync;
  // The CLI still runs its real comparisons. No Harness, temp files, or network.
  t.mock.method(fs, "mkdtempSync", (prefix) => (root = prefix + "synthetic"));
  t.mock.method(fs, "rmSync", () => {});
  t.mock.method(fs, "readFileSync", (file, ...options) => {
    if (!root || typeof file !== "string" || !file.startsWith(root + sep)) return originalRead(file, ...options);
    if (basename(file) === "package.json") return '{"dependencies":{}}';
    if (basename(file) === "pnpm-lock.yaml") return "importers:\n  .: {}\n";
    throw new Error(`unexpected fixture file: ${file}`);
  });
  t.mock.method(childProcess, "spawnSync", (_node, [, ...args], { env }) => {
    const runtime = basename(env.DSH_HOME);
    let stdout = "";
    if (args.at(-1) === "--dump-config") {
      const phase = phases.get(runtime);
      stdout = runtime === "desktop" && drift === phase ? "unexpected composition" : "expected composition";
    } else if (["add", "update", "remove"].includes(args[3])) {
      phases.set(runtime, args[3]);
    } else if (args[3] === "why") {
      stdout = join(env.DSH_HOME, "profiles", "web");
    } else {
      throw new Error(`unexpected arguments: ${args}`);
    }
    return { status: 0, stdout, stderr: "" };
  });
  t.mock.method(console, "log", () => {});
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });

  for (const stage of ["add", "update", "remove", "none"]) {
    await t.test(stage, async () => {
      drift = stage;
      phases.clear();
      const run = import(`../scripts/test-plugin-parity.mjs?fixture=${stage}`);
      if (stage === "none") {
        await run;
      } else {
        await assert.rejects(run, (error) => {
          assert.match(error.message, new RegExp(`composed config after ${stage} differs`));
          assert.doesNotMatch(error.message, /unexpected composition/);
          return true;
        });
      }
    });
  }
});
