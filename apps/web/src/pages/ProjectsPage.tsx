import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  ProjectCreateSchema,
  formatCompactNumber,
  formatDurationMs,
  formatUsd,
  type ProjectSummaryItem,
} from '@nexus/shared';
import {
  FolderKanban,
  Plus,
  GitBranch,
  ArrowUpRight,
  Clock,
  FolderSearch,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import { formatRelativeTimeTR } from '../lib/format';
import { Link } from '../lib/router';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { Spectrum5DBar } from '../components/ui/Spectrum5DBar';
import { Modal } from '../components/ui/Modal';

const COLOR_SWATCHES = [
  '#f59e0b',
  '#38bdf8',
  '#10b981',
  '#14b8a6',
  '#fb7185',
  '#f97316',
  '#eab308',
  '#06b6d4',
];

export function ProjectsPage() {
  const { locale, tx } = useI18n();
  const [createOpen, setCreateOpen] = useState(false);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects,
    queryFn: () => apiRequest<ProjectSummaryItem[]>(API_ENDPOINTS.projects),
  });

  const projects = projectsQuery.data ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/10 text-sky-400">
            <FolderKanban className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {tx('Project Workspace Dossiers', 'Proje Çalışma Alanı Dosyaları')}
              </h1>
              <span className="rounded border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                WORKSPACES
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {tx(
                '5D token balance, shadow value, and local Git commit correlation for path-matched workspaces.',
                'Dizin kurallarıyla otomatik eşleşen projelerin 5D token bilançosu, gölge değeri ve yerel Git commit korelasyonu.',
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
        >
          <Plus className="h-4 w-4" />
          {tx('Add Project Matcher', 'Yeni Proje Eşleştirici Ekle')}
        </button>
      </section>

      {projectsQuery.isLoading ? (
        <InstrumentSkeleton lines={5} heightClass="h-80" />
      ) : projectsQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Workspaces', 'Proje Dosyaları Yüklenemedi')}
          error={projectsQuery.error}
          onRetry={() => void projectsQuery.refetch()}
        />
      ) : projects.length === 0 ? (
        <EmptyStatePanel
          title={tx('No Workspaces Registered', 'Kayıtlı Çalışma Alanı Bulunamadı')}
          description={tx(
            'Add a project matcher to automatically link local directory paths with your AI sessions.',
            'Yerel klasör yollarınızı projelerle eşleştirmek için yeni bir proje eşleştirici ekleyin.',
          )}
          actionLabel={tx('Add Project Matcher', 'Yeni Proje Eşleştirici Ekle')}
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {projects.map((proj) => (
            <article
              key={proj.id}
              className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111318] p-5 transition-colors hover:border-white/[0.16] flex flex-col justify-between gap-4"
            >
              {/* Project Color Spine */}
              <span
                className="absolute left-0 top-0 bottom-0 w-1.5"
                style={{ backgroundColor: proj.colorHex }}
                aria-hidden="true"
              />

              <div className="space-y-3 pl-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/projects/${encodeURIComponent(proj.slug)}`}
                        className="text-base font-bold tracking-tight text-white hover:text-amber-300"
                      >
                        {proj.name}
                      </Link>
                      <span className="rounded border border-white/[0.08] bg-[#171a21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                        /{proj.slug}
                      </span>
                    </div>
                    {proj.description && (
                      <p className="mt-1 text-xs text-zinc-400">
                        {proj.description}
                      </p>
                    )}
                  </div>

                  <Link
                    to={`/projects/${encodeURIComponent(proj.slug)}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-[#171a21] px-3 py-1.5 text-xs font-semibold text-white hover:border-sky-500/40 hover:text-sky-300"
                  >
                    {tx('Open Dossier', 'Dosyayı Aç')}
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {/* Path Matchers */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <FolderSearch className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                  {proj.pathMatchers.map((matcher) => (
                    <span
                      key={matcher}
                      className="rounded-md border border-white/[0.06] bg-[#171a21] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                    >
                      {matcher}
                    </span>
                  ))}
                </div>

                {/* KPI Strip */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 pt-1">
                  <div className="rounded-xl border border-white/[0.06] bg-[#171a21] p-2.5">
                    <span className="text-[10px] text-zinc-400">
                      {tx('5D Total Tokens', '5D Toplam Token')}
                    </span>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums whitespace-nowrap text-white">
                      {formatCompactNumber(proj.tokens5D.totalTokens)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#171a21] p-2.5">
                    <span className="text-[10px] text-zinc-400">
                      {tx('Shadow / Real', 'Gölge / Gerçek')}
                    </span>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums whitespace-nowrap text-sky-300">
                      {formatUsd(proj.shadowApiValueUsd)}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums whitespace-nowrap text-zinc-500">
                      {formatUsd(proj.realApiCostUsd)} API
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#171a21] p-2.5">
                    <span className="text-[10px] text-zinc-400">
                      {tx('Tasks / Commits', 'Görev / Commit')}
                    </span>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums whitespace-nowrap text-emerald-300">
                      {proj.taskCount} / {proj.commitCount}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#171a21] p-2.5">
                    <span className="text-[10px] text-zinc-400">
                      {tx('Total Duration', 'Toplam Süre')}
                    </span>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums whitespace-nowrap text-amber-300">
                      {formatDurationMs(proj.totalDurationMs, locale)}
                    </div>
                  </div>
                </div>

                <Spectrum5DBar tokens={proj.tokens5D} showLegend={false} compact />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pl-2 pt-2.5 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <GitBranch className="h-3.5 w-3.5 text-sky-400" />
                  {proj.topModel ?? tx('Awaiting model telemetry', 'Model verisi bekleniyor')}
                </span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <Clock className="h-3 w-3" />
                  {tx('Last active:', 'Son aktif:')} {formatRelativeTimeTR(proj.lastActiveAt, locale)}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}

      <CreateProjectModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
      />
    </div>
  );
}

function CreateProjectModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { tx } = useI18n();
  const queryClient = useQueryClient();
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [colorHex, setColorHex] = useState('#f59e0b');
  const [matchersRaw, setMatchersRaw] = useState('');
  const [gitRepoPath, setGitRepoPath] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (payload: unknown) =>
      apiRequest(API_ENDPOINTS.projects, { method: 'POST', body: payload }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      setSlug('');
      setName('');
      setDescription('');
      setMatchersRaw('');
      setGitRepoPath('');
      setErrorMsg(null);
      onClose();
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof Error ? err.message : tx('Failed to save project.', 'Proje kaydedilemedi.'),
      );
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const pathMatchers = matchersRaw
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsed = ProjectCreateSchema.safeParse({
      slug: slug.trim().toLowerCase(),
      name: name.trim(),
      description: description.trim(),
      colorHex,
      pathMatchers,
      gitRepoPath: gitRepoPath.trim() || null,
    });

    if (!parsed.success) {
      setErrorMsg(
        parsed.error.issues[0]?.message ??
          tx(
            'Please provide project details and at least one path matching rule.',
            'Lütfen proje bilgilerini ve en az bir dizin eşleştirici kuralı girin.',
          ),
      );
      return;
    }

    createMutation.mutate(parsed.data);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx('Add Project Workspace Matcher', 'Yeni Proje Eşleştirici Ekle')}
      subtitle={tx(
        'Define path matching rules that automatically attribute AI sessions to this workspace.',
        'Oturumlardaki çalışma dizinlerini otomatik olarak bu projeye bağlayacak kuralları tanımlayın.',
      )}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              {tx('Project Name *', 'Proje Adı *')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tx('e.g. Core Web App', 'Örn: Web Uygulaması')}
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              URL Slug *
            </label>
            <input
              type="text"
              required
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              placeholder={tx('e.g. core-web-app', 'örn: web-uygulamasi')}
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            {tx('Description', 'Açıklama')}
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tx('Brief workspace summary', 'Kısa çalışma alanı açıklaması')}
            className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-zinc-300">
            {tx('Dossier Spine Color', 'Dosya Rengi Aksanı')}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {COLOR_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setColorHex(hex)}
                aria-label={tx(`Color ${hex}`, `Renk ${hex}`)}
                style={{ backgroundColor: hex }}
                className={`h-7 w-7 rounded-lg border-2 transition-transform ${
                  colorHex === hex
                    ? 'scale-110 border-white'
                    : 'border-transparent opacity-75 hover:opacity-100'
                }`}
              />
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            {tx(
              'Path Matchers (One path substring or folder per line) *',
              'Dizin Eşleştirme Kuralları (Her satıra bir alt dize / klasör yolu) *',
            )}
          </label>
          <textarea
            rows={3}
            required
            value={matchersRaw}
            onChange={(e) => setMatchersRaw(e.target.value)}
            placeholder={'/path/to/my-app\nmy-app'}
            className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            {tx(
              'Local Git Repository Path (Optional for commit correlation)',
              'Yerel Git Repo Yolu (Commit Korelasyonu İçin Opsiyonel)',
            )}
          </label>
          <input
            type="text"
            value={gitRepoPath}
            onChange={(e) => setGitRepoPath(e.target.value)}
            placeholder="/path/to/my-app"
            className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
          />
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/[0.1] bg-[#171a21] px-4 py-2 text-xs font-medium text-zinc-300 hover:text-white"
          >
            {tx('Cancel', 'İptal')}
          </button>
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="rounded-xl border border-sky-500/40 bg-sky-500/20 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
          >
            {createMutation.isPending
              ? tx('Creating...', 'Oluşturuluyor...')
              : tx('Save Project', 'Projeyi Kaydet')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
