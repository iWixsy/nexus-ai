import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  ManagedAgentCreateSchema,
  formatCompactNumber,
  formatPercent,
  type AgentSummaryItem,
  type AgentsModuleResponse,
} from '@nexus/shared';
import type { EChartsOption } from 'echarts';
import {
  Network,
  Lock,
  Play,
  Square,
  RotateCw,
  Plus,
  Trash2,
  AlertTriangle,
  ExternalLink,
  Terminal,
  ArrowRight,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { queryKeys } from '../lib/queryKeys';
import { escapeHtml, formatRelativeTimeTR, getPlatformLabel } from '../lib/format';
import {
  EmptyStatePanel,
  ErrorStatePanel,
  InstrumentSkeleton,
} from '../components/ui/AsyncState';
import { AgentStatusBadge } from '../components/ui/Badges';
import { Modal } from '../components/ui/Modal';
import { EChartBox } from '../components/charts/EChartBox';

export function AgentsPage() {
  const { locale, tx } = useI18n();
  const queryClient = useQueryClient();
  const [graphLayout, setGraphLayout] = useState<'force' | 'circular'>('force');
  const [createOpen, setCreateOpen] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const agentsQuery = useQuery({
    queryKey: queryKeys.agents,
    queryFn: () => apiRequest<AgentsModuleResponse>(API_ENDPOINTS.agents),
    refetchInterval: 15_000,
  });

  const actionMutation = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: 'start' | 'stop' | 'restart';
    }) =>
      apiRequest<{ message?: string; status?: string }>(
        `${API_ENDPOINTS.agentAction}/${encodeURIComponent(id)}/action`,
        { method: 'POST', body: { action } },
      ),
    onSuccess: (res, vars) => {
      setActionFeedback(
        res?.message ??
          tx(
            `Dispatched "${vars.action}" command for agent ${vars.id}.`,
            `${vars.id} ajanı için "${vars.action}" komutu iletildi.`,
          ),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    },
    onError: (err) => {
      setActionFeedback(
        err instanceof Error
          ? err.message
          : tx('Agent lifecycle command failed.', 'Ajan komutu başarısız oldu.'),
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ deleted?: boolean }>(
        `${API_ENDPOINTS.agentAction}/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
    },
  });

  const data = agentsQuery.data;

  const observableAgents = useMemo(
    () =>
      (data?.agents ?? []).filter((a) => a.agentClass === 'OBSERVABLE_AGENT'),
    [data?.agents],
  );

  const managedAgents = useMemo(
    () =>
      (data?.agents ?? []).filter(
        (a) => a.agentClass === 'MANAGED_SERVICE_AGENT',
      ),
    [data?.agents],
  );

  const topologyOption = useMemo<EChartsOption>(() => {
    const agents = data?.agents ?? [];
    const edges = data?.handoffEdges ?? [];
    const obsLabel = tx('Observable IDE Agent', 'Gözlemlenebilir IDE Ajanı');
    const managedLabel = tx('Managed Service Agent', 'Yönetilen Servis Ajanı');
    const handoffCountLabel = tx('Handoff Count', 'Devir Sayısı');
    const totalTokensLabel = tx('Total Tokens', 'Toplam Token');
    const lastRoleLabel = tx('Last Role', 'Son Rol');

    const nodeMap = new Map<
      string,
      { id: string; name: string; tokens: number; agentClass: string; status: string }
    >();

    for (const a of agents) {
      nodeMap.set(a.id, {
        id: a.id,
        name: a.name,
        tokens: a.totalTokens,
        agentClass: a.agentClass,
        status: a.status,
      });
    }

    for (const e of edges) {
      if (!nodeMap.has(e.parentAgentId)) {
        nodeMap.set(e.parentAgentId, {
          id: e.parentAgentId,
          name: e.parentAgentName,
          tokens: e.totalTokens,
          agentClass: 'OBSERVABLE_AGENT',
          status: 'Completed',
        });
      }
      if (!nodeMap.has(e.childAgentId)) {
        nodeMap.set(e.childAgentId, {
          id: e.childAgentId,
          name: e.childAgentName,
          tokens: e.totalTokens,
          agentClass: 'OBSERVABLE_AGENT',
          status: 'Completed',
        });
      }
    }

    const nodes = Array.from(nodeMap.values()).map((n) => {
      const size = Math.min(38, Math.max(18, 16 + Math.log10(Math.max(10, n.tokens)) * 3.4));
      const isManaged = n.agentClass === 'MANAGED_SERVICE_AGENT';
      return {
        id: n.id,
        name: n.name,
        symbolSize: size,
        value: n.tokens,
        category: isManaged ? 1 : 0,
        itemStyle: {
          color: isManaged ? '#f97316' : '#06b6d4',
          borderColor: 'rgba(255,255,255,0.28)',
          borderWidth: 1.5,
        },
        label: {
          show: true,
          position: 'bottom' as const,
          color: '#e4e4e7',
          fontSize: 11,
          fontFamily: '"Plus Jakarta Sans", sans-serif',
        },
      };
    });

    const links = edges.map((e) => ({
      source: e.parentAgentId,
      target: e.childAgentId,
      value: e.handoffCount,
      lineStyle: {
        width: Math.min(6, Math.max(1.5, 1 + e.handoffCount * 0.7)),
        color: '#38bdf8',
        curveness: 0.18,
        opacity: 0.8,
      },
      tooltip: {
        formatter: () =>
          [
            `<div style="font-weight:600;margin-bottom:4px;">${escapeHtml(e.parentAgentName)} → ${escapeHtml(e.childAgentName)}</div>`,
            `<div style="font-family:IBM Plex Mono,monospace;font-size:11px;">${escapeHtml(handoffCountLabel)}: <strong>${escapeHtml(e.handoffCount)}</strong></div>`,
            `<div style="font-family:IBM Plex Mono,monospace;font-size:11px;">${escapeHtml(totalTokensLabel)}: <strong>${escapeHtml(formatCompactNumber(e.totalTokens))}</strong></div>`,
            `<div style="font-size:11px;color:#a1a1aa;">${escapeHtml(lastRoleLabel)}: ${escapeHtml(e.lastRole)} (${escapeHtml(e.lastModel)})</div>`,
          ].join(''),
      },
    }));

    return {
      tooltip: {
        backgroundColor: '#111318',
        borderColor: 'rgba(255,255,255,0.14)',
        textStyle: { color: '#f4f4f6', fontSize: 12 },
      },
      legend: {
        top: 4,
        left: 8,
        data: [obsLabel, managedLabel],
        textStyle: { color: '#a1a1aa', fontSize: 11 },
      },
      series: [
        {
          type: 'graph',
          layout: graphLayout,
          top: 44,
          bottom: 32,
          left: 36,
          right: 36,
          roam: true,
          draggable: true,
          categories: [
            { name: obsLabel, itemStyle: { color: '#06b6d4' } },
            { name: managedLabel, itemStyle: { color: '#f97316' } },
          ],
          edgeSymbol: ['circle', 'arrow'],
          edgeSymbolSize: [3, 7],
          force: {
            repulsion: 290,
            edgeLength: [80, 140],
            gravity: 0.14,
          },
          circular: {
            rotateLabel: false,
          },
          data: nodes,
          links,
          emphasis: {
            focus: 'adjacency',
            lineStyle: { width: 4, opacity: 1 },
          },
        },
      ],
    };
  }, [data?.agents, data?.handoffEdges, graphLayout, locale, tx]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/10 text-cyan-400">
            <Network className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {tx('Agent Fleet Hangar & Topology Radar', 'Ajan Filo Hangarı & İlişki Topolojisi')}
              </h1>
              <span className="rounded border border-cyan-500/30 bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                TOPOLOGY RADAR
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {tx(
                'Parent-to-child agent handoffs, read-only observable IDE agents, and managed local service workers.',
                'Üst-alt ajan görev devirleri (parent → child handoff), salt gözlemlenebilir IDE ajanları ve yönetilen yerel servisler.',
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-orange-500/40 bg-orange-500/15 px-4 py-2 text-xs font-semibold text-orange-200 transition-colors hover:bg-orange-500/25"
        >
          <Plus className="h-4 w-4" />
          {tx('Add Service Agent', 'Yeni Servis Ajanı Ekle')}
        </button>
      </section>

      {actionFeedback && (
        <div className="flex items-center justify-between rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          <span>{actionFeedback}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="font-mono text-[11px] underline"
          >
            {tx('Dismiss', 'Kapat')}
          </button>
        </div>
      )}

      {agentsQuery.isLoading ? (
        <InstrumentSkeleton lines={6} heightClass="h-80" />
      ) : agentsQuery.isError ? (
        <ErrorStatePanel
          title={tx('Failed to Load Agent Hangar', 'Ajan Hangarı Verileri Alınamadı')}
          error={agentsQuery.error}
          onRetry={() => void agentsQuery.refetch()}
        />
      ) : !data ? (
        <EmptyStatePanel
          title={tx('No Agents Registered', 'Kayıtlı Ajan Bulunamadı')}
          description={tx(
            'No observable IDE agents or managed service agents have been discovered yet.',
            'Henüz hiçbir gözlemlenebilir IDE ajanı veya yönetilen servis ajanı kaydedilmemiş.',
          )}
        />
      ) : (
        <>
          {/* Agent Relationship Map (ECharts Graph + Handoff Ledger) */}
          <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="xl:col-span-8 rounded-2xl border border-white/[0.08] bg-[#111318] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {tx('Agent Relationship Map (Handoff Topology)', 'Agent Relationship Map (Görev Devir Topolojisi)')}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {locale === 'en' ? (
                      <>
                        Directed arrows show <code className="text-cyan-300">parentAgent → childAgent</code> delegations; node size reflects token volume.
                      </>
                    ) : (
                      <>
                        Yönlü oklar <code className="text-cyan-300">parentAgent → childAgent</code> çağrılarını, düğüm boyutu ise token ağırlığını temsil eder.
                      </>
                    )}
                  </p>
                </div>

                <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#09090b] p-1">
                  <button
                    type="button"
                    onClick={() => setGraphLayout('force')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                      graphLayout === 'force'
                        ? 'bg-cyan-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tx('Force Physics', 'Force Fizik')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGraphLayout('circular')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                      graphLayout === 'circular'
                        ? 'bg-cyan-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tx('Circular Radar', 'Dairesel Radar')}
                  </button>
                </div>
              </div>

              {data.agents.length === 0 && data.handoffEdges.length === 0 ? (
                <EmptyStatePanel
                  title={tx('Topology Graph Empty', 'Topoloji Grafiği Boş')}
                  description={tx(
                    'Relationship paths appear automatically once agents delegate subtasks.',
                    'Ajanlar arası alt görev devri (handoff) gerçekleştiğinde ilişki haritası burada çizilir.',
                  )}
                />
              ) : (
                <EChartBox
                  option={topologyOption}
                  height={350}
                  ariaLabel={tx(
                    'Directed agent relationship and handoff topology graph',
                    'Ajanlar arası yönlü ilişki ve görev devir topoloji haritası',
                  )}
                />
              )}
            </div>

            <div className="xl:col-span-4 rounded-2xl border border-white/[0.08] bg-[#111318] p-5 flex flex-col">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">
                  {tx('Handoff Records', 'Görev Devir Kayıtları')} ({data.handoffEdges.length})
                </h2>
                <span className="font-mono text-[11px] text-cyan-300">
                  HANDOFF LEDGER
                </span>
              </div>

              {data.handoffEdges.length === 0 ? (
                <EmptyStatePanel
                  title={tx('No Handoffs Yet', 'Henüz Görev Devri Yok')}
                  description={tx(
                    'Subagent delegations from Lead Orchestrator will be logged here.',
                    'Lead Orchestrator alt ajanlara iş devrettiğinde burada listelenir.',
                  )}
                />
              ) : (
                <div className="space-y-2.5 overflow-y-auto max-h-[340px] pr-1">
                  {data.handoffEdges.map((edge) => (
                    <div
                      key={edge.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171a21] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-white min-w-0">
                          <span className="truncate text-cyan-300">
                            {edge.parentAgentName}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                          <span className="truncate text-amber-200">
                            {edge.childAgentName}
                          </span>
                        </div>
                        <span className="rounded border border-cyan-500/30 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 whitespace-nowrap">
                          {edge.handoffCount}x {tx('handoffs', 'devir')}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                        <span className="truncate">{edge.lastRole}</span>
                        <span className="font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                          {formatCompactNumber(edge.totalTokens)} tok
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-zinc-500">
                        <span>{edge.lastModel}</span>
                        <span>{formatRelativeTimeTR(edge.lastHandoffAt, locale)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* SECTION 1: OBSERVABLE IDE AGENTS (Read-Only, taskkill Protected) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
                <h2 className="text-base font-semibold text-white">
                  {tx('1. Observable IDE & Orchestration Agents', '1. Gözlemlenebilir IDE & Orkestrasyon Ajanları')} ({observableAgents.length})
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-300">
                <Lock className="h-3 w-3" />
                {tx(
                  'Read-Only Telemetry — Process Kill Locked on External IDEs',
                  'Salt Gözlem Modu — Harici IDE Süreçlerinde taskkill Kilitli',
                )}
              </span>
            </div>

            {observableAgents.length === 0 ? (
              <EmptyStatePanel
                title={tx('No Observable IDE Agents', 'Gözlemlenebilir IDE Ajanı Yok')}
                description={tx(
                  'Agent cards are created automatically when Antigravity or Codex sessions are detected.',
                  'Antigravity veya Codex oturumları algılandığında ajan kartları otomatik oluşturulur.',
                )}
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {observableAgents.map((agent) => (
                  <ObservableAgentCard key={agent.id} agent={agent} />
                ))}
              </div>
            )}
          </section>

          {/* SECTION 2: MANAGED LOCAL SERVICE AGENTS (Safe Start/Stop/Restart) */}
          <section className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-orange-400" />
                <h2 className="text-base font-semibold text-white">
                  {tx('2. Managed Local Service Agents', '2. Yönetilen Yerel Servis Ajanları')} ({managedAgents.length})
                </h2>
              </div>
              <span className="font-mono text-xs text-zinc-400">
                {tx(
                  'Local automations safely started and stopped by NEXUS with process isolation',
                  'NEXUS tarafından güvenli süreç izolasyonuyla başlatılıp durdurulabilen yerel otomasyonlar',
                )}
              </span>
            </div>

            {managedAgents.length === 0 ? (
              <EmptyStatePanel
                title={tx('No Managed Local Service Agents Configured', 'Yönetilen Yerel Servis Ajanı Tanımlanmamış')}
                description={tx(
                  'Register your own background AI workers or local bots with safe Start/Stop/Restart lifecycle controls.',
                  'Kendi arka plan AI işçilerinizi veya yerel botlarınızı güvenli Start/Stop/Restart kontrolüyle ekleyin.',
                )}
                actionLabel={tx('Add Service Agent', 'Yeni Servis Ajanı Ekle')}
                onAction={() => setCreateOpen(true)}
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {managedAgents.map((agent) => (
                  <div
                    key={agent.id}
                    className="rounded-2xl border border-orange-500/20 bg-[#111318] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold text-white">
                              {agent.name}
                            </h3>
                            <span className="rounded border border-orange-500/30 bg-orange-500/15 px-1.5 py-0.5 font-mono text-[10px] text-orange-300">
                              {agent.managedPid ? `PID ${agent.managedPid}` : tx('STOPPED', 'DURDURULDU')}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-400">
                            {agent.roleTitle} · <span className="font-mono">{agent.defaultModel}</span>
                          </p>
                        </div>
                        <AgentStatusBadge status={agent.status} />
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.06] bg-[#171a21] p-3 font-mono text-xs tabular-nums whitespace-nowrap">
                        <div>
                          <span className="block font-sans text-[10px] text-zinc-400">
                            {tx('Total Tokens', 'Toplam Token')}
                          </span>
                          <span className="font-semibold text-white">
                            {formatCompactNumber(agent.totalTokens)}
                          </span>
                        </div>
                        <div>
                          <span className="block font-sans text-[10px] text-zinc-400">
                            {tx('Success Rate', 'Başarı Oranı')}
                          </span>
                          <span className="font-semibold text-emerald-300">
                            {formatPercent(agent.successRate)}
                          </span>
                        </div>
                        <div>
                          <span className="block font-sans text-[10px] text-zinc-400">
                            {tx('Last Active', 'Son Aktif')}
                          </span>
                          <span className="text-zinc-300">
                            {formatRelativeTimeTR(agent.lastActiveAt, locale)}
                          </span>
                        </div>
                      </div>

                      {agent.workingDirectory && (
                        <div className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#09090b] px-3 py-1.5 font-mono text-[11px] text-zinc-400">
                          <Terminal className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                          <span className="truncate">{agent.workingDirectory}</span>
                        </div>
                      )}

                      {agent.healthcheckUrl && (
                        <div className="flex items-center gap-1.5 text-xs text-sky-300 font-mono">
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span className="truncate">{agent.healthcheckUrl}</span>
                        </div>
                      )}

                      {agent.recentErrors.length > 0 && (
                        <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                            {tx('Last Error:', 'Son Hata:')}
                          </div>
                          <p className="mt-1 line-clamp-2 font-mono text-[11px]">
                            {agent.recentErrors[0]?.message}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Safe Lifecycle Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={actionMutation.isPending}
                          onClick={() =>
                            actionMutation.mutate({ id: agent.id, action: 'start' })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Start
                        </button>
                        <button
                          type="button"
                          disabled={actionMutation.isPending}
                          onClick={() =>
                            actionMutation.mutate({ id: agent.id, action: 'stop' })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                        >
                          <Square className="h-3.5 w-3.5" />
                          Stop
                        </button>
                        <button
                          type="button"
                          disabled={actionMutation.isPending}
                          onClick={() =>
                            actionMutation.mutate({
                              id: agent.id,
                              action: 'restart',
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          Restart
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              tx(
                                `Remove service agent "${agent.name}" from the registry?`,
                                `"${agent.name}" servis ajanını kayıt defterinden kaldırmak istediğinize emin misiniz?`,
                              ),
                            )
                          ) {
                            deleteMutation.mutate(agent.id);
                          }
                        }}
                        aria-label={tx(`Delete agent ${agent.name}`, `${agent.name} ajanını sil`)}
                        className="rounded-lg border border-white/[0.08] bg-[#171a21] p-1.5 text-zinc-400 hover:border-rose-500/40 hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* Create Managed Service Agent Modal */}
      <CreateManagedAgentModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
      />
    </div>
  );
}

function ObservableAgentCard({ agent }: { agent: AgentSummaryItem }) {
  const { locale, tx } = useI18n();
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#111318] p-4 flex flex-col justify-between gap-3">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">
              {agent.name}
            </h3>
            <p className="text-xs text-zinc-400 truncate">
              {agent.roleTitle} · {getPlatformLabel(agent.platform, locale)}
            </p>
          </div>
          <AgentStatusBadge status={agent.status} />
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.06] bg-[#171a21] p-2.5 font-mono text-xs tabular-nums whitespace-nowrap">
          <div>
            <span className="block font-sans text-[10px] text-zinc-400">
              {tx('Tokens', 'Token')}
            </span>
            <span className="font-semibold text-cyan-300">
              {formatCompactNumber(agent.totalTokens)}
            </span>
          </div>
          <div>
            <span className="block font-sans text-[10px] text-zinc-400">
              {tx('Tasks / Pass', 'Görev / Başarı')}
            </span>
            <span className="font-semibold text-white">
              {agent.taskCount} ({formatPercent(agent.successRate, 0)})
            </span>
          </div>
          <div>
            <span className="block font-sans text-[10px] text-zinc-400">
              {tx('Last Active', 'Son Aktif')}
            </span>
            <span className="text-zinc-300">
              {formatRelativeTimeTR(agent.lastActiveAt, locale)}
            </span>
          </div>
        </div>

        {agent.currentTaskTitle && (
          <div className="rounded-lg border border-white/[0.06] bg-[#171a21] px-3 py-2 text-xs">
            <span className="text-zinc-400">{tx('Latest Task: ', 'Son Görev: ')}</span>
            <span className="text-zinc-200 line-clamp-1">
              {agent.currentTaskTitle}
            </span>
          </div>
        )}

        {agent.recentErrors.length > 0 && (
          <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <span className="font-semibold">
              {tx('Error History', 'Hata Geçmişi')} ({agent.failedCount}):{' '}
            </span>
            <span className="font-mono text-[11px] line-clamp-1">
              {agent.recentErrors[0]?.message}
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11px] text-zinc-400">
        <span className="font-mono truncate">{agent.defaultModel}</span>
        <span className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#171a21] px-2 py-0.5 font-mono text-[10px] text-cyan-300 whitespace-nowrap">
          <Lock className="h-2.5 w-2.5" />
          {tx('Kill-Protected', 'taskkill Korumalı')}
        </span>
      </div>
    </div>
  );
}

function CreateManagedAgentModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { tx } = useI18n();
  const queryClient = useQueryClient();
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [defaultModel, setDefaultModel] = useState('local-automation');
  const [workingDirectory, setWorkingDirectory] = useState('');
  const [startCommand, setStartCommand] = useState('');
  const [healthcheckUrl, setHealthcheckUrl] = useState('');
  const [projectSlug, setProjectSlug] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (payload: unknown) =>
      apiRequest(API_ENDPOINTS.agents, { method: 'POST', body: payload }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents });
      setId('');
      setName('');
      setWorkingDirectory('');
      setStartCommand('');
      setHealthcheckUrl('');
      setProjectSlug('');
      setFormError(null);
      onClose();
    },
    onError: (err) => {
      setFormError(
        err instanceof Error
          ? err.message
          : tx('Could not register service agent.', 'Servis ajanı kaydedilemedi.'),
      );
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsed = ManagedAgentCreateSchema.safeParse({
      id: id.trim(),
      name: name.trim(),
      platform: 'local_service',
      defaultModel: defaultModel.trim() || 'local-automation',
      workingDirectory: workingDirectory.trim(),
      startCommand: startCommand.trim(),
      healthcheckUrl: healthcheckUrl.trim() || undefined,
      projectSlug: projectSlug.trim() || undefined,
    });

    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ??
          tx('Please complete all required fields validly.', 'Lütfen tüm zorunlu alanları geçerli biçimde doldurun.'),
      );
      return;
    }

    createMutation.mutate(parsed.data);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx('Register Managed Local Service Agent', 'Yeni Yönetilen Yerel Servis Ajanı Ekle')}
      subtitle={tx(
        'Define a local subprocess managed and health-checked by NEXUS with safe process isolation.',
        'NEXUS tarafından izole alt süreç olarak başlatılıp sağlık kontrolü yapılacak servis tanımı.',
      )}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
            {formError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              {tx('Agent ID (slug) *', 'Ajan Kimliği (slug) *')}
            </label>
            <input
              type="text"
              required
              value={id}
              onChange={(e) => setId(e.target.value.toLowerCase())}
              placeholder={tx('e.g. local-worker-01', 'örn: local-worker-01')}
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white focus:border-orange-500/50 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              {tx('Display Name *', 'Görünen Ad *')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tx('e.g. Local Automation Worker', 'Örn: Yerel Otomasyon İşçisi')}
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 text-xs text-white focus:border-orange-500/50 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            {tx('Working Directory *', 'Çalışma Dizini (Working Directory) *')}
          </label>
          <input
            type="text"
            required
            value={workingDirectory}
            onChange={(e) => setWorkingDirectory(e.target.value)}
            placeholder="/path/to/my-agent-service"
            className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white focus:border-orange-500/50 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-300">
            {tx('Start Command *', 'Başlatma Komutu (Start Command) *')}
          </label>
          <input
            type="text"
            required
            value={startCommand}
            onChange={(e) => setStartCommand(e.target.value)}
            placeholder="node dist/worker.js"
            className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white focus:border-orange-500/50 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              {tx('Default Model', 'Varsayılan Model')}
            </label>
            <input
              type="text"
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white focus:border-orange-500/50 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              {tx('Project Slug (Optional)', 'Proje Slug (Opsiyonel)')}
            </label>
            <input
              type="text"
              value={projectSlug}
              onChange={(e) => setProjectSlug(e.target.value)}
              placeholder="my-workspace"
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white focus:border-orange-500/50 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Healthcheck URL
            </label>
            <input
              type="url"
              value={healthcheckUrl}
              onChange={(e) => setHealthcheckUrl(e.target.value)}
              placeholder="http://127.0.0.1:4800/health"
              className="w-full rounded-xl border border-white/[0.1] bg-[#1e222b] px-3 py-2 font-mono text-xs text-white focus:border-orange-500/50 focus:outline-none"
            />
          </div>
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
            className="rounded-xl border border-orange-500/40 bg-orange-500/20 px-4 py-2 text-xs font-semibold text-orange-200 hover:bg-orange-500/30 disabled:opacity-50"
          >
            {createMutation.isPending
              ? tx('Saving...', 'Kaydediliyor...')
              : tx('Save Service Agent', 'Servis Ajanını Kaydet')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
