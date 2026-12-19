import React from 'react';
import { AlertTriangle, RefreshCw, Inbox } from 'lucide-react';
import { NexusApiError } from '../../lib/api';
import { useI18n } from '../../lib/i18n';

export function InstrumentSkeleton({
  lines = 4,
  heightClass = 'h-64',
  label,
}: {
  lines?: number;
  heightClass?: string;
  label?: string;
}) {
  const { tx } = useI18n();
  const ariaLabel = label ?? tx('Loading telemetry...', 'Telemetri verileri yükleniyor...');
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={ariaLabel}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4"
          >
            <div className="h-3 w-28 animate-pulse rounded bg-white/[0.07]" />
            <div className="mt-3 h-7 w-24 animate-pulse rounded bg-white/[0.11]" />
            <div className="mt-2 h-2.5 w-36 animate-pulse rounded bg-white/[0.05]" />
          </div>
        ))}
      </div>

      <div
        className={`rounded-xl border border-white/[0.08] bg-[#111318] p-5 ${heightClass}`}
      >
        <div className="h-4 w-48 animate-pulse rounded bg-white/[0.09]" />
        <div className="mt-5 space-y-3">
          {Array.from({ length: lines }).map((_, idx) => (
            <div
              key={idx}
              className="h-6 animate-pulse rounded bg-white/[0.05]"
              style={{ width: `${Math.max(45, 96 - idx * 11)}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function ErrorStatePanel({
  title,
  error,
  onRetry,
}: {
  title?: string;
  error: unknown;
  onRetry: () => void;
}) {
  const { tx } = useI18n();
  const resolvedTitle = title ?? tx('Telemetry Stream Unavailable', 'Telemetri Akışı Alınamadı');
  const code = error instanceof NexusApiError ? error.code : 'TELEMETRY_FAULT';
  const message =
    error instanceof Error
      ? error.message
      : tx('An unexpected data read error occurred.', 'Beklenmeyen bir veri okuma hatası meydana geldi.');

  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-500/25 bg-[#171a21] p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold tracking-tight text-white">
                {resolvedTitle}
              </h3>
              <span className="rounded border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 font-mono text-xs text-rose-300">
                {code}
              </span>
            </div>
            <p className="max-w-2xl text-sm leading-relaxed text-zinc-300">
              {message}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1e222b] px-4 py-2 text-sm font-medium text-white transition-colors hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-200"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          {tx('Retry', 'Yeniden Dene')}
        </button>
      </div>
    </div>
  );
}

export function EmptyStatePanel({
  title,
  description,
  icon,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-[#111318] px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#171a21] text-zinc-400">
        {icon ?? <Inbox className="h-5 w-5" aria-hidden="true" />}
      </div>
      <h3 className="mt-3.5 text-base font-semibold tracking-tight text-white/95">
        {title}
      </h3>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-zinc-400">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1e222b] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-200"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
