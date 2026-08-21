import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_COLLECTOR_TIMEOUT_MS,
  DEFAULT_TARGET_URL,
  getCollectorConfig,
  parseBrightDataOutput,
} from "../src/collector.mjs";

test("collector parser accepts the array and common result envelopes", () => {
  const records = [{ zdi_id: "ZDI-TEST" }];
  assert.deepEqual(parseBrightDataOutput(records), records);
  assert.deepEqual(parseBrightDataOutput({ records }), records);
  assert.deepEqual(parseBrightDataOutput({ data: records }), records);
  assert.deepEqual(parseBrightDataOutput({ result: { data: records } }), records);
  assert.deepEqual(parseBrightDataOutput({ unexpected: true }), []);
});

test("live collector defaults are archive-friendly", () => {
  const config = getCollectorConfig({ PATCHWATCH_COLLECTOR_ID: "c_test" });
  assert.equal(config.mode, "brightdata");
  assert.equal(config.targetUrl, DEFAULT_TARGET_URL);
  assert.equal(config.timeoutMs, DEFAULT_COLLECTOR_TIMEOUT_MS);
});
