import fs from 'node:fs';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import type { CollectorStatusItem, LiveWsMessage } from '@nexus/shared';
import type { NexusDbContext } from '../db/connection.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import { AntigravityCollector } from './antigravityCollector.js';
import { ClaudeCodeCollector } from './claudeCodeCollector.js';
import { ClineCollector } from './clineCollector.js';
import { CodexCollector } from './codexCollector.js';
import { GitCollector } from './gitCollector.js';
import type { JournalService } from './journalService.js';

export interface CoordinatorSyncSummary {
  syncedAt: string;
  antigravityTurns: number;
  antigravityHandoffs: number;
  codexTurns: number;
  claudeCodeTurns: number;
  clineTurns: number;
  gitCommits: number;
  journalsUpdated: number;
  totalTasks: number;
  totalTurns: number;
}

export class CollectorCoordinator {
  public readonly antigravity: AntigravityCollector;
  public readonly codex: CodexCollector;
  public readonly claudeCode: ClaudeCodeCollector;
  public readonly cline: ClineCollector;
  public readonly git: GitCollector;

  private watcher: FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeSyncPromise: Promise<CoordinatorSyncSummary> | null = null;
  private readonly wsListeners = new Set<(msg: LiveWsMessage) => void>();

  constructor(
    private readonly dbCtx: NexusDbContext,
    private readonly resolver: WorkspacePathResolver,
    private readonly journalService: JournalService,
    options?: {
      antigravityBrainDir?: string;
      codexDir?: string;
      claudeCodeDir?: string;
      clineDir?: string;
    }
  ) {
    this.antigravity = new AntigravityCollector(
      () => this.dbCtx.sqlite,
      this.resolver,
      options?.antigravityBrainDir
    );
    this.codex = new CodexCollector(
      () => this.dbCtx.sqlite,
      this.resolver,
      options?.codexDir
    );
    this.claudeCode = new ClaudeCodeCollector(
      () => this.dbCtx.sqlite,
      this.resolver,
      options?.claudeCodeDir
    );
    this.cline = new ClineCollector(
      () => this.dbCtx.sqlite,
      this.resolver,
      options?.clineDir
    );
    this.git = new GitCollector(() => this.dbCtx.sqlite, this.resolver);
  }

  public onLiveMessage(listener: (msg: LiveWsMessage) => void): () => void {
    this.wsListeners.add(listener);
    return () => {
      this.wsListeners.delete(listener);
    };
  }

  public broadcast(msg: LiveWsMessage): void {
    for (const listener of this.wsListeners) {
      try {
        listener(msg);
      } catch {
        // Isolate subscriber callback errors
      }
    }
  }

  public async runIncrementalSync(triggerSource = 'manual'): Promise<CoordinatorSyncSummary> {
    if (this.activeSyncPromise) {
      return this.activeSyncPromise;
    }

    this.activeSyncPromise = (async () => {
      try {
        this.resolver.reload();

        const agRes = await this.antigravity.sync();
        const cxRes = this.codex.sync();
        const ccRes = this.claudeCode.sync();
        const clRes = this.cline.sync();
        const gitRes = this.git.sync();

        this.dbCtx.rebuildRollupsAndAnomalies();
        const journalsUpdated = this.journalService.syncDailyJournals();

        const syncedAt = new Date().toISOString();

        for (const item of [
          ...agRes.emittedActivities.slice(0, 5),
          ...cxRes.emittedActivities.slice(0, 5),
          ...ccRes.emittedActivities.slice(0, 5),
          ...clRes.emittedActivities.slice(0, 5),
          ...gitRes.emittedActivities.slice(0, 3),
        ]) {
          this.broadcast({ type: 'activity', item });
        }

        const totalNewTurns =
          agRes.newTurns + cxRes.newTurns + ccRes.newTurns + clRes.newTurns;
        if (totalNewTurns > 0 || gitRes.newCommits > 0 || triggerSource === 'manual') {
          this.broadcast({
            type: 'sync_completed',
            collector: triggerSource,
            newTurns: totalNewTurns,
            timestamp: syncedAt,
          });
        }

        const totals = this.dbCtx.sqlite
          .prepare(
            `
            SELECT
              (SELECT COUNT(*) FROM tasks) AS totalTasks,
              (SELECT COUNT(*) FROM task_turns) AS totalTurns
            `
          )
          .get() as { totalTasks: number; totalTurns: number };

        return {
          syncedAt,
          antigravityTurns: agRes.newTurns,
          antigravityHandoffs: agRes.newHandoffs,
          codexTurns: cxRes.newTurns,
          claudeCodeTurns: ccRes.newTurns,
          clineTurns: clRes.newTurns,
          gitCommits: gitRes.newCommits,
          journalsUpdated,
          totalTasks: totals.totalTasks,
          totalTurns: totals.totalTurns,
        };
      } finally {
        this.activeSyncPromise = null;
      }
    })();

    return this.activeSyncPromise;
  }

  public startWatchers(): void {
    if (this.watcher) return;

    const watchPaths: string[] = [];
    const agBrain = this.antigravity.getSourcePath();
    if (fs.existsSync(agBrain)) {
      watchPaths.push(agBrain);
    }

    const codexSessions = path.join(this.codex.getSourcePath(), 'sessions');
    if (fs.existsSync(codexSessions)) {
      watchPaths.push(codexSessions);
    }

    const claudeProjects = this.claudeCode.getSourcePath();
    if (fs.existsSync(claudeProjects)) {
      watchPaths.push(claudeProjects);
    }

    if (watchPaths.length === 0) return;

    this.watcher = chokidar.watch(watchPaths, {
      ignoreInitial: true,
      persistent: true,
      depth: 5,
      ignored: (watchedPath: string) => {
        const lower = watchedPath.toLowerCase();
        if (lower.endsWith('.png') || lower.endsWith('.webp') || lower.endsWith('.mp4')) {
          return true;
        }
        if (lower.includes('node_modules') || lower.includes('steps')) {
          return true;
        }
        return false;
      },
    });

    const scheduleDebouncedSync = (changedPath: string) => {
      const lower = changedPath.toLowerCase();
      if (!lower.endsWith('.jsonl')) return;

      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.runIncrementalSync('chokidar_live').catch((err: unknown) => {
          process.stderr.write(
            `[nexus] Live sync error: ${err instanceof Error ? err.message : String(err)}\n`
          );
        });
      }, 1500);
    };

    this.watcher.on('add', scheduleDebouncedSync);
    this.watcher.on('change', scheduleDebouncedSync);
  }

  public async stopWatchers(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      const w = this.watcher;
      this.watcher = null;
      await w.close();
    }
    if (this.activeSyncPromise) {
      await this.activeSyncPromise.catch((err: unknown) => {
        process.stderr.write(
          `[nexus] Active sync drain error: ${err instanceof Error ? err.message : String(err)}\n`
        );
      });
    }
  }

  public getCollectorStatuses(): CollectorStatusItem[] {
    const defs = [
      {
        collectorName: 'antigravity',
        displayName: 'Antigravity Brain Transcript Collector',
        sourcePath: this.antigravity.getSourcePath(),
      },
      {
        collectorName: 'openai_codex',
        displayName: 'OpenAI Codex CLI Session Collector',
        sourcePath: this.codex.getSourcePath(),
      },
      {
        collectorName: 'claude_code',
        displayName: 'Claude Code CLI Session Collector',
        sourcePath: this.claudeCode.getSourcePath(),
      },
      {
        collectorName: 'cline',
        displayName: 'Cline / Roo Code Task Collector',
        sourcePath: this.cline.getSourcePath(),
      },
      {
        collectorName: 'local_git',
        displayName: 'Local Workspace Git Log Collector',
        sourcePath: this.git.getSourcePath(),
      },
    ];

    const stmt = this.dbCtx.sqlite.prepare(
      `
      SELECT
        COUNT(*) AS trackedFilesCount,
        COALESCE(SUM(byte_offset), 0) AS totalBytesRead,
        MAX(last_synced_at) AS lastSyncedAt,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errorCount,
        MAX(last_error) AS lastError
      FROM collector_cursors
      WHERE collector_name = ?
      `
    );

    return defs.map((d) => {
      const row = stmt.get(d.collectorName) as {
        trackedFilesCount: number;
        totalBytesRead: number;
        lastSyncedAt: string | null;
        errorCount: number | null;
        lastError: string | null;
      };

      let status: CollectorStatusItem['status'] = 'idle';
      if ((row.errorCount ?? 0) > 0) {
        status = 'error';
      } else if (row.trackedFilesCount > 0) {
        status = 'healthy';
      }

      return {
        collectorName: d.collectorName,
        displayName: d.displayName,
        sourcePath: d.sourcePath,
        trackedFilesCount: row.trackedFilesCount,
        totalBytesRead: row.totalBytesRead,
        lastSyncedAt: row.lastSyncedAt,
        status,
        lastError: row.lastError ?? null,
      };
    });
  }
}
