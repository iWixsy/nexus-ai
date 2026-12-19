export const API_ENDPOINTS = {
  health: '/api/health',
  overview: '/api/v1/overview', // GET ?range=today|7d|30d|90d|custom&from=&to=
  analytics: '/api/v1/analytics', // GET ?range=...&granularity=hour|day|week|month&platform=&model=&projectSlug=&agentId=&accuracy=ALL|EXACT|ESTIMATED_TOKENIZER
  calendarMonth: '/api/v1/calendar/month', // GET ?month=YYYY-MM
  calendarDay: '/api/v1/calendar/day', // GET /api/v1/calendar/day/:date
  agents: '/api/v1/agents', // GET list, POST create managed agent
  agentAction: '/api/v1/agents', // POST /api/v1/agents/:id/action { action: 'start'|'stop'|'restart' }, DELETE /api/v1/agents/:id
  projects: '/api/v1/projects', // GET list, POST create, GET /api/v1/projects/:slug
  tasks: '/api/v1/tasks', // GET ?q=&platform=&projectSlug=&agentId=&status=&accuracy=&onlyAnomalies=true|false&limit=100, GET /api/v1/tasks/:id
  costs: '/api/v1/costs', // GET ?month=YYYY-MM
  costsBudget: '/api/v1/costs/budget', // PUT BudgetUpdateSchema
  costsSubscriptions: '/api/v1/costs/subscriptions', // POST SubscriptionUpsertSchema, DELETE /api/v1/costs/subscriptions/:id
  insights: '/api/v1/insights', // GET ?period=daily|weekly|monthly
  journalNote: '/api/v1/insights/journals', // PUT /api/v1/insights/journals/:date { userNotes }
  systemHealth: '/api/v1/system/health', // GET SystemHealthResponse
  systemSync: '/api/v1/system/sync', // POST trigger immediate incremental collector sync
  systemBackup: '/api/v1/system/backup', // POST create atomic backup, GET /api/v1/system/backup/:fileName download
  systemRestore: '/api/v1/system/restore', // POST multipart file upload (.sqlite)
  systemExportImport: '/api/v1/system/import-zip', // POST multipart file upload (.zip ChatGPT/Claude Official Export)
  vaultCredentials: '/api/v1/system/vault', // POST VaultCredentialUpsertSchema, DELETE /api/v1/system/vault/:connectorId
  connectors: '/api/v1/system/connectors', // PUT /api/v1/system/connectors/:id ConnectorConfigUpdateSchema, POST /api/v1/system/connectors/:id/test
  systemShutdown: '/api/v1/system/shutdown', // POST graceful shutdown
  search: '/api/v1/search', // GET ?q=...
  ingest: '/api/v1/ingest', // POST IngestEventSchema | IngestBatchSchema
  liveRecent: '/api/v1/live/recent', // GET recent ActivityFeedItem[]
  wsLive: '/ws/live', // WebSocket stream of LiveWsMessage
  onboardingStatus: '/api/v1/onboarding/status', // GET OnboardingStatusResponse
  onboardingScanRepos: '/api/v1/onboarding/scan-repos', // POST { baseDir } -> ScannedRepoItem[]
  onboardingDemoLoad: '/api/v1/onboarding/demo/load', // POST load isolated demo dataset
  onboardingDemoClear: '/api/v1/onboarding/demo/clear', // POST clear only demo-* dataset
} as const;
