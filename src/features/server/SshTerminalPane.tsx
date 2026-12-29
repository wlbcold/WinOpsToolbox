import React, { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eraser,
  FolderOpen,
  RotateCw,
  Search,
  Sparkles,
  Unplug,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard, downloadTextFile } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { ServerProfile } from '@/lib/types';

interface SshTerminalPaneProps {
  sessionId: string;
  server: ServerProfile;
  showSftp: boolean;
  showStats: boolean;
  onToggleSftp: () => void;
  onToggleStats: () => void;
  onEditServer: () => void;
}

const TERM_FONT = '"Cascadia Code", "JetBrains Mono", Consolas, "Microsoft YaHei UI", monospace';

export const SshTerminalPane: React.FC<SshTerminalPaneProps> = ({
  sessionId,
  server,
  showSftp,
  showStats,
  onToggleSftp,
  onToggleStats,
  onEditServer,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);

  const { theme, effectiveMode, pushToast, confirm, openAiWithPrompt } = useAppStore();
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed' | 'error'>('connecting');
  const [connectSeq, setConnectSeq] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const close = () => setCtx(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtx(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const dumpBufferText = (): string => {
    const term = termRef.current;
    if (!term) return '';
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i += 1) {
      const line = buf.getLine(i);
      if (line) lines.push(line.translateToString(true));
    }
    return lines.join('\n').trimEnd();
  };

  useEffect(() => {
    if (!hostRef.current) return;
    const term = new XTerm({
      fontFamily: TERM_FONT,
      fontSize: theme.terminalFontSize,
      lineHeight: 1.25,
      cursorBlink: true,
      allowProposedApi: true,
      theme: {
        background: theme.colors.bgEditor,
        foreground: theme.colors.textPrimary,
        cursor: theme.colors.accent,
        selectionBackground: `${theme.colors.accent}44`,
      },
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon());
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type === 'keydown' && (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
        return false;
      }
      return true;
    });
    term.open(hostRef.current);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    term.writeln(`\x1b[1;34m[WinOps SSH]\x1b[0m 正在连接 ${server.username}@${server.host}:${server.port} ...`);
    setStatus('connecting');

    let unlistenData: (() => void) | undefined;
    let unlistenClose: (() => void) | undefined;
    let disposed = false;

    const connectFlow = async (trust: boolean) => {
      try {
        const res = await api.sshConnect(sessionId, server.id, term.cols, term.rows, trust);
        if (disposed) return;
        if (res.status === 'verify_fingerprint') {
          const ok = await confirm({
            title: 'SSH 主机指纹校验',
            message: `${res.message}\n\n算法：${res.keyType}\n指纹：${res.fingerprint}\n\n确认信任该主机并写入 known_host？`,
            confirmLabel: '信任并连接',
            danger: res.message.includes('变更'),
          });
          if (ok) {
            await connectFlow(true);
          } else {
            term.writeln('\x1b[33m已取消信任主机指纹，连接中止。\x1b[0m');
            setStatus('closed');
          }
          return;
        }
        setStatus('connected');
      } catch (e) {
        if (disposed) return;
        setStatus('error');
        term.writeln(`\r\n\x1b[31m连接失败：${String(e)}\x1b[0m`);
        pushToast({ type: 'error', title: 'SSH 连接失败', detail: String(e) });
      }
    };

    if (isTauriEnv()) {
      void listen<string>(`ssh-output:${sessionId}`, (ev) => {
        term.write(ev.payload);
      }).then((fn) => {
        unlistenData = fn;
      });
      void listen<string>(`ssh-closed:${sessionId}`, (ev) => {
        term.writeln(`\r\n\x1b[33m[连接已断开] ${ev.payload}\x1b[0m`);
        setStatus('closed');
      }).then((fn) => {
        unlistenClose = fn;
      });

      term.onData((data) => {
        void api.sshSendInput(sessionId, data).catch(() => {});
      });

      void connectFlow(false);
    }

    const ro = new ResizeObserver(() => {
      fit.fit();
      if (isTauriEnv()) {
        void api.sshResize(sessionId, term.cols, term.rows).catch(() => {});
      }
    });
    ro.observe(hostRef.current);

    return () => {
      disposed = true;
      ro.disconnect();
      unlistenData?.();
      unlistenClose?.();
      if (isTauriEnv()) {
        void api.sshDisconnect(sessionId).catch(() => {});
      }
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, server.id, connectSeq]);

  // Live theme color sync
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = theme.terminalFontSize;
    term.options.theme = {
      background: theme.colors.bgEditor,
      foreground: theme.colors.textPrimary,
      cursor: theme.colors.accent,
      selectionBackground: `${theme.colors.accent}44`,
    };
    fitRef.current?.fit();
  }, [theme, effectiveMode]);

  const handlePaste = async () => {
    const text = await navigator.clipboard.readText();
    if (text) void api.sshSendInput(sessionId, text).catch(() => {});
  };

  return (
    <div
      className="flex h-full flex-col min-h-0 overflow-hidden"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          e.stopPropagation();
          setSearchOpen(true);
          window.setTimeout(() => searchInputRef.current?.focus(), 20);
        }
      }}
    >
      {/* Terminal Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 text-[11px] shrink-0"
        style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{
              background:
                status === 'connected' ? '#34d399' : status === 'connecting' ? '#fbbf24' : '#f87171',
            }}
          />
          <span className="font-mono truncate max-w-[360px]" title={`${server.username}@${server.host}:${server.port}`}>
            {server.username}@{server.host}:{server.port}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>
            {status === 'connected' ? '已连接' : status === 'connecting' ? '连接中...' : '已断开'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {searchOpen && (
            <div className="flex items-center gap-0.5 mr-1">
              <input
                ref={searchInputRef}
                autoFocus
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  if (e.target.value) searchRef.current?.findNext(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.shiftKey) searchRef.current?.findPrevious(searchText);
                    else searchRef.current?.findNext(searchText);
                  }
                  if (e.key === 'Escape') setSearchOpen(false);
                }}
                placeholder="查找输出 (Ctrl+F)..."
                className="input-field w-36 px-2 py-0.5 text-[11px]"
              />
              <button onClick={() => searchRef.current?.findPrevious(searchText)} className="btn-ghost p-0.5 cursor-pointer" title="上一个 (Shift+Enter)">
                <ChevronUp size={12} />
              </button>
              <button onClick={() => searchRef.current?.findNext(searchText)} className="btn-ghost p-0.5 cursor-pointer" title="下一个 (Enter)">
                <ChevronDown size={12} />
              </button>
              <button onClick={() => setSearchOpen(false)} className="cursor-pointer opacity-60 hover:opacity-100 p-0.5"><X size={12} /></button>
            </div>
          )}
          <button onClick={() => setSearchOpen((v) => !v)} className="btn-ghost p-1 cursor-pointer" title="搜索输出 (Ctrl+F)">
            <Search size={12} />
          </button>
          <button
            onClick={() => {
              const text = dumpBufferText();
              if (!text) return;
              downloadTextFile(`ssh-${server.name}-${Date.now()}.log`.replace(/[^\w.-]+/g, '_'), text, 'text/plain');
              pushToast({ type: 'success', title: '终端输出已导出为 .log' });
            }}
            className="btn-ghost p-1 cursor-pointer"
            title="导出终端输出日志 (.log)"
          >
            <Download size={12} />
          </button>
          <button onClick={() => termRef.current?.clear()} className="btn-ghost p-1 cursor-pointer" title="清屏">
            <Eraser size={12} />
          </button>
          <button
            onClick={() =>
              openAiWithPrompt(
                `目标 SSH 主机：${server.name} (${server.username}@${server.host}:${server.port})\n请帮我写一条 Linux 命令：`,
                false,
              )
            }
            className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
            style={{ color: 'var(--accent)' }}
            title="打开 AI 辅助生成 SSH 命令（仅填入终端不自动回车）"
          >
            <Sparkles size={11} /> AI 命令
          </button>
          {status === 'connected' && (
            <button
              onClick={() => {
                void api.sshDisconnect(sessionId).catch(() => {});
                setStatus('closed');
                termRef.current?.writeln('\r\n\x1b[33m[已手动断开连接]\x1b[0m');
              }}
              className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] text-amber-400 cursor-pointer"
              title="断开当前 SSH 连接"
            >
              <Unplug size={11} /> 断开
            </button>
          )}
          <button onClick={() => setConnectSeq((n) => n + 1)} className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer" title="重新连接">
            <RotateCw size={11} /> 重连
          </button>
          <button onClick={onEditServer} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer" title="编辑会话属性">
            配置
          </button>
          <button
            onClick={onToggleStats}
            className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
            style={{ color: showStats ? 'var(--accent)' : undefined, borderColor: showStats ? 'var(--accent)' : undefined }}
            title="显示/隐藏远程状态栏"
          >
            <Activity size={11} /> 监控
          </button>
          <button
            onClick={onToggleSftp}
            className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
            style={{ color: showSftp ? 'var(--accent)' : undefined, borderColor: showSftp ? 'var(--accent)' : undefined }}
            title="显示/隐藏底部 SFTP 文件面板（FinalShell 模式）"
          >
            <FolderOpen size={11} /> SFTP
          </button>
        </div>
      </div>

      {/* xterm Host */}
      <div
        ref={hostRef}
        className="flex-1 min-h-0 p-1.5"
        style={{ background: 'var(--bg-editor)' }}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtx({ x: Math.min(window.innerWidth - 170, e.clientX), y: Math.min(window.innerHeight - 190, e.clientY) });
        }}
      />

      {ctx && (
        <div
          className="fixed z-50 w-40 rounded-lg p-1 shadow-2xl text-[12px]"
          style={{ left: ctx.x, top: ctx.y, background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={async () => {
              const sel = termRef.current?.getSelection() || '';
              if (sel) {
                await copyToClipboard(sel);
                pushToast({ type: 'success', title: '已复制选中文本' });
              }
              setCtx(null);
            }}
            className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer"
          >
            <Copy size={12} /> 复制
          </button>
          <button onClick={() => { void handlePaste(); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            粘贴
          </button>
          <button
            onClick={() => {
              const sel = termRef.current?.getSelection()?.trim() || '';
              if (!sel) {
                pushToast({ type: 'warning', title: '请先在终端中拖选要解释的输出内容' });
                setCtx(null);
                return;
              }
              const snippet = sel.slice(0, 4000);
              const truncated = sel.length > 4000 ? '\n（已截取前 4000 字符）' : '';
              openAiWithPrompt(
                `请帮我解释以下来自 SSH 主机 ${server.name} (${server.host}) 的终端输出，指出关键报错原因与排查建议（如需补充检查命令请给出 bash 代码块）：\n\`\`\`text\n${snippet}\n\`\`\`${truncated}`,
                true,
              );
              setCtx(null);
            }}
            className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <Sparkles size={12} /> AI 解释选中输出
          </button>
          <button onClick={() => { termRef.current?.clear(); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <Eraser size={12} /> 清屏
          </button>
          <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
          <button onClick={() => { setConnectSeq((n) => n + 1); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <RotateCw size={12} /> 重新连接
          </button>
        </div>
      )}
    </div>
  );
};
