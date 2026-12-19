import { describe, expect, it } from 'vitest';
import {
  formatCompactNumber,
  formatDurationMs,
  formatUsd,
  IngestEventSchema,
  isEventOnlyTokens,
  sumTokens5D,
} from '../src/index.js';

describe('@nexus/shared formatters and schemas', () => {
  it('formats compact telemetry numbers without ellipsis truncation', () => {
    expect(formatCompactNumber(null)).toBe('—');
    expect(formatCompactNumber(undefined)).toBe('—');
    expect(formatCompactNumber(0)).toBe('0');
    expect(formatCompactNumber(942)).toBe('942');
    expect(formatCompactNumber(48_210)).toBe('48.2K');
    expect(formatCompactNumber(1_243_900)).toBe('1.24M');
    expect(formatCompactNumber(2_500_000_000)).toBe('2.50B');
    expect(formatCompactNumber(1_243_900)).not.toContain('...');
  });

  it('distinguishes EVENT_ONLY null tokens from zero-token turns', () => {
    expect(
      isEventOnlyTokens({
        uncachedInputTokens: null,
        cachedInputTokens: null,
        cacheWriteTokens: null,
        outputTokens: null,
        reasoningTokens: null,
      })
    ).toBe(true);

    expect(
      isEventOnlyTokens({
        uncachedInputTokens: 1200,
        cachedInputTokens: 400,
        cacheWriteTokens: 0,
        outputTokens: 180,
        reasoningTokens: 0,
      })
    ).toBe(false);

    expect(
      sumTokens5D({
        uncachedInputTokens: 1000,
        cachedInputTokens: 2500,
        cacheWriteTokens: 100,
        outputTokens: 300,
        reasoningTokens: 50,
      })
    ).toBe(3950);
  });

  it('formats USD and durations cleanly', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.0042)).toBe('$0.0042');
    expect(formatUsd(24.5)).toBe('$24.50');
    expect(formatDurationMs(450)).toBe('450ms');
    expect(formatDurationMs(12_400)).toBe('12.4s');
    expect(formatDurationMs(12_400, 'tr')).toBe('12.4sn');
  });

  it('validates local ingest telemetry payload via Zod', () => {
    const parsed = IngestEventSchema.parse({
      externalId: 'evt-test-01',
      sessionId: 'sess-01',
      agentName: 'Local Test Bot',
      model: 'gemini-4-carbon-high',
      billingMode: 'SUBSCRIPTION_QUOTA',
      tokenAccuracy: 'EXACT',
      uncachedInputTokens: 4200,
      cachedInputTokens: 12800,
      outputTokens: 610,
    });
    expect(parsed.agentClass).toBe('OBSERVABLE_AGENT');
    expect(parsed.cachedInputTokens).toBe(12800);
  });
});
