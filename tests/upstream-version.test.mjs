import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("compatibility checker reports only exact manifest and registry versions", async (t) => {
  const manifestPath = fileURLToPath(new URL("../package.json", import.meta.url));
  const read = fs.readFileSync;
  let pinned, latest, requests;
  const reports = [];
  const writes = [];
  t.mock.method(fs, "readFileSync", (path, ...args) => path === manifestPath
    ? JSON.stringify({ dependencies: { "@deepseek-ai/dsh": pinned } }) : read(path, ...args));
  t.mock.method(fs, "appendFileSync", (_, value) => writes.push(value));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return { ok: true, json: async () => ({ version: latest }) };
  });
  t.mock.method(console, "log", (value) => reports.push(JSON.parse(value)));
  const originalOutput = process.env.GITHUB_OUTPUT;
  process.env.GITHUB_OUTPUT = "synthetic-github-output";
  t.after(() => {
    if (originalOutput === undefined) delete process.env.GITHUB_OUTPUT;
    else process.env.GITHUB_OUTPUT = originalOutput;
  });

  let index = 0;
  for (const [pin, candidate, outcome] of [
    ["0.2.1-rc.5", "0.2.1-rc.5", "equal"], ["0.2.1-rc.5", "0.2.1", "drift"],
    ["0.2.1+build.1", "0.2.1+build.1", "equal"],
    ["0.2.1-rc..5", "0.2.1", "pin"], ["01.2.3", "1.2.3", "pin"],
    ["0.2.1", "^0.3.0", "latest"], ["0.2.1", "latest", "latest"],
    ["0.2.1", "1.2.3-01", "latest"], ["0.2.1", " 1.2.3", "latest"],
  ]) {
    [pinned, latest] = [pin, candidate];
    requests = reports.length = writes.length = 0;
    const run = import(`../scripts/check-upstream-version.mjs?case=${index++}`);
    if (outcome === "pin" || outcome === "latest") {
      await assert.rejects(run, /exact/);
      assert.deepEqual([requests, reports.length, writes.length], [outcome === "pin" ? 0 : 1, 0, 0]);
    } else {
      await run;
      assert.deepEqual(reports, [{ pinned, latest, drift: outcome === "drift" }]);
      assert.equal(writes[0], `pinned=${pinned}\nlatest=${latest}\ndrift=${outcome === "drift"}\n`);
    }
  }
});
