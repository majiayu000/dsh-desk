import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("checks the exact tracked and untracked Markdown filenames reported by Git", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dsh-doc-links-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  copyFileSync(new URL("../scripts/check-doc-links.mjs", import.meta.url), join(root, "scripts/check-doc-links.mjs"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "--quiet");
  git("config", "core.quotePath", "true");

  mkdirSync(join(root, "文档"));
  writeFileSync(join(root, "README.md"), "# Home\n");
  writeFileSync(join(root, "文档", "入门.md"), "[Home](../README.md)\n");
  git("add", "--", "README.md", "文档/入门.md");
  const untracked = " 草稿.md";
  writeFileSync(join(root, untracked), "[Home](README.md)\n");

  const check = () => spawnSync(process.execPath, ["scripts/check-doc-links.mjs"], { cwd: root, encoding: "utf8" });
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).signals[0].signal.markdown_files, 3);

  writeFileSync(join(root, untracked), "[Missing](missing.md)\n");
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.ok(invalid.stderr.includes(untracked + ": missing local link target missing.md"), invalid.stderr);
});
