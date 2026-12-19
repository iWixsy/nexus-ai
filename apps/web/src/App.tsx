import React from 'react';
import { AppShell } from './components/layout/AppShell';
import { useI18n } from './lib/i18n';
import { Link, useRouter } from './lib/router';
import { OverviewPage } from './pages/OverviewPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { CalendarPage } from './pages/CalendarPage';
import { AgentsPage } from './pages/AgentsPage';
import { LivePage } from './pages/LivePage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { TasksPage } from './pages/TasksPage';
import { CostsPage } from './pages/CostsPage';
import { InsightsPage } from './pages/InsightsPage';
import { SystemPage } from './pages/SystemPage';
import { ConnectorSettingsPage } from './pages/ConnectorSettingsPage';

function NotFoundView({ pathname }: { pathname: string }) {
  const { tx } = useI18n();
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-white/[0.08] bg-[#111318] p-8 text-center">
      <p className="font-mono text-xs text-amber-400">
        {tx('HTTP 404 · ROUTE NOT FOUND', 'HTTP 404 · ROTA BULUNAMADI')}
      </p>
      <h1 className="mt-2 text-xl font-bold tracking-tight text-white">
        {tx('This flight deck module does not exist', 'Bu uçuş güvertesi modülü mevcut değil')}
      </h1>
      <p className="mt-2 font-mono text-xs text-zinc-400">{pathname}</p>
      <Link
        to="/"
        className="mt-5 inline-flex items-center rounded-xl border border-amber-500/35 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
      >
        {tx('Return to Command Deck', 'Komuta Güvertesine Dön')}
      </Link>
    </div>
  );
}

export function App() {
  const { location } = useRouter();
  const { pathname } = location;

  let content: React.ReactNode;

  if (pathname === '/') {
    content = <OverviewPage />;
  } else if (pathname === '/analytics') {
    content = <AnalyticsPage />;
  } else if (pathname === '/calendar') {
    content = <CalendarPage />;
  } else if (pathname === '/agents') {
    content = <AgentsPage />;
  } else if (pathname === '/live') {
    content = <LivePage />;
  } else if (pathname === '/projects') {
    content = <ProjectsPage />;
  } else if (pathname.startsWith('/projects/')) {
    const slug = decodeURIComponent(pathname.slice('/projects/'.length));
    content = <ProjectDetailPage slug={slug} />;
  } else if (pathname === '/tasks') {
    content = <TasksPage />;
  } else if (pathname === '/costs') {
    content = <CostsPage />;
  } else if (pathname === '/insights') {
    content = <InsightsPage />;
  } else if (pathname === '/system') {
    content = <SystemPage />;
  } else if (pathname.startsWith('/system/connectors/')) {
    const connectorId = decodeURIComponent(pathname.slice('/system/connectors/'.length));
    content = <ConnectorSettingsPage connectorId={connectorId} />;
  } else {
    content = <NotFoundView pathname={pathname} />;
  }

  return <AppShell>{content}</AppShell>;
}
