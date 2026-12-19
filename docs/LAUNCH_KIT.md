# NEXUS AI — GitHub Launch & Community Kit

Copy-paste ready materials for launching **https://github.com/iWixsy/nexus-ai**.

---

## 1. GitHub Repository Topics (Repo → Settings → About → Topics)

```
local-first, llm-observability, token-tracker, ai-agents, claude-code, openai-codex, cline, sqlite, developer-tools, self-hosted, mit
```

- **Social Preview Image:** Upload `docs/assets/overview.png` in *Settings → Social preview*.
- **Description:** `Local-first AI coding command center — 5D token accounting, Real API vs Shadow Value costs, Turn Waterfall X-Ray, and zero API keys required.`

---

## 2. GitHub Release Notes (`v1.1.0`)

```markdown
## NEXUS AI v1.1.0 — Multi-Tool Telemetry (Claude Code & Cline/Roo Code)

### New
- **Claude Code CLI Collector:** Automatically tails `~/.claude/projects/**/*.jsonl` with exact 5D token accounting (`uncached_input`, `cached_input`, `cache_write`, `output`, `reasoning`) and Shadow API Value tracking.
- **Cline / Roo Code Collector:** Reads VS Code / Cursor / VSCodium `globalStorage/*/tasks/*/ui_messages.json` with exact token & real billed API cost tracking.
- **Cursor / Windsurf / Custom Tool Bridge:** Supported cleanly via `POST http://127.0.0.1:4700/api/v1/ingest` with zero cookie scraping or locked-DB hacks.
- **UI Polish:** Fixed text truncation/wrapping on Overview Top Model & Workspace plates and improved Agents graph legend spacing.

### Core Highlights
- 100% local-first (`127.0.0.1:4700`), zero `.env` secrets required
- Dual-ledger cost accounting: **Real API Billed** vs **Subscription Shadow Value**
- First-Run Onboarding Wizard + isolated 1-click **Sample Telemetry Demo Mode**
- Bilingual **EN / TR** UI toggle
- Cross-platform: Windows (`start.bat` silent background + DPAPI vault) & macOS/Linux (`./start.sh` + `0600` AES-256-GCM vault)

### Quickstart
```bash
git clone https://github.com/iWixsy/nexus-ai.git
cd nexus-ai
npm run setup
```
```

---

## 3. Ready-to-Open `good first issue` Drafts

### Issue 1: `feat: add Windsurf / Aider / Continue local log collector`
> Help expand NEXUS AI's zero-key local collector coverage! Pick a tool (Windsurf, Aider, Continue, or Zed AI), implement a collector under `apps/server/src/collectors/` following `claudeCodeCollector.ts` / `clineCollector.ts`, wire it into `collectorCoordinator.ts`, and add an idempotency test in `apps/server/tests/collectors.test.ts`.

### Issue 2: `feat: add Cursor export / ingest helper script`
> Add a small opt-in CLI script under `scripts/` that pushes Cursor / Windsurf usage summaries to `POST http://127.0.0.1:4700/api/v1/ingest` without scraping cookies or locking live editor databases.

---

## 4. Hacker News (`Show HN`) Post

- **Title:** `Show HN: NEXUS AI – Local-first token & agent telemetry cockpit (zero API keys)`
- **URL:** `https://github.com/iWixsy/nexus-ai`
- **First Comment:**
  > I built NEXUS AI because I wanted to answer one question across my AI coding tools: *how much API value am I actually burning inside flat-rate subscriptions, and which turn in a session caused a token spike?*
  >
  > Everything runs strictly on `127.0.0.1:4700` backed by SQLite (WAL + FTS5) with zero telemetry phone-home and zero required `.env` API keys. Out of the box it supports Claude Code CLI, OpenAI Codex CLI, Cline/Roo Code, Antigravity IDE, local Git commit correlation, official ChatGPT/Claude ZIP exports, Ollama/LM Studio, and a `POST /api/v1/ingest` endpoint for custom tools (like Cursor/Windsurf scripts).
  >
  > Key design choices:
  > - **5D token model:** `uncached_input`, `cached_input`, `cache_write`, `output`, `reasoning` kept separate.
  > - **Dual-ledger costs:** Real billed API spend is never mixed with fixed subscription "Shadow API Value."
  > - **Isolated Demo Mode:** Click once on first run to explore realistic telemetry, clear with one click without touching real data.
  > - **Cross-platform:** Windows (`start.bat` + DPAPI vault) and macOS/Linux (`./start.sh` + `0600` AES-256-GCM vault).
  >
  > MIT licensed — feedback and PRs for more local collectors (Aider, Continue, Zed) are very welcome!

---

## 5. Reddit Post (`r/OpenAI`, `r/ClaudeAI`, `r/selfhosted`, `r/LocalLLaMA`)

- **Title:** `I built a local-first AI coding telemetry cockpit (Claude Code, Codex, Cline, Git) with zero API keys — MIT licensed`
- **Body:**
  > If you jump between Claude Code, OpenAI Codex CLI, Cline/Roo Code, and local models, tracking real token usage and prompt cache efficiency is surprisingly messy.
  >
  > So I built **NEXUS AI** — a 100% local (`127.0.0.1:4700`, SQLite WAL + FTS5) command center with:
  > - **Zero required API keys** — reads local JSONL/JSON logs directly (plus official ChatGPT/Claude ZIP exports and `POST /api/v1/ingest`)
  > - **Real API vs. Shadow Value** — separates what you actually pay on API keys from flat-rate subscription equivalent value
  > - **Turn Waterfall X-Ray** — inspect exactly which step caused a massive token spike
  > - **1-Click Sample Demo Mode** — explore all 10 screens before importing anything
  > - **EN / TR UI** and cross-platform setup (`npm run setup`)
  >
  > Repo: https://github.com/iWixsy/nexus-ai
  >
  > Happy to hear which tool collector you'd want added next!

---

## 6. X / Twitter Thread (4 Tweets)

1. Built **NEXUS AI** — a local-first AI coding command center with **zero API keys**. Track Claude Code, OpenAI Codex, Cline/Roo Code, and local Git in one `127.0.0.1` dashboard. MIT open-source 👇 https://github.com/iWixsy/nexus-ai *(attach 15s demo video or `docs/assets/overview.png`)*
2. Most trackers mix flat-rate subscriptions with API bills. NEXUS separates **Real API spend** from **Shadow API Value**, plus tracks 5D tokens (`uncached`, `cached`, `cache_write`, `output`, `reasoning`) so you see true cache savings.
3. My favorite view: **Turn Waterfall X-Ray** — immediately spot which turn inside an agent session blew up your context window. Plus `Ctrl+K` FTS5 search across tasks, projects, and journals.
4. No cookie scraping, no cloud sync, no `.env` secrets required. Works on Windows, macOS, and Linux with a 1-click **Sample Demo Mode**. PRs welcome for Aider / Continue / Windsurf collectors!

---

## 7. Türkçe Paylaşım Metni (X / LinkedIn / Discord)

> **NEXUS AI v1.1**'i MIT lisansıyla açık kaynak yayınladım 🚀
>
> Yapay zeka destekli kod yazarken hangi araçta, hangi projede, kaç token harcadığımı ve sabit aboneliklerin aslında kaç dolarlık API eşdeğerine denk geldiğini tek yerden görmek için sıfırdan geliştirdim.
>
> - **Sıfır API anahtarıyla çalışır** (`127.0.0.1:4700`, SQLite WAL + FTS5)
> - **Claude Code CLI, OpenAI Codex CLI, Cline / Roo Code, Antigravity IDE, Yerel Git**, ChatGPT/Claude ZIP Export ve `POST /api/v1/ingest` desteği
> - **Gerçek API faturası vs. Abonelik Gölge Değeri** ayrımı + **Turn Waterfall** token sıçrama röntgeni
> - **Tek tıkla Demo Modu** + **EN / TR** arayüz + Windows / macOS / Linux kurulum
>
> GitHub: https://github.com/iWixsy/nexus-ai
> Yıldız ve geri bildirimleriniz çok değerli!
