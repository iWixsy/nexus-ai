import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  PLATFORMS,
  formatCompactNumber,
  formatPercent,
  formatUsd,
  type BreakdownRow,
  type DateRangePreset,
  type TokenAccuracy,
  type TokenAnalyticsResponse,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  Activity,
  Sparkles,
  Filter,
  RotateCcw,
  Layers,
  Zap,
  ArrowUpRight,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  escapeHtml,
  formatDateTimeTR,
  getPlatformLabel,
  SPECTRUM_5D_COLORS,
} from '../lib/format';
import { Link } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { AccuracyBadge } from '../components/ui/Badges';
import { Spectrum5DBar } from '../components/ui/Spectrum5DBar';
import { EChartBox } from '../components/charts/EChartBox';

type Granularity = 'hour' | 'day' | 'week' | 'month';
type BreakdownTab = 'model' | 'platform' | 'project' | 'agent' | 'topTasks';

export function AnalyticsPage() {
  const { locale, tx } = useI18n();
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [granularity, setGranularity] = useState<Granularity>('day');
  const [platform, setPlatform] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [projectSlug, setProjectSlug] = useState<string>('');
  const [accuracy, setAccuracy] = useState<'ALL' | TokenAccuracy>('ALL');
  const [activeTab, setActiveTab] = useState<BreakdownTab>('model');

  const params = useMemo(
    () => ({
      range,
      granularity,
      platform: platform || undefined,
      model: model || undefined,
      projectSlug: projectSlug || undefined,
      accuracy,
    }),
    [range, granularity, platform, model, projectSlug, accuracy],
  );

  const analyticsQuery = useQuery({
    queryKey: queryKeys.analytics(params),
    queryFn: () =>
      apiRequest<TokenAnalyticsResponse>(
        `${API_ENDPOINTS.analytics}${buildQueryString(params)}`,
      ),
  });

  const data = analyticsQuery.data;

  const resetFilters = () => {
    setRange('30d');
    setGranularity('day');
    setPlatform('');
    setModel('');
    setProjectSlug('');
    setAccuracy('ALL');
  };

  const chartOption = useMemo<EChartsOption>(() => {
    const series = data?.series ?? [];
    const labels = series.map((s) =>
      granularity === 'hour' ? s.bucket.slice(11, 16) || s.bucket : s.bucket,
    );
    const totalLabel = tx('Total', 'Toplam');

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
          const b = series[idx];
          if (!b) return '';
          return [
            `<div style="font-family:IBM Plex Mono,monospace;font-weight:600;margin-bottom:6px;">${escapeHtml(b.bucket)}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:14px;"><span>${escapeHtml(totalLabel)}:</span><strong style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(b.totalTokens)}</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:14px;color:#38bdf8;"><span>Uncached:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(b.uncachedInputTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:14px;color:#14b8a6;"><span>Cached Hit:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(b.cachedInputTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:14px;color:#eab308;"><span>Cache Write:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(b.cacheWriteTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:14px;color:#f59e0b;"><span>Output:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(b.outputTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:14px;color:#fb7185;"><span>Reasoning:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(b.reasoningTokens)}</span></div>`,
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
      grid: { left: 48, right: 16, top: 36, bottom: 28 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: 'rgba(255,255,255,0.1)' } },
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
          stack: 'spec',
          barMaxWidth: 24,
          itemStyle: { color: SPECTRUM_5D_COLORS.uncachedInput },
          data: series.map((s) => s.uncachedInputTokens),
        },
        {
          name: 'Cached',
          type: 'bar',
          stack: 'spec',
          barMaxWidth: 24,
          itemStyle: { color: SPECTRUM_5D_COLORS.cachedInput },
          data: series.map((s) => s.cachedInputTokens),
        },
        {
          name: 'Cache Write',
          type: 'bar',
          stack: 'spec',
          barMaxWidth: 24,
          itemStyle: { color: SPECTRUM_5D_COLORS.cacheWrite },
          data: series.map((s) => s.cacheWriteTokens),
        },
        {
          name: 'Output',
          type: 'bar',
          stack: 'spec',
          barMaxWidth: 24,
          itemStyle: { color: SPECTRUM_5D_COLORS.output },
          data: series.map((s) => s.outputTokens),
        },
        {
          name: 'Reasoning',
          type: 'bar',
          stack: 'spec',
          barMaxWidth: 24,
          itemStyle: {
            color: SPECTRUM_5D_COLORS.reasoning,
            borderRadius: [3, 3, 0, 0],
          },
          data: series.map((s) => s.reasoningTokens),
        },
      ],
    };
  }, [data?.series, granularity, locale, tx]);

  const currentRows: BreakdownRow[] = useMemo(() => {
    if (!data) return [];
    switch (activeTab) {
      case 'model':
        return data.byModel;
      case 'platform':
        return data.byPlatform;
      case 'project':
        return data.byProject;
      case 'agent':
        return data.byAgent;
      default:
        return [];
    }
  }, [data, activeTab]);

  return (
    <div className="space-y-6">
      {/* Spectrometer Header & Multi-Axis Filter Rack */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-teal-500/35 bg-teal-500/10 text-teal-400">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                  {tx('Token Spectrometry & Prompt Cache Analyzer', 'Token Spektrometri & Prompt Cache Analizörü')}
                </h1>
                <span className="rounded border border-teal-500/30 bg-teal-500/15 px-2 py-0.5 font-mono text-[11px] text-teal-300">
                  SPECTRUM LAB
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                {tx(
                  'Hourly/daily/weekly/monthly 5D wavelength analysis, EXACT vs EST. accuracy split, and cache efficiency.',
                  'Saatlik/günlük/haftalık/aylık 5D dalga boyu analizi, EXACT vs EST. doğruluk ayrımı ve önbellek verimliliği.',
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 self-start rounded-xl border border-white/[0.08] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-teal-500/35 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5 text-teal-400" />
            {tx('Reset Filters', 'Filtreleri Sıfırla')}
          </button>
        </div>

        {/* Filter Rack */}
        <div className="grid grid-cols-1 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-2 lg:grid-cols-6">
          {/* Range */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              {tx('Time Range', 'Zaman Aralığı')}
            </label>
            <select
              value={range}
              onChange={(e) => setRange(e.target.value as DateRangePreset)}
              className="w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white focus:border-teal-500/50 focus:outline-none"
            >
              <option value="today">{tx('Today', 'Bugün')}</option>
              <option value="7d">{tx('Last 7 Days', 'Son 7 Gün')}</option>
              <option value="30d">{tx('Last 30 Days', 'Son 30 Gün')}</option>
              <option value="90d">{tx('Last 90 Days', 'Son 90 Gün')}</option>
            </select>
          </div>

          {/* Granularity */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              {tx('Granularity', 'Kırılım Hassasiyeti')}
            </label>
            <div className="grid grid-cols-4 rounded-xl border border-white/[0.08] bg-[#09090b] p-1">
              {(
                [
                  { id: 'hour', label: tx('Hour', 'Saat') },
                  { id: 'day', label: tx('Day', 'Gün') },
                  { id: 'week', label: tx('Week', 'Hafta') },
                  { id: 'month', label: tx('Mo', 'Ay') },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGranularity(g.id)}
                  className={`rounded-lg py-1 text-[11px] font-medium transition-colors ${
                    granularity === g.id
                      ? 'bg-teal-500 text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {/* Platform */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              {tx('Platform Source', 'Platform Kaynağı')}
            </label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white focus:border-teal-500/50 focus:outline-none"
            >
              <option value="">{tx('All Platforms', 'Tüm Platformlar')}</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {getPlatformLabel(p, locale)}
                </option>
              ))}
            </select>
          </div>

          {/* Model */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              {tx('Model Filter', 'Model Filtresi')}
            </label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gemini, gpt..."
              className="w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-teal-500/50 focus:outline-none"
            />
          </div>

          {/* Project Slug */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              {tx('Workspace (Slug)', 'Çalışma Alanı (Slug)')}
            </label>
            <input
              type="text"
              value={projectSlug}
              onChange={(e) => setProjectSlug(e.target.value)}
              placeholder="my-app..."
              className="w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-teal-500/50 focus:outline-none"
            />
          </div>

          {/* Accuracy */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              {tx('Measurement Accuracy', 'Ölçüm Doğruluğu')}
            </label>
            <select
              value={accuracy}
              onChange={(e) =>
                setAccuracy(e.target.value as 'ALL' | TokenAccuracy)
              }
              className="w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white focus:border-teal-500/50 focus:outline-none"
            >
              <option value="ALL">{tx('All (EXACT + EST.)', 'Tümü (EXACT + EST.)')}</option>
              <option value="EXACT">{tx('EXACT Only (Verified API)', 'Yalnızca EXACT (Kesin API)')}</option>
              <option value="ESTIMATED_TOKENIZER">
                {tx('EST. Only (ZIP Estimate)', 'Yalnızca EST. (ZIP Tahmini)')}
              </option>
            </select>
          </div>
        </div>

        {(projectSlug || model) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 text-xs">
            <span className="font-mono text-[11px] text-zinc-400">
              {tx('Cross-Filter View:', 'Çapraz Görünüm:')}
            </span>
            {projectSlug && (
              <button
                type="button"
                onClick={() => setProjectSlug('')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-1 font-mono text-[11px] text-teal-200 hover:bg-teal-500/20"
              >
                <span>
                  {tx(`Project: ${projectSlug} × Models`, `Seçili Proje: ${projectSlug} × Model Kırılımı`)}
                </span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
            {model && (
              <button
                type="button"
                onClick={() => setModel('')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-200 hover:bg-amber-500/20"
              >
                <span>
                  {tx(`Model: ${model} × Projects`, `Seçili Model: ${model} × Proje Kırılımı`)}
                </span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </div>
        )}
      </section>

      {analyticsQuery.isLoading ? (
        <InstrumentSkeleton lines={6} heightClass="h-80" />
      ) : analyticsQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Spectrometry Data', 'Spektrometri Verileri Okunamadı')}
          error={analyticsQuery.error}
          onRetry={() => void analyticsQuery.refetch()}
        />
      ) : !data ? (
        <EmptyStatePanel
          title={tx('No Analytics Data Found', 'Analitik Veri Bulunamadı')}
          description={tx('Broaden your filters and try again.', 'Filtreleri genişleterek tekrar deneyin.')}
          actionLabel={tx('Reset Filters', 'Filtreleri Sıfırla')}
          onAction={resetFilters}
        />
      ) : (
        <>
          {/* Wavelength Ribbon + EXACT vs EST. Accuracy Split Meter */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="xl:col-span-8 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-teal-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {tx('5D Token Wavelength Summary', '5D Token Dalga Boyu Özeti')}
                  </h2>
                </div>
                <span className="font-mono text-sm font-bold tabular-nums whitespace-nowrap text-teal-300">
                  {tx('Total:', 'Toplam:')} {formatCompactNumber(data.totals.totalTokens)}{' '}
                  {tx('tokens', 'token')}
                </span>
              </div>
              <Spectrum5DBar tokens={data.totals} />
            </section>

            {/* Accuracy Split Bar (EXACT vs EST.) */}
            <section className="xl:col-span-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Accuracy Balance', 'Ölçüm Doğruluk Dengesi')}
                  </h2>
                  <span className="font-mono text-xs font-semibold text-teal-300 tabular-nums whitespace-nowrap">
                    {formatPercent(data.accuracySplit.exactRatio)} {tx('Exact', 'Kesin')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-zinc-400">
                  {locale === 'en' ? (
                    <>
                      Direct telemetry (<code className="text-teal-300">EXACT</code>) vs. ZIP export tokenizer estimate (<code className="text-amber-300">EST.</code>).
                    </>
                  ) : (
                    <>
                      Doğrudan telemetri (<code className="text-teal-300">EXACT</code>) ile ZIP dışa aktarım tahmini (<code className="text-amber-300">EST.</code>) oranı.
                    </>
                  )}
                </p>
              </div>

              <div className="mt-4 space-y-2.5">
                <div className="flex h-3 w-full overflow-hidden rounded-full border border-white/[0.08] bg-[#09090b]">
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(0, data.accuracySplit.exactRatio * 100))}%`,
                    }}
                    className="bg-teal-400 transition-all"
                  />
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(0, (1 - data.accuracySplit.exactRatio) * 100))}%`,
                    }}
                    className="bg-amber-400 transition-all"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-teal-500/20 bg-[#171a21] p-2.5">
                    <div className="flex items-center justify-between">
                      <AccuracyBadge accuracy="EXACT" />
                      <span className="font-mono text-xs font-semibold tabular-nums whitespace-nowrap text-white">
                        {formatCompactNumber(data.accuracySplit.exactTokens)}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-amber-500/20 bg-[#171a21] p-2.5">
                    <div className="flex items-center justify-between">
                      <AccuracyBadge accuracy="ESTIMATED_TOKENIZER" />
                      <span className="font-mono text-xs font-semibold tabular-nums whitespace-nowrap text-white">
                        {formatCompactNumber(data.accuracySplit.estimatedTokens)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Dedicated Prompt Cache Savings Analyzer Laboratory */}
          <section className="rounded-2xl border border-teal-500/25 bg-[#111318] p-5">
            <div className="flex flex-col gap-2 border-b border-white/[0.08] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-teal-500/35 bg-teal-500/15 text-teal-300">
                  <Zap className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Prompt Cache Savings Analyzer', 'Prompt Cache Tasarruf Analizörü')}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {tx(
                      'Net efficiency gain between unoptimized raw input list cost and realized cached shadow value.',
                      'Önbellek olmasaydı ödenecek ham girdi maliyeti ile gerçek gölge değer arasındaki net verimlilik kazancı.',
                    )}
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center gap-2 rounded-xl border border-teal-500/30 bg-teal-500/10 px-3 py-1.5">
                <span className="text-xs text-teal-200">
                  {tx('Cache Hit Ratio:', 'Cache İsabet Oranı:')}
                </span>
                <span className="font-mono text-sm font-bold tabular-nums whitespace-nowrap text-teal-300">
                  {formatPercent(data.cacheAnalyzer.cacheHitRatio)}
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* 3 Financial Comparison Plates */}
              <div className="lg:col-span-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
                  <span className="text-xs text-zinc-400">
                    {tx('Without Prompt Cache', 'Önbelleksiz Olsaydı')}
                  </span>
                  <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums whitespace-nowrap text-zinc-300 line-through decoration-rose-400/60">
                    {formatUsd(data.cacheAnalyzer.unoptimizedShadowUsd)}
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-500">
                    {tx('If all input tokens were billed uncached', 'Tüm girdi ham fiyattan ücretlendirilseydi')}
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
                  <span className="text-xs text-sky-300">
                    {tx('Realized Shadow Value', 'Gerçekleşen Gölge Değer')}
                  </span>
                  <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums whitespace-nowrap text-white">
                    {formatUsd(data.cacheAnalyzer.actualShadowUsd)}
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-500">
                    {tx('Includes cache discounts & write overhead', 'Cache indirimi ve yazım bedeli dahil')}
                  </p>
                </div>

                <div className="rounded-xl border border-teal-500/35 bg-teal-500/[0.08] p-4">
                  <span className="text-xs font-semibold text-teal-300">
                    {tx('Net Cache Savings', 'Net Cache Tasarrufu')}
                  </span>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums whitespace-nowrap text-teal-300">
                    +{formatUsd(data.cacheAnalyzer.netSavedUsd)}
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] text-teal-200/80 whitespace-nowrap">
                    {formatCompactNumber(data.cacheAnalyzer.cachedInputTokens)} cached tok
                  </p>
                </div>
              </div>

              {/* Per-Model Cache Leaderboard */}
              <div className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs font-medium text-zinc-300">
                  <span>{tx('Top Models by Cache Savings', 'Model Bazlı Cache Tasarruf Liderleri')}</span>
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                </div>
                {data.cacheAnalyzer.byModel.length === 0 ? (
                  <p className="py-4 text-center text-xs text-zinc-500">
                    {tx('No models recorded cache hits yet.', 'Önbellek isabeti kaydeden model bulunmuyor.')}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.cacheAnalyzer.byModel.slice(0, 4).map((m) => (
                      <div
                        key={m.model}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-[#111318] px-3 py-1.5 text-xs"
                      >
                        <span className="font-mono text-zinc-200 truncate">
                          {m.model}
                        </span>
                        <div className="flex items-center gap-3 font-mono tabular-nums whitespace-nowrap shrink-0">
                          <span className="text-zinc-400">
                            {formatPercent(m.hitRatio)}
                          </span>
                          <span className="font-semibold text-teal-300">
                            +{formatUsd(m.savedUsd)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 5D Stacked Time Series Chart */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {tx(
                    `Time-Series 5D Stacked Spectrum (${granularity.toUpperCase()})`,
                    `Zaman Serisi 5D Yığılmış Spektrum (${granularity.toUpperCase()})`,
                  )}
                </h2>
                <p className="text-xs text-zinc-400">
                  {tx(
                    'Volumetric comparison of token layers across each time bucket',
                    'Her zaman dilimindeki token katmanlarının hacimsel karşılaştırması',
                  )}
                </p>
              </div>
              <span className="font-mono text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                {data.series.length} {tx('data points', 'veri noktası')}
              </span>
            </div>

            {data.series.length === 0 ? (
              <EmptyStatePanel
                title={tx('No Time-Series Data', 'Zaman Serisi Verisi Yok')}
                description={tx(
                  'No token records matched the selected filters.',
                  'Seçili filtrelere uyan token kaydı bulunamadı.',
                )}
                actionLabel={tx('Reset Filters', 'Filtreleri Sıfırla')}
                onAction={resetFilters}
              />
            ) : (
              <EChartBox
                option={chartOption}
                height={320}
                ariaLabel={tx(
                  '5D token analytics stacked time-series chart',
                  '5D token analitiği zaman serisi yığılmış grafik',
                )}
              />
            )}
          </section>

          {/* Comparative Multi-Tab Breakdown Table */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#171a21] px-5 py-3.5">
              <div
                role="tablist"
                aria-label={tx('Breakdown dimension tabs', 'Karşılaştırma boyutu sekmeleri')}
                className="flex flex-wrap gap-1.5"
              >
                {(
                  [
                    { id: 'model', label: `${tx('Models', 'Modeller')} (${data.byModel.length})` },
                    { id: 'platform', label: `${tx('Platforms', 'Platformlar')} (${data.byPlatform.length})` },
                    { id: 'project', label: `${tx('Projects', 'Projeler')} (${data.byProject.length})` },
                    { id: 'agent', label: `${tx('Agents', 'Ajanlar')} (${data.byAgent.length})` },
                    { id: 'topTasks', label: `${tx('Top Heavy Tasks', 'En Yoğun Görevler')} (${data.topTasks.length})` },
                  ] as const
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border border-teal-500/40 bg-teal-500/15 text-teal-200 font-semibold'
                          : 'border border-transparent text-zinc-400 hover:bg-[#1e222b] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                <Filter className="h-3.5 w-3.5 text-teal-400" />
                {tx('Sorted by: Total Tokens (Desc)', 'Sıralama: Toplam Token (Azalan)')}
              </span>
            </div>

            {activeTab === 'topTasks' ? (
              data.topTasks.length === 0 ? (
                <div className="p-6">
                  <EmptyStatePanel
                    title={tx('No Task Records Found', 'Görev Kaydı Bulunamadı')}
                    description={tx(
                      'No tasks matched this filter combination.',
                      'Bu filtre kombinasyonu için görev listesi boş.',
                    )}
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.08] bg-[#111318] font-mono text-[11px] text-zinc-400">
                      <tr>
                        <th className="px-5 py-3">{tx('Task Title', 'Görev Başlığı')}</th>
                        <th className="px-4 py-3">{tx('Project', 'Proje')}</th>
                        <th className="px-4 py-3">{tx('Model', 'Model')}</th>
                        <th className="px-4 py-3">{tx('Accuracy', 'Doğruluk')}</th>
                        <th className="px-4 py-3 text-right">{tx('Total Tokens', 'Toplam Token')}</th>
                        <th className="px-4 py-3 text-right">{tx('Real API', 'Gerçek API')}</th>
                        <th className="px-4 py-3 text-right">{tx('Shadow Value', 'Gölge Değer')}</th>
                        <th className="px-5 py-3 text-right">{tx('Started', 'Başlangıç')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {data.topTasks.map((t) => (
                        <tr
                          key={t.id}
                          className="transition-colors hover:bg-[#171a21]/80"
                        >
                          <td className="px-5 py-3 font-medium text-white">
                            <Link
                              to={`/tasks?taskId=${encodeURIComponent(t.id)}`}
                              className="inline-flex items-center gap-1 hover:text-teal-300"
                            >
                              <span>{t.title}</span>
                              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-zinc-300">
                            {t.projectName ?? '—'}
                          </td>
                          <td className="px-4 py-3 font-mono text-zinc-300">
                            {t.model}
                          </td>
                          <td className="px-4 py-3">
                            <AccuracyBadge accuracy={t.tokenAccuracy} />
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-amber-300">
                            {formatCompactNumber(t.totalTokens)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap text-zinc-200">
                            {formatUsd(t.realApiCostUsd)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap text-sky-300">
                            {formatUsd(t.shadowApiValueUsd)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-zinc-400 whitespace-nowrap">
                            {formatDateTimeTR(t.startedAt, locale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : currentRows.length === 0 ? (
              <div className="p-6">
                <EmptyStatePanel
                  title={tx('No Breakdown Data', 'Karşılaştırma Verisi Yok')}
                  description={tx(
                    'No rows matched the selected tab and filters.',
                    'Seçili sekme ve filtreler için satır bulunamadı.',
                  )}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/[0.08] bg-[#111318] font-mono text-[11px] text-zinc-400">
                    <tr>
                      <th className="px-5 py-3">{tx('Unit / Name', 'Birim / Ad')}</th>
                      <th className="px-3 py-3 text-right">{tx('Runs', 'İşlem')}</th>
                      <th className="px-3 py-3 text-right">Uncached</th>
                      <th className="px-3 py-3 text-right">Cached</th>
                      <th className="px-3 py-3 text-right">Output</th>
                      <th className="px-3 py-3 text-right">Reasoning</th>
                      <th className="px-3 py-3 text-right">{tx('Total Tokens', 'Toplam Token')}</th>
                      <th className="px-3 py-3 text-right">Cache %</th>
                      <th className="px-3 py-3 text-right">{tx('Real API', 'Gerçek API')}</th>
                      <th className="px-5 py-3 text-right">{tx('Shadow Value', 'Gölge Değer')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {currentRows.map((row) => {
                      const canCrossFilter =
                        (activeTab === 'project' && row.key !== 'unassigned') ||
                        activeTab === 'model';
                      const handleRowCrossFilter = () => {
                        if (activeTab === 'project' && row.key !== 'unassigned') {
                          setProjectSlug(row.key);
                          setActiveTab('model');
                        } else if (activeTab === 'model') {
                          setModel(row.key);
                          setActiveTab('project');
                        }
                      };
                      return (
                        <tr
                          key={row.key}
                          onClick={canCrossFilter ? handleRowCrossFilter : undefined}
                          title={
                            activeTab === 'project' && row.key !== 'unassigned'
                              ? tx('Click to view model breakdown for this project', 'Bu projenin model dağılımını görmek için tıkla')
                              : activeTab === 'model'
                                ? tx('Click to view project breakdown for this model', 'Bu modelin proje dağılımını görmek için tıkla')
                                : undefined
                          }
                          className={`transition-colors hover:bg-[#171a21]/80 ${
                            canCrossFilter ? 'cursor-pointer' : ''
                          }`}
                        >
                          <td className="px-5 py-3">
                            <div className="font-medium text-white">
                              {activeTab === 'platform'
                                ? getPlatformLabel(row.label, locale)
                                : row.label}
                            </div>
                            {row.secondaryLabel && (
                              <div className="text-[11px] text-zinc-500">
                                {row.secondaryLabel}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-zinc-300">
                            {formatCompactNumber(row.count)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-sky-300">
                            {formatCompactNumber(row.tokens.uncachedInputTokens)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-teal-300">
                            {formatCompactNumber(row.tokens.cachedInputTokens)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-amber-300">
                            {formatCompactNumber(row.tokens.outputTokens)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-300">
                            {formatCompactNumber(row.tokens.reasoningTokens)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-white">
                            {formatCompactNumber(row.tokens.totalTokens)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-teal-300">
                            {formatPercent(row.cacheHitRatio)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-amber-200">
                            {formatUsd(row.realApiCostUsd)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap text-sky-300">
                            {formatUsd(row.shadowApiValueUsd)}
                          </td>
                        </tr>
                      );
                    })}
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
