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
PATCHWATCH_COLLECTOR_TIMEOUT_MS=120000
PATCHWATCH_PORT=4173
PATCHWATCH_DATA_FILE=/absolute/path/to/patchwatch-store.json
```

In live mode, the service will not call Bright Data during startup. The first `Run healthy collector` action creates the baseline from the live output. The degradation demo is intentionally disabled outside fixture mode.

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
- `server.mjs` — static dashboard, API, and optional scheduler.

The next production hardening steps are authenticated deployment, a real database for large collector outputs, alert delivery, and a sandboxed Bright Data healing operation with versioning and rollback.
