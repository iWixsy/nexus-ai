import { createHash } from 'node:crypto';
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
  cleanToolArgString,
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

interface KnownAgentMeta {
  id: string;
  name: string;
  roleTitle: string;
  defaultModel: string;
}

const KNOWN_ANTIGRAVITY_AGENTS: KnownAgentMeta[] = [
  {
    id: 'antigravity-orchestrator',
    name: 'Lead Orchestrator',
    roleTitle: 'Multi-Agent Swarm Lead',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'core-developer',
    name: 'Core Developer',
    roleTitle: 'Full-Stack & Systems Engineer',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'security-auditor',
    name: 'Security Auditor',
    roleTitle: 'DevSecOps & VETO Auditor',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'persona-guardian',
    name: 'Persona Guardian',
    roleTitle: 'User Laws & VETO Guardian',
    defaultModel: 'gemini-4-argon-high',
  },
  {
    id: 'database-specialist',
    name: 'Database Specialist',
    roleTitle: 'Schema, WAL & Query Architect',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'system-architect',
    name: 'System Architect',
    roleTitle: 'Distributed & Module Architect',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'ui-ux-specialist',
    name: 'UI/UX Specialist',
    roleTitle: 'Flight Deck Visual Architect',
    defaultModel: 'gemini-4-argon-high',
  },
  {
    id: 'qa-test-engineer',
    name: 'QA Test Engineer',
    roleTitle: 'Verification & Root-Cause Engineer',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'product-challenger',
    name: 'Product Challenger',
    roleTitle: 'Strategy & Blindspot Analyst',
    defaultModel: 'gemini-4-carbon-high',
  },
  {
    id: 'privacy-scribe',
    name: 'Privacy Scribe',
    roleTitle: 'Zero-Leak Worklog Scribe',
    defaultModel: 'gemini-3.5-flash-lite',
  },
  {
    id: 'research',
    name: 'Research Agent',
    roleTitle: 'Codebase Reconnaissance',
    defaultModel: 'gemini-4-hydrogen-tiered-high',
  },
  {
    id: 'browser',
    name: 'Browser Agent',
    roleTitle: 'Visual & Live DOM Validator',
    defaultModel: 'gemini-4-argon-high',
  },
];

const KNOWN_AGENT_IDS = new Set<string>(KNOWN_ANTIGRAVITY_AGENTS.map((a) => a.id));

interface RawToolCall {
  name?: string;
  args?: Record<string, unknown>;
}

interface RawTranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: string;
  error?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  output_tokens?: number;
  thinking?: string;
  tool_calls?: RawToolCall[];
}

interface PendingSubagentInvocation {
  handoffId: string;
  parentTaskId: string;
  parentAgentId: string;
  childAgentId: string;
  role: string;
  model: string;
  occurredAt: string;
  childConversationId: string | null;
}

export interface AntigravitySyncResult {
  filesScanned: number;
  filesUpdated: number;
  newTurns: number;
  newHandoffs: number;
  emittedActivities: ActivityFeedItem[];
}

function normalizeAgentId(rawTypeName: string): string {
  const cleaned = rawTypeName
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned) return 'research';
  if (KNOWN_AGENT_IDS.has(cleaned)) return cleaned;
  return cleaned.slice(0, 60);
}

function inferSubagentFromSystemMessage(content: string): {
  agentId: string | null;
  parentConvId: string | null;
  promptBody: string;
} {
  const senderMatch = content.match(/sender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  const parentConvId = senderMatch?.[1] ?? null;

  const contentIdx = content.indexOf('content=');
  const promptBody = contentIdx >= 0 ? content.slice(contentIdx + 8).trim() : content;

  for (const agent of KNOWN_ANTIGRAVITY_AGENTS) {
    if (agent.id === 'antigravity-orchestrator') continue;
    const escaped = agent.id.replace(/-/g, '\\-');
    const rolePattern = new RegExp(`(?:\`|'|\\b)(${escaped})(?:\`|'|\\b)`, 'i');
    // Match explicit self-assignment near beginning of prompt
    if (rolePattern.test(promptBody.slice(0, 360))) {
      return { agentId: agent.id, parentConvId, promptBody };
    }
  }

  return { agentId: null, parentConvId, promptBody };
}

function extractPathsFromText(text: string): string[] {
  const matches = text.match(/[A-Za-z]:[\\/][^\s"'`<>|*?]+/g) ?? [];
  return matches.filter((m) => !isIgnoredArtifact(m));
}

export class AntigravityCollector {
  public readonly collectorName = 'antigravity';
  private readonly brainDir: string;

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver,
    customBrainDir?: string
  ) {
    this.brainDir =
      customBrainDir ??
      process.env.NEXUS_ANTIGRAVITY_BRAIN_DIR ??
      path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  }

  public getSourcePath(): string {
    return this.brainDir;
  }

  private ensureBaselineAgents(sqlite: Database.Database, now: string): void {
    const stmt = sqlite.prepare(
      `
      INSERT INTO agents (
        id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
      ) VALUES (?, ?, ?, 'OBSERVABLE_AGENT', 'Idle', 'antigravity', ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
      `
    );
    for (const a of KNOWN_ANTIGRAVITY_AGENTS) {
      stmt.run(a.id, a.name, a.roleTitle, a.defaultModel, now, now);
    }
  }

  private ensureDynamicAgent(
    sqlite: Database.Database,
    agentId: string,
    roleTitle: string,
    model: string,
    now: string
  ): void {
    if (KNOWN_AGENT_IDS.has(agentId)) return;
    const prettyName = agentId
      .split('-')
      .map((p) => (p.length > 0 ? p[0]!.toUpperCase() + p.slice(1) : p))
      .join(' ');
    sqlite
      .prepare(
        `
        INSERT INTO agents (
          id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
        ) VALUES (?, ?, ?, 'OBSERVABLE_AGENT', 'Idle', 'antigravity', ?, ?, ?)
        ON CONFLICT(id) DO NOTHING
        `
      )
      .run(agentId, prettyName || agentId, roleTitle || 'Subagent Specialist', model || 'inherit', now, now);
  }

  public async sync(): Promise<AntigravitySyncResult> {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    this.ensureBaselineAgents(sqlite, now);

    if (!fs.existsSync(this.brainDir)) {
      return {
        filesScanned: 0,
        filesUpdated: 0,
        newTurns: 0,
        newHandoffs: 0,
        emittedActivities: [],
      };
    }

    const pricingCatalog = loadPricingCatalog(sqlite);
    const entries = fs.readdirSync(this.brainDir, { withFileTypes: true });
    const transcriptTargets: Array<{ convId: string; filePath: string }> = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const transcriptPath = path.join(
        this.brainDir,
        entry.name,
        '.system_generated',
        'logs',
        'transcript.jsonl'
      );
      if (fs.existsSync(transcriptPath)) {
        transcriptTargets.push({ convId: entry.name, filePath: transcriptPath });
      }
    }

    let filesUpdated = 0;
    let newTurns = 0;
    let newHandoffs = 0;
    const emittedActivities: ActivityFeedItem[] = [];
    const childConvLinks: Array<{
      handoffId: string;
      parentTaskId: string;
      childConvId: string;
      childAgentId: string;
    }> = [];
    const senderParentLinks: Array<{
      childTaskId: string;
      parentConvId: string;
    }> = [];

    const upsertTaskStmt = sqlite.prepare(
      `
      INSERT INTO tasks (
        id, external_id, platform, title, summary, status, project_id, agent_id,
        primary_model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        turn_count, real_api_cost_usd, shadow_api_value_usd, duration_ms, source_file, started_at, updated_at
      ) VALUES (
        @id, @externalId, 'antigravity', @title, @summary, @status, @projectId, @agentId,
        @primaryModel, 'SUBSCRIPTION_QUOTA', 'EXACT',
        0, 0, 0, 0, 0,
        0, 0, 0, 0, @sourceFile, @startedAt, @updatedAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        title = CASE
          WHEN tasks.title LIKE 'Antigravity Session%' AND excluded.title NOT LIKE 'Antigravity Session%' THEN excluded.title
          ELSE tasks.title
        END,
        summary = CASE
          WHEN length(excluded.summary) > length(tasks.summary) THEN excluded.summary
          ELSE tasks.summary
        END,
        status = excluded.status,
        project_id = COALESCE(tasks.project_id, excluded.project_id),
        agent_id = CASE
          WHEN tasks.agent_id = 'antigravity-orchestrator' AND excluded.agent_id != 'antigravity-orchestrator' THEN excluded.agent_id
          ELSE COALESCE(tasks.agent_id, excluded.agent_id)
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
        @id, @taskId, @turnIndex, @externalTurnId, 'antigravity', @projectId, @agentId,
        @model, 'SUBSCRIPTION_QUOTA', 'EXACT',
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
        @cacheHitRatio, 0, @shadowApiValueUsd, @durationMs,
        @toolCallsJson, @summary, @occurredAt
      )
      ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
        project_id = COALESCE(task_turns.project_id, excluded.project_id),
        agent_id = excluded.agent_id,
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
        @id, @externalId, @eventType, 'antigravity', @title, @subtitle,
        @projectId, @agentId, @taskId, @model, 'SUBSCRIPTION_QUOTA', @tokenAccuracy,
        @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
        0, @shadowApiValueUsd, @durationMs, @occurredAt
      )
      ON CONFLICT(platform, external_id) DO NOTHING
      `
    );

    const upsertHandoffStmt = sqlite.prepare(
      `
      INSERT INTO agent_handoffs (
        id, parent_agent_id, child_agent_id, parent_task_id, child_task_id, project_id, role, model, occurred_at
      ) VALUES (
        @id, @parentAgentId, @childAgentId, @parentTaskId, @childTaskId, @projectId, @role, @model, @occurredAt
      )
      ON CONFLICT(parent_task_id, child_agent_id, occurred_at) DO UPDATE SET
        role = excluded.role,
        model = excluded.model,
        project_id = COALESCE(agent_handoffs.project_id, excluded.project_id)
      `
    );

    const existingTaskLookup = sqlite.prepare(
      `
      SELECT id, title, summary, project_id AS projectId, agent_id AS agentId, turn_count AS turnCount
      FROM tasks
      WHERE platform = 'antigravity' AND external_id = ?
      `
    );

    for (const target of transcriptTargets) {
      const cursor = getCollectorCursor(sqlite, this.collectorName, target.filePath);
      let readRes;
      try {
        readRes = readJsonlIncremental(target.filePath, cursor);
      } catch (err) {
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath: target.filePath,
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
            filePath: target.filePath,
            byteOffset: readRes.nextOffset,
            mtimeMs: readRes.mtimeMs,
            status: 'healthy',
            lastError: null,
          });
        }
        continue;
      }

      const parsedLines: RawTranscriptLine[] = [];
      for (const rawLine of readRes.lines) {
        try {
          const parsed = JSON.parse(rawLine) as RawTranscriptLine;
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
          filePath: target.filePath,
          byteOffset: readRes.nextOffset,
          mtimeMs: readRes.mtimeMs,
          status: 'healthy',
          lastError: null,
        });
        continue;
      }

      const existingTask = existingTaskLookup.get(target.convId) as
        | {
            id: string;
            title: string;
            summary: string;
            projectId: string | null;
            agentId: string | null;
            turnCount: number;
          }
        | undefined;

      const taskId = existingTask?.id ?? `ag-task-${target.convId}`;
      let detectedAgentId = existingTask?.agentId ?? 'antigravity-orchestrator';
      let title = existingTask?.title ?? `Antigravity Session ${target.convId.slice(0, 8)}`;
      let summary = existingTask?.summary ?? '';
      let primaryModel = 'gemini-4-hydrogen-tiered-high';
      let taskStatus: TaskStatus = 'completed';

      const pathHints: string[] = [];
      let detectedParentConvId: string | null = null;
      const hasDirectUserInput = parsedLines.some((l) => l.type === 'USER_INPUT');
      if (hasDirectUserInput) {
        detectedAgentId = 'antigravity-orchestrator';
      }

      // Pre-scan chunk for title, subagent identity, and workspace path hints
      for (const line of parsedLines) {
        if (line.type === 'USER_INPUT' && typeof line.content === 'string') {
          if (title.startsWith('Antigravity Session')) {
            title = extractFirstMeaningfulTitle(line.content, title);
          }
          if (!summary) {
            summary = line.content
              .replace(/<\/?USER_REQUEST>/gi, '')
              .trim()
              .slice(0, 420);
          }
          pathHints.push(...extractPathsFromText(line.content));
        } else if (line.type === 'SYSTEM_MESSAGE' && typeof line.content === 'string') {
          const isInitialSubagentDispatch =
            !hasDirectUserInput && (line.step_index ?? 99) <= 1 && !line.content.includes('Stop hook blocked');
          const subInfo = inferSubagentFromSystemMessage(line.content);
          if (isInitialSubagentDispatch && subInfo.parentConvId) {
            if (!detectedParentConvId) {
              detectedParentConvId = subInfo.parentConvId;
            }
            if (subInfo.agentId && detectedAgentId === 'antigravity-orchestrator') {
              detectedAgentId = subInfo.agentId;
            }
          }
          if (title.startsWith('Antigravity Session') && subInfo.promptBody) {
            title = extractFirstMeaningfulTitle(subInfo.promptBody, title);
          }
          if (!summary && subInfo.promptBody) {
            summary = subInfo.promptBody.slice(0, 420);
          }
          pathHints.push(...extractPathsFromText(subInfo.promptBody));
        } else if (line.type === 'PLANNER_RESPONSE') {
          if (line.model) primaryModel = line.model;
          if (Array.isArray(line.tool_calls)) {
            for (const tc of line.tool_calls) {
              const args = tc.args ?? {};
              for (const [argKey, argVal] of Object.entries(args)) {
                const cleanedVal = cleanToolArgString(argVal);
                if (!cleanedVal || isIgnoredArtifact(cleanedVal)) continue;
                if (
                  ['Path', 'TargetFile', 'DirectoryPath', 'SearchPath', 'WorkingDirectory', 'cwd'].includes(
                    argKey
                  )
                ) {
                  pathHints.push(cleanedVal);
                } else if (argKey === 'CommandLine' || argKey === 'Prompt') {
                  pathHints.push(...extractPathsFromText(cleanedVal));
                }
              }
            }
          }
        }
      }

      const lastLine = parsedLines[parsedLines.length - 1];
      if (lastLine?.type === 'ERROR_MESSAGE') {
        taskStatus = 'failed';
      } else if (Date.now() - readRes.mtimeMs < 90_000) {
        taskStatus = 'running';
      }

      const resolvedProjectId =
        existingTask?.projectId ?? resolveSafeProjectId(this.resolver, pathHints);

      const firstTimestamp = normalizeIsoTimestamp(parsedLines[0]?.created_at, now);
      const lastTimestamp = normalizeIsoTimestamp(lastLine?.created_at, firstTimestamp);

      const fileTx = sqlite.transaction(() => {
        if (readRes.reset && existingTask) {
          sqlite.prepare('DELETE FROM task_turns WHERE task_id = ?').run(taskId);
        }

        upsertTaskStmt.run({
          id: taskId,
          externalId: target.convId,
          title,
          summary,
          status: taskStatus,
          projectId: resolvedProjectId,
          agentId: detectedAgentId,
          primaryModel,
          sourceFile: target.filePath,
          startedAt: firstTimestamp,
          updatedAt: lastTimestamp,
        });

        if (detectedParentConvId) {
          senderParentLinks.push({
            childTaskId: taskId,
            parentConvId: detectedParentConvId,
          });
        }

        const currentCountRow = sqlite
          .prepare('SELECT COUNT(*) AS cnt FROM task_turns WHERE task_id = ?')
          .get(taskId) as { cnt: number };
        let nextTurnIndex = currentCountRow.cnt;

        const pendingInvocations: PendingSubagentInvocation[] = [];

        for (let i = 0; i < parsedLines.length; i++) {
          const item = parsedLines[i]!;
          const occurredAt = normalizeIsoTimestamp(item.created_at, firstTimestamp);

          if (item.type === 'PLANNER_RESPONSE') {
            const model = item.model || primaryModel;
            const uncachedInputTokens = Math.max(0, Math.trunc(Number(item.input_tokens ?? 0)));
            const cachedInputTokens = Math.max(0, Math.trunc(Number(item.cache_read_tokens ?? 0)));
            const cacheWriteTokens = Math.max(0, Math.trunc(Number(item.cache_write_tokens ?? 0)));
            const outputTokens = Math.max(0, Math.trunc(Number(item.output_tokens ?? 0)));
            const reasoningTokens =
              typeof item.thinking === 'string' && item.thinking.length > 0
                ? Math.ceil(item.thinking.length / 4)
                : 0;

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

            // Estimate step duration from next line's timestamp (clamped to 10m max)
            let durationMs = 0;
            const nextLine = parsedLines[i + 1];
            if (nextLine?.created_at && item.created_at) {
              const delta = Date.parse(nextLine.created_at) - Date.parse(item.created_at);
              if (Number.isFinite(delta) && delta > 0 && delta <= 600_000) {
                durationMs = delta;
              }
            }

            const toolTraces: ToolCallTrace[] = [];
            let subagentSeqInStep = 0;

            if (Array.isArray(item.tool_calls)) {
              for (const tc of item.tool_calls) {
                const toolName = typeof tc.name === 'string' && tc.name ? tc.name : 'tool';
                const args = tc.args ?? {};
                const pathArg =
                  cleanToolArgString(args.Path) ||
                  cleanToolArgString(args.TargetFile) ||
                  cleanToolArgString(args.CommandLine) ||
                  cleanToolArgString(args.toolSummary);

                if (pathArg && isIgnoredArtifact(pathArg)) {
                  continue;
                }

                if (toolName === 'invoke_subagent') {
                  const rawType = cleanToolArgString(args.TypeName) || 'research';
                  const childAgentId = normalizeAgentId(rawType);
                  const role = cleanToolArgString(args.Role) || 'Specialist Subagent';
                  const subModel = cleanToolArgString(args.Model) || 'inherit';

                  this.ensureDynamicAgent(sqlite, childAgentId, role, subModel, now);

                  // Disambiguate timestamp if multiple identical subagents are spawned in parallel
                  let handoffTs = occurredAt;
                  if (subagentSeqInStep > 0) {
                    const baseMs = Date.parse(occurredAt);
                    if (!Number.isNaN(baseMs)) {
                      handoffTs = new Date(baseMs + subagentSeqInStep).toISOString();
                    }
                  }
                  subagentSeqInStep += 1;

                  const handoffId = `ag-ho-${target.convId.slice(0, 8)}-${item.step_index ?? i}-${subagentSeqInStep}`;
                  upsertHandoffStmt.run({
                    id: handoffId,
                    parentAgentId: detectedAgentId,
                    childAgentId,
                    parentTaskId: taskId,
                    childTaskId: null,
                    projectId: resolvedProjectId,
                    role,
                    model: subModel,
                    occurredAt: handoffTs,
                  });
                  newHandoffs += 1;

                  pendingInvocations.push({
                    handoffId,
                    parentTaskId: taskId,
                    parentAgentId: detectedAgentId,
                    childAgentId,
                    role,
                    model: subModel,
                    occurredAt: handoffTs,
                    childConversationId: null,
                  });

                  upsertActivityStmt.run({
                    id: `act-${handoffId}`,
                    externalId: handoffId,
                    eventType: 'handoff',
                    title: `${detectedAgentId} → ${childAgentId} alt ajan devri`,
                    subtitle: `${role} (${subModel})`,
                    projectId: resolvedProjectId,
                    agentId: childAgentId,
                    taskId,
                    model: subModel,
                    tokenAccuracy: 'NOT_APPLICABLE',
                    uncachedInputTokens: null,
                    cachedInputTokens: null,
                    cacheWriteTokens: null,
                    outputTokens: null,
                    reasoningTokens: null,
                    shadowApiValueUsd: 0,
                    durationMs: null,
                    occurredAt: handoffTs,
                  });

                  toolTraces.push({
                    name: 'invoke_subagent',
                    status: 'ok',
                    summary: `${childAgentId}: ${role}`.slice(0, 200),
                  });
                } else {
                  toolTraces.push({
                    name: toolName,
                    status: 'ok',
                    summary: pathArg ? pathArg.slice(0, 180) : undefined,
                  });
                }
              }
            }

            const turnSummary =
              (typeof item.content === 'string' && item.content.trim().slice(0, 220)) ||
              (toolTraces.length > 0
                ? `Araçlar: ${toolTraces.map((t) => t.name).join(', ')}`.slice(0, 220)
                : `${model} planlayıcı yanıtı`);

            const stepKey =
              item.step_index !== undefined
                ? String(item.step_index)
                : `ln${readRes.nextOffset}-${i}`;
            const externalTurnId = `step-${stepKey}-${occurredAt}`;
            const turnHash = createHash('sha256')
              .update(`${target.convId}:${externalTurnId}`)
              .digest('hex')
              .slice(0, 16);
            const turnId = `ag-turn-${target.convId.slice(0, 12)}-${stepKey}-${turnHash}`;

            const res = insertTurnStmt.run({
              id: turnId,
              taskId,
              turnIndex: nextTurnIndex,
              externalTurnId,
              projectId: resolvedProjectId,
              agentId: detectedAgentId,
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
              newTurns += 1;

              const totalTok = sumTokens5D({
                uncachedInputTokens,
                cachedInputTokens,
                cacheWriteTokens,
                outputTokens,
                reasoningTokens,
              });

              upsertActivityStmt.run({
                id: `act-${turnId}`,
                externalId: `turn:${target.convId}:${externalTurnId}`,
                eventType: 'turn',
                title: title,
                subtitle: turnSummary.slice(0, 140),
                projectId: resolvedProjectId,
                agentId: detectedAgentId,
                taskId,
                model,
                tokenAccuracy: 'EXACT',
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
                  platform: 'antigravity',
                  title,
                  subtitle: turnSummary.slice(0, 140),
                  projectSlug: null,
                  projectName: null,
                  agentId: detectedAgentId,
                  agentName: detectedAgentId,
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
          } else if (item.type === 'GENERIC' && typeof item.content === 'string') {
            if (pendingInvocations.length > 0 && item.content.includes('conversationId')) {
              const regex = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;
              let match: RegExpExecArray | null;
              while ((match = regex.exec(item.content)) !== null) {
                const childConvId = match[1];
                const unmatched = pendingInvocations.find((p) => p.childConversationId === null);
                if (childConvId && unmatched) {
                  unmatched.childConversationId = childConvId;
                  childConvLinks.push({
                    handoffId: unmatched.handoffId,
                    parentTaskId: unmatched.parentTaskId,
                    childConvId,
                    childAgentId: unmatched.childAgentId,
                  });
                }
              }
            }
          } else if (item.type === 'ERROR_MESSAGE') {
            const errMsg = (item.error || item.content || 'Bilinmeyen Antigravity hatası')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 300);
            const errExtId = `err:${target.convId}:${item.step_index ?? i}:${occurredAt}`;

            upsertActivityStmt.run({
              id: `act-err-${target.convId.slice(0, 8)}-${item.step_index ?? i}`,
              externalId: errExtId,
              eventType: 'task_status',
              title: `Hata · ${title.slice(0, 72)}`,
              subtitle: errMsg,
              projectId: resolvedProjectId,
              agentId: detectedAgentId,
              taskId,
              model: primaryModel,
              tokenAccuracy: 'NOT_APPLICABLE',
              uncachedInputTokens: null,
              cachedInputTokens: null,
              cacheWriteTokens: null,
              outputTokens: null,
              reasoningTokens: null,
              shadowApiValueUsd: 0,
              durationMs: null,
              occurredAt,
            });

            const agentErrRow = sqlite
              .prepare('SELECT recent_errors_json AS recentErrorsJson FROM agents WHERE id = ?')
              .get(detectedAgentId) as { recentErrorsJson: string } | undefined;

            if (agentErrRow) {
              let existingErrs: Array<{ occurredAt: string; message: string }> = [];
              try {
                existingErrs = JSON.parse(agentErrRow.recentErrorsJson || '[]') as Array<{
                  occurredAt: string;
                  message: string;
                }>;
              } catch {
                existingErrs = [];
              }
              const alreadyRecorded = existingErrs.some(
                (e) => e.occurredAt === occurredAt && e.message === errMsg
              );
              if (!alreadyRecorded) {
                const updated = [{ occurredAt, message: errMsg }, ...existingErrs].slice(0, 10);
                sqlite
                  .prepare('UPDATE agents SET recent_errors_json = ?, updated_at = ? WHERE id = ?')
                  .run(JSON.stringify(updated), now, detectedAgentId);
              }
            }
          }
        }

        recomputeTaskFromTurns(sqlite, taskId);

        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath: target.filePath,
          byteOffset: readRes.nextOffset,
          mtimeMs: readRes.mtimeMs,
          status: 'healthy',
          lastError: null,
        });
      });

      fileTx();
      filesUpdated += 1;
    }

    // Cross-session handoff & parent-child linking pass
    if (childConvLinks.length > 0 || senderParentLinks.length > 0 || filesUpdated > 0) {
      const linkTx = sqlite.transaction(() => {
        for (const link of childConvLinks) {
          const childTask = sqlite
            .prepare(
              "SELECT id, project_id AS projectId FROM tasks WHERE platform = 'antigravity' AND external_id = ?"
            )
            .get(link.childConvId) as { id: string; projectId: string | null } | undefined;

          if (childTask) {
            const parentTask = sqlite
              .prepare('SELECT project_id AS projectId FROM tasks WHERE id = ?')
              .get(link.parentTaskId) as { projectId: string | null } | undefined;

            sqlite
              .prepare('UPDATE agent_handoffs SET child_task_id = ? WHERE id = ?')
              .run(childTask.id, link.handoffId);

            sqlite
              .prepare(
                `
                UPDATE tasks SET
                  parent_task_id = ?,
                  agent_id = ?,
                  project_id = COALESCE(project_id, ?)
                WHERE id = ?
                `
              )
              .run(
                link.parentTaskId,
                link.childAgentId,
                parentTask?.projectId ?? null,
                childTask.id
              );

            sqlite
              .prepare(
                `
                UPDATE task_turns SET
                  agent_id = ?,
                  project_id = COALESCE(project_id, ?)
                WHERE task_id = ?
                `
              )
              .run(link.childAgentId, parentTask?.projectId ?? null, childTask.id);
          }
        }

        for (const sl of senderParentLinks) {
          const parentTask = sqlite
            .prepare(
              "SELECT id, project_id AS projectId FROM tasks WHERE platform = 'antigravity' AND external_id = ?"
            )
            .get(sl.parentConvId) as { id: string; projectId: string | null } | undefined;
          if (parentTask) {
            sqlite
              .prepare(
                `
                UPDATE tasks SET
                  parent_task_id = COALESCE(parent_task_id, ?),
                  project_id = COALESCE(project_id, ?)
                WHERE id = ?
                `
              )
              .run(parentTask.id, parentTask.projectId, sl.childTaskId);
          }
        }

        // Refresh OBSERVABLE_AGENT statuses & lastActiveAt from their latest tasks
        const agAgents = sqlite
          .prepare("SELECT id FROM agents WHERE platform = 'antigravity' AND agent_class = 'OBSERVABLE_AGENT'")
          .all() as Array<{ id: string }>;

        for (const ag of agAgents) {
          const latestTask = sqlite
            .prepare(
              `
              SELECT title, status, primary_model AS primaryModel, updated_at AS updatedAt
              FROM tasks
              WHERE agent_id = ?
              ORDER BY updated_at DESC
              LIMIT 1
              `
            )
            .get(ag.id) as
            | { title: string; status: TaskStatus; primaryModel: string; updatedAt: string }
            | undefined;

          const latestHandoff = sqlite
            .prepare(
              `
              SELECT model, occurred_at AS occurredAt, role
              FROM agent_handoffs
              WHERE child_agent_id = ?
              ORDER BY occurred_at DESC
              LIMIT 1
              `
            )
            .get(ag.id) as { model: string; occurredAt: string; role: string } | undefined;

          if (latestTask) {
            const ageMs = Date.now() - Date.parse(latestTask.updatedAt);
            let agentStatus: AgentStatus = 'Completed';
            if (latestTask.status === 'running' && ageMs < 180_000) {
              agentStatus = 'Running';
            } else if (latestTask.status === 'failed') {
              agentStatus = 'Failed';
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
                  default_model = CASE WHEN ? != 'unknown' THEN ? ELSE default_model END,
                  updated_at = ?
                WHERE id = ?
                `
              )
              .run(
                agentStatus,
                latestTask.updatedAt,
                latestTask.title,
                latestTask.primaryModel,
                latestTask.primaryModel,
                now,
                ag.id
              );
          } else if (latestHandoff) {
            sqlite
              .prepare(
                `
                UPDATE agents SET
                  status = 'Completed',
                  last_active_at = COALESCE(last_active_at, ?),
                  current_task_title = COALESCE(current_task_title, ?),
                  updated_at = ?
                WHERE id = ?
                `
              )
              .run(latestHandoff.occurredAt, latestHandoff.role, now, ag.id);
          }
        }
      });

      linkTx();
    }

    // Optional live ConversationService enrichment when running inside/beside active Antigravity LS
    await this.tryConversationServiceEnrichment(sqlite);

    return {
      filesScanned: transcriptTargets.length,
      filesUpdated,
      newTurns,
      newHandoffs,
      emittedActivities,
    };
  }

  private async tryConversationServiceEnrichment(sqlite: Database.Database): Promise<void> {
    const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!lsAddress || !csrfToken) {
      return;
    }

    // Validate host:port points strictly to localhost / 127.0.0.1
    if (!/^(127\.0\.0\.1|localhost):\d{2,5}$/i.test(lsAddress)) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const response = await fetch(
        `http://${lsAddress}/product.v1.ConversationService/ListConversations`,
        {
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
          },
          body: JSON.stringify({ pageSize: 100, includeArchived: true }),
          signal: controller.signal,
        }
      );
      if (!response.ok) return;

      const body = (await response.json()) as {
        conversations?: Array<{
          id?: string;
          annotations?: { title?: string };
          state?: { summary?: string; runState?: string; updateTime?: string };
        }>;
      };

      if (!Array.isArray(body.conversations) || body.conversations.length === 0) {
        return;
      }

      const enrichStmt = sqlite.prepare(
        `
        UPDATE tasks SET
          title = COALESCE(?, title),
          status = COALESCE(?, status)
        WHERE platform = 'antigravity' AND external_id = ?
        `
      );

      const tx = sqlite.transaction(() => {
        for (const conv of body.conversations ?? []) {
          if (!conv.id) continue;
          const customTitle = conv.annotations?.title?.trim() || conv.state?.summary?.trim() || null;
          let mappedStatus: TaskStatus | null = null;
          if (conv.state?.runState === 'RUN_STATE_RUNNING') {
            mappedStatus = 'running';
          } else if (conv.state?.runState === 'RUN_STATE_CANCELLING') {
            mappedStatus = 'cancelled';
          }
          if (customTitle || mappedStatus) {
            enrichStmt.run(
              customTitle ? customTitle.slice(0, 120) : null,
              mappedStatus,
              conv.id
            );
          }
        }
      });
      tx();
    } catch {
      // Optional local enrichment fails silently when LS is unreachable or sandboxed
    } finally {
      clearTimeout(timer);
    }
  }
}
