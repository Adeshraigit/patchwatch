import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createCollector, describeCollector, getCollectorConfig } from "./src/collector.mjs";
import { PatchWatchMonitor } from "./src/monitor.mjs";
import { JsonStore } from "./src/store.mjs";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const requestedPort = Number(process.env.PATCHWATCH_PORT || 4173);
const port = Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535 ? requestedPort : 4173;
const host = process.env.PATCHWATCH_HOST || "127.0.0.1";
const config = getCollectorConfig();
const dataFile = process.env.PATCHWATCH_DATA_FILE || join(projectRoot, "data", "patchwatch-store.json");
const store = new JsonStore(dataFile, config);
const monitor = new PatchWatchMonitor({
  store,
  collector: createCollector(config),
  config,
});

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

const securityHeaders = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

function resolveRequestPath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, "http://localhost").pathname);
  const requested = pathname === "/" ? "/public/index.html" : pathname;
  const candidate = normalize(join(projectRoot, requested));
  const rootWithSeparator = projectRoot.endsWith(sep) ? projectRoot : `${projectRoot}${sep}`;

  if (candidate !== projectRoot && !candidate.startsWith(rootWithSeparator)) return null;
  return candidate;
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    ...securityHeaders,
    "content-type": "application/json; charset=utf-8",
  });
  response.end(`${JSON.stringify(payload)}\n`);
}

async function readJsonBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > 1024 * 1024) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handleApi(request, response, url) {
  if (url.pathname === "/api/state" && request.method === "GET") {
    sendJson(response, 200, await monitor.getState());
    return true;
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    const state = await monitor.getState();
    const collector = describeCollector(config);
    const ready = collector.configured;
    sendJson(response, ready ? 200 : 503, {
      ok: ready,
      ready,
      collector,
      latestStatus: state.latest_run?.status || "NOT_RUN",
      persistedRuns: state.runs.length,
    });
    return true;
  }

  if (url.pathname === "/api/run" && request.method === "POST") {
    const body = await readJsonBody(request);
    const scenario = body.scenario || "healthy";
    if (!["healthy", "degraded"].includes(scenario)) {
      sendJson(response, 400, { error: "scenario must be healthy or degraded" });
      return true;
    }
    if (scenario === "degraded" && config.mode !== "fixture") {
      sendJson(response, 400, { error: "The degradation demo is available only in fixture mode." });
      return true;
    }
    sendJson(response, 200, await monitor.run({ scenario, trigger: "manual" }));
    return true;
  }

  if (url.pathname === "/api/heal" && request.method === "POST") {
    sendJson(response, 200, await monitor.heal());
    return true;
  }

  if (url.pathname.startsWith("/api/")) {
    sendJson(response, 404, { error: "API route not found" });
    return true;
  }

  return false;
}

const server = createServer(async (request, response) => {
  if (!request.url) {
    sendJson(response, 400, { error: "Missing request URL" });
    return;
  }

  try {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }

    if (request.method !== "GET") {
      response.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
      response.end("Method not allowed");
      return;
    }

    const filePath = resolveRequestPath(request.url);
    if (!filePath) {
      response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      response.end("Invalid path");
      return;
    }

    const stat = statSync(filePath);
    if (!stat.isFile()) throw new Error("Not a file");
    response.writeHead(200, {
      ...securityHeaders,
      "content-type": contentTypes[extname(filePath)] || "application/octet-stream",
    });
    createReadStream(filePath).pipe(response);
  } catch (error) {
    const status = error instanceof SyntaxError || error.message?.startsWith("Request body is too large") ? 400 : 500;
    if (!response.headersSent) sendJson(response, status, { error: error.message || "Unexpected server error" });
    else response.end();
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`PatchWatch could not start because ${host}:${port} is already in use.`);
    console.error(`Stop the existing server or run: PATCHWATCH_PORT=${port + 1} npm start`);
  } else {
    console.error("PatchWatch server error:", error);
  }
  process.exitCode = 1;
});

async function start() {
  const initialState = await monitor.bootstrap();
  if (config.intervalMinutes > 0) {
    const intervalMs = config.intervalMinutes * 60 * 1000;
    const timer = setInterval(() => {
      monitor.run({ trigger: "schedule", scenario: "healthy" }).catch((error) => {
        console.error("Scheduled PatchWatch run failed:", error.message);
      });
    }, intervalMs);
    timer.unref();
    console.log(`PatchWatch scheduler enabled every ${config.intervalMinutes} minute(s).`);
  }

  server.listen(port, host, () => {
    console.log(`PatchWatch listening on ${host}:${port}`);
    console.log(`Mode: ${config.mode}; persisted runs: ${initialState.runs.length}`);
  });
}

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down PatchWatch.`);
  server.close((error) => {
    if (error) console.error("PatchWatch shutdown error:", error.message);
    process.exitCode = error ? 1 : 0;
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

start().catch((error) => {
  console.error("PatchWatch could not initialize:", error);
  process.exitCode = 1;
});
