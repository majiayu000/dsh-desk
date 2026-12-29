import {
  findJob,
  formatTimestamp,
  jobState,
  overallState,
  workflowState,
} from "./status-lib.mjs";

const repository = "majiayu000/dsh-desk";
const apiRoot = `https://api.github.com/repos/${repository}`;
const rawRepository = `https://raw.githubusercontent.com/${repository}`;
const rawRoot = `${rawRepository}/main`;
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
      candidateFailed: "此次检查的固定版通过三平台测试，最新 npm 候选版本未通过。",
      pinMismatch: "此次兼容检查针对另一版本，未验证当前仓库固定版。",
      pinUnknown: "无法确认此次兼容检查是否覆盖当前仓库固定版。",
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
      candidateFailed: "This run’s pin passed on all three platforms. The npm candidate failed.",
      pinMismatch: "This run checked a different version. It did not verify the current source pin.",
      pinUnknown: "Could not confirm whether this run covered the current source pin.",
      unavailable: "Unavailable",
      noJob: "No job evidence found",
      noCandidate: "No candidate evidence found",
      noCi: "No CI evidence found",
      notYetReported: "Not yet reported",
      commit: "Commit",
    };

const stateCopy = copy.states;

async function fetchJson(url) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    // Keep the deadline active if the server sends headers but stalls in the body.
    return await response.json();
  } finally {
    clearTimeout(deadline);
  }
}

async function latestRun(workflow, event) {
  const eventFilter = event ? `&event=${encodeURIComponent(event)}` : "";
  const data = await fetchJson(`${apiRoot}/actions/workflows/${workflow}/runs?branch=main&per_page=1${eventFilter}`);
  return data.workflow_runs?.[0] ?? null;
}

function exactPin(manifest) {
  const pin = manifest?.dependencies?.["@deepseek-ai/dsh"];
  return typeof pin === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pin) ? pin : null;
}

async function compatibilityPin(run) {
  // Neither main nor the CI run that controls the headline can identify this checkout.
  if (run?.status !== "completed" || !["success", "failure"].includes(run.conclusion)) return null;
  if (typeof run.head_sha !== "string" || !/^[0-9a-f]{40}$/i.test(run.head_sha)) return null;
  const url = `${rawRepository}/${run.head_sha}/package.json`;
  const manifest = await fetchJson(url).catch(() => null);
  return exactPin(manifest);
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
    latestRun("ci.yml", "push"),
    fetchJson(`${rawRoot}/package.json`),
  ]);

  const compatibilityRun = results[0].status === "fulfilled" ? results[0].value : null;
  const ciRun = results[1].status === "fulfilled" ? results[1].value : null;
  const packageData = results[2].status === "fulfilled" ? results[2].value : null;
  const [runJobs, runPin] = await Promise.all([
    Number.isSafeInteger(compatibilityRun?.run_attempt) && compatibilityRun.run_attempt > 0
      ? fetchJson(`${apiRoot}/actions/runs/${compatibilityRun.id}/attempts/${compatibilityRun.run_attempt}/jobs?per_page=100`).catch(() => null)
      : null,
    compatibilityPin(compatibilityRun),
  ]);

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
  const checkState = overallState(compatibilityRun, ciRun, runJobs ? [...pinnedJobs, candidateJob] : []);
  const sourcePin = exactPin(packageData);
  let pinNotice = "";
  if (compatibilityRun?.status === "completed") {
    if (!sourcePin || !runPin) pinNotice = copy.pinUnknown;
    else if (sourcePin !== runPin) pinNotice = copy.pinMismatch;
  }
  const state = checkState === "verified" && pinNotice ? "unknown" : checkState;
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
  if (checkState === "unknown" && runJobs && ciRun) message = copy.incomplete;
  if (pinNotice) message = checkState === "verified" ? pinNotice : `${message} ${pinNotice}`;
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

  renderVersion(packageData, null);
  document.querySelector("[data-compatibility-pin]").textContent = workflowState(compatibilityRun) === "checking"
    ? stateCopy.checking.label : runPin ?? stateCopy.unknown.label;
  if (compatibilityRun?.html_url) document.querySelector("[data-pin-evidence]").href = compatibilityRun.html_url;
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

  if (packageData?.version == null || packageData?.dependencies?.["@deepseek-ai/dsh"] == null) {
    const catalogData = await fetchJson(`${rawRoot}/src/plugin-catalog.json`).catch(() => null);
    if (catalogData) renderVersion(packageData, catalogData);
  }
}

export const radarReady = loadRadar().catch((error) => {
  console.error("Failed to render compatibility evidence", error);
  const hero = document.querySelector("[data-overall]");
  hero.dataset.state = "unknown";
  hero.querySelector("[data-overall-label]").textContent = stateCopy.unknown.label;
  hero.querySelector("[data-overall-message]").textContent = stateCopy.unknown.message;
});
