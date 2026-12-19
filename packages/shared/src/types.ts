import type {
  AgentClass,
  AgentStatus,
  BillingMode,
  DateRangePreset,
  PlatformId,
  TaskStatus,
  TokenAccuracy,
} from './constants.js';
import type { Tokens5D, Tokens5DNonNull } from './formatters.js';

export interface ApiEnvelope<T> {
  ok: true;
  data: T;
  timestamp: string;
}

export interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
  };
  timestamp: string;
}

export interface ActivityFeedItem {
  id: string;
  eventType: 'turn' | 'task_status' | 'commit' | 'deploy' | 'heartbeat' | 'handoff' | 'import' | 'system';
  platform: PlatformId | string;
  title: string;
  subtitle: string;
  projectSlug: string | null;
  projectName: string | null;
  agentId: string | null;
  agentName: string | null;
  model: string | null;
  billingMode: BillingMode;
  tokenAccuracy: TokenAccuracy;
  tokens: Tokens5D;
  totalTokens: number | null;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  durationMs: number | null;
  occurredAt: string;
}

export interface TimeSeriesBucket {
  bucket: string;
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  exactTokens: number;
  estimatedTokens: number;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  taskCount: number;
}

export interface BreakdownRow {
  key: string;
  label: string;
  secondaryLabel?: string;
  tokens: Tokens5DNonNull;
  exactTokens: number;
  estimatedTokens: number;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  count: number;
  cacheHitRatio: number;
}

export interface OverviewResponse {
  range: {
    preset: DateRangePreset;
    from: string;
    to: string;
  };
  todayTokens: number;
  monthTokens: number;
  rangeTokens5D: Tokens5DNonNull;
  tasks: {
    total: number;
    running: number;
    completed: number;
    failed: number;
  };
  activeAgentsCount: number;
  totalAgentsCount: number;
  costs: {
    realApiCostUsd: number;
    subscriptionFixedMonthlyUsd: number;
    shadowApiValueUsd: number;
    cacheSavedShadowUsd: number;
  };
  topModel: {
    model: string;
    platform: string;
    totalTokens: number;
    shadowApiValueUsd: number;
    realApiCostUsd: number;
  } | null;
  topProject: {
    slug: string;
    name: string;
    colorHex: string;
    totalTokens: number;
    taskCount: number;
  } | null;
  dailySeries: TimeSeriesBucket[];
  recentActivities: ActivityFeedItem[];
}

export interface TokenAnalyticsResponse {
  granularity: 'hour' | 'day' | 'week' | 'month';
  totals: Tokens5DNonNull;
  accuracySplit: {
    exactTokens: number;
    estimatedTokens: number;
    exactRatio: number;
  };
  cacheAnalyzer: {
    cachedInputTokens: number;
    uncachedInputTokens: number;
    cacheWriteTokens: number;
    cacheHitRatio: number;
    unoptimizedShadowUsd: number;
    actualShadowUsd: number;
    netSavedUsd: number;
    byModel: Array<{
      model: string;
      cachedTokens: number;
      hitRatio: number;
      savedUsd: number;
    }>;
  };
  series: TimeSeriesBucket[];
  byModel: BreakdownRow[];
  byPlatform: BreakdownRow[];
  byProject: BreakdownRow[];
  byAgent: BreakdownRow[];
  topTasks: Array<{
    id: string;
    title: string;
    projectName: string | null;
    model: string;
    tokenAccuracy: TokenAccuracy;
    totalTokens: number;
    shadowApiValueUsd: number;
    realApiCostUsd: number;
    startedAt: string;
  }>;
}

export interface CalendarDayCell {
  date: string;
  totalTokens: number;
  exactTokens: number;
  estimatedTokens: number;
  taskCount: number;
  failedCount: number;
  commitCount: number;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  topModel: string | null;
  topProjectName: string | null;
  intensityLevel: 0 | 1 | 2 | 3 | 4;
}

export interface CalendarMonthResponse {
  month: string;
  totalMonthTokens: number;
  activeDays: number;
  peakDay: { date: string; totalTokens: number } | null;
  days: CalendarDayCell[];
}

export interface CalendarDayDetailResponse {
  date: string;
  summary: {
    totalTokens: number;
    tokens5D: Tokens5DNonNull;
    taskCount: number;
    failedTaskCount: number;
    commitCount: number;
    totalDurationMs: number;
    realApiCostUsd: number;
    shadowApiValueUsd: number;
  };
  models: BreakdownRow[];
  projects: BreakdownRow[];
  tasks: TaskListItem[];
  errors: Array<{
    id: string;
    occurredAt: string;
    source: string;
    message: string;
  }>;
  commits: GitCommitItem[];
  journalSummary: string;
}

export interface AgentSummaryItem {
  id: string;
  name: string;
  roleTitle: string;
  agentClass: AgentClass;
  status: AgentStatus;
  platform: string;
  defaultModel: string;
  currentTaskTitle: string | null;
  lastActiveAt: string | null;
  totalTokens: number;
  taskCount: number;
  successRate: number;
  failedCount: number;
  workingDirectory: string | null;
  healthcheckUrl: string | null;
  managedPid: number | null;
  recentErrors: Array<{ occurredAt: string; message: string }>;
}

export interface AgentRelationshipEdge {
  id: string;
  parentAgentId: string;
  parentAgentName: string;
  childAgentId: string;
  childAgentName: string;
  handoffCount: number;
  totalTokens: number;
  lastRole: string;
  lastModel: string;
  lastHandoffAt: string;
}

export interface AgentsModuleResponse {
  agents: AgentSummaryItem[];
  handoffEdges: AgentRelationshipEdge[];
}

export interface GitCommitItem {
  id: string;
  commitHash: string;
  shortHash: string;
  projectSlug: string;
  projectName: string;
  authorName: string;
  subject: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  committedAt: string;
  correlatedTaskId: string | null;
  correlatedTaskTitle: string | null;
}

export interface ProjectSummaryItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  colorHex: string;
  pathMatchers: string[];
  gitRepoPath: string | null;
  tokens5D: Tokens5DNonNull;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  taskCount: number;
  commitCount: number;
  totalDurationMs: number;
  topModel: string | null;
  lastActiveAt: string | null;
}

export interface ProjectDetailResponse {
  project: ProjectSummaryItem;
  dailySeries: TimeSeriesBucket[];
  models: BreakdownRow[];
  agents: BreakdownRow[];
  tasks: TaskListItem[];
  commits: GitCommitItem[];
}

export interface TaskListItem {
  id: string;
  externalId: string;
  title: string;
  platform: string;
  status: TaskStatus;
  projectSlug: string | null;
  projectName: string | null;
  projectColorHex: string | null;
  agentId: string | null;
  agentName: string | null;
  primaryModel: string;
  billingMode: BillingMode;
  tokenAccuracy: TokenAccuracy;
  tokens5D: Tokens5DNonNull;
  turnCount: number;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  durationMs: number;
  anomalyScore: number | null;
  isAnomaly: boolean;
  startedAt: string;
  updatedAt: string;
}

export interface TaskTurnWaterfallItem {
  id: string;
  turnIndex: number;
  occurredAt: string;
  offsetMs: number;
  durationMs: number;
  model: string;
  tokenAccuracy: TokenAccuracy;
  tokens: Tokens5DNonNull;
  cacheHitRatio: number;
  realApiCostUsd: number;
  shadowApiValueUsd: number;
  spikeRatio: number;
  toolCalls: Array<{
    name: string;
    status: 'ok' | 'error';
    summary?: string;
  }>;
  summary: string;
}

export interface TaskDetailResponse {
  task: TaskListItem;
  turns: TaskTurnWaterfallItem[];
  handoffs: Array<{
    childAgentId: string;
    childAgentName: string;
    role: string;
    model: string;
    occurredAt: string;
  }>;
  correlatedCommits: GitCommitItem[];
}

export interface CostManagementResponse {
  month: string;
  realApiTodayUsd: number;
  realApiMonthUsd: number;
  projectedMonthEndRealApiUsd: number;
  subscriptionMonthlyFixedUsd: number;
  shadowApiMonthUsd: number;
  shadowTodayUsd: number;
  netSubscriptionLeverageUsd: number;
  budget: {
    monthlyRealApiBudgetUsd: number;
    dailyRealApiAlertUsd: number;
    monthlyShadowTargetUsd: number;
    alertThresholdPercent: number;
    utilizationPercent: number;
    status: 'healthy' | 'warning' | 'exceeded';
    alerts: string[];
  };
  subscriptions: Array<{
    id: string;
    name: string;
    platform: string;
    monthlyCostUsd: number;
    active: boolean;
    billingDay: number;
    shadowGeneratedUsd: number;
  }>;
  dailyCosts: Array<{
    date: string;
    realApiCostUsd: number;
    shadowApiValueUsd: number;
  }>;
  byModel: BreakdownRow[];
  byProject: BreakdownRow[];
  pricingCatalog: Array<{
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
  }>;
}

export interface AnomalyItem {
  taskId: string;
  taskTitle: string;
  projectName: string | null;
  agentName: string | null;
  model: string;
  totalTokens: number;
  medianPeerTokens: number;
  zScore: number;
  multiplier: number;
  shadowApiValueUsd: number;
  occurredAt: string;
  reason: string;
}

export interface DailyJournalItem {
  date: string;
  headline: string;
  autoSummaryMarkdown: string;
  userNotes: string;
  totalTokens: number;
  taskCount: number;
  commitCount: number;
  topProjectName: string | null;
  updatedAt: string;
}

export interface InsightsModuleResponse {
  habits: Array<{
    id: string;
    title: string;
    metric: string;
    detail: string;
    tone: 'positive' | 'neutral' | 'warning';
  }>;
  hourlyHeatmap: Array<{ hour: number; totalTokens: number; taskCount: number }>;
  anomalies: AnomalyItem[];
  journals: DailyJournalItem[];
  globalTimeline: ActivityFeedItem[];
  smartReport: {
    period: 'daily' | 'weekly' | 'monthly';
    generatedAt: string;
    markdown: string;
    jsonSummary: Record<string, unknown>;
  };
}

export interface CollectorStatusItem {
  collectorName: string;
  displayName: string;
  sourcePath: string;
  trackedFilesCount: number;
  totalBytesRead: number;
  lastSyncedAt: string | null;
  status: 'healthy' | 'idle' | 'error';
  lastError: string | null;
}

export interface ConnectorSummaryItem {
  id: 'openai_admin' | 'anthropic_admin' | 'vercel_api' | 'github_pat';
  name: string;
  allowedHost: string;
  billingMode: BillingMode;
  enabled: boolean;
  hasVaultKey: boolean;
  maskedKeyHint: string | null;
  syncIntervalMinutes: number;
  endpointPath: string;
  organizationFilter: string;
  notes: string;
  lastSyncedAt: string | null;
  lastStatus: 'unconfigured' | 'ready' | 'healthy' | 'error';
  lastError: string | null;
}

export interface LocalModelRuntimeStatus {
  id: 'ollama' | 'lmstudio';
  name: string;
  endpoint: string;
  detected: boolean;
  models: string[];
  checkedAt: string;
}

export interface SystemHealthResponse {
  server: {
    host: string;
    port: number;
    pid: number;
    uptimeSeconds: number;
    nodeVersion: string;
    memoryRssMb: number;
    dpapiVaultReady: boolean;
    vaultBackend?: 'windows-dpapi' | 'posix-0600-aes256gcm';
  };
  database: {
    path: string;
    journalMode: string;
    dbSizeBytes: number;
    walSizeBytes: number;
    ftsIndexedDocs: number;
    totalTasks: number;
    totalTurns: number;
    lastBackupPath: string | null;
    lastBackupAt: string | null;
  };
  collectors: CollectorStatusItem[];
  connectors: ConnectorSummaryItem[];
  localRuntimes: LocalModelRuntimeStatus[];
  importHistory: Array<{
    id: string;
    sourceType: string;
    fileName: string;
    conversationsImported: number;
    turnsImported: number;
    importedAt: string;
  }>;
  backups: Array<{
    fileName: string;
    sizeBytes: number;
    sha256: string;
    createdAt: string;
  }>;
}

export interface SearchHitItem {
  entityType: 'project' | 'task' | 'agent' | 'journal';
  entityId: string;
  title: string;
  subtitle: string;
  snippet: string;
  route: string;
}

export interface SearchEverythingResponse {
  query: string;
  hits: SearchHitItem[];
}

export type LiveWsMessage =
  | { type: 'hello'; serverTime: string; connectedClients: number; recent: ActivityFeedItem[] }
  | { type: 'activity'; item: ActivityFeedItem }
  | { type: 'sync_completed'; collector: string; newTurns: number; timestamp: string }
  | { type: 'pong'; serverTime: string };

export interface ScannedRepoItem {
  name: string;
  slug: string;
  fullPath: string;
  alreadyRegistered: boolean;
}

export interface OnboardingStatusResponse {
  hasRealData: boolean;
  demoActive: boolean;
  projectCount: number;
  realTaskCount: number;
  demoTaskCount: number;
  defaultScanHint: string;
  detectedSources: {
    antigravityDirExists: boolean;
    codexDirExists: boolean;
  };
}
