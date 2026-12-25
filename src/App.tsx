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
import type { AppPathsInfo, SystemSnapshot } from '@/lib/types';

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
  const [appPaths, setAppPaths] = useState<AppPathsInfo | null>(null);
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

  const renderPage = () => {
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
      case 'database':
        return <DatabasePage />;
      case 'server':
        return <ServerPage />;
      case 'docker':
        return <DockerPage />;
      case 'network':
        return <NetworkPage />;
      case 'ops-tools':
        return <OpsToolsPage />;
      case 'devtools':
        return <DevToolsPage />;
      case 'settings':
        return <SettingsPage appPaths={appPaths} />;
    }
  };

  return (
    <AppShell
      cpuUsage={snapshot?.cpuUsage ?? null}
      memPercent={snapshot?.memUsagePercent ?? null}
      isAdmin={appPaths?.isAdmin ?? false}
      isPortable={appPaths?.isPortable ?? false}
    >
      <ErrorBoundary key={activePage}>{renderPage()}</ErrorBoundary>
      <CommandPalette />
      <ConfirmModal />
      <ToastContainer />
    </AppShell>
  );
}

export default App;
