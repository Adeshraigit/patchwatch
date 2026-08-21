import { buildBaseline, runPipeline } from "./patchwatch.mjs";
import { createEvent, createStoredRun, publicState } from "./store.mjs";

export class PatchWatchMonitor {
  constructor({ store, collector, config }) {
    this.store = store;
    this.collector = collector;
    this.config = config;
  }

  async getState() {
    return publicState(await this.store.read());
  }

  async bootstrap() {
    const store = await this.store.read();
    if (store.baseline || this.config.mode !== "fixture") return publicState(store);

    const collection = await this.collector.collect({ scenario: "healthy" });
    store.baseline = buildBaseline(collection.records);
    await this.store.write(store);
    return this.run({ trigger: "bootstrap", scenario: "healthy" });
  }

  async run({ trigger = "manual", scenario = "healthy", attempt = 0 } = {}) {
    const store = await this.store.read();
    const startedAt = new Date().toISOString();
    const collection = await this.collector.collect({ scenario });
    const baseline = store.baseline || buildBaseline(collection.records);
    const acceptedRun = store.runs.find((run) => run.run_id === store.accepted_run_id);
    const previousRecords = acceptedRun?.raw_records || null;
    const result = runPipeline(collection.records, baseline, previousRecords);
    const run = createStoredRun({
      result,
      rawRecords: collection.records,
      metadata: {
        attempt,
        mode: collection.mode,
        source: collection.source,
        targetUrl: collection.targetUrl,
        trigger,
        startedAt,
      },
    });

    store.baseline = baseline;
    store.runs.unshift(run);
    store.latest_run_id = run.run_id;
    if (run.accepted) store.accepted_run_id = run.run_id;
    store.events.unshift(createEvent(
      run.accepted
        ? {
            type: "RUN_ACCEPTED",
            title: trigger === "healing" ? "Healing run accepted" : "Collector run accepted",
            detail: `${run.record_count} advisories passed all hard validation gates.`,
            tone: "green",
            runId: run.run_id,
          }
        : {
            type: "RUN_BLOCKED",
            title: run.status === "FAILED" ? "Collector run failed" : "Schema degradation detected",
            detail: `${run.issues.length} hard signal${run.issues.length === 1 ? "" : "s"} blocked publication.`,
            tone: run.status === "FAILED" ? "red" : "amber",
            runId: run.run_id,
          },
    ));
    await this.store.write(store);
    return publicState(store);
  }

  async heal() {
    const store = await this.store.read();
    const latest = store.runs.find((run) => run.run_id === store.latest_run_id) || store.runs[0];
    if (!latest || latest.status === "HEALTHY") return publicState(store);

    const maxAttempts = Math.max(1, this.config.maxHealAttempts || 2);
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const state = await this.run({ trigger: "healing", scenario: "healthy", attempt });
      if (state.latest_run?.status === "HEALTHY") {
        const recovered = await this.store.read();
        recovered.events.unshift(createEvent({
          type: "HEALING_RECOVERED",
          title: "Collector recovered",
          detail: `Healing succeeded on attempt ${attempt}; the recovered run is now the accepted dataset.`,
          tone: "green",
          runId: state.latest_run.run_id,
        }));
        await this.store.write(recovered);
        return publicState(recovered);
      }
    }

    const failed = await this.store.read();
    failed.events.unshift(createEvent({
      type: "HEALING_FAILED",
      title: "Healing exhausted",
      detail: `No healthy output after ${maxAttempts} attempt${maxAttempts === 1 ? "" : "s"}. The previous accepted run remains active.`,
      tone: "red",
    }));
    await this.store.write(failed);
    return publicState(failed);
  }
}
