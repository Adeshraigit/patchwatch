import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

function emptyStore(config) {
  return {
    version: 1,
    created_at: new Date().toISOString(),
    config: {
      mode: config.mode,
      target_url: config.targetUrl,
      collector_configured: config.mode === "fixture" || Boolean(config.collectorId),
      interval_minutes: config.intervalMinutes,
      max_heal_attempts: config.maxHealAttempts,
    },
    baseline: null,
    runs: [],
    events: [],
    latest_run_id: null,
    accepted_run_id: null,
  };
}

export class JsonStore {
  constructor(filePath, config) {
    this.filePath = filePath;
    this.config = config;
  }

  async read() {
    try {
      const value = JSON.parse(await readFile(this.filePath, "utf8"));
      value.config = { ...(value.config || {}), ...emptyStore(this.config).config };
      return value;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return emptyStore(this.config);
    }
  }

  async write(value) {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp-${process.pid}`;
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await rename(temporaryPath, this.filePath);
  }
}

function summarizeDiff(diff = {}) {
  return {
    added: (diff.added || []).map((record) => ({ id: record.external_id, title: record.title })),
    removed: (diff.removed || []).map((record) => ({ id: record.external_id, title: record.title })),
    changed: (diff.changed || []).map((change) => ({ id: change.id, fields: change.fields })),
  };
}

export function createStoredRun({ result, rawRecords, metadata = {} }) {
  const now = new Date().toISOString();
  return {
    run_id: `run_${Date.now()}_${randomUUID().slice(0, 8)}`,
    started_at: metadata.startedAt || now,
    completed_at: now,
    trigger: metadata.trigger || "manual",
    attempt: metadata.attempt || 0,
    mode: metadata.mode || "fixture",
    source: metadata.source || "unknown",
    target_url: metadata.targetUrl || null,
    status: result.status,
    accepted: result.status === "HEALTHY",
    score: result.score,
    record_count: result.record_count,
    coverage: result.coverage,
    thresholds: result.thresholds,
    issues: result.issues,
    warnings: result.warnings,
    duplicate_ids: result.duplicate_ids,
    type_errors: result.type_errors,
    diff: summarizeDiff(result.diff),
    heal_prompt: result.heal_prompt,
    raw_records: rawRecords,
    normalized_records: result.records,
  };
}

export function createEvent({ type, title, detail, tone = "cyan", runId = null }) {
  return {
    event_id: `evt_${Date.now()}_${randomUUID().slice(0, 8)}`,
    created_at: new Date().toISOString(),
    type,
    title,
    detail,
    tone,
    run_id: runId,
  };
}

function publicRun(run) {
  if (!run) return null;
  const { raw_records: _raw, normalized_records: _normalized, ...safeRun } = run;
  return safeRun;
}

export function publicState(store) {
  const latestRun = store.runs.find((run) => run.run_id === store.latest_run_id) || store.runs[0] || null;
  return {
    config: store.config,
    baseline: store.baseline,
    latest_run: publicRun(latestRun),
    accepted_run_id: store.accepted_run_id,
    runs: store.runs.slice(0, 20).map(publicRun),
    events: store.events.slice(0, 30),
  };
}
