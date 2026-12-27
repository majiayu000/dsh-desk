import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function createFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "dsh-doc-links-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  copyFileSync(new URL("../scripts/check-doc-links.mjs", import.meta.url), join(root, "scripts/check-doc-links.mjs"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "--quiet");
  git("config", "core.quotePath", "true");
  const check = () => spawnSync(process.execPath, ["scripts/check-doc-links.mjs"], { cwd: root, encoding: "utf8" });
  return { root, git, check };
}

test("checks the exact tracked and untracked Markdown filenames reported by Git", (t) => {
  const { root, git, check } = createFixture(t);
  mkdirSync(join(root, "文档"));
  writeFileSync(join(root, "README.md"), "# Home\n");
  writeFileSync(join(root, "文档", "入门.md"), "[Home](../README.md)\n");
  git("add", "--", "README.md", "文档/入门.md");
  const untracked = " 草稿.md";
  writeFileSync(join(root, untracked), "[Home](README.md)\n");

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).signals[0].signal.markdown_files, 3);

  writeFileSync(join(root, untracked), "[Missing](missing.md)\n");
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.ok(invalid.stderr.includes(untracked + ": missing local link target missing.md"), invalid.stderr);
});

test("checks the path before a query or fragment, keeping encoded filename characters", (t) => {
  const { root, check } = createFixture(t);
  writeFileSync(join(root, "guide#1.md"), "# Guide\n");
  writeFileSync(join(root, "README.md"), [
    "[Guide](guide%231.md?plain=1#L1)",
    "[Same document](?plain=1)",
  ].join("\n"));

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).signals[0].signal.markdown_files, 2);

  writeFileSync(join(root, "README.md"), "[Missing](missing.md?plain=1#L1)\n");
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.ok(invalid.stderr.includes("README.md: missing local link target missing.md?plain=1#L1"), invalid.stderr);
});

test("checks angle-bracket link destinations with spaces and parentheses", (t) => {
  const { root, check } = createFixture(t);
  writeFileSync(join(root, "Guide (draft).md"), "# Draft\n");
  writeFileSync(join(root, "README.md"), [
    '[Draft](<Guide (draft).md?plain=1#intro> "Work in progress")',
    "[Remote](<https://example.test/docs(v2)>)",
  ].join("\n"));

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);

  writeFileSync(join(root, "README.md"), "[Draft](<Missing guide (draft).md>)\n");
  const invalid = check();
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.ok(invalid.stderr.includes("README.md: missing local link target Missing guide (draft).md"), invalid.stderr);
});

test("resolves repository-root links from nested documents", (t) => {
  const { root, check } = createFixture(t);
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "Top Guide.md"), "# Guide\n");
  writeFileSync(join(root, "docs", "nested-only.md"), "# Nested\n");
  const page = join(root, "docs", "index.md");
  writeFileSync(page, [
    "[Top](/Top%20Guide.md?plain=1#guide)",
    "[Sibling](nested-only.md)",
    "[External](//example.test/guide)",
  ].join("\n"));

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);

  writeFileSync(page, "[Missing at root](/nested-only.md)\n");
  const invalid = check();
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.ok(invalid.stderr.includes("missing local link target /nested-only.md"), invalid.stderr);
});

test("checks the working tree after an unstaged Markdown rename", (t) => {
  const { root, git, check } = createFixture(t);
  const readme = join(root, "README.md");
  const old = join(root, "guide.md");
  writeFileSync(readme, "[Guide](guide.md)\n");
  writeFileSync(old, "# Guide\n");
  git("add", "--", "README.md", "guide.md");
  renameSync(old, join(root, "new-guide.md"));

  const broken = check();
  assert.equal(broken.status, 1);
  assert.ok(broken.stderr.includes("README.md: missing local link target guide.md"), broken.stderr);

  writeFileSync(readme, "[Guide](new-guide.md)\n");
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).signals[0].signal.markdown_files, 2);

  writeFileSync(join(root, "new-guide.md"), "[Missing](missing.md)\n");
  const moved = check();
  assert.equal(moved.status, 1);
  assert.ok(moved.stderr.includes("new-guide.md: missing local link target missing.md"), moved.stderr);
});

test("recognizes web, email, and telephone links without skipping nearby local paths", (t) => {
  const { root, check } = createFixture(t);
  const page = join(root, "README.md");
  writeFileSync(page, [
    "[Docs](HTTPS://example.test/guide)",
    "[Email](MailTo:help@example.test)",
    "[Call](tel:+12025550123)",
    "[Local](./guide.md?ref=urn:test)",
  ].join("\n"));
  writeFileSync(join(root, "guide.md"), "# Guide\n");

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);

  // A colon in the query, or after a path separator, does not introduce a URI scheme.
  writeFileSync(page, "[Local](./missing.md?ref=urn:test)\n[Nested](notes/chapter:one.md)\n");
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.deepEqual(invalid.stderr.trim().split(/\r?\n/), [
    "README.md: missing local link target ./missing.md?ref=urn:test",
    "README.md: missing local link target notes/chapter:one.md",
  ]);
});
