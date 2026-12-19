export interface Tokens5D {
  uncachedInputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
}

export interface Tokens5DNonNull {
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export function sumTokens5D(tokens: Partial<Tokens5D> | null | undefined): number {
  if (!tokens) return 0;
  return (
    (tokens.uncachedInputTokens ?? 0) +
    (tokens.cachedInputTokens ?? 0) +
    (tokens.cacheWriteTokens ?? 0) +
    (tokens.outputTokens ?? 0) +
    (tokens.reasoningTokens ?? 0)
  );
}

export function isEventOnlyTokens(tokens: Partial<Tokens5D> | null | undefined): boolean {
  if (!tokens) return true;
  return (
    tokens.uncachedInputTokens == null &&
    tokens.cachedInputTokens == null &&
    tokens.cacheWriteTokens == null &&
    tokens.outputTokens == null &&
    tokens.reasoningTokens == null
  );
}

/**
 * Formats telemetry numbers into compact fixed-width readable strings (e.g. 1.24M, 48.2K, 912).
 * Never truncates with ellipsis (...). Returns "—" for NOT_APPLICABLE (null/undefined).
 */
export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    const formatted = abs >= 100_000_000 ? (abs / 1_000_000).toFixed(1) : (abs / 1_000_000).toFixed(2);
    return `${sign}${formatted}M`;
  }
  if (abs >= 10_000) {
    return `${sign}${(abs / 1_000).toFixed(1)}K`;
  }
  if (abs >= 1_000) {
    return `${sign}${(abs / 1_000).toFixed(2)}K`;
  }
  return `${sign}${Math.round(abs).toString()}`;
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '$0.00';
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs === 0) return '$0.00';
  if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
  if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

export function formatDurationMs(
  ms: number | null | undefined,
  locale: 'en' | 'tr' = 'en'
): string {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms < 0) {
    return '—';
  }
  if (ms < 1_000) {
    return `${Math.round(ms)}ms`;
  }
  const sec = ms / 1_000;
  if (sec < 60) {
    return locale === 'tr' ? `${sec.toFixed(1)}sn` : `${sec.toFixed(1)}s`;
  }
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (mins < 60) {
    return locale === 'tr' ? `${mins}dk ${remSec}sn` : `${mins}m ${remSec}s`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return locale === 'tr' ? `${hours}sa ${remMins}dk` : `${hours}h ${remMins}m`;
}

export function formatPercent(ratio: number | null | undefined, digits = 1): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) {
    return '0.0%';
  }
  return `${(ratio * 100).toFixed(digits)}%`;
}
