import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildBaseline, RAW_FIELDS, validateRun } from "../src/patchwatch.mjs";
import { parseBrightDataOutput } from "../src/collector.mjs";

const inputPath = process.argv[2];

if (!inputPath) {
  console.error("Usage: npm run collector:validate -- /path/to/collector-output.json");
  process.exitCode = 1;
} else {
  const absolutePath = resolve(inputPath);
  const payload = JSON.parse(await readFile(absolutePath, "utf8"));
  const records = parseBrightDataOutput(payload);
  const keys = [...new Set(records.flatMap((record) => Object.keys(record || {})))].sort();
  const missingFields = RAW_FIELDS.filter((field) => !keys.includes(field));
  const validation = validateRun(records, buildBaseline(records));

  console.log(JSON.stringify({
    file: absolutePath,
    record_count: records.length,
    keys,
    missing_contract_fields: missingFields,
    status: validation.status,
    score: validation.score,
    coverage: validation.coverage,
    issues: validation.issues,
    warnings: validation.warnings,
  }, null, 2));

  if (validation.status !== "HEALTHY" || missingFields.length > 0) process.exitCode = 1;
}
