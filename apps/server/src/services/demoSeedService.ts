import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { OnboardingStatusResponse, ScannedRepoItem } from '@nexus/shared';
import { compute5DCostUsd, INITIAL_PRICING_CATALOG, matchPricingRule } from '../db/pricingSeed.js';
import { NexusDomainError } from '../collectors/ingestAndAgentService.js';

function isRestrictedScanRoot(dirPath: string): boolean {
  const lower = path.resolve(dirPath).toLowerCase();
  const posixRestricted = ['/etc', '/usr', '/bin', '/sbin', '/system', '/library', '/var', '/proc', '/sys'];
  if (lower === '/' || posixRestricted.some((p) => lower === p || lower.startsWith(`${p}/`))) {
    return true;
  }
  if (lower === 'c:\\' || lower.startsWith('c:\\windows') || lower.startsWith('c:\\program files')) {
    return true;
  }
  return false;
}

function slugifyRepoName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return s.length >= 2 ? s : `repo-${Math.abs(name.length)}`;
}

export class DemoAndOnboardingService {
  constructor(
    private readonly getDb: () => Database.Database,
    private readonly sourceDirs: { antigravityDir: string; codexDir: string }
  ) {}

  public getOnboardingStatus(): OnboardingStatusResponse {
    const sqlite = this.getDb();
    const projectCount = (sqlite.prepare('SELECT COUNT(*) AS c FROM projects').get() as { c: number }).c;
    const demoTaskCount = (
      sqlite.prepare("SELECT COUNT(*) AS c FROM tasks WHERE id LIKE 'demo-%'").get() as { c: number }
    ).c;
    const realTaskCount = (
      sqlite.prepare("SELECT COUNT(*) AS c FROM tasks WHERE id NOT LIKE 'demo-%'").get() as { c: number }
    ).c;

    const home = os.homedir();
    const desktopCandidate = path.join(home, 'Desktop');
    const projectsCandidate = path.join(home, 'projects');
    const defaultScanHint = fs.existsSync(projectsCandidate)
      ? projectsCandidate
      : fs.existsSync(desktopCandidate)
        ? desktopCandidate
        : home;

    return {
      hasRealData: realTaskCount > 0,
      demoActive: demoTaskCount > 0,
      projectCount,
      realTaskCount,
      demoTaskCount,
      defaultScanHint,
      detectedSources: {
        antigravityDirExists: fs.existsSync(this.sourceDirs.antigravityDir),
        codexDirExists: fs.existsSync(path.join(this.sourceDirs.codexDir, 'sessions')),
      },
    };
  }

  public scanWorkspaceRepos(baseDir: string): ScannedRepoItem[] {
    const trimmed = baseDir.trim();
    if (!trimmed || trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
      throw new NexusDomainError(400, 'INVALID_SCAN_DIR', 'UNC network paths cannot be scanned.');
    }
    const resolved = path.resolve(trimmed);
    if (isRestrictedScanRoot(resolved)) {
      throw new NexusDomainError(400, 'RESTRICTED_SCAN_DIR', 'System directories cannot be scanned.');
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new NexusDomainError(400, 'SCAN_DIR_NOT_FOUND', `Directory does not exist: ${resolved}`);
    }

    const sqlite = this.getDb();
    const existingRows = sqlite
      .prepare('SELECT slug, git_repo_path AS gitRepoPath FROM projects')
      .all() as Array<{ slug: string; gitRepoPath: string | null }>;
    const existingSlugs = new Set(existingRows.map((r) => r.slug.toLowerCase()));
    const existingPaths = new Set(
      existingRows
        .map((r) => r.gitRepoPath)
        .filter((p): p is string => Boolean(p))
        .map((p) => path.resolve(p).toLowerCase())
    );

    const results: ScannedRepoItem[] = [];
    const seenPaths = new Set<string>();

    const inspectDir = (dir: string, depth: number) => {
      if (results.length >= 40) return;
      const norm = path.resolve(dir).toLowerCase();
      if (seenPaths.has(norm)) return;

      try {
        if (fs.existsSync(path.join(dir, '.git'))) {
          seenPaths.add(norm);
          const name = path.basename(dir);
          const slug = slugifyRepoName(name);
          results.push({
            name,
            slug,
            fullPath: path.resolve(dir),
            alreadyRegistered: existingSlugs.has(slug) || existingPaths.has(norm),
          });
          return;
        }
        if (depth >= 2) return;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isDirectory()) continue;
          if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'dist') continue;
          inspectDir(path.join(dir, ent.name), depth + 1);
        }
      } catch {
        // Skip unreadable subdirectories gracefully
      }
    };

    inspectDir(resolved, 0);
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  public clearDemoData(): { removedTasks: number; removedProjects: number } {
    const sqlite = this.getDb();
    const tx = sqlite.transaction(() => {
      const removedTasks = sqlite.prepare("DELETE FROM tasks WHERE id LIKE 'demo-%'").run().changes;
      sqlite.prepare("DELETE FROM agent_handoffs WHERE id LIKE 'demo-%'").run();
      sqlite.prepare("DELETE FROM git_commits WHERE id LIKE 'demo-%'").run();
      sqlite.prepare("DELETE FROM activity_events WHERE id LIKE 'demo-%'").run();
      sqlite.prepare("DELETE FROM agents WHERE id LIKE 'demo-%'").run();
      const removedProjects = sqlite.prepare("DELETE FROM projects WHERE id LIKE 'demo-%'").run().changes;
      sqlite.prepare("DELETE FROM import_batches WHERE id LIKE 'demo-%'").run();
      sqlite.prepare("DELETE FROM daily_journals WHERE headline LIKE '%[Sample]%' OR auto_summary_markdown LIKE '%CloudPulse%'").run();
      return { removedTasks, removedProjects };
    });
    return tx();
  }

  public seedDemoData(): { projectsSeeded: number; tasksSeeded: number; turnsSeeded: number } {
    const sqlite = this.getDb();
    this.clearDemoData();

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const dayAgoIso = (daysAgo: number, hourOffset: number, minOffset = 0): string => {
      const d = new Date(nowMs - daysAgo * 86_400_000);
      d.setUTCHours(Math.min(23, Math.max(0, hourOffset)), minOffset, 0, 0);
      return d.toISOString();
    };

    const demoProjects = [
      {
        id: 'demo-proj-cloudpulse',
        slug: 'cloudpulse-api',
        name: 'CloudPulse API',
        description: 'High-throughput TypeScript API gateway and distributed telemetry service',
        colorHex: '#22c55e',
        pathMatchers: ['/workspace/cloudpulse-api', 'cloudpulse'],
      },
      {
        id: 'demo-proj-studio',
        slug: 'design-studio-web',
        name: 'Design Studio Web',
        description: 'React 19 component workbench and real-time analytics frontend',
        colorHex: '#38bdf8',
        pathMatchers: ['/workspace/design-studio-web', 'design-studio'],
      },
      {
        id: 'demo-proj-devkit',
        slug: 'devkit-cli',
        name: 'DevKit CLI',
        description: 'Developer automation CLI, scaffolding tools and release scripts',
        colorHex: '#f59e0b',
        pathMatchers: ['/workspace/devkit-cli', 'devkit-cli'],
      },
      {
        id: 'demo-proj-vector',
        slug: 'vector-pipeline',
        name: 'Vector Pipeline',
        description: 'Document indexing, hybrid FTS5 + embedding retrieval engine',
        colorHex: '#f43f5e',
        pathMatchers: ['/workspace/vector-pipeline', 'vector-pipeline'],
      },
    ];

    const demoAgents = [
      { id: 'demo-agent-orchestrator', name: 'Lead Orchestrator', roleTitle: 'Multi-Agent Swarm Lead', platform: 'antigravity', model: 'gemini-4-carbon-high', status: 'Running' },
      { id: 'demo-agent-core', name: 'Core Developer', roleTitle: 'Full-Stack Systems Engineer', platform: 'antigravity', model: 'gemini-4-carbon-high', status: 'Completed' },
      { id: 'demo-agent-ui', name: 'UI/UX Specialist', roleTitle: 'Design System Engineer', platform: 'antigravity', model: 'gemini-4-hydrogen-tiered-high', status: 'Completed' },
      { id: 'demo-agent-security', name: 'Security Auditor', roleTitle: 'AppSec & VETO Reviewer', platform: 'antigravity', model: 'gemini-4-neon-xhigh', status: 'Completed' },
      { id: 'demo-agent-db', name: 'Database Architect', roleTitle: 'SQLite & Indexing Specialist', platform: 'antigravity', model: 'gemini-4-hydrogen-tiered-xhigh', status: 'Idle' },
      { id: 'demo-agent-qa', name: 'QA Test Engineer', roleTitle: 'E2E & Regression Automation', platform: 'antigravity', model: 'gemini-3.5-flash-lite', status: 'Completed' },
      { id: 'demo-agent-codex', name: 'OpenAI Codex CLI', roleTitle: 'Autonomous Terminal Agent', platform: 'openai_codex', model: 'gpt-6-luna', status: 'Idle' },
      { id: 'demo-agent-claude', name: 'Claude API Worker', roleTitle: 'API-Billed Batch Reviewer', platform: 'anthropic_api', model: 'claude-sonnet-4', status: 'Completed' },
    ];

    interface DemoTaskSpec {
      id: string;
      title: string;
      platform: string;
      projectId: string;
      agentId: string;
      model: string;
      billingMode: 'SUBSCRIPTION_QUOTA' | 'API_BILLED';
      tokenAccuracy: 'EXACT' | 'ESTIMATED_TOKENIZER';
      daysAgo: number;
      hour: number;
      turns: number;
      baseUncached: number;
      baseCached: number;
      baseOutput: number;
      reasoning: number;
      spikeTurn?: number;
      handoffs?: Array<{ childAgentId: string; role: string; model: string }>;
      commit?: { subject: string; files: number; ins: number; del: number };
    }

    const specs: DemoTaskSpec[] = [
      {
        id: 'demo-task-01',
        title: 'Implement rate-limiting token bucket middleware & load tests',
        platform: 'antigravity',
        projectId: 'demo-proj-cloudpulse',
        agentId: 'demo-agent-orchestrator',
        model: 'gemini-4-carbon-high',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 0,
        hour: 10,
        turns: 11,
        baseUncached: 16_000,
        baseCached: 148_000,
        baseOutput: 2_100,
        reasoning: 800,
        spikeTurn: 6,
        handoffs: [
          { childAgentId: 'demo-agent-core', role: 'Backend Middleware Implementation', model: 'gemini-4-carbon-high' },
          { childAgentId: 'demo-agent-security', role: 'DoS & Bypass Security Audit', model: 'gemini-4-neon-xhigh' },
          { childAgentId: 'demo-agent-qa', role: 'Load Regression Verification', model: 'gemini-3.5-flash-lite' },
        ],
        commit: { subject: 'feat(gateway): add sliding-window token bucket limiter', files: 6, ins: 312, del: 41 },
      },
      {
        id: 'demo-task-02',
        title: 'Build interactive ECharts 5D token spectrometry & cache savings panel',
        platform: 'antigravity',
        projectId: 'demo-proj-studio',
        agentId: 'demo-agent-ui',
        model: 'gemini-4-hydrogen-tiered-high',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 0,
        hour: 14,
        turns: 9,
        baseUncached: 14_000,
        baseCached: 112_000,
        baseOutput: 2_600,
        reasoning: 400,
        commit: { subject: 'feat(ui): add 5D token spectrum chart and cache savings meter', files: 4, ins: 428, del: 29 },
      },
      {
        id: 'demo-task-03',
        title: 'Refactor SQLite WAL rollup indexes and benchmark FTS5 ranking',
        platform: 'openai_codex',
        projectId: 'demo-proj-vector',
        agentId: 'demo-agent-codex',
        model: 'gpt-6-luna',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 1,
        hour: 11,
        turns: 8,
        baseUncached: 19_000,
        baseCached: 134_000,
        baseOutput: 1_900,
        reasoning: 1_400,
        commit: { subject: 'perf(db): add composite covering indexes for daily rollups', files: 3, ins: 184, del: 52 },
      },
      {
        id: 'demo-task-04',
        title: 'Full monorepo security audit — SSRF, CSP, and ZIP traversal hardening',
        platform: 'antigravity',
        projectId: 'demo-proj-cloudpulse',
        agentId: 'demo-agent-orchestrator',
        model: 'gemini-4-neon-xhigh',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 1,
        hour: 16,
        turns: 14,
        baseUncached: 120_000,
        baseCached: 940_000,
        baseOutput: 6_200,
        reasoning: 3_800,
        spikeTurn: 9,
        handoffs: [
          { childAgentId: 'demo-agent-security', role: 'OWASP Full-Stack Audit', model: 'gemini-4-neon-xhigh' },
          { childAgentId: 'demo-agent-db', role: 'Trigger & Restore Verification', model: 'gemini-4-hydrogen-tiered-xhigh' },
        ],
        commit: { subject: 'fix(security): harden SSRF private IP checks and ZIP ratio bounds', files: 8, ins: 265, del: 78 },
      },
      {
        id: 'demo-task-05',
        title: 'Automated release PR review via Anthropic API pipeline',
        platform: 'anthropic_api',
        projectId: 'demo-proj-devkit',
        agentId: 'demo-agent-claude',
        model: 'claude-sonnet-4',
        billingMode: 'API_BILLED',
        tokenAccuracy: 'EXACT',
        daysAgo: 2,
        hour: 15,
        turns: 6,
        baseUncached: 42_000,
        baseCached: 185_000,
        baseOutput: 4_800,
        reasoning: 1_200,
        commit: { subject: 'chore(release): automate changelog generation in CLI', files: 3, ins: 118, del: 14 },
      },
      {
        id: 'demo-task-06',
        title: 'Design system typography audit and dark-slate contrast calibration',
        platform: 'antigravity',
        projectId: 'demo-proj-studio',
        agentId: 'demo-agent-orchestrator',
        model: 'gemini-4-carbon-high',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 3,
        hour: 13,
        turns: 7,
        baseUncached: 13_000,
        baseCached: 96_000,
        baseOutput: 1_850,
        reasoning: 500,
        handoffs: [
          { childAgentId: 'demo-agent-ui', role: 'Contrast & Responsive Polish', model: 'gemini-4-hydrogen-tiered-high' },
        ],
        commit: { subject: 'style(tokens): align tabular numerals and slate surface hierarchy', files: 5, ins: 142, del: 67 },
      },
      {
        id: 'demo-task-07',
        title: 'Hybrid semantic chunking benchmark on 50k markdown corpus',
        platform: 'openai_api',
        projectId: 'demo-proj-vector',
        agentId: 'demo-agent-claude',
        model: 'gpt-5',
        billingMode: 'API_BILLED',
        tokenAccuracy: 'EXACT',
        daysAgo: 4,
        hour: 19,
        turns: 7,
        baseUncached: 58_000,
        baseCached: 210_000,
        baseOutput: 5_200,
        reasoning: 2_100,
        commit: { subject: 'feat(index): add sliding overlap chunking benchmark', files: 4, ins: 290, del: 33 },
      },
      {
        id: 'demo-task-08',
        title: 'Architecture brainstorming: distributed cache invalidation (ChatGPT Export)',
        platform: 'chatgpt_export',
        projectId: 'demo-proj-cloudpulse',
        agentId: 'demo-agent-codex',
        model: 'gpt-4o',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'ESTIMATED_TOKENIZER',
        daysAgo: 5,
        hour: 21,
        turns: 6,
        baseUncached: 9_400,
        baseCached: 0,
        baseOutput: 2_300,
        reasoning: 0,
      },
      {
        id: 'demo-task-09',
        title: 'Cross-platform CLI installer & native SQLite verification script',
        platform: 'antigravity',
        projectId: 'demo-proj-devkit',
        agentId: 'demo-agent-orchestrator',
        model: 'gemini-4-hydrogen-tiered-xhigh',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 6,
        hour: 18,
        turns: 8,
        baseUncached: 15_500,
        baseCached: 122_000,
        baseOutput: 2_050,
        reasoning: 600,
        handoffs: [
          { childAgentId: 'demo-agent-core', role: 'Cross-Platform CLI Script', model: 'gemini-4-carbon-high' },
          { childAgentId: 'demo-agent-qa', role: 'Linux & Windows CI Matrix', model: 'gemini-3.5-flash-lite' },
        ],
        commit: { subject: 'feat(cli): add zero-friction cross-platform setup script', files: 4, ins: 214, del: 12 },
      },
      {
        id: 'demo-task-10',
        title: 'End-to-end WebSocket reconnect stress test and ring buffer bounds',
        platform: 'antigravity',
        projectId: 'demo-proj-cloudpulse',
        agentId: 'demo-agent-qa',
        model: 'gemini-3.5-flash-lite',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 8,
        hour: 12,
        turns: 6,
        baseUncached: 11_000,
        baseCached: 88_000,
        baseOutput: 1_200,
        reasoning: 200,
        commit: { subject: 'test(ws): verify automatic reconnect and bounded live feed buffer', files: 2, ins: 156, del: 9 },
      },
      {
        id: 'demo-task-11',
        title: 'Large-context legacy codebase migration & schema diff generation',
        platform: 'antigravity',
        projectId: 'demo-proj-vector',
        agentId: 'demo-agent-orchestrator',
        model: 'gemini-4-carbon-high',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 10,
        hour: 22,
        turns: 15,
        baseUncached: 135_000,
        baseCached: 1_050_000,
        baseOutput: 7_400,
        reasoning: 4_100,
        spikeTurn: 11,
        handoffs: [
          { childAgentId: 'demo-agent-db', role: 'Zero-Downtime Migration Plan', model: 'gemini-4-hydrogen-tiered-xhigh' },
          { childAgentId: 'demo-agent-core', role: 'Migration Runner Implementation', model: 'gemini-4-carbon-high' },
        ],
        commit: { subject: 'feat(migrations): transactional WAL migration runner', files: 5, ins: 344, del: 98 },
      },
      {
        id: 'demo-task-12',
        title: 'Interactive keyboard shortcut command palette (Ctrl+K) with FTS5',
        platform: 'openai_codex',
        projectId: 'demo-proj-studio',
        agentId: 'demo-agent-codex',
        model: 'gpt-6-luna',
        billingMode: 'SUBSCRIPTION_QUOTA',
        tokenAccuracy: 'EXACT',
        daysAgo: 12,
        hour: 17,
        turns: 7,
        baseUncached: 17_200,
        baseCached: 105_000,
        baseOutput: 2_250,
        reasoning: 900,
        commit: { subject: 'feat(search): add keyboard-first Ctrl+K FTS5 command palette', files: 3, ins: 268, del: 15 },
      },
    ];

    let turnsSeeded = 0;

    const tx = sqlite.transaction(() => {
      const insertProj = sqlite.prepare(`
        INSERT OR REPLACE INTO projects (id, slug, name, description, color_hex, path_matchers_json, git_repo_path, priority, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
      `);
      demoProjects.forEach((p, idx) => {
        insertProj.run(p.id, p.slug, p.name, p.description, p.colorHex, JSON.stringify(p.pathMatchers), 10 + idx * 10, nowIso, nowIso);
      });

      const insertAgent = sqlite.prepare(`
        INSERT OR REPLACE INTO agents (
          id, name, role_title, agent_class, status, platform, default_model,
          last_active_at, current_task_title, created_at, updated_at
        ) VALUES (?, ?, ?, 'OBSERVABLE_AGENT', ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of demoAgents) {
        insertAgent.run(a.id, a.name, a.roleTitle, a.status, a.platform, a.model, nowIso, 'Sample telemetry active', nowIso, nowIso);
      }

      const insertTask = sqlite.prepare(`
        INSERT OR REPLACE INTO tasks (
          id, external_id, platform, title, summary, status, project_id, agent_id,
          primary_model, billing_mode, token_accuracy,
          uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
          turn_count, real_api_cost_usd, shadow_api_value_usd, duration_ms, started_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const updateTaskTotals = sqlite.prepare(`
        UPDATE tasks SET
          uncached_input_tokens = ?,
          cached_input_tokens = ?,
          cache_write_tokens = ?,
          output_tokens = ?,
          reasoning_tokens = ?,
          turn_count = ?,
          real_api_cost_usd = ?,
          shadow_api_value_usd = ?,
          duration_ms = ?,
          updated_at = ?
        WHERE id = ?
      `);

      const insertTurn = sqlite.prepare(`
        INSERT OR REPLACE INTO task_turns (
          id, task_id, turn_index, external_turn_id, platform, project_id, agent_id,
          model, billing_mode, token_accuracy,
          uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
          cache_hit_ratio, real_api_cost_usd, shadow_api_value_usd, duration_ms, tool_calls_json, summary, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertHandoff = sqlite.prepare(`
        INSERT OR REPLACE INTO agent_handoffs (
          id, parent_agent_id, child_agent_id, parent_task_id, project_id, role, model, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertCommit = sqlite.prepare(`
        INSERT OR REPLACE INTO git_commits (
          id, commit_hash, short_hash, project_id, author_name, subject,
          files_changed, insertions, deletions, committed_at, correlated_task_id
        ) VALUES (?, ?, ?, ?, 'NEXUS Demo Contributor', ?, ?, ?, ?, ?, ?)
      `);

      const insertActivity = sqlite.prepare(`
        INSERT OR REPLACE INTO activity_events (
          id, external_id, event_type, platform, title, subtitle, project_id, agent_id, task_id,
          model, billing_mode, token_accuracy,
          uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
          real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const toolSets = [
        [{ name: 'read_file', status: 'ok', summary: 'Inspect module architecture' }],
        [{ name: 'edit_file', status: 'ok', summary: 'Apply TypeScript implementation' }, { name: 'run_command', status: 'ok', summary: 'npm run typecheck' }],
        [{ name: 'ctx_execute', status: 'ok', summary: 'Analyze query execution plan' }],
        [{ name: 'run_command', status: 'ok', summary: 'vitest run' }],
      ];

      specs.forEach((s, specIdx) => {
        const rule = matchPricingRule(INITIAL_PRICING_CATALOG, s.model);
        let sumUncached = 0;
        let sumCached = 0;
        let sumWrite = 0;
        let sumOut = 0;
        let sumReason = 0;
        let sumReal = 0;
        let sumShadow = 0;
        let sumDuration = 0;
        const startedAt = dayAgoIso(s.daysAgo, s.hour, 0);
        const updatedAt = dayAgoIso(s.daysAgo, s.hour, Math.min(55, s.turns * 3));

        // Insert task shell first (FK parent for task_turns)
        insertTask.run(
          s.id,
          s.id,
          s.platform,
          s.title,
          `Sample telemetry session for ${s.title}`,
          s.projectId,
          s.agentId,
          s.model,
          s.billingMode,
          s.tokenAccuracy,
          0, 0, 0, 0, 0,
          s.turns, 0, 0, 0,
          startedAt,
          updatedAt
        );

        for (let t = 1; t <= s.turns; t++) {
          const isSpike = s.spikeTurn === t;
          const mult = isSpike ? 3.1 : 0.8 + ((t * 17 + specIdx * 7) % 5) * 0.12;
          const uncached = Math.round(s.baseUncached * mult);
          const cached = Math.round(s.baseCached * (isSpike ? 2.4 : 0.85 + (t / s.turns) * 0.35));
          const write = t === 1 && s.baseCached > 0 ? Math.round(s.baseUncached * 0.25) : 0;
          const out = Math.round(s.baseOutput * (isSpike ? 2.1 : 0.85 + (t % 3) * 0.18));
          const reason = Math.round(s.reasoning * mult);

          const cost = compute5DCostUsd(rule, {
            uncachedInputTokens: uncached,
            cachedInputTokens: cached,
            cacheWriteTokens: write,
            outputTokens: out,
            reasoningTokens: reason,
          });
          const realCost = s.billingMode === 'API_BILLED' ? cost.actualUsd : 0;
          const shadowVal = s.billingMode === 'API_BILLED' ? 0 : cost.actualUsd;
          const denom = uncached + cached;
          const hitRatio = denom > 0 ? Number((cached / denom).toFixed(4)) : 0;
          const durMs = Math.round((2_400 + ((t * 1300) % 6500)) * (isSpike ? 2.2 : 1));
          const occurredAt = dayAgoIso(s.daysAgo, s.hour, Math.min(59, t * 3));

          sumUncached += uncached;
          sumCached += cached;
          sumWrite += write;
          sumOut += out;
          sumReason += reason;
          sumReal += realCost;
          sumShadow += shadowVal;
          sumDuration += durMs;
          turnsSeeded += 1;

          insertTurn.run(
            `${s.id}-turn-${t}`,
            s.id,
            t,
            `${s.id}-t${t}`,
            s.platform,
            s.projectId,
            s.agentId,
            s.model,
            s.billingMode,
            s.tokenAccuracy,
            uncached,
            cached,
            write,
            out,
            reason,
            hitRatio,
            realCost,
            shadowVal,
            durMs,
            JSON.stringify(toolSets[(t + specIdx) % toolSets.length]),
            isSpike ? `Large context expansion step #${t}` : `Step #${t} execution`,
            occurredAt
          );
        }

        updateTaskTotals.run(
          sumUncached,
          sumCached,
          sumWrite,
          sumOut,
          sumReason,
          s.turns,
          Number(sumReal.toFixed(6)),
          Number(sumShadow.toFixed(6)),
          sumDuration,
          updatedAt,
          s.id
        );

        insertActivity.run(
          `demo-act-${s.id}`,
          `demo-act-${s.id}`,
          'turn',
          s.platform,
          s.title,
          `${s.turns} turns · ${s.model}`,
          s.projectId,
          s.agentId,
          s.id,
          s.model,
          s.billingMode,
          s.tokenAccuracy,
          sumUncached,
          sumCached,
          sumWrite,
          sumOut,
          sumReason,
          Number(sumReal.toFixed(6)),
          Number(sumShadow.toFixed(6)),
          sumDuration,
          updatedAt
        );

        if (s.handoffs) {
          s.handoffs.forEach((h, hIdx) => {
            insertHandoff.run(
              `demo-ho-${s.id}-${hIdx}`,
              s.agentId,
              h.childAgentId,
              s.id,
              s.projectId,
              h.role,
              h.model,
              dayAgoIso(s.daysAgo, s.hour, Math.min(58, (hIdx + 1) * 4))
            );
          });
        }

        if (s.commit) {
          const hash = `demo${String(specIdx + 1).padStart(2, '0')}a8f9c2e1b4d7a0c3e5f6a1b2c3d4e5f6a7`;
          const commitIso = dayAgoIso(s.daysAgo, s.hour, Math.min(59, s.turns * 3 + 2));
          insertCommit.run(
            `demo-git-${s.id}`,
            hash,
            hash.slice(0, 7),
            s.projectId,
            s.commit.subject,
            s.commit.files,
            s.commit.ins,
            s.commit.del,
            commitIso,
            s.id
          );
          insertActivity.run(
            `demo-git-act-${s.id}`,
            `demo-git-act-${s.id}`,
            'commit',
            'local_git',
            s.commit.subject,
            `${hash.slice(0, 7)} · +${s.commit.ins}/-${s.commit.del}`,
            s.projectId,
            null,
            s.id,
            null,
            'LOCAL_FREE',
            'NOT_APPLICABLE',
            null,
            null,
            null,
            null,
            null,
            0,
            0,
            null,
            commitIso
          );
        }
      });

      sqlite
        .prepare(
          `INSERT OR REPLACE INTO import_batches (id, source_type, file_name, conversations_imported, turns_imported, imported_at)
           VALUES ('demo-import-01', 'chatgpt_export', 'sample-chatgpt-export.zip', 1, 6, ?)`
        )
        .run(dayAgoIso(5, 21, 30));
    });

    tx();
    return { projectsSeeded: demoProjects.length, tasksSeeded: specs.length, turnsSeeded };
  }
}
