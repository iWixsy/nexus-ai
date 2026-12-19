import React from 'react';
import {
  formatCompactNumber,
  formatPercent,
  sumTokens5D,
  type Tokens5D,
} from '@nexus/shared';
import { SPECTRUM_5D_COLORS, SPECTRUM_5D_LABELS } from '../../lib/format';

export function Spectrum5DBar({
  tokens,
  showLegend = true,
  compact = false,
}: {
  tokens: Tokens5D;
  showLegend?: boolean;
  compact?: boolean;
}) {
  const uncached = tokens.uncachedInputTokens ?? 0;
  const cached = tokens.cachedInputTokens ?? 0;
  const cacheWrite = tokens.cacheWriteTokens ?? 0;
  const output = tokens.outputTokens ?? 0;
  const reasoning = tokens.reasoningTokens ?? 0;
  const total = Math.max(0, sumTokens5D(tokens));

  const segments = [
    {
      key: 'uncachedInput',
      label: SPECTRUM_5D_LABELS.uncachedInput,
      short: 'Uncached',
      value: uncached,
      color: SPECTRUM_5D_COLORS.uncachedInput,
    },
    {
      key: 'cachedInput',
      label: SPECTRUM_5D_LABELS.cachedInput,
      short: 'Cached',
      value: cached,
      color: SPECTRUM_5D_COLORS.cachedInput,
    },
    {
      key: 'cacheWrite',
      label: SPECTRUM_5D_LABELS.cacheWrite,
      short: 'Write',
      value: cacheWrite,
      color: SPECTRUM_5D_COLORS.cacheWrite,
    },
    {
      key: 'output',
      label: SPECTRUM_5D_LABELS.output,
      short: 'Output',
      value: output,
      color: SPECTRUM_5D_COLORS.output,
    },
    {
      key: 'reasoning',
      label: SPECTRUM_5D_LABELS.reasoning,
      short: 'Reasoning',
      value: reasoning,
      color: SPECTRUM_5D_COLORS.reasoning,
    },
  ];

  return (
    <div className="space-y-2.5">
      <div
        className={`flex w-full overflow-hidden rounded-full border border-white/[0.08] bg-[#09090b] ${
          compact ? 'h-2' : 'h-3'
        }`}
        role="img"
        aria-label={`5D Token Spektrumu: Toplam ${formatCompactNumber(total)} token`}
      >
        {total === 0 ? (
          <div className="h-full w-full bg-white/[0.04]" />
        ) : (
          segments.map((seg) => {
            if (seg.value <= 0) return null;
            const pct = (seg.value / total) * 100;
            return (
              <div
                key={seg.key}
                style={{
                  width: `${Math.max(pct, 1.2)}%`,
                  backgroundColor: seg.color,
                }}
                title={`${seg.label}: ${formatCompactNumber(seg.value)} (${formatPercent(
                  seg.value / total,
                )})`}
                className="h-full transition-all duration-300"
              />
            );
          })
        )}
      </div>

      {showLegend && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {segments.map((seg) => {
            const ratio = total > 0 ? seg.value / total : 0;
            return (
              <div
                key={seg.key}
                className="min-w-0 rounded-lg border border-white/[0.06] bg-[#111318] px-2.5 py-1.5"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-[10px] font-medium text-zinc-400">
                    {seg.short}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-1 font-mono text-xs tabular-nums whitespace-nowrap text-white">
                  <span>{formatCompactNumber(seg.value)}</span>
                  <span className="text-[10px] text-zinc-500">
                    {formatPercent(ratio, 0)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
