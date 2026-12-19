# Security Policy

## Local-First Security Architecture

**NEXUS AI** is engineered as a local-only personal telemetry workbench:

- **Loopback Binding Only:** The Fastify server strictly enforces `127.0.0.1` binding (`0.0.0.0` or external interfaces are rejected on startup).
- **DNS Rebinding & CSRF Defense:** Every request validates `Host`, `Origin`, and `Sec-Fetch-Site`. Mutating endpoints require the Flight Deck header or a verified local control token (`crypto.timingSafeEqual` over UTF-8 byte buffers).
- **Zero Plaintext Secrets in `.env`:** Optional cloud connector keys are envelope-encrypted in SQLite (`vault_credentials`) using per-row AES-256-GCM DEKs with row-bound AAD, sealed by a 256-bit Master KEK via **Windows DPAPI (`CurrentUser`)** on Windows or a `0600` machine/user-bound HKDF keyfile on macOS/Linux. The UI only ever receives a masked last-4 hint.
- **SSRF Allowlist:** Outbound cloud requests are strictly restricted to 4 HTTPS hosts (`api.openai.com`, `api.anthropic.com`, `api.vercel.com`, `api.github.com`) with DNS private/reserved IP blocking, `redirect: 'manual'`, and streaming 5 MB response limits.
- **Safe Archives & Restores:** Official ChatGPT/Claude ZIP imports enforce zip-slip path traversal rejection, 10,000-entry limits, 100:1 compression ratio guards, and 400 MB uncompressed limits. SQLite restores validate untrusted candidates with `PRAGMA trusted_schema = OFF`, check required tables/triggers, and automatically roll back on failure.
- **Observable IDE Agent Lock:** Process control (`start/stop/restart`) is strictly forbidden (`HTTP 403`) on `OBSERVABLE_AGENT` records.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public issue with exploit details.

1. Use GitHub's **Private Vulnerability Reporting** ("Security" tab -> "Report a vulnerability"), or contact the repository maintainer privately.
2. Include reproduction steps, affected file paths, and impact assessment.
3. We aim to acknowledge reports within 48 hours and provide a verified patch promptly.
