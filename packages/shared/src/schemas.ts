import { z } from 'zod';
import {
  AGENT_CLASSES,
  AGENT_STATUSES,
  BILLING_MODES,
  DATE_RANGE_PRESETS,
  PLATFORMS,
  TASK_STATUSES,
  TOKEN_ACCURACIES,
} from './constants.js';

export const DateRangeQuerySchema = z.object({
  range: z.enum(DATE_RANGE_PRESETS).default('30d'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const AnalyticsFilterSchema = DateRangeQuerySchema.extend({
  granularity: z.enum(['hour', 'day', 'week', 'month']).default('day'),
  platform: z.string().optional(),
  model: z.string().optional(),
  projectSlug: z.string().optional(),
  agentId: z.string().optional(),
  accuracy: z.enum(['ALL', ...TOKEN_ACCURACIES]).default('ALL'),
});

export const IngestTurnToolCallSchema = z.object({
  name: z.string().min(1).max(160),
  durationMs: z.number().int().nonnegative().optional(),
  status: z.enum(['ok', 'error']).default('ok'),
  summary: z.string().max(500).optional(),
});

export const IngestEventSchema = z.object({
  externalId: z.string().min(1).max(240),
  platform: z.enum(PLATFORMS).default('local_ingest'),
  eventType: z.enum(['turn', 'task_status', 'commit', 'deploy', 'heartbeat', 'handoff']).default('turn'),
  sessionId: z.string().min(1).max(200),
  taskTitle: z.string().min(1).max(300).optional(),
  taskStatus: z.enum(TASK_STATUSES).optional(),
  agentId: z.string().min(1).max(120).optional(),
  agentName: z.string().min(1).max(160).optional(),
  agentClass: z.enum(AGENT_CLASSES).default('OBSERVABLE_AGENT'),
  agentStatus: z.enum(AGENT_STATUSES).optional(),
  parentAgentId: z.string().max(120).optional(),
  handoffRole: z.string().max(160).optional(),
  workspacePath: z.string().max(600).optional(),
  projectSlug: z.string().max(120).optional(),
  model: z.string().min(1).max(160).default('local-event'),
  billingMode: z.enum(BILLING_MODES).default('LOCAL_FREE'),
  tokenAccuracy: z.enum(TOKEN_ACCURACIES).default('EXACT'),
  uncachedInputTokens: z.number().int().nonnegative().nullable().default(null),
  cachedInputTokens: z.number().int().nonnegative().nullable().default(null),
  cacheWriteTokens: z.number().int().nonnegative().nullable().default(null),
  outputTokens: z.number().int().nonnegative().nullable().default(null),
  reasoningTokens: z.number().int().nonnegative().nullable().default(null),
  realApiCostUsd: z.number().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().nullable().default(null),
  occurredAt: z.string().datetime({ offset: true }).optional(),
  summary: z.string().max(1000).optional(),
  toolCalls: z.array(IngestTurnToolCallSchema).max(60).default([]),
});

export const IngestBatchSchema = z.object({
  events: z.array(IngestEventSchema).min(1).max(200),
});

export const VaultCredentialUpsertSchema = z.object({
  connectorId: z.enum(['openai_admin', 'anthropic_admin', 'vercel_api', 'github_pat']),
  label: z.string().min(2).max(120),
  secretValue: z.string().min(8).max(4096),
});

export const ConnectorConfigUpdateSchema = z.object({
  enabled: z.boolean(),
  syncIntervalMinutes: z.number().int().min(5).max(1440).default(30),
  endpointPath: z.string().min(1).max(240).optional(),
  organizationFilter: z.string().max(160).optional(),
  notes: z.string().max(500).optional(),
});

export const ManagedAgentCreateSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-_]{2,60}$/),
  name: z.string().min(2).max(120),
  platform: z.string().min(2).max(80).default('local_service'),
  defaultModel: z.string().min(1).max(120).default('local-automation'),
  workingDirectory: z.string().min(3).max(500),
  startCommand: z.string().min(2).max(500),
  healthcheckUrl: z.string().url().max(300).optional(),
  projectSlug: z.string().max(120).optional(),
});

export const ManagedAgentActionSchema = z.object({
  action: z.enum(['start', 'stop', 'restart']),
});

export const BudgetUpdateSchema = z.object({
  monthlyRealApiBudgetUsd: z.number().nonnegative().max(1_000_000),
  dailyRealApiAlertUsd: z.number().nonnegative().max(100_000),
  monthlyShadowTargetUsd: z.number().nonnegative().max(1_000_000),
  alertThresholdPercent: z.number().int().min(50).max(100).default(80),
});

export const SubscriptionUpsertSchema = z.object({
  id: z.string().min(2).max(80),
  name: z.string().min(2).max(120),
  platform: z.string().min(2).max(80),
  monthlyCostUsd: z.number().nonnegative().max(10_000),
  active: z.boolean().default(true),
  billingDay: z.number().int().min(1).max(31).default(1),
});

export const JournalNoteUpdateSchema = z.object({
  userNotes: z.string().max(8000),
});

export const ProjectCreateSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
  name: z.string().min(2).max(120),
  description: z.string().max(400).default(''),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#f59e0b'),
  pathMatchers: z.array(z.string().min(2).max(400)).min(1).max(12),
  gitRepoPath: z.string().max(400).nullable().default(null),
});
