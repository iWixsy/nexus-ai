import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  JournalNoteUpdateSchema,
  formatCompactNumber,
  formatUsd,
  type InsightsModuleResponse,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  Sparkles,
  Flame,
  BookOpen,
  Download,
  Printer,
  Save,
  ArrowUpRight,
  Clock,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  escapeHtml,
  formatDateTR,
  formatDateTimeTR,
  getPlatformLabel,
} from '../lib/format';
import { Link } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { AccuracyBadge } from '../components/ui/Badges';
import { SafeMarkdown } from '../components/ui/SafeMarkdown';
import { EChartBox } from '../components/charts/EChartBox';

type ReportPeriod = 'daily' | 'weekly' | 'monthly';

export function InsightsPage() {
  const { locale, tx } = useI18n();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<ReportPeriod>('weekly');
  const [selectedJournalDate, setSelectedJournalDate] = useState<string>('');
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [noteSavedMsg, setNoteSavedMsg] = useState<string | null>(null);

  const insightsQuery = useQuery({
    queryKey: queryKeys.insights(period),
    queryFn: () =>
      apiRequest<InsightsModuleResponse>(
        `${API_ENDPOINTS.insights}${buildQueryString({ period })}`,
      ),
  });

  const data = insightsQuery.data;

  useEffect(() => {
    if (!data || data.journals.length === 0) return;
    const exists = data.journals.find((j) => j.date === selectedJournalDate);
    const active = exists ?? data.journals[0];
    if (active && active.date !== selectedJournalDate) {
      setSelectedJournalDate(active.date);
      setNoteDraft(active.userNotes);
    }
  }, [data, selectedJournalDate]);

  const activeJournal = useMemo(
    () => data?.journals.find((j) => j.date === selectedJournalDate) ?? data?.journals[0] ?? null,
    [data?.journals, selectedJournalDate],
  );

  const saveNoteMutation = useMutation({
    mutationFn: ({ date, userNotes }: { date: string; userNotes: string }) =>
      apiRequest(`${API_ENDPOINTS.journalNote}/${encodeURIComponent(date)}`, {
        method: 'PUT',
        body: { userNotes },
      }),
    onSuccess: () => {
      setNoteSavedMsg(tx('Journal note saved.', 'Günlük notunuz kaydedildi.'));
      void queryClient.invalidateQueries({ queryKey: queryKeys.insights(period) });
      window.setTimeout(() => setNoteSavedMsg(null), 2500);
    },
  });

  const handleSaveJournalNote = () => {
    if (!activeJournal) return;
    const parsed = JournalNoteUpdateSchema.safeParse({ userNotes: noteDraft });
    if (!parsed.success) return;
    saveNoteMutation.mutate({
      date: activeJournal.date,
      userNotes: parsed.data.userNotes,
    });
  };

  const circadianOption = useMemo<EChartsOption>(() => {
    const hours = Array.from({ length: 24 }, (_, h) => {
      const match = data?.hourlyHeatmap.find((x) => x.hour === h);
      return {
        label: `${String(h).padStart(2, '0')}:00`,
        tokens: match?.totalTokens ?? 0,
        tasks: match?.taskCount ?? 0,
      };
    });
    const hourPrefix = tx('Hour', 'Saat');
    const tokensLabel = tx('Tokens', 'Token');
    const tasksLabel = tx('Tasks', 'Görev');

    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#111318',
        borderColor: 'rgba(255,255,255,0.14)',
        textStyle: { color: '#f4f4f6', fontSize: 12 },
        formatter: (items: unknown) => {
          const arr = Array.isArray(items) ? items : [];
          if (arr.length === 0) return '';
          const idx = (arr[0] as { dataIndex?: number }).dataIndex ?? 0;
          const slot = hours[idx];
          if (!slot) return '';
          return [
            `<div style="font-family:IBM Plex Mono,monospace;font-weight:600;">${escapeHtml(hourPrefix)} ${escapeHtml(slot.label)}</div>`,
            `<div style="font-family:IBM Plex Mono,monospace;">${escapeHtml(tokensLabel)}: <strong>${formatCompactNumber(slot.tokens)}</strong></div>`,
            `<div style="font-family:IBM Plex Mono,monospace;color:#38bdf8;">${escapeHtml(tasksLabel)}: ${slot.tasks}</div>`,
          ].join('');
        },
      },
      grid: { left: 46, right: 16, top: 20, bottom: 26 },
      xAxis: {
        type: 'category',
        data: hours.map((h) => h.label.slice(0, 2)),
        axisLabel: {
          color: '#a1a1aa',
          fontFamily: '"IBM Plex Mono", monospace',
          fontSize: 10,
        },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(255,255,255,0.06)' } },
        axisLabel: {
          color: '#a1a1aa',
          fontFamily: '"IBM Plex Mono", monospace',
          fontSize: 10,
          formatter: (v: number) => formatCompactNumber(v),
        },
      },
      series: [
        {
          name: tx('Hourly Tokens', 'Saatlik Token'),
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: {
            color: '#38bdf8',
            borderRadius: [3, 3, 0, 0],
          },
          data: hours.map((h) => h.tokens),
        },
      ],
    };
  }, [data?.hourlyHeatmap, locale, tx]);

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header & Period Switcher */}
      <section className="no-print flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-400">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {tx('Intelligence, Anomaly Radar & AI Journal', 'İstihbarat, Anomali Radarı & AI Günlüğü')}
              </h1>
              <span className="rounded border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] text-rose-300">
                INTELLIGENCE
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {tx(
                'Working habits, 24-hour circadian rhythm, Z-score anomaly radar, daily notes, and exportable smart reports.',
                'Çalışma alışkanlıkları, 24 saatlik sirkadiyen ritim, Z-skoru anomali radarı, günlük notlar ve dışa aktarılabilir akıllı raporlar.',
              )}
            </p>
          </div>
        </div>

        <div className="inline-flex self-start rounded-xl border border-white/[0.08] bg-[#09090b] p-1">
          {(
            [
              { id: 'daily', label: tx('Daily', 'Günlük') },
              { id: 'weekly', label: tx('Weekly', 'Haftalık') },
              { id: 'monthly', label: tx('Monthly', 'Aylık') },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                period === p.id
                  ? 'bg-rose-500 text-white font-semibold'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </section>

      {insightsQuery.isLoading ? (
        <InstrumentSkeleton lines={6} heightClass="h-80" />
      ) : insightsQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Intelligence Module', 'İstihbarat Modülü Yüklenemedi')}
          error={insightsQuery.error}
          onRetry={() => void insightsQuery.refetch()}
        />
      ) : !data ? (
        <EmptyStatePanel
          title={tx('No Intelligence Data Found', 'İstihbarat Verisi Bulunamadı')}
          description={tx(
            'Waiting for session telemetry before generating behavioral insights.',
            'Analiz üretilmesi için oturum telemetrisi bekleniyor.',
          )}
        />
      ) : (
        <>
          {/* Habits + 24h Circadian Activity Chart */}
          <div className="no-print grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="xl:col-span-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">
                {tx('Usage Habits & Behavioral Patterns', 'Kullanım Alışkanlıkları & Davranış Örüntüleri')}
              </h2>
              {data.habits.length === 0 ? (
                <EmptyStatePanel
                  title={tx('No Habit Cards Yet', 'Alışkanlık Kartı Yok')}
                  description={tx(
                    'Behavioral habit insights appear once sufficient sessions accumulate.',
                    'Yeterli oturum biriktiğinde alışkanlık analizleri burada görünür.',
                  )}
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
                  {data.habits.map((h) => {
                    const toneBorder =
                      h.tone === 'positive'
                        ? 'border-emerald-500/25'
                        : h.tone === 'warning'
                        ? 'border-amber-500/30'
                        : 'border-sky-500/25';
                    const toneText =
                      h.tone === 'positive'
                        ? 'text-emerald-300'
                        : h.tone === 'warning'
                        ? 'text-amber-300'
                        : 'text-sky-300';
                    return (
                      <div
                        key={h.id}
                        className={`rounded-2xl border ${toneBorder} bg-[#111318] p-4`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-zinc-400">
                            {h.title}
                          </span>
                          <span
                            className={`font-mono text-sm font-bold tabular-nums whitespace-nowrap ${toneText}`}
                          >
                            {h.metric}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                          {h.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {tx('24-Hour Circadian Activity Rhythm', '24 Saatlik Sirkadiyen Aktivite Ritmi')}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {tx(
                      'Distribution of your peak AI engineering hours across the day (00:00 – 23:00)',
                      'Günün hangi saatlerinde yoğun yapay zeka üretimi yaptığınızın dağılımı (00:00 – 23:00)',
                    )}
                  </p>
                </div>
                <Clock className="h-4 w-4 text-sky-400" />
              </div>
              <EChartBox
                option={circadianOption}
                height={260}
                ariaLabel={tx(
                  '24-hour circadian AI activity bar chart',
                  '24 saatlik sirkadiyen yapay zeka aktivite grafiği',
                )}
              />
            </section>
          </div>

          {/* Token Anomaly Radar + Daily AI Journal */}
          <div className="no-print grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Token Anomaly Detection */}
            <section className="xl:col-span-5 rounded-2xl border border-rose-500/25 bg-[#111318] p-5 flex flex-col">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Flame className="h-4 w-4 text-rose-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Token Anomaly Detection', 'Token Anomaly Detection')} ({data.anomalies.length})
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-rose-300">
                  {tx('Z-SCORE & MEDIAN', 'Z-SCORE & MEDYAN')}
                </span>
              </div>

              {data.anomalies.length === 0 ? (
                <EmptyStatePanel
                  title={tx('No Abnormal Token Spikes Detected', 'Anormal Token Sıçraması Tespit Edilmedi')}
                  description={tx(
                    'All tasks are tracking cleanly within their peer task medians.',
                    'Tüm görevler benzer görev medyanlarıyla uyumlu aralıkta seyrediyor.',
                  )}
                />
              ) : (
                <div className="space-y-3 overflow-y-auto max-h-[420px] pr-1">
                  {data.anomalies.map((anom) => (
                    <div
                      key={anom.taskId}
                      className="rounded-xl border border-rose-500/25 bg-[#171a21] p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          to={`/tasks?taskId=${encodeURIComponent(anom.taskId)}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-white hover:text-rose-300"
                        >
                          <span>{anom.taskTitle}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                        </Link>
                        <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-300 whitespace-nowrap">
                          Z={anom.zScore.toFixed(1)} · {anom.multiplier.toFixed(1)}x
                        </span>
                      </div>

                      <p className="text-xs text-zinc-400">{anom.reason}</p>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 font-mono text-[11px] tabular-nums whitespace-nowrap">
                        <span className="text-zinc-400">
                          {tx('Median:', 'Medyan:')} {formatCompactNumber(anom.medianPeerTokens)} →{' '}
                          <strong className="text-rose-300">
                            {formatCompactNumber(anom.totalTokens)}
                          </strong>
                        </span>
                        <span className="text-sky-300">
                          {formatUsd(anom.shadowApiValueUsd)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Daily AI Journal Reader & User Notes */}
            <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-sky-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Automated Daily AI Journal & Personal Logbook', 'Otomatik Daily AI Journal & Kişisel Seyir Defteri')}
                  </h2>
                </div>

                {data.journals.length > 0 && (
                  <select
                    aria-label={tx('Select journal date', 'Günlük tarihi seçin')}
                    value={activeJournal?.date ?? ''}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setSelectedJournalDate(nextDate);
                      const found = data.journals.find((j) => j.date === nextDate);
                      setNoteDraft(found?.userNotes ?? '');
                    }}
                    className="rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-1.5 font-mono text-xs text-white"
                  >
                    {data.journals.map((j) => (
                      <option key={j.date} value={j.date}>
                        {j.date} — {formatCompactNumber(j.totalTokens)} tok
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {!activeJournal ? (
                <EmptyStatePanel
                  title={tx('No Journal Entries Yet', 'Henüz Günlük Kaydı Yok')}
                  description={tx(
                    'Daily work summaries are generated automatically as sessions are indexed.',
                    'Günlük çalışma özetleri oturumlar işlendikçe otomatik oluşturulur.',
                  )}
                />
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                      <h3 className="text-sm font-bold text-white">
                        {activeJournal.headline}
                      </h3>
                      <span className="font-mono text-[11px] text-zinc-400">
                        {formatDateTR(activeJournal.date, locale)} · {activeJournal.taskCount}{' '}
                        {tx('tasks', 'görev')} · {activeJournal.commitCount} {tx('commits', 'commit')}
                      </span>
                    </div>
                    <SafeMarkdown markdown={activeJournal.autoSummaryMarkdown} />
                  </div>

                  {/* Editable User Note */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="journal-user-notes"
                        className="text-xs font-semibold text-zinc-300"
                      >
                        {tx('Personal Journal Note', 'Kişisel Günlük Notunuz')} ({activeJournal.date})
                      </label>
                      {noteSavedMsg && (
                        <span className="text-xs text-emerald-400">
                          {noteSavedMsg}
                        </span>
                      )}
                    </div>
                    <textarea
                      id="journal-user-notes"
                      rows={3}
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder={tx(
                        'Capture architectural decisions, experiments, or reminders for this day...',
                        'Bu günkü mimari kararlarınızı, deneylerinizi veya hatırlatmalarınızı buraya not alın...',
                      )}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] p-3 text-xs text-white placeholder:text-zinc-500 focus:border-sky-500/50 focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saveNoteMutation.isPending}
                        onClick={handleSaveJournalNote}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {saveNoteMutation.isPending
                          ? tx('Saving...', 'Kaydediliyor...')
                          : tx('Save Note', 'Notu Kaydet')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Smart Reports (Export .md / .json / Print) + Global Timeline */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="print-surface xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Smart Report ({data.smartReport.period.toUpperCase()})
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {tx('Generated at:', 'Üretim zamanı:')} {formatDateTimeTR(data.smartReport.generatedAt, locale)}
                  </p>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        data.smartReport.markdown,
                        `nexus-report-${data.smartReport.period}-${new Date()
                          .toISOString()
                          .slice(0, 10)}.md`,
                        'text/markdown;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-white hover:border-sky-500/40"
                  >
                    <Download className="h-3.5 w-3.5 text-sky-400" />
                    {tx('Download .md', '.md İndir')}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        JSON.stringify(data.smartReport.jsonSummary, null, 2),
                        `nexus-report-${data.smartReport.period}-${new Date()
                          .toISOString()
                          .slice(0, 10)}.json`,
                        'application/json;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-white hover:border-amber-500/40"
                  >
                    <Download className="h-3.5 w-3.5 text-amber-400" />
                    {tx('Download .json', '.json İndir')}
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-white hover:border-emerald-500/40"
                  >
                    <Printer className="h-3.5 w-3.5 text-emerald-400" />
                    {tx('Print', 'Yazdır')}
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#171a21] p-4 print-surface">
                <SafeMarkdown markdown={data.smartReport.markdown} />
              </div>
            </section>

            {/* Global Activity Timeline */}
            <section className="no-print xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 flex flex-col">
              <h2 className="mb-3 text-sm font-semibold text-white">
                {tx('Global Activity Timeline', 'Global Aktivite Zaman Çizelgesi')} ({data.globalTimeline.length})
              </h2>

              {data.globalTimeline.length === 0 ? (
                <EmptyStatePanel
                  title={tx('Timeline Empty', 'Zaman Çizelgesi Boş')}
                  description={tx('No events have been recorded yet.', 'Henüz olay kaydı bulunmuyor.')}
                />
              ) : (
                <div className="space-y-2.5 overflow-y-auto max-h-[380px] pr-1">
                  {data.globalTimeline.slice(0, 20).map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171a21] p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <AccuracyBadge accuracy={item.tokenAccuracy} />
                            <span className="font-semibold text-white truncate">
                              {item.title}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-zinc-400">
                            {getPlatformLabel(item.platform, locale)}
                            {item.projectName ? ` · ${item.projectName}` : ''}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                          {formatDateTimeTR(item.occurredAt, locale)}
                        </span>
                      </div>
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
