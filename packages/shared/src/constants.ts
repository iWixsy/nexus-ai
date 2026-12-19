export const BILLING_MODES = ['API_BILLED', 'SUBSCRIPTION_QUOTA', 'LOCAL_FREE'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

export const TOKEN_ACCURACIES = ['EXACT', 'ESTIMATED_TOKENIZER', 'NOT_APPLICABLE'] as const;
export type TokenAccuracy = (typeof TOKEN_ACCURACIES)[number];

export const AGENT_CLASSES = ['OBSERVABLE_AGENT', 'MANAGED_SERVICE_AGENT'] as const;
export type AgentClass = (typeof AGENT_CLASSES)[number];

export const AGENT_STATUSES = ['Running', 'Idle', 'Completed', 'Failed', 'Offline', 'Unknown'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const TASK_STATUSES = ['running', 'completed', 'failed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const DATE_RANGE_PRESETS = ['today', '7d', '30d', '90d', 'custom'] as const;
export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

export const PLATFORMS = [
  'antigravity',
  'openai_codex',
  'claude_code',
  'cline',
  'cursor',
  'openai_api',
  'anthropic_api',
  'chatgpt_export',
  'claude_export',
  'local_git',
  'local_ingest',
  'vercel',
  'github',
  'ollama',
  'lmstudio',
] as const;
export type PlatformId = (typeof PLATFORMS)[number];

export const ALLOWED_CLOUD_HOSTS = [
  'api.openai.com',
  'api.anthropic.com',
  'api.vercel.com',
  'api.github.com',
] as const;
export type AllowedCloudHost = (typeof ALLOWED_CLOUD_HOSTS)[number];

export const NEXUS_BIND_HOST = '127.0.0.1';
export const NEXUS_DEFAULT_PORT = 4700;
export const NEXUS_CSRF_HEADER = 'x-nexus-requested-with';
export const NEXUS_CSRF_VALUE = 'nexus-flight-deck';
export const NEXUS_CONTROL_HEADER = 'x-nexus-control-token';

export const THREE_D_ICON_ASSETS = {
  telemetry: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/premium/rocket-dynamic-premium.png',
  vault: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/premium/locker-dynamic-premium.png',
  cost: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/premium/3d-coin-dynamic-premium.png',
  card: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/color/card-dynamic-color.png',
  trophy: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/gradient/crown-dynamic-gradient.png',
  settings: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/clay/setting-dynamic-clay.png',
  shield: 'https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/color/lock-dynamic-color.png',
} as const;
