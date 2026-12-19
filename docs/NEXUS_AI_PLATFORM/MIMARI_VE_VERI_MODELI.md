# Architecture & Data Accounting Standard

## 1. Monorepo Layers
- `packages/shared`: Shared TypeScript contracts, Zod boundary validation schemas, compact telemetry formatters (`1.24M`, `48.2K`, never `...`), and REST/WebSocket endpoint constants.
- `apps/server`: Fastify 5, `@fastify/websocket`, `better-sqlite3` (`WAL` + `FTS5`), Drizzle ORM, Chokidar live file watcher, cross-platform envelope secret vault, and incremental local collectors.
- `apps/web`: React 19, Vite, Tailwind CSS v4, TanStack Query, Apache ECharts, and zero-dependency `EN / TR` i18n (`en` default).

## 2. 5D Token & 3-Tier Billing Isolation
- Every task and turn tracks `uncached_input_tokens`, `cached_input_tokens`, `cache_write_tokens`, `output_tokens`, and `reasoning_tokens` independently.
- `EVENT_ONLY` (`NOT_APPLICABLE`) events such as Git commits and deployments keep all 5 token columns `NULL` (enforced via SQLite `CHECK` constraints) so averages and anomaly baselines are never skewed.
- `SUBSCRIPTION_QUOTA` usage records `$0.00` real API spend (`CHECK`-enforced) while computing parallel **Shadow API Value** from the date-effective `model_pricing_catalog`.
- Official ChatGPT/Claude `.zip` exports are clearly badged `EST.` (`ESTIMATED_TOKENIZER`) and never mixed silently with `EXACT` telemetry.

## 3. First-Run Onboarding & Isolated Demo Mode
- Fresh installations contain zero hardcoded personal projects.
- Users can scan any local directory for `.git` repositories or load isolated `demo-*` sample telemetry via `/api/v1/onboarding/*`, and purge all sample rows in one click without affecting real telemetry.
