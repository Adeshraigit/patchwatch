import { fieldLabel } from "/src/patchwatch.mjs";

const $ = (selector) => document.querySelector(selector);
const FIELD_ORDER = ["external_id", "title", "product", "cve", "cvss_score", "published_at", "updated_at", "source_url"];

const state = {
  config: null,
  baseline: null,
  result: null,
  runs: [],
  events: [],
  phase: "loading",
  error: null,
};

function statusText(status = "NOT_RUN") {
  return status.charAt(0) + status.slice(1).toLowerCase();
}

function toneForStatus(status) {
  if (status === "HEALTHY") return "green";
  if (status === "FAILED") return "red";
  return "amber";
}

function formatPercent(ratio) {
  return `${Math.round((ratio || 0) * 100)}%`;
}

function formatTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value));
}

function formatDate(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function applyState(payload) {
  state.config = payload.config || state.config;
  state.baseline = payload.baseline || state.baseline;
  state.result = payload.latest_run || null;
  state.runs = payload.runs || [];
  state.events = payload.events || [];
  state.error = null;
}

async function getState() {
  const response = await fetch("/api/state", { cache: "no-store" });
  if (!response.ok) throw new Error(`Unable to load PatchWatch state (${response.status})`);
  return response.json();
}

async function postJson(path, body = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `PatchWatch request failed (${response.status})`);
  return payload;
}

function renderCollectorMeta() {
  const brightData = state.config?.mode === "brightdata";
  const modeLabel = brightData ? "Bright Data" : "Local demo";
  const environment = $("#environmentPill");
  const sidebarNote = $("#sidebarNote");
  const collectorStatus = $("#collectorStatus");
  const sourceLabel = $("#sourceLabel");
  if (environment) environment.innerHTML = `<span class="pulse-dot"></span>${modeLabel}`;
  if (sidebarNote) sidebarNote.textContent = brightData
    ? "Live collector mode is configured. Runs remain blocked until validation accepts the output."
    : "Fixture mode is active. Configure PATCHWATCH_COLLECTOR_ID to use the live Bright Data path.";
  if (collectorStatus) collectorStatus.innerHTML = `<span class="pulse-dot"></span>${brightData ? "Live collector configured" : "Collector connected"}`;
  if (sourceLabel) sourceLabel.textContent = brightData ? "Source: live Bright Data collector" : "Source: ZDI Published Advisories 2026 fixture";
}

function renderStats() {
  const result = state.result;
  const status = state.phase === "healing" ? "HEALING" : state.phase === "running" ? "RUNNING" : result?.status || "NOT_RUN";
  $("#statStatus").textContent = statusText(status);
  $("#statStatusFoot").textContent = status === "HEALTHY" ? "No quality issues detected" : status === "HEALING" ? "Restoring trusted output" : status === "NOT_RUN" ? "Waiting for first run" : "Review the validation signals";
  $("#statRecords").textContent = result ? `${result.record_count}` : "—";
  $("#statRecordsFoot").textContent = state.baseline ? `${state.baseline.record_count} in known-good baseline` : "Baseline created on first run";
  $("#statScore").textContent = result ? `${result.score}%` : "—";
  $("#statScoreFoot").textContent = result?.warnings?.length ? `${result.warnings.length} warning${result.warnings.length === 1 ? "" : "s"} · hard gates pass` : "Weighted schema confidence";
  $("#statLastRun").textContent = formatTime(result?.completed_at);
  $("#statLastRunFoot").textContent = result ? `${result.trigger} · ${result.run_id.slice(0, 15)}…` : "No persisted run yet";
}

function renderCoverage() {
  const result = state.result;
  const baseline = state.baseline;
  const rows = $("#coverageRows");
  rows.replaceChildren();
  if (!result || !baseline) {
    $("#validationNote").className = "validation-note";
    $("#validationNote").textContent = state.error || "Run the collector to create the first validation record.";
    $("#coverageBadge").textContent = "NOT RUN";
    return;
  }

  for (const field of FIELD_ORDER) {
    const current = result.coverage[field]?.ratio || 0;
    const base = baseline.coverage[field]?.ratio || 0;
    const hardFailure = result.issues.some((issue) => issue.field === field);
    const warning = result.warnings.some((issue) => issue.field === field);
    const signal = hardFailure ? "fail" : warning ? "warn" : "pass";
    const row = document.createElement("tr");
    row.innerHTML = `<td class="coverage-field">${fieldLabel(field)}<span class="coverage-sub">${field}</span></td><td class="coverage-current">${formatPercent(current)}</td><td class="coverage-baseline">${formatPercent(base)}</td><td><span class="signal ${signal}">${signal === "pass" ? "PASS" : signal === "warn" ? "WARN" : "FAIL"}</span></td>`;
    rows.append(row);
  }

  const note = $("#validationNote");
  const status = result.status.toLowerCase();
  note.className = `validation-note ${status === "healthy" ? "" : status}`;
  if (result.status === "HEALTHY") {
    note.textContent = "All hard gates passed. This run is safe to normalize and publish downstream.";
  } else {
    const firstIssue = result.issues[0] || result.warnings[0];
    note.textContent = firstIssue ? `${result.status === "FAILED" ? "Run blocked" : "Run held for review"}: ${firstIssue.message}` : "The run needs review before publication.";
  }
  $("#coverageBadge").textContent = result.status === "HEALTHY" ? "ACCEPTED" : result.status;
}

function renderHealth() {
  const result = state.result;
  const displayedStatus = state.phase === "healing" ? "HEALING" : state.phase === "running" ? "RUNNING" : result?.status || "NOT RUN";
  const tone = toneForStatus(result?.status || "DEGRADED");
  const orb = $("#healthOrb");
  orb.className = `health-orb ${tone}`;
  orb.style.setProperty("--health-angle", `${Math.max(0, Math.min(360, result?.score || 0)) * 3.6}deg`);
  $("#healthScore").textContent = result ? `${result.score}%` : "—";
  $("#healthStatus").textContent = displayedStatus;
  $("#healthStatus").style.color = tone === "green" ? "var(--green)" : tone === "red" ? "var(--red)" : "var(--amber)";
  $("#healthSummary").textContent = state.phase === "healing"
    ? "Re-running the collector and validating recovered output."
    : result?.status === "HEALTHY"
      ? `${result.record_count} advisories passed the validation contract.`
      : result?.status === "FAILED"
        ? "The collector returned no publishable records."
        : result
          ? `${result.issues.length} hard signal${result.issues.length === 1 ? "" : "s"} ${result.issues.length === 1 ? "needs" : "need"} healing before publish.`
          : "Run the collector to evaluate its output.";
  $("#runId").textContent = result ? `RUN ${result.run_id.slice(-8).toUpperCase()}` : "RUN —";
  $("#healButton").disabled = state.phase !== "idle" || !result || result.status === "HEALTHY";

  const decisionList = $("#decisionList");
  decisionList.replaceChildren();
  const decisions = result
    ? [
        [result.duplicate_ids === 0, result.duplicate_ids === 0 ? "Unique advisory IDs" : `${result.duplicate_ids} duplicate advisory IDs`],
        [result.type_errors === 0, result.type_errors === 0 ? "Types, dates, and CVSS ranges" : `${result.type_errors} type or range errors`],
        [result.issues.length === 0, result.issues.length === 0 ? "Required-field thresholds" : `${result.issues.length} required-field threshold${result.issues.length === 1 ? "" : "s"} missed`],
      ]
    : [];
  for (const [passed, text] of decisions) {
    const item = document.createElement("div");
    item.className = `decision-item ${passed ? "" : result.status === "FAILED" ? "fail" : "warn"}`;
    item.innerHTML = `<span>${passed ? "✓" : "!"}</span>${text}`;
    decisionList.append(item);
  }
}

function renderActivity() {
  const list = $("#activityList");
  list.replaceChildren();
  if (!state.events.length) {
    list.innerHTML = '<div class="empty-state">No events yet. The first run will appear here.</div>';
    return;
  }
  for (const event of state.events) {
    const item = document.createElement("div");
    item.className = "activity-item";
    item.innerHTML = `<span class="activity-dot ${event.tone}"></span><div><div class="activity-title">${event.title}</div><div class="activity-detail">${event.detail}</div></div><span class="activity-time">${formatTime(event.created_at)}</span>`;
    list.append(item);
  }
}

function renderChanges() {
  const list = $("#changeList");
  list.replaceChildren();
  const diff = state.result?.diff;
  const changes = [
    ...(diff?.added || []).map((record) => ({ type: "new", label: "NEW", title: record.id, detail: record.title || "New advisory detected." })),
    ...(diff?.changed || []).map((change) => ({ type: "changed", label: "Δ", title: change.id, detail: `Changed: ${change.fields.map(fieldLabel).join(", ")}` })),
    ...(diff?.removed || []).map((record) => ({ type: "changed", label: "GONE", title: record.id, detail: "Present in the previous accepted run but missing now." })),
  ];
  $("#changeCount").textContent = `${changes.length} change${changes.length === 1 ? "" : "s"}`;
  if (!changes.length) {
    list.innerHTML = '<div class="empty-state">No changes between the previous accepted run and this run.</div>';
    return;
  }
  for (const change of changes.slice(0, 5)) {
    const item = document.createElement("div");
    item.className = "change-item";
    item.innerHTML = `<span class="change-severity ${change.type}">${change.label}</span><div><div class="change-title">${change.title}</div><div class="change-detail">${change.detail}</div></div>`;
    list.append(item);
  }
}

function renderHistory() {
  const rows = $("#runHistoryRows");
  if (!rows) return;
  rows.replaceChildren();
  if (!state.runs.length) {
    rows.innerHTML = '<tr><td colspan="6" class="history-empty">No persisted runs yet.</td></tr>';
    return;
  }
  for (const run of state.runs) {
    const row = document.createElement("tr");
    const statusClass = run.status === "HEALTHY" ? "pass" : run.status === "FAILED" ? "fail" : "warn";
    row.innerHTML = `<td class="history-run">${run.run_id.slice(-12)}</td><td>${formatDate(run.completed_at)}</td><td>${run.trigger}</td><td><span class="signal ${statusClass}">${run.status}</span></td><td>${run.score}%</td><td>${run.record_count}</td>`;
    rows.append(row);
  }
}

function renderPrompt() {
  const wrap = $("#healPromptWrap");
  const prompt = $("#healPrompt");
  if (state.result?.heal_prompt) {
    wrap.hidden = false;
    prompt.textContent = state.result.heal_prompt;
  } else {
    wrap.hidden = true;
    prompt.textContent = "";
  }
}

function render() {
  renderCollectorMeta();
  renderStats();
  renderCoverage();
  renderHealth();
  renderActivity();
  renderChanges();
  renderHistory();
  renderPrompt();
}

async function runScenario(scenario) {
  if (state.phase !== "idle") return;
  state.phase = "running";
  render();
  try {
    applyState(await postJson("/api/run", { scenario }));
  } catch (error) {
    state.error = error.message;
  } finally {
    state.phase = "idle";
    render();
  }
}

async function heal() {
  if (state.phase !== "idle" || !state.result || state.result.status === "HEALTHY") return;
  state.phase = "healing";
  render();
  try {
    applyState(await postJson("/api/heal"));
  } catch (error) {
    state.error = error.message;
  } finally {
    state.phase = "idle";
    render();
  }
}

document.addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "healthy") runScenario("healthy");
  if (action === "degraded") runScenario("degraded");
  if (action === "heal") heal();
});

async function init() {
  try {
    applyState(await getState());
  } catch (error) {
    state.error = error.message;
  } finally {
    state.phase = "idle";
    render();
  }
}

init();
