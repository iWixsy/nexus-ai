import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { ActivityFeedItem } from '@nexus/shared';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import { normalizeIsoTimestamp, upsertCollectorCursor } from './collectorUtils.js';

interface ParsedGitCommit {
  commitHash: string;
  shortHash: string;
  authorName: string;
  committedAt: string;
  subject: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
}

export interface GitSyncResult {
  reposScanned: number;
  commitsProcessed: number;
  newCommits: number;
  emittedActivities: ActivityFeedItem[];
}

function parseGitLogOutput(rawOutput: string): ParsedGitCommit[] {
  if (!rawOutput.trim()) return [];
  const blocks = rawOutput.split('__NEXUS_COMMIT__').filter((b) => b.trim().length > 0);
  const commits: ParsedGitCommit[] = [];

  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const header = lines[0]?.trim() ?? '';
    if (!header) continue;

    const parts = header.split('|');
    if (parts.length < 5) continue;

    const commitHash = parts[0]?.trim() ?? '';
    const shortHash = parts[1]?.trim() ?? '';
    const authorName = parts[2]?.trim() || 'Developer';
    const rawIso = parts[3]?.trim() ?? '';
    const subject = parts.slice(4).join('|').trim() || '(no commit message)';

    if (!commitHash || !shortHash) continue;

    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;

    for (let i = 1; i < lines.length; i++) {
      const statLine = lines[i]?.trim();
      if (!statLine) continue;
      const cols = statLine.split('\t');
      if (cols.length >= 3) {
        filesChanged += 1;
        const ins = Number.parseInt(cols[0] ?? '0', 10);
        const del = Number.parseInt(cols[1] ?? '0', 10);
        if (Number.isFinite(ins) && ins > 0) insertions += ins;
        if (Number.isFinite(del) && del > 0) deletions += del;
      }
    }

    commits.push({
      commitHash,
      shortHash,
      authorName,
      committedAt: normalizeIsoTimestamp(rawIso),
      subject: subject.slice(0, 280),
      filesChanged,
      insertions,
      deletions,
    });
  }

  return commits;
}

export class GitCollector {
  public readonly collectorName = 'local_git';

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver
  ) {}

  public getSourcePath(): string {
    const repos = this.resolver
      .getProjects()
      .map((p) => p.gitRepoPath)
      .filter((p): p is string => Boolean(p));
    return repos.join('; ') || 'Local Workspace Git Repositories';
  }

  public sync(): GitSyncResult {
    const sqlite = this.getDb();
    this.resolver.reload();
    const projects = this.resolver.getProjects().filter((p) => Boolean(p.gitRepoPath));

    let reposScanned = 0;
    let commitsProcessed = 0;
    let newCommits = 0;
    const emittedActivities: ActivityFeedItem[] = [];

    const existingCommitLookup = sqlite.prepare(
      'SELECT id FROM git_commits WHERE project_id = ? AND commit_hash = ?'
    );

    const upsertCommitStmt = sqlite.prepare(
      `
      INSERT INTO git_commits (
        id, commit_hash, short_hash, project_id, author_name, subject,
        files_changed, insertions, deletions, committed_at, correlated_task_id
      ) VALUES (
        @id, @commitHash, @shortHash, @projectId, @authorName, @subject,
        @filesChanged, @insertions, @deletions, @committedAt, @correlatedTaskId
      )
      ON CONFLICT(project_id, commit_hash) DO UPDATE SET
        files_changed = excluded.files_changed,
        insertions = excluded.insertions,
        deletions = excluded.deletions,
        correlated_task_id = COALESCE(excluded.correlated_task_id, git_commits.correlated_task_id)
      `
    );

    const upsertActivityStmt = sqlite.prepare(
      `
      INSERT INTO activity_events (
        id, external_id, event_type, platform, title, subtitle,
        project_id, agent_id, task_id, model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
      ) VALUES (
        @id, @externalId, 'commit', 'local_git', @title, @subtitle,
        @projectId, NULL, @taskId, NULL, 'LOCAL_FREE', 'NOT_APPLICABLE',
        NULL, NULL, NULL, NULL, NULL,
        0, 0, NULL, @occurredAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        task_id = COALESCE(excluded.task_id, activity_events.task_id)
      `
    );

    const projectTasksLookup = sqlite.prepare(
      `
      SELECT id, started_at AS startedAt, updated_at AS updatedAt
      FROM tasks
      WHERE project_id = ?
      ORDER BY started_at DESC
      `
    );

    const windowMs = 60 * 60 * 1000; // [-60m, +60m]

    for (const proj of projects) {
      const repoPath = proj.gitRepoPath;
      if (!repoPath || !fs.existsSync(repoPath)) {
        continue;
      }
      const dotGitPath = path.join(repoPath, '.git');
      if (!fs.existsSync(dotGitPath)) {
        continue;
      }

      reposScanned += 1;
      let rawLog = '';
      try {
        const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null';
        rawLog = execFileSync(
          'git',
          [
            '-c',
            'core.fsmonitor=false',
            '-c',
            `core.hooksPath=${nullDevice}`,
            '-c',
            'protocol.file.allow=never',
            'log',
            '-n',
            '120',
            '--numstat',
            '--pretty=format:__NEXUS_COMMIT__%H|%h|%an|%aI|%s',
          ],
          {
            cwd: repoPath,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            timeout: 10_000,
            maxBuffer: 8 * 1024 * 1024,
            env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Unborn branch ("does not have any commits yet") is normal idle state, not an error
        if (msg.includes('does not have any commits yet') || msg.includes('bad default revision')) {
          upsertCollectorCursor(sqlite, {
            collectorName: this.collectorName,
            filePath: repoPath,
            byteOffset: 0,
            mtimeMs: Date.now(),
            status: 'idle',
            lastError: null,
          });
          continue;
        }
        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath: repoPath,
          byteOffset: 0,
          mtimeMs: Date.now(),
          status: 'error',
          lastError: msg.slice(0, 220),
        });
        continue;
      }

      const parsedCommits = parseGitLogOutput(rawLog);
      const projTasks = projectTasksLookup.all(proj.id) as Array<{
        id: string;
        startedAt: string;
        updatedAt: string;
      }>;

      const parsedTaskWindows = projTasks.map((t) => ({
        id: t.id,
        startMs: Date.parse(t.startedAt),
        endMs: Date.parse(t.updatedAt),
      }));

      const repoTx = sqlite.transaction(() => {
        for (const c of parsedCommits) {
          commitsProcessed += 1;
          const commitMs = Date.parse(c.committedAt);
          let bestTaskId: string | null = null;
          let bestDistance = Number.POSITIVE_INFINITY;

          if (!Number.isNaN(commitMs)) {
            for (const tw of parsedTaskWindows) {
              if (Number.isNaN(tw.startMs) || Number.isNaN(tw.endMs)) continue;
              const minWin = tw.startMs - windowMs;
              const maxWin = tw.endMs + windowMs;
              if (commitMs >= minWin && commitMs <= maxWin) {
                const dist =
                  commitMs >= tw.startMs && commitMs <= tw.endMs
                    ? 0
                    : Math.min(Math.abs(commitMs - tw.startMs), Math.abs(commitMs - tw.endMs));
                if (dist < bestDistance) {
                  bestDistance = dist;
                  bestTaskId = tw.id;
                }
              }
            }
          }

          const existing = existingCommitLookup.get(proj.id, c.commitHash) as
            | { id: string }
            | undefined;
          const commitId = existing?.id ?? `git-${proj.slug}-${c.shortHash}`;

          upsertCommitStmt.run({
            id: commitId,
            commitHash: c.commitHash,
            shortHash: c.shortHash,
            projectId: proj.id,
            authorName: c.authorName,
            subject: c.subject,
            filesChanged: c.filesChanged,
            insertions: c.insertions,
            deletions: c.deletions,
            committedAt: c.committedAt,
            correlatedTaskId: bestTaskId,
          });

          const subtitle = `${c.shortHash} · ${c.authorName} · ${c.filesChanged} dosya (+${c.insertions} / -${c.deletions})`;
          upsertActivityStmt.run({
            id: `act-${commitId}`,
            externalId: `${proj.slug}:${c.commitHash}`,
            title: c.subject,
            subtitle,
            projectId: proj.id,
            taskId: bestTaskId,
            occurredAt: c.committedAt,
          });

          if (!existing) {
            newCommits += 1;
            if (emittedActivities.length < 20) {
              emittedActivities.push({
                id: `act-${commitId}`,
                eventType: 'commit',
                platform: 'local_git',
                title: c.subject,
                subtitle,
                projectSlug: proj.slug,
                projectName: proj.name,
                agentId: null,
                agentName: null,
                model: null,
                billingMode: 'LOCAL_FREE',
                tokenAccuracy: 'NOT_APPLICABLE',
                tokens: {
                  uncachedInputTokens: null,
                  cachedInputTokens: null,
                  cacheWriteTokens: null,
                  outputTokens: null,
                  reasoningTokens: null,
                },
                totalTokens: null,
                realApiCostUsd: 0,
                shadowApiValueUsd: 0,
                durationMs: null,
                occurredAt: c.committedAt,
              });
            }
          }
        }

        upsertCollectorCursor(sqlite, {
          collectorName: this.collectorName,
          filePath: repoPath,
          byteOffset: Buffer.byteLength(rawLog, 'utf8'),
          mtimeMs: Date.now(),
          status: 'healthy',
          lastError: null,
        });
      });

      repoTx();
    }

    return {
      reposScanned,
      commitsProcessed,
      newCommits,
      emittedActivities,
    };
  }
}
