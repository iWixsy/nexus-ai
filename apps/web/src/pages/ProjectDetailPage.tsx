import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  formatCompactNumber,
  formatDurationMs,
  formatUsd,
  type ProjectDetailResponse,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  ArrowLeft,
  GitCommit,
  FolderSearch,
  ArrowUpRight,
  Cpu,
  Bot,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import { formatDateTimeTR, SPECTRUM_5D_COLORS } from '../lib/format';
import { Link } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { AccuracyBadge, TaskStatusBadge } from '../components/ui/Badges';
import { Spectrum5DBar } from '../components/ui/Spectrum5DBar';
import { EChartBox } from '../components/charts/EChartBox';

export function ProjectDetailPage({ slug }: { slug: string }) {
  const { locale, tx } = useI18n();
  const detailQuery = useQuery({
    queryKey: queryKeys.projectDetail(slug),
    queryFn: () =>
      apiRequest<ProjectDetailResponse>(
        `${API_ENDPOINTS.projects}/${encodeURIComponent(slug)}`,
      ),
  });

  const data = detailQuery.data;

  const dailyOption = useMemo<EChartsOption>(() => {
    const series = data?.dailySeries ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#111318',
        borderColor: 'rgba(255,255,255,0.12)',
        textStyle: { color: '#f4f4f6', fontSize: 12 },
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
        data: series.map((s) => s.bucket.slice(5)),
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
          formatter: (v: number) => formatCompactNumber(v),
        },
      },
      series: [
        {
          name: 'Uncached',
          type: 'bar',
          stack: 'p',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.uncachedInput },
          data: series.map((s) => s.uncachedInputTokens),
        },
        {
          name: 'Cached',
          type: 'bar',
          stack: 'p',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.cachedInput },
          data: series.map((s) => s.cachedInputTokens),
        },
        {
          name: 'Output',
          type: 'bar',
          stack: 'p',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.output },
          data: series.map((s) => s.outputTokens),
        },
        {
          name: 'Reasoning',
          type: 'bar',
          stack: 'p',
          barMaxWidth: 22,
          itemStyle: {
            color: SPECTRUM_5D_COLORS.reasoning,
            borderRadius: [3, 3, 0, 0],
          },
          data: series.map((s) => s.reasoningTokens),
        },
      ],
    };
  }, [data?.dailySeries, locale]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          to="/projects"
          className="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-white/[0.2] hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          {tx('Back to All Workspaces', 'Tüm Çalışma Alanlarına Dön')}
        </Link>
      </div>

      {detailQuery.isLoading ? (
        <InstrumentSkeleton lines={6} heightClass="h-80" />
      ) : detailQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Project Telemetry', 'Proje Telemetrisi Yüklenemedi')}
          error={detailQuery.error}
          onRetry={() => void detailQuery.refetch()}
        />
      ) : !data ? (
        <EmptyStatePanel
          title={tx('Project Not Found', 'Proje Bulunamadı')}
          description={tx(
            'No project workspace matched this URL slug.',
            'Bu URL slug ile eşleşen bir proje kaydı bulunmuyor.',
          )}
        />
      ) : (
        <>
          {/* Project Identity Banner */}
          <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111318] p-6">
            <span
              className="absolute left-0 top-0 bottom-0 w-2"
              style={{ backgroundColor: data.project.colorHex }}
              aria-hidden="true"
            />
            <div className="space-y-4 pl-2">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-xl font-bold tracking-tight text-white">
                      {data.project.name}
                    </h1>
                    <span className="rounded border border-white/[0.1] bg-[#171a21] px-2 py-0.5 font-mono text-xs text-zinc-300">
                      /{data.project.slug}
                    </span>
                  </div>
                  {data.project.description && (
                    <p className="mt-1 text-sm text-zinc-400">
                      {data.project.description}
                    </p>
                  )}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <FolderSearch className="h-3.5 w-3.5 text-zinc-500" />
                    {data.project.pathMatchers.map((m) => (
                      <span
                        key={m}
                        className="rounded border border-white/[0.08] bg-[#171a21] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
                    <span className="text-[11px] text-zinc-400">
                      {tx('Total Tokens', 'Toplam Token')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-white">
                      {formatCompactNumber(data.project.tokens5D.totalTokens)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
                    <span className="text-[11px] text-zinc-400">
                      {tx('Shadow Value', 'Gölge Değer')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-sky-300">
                      {formatUsd(data.project.shadowApiValueUsd)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
                    <span className="text-[11px] text-zinc-400">
                      {tx('Tasks / Commits', 'Görev / Commit')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-emerald-300">
                      {data.project.taskCount} / {data.project.commitCount}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
                    <span className="text-[11px] text-zinc-400">
                      {tx('Total Duration', 'Toplam Süre')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-amber-300">
                      {formatDurationMs(data.project.totalDurationMs, locale)}
                    </div>
                  </div>
                </div>
              </div>

              <Spectrum5DBar tokens={data.project.tokens5D} />
            </div>
          </section>

          {/* Daily Chart + Models & Agents */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
              <h2 className="mb-3 text-sm font-semibold text-white">
                {tx('Daily 5D Workspace Consumption', 'Proje Günlük 5D Tüketim Grafiği')}
              </h2>
              {data.dailySeries.length === 0 ? (
                <EmptyStatePanel
                  title={tx('No Daily Series', 'Günlük Seri Yok')}
                  description={tx(
                    'No daily time-series activity has been recorded for this workspace yet.',
                    'Bu çalışma alanı için henüz günlük zaman serisi oluşmadı.',
                  )}
                />
              ) : (
                <EChartBox
                  option={dailyOption}
                  height={270}
                  ariaLabel={tx(
                    `${data.project.name} daily token consumption chart`,
                    `${data.project.name} günlük token tüketim grafiği`,
                  )}
                />
              )}
            </section>

            <section className="xl:col-span-5 grid grid-cols-1 gap-4">
              <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                  <Cpu className="h-3.5 w-3.5 text-amber-400" />
                  {tx('Models Used in Workspace', 'Projede Kullanılan Modeller')} ({data.models.length})
                </h3>
                <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                  {data.models.map((m) => (
                    <div
                      key={m.key}
                      className="flex items-center justify-between rounded-lg border border-white/[0.05] bg-[#171a21] px-3 py-1.5 text-xs"
                    >
                      <span className="font-mono text-white truncate">
                        {m.label}
                      </span>
                      <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-amber-300">
                        {formatCompactNumber(m.tokens.totalTokens)} ({formatUsd(m.shadowApiValueUsd)})
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                  <Bot className="h-3.5 w-3.5 text-cyan-400" />
                  {tx('Agents Active in Workspace', 'Projede Görev Alan Ajanlar')} ({data.agents.length})
                </h3>
                <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                  {data.agents.map((a) => (
                    <div
                      key={a.key}
                      className="flex items-center justify-between rounded-lg border border-white/[0.05] bg-[#171a21] px-3 py-1.5 text-xs"
                    >
                      <span className="text-white truncate">{a.label}</span>
                      <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-cyan-300">
                        {formatCompactNumber(a.tokens.totalTokens)} tok · {a.count} {tx('tasks', 'görev')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>

          {/* Git Commit Correlation Table */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#171a21] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <GitCommit className="h-4 w-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-white">
                  {tx('Git Commit & AI Task Correlation', 'Git Commit & AI Görev Korelasyonu')} ({data.commits.length})
                </h2>
              </div>
              <span className="font-mono text-xs text-zinc-400">
                {tx(
                  'Commits time-window matched to AI coding sessions',
                  'Zaman penceresi eşleşmesiyle AI oturumlarına bağlanan commitler',
                )}
              </span>
            </div>

            {data.commits.length === 0 ? (
              <div className="p-6">
                <EmptyStatePanel
                  title={tx('No Git Commits Found', 'Git Commit Kaydı Bulunamadı')}
                  description={tx(
                    'No commits have been scanned from this workspace local Git repository yet.',
                    'Projenin yerel Git deposunda henüz taranmış commit kaydı yok.',
                  )}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/[0.08] font-mono text-[11px] text-zinc-400">
                    <tr>
                      <th className="px-5 py-3">Commit</th>
                      <th className="px-4 py-3">{tx('Subject', 'Mesaj (Subject)')}</th>
                      <th className="px-4 py-3">{tx('Correlated AI Task', 'İlişkili AI Görevi')}</th>
                      <th className="px-4 py-3 text-right">{tx('Files / Diff', 'Dosya / Değişim')}</th>
                      <th className="px-5 py-3 text-right">{tx('Date', 'Tarih')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {data.commits.map((c) => (
                      <tr key={c.id} className="hover:bg-[#171a21]/80">
                        <td className="px-5 py-3 font-mono text-sky-300 whitespace-nowrap">
                          {c.shortHash}
                        </td>
                        <td className="px-4 py-3 font-medium text-white">
                          {c.subject}
                        </td>
                        <td className="px-4 py-3">
                          {c.correlatedTaskId ? (
                            <Link
                              to={`/tasks?taskId=${encodeURIComponent(c.correlatedTaskId)}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-200 hover:bg-amber-500/20"
                            >
                              <span className="line-clamp-1">
                                {c.correlatedTaskTitle ?? tx('Matched Task', 'Eşleşen Görev')}
                              </span>
                              <ArrowUpRight className="h-3 w-3 shrink-0" />
                            </Link>
                          ) : (
                            <span className="text-zinc-500">
                              {tx('Manual / Unlinked', 'Manuel / Eşleşme yok')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-zinc-400">
                            {c.filesChanged} {tx('files', 'dosya')} ·{' '}
                          </span>
                          <span className="text-emerald-400">+{c.insertions}</span>{' '}
                          <span className="text-rose-400">-{c.deletions}</span>
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-zinc-400 whitespace-nowrap">
                          {formatDateTimeTR(c.committedAt, locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Project Tasks Table */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] overflow-hidden">
            <div className="border-b border-white/[0.08] bg-[#171a21] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                {tx('Recent Workspace AI Tasks', 'Projedeki Son AI Görevleri')} ({data.tasks.length})
              </h2>
            </div>

            {data.tasks.length === 0 ? (
              <div className="p-6">
                <EmptyStatePanel
                  title={tx('No Tasks in This Workspace', 'Bu Projede Görev Kaydı Yok')}
                  description={tx(
                    'Tasks matched by your directory rules will appear here.',
                    'Dizin eşleştiricisiyle yakalanan görevler burada listelenir.',
                  )}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/[0.08] font-mono text-[11px] text-zinc-400">
                    <tr>
                      <th className="px-5 py-3">{tx('Task', 'Görev')}</th>
                      <th className="px-4 py-3">{tx('Status', 'Durum')}</th>
                      <th className="px-4 py-3">Model</th>
                      <th className="px-4 py-3 text-right">{tx('Turns', 'Tur')}</th>
                      <th className="px-4 py-3 text-right">{tx('Total Tokens', 'Toplam Token')}</th>
                      <th className="px-5 py-3 text-right">{tx('Shadow Value', 'Gölge Değer')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {data.tasks.map((t) => (
                      <tr key={t.id} className="hover:bg-[#171a21]/80">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <AccuracyBadge accuracy={t.tokenAccuracy} />
                            <Link
                              to={`/tasks?taskId=${encodeURIComponent(t.id)}`}
                              className="font-medium text-white hover:text-amber-300"
                            >
                              {t.title}
                            </Link>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <TaskStatusBadge status={t.status} />
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-300">
                          {t.primaryModel}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap text-zinc-300">
                          {t.turnCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-amber-300">
                          {formatCompactNumber(t.tokens5D.totalTokens)}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap text-sky-300">
                          {formatUsd(t.shadowApiValueUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
