import { throws as assertThrows } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { valid } from "semver";
import { assertContract as assert, createContractReader } from "./lib/contract.mjs";

const root = resolve(import.meta.dirname, "..");
const read = createContractReader(root);
const catalog = JSON.parse(read("src/plugin-catalog.json"));
const packageJson = JSON.parse(read("package.json"));
const harnessVersion = packageJson.dependencies["@deepseek-ai/dsh"];

assert(catalog.schemaVersion === 1, "plugin catalog schema version must be explicit");
assert(catalog.harnessVersion === harnessVersion, "plugin catalog must match the pinned Harness");
assert(catalog.desktopVersion === packageJson.version, "plugin catalog must match the desktop version");
assert(Array.isArray(catalog.entries) && catalog.entries.length > 0, "plugin catalog must not be empty");

const verificationAction = read("plugin-verification/action.yml");
// This repository keeps these action inputs in block-form YAML. Inspect only
// direct children of the inputs.harness-version block, not a text occurrence
// elsewhere in the action (a longer version or a comment is not a match).
function mappingBody(lines, key, indentation) {
  const header = `${" ".repeat(indentation)}${key}:`;
  const start = lines.findIndex((line) => line.replace(/[ \t]+#.*$/, "").trimEnd() === header);
  if (start < 0) return [];
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() && !line.trimStart().startsWith("#") && line.search(/\S/u) <= indentation) break;
    end += 1;
  }
  return lines.slice(start + 1, end);
}

function assertCandidatePin(action, expected) {
  const inputs = mappingBody(action.split("\n"), "inputs", 0);
  const harness = mappingBody(inputs, "harness-version", 2);
  const defaults = harness.filter((line) => /^ {4}default:/.test(line));
  const scalar = /^ {4}default:[ \t]+(?:"([^"]*)"|'([^']*)'|([^ \t#]+))(?:[ \t]+#.*)?[ \t]*$/.exec(defaults[0] ?? "");
  assert(defaults.length === 1 && scalar && (scalar[1] ?? scalar[2] ?? scalar[3]) === expected,
    "plugin candidate action default Harness version must match the pinned runtime");
}

{
  const pin = "1.2.3-rc.5";
  const fixture = (input) => `inputs:\n  harness-version:\n    default: ${input}\n`;
  for (const value of [pin, `'${pin}'`, `"${pin}" # current pin`]) {
    assertCandidatePin(fixture(value), pin);
  }
  for (const action of [
    fixture(`${pin}0`),
    fixture(`${pin}+other-build`),
    fixture(`latest # default: ${pin}`),
    fixture("latest") + `  unrelated:\n    default: ${pin}\n`,
    `outputs:\n  harness-version:\n    default: ${pin}\n`,
  ]) {
    assertThrows(() => assertCandidatePin(action, pin), /default Harness version/);
  }
}
assertCandidatePin(verificationAction, harnessVersion);
assert(verificationAction.includes("actions/setup-node@v7"), "plugin candidate action must use setup-node@v7");

const desktopPlatforms = ["macOS", "Windows", "Linux"];
const nonemptyTextList = (value) =>
  Array.isArray(value) && value.length > 0 &&
  value.every((item) => typeof item === "string" && item.trim().length > 0);

function assertCatalogLists(entry) {
  assert(entry.trust?.reviewedAt && nonemptyTextList(entry.trust?.evidence), `${entry.id} lacks trust evidence`);
  assert(nonemptyTextList(entry.capabilities), `${entry.id} lacks a capability summary`);
  assert(Array.isArray(entry.platforms) && entry.platforms.length === desktopPlatforms.length &&
    desktopPlatforms.every((platform) => entry.platforms.includes(platform)),
    `${entry.id} must state all tested desktop platforms`);
}

{
  const entry = {
    id: "fixture", capabilities: ["Show label"], platforms: ["macOS", "Windows", "Linux"],
    trust: { reviewedAt: "2026-01-01", evidence: ["fixture"] },
  };
  assertCatalogLists(entry);
  assertCatalogLists({ ...entry, platforms: ["Linux", "macOS", "Windows"] });
  for (const [overrides, message] of [
    [{ capabilities: "Show label" }, /capability summary/],
    [{ capabilities: ["   "] }, /capability summary/],
    [{ platforms: "Win" }, /desktop platforms/],
    [{ platforms: ["Windows", "Windows", "Windows"] }, /desktop platforms/],
    [{ platforms: ["macOS", "Windows", "other"] }, /desktop platforms/],
    [{ trust: { ...entry.trust, evidence: "fixture" } }, /trust evidence/],
  ]) {
    assertThrows(() => assertCatalogLists({ ...entry, ...overrides }), message);
  }
}

const ids = new Set();
const sources = new Set();
for (const entry of catalog.entries) {
  assert(!ids.has(entry.id), `duplicate plugin catalog id ${entry.id}`);
  assert(!sources.has(entry.source), `duplicate plugin catalog source ${entry.source}`);
  ids.add(entry.id);
  sources.add(entry.source);
  assert(entry.source === `${entry.package}@${entry.version}`, `${entry.id} must pin an exact source`);
  assert(valid(entry.version) === entry.version, `${entry.id} must pin an exact package version`);
  if (entry.status === "bundled") {
    assert(entry.version === harnessVersion, `${entry.id} must match the pinned Harness family`);
  }
  assert(["available", "bundled"].includes(entry.status), `${entry.id} has an invalid status`);
  assertCatalogLists(entry);
}

const testHome = mkdtempSync(join(tmpdir(), "dsh-desk-catalog-"));
try {
  const dshPackage = join(root, "node_modules", "@deepseek-ai", "dsh", "package.json");
  const result = spawnSync(
    process.execPath,
    [join(dirname(dshPackage), "lib", "bin.js"), "--profile", "web", "--dump-default-config"],
    { cwd: root, encoding: "utf8", env: { ...process.env, DSH_HOME: testHome, NO_COLOR: "1" } },
  );
  if (result.error) throw result.error;
  assert(result.status === 0, `Harness catalog composition exited ${result.status}: ${result.stderr}`);
  for (const entry of catalog.entries.filter((candidate) => candidate.status === "bundled")) {
    assert(result.stdout.includes(`name: '${entry.package}'`), `${entry.package} is not mounted by Harness`);
  }
} finally {
  rmSync(testHome, { recursive: true, force: true });
}

const client = read("src/plugins.ts");
for (const token of [
  "renderCatalog",
  "beginReview('add', entry.source)",
  "installedNames.has(entry.package)",
  "open_plugin_registry",
  "clipboardPluginSource",
  "parsePluginInstallInput",
]) {
  assert(client.includes(token), `plugin market client is missing ${token}`);
}

const page = read("plugins.html");
for (const token of ["open-registry", "paste-install", "clipboard-offer", "community-title"]) {
  assert(page.includes(token), `plugin market page is missing ${token}`);
}

const sourceParser = read("src/plugin-source.ts");
assert(
  sourceParser.includes("clipboardPluginSource") &&
    sourceParser.includes("PLUGIN_ADD_PREFIX") &&
    sourceParser.includes("parseAddOperand") &&
    !sourceParser.includes("(?<!") &&
    !sourceParser.includes("(?<="),
  "plugin source parser must recognize copied install commands without lookbehind",
);

console.log(`Trusted plugin catalog verified: ${catalog.entries.length} pinned entries match Harness ${harnessVersion}.`);
