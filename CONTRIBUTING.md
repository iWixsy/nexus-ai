# Contributing to NEXUS AI

Thank you for your interest in contributing to **NEXUS AI — Personal AI Command Center**!

## Development Prerequisites

- **Node.js 22+** and **npm 10+**
- **Git** (optional, for local repository commit correlation)
- Works natively on **Windows**, **macOS**, and **Linux**

## Local Development Setup

```bash
git clone https://github.com/<your-username>/NEXUS-AI.git
cd NEXUS-AI
npm run setup
```

For hot-reloading frontend + backend during development:

```bash
# Terminal 1 — Fastify API + WebSocket + Collectors (127.0.0.1:4700)
npm run dev:server

# Terminal 2 — Vite + React 19 UI (127.0.0.1:5173, proxies /api & /ws -> 4700)
npm run dev:web
```

## Architecture & Engineering Standards

- **Strict TypeScript (`noImplicitAny`, zero `any`):** Every package (`packages/shared`, `apps/server`, `apps/web`) must pass `npm run typecheck` and `npm run lint` with zero warnings or errors.
- **Data Honesty Invariants:**
  - Never merge `API_BILLED` real costs with `SUBSCRIPTION_QUOTA` Shadow API Values.
  - Keep all 5 token columns `NULL` (never `0`) on `NOT_APPLICABLE` / `EVENT_ONLY` events such as Git commits or deployments.
  - Clearly badge tokenizer-estimated imports with `EST.` (`ESTIMATED_TOKENIZER`).
- **Local-First Security:**
  - Server must bind strictly to `127.0.0.1` (never `0.0.0.0`).
  - Never add third-party API secrets to `.env` or `.env.example`; optional cloud keys belong exclusively inside the encrypted `NexusSecretVault`.
  - Keep personal machine paths out of source code — use gitignored `nexus.local.json` locally.

## Pre-PR Verification Checklist

Before opening a pull request, make sure all four checks pass cleanly:

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```
