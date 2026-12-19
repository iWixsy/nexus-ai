import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { ActivityFeedItem, TaskStatus } from '@nexus/shared';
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

interface ClaudeContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface ClaudeUsageFields {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  output_tokens?: number;
}

interface RawClaudeCodeLine {
  type?: string;
  uuid?: string;
  sessionId?: string;
  cwd?: string;
  timestamp?: string;
  message?: {
    id?: string;
    role?: string;
    model?: string;
    content?: string | ClaudeContentBlock[];
    usage?: ClaudeUsageFields;
  };
}

export interface ClaudeCodeSyncResult {
  filesScanned: number;
  filesUpdated: number;
  newTurns: number;
  emittedActivities: ActivityFeedItem[];
}

function walkClaudeJsonlFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const fullPath = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkClaudeJsonlFiles(fullPath, out);
    } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
      out.push(fullPath);
    }
  }
  return out;
}

function extractTextFromContent(content: string | ClaudeContentBlock[] | undefined): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  for (const block of content) {
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      return block.text;
    }
  }
  return '';
}

export class ClaudeCodeCollector {
  public readonly collectorName = 'claude_code';
  private readonly claudeDir: string;
  private readonly agentId = 'claude-code-cli';

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver,
    customClaudeDir?: string
  ) {
    this.claudeDir =
      customClaudeDir ??
      process.env.NEXUS_CLAUDE_CODE_DIR ??
      path.join(os.homedir(), '.claude');
  }

  public getSourcePath(): string {
    return path.join(this.claudeDir, 'projects');
  }

  private ensureClaudeAgent(sqlite: Database.Database, now: string): void {
    sqlite
      .prepare(
        `
        INSERT INTO agents (
          id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
        ) VALUES (?, 'Claude Code CLI', 'Terminal Coding Agent (Anthropic)', 'OBSERVABLE_AGENT', 'Idle', 'claude_code', 'claude-sonnet-4', ?, ?)
        ON CONFLICT(id) DO NOTHING
        `
      )
      .run(this.agentId, now, now);
  }

  public sync(): ClaudeCodeSyncResult {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    const projectsDir = this.getSourcePath();
    const files = walkClaudeJsonlFiles(projectsDir);

    if (files.length === 0) {
      return { filesScanned: 0, filesUpdated: 0, newTurns: 0, emittedActivities: [] };
    }

    this.ensureClaudeAgent(sqlite, now);
    const pricingCatalog = loadPricingCatalog(sqlite);

    const existingTaskLookup = sqlite.prepare(
      `
      SELECT id, title, summary, project_id AS projectId, agent_id AS agentId, turn_count AS turnCount
      FROM tasks
      WHERE platform = 'claude_code' AND external_id = ?
      `
    );

    const upsertTaskStmt = sqlite.prepare(
      `
      INSERT INTO tasks (
        id, external_id, platform, title, summary, status, project_id, agent_id,
        primary_model, billing_mode, token_accuracy, source_file, started_at, updated_at
      ) VALUES (
        @id, @externalId, 'claude_code', @title, @summary, @status, @projectId, @agentId,
        @primaryModel, 'SUBSCRIPTION_QUOTA', 'EXACT', @sourceFile, @startedAt, @updatedAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        title = CASE
          WHEN tasks.title LIKE 'Claude Code Session%' AND excluded.title NOT LIKE 'Claude Code Session%' THEN excluded.title
          ELSE tasks.title
        END,
        summary = CASE
          WHEN (tasks.summary IS NULL OR tasks.summary = '') AND excluded.summary IS NOT NULL THEN excluded.summary
          ELSE tasks.summary
        END,
        status = excluded.status,
        project_id = COALESCE(tasks.project_id, excluded.project_id),
        primary_model = CASE
          WHEN excluded.primary_model IS NOT NULL AND excluded.primary_model != 'claude-sonnet-4' THEN excluded.primary_model
          ELSE tasks.primary_model
        END,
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
        @id, @taskId, @turnIndex, @externalTurnId, 'claude_code', @projectId, @agentId,
        @model, 'SUBSCRIPTION_QUOTA', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
        @cacheHitRatio, 0, @shadowApiValueUsd, @durationMs,
        @toolCallsJson, @summary, @occurredAt
      )
      ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
        uncached_input_tokens = MAX(task_turns.uncached_input_tokens, excluded.uncached_input_tokens),
        cached_input_tokens = MAX(task_turns.cached_input_tokens, excluded.cached_input_tokens),
        cache_write_tokens = MAX(task_turns.cache_write_tokens, excluded.cache_write_tokens),
        output_tokens = MAX(task_turns.output_tokens, excluded.output_tokens),
        reasoning_tokens = MAX(task_turns.reasoning_tokens, excluded.reasoning_tokens),
        shadow_api_value_usd = MAX(task_turns.shadow_api_value_usd, excluded.shadow_api_value_usd),
        project_id = COALESCE(task_turns.project_id, excluded.project_id)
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
        @id, @externalId, 'turn', 'claude_code', @title, @subtitle,
        @projectId, @agentId, @taskId, @model, 'SUBSCRIPTION_QUOTA', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
        0, @shadowApiValueUsd, @durationMs, @occurredAt
      )
      ON CONFLICT(platform, external_id) DO NOTHING
      `
    );

    let filesUpdated = 0;
    let newTurns = 0;
    const emittedActivities: ActivityFeedItem[] = [];

    for (const filePath of files) {
      if (isIgnoredArtifact(filePath)) continue;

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
          lastError: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      if (readRes.lines.length === 0) {
        if (readRes.nextOffset !== (cursor?.byteOffset ?? 0) || readRes.reset) {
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

      const parsed: RawClaudeCodeLine[] = [];
      for (const raw of readRes.lines) {
        try {
          parsed.push(JSON.parse(raw) as RawClaudeCodeLine);
        } catch {
          // Skip malformed partial line
        }
      }

      if (parsed.length === 0) {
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

      const fileSessionFallback = path.basename(filePath, '.jsonl');
      const sessionId =
        parsed.find((l) => typeof l.sessionId === 'string' && l.sessionId)?.sessionId ??
        fileSessionFallback;
      const taskId = `cc-task-${createHash('sha256').update(sessionId).digest('hex').slice(0, 16)}`;

      const existingTask = existingTaskLookup.get(sessionId) as
        | {
            id: string;
            title: string;
            summary: string | null;
            projectId: string | null;
            agentId: string | null;
            turnCount: number;
          }
        | undefined;

      const pathHints: string[] = [];
      let title = existingTask?.title ?? `Claude Code Session ${sessionId.slice(0, 8)}`;
      let summary: string | null = existingTask?.summary ?? null;
      let primaryModel = 'claude-sonnet-4';

      for (const line of parsed) {
        if (line.cwd) pathHints.push(line.cwd);
        if (line.message?.model && line.message.model !== '<synthetic>') {
          primaryModel = line.message.model;
        }
        if (line.type === 'user' && title.startsWith('Claude Code Session')) {
          const text = extractTextFromContent(line.message?.content);
          if (text) {
            const candidate = extractFirstMeaningfulTitle(text, '');
            if (candidate) {
              title = candidate;
              if (!summary) summary = candidate;
            }
          }
        }
      }

      const resolvedProjectId =
        existingTask?.projectId ?? resolveSafeProjectId(this.resolver, pathHints);
      const firstTs = normalizeIsoTimestamp(parsed[0]?.timestamp, now);
      const lastTs = normalizeIsoTimestamp(parsed[parsed.length - 1]?.timestamp, firstTs);
      const status: TaskStatus = Date.now() - readRes.mtimeMs < 90_000 ? 'running' : 'completed';

      let turnsAddedInFile = 0;

      const tx = sqlite.transaction(() => {
        if (readRes.reset && existingTask) {
          sqlite.prepare('DELETE FROM task_turns WHERE task_id = ?').run(taskId);
        }

        upsertTaskStmt.run({
          id: taskId,
          externalId: sessionId,
          title,
          summary,
          status,
          projectId: resolvedProjectId,
          agentId: this.agentId,
          primaryModel,
          sourceFile: filePath,
          startedAt: firstTs,
          updatedAt: lastTs,
        });

        const cntRow = sqlite
          .prepare('SELECT COUNT(*) AS cnt FROM task_turns WHERE task_id = ?')
          .get(taskId) as { cnt: number };
        let nextTurnIndex = cntRow.cnt;

        for (let i = 0; i < parsed.length; i++) {
          const line = parsed[i]!;
          if (line.type !== 'assistant') continue;
          const usage = line.message?.usage;
          if (!usage) continue;

          const model =
            line.message?.model && line.message.model !== '<synthetic>'
              ? line.message.model
              : primaryModel;
          const uncachedInputTokens = Math.max(0, Math.trunc(Number(usage.input_tokens ?? 0)));
          const cachedInputTokens = Math.max(
            0,
            Math.trunc(Number(usage.cache_read_input_tokens ?? 0))
          );
          const cacheWriteTokens = Math.max(
            0,
            Math.trunc(Number(usage.cache_creation_input_tokens ?? 0))
          );
          const outputTokens = Math.max(0, Math.trunc(Number(usage.output_tokens ?? 0)));

          let reasoningTokens = 0;
          const toolTraces: ToolCallTrace[] = [];
          if (Array.isArray(line.message?.content)) {
            for (const block of line.message.content) {
              if (block.type === 'thinking' && typeof block.thinking === 'string') {
                reasoningTokens += Math.ceil(block.thinking.length / 4);
              } else if (block.type === 'tool_use' && typeof block.name === 'string') {
                toolTraces.push({ name: block.name, status: 'ok' });
              }
            }
          }

          const totalTok =
            uncachedInputTokens +
            cachedInputTokens +
            cacheWriteTokens +
            outputTokens +
            reasoningTokens;
          if (totalTok === 0) continue;

          const occurredAt = normalizeIsoTimestamp(line.timestamp, firstTs);
          const inputDenom = uncachedInputTokens + cachedInputTokens + cacheWriteTokens;
          const cacheHitRatio =
            inputDenom > 0 ? Number((cachedInputTokens / inputDenom).toFixed(4)) : 0;

          const rule = matchPricingRule(pricingCatalog, model, occurredAt);
          const cost5D = compute5DCostUsd(rule, {
            uncachedInputTokens,
            cachedInputTokens,
            cacheWriteTokens,
            outputTokens,
            reasoningTokens,
          });

          let durationMs = 0;
          const nextLine = parsed[i + 1];
          if (nextLine?.timestamp && line.timestamp) {
            const delta = Date.parse(nextLine.timestamp) - Date.parse(line.timestamp);
            if (Number.isFinite(delta) && delta > 0 && delta <= 600_000) {
              durationMs = delta;
            }
          }

          const msgKey =
            line.message?.id || line.uuid || `ln${readRes.nextOffset}-${i}-${occurredAt}`;
          const externalTurnId = `cc-${msgKey}`;
          const turnHash = createHash('sha256')
            .update(`${sessionId}:${externalTurnId}`)
            .digest('hex')
            .slice(0, 16);
          const turnId = `cc-turn-${turnHash}`;

          const textPreview = extractTextFromContent(line.message?.content).trim().slice(0, 200);
          const turnSummary =
            textPreview ||
            (toolTraces.length > 0
              ? `Tools: ${toolTraces.map((t) => t.name).join(', ')}`.slice(0, 200)
              : `${model} assistant response`);

          const res = insertTurnStmt.run({
            id: turnId,
            taskId,
            turnIndex: nextTurnIndex,
            externalTurnId,
            projectId: resolvedProjectId,
            agentId: this.agentId,
            model,
            uncachedInputTokens,
            cachedInputTokens,
            cacheWriteTokens,
            outputTokens,
            reasoningTokens,
            cacheHitRatio,
            shadowApiValueUsd: cost5D.actualUsd,
            durationMs,
            toolCallsJson: JSON.stringify(toolTraces),
            summary: turnSummary,
            occurredAt,
          });

          if (res.changes > 0) {
            nextTurnIndex += 1;
            turnsAddedInFile += 1;

            upsertActivityStmt.run({
              id: `act-${turnId}`,
              externalId: `turn:${sessionId}:${externalTurnId}`,
              title,
              subtitle: turnSummary.slice(0, 140),
              projectId: resolvedProjectId,
              agentId: this.agentId,
              taskId,
              model,
              uncachedInputTokens,
              cachedInputTokens,
              cacheWriteTokens,
              outputTokens,
              reasoningTokens,
              shadowApiValueUsd: cost5D.actualUsd,
              durationMs,
              occurredAt,
            });

            if (emittedActivities.length < 20) {
              emittedActivities.push({
                id: `act-${turnId}`,
                eventType: 'turn',
                platform: 'claude_code',
                title,
                subtitle: turnSummary.slice(0, 140),
                projectSlug: null,
                projectName: null,
                agentId: this.agentId,
                agentName: 'Claude Code CLI',
                model,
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

      tx();
      filesUpdated += 1;
      newTurns += turnsAddedInFile;
    }

    if (filesUpdated > 0) {
      sqlite
        .prepare("UPDATE agents SET last_active_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, this.agentId);
    }

    return { filesScanned: files.length, filesUpdated, newTurns, emittedActivities };
  }
}
