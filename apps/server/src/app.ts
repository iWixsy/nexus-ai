import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { z, ZodError } from 'zod';
import {
  AnalyticsFilterSchema,
  BudgetUpdateSchema,
  ConnectorConfigUpdateSchema,
  DateRangeQuerySchema,
  IngestBatchSchema,
  IngestEventSchema,
  JournalNoteUpdateSchema,
  ManagedAgentActionSchema,
  ManagedAgentCreateSchema,
  NEXUS_CONTROL_HEADER,
  ProjectCreateSchema,
  SubscriptionUpsertSchema,
  VaultCredentialUpsertSchema,
  type ApiEnvelope,
  type ApiErrorEnvelope,
  type LiveWsMessage,
} from '@nexus/shared';
import { createDatabaseContext, type NexusDbContext } from './db/connection.js';
import { loadLocalConfig, type NexusLocalConfig } from './config/localConfig.js';
import { WorkspacePathResolver } from './domain/workspaceResolver.js';
import { registerSecurityHooks, timingSafeTokenEqual } from './security/httpGuards.js';
import { NexusSecretVault } from './security/vaultCrypto.js';
import { CollectorCoordinator } from './collectors/collectorCoordinator.js';
import { JournalService } from './collectors/journalService.js';
import { IngestAndAgentService, NexusDomainError } from './collectors/ingestAndAgentService.js';
import { CloudAndRuntimeService } from './collectors/cloudAndRuntimeService.js';
import { ExportZipImporter } from './collectors/exportZipImporter.js';
import { TelemetryQueryService } from './services/telemetryQueryService.js';
import { DemoAndOnboardingService } from './services/demoSeedService.js';

export const NEXUS_VERSION = '1.0.0';

export interface NexusAppOptions {
  repoRoot: string;
  dataDir: string;
  host: string;
  port: number;
  controlToken: string;
  antigravityBrainDir?: string;
  codexDir?: string;
  localConfig?: NexusLocalConfig;
  enableWatchers?: boolean;
  initialSync?: boolean;
  logger?: boolean;
}

export interface NexusAppHandle {
  app: FastifyInstance;
  dbCtx: NexusDbContext;
  coordinator: CollectorCoordinator;
  shutdown: () => Promise<void>;
  onShutdownRequested: (cb: () => void) => void;
}

const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;
const BACKUP_NAME_RE = /^nexus-backup-[0-9a-fTZ-]+\.sqlite$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

function ok<T>(data: T): ApiEnvelope<T> {
  return { ok: true, data, timestamp: new Date().toISOString() };
}

function fail(code: string, message: string): ApiErrorEnvelope {
  return { ok: false, error: { code, message }, timestamp: new Date().toISOString() };
}

const IdParamSchema = z.object({ id: z.string().min(1).max(240) });
const SlugParamSchema = z.object({ slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,80}$/) });
const DateParamSchema = z.object({ date: z.string().regex(DATE_KEY_RE) });
const MonthQuerySchema = z.object({ month: z.string().regex(MONTH_KEY_RE).optional() });
const PeriodQuerySchema = z.object({ period: z.enum(['daily', 'weekly', 'monthly']).default('weekly') });
const SearchQuerySchema = z.object({ q: z.string().max(200).default('') });
const ConnectorParamSchema = z.object({
  id: z.enum(['openai_admin', 'anthropic_admin', 'vercel_api', 'github_pat']),
});
const TaskListQuerySchema = z.object({
  q: z.string().max(200).optional(),
  platform: z.string().max(80).optional(),
  projectSlug: z.string().max(120).optional(),
  agentId: z.string().max(120).optional(),
  status: z.string().max(40).optional(),
  accuracy: z.string().max(40).optional(),
  onlyAnomalies: z
    .union([z.literal('true'), z.literal('false')])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(500).default(150),
});

function isControlTokenValid(req: FastifyRequest, expected: string): boolean {
  return timingSafeTokenEqual(req.headers[NEXUS_CONTROL_HEADER], expected);
}

export async function buildNexusApp(opts: NexusAppOptions): Promise<NexusAppHandle> {
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: false,
  });

  const effectiveLocalConfig = opts.localConfig ?? loadLocalConfig(opts.repoRoot);
  const dbCtx = createDatabaseContext(opts.dataDir, effectiveLocalConfig);
  const resolver = new WorkspacePathResolver(() => dbCtx.sqlite);
  const vault = new NexusSecretVault(opts.repoRoot, opts.dataDir);
  const journalService = new JournalService(() => dbCtx.sqlite);
  const coordinator = new CollectorCoordinator(dbCtx, resolver, journalService, {
    antigravityBrainDir: opts.antigravityBrainDir,
    codexDir: opts.codexDir,
  });
  const ingestService = new IngestAndAgentService(() => dbCtx.sqlite, resolver);
  const cloudService = new CloudAndRuntimeService(() => dbCtx.sqlite, vault);
  const zipImporter = new ExportZipImporter(() => dbCtx.sqlite, resolver);
  const onboardingService = new DemoAndOnboardingService(() => dbCtx.sqlite, {
    antigravityDir: coordinator.antigravity.getSourcePath(),
    codexDir: coordinator.codex.getSourcePath(),
  });
  const query = new TelemetryQueryService(
    dbCtx,
    resolver,
    coordinator,
    journalService,
    cloudService,
    vault,
    { host: opts.host, port: opts.port }
  );

  const shutdownListeners: Array<() => void> = [];

  await app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });
  await app.register(fastifyMultipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 4 },
  });
  registerSecurityHooks(app, opts.controlToken, opts.port);

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const where = first?.path.join('.') || 'istek';
      return reply.code(400).send(fail('VALIDATION_ERROR', `${where}: ${first?.message ?? 'Geçersiz girdi'}`));
    }
    if (err instanceof NexusDomainError) {
      return reply.code(err.statusCode).send(fail(err.code, err.message));
    }
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send(fail('PAYLOAD_TOO_LARGE', 'Yüklenen dosya 150 MB sınırını aşıyor.'));
    }
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      app.log.error(err);
    }
    return reply
      .code(status)
      .send(fail(status >= 500 ? 'INTERNAL_ERROR' : err.code ?? 'REQUEST_ERROR', status >= 500 ? 'Sunucu içi hata oluştu. Ayrıntılar data/logs altında.' : err.message));
  });

  // ---------------- Health ----------------
  app.get('/api/health', async () =>
    ok({
      status: 'ready',
      version: NEXUS_VERSION,
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      dbReady: true,
    })
  );

  // ---------------- Overview / Analytics ----------------
  app.get('/api/v1/overview', async (req) => {
    const q = DateRangeQuerySchema.parse(req.query);
    return ok(query.getOverview(q));
  });

  app.get('/api/v1/analytics', async (req) => {
    const q = AnalyticsFilterSchema.parse(req.query);
    return ok(query.getTokenAnalytics(q));
  });

  // ---------------- Calendar ----------------
  app.get('/api/v1/calendar/month', async (req) => {
    const q = MonthQuerySchema.parse(req.query);
    return ok(query.getCalendarMonth(q.month));
  });

  app.get('/api/v1/calendar/day/:date', async (req) => {
    const p = DateParamSchema.parse(req.params);
    return ok(query.getCalendarDayDetail(p.date));
  });

  // ---------------- Agents ----------------
  app.get('/api/v1/agents', async () => ok(query.getAgentsModule()));

  app.post('/api/v1/agents', async (req, reply) => {
    const body = ManagedAgentCreateSchema.parse(req.body);
    const created = ingestService.createManagedAgent(body);
    return reply.code(201).send(ok(created));
  });

  app.post('/api/v1/agents/:id/action', async (req) => {
    const p = IdParamSchema.parse(req.params);
    const body = ManagedAgentActionSchema.parse(req.body);
    return ok(await ingestService.performAgentAction(p.id, body.action));
  });

  app.delete('/api/v1/agents/:id', async (req) => {
    const p = IdParamSchema.parse(req.params);
    return ok(await ingestService.deleteManagedAgent(p.id));
  });

  // ---------------- Projects ----------------
  app.get('/api/v1/projects', async () => ok(query.listProjects()));

  app.post('/api/v1/projects', async (req, reply) => {
    const body = ProjectCreateSchema.parse(req.body);
    const created = query.createProject(body);
    resolver.reload();
    return reply.code(201).send(ok(created));
  });

  app.get('/api/v1/projects/:slug', async (req) => {
    const p = SlugParamSchema.parse(req.params);
    return ok(query.getProjectDetail(p.slug));
  });

  // ---------------- Tasks ----------------
  app.get('/api/v1/tasks', async (req) => {
    const q = TaskListQuerySchema.parse(req.query);
    return ok(query.listTasks(q));
  });

  app.get('/api/v1/tasks/:id', async (req) => {
    const p = IdParamSchema.parse(req.params);
    return ok(query.getTaskDetail(p.id));
  });

  // ---------------- Costs ----------------
  app.get('/api/v1/costs', async (req) => {
    const q = MonthQuerySchema.parse(req.query);
    return ok(query.getCostManagement(q.month));
  });

  app.put('/api/v1/costs/budget', async (req) => {
    const body = BudgetUpdateSchema.parse(req.body);
    return ok(query.updateBudget(body));
  });

  app.post('/api/v1/costs/subscriptions', async (req) => {
    const body = SubscriptionUpsertSchema.parse(req.body);
    return ok(query.upsertSubscription(body));
  });

  app.delete('/api/v1/costs/subscriptions/:id', async (req) => {
    const p = IdParamSchema.parse(req.params);
    return ok(query.deleteSubscription(p.id));
  });

  // ---------------- Insights & Journal ----------------
  app.get('/api/v1/insights', async (req) => {
    const q = PeriodQuerySchema.parse(req.query);
    return ok(query.getInsightsModule(q.period));
  });

  app.put('/api/v1/insights/journals/:date', async (req) => {
    const p = DateParamSchema.parse(req.params);
    const body = JournalNoteUpdateSchema.parse(req.body);
    return ok(journalService.updateUserNotes(p.date, body.userNotes));
  });

  // ---------------- Search ----------------
  app.get('/api/v1/search', async (req) => {
    const q = SearchQuerySchema.parse(req.query);
    const trimmed = q.q.trim();
    return ok({ query: trimmed, hits: trimmed ? dbCtx.searchEverything(trimmed, 24) : [] });
  });

  // ---------------- Live / Ingest ----------------
  app.get('/api/v1/live/recent', async () => ok(query.getRecentActivities(60)));

  app.post('/api/v1/ingest', async (req, reply) => {
    const contentType = String(req.headers['content-type'] ?? '');
    if (!contentType.toLowerCase().startsWith('application/json')) {
      return reply.code(415).send(fail('UNSUPPORTED_MEDIA_TYPE', 'Ingest uç noktası yalnızca application/json kabul eder.'));
    }
    const raw = req.body as unknown;
    const events =
      raw && typeof raw === 'object' && 'events' in (raw as Record<string, unknown>)
        ? IngestBatchSchema.parse(raw).events
        : [IngestEventSchema.parse(raw)];
    const result = ingestService.ingestEvents(events);
    for (const item of result.activities) {
      coordinator.broadcast({ type: 'activity', item });
    }
    if (result.processed > 0) {
      dbCtx.rebuildRollupsAndAnomalies();
    }
    return reply.code(202).send(ok({ processed: result.processed, eventId: result.activities[0]?.id ?? null }));
  });

  app.get('/ws/live', { websocket: true }, (socket) => {
    const send = (msg: LiveWsMessage) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(msg));
      }
    };
    send({
      type: 'hello',
      serverTime: new Date().toISOString(),
      connectedClients: app.websocketServer.clients.size,
      recent: query.getRecentActivities(25),
    });
    const unsubscribe = coordinator.onLiveMessage(send);
    socket.on('message', (data: Buffer) => {
      const text = data.toString('utf8');
      if (text.length > 512) return;
      try {
        const parsed = JSON.parse(text) as { type?: unknown };
        if (parsed.type === 'ping') {
          send({ type: 'pong', serverTime: new Date().toISOString() });
        }
      } catch (parseErr) {
        app.log.debug({ parseErr }, 'Ignored malformed WS client frame');
      }
    });
    socket.on('close', unsubscribe);
    socket.on('error', unsubscribe);
  });

  // ---------------- System ----------------
  app.get('/api/v1/system/health', async () => ok(await query.getSystemHealth()));

  app.post('/api/v1/system/sync', async () => {
    const summary = await coordinator.runIncrementalSync('manual');
    return ok({
      ...summary,
      syncedCollectors: 3,
      newTurns: summary.antigravityTurns + summary.codexTurns,
    });
  });

  app.get('/api/v1/system/connectors', async () => ok(cloudService.listConnectors()));

  app.put('/api/v1/system/connectors/:id', async (req) => {
    const p = ConnectorParamSchema.parse(req.params);
    const body = ConnectorConfigUpdateSchema.parse(req.body);
    return ok(cloudService.updateConnectorConfig(p.id, body));
  });

  app.post('/api/v1/system/connectors/:id/test', async (req) => {
    const p = ConnectorParamSchema.parse(req.params);
    return ok(await cloudService.testConnector(p.id));
  });

  app.post('/api/v1/system/vault', async (req) => {
    const body = VaultCredentialUpsertSchema.parse(req.body);
    return ok(cloudService.upsertVaultCredential(body));
  });

  app.delete('/api/v1/system/vault/:id', async (req) => {
    const p = ConnectorParamSchema.parse(req.params);
    return ok(cloudService.deleteVaultCredential(p.id));
  });

  app.post('/api/v1/system/backup', async () => {
    const b = dbCtx.createAtomicBackup();
    return ok({ fileName: b.fileName, sizeBytes: b.sizeBytes, sha256: b.sha256, createdAt: b.createdAt });
  });

  app.get('/api/v1/system/backup/:fileName', async (req, reply: FastifyReply) => {
    const p = z.object({ fileName: z.string().regex(BACKUP_NAME_RE) }).parse(req.params);
    const full = path.join(opts.dataDir, 'backups', p.fileName);
    if (!fs.existsSync(full)) {
      return reply.code(404).send(fail('NOT_FOUND', 'Yedek dosyası bulunamadı.'));
    }
    reply.header('Content-Type', 'application/vnd.sqlite3');
    reply.header('Content-Disposition', `attachment; filename="${p.fileName}"`);
    return reply.send(fs.createReadStream(full));
  });

  app.post('/api/v1/system/restore', async (req, reply) => {
    const file = await req.file();
    if (!file) {
      return reply.code(400).send(fail('FILE_REQUIRED', 'Geri yükleme için .sqlite dosyası gerekli.'));
    }
    if (!/\.(sqlite|db)$/i.test(file.filename)) {
      return reply.code(400).send(fail('INVALID_FILE_TYPE', 'Yalnızca .sqlite veya .db yedek dosyaları kabul edilir.'));
    }
    const buf = await file.toBuffer();
    const header = buf.subarray(0, 16).toString('latin1');
    if (header !== 'SQLite format 3\u0000') {
      return reply.code(400).send(fail('INVALID_SQLITE', 'Dosya geçerli bir SQLite veritabanı değil.'));
    }
    const safeName = path.basename(file.filename);
    const tmpPath = path.join(opts.dataDir, 'backups', `.restore-tmp-${crypto.randomUUID()}.sqlite`);
    fs.writeFileSync(tmpPath, buf);
    try {
      await coordinator.stopWatchers();
      try {
        dbCtx.restoreFromBackupFile(tmpPath);
      } catch (err) {
        throw new NexusDomainError(
          400,
          'INVALID_BACKUP_FILE',
          err instanceof Error ? err.message : 'Geçersiz yedek dosyası.'
        );
      }
      resolver.reload();
    } finally {
      fs.rmSync(tmpPath, { force: true });
      if (opts.enableWatchers !== false) {
        coordinator.startWatchers();
      }
    }
    return ok({ restored: true, fileName: safeName, restoredAt: new Date().toISOString() });
  });

  app.post('/api/v1/system/import-zip', async (req, reply) => {
    const file = await req.file();
    if (!file) {
      return reply.code(400).send(fail('FILE_REQUIRED', 'İçe aktarma için resmi .zip dışa aktarım dosyası gerekli.'));
    }
    if (!/\.zip$/i.test(file.filename)) {
      return reply.code(400).send(fail('INVALID_FILE_TYPE', 'Yalnızca ChatGPT / Claude resmi .zip dışa aktarımları kabul edilir.'));
    }
    const buf = await file.toBuffer();
    const result = zipImporter.importZipBuffer(path.basename(file.filename), buf);
    dbCtx.rebuildRollupsAndAnomalies();
    journalService.syncDailyJournals();
    return ok(result);
  });

  // ---------------- Onboarding & Isolated Demo Mode ----------------
  app.get('/api/v1/onboarding/status', async () => ok(onboardingService.getOnboardingStatus()));

  app.post('/api/v1/onboarding/scan-repos', async (req) => {
    const body = z.object({ baseDir: z.string().min(1).max(500) }).parse(req.body);
    return ok(onboardingService.scanWorkspaceRepos(body.baseDir));
  });

  app.post('/api/v1/onboarding/demo/load', async () => {
    const res = onboardingService.seedDemoData();
    resolver.reload();
    dbCtx.rebuildRollupsAndAnomalies();
    journalService.syncDailyJournals();
    return ok(res);
  });

  app.post('/api/v1/onboarding/demo/clear', async () => {
    const res = onboardingService.clearDemoData();
    resolver.reload();
    dbCtx.rebuildRollupsAndAnomalies();
    journalService.syncDailyJournals();
    return ok(res);
  });

  app.post('/api/v1/system/shutdown', async (req, reply) => {
    if (!isControlTokenValid(req, opts.controlToken)) {
      return reply.code(403).send(fail('UNAUTHORIZED_CONTROL', 'Kapatma yalnızca doğrulanmış yerel kontrol belirteciyle yapılabilir.'));
    }
    reply.send(ok({ shuttingDown: true }));
    setImmediate(() => {
      for (const cb of shutdownListeners) cb();
    });
    return reply;
  });

  // ---------------- Static SPA (production) ----------------
  const webDist = path.join(opts.repoRoot, 'apps', 'web', 'dist');
  const indexHtml = path.join(webDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: false, index: false });
    app.get('/', (_req, reply) => reply.type('text/html').sendFile('index.html'));
    app.setNotFoundHandler((req, reply) => {
      const urlPath = req.url.split('?')[0] ?? '';
      if (req.method === 'GET' && !urlPath.startsWith('/api/') && !urlPath.startsWith('/ws/')) {
        return reply.type('text/html').sendFile('index.html');
      }
      return reply.code(404).send(fail('NOT_FOUND', `Uç nokta bulunamadı: ${req.method} ${urlPath}`));
    });
  } else {
    app.setNotFoundHandler((req, reply) =>
      reply.code(404).send(fail('NOT_FOUND', `Uç nokta bulunamadı: ${req.method} ${req.url.split('?')[0] ?? ''}`))
    );
  }

  let closed = false;
  const shutdown = async () => {
    if (closed) return;
    closed = true;
    await coordinator.stopWatchers();
    await ingestService.shutdownAllManagedProcesses();
    for (const client of app.websocketServer?.clients ?? []) {
      client.close(1001, 'NEXUS shutdown');
    }
    await app.close();
    vault.dispose();
    dbCtx.checkpointAndClose();
  };

  if (opts.initialSync !== false) {
    await coordinator.runIncrementalSync('startup');
  }
  if (opts.enableWatchers !== false) {
    coordinator.startWatchers();
  }

  return {
    app,
    dbCtx,
    coordinator,
    shutdown,
    onShutdownRequested: (cb) => shutdownListeners.push(cb),
  };
}
