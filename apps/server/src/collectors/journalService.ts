import type Database from 'better-sqlite3';
import { formatCompactNumber, formatUsd, type DailyJournalItem } from '@nexus/shared';

export class JournalService {
  constructor(private readonly getDb: () => Database.Database) {}

  /**
   * Generates or refreshes automatic Turkish daily AI journals for every active date
   * while strictly preserving any existing `user_notes`.
   */
  public syncDailyJournals(): number {
    const sqlite = this.getDb();
    const now = new Date().toISOString();

    const activeDates = sqlite
      .prepare(
        `
        SELECT DISTINCT d AS dateKey FROM (
          SELECT substr(occurred_at, 1, 10) AS d FROM task_turns
          UNION
          SELECT substr(started_at, 1, 10) AS d FROM tasks
          UNION
          SELECT substr(committed_at, 1, 10) AS d FROM git_commits
        )
        WHERE d IS NOT NULL AND length(d) = 10
        ORDER BY dateKey DESC
        `
      )
      .all() as Array<{ dateKey: string }>;

    if (activeDates.length === 0) return 0;

    const turnDayStatsStmt = sqlite.prepare(
      `
      SELECT
        COALESCE(SUM(
          COALESCE(uncached_input_tokens, 0) +
          COALESCE(cached_input_tokens, 0) +
          COALESCE(cache_write_tokens, 0) +
          COALESCE(output_tokens, 0) +
          COALESCE(reasoning_tokens, 0)
        ), 0) AS totalTokens,
        COALESCE(SUM(cached_input_tokens), 0) AS cachedTokens,
        COALESCE(SUM(uncached_input_tokens), 0) AS uncachedTokens,
        COUNT(DISTINCT task_id) AS turnTaskCount,
        COALESCE(SUM(shadow_api_value_usd), 0) AS shadowUsd,
        COALESCE(SUM(real_api_cost_usd), 0) AS realUsd
      FROM task_turns
      WHERE substr(occurred_at, 1, 10) = ?
      `
    );

    const startedTasksCountStmt = sqlite.prepare(
      'SELECT COUNT(*) AS cnt FROM tasks WHERE substr(started_at, 1, 10) = ?'
    );

    const commitCountStmt = sqlite.prepare(
      'SELECT COUNT(*) AS cnt FROM git_commits WHERE substr(committed_at, 1, 10) = ?'
    );

    const topProjectStmt = sqlite.prepare(
      `
      SELECT p.name AS projectName
      FROM task_turns tt
      INNER JOIN projects p ON p.id = tt.project_id
      WHERE substr(tt.occurred_at, 1, 10) = ?
      GROUP BY p.id
      ORDER BY SUM(
        COALESCE(tt.uncached_input_tokens, 0) +
        COALESCE(tt.cached_input_tokens, 0) +
        COALESCE(tt.cache_write_tokens, 0) +
        COALESCE(tt.output_tokens, 0) +
        COALESCE(tt.reasoning_tokens, 0)
      ) DESC
      LIMIT 1
      `
    );

    const topCommitProjectStmt = sqlite.prepare(
      `
      SELECT p.name AS projectName
      FROM git_commits gc
      INNER JOIN projects p ON p.id = gc.project_id
      WHERE substr(gc.committed_at, 1, 10) = ?
      GROUP BY p.id
      ORDER BY COUNT(*) DESC
      LIMIT 1
      `
    );

    const topModelStmt = sqlite.prepare(
      `
      SELECT model
      FROM task_turns
      WHERE substr(occurred_at, 1, 10) = ?
      GROUP BY model
      ORDER BY SUM(
        COALESCE(uncached_input_tokens, 0) +
        COALESCE(cached_input_tokens, 0) +
        COALESCE(cache_write_tokens, 0) +
        COALESCE(output_tokens, 0) +
        COALESCE(reasoning_tokens, 0)
      ) DESC
      LIMIT 1
      `
    );

    const topTaskTitlesStmt = sqlite.prepare(
      `
      SELECT title
      FROM tasks
      WHERE substr(started_at, 1, 10) = ? OR substr(updated_at, 1, 10) = ?
      ORDER BY (
        COALESCE(uncached_input_tokens, 0) +
        COALESCE(cached_input_tokens, 0) +
        COALESCE(cache_write_tokens, 0) +
        COALESCE(output_tokens, 0) +
        COALESCE(reasoning_tokens, 0)
      ) DESC
      LIMIT 3
      `
    );

    const upsertJournalStmt = sqlite.prepare(
      `
      INSERT INTO daily_journals (
        date, headline, auto_summary_markdown, user_notes,
        total_tokens, task_count, commit_count, top_project_name, updated_at
      ) VALUES (
        @date, @headline, @autoSummaryMarkdown, '',
        @totalTokens, @taskCount, @commitCount, @topProjectName, @updatedAt
      )
      ON CONFLICT(date) DO UPDATE SET
        headline = excluded.headline,
        auto_summary_markdown = excluded.auto_summary_markdown,
        total_tokens = excluded.total_tokens,
        task_count = excluded.task_count,
        commit_count = excluded.commit_count,
        top_project_name = excluded.top_project_name,
        updated_at = excluded.updated_at
      `
    );

    let updatedCount = 0;

    const tx = sqlite.transaction(() => {
      for (const { dateKey } of activeDates) {
        const stats = turnDayStatsStmt.get(dateKey) as {
          totalTokens: number;
          cachedTokens: number;
          uncachedTokens: number;
          turnTaskCount: number;
          shadowUsd: number;
          realUsd: number;
        };
        const startedTasks = (startedTasksCountStmt.get(dateKey) as { cnt: number }).cnt;
        const taskCount = Math.max(stats.turnTaskCount, startedTasks);
        const commitCount = (commitCountStmt.get(dateKey) as { cnt: number }).cnt;

        if (stats.totalTokens === 0 && taskCount === 0 && commitCount === 0) {
          continue;
        }

        const topProj =
          (topProjectStmt.get(dateKey) as { projectName: string } | undefined)?.projectName ??
          (topCommitProjectStmt.get(dateKey) as { projectName: string } | undefined)?.projectName ??
          null;

        const topModel =
          (topModelStmt.get(dateKey) as { model: string } | undefined)?.model ?? null;

        const taskTitles = (topTaskTitlesStmt.all(dateKey, dateKey) as Array<{ title: string }>)
          .map((r) => r.title.trim())
          .filter(Boolean);

        const projPrefix = topProj ? `${topProj} odağında ` : '';
        const parts: string[] = [];
        if (taskCount > 0) parts.push(`${taskCount} görev`);
        if (commitCount > 0) parts.push(`${commitCount} Git commit`);
        if (stats.totalTokens > 0) parts.push(`${formatCompactNumber(stats.totalTokens)} token`);

        const headline = `${projPrefix}${parts.join(', ')} işlendi`;

        const cacheDenom = stats.cachedTokens + stats.uncachedTokens;
        const cacheRatioPct =
          cacheDenom > 0 ? `${((stats.cachedTokens / cacheDenom) * 100).toFixed(1)}%` : '0.0%';

        const mdLines: string[] = [
          `### ${dateKey} · Otomatik Telemetri Özeti`,
          `- **Hacim & Maliyet:** Toplam **${formatCompactNumber(stats.totalTokens)}** token üretildi; Gölge API eşdeğeri **${formatUsd(stats.shadowUsd)}**, gerçek faturalı API harcaması **${formatUsd(stats.realUsd)}**.`,
          `- **Önbellek Verimi:** Bağlam önbellek isabet oranı **${cacheRatioPct}**${topModel ? ` · Baskın model: \`${topModel}\`` : ''}.`,
        ];

        if (commitCount > 0 || topProj) {
          mdLines.push(
            `- **Mühendislik Çıktısı:** ${topProj ? `**${topProj}** projesinde yoğunlaşıldı` : 'Çoklu çalışma alanında çalışıldı'}${commitCount > 0 ? ` ve yerel depolara **${commitCount}** commit kaydedildi` : ''}.`
          );
        }

        if (taskTitles.length > 0) {
          mdLines.push(`- **Öne Çıkan Oturumlar:** ${taskTitles.map((t) => `_${t.slice(0, 70)}_`).join(' · ')}`);
        }

        upsertJournalStmt.run({
          date: dateKey,
          headline,
          autoSummaryMarkdown: mdLines.join('\n'),
          totalTokens: Math.round(stats.totalTokens),
          taskCount,
          commitCount,
          topProjectName: topProj,
          updatedAt: now,
        });

        updatedCount += 1;
      }
    });

    tx();
    return updatedCount;
  }

  public updateUserNotes(date: string, userNotes: string): DailyJournalItem {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error('Geçersiz tarih formatı (YYYY-MM-DD bekleniyor).');
    }
    const sqlite = this.getDb();
    const now = new Date().toISOString();

    const existing = sqlite
      .prepare('SELECT date FROM daily_journals WHERE date = ?')
      .get(date) as { date: string } | undefined;

    if (existing) {
      sqlite
        .prepare('UPDATE daily_journals SET user_notes = ?, updated_at = ? WHERE date = ?')
        .run(userNotes, now, date);
    } else {
      sqlite
        .prepare(
          `
          INSERT INTO daily_journals (
            date, headline, auto_summary_markdown, user_notes,
            total_tokens, task_count, commit_count, top_project_name, updated_at
          ) VALUES (?, ?, ?, ?, 0, 0, 0, NULL, ?)
          `
        )
        .run(
          date,
          `${date} — Kişisel AI Günlüğü`,
          `### ${date} · Kişisel Not Kaydı\n- Bu tarih için manuel çalışma notu eklendi.`,
          userNotes,
          now
        );
    }

    const row = sqlite
      .prepare(
        `
        SELECT
          date,
          headline,
          auto_summary_markdown AS autoSummaryMarkdown,
          user_notes AS userNotes,
          total_tokens AS totalTokens,
          task_count AS taskCount,
          commit_count AS commitCount,
          top_project_name AS topProjectName,
          updated_at AS updatedAt
        FROM daily_journals
        WHERE date = ?
        `
      )
      .get(date) as DailyJournalItem;

    return row;
  }

  public listJournals(limit = 30): DailyJournalItem[] {
    return this.getDb()
      .prepare(
        `
        SELECT
          date,
          headline,
          auto_summary_markdown AS autoSummaryMarkdown,
          user_notes AS userNotes,
          total_tokens AS totalTokens,
          task_count AS taskCount,
          commit_count AS commitCount,
          top_project_name AS topProjectName,
          updated_at AS updatedAt
        FROM daily_journals
        ORDER BY date DESC
        LIMIT ?
        `
      )
      .all(limit) as DailyJournalItem[];
  }
}
