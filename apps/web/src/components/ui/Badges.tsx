import React from 'react';
import {
  THREE_D_ICON_ASSETS,
  type AgentStatus,
  type BillingMode,
  type TaskStatus,
  type TokenAccuracy,
} from '@nexus/shared';
import { useI18n } from '../../lib/i18n';
import {
  getAccuracyMeta,
  getAgentStatusMeta,
  getBillingModeMeta,
  getTaskStatusMeta,
} from '../../lib/format';

export function AccuracyBadge({ accuracy }: { accuracy: TokenAccuracy }) {
  const { locale } = useI18n();
  const meta = getAccuracyMeta(accuracy, locale);
  return (
    <span
      title={meta.description}
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none tracking-tight whitespace-nowrap ${meta.className}`}
    >
      {meta.badge}
    </span>
  );
}

export function BillingBadge({ mode }: { mode: BillingMode }) {
  const { locale } = useI18n();
  const meta = getBillingModeMeta(mode, locale);
  return (
    <span
      title={meta.label}
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium leading-none whitespace-nowrap ${meta.className}`}
    >
      {meta.shortLabel}
    </span>
  );
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const { locale } = useI18n();
  const meta = getTaskStatusMeta(status, locale);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const { locale } = useI18n();
  const meta = getAgentStatusMeta(status, locale);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function Icon3DBadge({
  assetKey,
  sizeClass = 'h-7 w-7',
}: {
  assetKey: keyof typeof THREE_D_ICON_ASSETS;
  sizeClass?: string;
}) {
  const src = THREE_D_ICON_ASSETS[assetKey];
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      onError={(e: React.SyntheticEvent<HTMLImageElement>) => {
        e.currentTarget.style.display = 'none';
      }}
      className={`${sizeClass} shrink-0 object-contain select-none pointer-events-none`}
    />
  );
}
