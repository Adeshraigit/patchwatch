import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  buildBaseline,
  buildHealPrompt,
  diffRecords,
  normalizeAdvisory,
  runPipeline,
  simulateDegradation,
  validateRun,
} from "../src/patchwatch.mjs";

const fixture = JSON.parse(await readFile(new URL("../fixtures/zdi-good.json", import.meta.url), "utf8"));
const baseline = buildBaseline(fixture);

test("the known-good fixture passes the validation contract", () => {
  const result = validateRun(fixture, baseline);
  assert.equal(result.status, "HEALTHY");
  assert.equal(result.record_count, 8);
  assert.equal(result.coverage.external_id.ratio, 1);
  assert.equal(result.coverage.source_url.ratio, 1);
  assert.equal(result.issues.length, 0);
});

test("the degraded fixture is held before publication", () => {
  const degraded = simulateDegradation(fixture);
  const result = runPipeline(degraded, baseline, fixture);
  assert.equal(result.status, "DEGRADED");
  assert.ok(result.issues.some((issue) => issue.field === "title"));
  assert.ok(result.issues.some((issue) => issue.field === "product"));
  assert.match(result.heal_prompt, /collector-healing request/i);
});

test("normalization accepts the collector's alternate URL name", () => {
  const record = normalizeAdvisory({
    zdi_id: "ZDI-TEST",
    title: "Example",
    advisory_url: "https://example.com/advisory",
    cvss_score: "8.8",
  });
  assert.equal(record.external_id, "ZDI-TEST");
  assert.equal(record.source_url, "https://example.com/advisory");
  assert.equal(record.cvss_score, 8.8);
});

test("diffing identifies added, removed, and changed advisories", () => {
  const next = fixture.slice(0, -1).map((record, index) => index === 0 ? { ...record, cvss_score: 9.8 } : record);
  next.push({ ...fixture[0], zdi_id: "ZDI-NEW", title: "New advisory" });
  const diff = diffRecords(fixture, next);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.changed.length, 1);
  assert.deepEqual(diff.changed[0].fields, ["cvss_score"]);
});

test("an empty collector result fails closed", () => {
  const result = validateRun([], baseline);
  assert.equal(result.status, "FAILED");
  assert.equal(result.score, 0);
  assert.ok(result.issues.some((issue) => issue.code === "NO_RECORDS"));
});

test("heal prompts explain observed field failures", () => {
  const validation = validateRun(simulateDegradation(fixture), baseline);
  const prompt = buildHealPrompt(validation);
  assert.match(prompt, /Title \(title\)/);
  assert.match(prompt, /vendor_product/);
  assert.match(prompt, /Do not invent missing values/);
});
