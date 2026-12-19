import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  PLATFORMS,
  TASK_STATUSES,
  formatCompactNumber,
  formatDurationMs,
  formatPercent,
  formatUsd,
  type TaskDetailResponse,
  type TaskListItem,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  ListTree,
  Search,
  Flame,
  Wrench,
  GitCommit,
  ArrowRight,
  Clock,
  RotateCcw,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  escapeHtml,
  formatDateTimeTR,
  getPlatformLabel,
  getTaskStatusMeta,
  SPECTRUM_5D_COLORS,
} from '../lib/format';
import { useRouter } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import {
  AccuracyBadge,
  BillingBadge,
  TaskStatusBadge,
} from '../components/ui/Badges';
import { SlideDrawer } from '../components/ui/Modal';
import { Spectrum5DBar } from '../components/ui/Spectrum5DBar';
import { EChartBox } from '../components/charts/EChartBox';

export function TasksPage() {
  const { locale, tx } = useI18n();
  const { location, setSearchParams } = useRouter();
  const selectedTaskId = location.searchParams.get('taskId');

  const [q, setQ] = useState('');
  const [platform, setPlatform] = useState('');
  const [projectSlug, setProjectSlug] = useState('');
  const [status, setStatus] = useState('');
  const [accuracy, setAccuracy] = useState('');
  const [onlyAnomalies, setOnlyAnomalies] = useState<boolean>(
    () => location.searchParams.get('onlyAnomalies') === 'true',
  );

  const filterParams = useMemo(
    () => ({
      q: q.trim() || undefined,
      platform: platform || undefined,
      projectSlug: projectSlug.trim() || undefined,
      status: status || undefined,
      accuracy: accuracy || undefined,
      onlyAnomalies: onlyAnomalies ? true : undefined,
      limit: 100,
    }),
    [q, platform, projectSlug, status, accuracy, onlyAnomalies],
  );

  const tasksQuery = useQuery({
    queryKey: queryKeys.tasks(filterParams),
    queryFn: () =>
      apiRequest<TaskListItem[]>(
        `${API_ENDPOINTS.tasks}${buildQueryString(filterParams)}`,
      ),
  });

  const detailQuery = useQuery({
    queryKey: queryKeys.taskDetail(selectedTaskId),
    queryFn: () =>
      apiRequest<TaskDetailResponse>(
        `${API_ENDPOINTS.tasks}/${encodeURIComponent(selectedTaskId ?? '')}`,
      ),
    enabled: Boolean(selectedTaskId),
  });

  const openTaskWaterfall = (taskId: string) => {
    setSearchParams({ taskId });
  };

  const closeTaskWaterfall = () => {
    setSearchParams({ taskId: null });
  };

  const resetFilters = () => {
    setQ('');
    setPlatform('');
    setProjectSlug('');
    setStatus('');
    setAccuracy('');
    setOnlyAnomalies(false);
    setSearchParams({ onlyAnomalies: null });
  };

  const tasks = tasksQuery.data ?? [];

  return (
    <div className="space-y-6">
      {/* Black-Box Header & Filter Console */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-yellow-500/35 bg-yellow-500/10 text-yellow-400">
              <ListTree className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                  {tx('Task Black Box & Turn Waterfall X-Ray', 'Görev Kara Kutusu & Tur Röntgeni (Turn Waterfall)')}
                </h1>
                <span className="rounded border border-yellow-500/30 bg-yellow-500/15 px-2 py-0.5 font-mono text-[11px] text-yellow-300">
                  BLACK BOX
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                {locale === 'en' ? (
                  <>
                    Inspect step-by-step model turns, prompt cache ratios, token spikes (<code className="text-rose-300">&ge;2x</code>), and tool invocations for every task.
                  </>
                ) : (
                  <>
                    Her görevin adım adım model turlarını, önbellek oranlarını, token sıçramalarını (<code className="text-rose-300">&ge;2x</code>) ve araç çağrılarını inceleyin.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start">
            <button
              type="button"
              onClick={() => setOnlyAnomalies((prev) => !prev)}
              aria-pressed={onlyAnomalies}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                onlyAnomalies
                  ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                  : 'border-white/[0.1] bg-[#171a21] text-zinc-300 hover:border-rose-500/35 hover:text-rose-200'
              }`}
            >
              <Flame className="h-3.5 w-3.5 text-rose-400" />
              {tx('Anomalies Only', 'Yalnızca Anomaliler')}
            </button>

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171a21] px-3 py-2 text-xs text-zinc-300 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {tx('Reset', 'Sıfırla')}
            </button>
          </div>
        </div>

        {/* Filter Inputs */}
        <div className="grid grid-cols-1 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-400" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tx('Search by task title, model, or summary...', 'Görev başlığı, model veya özet içinde ara...')}
              aria-label={tx('Search tasks', 'Görevlerde ara')}
              className="w-full rounded-xl border border-white/[0.08] bg-[#1e222b] py-2 pl-9 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-yellow-500/50 focus:outline-none"
            />
          </div>

          <select
            aria-label={tx('Filter by platform', 'Platform filtresi')}
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className="rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white"
          >
            <option value="">{tx('All Platforms', 'Tüm Platformlar')}</option>
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {getPlatformLabel(p, locale)}
              </option>
            ))}
          </select>

          <select
            aria-label={tx('Filter by status', 'Durum filtresi')}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white"
          >
            <option value="">{tx('All Statuses', 'Tüm Durumlar')}</option>
            {TASK_STATUSES.map((st) => (
              <option key={st} value={st}>
                {getTaskStatusMeta(st, locale).label}
              </option>
            ))}
          </select>

          <select
            aria-label={tx('Filter by accuracy', 'Doğruluk filtresi')}
            value={accuracy}
            onChange={(e) => setAccuracy(e.target.value)}
            className="rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white"
          >
            <option value="">{tx('All Accuracies (EXACT + EST.)', 'Tüm Doğruluklar (EXACT + EST.)')}</option>
            <option value="EXACT">{tx('EXACT (Verified Telemetry)', 'EXACT (Kesin Telemetri)')}</option>
            <option value="ESTIMATED_TOKENIZER">{tx('EST. (ZIP Tokenizer)', 'EST. (ZIP Tokenizer)')}</option>
          </select>
        </div>
      </section>

      {/* Task Ledger Table */}
      {tasksQuery.isLoading ? (
        <InstrumentSkeleton lines={7} heightClass="h-96" />
      ) : tasksQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Task Black Box', 'Görev Kara Kutusu Okunamadı')}
          error={tasksQuery.error}
          onRetry={() => void tasksQuery.refetch()}
        />
      ) : tasks.length === 0 ? (
        <EmptyStatePanel
          title={tx('No Matching Tasks Found', 'Eşleşen Görev Bulunamadı')}
          description={tx(
            'Clear your search query or anomaly filter to browse full task history.',
            'Arama sorgusunu veya anomali filtresini temizleyerek tüm görev geçmişini görüntüleyebilirsiniz.',
          )}
          actionLabel={tx('Reset Filters', 'Filtreleri Sıfırla')}
          onAction={resetFilters}
        />
      ) : (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111318] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] bg-[#171a21] font-mono text-[10px] text-zinc-400">
                <tr>
                  <th className="px-3.5 py-3">{tx('Task & Workspace', 'Görev & Çalışma Alanı')}</th>
                  <th className="px-2 py-3 whitespace-nowrap">{tx('Status', 'Durum')}</th>
                  <th className="px-2 py-3 whitespace-nowrap">{tx('Model / Agent', 'Model / Ajan')}</th>
                  <th className="px-2 py-3 text-right whitespace-nowrap">{tx('Turns', 'Tur')}</th>
                  <th className="px-2 py-3 text-right whitespace-nowrap">{tx('5D Tokens', '5D Token')}</th>
                  <th className="px-2 py-3 text-right whitespace-nowrap">{tx('Shadow / API', 'Gölge / API')}</th>
                  <th className="px-2 py-3 text-right whitespace-nowrap">{tx('Duration', 'Süre')}</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">{tx('X-Ray', 'Röntgen')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {tasks.map((task) => {
                  const isSelected = selectedTaskId === task.id;
                  return (
                    <tr
                      key={task.id}
                      onClick={() => openTaskWaterfall(task.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-yellow-500/[0.08]'
                          : 'hover:bg-[#171a21]'
                      }`}
                    >
                      <td className="max-w-[290px] px-3.5 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="line-clamp-2 font-semibold text-white">
                            {task.title}
                          </span>
                          {task.isAnomaly && (
                            <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-300 whitespace-nowrap">
                              <Flame className="h-2.5 w-2.5" />
                              Z={task.anomalyScore !== null ? task.anomalyScore.toFixed(1) : '—'}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                          {task.projectName && (
                            <span className="inline-flex items-center gap-1 font-medium text-zinc-300">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{
                                  backgroundColor:
                                    task.projectColorHex ?? '#38bdf8',
                                }}
                              />
                              {task.projectName}
                            </span>
                          )}
                          <AccuracyBadge accuracy={task.tokenAccuracy} />
                          <span>· {getPlatformLabel(task.platform, locale)}</span>
                          <span className="whitespace-nowrap">· {formatDateTimeTR(task.startedAt, locale)}</span>
                        </div>
                      </td>

                      <td className="px-2 py-3 whitespace-nowrap">
                        <TaskStatusBadge status={task.status} />
                      </td>

                      <td className="max-w-[165px] px-2 py-3">
                        <div className="truncate font-mono text-[11px] text-zinc-200" title={task.primaryModel}>
                          {task.primaryModel}
                        </div>
                        {task.agentName && (
                          <div className="truncate text-[11px] text-cyan-300">
                            {task.agentName}
                          </div>
                        )}
                      </td>

                      <td className="px-2 py-3 text-right font-mono text-[11px] tabular-nums whitespace-nowrap text-zinc-300">
                        {task.turnCount}
                      </td>

                      <td className="px-2 py-3 text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap text-yellow-300">
                        {formatCompactNumber(task.tokens5D.totalTokens)}
                      </td>

                      <td className="px-2 py-3 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                        <div className="text-sky-300">{formatUsd(task.shadowApiValueUsd)}</div>
                        <div className="text-[10px] text-zinc-500">{formatUsd(task.realApiCostUsd)} API</div>
                      </td>

                      <td className="px-2 py-3 text-right font-mono text-[11px] tabular-nums whitespace-nowrap text-zinc-400">
                        {formatDurationMs(task.durationMs, locale)}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openTaskWaterfall(task.id);
                          }}
                          className="rounded-lg border border-yellow-500/35 bg-yellow-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-yellow-200 hover:bg-yellow-500/20 whitespace-nowrap"
                        >
                          {tx('X-Ray →', 'Röntgen →')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Turn Waterfall Slide-Over X-Ray Drawer */}
      <SlideDrawer
        open={Boolean(selectedTaskId)}
        onClose={closeTaskWaterfall}
        title={
          detailQuery.data
            ? `${tx('Turn X-Ray:', 'Tur Röntgeni:')} ${detailQuery.data.task.title}`
            : tx('Turn-by-Turn Token Waterfall X-Ray', 'Tur Bazlı Token Sıçrama Röntgeni (Turn Waterfall)')
        }
        subtitle={tx(
          'Offset timing, model, prompt cache hit ratio, spike multiplier, tool calls, and Git correlation for each turn',
          'Her turun offset zamanı, modeli, cache isabet oranı, sıçrama çarpanı, araç çağrıları ve Git korelasyonu',
        )}
        widthClass="max-w-3xl"
      >
        {detailQuery.isLoading ? (
          <InstrumentSkeleton lines={6} heightClass="h-72" />
        ) : detailQuery.isError ? (
          <ErrorStatePanel
            title={tx('Failed to Load Turn X-Ray', 'Tur Röntgeni Verileri Alınamadı')}
            error={detailQuery.error}
            onRetry={() => void detailQuery.refetch()}
          />
        ) : !detailQuery.data ? (
          <EmptyStatePanel
            title={tx('Task Details Not Found', 'Görev Detayı Bulunamadı')}
            description={tx(
              'The selected task may have been removed or has not finalized yet.',
              'Seçilen görev kaydı silinmiş veya henüz tamamlanmamış olabilir.',
            )}
          />
        ) : (
          <TurnWaterfallContent detail={detailQuery.data} />
        )}
      </SlideDrawer>
    </div>
  );
}

function TurnWaterfallContent({ detail }: { detail: TaskDetailResponse }) {
  const { locale, tx } = useI18n();
  const { task, turns, handoffs, correlatedCommits } = detail;

  const waterfallChartOption = useMemo<EChartsOption>(() => {
    const labels = turns.map((t) => `#${t.turnIndex}`);
    const turnPrefix = tx('Turn', 'Tur');
    const totalLabel = tx('Total', 'Toplam');
    const spikeLabel = tx('Spike Ratio', 'Sıçrama Çarpanı');

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#111318',
        borderColor: 'rgba(255,255,255,0.14)',
        textStyle: { color: '#f4f4f6', fontSize: 12 },
        formatter: (items: unknown) => {
          const arr = Array.isArray(items) ? items : [];
          if (arr.length === 0) return '';
          const idx = (arr[0] as { dataIndex?: number }).dataIndex ?? 0;
          const turn = turns[idx];
          if (!turn) return '';
          return [
            `<div style="font-family:IBM Plex Mono,monospace;font-weight:600;margin-bottom:4px;">${escapeHtml(turnPrefix)} #${escapeHtml(turn.turnIndex)} (${escapeHtml(turn.model)})</div>`,
            `<div style="font-family:IBM Plex Mono,monospace;">${escapeHtml(totalLabel)}: <strong>${formatCompactNumber(turn.tokens.totalTokens)}</strong></div>`,
            `<div style="font-family:IBM Plex Mono,monospace;color:#14b8a6;">Cache Hit: ${formatPercent(turn.cacheHitRatio)}</div>`,
            `<div style="font-family:IBM Plex Mono,monospace;color:${turn.spikeRatio >= 2 ? '#fb7185' : '#a1a1aa'};">${escapeHtml(spikeLabel)}: ${turn.spikeRatio.toFixed(2)}x</div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: '#a1a1aa', fontSize: 11 },
      },
      grid: { left: 46, right: 16, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: {
          color: '#a1a1aa',
          fontFamily: '"IBM Plex Mono", monospace',
          fontSize: 11,
        },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(255,255,255,0.06)' } },
        axisLabel: {
          color: '#a1a1aa',
          fontFamily: '"IBM Plex Mono", monospace',
          fontSize: 11,
          formatter: (val: number) => formatCompactNumber(val),
        },
      },
      series: [
        {
          name: 'Uncached',
          type: 'bar',
          stack: 'turn5d',
          barMaxWidth: 26,
          itemStyle: { color: SPECTRUM_5D_COLORS.uncachedInput },
          data: turns.map((t) => t.tokens.uncachedInputTokens),
        },
        {
          name: 'Cached',
          type: 'bar',
          stack: 'turn5d',
          barMaxWidth: 26,
          itemStyle: { color: SPECTRUM_5D_COLORS.cachedInput },
          data: turns.map((t) => t.tokens.cachedInputTokens),
        },
        {
          name: 'Cache Write',
          type: 'bar',
          stack: 'turn5d',
          barMaxWidth: 26,
          itemStyle: { color: SPECTRUM_5D_COLORS.cacheWrite },
          data: turns.map((t) => t.tokens.cacheWriteTokens),
        },
        {
          name: 'Output',
          type: 'bar',
          stack: 'turn5d',
          barMaxWidth: 26,
          itemStyle: { color: SPECTRUM_5D_COLORS.output },
          data: turns.map((t) => t.tokens.outputTokens),
        },
        {
          name: 'Reasoning',
          type: 'bar',
          stack: 'turn5d',
          barMaxWidth: 26,
          itemStyle: {
            color: SPECTRUM_5D_COLORS.reasoning,
            borderRadius: [3, 3, 0, 0],
          },
          data: turns.map((t) => t.tokens.reasoningTokens),
        },
      ],
    };
  }, [turns, locale, tx]);

  return (
    <div className="space-y-6">
      {/* Task Header Metadata */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171a21] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <TaskStatusBadge status={task.status} />
            <AccuracyBadge accuracy={task.tokenAccuracy} />
            <BillingBadge mode={task.billingMode} />
            {task.isAnomaly && (
              <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-300">
                {tx('ANOMALY', 'ANOMALİ')} (Z={task.anomalyScore?.toFixed(2) ?? '2.5+'})
              </span>
            )}
          </div>
          <span className="font-mono text-xs text-zinc-400">
            {task.turnCount} {tx('turns', 'tur')} · {formatDurationMs(task.durationMs, locale)}
          </span>
        </div>

        <Spectrum5DBar tokens={task.tokens5D} />
      </div>

      {/* Turn-by-Turn 5D Bar Chart */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171a21] p-4">
        <h3 className="mb-2 text-xs font-semibold text-zinc-200">
          {tx('Turn-by-Turn 5D Token Stack', 'Tur Bazlı 5D Token Yığılımı')} (Turn #1 → #{turns.length})
        </h3>
        {turns.length === 0 ? (
          <p className="py-6 text-center text-xs text-zinc-500">
            {tx('No per-turn breakdown recorded for this task.', 'Bu görev için ayrıntılı tur kaydı bulunmuyor.')}
          </p>
        ) : (
          <EChartBox
            option={waterfallChartOption}
            height={240}
            ariaLabel={tx('Turn-by-turn 5D token waterfall chart', 'Tur bazlı 5D token şelale çubuk grafiği')}
          />
        )}
      </div>

      {/* Step-by-Step Turn Waterfall Cards */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold text-zinc-300">
          {tx(
            `Step-by-Step Turn Spike X-Ray (${turns.length} Turns)`,
            `Adım Adım Tur Sıçrama Röntgeni (${turns.length} Adım)`,
          )}
        </h3>

        {turns.map((turn) => {
          const isSpike = turn.spikeRatio >= 2;
          return (
            <div
              key={turn.id}
              className={`rounded-2xl border p-4 space-y-2.5 ${
                isSpike
                  ? 'border-rose-500/40 bg-rose-500/[0.05]'
                  : 'border-white/[0.08] bg-[#171a21]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg border border-yellow-500/35 bg-yellow-500/15 px-2 py-0.5 font-mono text-xs font-bold text-yellow-300">
                    {tx('Turn', 'Tur')} #{turn.turnIndex}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-400 whitespace-nowrap">
                    <Clock className="h-3 w-3" />+{formatDurationMs(turn.offsetMs, locale)} (
                    {formatDurationMs(turn.durationMs, locale)})
                  </span>
                  <span className="font-mono text-xs font-medium text-white">
                    {turn.model}
                  </span>
                  <AccuracyBadge accuracy={turn.tokenAccuracy} />
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums whitespace-nowrap">
                  <span className="rounded border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-[11px] text-teal-300">
                    Cache {formatPercent(turn.cacheHitRatio, 0)}
                  </span>
                  {isSpike && (
                    <span className="inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-500/20 px-2 py-0.5 text-[11px] font-bold text-rose-200">
                      <Flame className="h-3 w-3 text-rose-400" />
                      {turn.spikeRatio.toFixed(1)}x {tx('Spike', 'Sıçrama')}
                    </span>
                  )}
                  <span className="font-bold text-white">
                    {formatCompactNumber(turn.tokens.totalTokens)} tok
                  </span>
                </div>
              </div>

              {turn.summary && (
                <p className="text-xs leading-relaxed text-zinc-300">
                  {turn.summary}
                </p>
              )}

              {/* 5D Micro Numbers */}
              <div className="flex flex-wrap gap-3 font-mono text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                <span className="text-sky-300">
                  Uncached: {formatCompactNumber(turn.tokens.uncachedInputTokens)}
                </span>
                <span className="text-teal-300">
                  Cached: {formatCompactNumber(turn.tokens.cachedInputTokens)}
                </span>
                <span className="text-amber-300">
                  Output: {formatCompactNumber(turn.tokens.outputTokens)}
                </span>
                {turn.tokens.reasoningTokens > 0 && (
                  <span className="text-rose-300">
                    Reasoning: {formatCompactNumber(turn.tokens.reasoningTokens)}
                  </span>
                )}
                <span className="ml-auto text-sky-200">
                  {tx('Shadow:', 'Gölge:')} {formatUsd(turn.shadowApiValueUsd)}
                </span>
              </div>

              {/* Tool Calls */}
              {turn.toolCalls.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
                  <Wrench className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                  {turn.toolCalls.map((tc, idx) => (
                    <span
                      key={`${turn.id}-tc-${idx}`}
                      title={tc.summary ?? tc.name}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                        tc.status === 'error'
                          ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                          : 'border-white/[0.08] bg-[#111318] text-zinc-200'
                      }`}
                    >
                      {tc.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Agent Handoffs */}
      {handoffs.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-cyan-300">
            {tx('Subagent Handoffs', 'Alt Ajan Görev Devirleri')} ({handoffs.length})
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {handoffs.map((h, i) => (
              <div
                key={`${h.childAgentId}-${i}`}
                className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#171a21] p-3 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ArrowRight className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                  <div className="truncate">
                    <span className="font-semibold text-white">
                      {h.childAgentName}
                    </span>
                    <span className="block text-[11px] text-zinc-400">
                      {h.role} · {h.model}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Correlated Git Commits */}
      {correlatedCommits.length > 0 && (
        <div className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
            <GitCommit className="h-3.5 w-3.5" />
            {tx('Correlated Git Commits', 'İlişkili Git Commitleri')} ({correlatedCommits.length})
          </h3>
          <div className="space-y-2">
            {correlatedCommits.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#171a21] p-3 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                    {c.shortHash}
                  </span>
                  <span className="truncate font-medium text-white">
                    {c.subject}
                  </span>
                </div>
                <span className="font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0">
                  <span className="text-emerald-400">+{c.insertions}</span>{' '}
                  <span className="text-rose-400">-{c.deletions}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
