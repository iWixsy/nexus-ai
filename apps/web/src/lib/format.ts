import type { AgentStatus, BillingMode, PlatformId, TaskStatus, TokenAccuracy } from '@nexus/shared';
import { getActiveLocale, type Locale } from './i18n';

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const SPECTRUM_5D_COLORS = {
  uncachedInput: '#38bdf8',
  cachedInput: '#14b8a6',
  cacheWrite: '#eab308',
  output: '#f59e0b',
  reasoning: '#fb7185',
} as const;

export const SPECTRUM_5D_LABELS = {
  uncachedInput: 'Uncached Input',
  cachedInput: 'Cached Hit',
  cacheWrite: 'Cache Write',
  output: 'Model Output',
  reasoning: 'Reasoning',
} as const;

export function getSpectrum5DLabels(locale: Locale = getActiveLocale()) {
  if (locale === 'tr') {
    return {
      uncachedInput: 'Ham Girdi (Uncached)',
      cachedInput: 'Önbellek İsabeti (Cached)',
      cacheWrite: 'Önbellek Yazımı (Write)',
      output: 'Model Çıktısı (Output)',
      reasoning: 'Derin Düşünme (Reasoning)',
    };
  }
  return SPECTRUM_5D_LABELS;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatUptime(seconds: number | null | undefined, locale: Locale = getActiveLocale()): string {
  if (seconds === null || seconds === undefined || seconds < 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (locale === 'tr') {
    if (days > 0) return `${days}g ${hours}sa ${mins}dk`;
    if (hours > 0) return `${hours}sa ${mins}dk`;
    return `${mins}dk ${secs}sn`;
  }
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${secs}s`;
}

export function formatDateTimeTR(iso: string | null | undefined, locale: Locale = getActiveLocale()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatTimeOnlyTR(iso: string | null | undefined, locale: Locale = getActiveLocale()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatDateTR(dateStr: string | null | undefined, locale: Locale = getActiveLocale()): string {
  if (!dateStr) return '—';
  const normalized = dateStr.length === 10 ? `${dateStr}T12:00:00` : dateStr;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

export function formatRelativeTimeTR(iso: string | null | undefined, locale: Locale = getActiveLocale()): string {
  if (!iso) return locale === 'tr' ? 'Hiç' : 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
  if (locale === 'tr') {
    if (diffSec < 5) return 'Az önce';
    if (diffSec < 60) return `${diffSec} sn önce`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} dk önce`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} sa önce`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay} gün önce`;
    return formatDateTimeTR(iso, 'tr');
  }
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDateTimeTR(iso, 'en');
}

export function getCurrentYearMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function shiftYearMonth(ym: string, deltaMonths: number): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return getCurrentYearMonth();
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatYearMonthTR(ym: string, locale: Locale = getActiveLocale()): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return ym;
  const d = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    month: 'long',
    year: 'numeric',
  }).format(d);
}

export function getPlatformLabel(platform: PlatformId | string, locale: Locale = getActiveLocale()): string {
  const trMap: Record<string, string> = {
    antigravity: 'Antigravity IDE',
    openai_codex: 'OpenAI Codex',
    claude_code: 'Claude Code',
    cline: 'Cline / Roo Code',
    cursor: 'Cursor',
    openai_api: 'OpenAI API',
    anthropic_api: 'Anthropic API',
    chatgpt_export: 'ChatGPT Export',
    claude_export: 'Claude Export',
    local_git: 'Yerel Git',
    local_ingest: 'Yerel Ingest',
    vercel: 'Vercel',
    github: 'GitHub',
    ollama: 'Ollama',
    lmstudio: 'LM Studio',
  };
  const enMap: Record<string, string> = {
    ...trMap,
    local_git: 'Local Git',
    local_ingest: 'Local Ingest',
  };
  return (locale === 'tr' ? trMap[platform] : enMap[platform]) ?? platform;
}

export function getBillingModeMeta(mode: BillingMode, locale: Locale = getActiveLocale()): {
  label: string;
  shortLabel: string;
  className: string;
} {
  const isTr = locale === 'tr';
  switch (mode) {
    case 'API_BILLED':
      return {
        label: isTr ? 'Gerçek API Faturası' : 'Real API Billed',
        shortLabel: isTr ? 'GERÇEK API' : 'API BILLED',
        className: 'border-amber-500/35 bg-amber-500/12 text-amber-300',
      };
    case 'SUBSCRIPTION_QUOTA':
      return {
        label: isTr ? 'Sabit Abonelik (Gölge Değer)' : 'Subscription (Shadow Value)',
        shortLabel: isTr ? 'GÖLGE DEĞER' : 'SHADOW VALUE',
        className: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
      };
    case 'LOCAL_FREE':
    default:
      return {
        label: isTr ? 'Yerel / Ücretsiz ($0.00)' : 'Local / Free ($0.00)',
        shortLabel: isTr ? 'YEREL $0' : 'LOCAL $0',
        className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      };
  }
}

export function getAccuracyMeta(accuracy: TokenAccuracy, locale: Locale = getActiveLocale()): {
  badge: string;
  description: string;
  className: string;
} {
  const isTr = locale === 'tr';
  switch (accuracy) {
    case 'EXACT':
      return {
        badge: 'EXACT',
        description: isTr
          ? 'Sağlayıcı yanıtı veya yerel JSONL telemetri zarfından gelen kesin token ölçümü.'
          : 'Exact token count reported directly by provider envelope or local JSONL telemetry.',
        className: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300',
      };
    case 'ESTIMATED_TOKENIZER':
      return {
        badge: 'EST.',
        description: isTr
          ? 'Resmi ChatGPT/Claude dışa aktarım metin uzunluğundan tahmin edilen token.'
          : 'Estimated token count computed from official ChatGPT/Claude export text length.',
        className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      };
    case 'NOT_APPLICABLE':
    default:
      return {
        badge: 'EVENT',
        description: isTr
          ? 'Yalnızca olay kaydı (commit / dağıtım). Token alanı NULL tutularak ortalamalar korunur.'
          : 'Event-only record (commit / deploy). Token columns remain NULL to preserve averages.',
        className: 'border-white/[0.12] bg-[#1e222b] text-zinc-400',
      };
  }
}

export function getTaskStatusMeta(status: TaskStatus, locale: Locale = getActiveLocale()): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  const isTr = locale === 'tr';
  switch (status) {
    case 'running':
      return {
        label: isTr ? 'Çalışıyor' : 'Running',
        dotClass: 'bg-sky-400 animate-pulse',
        badgeClass: 'border-sky-500/35 bg-sky-500/12 text-sky-300',
      };
    case 'completed':
      return {
        label: isTr ? 'Tamamlandı' : 'Completed',
        dotClass: 'bg-emerald-400',
        badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      };
    case 'failed':
      return {
        label: isTr ? 'Başarısız' : 'Failed',
        dotClass: 'bg-rose-400',
        badgeClass: 'border-rose-500/35 bg-rose-500/12 text-rose-300',
      };
    case 'cancelled':
    default:
      return {
        label: isTr ? 'İptal Edildi' : 'Cancelled',
        dotClass: 'bg-zinc-400',
        badgeClass: 'border-white/[0.12] bg-[#1e222b] text-zinc-400',
      };
  }
}

export function getAgentStatusMeta(status: AgentStatus, locale: Locale = getActiveLocale()): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  const isTr = locale === 'tr';
  switch (status) {
    case 'Running':
      return {
        label: isTr ? 'Aktif Çalışıyor' : 'Running',
        dotClass: 'bg-emerald-400 animate-pulse',
        badgeClass: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300',
      };
    case 'Idle':
      return {
        label: isTr ? 'Beklemede' : 'Idle',
        dotClass: 'bg-amber-400',
        badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      };
    case 'Completed':
      return {
        label: isTr ? 'Tamamladı' : 'Completed',
        dotClass: 'bg-teal-400',
        badgeClass: 'border-teal-500/30 bg-teal-500/10 text-teal-300',
      };
    case 'Failed':
      return {
        label: isTr ? 'Hata Verdi' : 'Failed',
        dotClass: 'bg-rose-400',
        badgeClass: 'border-rose-500/35 bg-rose-500/12 text-rose-300',
      };
    case 'Offline':
      return {
        label: isTr ? 'Çevrimdışı' : 'Offline',
        dotClass: 'bg-zinc-500',
        badgeClass: 'border-white/[0.1] bg-[#1e222b] text-zinc-400',
      };
    case 'Unknown':
    default:
      return {
        label: isTr ? 'Bilinmiyor' : 'Unknown',
        dotClass: 'bg-zinc-400',
        badgeClass: 'border-white/[0.1] bg-[#1e222b] text-zinc-400',
      };
  }
}
