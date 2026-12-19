import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  type SearchEverythingResponse,
  type SearchHitItem,
} from '@nexus/shared';
import {
  Search,
  FolderKanban,
  ListChecks,
  Bot,
  BookOpen,
  Compass,
  CornerDownLeft,
  X,
} from 'lucide-react';
import { apiRequest, buildQueryString } from '../../lib/api';
import { useI18n, type Locale } from '../../lib/i18n';
import { queryKeys } from '../../lib/queryKeys';
import { useRouter } from '../../lib/router';

interface QuickNavItem {
  id: string;
  title: string;
  subtitle: string;
  route: string;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { locale, tx } = useI18n();
  const { navigate } = useRouter();
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const quickNavItems = useMemo<QuickNavItem[]>(
    () => [
      {
        id: 'nav-overview',
        title: tx('Command Deck (Overview)', 'Komuta Güvertesi (Overview)'),
        subtitle: tx('Flight altitude horizon and dual-ledger summary', 'Uçuş irtifa şeridi ve çift defter özeti'),
        route: '/',
      },
      {
        id: 'nav-analytics',
        title: tx('Token Spectrometry & Cache Analyzer', 'Token Spektrometri & Cache Analizörü'),
        subtitle: tx('5D token breakdown and prompt cache savings', '5D token kırılımı ve prompt önbellek tasarrufu'),
        route: '/analytics',
      },
      {
        id: 'nav-calendar',
        title: tx('AI Activity Calendar', 'AI Aktivite Takvimi'),
        subtitle: tx('Monthly thermal intensity and daily flight drawer', 'Aylık termal yoğunluk ve günlük uçuş çekmecesi'),
        route: '/calendar',
      },
      {
        id: 'nav-agents',
        title: tx('Agent Hangar & Topology Radar', 'Ajan Hangarı & Topoloji Radarı'),
        subtitle: tx('Relationship map, observable and managed agents', 'İlişki haritası, gözlemlenebilir ve yönetilen ajanlar'),
        route: '/agents',
      },
      {
        id: 'nav-live',
        title: tx('Live Telemetry Oscilloscope', 'Canlı Telemetri Osiloskobu'),
        subtitle: tx('Real-time WebSocket stream and Ingest test guide', 'WebSocket canlı olay akışı ve Ingest test rehberi'),
        route: '/live',
      },
      {
        id: 'nav-projects',
        title: tx('Project Workspace Dossiers', 'Proje Çalışma Alanı Dosyaları'),
        subtitle: tx('Path matchers and local Git commit correlation', 'Dizin eşleştiriciler ve Git commit korelasyonu'),
        route: '/projects',
      },
      {
        id: 'nav-tasks',
        title: tx('Task Black Box & Turn X-Ray', 'Görev Kara Kutusu & Tur Röntgeni'),
        subtitle: tx('Task history and turn-by-turn token spike analysis', 'Görev geçmişi ve adım adım token sıçrama analizi'),
        route: '/tasks',
      },
      {
        id: 'nav-costs',
        title: tx('Titanium Finance & Budget Ledger', 'Titanyum Finans & Bütçe Defteri'),
        subtitle: tx('Real API bill, shadow value, and model pricing catalog', 'Gerçek API faturası, gölge değer ve model fiyat kataloğu'),
        route: '/costs',
      },
      {
        id: 'nav-insights',
        title: tx('Intelligence, Anomaly Radar & Journal', 'İstihbarat, Anomali Radarı & Günlük'),
        subtitle: tx('Circadian rhythm, AI journal, and exportable reports', 'Sirkadiyen ritim, AI günlüğü ve dışa aktarılabilir raporlar'),
        route: '/insights',
      },
      {
        id: 'nav-system',
        title: tx('System Health & Cyber Vault', 'Sistem Sağlığı & Siber Kasa'),
        subtitle: tx('Collectors, encrypted vault, atomic backups, and ZIP import', 'Toplayıcılar, şifreli sır kasası, atomik yedekleme ve ZIP import'),
        route: '/system',
      },
    ],
    [tx],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(rawQuery.trim());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [rawQuery]);

  useEffect(() => {
    if (open) {
      setRawQuery('');
      setDebouncedQuery('');
      setActiveIndex(0);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    }
  }, [open]);

  const searchQuery = useQuery({
    queryKey: queryKeys.search(debouncedQuery),
    queryFn: () =>
      apiRequest<SearchEverythingResponse>(
        `${API_ENDPOINTS.search}${buildQueryString({ q: debouncedQuery })}`,
      ),
    enabled: open && debouncedQuery.length >= 1,
    staleTime: 10_000,
  });

  const combinedResults = useMemo(() => {
    const trimmed = rawQuery.trim().toLowerCase();
    const matchedQuick = quickNavItems.filter(
      (item) =>
        trimmed.length === 0 ||
        item.title.toLowerCase().includes(trimmed) ||
        item.subtitle.toLowerCase().includes(trimmed) ||
        item.route.toLowerCase().includes(trimmed),
    ).map((q) => ({
      kind: 'nav' as const,
      id: q.id,
      entityType: 'nav' as const,
      title: q.title,
      subtitle: q.subtitle,
      snippet: q.route,
      route: q.route,
    }));

    const hits: Array<{
      kind: 'hit' | 'nav';
      id: string;
      entityType: SearchHitItem['entityType'] | 'nav';
      title: string;
      subtitle: string;
      snippet: string;
      route: string;
    }> = (searchQuery.data?.hits ?? []).map((h) => ({
      kind: 'hit' as const,
      id: `${h.entityType}-${h.entityId}`,
      entityType: h.entityType,
      title: h.title,
      subtitle: h.subtitle,
      snippet: h.snippet,
      route: h.route,
    }));

    return trimmed.length > 0 ? [...hits, ...matchedQuick] : matchedQuick;
  }, [quickNavItems, rawQuery, searchQuery.data]);

  useEffect(() => {
    setActiveIndex(0);
  }, [combinedResults.length, debouncedQuery]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          combinedResults.length > 0 ? (prev + 1) % combinedResults.length : 0,
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          combinedResults.length > 0
            ? (prev - 1 + combinedResults.length) % combinedResults.length
            : 0,
        );
      } else if (e.key === 'Enter') {
        const selected = combinedResults[activeIndex];
        if (selected) {
          e.preventDefault();
          onClose();
          navigate(selected.route);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, combinedResults, activeIndex, navigate, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 pt-[11vh] px-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tx('Global Command & Telemetry Search Palette', 'Global Komut ve Telemetri Arama Paleti')}
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-white/[0.14] bg-[#111318] shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] bg-[#171a21] px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
            placeholder={tx(
              'Search projects, tasks, agents, journals, or screens...',
              'Projeler, görevler, ajanlar, günlükler veya ekranlar arasında ara...',
            )}
            aria-label={tx('Search everything', 'Her şeyde ara')}
            className="w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {rawQuery && (
            <button
              type="button"
              onClick={() => setRawQuery('')}
              aria-label={tx('Clear search', 'Aramayı temizle')}
              className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden rounded border border-white/[0.1] bg-[#1e222b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-block">
            ESC
          </kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {searchQuery.isFetching && debouncedQuery.length > 0 && (
            <div className="px-3 py-2 text-xs text-zinc-400">
              {tx('Searching FTS5 index...', 'FTS5 indeksinde aranıyor...')}
            </div>
          )}

          {combinedResults.length === 0 && !searchQuery.isFetching ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-400">
              {locale === 'en'
                ? `No tasks, projects, agents, or journal entries matched "${rawQuery}".`
                : `"${rawQuery}" ile eşleşen görev, proje, ajan veya günlük kaydı bulunamadı.`}
            </div>
          ) : (
            <ul role="listbox" className="space-y-1">
              {combinedResults.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li key={item.id} role="option" aria-selected={isActive}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onClose();
                        navigate(item.route);
                      }}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        isActive
                          ? 'border border-amber-500/30 bg-[#1e222b] text-white'
                          : 'border border-transparent text-zinc-300 hover:bg-[#171a21]'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#111318]">
                          {renderEntityIcon(item.entityType)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-white">
                              {item.title}
                            </span>
                            <span className="rounded border border-white/[0.08] bg-[#111318] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                              {renderEntityLabel(item.entityType, locale)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-400">
                            {item.subtitle}
                          </p>
                          {item.kind === 'hit' && item.snippet && (
                            <p className="mt-1 line-clamp-1 font-mono text-[11px] text-zinc-500">
                              {item.snippet}
                            </p>
                          )}
                        </div>
                      </div>
                      <CornerDownLeft
                        className={`mt-1.5 h-3.5 w-3.5 shrink-0 ${
                          isActive ? 'text-amber-400' : 'text-zinc-600'
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#09090b] px-4 py-2 text-[11px] text-zinc-500">
          <div className="flex items-center gap-3">
            <span>
              <strong className="font-mono text-zinc-300">↑↓</strong> {tx('Navigate', 'Gezin')}
            </span>
            <span>
              <strong className="font-mono text-zinc-300">Enter</strong> {tx('Open', 'Git')}
            </span>
            <span>
              <strong className="font-mono text-zinc-300">ESC</strong> {tx('Close', 'Kapat')}
            </span>
          </div>
          <span className="font-mono">SQLite FTS5 Search Everything</span>
        </div>
      </div>
    </div>
  );
}

function renderEntityIcon(type: SearchHitItem['entityType'] | 'nav') {
  switch (type) {
    case 'project':
      return <FolderKanban className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />;
    case 'task':
      return <ListChecks className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />;
    case 'agent':
      return <Bot className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />;
    case 'journal':
      return <BookOpen className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />;
    case 'nav':
      return <Compass className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />;
  }
}

function renderEntityLabel(type: SearchHitItem['entityType'] | 'nav', locale: Locale): string {
  const isTr = locale === 'tr';
  switch (type) {
    case 'project':
      return isTr ? 'PROJE' : 'PROJECT';
    case 'task':
      return isTr ? 'GÖREV' : 'TASK';
    case 'agent':
      return isTr ? 'AJAN' : 'AGENT';
    case 'journal':
      return isTr ? 'GÜNLÜK' : 'JOURNAL';
    case 'nav':
      return isTr ? 'MODÜL' : 'MODULE';
  }
}
