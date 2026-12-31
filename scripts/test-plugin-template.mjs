import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // An incomplete source checkout must never yield a successful, un-installable plugin
  // or leave an output directory that prevents a retry after correcting the checkout.
  const fixtureRoot = join(root, "fixture");
  const fixtureScripts = join(fixtureRoot, "scripts");
  const fixtureTemplate = join(fixtureRoot, "templates/dsh-plugin");
  mkdirSync(fixtureScripts, { recursive: true });
  mkdirSync(fixtureTemplate, { recursive: true });
  const fixtureCli = join(fixtureScripts, "create-plugin.mjs");
  copyFileSync(resolve(projectRoot, "scripts/create-plugin.mjs"), fixtureCli);
  const sources = ["package.json", "README.md", "cordis.patch.yml"];
  for (const broken of sources) {
    for (const file of sources) {
      copyFileSync(resolve(projectRoot, "templates/dsh-plugin", file), join(fixtureTemplate, file));
    }
    if (broken === "package.json") writeFileSync(join(fixtureTemplate, broken), "{");
    else rmSync(join(fixtureTemplate, broken));
    const output = join(root, "retry-" + broken);
    const attempt = () => spawnSync(process.execPath, [fixtureCli, output, "test-plugin"], { encoding: "utf8" });
    const failure = attempt();
    if (failure.error) throw failure.error;
    assert.notEqual(failure.status, 0, `invalid ${broken} must fail`);
    assert.equal(existsSync(output), false, `invalid ${broken} must leave the destination untouched`);
    copyFileSync(resolve(projectRoot, "templates/dsh-plugin", broken), join(fixtureTemplate, broken));
    const retried = attempt();
    assert.equal(retried.status, 0, retried.stderr);
    assert.equal(JSON.parse(readFileSync(join(output, "package.json"), "utf8")).name, "test-plugin");
    assert.equal(readFileSync(join(output, "cordis.patch.yml"), "utf8"), readFileSync(join(fixtureTemplate, "cordis.patch.yml"), "utf8"));
  }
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
