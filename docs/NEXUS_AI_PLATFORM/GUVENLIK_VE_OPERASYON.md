# Security, Cross-Platform Vault & Operations Guide

## 1. Network Isolation & Local Guards
- The server binds strictly to `127.0.0.1:4700` (`0.0.0.0` is rejected on startup).
- Strict `Host`, `Origin`, and `Sec-Fetch-Site` enforcement blocks DNS rebinding and cross-site requests.
- Outbound cloud connectors are allowlisted to `api.openai.com`, `api.anthropic.com`, `api.vercel.com`, and `api.github.com` over HTTPS with private/reserved IP SSRF filtering and streaming 5 MB response caps.

## 2. Cross-Platform Envelope Secret Vault
- Zero third-party API keys are placed in `.env` or `.env.example`.
- Optional connector credentials are stored encrypted in SQLite (`vault_credentials`) using per-row AES-256-GCM DEKs with row-bound AAD:
  - **Windows:** 256-bit Master KEK sealed with Windows DPAPI (`CurrentUser` scope, stdin JSON pipe, zero CLI secret arguments).
  - **macOS / Linux:** 256-bit Master KEK sealed in `data/vault-kek.key` (`0600`) with HKDF machine/user binding.
- Only the masked last-4 hint (`••••••••1234`) is ever returned to the frontend.

## 3. Local Workspace Configuration (`nexus.local.json`)
- Copy `nexus.local.example.json` to `nexus.local.json` (gitignored) to pre-seed custom project path matchers, local ignore filters, and subscription plans without modifying tracked source files.

## 4. Cross-Platform Service Lifecycle
- **Windows:** `start.bat` (windowless `WindowStyle Hidden` + browser launch), `stop.bat` (PID-verified graceful shutdown + `PRAGMA wal_checkpoint(TRUNCATE)`), `restart.bat`.
- **macOS / Linux:** `./start.sh`, `./stop.sh`, `./restart.sh` (backed by `scripts/unix/nexus-ctl.sh`).
- **One-Command Setup:** `npm run setup` checks Node 22+, installs dependencies, builds all workspaces, and detects local telemetry sources.
