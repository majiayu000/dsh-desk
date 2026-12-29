import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("offline runtime preparation leaves the previous bundle usable on validation failure", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dsh-prepare-runtime-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  const script = join(root, "scripts", "prepare-runtime.mjs");
  mkdirSync(dirname(script), { recursive: true });
  copyFileSync(new URL("../scripts/prepare-runtime.mjs", import.meta.url), script);

  // No package registry, external process other than Node, or real Harness.
  const fakePnpm = join(root, "fake-pnpm.mjs");
  const pin = "12.3.4";
  write(join(root, "package.json"), JSON.stringify({
    dependencies: { pnpm: pin, "@deepseek-ai/dsh": "1.2.3" },
  }));
  write(fakePnpm, `
    import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
    import { join, dirname } from "node:path";
    const modules = join(process.argv.at(-1), "node_modules");
    const write = (relative, content) => {
      const path = join(modules, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    };
    write("@deepseek-ai/dsh/lib/bin.js", "console.log(process.argv[2] === '--version' ? " + JSON.stringify(process.env.FIXTURE_HARNESS_VERSION) + " : " + JSON.stringify(process.env.FIXTURE_HARNESS) + ")");
    write("pnpm/bin/pnpm.mjs", "console.log(" + JSON.stringify(process.env.FIXTURE_PNPM_VERSION) + ")");
    if (process.platform !== "win32") {
      symlinkSync("bin.js", join(modules, "@deepseek-ai/dsh/lib/alias.js"));
    }
  `);

  const runtime = join(root, "resources", "runtime");
  mkdirSync(runtime, { recursive: true });
  write(join(runtime, ".gitkeep"), "keep");
  const run = (harness, version, harnessVersion = "1.2.3") => spawnSync(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, npm_execpath: fakePnpm, FIXTURE_HARNESS: harness, FIXTURE_PNPM_VERSION: version, FIXTURE_HARNESS_VERSION: harnessVersion },
    encoding: "utf8",
    timeout: 60_000,
  });
  const node = join(runtime, "node", ...(process.platform === "win32" ? ["node.exe"] : ["bin", "node"]));
  const harnessEntry = join(runtime, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
  const aliasEntry = join(dirname(harnessEntry), "alias.js");
  const pnpmEntry = join(runtime, "node_modules", "pnpm", "bin", "pnpm.mjs");
  const launcher = join(runtime, "tools", "bin", process.platform === "win32" ? "pnpm.cmd" : "pnpm");
  const manifest = join(runtime, "runtime-manifest.json");
  const files = [harnessEntry, pnpmEntry, launcher, manifest, join(runtime, ".gitkeep")];
  const execute = (path) => {
    const result = spawnSync(node, [path], { cwd: root, encoding: "utf8", timeout: 10_000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };

  const initial = run("previous", pin);
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal(execute(harnessEntry), "previous");
  assert.equal(execute(pnpmEntry), pin);
  if (process.platform !== "win32") assert.equal(execute(aliasEntry), "previous");
  const before = files.map((path) => readFileSync(path, "utf8"));
  const originalFiles = readdirSync(runtime).sort();
  const link = process.platform === "win32" ? null : readlinkSync(aliasEntry);

  const wrongHarness = run("wrong harness", pin, "1.2.2");
  assert.notEqual(wrongHarness.status, 0, "prepare:runtime must reject a mismatched Harness");
  assert.match(wrongHarness.stderr, /Bundled Harness reported 1\.2\.2, package\.json pins 1\.2\.3/);
  assert.equal(execute(harnessEntry), "previous");
  assert.deepEqual(files.map((path) => readFileSync(path, "utf8")), before);
  assert.deepEqual(readdirSync(dirname(runtime)), ["runtime"]);

  const invalid = run("failed replacement", "0.0.0");
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Bundled pnpm reported 0\.0\.0/);
  assert.equal(execute(harnessEntry), "previous");
  assert.equal(execute(pnpmEntry), pin);
  assert.deepEqual(readdirSync(runtime).sort(), originalFiles);
  assert.deepEqual(files.map((path) => readFileSync(path, "utf8")), before);
  if (link !== null) {
    assert.equal(readlinkSync(aliasEntry), link);
    assert.equal(execute(aliasEntry), "previous");
  }
  assert.deepEqual(readdirSync(dirname(runtime)), ["runtime"], "failed candidate should be cleaned up");

  const retry = run("new", pin);
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(execute(harnessEntry), "new");
  assert.equal(execute(pnpmEntry), pin);
  if (link !== null) assert.equal(execute(aliasEntry), "new");
  assert.equal(readFileSync(join(runtime, ".gitkeep"), "utf8"), "keep");
  assert.equal(existsSync(manifest), true);
  assert.deepEqual(readdirSync(dirname(runtime)), ["runtime"], "successful candidate should be cleaned up");
});
