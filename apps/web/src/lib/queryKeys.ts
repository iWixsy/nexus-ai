export const queryKeys = {
  health: ['health'] as const,
  overview: (params: { range: string; from?: string; to?: string }) =>
    ['overview', params] as const,
  analytics: (params: {
    range: string;
    from?: string;
    to?: string;
    granularity: string;
    platform?: string;
    model?: string;
    projectSlug?: string;
    agentId?: string;
    accuracy?: string;
  }) => ['analytics', params] as const,
  calendarMonth: (month: string) => ['calendarMonth', month] as const,
  calendarDay: (date: string | null) => ['calendarDay', date] as const,
  agents: ['agents'] as const,
  projects: ['projects'] as const,
  projectDetail: (slug: string) => ['projectDetail', slug] as const,
  tasks: (params: {
    q?: string;
    platform?: string;
    projectSlug?: string;
    agentId?: string;
    status?: string;
    accuracy?: string;
    onlyAnomalies?: boolean;
  }) => ['tasks', params] as const,
  taskDetail: (taskId: string | null) => ['taskDetail', taskId] as const,
  costs: (month: string) => ['costs', month] as const,
  insights: (period: 'daily' | 'weekly' | 'monthly') => ['insights', period] as const,
  systemHealth: ['systemHealth'] as const,
  onboardingStatus: ['onboardingStatus'] as const,
  liveRecent: ['liveRecent'] as const,
  search: (q: string) => ['search', q] as const,
};
