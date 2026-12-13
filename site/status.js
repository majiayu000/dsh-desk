import {
  findJob,
  formatTimestamp,
  jobState,
  overallState,
  workflowState,
} from "./status-lib.mjs";

const repository = "majiayu000/dsh-desk";
const apiRoot = `https://api.github.com/repos/${repository}`;
const rawRoot = `https://raw.githubusercontent.com/${repository}/main`;
const isChinese = document.documentElement.lang.toLowerCase().startsWith("zh");

const copy = isChinese
  ? {
      states: {
        verified: { label: "已验证", message: "固定运行时的公开检查已通过。", detail: "最近一次公开检查已通过" },
        blocked: { label: "需处理", message: "有一项公开验证需要处理。", detail: "最近一次公开检查未通过" },
        checking: { label: "检查中", message: "公开验证正在运行。", detail: "公开检查正在运行" },
        unknown: { label: "未知", message: "暂时无法加载公开验证记录。", detail: "暂时没有可用的公开记录" },
      },
      ciEvidence: "打开主分支 CI 验证记录",
      candidateEvidence: "打开 npm 候选版本验证记录",
      skipped: "本次检查已跳过",
      incomplete: "部分检查已跳过或缺少记录。",
      candidateFailed: "固定版本三平台检查通过，最新 npm 候选版本未通过。",
      unavailable: "暂无数据",
      noJob: "未找到对应的平台验证记录",
      noCandidate: "未找到候选版本验证记录",
      noCi: "未找到 CI 验证记录",
      notYetReported: "尚未报告",
      commit: "提交",
    }
  : {
      states: {
        verified: { label: "VERIFIED", message: "Pinned runtime checks are green." },
        blocked: { label: "BLOCKED", message: "A public verification check needs attention." },
        checking: { label: "CHECKING", message: "Verification is currently running." },
        unknown: { label: "UNKNOWN", message: "Live evidence could not be loaded." },
      },
      ciEvidence: "Open main CI evidence",
      candidateEvidence: "Open npm candidate evidence",
      skipped: "Check skipped",
      incomplete: "Some checks were skipped or are missing.",
      candidateFailed: "Pinned checks passed on all three platforms. The npm candidate failed.",
      unavailable: "Unavailable",
      noJob: "No job evidence found",
      noCandidate: "No candidate evidence found",
      noCi: "No CI evidence found",
      notYetReported: "Not yet reported",
      commit: "Commit",
    };

const stateCopy = copy.states;

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  return response.json();
}

async function latestRun(workflow) {
  const data = await fetchJson(`${apiRoot}/actions/workflows/${workflow}/runs?branch=main&per_page=1`);
  return data.workflow_runs?.[0] ?? null;
}

function setState(element, state, detail) {
  element.dataset.state = state;
  element.querySelector("[data-status]").textContent = stateCopy[state].label;
  if (detail) element.querySelector("[data-detail]").textContent = detail;
}

function renderJob(element, job, missing, keepFallback = false) {
  const state = jobState(job);
  let detail = missing;
  if (job) detail = isChinese ? stateCopy[state].detail : job.name;
  if (job?.conclusion === "skipped") detail = copy.skipped;
  setState(element, state, detail);
  const link = element.querySelector("a");
  if (job?.html_url) link.href = job.html_url;
  else if (!keepFallback) link.removeAttribute("href");
}

function renderVersion(packageData, catalogData) {
  const desktop = packageData?.version ?? catalogData?.desktopVersion ?? copy.unavailable;
  const harness = packageData?.dependencies?.["@deepseek-ai/dsh"] ?? catalogData?.harnessVersion ?? copy.unavailable;
  document.querySelectorAll("[data-desktop-version]").forEach((element) => {
    element.textContent = desktop;
  });
  document.querySelectorAll("[data-harness-version]").forEach((element) => {
    element.textContent = harness;
  });
}

async function loadRadar() {
  const results = await Promise.allSettled([
    latestRun("compatibility.yml"),
    latestRun("ci.yml"),
    fetchJson(`${rawRoot}/package.json`),
    fetchJson(`${rawRoot}/src/plugin-catalog.json`),
  ]);

  const compatibilityRun = results[0].status === "fulfilled" ? results[0].value : null;
  const ciRun = results[1].status === "fulfilled" ? results[1].value : null;
  const packageData = results[2].status === "fulfilled" ? results[2].value : null;
  const catalogData = results[3].status === "fulfilled" ? results[3].value : null;
  const runJobs = compatibilityRun
    ? await fetchJson(`${apiRoot}/actions/runs/${compatibilityRun.id}/jobs?per_page=100`).catch(() => null)
    : null;

  const jobs = runJobs?.jobs ?? [];
  const platforms = [
    ["macos", findJob(jobs, "macOS-arm64")],
    ["windows", findJob(jobs, "Windows-x64")],
    ["linux", findJob(jobs, "Linux-x64")],
  ];
  const pinnedJobs = platforms.map(([, job]) => job);
  const candidateJob = findJob(jobs, "npm latest candidate");
  // A failed jobs request still leaves workflow-level evidence. A successful
  // response with a missing or skipped check cannot verify that check.
  const state = overallState(compatibilityRun, ciRun, runJobs ? [...pinnedJobs, candidateJob] : []);
  const candidateFailed = compatibilityRun?.status === "completed"
    && compatibilityRun.conclusion === "failure"
    && candidateJob?.conclusion === "failure"
    && workflowState(ciRun) === "verified"
    && pinnedJobs.every((job) => jobState(job) === "verified")
    && jobs.every((job) => job === candidateJob || jobState(job) === "verified");
  const hero = document.querySelector("[data-overall]");
  hero.dataset.state = state;
  hero.querySelector("[data-overall-label]").textContent = stateCopy[state].label;
  let message = stateCopy[state].message;
  if (candidateFailed) message = copy.candidateFailed;
  if (state === "unknown" && runJobs && ciRun) message = copy.incomplete;
  hero.querySelector("[data-overall-message]").textContent = message;

  const ciIsDecisive = (state === "blocked" || state === "checking")
    && workflowState(ciRun) === state && workflowState(compatibilityRun) !== state;
  const evidenceRun = ciIsDecisive ? ciRun : compatibilityRun;
  const evidenceLink = hero.querySelector("a");
  if (candidateFailed && candidateJob.html_url) {
    evidenceLink.href = candidateJob.html_url;
    evidenceLink.ariaLabel = copy.candidateEvidence;
  } else if (evidenceRun?.html_url) {
    evidenceLink.href = evidenceRun.html_url;
    if (ciIsDecisive) evidenceLink.ariaLabel = copy.ciEvidence;
  }

  renderVersion(packageData, catalogData);
  for (const [id, job] of platforms) {
    renderJob(document.querySelector(`[data-platform="${id}"]`), job, copy.noJob);
  }
  renderJob(document.querySelector("[data-candidate]"), candidateJob, copy.noCandidate, true);

  const ci = document.querySelector("[data-ci]");
  setState(ci, workflowState(ciRun), ciRun ? `${copy.commit} ${ciRun.head_sha.slice(0, 7)}` : copy.noCi);
  if (ciRun?.html_url) ci.querySelector("a").href = ciRun.html_url;

  document.querySelector("[data-updated]").textContent = evidenceRun?.updated_at
    ? formatTimestamp(
        evidenceRun.updated_at,
        document.documentElement.lang || navigator.language,
      )
    : copy.notYetReported;
}

export const radarReady = loadRadar().catch((error) => {
  console.error("Failed to render compatibility evidence", error);
  const hero = document.querySelector("[data-overall]");
  hero.dataset.state = "unknown";
  hero.querySelector("[data-overall-label]").textContent = stateCopy.unknown.label;
  hero.querySelector("[data-overall-message]").textContent = stateCopy.unknown.message;
});
