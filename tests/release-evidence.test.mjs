import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { renderBuild, renderRelease, replaceBlock, validateEvidence } from "../scripts/lib/release-evidence.mjs";

const recordedEvidence = JSON.parse(readFileSync(new URL("../docs/release-evidence.json", import.meta.url), "utf8"));
const github = "https://github.com/majiayu000/dsh-desk";
const evidence = {
  schemaVersion: 1,
  observedAt: "2026-01-02T00:00:00Z",
  release: {
    tag_name: "v1.2.3-alpha.1", draft: false, published_at: "2026-01-01T00:00:00Z",
    html_url: `${github}/releases/tag/v1.2.3-alpha.1`,
    windows_signing_notice: "The Windows installer is an unsigned alpha build",
    assets: ["aarch64.dmg", "x64.dmg", "x64-setup.exe", "x64-setup.exe.sig", "amd64.AppImage", "amd64.AppImage.sig", "amd64.deb", "amd64.deb.sig"].map((suffix) => ({
      name: `DSH.Desk_1.2.3-alpha.1_${suffix}`, state: "uploaded",
      browser_download_url: `${github}/releases/download/v1.2.3-alpha.1/DSH.Desk_1.2.3-alpha.1_${suffix}`,
    })),
  },
  build: { commit: "a".repeat(40), version: "1.2.3-alpha.1", harnessVersion: "1.2.0" },
  workflow: {
    id: 123, head_sha: "a".repeat(40), status: "completed", conclusion: "success",
    jobs: ["macos-arm64 release bundle", "macos-x64 release bundle", "Publish verified update channel / validate"].map((name, index) => ({
      name, html_url: `${github}/actions/runs/123/job/${index + 1}`, status: "completed", conclusion: "success",
      steps: [{ name: name.startsWith("macos") ? "Verify notarized macOS distribution" : "Validate assets, signatures, and monotonic version", status: "completed", conclusion: "success" }],
    })),
  },
};
const fixture = () => structuredClone(evidence);

test("recorded public release renders the same tag and asset links in both languages", () => {
  for (const language of ["en", "zh"]) {
    const output = renderRelease(evidence, language);
    assert.ok(output.includes(evidence.release.html_url));
    for (const suffix of ["aarch64.dmg", "x64.dmg", "x64-setup.exe", "amd64.AppImage", "amd64.deb"]) {
      assert.ok(output.includes(`_${suffix}`));
    }
    assert.ok(output.includes(evidence.observedAt));
    assert.ok(output.includes(evidence.build.commit));
  }
});

test("recorded Harness pins accept exact build metadata and reject malformed versions", () => {
  for (const pin of ["1.2.3", "0.2.1-rc.5", "1.2.3+001", "1.2.3-rc.1+build.001"]) {
    const copy = fixture();
    copy.build.harnessVersion = pin;
    for (const language of ["en", "zh"]) {
      assert.ok(renderRelease(copy, language).includes(`Harness \`${pin}\``));
    }
  }
  for (const pin of ["01.2.3", "1.02.3", "1.2.03", "1.2.3-01", "1.2.3-rc..1", "1.2.3-rc.", "1.2.3+", "^1.2.3"]) {
    const copy = fixture();
    copy.build.harnessVersion = pin;
    assert.throws(() => validateEvidence(copy), /Harness version must be pinned/, pin);
  }
});

test("draft, unpublished, and mismatched release metadata fail closed", () => {
  for (const [change, message] of [
    [(e) => { e.release.draft = true; }, /Draft/],
    [(e) => { e.release.published_at = null; }, /publication timestamp/],
    [(e) => { e.observedAt = "2020-01-01T00:00:00Z"; }, /predates/],
    [(e) => { e.release.tag_name = "v0.1.0-alpha.13"; }, /match tagged/],
    [(e) => { e.build.harnessVersion = "latest"; }, /pinned/],
    [(e) => { e.workflow.head_sha = "0".repeat(40); }, /tagged source/],
    [(e) => { e.release.html_url += "-different"; }, /Unexpected release URL/],
    [(e) => { e.release.assets[0].browser_download_url += "?wrong"; }, /Unexpected asset URL/],
    [(e) => { e.release.assets[0].name = "DSH.Desk_0.0.0_aarch64.dmg"; }, /Asset version/],
    [(e) => { e.release.assets.push(e.release.assets[0]); }, /Duplicate/],
    [(e) => { e.workflow.jobs.push(e.workflow.jobs[0]); }, /Duplicate release job/],
  ]) {
    const copy = fixture();
    change(copy);
    assert.throws(() => validateEvidence(copy), message);
  }
});

test("publication and observation reject impossible days without changing supported timestamp formats", () => {
  for (const invalid of ["2025-02-29T12:00:00Z", "2024-02-30T12:00:00Z", "2026-04-31T00:00:00+01:00", "2026-01-01T12:00:00+25:00"]) {
    for (const field of ["published_at", "observedAt"]) {
      const e = fixture();
      if (field === "published_at") { e.release.published_at = invalid; e.observedAt = "2027-01-01T00:00:00Z"; }
      else { e.release.published_at = "2020-01-01T00:00:00Z"; e.observedAt = invalid; }
      assert.throws(() => validateEvidence(e), field === "published_at" ? /publication timestamp/ : /observation timestamp/);
    }
  }
  for (const stamp of ["2024-02-29T23:00:00Z", "2000-02-29T12:00:00.123Z", "2024-03-01T00:15:00+01:00", "2024-03-01T00:15:00+0100", "2024-03-01T00:15Z", "2024-03-01T00:15:00"]) {
    const e = fixture(); e.release.published_at = stamp; e.observedAt = stamp;
    assert.equal(validateEvidence(e), e);
  }
  const e = fixture(); e.release.published_at = "2024-03-01T00:15:00+01:00"; e.observedAt = "2024-02-29T23:15:00Z";
  assert.equal(validateEvidence(e), e);
});

test("offset-free release evidence has the same chronology in every host time zone", () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ["Etc/UTC", "America/Los_Angeles", "Asia/Shanghai"]) {
      process.env.TZ = zone;
      const e = fixture();
      for (const [publication, observation] of [
        ["2026-01-01T12:00:00", "2026-01-01T12:30:00Z"],
        ["2026-01-01T12:00:00Z", "2026-01-01T12:30:00"],
        ["1970-01-01T00:00", "1970-01-01T00:00:00Z"],
      ]) {
        e.release.published_at = publication;
        e.observedAt = observation;
        assert.equal(validateEvidence(e), e, zone);
      }
      e.release.published_at = "2026-01-01T12:00:00";
      e.observedAt = "2026-01-01T11:59:59Z";
      assert.throws(() => validateEvidence(e), /predates/, zone);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("missing or unuploaded installers never produce a download link", () => {
  for (const state of ["missing", "uploading"]) {
    const copy = fixture();
    const target = copy.release.assets.find((a) => a.name.endsWith("_aarch64.dmg"));
    if (state === "missing") copy.release.assets = copy.release.assets.filter((a) => a !== target);
    else target.state = state;
    const output = renderRelease(copy);
    assert.ok(!output.includes(`](${target.browser_download_url})`));
    assert.match(output, /DMG: no recorded asset/);
  }
});

test("failed, absent, pending, or skipped workflow evidence never becomes verified signing", () => {
  for (const change of [
    (e) => { e.workflow.conclusion = "failure"; },
    (e) => { e.workflow.status = "in_progress"; e.workflow.conclusion = null; },
    (e) => { e.workflow.jobs = []; },
    (e) => { for (const job of e.workflow.jobs) job.steps[0].conclusion = "skipped"; },
  ]) {
    const copy = fixture(); change(copy);
    const output = renderRelease(copy);
    assert.match(output, /System signing evidence unknown/);
    assert.match(output, /verification unknown/);
    assert.doesNotMatch(output, /passed release CI|Release CI passed/);
  }
});

test("signature sidecar presence and updater success never imply Authenticode signing", () => {
  const copy = fixture();
  assert.match(renderRelease(copy), /Unsigned alpha/);
  copy.release.windows_signing_notice = "";
  assert.match(renderRelease(copy), /Authenticode status unknown/);
  copy.release.assets = copy.release.assets.filter((a) => !a.name.endsWith(".exe.sig"));
  assert.match(renderRelease(copy), /Updater signature evidence incomplete/);
});

test("an unreleased checkout version stays distinct from the observed release", () => {
  const next = { version: "0.2.0-alpha.1", dependencies: { "@deepseek-ai/dsh": "0.2.0-rc.1" } };
  assert.match(renderBuild(next), /0.2.0-alpha.1/);
  assert.doesNotMatch(renderRelease(evidence), /0.2.0-alpha.1/);
});

test("generation is idempotent, repairs current drift, and preserves historical evidence", () => {
  const before = "Current\n<!-- release-evidence:start -->\nalpha.13\n<!-- release-evidence:end -->\nHistory: alpha.12 run 31999103490\n";
  const generated = replaceBlock(before, "release-evidence", renderRelease(evidence));
  assert.ok(!generated.includes("alpha.13"));
  assert.ok(generated.endsWith("History: alpha.12 run 31999103490\n"));
  assert.equal(replaceBlock(generated, "release-evidence", renderRelease(evidence)), generated);
});

test("missing, duplicate, or reversed markers fail rather than hiding documentation drift", () => {
  for (const input of ["", "<!-- release-evidence:start --><!-- release-evidence:start --><!-- release-evidence:end -->", "<!-- release-evidence:end --><!-- release-evidence:start -->"]) {
    assert.throws(() => replaceBlock(input, "release-evidence", "content"));
  }
});

for (const [lineEnding, newline] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
test(`offline CLI rejects stale docs and repairs them idempotently (${lineEnding})`, () => {
  const root = mkdtempSync(join(tmpdir(), "dsh-release-evidence-"));
  try {
    for (const file of ["scripts/release-evidence.mjs", "scripts/lib/release-evidence.mjs", "plugin-verification/exact-version.mjs", "docs/release-evidence.json", "package.json", "README.md", "README.en.md", "docs/compatibility.md"]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      if (file.endsWith(".md")) {
        const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
        writeFileSync(join(root, file), source.replace(/\r?\n/g, newline));
      } else {
        copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
      }
    }
    const readme = join(root, "README.md");
    const original = readFileSync(readme, "utf8");
    writeFileSync(readme, original.replace(recordedEvidence.release.tag_name, "v0.0.0-stale"));
    const run = (...args) => spawnSync(process.execPath, [join(root, "scripts/release-evidence.mjs"), ...args], { encoding: "utf8" });
    const stale = run();
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /README.md: release evidence drift/);
    assert.equal(run("--write").status, 0);
    assert.equal(readFileSync(readme, "utf8"), original);
    assert.equal(run().status, 0);
    assert.equal(run("--write").status, 0);
    assert.equal(readFileSync(readme, "utf8"), original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
}

test("a malformed final document aborts --write before modifying either README", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dsh-release-preflight-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of ["scripts/release-evidence.mjs", "scripts/lib/release-evidence.mjs", "plugin-verification/exact-version.mjs"]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
  }
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/release-evidence.json"), JSON.stringify(fixture()));
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: "1.2.3", dependencies: { "@deepseek-ai/dsh": "1.2.0" } }));
  const stale = ["release-evidence", "build-versions"].map((name) =>
    `<!-- ${name}:start -->\nstale\n<!-- ${name}:end -->`).join("\n") + "\n";
  const documents = ["README.en.md", "README.md", "docs/compatibility.md"];
  const run = (...args) => spawnSync(process.execPath, [join(root, "scripts/release-evidence.mjs"), ...args], { encoding: "utf8" });
  const nested = ["<!-- build-versions:start -->", "<!-- release-evidence:start -->", "stale",
    "<!-- release-evidence:end -->", "<!-- build-versions:end -->"].join("\n");
  for (const [malformed, message] of [
    [stale.replace("<!-- build-versions:end -->", ""), /Expected one <!-- build-versions:end -->/],
    [nested, /Overlapping build-versions markers/],
  ]) {
    const before = [stale, stale, malformed];
    documents.forEach((file, i) => writeFileSync(join(root, file), before[i]));
    const invalid = run("--write");
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, message);
    assert.deepEqual(documents.map((file) => readFileSync(join(root, file), "utf8")), before);
  }
  writeFileSync(join(root, documents[2]), stale);
  assert.equal(run("--write").status, 0);
  assert.equal(run().status, 0);
});
