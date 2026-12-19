import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { NEXUS_CONTROL_HEADER, NEXUS_CSRF_HEADER, NEXUS_CSRF_VALUE } from '@nexus/shared';
import { buildNexusApp, type NexusAppHandle } from '../src/app.js';
import { NexusSecretVault } from '../src/security/vaultCrypto.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');

const CSRF_HEADERS = {
  [NEXUS_CSRF_HEADER]: NEXUS_CSRF_VALUE,
};

describe('NEXUS AI server & security integration suite', () => {
  let tmpRoot = '';
  let dataDir = '';
  let fakeBrainDir = '';
  let fakeCodexDir = '';
  let controlToken = '';
  let handle: NexusAppHandle;

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-int-test-'));
    dataDir = path.join(tmpRoot, 'data');
    fakeBrainDir = path.join(tmpRoot, 'brain');
    fakeCodexDir = path.join(tmpRoot, 'codex');
    controlToken = crypto.randomBytes(32).toString('hex');

    // Seed synthetic Antigravity transcript with subagent handoff
    const convDir = path.join(fakeBrainDir, 'conv-alpha-01', '.system_generated', 'logs');
    fs.mkdirSync(convDir, { recursive: true });
    const agLines = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-06T09:00:00.000Z',
        content: 'Optimize query throughput in SampleApp service',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-06T09:00:05.000Z',
        model: 'gemini-4-carbon-high',
        input_tokens: 18_000,
        cache_read_tokens: 42_000,
        output_tokens: 1_400,
        tool_calls: [
          { name: 'read_file', args: { Path: '/workspace/sample-app/src/index.ts' } },
          {
            name: 'invoke_subagent',
            args: {
              TypeName: '"database-specialist"',
              Role: '"SQL Optimizer"',
              Model: '"pro"',
            },
          },
        ],
      }),
    ];
    fs.writeFileSync(path.join(convDir, 'transcript.jsonl'), `${agLines.join('\n')}\n`, 'utf8');

    // Seed synthetic Codex session emitting BOTH token_usage_record and token_count (must NOT double-count!)
    const codexSessDir = path.join(fakeCodexDir, 'sessions', '2026', '12', '06');
    fs.mkdirSync(codexSessDir, { recursive: true });
    fs.writeFileSync(
      path.join(fakeCodexDir, 'session_index.jsonl'),
      `${JSON.stringify({ id: 'cx-001', thread_name: 'Codex Token Accounting Verification', updated_at: '2026-12-06T10:00:00Z' })}\n`,
      'utf8'
    );
    const codexLines = [
      JSON.stringify({
        timestamp: '2026-12-06T10:00:00.000Z',
        ordinal: 1,
        type: 'session_meta',
        payload: { id: 'cx-001', cwd: '/workspace/sample-app' },
      }),
      JSON.stringify({
        timestamp: '2026-12-06T10:00:01.000Z',
        ordinal: 2,
        type: 'turn_context',
        payload: { turn_id: 't-1', model: 'gpt-6-luna', cwd: '/workspace/sample-app' },
      }),
      JSON.stringify({
        timestamp: '2026-12-06T10:00:04.000Z',
        ordinal: 3,
        type: 'token_usage_record',
        payload: {
          turn_id: 't-1',
          response_id: 'resp-1',
          usage: {
            input_tokens: 20_000,
            cached_input_tokens: 12_000,
            cache_write_input_tokens: 0,
            output_tokens: 500,
            reasoning_output_tokens: 100,
            total_tokens: 20_500,
          },
        },
      }),
      JSON.stringify({
        timestamp: '2026-12-06T10:00:04.100Z',
        ordinal: 4,
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            last_token_usage: {
              input_tokens: 20_000,
              cached_input_tokens: 12_000,
              cache_write_input_tokens: 0,
              output_tokens: 500,
              reasoning_output_tokens: 100,
              total_tokens: 20_500,
            },
          },
        },
      }),
    ];
    fs.writeFileSync(path.join(codexSessDir, 'rollout-cx-001.jsonl'), `${codexLines.join('\n')}\n`, 'utf8');

    handle = await buildNexusApp({
      repoRoot,
      dataDir,
      host: '127.0.0.1',
      port: 4700,
      controlToken,
      antigravityBrainDir: fakeBrainDir,
      codexDir: fakeCodexDir,
      localConfig: {
        projects: [
          {
            id: 'proj-sample-app',
            slug: 'sample-app',
            name: 'SampleApp',
            description: 'Generic test workspace',
            colorHex: '#22c55e',
            pathMatchers: ['/workspace/sample-app', 'sample-app'],
            gitRepoPath: null,
            priority: 10,
          },
          {
            id: 'proj-turkish-fts',
            slug: 'kisisel-site',
            name: 'Kişisel Portfolyo',
            description: 'Türkçe arama doğrulama projesi',
            colorHex: '#38bdf8',
            pathMatchers: ['kisisel-site'],
            gitRepoPath: null,
            priority: 20,
          },
        ],
        ignorePathPatterns: ['ignored-legacy-folder'],
        subscriptions: [],
      },
      enableWatchers: false,
      initialSync: true,
      logger: false,
    });
  });

  afterAll(async () => {
    await handle?.shutdown();
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces WAL mode, foreign keys, and strict SQLite CHECK invariants', () => {
    const mode = handle.dbCtx.sqlite.pragma('journal_mode', { simple: true });
    expect(String(mode).toLowerCase()).toBe('wal');
    expect(handle.dbCtx.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);

    expect(() =>
      handle.dbCtx.sqlite
        .prepare(
          `INSERT INTO tasks (id, external_id, platform, title, billing_mode, token_accuracy, real_api_cost_usd, started_at, updated_at)
           VALUES ('bad-1', 'bad-1', 'antigravity', 'Invalid', 'SUBSCRIPTION_QUOTA', 'EXACT', 12.5, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z')`
        )
        .run()
    ).toThrow();

    expect(() =>
      handle.dbCtx.sqlite
        .prepare(
          `INSERT INTO tasks (id, external_id, platform, title, billing_mode, token_accuracy, uncached_input_tokens, started_at, updated_at)
           VALUES ('bad-2', 'bad-2', 'local_git', 'Invalid Event', 'LOCAL_FREE', 'NOT_APPLICABLE', 0, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z')`
        )
        .run()
    ).toThrow();
  });

  it('ingests Antigravity & Codex accurately with ZERO Codex double-counting', () => {
    const codexRow = handle.dbCtx.sqlite
      .prepare(
        `SELECT uncached_input_tokens AS uncached, cached_input_tokens AS cached, output_tokens AS outTok, reasoning_tokens AS reasonTok, real_api_cost_usd AS realCost, shadow_api_value_usd AS shadow
         FROM tasks WHERE platform = 'openai_codex'`
      )
      .get() as {
      uncached: number;
      cached: number;
      outTok: number;
      reasonTok: number;
      realCost: number;
      shadow: number;
    };

    expect(codexRow.uncached).toBe(8_000);
    expect(codexRow.cached).toBe(12_000);
    expect(codexRow.outTok).toBe(400);
    expect(codexRow.reasonTok).toBe(100);
    expect(codexRow.realCost).toBe(0);
    expect(codexRow.shadow).toBeGreaterThan(0);

    const handoffs = handle.dbCtx.sqlite
      .prepare('SELECT COUNT(*) AS c FROM agent_handoffs WHERE child_agent_id = ?')
      .get('database-specialist') as { c: number };
    expect(handoffs.c).toBe(1);
  });

  it('blocks DNS-rebinding, cross-origin requests, missing CSRF header, and unauthorized shutdown', async () => {
    const rebind = await handle.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'evil.attacker.com' },
    });
    expect(rebind.statusCode).toBe(403);

    const crossOrigin = await handle.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: '127.0.0.1:4700', origin: 'https://evil.example' },
    });
    expect(crossOrigin.statusCode).toBe(403);

    const noCsrf = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/backup',
      headers: { host: '127.0.0.1:4700' },
      payload: {},
    });
    expect(noCsrf.statusCode).toBe(403);

    const unauthShutdown = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/shutdown',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: {},
    });
    expect(unauthShutdown.statusCode).toBe(403);

    const validCtl = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/backup',
      headers: { host: '127.0.0.1:4700', [NEXUS_CONTROL_HEADER]: controlToken },
      payload: {},
    });
    expect(validCtl.statusCode).toBe(200);
  });

  it('serves all 10 module API endpoints and diacritics-insensitive FTS5 search cleanly', async () => {
    const urls = [
      '/api/health',
      '/api/v1/overview?range=30d',
      '/api/v1/analytics?range=30d&granularity=day',
      '/api/v1/calendar/month?month=2026-12',
      '/api/v1/calendar/day/2026-12-06',
      '/api/v1/agents',
      '/api/v1/projects',
      '/api/v1/projects/sample-app',
      '/api/v1/tasks',
      '/api/v1/costs?month=2026-12',
      '/api/v1/insights?period=weekly',
      '/api/v1/system/health',
      '/api/v1/live/recent',
      '/api/v1/onboarding/status',
    ];

    for (const url of urls) {
      const res = await handle.app.inject({
        method: 'GET',
        url,
        headers: { host: '127.0.0.1:4700' },
      });
      expect(res.statusCode, `GET ${url}`).toBe(200);
      const body = res.json() as { ok: boolean };
      expect(body.ok, `envelope ok on ${url}`).toBe(true);
    }

    const searchRes = await handle.app.inject({
      method: 'GET',
      url: '/api/v1/search?q=kisisel',
      headers: { host: '127.0.0.1:4700' },
    });
    expect(searchRes.statusCode).toBe(200);
    const searchBody = searchRes.json() as { ok: true; data: { hits: Array<{ title: string }> } };
    expect(searchBody.data.hits.some((h) => h.title.includes('Kişisel Portfolyo'))).toBe(true);
  });

  it('forbids process control on OBSERVABLE_AGENT and detects statistical token anomalies', async () => {
    const res = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/agents/database-specialist/action',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: { action: 'stop' },
    });
    expect(res.statusCode).toBe(403);

    const events = [1, 2, 3, 4, 5, 6].map((i) => ({
      externalId: `norm-${i}`,
      sessionId: `sess-norm-${i}`,
      taskTitle: `Normal task ${i}`,
      agentName: 'Local Bench Agent',
      model: 'gemini-4-carbon-high',
      billingMode: 'SUBSCRIPTION_QUOTA' as const,
      tokenAccuracy: 'EXACT' as const,
      uncachedInputTokens: 4_000,
      cachedInputTokens: 6_000,
      outputTokens: 500,
      occurredAt: '2026-12-06T11:00:00.000Z',
    }));
    events.push({
      externalId: 'spike-99',
      sessionId: 'sess-spike-99',
      taskTitle: 'Token Spike Outlier Task',
      agentName: 'Local Bench Agent',
      model: 'gemini-4-carbon-high',
      billingMode: 'SUBSCRIPTION_QUOTA' as const,
      tokenAccuracy: 'EXACT' as const,
      uncachedInputTokens: 900_000,
      cachedInputTokens: 450_000,
      outputTokens: 50_000,
      occurredAt: '2026-12-06T11:05:00.000Z',
    });

    const ingestRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/ingest',
      headers: { host: '127.0.0.1:4700', 'content-type': 'application/json' },
      payload: { events },
    });
    expect(ingestRes.statusCode).toBe(202);

    const anomaliesRes = await handle.app.inject({
      method: 'GET',
      url: '/api/v1/tasks?onlyAnomalies=true',
      headers: { host: '127.0.0.1:4700' },
    });
    const list = (anomaliesRes.json() as { ok: true; data: Array<{ title: string; isAnomaly: boolean }> }).data;
    expect(list.some((t) => t.title === 'Token Spike Outlier Task' && t.isAnomaly)).toBe(true);
  });

  it('encrypts vault secrets on active OS backend & POSIX fallback and exposes only masked last-4', async () => {
    const saveRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/vault',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: {
        connectorId: 'openai_admin',
        label: 'Test Org Key',
        secretValue: 'sk-admin-super-secret-4321',
      },
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.body).not.toContain('sk-admin-super-secret-4321');
    expect(saveRes.body).toContain('4321');

    const row = handle.dbCtx.sqlite
      .prepare(
        `SELECT ciphertext_b64 AS ciphertextB64, iv_b64 AS ivB64, auth_tag_b64 AS authTagB64,
                wrapped_dek_b64 AS wrappedDekB64, dek_iv_b64 AS dekIvB64, dek_tag_b64 AS dekTagB64
         FROM vault_credentials WHERE connector_id = 'openai_admin'`
      )
      .get() as {
      ciphertextB64: string;
      ivB64: string;
      authTagB64: string;
      wrappedDekB64: string;
      dekIvB64: string;
      dekTagB64: string;
    };
    const vaultCheck = new NexusSecretVault(repoRoot, dataDir);
    expect(vaultCheck.decryptSecret('openai_admin', row)).toBe('sk-admin-super-secret-4321');
    expect(() => vaultCheck.decryptSecret('github_pat', row)).toThrow();
    vaultCheck.dispose();

    // Verify POSIX 0600 AES-256-GCM fallback works identically across macOS/Linux
    const posixDir = path.join(tmpRoot, 'posix-vault');
    const posixVault = new NexusSecretVault(repoRoot, posixDir, { forcePosixFallback: true });
    expect(posixVault.getBackendLabel()).toBe('posix-0600-aes256gcm');
    expect(posixVault.ensureInitialized()).toBe(true);
    const enc = posixVault.encryptSecret('anthropic_admin', 'sk-ant-posix-9988');
    expect(posixVault.decryptSecret('anthropic_admin', enc)).toBe('sk-ant-posix-9988');
    expect(() => posixVault.decryptSecret('vercel_api', enc)).toThrow();
    posixVault.dispose();

    const delRes = await handle.app.inject({
      method: 'DELETE',
      url: '/api/v1/system/vault/openai_admin',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('imports official ChatGPT ZIP export as ESTIMATED_TOKENIZER and rejects zip-slip', async () => {
    const conversations = [
      {
        id: 'cgpt-conv-1',
        title: 'Sample Export Conversation',
        create_time: 1796550000,
        update_time: 1796550120,
        mapping: {
          n1: {
            id: 'n1',
            message: {
              id: 'm1',
              author: { role: 'user' },
              create_time: 1796550000,
              content: { parts: ['Can you explain SQLite WAL performance?'] },
            },
          },
          n2: {
            id: 'n2',
            parent: 'n1',
            message: {
              id: 'm2',
              author: { role: 'assistant' },
              create_time: 1796550040,
              metadata: { model_slug: 'gpt-4o' },
              content: { parts: ['WAL mode enables concurrent readers alongside a single writer.'] },
            },
          },
        },
      },
    ];
    const zipBytes = zipSync({ 'conversations.json': strToU8(JSON.stringify(conversations)) });
    const boundary = '----NexusTestBoundary777';
    const buildMultipart = (fileName: string, content: Uint8Array) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/zip\r\n\r\n`
        ),
        Buffer.from(content),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

    const okImport = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/import-zip',
      headers: {
        host: '127.0.0.1:4700',
        ...CSRF_HEADERS,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: buildMultipart('chatgpt-export.zip', zipBytes),
    });
    expect(okImport.statusCode).toBe(200);
    const importedTask = handle.dbCtx.sqlite
      .prepare("SELECT token_accuracy AS acc FROM tasks WHERE platform = 'chatgpt_export'")
      .get() as { acc: string } | undefined;
    expect(importedTask?.acc).toBe('ESTIMATED_TOKENIZER');

    const badZip = zipSync({ '../evil.json': strToU8('{}') });
    const badRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/import-zip',
      headers: {
        host: '127.0.0.1:4700',
        ...CSRF_HEADERS,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: buildMultipart('evil.zip', badZip),
    });
    expect(badRes.statusCode).toBe(400);
  });

  it('loads and clears isolated demo data without touching real user records and guards repo scanning', async () => {
    const beforeReal = (
      handle.dbCtx.sqlite.prepare("SELECT COUNT(*) AS c FROM tasks WHERE id NOT LIKE 'demo-%'").get() as { c: number }
    ).c;

    const loadRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/onboarding/demo/load',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: {},
    });
    expect(loadRes.statusCode).toBe(200);

    const statusDuringDemo = (
      (await handle.app.inject({
        method: 'GET',
        url: '/api/v1/onboarding/status',
        headers: { host: '127.0.0.1:4700' },
      })).json() as { ok: true; data: { demoActive: boolean; demoTaskCount: number } }
    ).data;
    expect(statusDuringDemo.demoActive).toBe(true);
    expect(statusDuringDemo.demoTaskCount).toBeGreaterThanOrEqual(10);

    const demoTurnsCount = (
      handle.dbCtx.sqlite.prepare("SELECT COUNT(*) AS c FROM task_turns WHERE id LIKE 'demo-%'").get() as { c: number }
    ).c;
    expect(demoTurnsCount).toBeGreaterThan(50);

    const ovDuringDemo = (
      (await handle.app.inject({
        method: 'GET',
        url: '/api/v1/overview?range=30d',
        headers: { host: '127.0.0.1:4700' },
      })).json() as { ok: true; data: { costs: { realApiCostUsd: number; shadowApiValueUsd: number }; rangeTokens5D: { totalTokens: number } } }
    ).data;
    expect(ovDuringDemo.rangeTokens5D.totalTokens).toBeGreaterThan(1_000_000);
    expect(ovDuringDemo.costs.realApiCostUsd).toBeGreaterThan(0);
    expect(ovDuringDemo.costs.shadowApiValueUsd).toBeGreaterThan(0);

    const clearRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/onboarding/demo/clear',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: {},
    });
    expect(clearRes.statusCode).toBe(200);

    const afterReal = (
      handle.dbCtx.sqlite.prepare("SELECT COUNT(*) AS c FROM tasks WHERE id NOT LIKE 'demo-%'").get() as { c: number }
    ).c;
    const afterDemo = (
      handle.dbCtx.sqlite.prepare("SELECT COUNT(*) AS c FROM tasks WHERE id LIKE 'demo-%'").get() as { c: number }
    ).c;
    expect(afterReal).toBe(beforeReal);
    expect(afterDemo).toBe(0);

    // Repo scan rejects UNC and restricted system paths
    const badScan = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/onboarding/scan-repos',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: { baseDir: '\\\\evil\\share' },
    });
    expect(badScan.statusCode).toBe(400);

    // Repo scan discovers real local git repo inside tmpRoot
    const fakeRepo = path.join(tmpRoot, 'my-cool-project');
    fs.mkdirSync(path.join(fakeRepo, '.git'), { recursive: true });
    const okScan = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/onboarding/scan-repos',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: { baseDir: tmpRoot },
    });
    expect(okScan.statusCode).toBe(200);
    const scanned = (okScan.json() as { ok: true; data: Array<{ slug: string }> }).data;
    expect(scanned.some((r) => r.slug === 'my-cool-project')).toBe(true);
  });

  it('passes security regression tests (H2 UNC/eval, H4 journal delete trigger, M1 UTF-8 token, M7 FTS NUL byte)', async () => {
    handle.dbCtx.sqlite
      .prepare(
        `INSERT OR REPLACE INTO daily_journals (date, headline, auto_summary_markdown, user_notes, updated_at)
         VALUES ('2026-01-15', 'Temp Journal', 'Summary', '', '2026-01-15T12:00:00Z')`
      )
      .run();
    expect(() =>
      handle.dbCtx.sqlite.prepare("DELETE FROM daily_journals WHERE date = '2026-01-15'").run()
    ).not.toThrow();

    const uncRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/agents',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: {
        id: 'bad-unc-agent',
        name: 'Bad UNC',
        workingDirectory: tmpRoot,
        startCommand: '\\\\evil\\share\\node.exe index.js',
      },
    });
    expect(uncRes.statusCode).toBe(400);

    const evalRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/agents',
      headers: { host: '127.0.0.1:4700', ...CSRF_HEADERS },
      payload: {
        id: 'bad-eval-agent',
        name: 'Bad Eval',
        workingDirectory: tmpRoot,
        startCommand: 'node -e "console.log(1)"',
      },
    });
    expect(evalRes.statusCode).toBe(400);

    const multiByteToken = 'ü'.repeat(controlToken.length);
    const tokRes = await handle.app.inject({
      method: 'POST',
      url: '/api/v1/system/shutdown',
      headers: { host: '127.0.0.1:4700', [NEXUS_CONTROL_HEADER]: multiByteToken },
      payload: {},
    });
    expect(tokRes.statusCode).toBe(403);

    const nulSearch = await handle.app.inject({
      method: 'GET',
      url: '/api/v1/search?q=sample%00app',
      headers: { host: '127.0.0.1:4700' },
    });
    expect(nulSearch.statusCode).toBe(200);
  });
});
