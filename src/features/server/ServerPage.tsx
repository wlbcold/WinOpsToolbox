import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Columns2,
  CopyPlus,
  Edit3,
  Fingerprint,
  Folder,
  FolderOpen,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Server,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { EmptyState, EnvBadge } from '@/components/Common';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type {
  CommandFavorite,
  KnownHostRecord,
  RemoteServerStats,
  ServerProfile,
} from '@/lib/types';
import { ServerModal, type ServerFormState } from './ServerModal';
import { SshTerminalPane } from './SshTerminalPane';
import { SftpBrowser } from './SftpBrowser';

const BUILTIN_QUICK_CMDS = [
  { name: '磁盘', command: 'df -h' },
  { name: '内存', command: 'free -h' },
  { name: '负载', command: 'uptime' },
  { name: '进程', command: 'ps aux --sort=-%mem | head -n 15' },
  { name: '端口', command: 'ss -tulnp' },
  { name: '容器', command: 'docker ps' },
];

export const ServerPage: React.FC = () => {
  const { pushToast, confirm, setAiSshContext, setAiSshBridge } = useAppStore();
  const [servers, setServers] = useState<ServerProfile[]>([]);
  const [knownHosts, setKnownHosts] = useState<KnownHostRecord[]>([]);
  const [cmdFavs, setCmdFavs] = useState<CommandFavorite[]>([]);
  const [sideTab, setSideTab] = useState<'sessions' | 'commands' | 'hosts'>('sessions');
  const [search, setSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const sshListResize = useResizableWidth('winops_ssh_list_width_v1', 264, 190, 520, 'left');

  const [selectedServerId, setSelectedServerId] = useState('');
  const [sessions, setSessions] = useState<{ id: string; server: ServerProfile }[]>([]);
  const [activeSessionId, setActiveSessionId] = useState('');
  const [splitPaneMode, setSplitPaneMode] = useState(false);
  const [secondarySessionId, setSecondarySessionId] = useState('');
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastCmd, setBroadcastCmd] = useState('');
  const [fullSftpMode, setFullSftpMode] = useState(false);

  // FinalShell-style integrated panels
  const [showBottomSftp, setShowBottomSftp] = useState(true);
  const [showStatsBar, setShowStatsBar] = useState(false);
  const [sftpSplitPct, setSftpSplitPct] = useState(34);
  const [stats, setStats] = useState<RemoteServerStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const [modalState, setModalState] = useState<ServerFormState | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; server: ServerProfile } | null>(null);
  const [newCmdName, setNewCmdName] = useState('');
  const [newCmdText, setNewCmdText] = useState('');
  const splitRef = useRef<HTMLDivElement>(null);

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

  const loadAll = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const [srvList, hostList, favList] = await Promise.all([
        api.listServers(),
        api.listKnownHosts(),
        api.listCommandFavorites(),
      ]);
      setServers(srvList);
      setKnownHosts(hostList);
      setCmdFavs(favList);
      if (srvList.length > 0 && !selectedServerId) {
        setSelectedServerId(srvList[0].id);
      }
    } catch (e) {
      pushToast({ type: 'error', title: '加载 SSH 数据失败', detail: String(e) });
    }
  }, [pushToast, selectedServerId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeServer = activeSession
    ? servers.find((x) => x.id === activeSession.server.id) ?? activeSession.server
    : servers.find((s) => s.id === selectedServerId) ?? null;

  useEffect(() => {
    if (activeServer) {
      setAiSshContext({
        name: activeServer.name,
        host: activeServer.host,
        port: activeServer.port,
        username: activeServer.username,
      });
    } else {
      setAiSshContext(null);
    }
  }, [activeServer?.id, activeServer?.name, activeServer?.host, activeServer?.port, activeServer?.username, setAiSshContext]);

  useEffect(() => {
    setAiSshBridge({
      sendToTerminal: (rawCmd: string) => {
        const cleaned = rawCmd.replace(/[\r\n]+$/, '');
        if (!cleaned.trim()) return;
        if (cleaned.includes('\n') || cleaned.includes('\r')) {
          void copyToClipboard(cleaned);
          pushToast({
            type: 'warning',
            title: '检测到多行脚本，已改为复制到剪贴板',
            detail: '为防止前几行自动回车执行，请检查后再粘贴到终端',
          });
          return;
        }
        if (!activeSessionId) {
          void copyToClipboard(cleaned);
          pushToast({ type: 'warning', title: '当前无活动 SSH 终端，已复制命令' });
          return;
        }
        setFullSftpMode(false);
        void api
          .sshSendInput(activeSessionId, cleaned)
          .then(() => {
            pushToast({ type: 'success', title: '已填入终端输入行（未按回车，请确认后执行）' });
          })
          .catch((e) => {
            pushToast({ type: 'error', title: '填入终端失败', detail: String(e) });
          });
      },
      fillBroadcast: (rawCmd: string) => {
        const cleaned = rawCmd.replace(/[\r\n]+$/, '');
        if (!cleaned.trim()) return;
        if (cleaned.includes('\n') || cleaned.includes('\r')) {
          void copyToClipboard(cleaned);
          pushToast({
            type: 'warning',
            title: '多行脚本不能直接填入单行广播框，已复制',
          });
          return;
        }
        if (sessions.length === 0) {
          void copyToClipboard(cleaned);
          pushToast({ type: 'warning', title: '请先打开至少一个 SSH 终端会话，已复制命令' });
          return;
        }
        setFullSftpMode(false);
        setBroadcastOpen(true);
        setBroadcastCmd(cleaned);
        pushToast({ type: 'info', title: '已填入广播框（未发送，请检查后回车）' });
      },
      saveQuickCmd: async (rawCmd: string) => {
        const cleaned = rawCmd.trim();
        if (!cleaned) return;
        try {
          const name = cleaned.length > 18 ? `${cleaned.slice(0, 18)}…` : cleaned;
          await api.saveCommandFavorite({
            name,
            command: cleaned,
            description: 'AI 生成命令',
            riskLevel: 'readonly',
          });
          setCmdFavs(await api.listCommandFavorites());
          pushToast({ type: 'success', title: '已保存到 SSH 快捷命令' });
        } catch (e) {
          pushToast({ type: 'error', title: '保存快捷命令失败', detail: String(e) });
        }
      },
    });
  }, [activeSessionId, sessions.length, pushToast, setAiSshBridge]);

  const existingGroups = useMemo(
    () => Array.from(new Set(['默认分组', ...servers.map((s) => s.groupName || '默认分组')])),
    [servers],
  );

  const groupedServers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, ServerProfile[]>();
    for (const s of servers) {
      if (
        q &&
        !s.name.toLowerCase().includes(q) &&
        !s.host.toLowerCase().includes(q) &&
        !s.username.toLowerCase().includes(q) &&
        !s.groupName.toLowerCase().includes(q)
      ) {
        continue;
      }
      const g = s.groupName || '默认分组';
      const arr = map.get(g) ?? [];
      arr.push(s);
      map.set(g, arr);
    }
    return Array.from(map.entries());
  }, [servers, search]);

  const openTerminal = (srv: ServerProfile) => {
    const id = `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setSessions((prev) => [...prev, { id, server: srv }]);
    setActiveSessionId(id);
    setSelectedServerId(srv.id);
    setFullSftpMode(false);
  };

  const handleSaveServer = async (form: ServerFormState, connectNow: boolean) => {
    if (!form.name?.trim() || !form.host?.trim()) {
      pushToast({ type: 'warning', title: '请填写会话名称和主机地址' });
      return;
    }
    try {
      const saved = await api.saveServer({
        id: form.id,
        groupName: form.groupName?.trim() || '默认分组',
        name: form.name.trim(),
        envTag: form.envTag || 'DEV',
        host: form.host.trim(),
        port: Number(form.port) || 22,
        username: form.username?.trim() || 'root',
        authType: form.authType || 'password',
        keyPath: form.keyPath || '',
        password: form.password || undefined,
        notes: form.notes || '',
        jumpServerId: form.jumpServerId || '',
      });
      setModalState(null);
      await loadAll();
      // Keep open tabs synced with edited server metadata
      setSessions((prev) => prev.map((s) => (s.server.id === saved.id ? { ...s, server: saved } : s)));
      setSelectedServerId(saved.id);
      pushToast({ type: 'success', title: `已保存会话「${saved.name}」` });
      if (connectNow) openTerminal(saved);
    } catch (e) {
      pushToast({ type: 'error', title: '保存失败', detail: String(e) });
    }
  };

  const handleDuplicate = (srv: ServerProfile) => {
    setModalState({
      ...srv,
      id: undefined,
      name: `${srv.name} (副本)`,
      password: '',
      hasPassword: false,
    });
  };

  const handleDelete = async (srv: ServerProfile) => {
    const ok = await confirm({
      title: `删除会话「${srv.name}」`,
      message: `将移除 ${srv.host}:${srv.port} 的本地配置及保存的凭据。`,
      danger: true,
      confirmLabel: '删除',
    });
    if (!ok) return;
    await api.deleteServer(srv.id);
    setSessions((prev) => prev.filter((s) => s.server.id !== srv.id));
    await loadAll();
  };

  const sendQuickCmd = (command: string) => {
    if (!activeSessionId) {
      pushToast({ type: 'warning', title: '请先打开一个 SSH 终端会话' });
      return;
    }
    void api.sshSendInput(activeSessionId, `${command}\n`).catch(() => {});
  };

  const handleBroadcastSend = async () => {
    const cmd = broadcastCmd;
    if (!cmd.trim() || sessions.length === 0) return;
    setBroadcastCmd('');
    const results = await Promise.allSettled(
      sessions.map((s) => api.sshSendInput(s.id, `${cmd}\n`)),
    );
    const failCount = results.filter((r) => r.status === 'rejected').length;
    if (failCount > 0) {
      pushToast({ type: 'warning', title: `广播已发送（${failCount} 个会话写入失败）` });
    }
  };

  const refreshStats = useCallback(async () => {
    if (!activeServer || !isTauriEnv()) return;
    setStatsLoading(true);
    try {
      setStats(await api.sshGetServerStats(activeServer.id));
    } catch (e) {
      pushToast({ type: 'warning', title: '采集远程状态失败（堡垒机可能不支持独立 exec 通道）', detail: String(e) });
    } finally {
      setStatsLoading(false);
    }
  }, [activeServer, pushToast]);

  useEffect(() => {
    if (showStatsBar && activeServer) void refreshStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showStatsBar, activeServer?.id]);

  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = splitRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const fromBottom = ((rect.bottom - ev.clientY) / rect.height) * 100;
      setSftpSplitPct(Math.max(18, Math.min(68, fromBottom)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Xshell-style Session Manager Sidebar */}
      <aside
        className="flex shrink-0 flex-col overflow-hidden"
        style={{ width: sshListResize.width, background: 'var(--bg-sidebar)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2.5 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          <span className="text-[12.5px] font-semibold flex items-center gap-1.5">
            <Server size={14} style={{ color: 'var(--accent)' }} /> 会话管理器
          </span>
          <button
            onClick={() =>
              setModalState({
                groupName: '默认分组',
                envTag: 'DEV',
                port: 22,
                username: 'root',
                authType: 'password',
              })
            }
            className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium cursor-pointer"
          >
            <Plus size={12} /> 新建
          </button>
        </div>

        {/* Sub tabs */}
        <div className="flex border-b text-[11px] shrink-0" style={{ borderColor: 'var(--border)' }}>
          {(
            [
              ['sessions', '会话', Server],
              ['commands', '快捷命令', Zap],
              ['hosts', '指纹', Fingerprint],
            ] as const
          ).map(([id, label, Icon]) => {
            const act = sideTab === id;
            return (
              <button
                key={id}
                onClick={() => setSideTab(id)}
                className="flex flex-1 items-center justify-center gap-1 py-2 transition cursor-pointer"
                style={{
                  color: act ? 'var(--accent)' : 'var(--text-secondary)',
                  borderBottom: `2px solid ${act ? 'var(--accent)' : 'transparent'}`,
                }}
              >
                <Icon size={12} /> {label}
              </button>
            );
          })}
        </div>

        {sideTab === 'sessions' && (
          <>
            <div className="p-2 shrink-0">
              <div className="relative">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索会话 / IP / 用户名..."
                  className="input-field w-full pl-7 pr-2 py-1 text-[11.5px]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-2">
              {groupedServers.length === 0 ? (
                <div className="py-10 px-3 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  {isTauriEnv() ? '暂无会话，点击右上角「新建」添加。' : '预览模式：打包为 .exe 后可使用真实 SSH/SFTP。'}
                </div>
              ) : (
                groupedServers.map(([group, list]) => {
                  const collapsed = collapsedGroups.has(group);
                  return (
                    <div key={group}>
                      <button
                        onClick={() =>
                          setCollapsedGroups((prev) => {
                            const n = new Set(prev);
                            if (collapsed) n.delete(group);
                            else n.add(group);
                            return n;
                          })
                        }
                        className="flex w-full items-center gap-1.5 px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wide hover:text-[var(--text-primary)] cursor-pointer"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <Folder size={12} className="text-amber-400/90" />
                        <span className="truncate flex-1 text-left">{group}</span>
                        <span className="font-mono text-[10px] opacity-60">{list.length}</span>
                      </button>

                      {!collapsed && (
                        <div className="space-y-1.5 mt-1">
                          {list.map((srv) => {
                            const selected = srv.id === selectedServerId;
                            return (
                              <div
                                key={srv.id}
                                onClick={() => setSelectedServerId(srv.id)}
                                onDoubleClick={() => openTerminal(srv)}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setSelectedServerId(srv.id);
                                  setCtx({
                                    x: Math.min(window.innerWidth - 190, e.clientX),
                                    y: Math.min(window.innerHeight - 250, e.clientY),
                                    server: srv,
                                  });
                                }}
                                className="rounded-[var(--radius-sm)] p-2.5 cursor-pointer transition"
                                style={{
                                  background: selected ? 'var(--accent-soft)' : 'var(--bg-editor)',
                                  border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
                                }}
                                title="双击直接打开终端，右键查看更多操作"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[12.5px] font-semibold truncate">{srv.name}</span>
                                  <EnvBadge env={srv.envTag} />
                                </div>
                                <div
                                  className="mt-1 font-mono text-[10.5px] truncate"
                                  style={{ color: 'var(--text-secondary)' }}
                                  title={`${srv.username}@${srv.host}:${srv.port}`}
                                >
                                  {srv.username}@{srv.host}:{srv.port}
                                </div>
                                <div className="mt-2 flex items-center gap-1">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openTerminal(srv);
                                    }}
                                    className="btn-accent flex-1 py-1 text-[11px] font-medium cursor-pointer"
                                  >
                                    连接
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setModalState({ ...srv, password: '' });
                                    }}
                                    className="btn-ghost p-1 cursor-pointer"
                                    title="编辑会话"
                                  >
                                    <Edit3 size={12} />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDuplicate(srv);
                                    }}
                                    className="btn-ghost p-1 cursor-pointer"
                                    title="复制会话"
                                  >
                                    <CopyPlus size={12} />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedServerId(srv.id);
                                      setFullSftpMode(true);
                                    }}
                                    className="btn-ghost px-1.5 py-1 text-[10.5px] cursor-pointer"
                                    title="独立打开 SFTP"
                                  >
                                    SFTP
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleDelete(srv);
                                    }}
                                    className="btn-ghost p-1 text-red-400 cursor-pointer"
                                    title="删除会话"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {sideTab === 'commands' && (
          <div className="flex flex-1 flex-col min-h-0 p-2 gap-2">
            <div className="space-y-1.5 shrink-0 pb-2 border-b" style={{ borderColor: 'var(--border)' }}>
              <input value={newCmdName} onChange={(e) => setNewCmdName(e.target.value)} placeholder="命令名称（如：重启 Nginx）" className="input-field w-full px-2.5 py-1 text-[11.5px]" />
              <input value={newCmdText} onChange={(e) => setNewCmdText(e.target.value)} placeholder="命令内容（如：systemctl restart nginx）" className="input-field w-full px-2.5 py-1 font-mono text-[11.5px]" />
              <button
                onClick={async () => {
                  if (!newCmdName.trim() || !newCmdText.trim()) return;
                  await api.saveCommandFavorite({ name: newCmdName.trim(), command: newCmdText.trim(), description: '', riskLevel: 'readonly' });
                  setNewCmdName('');
                  setNewCmdText('');
                  setCmdFavs(await api.listCommandFavorites());
                }}
                className="btn-accent w-full py-1 text-[11.5px] cursor-pointer"
              >
                + 添加到快捷命令
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5">
              {cmdFavs.map((f) => (
                <div key={f.id} className="rounded-md p-2" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12px] font-medium truncate">{f.name}</span>
                    <div className="flex gap-1">
                      <button onClick={() => sendQuickCmd(f.command)} className="text-emerald-400 hover:opacity-80 cursor-pointer" title="发送到当前终端">
                        <Play size={12} fill="currentColor" />
                      </button>
                      <button
                        onClick={async () => {
                          await api.deleteCommandFavorite(f.id);
                          setCmdFavs(await api.listCommandFavorites());
                        }}
                        className="text-red-400 opacity-65 hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="font-mono text-[10.5px] opacity-70 truncate mt-0.5">{f.command}</div>
                </div>
              ))}
              {cmdFavs.length === 0 && (
                <div className="py-6 text-center text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  添加常用命令后，点击 ▶ 可直接发送到当前终端执行
                </div>
              )}
            </div>
          </div>
        )}

        {sideTab === 'hosts' && (
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {knownHosts.map((kh) => (
              <div key={`${kh.host}:${kh.port}`} className="rounded-md p-2 text-[11px]" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono font-semibold truncate">{kh.host}:{kh.port}</span>
                  <button
                    onClick={async () => {
                      await api.removeKnownHost(kh.host, kh.port);
                      setKnownHosts(await api.listKnownHosts());
                      pushToast({ type: 'info', title: '已移除主机指纹缓存' });
                    }}
                    className="text-red-400 opacity-65 hover:opacity-100 cursor-pointer"
                    title="移除（下次连接重新校验）"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="text-[10px] opacity-60 mt-0.5">{kh.keyType}</div>
                <div className="font-mono text-[9.5px] break-all opacity-75 mt-0.5">{kh.fingerprint}</div>
              </div>
            ))}
            {knownHosts.length === 0 && (
              <div className="py-8 text-center text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                暂无已信任的 SSH 主机指纹
              </div>
            )}
          </div>
        )}
      </aside>
      <ResizeHandle
        onMouseDown={sshListResize.onMouseDown}
        onDoubleClick={sshListResize.reset}
        title="左右拖拽调整会话列表宽度（双击恢复默认）"
      />

      {/* Main Xshell / FinalShell Workspace */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Session Tab Bar */}
        <div
          className="flex items-center justify-between gap-2 px-2 pt-1.5 shrink-0"
          style={{ background: 'var(--bg-sidebar)', borderBottom: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-1 overflow-x-auto min-w-0">
            {sessions.map((s) => {
              const act = !fullSftpMode && s.id === activeSessionId;
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    setActiveSessionId(s.id);
                    setSelectedServerId(s.server.id);
                    setFullSftpMode(false);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      const next = sessions.filter((x) => x.id !== s.id);
                      setSessions(next);
                      if (activeSessionId === s.id) setActiveSessionId(next[0]?.id ?? '');
                    }
                  }}
                  title="中键点击关闭会话标签"
                  className="flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-[12px] cursor-pointer whitespace-nowrap transition"
                  style={{
                    background: act ? 'var(--bg-editor)' : 'transparent',
                    color: act ? 'var(--text-primary)' : 'var(--text-secondary)',
                    border: act ? '1px solid var(--border)' : '1px solid transparent',
                    borderBottomColor: act ? 'var(--bg-editor)' : 'transparent',
                    marginBottom: -1,
                  }}
                >
                  <Terminal size={12} style={{ color: act ? 'var(--accent)' : 'inherit' }} />
                  <span>{s.server.name}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = sessions.filter((x) => x.id !== s.id);
                      setSessions(next);
                      if (activeSessionId === s.id) setActiveSessionId(next[0]?.id ?? '');
                    }}
                    className="opacity-50 hover:opacity-100 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
            {activeServer && (
              <button
                onClick={() => setFullSftpMode(true)}
                className="flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-[12px] cursor-pointer whitespace-nowrap"
                style={{
                  background: fullSftpMode ? 'var(--bg-surface)' : 'transparent',
                  color: fullSftpMode ? 'var(--accent)' : 'var(--text-secondary)',
                  border: fullSftpMode ? '1px solid var(--border)' : '1px solid transparent',
                  borderBottomColor: fullSftpMode ? 'var(--bg-surface)' : 'transparent',
                  marginBottom: -1,
                }}
              >
                <FolderOpen size={12} /> SFTP ({activeServer.name})
              </button>
            )}
          </div>
          {!fullSftpMode && sessions.length > 0 && (
            <div className="flex items-center gap-1 pb-1 shrink-0">
              {splitPaneMode && sessions.length >= 2 && (
                <select
                  value={secondarySessionId || sessions.find((s) => s.id !== activeSessionId)?.id || ''}
                  onChange={(e) => setSecondarySessionId(e.target.value)}
                  className="input-field px-1.5 py-0.5 text-[11px] max-w-[130px]"
                  title="选择右侧分屏会话"
                >
                  {sessions
                    .filter((s) => s.id !== activeSessionId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        右: {s.server.name}
                      </option>
                    ))}
                </select>
              )}
              <button
                onClick={() => {
                  const next = !splitPaneMode;
                  setSplitPaneMode(next);
                  if (next && sessions.length >= 2) {
                    const other = sessions.find((s) => s.id !== activeSessionId);
                    if (other) setSecondarySessionId(other.id);
                  }
                }}
                className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap"
                style={{
                  color: splitPaneMode ? 'var(--accent)' : undefined,
                  borderColor: splitPaneMode ? 'var(--accent)' : undefined,
                }}
                title="左右双分屏查看两个终端"
              >
                <Columns2 size={12} /> 分屏
              </button>
              <button
                onClick={() => setBroadcastOpen((v) => !v)}
                className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap"
                style={{
                  color: broadcastOpen ? '#fbbf24' : undefined,
                  borderColor: broadcastOpen ? '#f59e0b' : undefined,
                }}
                title="向所有已打开终端同时广播命令"
              >
                <Radio size={12} /> 广播 ({sessions.length})
              </button>
            </div>
          )}
        </div>

        {/* Workspace Content */}
        {fullSftpMode && activeServer ? (
          <div className="flex-1 min-h-0 overflow-hidden">
            <SftpBrowser server={activeServer} />
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyState
              icon={<Terminal size={24} />}
              title="Xshell / FinalShell 风格终端"
              description="双击左侧会话直接连接（支持 password、JumpServer keyboard-interactive 与私钥认证），内置底部 SFTP 与在线文件编辑、快捷命令栏及远程状态监控。"
            />
          </div>
        ) : (
          <div ref={splitRef} className="flex flex-1 flex-col min-h-0 overflow-hidden">
            {/* Optional FinalShell Remote Resource Strip */}
            {showStatsBar && activeServer && (
              <div
                className="flex flex-wrap items-center gap-4 px-3 py-1.5 text-[11px] shrink-0"
                style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)' }}
              >
                <Activity size={13} style={{ color: 'var(--accent)' }} />
                {stats ? (
                  <>
                    <span className="font-mono"><strong>{stats.hostname}</strong> ({stats.cpuCores}C)</span>
                    <span className="font-mono">负载 <strong style={{ color: 'var(--accent)' }}>{stats.loadAvg}</strong></span>
                    <span className="font-mono">内存 <strong className="text-emerald-400">{stats.memPercent.toFixed(1)}%</strong> ({stats.memUsedMb}/{stats.memTotalMb} MB)</span>
                    <span className="font-mono">磁盘 / <strong>{stats.diskPercent}</strong> ({stats.diskUsed}/{stats.diskTotal})</span>
                    <span className="opacity-70">{stats.uptime}</span>
                  </>
                ) : (
                  <span style={{ color: 'var(--text-secondary)' }}>{statsLoading ? '正在采集...' : '暂无数据'}</span>
                )}
                <button onClick={() => void refreshStats()} className="ml-auto btn-ghost p-1 cursor-pointer" title="刷新远程状态">
                  <RefreshCw size={11} className={statsLoading ? 'animate-spin' : ''} />
                </button>
              </div>
            )}

            {/* Terminal Pane(s) — supports side-by-side 2-pane split view */}
            {(() => {
              const effRightId =
                splitPaneMode && sessions.length >= 2
                  ? (sessions.some((s) => s.id === secondarySessionId && s.id !== activeSessionId)
                      ? secondarySessionId
                      : sessions.find((s) => s.id !== activeSessionId)?.id ?? '')
                  : '';
              const isSplit = Boolean(effRightId);
              return (
                <div className={isSplit ? 'relative flex-1 min-h-[180px] grid grid-cols-2 gap-px overflow-hidden' : 'relative flex-1 min-h-[180px] overflow-hidden'} style={isSplit ? { background: 'var(--border)' } : undefined}>
                  {sessions.map((s) => {
                    const visible = s.id === activeSessionId || s.id === effRightId;
                    return (
                      <div key={s.id} className={visible ? 'h-full w-full min-w-0 min-h-0 overflow-hidden' : 'hidden'}>
                        <SshTerminalPane
                          sessionId={s.id}
                          server={servers.find((x) => x.id === s.server.id) ?? s.server}
                          showSftp={showBottomSftp}
                          showStats={showStatsBar}
                          onToggleSftp={() => setShowBottomSftp((v) => !v)}
                          onToggleStats={() => setShowStatsBar((v) => !v)}
                          onEditServer={() => setModalState({ ...(servers.find((x) => x.id === s.server.id) ?? s.server), password: '' })}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Broadcast Command Bar */}
            {broadcastOpen && (
              <div
                className="flex items-center gap-2 px-2.5 py-1.5 shrink-0"
                style={{ background: 'rgba(245,158,11,0.12)', borderTop: '1px solid rgba(245,158,11,0.4)' }}
              >
                <Radio size={12} className="text-amber-400 shrink-0" />
                <span className="text-[11px] font-medium text-amber-300 shrink-0">
                  广播至全部 {sessions.length} 个会话
                </span>
                <input
                  value={broadcastCmd}
                  onChange={(e) => setBroadcastCmd(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleBroadcastSend();
                  }}
                  placeholder="输入命令并按回车同步发送到所有已打开的 SSH 终端..."
                  className="input-field flex-1 px-2.5 py-1 font-mono text-[11.5px]"
                />
                <button
                  onClick={() => void handleBroadcastSend()}
                  disabled={!broadcastCmd.trim()}
                  className="btn-accent flex items-center gap-1 px-3 py-1 text-[11.5px] cursor-pointer disabled:opacity-45"
                >
                  <Send size={11} /> 发送
                </button>
              </div>
            )}

            {/* Quick Command Bar */}
            <div
              className="flex items-center gap-1.5 overflow-x-auto px-2.5 py-1 shrink-0"
              style={{ background: 'var(--bg-sidebar)', borderTop: '1px solid var(--border)' }}
            >
              <Zap size={11} style={{ color: 'var(--accent)' }} className="shrink-0" />
              {BUILTIN_QUICK_CMDS.map((c) => (
                <button
                  key={c.name}
                  onClick={() => sendQuickCmd(c.command)}
                  className="btn-ghost px-2 py-0.5 text-[10.5px] font-mono whitespace-nowrap cursor-pointer"
                  title={`发送: ${c.command}`}
                >
                  {c.name}
                </button>
              ))}
              {cmdFavs.map((f) => (
                <button
                  key={f.id}
                  onClick={() => sendQuickCmd(f.command)}
                  className="rounded px-2 py-0.5 text-[10.5px] whitespace-nowrap cursor-pointer"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--border)' }}
                  title={`发送: ${f.command}`}
                >
                  {f.name}
                </button>
              ))}
            </div>

            {/* FinalShell-style Bottom Docked SFTP Panel */}
            {showBottomSftp && activeServer && (
              <>
                <div
                  onMouseDown={startSplitDrag}
                  className="h-1.5 shrink-0 cursor-row-resize hover:bg-[var(--accent)] transition"
                  style={{ background: 'var(--border)' }}
                  title="拖动调整终端与底部 SFTP 高度"
                />
                <div style={{ height: `${sftpSplitPct}%` }} className="min-h-[120px] overflow-hidden">
                  <SftpBrowser server={activeServer} compact />
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Right-click Session Context Menu */}
      {ctx && (
        <div
          className="fixed z-50 w-44 rounded-lg p-1 shadow-2xl text-[12px]"
          style={{ left: ctx.x, top: ctx.y, background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => { openTerminal(ctx.server); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <Terminal size={12} /> 连接终端
          </button>
          <button onClick={() => { setSelectedServerId(ctx.server.id); setFullSftpMode(true); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <FolderOpen size={12} /> 打开 SFTP
          </button>
          <button onClick={() => { setModalState({ ...ctx.server, password: '' }); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <Edit3 size={12} /> 编辑会话属性
          </button>
          <button onClick={() => { handleDuplicate(ctx.server); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <CopyPlus size={12} /> 复制会话
          </button>
          <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
          <button onClick={() => { void handleDelete(ctx.server); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-red-400 hover:bg-[var(--hover-bg)] cursor-pointer">
            <Trash2 size={12} /> 删除会话
          </button>
        </div>
      )}

      {/* Session Add/Edit Modal */}
      {modalState && (
        <ServerModal
          initial={modalState}
          existingGroups={existingGroups}
          servers={servers}
          onClose={() => setModalState(null)}
          onSave={handleSaveServer}
        />
      )}
    </div>
  );
};
