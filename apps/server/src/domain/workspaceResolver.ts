import type Database from 'better-sqlite3';

export interface ProjectRecord {
  id: string;
  slug: string;
  name: string;
  colorHex: string;
  pathMatchers: string[];
  gitRepoPath: string | null;
  priority: number;
}

export class WorkspacePathResolver {
  private cachedProjects: ProjectRecord[] = [];

  constructor(private readonly getDb: () => Database.Database) {
    this.reload();
  }

  public reload(): void {
    const rows = this.getDb()
      .prepare(
        `
        SELECT
          id,
          slug,
          name,
          color_hex AS colorHex,
          path_matchers_json AS pathMatchersJson,
          git_repo_path AS gitRepoPath,
          priority
        FROM projects
        ORDER BY priority ASC, name ASC
        `
      )
      .all() as Array<{
      id: string;
      slug: string;
      name: string;
      colorHex: string;
      pathMatchersJson: string;
      gitRepoPath: string | null;
      priority: number;
    }>;

    this.cachedProjects = rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      colorHex: r.colorHex,
      pathMatchers: JSON.parse(r.pathMatchersJson || '[]') as string[],
      gitRepoPath: r.gitRepoPath,
      priority: r.priority,
    }));
  }

  public getProjects(): ProjectRecord[] {
    return this.cachedProjects;
  }

  /**
   * Resolves a file path, command string, or text hint to the best matching workspace project.
   */
  public resolveFromHints(hints: Array<string | null | undefined>): ProjectRecord | null {
    const combined = hints
      .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      .map((h) => h.replace(/\//g, '\\').toLowerCase());

    if (combined.length === 0) return null;

    // Score each project across all hints (prefer earlier/higher-priority specific matches)
    let best: { proj: ProjectRecord; score: number } | null = null;

    for (const proj of this.cachedProjects) {
      let score = 0;
      for (const matcher of proj.pathMatchers) {
        const normMatcher = matcher.replace(/\//g, '\\').toLowerCase();
        for (const text of combined) {
          if (text.includes(normMatcher)) {
            // Longer path matchers (e.g. full directory paths) earn higher specificity
            score += normMatcher.length >= 16 ? 50 : 15;
          }
        }
      }
      if (score > 0) {
        const weighted = score * 1000 - proj.priority;
        if (!best || weighted > best.score) {
          best = { proj, score: weighted };
        }
      }
    }

    return best ? best.proj : null;
  }
}
