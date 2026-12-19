import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  type ConnectorSummaryItem,
  type SystemHealthResponse,
} from '@nexus/shared';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  PlugZap,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateTimeTR } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import { useRouter, useUnsavedChangesGuard } from '../lib/router';
import { ErrorStatePanel, InstrumentSkeleton } from '../components/ui/AsyncState';
import { BillingBadge } from '../components/ui/Badges';

interface ConnectorFormState {
  enabled: boolean;
  syncIntervalMinutes: number;
  endpointPath: string;
  organizationFilter: string;
  notes: string;
}

export function ConnectorSettingsPage({ connectorId }: { connectorId: string }) {
  const { locale, tx } = useI18n();
  const { navigate } = useRouter();
  const queryClient = useQueryClient();

  const healthQuery = useQuery({
    queryKey: queryKeys.systemHealth,
    queryFn: () => apiRequest<SystemHealthResponse>(API_ENDPOINTS.systemHealth),
  });

  const connector = healthQuery.data?.connectors.find((c) => c.id === connectorId) ?? null;
  const isWindowsDpapi = healthQuery.data?.server.vaultBackend === 'windows-dpapi';

  const [form, setForm] = useState<ConnectorFormState>({
    enabled: false,
    syncIntervalMinutes: 30,
    endpointPath: '',
    organizationFilter: '',
    notes: '',
  });
  const [hydratedId, setHydratedId] = useState<string | null>(null);

  const [secretLabel, setSecretLabel] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!connector) return;
    if (hydratedId === connector.id) return;
    setForm({
      enabled: connector.enabled,
      syncIntervalMinutes: connector.syncIntervalMinutes,
      endpointPath: connector.endpointPath,
      organizationFilter: connector.organizationFilter,
      notes: connector.notes,
    });
    setSecretLabel(`${connector.name} Key`);
    setHydratedId(connector.id);
  }, [connector, hydratedId]);

  const isConfigDirty = Boolean(
    connector &&
      hydratedId === connector.id &&
      (form.enabled !== connector.enabled ||
        form.syncIntervalMinutes !== connector.syncIntervalMinutes ||
        form.endpointPath !== connector.endpointPath ||
        form.organizationFilter !== connector.organizationFilter ||
        form.notes !== connector.notes),
  );
  const isSecretDraftDirty = secretValue.trim().length > 0;
  const isDirty = isConfigDirty || isSecretDraftDirty;

  useUnsavedChangesGuard(
    isDirty,
    tx(
      'You have unsaved changes in the connector configuration or secret vault key field. Leaving now will discard them.',
      'Bağlayıcı ayarlarında veya Sır Kasası anahtar alanında kaydedilmemiş değişiklikleriniz var. Çıkarsanız bu değişiklikler kaybolacak.',
    ),
  );

  const saveConfigMutation = useMutation({
    mutationFn: () =>
      apiRequest<ConnectorSummaryItem>(`${API_ENDPOINTS.connectors}/${encodeURIComponent(connectorId)}`, {
        method: 'PUT',
        body: {
          enabled: form.enabled,
          syncIntervalMinutes: Number(form.syncIntervalMinutes) || 30,
          endpointPath: form.endpointPath.trim() || undefined,
          organizationFilter: form.organizationFilter.trim(),
          notes: form.notes.trim(),
        },
      }),
    onSuccess: (updated) => {
      setForm({
        enabled: updated.enabled,
        syncIntervalMinutes: updated.syncIntervalMinutes,
        endpointPath: updated.endpointPath,
        organizationFilter: updated.organizationFilter,
        notes: updated.notes,
      });
      setStatusBanner({
        tone: 'ok',
        text: tx(`${updated.name} configuration saved.`, `${updated.name} yapılandırması kaydedildi.`),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.systemHealth });
    },
    onError: (err) => {
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to save settings.', 'Ayarlar kaydedilemedi.'),
      });
    },
  });

  const saveSecretMutation = useMutation({
    mutationFn: () =>
      apiRequest<ConnectorSummaryItem>(API_ENDPOINTS.vaultCredentials, {
        method: 'POST',
        body: {
          connectorId,
          label: secretLabel.trim() || `${connector?.name ?? connectorId} Key`,
          secretValue: secretValue.trim(),
        },
      }),
    onSuccess: (updated) => {
      setSecretValue('');
      const cipherLabel = isWindowsDpapi ? 'Windows DPAPI + AES-256-GCM' : 'POSIX 0600 + AES-256-GCM';
      setStatusBanner({
        tone: 'ok',
        text: tx(
          `Key encrypted with ${cipherLabel} and stored in the vault (${updated.maskedKeyHint ?? '••••••••'}).`,
          `Anahtar ${cipherLabel} ile şifrelenerek kasaya alındı (${updated.maskedKeyHint ?? '••••••••'}).`,
        ),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.systemHealth });
    },
    onError: (err) => {
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to write secret to vault.', 'Anahtar kasaya yazılamadı.'),
      });
    },
  });

  const deleteSecretMutation = useMutation({
    mutationFn: () =>
      apiRequest<ConnectorSummaryItem>(
        `${API_ENDPOINTS.vaultCredentials}/${encodeURIComponent(connectorId)}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      setStatusBanner({
        tone: 'ok',
        text: tx('Encrypted key permanently removed from the secret vault.', 'Şifreli anahtar sır kasasından kalıcı olarak silindi.'),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.systemHealth });
    },
    onError: (err) => {
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Failed to delete key.', 'Anahtar silinemedi.'),
      });
    },
  });

  const testConnectionMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ connector: ConnectorSummaryItem; httpStatus: number; ok: boolean }>(
        `${API_ENDPOINTS.connectors}/${encodeURIComponent(connectorId)}/test`,
        { method: 'POST', body: {} },
      ),
    onSuccess: (res) => {
      setStatusBanner({
        tone: res.ok ? 'ok' : 'err',
        text: res.ok
          ? tx(
              `Connection verified (HTTP ${res.httpStatus}) — ${res.connector.allowedHost}.`,
              `Bağlantı doğrulandı (HTTP ${res.httpStatus}) — ${res.connector.allowedHost}.`,
            )
          : tx(
              `Connection test failed (HTTP ${res.httpStatus}). Check key permissions.`,
              `Bağlantı testi başarısız oldu (HTTP ${res.httpStatus}). Anahtar yetkilerini kontrol edin.`,
            ),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.systemHealth });
    },
    onError: (err) => {
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : tx('Connection test could not run.', 'Bağlantı testi çalıştırılamadı.'),
      });
    },
  });

  if (healthQuery.isLoading) {
    return (
      <InstrumentSkeleton
        lines={5}
        heightClass="h-72"
        label={tx('Loading connector settings...', 'Bağlayıcı ayarları yükleniyor...')}
      />
    );
  }

  if (healthQuery.isError) {
    return (
      <ErrorStatePanel
        title={tx('Failed to Load Connector Settings', 'Bağlayıcı Ayarları Alınamadı')}
        error={healthQuery.error}
        onRetry={() => void healthQuery.refetch()}
      />
    );
  }

  if (!connector) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-8 text-center space-y-4">
        <h1 className="text-lg font-semibold text-white">
          {tx('Connector Not Found', 'Bağlayıcı Bulunamadı')}
        </h1>
        <p className="text-sm text-zinc-400">
          {locale === 'en' ? (
            <>
              No allowlisted connector matched ID <code className="font-mono text-zinc-200">{connectorId}</code>.
            </>
          ) : (
            <>
              <code className="font-mono text-zinc-200">{connectorId}</code> kimliğine sahip izinli bir bağlayıcı yok.
            </>
          )}
        </p>
        <button
          type="button"
          onClick={() => navigate('/system')}
          className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1e222b] px-4 py-2 text-xs font-semibold text-white hover:border-emerald-500/40"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {tx('Back to System & Cyber Vault', "Sistem & Siber Kasa'ya Dön")}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Focused Back Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/system')}
          className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#171a21] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.2] hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {tx('Back to System & Cyber Vault', "Sistem & Siber Kasa'ya Dön")}
        </button>

        {isDirty && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-3 py-1 font-mono text-[11px] text-amber-300">
            {tx('Unsaved changes pending', 'Kaydedilmemiş değişiklik var')}
          </span>
        )}
      </div>

      {/* Header Card */}
      <section className="rounded-2xl border border-emerald-500/25 bg-[#111318] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-white">{connector.name}</h1>
              <BillingBadge mode={connector.billingMode} />
            </div>
            <p className="mt-1 font-mono text-xs text-emerald-300">
              {tx('Allowed Host:', 'İzinli Host:')} https://{connector.allowedHost}
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              {tx('Last checked:', 'Son kontrol:')} {formatDateTimeTR(connector.lastSyncedAt, locale)}
            </p>
          </div>

          <button
            type="button"
            disabled={!connector.hasVaultKey || testConnectionMutation.isPending}
            onClick={() => testConnectionMutation.mutate()}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
            {testConnectionMutation.isPending
              ? tx('Testing...', 'Test Ediliyor...')
              : tx('Test Connection', 'Bağlantıyı Test Et')}
          </button>
        </div>
      </section>

      {statusBanner && (
        <div
          role={statusBanner.tone === 'err' ? 'alert' : 'status'}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs ${
            statusBanner.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          {statusBanner.tone === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Secret Vault Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <KeyRound className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            {isWindowsDpapi
              ? tx('Windows DPAPI + AES-256-GCM Secret Vault', 'Windows DPAPI + AES-256-GCM Sır Kasası')
              : tx('POSIX 0600 + AES-256-GCM Secret Vault', 'POSIX 0600 + AES-256-GCM Sır Kasası')}
          </h2>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
            <Lock className="h-3 w-3 text-emerald-400" aria-hidden="true" />
            {isWindowsDpapi
              ? tx('CurrentUser scope', 'CurrentUser kapsamı')
              : tx('Owner-only 0600 keyfile', 'Yalnızca sahip 0600 anahtarı')}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#171a21] px-4 py-3">
          <div>
            <p className="text-[11px] text-zinc-400">
              {tx('Current Masked Key', 'Mevcut Maskeli Anahtar')}
            </p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-white">
              {connector.hasVaultKey
                ? connector.maskedKeyHint ?? '••••••••'
                : tx('No key stored', 'Tanımlı anahtar yok')}
            </p>
          </div>
          {connector.hasVaultKey && (
            <button
              type="button"
              disabled={deleteSecretMutation.isPending}
              onClick={() => deleteSecretMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {tx('Remove from Vault', 'Kasadan Sil')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">
              {tx('Key Label', 'Anahtar Etiketi')}
            </span>
            <input
              type="text"
              value={secretLabel}
              onChange={(e) => setSecretLabel(e.target.value)}
              placeholder={tx('e.g. Prod Read-Only Token', 'Örn: Prod Read-Only Token')}
              className="w-full rounded-lg border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500/50"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">
              {connector.hasVaultKey
                ? tx('New API Key (Rotate)', 'Yeni API Anahtarı (Rotasyon)')
                : tx('API Key / Token', 'API Anahtarı / Token')}
            </span>
            <input
              type="password"
              autoComplete="off"
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder={tx('Written only to encrypted local vault...', 'Yalnızca şifreli kasaya yazılır...')}
              className="w-full rounded-lg border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500/50"
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-zinc-500">
            {tx(
              'Once saved, plaintext secrets are never sent back to the UI; only the last 4 characters are displayed.',
              'Kaydettikten sonra açık metin değer bir daha arayüze gönderilmez; yalnızca son 4 hane görünür.',
            )}
          </p>
          <button
            type="button"
            disabled={secretValue.trim().length < 8 || saveSecretMutation.isPending}
            onClick={() => saveSecretMutation.mutate()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            {saveSecretMutation.isPending
              ? tx('Encrypting...', 'Şifreleniyor...')
              : tx('Encrypt to Vault', 'Kasaya Şifrele')}
          </button>
        </div>
      </section>

      {/* Connector Sync Settings Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111318] p-6 space-y-4">
        <h2 className="text-sm font-semibold text-white">
          {tx('Synchronization & Endpoint Settings', 'Senkronizasyon & Uç Nokta Ayarları')}
        </h2>

        <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#171a21] px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-white">
              {tx('Connector Enabled', 'Bağlayıcı Aktif')}
            </p>
            <p className="text-[11px] text-zinc-400">
              {tx('No outbound HTTPS requests are made while disabled.', 'Kapalıyken hiçbir dış HTTPS isteği yapılmaz.')}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.enabled}
            aria-label={tx('Enable connector', 'Bağlayıcıyı etkinleştir')}
            onClick={() => setForm((prev) => ({ ...prev, enabled: !prev.enabled }))}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
              form.enabled
                ? 'border-emerald-400/50 bg-emerald-500/30'
                : 'border-white/[0.14] bg-[#1e222b]'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full transition-transform ${
                form.enabled ? 'translate-x-5.5 bg-emerald-300' : 'translate-x-1 bg-zinc-400'
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">
              {tx('Sync Interval (minutes)', 'Senkron Aralığı (dakika)')}
            </span>
            <input
              type="number"
              min={5}
              max={1440}
              value={form.syncIntervalMinutes}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  syncIntervalMinutes: Math.max(5, Math.min(1440, Number(e.target.value) || 30)),
                }))
              }
              className="w-full rounded-lg border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">
              {tx('Organization / Team Filter', 'Organizasyon / Takım Filtresi')}
            </span>
            <input
              type="text"
              value={form.organizationFilter}
              onChange={(e) => setForm((prev) => ({ ...prev, organizationFilter: e.target.value }))}
              placeholder={tx('Optional org/team ID', 'Opsiyonel org/team ID')}
              className="w-full rounded-lg border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white placeholder:text-zinc-500"
            />
          </label>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-zinc-300">
            {tx('API Endpoint Path', 'API Uç Nokta Yolu')}
          </span>
          <input
            type="text"
            value={form.endpointPath}
            onChange={(e) => setForm((prev) => ({ ...prev, endpointPath: e.target.value }))}
            className="w-full rounded-lg border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-zinc-300">
            {tx('Notes', 'Notlar')}
          </span>
          <textarea
            rows={3}
            value={form.notes}
            onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
            className="w-full rounded-lg border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white placeholder:text-zinc-500"
          />
        </label>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            disabled={!isConfigDirty || saveConfigMutation.isPending}
            onClick={() =>
              setForm({
                enabled: connector.enabled,
                syncIntervalMinutes: connector.syncIntervalMinutes,
                endpointPath: connector.endpointPath,
                organizationFilter: connector.organizationFilter,
                notes: connector.notes,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1e222b] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {tx('Reset', 'Sıfırla')}
          </button>

          <button
            type="button"
            disabled={!isConfigDirty || saveConfigMutation.isPending}
            onClick={() => saveConfigMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-45"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {saveConfigMutation.isPending
              ? tx('Saving...', 'Kaydediliyor...')
              : tx('Save Changes', 'Değişiklikleri Kaydet')}
          </button>
        </div>
      </section>
    </div>
  );
}
