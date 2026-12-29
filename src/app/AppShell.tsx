import React, { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  Activity,
  ArrowUpCircle,
  Container,
  Cpu,
  Database,
  Globe,
  Hammer,
  LayoutDashboard,
  Minus,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { useAppStore } from '@/store/useAppStore';
import { ThemeQuickPopover } from '@/components/ThemeQuickPopover';
import { AiDrawer } from '@/features/ai/AiDrawer';
import type { NavPage, UpdateCheckResult } from '@/lib/types';

interface NavGroup {
  title: string;
  items: { id: NavPage; label: string; icon: React.ReactNode; badge?: string }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: '概览',
    items: [
      { id: 'dashboard', label: '工作台', icon: <LayoutDashboard size={16} /> },
    ],
  },
  {
    title: '本机管理',
    items: [
      { id: 'system-monitor', label: '系统监控', icon: <Activity size={16} /> },
      { id: 'system-processes', label: '进程管理', icon: <Cpu size={16} /> },
      { id: 'system-services', label: '服务管理', icon: <Wrench size={16} /> },
      { id: 'system-ports', label: '端口占用', icon: <Network size={16} /> },
      { id: 'ops-tools', label: '运维套件', icon: <SlidersHorizontal size={16} /> },
    ],
  },
  {
    title: '开发与运维',
    items: [
      { id: 'database', label: '数据库 / SQL', icon: <Database size={16} />, badge: 'Tab' },
      { id: 'server', label: '服务器 SSH', icon: <Terminal size={16} /> },
      { id: 'docker', label: 'Docker 管理', icon: <Container size={16} /> },
      { id: 'network', label: '网络诊断', icon: <Globe size={16} /> },
      { id: 'devtools', label: '开发工具箱', icon: <Hammer size={16} /> },
    ],
  },
  {
    title: '系统',
    items: [
      { id: 'settings', label: '设置与配色', icon: <Settings size={16} /> },
    ],
  },
];

interface AppShellProps {
  cpuUsage: number | null;
  memPercent: number | null;
  isAdmin: boolean;
  isPortable: boolean;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  cpuUsage,
  memPercent,
  isAdmin,
  isPortable,
  children,
}) => {
  const {
    activePage,
    setActivePage,
    setCommandPaletteOpen,
    activeTasks,
    aiDrawerOpen,
    setAiDrawerOpen,
  } = useAppStore();
  const [collapsed, setCollapsed] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAiDrawerOpen(!useAppStore.getState().aiDrawerOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setAiDrawerOpen]);

  useEffect(() => {
    if (!isTauriEnv()) return;
    let alive = true;
    api
      .checkLatestRelease()
      .then((res) => {
        if (alive && res.hasUpdate) setUpdateInfo(res);
      })
      .catch(() => {
        // Silent check: ignore offline or rate-limited environments
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleWin = async (action: 'minimize' | 'maximize' | 'close') => {
    if (!isTauriEnv()) return;
    const win = getCurrentWindow();
    if (action === 'minimize') await win.minimize();
    if (action === 'maximize') await win.toggleMaximize();
    if (action === 'close') await win.close();
  };

  return (
    <div className="app-backdrop flex h-full w-full flex-col overflow-hidden">
      {/* Custom Title Bar */}
      <header
        data-tauri-drag-region
        className="flex h-10 shrink-0 items-center justify-between px-3"
        style={{
          background: 'var(--bg-sidebar)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
          <button
            onClick={() => setCollapsed((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-[var(--hover-bg)] cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
            title={collapsed ? '展开侧栏' : '收起侧栏'}
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
          <div
            className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-bold shadow-sm"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            &gt;_
          </div>
          <span className="text-[13px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            WinOps Toolbox
          </span>
          {isPortable && (
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              便携模式
            </span>
          )}
        </div>

        {/* Global Search Trigger */}
        <button
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden sm:flex h-7 w-72 items-center gap-2 rounded-md px-2.5 text-[12px] transition hover:border-[var(--accent)] cursor-pointer"
          style={{
            background: 'var(--bg-editor)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
          }}
        >
          <Search size={13} />
          <span className="flex-1 text-left truncate">搜索功能、SQL、主题...</span>
          <span className="kbd-chip">Ctrl+K</span>
        </button>

        {/* Right controls */}
        <div className="flex items-center gap-1">
          {updateInfo?.hasUpdate && (
            <button
              onClick={() => void openUrl(updateInfo.releaseUrl).catch(() => {})}
              className="hidden lg:flex items-center gap-1 mr-1 rounded px-2 py-0.5 text-[10.5px] font-medium cursor-pointer transition hover:opacity-90"
              style={{
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                border: '1px solid var(--accent)',
              }}
              title={`发现新版本 v${updateInfo.latestVersion}，点击前往 GitHub Releases 下载`}
            >
              <ArrowUpCircle size={11} />
              新版本 v{updateInfo.latestVersion}
            </button>
          )}
          <div
            className="hidden md:flex items-center gap-1 mr-1 rounded px-2 py-0.5 text-[10.5px] font-medium"
            style={{
              background: isAdmin ? 'rgba(245,158,11,0.16)' : 'rgba(16,185,129,0.12)',
              color: isAdmin ? '#fbbf24' : '#34d399',
            }}
            title={isAdmin ? '当前以管理员权限运行' : '当前以普通用户权限运行（更安全，按需提权）'}
          >
            <Shield size={11} />
            {isAdmin ? '管理员' : '标准权限'}
          </div>
          <ThemeQuickPopover />
          <button
            onClick={() => setAiDrawerOpen(!aiDrawerOpen)}
            className="flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium cursor-pointer transition hover:bg-[var(--hover-bg)]"
            style={{
              background: aiDrawerOpen ? 'var(--accent-soft)' : 'transparent',
              color: aiDrawerOpen ? 'var(--accent)' : 'var(--text-secondary)',
              border: `1px solid ${aiDrawerOpen ? 'var(--accent)' : 'transparent'}`,
            }}
            title="打开 / 收起 AI 运维与 SQL 助手 (Ctrl+J)"
          >
            <Sparkles size={13} />
            <span className="hidden sm:inline">AI</span>
          </button>
          {isTauriEnv() && (
            <div className="ml-1 flex items-center">
              <button
                onClick={() => void handleWin('minimize')}
                className="flex h-7 w-8 items-center justify-center rounded hover:bg-[var(--hover-bg)] cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
                title="最小化"
              >
                <Minus size={14} />
              </button>
              <button
                onClick={() => void handleWin('maximize')}
                className="flex h-7 w-8 items-center justify-center rounded hover:bg-[var(--hover-bg)] cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
                title="最大化/还原"
              >
                <Square size={11} />
              </button>
              <button
                onClick={() => void handleWin('close')}
                className="flex h-7 w-8 items-center justify-center rounded hover:bg-red-600 hover:text-white cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
                title="关闭"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Sidebar */}
        <aside
          className="glass-sidebar flex shrink-0 flex-col py-3 transition-[width] duration-200 overflow-y-auto"
          style={{ width: collapsed ? 60 : 210 }}
        >
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="mb-4 px-2.5">
              {!collapsed && (
                <div
                  className="mb-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {group.title}
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActivePage(item.id)}
                      title={collapsed ? item.label : undefined}
                      className="relative flex items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-2 text-[13px] transition cursor-pointer"
                      style={{
                        background: active ? 'var(--accent-soft)' : 'transparent',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      {active && (
                        <span
                          className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full"
                          style={{ background: 'var(--accent)' }}
                        />
                      )}
                      <span style={{ color: active ? 'var(--accent)' : 'inherit' }} className="shrink-0">
                        {item.icon}
                      </span>
                      {!collapsed && (
                        <>
                          <span className="truncate flex-1 text-left">{item.label}</span>
                          {item.badge && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[9.5px] font-mono font-semibold"
                              style={{
                                background: active ? 'var(--accent)' : 'var(--bg-elevated)',
                                color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                              }}
                            >
                              {item.badge}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        {/* Workspace */}
        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">{children}</main>
        <AiDrawer />
      </div>

      {/* Status Bar */}
      <footer
        className="flex h-7 shrink-0 items-center justify-between px-3 text-[11px]"
        style={{
          background: 'var(--bg-sidebar)',
          borderTop: '1px solid var(--border)',
          color: 'var(--text-secondary)',
        }}
      >
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: isTauriEnv() ? '#10b981' : '#f59e0b' }}
            />
            <span>{isTauriEnv() ? '本地单机运行中' : '浏览器预览模式'}</span>
          </div>
          {cpuUsage !== null && (
            <span className="font-mono">
              CPU <strong style={{ color: 'var(--text-primary)' }}>{cpuUsage.toFixed(1)}%</strong>
            </span>
          )}
          {memPercent !== null && (
            <span className="font-mono">
              内存 <strong style={{ color: 'var(--text-primary)' }}>{memPercent.toFixed(1)}%</strong>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {activeTasks > 0 && (
            <span style={{ color: 'var(--accent)' }}>后台任务 {activeTasks}</span>
          )}
          <span>离线可用 · 零云端依赖</span>
          <span className="font-mono">v1.3.1</span>
        </div>
      </footer>
    </div>
  );
};
