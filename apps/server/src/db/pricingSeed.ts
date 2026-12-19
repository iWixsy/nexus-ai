import type { Tokens5D } from '@nexus/shared';

export interface PricingRule {
  id: string;
  provider: string;
  modelPattern: string;
  displayName: string;
  inputPer1MUsd: number;
  cachedInputPer1MUsd: number;
  cacheWritePer1MUsd: number;
  outputPer1MUsd: number;
  reasoningPer1MUsd: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export const INITIAL_PRICING_CATALOG: PricingRule[] = [
  // Google / Antigravity Models (verified on local machine)
  {
    id: 'google-gemini-4-carbon-high',
    provider: 'google',
    modelPattern: 'gemini-4-carbon-high',
    displayName: 'Gemini 4 Carbon (High)',
    inputPer1MUsd: 2.50,
    cachedInputPer1MUsd: 0.25,
    cacheWritePer1MUsd: 0.625,
    outputPer1MUsd: 15.00,
    reasoningPer1MUsd: 15.00,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-4-neon-xhigh',
    provider: 'google',
    modelPattern: 'gemini-4-neon-xhigh',
    displayName: 'Gemini 4 Neon (XHigh)',
    inputPer1MUsd: 3.50,
    cachedInputPer1MUsd: 0.35,
    cacheWritePer1MUsd: 0.875,
    outputPer1MUsd: 18.00,
    reasoningPer1MUsd: 18.00,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-4-argon-high',
    provider: 'google',
    modelPattern: 'gemini-4-argon-high',
    displayName: 'Gemini 4 Argon (High)',
    inputPer1MUsd: 2.00,
    cachedInputPer1MUsd: 0.20,
    cacheWritePer1MUsd: 0.50,
    outputPer1MUsd: 12.00,
    reasoningPer1MUsd: 12.00,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-4-hydrogen-tiered-xhigh',
    provider: 'google',
    modelPattern: 'gemini-4-hydrogen-tiered-xhigh',
    displayName: 'Gemini 4 Hydrogen Tiered (XHigh)',
    inputPer1MUsd: 1.50,
    cachedInputPer1MUsd: 0.15,
    cacheWritePer1MUsd: 0.375,
    outputPer1MUsd: 8.00,
    reasoningPer1MUsd: 8.00,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-4-hydrogen-tiered-high',
    provider: 'google',
    modelPattern: 'gemini-4-hydrogen-tiered-high',
    displayName: 'Gemini 4 Hydrogen Tiered (High)',
    inputPer1MUsd: 1.00,
    cachedInputPer1MUsd: 0.10,
    cacheWritePer1MUsd: 0.25,
    outputPer1MUsd: 5.00,
    reasoningPer1MUsd: 5.00,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-3.5-flash-lite',
    provider: 'google',
    modelPattern: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash Lite',
    inputPer1MUsd: 0.15,
    cachedInputPer1MUsd: 0.0375,
    cacheWritePer1MUsd: 0.05,
    outputPer1MUsd: 0.60,
    reasoningPer1MUsd: 0.60,
    effectiveFrom: '2025-06-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-2.5-pro',
    provider: 'google',
    modelPattern: 'gemini-2.5-pro',
    displayName: 'Gemini 2.5 Pro',
    inputPer1MUsd: 1.25,
    cachedInputPer1MUsd: 0.31,
    cacheWritePer1MUsd: 0.40,
    outputPer1MUsd: 10.00,
    reasoningPer1MUsd: 10.00,
    effectiveFrom: '2025-01-01',
    effectiveTo: null,
  },
  {
    id: 'google-gemini-2.5-flash',
    provider: 'google',
    modelPattern: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    inputPer1MUsd: 0.30,
    cachedInputPer1MUsd: 0.075,
    cacheWritePer1MUsd: 0.10,
    outputPer1MUsd: 2.50,
    reasoningPer1MUsd: 2.50,
    effectiveFrom: '2025-01-01',
    effectiveTo: null,
  },

  // OpenAI / Codex Models (verified on local machine)
  {
    id: 'openai-gpt-6-luna',
    provider: 'openai',
    modelPattern: 'gpt-6-luna',
    displayName: 'GPT-6 Luna (Codex)',
    inputPer1MUsd: 2.50,
    cachedInputPer1MUsd: 0.25,
    cacheWritePer1MUsd: 0.0,
    outputPer1MUsd: 12.00,
    reasoningPer1MUsd: 12.00,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  {
    id: 'openai-codex-auto-review',
    provider: 'openai',
    modelPattern: 'codex-auto-review',
    displayName: 'Codex Auto Review',
    inputPer1MUsd: 1.50,
    cachedInputPer1MUsd: 0.15,
    cacheWritePer1MUsd: 0.0,
    outputPer1MUsd: 6.00,
    reasoningPer1MUsd: 6.00,
    effectiveFrom: '2025-06-01',
    effectiveTo: null,
  },
  {
    id: 'openai-gpt-5',
    provider: 'openai',
    modelPattern: 'gpt-5',
    displayName: 'GPT-5',
    inputPer1MUsd: 1.75,
    cachedInputPer1MUsd: 0.175,
    cacheWritePer1MUsd: 0.0,
    outputPer1MUsd: 14.00,
    reasoningPer1MUsd: 14.00,
    effectiveFrom: '2025-08-01',
    effectiveTo: null,
  },
  {
    id: 'openai-gpt-4.1',
    provider: 'openai',
    modelPattern: 'gpt-4.1',
    displayName: 'GPT-4.1',
    inputPer1MUsd: 2.00,
    cachedInputPer1MUsd: 0.50,
    cacheWritePer1MUsd: 0.0,
    outputPer1MUsd: 8.00,
    reasoningPer1MUsd: 8.00,
    effectiveFrom: '2025-04-01',
    effectiveTo: null,
  },
  {
    id: 'openai-gpt-4o',
    provider: 'openai',
    modelPattern: 'gpt-4o',
    displayName: 'GPT-4o',
    inputPer1MUsd: 2.50,
    cachedInputPer1MUsd: 1.25,
    cacheWritePer1MUsd: 0.0,
    outputPer1MUsd: 10.00,
    reasoningPer1MUsd: 10.00,
    effectiveFrom: '2024-05-01',
    effectiveTo: null,
  },
  {
    id: 'openai-o3',
    provider: 'openai',
    modelPattern: 'o3',
    displayName: 'OpenAI o3',
    inputPer1MUsd: 2.00,
    cachedInputPer1MUsd: 0.50,
    cacheWritePer1MUsd: 0.0,
    outputPer1MUsd: 8.00,
    reasoningPer1MUsd: 8.00,
    effectiveFrom: '2025-04-01',
    effectiveTo: null,
  },

  // Anthropic Models
  {
    id: 'anthropic-claude-opus-4-5',
    provider: 'anthropic',
    modelPattern: 'claude-opus-4',
    displayName: 'Claude Opus 4.x',
    inputPer1MUsd: 5.00,
    cachedInputPer1MUsd: 0.50,
    cacheWritePer1MUsd: 6.25,
    outputPer1MUsd: 25.00,
    reasoningPer1MUsd: 25.00,
    effectiveFrom: '2025-05-01',
    effectiveTo: null,
  },
  {
    id: 'anthropic-claude-sonnet-4-5',
    provider: 'anthropic',
    modelPattern: 'claude-sonnet-4',
    displayName: 'Claude Sonnet 4.x',
    inputPer1MUsd: 3.00,
    cachedInputPer1MUsd: 0.30,
    cacheWritePer1MUsd: 3.75,
    outputPer1MUsd: 15.00,
    reasoningPer1MUsd: 15.00,
    effectiveFrom: '2025-05-01',
    effectiveTo: null,
  },
  {
    id: 'anthropic-claude-3-5-haiku',
    provider: 'anthropic',
    modelPattern: 'claude-3-5-haiku',
    displayName: 'Claude 3.5 Haiku',
    inputPer1MUsd: 0.80,
    cachedInputPer1MUsd: 0.08,
    cacheWritePer1MUsd: 1.00,
    outputPer1MUsd: 4.00,
    reasoningPer1MUsd: 4.00,
    effectiveFrom: '2024-10-01',
    effectiveTo: null,
  },
];

export function matchPricingRule(
  catalog: PricingRule[],
  modelName: string,
  occurredDateIso?: string
): PricingRule {
  const lower = modelName.toLowerCase();
  const dateKey = (occurredDateIso ?? new Date().toISOString()).slice(0, 10);

  // 1. Exact pattern match within effective date range
  const exact = catalog.find(
    (r) =>
      r.modelPattern.toLowerCase() === lower &&
      r.effectiveFrom <= dateKey &&
      (!r.effectiveTo || r.effectiveTo >= dateKey)
  );
  if (exact) return exact;

  // 2. Prefix / substring match
  const partial = catalog.find(
    (r) =>
      lower.includes(r.modelPattern.toLowerCase()) &&
      r.effectiveFrom <= dateKey &&
      (!r.effectiveTo || r.effectiveTo >= dateKey)
  );
  if (partial) return partial;

  // 3. Smart tier fallback so new/future cloud models never compute $0 shadow value
  if (lower.includes('ollama') || lower.includes('lmstudio') || lower.includes('local')) {
    return {
      id: 'local-zero',
      provider: 'local',
      modelPattern: 'local',
      displayName: modelName,
      inputPer1MUsd: 0,
      cachedInputPer1MUsd: 0,
      cacheWritePer1MUsd: 0,
      outputPer1MUsd: 0,
      reasoningPer1MUsd: 0,
      effectiveFrom: '2020-01-01',
      effectiveTo: null,
    };
  }
  if (lower.includes('flash-lite') || lower.includes('mini') || lower.includes('haiku')) {
    return INITIAL_PRICING_CATALOG[5]!;
  }
  if (lower.includes('gemini-4')) {
    return INITIAL_PRICING_CATALOG[0]!;
  }
  if (lower.includes('gpt') || lower.includes('codex')) {
    return INITIAL_PRICING_CATALOG[8]!;
  }
  if (lower.includes('claude')) {
    return INITIAL_PRICING_CATALOG[15]!;
  }
  return INITIAL_PRICING_CATALOG[3]!;
}

export function compute5DCostUsd(
  rule: PricingRule,
  tokens: Tokens5D
): { actualUsd: number; unoptimizedUsd: number; savedByCacheUsd: number } {
  const uncachedIn = tokens.uncachedInputTokens ?? 0;
  const cachedIn = tokens.cachedInputTokens ?? 0;
  const cacheWrite = tokens.cacheWriteTokens ?? 0;
  const out = tokens.outputTokens ?? 0;
  const reasoning = tokens.reasoningTokens ?? 0;

  const actualUsd =
    (uncachedIn / 1_000_000) * rule.inputPer1MUsd +
    (cachedIn / 1_000_000) * rule.cachedInputPer1MUsd +
    (cacheWrite / 1_000_000) * rule.cacheWritePer1MUsd +
    (out / 1_000_000) * rule.outputPer1MUsd +
    (reasoning / 1_000_000) * rule.reasoningPer1MUsd;

  const unoptimizedUsd =
    ((uncachedIn + cachedIn + cacheWrite) / 1_000_000) * rule.inputPer1MUsd +
    (out / 1_000_000) * rule.outputPer1MUsd +
    (reasoning / 1_000_000) * rule.reasoningPer1MUsd;

  return {
    actualUsd: Math.max(0, Number(actualUsd.toFixed(6))),
    unoptimizedUsd: Math.max(0, Number(unoptimizedUsd.toFixed(6))),
    savedByCacheUsd: Math.max(0, Number((unoptimizedUsd - actualUsd).toFixed(6))),
  };
}
