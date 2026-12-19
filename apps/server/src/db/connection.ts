import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';
import { INITIAL_PRICING_CATALOG } from './pricingSeed.js';
import { EMPTY_LOCAL_CONFIG, type NexusLocalConfig } from '../config/localConfig.js';
import type { SearchHitItem } from '@nexus/shared';

export interface NexusDbContext {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  dbPath: string;
  dataDir: string;
  createAtomicBackup: () => { fileName: string; fullPath: string; sizeBytes: number; sha256: string; createdAt: string };
  restoreFromBackupFile: (uploadedFilePath: string) => void;
  searchEverything: (rawQuery: string, limit?: number) => SearchHitItem[];
  rebuildRollupsAndAnomalies: () => void;
  checkpointAndClose: () => void;
}

const BOOTSTRAP_DDL = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color_hex TEXT NOT NULL DEFAULT '#f59e0b',
  path_matchers_json TEXT NOT NULL DEFAULT '[]',
  git_repo_path TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_priority ON projects(priority);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_title TEXT NOT NULL DEFAULT 'AI Agent',
  agent_class TEXT NOT NULL DEFAULT 'OBSERVABLE_AGENT' CHECK (agent_class IN ('OBSERVABLE_AGENT', 'MANAGED_SERVICE_AGENT')),
  status TEXT NOT NULL DEFAULT 'Idle',
  platform TEXT NOT NULL,
  default_model TEXT NOT NULL DEFAULT 'unknown',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  working_directory TEXT,
  start_command TEXT,
  healthcheck_url TEXT,
  managed_pid INTEGER,
  current_task_title TEXT,
  last_active_at TEXT,
  recent_errors_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agents_class_status ON agents(agent_class, status);
CREATE INDEX IF NOT EXISTS idx_agents_platform ON agents(platform);
CREATE INDEX IF NOT EXISTS idx_agents_project ON agents(project_id);

CREATE TABLE IF NOT EXISTS model_pricing_catalog (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model_pattern TEXT NOT NULL,
  display_name TEXT NOT NULL,
  input_per_1m_usd REAL NOT NULL,
  cached_input_per_1m_usd REAL NOT NULL DEFAULT 0,
  cache_write_per_1m_usd REAL NOT NULL DEFAULT 0,
  output_per_1m_usd REAL NOT NULL,
  reasoning_per_1m_usd REAL NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(provider, model_pattern, effective_from)
);
CREATE INDEX IF NOT EXISTS idx_pricing_lookup ON model_pricing_catalog(model_pattern, effective_from);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  external_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  parent_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  primary_model TEXT NOT NULL DEFAULT 'unknown',
  billing_mode TEXT NOT NULL CHECK (billing_mode IN ('API_BILLED', 'SUBSCRIPTION_QUOTA', 'LOCAL_FREE')),
  token_accuracy TEXT NOT NULL CHECK (token_accuracy IN ('EXACT', 'ESTIMATED_TOKENIZER', 'NOT_APPLICABLE')),
  uncached_input_tokens INTEGER,
  cached_input_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  turn_count INTEGER NOT NULL DEFAULT 0,
  real_api_cost_usd REAL NOT NULL DEFAULT 0,
  shadow_api_value_usd REAL NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  anomaly_score REAL,
  is_anomaly INTEGER NOT NULL DEFAULT 0,
  source_file TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, external_id),
  CHECK (billing_mode = 'API_BILLED' OR real_api_cost_usd = 0.0),
  CHECK (token_accuracy != 'NOT_APPLICABLE' OR (
    uncached_input_tokens IS NULL AND
    cached_input_tokens IS NULL AND
    cache_write_tokens IS NULL AND
    output_tokens IS NULL AND
    reasoning_tokens IS NULL
  ))
);
CREATE INDEX IF NOT EXISTS idx_tasks_started ON tasks(started_at);
CREATE INDEX IF NOT EXISTS idx_tasks_project_started ON tasks(project_id, started_at);
CREATE INDEX IF NOT EXISTS idx_tasks_agent_started ON tasks(agent_id, started_at);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, started_at);
CREATE INDEX IF NOT EXISTS idx_tasks_anomaly ON tasks(is_anomaly, anomaly_score);

CREATE TABLE IF NOT EXISTS task_turns (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  turn_index INTEGER NOT NULL,
  external_turn_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  model TEXT NOT NULL,
  billing_mode TEXT NOT NULL CHECK (billing_mode IN ('API_BILLED', 'SUBSCRIPTION_QUOTA', 'LOCAL_FREE')),
  token_accuracy TEXT NOT NULL CHECK (token_accuracy IN ('EXACT', 'ESTIMATED_TOKENIZER', 'NOT_APPLICABLE')),
  uncached_input_tokens INTEGER,
  cached_input_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  cache_hit_ratio REAL NOT NULL DEFAULT 0,
  real_api_cost_usd REAL NOT NULL DEFAULT 0,
  shadow_api_value_usd REAL NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  UNIQUE(task_id, external_turn_id),
  CHECK (billing_mode = 'API_BILLED' OR real_api_cost_usd = 0.0)
);
CREATE INDEX IF NOT EXISTS idx_turns_task_seq ON task_turns(task_id, turn_index);
CREATE INDEX IF NOT EXISTS idx_turns_occurred ON task_turns(occurred_at);
CREATE INDEX IF NOT EXISTS idx_turns_model_occurred ON task_turns(model, occurred_at);
CREATE INDEX IF NOT EXISTS idx_turns_project_occurred ON task_turns(project_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_turns_agent_occurred ON task_turns(agent_id, occurred_at);

CREATE TABLE IF NOT EXISTS agent_handoffs (
  id TEXT PRIMARY KEY,
  parent_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  child_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  parent_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  child_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  role TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT 'inherit',
  occurred_at TEXT NOT NULL,
  UNIQUE(parent_task_id, child_agent_id, occurred_at)
);
CREATE INDEX IF NOT EXISTS idx_handoffs_parent ON agent_handoffs(parent_agent_id);
CREATE INDEX IF NOT EXISTS idx_handoffs_child ON agent_handoffs(child_agent_id);

CREATE TABLE IF NOT EXISTS git_commits (
  id TEXT PRIMARY KEY,
  commit_hash TEXT NOT NULL,
  short_hash TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  files_changed INTEGER NOT NULL DEFAULT 0,
  insertions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  committed_at TEXT NOT NULL,
  correlated_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  UNIQUE(project_id, commit_hash)
);
CREATE INDEX IF NOT EXISTS idx_git_committed ON git_commits(committed_at);
CREATE INDEX IF NOT EXISTS idx_git_correlated_task ON git_commits(correlated_task_id);

CREATE TABLE IF NOT EXISTS activity_events (
  id TEXT PRIMARY KEY,
  external_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  platform TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  model TEXT,
  billing_mode TEXT NOT NULL DEFAULT 'LOCAL_FREE',
  token_accuracy TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',
  uncached_input_tokens INTEGER,
  cached_input_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  real_api_cost_usd REAL NOT NULL DEFAULT 0,
  shadow_api_value_usd REAL NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  occurred_at TEXT NOT NULL,
  UNIQUE(platform, external_id),
  CHECK (token_accuracy != 'NOT_APPLICABLE' OR (
    uncached_input_tokens IS NULL AND
    cached_input_tokens IS NULL AND
    cache_write_tokens IS NULL AND
    output_tokens IS NULL AND
    reasoning_tokens IS NULL
  ))
);
CREATE INDEX IF NOT EXISTS idx_activity_occurred ON activity_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_activity_project_occurred ON activity_events(project_id, occurred_at);

CREATE TABLE IF NOT EXISTS collector_cursors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collector_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  byte_offset INTEGER NOT NULL DEFAULT 0,
  mtime_ms REAL NOT NULL DEFAULT 0,
  last_synced_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'healthy',
  last_error TEXT,
  UNIQUE(collector_name, file_path)
);
CREATE INDEX IF NOT EXISTS idx_cursor_collector ON collector_cursors(collector_name);

CREATE TABLE IF NOT EXISTS hourly_usage_rollups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bucket_hour TEXT NOT NULL,
  platform TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '__unassigned__',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  billing_mode TEXT NOT NULL,
  token_accuracy TEXT NOT NULL,
  turn_count INTEGER NOT NULL DEFAULT 0,
  task_count INTEGER NOT NULL DEFAULT 0,
  uncached_input_tokens INTEGER,
  cached_input_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  real_api_cost_usd REAL NOT NULL DEFAULT 0,
  shadow_api_value_usd REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(bucket_hour, platform, model, project_key, billing_mode, token_accuracy)
);
CREATE INDEX IF NOT EXISTS idx_hourly_bucket ON hourly_usage_rollups(bucket_hour);
CREATE INDEX IF NOT EXISTS idx_hourly_project ON hourly_usage_rollups(project_id, bucket_hour);

CREATE TABLE IF NOT EXISTS daily_usage_rollups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bucket_date TEXT NOT NULL,
  platform TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '__unassigned__',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  billing_mode TEXT NOT NULL,
  token_accuracy TEXT NOT NULL,
  turn_count INTEGER NOT NULL DEFAULT 0,
  task_count INTEGER NOT NULL DEFAULT 0,
  uncached_input_tokens INTEGER,
  cached_input_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  real_api_cost_usd REAL NOT NULL DEFAULT 0,
  shadow_api_value_usd REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(bucket_date, platform, model, project_key, billing_mode, token_accuracy)
);
CREATE INDEX IF NOT EXISTS idx_daily_bucket ON daily_usage_rollups(bucket_date);
CREATE INDEX IF NOT EXISTS idx_daily_project ON daily_usage_rollups(project_id, bucket_date);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  monthly_cost_usd REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  billing_day INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_settings (
  id TEXT PRIMARY KEY,
  monthly_real_api_budget_usd REAL NOT NULL DEFAULT 50,
  daily_real_api_alert_usd REAL NOT NULL DEFAULT 5,
  monthly_shadow_target_usd REAL NOT NULL DEFAULT 500,
  alert_threshold_percent INTEGER NOT NULL DEFAULT 80,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_journals (
  date TEXT PRIMARY KEY,
  headline TEXT NOT NULL,
  auto_summary_markdown TEXT NOT NULL,
  user_notes TEXT NOT NULL DEFAULT '',
  total_tokens INTEGER NOT NULL DEFAULT 0,
  task_count INTEGER NOT NULL DEFAULT 0,
  commit_count INTEGER NOT NULL DEFAULT 0,
  top_project_name TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_credentials (
  connector_id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  wrapped_dek_b64 TEXT NOT NULL,
  dek_iv_b64 TEXT NOT NULL,
  dek_tag_b64 TEXT NOT NULL,
  masked_hint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connector_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  allowed_host TEXT NOT NULL,
  billing_mode TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  sync_interval_minutes INTEGER NOT NULL DEFAULT 30,
  endpoint_path TEXT NOT NULL,
  organization_filter TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'unconfigured',
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  conversations_imported INTEGER NOT NULL DEFAULT 0,
  turns_imported INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL
);

-- FTS5 Unified Search Map + Virtual Table + Triggers
CREATE TABLE IF NOT EXISTS nexus_search_map (
  fts_rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('project', 'task', 'agent', 'journal')),
  entity_id TEXT NOT NULL,
  UNIQUE(entity_type, entity_id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS nexus_search_fts USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  title,
  subtitle,
  body,
  route UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_fts_project_ins AFTER INSERT ON projects BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'project', NEW.id WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='project' AND entity_id=NEW.id);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'project', NEW.id, NEW.name, 'Proje · ' || NEW.slug,
         NEW.description || ' ' || NEW.path_matchers_json || ' ' || COALESCE(NEW.git_repo_path, ''),
         '/projects/' || NEW.slug
  FROM nexus_search_map WHERE entity_type='project' AND entity_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_project_upd AFTER UPDATE OF slug, name, description, path_matchers_json, git_repo_path ON projects BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'project', NEW.id WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='project' AND entity_id=NEW.id);
  DELETE FROM nexus_search_fts WHERE rowid = (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='project' AND entity_id=NEW.id);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'project', NEW.id, NEW.name, 'Proje · ' || NEW.slug,
         NEW.description || ' ' || NEW.path_matchers_json || ' ' || COALESCE(NEW.git_repo_path, ''),
         '/projects/' || NEW.slug
  FROM nexus_search_map WHERE entity_type='project' AND entity_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_project_del AFTER DELETE ON projects BEGIN
  DELETE FROM nexus_search_fts WHERE rowid IN (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='project' AND entity_id=OLD.id);
  DELETE FROM nexus_search_map WHERE entity_type='project' AND entity_id=OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_task_ins AFTER INSERT ON tasks BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'task', NEW.id WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='task' AND entity_id=NEW.id);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'task', NEW.id, NEW.title, NEW.platform || ' · ' || NEW.primary_model,
         NEW.summary || ' ' || NEW.external_id || ' ' || COALESCE(NEW.source_file, ''),
         '/tasks?taskId=' || NEW.id
  FROM nexus_search_map WHERE entity_type='task' AND entity_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_task_upd AFTER UPDATE OF title, summary, primary_model, platform ON tasks BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'task', NEW.id WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='task' AND entity_id=NEW.id);
  DELETE FROM nexus_search_fts WHERE rowid = (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='task' AND entity_id=NEW.id);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'task', NEW.id, NEW.title, NEW.platform || ' · ' || NEW.primary_model,
         NEW.summary || ' ' || NEW.external_id || ' ' || COALESCE(NEW.source_file, ''),
         '/tasks?taskId=' || NEW.id
  FROM nexus_search_map WHERE entity_type='task' AND entity_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_task_del AFTER DELETE ON tasks BEGIN
  DELETE FROM nexus_search_fts WHERE rowid IN (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='task' AND entity_id=OLD.id);
  DELETE FROM nexus_search_map WHERE entity_type='task' AND entity_id=OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_agent_ins AFTER INSERT ON agents BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'agent', NEW.id WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='agent' AND entity_id=NEW.id);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'agent', NEW.id, NEW.name, NEW.role_title || ' · ' || NEW.platform,
         NEW.id || ' ' || NEW.agent_class || ' ' || NEW.default_model || ' ' || COALESCE(NEW.current_task_title, ''),
         '/agents?agentId=' || NEW.id
  FROM nexus_search_map WHERE entity_type='agent' AND entity_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_agent_upd AFTER UPDATE OF name, role_title, platform, default_model, current_task_title ON agents BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'agent', NEW.id WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='agent' AND entity_id=NEW.id);
  DELETE FROM nexus_search_fts WHERE rowid = (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='agent' AND entity_id=NEW.id);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'agent', NEW.id, NEW.name, NEW.role_title || ' · ' || NEW.platform,
         NEW.id || ' ' || NEW.agent_class || ' ' || NEW.default_model || ' ' || COALESCE(NEW.current_task_title, ''),
         '/agents?agentId=' || NEW.id
  FROM nexus_search_map WHERE entity_type='agent' AND entity_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_agent_del AFTER DELETE ON agents BEGIN
  DELETE FROM nexus_search_fts WHERE rowid IN (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='agent' AND entity_id=OLD.id);
  DELETE FROM nexus_search_map WHERE entity_type='agent' AND entity_id=OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_journal_ins AFTER INSERT ON daily_journals BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'journal', NEW.date WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='journal' AND entity_id=NEW.date);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'journal', NEW.date, NEW.headline, 'AI Günlüğü · ' || NEW.date,
         NEW.auto_summary_markdown || ' ' || NEW.user_notes,
         '/insights?date=' || NEW.date
  FROM nexus_search_map WHERE entity_type='journal' AND entity_id=NEW.date;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_journal_upd AFTER UPDATE OF headline, auto_summary_markdown, user_notes ON daily_journals BEGIN
  INSERT INTO nexus_search_map(entity_type, entity_id)
  SELECT 'journal', NEW.date WHERE NOT EXISTS (SELECT 1 FROM nexus_search_map WHERE entity_type='journal' AND entity_id=NEW.date);
  DELETE FROM nexus_search_fts WHERE rowid = (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='journal' AND entity_id=NEW.date);
  INSERT INTO nexus_search_fts(rowid, entity_type, entity_id, title, subtitle, body, route)
  SELECT fts_rowid, 'journal', NEW.date, NEW.headline, 'AI Günlüğü · ' || NEW.date,
         NEW.auto_summary_markdown || ' ' || NEW.user_notes,
         '/insights?date=' || NEW.date
  FROM nexus_search_map WHERE entity_type='journal' AND entity_id=NEW.date;
END;

DROP TRIGGER IF EXISTS trg_fts_journal_del;
CREATE TRIGGER trg_fts_journal_del AFTER DELETE ON daily_journals BEGIN
  DELETE FROM nexus_search_fts WHERE rowid IN (SELECT fts_rowid FROM nexus_search_map WHERE entity_type='journal' AND entity_id=OLD.date);
  DELETE FROM nexus_search_map WHERE entity_type='journal' AND entity_id=OLD.date;
END;
`;

function configurePragmas(sqlite: Database.Database): void {
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('temp_store = MEMORY');
  sqlite.pragma('cache_size = -32000');
}

function seedBaselineRecords(sqlite: Database.Database, localConfig: NexusLocalConfig = EMPTY_LOCAL_CONFIG): void {
  const now = new Date().toISOString();

  // 1. Seed Workspace Projects from optional gitignored `nexus.local.json` (zero hardcoded personal paths)
  const upsertProject = sqlite.prepare(`
    INSERT INTO projects (id, slug, name, description, color_hex, path_matchers_json, git_repo_path, priority, created_at, updated_at)
    VALUES (@id, @slug, @name, @description, @colorHex, @pathMatchersJson, @gitRepoPath, @priority, @now, @now)
    ON CONFLICT(slug) DO NOTHING
  `);

  const seedTx = sqlite.transaction(() => {
    for (const p of localConfig.projects) {
      upsertProject.run({
        id: p.id ?? `proj-${p.slug}`,
        slug: p.slug,
        name: p.name,
        description: p.description,
        colorHex: p.colorHex,
        pathMatchersJson: JSON.stringify(p.pathMatchers),
        gitRepoPath: p.gitRepoPath,
        priority: p.priority,
        now,
      });
    }

    // 2. Seed Pricing Catalog
    const upsertPrice = sqlite.prepare(`
      INSERT INTO model_pricing_catalog (
        id, provider, model_pattern, display_name,
        input_per_1m_usd, cached_input_per_1m_usd, cache_write_per_1m_usd,
        output_per_1m_usd, reasoning_per_1m_usd, effective_from, effective_to, created_at
      ) VALUES (
        @id, @provider, @modelPattern, @displayName,
        @inputPer1MUsd, @cachedInputPer1MUsd, @cacheWritePer1MUsd,
        @outputPer1MUsd, @reasoningPer1MUsd, @effectiveFrom, @effectiveTo, @now
      ) ON CONFLICT(id) DO NOTHING
    `);
    for (const rule of INITIAL_PRICING_CATALOG) {
      upsertPrice.run({ ...rule, now });
    }

    // 3. Seed Subscriptions (from localConfig or neutral defaults) & Budget Settings
    const upsertSub = sqlite.prepare(`
      INSERT INTO subscriptions (id, name, platform, monthly_cost_usd, active, billing_day, updated_at)
      VALUES (@id, @name, @platform, @monthlyCostUsd, @active, @billingDay, @now)
      ON CONFLICT(id) DO NOTHING
    `);
    const subsToSeed =
      localConfig.subscriptions.length > 0
        ? localConfig.subscriptions
        : [
            {
              id: 'sub-google-ai-pro',
              name: 'Google AI / Antigravity Plan',
              platform: 'antigravity',
              monthlyCostUsd: 20,
              active: true,
              billingDay: 1,
            },
            {
              id: 'sub-openai-plus-codex',
              name: 'ChatGPT Plus / Codex CLI',
              platform: 'openai_codex',
              monthlyCostUsd: 20,
              active: true,
              billingDay: 1,
            },
          ];

    for (const sub of subsToSeed) {
      upsertSub.run({
        id: sub.id,
        name: sub.name,
        platform: sub.platform,
        monthlyCostUsd: sub.monthlyCostUsd,
        active: sub.active ? 1 : 0,
        billingDay: sub.billingDay,
        now,
      });
    }

    sqlite
      .prepare(`
        INSERT INTO budget_settings (
          id, monthly_real_api_budget_usd, daily_real_api_alert_usd,
          monthly_shadow_target_usd, alert_threshold_percent, updated_at
        ) VALUES ('default', 50, 5, 500, 80, ?)
        ON CONFLICT(id) DO NOTHING
      `)
      .run(now);

    // 4. Seed Optional Cloud Connectors (disabled & unconfigured by default — zero secrets)
    const upsertConnector = sqlite.prepare(`
      INSERT INTO connector_configs (
        id, name, allowed_host, billing_mode, enabled, sync_interval_minutes,
        endpoint_path, organization_filter, notes, last_status, updated_at
      ) VALUES (
        @id, @name, @allowedHost, @billingMode, 0, 30,
        @endpointPath, '', @notes, 'unconfigured', @now
      ) ON CONFLICT(id) DO NOTHING
    `);

    const connectors = [
      {
        id: 'openai_admin',
        name: 'OpenAI Organization Usage API',
        allowedHost: 'api.openai.com',
        billingMode: 'API_BILLED',
        endpointPath: '/v1/organization/usage/completions',
        notes: 'Gerçek OpenAI API faturalı kullanım telemetrisi (Admin Key gerektirir).',
      },
      {
        id: 'anthropic_admin',
        name: 'Anthropic Admin Usage API',
        allowedHost: 'api.anthropic.com',
        billingMode: 'API_BILLED',
        endpointPath: '/v1/organizations/usage_report/messages',
        notes: 'Anthropic Console gerçek API kullanım ve önbellek raporu.',
      },
      {
        id: 'vercel_api',
        name: 'Vercel Deployments Connector',
        allowedHost: 'api.vercel.com',
        billingMode: 'LOCAL_FREE',
        endpointPath: '/v6/deployments',
        notes: 'Dağıtım olaylarını EVENT_ONLY olarak zaman çizelgesi ve projelere işler.',
      },
      {
        id: 'github_pat',
        name: 'GitHub Repository Events',
        allowedHost: 'api.github.com',
        billingMode: 'LOCAL_FREE',
        endpointPath: '/user/repos',
        notes: 'Uzak GitHub commit ve PR olaylarını yerel görevlerle ilişkilendirir.',
      },
    ];
    for (const c of connectors) {
      upsertConnector.run({ ...c, now });
    }
  });

  seedTx();
}

export function sanitizeFtsQuery(raw: string): string {
  const cleaned = raw.replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();
  if (!cleaned) return '';
  const tokens = cleaned
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .slice(0, 8);
  if (tokens.length === 0) return '';
  return tokens.map((tok) => `"${tok}"*`).join(' AND ');
}

export function createDatabaseContext(
  dataDir: string,
  localConfig: NexusLocalConfig = EMPTY_LOCAL_CONFIG
): NexusDbContext {
  fs.mkdirSync(dataDir, { recursive: true });
  const backupDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const dbPath = path.join(dataDir, 'nexus.sqlite');
  let sqlite = new Database(dbPath);
  configurePragmas(sqlite);
  sqlite.exec(BOOTSTRAP_DDL);
  seedBaselineRecords(sqlite, localConfig);
  let db = drizzle(sqlite, { schema });

  const searchEverything = (rawQuery: string, limit = 24): SearchHitItem[] => {
    const ftsExpr = sanitizeFtsQuery(rawQuery);
    if (!ftsExpr) return [];
    const rows = sqlite
      .prepare(
        `
        SELECT
          entity_type AS entityType,
          entity_id AS entityId,
          title,
          subtitle,
          snippet(nexus_search_fts, 4, '[', ']', '…', 16) AS snippet,
          route,
          bm25(nexus_search_fts, 0.0, 0.0, 10.0, 4.0, 2.0, 0.0) AS score
        FROM nexus_search_fts
        WHERE nexus_search_fts MATCH ?
        ORDER BY score ASC
        LIMIT ?
        `
      )
      .all(ftsExpr, limit) as Array<SearchHitItem & { score: number }>;

    return rows.map(({ score: _score, ...rest }) => rest);
  };

  const rebuildRollupsAndAnomalies = (): void => {
    const now = new Date().toISOString();
    const tx = sqlite.transaction(() => {
      sqlite.exec('DELETE FROM hourly_usage_rollups; DELETE FROM daily_usage_rollups;');

      sqlite
        .prepare(
          `
          INSERT INTO hourly_usage_rollups (
            bucket_hour, platform, model, project_key, project_id,
            billing_mode, token_accuracy, turn_count, task_count,
            uncached_input_tokens, cached_input_tokens, cache_write_tokens,
            output_tokens, reasoning_tokens, real_api_cost_usd, shadow_api_value_usd, updated_at
          )
          SELECT
            substr(occurred_at, 1, 13) || ':00:00Z' AS bucket_hour,
            platform,
            model,
            COALESCE(project_id, '__unassigned__') AS project_key,
            project_id,
            billing_mode,
            token_accuracy,
            COUNT(*) AS turn_count,
            COUNT(DISTINCT task_id) AS task_count,
            SUM(uncached_input_tokens),
            SUM(cached_input_tokens),
            SUM(cache_write_tokens),
            SUM(output_tokens),
            SUM(reasoning_tokens),
            COALESCE(SUM(real_api_cost_usd), 0),
            COALESCE(SUM(shadow_api_value_usd), 0),
            ?
          FROM task_turns
          GROUP BY substr(occurred_at, 1, 13), platform, model, COALESCE(project_id, '__unassigned__'), billing_mode, token_accuracy
          `
        )
        .run(now);

      sqlite
        .prepare(
          `
          INSERT INTO daily_usage_rollups (
            bucket_date, platform, model, project_key, project_id,
            billing_mode, token_accuracy, turn_count, task_count,
            uncached_input_tokens, cached_input_tokens, cache_write_tokens,
            output_tokens, reasoning_tokens, real_api_cost_usd, shadow_api_value_usd, updated_at
          )
          SELECT
            substr(occurred_at, 1, 10) AS bucket_date,
            platform,
            model,
            COALESCE(project_id, '__unassigned__') AS project_key,
            project_id,
            billing_mode,
            token_accuracy,
            COUNT(*) AS turn_count,
            COUNT(DISTINCT task_id) AS task_count,
            SUM(uncached_input_tokens),
            SUM(cached_input_tokens),
            SUM(cache_write_tokens),
            SUM(output_tokens),
            SUM(reasoning_tokens),
            COALESCE(SUM(real_api_cost_usd), 0),
            COALESCE(SUM(shadow_api_value_usd), 0),
            ?
          FROM task_turns
          GROUP BY substr(occurred_at, 1, 10), platform, model, COALESCE(project_id, '__unassigned__'), billing_mode, token_accuracy
          `
        )
        .run(now);

      // Compute statistical Z-score + IQR anomaly flags per model peer group
      const taskTotals = sqlite
        .prepare(
          `
          SELECT
            id,
            primary_model AS model,
            (COALESCE(uncached_input_tokens, 0) + COALESCE(cached_input_tokens, 0) +
             COALESCE(cache_write_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(reasoning_tokens, 0)) AS totalTokens
          FROM tasks
          WHERE token_accuracy != 'NOT_APPLICABLE'
          `
        )
        .all() as Array<{ id: string; model: string; totalTokens: number }>;

      const byModel = new Map<string, number[]>();
      for (const t of taskTotals) {
        if (t.totalTokens <= 0) continue;
        const arr = byModel.get(t.model) ?? [];
        arr.push(t.totalTokens);
        byModel.set(t.model, arr);
      }

      // Global baseline fallback if a model has < 4 tasks
      const allNumbers = taskTotals.map((t) => t.totalTokens).filter((n) => n > 0).sort((a, b) => a - b);

      const statsFor = (nums: number[]) => {
        const sorted = [...nums].sort((a, b) => a - b);
        if (sorted.length < 4) return null;
        const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
        const variance = sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / (sorted.length - 1);
        const std = Math.sqrt(variance);
        const q1 = sorted[Math.floor(sorted.length * 0.25)] ?? 0;
        const q3 = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
        const iqrFence = q3 + 1.5 * Math.max(1, q3 - q1);
        return { mean, std, iqrFence };
      };

      const globalStats = statsFor(allNumbers);
      const updAnomaly = sqlite.prepare('UPDATE tasks SET anomaly_score = ?, is_anomaly = ? WHERE id = ?');

      for (const t of taskTotals) {
        const peer = statsFor(byModel.get(t.model) ?? []) ?? globalStats;
        if (!peer || peer.std <= 0 || t.totalTokens < 25_000) {
          updAnomaly.run(0, 0, t.id);
          continue;
        }
        const z = Number(((t.totalTokens - peer.mean) / peer.std).toFixed(2));
        const flagged = (z >= 2.2 || t.totalTokens > peer.iqrFence * 1.35) && t.totalTokens >= 50_000 ? 1 : 0;
        updAnomaly.run(Math.max(0, z), flagged, t.id);
      }
    });

    tx();
  };

  const createAtomicBackup = () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const nonce = crypto.randomBytes(3).toString('hex');
    const fileName = `nexus-backup-${stamp}-${nonce}.sqlite`;
    const fullPath = path.join(backupDir, fileName);
    // Atomic online snapshot via parametrized SQLite VACUUM INTO
    sqlite.prepare('VACUUM INTO ?').run(fullPath);

    // Verify integrity of newly created snapshot
    const verifyConn = new Database(fullPath, { readonly: true });
    try {
      verifyConn.pragma('trusted_schema = OFF');
      const checkRes = verifyConn.pragma('integrity_check', { simple: true }) as string;
      if (checkRes !== 'ok') {
        throw new Error(`Backup integrity check failed: ${checkRes}`);
      }
    } finally {
      verifyConn.close();
    }

    const stat = fs.statSync(fullPath);
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(fullPath, 'r');
    try {
      const chunk = Buffer.alloc(64 * 1024);
      let bytesRead = 0;
      while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
        hash.update(chunk.subarray(0, bytesRead));
      }
    } finally {
      fs.closeSync(fd);
    }
    const sha256 = hash.digest('hex');
    fs.writeFileSync(`${fullPath}.sha256`, `${sha256}  ${fileName}\n`, 'utf8');

    return {
      fileName,
      fullPath,
      sizeBytes: stat.size,
      sha256,
      createdAt: new Date().toISOString(),
    };
  };

  const restoreFromBackupFile = (uploadedFilePath: string) => {
    const REQUIRED_TABLES = ['projects', 'agents', 'tasks', 'task_turns', 'collector_cursors', 'vault_credentials'];
    const ALLOWED_TRIGGER_NAMES = new Set([
      'trg_fts_project_ins', 'trg_fts_project_upd', 'trg_fts_project_del',
      'trg_fts_task_ins', 'trg_fts_task_upd', 'trg_fts_task_del',
      'trg_fts_agent_ins', 'trg_fts_agent_upd', 'trg_fts_agent_del',
      'trg_fts_journal_ins', 'trg_fts_journal_upd', 'trg_fts_journal_del',
    ]);

    // 1. Validate untrusted candidate SQLite file with trusted_schema = OFF
    const candidate = new Database(uploadedFilePath, { readonly: true });
    try {
      candidate.pragma('trusted_schema = OFF');
      const integrity = candidate.pragma('integrity_check', { simple: true }) as string;
      if (integrity !== 'ok') {
        throw new Error(`Aday yedek bütünlük kontrolünden geçemedi: ${integrity}`);
      }
      const existingTables = new Set(
        (candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(
          (r) => r.name
        )
      );
      for (const reqTbl of REQUIRED_TABLES) {
        if (!existingTables.has(reqTbl)) {
          throw new Error(`Geçersiz NEXUS AI yedeği: eksik çekirdek tablo (${reqTbl}).`);
        }
      }
      const views = candidate
        .prepare("SELECT name FROM sqlite_master WHERE type='view'")
        .all() as Array<{ name: string }>;
      if (views.length > 0) {
        throw new Error('Güvenlik reddi: aday yedek beklenmeyen SQL view nesnesi içeriyor.');
      }
      const triggers = candidate
        .prepare("SELECT name FROM sqlite_master WHERE type='trigger'")
        .all() as Array<{ name: string }>;
      for (const trg of triggers) {
        if (!ALLOWED_TRIGGER_NAMES.has(trg.name)) {
          throw new Error(`Güvenlik reddi: aday yedekte tanınmayan trigger (${trg.name}).`);
        }
      }
    } finally {
      candidate.close();
    }

    // 2. Create pre-restore safety backup for rollback
    const preRestoreBackup = createAtomicBackup();

    // 3. Checkpoint, close, swap atomically with automatic rollback on failure
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.close();

    const removeSidecars = () => {
      for (const ext of ['-wal', '-shm']) {
        const sidecar = `${dbPath}${ext}`;
        if (fs.existsSync(sidecar)) {
          fs.rmSync(sidecar, { force: true });
        }
      }
    };

    try {
      removeSidecars();
      fs.copyFileSync(uploadedFilePath, dbPath);
      sqlite = new Database(dbPath);
      configurePragmas(sqlite);
      sqlite.exec(BOOTSTRAP_DDL);
      db = drizzle(sqlite, { schema });
    } catch (restoreErr) {
      try {
        sqlite.close();
      } catch {
        // Ignore already closed handle during rollback
      }
      removeSidecars();
      fs.copyFileSync(preRestoreBackup.fullPath, dbPath);
      sqlite = new Database(dbPath);
      configurePragmas(sqlite);
      db = drizzle(sqlite, { schema });
      throw new Error(
        `Geri yükleme başarısız oldu ve önceki veritabanına geri dönüldü: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}`
      );
    }
  };

  const checkpointAndClose = () => {
    try {
      sqlite.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // Ignore if already closed
    }
    sqlite.close();
  };

  const ctx: NexusDbContext = {
    get sqlite() {
      return sqlite;
    },
    get db() {
      return db;
    },
    dbPath,
    dataDir,
    createAtomicBackup,
    restoreFromBackupFile,
    searchEverything,
    rebuildRollupsAndAnomalies,
    checkpointAndClose,
  };

  return ctx;
}
