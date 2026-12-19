import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const LocalProjectSeedSchema = z.object({
  id: z.string().min(2).max(80).optional(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
  name: z.string().min(2).max(120),
  description: z.string().max(400).default(''),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#38bdf8'),
  pathMatchers: z.array(z.string().min(1).max(400)).default([]),
  gitRepoPath: z.string().max(400).nullable().default(null),
  priority: z.number().int().min(1).max(1000).default(50),
});

const LocalSubscriptionSeedSchema = z.object({
  id: z.string().min(2).max(80),
  name: z.string().min(2).max(120),
  platform: z.string().min(2).max(80),
  monthlyCostUsd: z.number().nonnegative().max(10_000),
  active: z.boolean().default(true),
  billingDay: z.number().int().min(1).max(31).default(1),
});

export const LocalConfigSchema = z.object({
  projects: z.array(LocalProjectSeedSchema).default([]),
  ignorePathPatterns: z.array(z.string().min(1).max(200)).default([]),
  subscriptions: z.array(LocalSubscriptionSeedSchema).default([]),
});

export type NexusLocalConfig = z.infer<typeof LocalConfigSchema>;

export const EMPTY_LOCAL_CONFIG: NexusLocalConfig = {
  projects: [],
  ignorePathPatterns: [],
  subscriptions: [],
};

let activeIgnorePatterns: string[] = [];

export function getActiveIgnorePatterns(): string[] {
  return activeIgnorePatterns;
}

export function setActiveIgnorePatterns(patterns: string[]): void {
  activeIgnorePatterns = patterns
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0);
}

/**
 * Loads optional gitignored `nexus.local.json` from repo root (or NEXUS_LOCAL_CONFIG env path).
 * Returns empty defaults on fresh public clones so zero personal paths are ever bundled in source.
 */
export function loadLocalConfig(repoRoot?: string): NexusLocalConfig {
  const customPath = process.env.NEXUS_LOCAL_CONFIG?.trim();
  const configPath = customPath
    ? path.resolve(customPath)
    : repoRoot
      ? path.join(repoRoot, 'nexus.local.json')
      : null;

  if (!configPath || !fs.existsSync(configPath)) {
    setActiveIgnorePatterns([]);
    return EMPTY_LOCAL_CONFIG;
  }

  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = LocalConfigSchema.parse(JSON.parse(raw));
    setActiveIgnorePatterns(parsed.ignorePathPatterns);
    return parsed;
  } catch (err) {
    process.stderr.write(
      `[nexus] Warning: could not parse ${configPath}, using clean defaults: ${err instanceof Error ? err.message : String(err)}\n`
    );
    setActiveIgnorePatterns([]);
    return EMPTY_LOCAL_CONFIG;
  }
}
