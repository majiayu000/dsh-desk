import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const projectRoot = resolve(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "dsh-desk-plugin-template-"));
const target = join(root, "generated-plugin");

const packageName = "@dsh-desk/dsh-plugin-example";

function scaffold(directory, name, ...extra) {
  const result = spawnSync(
    process.execPath,
    [resolve(projectRoot, "scripts/create-plugin.mjs"), directory, name, ...extra],
    { cwd: projectRoot, encoding: "utf8" },
  );
  if (result.error) throw result.error;
  return result;
}

try {
  for (const extra of ["@scope/intended-plugin", "--dry-run", ""]) {
    const directory = join(root, "unexpected-argument");
    const rejected = scaffold(directory, "plugin", extra);
    assert.notEqual(rejected.status, 0, "unexpected operands must not scaffold a project");
    assert.match(rejected.stderr, /Usage: pnpm create:plugin/);
    assert.equal(existsSync(directory), false, "argument errors must leave the target untouched");
  }
  const scopedLimit = "@scope/" + "x".repeat(207);
  for (const name of ["node_modules", "favicon.ico", "x".repeat(215), scopedLimit + "x"]) {
    const directory = join(root, "invalid");
    const rejected = scaffold(directory, name);
    assert.notEqual(rejected.status, 0, `should reject ${name}`);
    assert.match(rejected.stderr, /Invalid npm package name/);
    assert.equal(existsSync(directory), false, "rejected input must not leave a project behind");
  }
  for (const [index, name] of [scopedLimit, "@scope/favicon.ico"].entries()) {
    const directory = join(root, `valid-${index}`);
    const accepted = scaffold(directory, name);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).name, name);
  }
  const result = scaffold(target, packageName);
  if (result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  const manifest = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
  if (manifest.name !== packageName) throw new Error("generated package name differs");
  const readmeLines = readFileSync(join(target, "README.md"), "utf8").split(/\r?\n/);
  for (const line of [`# ${packageName}`, 'dsh plugin --profile web add "file:$PWD"', `dsh plugin --profile web why ${packageName}`]) {
    if (!readmeLines.includes(line)) throw new Error(`generated README is missing: ${line}`);
  }
  if (manifest.scripts && Object.keys(manifest.scripts).length > 0) {
    throw new Error("safe template must not include lifecycle scripts");
  }
  if (manifest.dsh?.bundle?.patch !== "./cordis.patch.yml") {
    throw new Error("generated package does not declare a DSH bundle patch");
  }
  JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
  readFileSync(join(target, "cordis.patch.yml"), "utf8");
  const action = readFileSync(resolve(projectRoot, "plugin-verification/action.yml"), "utf8");
  for (const command of ["plugin --profile web add", "--dump-config", "plugin --profile web why", "plugin --profile web update", "plugin --profile web remove"]) {
    if (!action.includes(command)) throw new Error(`plugin verification action is missing ${command}`);
  }
  if (!action.includes("candidate self-check refuses lifecycle scripts")) {
    throw new Error("plugin verification action must reject lifecycle scripts from self-service checks");
  }
  if (!action.includes('signal_type: "plugin_candidate_compatibility"')) {
    throw new Error("plugin verification action must emit the structured compatibility signal");
  }
  console.log("Plugin tooling verified: scaffold, safe scripts, patch entry, and candidate action lifecycle.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
