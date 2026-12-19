import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  type OnboardingStatusResponse,
  type ScannedRepoItem,
} from '@nexus/shared';
import {
  CheckCircle2,
  FolderSearch,
  Sparkles,
  Trash2,
  Upload,
  Plus,
  Compass,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { queryKeys } from '../../lib/queryKeys';
import { Link } from '../../lib/router';
import { Modal } from '../ui/Modal';

const REPO_COLORS = ['#22c55e', '#38bdf8', '#f59e0b', '#f43f5e', '#14b8a6', '#eab308'];

export function DemoModeRibbon() {
  const { tx } = useI18n();
  const queryClient = useQueryClient();

  const statusQuery = useQuery({
    queryKey: queryKeys.onboardingStatus,
    queryFn: () => apiRequest<OnboardingStatusResponse>(API_ENDPOINTS.onboardingStatus),
    staleTime: 30_000,
  });

  const clearMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ removedTasks: number }>(API_ENDPOINTS.onboardingDemoClear, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });

  if (!statusQuery.data?.demoActive) return null;

  return (
    <div className="no-print border-b border-amber-500/25 bg-amber-500/[0.08] px-4 py-2 sm:px-6">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-amber-200">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>
            {tx(
              `Sample Demo Telemetry Active (${statusQuery.data.demoTaskCount} sample sessions) — isolated from real local data.`,
              `Örnek Demo Telemetrisi Aktif (${statusQuery.data.demoTaskCount} örnek oturum) — gerçek yerel verinizden tamamen izole.`,
            )}
          </span>
        </div>
        <button
          type="button"
          disabled={clearMutation.isPending}
          onClick={() => clearMutation.mutate()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-[#171a21] px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
          {clearMutation.isPending
            ? tx('Clearing...', 'Temizleniyor...')
            : tx('Clear Sample Data', 'Demo Veriyi Temizle')}
        </button>
      </div>
    </div>
  );
}

export function FirstRunOnboardingCard() {
  const { tx } = useI18n();
  const queryClient = useQueryClient();

  const statusQuery = useQuery({
    queryKey: queryKeys.onboardingStatus,
    queryFn: () => apiRequest<OnboardingStatusResponse>(API_ENDPOINTS.onboardingStatus),
    staleTime: 30_000,
  });

  const [scanOpen, setScanOpen] = useState(false);
  const [scanDir, setScanDir] = useState('');
  const [scannedRepos, setScannedRepos] = useState<ScannedRepoItem[]>([]);
  const [scanError, setScanError] = useState<string | null>(null);
  const [addedSlugs, setAddedSlugs] = useState<Set<string>>(new Set());

  const loadDemoMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ tasksSeeded: number }>(API_ENDPOINTS.onboardingDemoLoad, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });

  const scanMutation = useMutation({
    mutationFn: (baseDir: string) =>
      apiRequest<ScannedRepoItem[]>(API_ENDPOINTS.onboardingScanRepos, {
        method: 'POST',
        body: { baseDir },
      }),
    onSuccess: (items) => {
      setScanError(null);
      setScannedRepos(items);
    },
    onError: (err) => {
      setScanError(err instanceof Error ? err.message : 'Scan failed');
    },
  });

  const registerRepoMutation = useMutation({
    mutationFn: async (repo: ScannedRepoItem) => {
      const colorHex = REPO_COLORS[repo.slug.length % REPO_COLORS.length] ?? '#38bdf8';
      return apiRequest(API_ENDPOINTS.projects, {
        method: 'POST',
        body: {
          slug: repo.slug,
          name: repo.name,
          description: `Local Git workspace (${repo.name})`,
          colorHex,
          pathMatchers: [repo.fullPath, repo.name],
          gitRepoPath: repo.fullPath,
        },
      });
    },
    onSuccess: (_res, repo) => {
      setAddedSlugs((prev) => new Set(prev).add(repo.slug));
      void queryClient.invalidateQueries();
    },
  });

  const status = statusQuery.data;
  if (!status || status.hasRealData || status.demoActive) {
    return null;
  }

  return (
    <>
      <section className="rounded-2xl border border-amber-500/30 bg-[#111318] p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/12 px-3 py-1 font-mono text-[11px] text-amber-300">
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              {tx('FIRST-RUN FLIGHT CHECK', 'İLK AÇILIŞ KURULUM SİHİRBAZI')}
            </div>
            <h2 className="text-lg font-bold tracking-tight text-white">
              {tx(
                'Welcome to NEXUS AI — Connect your workspaces or preview with sample telemetry',
                'NEXUS AI\'ya Hoş Geldiniz — Çalışma alanlarınızı bağlayın veya örnek veriyle keşfedin',
              )}
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              {tx(
                'No local AI transcripts were detected yet. Scan a local folder to auto-register Git projects, load isolated sample data to explore all 10 telemetry modules immediately, or upload an official ChatGPT / Claude ZIP export.',
                'Henüz yerel AI oturum kaydı algılanmadı. Yerel bir klasörü tarayıp Git projelerinizi otomatik ekleyin, tüm 10 modülü anında incelemek için izole demo verisi yükleyin veya resmi ChatGPT / Claude ZIP dışa aktarımı içe aktarın.',
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setScanDir(status.defaultScanHint);
                setScanOpen(true);
                scanMutation.mutate(status.defaultScanHint);
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
            >
              <FolderSearch className="h-4 w-4" aria-hidden="true" />
              {tx('Scan Local Git Repos', 'Yerel Git Depolarını Tara')}
            </button>

            <button
              type="button"
              disabled={loadDemoMutation.isPending}
              onClick={() => loadDemoMutation.mutate()}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-500/20 px-4 py-2.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/30 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {loadDemoMutation.isPending
                ? tx('Loading Sample Data...', 'Demo Verisi Yükleniyor...')
                : tx('Load Sample Demo Data', 'Örnek Demo Verisi Yükle')}
            </button>

            <Link
              to="/system"
              className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#171a21] px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-emerald-500/40 hover:text-white"
            >
              <Upload className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              {tx('Import ZIP Export', 'ZIP Dışa Aktarım Yükle')}
            </Link>
          </div>
        </div>
      </section>

      <Modal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        title={tx('Scan Local Git Repositories', 'Yerel Git Depolarını Tara')}
        subtitle={tx(
          'Discover local .git repositories (up to 2 levels deep) and register them as NEXUS AI workspaces.',
          'Yerel .git depolarını (2 seviye derinliğe kadar) bulup tek tıkla NEXUS AI projesi olarak ekleyin.',
        )}
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              type="text"
              value={scanDir}
              onChange={(e) => setScanDir(e.target.value)}
              placeholder="/path/to/projects"
              className="flex-1 rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white placeholder:text-zinc-500"
            />
            <button
              type="button"
              disabled={!scanDir.trim() || scanMutation.isPending}
              onClick={() => scanMutation.mutate(scanDir)}
              className="rounded-xl border border-sky-500/40 bg-sky-500/20 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
            >
              {scanMutation.isPending ? tx('Scanning...', 'Taranıyor...') : tx('Scan', 'Tara')}
            </button>
          </div>

          {scanError && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {scanError}
            </p>
          )}

          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {scannedRepos.length === 0 && !scanMutation.isPending ? (
              <p className="rounded-xl border border-dashed border-white/[0.1] px-4 py-6 text-center text-xs text-zinc-400">
                {tx('No .git repositories found in this directory.', 'Bu dizinde .git deposu bulunamadı.')}
              </p>
            ) : (
              scannedRepos.map((repo) => {
                const registered = repo.alreadyRegistered || addedSlugs.has(repo.slug);
                return (
                  <div
                    key={repo.fullPath}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#171a21] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">{repo.name}</p>
                      <p className="truncate font-mono text-[10px] text-zinc-500" title={repo.fullPath}>
                        {repo.fullPath}
                      </p>
                    </div>
                    {registered ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {tx('Added', 'Eklendi')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={registerRepoMutation.isPending}
                        onClick={() => registerRepoMutation.mutate(repo)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {tx('Add Project', 'Projeye Ekle')}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
