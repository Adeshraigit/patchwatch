import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { simulateDegradation } from "./patchwatch.mjs";

const execFileAsync = promisify(execFile);
const defaultFixturePath = fileURLToPath(new URL("../fixtures/zdi-good.json", import.meta.url));

export const DEFAULT_TARGET_URL = "https://www.zerodayinitiative.com/advisories/published/2026/";
export const DEFAULT_COLLECTOR_TIMEOUT_MS = 15 * 60 * 1000;

function numberFromEnv(value, fallback, { minimum = 0, integer = false } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback;
  return integer ? Math.floor(parsed) : parsed;
}

export function getCollectorConfig(env = process.env) {
  const collectorId = env.PATCHWATCH_COLLECTOR_ID || null;
  const requestedMode = env.PATCHWATCH_MODE || (collectorId ? "brightdata" : "fixture");
  if (!["fixture", "brightdata"].includes(requestedMode)) {
    throw new Error("PATCHWATCH_MODE must be either fixture or brightdata.");
  }

  return {
    mode: requestedMode,
    collectorId,
    targetUrl: env.PATCHWATCH_TARGET_URL || DEFAULT_TARGET_URL,
    binary: env.PATCHWATCH_BRIGHTDATA_BIN || "brightdata",
    timeoutMs: numberFromEnv(
      env.PATCHWATCH_COLLECTOR_TIMEOUT_MS || DEFAULT_COLLECTOR_TIMEOUT_MS,
      DEFAULT_COLLECTOR_TIMEOUT_MS,
      { minimum: 1000, integer: true },
    ),
    fixturePath: env.PATCHWATCH_FIXTURE_PATH || defaultFixturePath,
    intervalMinutes: numberFromEnv(env.PATCHWATCH_INTERVAL_MINUTES || 0, 0),
    maxHealAttempts: numberFromEnv(env.PATCHWATCH_MAX_HEAL_ATTEMPTS || 2, 2, { minimum: 1, integer: true }),
  };
}

export async function loadCollectorFixture(path = "/fixtures/zdi-good.json") {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Unable to load collector fixture (${response.status})`);
  const payload = await response.json();
  return Array.isArray(payload) ? payload : payload.records || [];
}

export function parseBrightDataOutput(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.records)) return payload.records;
  if (payload && Array.isArray(payload.data)) return payload.data;
  if (payload && payload.result) return parseBrightDataOutput(payload.result);
  return [];
}

function parseCliJson(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) return [];

  try {
    return JSON.parse(trimmed);
  } catch {
    const firstArray = trimmed.indexOf("[");
    const firstObject = trimmed.indexOf("{");
    const starts = [firstArray, firstObject].filter((value) => value >= 0).sort((a, b) => a - b);
    for (const start of starts) {
      try {
        return JSON.parse(trimmed.slice(start));
      } catch {
        // Bright Data CLI output can include a log line before the JSON payload.
      }
    }
  }

  throw new Error("Bright Data CLI returned output that was not valid JSON.");
}

async function collectFromBrightData(config) {
  if (!config.collectorId) {
    throw new Error("PATCHWATCH_COLLECTOR_ID is required when PATCHWATCH_MODE=brightdata.");
  }

  const timeoutSeconds = Math.max(1, Math.ceil(config.timeoutMs / 1000));
  const args = [
    "scraper",
    "run",
    config.collectorId,
    config.targetUrl,
    "--json",
    "--pretty",
    "--timeout",
    String(timeoutSeconds),
  ];

  let stdout;
  let stderr;
  try {
    ({ stdout, stderr } = await execFileAsync(config.binary, args, {
      maxBuffer: 32 * 1024 * 1024,
      timeout: config.timeoutMs + 30_000,
    }));
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || "").trim().slice(0, 500);
    if (error.code === "ETIMEDOUT" || error.killed) {
      throw new Error(`Bright Data collector timed out after ${config.timeoutMs}ms.${detail ? ` ${detail}` : ""}`);
    }
    throw new Error(`Bright Data collector failed.${detail ? ` ${detail}` : ""}`);
  }
  const payload = parseCliJson(stdout);
  const records = parseBrightDataOutput(payload);

  if (!records.length && stderr.trim()) {
    throw new Error(`Bright Data returned no records: ${stderr.trim().slice(0, 500)}`);
  }

  return {
    records,
    mode: "brightdata",
    source: "Bright Data Scraper Studio",
    targetUrl: config.targetUrl,
    collectorId: config.collectorId,
  };
}

async function collectFromFixture(config, scenario = "healthy") {
  const payload = JSON.parse(await readFile(config.fixturePath, "utf8"));
  const records = Array.isArray(payload) ? payload : payload.records || [];
  return {
    records: scenario === "degraded" ? simulateDegradation(records) : records,
    mode: "fixture",
    source: "ZDI Published Advisories 2026 fixture",
    targetUrl: config.targetUrl,
    collectorId: null,
  };
}

export function createCollector(config = getCollectorConfig()) {
  return {
    config,
    async collect({ scenario = "healthy" } = {}) {
      if (config.mode === "brightdata") return collectFromBrightData(config);
      return collectFromFixture(config, scenario);
    },
  };
}

export function describeCollector(config = getCollectorConfig()) {
  return {
    mode: config.mode,
    label: config.mode === "brightdata" ? "Bright Data" : "Local fixture",
    source: config.targetUrl,
    configured: config.mode === "fixture" || Boolean(config.collectorId),
    intervalMinutes: config.intervalMinutes,
  };
}
