import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

test("ignores top-level fenced examples but still checks adjacent prose", (t) => {
  const { root, check } = createFixture(t);
  const page = join(root, "README.md");
  const lines = [
    "[Self](README.md)",
    "  ````markdown", "[Example](not-a-file.md)", "```",
    "[Still literal](also-not-a-file.md)", "  `````",
    "~~~md", "[Other example](sample.md)", "```", "~~~",
  ];
  writeFileSync(page, lines.join("\r\n"));
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);

  writeFileSync(page, [...lines, "[Real](missing.md)", "```", "[Unclosed example](ignored.md)"].join("\n"));
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr.trim(), "README.md: missing local link target missing.md");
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

test("preserves literal percent signs while decoding valid escapes in local paths", (t) => {
  const { root, check } = createFixture(t);
  const page = join(root, "README.md");
  writeFileSync(join(root, "50% off #1.md"), "# Sale\n");
  writeFileSync(join(root, "100%.md"), "# Complete\n");
  writeFileSync(page, [
    "[Complete](100%.md)",
    "[Mixed](50%%20off%20%231.md?view=1#sale)",
    "[Escaped](50%25%20off%20%231.md)",
  ].join("\n"));

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
  writeFileSync(page, [
    "[Missing](40%%20off.md)",
    "[Invalid bytes](guide-%FF.md)",
    "[Also missing](later.md)",
  ].join("\n"));
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.deepEqual(invalid.stderr.trim().split(/\r?\n/), [
    "README.md: missing local link target 40%%20off.md",
    "README.md: invalid UTF-8 in local link target guide-%FF.md",
    "README.md: missing local link target later.md",
  ]);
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

for (const [page, label, readme, heading] of [
  ["site/index.html", "development instructions", "README.en.md", "Development"],
  ["site/zh-CN/index.html", "开发说明", "README.md", "开发"],
]) {
  test(`${page} links to the development section in its own language`, () => {
    const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const html = source(page).replace(/<!--[\s\S]*?-->/g, "");
    const faq = html.match(/<section\b[^>]*\sid=["']getting-started["'][^>]*>([\s\S]*?)<\/section>/i)?.[1];
    assert.ok(faq, `Missing FAQ in ${page}`);
    const links = [...faq.matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])([^"'<>]+)\1[^>]*>([\s\S]*?)<\/a>/gi)]
      .filter(([, , , text]) => text.replace(/<[^>]+>/g, "").trim() === label);
    assert.equal(links.length, 1, `Expected one "${label}" link in ${page}`);

    const target = new URL(links[0][2]);
    assert.equal(target.origin, "https://github.com");
    assert.equal(target.pathname, `/majiayu000/dsh-desk/blob/main/${readme}`);
    // Both target headings consist of one plain word, including the Chinese title.
    assert.equal(decodeURIComponent(target.hash.slice(1)), heading.toLowerCase());
    const prose = source(readme).replace(/<!--[\s\S]*?-->/g, "")
      .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*\r?$/gm, "");
    assert.ok(prose.split(/\r?\n/).includes(`## ${heading}`), `${readme} is missing its ${heading} heading`);
  });
}

test("checks local Markdown destinations when quoted titles contain punctuation", (t) => {
  const { root, check } = createFixture(t);
  const targets = [
    ['first.md', '"Reader\'s guide"'],
    ['<second guide.md>', "'The \"new\" guide'"],
    ['third.md', String.raw`"Choose \"Preview\""`],
    ['fourth.md', String.raw`'Reader\'s guide'`],
  ];
  const names = targets.map(([destination]) => destination.replace(/^<|>$/g, ""));
  writeFileSync(join(root, "README.md"), targets.map(([path, title]) => `[Guide](${path} ${title})`).join("\n"));
  const invalid = check();
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.deepEqual(invalid.stderr.trim().split(/\r?\n/),
    names.map((name) => `README.md: missing local link target ${name}`));
  for (const name of names) writeFileSync(join(root, name), "# Guide\n");
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
});
