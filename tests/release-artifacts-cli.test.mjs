import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("release CLI rejects extra operands and mismatched stage matrix labels before file discovery", () => {
  const directory = mkdtempSync(join(tmpdir(), "dsh-release-cli-"));
  try {
    const cli = resolve(import.meta.dirname, "../scripts/release-artifacts.mjs");
    const version = "1.2.3";
    const tag = `v${version}`;
    const output = join(directory, "out");
    const stage = ["stage", "linux", directory, output];
    for (const args of [
      ["manifest", directory, version, tag, "--dry-run"],
      [...stage, "linux", version, "--dry-run"],
      [...stage, "--dry-run"],
      [...stage, "linux", "--dry-run"],
      [...stage, "windows", version],
    ]) {
      const run = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
      assert.ifError(run.error);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /Usage: node scripts\/release-artifacts\.mjs/u);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
