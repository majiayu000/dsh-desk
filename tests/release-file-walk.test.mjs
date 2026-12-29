import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stageReleaseArtifacts } from "../scripts/lib/release-artifacts.mjs";

const name = "DSH Desk.exe";
const bytes = "installer fixture";
const digest = createHash("sha256").update(bytes).digest("hex");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "dsh-stage-links-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = join(root, "bundle");
  const dir = join(bundle, "nsis");
  const out = join(root, "staged");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), bytes);
  writeFileSync(join(dir, name + ".sig"), "fixture signature");
  writeFileSync(join(dir, name + ".sha256"), digest + "  " + name + "\n");
  return { bundle, dir, out };
}

for (const kind of ["directory alias", "dangling directory link", "no links"]) {
  test("stage one physical installer with " + kind, (t) => {
    const { bundle, dir, out } = fixture(t);
    if (kind !== "no links") {
      const target = kind === "directory alias" ? dir : join(bundle, "unused");
      if (target !== dir) mkdirSync(target);
      symlinkSync(target, join(bundle, "previous"), process.platform === "win32" ? "junction" : "dir");
      if (target !== dir) rmSync(target, { recursive: true });
    }
    stageReleaseArtifacts("windows", bundle, out);
    assert.deepEqual(readdirSync(out).sort(), ["DSH.Desk.exe", "DSH.Desk.exe.sha256", "DSH.Desk.exe.sig"]);
    assert.equal(readFileSync(join(out, "DSH.Desk.exe"), "utf8"), bytes);
    assert.equal(readFileSync(join(out, "DSH.Desk.exe.sha256"), "utf8"), digest + "  DSH.Desk.exe\n");
  });
}

test("two physical installers remain ambiguous", (t) => {
  const { bundle, dir, out } = fixture(t);
  writeFileSync(join(dir, "another.exe"), bytes);
  assert.throws(() => stageReleaseArtifacts("windows", bundle, out), /exactly one .exe artifact, found 2/);
  assert.equal(existsSync(out), false);
});
