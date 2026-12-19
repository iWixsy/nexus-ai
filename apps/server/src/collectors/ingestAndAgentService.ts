import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { z } from 'zod';
import {
  isEventOnlyTokens,
  sumTokens5D,
  type ActivityFeedItem,
  type AgentClass,
  type AgentStatus,
  type AgentSummaryItem,
  type IngestEventSchema,
} from '@nexus/shared';
import { compute5DCostUsd, matchPricingRule } from '../db/pricingSeed.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import {
  loadPricingCatalog,
  normalizeIsoTimestamp,
  recomputeTaskFromTurns,
  resolveSafeProjectId,
} from './collectorUtils.js';

export class NexusDomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'NexusDomainError';
  }
}

export type IngestEventInput = z.infer<typeof IngestEventSchema>;

const ALLOWED_MANAGED_BINARIES = new Set<string>([
  'node',
  'node.exe',
  'python',
  'python.exe',
  'py',
  'py.exe',
  'dotnet',
  'dotnet.exe',
  'go',
  'go.exe',
  'cargo',
  'cargo.exe',
]);

const FORBIDDEN_EVAL_FLAGS = new Set<string>([
  '-e',
  '--eval',
  '-p',
  '--print',
  '-c',
  '--check',
  '-r',
  '--require',
  '--import',
  '--yes',
  '-y',
]);

const SAFE_CHILD_ENV_KEYS = [
  'PATH',
  'Path',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'SYSTEMROOT',
  'SystemRoot',
  'COMSPEC',
  'WINDIR',
  'TEMP',
  'TMP',
  'TMPDIR',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'LOCALAPPDATA',
  'APPDATA',
  'PATHEXT',
  'LANG',
  'LC_ALL',
  'TZ',
] as const;

function buildSafeChildEnv(): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV ?? 'production' };
  for (const key of SAFE_CHILD_ENV_KEYS) {
    if (process.env[key] !== undefined) {
      out[key] = process.env[key];
    }
  }
  return out;
}

function splitCommandArgs(commandLine: string): { executable: string; args: string[] } {
  const trimmed = commandLine.trim();
  if (/[;&|`$<>]|\r|\n/.test(trimmed)) {
    throw new NexusDomainError(
      400,
      'UNSAFE_START_COMMAND',
      'Başlatma komutunda kabuk meta-karakterlerine izin verilmiyor.'
    );
  }

  const tokens: string[] = [];
  let current = '';
  let quoteChar: '"' | "'" | null = null;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (quoteChar) {
      if (ch === quoteChar) {
        quoteChar = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quoteChar = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);

  const executable = tokens[0] ?? '';
  // Disallow explicit paths, drive letters, and UNC shares (must be bare allowlisted runtime name)
  if (!executable || /[\\/:]/.test(executable)) {
    throw new NexusDomainError(
      400,
      'DISALLOWED_EXECUTABLE_PATH',
      'Başlatma komutunda tam dosya yolu veya UNC paylaşımı kullanılamaz; yalnızca yalın komut adı izinli (ör. node, python).'
    );
  }
  const baseExe = executable.toLowerCase();
  if (!ALLOWED_MANAGED_BINARIES.has(baseExe)) {
    throw new NexusDomainError(
      400,
      'DISALLOWED_EXECUTABLE',
      `Yalnızca izinli yerel çalışma zamanları başlatılabilir (${[...ALLOWED_MANAGED_BINARIES].slice(0, 6).join(', ')}).`
    );
  }

  const args = tokens.slice(1);
  for (const arg of args) {
    const flagKey = arg.split('=')[0]?.toLowerCase() ?? '';
    if (FORBIDDEN_EVAL_FLAGS.has(flagKey)) {
      throw new NexusDomainError(
        400,
        'DISALLOWED_EVAL_FLAG',
        `Güvenlik politikası: satır içi kod çalıştırma bayrağına izin verilmiyor (${flagKey}).`
      );
    }
  }

  return { executable: baseExe, args };
}

function validateWorkingDirectory(dirPath: string): string {
  const trimmed = dirPath.trim();
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw new NexusDomainError(
      400,
      'RESTRICTED_WORKING_DIR',
      'UNC network shares cannot be used as a working directory.'
    );
  }
  const resolved = path.resolve(trimmed);
  const lower = resolved.toLowerCase();
  const isRestrictedPosix =
    lower === '/' ||
    ['/etc', '/usr', '/bin', '/sbin', '/system', '/library', '/var', '/proc', '/sys'].some(
      (prefix) => lower === prefix || lower.startsWith(`${prefix}/`)
    );
  if (
    lower === 'c:\\' ||
    lower.startsWith('c:\\windows') ||
    lower.startsWith('c:\\program files') ||
    isRestrictedPosix
  ) {
    throw new NexusDomainError(
      400,
      'RESTRICTED_WORKING_DIR',
      'System directories cannot be used as a working directory.'
    );
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new NexusDomainError(
      400,
      'INVALID_WORKING_DIR',
      `Working directory not found: ${resolved}`
    );
  }
  return resolved;
}

function validateHealthcheckUrl(urlStr?: string): string | null {
  if (!urlStr) return null;
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new NexusDomainError(400, 'INVALID_HEALTHCHECK_URL', 'Geçersiz healthcheck URL formatı.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new NexusDomainError(400, 'INVALID_HEALTHCHECK_PROTOCOL', 'Yalnızca HTTP/HTTPS desteklenir.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new NexusDomainError(
      400,
      'NON_LOCAL_HEALTHCHECK',
      'Healthcheck adresi yalnızca 127.0.0.1 veya localhost olabilir.'
    );
  }
  const ownPort = String(process.env.NEXUS_PORT ?? '4700');
  if (parsed.port === ownPort) {
    throw new NexusDomainError(
      400,
      'SELF_PORT_HEALTHCHECK',
      `Healthcheck adresi NEXUS AI sunucusunun kendi portunu (${ownPort}) hedefleyemez.`
    );
  }
  return parsed.toString();
}

export class IngestAndAgentService {
  private readonly managedChildren = new Map<string, ChildProcess>();

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver
  ) {}

  public ingestEvents(events: IngestEventInput[]): {
    processed: number;
    activities: ActivityFeedItem[];
  } {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    const pricingCatalog = loadPricingCatalog(sqlite);
    const activities: ActivityFeedItem[] = [];

    const projectBySlugStmt = sqlite.prepare(
      'SELECT id, slug, name FROM projects WHERE slug = ?'
    );

    const tx = sqlite.transaction(() => {
      for (const ev of events) {
        const occurredAt = normalizeIsoTimestamp(ev.occurredAt, now);

        let projectId: string | null = null;
        let projectSlug: string | null = null;
        let projectName: string | null = null;

        if (ev.projectSlug) {
          const proj = projectBySlugStmt.get(ev.projectSlug) as
            | { id: string; slug: string; name: string }
            | undefined;
          if (proj) {
            projectId = proj.id;
            projectSlug = proj.slug;
            projectName = proj.name;
          }
        }
        if (!projectId && ev.workspacePath) {
          projectId = resolveSafeProjectId(this.resolver, [ev.workspacePath]);
          if (projectId) {
            const matched = this.resolver.getProjects().find((p) => p.id === projectId);
            projectSlug = matched?.slug ?? null;
            projectName = matched?.name ?? null;
          }
        }

        const agentId = ev.agentId ?? null;
        const agentName = ev.agentName ?? agentId;

        if (agentId) {
          sqlite
            .prepare(
              `
              INSERT INTO agents (
                id, name, role_title, agent_class, status, platform, default_model,
                project_id, last_active_at, current_task_title, created_at, updated_at
              ) VALUES (?, ?, 'Local Telemetry Agent', 'OBSERVABLE_AGENT', ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                status = CASE WHEN agents.agent_class = 'MANAGED_SERVICE_AGENT' THEN agents.status ELSE COALESCE(?, agents.status) END,
                last_active_at = excluded.last_active_at,
                current_task_title = COALESCE(excluded.current_task_title, agents.current_task_title),
                updated_at = excluded.updated_at
              `
            )
            .run(
              agentId,
              agentName ?? agentId,
              ev.agentStatus ?? 'Running',
              ev.platform,
              ev.model,
              projectId,
              occurredAt,
              ev.taskTitle ?? null,
              now,
              now,
              ev.agentStatus ?? null
            );
        }

        const rawTokens = {
          uncachedInputTokens: ev.uncachedInputTokens,
          cachedInputTokens: ev.cachedInputTokens,
          cacheWriteTokens: ev.cacheWriteTokens,
          outputTokens: ev.outputTokens,
          reasoningTokens: ev.reasoningTokens,
        };

        const eventOnly =
          ev.tokenAccuracy === 'NOT_APPLICABLE' ||
          (ev.eventType !== 'turn' && isEventOnlyTokens(rawTokens));

        const effectiveAccuracy = eventOnly ? 'NOT_APPLICABLE' : ev.tokenAccuracy;

        const normTokens = eventOnly
          ? {
              uncachedInputTokens: null,
              cachedInputTokens: null,
              cacheWriteTokens: null,
              outputTokens: null,
              reasoningTokens: null,
            }
          : {
              uncachedInputTokens: rawTokens.uncachedInputTokens ?? 0,
              cachedInputTokens: rawTokens.cachedInputTokens ?? 0,
              cacheWriteTokens: rawTokens.cacheWriteTokens ?? 0,
              outputTokens: rawTokens.outputTokens ?? 0,
              reasoningTokens: rawTokens.reasoningTokens ?? 0,
            };

        const rule = matchPricingRule(pricingCatalog, ev.model, occurredAt);
        const cost5D = eventOnly
          ? { actualUsd: 0, unoptimizedUsd: 0, savedByCacheUsd: 0 }
          : compute5DCostUsd(rule, normTokens);

        const realApiCostUsd =
          ev.billingMode === 'API_BILLED'
            ? Number((ev.realApiCostUsd ?? cost5D.actualUsd).toFixed(6))
            : 0;
        const shadowApiValueUsd =
          ev.billingMode === 'API_BILLED' ? 0 : cost5D.actualUsd;

        const taskId = `ing-task-${ev.platform}-${ev.sessionId.slice(0, 64)}`;
        const title = ev.taskTitle || `${ev.platform} · ${ev.sessionId.slice(0, 16)}`;

        if (!eventOnly || ev.eventType === 'turn' || ev.eventType === 'task_status') {
          sqlite
            .prepare(
              `
              INSERT INTO tasks (
                id, external_id, platform, title, summary, status, project_id, agent_id,
                primary_model, billing_mode, token_accuracy,
                uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
                turn_count, real_api_cost_usd, shadow_api_value_usd, duration_ms, started_at, updated_at
              ) VALUES (
                @id, @externalId, @platform, @title, @summary, @status, @projectId, @agentId,
                @primaryModel, @billingMode, @tokenAccuracy,
                @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
                0, @realApiCostUsd, @shadowApiValueUsd, @durationMs, @startedAt, @updatedAt
              )
              ON CONFLICT(platform, external_id) DO UPDATE SET
                title = COALESCE(?, tasks.title),
                status = COALESCE(?, tasks.status),
                project_id = COALESCE(tasks.project_id, excluded.project_id),
                updated_at = excluded.updated_at
              `
            )
            .run({
              id: taskId,
              externalId: ev.sessionId,
              platform: ev.platform,
              title,
              summary: ev.summary ?? '',
              status: ev.taskStatus ?? 'completed',
              projectId,
              agentId,
              primaryModel: ev.model,
              billingMode: ev.billingMode,
              tokenAccuracy: effectiveAccuracy,
              uncachedInputTokens: normTokens.uncachedInputTokens,
              cachedInputTokens: normTokens.cachedInputTokens,
              cacheWriteTokens: normTokens.cacheWriteTokens,
              outputTokens: normTokens.outputTokens,
              reasoningTokens: normTokens.reasoningTokens,
              realApiCostUsd,
              shadowApiValueUsd,
              durationMs: ev.durationMs ?? 0,
              startedAt: occurredAt,
              updatedAt: occurredAt,
            }, ev.taskTitle ?? null, ev.taskStatus ?? null);
        }

        if (!eventOnly && ev.eventType === 'turn') {
          const cntRow = sqlite
            .prepare('SELECT COUNT(*) AS cnt FROM task_turns WHERE task_id = ?')
            .get(taskId) as { cnt: number };
          const inputDenom =
            (normTokens.uncachedInputTokens ?? 0) +
            (normTokens.cachedInputTokens ?? 0) +
            (normTokens.cacheWriteTokens ?? 0);
          const cacheHitRatio =
            inputDenom > 0
              ? Number(((normTokens.cachedInputTokens ?? 0) / inputDenom).toFixed(4))
              : 0;

          sqlite
            .prepare(
              `
              INSERT INTO task_turns (
                id, task_id, turn_index, external_turn_id, platform, project_id, agent_id,
                model, billing_mode, token_accuracy,
                uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
                cache_hit_ratio, real_api_cost_usd, shadow_api_value_usd, duration_ms,
                tool_calls_json, summary, occurred_at
              ) VALUES (
                @id, @taskId, @turnIndex, @externalTurnId, @platform, @projectId, @agentId,
                @model, @billingMode, @tokenAccuracy,
                @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
                @cacheHitRatio, @realApiCostUsd, @shadowApiValueUsd, @durationMs,
                @toolCallsJson, @summary, @occurredAt
              )
              ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
                uncached_input_tokens = excluded.uncached_input_tokens,
                cached_input_tokens = excluded.cached_input_tokens,
                cache_write_tokens = excluded.cache_write_tokens,
                output_tokens = excluded.output_tokens,
                reasoning_tokens = excluded.reasoning_tokens,
                real_api_cost_usd = excluded.real_api_cost_usd,
                shadow_api_value_usd = excluded.shadow_api_value_usd
              `
            )
            .run({
              id: `ing-turn-${ev.externalId.slice(0, 48)}`,
              taskId,
              turnIndex: cntRow.cnt,
              externalTurnId: ev.externalId,
              platform: ev.platform,
              projectId,
              agentId,
              model: ev.model,
              billingMode: ev.billingMode,
              tokenAccuracy: effectiveAccuracy,
              uncachedInputTokens: normTokens.uncachedInputTokens,
              cachedInputTokens: normTokens.cachedInputTokens,
              cacheWriteTokens: normTokens.cacheWriteTokens,
              outputTokens: normTokens.outputTokens,
              reasoningTokens: normTokens.reasoningTokens,
              cacheHitRatio,
              realApiCostUsd,
              shadowApiValueUsd,
              durationMs: ev.durationMs ?? 0,
              toolCallsJson: JSON.stringify(ev.toolCalls ?? []),
              summary: ev.summary ?? `${ev.model} ingest turn`,
              occurredAt,
            });

          recomputeTaskFromTurns(sqlite, taskId);
        }

        if (ev.eventType === 'handoff' && ev.parentAgentId && agentId) {
          sqlite
            .prepare(
              `
              INSERT INTO agents (
                id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
              ) VALUES (?, ?, 'Parent Orchestrator', 'OBSERVABLE_AGENT', 'Running', ?, ?, ?, ?)
              ON CONFLICT(id) DO NOTHING
              `
            )
            .run(ev.parentAgentId, ev.parentAgentId, ev.platform, ev.model, now, now);

          const taskExists = sqlite
            .prepare('SELECT id FROM tasks WHERE id = ?')
            .get(taskId) as { id: string } | undefined;

          if (taskExists) {
            sqlite
              .prepare(
                `
                INSERT INTO agent_handoffs (
                  id, parent_agent_id, child_agent_id, parent_task_id, child_task_id, project_id, role, model, occurred_at
                ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
                ON CONFLICT(parent_task_id, child_agent_id, occurred_at) DO UPDATE SET
                  role = excluded.role,
                  model = excluded.model
                `
              )
              .run(
                `ing-ho-${ev.externalId.slice(0, 40)}`,
                ev.parentAgentId,
                agentId,
                taskId,
                projectId,
                ev.handoffRole || 'Delegated Subagent',
                ev.model,
                occurredAt
              );
          }
        }

        const actId = `act-ing-${ev.externalId.slice(0, 48)}`;
        const linkedTaskRow = sqlite
          .prepare('SELECT id FROM tasks WHERE id = ?')
          .get(taskId) as { id: string } | undefined;

        sqlite
          .prepare(
            `
            INSERT INTO activity_events (
              id, external_id, event_type, platform, title, subtitle,
              project_id, agent_id, task_id, model, billing_mode, token_accuracy,
              uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
              real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
            ) VALUES (
              @id, @externalId, @eventType, @platform, @title, @subtitle,
              @projectId, @agentId, @taskId, @model, @billingMode, @tokenAccuracy,
              @uncachedInputTokens, @cachedInputTokens, @cacheWriteTokens, @outputTokens, @reasoningTokens,
              @realApiCostUsd, @shadowApiValueUsd, @durationMs, @occurredAt
            )
            ON CONFLICT(platform, external_id) DO UPDATE SET
              subtitle = excluded.subtitle,
              occurred_at = excluded.occurred_at
            `
          )
          .run({
            id: actId,
            externalId: ev.externalId,
            eventType: ev.eventType,
            platform: ev.platform,
            title,
            subtitle: ev.summary ?? `${ev.eventType} · ${ev.model}`,
            projectId,
            agentId,
            taskId: linkedTaskRow ? taskId : null,
            model: eventOnly ? null : ev.model,
            billingMode: ev.billingMode,
            tokenAccuracy: effectiveAccuracy,
            uncachedInputTokens: normTokens.uncachedInputTokens,
            cachedInputTokens: normTokens.cachedInputTokens,
            cacheWriteTokens: normTokens.cacheWriteTokens,
            outputTokens: normTokens.outputTokens,
            reasoningTokens: normTokens.reasoningTokens,
            realApiCostUsd,
            shadowApiValueUsd,
            durationMs: ev.durationMs ?? null,
            occurredAt,
          });

        activities.push({
          id: actId,
          eventType: ev.eventType,
          platform: ev.platform,
          title,
          subtitle: ev.summary ?? `${ev.eventType} · ${ev.model}`,
          projectSlug,
          projectName,
          agentId,
          agentName,
          model: eventOnly ? null : ev.model,
          billingMode: ev.billingMode,
          tokenAccuracy: effectiveAccuracy,
          tokens: normTokens,
          totalTokens: eventOnly ? null : sumTokens5D(normTokens),
          realApiCostUsd,
          shadowApiValueUsd,
          durationMs: ev.durationMs ?? null,
          occurredAt,
        });
      }
    });

    tx();
    return { processed: events.length, activities };
  }

  public createManagedAgent(input: {
    id: string;
    name: string;
    platform: string;
    defaultModel: string;
    workingDirectory: string;
    startCommand: string;
    healthcheckUrl?: string;
    projectSlug?: string;
  }): AgentSummaryItem {
    const sqlite = this.getDb();
    const existing = sqlite
      .prepare('SELECT id FROM agents WHERE id = ?')
      .get(input.id) as { id: string } | undefined;
    if (existing) {
      throw new NexusDomainError(409, 'AGENT_ALREADY_EXISTS', `'${input.id}' kimlikli ajan zaten mevcut.`);
    }

    const validatedCwd = validateWorkingDirectory(input.workingDirectory);
    // Validate command structure upfront before storing
    splitCommandArgs(input.startCommand);
    const validatedHealthUrl = validateHealthcheckUrl(input.healthcheckUrl);

    let projectId: string | null = null;
    if (input.projectSlug) {
      const proj = sqlite
        .prepare('SELECT id FROM projects WHERE slug = ?')
        .get(input.projectSlug) as { id: string } | undefined;
      projectId = proj?.id ?? null;
    }

    const now = new Date().toISOString();
    sqlite
      .prepare(
        `
        INSERT INTO agents (
          id, name, role_title, agent_class, status, platform, default_model,
          project_id, working_directory, start_command, healthcheck_url,
          managed_pid, current_task_title, last_active_at, recent_errors_json, created_at, updated_at
        ) VALUES (
          ?, ?, 'Managed Local Service Agent', 'MANAGED_SERVICE_AGENT', 'Idle', ?, ?,
          ?, ?, ?, ?,
          NULL, NULL, NULL, '[]', ?, ?
        )
        `
      )
      .run(
        input.id,
        input.name,
        input.platform,
        input.defaultModel,
        projectId,
        validatedCwd,
        input.startCommand.trim(),
        validatedHealthUrl,
        now,
        now
      );

    return this.getAgentSummaryById(input.id);
  }

  public async performAgentAction(
    agentId: string,
    action: 'start' | 'stop' | 'restart'
  ): Promise<AgentSummaryItem> {
    const sqlite = this.getDb();
    const row = sqlite
      .prepare(
        `
        SELECT
          id,
          name,
          agent_class AS agentClass,
          status,
          working_directory AS workingDirectory,
          start_command AS startCommand,
          healthcheck_url AS healthcheckUrl,
          managed_pid AS managedPid,
          recent_errors_json AS recentErrorsJson
        FROM agents
        WHERE id = ?
        `
      )
      .get(agentId) as
      | {
          id: string;
          name: string;
          agentClass: AgentClass;
          status: AgentStatus;
          workingDirectory: string | null;
          startCommand: string | null;
          healthcheckUrl: string | null;
          managedPid: number | null;
          recentErrorsJson: string;
        }
      | undefined;

    if (!row) {
      throw new NexusDomainError(404, 'AGENT_NOT_FOUND', `Ajan bulunamadı: ${agentId}`);
    }

    if (row.agentClass === 'OBSERVABLE_AGENT') {
      throw new NexusDomainError(
        403,
        'OBSERVABLE_AGENT_READONLY',
        'OBSERVABLE_AGENT sınıfındaki IDE/CLI ajanları yalnızca gözlemlenebilir; başlatma/durdurma yapılamaz.'
      );
    }

    if (action === 'stop') {
      await this.stopManagedProcess(row.id, row.managedPid);
      return this.getAgentSummaryById(row.id);
    }

    if (action === 'restart') {
      await this.stopManagedProcess(row.id, row.managedPid);
    }

    if (!row.workingDirectory || !row.startCommand) {
      throw new NexusDomainError(
        400,
        'MISSING_START_CONFIG',
        'Yönetilen servis ajanının çalışma dizini veya başlatma komutu eksik.'
      );
    }

    const existingChild = this.managedChildren.get(row.id);
    if (existingChild && existingChild.exitCode === null && !existingChild.killed) {
      return this.getAgentSummaryById(row.id);
    }

    const cwd = validateWorkingDirectory(row.workingDirectory);
    const { executable, args } = splitCommandArgs(row.startCommand);

    const child = spawn(executable, args, {
      cwd,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: buildSafeChildEnv(),
    });

    const spawnedPid = child.pid ?? null;
    this.managedChildren.set(row.id, child);
    const now = new Date().toISOString();

    sqlite
      .prepare(
        `
        UPDATE agents SET
          status = 'Running',
          managed_pid = ?,
          last_active_at = ?,
          current_task_title = ?,
          updated_at = ?
        WHERE id = ?
        `
      )
      .run(spawnedPid, now, `${row.startCommand}`, now, row.id);

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-600);
    });

    child.on('error', (err) => {
      this.managedChildren.delete(row.id);
      this.recordManagedAgentExitError(row.id, `Süreç başlatma hatası: ${err.message}`);
    });

    child.on('exit', (code) => {
      this.managedChildren.delete(row.id);
      const exitNow = new Date().toISOString();
      if (code !== null && code !== 0) {
        this.recordManagedAgentExitError(
          row.id,
          stderrTail.trim() || `Süreç hata kodu ile sonlandı (exit=${code})`
        );
      } else {
        try {
          this.getDb()
            .prepare(
              `
              UPDATE agents SET
                status = 'Idle',
                managed_pid = NULL,
                updated_at = ?
              WHERE id = ?
              `
            )
            .run(exitNow, row.id);
        } catch {
          // Ignore if DB already closed during shutdown
        }
      }
    });

    // Brief yield so immediate spawn errors surface and optional healthcheck can probe
    await new Promise((resolve) => setTimeout(resolve, 180));

    if (row.healthcheckUrl) {
      await this.probeSingleHealthcheck(row.id, row.healthcheckUrl);
    }

    return this.getAgentSummaryById(row.id);
  }

  private recordManagedAgentExitError(agentId: string, message: string): void {
    try {
      const sqlite = this.getDb();
      const now = new Date().toISOString();
      const row = sqlite
        .prepare('SELECT recent_errors_json AS recentErrorsJson FROM agents WHERE id = ?')
        .get(agentId) as { recentErrorsJson: string } | undefined;
      let errs: Array<{ occurredAt: string; message: string }> = [];
      try {
        errs = JSON.parse(row?.recentErrorsJson || '[]') as Array<{
          occurredAt: string;
          message: string;
        }>;
      } catch {
        errs = [];
      }
      const nextErrs = [{ occurredAt: now, message: message.slice(0, 260) }, ...errs].slice(0, 10);
      sqlite
        .prepare(
          `
          UPDATE agents SET
            status = 'Failed',
            managed_pid = NULL,
            recent_errors_json = ?,
            updated_at = ?
          WHERE id = ?
          `
        )
        .run(JSON.stringify(nextErrs), now, agentId);
    } catch {
      // Ignore if DB closed
    }
  }

  private async stopManagedProcess(agentId: string, recordedPid: number | null): Promise<void> {
    const child = this.managedChildren.get(agentId);
    if (child) {
      this.managedChildren.delete(agentId);
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGTERM');
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    } else if (recordedPid && recordedPid > 4 && recordedPid !== process.pid && Number.isInteger(recordedPid)) {
      try {
        // Verify PID matches an allowlisted runtime process before sending kill (cross-platform PID reuse defense)
        let procName = '';
        if (process.platform === 'win32') {
          procName = execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `$p = Get-CimInstance Win32_Process -Filter 'ProcessId = ${recordedPid}' -ErrorAction SilentlyContinue; if ($p) { $p.Name }`,
            ],
            { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }
          )
            .trim()
            .toLowerCase();
        } else {
          const rawComm = execFileSync('ps', ['-p', String(recordedPid), '-o', 'comm='], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 3000,
          }).trim();
          procName = path.basename(rawComm).toLowerCase();
        }
        if (procName && ALLOWED_MANAGED_BINARIES.has(procName)) {
          process.kill(recordedPid, 'SIGTERM');
        }
      } catch (killErr) {
        process.stderr.write(`[nexus] Managed PID ${recordedPid} stop check skipped: ${killErr instanceof Error ? killErr.message : String(killErr)}\n`);
      }
    }

    const now = new Date().toISOString();
    this.getDb()
      .prepare(
        `
        UPDATE agents SET
          status = 'Idle',
          managed_pid = NULL,
          current_task_title = NULL,
          updated_at = ?
        WHERE id = ?
        `
      )
      .run(now, agentId);
  }

  private async probeSingleHealthcheck(agentId: string, healthUrl: string): Promise<void> {
    const validated = validateHealthcheckUrl(healthUrl);
    if (!validated) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    try {
      const res = await fetch(validated, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.ok) {
        const now = new Date().toISOString();
        this.getDb()
          .prepare("UPDATE agents SET status = 'Running', last_active_at = ?, updated_at = ? WHERE id = ?")
          .run(now, now, agentId);
      }
    } catch {
      // Service may still be warming up
    } finally {
      clearTimeout(timer);
    }
  }

  public async deleteManagedAgent(agentId: string): Promise<{ deletedId: string }> {
    const sqlite = this.getDb();
    const row = sqlite
      .prepare(
        'SELECT id, agent_class AS agentClass, managed_pid AS managedPid FROM agents WHERE id = ?'
      )
      .get(agentId) as { id: string; agentClass: AgentClass; managedPid: number | null } | undefined;

    if (!row) {
      throw new NexusDomainError(404, 'AGENT_NOT_FOUND', `Ajan bulunamadı: ${agentId}`);
    }
    if (row.agentClass === 'OBSERVABLE_AGENT') {
      throw new NexusDomainError(
        403,
        'OBSERVABLE_AGENT_READONLY',
        'OBSERVABLE_AGENT sınıfındaki sistem ajanları silinemez.'
      );
    }

    await this.stopManagedProcess(row.id, row.managedPid);
    sqlite.prepare('DELETE FROM agents WHERE id = ?').run(row.id);
    return { deletedId: row.id };
  }

  public async shutdownAllManagedProcesses(): Promise<void> {
    const entries = [...this.managedChildren.entries()];
    for (const [agentId, child] of entries) {
      this.managedChildren.delete(agentId);
      try {
        if (child.exitCode === null && !child.killed) {
          child.kill('SIGTERM');
        }
      } catch {
        // Ignore
      }
    }
  }

  public getAgentSummaryById(agentId: string): AgentSummaryItem {
    const sqlite = this.getDb();
    const row = sqlite
      .prepare(
        `
        SELECT
          a.id,
          a.name,
          a.role_title AS roleTitle,
          a.agent_class AS agentClass,
          a.status,
          a.platform,
          a.default_model AS defaultModel,
          a.current_task_title AS currentTaskTitle,
          a.last_active_at AS lastActiveAt,
          a.working_directory AS workingDirectory,
          a.healthcheck_url AS healthcheckUrl,
          a.managed_pid AS managedPid,
          a.recent_errors_json AS recentErrorsJson,
          COALESCE(SUM(
            COALESCE(t.uncached_input_tokens, 0) +
            COALESCE(t.cached_input_tokens, 0) +
            COALESCE(t.cache_write_tokens, 0) +
            COALESCE(t.output_tokens, 0) +
            COALESCE(t.reasoning_tokens, 0)
          ), 0) AS totalTokens,
          COUNT(t.id) AS taskCount,
          SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) AS failedCount
        FROM agents a
        LEFT JOIN tasks t ON t.agent_id = a.id
        WHERE a.id = ?
        GROUP BY a.id
        `
      )
      .get(agentId) as
      | {
          id: string;
          name: string;
          roleTitle: string;
          agentClass: AgentClass;
          status: AgentStatus;
          platform: string;
          defaultModel: string;
          currentTaskTitle: string | null;
          lastActiveAt: string | null;
          workingDirectory: string | null;
          healthcheckUrl: string | null;
          managedPid: number | null;
          recentErrorsJson: string;
          totalTokens: number;
          taskCount: number;
          failedCount: number | null;
        }
      | undefined;

    if (!row) {
      throw new NexusDomainError(404, 'AGENT_NOT_FOUND', `Ajan bulunamadı: ${agentId}`);
    }

    const failedCount = row.failedCount ?? 0;
    const successRate =
      row.taskCount > 0
        ? Number(((row.taskCount - failedCount) / row.taskCount).toFixed(4))
        : 1;

    let recentErrors: Array<{ occurredAt: string; message: string }> = [];
    try {
      recentErrors = JSON.parse(row.recentErrorsJson || '[]') as Array<{
        occurredAt: string;
        message: string;
      }>;
    } catch {
      recentErrors = [];
    }

    return {
      id: row.id,
      name: row.name,
      roleTitle: row.roleTitle,
      agentClass: row.agentClass,
      status: row.status,
      platform: row.platform,
      defaultModel: row.defaultModel,
      currentTaskTitle: row.currentTaskTitle,
      lastActiveAt: row.lastActiveAt,
      totalTokens: row.totalTokens,
      taskCount: row.taskCount,
      successRate,
      failedCount,
      workingDirectory: row.workingDirectory,
      healthcheckUrl: row.healthcheckUrl,
      managedPid: row.managedPid,
      recentErrors,
    };
  }
}
