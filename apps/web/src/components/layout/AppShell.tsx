import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_ENDPOINTS, NEXUS_BIND_HOST, NEXUS_DEFAULT_PORT } from '@nexus/shared';
import {
  Gauge,
  Activity,
  CalendarDays,
  Network,
  Radio,
  FolderKanban,
  ListTree,
  Landmark,
  Sparkles,
  ShieldCheck,
  Search,
  RefreshCw,
  Menu,
  X,
  Globe,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { queryKeys } from '../../lib/queryKeys';
import { Link, useRouter } from '../../lib/router';
import { CommandPalette } from '../command/CommandPalette';
import { DemoModeRibbon } from '../onboarding/OnboardingBanner';
import { UnsavedChangesModal } from '../ui/Modal';

interface NavModuleItem {
  to: string;
  labelEn: string;
  labelTr: string;
  accentHex: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefix?: string;
}

const NAV_MODULES: NavModuleItem[] = [
  { to: '/', labelEn: 'Command Overview', labelTr: 'Komuta Güvertesi', accentHex: '#f59e0b', icon: Gauge },
  { to: '/analytics', labelEn: 'Token Spectrometry', labelTr: 'Token Spektrometri', accentHex: '#14b8a6', icon: Activity },
  { to: '/calendar', labelEn: 'Activity Calendar', labelTr: 'Aktivite Takvimi', accentHex: '#10b981', icon: CalendarDays },
  { to: '/agents', labelEn: 'Agent Hangar & Map', labelTr: 'Ajan Hangarı & Radar', accentHex: '#06b6d4', icon: Network },
  { to: '/live', labelEn: 'Live Telemetry', labelTr: 'Canlı Telemetri', accentHex: '#22c55e', icon: Radio },
  { to: '/projects', labelEn: 'Project Workspaces', labelTr: 'Proje Dosyaları', accentHex: '#38bdf8', icon: FolderKanban, matchPrefix: '/projects' },
  { to: '/tasks', labelEn: 'Task Waterfall', labelTr: 'Görev & Tur Röntgeni', accentHex: '#eab308', icon: ListTree },
  { to: '/costs', labelEn: 'Cost & Budgets', labelTr: 'Finans & Bütçe', accentHex: '#f59e0b', icon: Landmark },
  { to: '/insights', labelEn: 'Insights & Journal', labelTr: 'İstihbarat & Günlük', accentHex: '#fb7185', icon: Sparkles },
  { to: '/system', labelEn: 'System & Vault', labelTr: 'Sistem & Siber Kasa', accentHex: '#10b981', icon: ShieldCheck, matchPrefix: '/system' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { locale, setLocale, tx } = useI18n();
  const {
    location,
    blocker,
    pendingTransition,
    confirmPendingTransition,
    cancelPendingTransition,
  } = useRouter();
  const queryClient = useQueryClient();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: () =>
      apiRequest<{ status: string; version?: string; uptimeSeconds?: number }>(
        API_ENDPOINTS.health,
      ),
    refetchInterval: 20_000,
    retry: 1,
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ syncedCollectors?: number; newTurns?: number }>(
        API_ENDPOINTS.systemSync,
        { method: 'POST', body: {} },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });

  const isRouteActive = (item: NavModuleItem) => {
    if (item.to === '/') return location.pathname === '/';
    if (item.matchPrefix) {
      return (
        location.pathname === item.matchPrefix ||
        location.pathname.startsWith(`${item.matchPrefix}/`)
      );
    }
    return location.pathname === item.to;
  };

  const activeModule = NAV_MODULES.find((m) => isRouteActive(m)) ?? NAV_MODULES[0];
  const isHealthy = healthQuery.isSuccess;

  return (
    <div className="min-h-screen bg-[#09090b] text-[#f4f4f6] flex">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Flight Deck Sidebar */}
      <aside
        aria-label={tx('Main Module Navigation', 'Ana Modül Navigasyonu')}
        className={`no-print fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-white/[0.08] bg-[#111318] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/[0.08] px-4">
          <Link to="/" className="flex items-center gap-3 group">
            <div className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/35 bg-[#171a21] shadow-inner">
              <span className="font-mono text-sm font-bold tracking-tighter text-amber-400">
                NX
              </span>
              <span
                className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111318] ${
                  isHealthy ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
                aria-hidden="true"
              />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-white">
                  NEXUS AI
                </span>
                <span className="rounded border border-white/[0.08] bg-[#1e222b] px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                  v1
                </span>
              </div>
              <p className="font-mono text-[10px] text-zinc-400">
                FLIGHT DECK · {NEXUS_BIND_HOST}
              </p>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={tx('Close menu', 'Menüyü kapat')}
            className="rounded-lg border border-white/[0.08] bg-[#171a21] p-1.5 text-zinc-400 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_MODULES.map((item) => {
            const active = isRouteActive(item);
            const Icon = item.icon;
            const label = locale === 'en' ? item.labelEn : item.labelTr;
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`group relative flex items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors ${
                  active
                    ? 'border border-white/[0.12] bg-[#171a21] font-semibold text-white'
                    : 'border border-transparent text-zinc-400 hover:bg-[#171a21]/60 hover:text-zinc-200'
                }`}
              >
                {active && (
                  <span
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full"
                    style={{ backgroundColor: item.accentHex }}
                    aria-hidden="true"
                  />
                )}
                <span className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    style={active ? { color: item.accentHex } : undefined}
                    className={active ? '' : 'text-zinc-500 group-hover:text-zinc-300'}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                  </span>
                  <span className="text-[13px] leading-tight whitespace-nowrap">{label}</span>
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.08] bg-[#09090b]/60 p-3.5">
          <div className="rounded-xl border border-white/[0.08] bg-[#171a21] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-zinc-300">
                {tx('Local Engine', 'Yerel Motor')}
              </span>
              <span
                className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                  isHealthy ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isHealthy ? 'bg-emerald-400' : 'bg-rose-400'
                  }`}
                />
                {isHealthy ? 'ONLINE' : tx('OFFLINE', 'BAĞLANTI YOK')}
              </span>
            </div>
            <div className="mt-1.5 font-mono text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
              {window.location.host || `${NEXUS_BIND_HOST}:${NEXUS_DEFAULT_PORT}`} · SQLite WAL
            </div>
          </div>
        </div>
      </aside>

      {/* Main Telemetry Viewport */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#09090b]/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={tx('Open navigation menu', 'Navigasyon menüsünü aç')}
              className="rounded-lg border border-white/[0.08] bg-[#171a21] p-2 text-zinc-300 hover:text-white lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: activeModule?.accentHex ?? '#f59e0b' }}
                aria-hidden="true"
              />
              <span className="truncate text-sm font-semibold tracking-tight text-white/95">
                {activeModule ? (locale === 'en' ? activeModule.labelEn : activeModule.labelTr) : 'NEXUS AI'}
              </span>
              {blocker.isDirty && (
                <span className="hidden rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] text-amber-300 sm:inline-flex">
                  {tx('Unsaved Changes', 'Kaydedilmemiş Değişiklik')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Global Search Everything Trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#171a21] px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:border-white/[0.18] hover:text-white"
            >
              <Search className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span className="hidden sm:inline">{tx('Search everything...', 'Her şeyde ara...')}</span>
              <kbd className="rounded border border-white/[0.1] bg-[#1e222b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                Ctrl+K
              </kbd>
            </button>

            {/* 1-Click EN / TR Language Switcher */}
            <div
              role="group"
              aria-label={tx('Language switch', 'Dil seçimi')}
              className="inline-flex items-center rounded-xl border border-white/[0.08] bg-[#171a21] p-0.5"
            >
              <Globe className="ml-2 mr-1 hidden h-3.5 w-3.5 text-zinc-400 sm:inline" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setLocale('en')}
                className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                  locale === 'en'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLocale('tr')}
                className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                  locale === 'tr'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                TR
              </button>
            </div>

            {/* Quick Collector Sync Button */}
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              title={tx('Run incremental sync across local collectors', 'Yerel veri toplayıcıları şimdi artımlı senkronize et')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-emerald-500/35 hover:bg-[#1e222b] hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-emerald-400 ${
                  syncMutation.isPending ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span className="hidden md:inline">
                {syncMutation.isPending
                  ? tx('Syncing...', 'Senkronize Ediliyor...')
                  : tx('Sync Now', 'Senkronize Et')}
              </span>
            </button>
          </div>
        </header>

        <DemoModeRibbon />

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      <UnsavedChangesModal
        open={Boolean(pendingTransition)}
        reason={blocker.reason}
        onConfirmDiscard={confirmPendingTransition}
        onCancelStay={cancelPendingTransition}
      />
    </div>
  );
}
