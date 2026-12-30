import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { mock } from "node:test";
import {
  findJob,
  formatTimestamp,
  jobState,
  overallState,
  workflowState,
} from "../site/status-lib.mjs";

const completed = { status: "completed", conclusion: "success" };
const failed = { status: "completed", conclusion: "failure" };

assert.equal(workflowState(completed), "verified");
assert.equal(workflowState({ status: "in_progress", conclusion: null }), "checking");
assert.equal(workflowState(failed), "blocked");
assert.equal(jobState({ status: "completed", conclusion: "skipped" }), "unknown");
assert.equal(overallState(completed, completed), "verified");
assert.equal(overallState(completed, failed), "blocked");
assert.equal(overallState(null, completed), "unknown");
assert.equal(overallState(completed, null), "unknown");
assert.equal(overallState(completed, completed, [undefined]), "unknown");
assert.equal(findJob([{ name: "Pinned (macOS-arm64)" }], "macos-arm64")?.name, "Pinned (macOS-arm64)");
assert.match(formatTimestamp("2026-08-15T02:00:00Z"), /2026/);

const projectRoot = resolve(import.meta.dirname, "..");
const html = readFileSync(resolve(projectRoot, "site/index.html"), "utf8");
const chineseHtml = readFileSync(resolve(projectRoot, "site/zh-CN/index.html"), "utf8");
const robots = readFileSync(resolve(projectRoot, "site/robots.txt"), "utf8");
const sitemap = readFileSync(resolve(projectRoot, "site/sitemap.xml"), "utf8");
const script = readFileSync(resolve(projectRoot, "site/status.js"), "utf8");
const workflow = readFileSync(resolve(projectRoot, ".github/workflows/pages.yml"), "utf8");

// Read the HTML before status.js runs: its live updates can hide stale source pins.
const manifest = JSON.parse(readFileSync(resolve(projectRoot, "package.json"), "utf8"));
const harnessPin = manifest.dependencies["@deepseek-ai/dsh"];
for (const [locale, page] of [["en", html], ["zh-CN", chineseHtml]]) {
  const markup = page.replace(/<!--[\s\S]*?-->/g, "");
  const versions = Array.from(markup.matchAll(/\sdata-harness-version(?=[\s=>])[^>]*>([^<]*)</gi),
    (match) => match[1].trim());
  assert.ok(markup.includes(`data-compatibility-pin>${locale === "en" ? "Unknown" : "未知"}</dd>`));
  assert.ok(markup.includes('data-pin-evidence href="https://github.com/majiayu000/dsh-desk/actions/workflows/compatibility.yml"'));
  assert.deepEqual(versions, [harnessPin, harnessPin],
    `${locale}: the static hero and radar must match the @deepseek-ai/dsh pin in package.json`);
}

for (const marker of ["data-overall", "data-platform=\"macos\"", "data-platform=\"windows\"", "data-platform=\"linux\"", "data-candidate", "data-ci"]) {
  assert.ok(html.includes(marker), `status page is missing ${marker}`);
}
assert.ok(script.includes("api.github.com/repos/"), "status page does not use public GitHub evidence");
assert.ok(html.includes('hreflang="zh-CN"'), "English page does not link to the Chinese page");
assert.ok(chineseHtml.includes('<html lang="zh-CN">'), "Chinese page does not declare its language");
assert.ok(chineseHtml.includes('hreflang="en"'), "Chinese page does not link to the English page");
assert.ok(robots.includes("Sitemap: https://www.dshdesk.com/sitemap.xml"), "robots.txt does not advertise the canonical sitemap");
for (const url of ["https://www.dshdesk.com/", "https://www.dshdesk.com/zh-CN/"]) {
  assert.ok(sitemap.includes(`<loc>${url}</loc>`), `sitemap is missing ${url}`);
}
for (const marker of ["data-overall", "data-platform=\"macos\"", "data-platform=\"windows\"", "data-platform=\"linux\"", "data-candidate", "data-ci"]) {
  assert.ok(chineseHtml.includes(marker), `Chinese status page is missing ${marker}`);
}
assert.ok(script.includes("document.documentElement.lang"), "status copy is not localized by page language");
assert.ok(workflow.includes("actions/deploy-pages@v5"), "Pages workflow does not deploy the site");

class FakeElement {
  constructor(children = {}) {
    this.children = children;
    this.dataset = {};
    this.textContent = "";
    this.href = "fallback";
  }

  querySelector(selector) {
    return this.children[selector];
  }

  removeAttribute(name) {
    if (name === "href") delete this.href;
  }
}

function stateCard() {
  return new FakeElement({
    "[data-status]": new FakeElement(),
    "[data-detail]": new FakeElement(),
    a: new FakeElement(),
  });
}

function radarDocument(lang) {
  const overall = new FakeElement({
    "[data-overall-label]": new FakeElement(),
    "[data-overall-message]": new FakeElement(),
    a: new FakeElement(),
  });
  const platforms = {
    macos: stateCard(),
    windows: stateCard(),
    linux: stateCard(),
  };
  const candidate = stateCard();
  const ci = stateCard();
  const updated = new FakeElement();
  const runPin = new FakeElement();
  const pinEvidence = new FakeElement();
  const desktopVersions = [new FakeElement(), new FakeElement()];
  const harnessVersions = [new FakeElement(), new FakeElement()];
  const selectors = new Map([
    ["[data-overall]", overall],
    ['[data-platform="macos"]', platforms.macos],
    ['[data-platform="windows"]', platforms.windows],
    ['[data-platform="linux"]', platforms.linux],
    ["[data-candidate]", candidate],
    ["[data-ci]", ci],
    ["[data-updated]", updated],
    ["[data-compatibility-pin]", runPin],
    ["[data-pin-evidence]", pinEvidence],
  ]);

  return {
    document: {
      documentElement: { lang },
      querySelector: (selector) => selectors.get(selector),
      querySelectorAll: (selector) => {
        if (selector === "[data-desktop-version]") return desktopVersions;
        if (selector === "[data-harness-version]") return harnessVersions;
        return [];
      },
    },
    refs: { overall, platforms, candidate, ci, updated, desktopVersions, harnessVersions, runPin, pinEvidence },
  };
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

async function renderScenario(name, lang, fetchImplementation) {
  const { document, refs } = radarDocument(lang);
  globalThis.document = document;
  globalThis.fetch = fetchImplementation;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { language: lang },
  });
  const moduleUrl = new URL("../site/status.js", import.meta.url);
  moduleUrl.searchParams.set("scenario", name);
  const { radarReady } = await import(moduleUrl.href);
  await radarReady;
  return refs;
}

const compatibilityRun = {
  id: 101,
  run_attempt: 1,
  head_sha: "1".repeat(40),
  status: "completed",
  conclusion: "success",
  updated_at: "2026-08-15T02:00:00Z",
  html_url: "https://example.test/compatibility/101",
};
const ciRun = {
  id: 202,
  status: "completed",
  conclusion: "success",
  head_sha: "abcdef0" + "2".repeat(33),
  updated_at: "2026-08-16T03:15:00Z",
  html_url: "https://example.test/ci/202",
};
const successfulJobs = [
  "macOS-arm64 contract",
  "Windows-x64 contract",
  "Linux-x64 contract",
  "npm latest candidate",
].map((name, index) => ({
  name,
  status: "completed",
  conclusion: "success",
  html_url: `https://example.test/jobs/${index}`,
}));

function successfulFetch(url) {
  if (url.includes("compatibility.yml/runs")) return jsonResponse({ workflow_runs: [compatibilityRun] });
  if (url.includes("ci.yml/runs")) return jsonResponse({ workflow_runs: [ciRun] });
  if (url.includes("/actions/runs/101/attempts/1/jobs")) return jsonResponse({ jobs: successfulJobs });
  if (url.endsWith("/main/package.json") || url.endsWith(`/${compatibilityRun.head_sha}/package.json`)) {
    return jsonResponse({ version: "0.1.0-test", dependencies: { "@deepseek-ai/dsh": "0.1.0-rc.test" } });
  }
  if (url.endsWith("/src/plugin-catalog.json")) {
    return jsonResponse({ desktopVersion: "catalog-desktop", harnessVersion: "catalog-harness" });
  }
  throw new Error(`Unexpected test URL: ${url}`);
}

const successfulEnglish = await renderScenario("successful-english", "en", successfulFetch);
assert.equal(successfulEnglish.overall.dataset.state, "verified");
assert.equal(successfulEnglish.overall.querySelector("[data-overall-label]").textContent, "VERIFIED");
assert.equal(successfulEnglish.platforms.windows.querySelector("[data-detail]").textContent, "Windows-x64 contract");
assert.equal(successfulEnglish.candidate.querySelector("a").href, "https://example.test/jobs/3");
assert.equal(successfulEnglish.ci.querySelector("[data-detail]").textContent, "Commit abcdef0");
assert.equal(successfulEnglish.desktopVersions[0].textContent, "0.1.0-test");
assert.deepEqual(successfulEnglish.harnessVersions.map((el) => el.textContent), ["0.1.0-rc.test", "0.1.0-rc.test"]);
assert.match(successfulEnglish.updated.textContent, /2026/);

for (const lang of ["en", "zh-CN"]) {
  const runManifest = `https://raw.githubusercontent.com/majiayu000/dsh-desk/${compatibilityRun.head_sha}/package.json`;
  const unknown = lang === "en" ? "UNKNOWN" : "未知";
  const checking = lang === "en" ? "CHECKING" : "检查中";
  const oldPin = "0.2.1-rc.5";
  const newPin = "0.2.2-rc.5";
  for (const [name, expectedState, expectedPin] of [
    ["equal", "verified", oldPin],
    ["changed", "unknown", oldPin],
    ["missing-manifest", "unknown", unknown],
    ["no-dependency", "unknown", unknown],
    ["range", "unknown", unknown],
    ["bad-sha", "unknown", unknown],
    ["pending", "checking", checking],
    ["ci-blocked", "blocked", oldPin],
    ["ci-running", "checking", oldPin],
    ["source-unavailable", "unknown", oldPin],
  ]) {
    const requested = [];
    const ciDecides = name.startsWith("ci-");
    const source = name === "equal" ? oldPin : newPin;
    const result = await renderScenario(`${lang}-pin-${name}`, lang, (url) => {
      if (url.includes("compatibility.yml/runs")) {
        const run = { ...compatibilityRun };
        if (name === "bad-sha") run.head_sha = "main";
        if (name === "pending") Object.assign(run, { status: "in_progress", conclusion: null });
        return jsonResponse({ workflow_runs: [run] });
      }
      if (ciDecides && url.includes("ci.yml/runs")) {
        const outcome = name === "ci-blocked" ? failed : { status: "queued", conclusion: null };
        return jsonResponse({ workflow_runs: [{ ...ciRun, ...outcome }] });
      }
      if (url.endsWith("/package.json")) {
        requested.push(url);
        if (url.endsWith("/main/package.json")) {
          if (name === "source-unavailable") return jsonResponse({}, 503);
          return jsonResponse({ dependencies: { "@deepseek-ai/dsh": source } });
        }
        if (url === runManifest) {
          if (name === "missing-manifest") return jsonResponse({}, 404);
          if (name === "no-dependency") return jsonResponse({ dependencies: {} });
          return jsonResponse({ dependencies: { "@deepseek-ai/dsh": name === "range" ? "^0.2.1" : oldPin } });
        }
      }
      return successfulFetch(url);
    });
    assert.deepEqual(requested.slice(1), ["bad-sha", "pending"].includes(name) ? [] : [runManifest], name);
    assert.equal(result.runPin.textContent, expectedPin, name);
    assert.equal(result.harnessVersions[1].textContent, name === "source-unavailable" ? "catalog-harness" : source);
    assert.equal(result.pinEvidence.href, compatibilityRun.html_url);
    assert.equal(result.overall.dataset.state, expectedState, name);
    assert.equal(result.overall.querySelector("a").href, ciDecides ? ciRun.html_url : compatibilityRun.html_url);
    const message = result.overall.querySelector("[data-overall-message]").textContent;
    if (name === "changed" || ciDecides) {
      assert.match(message, lang === "en" ? /did not verify the current source pin/ : /未验证当前仓库固定版/);
    } else if (expectedState === "unknown") {
      assert.match(message, lang === "en" ? /Could not confirm/ : /无法确认/);
    }
  }

  // A rerun can start between reading the workflow record and fetching its jobs.
  const attempt = await renderScenario(`rerun-jobs-${lang}`, lang, (url) => {
    if (url.includes("compatibility.yml/runs")) {
      return jsonResponse({ workflow_runs: [{ ...compatibilityRun, ...failed, run_attempt: 2 }] });
    }
    if (url.includes("/attempts/2/jobs?")) {
      return jsonResponse({ jobs: successfulJobs.map((job, i) => i === 0
        ? { ...job, ...failed, html_url: "https://example.test/attempt-2/macos" } : job) });
    }
    if (url.includes("/jobs?")) return jsonResponse({ jobs: successfulJobs });
    return successfulFetch(url);
  });
  assert.equal(attempt.platforms.macos.dataset.state, "blocked");
  assert.equal(attempt.platforms.macos.querySelector("a").href, "https://example.test/attempt-2/macos");

  const skipped = await renderScenario(`skipped-${lang}`, lang, (url) => {
    if (url.includes("/jobs?")) {
      return jsonResponse({ jobs: successfulJobs.map((job, i) =>
        i === 1 ? { ...job, conclusion: "skipped" } : job) });
    }
    return successfulFetch(url);
  });
  assert.equal(skipped.overall.dataset.state, "unknown");
  assert.equal(skipped.platforms.windows.dataset.state, "unknown");
  assert.equal(skipped.platforms.windows.querySelector("[data-detail]").textContent,
    lang === "en" ? "Check skipped" : "本次检查已跳过");

  const candidateFailure = await renderScenario(`candidate-failed-${lang}`, lang, (url) => {
    if (url.includes("compatibility.yml/runs")) {
      return jsonResponse({ workflow_runs: [{ ...compatibilityRun, ...failed }] });
    }
    if (url.includes("/jobs?")) {
      return jsonResponse({ jobs: successfulJobs.map((job, i) => i === 3 ? { ...job, ...failed } : job) });
    }
    return successfulFetch(url);
  });
  assert.equal(candidateFailure.overall.dataset.state, "blocked");
  assert.equal(candidateFailure.runPin.textContent, "0.1.0-rc.test");
  assert.equal(candidateFailure.pinEvidence.href, compatibilityRun.html_url);
  assert.equal(candidateFailure.overall.querySelector("a").href, successfulJobs[3].html_url);
  assert.equal(candidateFailure.overall.querySelector("a").ariaLabel,
    lang === "en" ? "Open npm candidate evidence" : "打开 npm 候选版本验证记录");
  assert.match(candidateFailure.overall.querySelector("[data-overall-message]").textContent,
    lang === "en" ? /npm candidate failed/ : /npm 候选版本未通过/);
}

// Hold a real fetch phase open, including the response body for the main manifest.
// Advance a synthetic clock so the suite never has to wait eight real seconds.
for (const [lang, stalled, afterHeaders] of [
  ["en", "/main/package.json", true],
  ["zh-CN", "/actions/runs/101/attempts/1/jobs", false],
  ["en", "compatibility.yml/runs", false],
]) {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const waiting = Promise.withResolvers();
    const rendering = renderScenario(`stalled-${lang}-${stalled}`, lang, (url, { signal }) => {
      if (url.includes(stalled)) {
        const stall = () => new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
          waiting.resolve(signal);
        });
        return afterHeaders ? { ok: true, json: stall } : stall();
      }
      if (url.includes("ci.yml/runs")) return jsonResponse({ workflow_runs: [{ ...ciRun, ...failed }] });
      return successfulFetch(url);
    });
    const signal = await waiting.promise;
    assert.ok(signal, `stalled request has no deadline: ${stalled}`);
    mock.timers.tick(8000);
    assert.equal(signal.aborted, true, stalled);
    const result = await rendering;
    assert.equal(result.overall.dataset.state, "blocked");
    assert.equal(result.ci.dataset.state, "blocked");
    assert.equal(result.overall.querySelector("a").href, ciRun.html_url);
    if (afterHeaders) assert.equal(result.desktopVersions[0].textContent, "catalog-desktop");
    else assert.equal(result.platforms.windows.dataset.state, "unknown");
  } finally {
    mock.timers.reset();
  }
}

for (const [label, prOutcome, pushOutcome, expected] of [
  ["failed-pr", failed, completed, "verified"],
  ["failed-push", completed, failed, "blocked"],
]) {
  // A fork PR and the main-branch push can both report head_branch=main.
  const runs = [
    { ...ciRun, ...prOutcome, event: "pull_request", head_branch: "main",
      head_sha: "f".repeat(40), html_url: "https://example.test/ci/fork-pr" },
    { ...ciRun, ...pushOutcome, event: "push", head_branch: "main" },
  ];
  const result = await renderScenario(`main-push-${label}`, "en", (url) => {
    if (!url.includes("ci.yml/runs")) return successfulFetch(url);
    const query = new URL(url).searchParams;
    const matches = runs.filter((run) => run.head_branch === query.get("branch")
      && (!query.has("event") || run.event === query.get("event")));
    return jsonResponse({ workflow_runs: matches.slice(0, Number(query.get("per_page"))) });
  });
  assert.equal(result.ci.dataset.state, expected, label);
  assert.equal(result.ci.querySelector("a").href, ciRun.html_url, label);
  assert.equal(result.ci.querySelector("[data-detail]").textContent, "Commit abcdef0", label);
  assert.equal(result.overall.dataset.state, expected, label);
  assert.equal(result.overall.querySelector("a").href,
    expected === "blocked" ? ciRun.html_url : compatibilityRun.html_url, label);
}

const failedCi = await renderScenario("failed-ci", "en", (url) => {
  if (url.includes("ci.yml/runs")) return jsonResponse({ workflow_runs: [{ ...ciRun, ...failed }] });
  return successfulFetch(url);
});
assert.equal(failedCi.overall.dataset.state, "blocked");
assert.equal(failedCi.overall.querySelector("a").href, ciRun.html_url);
assert.equal(failedCi.overall.querySelector("a").ariaLabel, "Open main CI evidence");
assert.equal(failedCi.updated.textContent, formatTimestamp(ciRun.updated_at, "en"));

const mixedFailure = await renderScenario("mixed-failure", "en", (url) => {
  if (url.includes("compatibility.yml/runs")) {
    return jsonResponse({ workflow_runs: [{ ...compatibilityRun, ...failed }] });
  }
  if (url.includes("/jobs?")) {
    return jsonResponse({ jobs: successfulJobs.map((job, i) => i >= 2 ? { ...job, ...failed } : job) });
  }
  return successfulFetch(url);
});
assert.equal(mixedFailure.overall.querySelector("a").href, compatibilityRun.html_url);
assert.doesNotMatch(mixedFailure.overall.querySelector("[data-overall-message]").textContent, /Pinned checks passed/);

const missingChinese = await renderScenario("missing-chinese", "zh-CN", (url) => {
  if (url.includes("/actions/workflows/")) return jsonResponse({ workflow_runs: [] });
  if (url.endsWith("/package.json")) return jsonResponse({ version: "0.1.0-test", dependencies: {} });
  if (url.endsWith("/src/plugin-catalog.json")) return jsonResponse({ harnessVersion: "0.1.0-rc.test" });
  throw new Error(`Unexpected test URL: ${url}`);
});
assert.equal(missingChinese.overall.querySelector("[data-overall-label]").textContent, "未知");
assert.equal(missingChinese.platforms.macos.querySelector("[data-detail]").textContent, "未找到对应的平台验证记录");
assert.deepEqual(missingChinese.harnessVersions.map((el) => el.textContent), ["0.1.0-rc.test", "0.1.0-rc.test"]);
assert.equal(missingChinese.updated.textContent, "尚未报告");
assert.ok(!missingChinese.updated.textContent.includes("Not yet"));

const failedJobs = await renderScenario("failed-jobs", "en", (url) => {
  if (url.includes("/actions/runs/101/attempts/1/jobs")) return jsonResponse({}, 503);
  return successfulFetch(url);
});
assert.equal(failedJobs.overall.dataset.state, "verified");
assert.equal(failedJobs.platforms.windows.dataset.state, "unknown");
assert.equal(failedJobs.platforms.windows.querySelector("[data-detail]").textContent, "No job evidence found");

const totalFailure = await renderScenario(
  "total-fetch-failure",
  "zh-CN",
  () => jsonResponse({ message: "upstream unavailable" }, 503),
);
assert.equal(totalFailure.overall.dataset.state, "unknown");
assert.equal(totalFailure.overall.querySelector("[data-overall-message]").textContent, "暂时无法加载公开验证记录。");
assert.equal(totalFailure.runPin.textContent, "未知");
assert.equal(totalFailure.desktopVersions[0].textContent, "暂无数据");
assert.deepEqual(totalFailure.harnessVersions.map((el) => el.textContent), ["暂无数据", "暂无数据"]);
assert.equal(totalFailure.updated.textContent, "尚未报告");

const originalConsoleError = console.error;
const loggedErrors = [];
console.error = (...values) => loggedErrors.push(values);
try {
  const malformedCi = await renderScenario("localized-error", "zh-CN", (url) => {
    if (url.includes("ci.yml/runs")) {
      return jsonResponse({ workflow_runs: [{ ...ciRun, head_sha: null }] });
    }
    return successfulFetch(url);
  });
  assert.equal(malformedCi.overall.dataset.state, "unknown");
  assert.equal(malformedCi.overall.querySelector("[data-overall-message]").textContent, "暂时无法加载公开验证记录。");
  assert.equal(loggedErrors.length, 1);
} finally {
  console.error = originalConsoleError;
}

for (const lang of ["en", "zh-CN"]) {
  let catalogRequests = 0;
  const complete = await renderScenario(`catalog-not-needed-${lang}`, lang, (url) => {
    if (url.endsWith("/src/plugin-catalog.json")) catalogRequests++;
    return successfulFetch(url);
  });
  assert.equal(complete.overall.dataset.state, "verified");
  assert.equal(catalogRequests, 0);

  const partial = await renderScenario(`catalog-after-render-${lang}`, lang, (url) => {
    if (url.endsWith("/main/package.json")) {
      return jsonResponse({ dependencies: { "@deepseek-ai/dsh": "0.1.0-rc.test" } });
    }
    if (url.endsWith("/src/plugin-catalog.json")) {
      catalogRequests++;
      assert.equal(globalThis.document.querySelector("[data-overall]").dataset.state, "verified");
      assert.match(globalThis.document.querySelector("[data-ci]").querySelector("[data-detail]").textContent, /abcdef0/);
    }
    return successfulFetch(url);
  });
  assert.equal(catalogRequests, 1);
  assert.equal(partial.desktopVersions[0].textContent, "catalog-desktop");
  assert.equal(partial.harnessVersions[0].textContent, "0.1.0-rc.test");
}

console.log(JSON.stringify({
  signals: [
    {
      signal_type: "compatibility_radar_contract",
      signal: { status: "passed", states: ["verified", "blocked", "checking", "unknown"] },
      reason: "Status derivation, localized rendering, failure fallbacks, and Pages deployment contract are verified.",
    },
  ],
}, null, 2));
