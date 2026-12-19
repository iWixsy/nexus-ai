import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  BudgetUpdateSchema,
  SubscriptionUpsertSchema,
  formatUsd,
  type CostManagementResponse,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  Save,
  TrendingUp,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  formatYearMonthTR,
  getCurrentYearMonth,
  shiftYearMonth,
} from '../lib/format';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { BillingBadge, Icon3DBadge } from '../components/ui/Badges';
import { EChartBox } from '../components/charts/EChartBox';

export function CostsPage() {
  const { locale, tx } = useI18n();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState<string>(() => getCurrentYearMonth());

  const costsQuery = useQuery({
    queryKey: queryKeys.costs(month),
    queryFn: () =>
      apiRequest<CostManagementResponse>(
        `${API_ENDPOINTS.costs}${buildQueryString({ month })}`,
      ),
  });

  const data = costsQuery.data;

  // Budget Form State
  const [monthlyBudget, setMonthlyBudget] = useState('50');
  const [dailyAlert, setDailyAlert] = useState('5');
  const [shadowTarget, setShadowTarget] = useState('500');
  const [thresholdPct, setThresholdPct] = useState('80');
  const [budgetNotice, setBudgetNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setMonthlyBudget(String(data.budget.monthlyRealApiBudgetUsd));
    setDailyAlert(String(data.budget.dailyRealApiAlertUsd));
    setShadowTarget(String(data.budget.monthlyShadowTargetUsd));
    setThresholdPct(String(data.budget.alertThresholdPercent));
  }, [data]);

  const budgetMutation = useMutation({
    mutationFn: (payload: unknown) =>
      apiRequest(API_ENDPOINTS.costsBudget, { method: 'PUT', body: payload }),
    onSuccess: () => {
      setBudgetNotice(
        tx(
          'Budget caps and alert thresholds updated.',
          'Bütçe limitleri ve uyarı eşikleri güncellendi.',
        ),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.costs(month) });
    },
    onError: (err) => {
      setBudgetNotice(
        err instanceof Error
          ? err.message
          : tx('Failed to save budget settings.', 'Bütçe kaydedilemedi.'),
      );
    },
  });

  const handleSaveBudget = (e: React.FormEvent) => {
    e.preventDefault();
    setBudgetNotice(null);
    const parsed = BudgetUpdateSchema.safeParse({
      monthlyRealApiBudgetUsd: Number(monthlyBudget),
      dailyRealApiAlertUsd: Number(dailyAlert),
      monthlyShadowTargetUsd: Number(shadowTarget),
      alertThresholdPercent: Number(thresholdPct),
    });
    if (!parsed.success) {
      setBudgetNotice(
        parsed.error.issues[0]?.message ?? tx('Invalid budget value', 'Geçersiz bütçe değeri'),
      );
      return;
    }
    budgetMutation.mutate(parsed.data);
  };

  // Subscription Add Form
  const [subName, setSubName] = useState('');
  const [subPlatform, setSubPlatform] = useState('antigravity');
  const [subCost, setSubCost] = useState('20');
  const [subDay] = useState('1');

  const upsertSubMutation = useMutation({
    mutationFn: (payload: unknown) =>
      apiRequest(API_ENDPOINTS.costsSubscriptions, {
        method: 'POST',
        body: payload,
      }),
    onSuccess: () => {
      setSubName('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.costs(month) });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  const deleteSubMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`${API_ENDPOINTS.costsSubscriptions}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.costs(month) });
    },
  });

  const handleAddSubscription = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = subName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const parsed = SubscriptionUpsertSchema.safeParse({
      id: cleanId || `sub-${Date.now()}`,
      name: subName.trim(),
      platform: subPlatform.trim(),
      monthlyCostUsd: Number(subCost),
      active: true,
      billingDay: Number(subDay) || 1,
    });
    if (!parsed.success) return;
    upsertSubMutation.mutate(parsed.data);
  };

  const dailyCostChart = useMemo<EChartsOption>(() => {
    const days = data?.dailyCosts ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#111318',
        borderColor: 'rgba(255,255,255,0.14)',
        textStyle: { color: '#f4f4f6', fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: '#a1a1aa', fontSize: 11 },
      },
      grid: { left: 52, right: 18, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: days.map((d) => d.date.slice(5)),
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
          formatter: (v: number) => `$${v.toFixed(2)}`,
        },
      },
      series: [
        {
          name: tx('Real API Bill ($)', 'Gerçek API Faturası ($)'),
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: '#f59e0b', borderRadius: [3, 3, 0, 0] },
          data: days.map((d) => Number(d.realApiCostUsd.toFixed(4))),
        },
        {
          name: tx('Shadow API Value ($)', 'Gölge API Değeri ($)'),
          type: 'line',
          smooth: true,
          symbolSize: 6,
          itemStyle: { color: '#10b981' },
          areaStyle: { color: 'rgba(16, 185, 129, 0.12)' },
          data: days.map((d) => Number(d.shadowApiValueUsd.toFixed(4))),
        },
      ],
    };
  }, [data?.dailyCosts, locale, tx]);

  const leverageMultiplier =
    data && data.subscriptionMonthlyFixedUsd > 0
      ? (data.shadowApiMonthUsd / data.subscriptionMonthlyFixedUsd).toFixed(2)
      : null;

  return (
    <div className="space-y-6">
      {/* Header & Month Navigator */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/35 bg-[#171a21]">
            <Icon3DBadge assetKey="card" sizeClass="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {tx('Titanium Finance & Dual-Ledger Budget', 'Titanyum Finans & Çift Defter Bütçe Yönetimi')}
              </h1>
              <span className="rounded border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                DUAL LEDGER
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {tx(
                'Variable out-of-pocket API bills are strictly separated from fixed subscription shadow API leverage.',
                'Cebinizden çıkan değişken API faturası ile sabit aboneliklerinizin ürettiği gölge API kaldıracı net olarak ayrılır.',
              )}
            </p>
          </div>
        </div>

        <div className="inline-flex items-center self-start rounded-xl border border-white/[0.08] bg-[#171a21] p-1">
          <button
            type="button"
            onClick={() => setMonth((m) => shiftYearMonth(m, -1))}
            aria-label={tx('Previous month', 'Önceki ay')}
            className="rounded-lg p-1.5 text-zinc-300 hover:bg-[#1e222b] hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[140px] px-3 text-center text-sm font-semibold capitalize text-white">
            {formatYearMonthTR(month, locale)}
          </span>
          <button
            type="button"
            onClick={() => setMonth((m) => shiftYearMonth(m, 1))}
            aria-label={tx('Next month', 'Sonraki ay')}
            className="rounded-lg p-1.5 text-zinc-300 hover:bg-[#1e222b] hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </section>

      {/* Pricing Methodology Summary */}
      <section className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.08] bg-[#171a21] p-4 sm:grid-cols-2">
        <div className="rounded-xl border border-white/[0.06] bg-[#111318] p-3">
          <span className="font-mono text-[11px] font-semibold text-amber-300">
            {tx('Ledger A · Real API Bill', 'Defter A · Gerçek API Faturası')}
          </span>
          <p className="mt-1 text-xs text-zinc-400">
            {locale === 'en' ? (
              <>
                Direct pay-as-you-go API key spend. Flat subscriptions such as Antigravity or Codex naturally report{' '}
                <code className="font-mono text-zinc-200">$0.00</code> here.
              </>
            ) : (
              <>
                Doğrudan API anahtarıyla yaptığın harcamadır. Antigravity / Codex gibi sabit aboneliklerde{' '}
                <code className="font-mono text-zinc-200">$0.00</code> görünmesi normaldir.
              </>
            )}
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.06] bg-[#111318] p-3">
          <span className="font-mono text-[11px] font-semibold text-sky-300">
            {tx('Ledger B · Shadow API Value (5D)', 'Defter B · Gölge API Değeri (5 Kalem)')}
          </span>
          <p className="mt-1 text-xs text-zinc-400">
            {locale === 'en' ? (
              <>
                Equivalent list API value of your subscription tokens across{' '}
                <span className="text-zinc-300">uncached input, cached hit, cache write, output, and reasoning</span>{' '}
                × per-1M list prices (&quot;what it would have cost on metered API&quot;).
              </>
            ) : (
              <>
                Abonelikle harcadığın tokenların{' '}
                <span className="text-zinc-300">normal girdi, önbellek hit, önbellek yazma, çıktı, düşünme</span>{' '}
                × 1M liste fiyatı üzerinden &quot;API&apos;den ödeseydin ne tutardı?&quot; karşılığıdır.
              </>
            )}
          </p>
        </div>
      </section>

      {costsQuery.isLoading ? (
        <InstrumentSkeleton lines={6} heightClass="h-80" />
      ) : costsQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Finance Ledger', 'Finans Defteri Verileri Alınamadı')}
          error={costsQuery.error}
          onRetry={() => void costsQuery.refetch()}
        />
      ) : !data ? (
        <EmptyStatePanel
          title={tx('No Cost Records', 'Maliyet Kaydı Yok')}
          description={tx('No cost records found for the selected period.', 'Seçili dönem için maliyet kaydı bulunamadı.')}
        />
      ) : (
        <>
          {/* Budget Alert Strip */}
          {data.budget.alerts.length > 0 && (
            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-1.5">
              {data.budget.alerts.map((al, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-2 text-xs font-medium text-amber-200"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{al}</span>
                </div>
              ))}
            </div>
          )}

          {/* STRICT SIDE-BY-SIDE DUAL FINANCIAL PLATES */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* LEFT PLATE: REAL VARIABLE API BILL */}
            <section className="rounded-2xl border border-amber-500/30 bg-[#111318] p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] font-semibold text-amber-300">
                    {tx('LEDGER A · REAL VARIABLE BILL', 'DEFTER A · GERÇEK DEĞİŞKEN FATURA')}
                  </span>
                  <h2 className="mt-1 text-base font-bold text-white">
                    {tx('Direct Pay-As-You-Go API Spend', 'Doğrudan Kullandıkça-Öde API Gideri')}
                  </h2>
                </div>
                <BillingBadge mode="API_BILLED" />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5">
                  <span className="text-[11px] text-zinc-400">
                    {tx('Today Real API', 'Bugün Gerçek API')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums whitespace-nowrap text-white">
                    {formatUsd(data.realApiTodayUsd)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-500/25 bg-[#171a21] p-3.5">
                  <span className="text-[11px] text-amber-200">
                    {tx('Month Real API', 'Bu Ay Gerçek API')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums whitespace-nowrap text-amber-300">
                    {formatUsd(data.realApiMonthUsd)}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5">
                  <span className="text-[11px] text-zinc-400">
                    {tx('Month-End Projection', 'Ay Sonu Projeksiyon')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums whitespace-nowrap text-zinc-200">
                    {formatUsd(data.projectedMonthEndRealApiUsd)}
                  </div>
                </div>
              </div>

              {/* Budget Utilization Bar */}
              <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#171a21] p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-300 inline-flex items-center gap-1.5">
                    {data.budget.status === 'healthy' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    {tx('Monthly Real API Budget Utilization', 'Aylık Gerçek API Bütçesi Kullanımı')}
                  </span>
                  <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-white">
                    {formatUsd(data.realApiMonthUsd)} /{' '}
                    {formatUsd(data.budget.monthlyRealApiBudgetUsd)} (
                    {data.budget.utilizationPercent.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#09090b]">
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(0, data.budget.utilizationPercent))}%`,
                    }}
                    className={`h-full transition-all ${
                      data.budget.status === 'exceeded'
                        ? 'bg-rose-500'
                        : data.budget.status === 'warning'
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                    }`}
                  />
                </div>
              </div>
            </section>

            {/* RIGHT PLATE: FIXED SUBSCRIPTIONS & SHADOW API LEVERAGE */}
            <section className="rounded-2xl border border-emerald-500/30 bg-[#111318] p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] font-semibold text-emerald-300">
                    {tx('LEDGER B · FIXED SUBSCRIPTION & SHADOW VALUE', 'DEFTER B · SABİT ABONELİK & GÖLGE DEĞER')}
                  </span>
                  <h2 className="mt-1 text-base font-bold text-white">
                    {tx('Subscription Leverage & Shadow API Value', 'Abonelik Kaldıracı & Shadow API Value')}
                  </h2>
                </div>
                <BillingBadge mode="SUBSCRIPTION_QUOTA" />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5">
                  <span className="text-[11px] text-zinc-400">
                    {tx('Fixed Subscriptions', 'Sabit Abonelik')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums whitespace-nowrap text-white">
                    {formatUsd(data.subscriptionMonthlyFixedUsd)}
                  </div>
                </div>
                <div className="rounded-xl border border-sky-500/25 bg-[#171a21] p-3.5">
                  <span className="text-[11px] text-sky-200">
                    {tx('Shadow Value Generated', 'Üretilen Gölge Değer')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums whitespace-nowrap text-sky-300">
                    {formatUsd(data.shadowApiMonthUsd)}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] p-3.5">
                  <span className="text-[11px] text-emerald-300">
                    {tx('Net Leverage Gain', 'Net Kaldıraç Kazancı')}
                  </span>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums whitespace-nowrap text-emerald-300">
                    {data.netSubscriptionLeverageUsd >= 0 ? '+' : ''}
                    {formatUsd(data.netSubscriptionLeverageUsd)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-[#171a21] p-4 text-xs">
                <div className="flex items-center gap-2 text-zinc-300">
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                  <span>{tx('Shadow Value Generated Today:', 'Bugün Üretilen Gölge Değer:')}</span>
                  <strong className="font-mono text-sky-300 tabular-nums whitespace-nowrap">
                    {formatUsd(data.shadowTodayUsd)}
                  </strong>
                </div>
                {leverageMultiplier && (
                  <span className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 font-mono font-bold text-emerald-300 whitespace-nowrap">
                    {leverageMultiplier}x {tx('Leverage', 'Kaldıraç')}
                  </span>
                )}
              </div>
            </section>
          </div>

          {/* Daily Cost Chart */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
            <h2 className="mb-3 text-sm font-semibold text-white">
              {tx('Daily Real API Bill vs. Shadow API Value Trend', 'Günlük Gerçek API Faturası vs. Gölge API Değeri Seyri')}
            </h2>
            {data.dailyCosts.length === 0 ? (
              <EmptyStatePanel
                title={tx('No Daily Cost Series', 'Günlük Maliyet Serisi Yok')}
                description={tx('No daily cost distribution has been recorded for this month yet.', 'Bu ay için henüz günlük maliyet dağılımı oluşmadı.')}
              />
            ) : (
              <EChartBox
                option={dailyCostChart}
                height={280}
                ariaLabel={tx(
                  'Daily real API cost vs shadow API value comparison chart',
                  'Günlük gerçek API maliyeti ve gölge API değeri karşılaştırma grafiği',
                )}
              />
            )}
          </section>

          {/* Budget Editor & Subscription Manager */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Budget Editor */}
            <section className="xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
              <h2 className="text-sm font-semibold text-white">
                {tx('Budget Caps & Alert Thresholds', 'Bütçe Limitleri & Uyarı Eşikleri')}
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                {tx(
                  'Cockpit alerts trigger automatically whenever variable API spend crosses your thresholds.',
                  'Gerçek değişken API harcamalarınız belirlediğiniz eşiğe ulaştığında kokpitte uyarı tetiklenir.',
                )}
              </p>

              <form onSubmit={handleSaveBudget} className="mt-4 space-y-3.5">
                {budgetNotice && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    {budgetNotice}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      {tx('Monthly Real API Budget ($)', 'Aylık Gerçek API Bütçesi ($)')}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={monthlyBudget}
                      onChange={(e) => setMonthlyBudget(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      {tx('Daily Alert Cap ($)', 'Günlük Uyarı Limiti ($)')}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={dailyAlert}
                      onChange={(e) => setDailyAlert(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      {tx('Monthly Shadow Value Target ($)', 'Aylık Gölge Değer Hedefi ($)')}
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={shadowTarget}
                      onChange={(e) => setShadowTarget(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      {tx('Alert Threshold (50% - 100%)', 'Uyarı Yüzdesi (50% - 100%)')}
                    </label>
                    <input
                      type="number"
                      min="50"
                      max="100"
                      value={thresholdPct}
                      onChange={(e) => setThresholdPct(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={budgetMutation.isPending}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {budgetMutation.isPending
                    ? tx('Saving...', 'Kaydediliyor...')
                    : tx('Save Budget Settings', 'Bütçe Ayarlarını Kaydet')}
                </button>
              </form>
            </section>

            {/* Subscription Manager */}
            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {tx('Fixed Subscription Manager', 'Sabit Abonelik Yönetimi')} ({data.subscriptions.length})
                </h2>
                <p className="text-xs text-zinc-400">
                  {tx(
                    'Track your flat-rate AI plans to measure real shadow API ROI per subscription.',
                    'Kullandığınız sabit planları kaydederek her aboneliğin ürettiği gölge API karşılığını takip edin.',
                  )}
                </p>
              </div>

              <div className="space-y-2">
                {data.subscriptions.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#171a21] px-4 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-white">{sub.name}</span>
                      <span className="ml-2 font-mono text-[11px] text-zinc-400">
                        ({sub.platform} ·{' '}
                        {locale === 'en'
                          ? `Day ${sub.billingDay}`
                          : `Ayın ${sub.billingDay}. günü`}
                        )
                      </span>
                    </div>
                    <div className="flex items-center gap-4 font-mono tabular-nums whitespace-nowrap">
                      <span className="text-zinc-300">
                        {tx('Fixed:', 'Sabit:')}{' '}
                        <strong>
                          {formatUsd(sub.monthlyCostUsd)}
                          {tx('/mo', '/ay')}
                        </strong>
                      </span>
                      <span className="text-emerald-300">
                        {tx('Generated:', 'Üretilen:')}{' '}
                        <strong>{formatUsd(sub.shadowGeneratedUsd)}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteSubMutation.mutate(sub.id)}
                        aria-label={tx(`Remove subscription ${sub.name}`, `${sub.name} aboneliğini sil`)}
                        className="rounded p-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleAddSubscription}
                className="grid grid-cols-1 gap-2.5 border-t border-white/[0.08] pt-3.5 sm:grid-cols-5"
              >
                <input
                  type="text"
                  required
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder={tx('Plan Name (e.g. Claude Max)', 'Plan Adı (Örn: Claude Max)')}
                  className="sm:col-span-2 rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  required
                  value={subPlatform}
                  onChange={(e) => setSubPlatform(e.target.value)}
                  placeholder="Platform (antigravity)"
                  className="rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={subCost}
                  onChange={(e) => setSubCost(e.target.value)}
                  placeholder={tx('Monthly $', 'Aylık $')}
                  className="rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={upsertSubMutation.isPending}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tx('Add', 'Ekle')}
                </button>
              </form>
            </section>
          </div>

          {/* Historical Model Pricing Catalog Table */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#171a21] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {tx(
                    `Historical Model Pricing Catalog (${data.pricingCatalog.length} Models)`,
                    `Tarihsel Model Fiyat Kataloğu (${data.pricingCatalog.length} Model)`,
                  )}
                </h2>
                <p className="text-xs text-zinc-400">
                  {tx(
                    'Reference rate card per 1 Million (1M) tokens used for dual-ledger cost calculations',
                    '1 Milyon (1M) token başına hesaplamada kullanılan referans tarife tablosu',
                  )}
                </p>
              </div>
              <span className="font-mono text-xs text-zinc-400">
                USD / 1,000,000 {tx('Tokens', 'Token')}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] font-mono text-[11px] text-zinc-400">
                  <tr>
                    <th className="px-5 py-3">{tx('Provider & Model', 'Sağlayıcı & Model')}</th>
                    <th className="px-3 py-3">{tx('Match Pattern', 'Eşleşme Deseni')}</th>
                    <th className="px-3 py-3 text-right">Input / 1M</th>
                    <th className="px-3 py-3 text-right">Cached / 1M</th>
                    <th className="px-3 py-3 text-right">Cache Write / 1M</th>
                    <th className="px-3 py-3 text-right">Output / 1M</th>
                    <th className="px-3 py-3 text-right">Reasoning / 1M</th>
                    <th className="px-5 py-3 text-right">{tx('Effective', 'Geçerlilik')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.pricingCatalog.map((item) => (
                    <tr key={item.id} className="hover:bg-[#171a21]/80">
                      <td className="px-5 py-3">
                        <span className="font-semibold text-white">
                          {item.displayName}
                        </span>
                        <span className="ml-2 text-[11px] text-zinc-500">
                          {item.provider}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-zinc-400">
                        {item.modelPattern}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-sky-300">
                        {formatUsd(item.inputPer1MUsd)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-teal-300">
                        {formatUsd(item.cachedInputPer1MUsd)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-yellow-300">
                        {formatUsd(item.cacheWritePer1MUsd)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-amber-300">
                        {formatUsd(item.outputPer1MUsd)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-300">
                        {formatUsd(item.reasoningPer1MUsd)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-zinc-400 whitespace-nowrap">
                        {item.effectiveFrom}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
