import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  formatCompactNumber,
  formatDurationMs,
  formatUsd,
  type CalendarDayCell,
  type CalendarDayDetailResponse,
  type CalendarMonthResponse,
} from '@nexus/shared';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  GitCommit,
  AlertCircle,
  Clock,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  formatDateTR,
  formatTimeOnlyTR,
  formatYearMonthTR,
  getCurrentYearMonth,
  shiftYearMonth,
} from '../lib/format';
import { Link } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { AccuracyBadge, TaskStatusBadge } from '../components/ui/Badges';
import { SlideDrawer } from '../components/ui/Modal';
import { Spectrum5DBar } from '../components/ui/Spectrum5DBar';
import { SafeMarkdown } from '../components/ui/SafeMarkdown';

function getThermalCellStyle(level: 0 | 1 | 2 | 3 | 4): string {
  switch (level) {
    case 0:
      return 'bg-[#111318] border-white/[0.06] hover:border-white/[0.16]';
    case 1:
      return 'bg-emerald-950/35 border-emerald-500/20 hover:border-emerald-400/45';
    case 2:
      return 'bg-emerald-900/35 border-emerald-500/30 hover:border-emerald-400/60';
    case 3:
      return 'bg-emerald-800/40 border-emerald-400/45 hover:border-emerald-300/70';
    case 4:
      return 'bg-emerald-700/45 border-emerald-400/65 hover:border-emerald-300';
  }
}

export function CalendarPage() {
  const { locale, tx } = useI18n();
  const [month, setMonth] = useState<string>(() => getCurrentYearMonth());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const weekdayHeaders = useMemo(
    () =>
      locale === 'tr'
        ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']
        : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    [locale],
  );

  const monthQuery = useQuery({
    queryKey: queryKeys.calendarMonth(month),
    queryFn: () =>
      apiRequest<CalendarMonthResponse>(
        `${API_ENDPOINTS.calendarMonth}${buildQueryString({ month })}`,
      ),
  });

  const dayDetailQuery = useQuery({
    queryKey: queryKeys.calendarDay(selectedDate),
    queryFn: () =>
      apiRequest<CalendarDayDetailResponse>(
        `${API_ENDPOINTS.calendarDay}/${encodeURIComponent(selectedDate ?? '')}`,
      ),
    enabled: Boolean(selectedDate),
  });

  const calendarGrid = useMemo(() => {
    const [yStr, mStr] = month.split('-');
    const year = Number(yStr);
    const mon = Number(mStr);
    if (!year || !mon) return { leadingBlanks: 0, cells: [] as CalendarDayCell[] };

    const firstDayJs = new Date(year, mon - 1, 1).getDay(); // 0=Sun..6=Sat
    const mondayOffset = (firstDayJs + 6) % 7; // 0=Mon..6=Sun
    const daysInMonth = new Date(year, mon, 0).getDate();

    const byDate = new Map<string, CalendarDayCell>();
    for (const d of monthQuery.data?.days ?? []) {
      byDate.set(d.date, d);
    }

    const cells: CalendarDayCell[] = [];
    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dateStr = `${year}-${String(mon).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const existing = byDate.get(dateStr);
      cells.push(
        existing ?? {
          date: dateStr,
          totalTokens: 0,
          exactTokens: 0,
          estimatedTokens: 0,
          taskCount: 0,
          failedCount: 0,
          commitCount: 0,
          realApiCostUsd: 0,
          shadowApiValueUsd: 0,
          topModel: null,
          topProjectName: null,
          intensityLevel: 0,
        },
      );
    }

    return { leadingBlanks: mondayOffset, cells };
  }, [month, monthQuery.data?.days]);

  const monthData = monthQuery.data;

  return (
    <div className="space-y-6">
      {/* Chrono Matrix Header & Month Controls */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {tx('AI Activity Calendar (Thermal Chrono Matrix)', 'AI Aktivite Takvimi (Termal Krono Matrisi)')}
              </h1>
              <span className="rounded border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                CHRONO GRID
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {tx(
                'Daily token intensity, task traffic, and Git commits. Click any day to open its flight recorder drawer.',
                'Günlük token yoğunluğu, görev trafiği ve Git commit izleri. Herhangi bir güne tıklayarak uçuş kayıt çekmecesini açın.',
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-white/[0.08] bg-[#171a21] p-1">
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

          <button
            type="button"
            onClick={() => setMonth(getCurrentYearMonth())}
            className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3 py-2 text-xs font-medium text-emerald-300 hover:border-emerald-500/35 hover:bg-[#1e222b]"
          >
            {tx('This Month', 'Bu Ay')}
          </button>
        </div>
      </section>

      {monthQuery.isLoading ? (
        <InstrumentSkeleton lines={5} heightClass="h-96" />
      ) : monthQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Calendar Data', 'Takvim Verileri Yüklenemedi')}
          error={monthQuery.error}
          onRetry={() => void monthQuery.refetch()}
        />
      ) : !monthData ? (
        <EmptyStatePanel
          title={tx('No Calendar Records for This Month', 'Bu Ay İçin Takvim Kaydı Yok')}
          description={tx(
            'Switch to another month or synchronize your local collectors.',
            'Farklı bir aya geçiş yapabilir veya veri toplayıcıları senkronize edebilirsiniz.',
          )}
        />
      ) : (
        <>
          {/* Monthly Summary & Thermal Legend Strip */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
              <span className="text-xs text-zinc-400">
                {tx('Monthly Total Tokens', 'Ay Toplam Token')}
              </span>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums whitespace-nowrap text-emerald-300">
                {formatCompactNumber(monthData.totalMonthTokens)}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
              <span className="text-xs text-zinc-400">
                {tx('Active Working Days', 'Aktif Çalışma Günü')}
              </span>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums whitespace-nowrap text-white">
                {monthData.activeDays} {tx('days', 'gün')}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
              <span className="text-xs text-zinc-400">
                {tx('Peak Day Record', 'Zirve Günü Rekoru')}
              </span>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-amber-300">
                {monthData.peakDay
                  ? locale === 'en'
                    ? `${formatCompactNumber(monthData.peakDay.totalTokens)} (Day ${Number(monthData.peakDay.date.slice(8))})`
                    : `${formatCompactNumber(monthData.peakDay.totalTokens)} (${monthData.peakDay.date.slice(8)}. gün)`
                  : '—'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4 flex flex-col justify-between">
              <span className="text-xs text-zinc-400">
                {tx('Thermal Intensity Scale', 'Termal Yoğunluk Skalası')}
              </span>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[11px] text-zinc-500">{tx('Low', 'Düşük')}</span>
                {([0, 1, 2, 3, 4] as const).map((lvl) => (
                  <span
                    key={lvl}
                    title={tx(`Intensity Level ${lvl}`, `Yoğunluk Seviyesi ${lvl}`)}
                    className={`h-4 w-6 rounded border ${getThermalCellStyle(lvl)}`}
                  />
                ))}
                <span className="text-[11px] text-zinc-400">{tx('Peak', 'Zirve')}</span>
              </div>
            </div>
          </section>

          {/* 7-Column Full Month Calendar Matrix */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4 sm:p-5">
            <div className="mb-2 grid grid-cols-7 gap-2 text-center font-mono text-xs font-semibold text-zinc-400">
              {weekdayHeaders.map((d) => (
                <div key={d} className="py-1.5">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">
              {Array.from({ length: calendarGrid.leadingBlanks }).map((_, i) => (
                <div
                  key={`blank-${i}`}
                  className="hidden min-h-[112px] rounded-xl border border-white/[0.03] bg-[#09090b]/40 md:block"
                  aria-hidden="true"
                />
              ))}

              {calendarGrid.cells.map((cell) => {
                const dayNumber = Number(cell.date.slice(8, 10));
                const isSelected = selectedDate === cell.date;
                const isToday =
                  cell.date === new Date().toISOString().slice(0, 10);

                return (
                  <button
                    key={cell.date}
                    type="button"
                    onClick={() => setSelectedDate(cell.date)}
                    aria-label={tx(
                      `${cell.date}: ${formatCompactNumber(cell.totalTokens)} tokens, ${cell.taskCount} tasks`,
                      `${cell.date}: ${formatCompactNumber(cell.totalTokens)} token, ${cell.taskCount} görev`,
                    )}
                    className={`group flex min-h-[116px] flex-col justify-between rounded-xl border p-3 text-left transition-all ${getThermalCellStyle(
                      cell.intensityLevel,
                    )} ${isSelected ? 'ring-2 ring-emerald-400' : ''}`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-md font-mono text-xs font-semibold ${
                          isToday
                            ? 'bg-emerald-400 text-zinc-950'
                            : 'text-zinc-300'
                        }`}
                      >
                        {dayNumber}
                      </span>

                      <div className="flex items-center gap-1">
                        {cell.failedCount > 0 && (
                          <span
                            title={tx(`${cell.failedCount} failed tasks`, `${cell.failedCount} hatalı görev`)}
                            className="h-2 w-2 rounded-full bg-rose-400"
                          />
                        )}
                        {cell.commitCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                            <GitCommit className="h-2.5 w-2.5" />
                            {cell.commitCount}
                          </span>
                        )}
                      </div>
                    </div>

                    {cell.totalTokens > 0 || cell.taskCount > 0 || cell.commitCount > 0 ? (
                      <div className="mt-2 space-y-1 w-full">
                        <div className="font-mono text-sm font-bold tabular-nums whitespace-nowrap text-white">
                          {formatCompactNumber(cell.totalTokens)}
                        </div>
                        <div className="flex items-center justify-between font-mono text-[10px] text-zinc-300 tabular-nums whitespace-nowrap">
                          <span>
                            {cell.taskCount} {tx('tasks', 'görev')}
                          </span>
                          {cell.shadowApiValueUsd > 0 && (
                            <span className="text-emerald-300">
                              {formatUsd(cell.shadowApiValueUsd)}
                            </span>
                          )}
                        </div>
                        {cell.topProjectName && (
                          <div className="truncate text-[10px] text-zinc-400">
                            {cell.topProjectName}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="mt-4 font-mono text-[11px] text-zinc-600">
                        {tx('Quiet', 'Sakin')}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </>
      )}

      {/* Right Slide-Over Daily Flight Recorder Drawer */}
      <SlideDrawer
        open={Boolean(selectedDate)}
        onClose={() => setSelectedDate(null)}
        title={
          selectedDate
            ? `${formatDateTR(selectedDate, locale)} — ${tx('Daily Flight Recorder', 'Günlük Uçuş Kaydı')}`
            : tx('Daily Log', 'Günlük Kayıt')
        }
        subtitle={tx(
          '5D token breakdown, tasks, models, workspaces, and Git commits for the selected day',
          'Seçilen günün 5D token kırılımı, görevleri, modelleri, projeleri ve Git commitleri',
        )}
        widthClass="max-w-2xl"
      >
        {dayDetailQuery.isLoading ? (
          <InstrumentSkeleton lines={5} heightClass="h-64" />
        ) : dayDetailQuery.isError ? (
          <ErrorStatePanel
            title={tx('Failed to Load Daily Flight Recorder', 'Günlük Uçuş Kaydı Yüklenemedi')}
            error={dayDetailQuery.error}
            onRetry={() => void dayDetailQuery.refetch()}
          />
        ) : !dayDetailQuery.data ? (
          <EmptyStatePanel
            title={tx('No Records Found', 'Kayıt Bulunamadı')}
            description={tx(
              'No detailed telemetry was recorded for this date.',
              'Bu tarih için ayrıntılı kayıt bulunmuyor.',
            )}
          />
        ) : (
          <DayDrawerContent detail={dayDetailQuery.data} onClose={() => setSelectedDate(null)} />
        )}
      </SlideDrawer>
    </div>
  );
}

function DayDrawerContent({
  detail,
  onClose,
}: {
  detail: CalendarDayDetailResponse;
  onClose: () => void;
}) {
  const { locale, tx } = useI18n();
  return (
    <div className="space-y-6">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
          <span className="text-[11px] text-zinc-400">{tx('Total Tokens', 'Toplam Token')}</span>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-emerald-300">
            {formatCompactNumber(detail.summary.totalTokens)}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
          <span className="text-[11px] text-zinc-400">{tx('Tasks / Commits', 'Görev / Commit')}</span>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-white">
            {detail.summary.taskCount} / {detail.summary.commitCount}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
          <span className="text-[11px] text-zinc-400">{tx('Active Duration', 'Aktif Süre')}</span>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums whitespace-nowrap text-sky-300">
            {formatDurationMs(detail.summary.totalDurationMs, locale)}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
          <span className="text-[11px] text-zinc-400">{tx('Real / Shadow', 'Gerçek / Gölge')}</span>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums whitespace-nowrap text-amber-300">
            {formatUsd(detail.summary.realApiCostUsd)} · {formatUsd(detail.summary.shadowApiValueUsd)}
          </div>
        </div>
      </div>

      {/* 5D Spectrum */}
      <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
        <h3 className="mb-2.5 text-xs font-semibold text-zinc-300">
          {tx('Daily 5D Token Spectrum', 'Günün 5D Token Spektrumu')}
        </h3>
        <Spectrum5DBar tokens={detail.summary.tokens5D} />
      </div>

      {/* Daily Journal Summary */}
      {detail.journalSummary && (
        <div className="rounded-xl border border-emerald-500/25 bg-[#171a21] p-4">
          <h3 className="mb-2 text-xs font-semibold text-emerald-300">
            {tx('Daily Work Summary', 'Günlük Çalışma Özeti')}
          </h3>
          <SafeMarkdown markdown={detail.journalSummary} />
        </div>
      )}

      {/* Models & Projects Side-by-Side */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
          <h3 className="mb-2.5 text-xs font-semibold text-zinc-300">
            {tx('Models Used', 'Kullanılan Modeller')} ({detail.models.length})
          </h3>
          {detail.models.length === 0 ? (
            <p className="text-xs text-zinc-500">{tx('No model activity.', 'Model kaydı yok.')}</p>
          ) : (
            <div className="space-y-2">
              {detail.models.map((m) => (
                <div
                  key={m.key}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="font-mono text-zinc-200 truncate">
                    {m.label}
                  </span>
                  <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-amber-300">
                    {formatCompactNumber(m.tokens.totalTokens)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4">
          <h3 className="mb-2.5 text-xs font-semibold text-zinc-300">
            {tx('Active Projects', 'Çalışılan Projeler')} ({detail.projects.length})
          </h3>
          {detail.projects.length === 0 ? (
            <p className="text-xs text-zinc-500">{tx('No project matched.', 'Proje eşleşmesi yok.')}</p>
          ) : (
            <div className="space-y-2">
              {detail.projects.map((p) => (
                <div
                  key={p.key}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="text-zinc-200 truncate">{p.label}</span>
                  <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-sky-300">
                    {formatCompactNumber(p.tokens.totalTokens)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Tasks List */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
          {tx("Day's Tasks", 'Günün Görevleri')} ({detail.tasks.length})
        </h3>
        {detail.tasks.length === 0 ? (
          <p className="rounded-xl border border-white/[0.06] bg-[#171a21] p-4 text-xs text-zinc-500">
            {tx('No AI tasks recorded on this day.', 'Bu günde kayıtlı AI görevi bulunmuyor.')}
          </p>
        ) : (
          <div className="space-y-2">
            {detail.tasks.map((task) => (
              <div
                key={task.id}
                className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <TaskStatusBadge status={task.status} />
                      <AccuracyBadge accuracy={task.tokenAccuracy} />
                      <Link
                        to={`/tasks?taskId=${encodeURIComponent(task.id)}`}
                        onClick={onClose}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-white hover:text-emerald-300"
                      >
                        <span>{task.title}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                      </Link>
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {task.projectName ? `${task.projectName} · ` : ''}
                      <span className="font-mono">{task.primaryModel}</span> ·{' '}
                      {task.turnCount} {tx('turns', 'tur')}
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs tabular-nums whitespace-nowrap shrink-0">
                    <div className="font-semibold text-amber-300">
                      {formatCompactNumber(task.tokens5D.totalTokens)} tok
                    </div>
                    <div className="text-[11px] text-zinc-400 flex items-center justify-end gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDurationMs(task.durationMs, locale)}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Git Commits */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
          <GitCommit className="h-3.5 w-3.5 text-sky-400" />
          {tx('Git Commits', 'Git Commit Kayıtları')} ({detail.commits.length})
        </h3>
        {detail.commits.length === 0 ? (
          <p className="rounded-xl border border-white/[0.06] bg-[#171a21] p-4 text-xs text-zinc-500">
            {tx('No local Git commits on this day.', 'Bu günde yerel Git commit kaydı yok.')}
          </p>
        ) : (
          <div className="space-y-2">
            {detail.commits.map((c) => (
              <div
                key={c.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#171a21] p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                      {c.shortHash}
                    </span>
                    <span className="font-medium text-white line-clamp-1">
                      {c.subject}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-zinc-400">
                    {c.projectName} · {c.authorName}
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0">
                  <span className="text-emerald-400">+{c.insertions}</span>{' '}
                  <span className="text-rose-400">-{c.deletions}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Errors */}
      {detail.errors.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-rose-300 flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" />
            {tx('Recorded Errors', 'Kaydedilen Hatalar')} ({detail.errors.length})
          </h3>
          {detail.errors.map((err) => (
            <div
              key={err.id}
              className="rounded-xl border border-rose-500/25 bg-rose-500/[0.07] p-3 text-xs"
            >
              <div className="flex items-center justify-between font-mono text-[11px] text-rose-300">
                <span>{err.source}</span>
                <span>{formatTimeOnlyTR(err.occurredAt, locale)}</span>
              </div>
              <p className="mt-1 text-zinc-200">{err.message}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
