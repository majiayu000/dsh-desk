import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  assembleUpdateManifest,
  isReleaseInstaller,
  stageReleaseArtifacts,
} from "./lib/release-artifacts.mjs";

const directory = mkdtempSync(resolve(tmpdir(), "dsh-release-artifacts-"));
const fixture = "fixture";
const fixtureDigest = createHash("sha256").update(fixture).digest("hex");
function writeBundleFile(root, name) {
  const contents = name.endsWith(".sha256")
    ? `${fixtureDigest}  ${name.slice(0, -".sha256".length)}\n`
    : fixture;
  writeFileSync(join(root, name), contents);
}
function assertStagedChecksum(root, installer) {
  const bytes = readFileSync(join(root, installer));
  const digest = createHash("sha256").update(bytes).digest("hex");
  assert.equal(
    readFileSync(join(root, `${installer}.sha256`), "utf8"),
    `${digest}  ${installer}\n`,
  );
}

const version = "0.1.0-alpha.10";
const tag = `v${version}`;
const signature = Buffer.from(
  "untrusted comment: test signature\nRWQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\ntrusted comment: test timestamp\nRWQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n",
).toString("base64");
const names = [
  `DSH Desk_${version}_aarch64.app.tar.gz`,
  `DSH Desk_${version}_x64.app.tar.gz`,
  `DSH Desk_${version}_x64-setup.exe`,
  `DSH Desk_${version}_amd64.AppImage`,
  `DSH Desk_${version}_amd64.deb`,
];

try {
  for (const name of names) {
    writeFileSync(join(directory, name), "artifact");
    writeFileSync(join(directory, `${name}.sig`), signature);
  }

  const bundleRoot = join(directory, "bundle");
  const stagedRoot = join(directory, "staged-linux");
  mkdirSync(join(bundleRoot, "nested"), { recursive: true });
  for (const suffix of [
    ".AppImage",
    ".AppImage.sha256",
    ".AppImage.sig",
    ".deb",
    ".deb.sha256",
    ".deb.sig",
  ]) {
    writeBundleFile(join(bundleRoot, "nested"), `DSH.Desk${suffix}`);
  }
  const staged = stageReleaseArtifacts("linux", bundleRoot, stagedRoot);
  assertStagedChecksum(stagedRoot, "DSH.Desk.AppImage");
  assertStagedChecksum(stagedRoot, "DSH.Desk.deb");
  if (staged.length !== 6) throw new Error(`Expected 6 staged Linux artifacts, got ${staged.length}`);
  if (!isReleaseInstaller(bundleRoot, join(bundleRoot, "appimage", "DSH.Desk.AppImage"))) {
    throw new Error("Top-level AppImage installer was not recognized");
  }
  if (isReleaseInstaller(bundleRoot, join(bundleRoot, "appimage", "runtime", "helper.exe"))) {
    throw new Error("Nested runtime executable was mistaken for a release installer");
  }
  // A deterministic validation error must leave the output reusable after correction.
  const stageCli = (target) => spawnSync(process.execPath, [
    resolve(import.meta.dirname, "release-artifacts.mjs"), "stage", "linux", bundleRoot, target,
  ], { encoding: "utf8" });
  const retryRoot = join(directory, "retry-stage");
  mkdirSync(retryRoot);
  const sentinel = join(retryRoot, "existing.txt");
  writeFileSync(sentinel, "keep");
  const checksumDir = join(bundleRoot, "nested");
  const checksumName = "DSH.Desk.deb.sha256";
  writeFileSync(join(checksumDir, checksumName), "stale checksum\n");
  let attempt = stageCli(retryRoot);
  assert.notEqual(attempt.status, 0);
  assert.match(attempt.stderr, /Checksum must name its staged installer/);
  assert.deepEqual(readdirSync(retryRoot), ["existing.txt"], "invalid late checksum left a partial release");

  writeBundleFile(checksumDir, checksumName);
  const collision = join(retryRoot, "DSH.Desk.deb.sig");
  writeFileSync(collision, "keep signature");
  attempt = stageCli(retryRoot);
  assert.notEqual(attempt.status, 0);
  assert.match(attempt.stderr, /Refusing to overwrite/);
  assert.deepEqual(readdirSync(retryRoot).sort(), ["DSH.Desk.deb.sig", "existing.txt"]);
  assert.equal(readFileSync(collision, "utf8"), "keep signature");

  rmSync(collision);
  attempt = stageCli(retryRoot);
  assert.equal(attempt.status, 0, attempt.stderr);
  assert.match(attempt.stdout, /Staged 6 linux release artifacts/);
  assertStagedChecksum(retryRoot, "DSH.Desk.deb");
  assert.equal(readFileSync(sentinel, "utf8"), "keep");
  rmSync(retryRoot, { recursive: true, force: true });
  rmSync(bundleRoot, { recursive: true, force: true });
  rmSync(stagedRoot, { recursive: true, force: true });

  const macBundleRoot = join(directory, "mac-bundle");
  const stagedMacRoot = join(directory, "staged-mac");
  mkdirSync(join(macBundleRoot, "nested"), { recursive: true });
  for (const suffix of [".dmg", ".dmg.sha256", ".app.tar.gz", ".app.tar.gz.sig"]) {
    writeBundleFile(join(macBundleRoot, "nested"), `DSH Desk${suffix}`);
  }
  const stagedMac = stageReleaseArtifacts("macos", macBundleRoot, stagedMacRoot, {
    macArchitecture: "aarch64",
    version,
  });
  if (
    !stagedMac.some((file) => file.endsWith(`_${version}_aarch64.app.tar.gz`)) ||
    !stagedMac.some((file) => file.endsWith(`_${version}_aarch64.app.tar.gz.sig`)) ||
    stagedMac.some((file) => basename(file).includes(" "))
  ) {
    throw new Error("macOS updater artifacts were not architecture-qualified before publishing");
  }
  assertStagedChecksum(stagedMacRoot, "DSH.Desk.dmg");
  // An old signature by itself is not the sidecar for the selected archive.
  const bundleDir = join(macBundleRoot, "nested");
  const sidecar = join(bundleDir, "DSH Desk.app.tar.gz.sig");
  const otherDir = join(macBundleRoot, "previous-build");
  mkdirSync(otherDir);
  for (const misplaced of [
    join(bundleDir, "Older Desk.app.tar.gz.sig"),
    join(otherDir, "DSH Desk.app.tar.gz.sig"),
  ]) {
    renameSync(sidecar, misplaced);
    const output = join(directory, "orphan-signature");
    assert.throws(
      () => stageReleaseArtifacts("macos", macBundleRoot, output, { macArchitecture: "aarch64", version }),
      /signature must be next to its matching artifact/,
    );
    assert.equal(existsSync(join(output, "DSH.Desk.dmg")), false);
    renameSync(misplaced, sidecar);
  }
  const originalChecksum = join(macBundleRoot, "nested", "DSH Desk.dmg.sha256");
  assert.equal(readFileSync(originalChecksum, "utf8"), `${fixtureDigest}  DSH Desk.dmg\n`);
  assert.equal(
    readFileSync(join(stagedMacRoot, `DSH.Desk_${version}_aarch64.app.tar.gz.sig`), "utf8"),
    fixture,
  );
  // Flattened asset names alone cannot distinguish checksum files from a prior build.
  for (const [misplaced, recorded] of [
    [join(otherDir, "DSH Desk.dmg.sha256"), "DSH Desk.dmg"],
    [join(bundleDir, "DSH.Desk.dmg.sha256"), "DSH.Desk.dmg"],
  ]) {
    renameSync(originalChecksum, misplaced);
    writeFileSync(misplaced, `${"0".repeat(64)}  ${recorded}\n`);
    const output = join(directory, "orphan-checksum");
    assert.throws(
      () => stageReleaseArtifacts("macos", macBundleRoot, output, { macArchitecture: "aarch64", version }),
      /Checksum must name its staged installer/,
    );
    assert.equal(existsSync(output), false);
    renameSync(misplaced, originalChecksum);
  }
  writeFileSync(originalChecksum, `${fixtureDigest}  other.dmg\n`);
  const invalidRoot = join(directory, "invalid-mac");
  assert.throws(
    () => stageReleaseArtifacts("macos", macBundleRoot, invalidRoot, { macArchitecture: "aarch64", version }),
    /Checksum must name its staged installer/,
  );
  rmSync(invalidRoot, { recursive: true, force: true });
  rmSync(macBundleRoot, { recursive: true, force: true });
  rmSync(stagedMacRoot, { recursive: true, force: true });

  const { manifest, output } = assembleUpdateManifest({
    artifactDirectory: directory,
    version,
    tag,
    repository: "majiayu000/dsh-desk",
    notes: "Release notes",
    pubDate: "2026-08-15T00:00:00.000Z",
  });
  if (JSON.parse(readFileSync(output, "utf8")).version !== version) {
    throw new Error("Release manifest was not written");
  }
  if (manifest.platforms["darwin-aarch64"] !== manifest.platforms["darwin-aarch64-app"]) {
    throw new Error("Generic and app-specific macOS targets must share one artifact");
  }
  if (manifest.platforms["darwin-x86_64"] !== manifest.platforms["darwin-x86_64-app"]) {
    throw new Error("Generic and app-specific Intel macOS targets must share one artifact");
  }
  if (manifest.platforms["windows-x86_64"] !== manifest.platforms["windows-x86_64-nsis"]) {
    throw new Error("Generic and NSIS-specific Windows targets must share one artifact");
  }
  for (const entry of Object.values(manifest.platforms)) {
    if (!entry.url.includes("DSH%20Desk_")) {
      throw new Error(`Release asset URL is not encoded: ${entry.url}`);
    }
  }

  rmSync(join(directory, `${names.at(-1)}.sig`));
  try {
    assembleUpdateManifest({
      artifactDirectory: directory,
      version,
      tag,
      repository: "majiayu000/dsh-desk",
    });
    throw new Error("Release manifest accepted a missing signature");
  } catch (error) {
    if (!String(error.message).includes(`signature is missing for ${basename(names.at(-1))}`)) {
      throw error;
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}

console.log("Release artifact aggregation and updater manifest contracts passed.");
