# PatchWatch

PatchWatch is a runnable monitoring service for the WebWatch/PatchWatch concept: collect public security advisories, validate the extraction contract, persist run history, detect degradation, and recover through a bounded healing path before bad data is accepted.

The default mode is local fixture mode, so the project runs without credentials. The Bright Data CLI adapter is included and is activated through environment variables.

## Run locally

```bash
npm test
npm run check
npm start
```

Open <http://127.0.0.1:4173>.

Copy `.env.example` to `.env` when you want to keep local settings in one place. `.env` is ignored by Git.

The server creates `data/patchwatch-store.json` on first start. It stores the baseline, run history, accepted run, validation results, and event timeline. The `data/` directory is ignored by Git.

## Dashboard demo

- **Run healthy collector** stores an accepted run.
- **Simulate degradation** removes selected fields and introduces a malformed URL. The run is persisted but blocked from publication.
- **Heal & re-run** performs a bounded recovery attempt and promotes the recovered run only after validation passes.
- **Run history** remains available after a page reload because it is persisted on disk.

## Live Bright Data mode

Do not place credentials or account-specific values in source files. Configure the collector at process start:

```bash
PATCHWATCH_MODE=brightdata \
PATCHWATCH_COLLECTOR_ID=c_your_collector_id \
PATCHWATCH_TARGET_URL=https://www.zerodayinitiative.com/advisories/published/2026/ \
npm start
```

Optional settings:

```bash
PATCHWATCH_INTERVAL_MINUTES=60
PATCHWATCH_MAX_HEAL_ATTEMPTS=2
PATCHWATCH_BRIGHTDATA_BIN=brightdata
PATCHWATCH_COLLECTOR_TIMEOUT_MS=900000
PATCHWATCH_PORT=4173
PATCHWATCH_DATA_FILE=/absolute/path/to/patchwatch-store.json
PATCHWATCH_HOST=127.0.0.1
```

In live mode, the service will not call Bright Data during startup. The first `Run healthy collector` action creates the baseline from the live output. The degradation demo is intentionally disabled outside fixture mode.

`GET /api/health` returns HTTP 503 when live mode is selected without a collector ID, which makes it suitable for a deployment health check.

The collector contract is eight raw fields: `zdi_id`, `title`, `vendor_product`, `cve`, `cvss_score`, `published_date`, `updated_date`, and `product_page_url`. A saved CLI response can be checked before it is used by the app:

```bash
brightdata scraper run c_your_collector_id \
  https://www.zerodayinitiative.com/advisories/published/2026/ \
  --json --pretty --timeout 900 \
  -o /tmp/patchwatch-collector.json
npm run collector:validate -- /tmp/patchwatch-collector.json
```

The validator checks the response envelope, contract fields, normalized types, coverage, duplicates, and empty-result failures. It exits non-zero when the result is not safe to use as a baseline.

## Run with Docker

Build and run the deployable image with a persistent data volume:

```bash
docker build -t patchwatch .
docker run --rm --name patchwatch \
  --env-file .env \
  -e PATCHWATCH_HOST=0.0.0.0 \
  -p 4173:4173 \
  -v patchwatch-data:/app/data \
  patchwatch
```

For a live deployment, set `PATCHWATCH_MODE=brightdata`, provide `PATCHWATCH_COLLECTOR_ID`, and keep the Bright Data CLI available in the runtime image or replace the adapter with the host's supported integration.

## API

```text
GET  /api/state   Dashboard state, baseline, latest run, history, and events
GET  /api/health  Process and collector configuration status
POST /api/run     Run the collector; body: {"scenario":"healthy"}
POST /api/heal    Retry collection and accept output only after validation passes
```

## Architecture

```text
Bright Data CLI or fixture
          ↓
collector adapter
          ↓
normalization
          ↓
coverage + type + duplicate validation
          ↓
HEALTHY / DEGRADED / FAILED
          ↓
JSON persistence + historical diff
          ↓
bounded healing attempts
          ↓
accepted dataset remains protected until recovery succeeds
```

Core modules:

- `src/patchwatch.mjs` — normalization, validation, diffing, and healing prompt generation.
- `src/collector.mjs` — fixture and Bright Data CLI collection modes.
- `src/store.mjs` — atomic JSON persistence and public state projection.
- `src/monitor.mjs` — run orchestration, accepted-run protection, healing, and events.
- `server.mjs` — static dashboard, API, optional scheduler, health check, and graceful shutdown.

The next production hardening steps are authenticated deployment, a real database for large collector outputs, alert delivery, and a sandboxed Bright Data healing operation with versioning and rollback.
