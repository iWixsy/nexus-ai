import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  formatCompactNumber,
  type ConnectorSummaryItem,
  type OnboardingStatusResponse,
  type SystemHealthResponse,
} from '@nexus/shared';
import {
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileArchive,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateTimeTR, formatRelativeTimeTR, formatUptime } from '../lib/format';
import { useI18n, type Locale } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import { Link } from '../lib/router';
import { ErrorStatePanel, InstrumentSkeleton } from '../components/ui/AsyncState';
import { AccuracyBadge, BillingBadge, Icon3DBadge } from '../components/ui/Badges';
import { Modal } from '../components/ui/Modal';

interface ZipImportResponse {
  sourceType: string;
  fileName: string;
  conversationsImported: number;
  turnsImported: number;
  skippedDuplicates?: number;
}

interface BackupCreatedResponse {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

function getConnectorStatusBadge(
  status: ConnectorSummaryItem['lastStatus'],
  locale: Locale,
): {
  label: string;
  className: string;
  dotClass: string;
} {
  const isTr = locale === 'tr';
  switch (status) {
    case 'healthy':
      return {
        label: isTr ? 'Sağlıklı' : 'Healthy',
        className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
        dotClass: 'bg-emerald-400',
      };
    case 'ready':
      return {
        label: isTr ? 'Hazır' : 'Ready',
        className: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
        dotClass: 'bg-sky-400',
      };
    case 'error':
      return {
        label: isTr ? 'Hata' : 'Error',
        className: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
        dotClass: 'bg-rose-400',
      };
    default:
      return {
        label: isTr ? 'Kurulmadı' : 'Unconfigured',
        className: 'border-white/[0.1] bg-[#1e222b] text-zinc-400',
        dotClass: 'bg-zinc-500',
      };
  }
}

export function SystemPage() {
  const { locale, tx } = useI18n();
  const queryClient = useQueryClient();
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [dragOverZip, setDragOverZip] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const healthQuery = useQuery({
    queryKey: queryKeys.systemHealth,
    queryFn: () => apiRequest<SystemHealthResponse>(API_ENDPOINTS.systemHealth),
    refetchInterval: 30_000,
  });

  const onboardingQuery = useQuery({
    queryKey: queryKeys.onboardingStatus,
    queryFn: () => apiRequest<OnboardingStatusResponse>(API_ENDPOINTS.onboardingStatus),
    staleTime: 30_000,
  });

  const loadDemoMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ tasksSeeded?: number }>(API_ENDPOINTS.onboardingDemoLoad, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: tx(
          `Loaded isolated sample demo telemetry (${formatCompactNumber(res.tasksSeeded ?? 0)} sample tasks).`,
          `İzole örnek demo telemetrisi yüklendi (${formatCompactNumber(res.tasksSeeded ?? 0)} örnek görev).`,
        ),
      });
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to load sample data.', 'Örnek demo verisi yüklenemedi.'),
      });
    },
  });

  const clearDemoMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ removedTasks?: number }>(API_ENDPOINTS.onboardingDemoClear, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: tx(
          `Cleared sample demo telemetry (${formatCompactNumber(res.removedTasks ?? 0)} sample tasks removed).`,
          `Örnek demo telemetrisi temizlendi (${formatCompactNumber(res.removedTasks ?? 0)} örnek görev kaldırıldı).`,
        ),
      });
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to clear sample data.', 'Demo verisi temizlenemedi.'),
      });
    },
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ newTurns?: number; gitCommits?: number; syncedAt?: string }>(
        API_ENDPOINTS.systemSync,
        { method: 'POST', body: {} },
      ),
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: tx(
          `Incremental sync complete: ${formatCompactNumber(res.newTurns ?? 0)} new turns, ${formatCompactNumber(res.gitCommits ?? 0)} new commits.`,
          `Artımlı senkron tamamlandı: ${formatCompactNumber(res.newTurns ?? 0)} yeni tur, ${formatCompactNumber(res.gitCommits ?? 0)} yeni commit.`,
        ),
      });
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Synchronization failed.', 'Senkronizasyon başarısız oldu.'),
      });
    },
  });

  const backupMutation = useMutation({
    mutationFn: () =>
      apiRequest<BackupCreatedResponse>(API_ENDPOINTS.systemBackup, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: tx(
          `Atomic VACUUM INTO backup created: ${res.fileName} (${formatBytes(res.sizeBytes)}, SHA-256: ${res.sha256.slice(0, 12)}…).`,
          `Atomik VACUUM INTO yedeği alındı: ${res.fileName} (${formatBytes(res.sizeBytes)}, SHA-256: ${res.sha256.slice(0, 12)}…).`,
        ),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.systemHealth });
    },
    onError: (err) => {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to create backup.', 'Yedek oluşturulamadı.'),
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return apiRequest<{ restored: boolean; fileName: string }>(API_ENDPOINTS.systemRestore, {
        method: 'POST',
        formData,
      });
    },
    onSuccess: (res) => {
      setRestoreConfirmOpen(false);
      setRestoreFile(null);
      setFeedback({
        tone: 'ok',
        text: tx(
          `Database safely restored from ${res.fileName} (automatic safety snapshot taken beforehand).`,
          `Veritabanı ${res.fileName} yedeğinden güvenle geri yüklendi (önce güvenlik yedeği alındı).`,
        ),
      });
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setRestoreConfirmOpen(false);
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Database restore failed.', 'Geri yükleme başarısız oldu.'),
      });
    },
  });

  const zipImportMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return apiRequest<ZipImportResponse>(API_ENDPOINTS.systemExportImport, {
        method: 'POST',
        formData,
      });
    },
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: tx(
          `Official export imported (${res.sourceType}): ${formatCompactNumber(res.conversationsImported)} chats, ${formatCompactNumber(res.turnsImported)} estimated turns (EST.).`,
          `Resmi dışa aktarım işlendi (${res.sourceType}): ${formatCompactNumber(res.conversationsImported)} sohbet, ${formatCompactNumber(res.turnsImported)} tahmini tur (EST.) eklendi.`,
        ),
      });
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('ZIP import failed.', 'ZIP içe aktarma başarısız oldu.'),
      });
    },
  });

  const toggleConnectorMutation = useMutation({
    mutationFn: (item: ConnectorSummaryItem) =>
      apiRequest<ConnectorSummaryItem>(`${API_ENDPOINTS.connectors}/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        body: {
          enabled: !item.enabled,
          syncIntervalMinutes: item.syncIntervalMinutes,
          endpointPath: item.endpointPath,
          organizationFilter: item.organizationFilter,
          notes: item.notes,
        },
      }),
    onSuccess: (updated) => {
      setFeedback({
        tone: 'ok',
        text: updated.enabled
          ? tx(`${updated.name} enabled.`, `${updated.name} etkinleştirildi.`)
          : tx(`${updated.name} disabled.`, `${updated.name} devre dışı bırakıldı.`),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.systemHealth });
    },
    onError: (err) => {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to update connector state.', 'Bağlayıcı durumu güncellenemedi.'),
      });
    },
  });

  const handleZipSelection = (file: File | null | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setFeedback({
        tone: 'err',
        text: tx(
          'Only official ChatGPT / Claude .zip data export archives are accepted.',
          'Yalnızca resmi ChatGPT / Claude .zip dışa aktarım dosyası yükleyebilirsiniz.',
        ),
      });
      return;
    }
    zipImportMutation.mutate(file);
  };

  if (healthQuery.isLoading) {
    return (
      <InstrumentSkeleton
        lines={6}
        heightClass="h-80"
        label={tx('Loading system health and vault telemetry...', 'Sistem sağlığı ve kasa durumu yükleniyor...')}
      />
    );
  }

  if (healthQuery.isError || !healthQuery.data) {
    return (
      <ErrorStatePanel
        title={tx('Failed to Load System & Cyber Vault Status', 'Sistem & Siber Kasa Durumu Alınamadı')}
        error={healthQuery.error}
        onRetry={() => void healthQuery.refetch()}
      />
    );
  }

  const data = healthQuery.data;
  const isWindowsDpapi = data.server.vaultBackend === 'windows-dpapi';
  const vaultBadgeLabel = !data.server.dpapiVaultReady
    ? tx('VAULT INACTIVE', 'KASA PASİF')
    : isWindowsDpapi
      ? tx('DPAPI + AES-256-GCM ACTIVE', 'DPAPI + AES-256-GCM AKTİF')
      : tx('POSIX 0600 + AES-256-GCM ACTIVE', 'POSIX 0600 + AES-256-GCM AKTİF');

  const totalStorageBytes = data.database.dbSizeBytes + data.database.walSizeBytes;
  const walSharePct =
    totalStorageBytes > 0 ? Math.min(100, Math.round((data.database.walSizeBytes / totalStorageBytes) * 100)) : 0;

  const onboardingStatus = onboardingQuery.data;

  return (
    <div className="space-y-6">
      {/* Header Plate — Cyber Vault (#10b981) */}
      <section className="rounded-2xl border border-emerald-500/20 bg-[#111318] p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-[#171a21]">
              <Icon3DBadge assetKey="vault" sizeClass="h-8 w-8" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-white">
                  {tx('System Health, Connectors & Cyber Vault', 'Sistem Sağlığı, Bağlayıcılar & Siber Kasa')}
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  {vaultBadgeLabel}
                </span>
              </div>
              <p className="mt-1 text-sm text-zinc-400">
                {locale === 'en' ? (
                  <>
                    Binds strictly to local loopback <code className="font-mono text-emerald-300">{data.server.host}:{data.server.port}</code>; zero 3rd-party API keys are stored in <code className="font-mono text-zinc-300">.env</code>.
                  </>
                ) : (
                  <>
                    Yalnızca <code className="font-mono text-emerald-300">{data.server.host}:{data.server.port}</code> yerel döngüsünde çalışır;{' '}
                    <code className="font-mono text-zinc-300">.env</code> dosyasında sıfır 3. parti API anahtarı tutulur.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#171a21] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-emerald-500/40 hover:bg-[#1e222b] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-emerald-400 ${syncMutation.isPending ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {syncMutation.isPending
                ? tx('Syncing...', 'Senkronize Ediliyor...')
                : tx('Sync Local Collectors', 'Toplayıcıları Senkronize Et')}
            </button>

            <button
              type="button"
              onClick={() => backupMutation.mutate()}
              disabled={backupMutation.isPending}
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
              {backupMutation.isPending
                ? tx('Backing up...', 'Yedekleniyor...')
                : tx('Create Atomic Backup', 'Atomik Yedek Al')}
            </button>
          </div>
        </div>

        {/* Engine Diagnostics Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[11px] text-zinc-400">{tx('Process (PID)', 'Süreç (PID)')}</span>
            <p className="mt-1 telemetry-num text-sm font-semibold text-white">{data.server.pid}</p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[11px] text-zinc-400">{tx('Uptime', 'Çalışma Süresi')}</span>
            <p className="mt-1 telemetry-num text-sm font-semibold text-emerald-300">
              {formatUptime(data.server.uptimeSeconds, locale)}
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[11px] text-zinc-400">{tx('Memory (RSS)', 'Bellek (RSS)')}</span>
            <p className="mt-1 telemetry-num text-sm font-semibold text-white">
              {data.server.memoryRssMb.toFixed(1)} MB
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[11px] text-zinc-400">{tx('Node Runtime', 'Node Motoru')}</span>
            <p className="mt-1 telemetry-num text-sm font-semibold text-zinc-200">{data.server.nodeVersion}</p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[11px] text-zinc-400">{tx('FTS5 Index', 'FTS5 İndeks')}</span>
            <p className="mt-1 telemetry-num text-sm font-semibold text-sky-300">
              {formatCompactNumber(data.database.ftsIndexedDocs)}
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[11px] text-zinc-400">{tx('Total Turns', 'Toplam Tur')}</span>
            <p className="mt-1 telemetry-num text-sm font-semibold text-amber-300">
              {formatCompactNumber(data.database.totalTurns)}
            </p>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          role={feedback.tone === 'err' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            feedback.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.tone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            )}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-zinc-400 hover:text-white"
          >
            {tx('Dismiss', 'Kapat')}
          </button>
        </div>
      )}

      {/* Demo Telemetry Sandbox Row */}
      <section className="rounded-2xl border border-amber-500/25 bg-[#111318] px-5 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-white">
                  {tx('Demo Telemetry Sandbox', 'Demo Telemetri Kum Havuzu')}
                </h2>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    onboardingStatus?.demoActive
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.1] bg-[#1e222b] text-zinc-400'
                  }`}
                >
                  {onboardingStatus?.demoActive
                    ? tx(
                        `ACTIVE · ${onboardingStatus.demoTaskCount} sample sessions`,
                        `AKTİF · ${onboardingStatus.demoTaskCount} örnek oturum`,
                      )
                    : tx('INACTIVE', 'PASİF')}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {tx(
                  'Seed realistic isolated sample sessions to preview every dashboard module, or clear them cleanly without touching real local data.',
                  'Tüm modülleri önizlemek için gerçek yerel verinizden izole örnek telemetri yükleyin veya tek tıkla temizleyin.',
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loadDemoMutation.isPending || clearDemoMutation.isPending}
              onClick={() => loadDemoMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {loadDemoMutation.isPending
                ? tx('Loading...', 'Yükleniyor...')
                : tx('Load Sample Data', 'Örnek Demo Verisi Yükle')}
            </button>

            <button
              type="button"
              disabled={
                !onboardingStatus?.demoActive ||
                clearDemoMutation.isPending ||
                loadDemoMutation.isPending
              }
              onClick={() => clearDemoMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#171a21] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-rose-500/40 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {clearDemoMutation.isPending
                ? tx('Clearing...', 'Temizleniyor...')
                : tx('Clear Sample Data', 'Demo Veriyi Temizle')}
            </button>
          </div>
        </div>
      </section>

      {/* Optional Cloud Connectors — Compact Summary + Quick Toggle + Focused Settings Button ONLY */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-white">
              <KeyRound className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              {isWindowsDpapi
                ? tx('Optional Cloud Connectors & DPAPI Secret Vault', 'Opsiyonel Bulut Bağlayıcılar & DPAPI Sır Kasası')
                : tx('Optional Cloud Connectors & Encrypted Secret Vault', 'Opsiyonel Bulut Bağlayıcılar & Şifreli Sır Kasası')}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {tx(
                'Detailed keys and endpoint configurations open in a dedicated settings screen with unsaved-changes protection.',
                'Detaylı anahtar ve uç nokta yapılandırmaları, kaydedilmemiş değişiklik korumalı ayrı odaklı ekranda açılır.',
              )}
            </p>
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            {tx('4 Allowed HTTPS Hosts · SSRF Protected', 'İzinli 4 HTTPS Host · SSRF Korumalı')}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {data.connectors.map((connector) => {
            const st = getConnectorStatusBadge(connector.lastStatus, locale);
            const toggling =
              toggleConnectorMutation.isPending && toggleConnectorMutation.variables?.id === connector.id;
            return (
              <div
                key={connector.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#171a21] p-4 transition-colors hover:border-white/[0.15]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-white">{connector.name}</h3>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`} aria-hidden="true" />
                        {st.label}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-zinc-400">
                      https://{connector.allowedHost}
                    </p>
                  </div>

                  {/* Quick Toggle Switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={connector.enabled}
                    aria-label={tx(`Quick toggle ${connector.name}`, `${connector.name} hızlı aç/kapat`)}
                    disabled={toggling}
                    onClick={() => toggleConnectorMutation.mutate(connector)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${
                      connector.enabled
                        ? 'border-emerald-400/50 bg-emerald-500/30'
                        : 'border-white/[0.14] bg-[#1e222b]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full transition-transform ${
                        connector.enabled
                          ? 'translate-x-5.5 bg-emerald-300'
                          : 'translate-x-1 bg-zinc-400'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <BillingBadge mode={connector.billingMode} />
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                        connector.hasVaultKey
                          ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                          : 'border-white/[0.08] bg-[#111318] text-zinc-500'
                      }`}
                    >
                      {connector.hasVaultKey ? connector.maskedKeyHint ?? '••••••••' : tx('No Key', 'Anahtar Yok')}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      {connector.syncIntervalMinutes}
                      {tx('m interval', 'dk aralık')}
                    </span>
                  </div>

                  <Link
                    to={`/system/connectors/${encodeURIComponent(connector.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#1e222b] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/15 hover:text-emerald-200"
                  >
                    <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {tx('Configure', 'Ayarla')}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Split Row: Local Collectors + Passive Local LLM Detector */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* Incremental File Collectors */}
        <section className="xl:col-span-2 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Server className="h-4 w-4 text-sky-400" aria-hidden="true" />
              {tx('Incremental Local Collectors (Byte-Offset Cursors)', 'Artımlı Yerel Veri Toplayıcıları (Byte-Offset İmleçleri)')}
            </h2>
            <span className="font-mono text-[11px] text-zinc-400">
              {tx('Keyless · Active', 'Anahtarsız · Aktif')}
            </span>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-zinc-400">
                  <th className="pb-2.5 pr-2 font-medium">{tx('Collector', 'Toplayıcı')}</th>
                  <th className="pb-2.5 pr-2 font-medium whitespace-nowrap">{tx('Status', 'Durum')}</th>
                  <th className="pb-2.5 pr-2 text-right font-medium whitespace-nowrap">{tx('Files', 'Dosya')}</th>
                  <th className="pb-2.5 pr-2 text-right font-medium whitespace-nowrap">{tx('Read', 'Okunan')}</th>
                  <th className="pb-2.5 text-right font-medium whitespace-nowrap">{tx('Last Sync', 'Son Senkron')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {data.collectors.map((col) => (
                  <tr key={col.collectorName} className="hover:bg-[#171a21]/60">
                    <td className="max-w-[230px] py-3 pr-2">
                      <p className="truncate font-medium text-white">{col.displayName}</p>
                      <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500" title={col.sourcePath}>
                        {col.sourcePath}
                      </p>
                      {col.lastError && (
                        <p className="mt-1 text-[11px] text-rose-300">{col.lastError}</p>
                      )}
                    </td>
                    <td className="py-3 pr-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          col.status === 'healthy'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : col.status === 'error'
                              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                              : 'border-white/[0.1] bg-[#1e222b] text-zinc-300'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            col.status === 'healthy'
                              ? 'bg-emerald-400'
                              : col.status === 'error'
                                ? 'bg-rose-400'
                                : 'bg-zinc-400'
                          }`}
                        />
                        {col.status === 'healthy'
                          ? tx('Healthy', 'Sağlıklı')
                          : col.status === 'error'
                            ? tx('Error', 'Hata')
                            : tx('Idle', 'Beklemede')}
                      </span>
                    </td>
                    <td className="py-3 pr-2 text-right telemetry-num text-zinc-200">
                      {formatCompactNumber(col.trackedFilesCount)}
                    </td>
                    <td className="py-3 pr-2 text-right telemetry-num text-zinc-200">
                      {formatBytes(col.totalBytesRead)}
                    </td>
                    <td className="py-3 text-right telemetry-num whitespace-nowrap text-zinc-400">
                      {formatRelativeTimeTR(col.lastSyncedAt, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Passive Local LLM Detectors (Ollama / LM Studio) */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Cpu className="h-4 w-4 text-teal-400" aria-hidden="true" />
            {tx('Local Model Runtimes (Passive)', 'Yerel Model Motorları (Pasif)')}
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            {tx(
              'Local ports are probed silently; offline runtimes never raise errors.',
              'Yerel ağ portları sessizce taranır; çevrimdışı olmaları hata üretmez.',
            )}
          </p>

          <div className="mt-4 space-y-3">
            {data.localRuntimes.map((rt) => (
              <div
                key={rt.id}
                className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{rt.name}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                      rt.detected
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/[0.1] bg-[#1e222b] text-zinc-400'
                    }`}
                  >
                    {rt.detected ? tx('DETECTED', 'ALGILANDI') : tx('OFFLINE', 'ÇEVRİMDIŞI')}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-zinc-500">{rt.endpoint}</p>
                {rt.models.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {rt.models.slice(0, 6).map((m) => (
                      <span
                        key={m}
                        className="rounded border border-teal-500/25 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] text-teal-200"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-zinc-500">
                    {rt.detected
                      ? tx('No loaded models reported.', 'Yüklü model bulunmadı.')
                      : tx('Appears automatically when running for LOCAL_FREE ($0.00).', 'LOCAL_FREE ($0.00) için başlatıldığında görünür.')}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Split Row: SQLite WAL Backup & Restore + ChatGPT/Claude Official ZIP Export Importer */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* SQLite Backup & Restore */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Database className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              SQLite 3 ({data.database.journalMode.toUpperCase()}) &amp; {tx('Atomic Backups', 'Atomik Yedekleme')}
            </h2>
            <span className="telemetry-num text-xs text-zinc-300">
              {formatBytes(totalStorageBytes)}
            </span>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400">
                {tx('Main Database (nexus.sqlite)', 'Ana Veritabanı (nexus.sqlite)')}
              </span>
              <span className="telemetry-num font-medium text-white">
                {formatBytes(data.database.dbSizeBytes)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400">
                {tx('WAL Journal File (-wal)', 'WAL Günlük Dosyası (-wal)')}
              </span>
              <span className="telemetry-num font-medium text-amber-300">
                {formatBytes(data.database.walSizeBytes)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#09090b]">
              <div
                className="h-full bg-emerald-400"
                style={{ width: `${Math.max(4, 100 - walSharePct)}%` }}
              />
            </div>
            <p className="truncate font-mono text-[10px] text-zinc-500" title={data.database.path}>
              {data.database.path}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => backupMutation.mutate()}
              disabled={backupMutation.isPending}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {tx('Backup Now (VACUUM INTO)', 'Şimdi Yedekle (VACUUM INTO)')}
            </button>

            <input
              ref={restoreInputRef}
              type="file"
              accept=".sqlite,.db"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) {
                  setRestoreFile(picked);
                  setRestoreConfirmOpen(true);
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1e222b] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-amber-500/40 hover:text-white"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {tx('Restore Backup (.sqlite)', 'Yedekten Geri Yükle (.sqlite)')}
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400">
              {tx('Saved Backups', 'Kayıtlı Yedekler')} ({data.backups.length})
            </p>
            {data.backups.length === 0 ? (
              <p className="rounded-lg border border-dashed border-white/[0.08] px-3 py-4 text-center text-xs text-zinc-500">
                {tx('No atomic backups created yet.', 'Henüz atomik yedek alınmadı.')}
              </p>
            ) : (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {data.backups.slice(0, 8).map((b) => (
                  <div
                    key={b.fileName}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#171a21] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[11px] text-zinc-200">{b.fileName}</p>
                      <p className="font-mono text-[10px] text-zinc-500">
                        {formatBytes(b.sizeBytes)} · SHA {b.sha256.slice(0, 10)} · {formatDateTimeTR(b.createdAt, locale)}
                      </p>
                    </div>
                    <a
                      href={`${API_ENDPOINTS.systemBackup}/${encodeURIComponent(b.fileName)}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-white/[0.1] bg-[#1e222b] px-2 py-1 text-[11px] text-zinc-200 hover:border-emerald-500/40 hover:text-emerald-200"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      {tx('Download', 'İndir')}
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Official ChatGPT / Claude Data Export ZIP Importer */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileArchive className="h-4 w-4 text-amber-400" aria-hidden="true" />
              {tx('Official ChatGPT / Claude ZIP Export Importer', 'Resmi ChatGPT / Claude ZIP Export Yükleyici')}
            </h2>
            <AccuracyBadge accuracy="ESTIMATED_TOKENIZER" />
          </div>

          <p className="text-xs leading-relaxed text-zinc-400">
            {locale === 'en' ? (
              <>
                Zero cookie scraping or browser automation. Upload only your official{' '}
                <code className="font-mono text-zinc-300">.zip</code> (<code className="font-mono text-zinc-300">conversations.json</code>) downloaded from OpenAI / Anthropic account settings.
                Estimated tokens are labeled <strong className="text-amber-300">EST.</strong> and never mixed with verified <strong className="text-emerald-300">EXACT</strong> counts.
              </>
            ) : (
              <>
                Çerez veya tarayıcı kazıma yapılmaz. Yalnızca OpenAI / Anthropic hesap ayarlarınızdan indirdiğiniz resmi{' '}
                <code className="font-mono text-zinc-300">.zip</code> (<code className="font-mono text-zinc-300">conversations.json</code>) dosyasını yükleyin.
                Token değerleri açık <strong className="text-amber-300">EST.</strong> rozetiyle işaretlenir ve kesin (<strong className="text-emerald-300">EXACT</strong>) verilerle karıştırılmaz.
              </>
            )}
          </p>

          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => {
              handleZipSelection(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverZip(true);
            }}
            onDragLeave={() => setDragOverZip(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverZip(false);
              handleZipSelection(e.dataTransfer.files?.[0]);
            }}
            onClick={() => zipInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                zipInputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${
              dragOverZip
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-white/[0.15] bg-[#171a21] hover:border-amber-500/40'
            }`}
          >
            <Upload className="h-6 w-6 text-amber-400" aria-hidden="true" />
            <p className="mt-2.5 text-xs font-semibold text-white">
              {zipImportMutation.isPending
                ? tx('Safely parsing ZIP archive...', 'ZIP arşivi güvenle ayrıştırılıyor...')
                : tx('Drop an official .zip export here or click to browse', 'Resmi .zip dosyasını buraya bırakın veya seçin')}
            </p>
            <p className="mt-1 font-mono text-[10px] text-zinc-500">
              {tx('Zip-Slip & Zip-Bomb protected · Max 150 MB', 'Zip-Slip & Zip-Bomb korumalı · Maks. 150 MB')}
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400">
              {tx('Import History', 'İçe Aktarım Geçmişi')} ({data.importHistory.length})
            </p>
            {data.importHistory.length === 0 ? (
              <p className="rounded-lg border border-dashed border-white/[0.08] px-3 py-4 text-center text-xs text-zinc-500">
                {tx('No export archives imported yet.', 'Henüz dışa aktarım arşivi yüklenmedi.')}
              </p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {data.importHistory.map((imp) => (
                  <div
                    key={imp.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#171a21] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{imp.fileName}</p>
                      <p className="font-mono text-[10px] text-zinc-500">
                        {imp.sourceType} · {formatDateTimeTR(imp.importedAt, locale)}
                      </p>
                    </div>
                    <span className="telemetry-num text-[11px] text-amber-300">
                      {formatCompactNumber(imp.conversationsImported)} {tx('chats', 'sohbet')} / {formatCompactNumber(imp.turnsImported)} {tx('turns', 'tur')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Restore Confirmation Modal */}
      <Modal
        open={restoreConfirmOpen}
        onClose={() => {
          if (!restoreMutation.isPending) {
            setRestoreConfirmOpen(false);
            setRestoreFile(null);
          }
        }}
        title={tx('Confirm Database Restore', 'Veritabanı Geri Yükleme Onayı')}
        subtitle={tx(
          'An automatic atomic safety backup of your current database is taken before replacing.',
          'İşlem öncesinde mevcut veritabanının atomik güvenlik yedeği otomatik alınır.',
        )}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-300">
            {locale === 'en' ? (
              <>
                Selected file: <code className="font-mono text-amber-300">{restoreFile?.name}</code>{' '}
                ({formatBytes(restoreFile?.size ?? 0)}). The file will be validated with <code className="font-mono">PRAGMA integrity_check</code>{' '}
                before replacing the active database.
              </>
            ) : (
              <>
                Seçilen dosya: <code className="font-mono text-amber-300">{restoreFile?.name}</code>{' '}
                ({formatBytes(restoreFile?.size ?? 0)}). Dosya <code className="font-mono">PRAGMA integrity_check</code>{' '}
                doğrulamasından geçtikten sonra aktif veritabanı ile değiştirilecektir.
              </>
            )}
          </p>
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={restoreMutation.isPending}
              onClick={() => {
                setRestoreConfirmOpen(false);
                setRestoreFile(null);
              }}
              className="rounded-lg border border-white/[0.12] bg-[#1e222b] px-4 py-2 text-xs font-medium text-zinc-200 hover:text-white"
            >
              {tx('Cancel', 'Vazgeç')}
            </button>
            <button
              type="button"
              disabled={!restoreFile || restoreMutation.isPending}
              onClick={() => restoreFile && restoreMutation.mutate(restoreFile)}
              className="rounded-lg border border-amber-500/40 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
            >
              {restoreMutation.isPending
                ? tx('Restoring...', 'Geri Yükleniyor...')
                : tx('Validate & Restore', 'Doğrula ve Geri Yükle')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
