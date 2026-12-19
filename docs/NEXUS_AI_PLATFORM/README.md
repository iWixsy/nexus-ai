# NEXUS AI — Platform Documentation Index

This directory organizes architecture, telemetry accounting, security, and cross-platform operations documentation for **NEXUS AI — Personal AI Command Center**:

- [MIMARI_VE_VERI_MODELI.md](./MIMARI_VE_VERI_MODELI.md): Monorepo structure, 5D token accounting model, 3-tier billing isolation (`API_BILLED`, `SUBSCRIPTION_QUOTA`, `LOCAL_FREE`), incremental JSONL collectors, Demo Mode isolation, and 10-module layout.
- [GUVENLIK_VE_OPERASYON.md](./GUVENLIK_VE_OPERASYON.md): `127.0.0.1:4700` network isolation, cross-platform secret vault (Windows DPAPI / POSIX `0600` + AES-256-GCM), `nexus.local.json` workspace configuration, OS control scripts (`start.bat` / `start.sh`), and atomic `VACUUM INTO` backups.
