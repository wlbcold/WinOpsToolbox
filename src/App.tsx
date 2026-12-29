import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/app/AppShell';
import { CommandPalette } from '@/components/CommandPalette';
import { ConfirmModal, ToastContainer } from '@/components/Common';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { DatabasePage } from '@/features/database/DatabasePage';
import { DevToolsPage } from '@/features/devtools/DevToolsPage';
import { DockerPage } from '@/features/docker/DockerPage';
import { NetworkPage } from '@/features/network/NetworkPage';
import { OpsToolsPage } from '@/features/ops/OpsToolsPage';
import { ServerPage } from '@/features/server/ServerPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import {
  PortsPage,
  ProcessesPage,
  ServicesPage,
  SystemMonitorPage,
} from '@/features/system/SystemPages';
import { api, isTauriEnv } from '@/lib/ipc';
import { useAppStore } from '@/store/useAppStore';
import type { AppPathsInfo, NavPage, SystemSnapshot } from '@/lib/types';

const KEEP_ALIVE_PAGES: NavPage[] = ['database', 'server', 'ops-tools', 'devtools', 'network'];

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center p-8 text-center">
          <div className="surface-card max-w-md">
            <h2 className="text-[16px] font-semibold text-red-400">当前模块遇到异常</h2>
            <p className="mt-2 text-[12.5px] font-mono selectable" style={{ color: 'var(--text-secondary)' }}>
              {this.state.message}
            </p>
            <button
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="btn-accent mt-4 px-4 py-1.5 text-[12.5px] cursor-pointer"
            >
              重试渲染
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const { activePage, initTheme } = useAppStore();
  const [visitedPages, setVisitedPages] = useState<Set<NavPage>>(() => new Set([activePage]));
  const [appPaths, setAppPaths] = useState<AppPathsInfo | null>(null);

  useEffect(() => {
    setVisitedPages((prev) => {
      if (prev.has(activePage)) return prev;
      const next = new Set(prev);
      next.add(activePage);
      return next;
    });
  }, [activePage]);
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);
  const [rxHistory, setRxHistory] = useState<number[]>([]);
  const [txHistory, setTxHistory] = useState<number[]>([]);

  useEffect(() => {
    void initTheme();
    if (isTauriEnv()) {
      api
        .getAppPaths()
        .then(setAppPaths)
        .catch(() => {});
    }
  }, [initTheme]);

  const pollSnapshot = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const snap = await api.getSystemSnapshot();
      setSnapshot(snap);
      setCpuHistory((prev) => [...prev.slice(-29), Number(snap.cpuUsage.toFixed(1))]);
      setMemHistory((prev) => [...prev.slice(-29), Number(snap.memUsagePercent.toFixed(1))]);
      setRxHistory((prev) => [...prev.slice(-29), Number((snap.totalRxPerSec / 1024).toFixed(1))]);
      setTxHistory((prev) => [...prev.slice(-29), Number((snap.totalTxPerSec / 1024).toFixed(1))]);
    } catch {
      // ignore transient sampling errors
    }
  }, []);

  useEffect(() => {
    void pollSnapshot();
    const timer = setInterval(() => void pollSnapshot(), 2000);
    return () => clearInterval(timer);
  }, [pollSnapshot]);

  const renderEphemeralPage = () => {
    switch (activePage) {
      case 'dashboard':
        return (
          <DashboardPage
            snapshot={snapshot}
            cpuHistory={cpuHistory}
            memHistory={memHistory}
            rxHistory={rxHistory}
            txHistory={txHistory}
            onRefresh={() => void pollSnapshot()}
          />
        );
      case 'system-monitor':
        return (
          <SystemMonitorPage
            snapshot={snapshot}
            cpuHistory={cpuHistory}
            memHistory={memHistory}
            rxHistory={rxHistory}
            txHistory={txHistory}
            onRefresh={() => void pollSnapshot()}
          />
        );
      case 'system-processes':
        return <ProcessesPage />;
      case 'system-services':
        return <ServicesPage />;
      case 'system-ports':
        return <PortsPage />;
      case 'docker':
        return <DockerPage />;
      case 'settings':
        return <SettingsPage appPaths={appPaths} />;
      default:
        return null;
    }
  };

  return (
    <AppShell
      cpuUsage={snapshot?.cpuUsage ?? null}
      memPercent={snapshot?.memUsagePercent ?? null}
      isAdmin={appPaths?.isAdmin ?? false}
      isPortable={appPaths?.isPortable ?? false}
    >
      {/* Keep-alive stateful workspace pages so DB selections, tabs, scroll, SSH sessions & drafts persist across module switches */}
      {visitedPages.has('database') && (
        <div className={activePage === 'database' ? 'h-full w-full' : 'hidden'}>
          <ErrorBoundary key="database"><DatabasePage /></ErrorBoundary>
        </div>
      )}
      {visitedPages.has('server') && (
        <div className={activePage === 'server' ? 'h-full w-full' : 'hidden'}>
          <ErrorBoundary key="server"><ServerPage /></ErrorBoundary>
        </div>
      )}
      {visitedPages.has('ops-tools') && (
        <div className={activePage === 'ops-tools' ? 'h-full w-full' : 'hidden'}>
          <ErrorBoundary key="ops-tools">
            <OpsToolsPage disks={snapshot?.disks.map((d) => d.mountPoint) ?? []} />
          </ErrorBoundary>
        </div>
      )}
      {visitedPages.has('devtools') && (
        <div className={activePage === 'devtools' ? 'h-full w-full' : 'hidden'}>
          <ErrorBoundary key="devtools"><DevToolsPage /></ErrorBoundary>
        </div>
      )}
      {visitedPages.has('network') && (
        <div className={activePage === 'network' ? 'h-full w-full' : 'hidden'}>
          <ErrorBoundary key="network"><NetworkPage /></ErrorBoundary>
        </div>
      )}
      {!KEEP_ALIVE_PAGES.includes(activePage) && (
        <ErrorBoundary key={activePage}>{renderEphemeralPage()}</ErrorBoundary>
      )}
      <CommandPalette />
      <ConfirmModal />
      <ToastContainer />
    </AppShell>
  );
}

export default App;
