export const RAW_FIELDS = [
  "zdi_id",
  "title",
  "vendor_product",
  "cve",
  "cvss_score",
  "published_date",
  "updated_date",
  "product_page_url",
];

export const NORMALIZED_FIELDS = [
  "external_id",
  "title",
  "product",
  "cve",
  "cvss_score",
  "published_at",
  "updated_at",
  "source_url",
];

const FIELD_LABELS = {
  external_id: "ZDI ID",
  title: "Title",
  product: "Vendor/product",
  cve: "CVE",
  cvss_score: "CVSS",
  published_at: "Published date",
  updated_at: "Updated date",
  source_url: "Source URL",
};

const FIELD_WEIGHTS = {
  external_id: 1.4,
  title: 1.4,
  product: 1,
  cve: 0.8,
  cvss_score: 1,
  published_at: 1,
  updated_at: 1,
  source_url: 1.4,
};

const REQUIRED_FIELDS = ["external_id", "title", "product", "cvss_score", "published_at", "source_url"];

function isPresent(value) {
  return value !== null && value !== undefined && String(value).trim() !== "";
}

function isValidDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function isValidUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function asNullableString(value) {
  return isPresent(value) ? String(value).trim() : null;
}

function asNullableNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeAdvisory(raw = {}) {
  return {
    external_id: asNullableString(raw.zdi_id ?? raw.external_id),
    title: asNullableString(raw.title),
    product: asNullableString(raw.vendor_product ?? raw.product),
    cve: asNullableString(raw.cve),
    cvss_score: asNullableNumber(raw.cvss_score),
    published_at: asNullableString(raw.published_date ?? raw.published_at),
    updated_at: asNullableString(raw.updated_date ?? raw.updated_at),
    source_url: asNullableString(raw.product_page_url ?? raw.advisory_url ?? raw.source_url),
  };
}

export function normalizeRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) return [];
  return rawRecords.map(normalizeAdvisory);
}

export function calculateCoverage(records, fields = NORMALIZED_FIELDS) {
  const total = records.length;
  return Object.fromEntries(
    fields.map((field) => {
      const present = records.filter((record) => isPresent(record[field])).length;
      return [field, {
        present,
        total,
        ratio: total === 0 ? 0 : present / total,
      }];
    }),
  );
}

export function buildBaseline(rawRecords) {
  const records = normalizeRecords(rawRecords);
  const coverage = calculateCoverage(records);
  return {
    created_at: new Date().toISOString(),
    record_count: records.length,
    coverage,
    source: "ZDI Published Advisories 2026",
  };
}

function makeThresholds(baseline) {
  const thresholds = {};

  for (const field of NORMALIZED_FIELDS) {
    const baselineRatio = baseline?.coverage?.[field]?.ratio ?? 0;
    const floor = REQUIRED_FIELDS.includes(field) ? 0.9 : 0.5;
    thresholds[field] = Math.min(1, Math.max(floor, baselineRatio - 0.1));
  }

  return thresholds;
}

function countDuplicateIds(records) {
  const ids = records.map((record) => record.external_id).filter(isPresent);
  return ids.length - new Set(ids).size;
}

function calculateTypeErrors(records) {
  return records.reduce((errors, record) => {
    if (isPresent(record.cvss_score) && (record.cvss_score < 0 || record.cvss_score > 10)) errors += 1;
    if (isPresent(record.published_at) && !isValidDate(record.published_at)) errors += 1;
    if (isPresent(record.updated_at) && !isValidDate(record.updated_at)) errors += 1;
    if (isPresent(record.source_url) && !isValidUrl(record.source_url)) errors += 1;
    return errors;
  }, 0);
}

function calculateScore(records, coverage, baseline) {
  if (records.length === 0) return 0;

  const coverageWeight = Object.values(FIELD_WEIGHTS).reduce((sum, weight) => sum + weight, 0);
  const coverageScore = NORMALIZED_FIELDS.reduce(
    (sum, field) => sum + (coverage[field]?.ratio ?? 0) * FIELD_WEIGHTS[field],
    0,
  ) / coverageWeight;
  const countScore = baseline?.record_count ? Math.min(1, records.length / baseline.record_count) : 1;
  return Math.round((coverageScore * 0.85 + countScore * 0.15) * 100);
}

export function validateRun(rawRecords, baseline) {
  const records = normalizeRecords(rawRecords);
  const coverage = calculateCoverage(records);
  const thresholds = makeThresholds(baseline);
  const issues = [];
  const warnings = [];
  const typeErrors = calculateTypeErrors(records);
  const duplicateIds = countDuplicateIds(records);

  if (records.length === 0) {
    issues.push({ code: "NO_RECORDS", message: "The collector returned no records." });
  }

  if (duplicateIds > 0) {
    issues.push({ code: "DUPLICATE_IDS", message: `${duplicateIds} duplicate external ID${duplicateIds === 1 ? "" : "s"} detected.` });
  }

  if (typeErrors > 0) {
    issues.push({ code: "TYPE_ERRORS", message: `${typeErrors} value${typeErrors === 1 ? "" : "s"} failed type or range validation.` });
  }

  for (const field of NORMALIZED_FIELDS) {
    const ratio = coverage[field].ratio;
    const threshold = thresholds[field];
    if (ratio < threshold) {
      const target = REQUIRED_FIELDS.includes(field) ? issues : warnings;
      target.push({
        code: `LOW_${field.toUpperCase()}`,
        field,
        message: `${FIELD_LABELS[field]} coverage is ${(ratio * 100).toFixed(0)}%, below the ${(threshold * 100).toFixed(0)}% threshold.`,
      });
    }
  }

  const countRatio = baseline?.record_count ? records.length / baseline.record_count : 1;
  if (baseline?.record_count && countRatio < 0.75) {
    issues.push({
      code: "RECORD_COUNT_DROP",
      message: `Record count fell from ${baseline.record_count} to ${records.length}.`,
    });
  } else if (baseline?.record_count && countRatio < 0.9) {
    warnings.push({
      code: "RECORD_COUNT_CHANGE",
      message: `Record count changed from ${baseline.record_count} to ${records.length}.`,
    });
  }

  const status = issues.length > 0 ? (records.length === 0 ? "FAILED" : "DEGRADED") : "HEALTHY";
  return {
    status,
    score: calculateScore(records, coverage, baseline),
    record_count: records.length,
    coverage,
    thresholds,
    issues,
    warnings,
    duplicate_ids: duplicateIds,
    type_errors: typeErrors,
    records,
  };
}

export function diffRecords(previousRawRecords, currentRawRecords) {
  const previous = normalizeRecords(previousRawRecords);
  const current = normalizeRecords(currentRawRecords);
  const previousById = new Map(previous.filter((record) => record.external_id).map((record) => [record.external_id, record]));
  const currentById = new Map(current.filter((record) => record.external_id).map((record) => [record.external_id, record]));
  const added = current.filter((record) => record.external_id && !previousById.has(record.external_id));
  const removed = previous.filter((record) => record.external_id && !currentById.has(record.external_id));
  const changed = [];

  for (const [id, currentRecord] of currentById) {
    const previousRecord = previousById.get(id);
    if (!previousRecord) continue;
    const fields = NORMALIZED_FIELDS.filter((field) => previousRecord[field] !== currentRecord[field]);
    if (fields.length > 0) changed.push({ id, fields, before: previousRecord, after: currentRecord });
  }

  return { added, removed, changed };
}

export function simulateDegradation(rawRecords) {
  return normalizeRecords(rawRecords).map((record, index) => ({
    ...record,
    title: index % 2 === 0 ? null : record.title,
    product: index % 3 === 0 ? null : record.product,
    source_url: index === 1 ? "not-a-url" : record.source_url,
  }));
}

export function buildHealPrompt(validation) {
  const failedFields = [...validation.issues, ...validation.warnings]
    .filter((issue) => issue.field)
    .map((issue) => `${FIELD_LABELS[issue.field]} (${issue.field})`);
  const uniqueFields = [...new Set(failedFields)];
  const diagnosis = validation.status === "FAILED"
    ? "The collector returned no usable records."
    : `The collector returned ${validation.record_count} records, but extraction quality degraded.`;

  return [
    "PatchWatch collector-healing request",
    diagnosis,
    `Observed issues: ${validation.issues.concat(validation.warnings).map((issue) => issue.message).join(" ") || "none"}`,
    `Restore reliable extraction for: ${uniqueFields.join(", ") || "the full schema"}.`,
    "Return one JSON object per advisory with zdi_id, title, vendor_product, cve, cvss_score, published_date, updated_date, and product_page_url.",
    "Do not invent missing values; return null when a field is unavailable.",
  ].join("\n");
}

export function runPipeline(rawRecords, baseline, previousRawRecords = null) {
  const validation = validateRun(rawRecords, baseline);
  return {
    ...validation,
    diff: previousRawRecords ? diffRecords(previousRawRecords, rawRecords) : { added: [], removed: [], changed: [] },
    heal_prompt: validation.status === "HEALTHY" ? null : buildHealPrompt(validation),
  };
}

export function fieldLabel(field) {
  return FIELD_LABELS[field] || field;
}
