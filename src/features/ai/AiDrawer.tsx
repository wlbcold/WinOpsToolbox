import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Bot,
  Copy,
  CornerDownLeft,
  Cpu,
  Database,
  FilePlus2,
  Loader2,
  Network,
  Play,
  Radio,
  Send,
  Settings,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { AiActionCard, AiConfig } from '@/lib/types';

interface UiAiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sqlBlocks: string[];
  toolCallsUsed: string[];
  actionCards: AiActionCard[];
  model?: string;
  latencyMs?: number;
  note?: string;
  isError?: boolean;
}

const SQL_CHIPS = [
  '统计当前表总行数与空值最多的字段',
  '帮我写一条最近 7 天按天分组统计的 SQL',
  '找出当前表中可能重复的记录',
  '解释当前编辑器里的 SQL',
];

const OPS_CHIPS = [
  '谁在占内存？列出前 8 个进程',
  '查看当前本机系统负载与磁盘空间',
  '查一下 8080 和 3306 端口占用情况',
  '列出正在运行的常见数据库/中间件服务',
];

const SSH_CHIPS = [
  '排查 Linux 磁盘空间占满的目录',
  '查看占 CPU 和内存最高的前 10 个进程',
  '检查监听端口并定位对应 PID',
  '查看 systemd 服务最近 100 行报错日志',
];

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Lightweight safe inline Markdown renderer supporting `**bold**` and `` `code` ``
 * without dangerouslySetInnerHTML.
 */
function renderInlineMd(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`\n]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return <strong key={i} className="font-semibold">{p.slice(2, -2)}</strong>;
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code
          key={i}
          className="rounded px-1 py-0.5 font-mono text-[11px]"
          style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)', color: 'var(--accent)' }}
        >
          {p.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

export const AiDrawer: React.FC = () => {
  const {
    activePage,
    aiDrawerOpen,
    setAiDrawerOpen,
    aiPendingPrompt,
    clearAiPendingPrompt,
    aiDbContext,
    aiSqlBridge,
    aiSshContext,
    aiSshBridge,
    aiCodeTarget,
    aiToolBridge,
    openAiSettings,
    jumpToProcess,
    setActivePage,
    confirm,
    pushToast,
  } = useAppStore();

  const [cfg, setCfg] = useState<AiConfig | null>(null);
  const [messages, setMessages] = useState<UiAiMessage[]>([]);
  const [input, setInput] = useState('');
  const [includeSchema, setIncludeSchema] = useState(true);
  const [sending, setSending] = useState(false);
  const drawerResize = useResizableWidth('winops_ai_drawer_width_v1', 370, 300, 720, 'right');
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const refreshConfigAndHistory = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const [c, hist] = await Promise.all([api.aiGetConfig(), api.aiListMessages(60)]);
      setCfg(c);
      setMessages(
        hist.map((m) => ({
          id: m.id,
          role: m.role === 'user' ? 'user' : 'assistant',
          content: m.content,
          sqlBlocks: safeParseJson<string[]>(m.sqlBlocksJson, []),
          toolCallsUsed: safeParseJson<string[]>(m.toolCallsJson, []),
          actionCards: safeParseJson<AiActionCard[]>(m.actionCardsJson, []),
          model: m.model,
          latencyMs: m.latencyMs,
        })),
      );
    } catch {
      // ignore load errors
    }
  }, []);

  useEffect(() => {
    if (aiDrawerOpen) {
      void refreshConfigAndHistory();
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [aiDrawerOpen, refreshConfigAndHistory]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendPrompt = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || sending) return;
      setInput('');
      const userMsg: UiAiMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: text,
        sqlBlocks: [],
        toolCallsUsed: [],
        actionCards: [],
      };
      setMessages((prev) => [...prev, userMsg]);
      setSending(true);
      try {
        const history = messages
          .filter((m) => !m.isError)
          .slice(-10)
          .map((m) => ({ role: m.role, content: m.content }));
        const resp = await api.aiChat({
          prompt: text,
          history,
          dbContext:
            activePage === 'database' && aiDbContext
              ? {
                  ...aiDbContext,
                  includeSchema: includeSchema && Boolean(cfg?.sendSchema ?? true),
                }
              : null,
          sshContext: activePage === 'server' ? aiSshContext : null,
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: resp.reply,
            sqlBlocks: resp.sqlBlocks,
            toolCallsUsed: resp.toolCallsUsed,
            actionCards: resp.actionCards,
            model: resp.model,
            latencyMs: resp.latencyMs,
            note: resp.note,
          },
        ]);
      } catch (e) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: String(e),
            sqlBlocks: [],
            toolCallsUsed: [],
            actionCards: [],
            isError: true,
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [sending, messages, aiDbContext, aiSshContext, activePage, includeSchema, cfg?.sendSchema],
  );

  // Handle prompts sent from SQL toolbar / error bar
  useEffect(() => {
    if (!aiDrawerOpen || !aiPendingPrompt) return;
    const { prompt, autoSend } = aiPendingPrompt;
    clearAiPendingPrompt();
    if (autoSend) {
      void sendPrompt(prompt);
    } else {
      setInput(prompt);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [aiDrawerOpen, aiPendingPrompt, clearAiPendingPrompt, sendPrompt]);

  if (!aiDrawerOpen) return null;

  const isLocal = cfg?.providerPreset === 'ollama' || cfg?.providerPreset === 'lmstudio';
  const showSshCtx = activePage === 'server' && Boolean(aiSshContext?.host);
  const showDbCtx = activePage === 'database' && Boolean(aiDbContext?.databaseName);
  const chips = showSshCtx ? SSH_CHIPS : showDbCtx ? SQL_CHIPS : OPS_CHIPS;

  const handleSaveQuickCmd = async (cmd: string) => {
    const clean = cmd.trim();
    if (!clean) return;
    if (aiSshBridge.saveQuickCmd) {
      await aiSshBridge.saveQuickCmd(clean);
      return;
    }
    try {
      const name = clean.length > 18 ? `${clean.slice(0, 18)}…` : clean;
      await api.saveCommandFavorite({ name, command: clean, description: 'AI 生成命令', riskLevel: 'readonly' });
      pushToast({ type: 'success', title: '已保存到 SSH 快捷命令' });
    } catch (e) {
      pushToast({ type: 'error', title: '保存快捷命令失败', detail: String(e) });
    }
  };

  const handleInsertSql = (sql: string) => {
    if (aiSqlBridge.insertSql) {
      aiSqlBridge.insertSql(sql);
      pushToast({ type: 'success', title: '已将 SQL 插入当前编辑器' });
    } else {
      setActivePage('database');
      void copyToClipboard(sql);
      pushToast({ type: 'info', title: '已复制 SQL 并跳转数据库页' });
    }
  };

  const handleNewQuerySql = (sql: string) => {
    if (aiSqlBridge.newQuerySql) {
      aiSqlBridge.newQuerySql(sql);
      setActivePage('database');
      pushToast({ type: 'success', title: '已在新查询页打开 SQL' });
    } else {
      void copyToClipboard(sql);
      setActivePage('database');
      pushToast({ type: 'info', title: '已复制 SQL，请新建查询粘贴' });
    }
  };

  const handleKillProcess = async (pid: number, name: string, port?: number) => {
    const ok = await confirm({
      title: port ? `释放端口 ${port}（结束 ${name}）` : `结束进程「${name}」`,
      message: `PID: ${pid}\n此操作由你手动确认执行，强制结束可能导致未保存数据丢失。`,
      danger: true,
      confirmLabel: '确认结束',
    });
    if (!ok) return;
    try {
      await api.killProcess(pid);
      pushToast({ type: 'success', title: `已结束进程 ${name} (PID ${pid})` });
    } catch (e) {
      pushToast({ type: 'error', title: '结束进程失败（可能需要管理员权限）', detail: String(e) });
    }
  };

  const handleControlService = async (name: string, displayName: string, action: 'start' | 'stop') => {
    const ok = await confirm({
      title: `${action === 'stop' ? '停止' : '启动'}服务「${displayName || name}」`,
      message: `服务名：${name}\n此操作由你手动确认执行，可能需要管理员权限。`,
      danger: action === 'stop',
      confirmLabel: action === 'stop' ? '确认停止' : '确认启动',
    });
    if (!ok) return;
    try {
      await api.controlService(name, action);
      pushToast({ type: 'success', title: `服务 ${name} 已执行 ${action}` });
    } catch (e) {
      pushToast({ type: 'error', title: '控制服务失败', detail: String(e) });
    }
  };

  const renderReplyContent = (text: string) => {
    const parts = text.split(/(```[\s\S]*?```)/g);
    return parts.map((seg, idx) => {
      if (seg.startsWith('```') && seg.endsWith('```')) {
        const inner = seg.slice(3, -3);
        const nl = inner.indexOf('\n');
        const lang = nl >= 0 ? inner.slice(0, nl).trim().toLowerCase() : '';
        const code = (nl >= 0 ? inner.slice(nl + 1) : inner).trim();
        const isSql = ['sql', 'mysql', 'postgres', 'postgresql', 'sqlite', 'tsql', 'clickhouse'].includes(lang);
        const isShell = ['bash', 'sh', 'shell', 'zsh', 'linux', 'powershell', 'ps1', 'cmd'].includes(lang);
        const trimmedCode = code.trim();
        const isJsonLike = ['json', 'jsonc'].includes(lang) || trimmedCode.startsWith('{') || trimmedCode.startsWith('[');
        const showApiBodyFill = Boolean(aiToolBridge.applyApiBody) && (aiCodeTarget === 'api-body' || (activePage === 'devtools' && isJsonLike));
        const showMongoFilterFill = Boolean(aiToolBridge.applyMongoFilter) && (aiCodeTarget === 'mongo-filter' || (activePage === 'database' && isJsonLike));
        const showRegexFill =
          Boolean(aiToolBridge.applyRegex) &&
          (aiCodeTarget === 'regex' || ['regex', 're', 'regexp'].includes(lang));
        const showCronFill =
          Boolean(aiToolBridge.applyCron) &&
          (aiCodeTarget === 'cron' || ['cron', 'crontab'].includes(lang));
        return (
          <div
            key={idx}
            className="my-2 overflow-hidden rounded-md border"
            style={{ background: 'var(--bg-editor)', borderColor: 'var(--border)' }}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-1 px-2.5 py-1 text-[10.5px]"
              style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}
            >
              <span className="font-mono uppercase opacity-70">{lang || 'code'}</span>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  onClick={async () => {
                    await copyToClipboard(code);
                    pushToast({ type: 'success', title: '已复制代码' });
                  }}
                  className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                >
                  <Copy size={10} /> 复制
                </button>
                {showApiBodyFill && (
                  <button
                    onClick={() => {
                      aiToolBridge.applyApiBody?.(code);
                      pushToast({ type: 'success', title: '已填入 API 请求体' });
                    }}
                    className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                    title="直接填入接口请求 Body（Raw / JSON）"
                  >
                    <CornerDownLeft size={10} /> 填 API Body
                  </button>
                )}
                {showMongoFilterFill && (
                  <button
                    onClick={() => {
                      aiToolBridge.applyMongoFilter?.(code);
                      pushToast({ type: 'success', title: '已填入 MongoDB Filter（请点击查询生效）' });
                    }}
                    className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                    title="填入 MongoDB Filter 查询框（不自动查询）"
                  >
                    <CornerDownLeft size={10} /> 填 Filter
                  </button>
                )}
                {showRegexFill && (
                  <button
                    onClick={() => {
                      aiToolBridge.applyRegex?.(code);
                      pushToast({ type: 'success', title: '已填入正则表达式测试框' });
                    }}
                    className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                    title="填入正则测试工具（自动去除首尾 /.../ 包裹）"
                  >
                    <CornerDownLeft size={10} /> 填回正则
                  </button>
                )}
                {showCronFill && (
                  <button
                    onClick={() => {
                      aiToolBridge.applyCron?.(code);
                      pushToast({ type: 'success', title: '已填入 Cron 表达式' });
                    }}
                    className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                    title="填入 Cron 解析器输入框"
                  >
                    <CornerDownLeft size={10} /> 填回 Cron
                  </button>
                )}
                {isShell && (
                  <>
                    <button
                      onClick={() => {
                        if (aiSshBridge.sendToTerminal) {
                          aiSshBridge.sendToTerminal(code);
                        } else {
                          void copyToClipboard(code);
                          setActivePage('server');
                          pushToast({ type: 'info', title: '已复制命令并跳转 SSH 页，请打开终端后粘贴确认' });
                        }
                      }}
                      className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                      title="仅填入当前终端输入行（不自动回车执行）"
                    >
                      <Terminal size={10} /> 填入终端
                    </button>
                    <button
                      onClick={() => {
                        if (aiSshBridge.fillBroadcast) {
                          aiSshBridge.fillBroadcast(code);
                        } else {
                          void copyToClipboard(code);
                          setActivePage('server');
                          pushToast({ type: 'info', title: '已复制命令，请打开 SSH 会话后使用广播框' });
                        }
                      }}
                      className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                      title="填入 SSH 广播框（不自动发送）"
                    >
                      <Radio size={10} /> 广播框
                    </button>
                    <button
                      onClick={() => void handleSaveQuickCmd(code)}
                      className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                      title="保存到 SSH 快捷命令收藏"
                    >
                      <BookmarkPlus size={10} /> 存快捷
                    </button>
                  </>
                )}
                {isSql && (
                  <>
                    <button
                      onClick={() => handleInsertSql(code)}
                      className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                      title="插入编辑器（保持左侧表高亮）"
                    >
                      <CornerDownLeft size={10} /> 插入
                    </button>
                    <button
                      onClick={() => handleNewQuerySql(code)}
                      className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                      title="在新查询页打开（保持左侧表高亮）"
                    >
                      <FilePlus2 size={10} /> 新查询
                    </button>
                    {aiSqlBridge.runSql && (
                      <button
                        onClick={() => void aiSqlBridge.runSql?.(code)}
                        className="btn-accent flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                        title="经风控确认后直接运行（在表数据页修改会自动刷新当前表）"
                      >
                        <Play size={10} fill="currentColor" /> 运行
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
            <pre className="p-2.5 font-mono text-[11.5px] overflow-x-auto selectable whitespace-pre-wrap break-all leading-relaxed">
              {code}
            </pre>
          </div>
        );
      }
      return (
        <div key={idx} className="whitespace-pre-wrap break-words leading-relaxed">
          {renderInlineMd(seg.trim())}
        </div>
      );
    });
  };

  return (
    <>
      <ResizeHandle
        onMouseDown={drawerResize.onMouseDown}
        onDoubleClick={drawerResize.reset}
        zClass="z-[60]"
        title="左右拖拽调整 AI 助手宽度（双击恢复默认）"
      />
      <aside
        className="relative z-[60] flex shrink-0 flex-col min-h-0 overflow-hidden"
        style={{
          width: drawerResize.width,
          background: 'var(--bg-surface)',
          borderLeft: '1px solid var(--border-strong)',
        }}
      >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 px-3.5 py-2.5 shrink-0"
        style={{ background: 'var(--bg-sidebar)', borderBottom: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={15} style={{ color: 'var(--accent)' }} className="shrink-0" />
          <span className="text-[13px] font-semibold">AI 运维助手</span>
          {cfg?.enabled && (
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-mono truncate max-w-[140px]"
              style={{
                background: isLocal ? 'rgba(16,185,129,0.16)' : 'var(--accent-soft)',
                color: isLocal ? '#34d399' : 'var(--accent)',
              }}
              title={`${cfg.providerPreset} · ${cfg.model}`}
            >
              {isLocal ? '本地 ' : ''}{cfg.model}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={async () => {
              await api.aiClearMessages().catch(() => {});
              setMessages([]);
            }}
            className="btn-ghost p-1.5 cursor-pointer"
            title="清空对话记录"
          >
            <Trash2 size={13} />
          </button>
          <button
            onClick={openAiSettings}
            className="btn-ghost p-1.5 cursor-pointer"
            title="AI 模型与隐私设置"
          >
            <Settings size={13} />
          </button>
          <button
            onClick={() => setAiDrawerOpen(false)}
            className="btn-ghost p-1.5 cursor-pointer"
            title="收起 (Ctrl+J)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Active Context Strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 text-[11px] shrink-0"
        style={{ background: 'var(--bg-editor)', borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)' }}
      >
        {showSshCtx && aiSshContext ? (
          <span className="flex items-center gap-1 truncate min-w-0">
            <Terminal size={11} className="text-emerald-400 shrink-0" />
            <span className="font-mono truncate">
              SSH: {aiSshContext.name} ({aiSshContext.username}@{aiSshContext.host}:{aiSshContext.port})
            </span>
          </span>
        ) : showDbCtx && aiDbContext ? (
          <>
            <span className="flex items-center gap-1 truncate min-w-0">
              <Database size={11} style={{ color: 'var(--accent)' }} className="shrink-0" />
              <span className="font-mono truncate">
                {aiDbContext.databaseName}{aiDbContext.tableName ? `.${aiDbContext.tableName}` : ''}
              </span>
            </span>
            <label className="flex items-center gap-1 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={includeSchema}
                onChange={(e) => setIncludeSchema(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              带表结构
            </label>
          </>
        ) : (
          <span className="flex items-center gap-1">
            <Cpu size={11} className="text-emerald-400" /> 本机只读工具已就绪：进程 / 端口 / 服务 / 资源
          </span>
        )}
      </div>

      {/* Setup Banner when disabled */}
      {cfg && !cfg.enabled && (
        <div
          className="mx-3 mt-3 rounded-lg p-3 text-[12px] space-y-2 shrink-0"
          style={{ background: 'var(--accent-soft)', border: '1px solid var(--accent)' }}
        >
          <div className="font-semibold">尚未启用 AI 助手</div>
          <p className="opacity-85 leading-relaxed">
            可接入本地 Ollama / LM Studio（离线免费）或 DeepSeek / 通义 / 智谱 / OpenAI 等兼容接口。
          </p>
          <button onClick={openAiSettings} className="btn-accent px-3 py-1 text-[11.5px] cursor-pointer">
            前往配置模型
          </button>
        </div>
      )}

      {/* Message List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 text-[12px]">
        {messages.length === 0 && (
          <div className="py-6 space-y-3">
            <div className="text-center space-y-1">
              <Bot size={26} className="mx-auto opacity-45" />
              <div className="font-medium opacity-80">试试直接问我</div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                所有只读查询会自动采集本机数据；写操作需人工点击确认
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 justify-center">
              {chips.map((c) => (
                <button
                  key={c}
                  onClick={() => void sendPrompt(c)}
                  className="btn-ghost rounded-full px-2.5 py-1 text-[11px] cursor-pointer"
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className="max-w-[94%] rounded-lg px-3 py-2"
              style={{
                background: m.role === 'user' ? 'var(--accent)' : m.isError ? 'rgba(239,68,68,0.14)' : 'var(--bg-elevated)',
                color: m.role === 'user' ? 'var(--accent-fg)' : m.isError ? '#f87171' : 'var(--text-primary)',
                border: m.role === 'user' ? 'none' : `1px solid ${m.isError ? 'rgba(239,68,68,0.35)' : 'var(--border)'}`,
              }}
            >
              {m.toolCallsUsed.length > 0 && (
                <div className="mb-1.5 flex flex-wrap gap-1">
                  {m.toolCallsUsed.map((t) => (
                    <span
                      key={t}
                      className="rounded px-1.5 py-0.5 font-mono text-[9.5px]"
                      style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399' }}
                    >
                      只读工具: {t}
                    </span>
                  ))}
                </div>
              )}

              {m.role === 'user' ? (
                <div className="whitespace-pre-wrap break-words">{m.content}</div>
              ) : (
                renderReplyContent(m.content)
              )}

              {m.note && (
                <div className="mt-1.5 text-[10.5px] text-amber-400">{m.note}</div>
              )}

              {/* Actionable Read-Only Result Cards */}
              {m.actionCards.length > 0 && (
                <div className="mt-2.5 space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
                  {m.actionCards.slice(0, 8).map((card, i) => {
                    if (card.kind === 'process') {
                      return (
                        <div
                          key={`p-${card.pid}-${i}`}
                          className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-[11px]"
                          style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold truncate">
                              <Cpu size={10} className="inline mr-1 text-emerald-400" />
                              {card.name} <span className="opacity-60">PID {card.pid}</span>
                            </div>
                            <div className="font-mono text-[10px] opacity-65">
                              CPU {card.cpu.toFixed(1)}% · 内存 {card.memMb.toFixed(1)} MB
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => jumpToProcess(card.pid)}
                              className="btn-ghost px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                            >
                              定位
                            </button>
                            <button
                              onClick={() => void handleKillProcess(card.pid, card.name)}
                              className="rounded px-1.5 py-0.5 text-[10.5px] text-red-400 hover:bg-red-500/15 cursor-pointer"
                            >
                              结束
                            </button>
                          </div>
                        </div>
                      );
                    }
                    if (card.kind === 'port') {
                      return (
                        <div
                          key={`pt-${card.localPort}-${card.pid}-${i}`}
                          className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-[11px]"
                          style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold truncate">
                              <Network size={10} className="inline mr-1" style={{ color: 'var(--accent)' }} />
                              {card.protocol} :{card.localPort} <span className="opacity-65">{card.state}</span>
                            </div>
                            <div className="font-mono text-[10px] opacity-65 truncate">
                              {card.processName || '未知'} (PID {card.pid})
                            </div>
                          </div>
                          {card.pid > 0 && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => jumpToProcess(card.pid)}
                                className="btn-ghost px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                              >
                                PID
                              </button>
                              <button
                                onClick={() => void handleKillProcess(card.pid, card.processName || '进程', card.localPort)}
                                className="rounded px-1.5 py-0.5 text-[10.5px] text-red-400 hover:bg-red-500/15 cursor-pointer"
                              >
                                释放
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    }
                    const running = card.status.toLowerCase().includes('running');
                    return (
                      <div
                        key={`sv-${card.name}-${i}`}
                        className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-[11px]"
                        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold truncate">
                            <Wrench size={10} className="inline mr-1 text-amber-400" />
                            {card.name}
                          </div>
                          <div className="text-[10px] opacity-65 truncate">
                            {card.displayName} · {running ? '运行中' : card.status}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => setActivePage('system-services')}
                            className="btn-ghost px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                          >
                            查看
                          </button>
                          <button
                            onClick={() => void handleControlService(card.name, card.displayName, running ? 'stop' : 'start')}
                            className="rounded px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                            style={{ color: running ? '#f87171' : '#34d399' }}
                          >
                            {running ? '停止' : '启动'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {m.role === 'assistant' && !m.isError && m.latencyMs !== undefined && (
                <div className="mt-1.5 text-[10px] font-mono opacity-45 text-right">
                  {m.model ? `${m.model} · ` : ''}{m.latencyMs} ms
                </div>
              )}
            </div>
          </div>
        ))}

        {sending && (
          <div className="flex items-center gap-2 text-[11.5px] opacity-75 px-1">
            <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />
            AI 正在思考并按需调用本机只读工具...
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div
        className="p-2.5 shrink-0 space-y-1.5"
        style={{ background: 'var(--bg-sidebar)', borderTop: '1px solid var(--border)' }}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendPrompt(input);
              }
            }}
            placeholder={
              showSshCtx
                ? '描述你想在 Linux/SSH 上执行的命令或报错...'
                : showDbCtx
                  ? `描述你想查的 SQL，或直接问本机进程/端口...`
                  : '例：帮我找占内存最高的进程 / 查 8080 端口'
            }
            className="input-field flex-1 resize-none px-2.5 py-2 text-[12px] leading-snug"
          />
          <button
            disabled={sending || !input.trim()}
            onClick={() => void sendPrompt(input)}
            className="btn-accent flex h-9 w-9 shrink-0 items-center justify-center rounded-md cursor-pointer disabled:opacity-45"
            title="发送 (Enter)"
          >
            <Send size={14} />
          </button>
        </div>
        <div className="flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
          <span>Enter 发送 · Shift+Enter 换行 · Ctrl+J 收起</span>
          <span>写操作仅建议，不自动执行</span>
        </div>
      </div>
      </aside>
    </>
  );
};
