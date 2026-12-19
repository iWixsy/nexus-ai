import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { ActivityFeedItem, AgentStatus, TaskStatus } from '@nexus/shared';
import { sumTokens5D } from '@nexus/shared';
import { compute5DCostUsd, matchPricingRule } from '../db/pricingSeed.js';
import type { ToolCallTrace } from '../db/schema.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import {
  extractFirstMeaningfulTitle,
  getCollectorCursor,
  isIgnoredArtifact,
  loadPricingCatalog,
  normalizeIsoTimestamp,
  readJsonlIncremental,
  recomputeTaskFromTurns,
  resolveSafeProjectId,
  upsertCollectorCursor,
} from './collectorUtils.js';

interface SessionIndexEntry {
  id?: string;
  thread_name?: string;
  updated_at?: string;
}

interface CodexUsageFields {
  input_tokens?: number;
  cached_input_tokens?: number;
  cache_write_input_tokens?: number;
  output_tokens?: number;
  reasoning_output_tokens?: number;
}

interface RawCodexLine {
  timestamp?: string;
  ordinal?: number;
  type?: string;
  payload?: {
    type?: string;
    id?: string;
    session_id?: string;
    thread_id?: string;
    turn_id?: string;
    root_turn_id?: string;
    response_id?: string;
    cwd?: string;
    model?: string;
    role?: string;
    name?: string;
    arguments?: string;
    input?: string;
    summary?: string | Record<string, unknown>;
    last_agent_message?: string;
    content?: Array<{ type?: string; text?: string }>;
    usage?: CodexUsageFields;
    info?: {
      last_token_usage?: CodexUsageFields;
    };
  };
}

export interface CodexSyncResult {
  filesScanned: number;
  filesUpdated: number;
  newTurns: number;
  emittedActivities: ActivityFeedItem[];
}

function walkJsonlFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const ent of entries) {
    const fullPath = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkJsonlFiles(fullPath, out);
    } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
      out.push(fullPath);
    }
  }
  return out;
}

function extractSessionIdFromFileName(filePath: string): string {
  const base = path.basename(filePath, '.jsonl');
  const uuidMatch = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return uuidMatch?.[1] ?? base;
}

export class CodexCollector {
  public readonly collectorName = 'openai_codex';
  private readonly codexDir: string;
  private readonly agentId = 'openai-codex-cli';

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver,
    customCodexDir?: string
  ) {
    this.codexDir =
      customCodexDir ??
      process.env.NEXUS_CODEX_DIR ??
      path.join(os.homedir(), '.codex');
  }

  public getSourcePath(): string {
    return this.codexDir;
  }

  private ensureCodexAgent(sqlite: Database.Database, now: string): void {
    sqlite
      .prepare(
        `
        INSERT INTO agents (
          id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
        ) VALUES (?, 'OpenAI Codex CLI', 'Autonomous Terminal Coding Agent', 'OBSERVABLE_AGENT', 'Idle', 'openai_codex', 'gpt-6-luna', ?, ?)
        ON CONFLICT(id) DO NOTHING
        `
      )
      .run(this.agentId, now, now);
  }

  private loadSessionIndex(sqlite: Database.Database): Map<string, { threadName: string; updatedAt?: string }> {
    const map = new Map<string, { threadName: string; updatedAt?: string }>();
    const indexPath = path.join(this.codexDir, 'session_index.jsonl');
    if (!fs.existsSync(indexPath)) {
      return map;
    }

    try {
      const stat = fs.statSync(indexPath);
      const raw = fs.readFileSync(indexPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as SessionIndexEntry;
          if (parsed.id && parsed.thread_name) {
            map.set(parsed.id, {
              threadName: parsed.thread_name.trim(),
              updatedAt: parsed.updated_at,
            });
          }
        } catch {
          // Skip malformed index line
        }
      }
      upsertCollectorCursor(sqlite, {
        collectorName: this.collectorName,
        filePath: indexPath,
        byteOffset: stat.size,
        mtimeMs: stat.mtimeMs,
        status: 'healthy',
        lastError: null,
      });
    } catch {
      // Non-fatal if session_index is temporarily locked
    }

    return map;
  }

  public sync(): CodexSyncResult {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    this.ensureCodexAgent(sqlite, now);

    if (!fs.existsSync(this.codexDir)) {
      return {
        filesScanned: 0,
        filesUpdated: 0,
        newTurns: 0,
        emittedActivities: [],
      };
    }

    const indexMap = this.loadSessionIndex(sqlite);
    const sessionsDir = path.join(this.codexDir, 'sessions');
    const sessionFiles = walkJsonlFiles(sessionsDir);
    const pricingCatalog = loadPricingCatalog(sqlite);

    let filesUpdated = 0;
    let newTurns = 0;
    const emittedActivities: ActivityFeedItem[] = [];

    const existingTaskLookup = sqlite.prepare(
      `
      SELECT
        id,
        title,
        summary,
        project_id AS projectId,
        primary_model AS primaryModel,
        turn_count AS turnCount
      FROM tasks
      WHERE platform = 'openai_codex' AND external_id = ?
      `
    );

    const hasTokenUsageRecordStmt = sqlite.prepare(
      `
      SELECT 1 AS found
      FROM task_turns
      WHERE task_id = ? AND external_turn_id NOT LIKE 'tokcnt-%'
      LIMIT 1
      `
    );

    const upsertTaskStmt = sqlite.prepare(
      `
      INSERT INTO tasks (
        id, external_id, platform, title, summary, status, project_id, agent_id,
        primary_model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        turn_count, real_api_cost_usd, shadow_api_value_usd, duration_ms, source_file, started_at, updated_at
      ) VALUES (
        @id, @externalId, 'openai_codex', @title, @summary, @status, @projectId, @agentId,
        @primaryModel, 'SUBSCRIPTION_QUOTA', 'EXACT',
        0, 0, 0, 0, 0,
        0, 0, 0, 0, @sourceFile, @startedAt, @updatedAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        title = CASE
          WHEN excluded.title NOT LIKE 'Codex Session%' THEN excluded.title
          ELSE tasks.title
        END,
        summary = CASE
          WHEN length(excluded.summary) > length(tasks.summary) THEN excluded.summary
          ELSE tasks.summary
        END,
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
        @id, @taskId, @turnIndex, @externalTurnId, 'openai_codex', @projectId, @agentId,
        @model, 'SUBSCRIPTION_QUOTA', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
        @cacheHitRatio, 0, @shadowApiValueUsd, @durationMs,
        @toolCallsJson, @summary, @occurredAt
      )
      ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
        project_id = COALESCE(task_turns.project_id, excluded.project_id),
        duration_ms = CASE WHEN excluded.duration_ms > 0 THEN excluded.duration_ms ELSE task_turns.duration_ms END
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
        @id, @externalId, 'turn', 'openai_codex', @title, @subtitle,
        @projectId, @agentId, @taskId, @model, 'SUBSCRIPTION_QUOTA', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
        0, @shadowApiValueUsd, @durationMs, @occurredAt
      )
      ON CONFLICT(platform, external_id) DO NOTHING
      `
    );

    for (const filePath of sessionFiles) {
      const cursor = getCollectorCursor(sqlite, this.collectorName, filePath);
      let readRes;
      try {
        readRes = readJsonlIncremental(filePath, cursor);
      } catch (err) {
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath,
          byteOffset: cursor?.byteOffset ?? 0,
          mtimeMs: cursor?.mtimeMs ?? 0,
          status: 'error',
          lastError: err instanceof Error ? err.message.slice(0, 240) : 'Read error',
        });
        continue;
      }

      if (readRes.skippedUnchanged || readRes.lines.length === 0) {
        if (!cursor) {
          upsertCollectorCursor(sqlite, {
            collectorName: this.collectorName,
            filePath,
            byteOffset: readRes.nextOffset,
            mtimeMs: readRes.mtimeMs,
            status: 'healthy',
            lastError: null,
          });
        }
        continue;
      }

      const parsedLines: RawCodexLine[] = [];
      for (const rawLine of readRes.lines) {
        try {
          const parsed = JSON.parse(rawLine) as RawCodexLine;
          if (parsed && typeof parsed === 'object') {
            parsedLines.push(parsed);
          }
        } catch {
          // Malformed line skipped safely
        }
      }

      if (parsedLines.length === 0) {
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath,
          byteOffset: readRes.nextOffset,
          mtimeMs: readRes.mtimeMs,
          status: 'healthy',
          lastError: null,
        });
        continue;
      }

      // Identify session_id from session_meta or filename
      let sessionId = extractSessionIdFromFileName(filePath);
      for (const l of parsedLines) {
        if (l.type === 'session_meta') {
          const candidateId = l.payload?.session_id || l.payload?.id;
          if (candidateId) {
            sessionId = candidateId;
            break;
          }
        }
      }

      const existingTask = existingTaskLookup.get(sessionId) as
        | {
            id: string;
            title: string;
            summary: string;
            projectId: string | null;
            primaryModel: string;
            turnCount: number;
          }
        | undefined;

      const taskId = existingTask?.id ?? `cx-task-${sessionId}`;
      const indexedMeta = indexMap.get(sessionId);

      let title =
        indexedMeta?.threadName ||
        existingTask?.title ||
        `Codex Session ${sessionId.slice(0, 8)}`;
      let summary = existingTask?.summary ?? '';
      let currentModel =
        existingTask?.primaryModel && existingTask.primaryModel !== 'unknown'
          ? existingTask.primaryModel
          : 'gpt-6-luna';

      const pathHints: string[] = [];
      const chunkHasTokenUsageRecord = parsedLines.some((l) => l.type === 'token_usage_record');
      const dbHasTokenUsageRecord = existingTask
        ? Boolean(hasTokenUsageRecordStmt.get(taskId))
        : false;
      const skipTokenCountFallback = chunkHasTokenUsageRecord || dbHasTokenUsageRecord;

      for (const l of parsedLines) {
        if (l.type === 'session_meta' && l.payload?.cwd && !isIgnoredArtifact(l.payload.cwd)) {
          pathHints.push(l.payload.cwd);
        } else if (l.type === 'turn_context') {
          if (l.payload?.model) currentModel = l.payload.model;
          if (l.payload?.cwd && !isIgnoredArtifact(l.payload.cwd)) {
            pathHints.push(l.payload.cwd);
          }
        } else if (
          l.type === 'response_item' &&
          l.payload?.type === 'message' &&
          l.payload.role === 'user' &&
          Array.isArray(l.payload.content)
        ) {
          const joinedText = l.payload.content
            .map((c) => c.text ?? '')
            .join('\n')
            .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
            .trim();
          if (joinedText) {
            if (title.startsWith('Codex Session')) {
              title = extractFirstMeaningfulTitle(joinedText, title);
            }
            if (!summary) {
              summary = joinedText.slice(0, 420);
            }
          }
        } else if (l.type === 'event_msg' && l.payload?.type === 'task_complete') {
          if (!summary && typeof l.payload.last_agent_message === 'string') {
            summary = l.payload.last_agent_message.slice(0, 420);
          }
        }
      }

      const resolvedProjectId =
        existingTask?.projectId ?? resolveSafeProjectId(this.resolver, pathHints);

      const firstTimestamp = normalizeIsoTimestamp(parsedLines[0]?.timestamp, now);
      const lastTimestamp = normalizeIsoTimestamp(
        parsedLines[parsedLines.length - 1]?.timestamp ?? indexedMeta?.updatedAt,
        firstTimestamp
      );
      const taskStatus: TaskStatus =
        Date.now() - readRes.mtimeMs < 90_000 ? 'running' : 'completed';

      const fileTx = sqlite.transaction(() => {
        if (readRes.reset && existingTask) {
          sqlite.prepare('DELETE FROM task_turns WHERE task_id = ?').run(taskId);
        }

        upsertTaskStmt.run({
          id: taskId,
          externalId: sessionId,
          title,
          summary,
          status: taskStatus,
          projectId: resolvedProjectId,
          agentId: this.agentId,
          primaryModel: currentModel,
          sourceFile: filePath,
          startedAt: firstTimestamp,
          updatedAt: lastTimestamp,
        });

        const currentCountRow = sqlite
          .prepare('SELECT COUNT(*) AS cnt FROM task_turns WHERE task_id = ?')
          .get(taskId) as { cnt: number };
        let nextTurnIndex = currentCountRow.cnt;

        let activeTurnModel = currentModel;
        let activeTurnStartedMs = Date.parse(firstTimestamp);
        let pendingTools: ToolCallTrace[] = [];
        let latestPromptPreview = '';

        const recordUsageTurn = (
          externalTurnId: string,
          usage: CodexUsageFields,
          occurredAt: string
        ) => {
          const rawInput = Math.max(0, Math.trunc(Number(usage.input_tokens || 0)));
          const cachedInputTokens = Math.max(0, Math.trunc(Number(usage.cached_input_tokens || 0)));
          const cacheWriteTokens = Math.max(
            0,
            Math.trunc(Number(usage.cache_write_input_tokens || 0))
          );
          const uncachedInputTokens = Math.max(
            0,
            rawInput - cachedInputTokens - cacheWriteTokens
          );
          const rawOutput = Math.max(0, Math.trunc(Number(usage.output_tokens || 0)));
          const reasoningTokens = Math.max(
            0,
            Math.trunc(Number(usage.reasoning_output_tokens || 0))
          );
          const outputTokens = Math.max(0, rawOutput - reasoningTokens);

          const totalTok = sumTokens5D({
            uncachedInputTokens,
            cachedInputTokens,
            cacheWriteTokens,
            outputTokens,
            reasoningTokens,
          });
          if (totalTok <= 0) return;

          const inputDenom = uncachedInputTokens + cachedInputTokens + cacheWriteTokens;
          const cacheHitRatio =
            inputDenom > 0 ? Number((cachedInputTokens / inputDenom).toFixed(4)) : 0;

          const rule = matchPricingRule(pricingCatalog, activeTurnModel, occurredAt);
          const cost5D = compute5DCostUsd(rule, {
            uncachedInputTokens,
            cachedInputTokens,
            cacheWriteTokens,
            outputTokens,
            reasoningTokens,
          });

          const endMs = Date.parse(occurredAt);
          let durationMs = 0;
          if (
            Number.isFinite(endMs) &&
            Number.isFinite(activeTurnStartedMs) &&
            endMs > activeTurnStartedMs &&
            endMs - activeTurnStartedMs <= 600_000
          ) {
            durationMs = endMs - activeTurnStartedMs;
          }
          activeTurnStartedMs = endMs;

          const turnSummary =
            pendingTools.length > 0
              ? `Codex araçları: ${pendingTools.map((t) => t.name).join(', ')}`.slice(0, 220)
              : latestPromptPreview || `${activeTurnModel} yanıt adımı`;

          const turnId = `cx-turn-${sessionId.slice(0, 10)}-${externalTurnId.slice(-16)}`;
          const res = insertTurnStmt.run({
            id: turnId,
            taskId,
            turnIndex: nextTurnIndex,
            externalTurnId,
            projectId: resolvedProjectId,
            agentId: this.agentId,
            model: activeTurnModel,
            uncachedInputTokens,
            cachedInputTokens,
            cacheWriteTokens,
            outputTokens,
            reasoningTokens,
            cacheHitRatio,
            shadowApiValueUsd: cost5D.actualUsd,
            durationMs,
            toolCallsJson: JSON.stringify(pendingTools),
            summary: turnSummary,
            occurredAt,
          });

          pendingTools = [];

          if (res.changes > 0) {
            nextTurnIndex += 1;
            newTurns += 1;

            upsertActivityStmt.run({
              id: `act-${turnId}`,
              externalId: `turn:${sessionId}:${externalTurnId}`,
              title,
              subtitle: turnSummary.slice(0, 140),
              projectId: resolvedProjectId,
              agentId: this.agentId,
              taskId,
              model: activeTurnModel,
              uncachedInputTokens,
              cachedInputTokens,
              cacheWriteTokens,
              outputTokens,
              reasoningTokens,
              shadowApiValueUsd: cost5D.actualUsd,
              durationMs,
              occurredAt,
            });

            if (emittedActivities.length < 25) {
              emittedActivities.push({
                id: `act-${turnId}`,
                eventType: 'turn',
                platform: 'openai_codex',
                title,
                subtitle: turnSummary.slice(0, 140),
                projectSlug: null,
                projectName: null,
                agentId: this.agentId,
                agentName: 'OpenAI Codex CLI',
                model: activeTurnModel,
                billingMode: 'SUBSCRIPTION_QUOTA',
                tokenAccuracy: 'EXACT',
                tokens: {
                  uncachedInputTokens,
                  cachedInputTokens,
                  cacheWriteTokens,
                  outputTokens,
                  reasoningTokens,
                },
                totalTokens: totalTok,
                realApiCostUsd: 0,
                shadowApiValueUsd: cost5D.actualUsd,
                durationMs,
                occurredAt,
              });
            }
          }
        };

        for (let i = 0; i < parsedLines.length; i++) {
          const item = parsedLines[i]!;
          const occurredAt = normalizeIsoTimestamp(item.timestamp, firstTimestamp);

          if (item.type === 'turn_context') {
            if (item.payload?.model) {
              activeTurnModel = item.payload.model;
            }
            const parsedStart = Date.parse(occurredAt);
            if (!Number.isNaN(parsedStart)) {
              activeTurnStartedMs = parsedStart;
            }
          } else if (item.type === 'response_item' && item.payload) {
            if (
              item.payload.type === 'function_call' ||
              item.payload.type === 'custom_tool_call'
            ) {
              const fnName = item.payload.name || 'exec';
              const rawArgPreview = String(item.payload.arguments || item.payload.input || '')
                .replace(/\s+/g, ' ')
                .trim();
              if (!isIgnoredArtifact(rawArgPreview)) {
                pendingTools.push({
                  name: fnName,
                  status: 'ok',
                  summary: rawArgPreview ? rawArgPreview.slice(0, 160) : undefined,
                });
              }
            } else if (
              item.payload.type === 'message' &&
              item.payload.role === 'user' &&
              Array.isArray(item.payload.content)
            ) {
              const text = item.payload.content
                .map((c) => c.text ?? '')
                .join(' ')
                .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
                .trim();
              if (text) {
                latestPromptPreview = extractFirstMeaningfulTitle(text, '');
              }
            }
          } else if (item.type === 'token_usage_record' && item.payload?.usage) {
            const extId =
              item.payload.response_id ||
              `${item.payload.turn_id || 'turn'}-${item.ordinal ?? i}`;
            recordUsageTurn(extId, item.payload.usage, occurredAt);
          } else if (
            !skipTokenCountFallback &&
            item.type === 'event_msg' &&
            item.payload?.type === 'token_count' &&
            item.payload.info?.last_token_usage
          ) {
            const extId = `tokcnt-${item.ordinal ?? i}`;
            recordUsageTurn(extId, item.payload.info.last_token_usage, occurredAt);
          }
        }

        recomputeTaskFromTurns(sqlite, taskId);

        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath,
          byteOffset: readRes.nextOffset,
          mtimeMs: readRes.mtimeMs,
          status: 'healthy',
          lastError: null,
        });
      });

      fileTx();
      filesUpdated += 1;
    }

    // Update OpenAI Codex CLI agent summary fields
    if (filesUpdated > 0) {
      const latestCodexTask = sqlite
        .prepare(
          `
          SELECT title, status, primary_model AS primaryModel, updated_at AS updatedAt
          FROM tasks
          WHERE agent_id = ?
          ORDER BY updated_at DESC
          LIMIT 1
          `
        )
        .get(this.agentId) as
        | { title: string; status: TaskStatus; primaryModel: string; updatedAt: string }
        | undefined;

      if (latestCodexTask) {
        const ageMs = Date.now() - Date.parse(latestCodexTask.updatedAt);
        let agentStatus: AgentStatus = 'Completed';
        if (latestCodexTask.status === 'running' && ageMs < 180_000) {
          agentStatus = 'Running';
        } else if (ageMs > 86_400_000) {
          agentStatus = 'Idle';
        }
        sqlite
          .prepare(
            `
            UPDATE agents SET
              status = ?,
              last_active_at = ?,
              current_task_title = ?,
              default_model = ?,
              updated_at = ?
            WHERE id = ?
            `
          )
          .run(
            agentStatus,
            latestCodexTask.updatedAt,
            latestCodexTask.title,
            latestCodexTask.primaryModel,
            now,
            this.agentId
          );
      }
    }

    return {
      filesScanned: sessionFiles.length,
      filesUpdated,
      newTurns,
      emittedActivities,
    };
  }
}
