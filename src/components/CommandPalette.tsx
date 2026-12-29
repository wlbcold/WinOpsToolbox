import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Container,
  Cpu,
  Database,
  Globe,
  Hammer,
  LayoutDashboard,
  Network,
  Palette,
  Search,
  Server,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { THEME_PRESETS } from '@/lib/theme';
import { useAppStore } from '@/store/useAppStore';
import type { NavPage } from '@/lib/types';

interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC = () => {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const setThemePreset = useAppStore((s) => s.setThemePreset);
  const setAiDrawerOpen = useAppStore((s) => s.setAiDrawerOpen);
  const openAiSettings = useAppStore((s) => s.openAiSettings);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(0);
    }
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const go = (page: NavPage) => () => {
      setActivePage(page);
      setOpen(false);
    };
    const navActions: PaletteAction[] = [
      { id: 'nav-dash', group: '页面跳转', label: '工作台概览', hint: 'Dashboard', icon: <LayoutDashboard size={15} />, run: go('dashboard') },
      { id: 'nav-mon', group: '页面跳转', label: '系统资源监控', hint: 'CPU / 内存 / 磁盘 / 网络', icon: <Activity size={15} />, run: go('system-monitor') },
      { id: 'nav-proc', group: '页面跳转', label: '进程管理', hint: 'Processes', icon: <Cpu size={15} />, run: go('system-processes') },
      { id: 'nav-svc', group: '页面跳转', label: 'Windows 服务管理', hint: 'Services', icon: <Settings size={15} />, run: go('system-services') },
      { id: 'nav-port', group: '页面跳转', label: '本机端口占用', hint: 'TCP / UDP', icon: <Network size={15} />, run: go('system-ports') },
      { id: 'nav-db', group: '页面跳转', label: '数据库与 SQL 编辑器', hint: '智能补全 / Tab 补全', icon: <Database size={15} />, run: go('database') },
      { id: 'nav-ssh', group: '页面跳转', label: '服务器 SSH & SFTP', hint: 'xterm.js 终端', icon: <Terminal size={15} />, run: go('server') },
      { id: 'nav-docker', group: '页面跳转', label: 'Docker 容器管理', hint: '容器 / 镜像 / 日志', icon: <Container size={15} />, run: go('docker') },
      { id: 'net', group: '页面跳转', label: '网络诊断工具', hint: 'Ping / DNS / TCP / HTTP / SSL 证书', icon: <Globe size={15} />, run: go('network') },
      { id: 'nav-ops', group: '页面跳转', label: 'Windows 运维套件', hint: 'Hosts / 环境变量 / 启动项 / 磁盘分析 / 日志追踪', icon: <SlidersHorizontal size={15} />, run: go('ops-tools') },
      { id: 'nav-dev', group: '页面跳转', label: '开发工具箱', hint: '15 项工具：JSON / Diff / Cron / YAML / Hash / API', icon: <Hammer size={15} />, run: go('devtools') },
      { id: 'nav-set', group: '页面跳转', label: '设置与自定义配色', hint: '外观 / 备份 / 路径', icon: <Palette size={15} />, run: go('settings') },
      { id: 'ai-toggle', group: 'AI 助手', label: '打开 / 收起 AI 运维助手', hint: 'Ctrl+J · 生成 SQL / 查进程端口', icon: <Sparkles size={15} />, run: () => { setAiDrawerOpen(true); setOpen(false); } },
      { id: 'ai-settings', group: 'AI 助手', label: '配置 AI 模型与隐私', hint: 'Ollama / DeepSeek / 通义 / 智谱', icon: <Sparkles size={15} />, run: () => { openAiSettings(); setOpen(false); } },
    ];
    const themeActions: PaletteAction[] = THEME_PRESETS.map((p) => ({
      id: `theme-${p.id}`,
      group: '一键切换配色',
      label: `应用主题：${p.name}`,
      hint: `${p.mode === 'light' ? '浅色' : '深色'} · ${p.subtitle}`,
      icon: (
        <span
          className="inline-block h-4 w-4 rounded-full shrink-0"
          style={{
            background: `linear-gradient(135deg, ${p.colors.bgApp} 48%, ${p.colors.accent} 48%)`,
            border: `1px solid ${p.mode === 'light' ? 'rgba(15,23,42,0.32)' : 'rgba(255,255,255,0.32)'}`,
            boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.08)',
          }}
          title={`${p.name}（底色 ${p.colors.bgApp} / 强调色 ${p.colors.accent}）`}
        />
      ),
      run: () => {
        setThemePreset(p.id);
        setOpen(false);
      },
    }));
    return [...navActions, ...themeActions];
  }, [setActivePage, setOpen, setThemePreset]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.hint.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q),
    );
  }, [actions, query]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((s) => Math.min(filtered.length - 1, s + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => Math.max(0, s - 1));
    } else if (e.key === 'Enter' && filtered[selected]) {
      e.preventDefault();
      filtered[selected].run();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
      style={{ background: 'rgba(0,0,0,0.52)', backdropFilter: 'blur(4px)' }}
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden shadow-2xl"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2.5 px-4 py-3"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <Search size={16} style={{ color: 'var(--accent)' }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索页面、功能或一键切换配色主题..."
            className="w-full bg-transparent text-[13.5px] outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          <span className="kbd-chip">ESC</span>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
              未找到匹配的命令或主题
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSel = idx === selected;
              return (
                <button
                  key={item.id}
                  onMouseEnter={() => setSelected(idx)}
                  onClick={item.run}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition cursor-pointer"
                  style={{
                    background: isSel ? 'var(--accent-soft)' : 'transparent',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span className="flex w-4 shrink-0 items-center justify-center" style={{ color: isSel ? 'var(--accent)' : 'var(--text-secondary)' }}>
                    {item.icon}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium truncate">{item.label}</div>
                  </div>
                  <span className="text-[11px] truncate max-w-[210px]" style={{ color: 'var(--text-secondary)' }}>
                    {item.hint}
                  </span>
                </button>
              );
            })
          )}
        </div>
        <div
          className="flex items-center justify-between px-4 py-2 text-[11px]"
          style={{
            borderTop: '1px solid var(--border)',
            color: 'var(--text-secondary)',
            background: 'var(--bg-editor)',
          }}
        >
          <div className="flex items-center gap-3">
            <span><span className="kbd-chip">↑↓</span> 选择</span>
            <span><span className="kbd-chip">Enter</span> 执行</span>
          </div>
          <span><Server size={11} className="inline mr-1" />WinOps Toolbox</span>
        </div>
      </div>
    </div>
  );
};
