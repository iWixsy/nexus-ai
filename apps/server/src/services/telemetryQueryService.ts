import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatCompactNumber,
  formatPercent,
  formatUsd,
  sumTokens5D,
  type ActivityFeedItem,
  type AgentClass,
  type AgentRelationshipEdge,
  type AgentStatus,
  type AgentSummaryItem,
  type AgentsModuleResponse,
  type AnomalyItem,
  type BillingMode,
  type BreakdownRow,
  type CalendarDayCell,
  type CalendarDayDetailResponse,
  type CalendarMonthResponse,
  type CostManagementResponse,
  type DateRangePreset,
  type GitCommitItem,
  type InsightsModuleResponse,
  type OverviewResponse,
  type ProjectDetailResponse,
  type ProjectSummaryItem,
  type SystemHealthResponse,
  type TaskDetailResponse,
  type TaskListItem,
  type TaskStatus,
  type TaskTurnWaterfallItem,
  type TimeSeriesBucket,
  type TokenAccuracy,
  type TokenAnalyticsResponse,
  type Tokens5DNonNull,
} from '@nexus/shared';
import type { CollectorCoordinator } from '../collectors/collectorCoordinator.js';
import type { CloudAndRuntimeService } from '../collectors/cloudAndRuntimeService.js';
import { loadPricingCatalog, resolveSafeProjectId } from '../collectors/collectorUtils.js';
import { NexusDomainError } from '../collectors/ingestAndAgentService.js';
import type { JournalService } from '../collectors/journalService.js';
import type { NexusDbContext } from '../db/connection.js';
import { compute5DCostUsd, matchPricingRule } from '../db/pricingSeed.js';
import type { ToolCallTrace } from '../db/schema.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import type { WindowsDpapiVault } from '../security/vaultCrypto.js';

function subtractDaysIso(dateStr: string, days: number): string {
  const base = new Date(`${dateStr}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() - days);
  return base.toISOString().slice(0, 10);
}

export function resolveDateRange(
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string
): { preset: DateRangePreset; from: string; to: string; fromIso: string; toIso: string } {
  const today = new Date().toISOString().slice(0, 10);
  let from = today;
  let to = today;

  if (preset === 'today') {
    from = today;
    to = today;
  } else if (preset === '7d') {
    from = subtractDaysIso(today, 6);
    to = today;
  } else if (preset === '30d') {
    from = subtractDaysIso(today, 29);
    to = today;
  } else if (preset === '90d') {
    from = subtractDaysIso(today, 89);
    to = today;
  } else {
    from = customFrom ?? subtractDaysIso(today, 29);
    to = customTo ?? today;
  }

  if (from > to) {
    const tmp = from;
    from = to;
    to = tmp;
  }

  return {
    preset,
    from,
    to,
    fromIso: `${from}T00:00:00.000Z`,
    toIso: `${to}T23:59:59.999Z`,
  };
}

function makeNonNull5D(row?: {
  uncachedInputTokens?: number | null;
  cachedInputTokens?: number | null;
  cacheWriteTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
}): Tokens5DNonNull {
  const uncachedInputTokens = Math.max(0, Math.round(row?.uncachedInputTokens ?? 0));
  const cachedInputTokens = Math.max(0, Math.round(row?.cachedInputTokens ?? 0));
  const cacheWriteTokens = Math.max(0, Math.round(row?.cacheWriteTokens ?? 0));
  const outputTokens = Math.max(0, Math.round(row?.outputTokens ?? 0));
  const reasoningTokens = Math.max(0, Math.round(row?.reasoningTokens ?? 0));
  return {
    uncachedInputTokens,
    cachedInputTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens,
    totalTokens:
      uncachedInputTokens +
      cachedInputTokens +
      cacheWriteTokens +
      outputTokens +
      reasoningTokens,
  };
}

function enumerateDatesInclusive(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${fromDate}T00:00:00.000Z`);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  let guard = 0;
  while (cur <= end && guard < 400) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard += 1;
  }
  return out;
}

export class TelemetryQueryService {
  private readonly startedAtMs = Date.now();

  constructor(
    private readonly dbCtx: NexusDbContext,
    private readonly resolver: WorkspacePathResolver,
    private readonly coordinator: CollectorCoordinator,
    private readonly journalService: JournalService,
    private readonly cloudService: CloudAndRuntimeService,
    private readonly vault: WindowsDpapiVault,
    private readonly serverMeta: { host: string; port: number }
  ) {}

  public getRecentActivities(limit = 40): ActivityFeedItem[] {
    const sqlite = this.dbCtx.sqlite;
    const rows = sqlite
      .prepare(
        `
        SELECT
          ae.id,
          ae.event_type AS eventType,
          ae.platform,
          ae.title,
          ae.subtitle,
          p.slug AS projectSlug,
          p.name AS projectName,
          ae.agent_id AS agentId,
          a.name AS agentName,
          ae.model,
          ae.billing_mode AS billingMode,
          ae.token_accuracy AS tokenAccuracy,
          ae.uncached_input_tokens AS uncachedInputTokens,
          ae.cached_input_tokens AS cachedInputTokens,
          ae.cache_write_tokens AS cacheWriteTokens,
          ae.output_tokens AS outputTokens,
          ae.reasoning_tokens AS reasoningTokens,
          ae.real_api_cost_usd AS realApiCostUsd,
          ae.shadow_api_value_usd AS shadowApiValueUsd,
          ae.duration_ms AS durationMs,
          ae.occurred_at AS occurredAt
        FROM activity_events ae
        LEFT JOIN projects p ON p.id = ae.project_id
        LEFT JOIN agents a ON a.id = ae.agent_id
        ORDER BY ae.occurred_at DESC
        LIMIT ?
        `
      )
      .all(limit) as Array<{
      id: string;
      eventType: ActivityFeedItem['eventType'];
      platform: string;
      title: string;
      subtitle: string;
      projectSlug: string | null;
      projectName: string | null;
      agentId: string | null;
      agentName: string | null;
      model: string | null;
      billingMode: BillingMode;
      tokenAccuracy: TokenAccuracy;
      uncachedInputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
      durationMs: number | null;
      occurredAt: string;
    }>;

    return rows.map((r) => {
      const tokens = {
        uncachedInputTokens: r.uncachedInputTokens,
        cachedInputTokens: r.cachedInputTokens,
        cacheWriteTokens: r.cacheWriteTokens,
        outputTokens: r.outputTokens,
        reasoningTokens: r.reasoningTokens,
      };
      const totalTokens =
        r.tokenAccuracy === 'NOT_APPLICABLE' ? null : sumTokens5D(tokens);

      return {
        id: r.id,
        eventType: r.eventType,
        platform: r.platform,
        title: r.title,
        subtitle: r.subtitle,
        projectSlug: r.projectSlug,
        projectName: r.projectName,
        agentId: r.agentId,
        agentName: r.agentName,
        model: r.model,
        billingMode: r.billingMode,
        tokenAccuracy: r.tokenAccuracy,
        tokens,
        totalTokens,
        realApiCostUsd: Number(r.realApiCostUsd.toFixed(6)),
        shadowApiValueUsd: Number(r.shadowApiValueUsd.toFixed(6)),
        durationMs: r.durationMs,
        occurredAt: r.occurredAt,
      };
    });
  }

  public getOverview(params: {
    range: DateRangePreset;
    from?: string;
    to?: string;
  }): OverviewResponse {
    const sqlite = this.dbCtx.sqlite;
    const rangeInfo = resolveDateRange(params.range, params.from, params.to);
    const todayKey = new Date().toISOString().slice(0, 10);
    const monthPrefix = todayKey.slice(0, 7);

    const todayTokRow = sqlite
      .prepare(
        `
        SELECT COALESCE(SUM(
          COALESCE(uncached_input_tokens, 0) +
          COALESCE(cached_input_tokens, 0) +
          COALESCE(cache_write_tokens, 0) +
          COALESCE(output_tokens, 0) +
          COALESCE(reasoning_tokens, 0)
        ), 0) AS tok
        FROM daily_usage_rollups
        WHERE bucket_date = ?
        `
      )
      .get(todayKey) as { tok: number };

    const monthTokRow = sqlite
      .prepare(
        `
        SELECT COALESCE(SUM(
          COALESCE(uncached_input_tokens, 0) +
          COALESCE(cached_input_tokens, 0) +
          COALESCE(cache_write_tokens, 0) +
          COALESCE(output_tokens, 0) +
          COALESCE(reasoning_tokens, 0)
        ), 0) AS tok
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        `
      )
      .get(`${monthPrefix}-01`, `${monthPrefix}-31`) as { tok: number };

    const rangeRollupRow = sqlite
      .prepare(
        `
        SELECT
          SUM(uncached_input_tokens) AS uncachedInputTokens,
          SUM(cached_input_tokens) AS cachedInputTokens,
          SUM(cache_write_tokens) AS cacheWriteTokens,
          SUM(output_tokens) AS outputTokens,
          SUM(reasoning_tokens) AS reasoningTokens,
          COALESCE(SUM(real_api_cost_usd), 0) AS realApiCostUsd,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowApiValueUsd
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        `
      )
      .get(rangeInfo.from, rangeInfo.to) as {
      uncachedInputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
    };

    const rangeTokens5D = makeNonNull5D(rangeRollupRow);

    // Compute cache savings across models in range
    const pricingCatalog = loadPricingCatalog(sqlite);
    const modelGroupRows = sqlite
      .prepare(
        `
        SELECT
          model,
          SUM(uncached_input_tokens) AS uncachedInputTokens,
          SUM(cached_input_tokens) AS cachedInputTokens,
          SUM(cache_write_tokens) AS cacheWriteTokens,
          SUM(output_tokens) AS outputTokens,
          SUM(reasoning_tokens) AS reasoningTokens
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        GROUP BY model
        `
      )
      .all(rangeInfo.from, rangeInfo.to) as Array<{
      model: string;
      uncachedInputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
    }>;

    let cacheSavedShadowUsd = 0;
    for (const mg of modelGroupRows) {
      const rule = matchPricingRule(pricingCatalog, mg.model, rangeInfo.to);
      const cost = compute5DCostUsd(rule, mg);
      cacheSavedShadowUsd += cost.savedByCacheUsd;
    }

    const taskStats = sqlite
      .prepare(
        `
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0) AS running,
          COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
          COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
        FROM tasks
        WHERE started_at >= ? AND started_at <= ?
        `
      )
      .get(rangeInfo.fromIso, rangeInfo.toIso) as {
      total: number;
      running: number;
      completed: number;
      failed: number;
    };

    const agentStats = sqlite
      .prepare(
        `
        SELECT
          COUNT(*) AS totalAgentsCount,
          COALESCE(SUM(CASE WHEN status IN ('Running', 'Completed') AND last_active_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS activeAgentsCount
        FROM agents
        `
      )
      .get() as { totalAgentsCount: number; activeAgentsCount: number };

    const subFixedRow = sqlite
      .prepare('SELECT COALESCE(SUM(monthly_cost_usd), 0) AS fixedUsd FROM subscriptions WHERE active = 1')
      .get() as { fixedUsd: number };

    const topModelRow = sqlite
      .prepare(
        `
        SELECT
          model,
          platform,
          COALESCE(SUM(
            COALESCE(uncached_input_tokens, 0) +
            COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) +
            COALESCE(output_tokens, 0) +
            COALESCE(reasoning_tokens, 0)
          ), 0) AS totalTokens,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowApiValueUsd,
          COALESCE(SUM(real_api_cost_usd), 0) AS realApiCostUsd
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        GROUP BY model, platform
        ORDER BY totalTokens DESC
        LIMIT 1
        `
      )
      .get(rangeInfo.from, rangeInfo.to) as
      | {
          model: string;
          platform: string;
          totalTokens: number;
          shadowApiValueUsd: number;
          realApiCostUsd: number;
        }
      | undefined;

    const topProjectRow = sqlite
      .prepare(
        `
        SELECT
          p.slug,
          p.name,
          p.color_hex AS colorHex,
          COALESCE(SUM(
            COALESCE(dr.uncached_input_tokens, 0) +
            COALESCE(dr.cached_input_tokens, 0) +
            COALESCE(dr.cache_write_tokens, 0) +
            COALESCE(dr.output_tokens, 0) +
            COALESCE(dr.reasoning_tokens, 0)
          ), 0) AS totalTokens,
          COALESCE(SUM(dr.task_count), 0) AS taskCount
        FROM daily_usage_rollups dr
        INNER JOIN projects p ON p.id = dr.project_id
        WHERE dr.bucket_date >= ? AND dr.bucket_date <= ?
        GROUP BY p.id
        ORDER BY totalTokens DESC
        LIMIT 1
        `
      )
      .get(rangeInfo.from, rangeInfo.to) as
      | {
          slug: string;
          name: string;
          colorHex: string;
          totalTokens: number;
          taskCount: number;
        }
      | undefined;

    const rawSeries = sqlite
      .prepare(
        `
        SELECT
          bucket_date AS bucket,
          COALESCE(SUM(uncached_input_tokens), 0) AS uncachedInputTokens,
          COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
          COALESCE(SUM(cache_write_tokens), 0) AS cacheWriteTokens,
          COALESCE(SUM(output_tokens), 0) AS outputTokens,
          COALESCE(SUM(reasoning_tokens), 0) AS reasoningTokens,
          COALESCE(SUM(CASE WHEN token_accuracy = 'EXACT' THEN
            COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
          ELSE 0 END), 0) AS exactTokens,
          COALESCE(SUM(CASE WHEN token_accuracy = 'ESTIMATED_TOKENIZER' THEN
            COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
          ELSE 0 END), 0) AS estimatedTokens,
          COALESCE(SUM(real_api_cost_usd), 0) AS realApiCostUsd,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowApiValueUsd,
          COALESCE(SUM(task_count), 0) AS taskCount
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        GROUP BY bucket_date
        ORDER BY bucket_date ASC
        `
      )
      .all(rangeInfo.from, rangeInfo.to) as Array<Omit<TimeSeriesBucket, 'totalTokens'>>;

    const seriesMap = new Map<string, Omit<TimeSeriesBucket, 'totalTokens'>>();
    for (const s of rawSeries) {
      seriesMap.set(s.bucket, s);
    }

    const dailySeries: TimeSeriesBucket[] = enumerateDatesInclusive(
      rangeInfo.from,
      rangeInfo.to
    ).map((d) => {
      const existing = seriesMap.get(d);
      if (!existing) {
        return {
          bucket: d,
          uncachedInputTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          exactTokens: 0,
          estimatedTokens: 0,
          realApiCostUsd: 0,
          shadowApiValueUsd: 0,
          taskCount: 0,
        };
      }
      const totalTokens =
        existing.uncachedInputTokens +
        existing.cachedInputTokens +
        existing.cacheWriteTokens +
        existing.outputTokens +
        existing.reasoningTokens;
      return {
        ...existing,
        totalTokens,
        realApiCostUsd: Number(existing.realApiCostUsd.toFixed(6)),
        shadowApiValueUsd: Number(existing.shadowApiValueUsd.toFixed(6)),
      };
    });

    return {
      range: {
        preset: rangeInfo.preset,
        from: rangeInfo.from,
        to: rangeInfo.to,
      },
      todayTokens: todayTokRow.tok,
      monthTokens: monthTokRow.tok,
      rangeTokens5D,
      tasks: taskStats,
      activeAgentsCount: agentStats.activeAgentsCount,
      totalAgentsCount: agentStats.totalAgentsCount,
      costs: {
        realApiCostUsd: Number(rangeRollupRow.realApiCostUsd.toFixed(4)),
        subscriptionFixedMonthlyUsd: Number(subFixedRow.fixedUsd.toFixed(2)),
        shadowApiValueUsd: Number(rangeRollupRow.shadowApiValueUsd.toFixed(4)),
        cacheSavedShadowUsd: Number(cacheSavedShadowUsd.toFixed(4)),
      },
      topModel: topModelRow && topModelRow.totalTokens > 0
        ? {
            model: topModelRow.model,
            platform: topModelRow.platform,
            totalTokens: topModelRow.totalTokens,
            shadowApiValueUsd: Number(topModelRow.shadowApiValueUsd.toFixed(4)),
            realApiCostUsd: Number(topModelRow.realApiCostUsd.toFixed(4)),
          }
        : null,
      topProject: topProjectRow && topProjectRow.totalTokens > 0 ? topProjectRow : null,
      dailySeries,
      recentActivities: this.getRecentActivities(18),
    };
  }

  public getTokenAnalytics(params: {
    range: DateRangePreset;
    from?: string;
    to?: string;
    granularity: 'hour' | 'day' | 'week' | 'month';
    platform?: string;
    model?: string;
    projectSlug?: string;
    agentId?: string;
    accuracy: 'ALL' | TokenAccuracy;
  }): TokenAnalyticsResponse {
    const sqlite = this.dbCtx.sqlite;
    const rangeInfo = resolveDateRange(params.range, params.from, params.to);
    const pricingCatalog = loadPricingCatalog(sqlite);

    const conditions: string[] = ['tt.occurred_at >= ?', 'tt.occurred_at <= ?'];
    const args: Array<string | number> = [rangeInfo.fromIso, rangeInfo.toIso];

    if (params.platform) {
      conditions.push('tt.platform = ?');
      args.push(params.platform);
    }
    if (params.model) {
      conditions.push('tt.model = ?');
      args.push(params.model);
    }
    if (params.projectSlug) {
      conditions.push('p.slug = ?');
      args.push(params.projectSlug);
    }
    if (params.agentId) {
      conditions.push('tt.agent_id = ?');
      args.push(params.agentId);
    }
    if (params.accuracy !== 'ALL') {
      conditions.push('tt.token_accuracy = ?');
      args.push(params.accuracy);
    }

    const whereSql = conditions.join(' AND ');

    let bucketExpr = 'substr(tt.occurred_at, 1, 10)';
    if (params.granularity === 'hour') {
      bucketExpr = "substr(tt.occurred_at, 1, 13) || ':00'";
    } else if (params.granularity === 'week') {
      bucketExpr = "strftime('%Y-W%W', tt.occurred_at)";
    } else if (params.granularity === 'month') {
      bucketExpr = 'substr(tt.occurred_at, 1, 7)';
    }

    const seriesRows = sqlite
      .prepare(
        `
        SELECT
          ${bucketExpr} AS bucket,
          COALESCE(SUM(tt.uncached_input_tokens), 0) AS uncachedInputTokens,
          COALESCE(SUM(tt.cached_input_tokens), 0) AS cachedInputTokens,
          COALESCE(SUM(tt.cache_write_tokens), 0) AS cacheWriteTokens,
          COALESCE(SUM(tt.output_tokens), 0) AS outputTokens,
          COALESCE(SUM(tt.reasoning_tokens), 0) AS reasoningTokens,
          COALESCE(SUM(CASE WHEN tt.token_accuracy = 'EXACT' THEN
            COALESCE(tt.uncached_input_tokens, 0) + COALESCE(tt.cached_input_tokens, 0) +
            COALESCE(tt.cache_write_tokens, 0) + COALESCE(tt.output_tokens, 0) + COALESCE(tt.reasoning_tokens, 0)
          ELSE 0 END), 0) AS exactTokens,
          COALESCE(SUM(CASE WHEN tt.token_accuracy = 'ESTIMATED_TOKENIZER' THEN
            COALESCE(tt.uncached_input_tokens, 0) + COALESCE(tt.cached_input_tokens, 0) +
            COALESCE(tt.cache_write_tokens, 0) + COALESCE(tt.output_tokens, 0) + COALESCE(tt.reasoning_tokens, 0)
          ELSE 0 END), 0) AS estimatedTokens,
          COALESCE(SUM(tt.real_api_cost_usd), 0) AS realApiCostUsd,
          COALESCE(SUM(tt.shadow_api_value_usd), 0) AS shadowApiValueUsd,
          COUNT(DISTINCT tt.task_id) AS taskCount
        FROM task_turns tt
        LEFT JOIN projects p ON p.id = tt.project_id
        WHERE ${whereSql}
        GROUP BY bucket
        ORDER BY bucket ASC
        `
      )
      .all(...args) as Array<Omit<TimeSeriesBucket, 'totalTokens'>>;

    const series: TimeSeriesBucket[] = seriesRows.map((s) => ({
      ...s,
      totalTokens:
        s.uncachedInputTokens +
        s.cachedInputTokens +
        s.cacheWriteTokens +
        s.outputTokens +
        s.reasoningTokens,
      realApiCostUsd: Number(s.realApiCostUsd.toFixed(6)),
      shadowApiValueUsd: Number(s.shadowApiValueUsd.toFixed(6)),
    }));

    const buildBreakdown = (
      keyExpr: string,
      labelExpr: string,
      secondaryExpr: string
    ): BreakdownRow[] => {
      const rows = sqlite
        .prepare(
          `
          SELECT
            ${keyExpr} AS key,
            ${labelExpr} AS label,
            ${secondaryExpr} AS secondaryLabel,
            COALESCE(SUM(tt.uncached_input_tokens), 0) AS uncachedInputTokens,
            COALESCE(SUM(tt.cached_input_tokens), 0) AS cachedInputTokens,
            COALESCE(SUM(tt.cache_write_tokens), 0) AS cacheWriteTokens,
            COALESCE(SUM(tt.output_tokens), 0) AS outputTokens,
            COALESCE(SUM(tt.reasoning_tokens), 0) AS reasoningTokens,
            COALESCE(SUM(CASE WHEN tt.token_accuracy = 'EXACT' THEN
              COALESCE(tt.uncached_input_tokens, 0) + COALESCE(tt.cached_input_tokens, 0) +
              COALESCE(tt.cache_write_tokens, 0) + COALESCE(tt.output_tokens, 0) + COALESCE(tt.reasoning_tokens, 0)
            ELSE 0 END), 0) AS exactTokens,
            COALESCE(SUM(CASE WHEN tt.token_accuracy = 'ESTIMATED_TOKENIZER' THEN
              COALESCE(tt.uncached_input_tokens, 0) + COALESCE(tt.cached_input_tokens, 0) +
              COALESCE(tt.cache_write_tokens, 0) + COALESCE(tt.output_tokens, 0) + COALESCE(tt.reasoning_tokens, 0)
            ELSE 0 END), 0) AS estimatedTokens,
            COALESCE(SUM(tt.real_api_cost_usd), 0) AS realApiCostUsd,
            COALESCE(SUM(tt.shadow_api_value_usd), 0) AS shadowApiValueUsd,
            COUNT(DISTINCT tt.task_id) AS count
          FROM task_turns tt
          LEFT JOIN projects p ON p.id = tt.project_id
          LEFT JOIN agents a ON a.id = tt.agent_id
          WHERE ${whereSql}
          GROUP BY key
          ORDER BY (
            COALESCE(SUM(tt.uncached_input_tokens), 0) +
            COALESCE(SUM(tt.cached_input_tokens), 0) +
            COALESCE(SUM(tt.cache_write_tokens), 0) +
            COALESCE(SUM(tt.output_tokens), 0) +
            COALESCE(SUM(tt.reasoning_tokens), 0)
          ) DESC
          `
        )
        .all(...args) as Array<{
        key: string;
        label: string;
        secondaryLabel: string | null;
        uncachedInputTokens: number;
        cachedInputTokens: number;
        cacheWriteTokens: number;
        outputTokens: number;
        reasoningTokens: number;
        exactTokens: number;
        estimatedTokens: number;
        realApiCostUsd: number;
        shadowApiValueUsd: number;
        count: number;
      }>;

      return rows.map((r) => {
        const tokens = makeNonNull5D(r);
        const inDenom =
          tokens.uncachedInputTokens + tokens.cachedInputTokens + tokens.cacheWriteTokens;
        const cacheHitRatio =
          inDenom > 0 ? Number((tokens.cachedInputTokens / inDenom).toFixed(4)) : 0;
        return {
          key: r.key,
          label: r.label,
          secondaryLabel: r.secondaryLabel ?? undefined,
          tokens,
          exactTokens: r.exactTokens,
          estimatedTokens: r.estimatedTokens,
          realApiCostUsd: Number(r.realApiCostUsd.toFixed(4)),
          shadowApiValueUsd: Number(r.shadowApiValueUsd.toFixed(4)),
          count: r.count,
          cacheHitRatio,
        };
      });
    };

    const byModel = buildBreakdown('tt.model', 'tt.model', 'MAX(tt.platform)');
    const byPlatform = buildBreakdown('tt.platform', 'tt.platform', 'MAX(tt.billing_mode)');
    const byProject = buildBreakdown(
      "COALESCE(p.slug, 'unassigned')",
      "COALESCE(p.name, 'Atanmamış / Genel')",
      'MAX(p.color_hex)'
    );
    const byAgent = buildBreakdown(
      "COALESCE(a.id, 'unassigned')",
      "COALESCE(a.name, 'Bilinmeyen Ajan')",
      'MAX(a.role_title)'
    );

    const totals = makeNonNull5D({
      uncachedInputTokens: series.reduce((s, b) => s + b.uncachedInputTokens, 0),
      cachedInputTokens: series.reduce((s, b) => s + b.cachedInputTokens, 0),
      cacheWriteTokens: series.reduce((s, b) => s + b.cacheWriteTokens, 0),
      outputTokens: series.reduce((s, b) => s + b.outputTokens, 0),
      reasoningTokens: series.reduce((s, b) => s + b.reasoningTokens, 0),
    });

    const exactTokens = series.reduce((s, b) => s + b.exactTokens, 0);
    const estimatedTokens = series.reduce((s, b) => s + b.estimatedTokens, 0);
    const exactRatio =
      totals.totalTokens > 0 ? Number((exactTokens / totals.totalTokens).toFixed(4)) : 1;

    let unoptimizedShadowUsd = 0;
    let actualShadowUsd = 0;
    const cacheByModel = byModel.map((m) => {
      const rule = matchPricingRule(pricingCatalog, m.key, rangeInfo.to);
      const c = compute5DCostUsd(rule, m.tokens);
      unoptimizedShadowUsd += c.unoptimizedUsd;
      actualShadowUsd += c.actualUsd;
      return {
        model: m.key,
        cachedTokens: m.tokens.cachedInputTokens,
        hitRatio: m.cacheHitRatio,
        savedUsd: Number(c.savedByCacheUsd.toFixed(4)),
      };
    });

    const inputTotal =
      totals.cachedInputTokens + totals.uncachedInputTokens + totals.cacheWriteTokens;
    const cacheHitRatio =
      inputTotal > 0 ? Number((totals.cachedInputTokens / inputTotal).toFixed(4)) : 0;

    const topTasksRows = sqlite
      .prepare(
        `
        SELECT
          t.id,
          t.title,
          p.name AS projectName,
          t.primary_model AS model,
          t.token_accuracy AS tokenAccuracy,
          (COALESCE(t.uncached_input_tokens, 0) + COALESCE(t.cached_input_tokens, 0) +
           COALESCE(t.cache_write_tokens, 0) + COALESCE(t.output_tokens, 0) + COALESCE(t.reasoning_tokens, 0)) AS totalTokens,
          t.shadow_api_value_usd AS shadowApiValueUsd,
          t.real_api_cost_usd AS realApiCostUsd,
          t.started_at AS startedAt
        FROM tasks t
        LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.started_at >= ? AND t.started_at <= ?
          AND t.token_accuracy != 'NOT_APPLICABLE'
        ORDER BY totalTokens DESC
        LIMIT 12
        `
      )
      .all(rangeInfo.fromIso, rangeInfo.toIso) as TokenAnalyticsResponse['topTasks'];

    return {
      granularity: params.granularity,
      totals,
      accuracySplit: {
        exactTokens,
        estimatedTokens,
        exactRatio,
      },
      cacheAnalyzer: {
        cachedInputTokens: totals.cachedInputTokens,
        uncachedInputTokens: totals.uncachedInputTokens,
        cacheWriteTokens: totals.cacheWriteTokens,
        cacheHitRatio,
        unoptimizedShadowUsd: Number(unoptimizedShadowUsd.toFixed(4)),
        actualShadowUsd: Number(actualShadowUsd.toFixed(4)),
        netSavedUsd: Number(Math.max(0, unoptimizedShadowUsd - actualShadowUsd).toFixed(4)),
        byModel: cacheByModel,
      },
      series,
      byModel,
      byPlatform,
      byProject,
      byAgent,
      topTasks: topTasksRows,
    };
  }

  public getCalendarMonth(monthParam?: string): CalendarMonthResponse {
    const sqlite = this.dbCtx.sqlite;
    const month =
      monthParam && /^\d{4}-\d{2}$/.test(monthParam)
        ? monthParam
        : new Date().toISOString().slice(0, 7);

    const [yearStr, monStr] = month.split('-');
    const year = Number(yearStr);
    const mon = Number(monStr);
    const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();

    const firstDay = `${month}-01`;
    const lastDay = `${month}-${String(daysInMonth).padStart(2, '0')}`;

    const rollupRows = sqlite
      .prepare(
        `
        SELECT
          bucket_date AS date,
          COALESCE(SUM(
            COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
          ), 0) AS totalTokens,
          COALESCE(SUM(CASE WHEN token_accuracy = 'EXACT' THEN
            COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
          ELSE 0 END), 0) AS exactTokens,
          COALESCE(SUM(CASE WHEN token_accuracy = 'ESTIMATED_TOKENIZER' THEN
            COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
          ELSE 0 END), 0) AS estimatedTokens,
          COALESCE(SUM(task_count), 0) AS taskCount,
          COALESCE(SUM(real_api_cost_usd), 0) AS realApiCostUsd,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowApiValueUsd
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        GROUP BY bucket_date
        `
      )
      .all(firstDay, lastDay) as Array<{
      date: string;
      totalTokens: number;
      exactTokens: number;
      estimatedTokens: number;
      taskCount: number;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
    }>;

    const failedByDay = new Map<string, number>();
    const failedRows = sqlite
      .prepare(
        `
        SELECT substr(started_at, 1, 10) AS d, COUNT(*) AS cnt
        FROM tasks
        WHERE started_at >= ? AND started_at <= ? AND status = 'failed'
        GROUP BY d
        `
      )
      .all(`${firstDay}T00:00:00.000Z`, `${lastDay}T23:59:59.999Z`) as Array<{
      d: string;
      cnt: number;
    }>;
    for (const r of failedRows) failedByDay.set(r.d, r.cnt);

    const commitsByDay = new Map<string, number>();
    const commitRows = sqlite
      .prepare(
        `
        SELECT substr(committed_at, 1, 10) AS d, COUNT(*) AS cnt
        FROM git_commits
        WHERE committed_at >= ? AND committed_at <= ?
        GROUP BY d
        `
      )
      .all(`${firstDay}T00:00:00.000Z`, `${lastDay}T23:59:59.999Z`) as Array<{
      d: string;
      cnt: number;
    }>;
    for (const r of commitRows) commitsByDay.set(r.d, r.cnt);

    const topModelStmt = sqlite.prepare(
      `
      SELECT model FROM daily_usage_rollups
      WHERE bucket_date = ?
      GROUP BY model
      ORDER BY SUM(
        COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
        COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
      ) DESC
      LIMIT 1
      `
    );

    const topProjStmt = sqlite.prepare(
      `
      SELECT p.name AS projectName
      FROM daily_usage_rollups dr
      INNER JOIN projects p ON p.id = dr.project_id
      WHERE dr.bucket_date = ?
      GROUP BY p.id
      ORDER BY SUM(
        COALESCE(dr.uncached_input_tokens, 0) + COALESCE(dr.cached_input_tokens, 0) +
        COALESCE(dr.cache_write_tokens, 0) + COALESCE(dr.output_tokens, 0) + COALESCE(dr.reasoning_tokens, 0)
      ) DESC
      LIMIT 1
      `
    );

    const rollupByDay = new Map(rollupRows.map((r) => [r.date, r]));
    const maxTokens = Math.max(0, ...rollupRows.map((r) => r.totalTokens));

    let totalMonthTokens = 0;
    let activeDays = 0;
    let peakDay: { date: string; totalTokens: number } | null = null;
    const days: CalendarDayCell[] = [];

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dateStr = `${month}-${String(dayNum).padStart(2, '0')}`;
      const r = rollupByDay.get(dateStr);
      const totalTokens = r?.totalTokens ?? 0;
      const commitCount = commitsByDay.get(dateStr) ?? 0;

      totalMonthTokens += totalTokens;
      if (totalTokens > 0 || commitCount > 0) {
        activeDays += 1;
      }
      if (totalTokens > 0 && (!peakDay || totalTokens > peakDay.totalTokens)) {
        peakDay = { date: dateStr, totalTokens };
      }

      let intensityLevel: 0 | 1 | 2 | 3 | 4 = 0;
      if (totalTokens > 0 && maxTokens > 0) {
        const ratio = totalTokens / maxTokens;
        if (ratio >= 0.75) intensityLevel = 4;
        else if (ratio >= 0.45) intensityLevel = 3;
        else if (ratio >= 0.2) intensityLevel = 2;
        else intensityLevel = 1;
      } else if (commitCount > 0) {
        intensityLevel = 1;
      }

      const topModel =
        totalTokens > 0
          ? ((topModelStmt.get(dateStr) as { model: string } | undefined)?.model ?? null)
          : null;
      const topProjectName =
        totalTokens > 0
          ? ((topProjStmt.get(dateStr) as { projectName: string } | undefined)?.projectName ?? null)
          : null;

      days.push({
        date: dateStr,
        totalTokens,
        exactTokens: r?.exactTokens ?? 0,
        estimatedTokens: r?.estimatedTokens ?? 0,
        taskCount: r?.taskCount ?? 0,
        failedCount: failedByDay.get(dateStr) ?? 0,
        commitCount,
        realApiCostUsd: Number((r?.realApiCostUsd ?? 0).toFixed(4)),
        shadowApiValueUsd: Number((r?.shadowApiValueUsd ?? 0).toFixed(4)),
        topModel,
        topProjectName,
        intensityLevel,
      });
    }

    return {
      month,
      totalMonthTokens,
      activeDays,
      peakDay,
      days,
    };
  }

  public getCalendarDayDetail(date: string): CalendarDayDetailResponse {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new NexusDomainError(400, 'INVALID_DATE', 'Geçersiz tarih formatı (YYYY-MM-DD bekleniyor).');
    }

    const sqlite = this.dbCtx.sqlite;
    const fromIso = `${date}T00:00:00.000Z`;
    const toIso = `${date}T23:59:59.999Z`;

    const analytics = this.getTokenAnalytics({
      range: 'custom',
      from: date,
      to: date,
      granularity: 'hour',
      accuracy: 'ALL',
    });

    const tasks = this.listTasks({ fromIso, toIso, limit: 100 });
    const commits = this.listCommitsForWindow(fromIso, toIso);

    const errorRows = sqlite
      .prepare(
        `
        SELECT
          id,
          occurred_at AS occurredAt,
          platform AS source,
          subtitle AS message
        FROM activity_events
        WHERE occurred_at >= ? AND occurred_at <= ?
          AND event_type = 'task_status'
          AND title LIKE 'Hata%'
        ORDER BY occurred_at DESC
        LIMIT 25
        `
      )
      .all(fromIso, toIso) as CalendarDayDetailResponse['errors'];

    const journalRow = sqlite
      .prepare('SELECT auto_summary_markdown AS md, user_notes AS notes FROM daily_journals WHERE date = ?')
      .get(date) as { md: string; notes: string } | undefined;

    const totalDurationMs = tasks.reduce((s, t) => s + t.durationMs, 0);
    const failedTaskCount = tasks.filter((t) => t.status === 'failed').length;
    const realApiCostUsd = analytics.byModel.reduce((s, m) => s + m.realApiCostUsd, 0);
    const shadowApiValueUsd = analytics.byModel.reduce((s, m) => s + m.shadowApiValueUsd, 0);

    const journalSummary = journalRow
      ? journalRow.notes
        ? `${journalRow.md}\n\n**Kişisel Notlar:**\n${journalRow.notes}`
        : journalRow.md
      : `${date} tarihinde kayıtlı otomatik günlük özeti bulunmuyor.`;

    return {
      date,
      summary: {
        totalTokens: analytics.totals.totalTokens,
        tokens5D: analytics.totals,
        taskCount: tasks.length,
        failedTaskCount,
        commitCount: commits.length,
        totalDurationMs,
        realApiCostUsd: Number(realApiCostUsd.toFixed(4)),
        shadowApiValueUsd: Number(shadowApiValueUsd.toFixed(4)),
      },
      models: analytics.byModel,
      projects: analytics.byProject,
      tasks,
      errors: errorRows,
      commits,
      journalSummary,
    };
  }

  public getAgentsModule(): AgentsModuleResponse {
    const sqlite = this.dbCtx.sqlite;
    const rows = sqlite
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
          COALESCE(SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END), 0) AS failedCount
        FROM agents a
        LEFT JOIN tasks t ON t.agent_id = a.id
        GROUP BY a.id
        ORDER BY totalTokens DESC, a.name ASC
        `
      )
      .all() as Array<{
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
      failedCount: number;
    }>;

    const agents: AgentSummaryItem[] = rows.map((r) => {
      let recentErrors: Array<{ occurredAt: string; message: string }> = [];
      try {
        recentErrors = JSON.parse(r.recentErrorsJson || '[]') as Array<{
          occurredAt: string;
          message: string;
        }>;
      } catch {
        recentErrors = [];
      }
      const successRate =
        r.taskCount > 0
          ? Number(((r.taskCount - r.failedCount) / r.taskCount).toFixed(4))
          : 1;

      return {
        id: r.id,
        name: r.name,
        roleTitle: r.roleTitle,
        agentClass: r.agentClass,
        status: r.status,
        platform: r.platform,
        defaultModel: r.defaultModel,
        currentTaskTitle: r.currentTaskTitle,
        lastActiveAt: r.lastActiveAt,
        totalTokens: r.totalTokens,
        taskCount: r.taskCount,
        successRate,
        failedCount: r.failedCount,
        workingDirectory: r.workingDirectory,
        healthcheckUrl: r.healthcheckUrl,
        managedPid: r.managedPid,
        recentErrors,
      };
    });

    const edgeRows = sqlite
      .prepare(
        `
        SELECT
          ah.parent_agent_id AS parentAgentId,
          pa.name AS parentAgentName,
          ah.child_agent_id AS childAgentId,
          ca.name AS childAgentName,
          COUNT(*) AS handoffCount,
          COALESCE(SUM(
            COALESCE(ct.uncached_input_tokens, 0) +
            COALESCE(ct.cached_input_tokens, 0) +
            COALESCE(ct.cache_write_tokens, 0) +
            COALESCE(ct.output_tokens, 0) +
            COALESCE(ct.reasoning_tokens, 0)
          ), 0) AS totalTokens,
          MAX(ah.occurred_at) AS lastHandoffAt
        FROM agent_handoffs ah
        INNER JOIN agents pa ON pa.id = ah.parent_agent_id
        INNER JOIN agents ca ON ca.id = ah.child_agent_id
        LEFT JOIN tasks ct ON ct.id = ah.child_task_id
        GROUP BY ah.parent_agent_id, ah.child_agent_id
        ORDER BY handoffCount DESC, lastHandoffAt DESC
        `
      )
      .all() as Array<{
      parentAgentId: string;
      parentAgentName: string;
      childAgentId: string;
      childAgentName: string;
      handoffCount: number;
      totalTokens: number;
      lastHandoffAt: string;
    }>;

    const latestRoleStmt = sqlite.prepare(
      `
      SELECT role, model
      FROM agent_handoffs
      WHERE parent_agent_id = ? AND child_agent_id = ?
      ORDER BY occurred_at DESC
      LIMIT 1
      `
    );

    const handoffEdges: AgentRelationshipEdge[] = edgeRows.map((e) => {
      const latest = latestRoleStmt.get(e.parentAgentId, e.childAgentId) as
        | { role: string; model: string }
        | undefined;
      return {
        id: `${e.parentAgentId}->${e.childAgentId}`,
        parentAgentId: e.parentAgentId,
        parentAgentName: e.parentAgentName,
        childAgentId: e.childAgentId,
        childAgentName: e.childAgentName,
        handoffCount: e.handoffCount,
        totalTokens: e.totalTokens,
        lastRole: latest?.role ?? 'Specialist Subagent',
        lastModel: latest?.model ?? 'inherit',
        lastHandoffAt: e.lastHandoffAt,
      };
    });

    return { agents, handoffEdges };
  }

  public listProjects(): ProjectSummaryItem[] {
    const sqlite = this.dbCtx.sqlite;
    const rows = sqlite
      .prepare(
        `
        SELECT
          p.id,
          p.slug,
          p.name,
          p.description,
          p.color_hex AS colorHex,
          p.path_matchers_json AS pathMatchersJson,
          p.git_repo_path AS gitRepoPath,
          COALESCE(SUM(t.uncached_input_tokens), 0) AS uncachedInputTokens,
          COALESCE(SUM(t.cached_input_tokens), 0) AS cachedInputTokens,
          COALESCE(SUM(t.cache_write_tokens), 0) AS cacheWriteTokens,
          COALESCE(SUM(t.output_tokens), 0) AS outputTokens,
          COALESCE(SUM(t.reasoning_tokens), 0) AS reasoningTokens,
          COALESCE(SUM(t.real_api_cost_usd), 0) AS realApiCostUsd,
          COALESCE(SUM(t.shadow_api_value_usd), 0) AS shadowApiValueUsd,
          COUNT(t.id) AS taskCount,
          COALESCE(SUM(t.duration_ms), 0) AS totalDurationMs,
          MAX(t.updated_at) AS lastTaskAt
        FROM projects p
        LEFT JOIN tasks t ON t.project_id = p.id
        GROUP BY p.id
        ORDER BY p.priority ASC, p.name ASC
        `
      )
      .all() as Array<{
      id: string;
      slug: string;
      name: string;
      description: string;
      colorHex: string;
      pathMatchersJson: string;
      gitRepoPath: string | null;
      uncachedInputTokens: number;
      cachedInputTokens: number;
      cacheWriteTokens: number;
      outputTokens: number;
      reasoningTokens: number;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
      taskCount: number;
      totalDurationMs: number;
      lastTaskAt: string | null;
    }>;

    const commitMetaStmt = sqlite.prepare(
      'SELECT COUNT(*) AS cnt, MAX(committed_at) AS lastCommitAt FROM git_commits WHERE project_id = ?'
    );
    const topModelStmt = sqlite.prepare(
      `
      SELECT primary_model AS model
      FROM tasks
      WHERE project_id = ?
      GROUP BY primary_model
      ORDER BY SUM(
        COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
        COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
      ) DESC
      LIMIT 1
      `
    );

    return rows.map((r) => {
      const commitMeta = commitMetaStmt.get(r.id) as {
        cnt: number;
        lastCommitAt: string | null;
      };
      const topModel =
        (topModelStmt.get(r.id) as { model: string } | undefined)?.model ?? null;

      let lastActiveAt = r.lastTaskAt;
      if (commitMeta.lastCommitAt && (!lastActiveAt || commitMeta.lastCommitAt > lastActiveAt)) {
        lastActiveAt = commitMeta.lastCommitAt;
      }

      let pathMatchers: string[] = [];
      try {
        pathMatchers = JSON.parse(r.pathMatchersJson || '[]') as string[];
      } catch {
        pathMatchers = [];
      }

      return {
        id: r.id,
        slug: r.slug,
        name: r.name,
        description: r.description,
        colorHex: r.colorHex,
        pathMatchers,
        gitRepoPath: r.gitRepoPath,
        tokens5D: makeNonNull5D(r),
        realApiCostUsd: Number(r.realApiCostUsd.toFixed(4)),
        shadowApiValueUsd: Number(r.shadowApiValueUsd.toFixed(4)),
        taskCount: r.taskCount,
        commitCount: commitMeta.cnt,
        totalDurationMs: r.totalDurationMs,
        topModel,
        lastActiveAt,
      };
    });
  }

  public createProject(input: {
    slug: string;
    name: string;
    description: string;
    colorHex: string;
    pathMatchers: string[];
    gitRepoPath: string | null;
  }): ProjectSummaryItem {
    const sqlite = this.dbCtx.sqlite;
    const existing = sqlite
      .prepare('SELECT id FROM projects WHERE slug = ?')
      .get(input.slug) as { id: string } | undefined;
    if (existing) {
      throw new NexusDomainError(409, 'PROJECT_SLUG_EXISTS', `'${input.slug}' kısa adlı proje zaten mevcut.`);
    }

    let safeGitRepoPath: string | null = null;
    if (input.gitRepoPath && input.gitRepoPath.trim()) {
      const trimmedRepo = input.gitRepoPath.trim();
      if (trimmedRepo.startsWith('\\\\') || trimmedRepo.startsWith('//')) {
        throw new NexusDomainError(400, 'INVALID_GIT_REPO_PATH', 'UNC ağ paylaşımları Git deposu olarak eklenemez.');
      }
      const lowerRepo = path.resolve(trimmedRepo).toLowerCase();
      const isRestrictedPosix =
        lowerRepo === '/' ||
        ['/etc', '/usr', '/bin', '/sbin', '/system', '/library', '/var', '/proc', '/sys'].some(
          (prefix) => lowerRepo === prefix || lowerRepo.startsWith(`${prefix}/`)
        );
      if (
        lowerRepo === 'c:\\' ||
        lowerRepo.startsWith('c:\\windows') ||
        lowerRepo.startsWith('c:\\program files') ||
        isRestrictedPosix
      ) {
        throw new NexusDomainError(400, 'RESTRICTED_GIT_REPO_PATH', 'System directories cannot be registered as a Git repository.');
      }
      safeGitRepoPath = path.resolve(trimmedRepo);
    }

    const id = `proj-${input.slug}`;
    const now = new Date().toISOString();
    sqlite
      .prepare(
        `
        INSERT INTO projects (
          id, slug, name, description, color_hex, path_matchers_json, git_repo_path, priority, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 60, ?, ?)
        `
      )
      .run(
        id,
        input.slug,
        input.name.trim(),
        input.description.trim(),
        input.colorHex,
        JSON.stringify(input.pathMatchers),
        safeGitRepoPath,
        now,
        now
      );

    this.resolver.reload();

    // Retroactively match unassigned tasks if their title/summary/sourceFile match new rules
    const unassignedTasks = sqlite
      .prepare("SELECT id, title, summary, source_file AS sourceFile FROM tasks WHERE project_id IS NULL")
      .all() as Array<{ id: string; title: string; summary: string; sourceFile: string | null }>;

    const assignTx = sqlite.transaction(() => {
      for (const t of unassignedTasks) {
        const matchedId = resolveSafeProjectId(this.resolver, [t.title, t.summary, t.sourceFile]);
        if (matchedId === id) {
          sqlite.prepare('UPDATE tasks SET project_id = ? WHERE id = ?').run(id, t.id);
          sqlite.prepare('UPDATE task_turns SET project_id = ? WHERE task_id = ?').run(id, t.id);
        }
      }
    });
    assignTx();

    if (input.gitRepoPath) {
      this.coordinator.git.sync();
    }
    this.dbCtx.rebuildRollupsAndAnomalies();

    const created = this.listProjects().find((p) => p.slug === input.slug);
    if (!created) {
      throw new NexusDomainError(500, 'PROJECT_CREATE_FAILED', 'Proje oluşturulamadı.');
    }
    return created;
  }

  public getProjectDetail(slug: string): ProjectDetailResponse {
    const project = this.listProjects().find((p) => p.slug === slug);
    if (!project) {
      throw new NexusDomainError(404, 'PROJECT_NOT_FOUND', `Proje bulunamadı: ${slug}`);
    }

    const analytics = this.getTokenAnalytics({
      range: '90d',
      granularity: 'day',
      projectSlug: slug,
      accuracy: 'ALL',
    });

    const tasks = this.listTasks({ projectSlug: slug, limit: 80 });
    const commits = this.listCommitsForProject(project.id, 80);

    return {
      project,
      dailySeries: analytics.series,
      models: analytics.byModel,
      agents: analytics.byAgent,
      tasks,
      commits,
    };
  }

  public listTasks(filters: {
    q?: string;
    platform?: string;
    projectSlug?: string;
    agentId?: string;
    status?: string;
    accuracy?: string;
    onlyAnomalies?: boolean;
    fromIso?: string;
    toIso?: string;
    limit?: number;
  }): TaskListItem[] {
    const sqlite = this.dbCtx.sqlite;
    const conditions: string[] = ['1=1'];
    const args: Array<string | number> = [];

    if (filters.q && filters.q.trim()) {
      const likePat = `%${filters.q.trim()}%`;
      conditions.push('(t.title LIKE ? OR t.summary LIKE ? OR t.primary_model LIKE ?)');
      args.push(likePat, likePat, likePat);
    }
    if (filters.platform) {
      conditions.push('t.platform = ?');
      args.push(filters.platform);
    }
    if (filters.projectSlug) {
      conditions.push('p.slug = ?');
      args.push(filters.projectSlug);
    }
    if (filters.agentId) {
      conditions.push('t.agent_id = ?');
      args.push(filters.agentId);
    }
    if (filters.status) {
      conditions.push('t.status = ?');
      args.push(filters.status);
    }
    if (filters.accuracy && filters.accuracy !== 'ALL') {
      conditions.push('t.token_accuracy = ?');
      args.push(filters.accuracy);
    }
    if (filters.onlyAnomalies) {
      conditions.push('t.is_anomaly = 1');
    }
    if (filters.fromIso) {
      conditions.push('(t.started_at >= ? OR t.updated_at >= ?)');
      args.push(filters.fromIso, filters.fromIso);
    }
    if (filters.toIso) {
      conditions.push('t.started_at <= ?');
      args.push(filters.toIso);
    }

    const limit = Math.min(300, Math.max(1, filters.limit ?? 100));
    args.push(limit);

    const rows = sqlite
      .prepare(
        `
        SELECT
          t.id,
          t.external_id AS externalId,
          t.title,
          t.platform,
          t.status,
          p.slug AS projectSlug,
          p.name AS projectName,
          p.color_hex AS projectColorHex,
          t.agent_id AS agentId,
          a.name AS agentName,
          t.primary_model AS primaryModel,
          t.billing_mode AS billingMode,
          t.token_accuracy AS tokenAccuracy,
          t.uncached_input_tokens AS uncachedInputTokens,
          t.cached_input_tokens AS cachedInputTokens,
          t.cache_write_tokens AS cacheWriteTokens,
          t.output_tokens AS outputTokens,
          t.reasoning_tokens AS reasoningTokens,
          t.turn_count AS turnCount,
          t.real_api_cost_usd AS realApiCostUsd,
          t.shadow_api_value_usd AS shadowApiValueUsd,
          t.duration_ms AS durationMs,
          t.anomaly_score AS anomalyScore,
          t.is_anomaly AS isAnomaly,
          t.started_at AS startedAt,
          t.updated_at AS updatedAt
        FROM tasks t
        LEFT JOIN projects p ON p.id = t.project_id
        LEFT JOIN agents a ON a.id = t.agent_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY t.updated_at DESC
        LIMIT ?
        `
      )
      .all(...args) as Array<{
      id: string;
      externalId: string;
      title: string;
      platform: string;
      status: TaskStatus;
      projectSlug: string | null;
      projectName: string | null;
      projectColorHex: string | null;
      agentId: string | null;
      agentName: string | null;
      primaryModel: string;
      billingMode: BillingMode;
      tokenAccuracy: TokenAccuracy;
      uncachedInputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
      turnCount: number;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
      durationMs: number;
      anomalyScore: number | null;
      isAnomaly: number;
      startedAt: string;
      updatedAt: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      externalId: r.externalId,
      title: r.title,
      platform: r.platform,
      status: r.status,
      projectSlug: r.projectSlug,
      projectName: r.projectName,
      projectColorHex: r.projectColorHex,
      agentId: r.agentId,
      agentName: r.agentName,
      primaryModel: r.primaryModel,
      billingMode: r.billingMode,
      tokenAccuracy: r.tokenAccuracy,
      tokens5D: makeNonNull5D(r),
      turnCount: r.turnCount,
      realApiCostUsd: Number(r.realApiCostUsd.toFixed(6)),
      shadowApiValueUsd: Number(r.shadowApiValueUsd.toFixed(6)),
      durationMs: r.durationMs,
      anomalyScore: r.anomalyScore,
      isAnomaly: Boolean(r.isAnomaly),
      startedAt: r.startedAt,
      updatedAt: r.updatedAt,
    }));
  }

  public getTaskDetail(taskId: string): TaskDetailResponse {
    const sqlite = this.dbCtx.sqlite;
    const matching = sqlite
      .prepare('SELECT id FROM tasks WHERE id = ? OR external_id = ? LIMIT 1')
      .get(taskId, taskId) as { id: string } | undefined;

    if (!matching) {
      throw new NexusDomainError(404, 'TASK_NOT_FOUND', `Görev bulunamadı: ${taskId}`);
    }

    const resolvedId = matching.id;
    const taskRow = sqlite
      .prepare(
        `
        SELECT
          t.id,
          t.external_id AS externalId,
          t.title,
          t.platform,
          t.status,
          p.slug AS projectSlug,
          p.name AS projectName,
          p.color_hex AS projectColorHex,
          t.agent_id AS agentId,
          a.name AS agentName,
          t.primary_model AS primaryModel,
          t.billing_mode AS billingMode,
          t.token_accuracy AS tokenAccuracy,
          t.uncached_input_tokens AS uncachedInputTokens,
          t.cached_input_tokens AS cachedInputTokens,
          t.cache_write_tokens AS cacheWriteTokens,
          t.output_tokens AS outputTokens,
          t.reasoning_tokens AS reasoningTokens,
          t.turn_count AS turnCount,
          t.real_api_cost_usd AS realApiCostUsd,
          t.shadow_api_value_usd AS shadowApiValueUsd,
          t.duration_ms AS durationMs,
          t.anomaly_score AS anomalyScore,
          t.is_anomaly AS isAnomaly,
          t.started_at AS startedAt,
          t.updated_at AS updatedAt
        FROM tasks t
        LEFT JOIN projects p ON p.id = t.project_id
        LEFT JOIN agents a ON a.id = t.agent_id
        WHERE t.id = ?
        `
      )
      .get(resolvedId) as {
      id: string;
      externalId: string;
      title: string;
      platform: string;
      status: TaskStatus;
      projectSlug: string | null;
      projectName: string | null;
      projectColorHex: string | null;
      agentId: string | null;
      agentName: string | null;
      primaryModel: string;
      billingMode: BillingMode;
      tokenAccuracy: TokenAccuracy;
      uncachedInputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
      turnCount: number;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
      durationMs: number;
      anomalyScore: number | null;
      isAnomaly: number;
      startedAt: string;
      updatedAt: string;
    };

    const task: TaskListItem = {
      id: taskRow.id,
      externalId: taskRow.externalId,
      title: taskRow.title,
      platform: taskRow.platform,
      status: taskRow.status,
      projectSlug: taskRow.projectSlug,
      projectName: taskRow.projectName,
      projectColorHex: taskRow.projectColorHex,
      agentId: taskRow.agentId,
      agentName: taskRow.agentName,
      primaryModel: taskRow.primaryModel,
      billingMode: taskRow.billingMode,
      tokenAccuracy: taskRow.tokenAccuracy,
      tokens5D: makeNonNull5D(taskRow),
      turnCount: taskRow.turnCount,
      realApiCostUsd: Number(taskRow.realApiCostUsd.toFixed(6)),
      shadowApiValueUsd: Number(taskRow.shadowApiValueUsd.toFixed(6)),
      durationMs: taskRow.durationMs,
      anomalyScore: taskRow.anomalyScore,
      isAnomaly: Boolean(taskRow.isAnomaly),
      startedAt: taskRow.startedAt,
      updatedAt: taskRow.updatedAt,
    };

    const rawTurns = sqlite
      .prepare(
        `
        SELECT
          id,
          turn_index AS turnIndex,
          occurred_at AS occurredAt,
          duration_ms AS durationMs,
          model,
          token_accuracy AS tokenAccuracy,
          uncached_input_tokens AS uncachedInputTokens,
          cached_input_tokens AS cachedInputTokens,
          cache_write_tokens AS cacheWriteTokens,
          output_tokens AS outputTokens,
          reasoning_tokens AS reasoningTokens,
          cache_hit_ratio AS cacheHitRatio,
          real_api_cost_usd AS realApiCostUsd,
          shadow_api_value_usd AS shadowApiValueUsd,
          tool_calls_json AS toolCallsJson,
          summary
        FROM task_turns
        WHERE task_id = ?
        ORDER BY turn_index ASC, occurred_at ASC
        `
      )
      .all(resolvedId) as Array<{
      id: string;
      turnIndex: number;
      occurredAt: string;
      durationMs: number;
      model: string;
      tokenAccuracy: TokenAccuracy;
      uncachedInputTokens: number | null;
      cachedInputTokens: number | null;
      cacheWriteTokens: number | null;
      outputTokens: number | null;
      reasoningTokens: number | null;
      cacheHitRatio: number;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
      toolCallsJson: string;
      summary: string;
    }>;

    const baseStartMs = Date.parse(task.startedAt);
    const turnTotals = rawTurns
      .map((t) => makeNonNull5D(t).totalTokens)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    const medianTurnTokens =
      turnTotals.length > 0 ? (turnTotals[Math.floor(turnTotals.length / 2)] ?? 1) : 1;

    const turns: TaskTurnWaterfallItem[] = rawTurns.map((t) => {
      const tok5D = makeNonNull5D(t);
      const tMs = Date.parse(t.occurredAt);
      const offsetMs =
        Number.isFinite(tMs) && Number.isFinite(baseStartMs) && tMs >= baseStartMs
          ? tMs - baseStartMs
          : 0;
      const spikeRatio =
        medianTurnTokens > 0 ? Number((tok5D.totalTokens / medianTurnTokens).toFixed(2)) : 1;

      let toolCalls: ToolCallTrace[] = [];
      try {
        toolCalls = JSON.parse(t.toolCallsJson || '[]') as ToolCallTrace[];
      } catch {
        toolCalls = [];
      }

      return {
        id: t.id,
        turnIndex: t.turnIndex,
        occurredAt: t.occurredAt,
        offsetMs,
        durationMs: t.durationMs,
        model: t.model,
        tokenAccuracy: t.tokenAccuracy,
        tokens: tok5D,
        cacheHitRatio: t.cacheHitRatio,
        realApiCostUsd: Number(t.realApiCostUsd.toFixed(6)),
        shadowApiValueUsd: Number(t.shadowApiValueUsd.toFixed(6)),
        spikeRatio,
        toolCalls: toolCalls.map((tc) => ({
          name: tc.name,
          status: tc.status,
          summary: tc.summary,
        })),
        summary: t.summary,
      };
    });

    const handoffs = sqlite
      .prepare(
        `
        SELECT
          ah.child_agent_id AS childAgentId,
          a.name AS childAgentName,
          ah.role,
          ah.model,
          ah.occurred_at AS occurredAt
        FROM agent_handoffs ah
        INNER JOIN agents a ON a.id = ah.child_agent_id
        WHERE ah.parent_task_id = ?
        ORDER BY ah.occurred_at ASC
        `
      )
      .all(resolvedId) as TaskDetailResponse['handoffs'];

    const correlatedCommits = this.listCommitsForTask(resolvedId);

    return {
      task,
      turns,
      handoffs,
      correlatedCommits,
    };
  }

  private listCommitsForProject(projectId: string, limit = 60): GitCommitItem[] {
    return this.dbCtx.sqlite
      .prepare(
        `
        SELECT
          gc.id,
          gc.commit_hash AS commitHash,
          gc.short_hash AS shortHash,
          p.slug AS projectSlug,
          p.name AS projectName,
          gc.author_name AS authorName,
          gc.subject,
          gc.files_changed AS filesChanged,
          gc.insertions,
          gc.deletions,
          gc.committed_at AS committedAt,
          gc.correlated_task_id AS correlatedTaskId,
          t.title AS correlatedTaskTitle
        FROM git_commits gc
        INNER JOIN projects p ON p.id = gc.project_id
        LEFT JOIN tasks t ON t.id = gc.correlated_task_id
        WHERE gc.project_id = ?
        ORDER BY gc.committed_at DESC
        LIMIT ?
        `
      )
      .all(projectId, limit) as GitCommitItem[];
  }

  private listCommitsForWindow(fromIso: string, toIso: string): GitCommitItem[] {
    return this.dbCtx.sqlite
      .prepare(
        `
        SELECT
          gc.id,
          gc.commit_hash AS commitHash,
          gc.short_hash AS shortHash,
          p.slug AS projectSlug,
          p.name AS projectName,
          gc.author_name AS authorName,
          gc.subject,
          gc.files_changed AS filesChanged,
          gc.insertions,
          gc.deletions,
          gc.committed_at AS committedAt,
          gc.correlated_task_id AS correlatedTaskId,
          t.title AS correlatedTaskTitle
        FROM git_commits gc
        INNER JOIN projects p ON p.id = gc.project_id
        LEFT JOIN tasks t ON t.id = gc.correlated_task_id
        WHERE gc.committed_at >= ? AND gc.committed_at <= ?
        ORDER BY gc.committed_at DESC
        LIMIT 100
        `
      )
      .all(fromIso, toIso) as GitCommitItem[];
  }

  private listCommitsForTask(taskId: string): GitCommitItem[] {
    return this.dbCtx.sqlite
      .prepare(
        `
        SELECT
          gc.id,
          gc.commit_hash AS commitHash,
          gc.short_hash AS shortHash,
          p.slug AS projectSlug,
          p.name AS projectName,
          gc.author_name AS authorName,
          gc.subject,
          gc.files_changed AS filesChanged,
          gc.insertions,
          gc.deletions,
          gc.committed_at AS committedAt,
          gc.correlated_task_id AS correlatedTaskId,
          t.title AS correlatedTaskTitle
        FROM git_commits gc
        INNER JOIN projects p ON p.id = gc.project_id
        LEFT JOIN tasks t ON t.id = gc.correlated_task_id
        WHERE gc.correlated_task_id = ?
        ORDER BY gc.committed_at DESC
        `
      )
      .all(taskId) as GitCommitItem[];
  }

  public getCostManagement(monthParam?: string): CostManagementResponse {
    const sqlite = this.dbCtx.sqlite;
    const todayIso = new Date().toISOString().slice(0, 10);
    const month =
      monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : todayIso.slice(0, 7);

    const [yearStr, monStr] = month.split('-');
    const year = Number(yearStr);
    const mon = Number(monStr);
    const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const firstDay = `${month}-01`;
    const lastDay = `${month}-${String(daysInMonth).padStart(2, '0')}`;

    const todayCosts = sqlite
      .prepare(
        `
        SELECT
          COALESCE(SUM(real_api_cost_usd), 0) AS realToday,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowToday
        FROM daily_usage_rollups
        WHERE bucket_date = ?
        `
      )
      .get(todayIso) as { realToday: number; shadowToday: number };

    const monthCosts = sqlite
      .prepare(
        `
        SELECT
          COALESCE(SUM(real_api_cost_usd), 0) AS realMonth,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowMonth
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        `
      )
      .get(firstDay, lastDay) as { realMonth: number; shadowMonth: number };

    const elapsedDays =
      month === todayIso.slice(0, 7)
        ? Math.max(1, Number(todayIso.slice(8, 10)))
        : daysInMonth;
    const projectedMonthEndRealApiUsd = Number(
      ((monthCosts.realMonth / elapsedDays) * daysInMonth).toFixed(4)
    );

    const budgetRow = sqlite
      .prepare(
        `
        SELECT
          monthly_real_api_budget_usd AS monthlyRealApiBudgetUsd,
          daily_real_api_alert_usd AS dailyRealApiAlertUsd,
          monthly_shadow_target_usd AS monthlyShadowTargetUsd,
          alert_threshold_percent AS alertThresholdPercent
        FROM budget_settings
        WHERE id = 'default'
        `
      )
      .get() as {
      monthlyRealApiBudgetUsd: number;
      dailyRealApiAlertUsd: number;
      monthlyShadowTargetUsd: number;
      alertThresholdPercent: number;
    };

    const utilizationPercent =
      budgetRow.monthlyRealApiBudgetUsd > 0
        ? Number(((monthCosts.realMonth / budgetRow.monthlyRealApiBudgetUsd) * 100).toFixed(1))
        : 0;

    let budgetStatus: 'healthy' | 'warning' | 'exceeded' = 'healthy';
    const alerts: string[] = [];

    if (utilizationPercent >= 100) {
      budgetStatus = 'exceeded';
      alerts.push(
        `Aylık gerçek API bütçesi (${formatUsd(budgetRow.monthlyRealApiBudgetUsd)}) aşıldı!`
      );
    } else if (utilizationPercent >= budgetRow.alertThresholdPercent) {
      budgetStatus = 'warning';
      alerts.push(
        `Aylık gerçek API bütçesinin %${utilizationPercent} seviyesine ulaşıldı.`
      );
    }

    if (todayCosts.realToday > budgetRow.dailyRealApiAlertUsd) {
      if (budgetStatus === 'healthy') budgetStatus = 'warning';
      alerts.push(
        `Bugünkü gerçek API harcaması (${formatUsd(todayCosts.realToday)}) günlük uyarı eşiğini aştı.`
      );
    }

    const subRows = sqlite
      .prepare(
        `
        SELECT
          id,
          name,
          platform,
          monthly_cost_usd AS monthlyCostUsd,
          active,
          billing_day AS billingDay
        FROM subscriptions
        ORDER BY monthly_cost_usd DESC, name ASC
        `
      )
      .all() as Array<{
      id: string;
      name: string;
      platform: string;
      monthlyCostUsd: number;
      active: number;
      billingDay: number;
    }>;

    const platformShadowStmt = sqlite.prepare(
      `
      SELECT COALESCE(SUM(shadow_api_value_usd), 0) AS shadowUsd
      FROM daily_usage_rollups
      WHERE bucket_date >= ? AND bucket_date <= ? AND platform = ?
      `
    );

    const subscriptions = subRows.map((s) => {
      const pShadow = platformShadowStmt.get(firstDay, lastDay, s.platform) as {
        shadowUsd: number;
      };
      return {
        id: s.id,
        name: s.name,
        platform: s.platform,
        monthlyCostUsd: s.monthlyCostUsd,
        active: Boolean(s.active),
        billingDay: s.billingDay,
        shadowGeneratedUsd: Number(pShadow.shadowUsd.toFixed(4)),
      };
    });

    const subscriptionMonthlyFixedUsd = subscriptions
      .filter((s) => s.active)
      .reduce((sum, s) => sum + s.monthlyCostUsd, 0);

    const netSubscriptionLeverageUsd = Number(
      (monthCosts.shadowMonth - subscriptionMonthlyFixedUsd).toFixed(4)
    );

    const dailyRaw = sqlite
      .prepare(
        `
        SELECT
          bucket_date AS date,
          COALESCE(SUM(real_api_cost_usd), 0) AS realApiCostUsd,
          COALESCE(SUM(shadow_api_value_usd), 0) AS shadowApiValueUsd
        FROM daily_usage_rollups
        WHERE bucket_date >= ? AND bucket_date <= ?
        GROUP BY bucket_date
        `
      )
      .all(firstDay, lastDay) as Array<{
      date: string;
      realApiCostUsd: number;
      shadowApiValueUsd: number;
    }>;
    const dailyMap = new Map(dailyRaw.map((d) => [d.date, d]));
    const dailyCosts = enumerateDatesInclusive(firstDay, lastDay).map((d) => {
      const hit = dailyMap.get(d);
      return {
        date: d,
        realApiCostUsd: Number((hit?.realApiCostUsd ?? 0).toFixed(4)),
        shadowApiValueUsd: Number((hit?.shadowApiValueUsd ?? 0).toFixed(4)),
      };
    });

    const monthAnalytics = this.getTokenAnalytics({
      range: 'custom',
      from: firstDay,
      to: lastDay,
      granularity: 'day',
      accuracy: 'ALL',
    });

    const pricingCatalog = loadPricingCatalog(sqlite).map((r) => ({
      id: r.id,
      provider: r.provider,
      modelPattern: r.modelPattern,
      displayName: r.displayName,
      inputPer1MUsd: r.inputPer1MUsd,
      cachedInputPer1MUsd: r.cachedInputPer1MUsd,
      cacheWritePer1MUsd: r.cacheWritePer1MUsd,
      outputPer1MUsd: r.outputPer1MUsd,
      reasoningPer1MUsd: r.reasoningPer1MUsd,
      effectiveFrom: r.effectiveFrom,
    }));

    return {
      month,
      realApiTodayUsd: Number(todayCosts.realToday.toFixed(4)),
      realApiMonthUsd: Number(monthCosts.realMonth.toFixed(4)),
      projectedMonthEndRealApiUsd,
      subscriptionMonthlyFixedUsd: Number(subscriptionMonthlyFixedUsd.toFixed(2)),
      shadowApiMonthUsd: Number(monthCosts.shadowMonth.toFixed(4)),
      shadowTodayUsd: Number(todayCosts.shadowToday.toFixed(4)),
      netSubscriptionLeverageUsd,
      budget: {
        ...budgetRow,
        utilizationPercent,
        status: budgetStatus,
        alerts,
      },
      subscriptions,
      dailyCosts,
      byModel: monthAnalytics.byModel,
      byProject: monthAnalytics.byProject,
      pricingCatalog,
    };
  }

  public updateBudget(input: {
    monthlyRealApiBudgetUsd: number;
    dailyRealApiAlertUsd: number;
    monthlyShadowTargetUsd: number;
    alertThresholdPercent: number;
  }): CostManagementResponse['budget'] {
    const now = new Date().toISOString();
    this.dbCtx.sqlite
      .prepare(
        `
        UPDATE budget_settings SET
          monthly_real_api_budget_usd = ?,
          daily_real_api_alert_usd = ?,
          monthly_shadow_target_usd = ?,
          alert_threshold_percent = ?,
          updated_at = ?
        WHERE id = 'default'
        `
      )
      .run(
        input.monthlyRealApiBudgetUsd,
        input.dailyRealApiAlertUsd,
        input.monthlyShadowTargetUsd,
        input.alertThresholdPercent,
        now
      );

    return this.getCostManagement().budget;
  }

  public upsertSubscription(input: {
    id: string;
    name: string;
    platform: string;
    monthlyCostUsd: number;
    active: boolean;
    billingDay: number;
  }): CostManagementResponse['subscriptions'] {
    const now = new Date().toISOString();
    this.dbCtx.sqlite
      .prepare(
        `
        INSERT INTO subscriptions (id, name, platform, monthly_cost_usd, active, billing_day, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          platform = excluded.platform,
          monthly_cost_usd = excluded.monthly_cost_usd,
          active = excluded.active,
          billing_day = excluded.billing_day,
          updated_at = excluded.updated_at
        `
      )
      .run(
        input.id,
        input.name.trim(),
        input.platform.trim(),
        input.monthlyCostUsd,
        input.active ? 1 : 0,
        input.billingDay,
        now
      );

    return this.getCostManagement().subscriptions;
  }

  public deleteSubscription(id: string): { deletedId: string } {
    this.dbCtx.sqlite.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
    return { deletedId: id };
  }

  public getInsightsModule(period: 'daily' | 'weekly' | 'monthly' = 'weekly'): InsightsModuleResponse {
    const sqlite = this.dbCtx.sqlite;

    // 1. Hourly heatmap (0..23)
    const rawHours = sqlite
      .prepare(
        `
        SELECT
          CAST(substr(occurred_at, 12, 2) AS INTEGER) AS hour,
          COALESCE(SUM(
            COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
            COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)
          ), 0) AS totalTokens,
          COUNT(DISTINCT task_id) AS taskCount
        FROM task_turns
        GROUP BY hour
        `
      )
      .all() as Array<{ hour: number; totalTokens: number; taskCount: number }>;

    const hourMap = new Map(rawHours.map((h) => [h.hour, h]));
    const hourlyHeatmap = Array.from({ length: 24 }, (_, hr) => ({
      hour: hr,
      totalTokens: hourMap.get(hr)?.totalTokens ?? 0,
      taskCount: hourMap.get(hr)?.taskCount ?? 0,
    }));

    // 2. Anomalies
    const anomalyRows = sqlite
      .prepare(
        `
        SELECT
          t.id AS taskId,
          t.title AS taskTitle,
          p.name AS projectName,
          a.name AS agentName,
          t.primary_model AS model,
          (COALESCE(t.uncached_input_tokens, 0) + COALESCE(t.cached_input_tokens, 0) +
           COALESCE(t.cache_write_tokens, 0) + COALESCE(t.output_tokens, 0) + COALESCE(t.reasoning_tokens, 0)) AS totalTokens,
          COALESCE(t.anomaly_score, 0) AS zScore,
          t.shadow_api_value_usd AS shadowApiValueUsd,
          t.updated_at AS occurredAt
        FROM tasks t
        LEFT JOIN projects p ON p.id = t.project_id
        LEFT JOIN agents a ON a.id = t.agent_id
        WHERE t.is_anomaly = 1
        ORDER BY t.anomaly_score DESC, totalTokens DESC
        LIMIT 20
        `
      )
      .all() as Array<{
      taskId: string;
      taskTitle: string;
      projectName: string | null;
      agentName: string | null;
      model: string;
      totalTokens: number;
      zScore: number;
      shadowApiValueUsd: number;
      occurredAt: string;
    }>;

    const peerTokenStmt = sqlite.prepare(
      `
      SELECT
        (COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
         COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)) AS tok
      FROM tasks
      WHERE primary_model = ? AND token_accuracy != 'NOT_APPLICABLE'
      ORDER BY tok ASC
      `
    );

    const anomalies: AnomalyItem[] = anomalyRows.map((a) => {
      const peerList = (peerTokenStmt.all(a.model) as Array<{ tok: number }>)
        .map((r) => r.tok)
        .filter((n) => n > 0);
      const medianPeerTokens =
        peerList.length > 0 ? (peerList[Math.floor(peerList.length / 2)] ?? 1) : 1;
      const multiplier = Number((a.totalTokens / Math.max(1, medianPeerTokens)).toFixed(2));

      return {
        taskId: a.taskId,
        taskTitle: a.taskTitle,
        projectName: a.projectName,
        agentName: a.agentName,
        model: a.model,
        totalTokens: a.totalTokens,
        medianPeerTokens,
        zScore: a.zScore,
        multiplier,
        shadowApiValueUsd: Number(a.shadowApiValueUsd.toFixed(4)),
        occurredAt: a.occurredAt,
        reason: `${a.model} medyan oturum hacminin ${multiplier}x üzerinde (Z=${a.zScore})`,
      };
    });

    // 3. Habits
    const peakHour = [...hourlyHeatmap].sort((a, b) => b.totalTokens - a.totalTokens)[0];
    const cacheStats = sqlite
      .prepare(
        `
        SELECT
          COALESCE(SUM(cached_input_tokens), 0) AS cached,
          COALESCE(SUM(uncached_input_tokens), 0) AS uncached,
          COALESCE(SUM(cache_write_tokens), 0) AS cw
        FROM task_turns
        `
      )
      .get() as { cached: number; uncached: number; cw: number };

    const cacheDenom = cacheStats.cached + cacheStats.uncached + cacheStats.cw;
    const cacheHit = cacheDenom > 0 ? cacheStats.cached / cacheDenom : 0;

    const gitCorr = sqlite
      .prepare(
        `
        SELECT
          COUNT(*) AS totalCommits,
          COALESCE(SUM(CASE WHEN correlated_task_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS linkedCommits
        FROM git_commits
        `
      )
      .get() as { totalCommits: number; linkedCommits: number };

    const handoffCountRow = sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM agent_handoffs')
      .get() as { cnt: number };

    const habits: InsightsModuleResponse['habits'] = [
      {
        id: 'habit-peak-hour',
        title: 'Zirve Üretim Saati (UTC)',
        metric: peakHour && peakHour.totalTokens > 0 ? `${String(peakHour.hour).padStart(2, '0')}:00` : '—',
        detail:
          peakHour && peakHour.totalTokens > 0
            ? `En yoğun ajan trafiği ${peakHour.taskCount} görev ve ${formatCompactNumber(peakHour.totalTokens)} token ile bu saat diliminde gerçekleşti.`
            : 'Henüz saatlik yoğunluk verisi oluşmadı.',
        tone: 'neutral',
      },
      {
        id: 'habit-cache-discipline',
        title: 'Bağlam Önbellek Disiplini',
        metric: formatPercent(cacheHit),
        detail:
          cacheHit >= 0.45
            ? 'Yüksek bağlam yeniden kullanımı sayesinde girdi maliyetleri güçlü biçimde optimize ediliyor.'
            : 'Uzun oturumlarda bağlam sıkıştırma ve hedefli dosya okuma ile önbellek isabeti artırılabilir.',
        tone: cacheHit >= 0.45 ? 'positive' : 'warning',
      },
      {
        id: 'habit-swarm-delegation',
        title: 'Multi-Agent Swarm Orkestrasyonu',
        metric: `${handoffCountRow.cnt} Devir`,
        detail: 'Ana orkestratörün uzman alt ajanlara (Maker/Checker) devrettiği gerçek görev sayısı.',
        tone: handoffCountRow.cnt > 0 ? 'positive' : 'neutral',
      },
      {
        id: 'habit-git-correlation',
        title: 'AI Görevi ↔ Git Commit Korelasyonu',
        metric:
          gitCorr.totalCommits > 0
            ? `${gitCorr.linkedCommits} / ${gitCorr.totalCommits}`
            : '0 Commit',
        detail: '±60 dakikalık pencerede doğrudan bir AI ajan oturumuyla eşleşen yerel Git commitleri.',
        tone: gitCorr.linkedCommits > 0 ? 'positive' : 'neutral',
      },
    ];

    // 4. Smart Report (daily | weekly | monthly)
    const presetMap: Record<'daily' | 'weekly' | 'monthly', DateRangePreset> = {
      daily: 'today',
      weekly: '7d',
      monthly: '30d',
    };
    const reportOverview = this.getOverview({ range: presetMap[period] });
    const periodLabel =
      period === 'daily' ? 'Günlük' : period === 'weekly' ? 'Haftalık' : 'Aylık';

    const reportMarkdown = [
      `# NEXUS AI · ${periodLabel} Yönetici Telemetri Raporu`,
      `**Dönem:** \`${reportOverview.range.from}\` → \`${reportOverview.range.to}\``,
      '',
      `## 1. Hacim & Maliyet Özeti`,
      `- **Toplam Token (5B):** ${formatCompactNumber(reportOverview.rangeTokens5D.totalTokens)}`,
      `- **Görev Dağılımı:** ${reportOverview.tasks.total} toplam (${reportOverview.tasks.completed} tamamlandı, ${reportOverview.tasks.failed} hatalı)`,
      `- **Gerçek Faturalı API Harcaması:** ${formatUsd(reportOverview.costs.realApiCostUsd)}`,
      `- **Abonelik Gölge API Değeri:** ${formatUsd(reportOverview.costs.shadowApiValueUsd)} (Önbellek tasarrufu: ${formatUsd(reportOverview.costs.cacheSavedShadowUsd)})`,
      '',
      `## 2. Lider Model & Proje`,
      `- **En Yoğun Model:** ${reportOverview.topModel ? `\`${reportOverview.topModel.model}\` (${formatCompactNumber(reportOverview.topModel.totalTokens)} token)` : 'Veri yok'}`,
      `- **Lider Proje:** ${reportOverview.topProject ? `**${reportOverview.topProject.name}** (${reportOverview.topProject.taskCount} görev)` : 'Atanmamış'}`,
      `- **Tespit Edilen Anomali Sayısı:** ${anomalies.length}`,
    ].join('\n');

    return {
      habits,
      hourlyHeatmap,
      anomalies,
      journals: this.journalService.listJournals(30),
      globalTimeline: this.getRecentActivities(50),
      smartReport: {
        period,
        generatedAt: new Date().toISOString(),
        markdown: reportMarkdown,
        jsonSummary: {
          period,
          range: reportOverview.range,
          tokens5D: reportOverview.rangeTokens5D,
          costs: reportOverview.costs,
          tasks: reportOverview.tasks,
          topModel: reportOverview.topModel,
          topProject: reportOverview.topProject,
          anomalyCount: anomalies.length,
        },
      },
    };
  }

  public async getSystemHealth(): Promise<SystemHealthResponse> {
    const sqlite = this.dbCtx.sqlite;
    const journalMode = String(sqlite.pragma('journal_mode', { simple: true }) ?? 'wal');

    let dbSizeBytes = 0;
    let walSizeBytes = 0;
    try {
      dbSizeBytes = fs.existsSync(this.dbCtx.dbPath) ? fs.statSync(this.dbCtx.dbPath).size : 0;
      const walPath = `${this.dbCtx.dbPath}-wal`;
      walSizeBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
    } catch {
      // Ignore stat error
    }

    const counts = sqlite
      .prepare(
        `
        SELECT
          (SELECT COUNT(*) FROM nexus_search_map) AS ftsIndexedDocs,
          (SELECT COUNT(*) FROM tasks) AS totalTasks,
          (SELECT COUNT(*) FROM task_turns) AS totalTurns
        `
      )
      .get() as { ftsIndexedDocs: number; totalTasks: number; totalTurns: number };

    const backupDir = path.join(this.dbCtx.dataDir, 'backups');
    const backups: SystemHealthResponse['backups'] = [];
    if (fs.existsSync(backupDir)) {
      const files = fs
        .readdirSync(backupDir)
        .filter((f) => f.endsWith('.sqlite') && !f.startsWith('.'))
        .sort()
        .reverse();

      for (const fileName of files.slice(0, 20)) {
        const full = path.join(backupDir, fileName);
        const stat = fs.statSync(full);
        const shaPath = `${full}.sha256`;
        let sha256 = '';
        if (fs.existsSync(shaPath)) {
          sha256 = fs.readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0] ?? '';
        } else {
          sha256 = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        }
        backups.push({
          fileName,
          sizeBytes: stat.size,
          sha256,
          createdAt: stat.mtime.toISOString(),
        });
      }
    }

    const latestBackup = backups[0] ?? null;

    const importHistory = sqlite
      .prepare(
        `
        SELECT
          id,
          source_type AS sourceType,
          file_name AS fileName,
          conversations_imported AS conversationsImported,
          turns_imported AS turnsImported,
          imported_at AS importedAt
        FROM import_batches
        ORDER BY imported_at DESC
        LIMIT 20
        `
      )
      .all() as SystemHealthResponse['importHistory'];

    const localRuntimes = await this.cloudService.detectLocalRuntimes();

    return {
      server: {
        host: this.serverMeta.host,
        port: this.serverMeta.port,
        pid: process.pid,
        uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
        nodeVersion: process.version,
        memoryRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
        dpapiVaultReady: this.vault.ensureInitialized(),
        vaultBackend: this.vault.getBackendLabel(),
      },
      database: {
        path: this.dbCtx.dbPath,
        journalMode,
        dbSizeBytes,
        walSizeBytes,
        ftsIndexedDocs: counts.ftsIndexedDocs,
        totalTasks: counts.totalTasks,
        totalTurns: counts.totalTurns,
        lastBackupPath: latestBackup ? path.join(backupDir, latestBackup.fileName) : null,
        lastBackupAt: latestBackup ? latestBackup.createdAt : null,
      },
      collectors: this.coordinator.getCollectorStatuses(),
      connectors: this.cloudService.listConnectors(),
      localRuntimes,
      importHistory,
      backups,
    };
  }
}
