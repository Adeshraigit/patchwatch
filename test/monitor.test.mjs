import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createCollector, describeCollector, getCollectorConfig } from "../src/collector.mjs";
import { PatchWatchMonitor } from "../src/monitor.mjs";
import { JsonStore } from "../src/store.mjs";

const fixturePath = fileURLToPath(new URL("../fixtures/zdi-good.json", import.meta.url));

function testConfig() {
  return {
    mode: "fixture",
    collectorId: null,
    targetUrl: "https://example.test/zdi",
    binary: "brightdata",
    timeoutMs: 5000,
    fixturePath,
    intervalMinutes: 0,
    maxHealAttempts: 2,
  };
}

test("monitor persists runs and keeps the last accepted dataset during degradation", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "patchwatch-monitor-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = testConfig();
  const store = new JsonStore(join(directory, "store.json"), config);
  const monitor = new PatchWatchMonitor({ store, collector: createCollector(config), config });

  let state = await monitor.bootstrap();
  assert.equal(state.latest_run.status, "HEALTHY");
  assert.equal(state.runs.length, 1);
  const acceptedBeforeDegradation = state.accepted_run_id;

  state = await monitor.run({ scenario: "degraded" });
  assert.equal(state.latest_run.status, "DEGRADED");
  assert.equal(state.accepted_run_id, acceptedBeforeDegradation);
  assert.equal(state.runs.length, 2);

  state = await monitor.heal();
  assert.equal(state.latest_run.status, "HEALTHY");
  assert.equal(state.accepted_run_id, state.latest_run.run_id);
  assert.equal(state.runs.length, 3);
  assert.ok(state.events.some((event) => event.type === "HEALING_RECOVERED"));

  const reloaded = await new JsonStore(join(directory, "store.json"), config).read();
  assert.equal(reloaded.runs.length, 3);
  assert.equal(reloaded.accepted_run_id, state.latest_run.run_id);
});

test("collector configuration switches to live mode only when an ID is supplied", () => {
  const fixtureConfig = getCollectorConfig({});
  assert.equal(fixtureConfig.mode, "fixture");

  const liveConfig = getCollectorConfig({
    PATCHWATCH_COLLECTOR_ID: "c_test",
    PATCHWATCH_TARGET_URL: "https://example.test/advisories",
  });
  assert.equal(liveConfig.mode, "brightdata");
  assert.equal(liveConfig.collectorId, "c_test");
  assert.equal(liveConfig.targetUrl, "https://example.test/advisories");
});

test("collector configuration clamps unsafe numeric settings", () => {
  const config = getCollectorConfig({
    PATCHWATCH_INTERVAL_MINUTES: "-1",
    PATCHWATCH_MAX_HEAL_ATTEMPTS: "0.8",
    PATCHWATCH_COLLECTOR_TIMEOUT_MS: "not-a-number",
  });
  assert.equal(config.intervalMinutes, 0);
  assert.equal(config.maxHealAttempts, 2);
  assert.equal(config.timeoutMs, 900000);
});

test("live mode reports when the collector ID is missing", () => {
  const config = getCollectorConfig({ PATCHWATCH_MODE: "brightdata" });
  assert.equal(describeCollector(config).configured, false);
});

test("unknown collector modes fail with a useful configuration error", () => {
  assert.throws(() => getCollectorConfig({ PATCHWATCH_MODE: "unknown" }), /PATCHWATCH_MODE/);
});
