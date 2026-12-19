import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { ActivityFeedItem } from '@nexus/shared';
import { compute5DCostUsd, matchPricingRule } from '../db/pricingSeed.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import {
  extractFirstMeaningfulTitle,
  getCollectorCursor,
  isIgnoredArtifact,
  loadPricingCatalog,
  normalizeIsoTimestamp,
  recomputeTaskFromTurns,
  resolveSafeProjectId,
  upsertCollectorCursor,
} from './collectorUtils.js';

interface ClineUiMessage {
  ts?: number;
  type?: string;
  say?: string;
  text?: string;
}

interface ClineApiReqPayload {
  request?: string;
  tokensIn?: number;
  tokensOut?: number;
  cacheWrites?: number;
  cacheReads?: number;
  cost?: number;
  model?: string;
}

export interface ClineSyncResult {
  filesScanned: number;
  filesUpdated: number;
  newTurns: number;
  emittedActivities: ActivityFeedItem[];
}

function getDefaultExtensionTaskDirs(): string[] {
  const home = os.homedir();
  const baseCandidates: string[] = [];

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    baseCandidates.push(
      path.join(appData, 'Code', 'User', 'globalStorage'),
      path.join(appData, 'Cursor', 'User', 'globalStorage'),
      path.join(appData, 'VSCodium', 'User', 'globalStorage')
    );
  } else if (process.platform === 'darwin') {
    const appSupport = path.join(home, 'Library', 'Application Support');
    baseCandidates.push(
      path.join(appSupport, 'Code', 'User', 'globalStorage'),
      path.join(appSupport, 'Cursor', 'User', 'globalStorage'),
      path.join(appSupport, 'VSCodium', 'User', 'globalStorage')
    );
  } else {
    const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    baseCandidates.push(
      path.join(xdg, 'Code', 'User', 'globalStorage'),
      path.join(xdg, 'Cursor', 'User', 'globalStorage'),
      path.join(xdg, 'VSCodium', 'User', 'globalStorage')
    );
  }

  const extIds = ['saoudrizwan.claude-dev', 'rooveterinaryinc.roo-cline'];
  const taskDirs: string[] = [];
  for (const base of baseCandidates) {
    for (const ext of extIds) {
      const candidate = path.join(base, ext, 'tasks');
      if (fs.existsSync(candidate)) {
        taskDirs.push(candidate);
      }
    }
  }
  return taskDirs;
}

function findUiMessageFiles(roots: string[]): string[] {
  const files: string[] = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const uiFile = path.join(root, ent.name, 'ui_messages.json');
      if (fs.existsSync(uiFile)) {
        files.push(uiFile);
      }
    }
  }
  return files;
}

export class ClineCollector {
  public readonly collectorName = 'cline';
  private readonly customTasksDir: string | null;
  private readonly agentId = 'cline-vscode-agent';

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver,
    customTasksDir?: string
  ) {
    this.customTasksDir = customTasksDir ?? process.env.NEXUS_CLINE_DIR ?? null;
  }

  public getSourcePath(): string {
    if (this.customTasksDir) return this.customTasksDir;
    const detected = getDefaultExtensionTaskDirs();
    return detected[0] ?? 'VS Code globalStorage (Cline / Roo Code)';
  }

  private ensureAgent(sqlite: Database.Database, now: string): void {
    sqlite
      .prepare(
        `
        INSERT INTO agents (
          id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
        ) VALUES (?, 'Cline / Roo Code', 'VS Code Autonomous Coding Extension', 'OBSERVABLE_AGENT', 'Idle', 'cline', 'claude-sonnet-4', ?, ?)
        ON CONFLICT(id) DO NOTHING
        `
      )
      .run(this.agentId, now, now);
  }

  public sync(): ClineSyncResult {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    const roots = this.customTasksDir
      ? [this.customTasksDir]
      : getDefaultExtensionTaskDirs();
    const files = findUiMessageFiles(roots);

    if (files.length === 0) {
      return { filesScanned: 0, filesUpdated: 0, newTurns: 0, emittedActivities: [] };
    }

    this.ensureAgent(sqlite, now);
    const pricingCatalog = loadPricingCatalog(sqlite);

    const upsertTaskStmt = sqlite.prepare(
      `
      INSERT INTO tasks (
        id, external_id, platform, title, summary, status, project_id, agent_id,
        primary_model, billing_mode, token_accuracy, source_file, started_at, updated_at
      ) VALUES (
        @id, @externalId, 'cline', @title, @summary, @status, @projectId, @agentId,
        @primaryModel, 'API_BILLED', 'EXACT', @sourceFile, @startedAt, @updatedAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        title = excluded.title,
        status = excluded.status,
        project_id = COALESCE(tasks.project_id, excluded.project_id),
        updated_at = CASE WHEN excluded.updated_at > tasks.updated_at THEN excluded.updated_at ELSE tasks.updated_at END
      `
    );

    const insertTurnStmt = sqlite.prepare(
      `
      INSERT INTO task_turns (
        id, task_id, turn_index, external_turn_id, platform, project_id, agent_id,
        model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        cache_hit_ratio, real_api_cost_usd, shadow_api_value_usd, duration_ms,
        tool_calls_json, summary, occurred_at
      ) VALUES (
        @id, @taskId, @turnIndex, @externalTurnId, 'cline', @projectId, @agentId,
        @model, 'API_BILLED', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, 0,
        @cacheHitRatio, @realApiCostUsd, 0, @durationMs,
        '[]', @summary, @occurredAt
      )
      ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
        uncached_input_tokens = MAX(task_turns.uncached_input_tokens, excluded.uncached_input_tokens),
        cached_input_tokens = MAX(task_turns.cached_input_tokens, excluded.cached_input_tokens),
        cache_write_tokens = MAX(task_turns.cache_write_tokens, excluded.cache_write_tokens),
        output_tokens = MAX(task_turns.output_tokens, excluded.output_tokens),
        real_api_cost_usd = MAX(task_turns.real_api_cost_usd, excluded.real_api_cost_usd)
      `
    );

    const upsertActivityStmt = sqlite.prepare(
      `
      INSERT INTO activity_events (
        id, external_id, event_type, platform, title, subtitle,
        project_id, agent_id, task_id, model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
      ) VALUES (
        @id, @externalId, 'turn', 'cline', @title, @subtitle,
        @projectId, @agentId, @taskId, @model, 'API_BILLED', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, 0,
        @realApiCostUsd, 0, @durationMs, @occurredAt
      )
      ON CONFLICT(platform, external_id) DO NOTHING
      `
    );

    let filesUpdated = 0;
    let newTurns = 0;
    const emittedActivities: ActivityFeedItem[] = [];

    for (const filePath of files) {
      if (isIgnoredArtifact(filePath)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }

      const cursor = getCollectorCursor(sqlite, this.collectorName, filePath);
      if (cursor && cursor.mtimeMs === stat.mtimeMs && cursor.byteOffset === stat.size) {
        continue;
      }

      let messages: ClineUiMessage[];
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) continue;
        messages = parsed as ClineUiMessage[];
      } catch (err) {
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath,
          byteOffset: cursor?.byteOffset ?? 0,
          mtimeMs: cursor?.mtimeMs ?? 0,
          status: 'error',
          lastError: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      const taskFolder = path.basename(path.dirname(filePath));
      const externalId = taskFolder;
      const taskId = `cline-task-${createHash('sha256').update(filePath).digest('hex').slice(0, 16)}`;

      const firstSayText = messages.find((m) => m.say === 'task' && typeof m.text === 'string')?.text;
      const title = extractFirstMeaningfulTitle(
        firstSayText ?? '',
        `Cline Task ${taskFolder.slice(0, 8)}`
      );
      const projectId = resolveSafeProjectId(this.resolver, [firstSayText ?? '', filePath]);

      const apiReqs: Array<{ idx: number; msg: ClineUiMessage; payload: ClineApiReqPayload }> = [];
      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i]!;
        if (msg.say !== 'api_req_started' || typeof msg.text !== 'string') continue;
        try {
          const payload = JSON.parse(msg.text) as ClineApiReqPayload;
          const total =
            Number(payload.tokensIn ?? 0) +
            Number(payload.tokensOut ?? 0) +
            Number(payload.cacheReads ?? 0) +
            Number(payload.cacheWrites ?? 0);
          if (total > 0) {
            apiReqs.push({ idx: i, msg, payload });
          }
        } catch {
          // Skip malformed api_req_started JSON
        }
      }

      if (apiReqs.length === 0) {
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath,
          byteOffset: stat.size,
          mtimeMs: stat.mtimeMs,
          status: 'healthy',
          lastError: null,
        });
        continue;
      }

      const firstTs = normalizeIsoTimestamp(
        apiReqs[0]!.msg.ts ? new Date(apiReqs[0]!.msg.ts).toISOString() : undefined,
        now
      );
      const lastMsgTs = apiReqs[apiReqs.length - 1]!.msg.ts;
      const lastTs = normalizeIsoTimestamp(
        lastMsgTs ? new Date(lastMsgTs).toISOString() : undefined,
        firstTs
      );
      const primaryModel =
        apiReqs.find((r) => typeof r.payload.model === 'string' && r.payload.model)?.payload.model ??
        'claude-sonnet-4';

      let addedInFile = 0;

      const tx = sqlite.transaction(() => {
        upsertTaskStmt.run({
          id: taskId,
          externalId,
          title,
          summary: title,
          status: Date.now() - stat.mtimeMs < 90_000 ? 'running' : 'completed',
          projectId,
          agentId: this.agentId,
          primaryModel,
          sourceFile: filePath,
          startedAt: firstTs,
          updatedAt: lastTs,
        });

        for (let t = 0; t < apiReqs.length; t++) {
          const { idx, msg, payload } = apiReqs[t]!;
          const uncachedInputTokens = Math.max(0, Math.trunc(Number(payload.tokensIn ?? 0)));
          const cachedInputTokens = Math.max(0, Math.trunc(Number(payload.cacheReads ?? 0)));
          const cacheWriteTokens = Math.max(0, Math.trunc(Number(payload.cacheWrites ?? 0)));
          const outputTokens = Math.max(0, Math.trunc(Number(payload.tokensOut ?? 0)));
          const model = payload.model || primaryModel;
          const occurredAt = normalizeIsoTimestamp(
            msg.ts ? new Date(msg.ts).toISOString() : undefined,
            firstTs
          );

          const inputDenom = uncachedInputTokens + cachedInputTokens + cacheWriteTokens;
          const cacheHitRatio =
            inputDenom > 0 ? Number((cachedInputTokens / inputDenom).toFixed(4)) : 0;

          const reportedCost = Number(payload.cost ?? NaN);
          const realApiCostUsd =
            Number.isFinite(reportedCost) && reportedCost >= 0
              ? Number(reportedCost.toFixed(6))
              : compute5DCostUsd(matchPricingRule(pricingCatalog, model, occurredAt), {
                  uncachedInputTokens,
                  cachedInputTokens,
                  cacheWriteTokens,
                  outputTokens,
                  reasoningTokens: 0,
                }).actualUsd;

          let durationMs = 0;
          const nextReq = apiReqs[t + 1];
          if (nextReq?.msg.ts && msg.ts) {
            const delta = nextReq.msg.ts - msg.ts;
            if (delta > 0 && delta <= 600_000) durationMs = delta;
          }

          const externalTurnId = `cline-${msg.ts ?? idx}-${idx}`;
          const turnHash = createHash('sha256')
            .update(`${filePath}:${externalTurnId}`)
            .digest('hex')
            .slice(0, 16);
          const turnId = `cline-turn-${turnHash}`;
          const summary = `API Request #${t + 1} (${model})`;

          const res = insertTurnStmt.run({
            id: turnId,
            taskId,
            turnIndex: t,
            externalTurnId,
            projectId,
            agentId: this.agentId,
            model,
            uncachedInputTokens,
            cachedInputTokens,
            cacheWriteTokens,
            outputTokens,
            cacheHitRatio,
            realApiCostUsd,
            durationMs,
            summary,
            occurredAt,
          });

          if (res.changes > 0) {
            addedInFile += 1;
            const totalTok =
              uncachedInputTokens + cachedInputTokens + cacheWriteTokens + outputTokens;

            upsertActivityStmt.run({
              id: `act-${turnId}`,
              externalId: `turn:${externalId}:${externalTurnId}`,
              title,
              subtitle: summary,
              projectId,
              agentId: this.agentId,
              taskId,
              model,
              uncachedInputTokens,
              cachedInputTokens,
              cacheWriteTokens,
              outputTokens,
              realApiCostUsd,
              durationMs,
              occurredAt,
            });

            if (emittedActivities.length < 20) {
              emittedActivities.push({
                id: `act-${turnId}`,
                eventType: 'turn',
                platform: 'cline',
                title,
                subtitle: summary,
                projectSlug: null,
                projectName: null,
                agentId: this.agentId,
                agentName: 'Cline / Roo Code',
                model,
                billingMode: 'API_BILLED',
                tokenAccuracy: 'EXACT',
                tokens: {
                  uncachedInputTokens,
                  cachedInputTokens,
                  cacheWriteTokens,
                  outputTokens,
                  reasoningTokens: 0,
                },
                totalTokens: totalTok,
                realApiCostUsd,
                shadowApiValueUsd: 0,
                durationMs,
                occurredAt,
              });
            }
          }
        }

        recomputeTaskFromTurns(sqlite, taskId);
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath,
          byteOffset: stat.size,
          mtimeMs: stat.mtimeMs,
          status: 'healthy',
          lastError: null,
        });
      });

      tx();
      filesUpdated += 1;
      newTurns += addedInFile;
    }

    if (filesUpdated > 0) {
      sqlite
        .prepare('UPDATE agents SET last_active_at = ?, updated_at = ? WHERE id = ?')
        .run(now, now, this.agentId);
    }

    return { filesScanned: files.length, filesUpdated, newTurns, emittedActivities };
  }
}
