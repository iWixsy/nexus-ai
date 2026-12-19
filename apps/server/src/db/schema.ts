import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  check,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import type { AgentClass, AgentStatus, BillingMode, TaskStatus, TokenAccuracy } from '@nexus/shared';

export interface ToolCallTrace {
  name: string;
  durationMs?: number;
  status: 'ok' | 'error';
  summary?: string;
}

// 1. projects — Workspace Path Resolver rules, git repo path, visual identity
export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    colorHex: text('color_hex').notNull().default('#f59e0b'),
    pathMatchersJson: text('path_matchers_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`('[]')`),
    gitRepoPath: text('git_repo_path'),
    priority: integer('priority').notNull().default(100),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_projects_slug').on(table.slug),
    index('idx_projects_priority').on(table.priority),
  ]
);

// 2. agents — OBSERVABLE_AGENT vs MANAGED_SERVICE_AGENT
export const agents = sqliteTable(
  'agents',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    roleTitle: text('role_title').notNull().default('AI Agent'),
    agentClass: text('agent_class').$type<AgentClass>().notNull().default('OBSERVABLE_AGENT'),
    status: text('status').$type<AgentStatus>().notNull().default('Idle'),
    platform: text('platform').notNull(),
    defaultModel: text('default_model').notNull().default('unknown'),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    workingDirectory: text('working_directory'),
    startCommand: text('start_command'),
    healthcheckUrl: text('healthcheck_url'),
    managedPid: integer('managed_pid'),
    currentTaskTitle: text('current_task_title'),
    lastActiveAt: text('last_active_at'),
    recentErrorsJson: text('recent_errors_json', { mode: 'json' })
      .$type<Array<{ occurredAt: string; message: string }>>()
      .notNull()
      .default(sql`('[]')`),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_agents_class_status').on(table.agentClass, table.status),
    index('idx_agents_platform').on(table.platform),
    index('idx_agents_project').on(table.projectId),
    check('chk_agents_class', sql`${table.agentClass} IN ('OBSERVABLE_AGENT', 'MANAGED_SERVICE_AGENT')`),
  ]
);

// 3. model_pricing_catalog — Historical 5D token pricing (effective_from..effective_to)
export const modelPricingCatalog = sqliteTable(
  'model_pricing_catalog',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    modelPattern: text('model_pattern').notNull(),
    displayName: text('display_name').notNull(),
    inputPer1MUsd: real('input_per_1m_usd').notNull(),
    cachedInputPer1MUsd: real('cached_input_per_1m_usd').notNull().default(0),
    cacheWritePer1MUsd: real('cache_write_per_1m_usd').notNull().default(0),
    outputPer1MUsd: real('output_per_1m_usd').notNull(),
    reasoningPer1MUsd: real('reasoning_per_1m_usd').notNull().default(0),
    effectiveFrom: text('effective_from').notNull(),
    effectiveTo: text('effective_to'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_pricing_pattern_from').on(table.provider, table.modelPattern, table.effectiveFrom),
    index('idx_pricing_lookup').on(table.modelPattern, table.effectiveFrom),
  ]
);

// 4. tasks — Session / task aggregate with 5D nullable tokens & strict billing isolation
export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    externalId: text('external_id').notNull(),
    platform: text('platform').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    status: text('status').$type<TaskStatus>().notNull().default('completed'),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    agentId: text('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    parentTaskId: text('parent_task_id').references((): AnySQLiteColumn => tasks.id, { onDelete: 'set null' }),
    primaryModel: text('primary_model').notNull().default('unknown'),
    billingMode: text('billing_mode').$type<BillingMode>().notNull(),
    tokenAccuracy: text('token_accuracy').$type<TokenAccuracy>().notNull(),
    uncachedInputTokens: integer('uncached_input_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    outputTokens: integer('output_tokens'),
    reasoningTokens: integer('reasoning_tokens'),
    turnCount: integer('turn_count').notNull().default(0),
    realApiCostUsd: real('real_api_cost_usd').notNull().default(0),
    shadowApiValueUsd: real('shadow_api_value_usd').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    anomalyScore: real('anomaly_score'),
    isAnomaly: integer('is_anomaly', { mode: 'boolean' }).notNull().default(false),
    sourceFile: text('source_file'),
    startedAt: text('started_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_tasks_platform_ext').on(table.platform, table.externalId),
    index('idx_tasks_started').on(table.startedAt),
    index('idx_tasks_project_started').on(table.projectId, table.startedAt),
    index('idx_tasks_agent_started').on(table.agentId, table.startedAt),
    index('idx_tasks_status').on(table.status, table.startedAt),
    index('idx_tasks_anomaly').on(table.isAnomaly, table.anomalyScore),
    check('chk_tasks_billing', sql`${table.billingMode} IN ('API_BILLED', 'SUBSCRIPTION_QUOTA', 'LOCAL_FREE')`),
    check('chk_tasks_accuracy', sql`${table.tokenAccuracy} IN ('EXACT', 'ESTIMATED_TOKENIZER', 'NOT_APPLICABLE')`),
    check('chk_tasks_real_cost_iso', sql`${table.billingMode} = 'API_BILLED' OR ${table.realApiCostUsd} = 0.0`),
    check(
      'chk_tasks_null_when_na',
      sql`${table.tokenAccuracy} != 'NOT_APPLICABLE' OR (${table.uncachedInputTokens} IS NULL AND ${table.cachedInputTokens} IS NULL AND ${table.cacheWriteTokens} IS NULL AND ${table.outputTokens} IS NULL AND ${table.reasoningTokens} IS NULL)`
    ),
  ]
);

// 5. task_turns — Turn Waterfall step-by-step telemetry
export const taskTurns = sqliteTable(
  'task_turns',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    turnIndex: integer('turn_index').notNull(),
    externalTurnId: text('external_turn_id').notNull(),
    platform: text('platform').notNull(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    agentId: text('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    model: text('model').notNull(),
    billingMode: text('billing_mode').$type<BillingMode>().notNull(),
    tokenAccuracy: text('token_accuracy').$type<TokenAccuracy>().notNull(),
    uncachedInputTokens: integer('uncached_input_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    outputTokens: integer('output_tokens'),
    reasoningTokens: integer('reasoning_tokens'),
    cacheHitRatio: real('cache_hit_ratio').notNull().default(0),
    realApiCostUsd: real('real_api_cost_usd').notNull().default(0),
    shadowApiValueUsd: real('shadow_api_value_usd').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    toolCallsJson: text('tool_calls_json', { mode: 'json' })
      .$type<ToolCallTrace[]>()
      .notNull()
      .default(sql`('[]')`),
    summary: text('summary').notNull().default(''),
    occurredAt: text('occurred_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_turns_task_ext').on(table.taskId, table.externalTurnId),
    index('idx_turns_task_seq').on(table.taskId, table.turnIndex),
    index('idx_turns_occurred').on(table.occurredAt),
    index('idx_turns_model_occurred').on(table.model, table.occurredAt),
    index('idx_turns_project_occurred').on(table.projectId, table.occurredAt),
    index('idx_turns_agent_occurred').on(table.agentId, table.occurredAt),
    check('chk_turns_billing', sql`${table.billingMode} IN ('API_BILLED', 'SUBSCRIPTION_QUOTA', 'LOCAL_FREE')`),
    check('chk_turns_accuracy', sql`${table.tokenAccuracy} IN ('EXACT', 'ESTIMATED_TOKENIZER', 'NOT_APPLICABLE')`),
    check('chk_turns_real_cost_iso', sql`${table.billingMode} = 'API_BILLED' OR ${table.realApiCostUsd} = 0.0`),
  ]
);

// 6. agent_handoffs — Parent->Child subagent delegations for Agent Relationship Map
export const agentHandoffs = sqliteTable(
  'agent_handoffs',
  {
    id: text('id').primaryKey(),
    parentAgentId: text('parent_agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    childAgentId: text('child_agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    parentTaskId: text('parent_task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    childTaskId: text('child_task_id').references(() => tasks.id, { onDelete: 'set null' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    role: text('role').notNull(),
    model: text('model').notNull().default('inherit'),
    occurredAt: text('occurred_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_handoffs_unique').on(table.parentTaskId, table.childAgentId, table.occurredAt),
    index('idx_handoffs_parent').on(table.parentAgentId),
    index('idx_handoffs_child').on(table.childAgentId),
  ]
);

// 7. git_commits — Real local Git commits (EVENT_ONLY, correlated with AI tasks)
export const gitCommits = sqliteTable(
  'git_commits',
  {
    id: text('id').primaryKey(),
    commitHash: text('commit_hash').notNull(),
    shortHash: text('short_hash').notNull(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    authorName: text('author_name').notNull(),
    subject: text('subject').notNull(),
    filesChanged: integer('files_changed').notNull().default(0),
    insertions: integer('insertions').notNull().default(0),
    deletions: integer('deletions').notNull().default(0),
    committedAt: text('committed_at').notNull(),
    correlatedTaskId: text('correlated_task_id').references(() => tasks.id, { onDelete: 'set null' }),
  },
  (table) => [
    uniqueIndex('uq_git_project_hash').on(table.projectId, table.commitHash),
    index('idx_git_committed').on(table.committedAt),
    index('idx_git_correlated_task').on(table.correlatedTaskId),
  ]
);

// 8. activity_events — Unified feed including EVENT_ONLY (commits, deploys, heartbeats, errors)
export const activityEvents = sqliteTable(
  'activity_events',
  {
    id: text('id').primaryKey(),
    externalId: text('external_id').notNull(),
    eventType: text('event_type').notNull(),
    platform: text('platform').notNull(),
    title: text('title').notNull(),
    subtitle: text('subtitle').notNull().default(''),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    agentId: text('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    taskId: text('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    model: text('model'),
    billingMode: text('billing_mode').$type<BillingMode>().notNull().default('LOCAL_FREE'),
    tokenAccuracy: text('token_accuracy').$type<TokenAccuracy>().notNull().default('NOT_APPLICABLE'),
    uncachedInputTokens: integer('uncached_input_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    outputTokens: integer('output_tokens'),
    reasoningTokens: integer('reasoning_tokens'),
    realApiCostUsd: real('real_api_cost_usd').notNull().default(0),
    shadowApiValueUsd: real('shadow_api_value_usd').notNull().default(0),
    durationMs: integer('duration_ms'),
    occurredAt: text('occurred_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_activity_platform_ext').on(table.platform, table.externalId),
    index('idx_activity_occurred').on(table.occurredAt),
    index('idx_activity_project_occurred').on(table.projectId, table.occurredAt),
    check(
      'chk_activity_null_when_na',
      sql`${table.tokenAccuracy} != 'NOT_APPLICABLE' OR (${table.uncachedInputTokens} IS NULL AND ${table.cachedInputTokens} IS NULL AND ${table.cacheWriteTokens} IS NULL AND ${table.outputTokens} IS NULL AND ${table.reasoningTokens} IS NULL)`
    ),
  ]
);

// 9. collector_cursors — Incremental tailing offsets (file_path, byte_offset, mtime_ms)
export const collectorCursors = sqliteTable(
  'collector_cursors',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    collectorName: text('collector_name').notNull(),
    filePath: text('file_path').notNull(),
    byteOffset: integer('byte_offset').notNull().default(0),
    mtimeMs: real('mtime_ms').notNull().default(0),
    lastSyncedAt: text('last_synced_at').notNull(),
    status: text('status').notNull().default('healthy'),
    lastError: text('last_error'),
  },
  (table) => [
    uniqueIndex('uq_cursor_collector_file').on(table.collectorName, table.filePath),
    index('idx_cursor_collector').on(table.collectorName),
  ]
);

// 10. hourly_usage_rollups — Pre-aggregated hourly 5D telemetry
export const hourlyUsageRollups = sqliteTable(
  'hourly_usage_rollups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    bucketHour: text('bucket_hour').notNull(),
    platform: text('platform').notNull(),
    model: text('model').notNull(),
    projectKey: text('project_key').notNull().default('__unassigned__'),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    billingMode: text('billing_mode').$type<BillingMode>().notNull(),
    tokenAccuracy: text('token_accuracy').$type<TokenAccuracy>().notNull(),
    turnCount: integer('turn_count').notNull().default(0),
    taskCount: integer('task_count').notNull().default(0),
    uncachedInputTokens: integer('uncached_input_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    outputTokens: integer('output_tokens'),
    reasoningTokens: integer('reasoning_tokens'),
    realApiCostUsd: real('real_api_cost_usd').notNull().default(0),
    shadowApiValueUsd: real('shadow_api_value_usd').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_hourly_rollup').on(
      table.bucketHour,
      table.platform,
      table.model,
      table.projectKey,
      table.billingMode,
      table.tokenAccuracy
    ),
    index('idx_hourly_bucket').on(table.bucketHour),
    index('idx_hourly_project').on(table.projectId, table.bucketHour),
  ]
);

// 11. daily_usage_rollups — Pre-aggregated daily 5D telemetry
export const dailyUsageRollups = sqliteTable(
  'daily_usage_rollups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    bucketDate: text('bucket_date').notNull(),
    platform: text('platform').notNull(),
    model: text('model').notNull(),
    projectKey: text('project_key').notNull().default('__unassigned__'),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    billingMode: text('billing_mode').$type<BillingMode>().notNull(),
    tokenAccuracy: text('token_accuracy').$type<TokenAccuracy>().notNull(),
    turnCount: integer('turn_count').notNull().default(0),
    taskCount: integer('task_count').notNull().default(0),
    uncachedInputTokens: integer('uncached_input_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    outputTokens: integer('output_tokens'),
    reasoningTokens: integer('reasoning_tokens'),
    realApiCostUsd: real('real_api_cost_usd').notNull().default(0),
    shadowApiValueUsd: real('shadow_api_value_usd').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_daily_rollup').on(
      table.bucketDate,
      table.platform,
      table.model,
      table.projectKey,
      table.billingMode,
      table.tokenAccuracy
    ),
    index('idx_daily_bucket').on(table.bucketDate),
    index('idx_daily_project').on(table.projectId, table.bucketDate),
  ]
);

// 12. subscriptions & budget_settings
export const subscriptions = sqliteTable('subscriptions', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  monthlyCostUsd: real('monthly_cost_usd').notNull().default(0),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  billingDay: integer('billing_day').notNull().default(1),
  updatedAt: text('updated_at').notNull(),
});

export const budgetSettings = sqliteTable('budget_settings', {
  id: text('id').primaryKey(),
  monthlyRealApiBudgetUsd: real('monthly_real_api_budget_usd').notNull().default(50),
  dailyRealApiAlertUsd: real('daily_real_api_alert_usd').notNull().default(5),
  monthlyShadowTargetUsd: real('monthly_shadow_target_usd').notNull().default(500),
  alertThresholdPercent: integer('alert_threshold_percent').notNull().default(80),
  updatedAt: text('updated_at').notNull(),
});

// 13. daily_journals — Automatic Daily AI Journal + user notes
export const dailyJournals = sqliteTable(
  'daily_journals',
  {
    date: text('date').primaryKey(),
    headline: text('headline').notNull(),
    autoSummaryMarkdown: text('auto_summary_markdown').notNull(),
    userNotes: text('user_notes').notNull().default(''),
    totalTokens: integer('total_tokens').notNull().default(0),
    taskCount: integer('task_count').notNull().default(0),
    commitCount: integer('commit_count').notNull().default(0),
    topProjectName: text('top_project_name'),
    updatedAt: text('updated_at').notNull(),
  }
);

// 14. vault_credentials — Windows DPAPI + AES-256-GCM envelope encrypted secrets
export const vaultCredentials = sqliteTable(
  'vault_credentials',
  {
    connectorId: text('connector_id').primaryKey(),
    label: text('label').notNull(),
    ciphertextB64: text('ciphertext_b64').notNull(),
    ivB64: text('iv_b64').notNull(),
    authTagB64: text('auth_tag_b64').notNull(),
    wrappedDekB64: text('wrapped_dek_b64').notNull(),
    dekIvB64: text('dek_iv_b64').notNull(),
    dekTagB64: text('dek_tag_b64').notNull(),
    maskedHint: text('masked_hint').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  }
);

// 15. connector_configs — Optional cloud connectors metadata
export const connectorConfigs = sqliteTable(
  'connector_configs',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    allowedHost: text('allowed_host').notNull(),
    billingMode: text('billing_mode').$type<BillingMode>().notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    syncIntervalMinutes: integer('sync_interval_minutes').notNull().default(30),
    endpointPath: text('endpoint_path').notNull(),
    organizationFilter: text('organization_filter').notNull().default(''),
    notes: text('notes').notNull().default(''),
    lastSyncedAt: text('last_synced_at'),
    lastStatus: text('last_status').notNull().default('unconfigured'),
    lastError: text('last_error'),
    updatedAt: text('updated_at').notNull(),
  }
);

// 16. import_batches — Official ChatGPT / Claude ZIP export audit log
export const importBatches = sqliteTable(
  'import_batches',
  {
    id: text('id').primaryKey(),
    sourceType: text('source_type').notNull(),
    fileName: text('file_name').notNull(),
    conversationsImported: integer('conversations_imported').notNull().default(0),
    turnsImported: integer('turns_imported').notNull().default(0),
    importedAt: text('imported_at').notNull(),
  }
);
