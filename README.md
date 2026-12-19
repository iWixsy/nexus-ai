# NEXUS AI — Personal AI Command Center

**Precision Telemetry Flight Deck** — A local-first, privacy-respecting command center for tracking AI coding agents, 5-dimensional token accounting, dual-ledger costs, project correlation, and live developer telemetry from a single `127.0.0.1` dashboard.

[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6.svg)](https://www.typescriptlang.org/)
[![Local-First](https://img.shields.io/badge/Network-127.0.0.1%20Only-111318.svg)](#security--privacy)
[![CI](https://img.shields.io/badge/CI-Ubuntu%20%26%20Windows-2088FF.svg)](./.github/workflows/ci.yml)

> Works out of the box with **zero API keys**. Every metric comes from real local telemetry, official exports, or explicit ingest calls — never scraped cookies, never fake live counters.

---

## Screenshots

*(Captured in isolated **Sample Telemetry Demo Mode** — no personal data)*

### Command Overview
![Command Overview](./docs/assets/overview.png)

### Token Analytics & Cache Savings
![Token Analytics](./docs/assets/analytics.png)

### Agent Manager & Relationship Map
![Agent Manager](./docs/assets/agents.png)

### Task History & Turn Waterfall X-Ray
![Task History](./docs/assets/tasks.png)

### Cost Management (Real API vs. Shadow Value)
![Cost Management](./docs/assets/costs.png)

---

## Key Features

- **5-Dimensional Token Accounting:** Separates `uncached_input`, `cached_input`, `cache_write`, `output`, and `reasoning` tokens on every record.
- **Dual-Ledger Cost Model (`Real API` vs. `Shadow Value`):** Keeps actual billed API spend strictly isolated from fixed subscription usage (which reports `$0.00` billed alongside its equivalent **Shadow API Value**).
- **Evidence & Accuracy Labels:** Distinguishes `EXACT` telemetry (local JSONL envelopes / API responses), `EST.` tokenizer estimates (ChatGPT/Claude ZIP exports), and `NOT_APPLICABLE` event-only entries (Git commits, deployments).
- **10 Focused Modules:**
  - **Command Overview (`/`)** — Date-range KPIs, 5D token mix, real vs. shadow cost, top model & workspace, recent real activity.
  - **Token Analytics (`/analytics`)** — Hourly/daily/weekly/monthly breakdowns, `EXACT` vs. `EST.`, and Prompt Cache Savings Analyzer.
  - **AI Activity Calendar (`/calendar`)** — Monthly intensity heatmap with drill-down drawer per day.
  - **Agent Manager & Relationship Map (`/agents`)** — Distinguishes `OBSERVABLE_AGENT` (IDE subagents, read-only) from `MANAGED_SERVICE_AGENT` (local services with verified PID lifecycle), plus force-directed handoff graph.
  - **Live Activity (`/live`)** — Real-time WebSocket stream for local agent events, sessions, commits, and ingest payloads.
  - **Project Tracking (`/projects` & `/projects/:slug`)** — Workspace path resolver with Git commit correlation.
  - **Task History (`/tasks`)** — Filterable task log with step-by-step **Turn Waterfall** token spike inspection.
  - **Cost Management (`/costs`)** — Daily/monthly real spend, subscriptions vs. shadow value, projections, and budget alerts.
  - **Insights, Journal & Reports (`/insights`)** — Usage habits, automatic daily AI journal, token anomaly detection, and Markdown/JSON/Print exportable reports.
  - **System Health, Integrations & Vault (`/system`)** — Collector health, SQLite WAL status, atomic backup & restore, ZIP export importer, Demo Sandbox, and optional encrypted cloud connectors.
- **Global Search (`Ctrl+K`):** Instant SQLite `FTS5` search across projects, tasks, agents, and journal entries.
- **Bilingual UI (`EN / TR`):** Defaults to English with a 1-click header toggle persisted in `localStorage`.
- **First-Run Onboarding Wizard & Isolated Demo Mode:** Scan local `.git` repositories or load a clearly labeled **Sample Telemetry Demo Mode** that can be cleared in one click without touching real data.
- **Cross-Platform Encrypted Vault:** Windows DPAPI (`CurrentUser`) on Windows; `0600` local key + HKDF machine/user binding + AES-256-GCM + AAD on macOS and Linux.

---

## Supported Data Sources (Zero-Key First)

| Source | Mode | Notes |
| --- | --- | --- |
| **Antigravity IDE** | Local JSONL tailing | Byte-offset cursor tracking across local session logs |
| **OpenAI Codex CLI** | Local JSONL tailing | Reads local session & index files |
| **Claude Code CLI** | Local JSONL tailing | Reads `~/.claude/projects/**/*.jsonl` with 5D token usage & shadow value |
| **Cline / Roo Code (VS Code)** | Local JSON scan | Reads `ui_messages.json` from VS Code / Cursor / VSCodium globalStorage |
| **Cursor / Windsurf / Custom** | Local Ingest Bridge | Use `POST /api/v1/ingest` (no fragile cookie scraping or DB locking) |
| **Local Git Repositories** | `git log` | Event-only commit correlation (`tokens = NULL`) |
| **ChatGPT / Claude Data Export** | Official ZIP upload | Parsed safely with `EST.` accuracy label |
| **Local Ingest API** | `POST /api/v1/ingest` | Push structured telemetry from your own scripts/agents |
| **Ollama / LM Studio** | Passive detection | Local models tracked as `LOCAL_FREE` (`$0.00`) |
| **Optional Cloud Connectors** | Encrypted Vault | OpenAI Admin, Anthropic Admin, Vercel API, GitHub PAT (never required) |

---

## 60-Second Quickstart

**Prerequisites:** [Node.js 22+](https://nodejs.org/) (includes `npm`) and `git`.

### 1. Clone & Set Up (All Platforms)

```bash
git clone https://github.com/iWixsy/nexus-ai.git
cd nexus-ai
npm run setup
```

`npm run setup` installs dependencies, verifies your Node.js version, prepares `data/` safely, and builds `@nexus/shared`, `@nexus/web`, and `@nexus/server`.

### 2. Start the Server

**Windows (Silent Background + Browser):**
```bat
start.bat
```
- Stop gracefully (PID-verified + WAL checkpoint): `stop.bat`
- Restart: `restart.bat`

**macOS & Linux:**
```bash
chmod +x start.sh stop.sh restart.sh scripts/unix/nexus-ctl.sh
./start.sh
```
- Stop gracefully: `./stop.sh`
- Restart: `./restart.sh`

**Development Mode (Hot Reload):**
```bash
npm run dev:server   # Fastify API + WebSocket on 127.0.0.1:4700
npm run dev:web      # Vite dev server
```

Open **`http://127.0.0.1:4700`** in your browser. On first run, you can either scan local Git repositories or click **Load Sample Telemetry** to explore all 10 screens immediately.

---

## Optional Local Configuration (`nexus.local.json`)

NEXUS AI ships with zero hardcoded personal paths. To map your own workspaces, ignore archived folders, or record fixed monthly subscriptions, copy the example template:

```bash
cp nexus.local.example.json nexus.local.json
```

`nexus.local.json` is listed in `.gitignore` and never committed.

---

## Local Ingest API

Push real telemetry from any local script, bot, or custom workflow directly into NEXUS AI:

```bash
curl -X POST http://127.0.0.1:4700/api/v1/ingest \
  -H "Content-Type: application/json" \
  -d '{
    "source": "local_script",
    "platform": "custom",
    "model": "gpt-4.1-mini",
    "taskTitle": "Nightly repo summary",
    "billingMode": "API_BILLED",
    "tokenAccuracy": "EXACT",
    "uncachedInputTokens": 4200,
    "cachedInputTokens": 1800,
    "outputTokens": 650,
    "durationMs": 2340
  }'
```

If an ingest bearer token is configured on the server, include `-H "Authorization: Bearer <token>"`.

---

## Verification & Quality Checks

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

---

## Security & Privacy

- **Loopback Only:** Server binds strictly to `127.0.0.1:4700` (`0.0.0.0` is never used).
- **Zero `.env` Secrets Required:** All optional API credentials are stored encrypted inside SQLite (`vault_credentials`), never in plaintext `.env` files, and only masked last-4 suffixes are returned to the UI.
- **No Telemetry Phone-Home:** No analytics SDKs, no remote tracking, no browser cookie scraping.
- **Defensive Controls:** Strict `Host` validation, HTML-escaped chart tooltips, ZIP bomb/ratio protection, `trusted_schema=OFF` SQLite backup restore, constant-time token comparison, and hardened child-process env/PID checks.
- See [`SECURITY.md`](./SECURITY.md) to report vulnerabilities privately.

---

## Architecture & Docs

- Monorepo: `packages/shared` (types, schemas, formatters) · `apps/server` (Fastify, SQLite WAL + FTS5, collectors, WebSocket) · `apps/web` (React 19, Vite, Tailwind v4, Apache ECharts).
- Detailed documentation: [`docs/NEXUS_AI_PLATFORM/README.md`](./docs/NEXUS_AI_PLATFORM/README.md)
- Contributing guide: [`CONTRIBUTING.md`](./CONTRIBUTING.md)

---

## Türkçe Özet

**NEXUS AI**, yerel geliştirme ortamınızdaki yapay zeka ajanlarını, 5 boyutlu token tüketimini (`uncached_input`, `cached_input`, `cache_write`, `output`, `reasoning`), gerçek API maliyeti ile abonelik gölge değerini ve proje/görev geçmişini **tek bir `127.0.0.1:4700` panelinde** toplayan, MIT lisanslı ve gizlilik odaklı bir komuta merkezidir.

- **Sıfır API anahtarıyla çalışır:** Antigravity, OpenAI Codex, yerel Git depoları, resmi ChatGPT/Claude ZIP dışa aktarımları, Ollama/LM Studio ve `POST /api/v1/ingest` uç noktasını destekler.
- **Çapraz Platform:** Windows (`start.bat` / `stop.bat` / `restart.bat`, penceresiz arka plan + DPAPI kasa) ve macOS/Linux (`./start.sh` / `./stop.sh` / `./restart.sh`, `0600` yerel anahtar + AES-256-GCM kasa).
- **İlk Kurulum ve Demo Modu:** `npm run setup` sonrasında ilk açılışta yerel `.git` depolarını tarayabilir veya gerçek verinize dokunmadan tek tıkla silinebilen izole **Örnek Telemetri Demo Modu**nu yükleyebilirsiniz.
- **İki Dilli Arayüz:** Varsayılan İngilizce açılır; üst çubuktan tek tıkla `EN / TR` geçişi yapılır.

---

## License

Released under the [MIT License](./LICENSE).
