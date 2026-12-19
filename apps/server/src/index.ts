import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEXUS_BIND_HOST, NEXUS_DEFAULT_PORT } from '@nexus/shared';
import { buildNexusApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// apps/server/dist|src -> repo root
const repoRoot = path.resolve(here, '..', '..', '..');

function resolveBindHost(): string {
  const requested = (process.env.NEXUS_HOST ?? NEXUS_BIND_HOST).trim();
  if (requested !== '127.0.0.1') {
    throw new Error(
      `Güvenlik politikası: NEXUS AI yalnızca 127.0.0.1 adresine bağlanabilir (istenen: "${requested}").`
    );
  }
  return requested;
}

function resolvePort(): number {
  const raw = process.env.NEXUS_PORT ?? String(NEXUS_DEFAULT_PORT);
  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Geçersiz NEXUS_PORT: ${raw}`);
  }
  return port;
}

async function main(): Promise<void> {
  const host = resolveBindHost();
  const port = resolvePort();
  const dataDir = path.resolve(repoRoot, process.env.NEXUS_DATA_DIR ?? 'data');
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });

  const pidFile = path.join(dataDir, 'nexus.pid');
  const tokenFile = path.join(dataDir, 'nexus.ctl.token');
  const controlToken = crypto.randomBytes(32).toString('hex');

  const handle = await buildNexusApp({
    repoRoot,
    dataDir,
    host,
    port,
    controlToken,
    logger: false,
  });

  await handle.app.listen({ host, port });
  fs.writeFileSync(pidFile, String(process.pid), 'utf8');
  fs.writeFileSync(tokenFile, controlToken, { encoding: 'utf8', mode: 0o600 });
  process.stdout.write(`[nexus] Flight Deck hazır: http://${host}:${port} (pid ${process.pid})\n`);

  let stopping = false;
  const stop = async (reason: string) => {
    if (stopping) return;
    stopping = true;
    process.stdout.write(`[nexus] Zarif kapanış başladı (${reason})\n`);
    try {
      await handle.shutdown();
    } catch (err) {
      process.stderr.write(`[nexus] Kapanış hatası: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    } finally {
      for (const f of [pidFile, tokenFile]) {
        fs.rmSync(f, { force: true });
      }
      process.exit(0);
    }
  };

  handle.onShutdownRequested(() => void stop('api_shutdown'));
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
}

main().catch((err: unknown) => {
  process.stderr.write(`[nexus] Başlatma başarısız: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
