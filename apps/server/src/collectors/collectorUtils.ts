import fs from 'node:fs';
import type Database from 'better-sqlite3';
import {
  INITIAL_PRICING_CATALOG,
  type PricingRule,
} from '../db/pricingSeed.js';
import { getActiveIgnorePatterns } from '../config/localConfig.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';

export interface CursorRow {
  byteOffset: number;
  mtimeMs: number;
}

export interface IncrementalLinesResult {
  lines: string[];
  nextOffset: number;
  mtimeMs: number;
  reset: boolean;
  skippedUnchanged: boolean;
  bytesRead: number;
}

/**
 * Reads appended UTF-8 JSONL lines from `filePath` starting at `cursor.byteOffset`.
 * Safely handles file truncation/rotation and never advances past an incomplete trailing line.
 */
export function readJsonlIncremental(
  filePath: string,
  cursor: CursorRow | null
): IncrementalLinesResult {
  const stat = fs.statSync(filePath);
  const mtimeMs = stat.mtimeMs;
  const fileSize = stat.size;

  let startOffset = cursor ? cursor.byteOffset : 0;
  let reset = false;

  if (fileSize < startOffset) {
    startOffset = 0;
    reset = true;
  }

  if (cursor && !reset && fileSize === startOffset && Math.abs(mtimeMs - cursor.mtimeMs) < 1) {
    return {
      lines: [],
      nextOffset: startOffset,
      mtimeMs,
      reset: false,
      skippedUnchanged: true,
      bytesRead: 0,
    };
  }

  if (fileSize === startOffset) {
    return {
      lines: [],
      nextOffset: startOffset,
      mtimeMs,
      reset,
      skippedUnchanged: true,
      bytesRead: 0,
    };
  }

  const lengthToRead = fileSize - startOffset;
  const buffer = Buffer.allocUnsafe(lengthToRead);

  const fd = fs.openSync(filePath, 'r');
  let actualRead = 0;
  try {
    actualRead = fs.readSync(fd, buffer, 0, lengthToRead, startOffset);
  } finally {
    fs.closeSync(fd);
  }

  if (actualRead <= 0) {
    return {
      lines: [],
      nextOffset: startOffset,
      mtimeMs,
      reset,
      skippedUnchanged: true,
      bytesRead: 0,
    };
  }

  const slice = buffer.subarray(0, actualRead);
  const lastNewlineIndex = slice.lastIndexOf(0x0a); // '\n'

  let consumableBuf: Buffer;
  let nextOffset: number;

  if (lastNewlineIndex === -1) {
    // Single line without trailing newline: check if it is already complete valid JSON
    const candidate = slice.toString('utf8').trim();
    if (candidate.startsWith('{') && candidate.endsWith('}')) {
      try {
        JSON.parse(candidate);
        consumableBuf = slice;
        nextOffset = startOffset + actualRead;
      } catch {
        return {
          lines: [],
          nextOffset: startOffset,
          mtimeMs,
          reset,
          skippedUnchanged: false,
          bytesRead: 0,
        };
      }
    } else {
      return {
        lines: [],
        nextOffset: startOffset,
        mtimeMs,
        reset,
        skippedUnchanged: false,
        bytesRead: 0,
      };
    }
  } else if (lastNewlineIndex === actualRead - 1) {
    consumableBuf = slice;
    nextOffset = startOffset + actualRead;
  } else {
    // Check trailing bytes after the last newline; consume them only if complete JSON
    const trailingBuf = slice.subarray(lastNewlineIndex + 1);
    const trailingText = trailingBuf.toString('utf8').trim();
    if (trailingText.length > 0 && trailingText.startsWith('{') && trailingText.endsWith('}')) {
      try {
        JSON.parse(trailingText);
        consumableBuf = slice;
        nextOffset = startOffset + actualRead;
      } catch {
        consumableBuf = slice.subarray(0, lastNewlineIndex + 1);
        nextOffset = startOffset + lastNewlineIndex + 1;
      }
    } else {
      consumableBuf = slice.subarray(0, lastNewlineIndex + 1);
      nextOffset = startOffset + lastNewlineIndex + 1;
    }
  }

  const rawText = consumableBuf.toString('utf8');
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  return {
    lines,
    nextOffset,
    mtimeMs,
    reset,
    skippedUnchanged: false,
    bytesRead: nextOffset - startOffset,
  };
}

export function getCollectorCursor(
  sqlite: Database.Database,
  collectorName: string,
  filePath: string
): CursorRow | null {
  const row = sqlite
    .prepare(
      `
      SELECT byte_offset AS byteOffset, mtime_ms AS mtimeMs
      FROM collector_cursors
      WHERE collector_name = ? AND file_path = ?
      `
    )
    .get(collectorName, filePath) as CursorRow | undefined;
  return row ?? null;
}

export function upsertCollectorCursor(
  sqlite: Database.Database,
  params: {
    collectorName: string;
    filePath: string;
    byteOffset: number;
    mtimeMs: number;
    status: 'healthy' | 'idle' | 'error';
    lastError?: string | null;
  }
): void {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `
      INSERT INTO collector_cursors (
        collector_name, file_path, byte_offset, mtime_ms, last_synced_at, status, last_error
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(collector_name, file_path) DO UPDATE SET
        byte_offset = excluded.byte_offset,
        mtime_ms = excluded.mtime_ms,
        last_synced_at = excluded.last_synced_at,
        status = excluded.status,
        last_error = excluded.last_error
      `
    )
    .run(
      params.collectorName,
      params.filePath,
      params.byteOffset,
      params.mtimeMs,
      now,
      params.status,
      params.lastError ?? null
    );
}

export function loadPricingCatalog(sqlite: Database.Database): PricingRule[] {
  const rows = sqlite
    .prepare(
      `
      SELECT
        id,
        provider,
        model_pattern AS modelPattern,
        display_name AS displayName,
        input_per_1m_usd AS inputPer1MUsd,
        cached_input_per_1m_usd AS cachedInputPer1MUsd,
        cache_write_per_1m_usd AS cacheWritePer1MUsd,
        output_per_1m_usd AS outputPer1MUsd,
        reasoning_per_1m_usd AS reasoningPer1MUsd,
        effective_from AS effectiveFrom,
        effective_to AS effectiveTo
      FROM model_pricing_catalog
      ORDER BY effective_from DESC
      `
    )
    .all() as PricingRule[];

  return rows.length > 0 ? rows : INITIAL_PRICING_CATALOG;
}

/**
 * Unwraps JSON-encoded string values frequently emitted in Antigravity tool call args
 * (e.g. `"\"core-developer\""` -> `"core-developer"`).
 */
export function cleanToolArgString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === 'string') {
        return parsed.trim();
      }
    } catch {
      return trimmed.slice(1, -1).replace(/\\\\/g, '\\').replace(/\\"/g, '"').trim();
    }
  }
  return trimmed;
}

export function isIgnoredArtifact(text: string): boolean {
  const patterns = getActiveIgnorePatterns();
  if (patterns.length === 0) return false;
  const low = text.toLowerCase();
  return patterns.some((pat) => low.includes(pat));
}

function isGenericSkillReadHint(hint: string): boolean {
  const norm = hint.replace(/\//g, '\\').toLowerCase();
  return (
    norm.includes('\\.gemini\\config\\skills\\') ||
    (norm.includes('\\.gemini\\config\\plugins\\') && norm.endsWith('\\skill.md')) ||
    norm.includes('\\.gemini\\antigravity\\builtin\\skills\\')
  );
}

/**
 * Resolves a project ID from collected workspace path/text hints while respecting
 * any user-configured `ignorePathPatterns` in `nexus.local.json`.
 */
export function resolveSafeProjectId(
  resolver: WorkspacePathResolver,
  rawHints: Array<string | null | undefined>
): string | null {
  const cleaned = rawHints
    .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
    .map((h) => h.trim());

  if (cleaned.length === 0) return null;

  // Separate real workspace hints from routine SKILL.md reads
  const nonSkillHints = cleaned.filter((h) => !isGenericSkillReadHint(h));
  if (nonSkillHints.length === 0) {
    return null;
  }

  const mentionsIgnored = nonSkillHints.some((h) => isIgnoredArtifact(h));
  const filteredHints = nonSkillHints.filter((h) => !isIgnoredArtifact(h));

  if (filteredHints.length === 0 && mentionsIgnored) {
    return null;
  }

  const matched = resolver.resolveFromHints(filteredHints);
  if (!matched) return null;

  return matched.id;
}

export function normalizeIsoTimestamp(raw: string | undefined | null, fallbackIso?: string): string {
  if (raw && typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallbackIso ?? new Date().toISOString();
}

export function extractFirstMeaningfulTitle(rawText: string, fallback: string): string {
  const stripped = rawText
    .replace(/<USER_REQUEST>/gi, '')
    .replace(/<\/USER_REQUEST>/gi, '')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '')
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
    .replace(/^\/[a-z-]+\s+/i, '')
    .trim();

  const lines = stripped
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter((l) => l.length >= 3 && !l.startsWith('<') && !l.startsWith('[Message]'));

  const candidate = lines[0] ?? stripped;
  if (!candidate || candidate.length < 2) {
    return fallback;
  }
  return candidate.length > 110 ? `${candidate.slice(0, 107).trim()}…` : candidate;
}

/**
 * Recomputes a task's 5D token totals, costs, turn_count, primary_model, and timestamps directly from `task_turns`.
 * Guarantees 100% idempotency across incremental reads and full resyncs.
 */
export function recomputeTaskFromTurns(sqlite: Database.Database, taskId: string): void {
  const agg = sqlite
    .prepare(
      `
      SELECT
        COUNT(*) AS turnCount,
        SUM(uncached_input_tokens) AS uncachedInputTokens,
        SUM(cached_input_tokens) AS cachedInputTokens,
        SUM(cache_write_tokens) AS cacheWriteTokens,
        SUM(output_tokens) AS outputTokens,
        SUM(reasoning_tokens) AS reasoningTokens,
        COALESCE(SUM(real_api_cost_usd), 0) AS realApiCostUsd,
        COALESCE(SUM(shadow_api_value_usd), 0) AS shadowApiValueUsd,
        COALESCE(SUM(duration_ms), 0) AS durationMs,
        MIN(occurred_at) AS minOccurredAt,
        MAX(occurred_at) AS maxOccurredAt
      FROM task_turns
      WHERE task_id = ?
      `
    )
    .get(taskId) as
    | {
        turnCount: number;
        uncachedInputTokens: number | null;
        cachedInputTokens: number | null;
        cacheWriteTokens: number | null;
        outputTokens: number | null;
        reasoningTokens: number | null;
        realApiCostUsd: number;
        shadowApiValueUsd: number;
        durationMs: number;
        minOccurredAt: string | null;
        maxOccurredAt: string | null;
      }
    | undefined;

  if (!agg || agg.turnCount === 0) {
    return;
  }

  const topModelRow = sqlite
    .prepare(
      `
      SELECT model
      FROM task_turns
      WHERE task_id = ?
      GROUP BY model
      ORDER BY SUM(
        COALESCE(uncached_input_tokens, 0) +
        COALESCE(cached_input_tokens, 0) +
        COALESCE(cache_write_tokens, 0) +
        COALESCE(output_tokens, 0) +
        COALESCE(reasoning_tokens, 0)
      ) DESC, MAX(occurred_at) DESC
      LIMIT 1
      `
    )
    .get(taskId) as { model: string } | undefined;

  const taskMeta = sqlite
    .prepare('SELECT billing_mode AS billingMode, started_at AS startedAt, updated_at AS updatedAt FROM tasks WHERE id = ?')
    .get(taskId) as { billingMode: string; startedAt: string; updatedAt: string } | undefined;

  if (!taskMeta) return;

  const safeRealCost =
    taskMeta.billingMode === 'API_BILLED' ? Number(agg.realApiCostUsd.toFixed(6)) : 0;
  const safeShadowValue = Number(agg.shadowApiValueUsd.toFixed(6));

  const startedAt =
    agg.minOccurredAt && agg.minOccurredAt < taskMeta.startedAt
      ? agg.minOccurredAt
      : taskMeta.startedAt;
  const updatedAt =
    agg.maxOccurredAt && agg.maxOccurredAt > taskMeta.updatedAt
      ? agg.maxOccurredAt
      : taskMeta.updatedAt;

  sqlite
    .prepare(
      `
      UPDATE tasks SET
        turn_count = ?,
        uncached_input_tokens = ?,
        cached_input_tokens = ?,
        cache_write_tokens = ?,
        output_tokens = ?,
        reasoning_tokens = ?,
        real_api_cost_usd = ?,
        shadow_api_value_usd = ?,
        duration_ms = CASE WHEN ? > 0 THEN ? ELSE duration_ms END,
        primary_model = COALESCE(?, primary_model),
        started_at = ?,
        updated_at = ?
      WHERE id = ?
      `
    )
    .run(
      agg.turnCount,
      agg.uncachedInputTokens ?? 0,
      agg.cachedInputTokens ?? 0,
      agg.cacheWriteTokens ?? 0,
      agg.outputTokens ?? 0,
      agg.reasoningTokens ?? 0,
      safeRealCost,
      safeShadowValue,
      agg.durationMs,
      agg.durationMs,
      topModelRow?.model ?? null,
      startedAt,
      updatedAt,
      taskId
    );
}
