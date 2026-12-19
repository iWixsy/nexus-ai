import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabaseContext, type NexusDbContext } from '../src/db/connection.js';
import { WorkspacePathResolver } from '../src/domain/workspaceResolver.js';
import { ClaudeCodeCollector } from '../src/collectors/claudeCodeCollector.js';
import { ClineCollector } from '../src/collectors/clineCollector.js';

const tempDirs: string[] = [];
const openDbs: NexusDbContext[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const ctx of openDbs.splice(0)) {
    try {
      ctx.close();
    } catch {
      // Ignore already closed test DB
    }
  }
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp lock race
    }
  }
});

describe('ClaudeCodeCollector & ClineCollector', () => {
  it('ingests Claude Code JSONL transcripts idempotently with 5D tokens and shadow value', () => {
    const dbDir = makeTempDir('nexus-cc-db-');
    const claudeDir = makeTempDir('nexus-cc-logs-');
    const projectDir = path.join(claudeDir, 'projects', 'demo-app');
    fs.mkdirSync(projectDir, { recursive: true });

    const sessionFile = path.join(projectDir, 'sess-001.jsonl');
    const lines = [
      JSON.stringify({
        type: 'user',
        sessionId: 'sess-001',
        cwd: '/tmp/demo-app',
        timestamp: '2026-12-19T10:00:00.000Z',
        message: { role: 'user', content: 'Refactor API pagination helper' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'sess-001',
        uuid: 'u-1',
        cwd: '/tmp/demo-app',
        timestamp: '2026-12-19T10:00:05.000Z',
        message: {
          id: 'msg-001',
          role: 'assistant',
          model: 'claude-sonnet-4',
          content: [
            { type: 'thinking', thinking: 'a'.repeat(400) },
            { type: 'tool_use', name: 'Read', input: { file_path: 'src/api.ts' } },
            { type: 'text', text: 'Updated pagination helper cleanly.' },
          ],
          usage: {
            input_tokens: 1200,
            cache_read_input_tokens: 4000,
            cache_creation_input_tokens: 800,
            output_tokens: 350,
          },
        },
      }),
    ];
    fs.writeFileSync(sessionFile, `${lines.join('\n')}\n`, 'utf8');

    const dbCtx = createDatabaseContext(path.join(dbDir, 'nexus.sqlite'));
    openDbs.push(dbCtx);
    const resolver = new WorkspacePathResolver(() => dbCtx.sqlite);
    const collector = new ClaudeCodeCollector(() => dbCtx.sqlite, resolver, claudeDir);

    const first = collector.sync();
    expect(first.filesScanned).toBe(1);
    expect(first.newTurns).toBe(1);

    const turn = dbCtx.sqlite
      .prepare("SELECT * FROM task_turns WHERE platform = 'claude_code'")
      .get() as {
      uncached_input_tokens: number;
      cached_input_tokens: number;
      cache_write_tokens: number;
      output_tokens: number;
      reasoning_tokens: number;
      billing_mode: string;
      token_accuracy: string;
      real_api_cost_usd: number;
      shadow_api_value_usd: number;
    };

    expect(turn.uncached_input_tokens).toBe(1200);
    expect(turn.cached_input_tokens).toBe(4000);
    expect(turn.cache_write_tokens).toBe(800);
    expect(turn.output_tokens).toBe(350);
    expect(turn.reasoning_tokens).toBe(100);
    expect(turn.billing_mode).toBe('SUBSCRIPTION_QUOTA');
    expect(turn.token_accuracy).toBe('EXACT');
    expect(turn.real_api_cost_usd).toBe(0);
    expect(turn.shadow_api_value_usd).toBeGreaterThan(0);

    // Second sync should be idempotent (0 new turns)
    const second = collector.sync();
    expect(second.newTurns).toBe(0);
  });

  it('ingests Cline / Roo Code ui_messages.json tasks with exact cost and tokens', () => {
    const dbDir = makeTempDir('nexus-cline-db-');
    const clineTasksDir = makeTempDir('nexus-cline-tasks-');
    const taskDir = path.join(clineTasksDir, '1734600000000');
    fs.mkdirSync(taskDir, { recursive: true });

    const uiMessages = [
      { ts: 1734600000000, type: 'say', say: 'task', text: 'Add dark mode toggle' },
      {
        ts: 1734600005000,
        type: 'say',
        say: 'api_req_started',
        text: JSON.stringify({
          tokensIn: 2500,
          tokensOut: 420,
          cacheWrites: 600,
          cacheReads: 1000,
          cost: 0.0185,
          model: 'claude-sonnet-4',
        }),
      },
      {
        ts: 1734600012000,
        type: 'say',
        say: 'api_req_started',
        text: JSON.stringify({
          tokensIn: 900,
          tokensOut: 180,
          cacheWrites: 0,
          cacheReads: 2200,
          cost: 0.0072,
          model: 'claude-sonnet-4',
        }),
      },
    ];
    fs.writeFileSync(path.join(taskDir, 'ui_messages.json'), JSON.stringify(uiMessages), 'utf8');

    const dbCtx = createDatabaseContext(path.join(dbDir, 'nexus.sqlite'));
    openDbs.push(dbCtx);
    const resolver = new WorkspacePathResolver(() => dbCtx.sqlite);
    const collector = new ClineCollector(() => dbCtx.sqlite, resolver, clineTasksDir);

    const first = collector.sync();
    expect(first.filesScanned).toBe(1);
    expect(first.newTurns).toBe(2);

    const row = dbCtx.sqlite
      .prepare(
        "SELECT COUNT(*) AS cnt, SUM(real_api_cost_usd) AS cost, SUM(uncached_input_tokens) AS inp FROM task_turns WHERE platform = 'cline'"
      )
      .get() as { cnt: number; cost: number; inp: number };

    expect(row.cnt).toBe(2);
    expect(row.inp).toBe(3400);
    expect(row.cost).toBeCloseTo(0.0257, 5);

    // Second sync should be idempotent
    const second = collector.sync();
    expect(second.newTurns).toBe(0);
  });
});
