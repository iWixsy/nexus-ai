import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  formatCompactNumber,
  formatDurationMs,
  formatUsd,
  type DateRangePreset,
  type OverviewResponse,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  Calendar,
  Cpu,
  FolderKanban,
  Activity,
  ArrowUpRight,
  Layers,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  escapeHtml,
  formatDateTimeTR,
  formatRelativeTimeTR,
  getPlatformLabel,
  SPECTRUM_5D_COLORS,
} from '../lib/format';
import { Link } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import {
  AccuracyBadge,
  BillingBadge,
  Icon3DBadge,
} from '../components/ui/Badges';
import { Spectrum5DBar } from '../components/ui/Spectrum5DBar';
import { EChartBox } from '../components/charts/EChartBox';
import { FirstRunOnboardingCard } from '../components/onboarding/OnboardingBanner';

export function OverviewPage() {
  const { locale, tx } = useI18n();
  const [rangePreset, setRangePreset] = useState<DateRangePreset>('30d');
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );

  const rangeOptions = useMemo<Array<{ value: DateRangePreset; label: string }>>(
    () => [
      { value: 'today', label: tx('Today', 'Bugün') },
      { value: '7d', label: tx('7D', '7G') },
      { value: '30d', label: tx('30D', '30G') },
      { value: '90d', label: tx('90D', '90G') },
      { value: 'custom', label: tx('Custom', 'Özel') },
    ],
    [tx],
  );

  const queryParams = useMemo(
    () => ({
      range: rangePreset,
      from: rangePreset === 'custom' ? customFrom : undefined,
      to: rangePreset === 'custom' ? customTo : undefined,
    }),
    [rangePreset, customFrom, customTo],
  );

  const overviewQuery = useQuery({
    queryKey: queryKeys.overview(queryParams),
    queryFn: () =>
      apiRequest<OverviewResponse>(
        `${API_ENDPOINTS.overview}${buildQueryString(queryParams)}`,
      ),
  });

  const data = overviewQuery.data;

  const dailyChartOption = useMemo<EChartsOption>(() => {
    const series = data?.dailySeries ?? [];
    const labels = series.map((s) => s.bucket.slice(5));
    const totalLabel = tx('Total Tokens', 'Toplam Token');
    const realApiLabel = tx('Real API', 'Gerçek API');
    const shadowLabel = tx('Shadow Value', 'Gölge Değer');

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#111318',
        borderColor: 'rgba(255,255,255,0.12)',
        textStyle: { color: '#f4f4f6', fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          if (list.length === 0) return '';
          const first = list[0] as { dataIndex?: number; axisValueLabel?: string };
          const idx = first.dataIndex ?? 0;
          const bucket = series[idx];
          if (!bucket) return '';
          return [
            `<div style="font-family:IBM Plex Mono,monospace;font-weight:600;margin-bottom:6px;">${escapeHtml(bucket.bucket)}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span>${escapeHtml(totalLabel)}:</span><strong style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(bucket.totalTokens)}</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;color:#38bdf8;"><span>Uncached:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(bucket.uncachedInputTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;color:#14b8a6;"><span>Cached:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(bucket.cachedInputTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;color:#f59e0b;"><span>Output:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(bucket.outputTokens)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;color:#fb7185;"><span>Reasoning:</span><span style="font-family:IBM Plex Mono,monospace;">${formatCompactNumber(bucket.reasoningTokens)}</span></div>`,
            `<hr style="border-color:rgba(255,255,255,0.08);margin:6px 0;" />`,
            `<div style="display:flex;justify-content:space-between;gap:16px;color:#fcd34d;"><span>${escapeHtml(realApiLabel)}:</span><span style="font-family:IBM Plex Mono,monospace;">${formatUsd(bucket.realApiCostUsd)}</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;color:#7dd3fc;"><span>${escapeHtml(shadowLabel)}:</span><span style="font-family:IBM Plex Mono,monospace;">${formatUsd(bucket.shadowApiValueUsd)}</span></div>`,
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
      grid: { left: 46, right: 16, top: 36, bottom: 28 },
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
          stack: 'tokens5d',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.uncachedInput },
          data: series.map((s) => s.uncachedInputTokens),
        },
        {
          name: 'Cached',
          type: 'bar',
          stack: 'tokens5d',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.cachedInput },
          data: series.map((s) => s.cachedInputTokens),
        },
        {
          name: 'Cache Write',
          type: 'bar',
          stack: 'tokens5d',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.cacheWrite },
          data: series.map((s) => s.cacheWriteTokens),
        },
        {
          name: 'Output',
          type: 'bar',
          stack: 'tokens5d',
          barMaxWidth: 22,
          itemStyle: { color: SPECTRUM_5D_COLORS.output },
          data: series.map((s) => s.outputTokens),
        },
        {
          name: 'Reasoning',
          type: 'bar',
          stack: 'tokens5d',
          barMaxWidth: 22,
          itemStyle: {
            color: SPECTRUM_5D_COLORS.reasoning,
            borderRadius: [3, 3, 0, 0],
          },
          data: series.map((s) => s.reasoningTokens),
        },
      ],
    };
  }, [data?.dailySeries, locale, tx]);

  return (
    <div className="space-y-6">
      <FirstRunOnboardingCard />

      {/* Cockpit Header & Date Filter Bar */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/30 bg-[#171a21]">
            <Icon3DBadge assetKey="telemetry" sizeClass="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {tx('Command Flight Deck', 'Komuta Uçuş Güvertesi')}
              </h1>
              <span className="rounded border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-300">
                5D TELEMETRY
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              {tx(
                'All AI models, agents, workspaces, and dual-ledger cost telemetry in one cockpit.',
                'Tüm yapay zeka modelleri, ajanlar, çalışma alanları ve çift defterli maliyet akışı tek kokpitte.',
              )}
            </p>
          </div>
        </div>

        {/* Date Range Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={tx('Date range selector', 'Tarih aralığı seçici')}
            className="inline-flex rounded-xl border border-white/[0.08] bg-[#09090b] p-1"
          >
            {rangeOptions.map((opt) => {
              const active = rangePreset === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRangePreset(opt.value)}
                  className={`rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                    active
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {rangePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#171a21] px-3 py-1.5">
              <Calendar className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <input
                type="date"
                aria-label={tx('Start date', 'Başlangıç tarihi')}
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="bg-transparent font-mono text-xs text-white focus:outline-none"
              />
              <span className="text-xs text-zinc-500">→</span>
              <input
                type="date"
                aria-label={tx('End date', 'Bitiş tarihi')}
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="bg-transparent font-mono text-xs text-white focus:outline-none"
              />
            </div>
          )}
        </div>
      </section>

      {overviewQuery.isLoading ? (
        <InstrumentSkeleton lines={6} heightClass="h-80" />
      ) : overviewQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Command Overview', 'Komuta Özeti Yüklenemedi')}
          error={overviewQuery.error}
          onRetry={() => void overviewQuery.refetch()}
        />
      ) : !data ? (
        <EmptyStatePanel
          title={tx('No Telemetry Recorded Yet', 'Henüz Telemetri Kaydı Yok')}
          description={tx(
            'Sync local collectors or push your first event via the live Ingest API.',
            'Yerel toplayıcıları senkronize edin veya canlı Ingest API üzerinden ilk olayı gönderin.',
          )}
        />
      ) : (
        <>
          {/* Flight Altitude Horizon Strip */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-center">
              <div className="grid grid-cols-3 gap-3 lg:col-span-5">
                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5">
                  <span className="text-[11px] font-medium text-zinc-400">
                    {tx('Today Altitude', 'Bugün İrtifa')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums whitespace-nowrap text-amber-300 sm:text-2xl">
                    {formatCompactNumber(data.todayTokens)}
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500">
                    {tx('DAILY TOKENS', 'GÜNLÜK TOKEN')}
                  </span>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5">
                  <span className="text-[11px] font-medium text-zinc-400">
                    {tx('This Month', 'Bu Ay Toplam')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums whitespace-nowrap text-sky-300 sm:text-2xl">
                    {formatCompactNumber(data.monthTokens)}
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500">
                    {tx('MONTHLY TOKENS', 'AYLIK TOKEN')}
                  </span>
                </div>

                <div className="rounded-xl border border-amber-500/25 bg-[#171a21] p-3.5">
                  <span className="text-[11px] font-medium text-amber-200/80">
                    {tx('Selected Range', 'Seçili Aralık')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums whitespace-nowrap text-white sm:text-2xl">
                    {formatCompactNumber(data.rangeTokens5D.totalTokens)}
                  </div>
                  <span className="text-[10px] font-mono text-zinc-400 whitespace-nowrap">
                    {data.range.from.slice(5)} → {data.range.to.slice(5)}
                  </span>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-300">
                    {tx('5D Token Spectrum Distribution', '5 Boyutlu Token Spektrum Dağılımı')}
                  </span>
                  <Link
                    to="/analytics"
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                  >
                    {tx('Open Spectrometry', 'Spektrometriye Git')}
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <Spectrum5DBar tokens={data.rangeTokens5D} />
              </div>
            </div>
          </section>

          {/* Asymmetric Cockpit Split: Dual-Ledger Cost Plate + Status/Leader Plates */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Left (7 cols): Strict Dual-Ledger Cost Plate */}
            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <Icon3DBadge assetKey="cost" sizeClass="h-6 w-6" />
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      {tx('Dual-Ledger Cost Architecture', 'Çift Defterli Maliyet Mimarisi (Dual-Ledger)')}
                    </h2>
                    <p className="text-xs text-zinc-400">
                      {tx(
                        'Real variable API billing is strictly isolated from subscription shadow value.',
                        'Gerçek API faturası ile sabit abonelik gölge değeri birbirine asla karıştırılmaz.',
                      )}
                    </p>
                  </div>
                </div>
                <Link
                  to="/costs"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#171a21] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-amber-500/30 hover:text-amber-300"
                >
                  {tx('Finance Ledger', 'Finans Defteri')}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Ledger A: Real Variable API Bill */}
                <div className="rounded-xl border border-amber-500/25 bg-[#171a21] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-200">
                      {tx('Real Variable API Bill', 'Gerçek Değişken API Faturası')}
                    </span>
                    <BillingBadge mode="API_BILLED" />
                  </div>
                  <div className="mt-3 font-mono text-3xl font-bold tabular-nums whitespace-nowrap text-white">
                    {formatUsd(data.costs.realApiCostUsd)}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {tx(
                      'Actual pay-as-you-go spend billed directly to your API keys.',
                      'Kullandıkça ödenen doğrudan API anahtarlarının cebinizden çıkan gerçek değişken tutarı.',
                    )}
                  </p>
                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-xs">
                    <span className="text-zinc-400">
                      {tx('Fixed Subscriptions (Mo):', 'Sabit Abonelik Gideri (Ay):')}
                    </span>
                    <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-zinc-200">
                      {formatUsd(data.costs.subscriptionFixedMonthlyUsd)}
                      {tx('/mo', '/ay')}
                    </span>
                  </div>
                </div>

                {/* Ledger B: Shadow API Equivalent Value */}
                <div className="rounded-xl border border-sky-500/25 bg-[#171a21] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-sky-200">
                      {tx('Shadow API Value', 'Shadow API Value (Gölge Eşdeğeri)')}
                    </span>
                    <BillingBadge mode="SUBSCRIPTION_QUOTA" />
                  </div>
                  <div className="mt-3 font-mono text-3xl font-bold tabular-nums whitespace-nowrap text-sky-300">
                    {formatUsd(data.costs.shadowApiValueUsd)}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {tx(
                      'Equivalent API list-price value of work produced under your fixed subscriptions (Pro/Max/IDE).',
                      'Sabit abonelik kotalarınızla (Pro/Max/IDE) üretilen işin liste API fiyatlarıyla parasal karşılığı.',
                    )}
                  </p>
                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-xs">
                    <span className="text-teal-300/90">
                      {tx('Prompt Cache Savings:', 'Prompt Cache Tasarrufu:')}
                    </span>
                    <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-teal-300">
                      +{formatUsd(data.costs.cacheSavedShadowUsd)}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* Right (5 cols): Task & Agent Tactical Matrix + Top Model/Project Plates */}
            <section className="xl:col-span-5 grid grid-cols-1 gap-4">
              {/* Tactical Status Matrix */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-zinc-300 flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5 text-sky-400" />
                    {tx('Task & Active Agent Status Matrix', 'Görev & Aktif Ajan Durum Matrisi')}
                  </span>
                  <Link
                    to="/agents"
                    className="font-mono text-[11px] text-sky-400 hover:text-sky-300"
                  >
                    {tx('Open Hangar →', 'Hangarı Aç →')}
                  </Link>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.06] bg-[#171a21] p-3">
                    <span className="text-[11px] text-zinc-400">
                      {tx('Total Tasks', 'Toplam Görev')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums whitespace-nowrap text-white">
                      {formatCompactNumber(data.tasks.total)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-500/20 bg-[#171a21] p-3">
                    <span className="text-[11px] text-emerald-300/90">
                      {tx('Completed', 'Tamamlanan')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums whitespace-nowrap text-emerald-300">
                      {formatCompactNumber(data.tasks.completed)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-rose-500/20 bg-[#171a21] p-3">
                    <span className="text-[11px] text-rose-300/90">
                      {tx('Failed / Anomaly', 'Hatalı / Anomali')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums whitespace-nowrap text-rose-300">
                      {formatCompactNumber(data.tasks.failed)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-sky-500/25 bg-[#171a21] p-3">
                    <span className="text-[11px] text-sky-300/90">
                      {tx('Active Agents', 'Aktif Ajan')}
                    </span>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums whitespace-nowrap text-sky-300">
                      {data.activeAgentsCount}/{data.totalAgentsCount}
                    </div>
                  </div>
                </div>
              </div>

              {/* Leader Plates: Top Model & Top Project */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Cpu className="h-3.5 w-3.5 text-amber-400" />
                      {tx('Top Model Plate', 'Lider Model Plakası')}
                    </span>
                  </div>
                  {data.topModel ? (
                    <div className="mt-2.5 space-y-1.5">
                      <div
                        className="font-mono text-sm font-semibold text-white truncate"
                        title={data.topModel.model}
                      >
                        {data.topModel.model}
                      </div>
                      <div className="text-xs text-zinc-400">
                        {getPlatformLabel(data.topModel.platform, locale)}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-2 border-t border-white/[0.06] font-mono text-xs tabular-nums">
                        <span className="text-amber-300 whitespace-nowrap">
                          {formatCompactNumber(data.topModel.totalTokens)} tok
                        </span>
                        <span className="text-sky-300 whitespace-nowrap">
                          {formatUsd(data.topModel.shadowApiValueUsd)} {tx('shadow', 'gölge')}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-zinc-500">{tx('No data', 'Veri yok')}</p>
                  )}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4 relative overflow-hidden">
                  {data.topProject && (
                    <span
                      className="absolute left-0 top-0 bottom-0 w-1"
                      style={{ backgroundColor: data.topProject.colorHex }}
                      aria-hidden="true"
                    />
                  )}
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <FolderKanban className="h-3.5 w-3.5 text-sky-400" />
                      {tx('Top Workspace', 'Lider Çalışma Alanı')}
                    </span>
                  </div>
                  {data.topProject ? (
                    <div className="mt-2.5 space-y-1.5">
                      <Link
                        to={`/projects/${data.topProject.slug}`}
                        className="inline-flex items-center gap-1 text-sm font-semibold text-white hover:text-amber-300"
                      >
                        {data.topProject.name}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                      <div className="text-xs text-zinc-400">
                        {formatCompactNumber(data.topProject.taskCount)}{' '}
                        {tx('logged tasks', 'kayıtlı görev')}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-2 border-t border-white/[0.06] font-mono text-xs tabular-nums">
                        <span className="text-white whitespace-nowrap">
                          {formatCompactNumber(data.topProject.totalTokens)} {tx('tokens', 'token')}
                        </span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] whitespace-nowrap shrink-0"
                          style={{
                            backgroundColor: `${data.topProject.colorHex}22`,
                            color: data.topProject.colorHex,
                          }}
                        >
                          {tx('ACTIVE LEADER', 'AKTİF LİDER')}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-zinc-500">{tx('No data', 'Veri yok')}</p>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Bottom Deck: Daily 5D Telemetry Chart + Recent Real Activities */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="xl:col-span-8 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Daily 5D Token Consumption Altitude', 'Günlük 5D Token Tüketim İrtifası')}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {tx(
                      'Uncached input, cached hit, cache write, output, and reasoning layers',
                      'Ham girdi, önbellek isabeti, önbellek yazımı, çıktı ve derin düşünme katmanları',
                    )}
                  </p>
                </div>
                <span className="font-mono text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                  {data.dailySeries.length} {tx('day buckets', 'gün dilimi')}
                </span>
              </div>

              {data.dailySeries.length === 0 ? (
                <EmptyStatePanel
                  title={tx('No Daily Series in Selected Range', 'Seçili Aralıkta Günlük Seri Yok')}
                  description={tx(
                    'Choose a wider date range to inspect the 5D daily time series.',
                    'Farklı bir tarih aralığı seçerek 5D zaman serisini görüntüleyebilirsiniz.',
                  )}
                />
              ) : (
                <EChartBox
                  option={dailyChartOption}
                  height={310}
                  ariaLabel={tx(
                    'Daily 5D token consumption stacked bar chart',
                    'Günlük 5D token tüketim yığılmış çubuk grafiği',
                  )}
                />
              )}
            </section>

            <section className="xl:col-span-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 flex flex-col">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Recent Real Activities', 'Son Gerçek Aktiviteler')}
                  </h2>
                </div>
                <Link
                  to="/live"
                  className="font-mono text-xs text-emerald-400 hover:text-emerald-300"
                >
                  {tx('Live Stream →', 'Canlı Akış →')}
                </Link>
              </div>

              {data.recentActivities.length === 0 ? (
                <EmptyStatePanel
                  title={tx('No Activity Records', 'Aktivite Kaydı Yok')}
                  description={tx(
                    'No session turns or Git events have been recorded yet.',
                    'Henüz kaydedilmiş bir oturum adımı veya Git olayı bulunmuyor.',
                  )}
                />
              ) : (
                <div className="space-y-2.5 overflow-y-auto max-h-[315px] pr-1">
                  {data.recentActivities.slice(0, 10).map((act) => (
                    <div
                      key={act.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171a21] p-3 transition-colors hover:border-white/[0.14]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <AccuracyBadge accuracy={act.tokenAccuracy} />
                            <span className="text-xs font-semibold text-white line-clamp-1">
                              {act.title}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-zinc-400 line-clamp-1">
                            {act.projectName ? `${act.projectName} · ` : ''}
                            {act.model ?? getPlatformLabel(act.platform, locale)}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono text-xs font-semibold tabular-nums whitespace-nowrap text-amber-300">
                            {act.totalTokens !== null
                              ? `${formatCompactNumber(act.totalTokens)} tok`
                              : tx('EVENT', 'OLAY')}
                          </div>
                          <div
                            title={formatDateTimeTR(act.occurredAt, locale)}
                            className="mt-0.5 font-mono text-[10px] text-zinc-500 whitespace-nowrap"
                          >
                            {formatRelativeTimeTR(act.occurredAt, locale)}
                          </div>
                        </div>
                      </div>
                      {(act.durationMs !== null || act.shadowApiValueUsd > 0) && (
                        <div className="mt-2 flex items-center justify-between border-t border-white/[0.05] pt-1.5 font-mono text-[10px] text-zinc-400 tabular-nums whitespace-nowrap">
                          <span>
                            {tx('Duration:', 'Süre:')} {formatDurationMs(act.durationMs, locale)}
                          </span>
                          <span>
                            {act.billingMode === 'API_BILLED'
                              ? `API: ${formatUsd(act.realApiCostUsd)}`
                              : `${tx('Shadow:', 'Gölge:')} ${formatUsd(act.shadowApiValueUsd)}`}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
