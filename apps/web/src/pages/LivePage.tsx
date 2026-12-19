import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  IngestEventSchema,
  NEXUS_CSRF_HEADER,
  NEXUS_CSRF_VALUE,
  PLATFORMS,
  formatCompactNumber,
  formatDurationMs,
  formatUsd,
  type ActivityFeedItem,
  type LiveWsMessage,
} from '@nexus/shared';
import {
  Radio,
  Pause,
  Play,
  Send,
  Terminal,
  Copy,
  Check,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  apiRequest,
  buildLiveWebSocketUrl,
} from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import {
  formatTimeOnlyTR,
  getPlatformLabel,
} from '../lib/format';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { AccuracyBadge, BillingBadge } from '../components/ui/Badges';
import { SlideDrawer } from '../components/ui/Modal';

type WsConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

function getEventTypeMeta(
  eventType: ActivityFeedItem['eventType'],
  locale: Locale,
): { label: string; colorClass: string } {
  const isTr = locale === 'tr';
  switch (eventType) {
    case 'turn':
      return { label: 'TURN', colorClass: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300' };
    case 'task_status':
      return { label: isTr ? 'GÖREV' : 'TASK', colorClass: 'border-sky-500/35 bg-sky-500/15 text-sky-300' };
    case 'commit':
      return { label: 'GIT COMMIT', colorClass: 'border-amber-500/35 bg-amber-500/15 text-amber-300' };
    case 'deploy':
      return { label: 'DEPLOY', colorClass: 'border-teal-500/35 bg-teal-500/15 text-teal-300' };
    case 'heartbeat':
      return { label: isTr ? 'NABIZ' : 'HEARTBEAT', colorClass: 'border-zinc-500/35 bg-zinc-500/15 text-zinc-300' };
    case 'handoff':
      return { label: isTr ? 'DEVİR' : 'HANDOFF', colorClass: 'border-cyan-500/35 bg-cyan-500/15 text-cyan-300' };
    case 'import':
      return { label: isTr ? 'İÇE AKTARIM' : 'IMPORT', colorClass: 'border-orange-500/35 bg-orange-500/15 text-orange-300' };
    case 'system':
      return { label: isTr ? 'SİSTEM' : 'SYSTEM', colorClass: 'border-rose-500/35 bg-rose-500/15 text-rose-300' };
    default:
      return { label: 'TURN', colorClass: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300' };
  }
}

export function LivePage() {
  const { locale, tx } = useI18n();
  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [connectedClients, setConnectedClients] = useState<number>(1);
  const [lastHeartbeat, setLastHeartbeat] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [streamItems, setStreamItems] = useState<ActivityFeedItem[]>([]);
  const [bufferedItems, setBufferedItems] = useState<ActivityFeedItem[]>([]);
  const [platformFilter, setPlatformFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [ingestDrawerOpen, setIngestDrawerOpen] = useState(false);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const recentQuery = useQuery({
    queryKey: queryKeys.liveRecent,
    queryFn: () => apiRequest<ActivityFeedItem[]>(API_ENDPOINTS.liveRecent),
  });

  // Seed stream from initial HTTP recent fetch without overwriting newer WS items
  useEffect(() => {
    if (!recentQuery.data) return;
    setStreamItems((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      const merged = [...prev];
      for (const item of recentQuery.data) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
      merged.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      return merged.slice(0, 200);
    });
  }, [recentQuery.data]);

  // WebSocket lifecycle with clean exponential backoff reconnect
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingInterval: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setWsState(attempt === 0 ? 'connecting' : 'reconnecting');

      try {
        ws = new WebSocket(buildLiveWebSocketUrl());
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setWsState('connected');
        setLastHeartbeat(new Date().toISOString());

        pingInterval = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as LiveWsMessage;
          if (msg.type === 'hello') {
            setConnectedClients(msg.connectedClients);
            setLastHeartbeat(msg.serverTime);
            setStreamItems((prev) => {
              const seen = new Set(prev.map((x) => x.id));
              const next = [...prev];
              for (const r of msg.recent) {
                if (!seen.has(r.id)) {
                  seen.add(r.id);
                  next.push(r);
                }
              }
              next.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
              return next.slice(0, 200);
            });
          } else if (msg.type === 'activity') {
            setLastHeartbeat(msg.item.occurredAt);
            if (pausedRef.current) {
              setBufferedItems((prev) => [msg.item, ...prev].slice(0, 150));
            } else {
              setStreamItems((prev) => {
                const filtered = prev.filter((x) => x.id !== msg.item.id);
                return [msg.item, ...filtered].slice(0, 200);
              });
            }
          } else if (msg.type === 'pong') {
            setLastHeartbeat(msg.serverTime);
          }
        } catch {
          // Ignore malformed WS frames safely
        }
      };

      ws.onclose = () => {
        if (pingInterval) {
          window.clearInterval(pingInterval);
          pingInterval = null;
        }
        if (!disposed) {
          setWsState('reconnecting');
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      attempt += 1;
      const delay = Math.min(10_000, 1000 * Math.pow(1.6, attempt));
      reconnectTimer = window.setTimeout(connect, delay);
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingInterval) window.clearInterval(pingInterval);
      ws?.close();
    };
  }, []);

  const handleTogglePause = () => {
    if (paused) {
      setStreamItems((prev) => {
        const seen = new Set<string>();
        const combined = [...bufferedItems, ...prev].filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
        return combined.slice(0, 200);
      });
      setBufferedItems([]);
      setPaused(false);
    } else {
      setPaused(true);
    }
  };

  const filteredItems = useMemo(() => {
    return streamItems.filter((item) => {
      if (platformFilter && item.platform !== platformFilter) return false;
      if (typeFilter && item.eventType !== typeFilter) return false;
      return true;
    });
  }, [streamItems, platformFilter, typeFilter]);

  const liveStats = useMemo(() => {
    let totalTok = 0;
    let exactCount = 0;
    for (const i of filteredItems) {
      totalTok += i.totalTokens ?? 0;
      if (i.tokenAccuracy === 'EXACT') exactCount += 1;
    }
    return { totalTok, exactCount };
  }, [filteredItems]);

  return (
    <div className="space-y-6">
      {/* Oscilloscope Header */}
      <section className="rounded-2xl border border-emerald-500/25 bg-[#111318] p-5 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3.5">
            <div className="relative flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Radio className="h-5 w-5" />
              {wsState === 'connected' && !paused && (
                <span className="absolute -right-1 -top-1 flex h-3 w-3">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-400" />
                </span>
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                  {tx('Live Telemetry Oscilloscope', 'Canlı Telemetri Osiloskobu')}
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                    wsState === 'connected'
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {wsState === 'connected' ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3" />
                  )}
                  {wsState === 'connected'
                    ? paused
                      ? tx('PAUSED', 'DURAKLATILDI')
                      : tx('LIVE WS CONNECTED', 'CANLI WS BAĞLI')
                    : tx('RECONNECTING...', 'YENİDEN BAĞLANIYOR...')}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {locale === 'en' ? (
                  <>
                    Antigravity turns, Codex CLI sessions, Git commits, and local agent signals stream live over <code className="text-emerald-300">/ws/live</code>.
                  </>
                ) : (
                  <>
                    Antigravity adımları, Codex CLI oturumları, Git commitleri ve yerel ajan sinyalleri <code className="text-emerald-300">/ws/live</code> üzerinden anlık akar.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleTogglePause}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                paused
                  ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200'
                  : 'border-white/[0.1] bg-[#171a21] text-zinc-200 hover:border-amber-500/35'
              }`}
            >
              {paused ? (
                <>
                  <Play className="h-3.5 w-3.5" />
                  {tx('Resume', 'Devam Et')} {bufferedItems.length > 0 ? `(+${bufferedItems.length})` : ''}
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  {tx('Pause Stream', 'Akışı Duraklat')}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setIngestDrawerOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
            >
              <Send className="h-3.5 w-3.5" />
              {tx('Send Live Test Event / Ingest Guide', 'Canlı Test Olayı Gönder / Ingest API Rehberi')}
            </button>
          </div>
        </div>

        {/* Oscilloscope Metrics + Filter Strip */}
        <div className="grid grid-cols-1 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-white/[0.06] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[10px] text-zinc-400">
              {tx('Events in Stream', 'Akıştaki Olaylar')}
            </span>
            <div className="font-mono text-base font-bold tabular-nums whitespace-nowrap text-white">
              {filteredItems.length} {tx('events', 'olay')}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[10px] text-zinc-400">
              {tx('Stream Token Volume', 'Akış Token Hacmi')}
            </span>
            <div className="font-mono text-base font-bold tabular-nums whitespace-nowrap text-emerald-300">
              {formatCompactNumber(liveStats.totalTok)}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#171a21] px-3.5 py-2.5">
            <span className="text-[10px] text-zinc-400">
              {tx('Last Signal Time', 'Son Sinyal Saati')}
            </span>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums whitespace-nowrap text-zinc-200">
              {lastHeartbeat ? formatTimeOnlyTR(lastHeartbeat, locale) : '—'}
              <span className="ml-1.5 text-[11px] font-normal text-zinc-400">({connectedClients})</span>
            </div>
          </div>

          <div>
            <select
              aria-label={tx('Filter by platform', 'Platforma göre filtrele')}
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="h-full w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
            >
              <option value="">{tx('All Platforms', 'Tüm Platformlar')}</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {getPlatformLabel(p, locale)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              aria-label={tx('Filter by event type', 'Olay türüne göre filtrele')}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-full w-full rounded-xl border border-white/[0.08] bg-[#1e222b] px-3 py-2 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
            >
              <option value="">{tx('All Event Types', 'Tüm Olay Türleri')}</option>
              <option value="turn">{tx('Model Turn (turn)', 'Model Turu (turn)')}</option>
              <option value="task_status">{tx('Task Status (task_status)', 'Görev Durumu (task_status)')}</option>
              <option value="commit">Git Commit (commit)</option>
              <option value="handoff">{tx('Agent Handoff (handoff)', 'Ajan Devri (handoff)')}</option>
              <option value="deploy">Deploy (deploy)</option>
              <option value="heartbeat">{tx('Service Heartbeat (heartbeat)', 'Servis Nabzı (heartbeat)')}</option>
            </select>
          </div>
        </div>
      </section>

      {/* Live Stream Tape */}
      {recentQuery.isLoading && streamItems.length === 0 ? (
        <InstrumentSkeleton lines={6} heightClass="h-96" />
      ) : recentQuery.isError && streamItems.length === 0 ? (
        <ErrorStatePanel
          title={tx('Live Telemetry Stream Unavailable', 'Canlı Telemetri Akışı Alınamadı')}
          error={recentQuery.error}
          onRetry={() => void recentQuery.refetch()}
        />
      ) : filteredItems.length === 0 ? (
        <EmptyStatePanel
          title={tx('No Matching Live Events', 'Akışta Eşleşen Canlı Olay Yok')}
          description={tx(
            'Clear your filters or push an instant test event from the Ingest API drawer.',
            'Filtreleri temizleyebilir veya sağ üstteki Ingest çekmecesinden anlık bir test telemetri olayı gönderebilirsiniz.',
          )}
          actionLabel={tx('Send Live Test Event', 'Canlı Test Olayı Gönder')}
          onAction={() => setIngestDrawerOpen(true)}
        />
      ) : (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111318] overflow-hidden">
          <div className="divide-y divide-white/[0.06]">
            {filteredItems.map((item) => {
              const typeMeta = getEventTypeMeta(item.eventType, locale);
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-[#171a21] lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <span className="mt-0.5 font-mono text-xs text-zinc-500 tabular-nums whitespace-nowrap">
                      {formatTimeOnlyTR(item.occurredAt, locale)}
                    </span>

                    <span
                      className={`mt-0.5 shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap ${typeMeta.colorClass}`}
                    >
                      {typeMeta.label}
                    </span>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">
                          {item.title}
                        </span>
                        <AccuracyBadge accuracy={item.tokenAccuracy} />
                        <BillingBadge mode={item.billingMode} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400">
                        <span>{getPlatformLabel(item.platform, locale)}</span>
                        {item.projectName && (
                          <span className="text-sky-300">· {item.projectName}</span>
                        )}
                        {item.agentName && (
                          <span className="text-cyan-300">· {item.agentName}</span>
                        )}
                        {item.model && (
                          <span className="font-mono text-zinc-300">· {item.model}</span>
                        )}
                        {item.subtitle && (
                          <span className="text-zinc-500 line-clamp-1">
                            — {item.subtitle}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right Telemetry Readout */}
                  <div className="flex flex-wrap items-center gap-4 pl-16 lg:pl-0 shrink-0 font-mono text-xs tabular-nums whitespace-nowrap">
                    {item.totalTokens !== null ? (
                      <div className="rounded-lg border border-white/[0.08] bg-[#171a21] px-2.5 py-1">
                        <span className="text-zinc-400">{tx('Tokens: ', 'Token: ')}</span>
                        <span className="font-bold text-emerald-300">
                          {formatCompactNumber(item.totalTokens)}
                        </span>
                      </div>
                    ) : (
                      <span className="text-zinc-500">{tx('EVENT SIGNAL', 'OLAY SİNYALİ')}</span>
                    )}

                    <div className="text-zinc-400">
                      {formatDurationMs(item.durationMs, locale)}
                    </div>

                    <div className="min-w-[82px] text-right">
                      {item.billingMode === 'API_BILLED' ? (
                        <span className="text-amber-300">
                          {formatUsd(item.realApiCostUsd)}
                        </span>
                      ) : (
                        <span className="text-sky-300">
                          {formatUsd(item.shadowApiValueUsd)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Ingest Test & API Guide Drawer */}
      <IngestGuideDrawer
        open={ingestDrawerOpen}
        onClose={() => setIngestDrawerOpen(false)}
      />
    </div>
  );
}

function IngestGuideDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { locale, tx } = useI18n();
  const [taskTitle, setTaskTitle] = useState('Autonomous Telemetry Signal Test');
  const [projectSlug, setProjectSlug] = useState('nexus-ai');
  const [agentName, setAgentName] = useState('Lead Orchestrator');
  const [model, setModel] = useState('claude-sonnet-4-6');
  const [uncachedInput, setUncachedInput] = useState('1420');
  const [cachedInput, setCachedInput] = useState('8600');
  const [outputTokens, setOutputTokens] = useState('640');
  const [reasoningTokens, setReasoningTokens] = useState('320');
  const [copied, setCopied] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  const ingestMutation = useMutation({
    mutationFn: (payload: unknown) =>
      apiRequest<{ eventId?: string }>(API_ENDPOINTS.ingest, {
        method: 'POST',
        body: payload,
      }),
    onSuccess: () => {
      setResultMsg(
        tx(
          'Live event ingested! Watch it appear immediately in the oscilloscope feed behind this drawer.',
          'Canlı olay başarıyla işlendi! Arka plandaki osiloskop şeridinde anlık olarak belirdiğini görebilirsiniz.',
        ),
      );
    },
    onError: (err) => {
      setResultMsg(
        err instanceof Error ? err.message : tx('Failed to send event.', 'Olay gönderilemedi.'),
      );
    },
  });

  const handleSendTest = (e: React.FormEvent) => {
    e.preventDefault();
    setResultMsg(null);
    const nowId = `live-test-${Date.now()}`;
    const parsed = IngestEventSchema.safeParse({
      externalId: nowId,
      platform: 'local_ingest',
      eventType: 'turn',
      sessionId: `session-${new Date().toISOString().slice(0, 10)}`,
      taskTitle: taskTitle.trim() || tx('Live Test Task', 'Canlı Test Görevi'),
      taskStatus: 'completed',
      agentId: 'nexus-test-agent',
      agentName: agentName.trim() || 'Test Agent',
      agentClass: 'OBSERVABLE_AGENT',
      agentStatus: 'Running',
      projectSlug: projectSlug.trim() || undefined,
      model: model.trim() || 'local-event',
      billingMode: 'SUBSCRIPTION_QUOTA',
      tokenAccuracy: 'EXACT',
      uncachedInputTokens: Number(uncachedInput) || 0,
      cachedInputTokens: Number(cachedInput) || 0,
      cacheWriteTokens: 0,
      outputTokens: Number(outputTokens) || 0,
      reasoningTokens: Number(reasoningTokens) || 0,
      durationMs: 1850,
      summary: tx(
        '5D telemetry turn dispatched from the Live Ingest API drawer.',
        'Canlı Ingest API çekmecesinden tetiklenen 5D telemetri adımı.',
      ),
      toolCalls: [{ name: 'verify_telemetry_bus', durationMs: 120, status: 'ok' }],
    });

    if (!parsed.success) {
      setResultMsg(parsed.error.issues[0]?.message ?? tx('Invalid payload field', 'Geçersiz veri alanı'));
      return;
    }

    ingestMutation.mutate(parsed.data);
  };

  const snippetTitle = locale === 'tr' ? 'Gece Otomasyonu' : 'Nightly Automation';
  const psSnippet = `curl -X POST "http://127.0.0.1:4700/api/v1/ingest" \\
  -H "${NEXUS_CSRF_HEADER}: ${NEXUS_CSRF_VALUE}" \\
  -H "Content-Type: application/json" \\
  -d '{"externalId":"job-001","platform":"local_ingest","eventType":"turn","sessionId":"bot-run-1","taskTitle":"${snippetTitle}","projectSlug":"my-workspace","model":"gpt-4.1-mini","billingMode":"API_BILLED","tokenAccuracy":"EXACT","uncachedInputTokens":1200,"cachedInputTokens":4500,"outputTokens":380}'`;

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(psSnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission restrictions
    }
  };

  return (
    <SlideDrawer
      open={open}
      onClose={onClose}
      title={tx('Send Live Test Event & Local Ingest API Guide', 'Canlı Test Olayı Gönder & Yerel Ingest API Rehberi')}
      subtitle={tx(
        'Stream live telemetry from your own bots, Python/Node scripts, or local automations into NEXUS.',
        'Kendi botlarınızdan, Python/Node betiklerinizden veya otomasyonlarınızdan NEXUS\'a canlı telemetri akıtın.',
      )}
      widthClass="max-w-xl"
    >
      <div className="space-y-6">
        <form
          onSubmit={handleSendTest}
          className="space-y-4 rounded-2xl border border-emerald-500/25 bg-[#171a21] p-4"
        >
          <h3 className="text-sm font-semibold text-white">
            {tx('One-Click Live Telemetry Signal', 'Tek Tıkla Canlı Telemetri Sinyali Gönder')}
          </h3>

          {resultMsg && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              {resultMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {tx('Task Title', 'Görev Başlığı')}
              </label>
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {tx('Project Slug', 'Proje Slug')}
              </label>
              <input
                type="text"
                value={projectSlug}
                onChange={(e) => setProjectSlug(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {tx('Agent Name', 'Ajan Adı')}
              </label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {tx('Model Name', 'Model Adı')}
              </label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Uncached
              </label>
              <input
                type="number"
                min={0}
                value={uncachedInput}
                onChange={(e) => setUncachedInput(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Cached
              </label>
              <input
                type="number"
                min={0}
                value={cachedInput}
                onChange={(e) => setCachedInput(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Output
              </label>
              <input
                type="number"
                min={0}
                value={outputTokens}
                onChange={(e) => setOutputTokens(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                Reasoning
              </label>
              <input
                type="number"
                min={0}
                value={reasoningTokens}
                onChange={(e) => setReasoningTokens(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={ingestMutation.isPending}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {ingestMutation.isPending
              ? tx('Sending...', 'Gönderiliyor...')
              : tx('Push Live via POST /api/v1/ingest', 'POST /api/v1/ingest ile Canlı Gönder')}
          </button>
        </form>

        {/* CLI Integration Guide */}
        <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#171a21] p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
              <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              {tx('cURL / Local Automation Integration', 'cURL / Yerel Otomasyon Entegrasyonu')}
            </span>
            <button
              type="button"
              onClick={() => void copySnippet()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#1e222b] px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  {tx('Copied', 'Kopyalandı')}
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  {tx('Copy', 'Kopyala')}
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#09090b] p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
            {psSnippet}
          </pre>
        </div>
      </div>
    </SlideDrawer>
  );
}
