import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  ClipboardList,
  Copy,
  CornerLeftUp,
  Download,
  FileText,
  FolderOpen,
  GitCompare,
  Globe,
  HardDrive,
  History,
  ListChecks,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard, downloadTextFile, formatBytes, formatTimeShort } from '@/lib/format';
import { EnvBadge } from '@/components/Common';
import { computeLineDiff } from '@/features/devtools/extraUtils';
import { useAppStore } from '@/store/useAppStore';
import type {
  DiskUsageNode,
  EnvVarEntry,
  HostsBackupItem,
  HostsProfile,
  OperationLogItem,
  ScheduledTaskItem,
  StartupItem,
} from '@/lib/types';

type OpsTab = 'hosts' | 'env' | 'startup' | 'disk' | 'logs' | 'proxy' | 'audit';

export const OpsToolsPage: React.FC<{ disks?: string[] }> = ({ disks = [] }) => {
  const { opsNavRequest, clearOpsNavRequest } = useAppStore();
  const [tab, setTab] = useState<OpsTab>('hosts');
  const [externalDiskNav, setExternalDiskNav] = useState<{ path: string; seq: number } | null>(null);

  useEffect(() => {
    if (!opsNavRequest) return;
    setTab(opsNavRequest.tab);
    if (opsNavRequest.tab === 'disk' && opsNavRequest.diskPath) {
      setExternalDiskNav({ path: opsNavRequest.diskPath, seq: opsNavRequest.seq });
    }
    clearOpsNavRequest();
  }, [opsNavRequest, clearOpsNavRequest]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 shrink-0">
        <div>
          <h1 className="text-[19px] font-semibold">Windows 运维工具</h1>
          <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            Hosts 切换、环境变量 / PATH、启动项、磁盘分析、日志 Tail、系统代理快捷台与完整审计日志
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg p-1" style={{ background: 'var(--bg-sidebar)', border: '1px solid var(--border)' }}>
          {([
            ['hosts', 'Hosts 管理', FileText],
            ['env', '环境变量 / PATH', SlidersHorizontal],
            ['proxy', '代理与快捷台', Globe],
            ['startup', '启动项 / 任务', ListChecks],
            ['disk', '磁盘分析', HardDrive],
            ['logs', '日志 Tail', ScrollText],
            ['audit', '审计日志', ClipboardList],
          ] as const).map(([id, lbl, Icon]) => {
            const act = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] cursor-pointer whitespace-nowrap"
                style={{
                  background: act ? 'var(--accent-soft)' : 'transparent',
                  color: act ? 'var(--accent)' : 'var(--text-secondary)',
                  fontWeight: act ? 600 : 400,
                }}
              >
                <Icon size={13} /> {lbl}
              </button>
            );
          })}
        </div>
      </div>

      <div className="surface-card flex-1 min-h-0 overflow-hidden flex flex-col">
        {tab === 'hosts' && <HostsTab />}
        {tab === 'env' && <EnvVarsTab />}
        {tab === 'startup' && <StartupTab />}
        {tab === 'disk' && <DiskUsageTab disks={disks} externalNav={externalDiskNav} />}
        {tab === 'logs' && <LogTailTab />}
        {tab === 'proxy' && <ProxyConsoleTab />}
        {tab === 'audit' && <AuditLogsTab />}
      </div>
    </div>
  );
};

// ---------- 1. Hosts Multi-Profile Switcher ----------

const HostsTab: React.FC = () => {
  const { pushToast, confirm } = useAppStore();
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [profiles, setProfiles] = useState<HostsProfile[]>([]);
  const [backups, setBackups] = useState<HostsBackupItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [profileDraftOpen, setProfileDraftOpen] = useState(false);
  const [profileDraftName, setProfileDraftName] = useState('');
  const [showDiff, setShowDiff] = useState(false);
  const dirty = content !== savedContent;
  const diffLines = useMemo(
    () => (showDiff && dirty ? computeLineDiff(savedContent, content, false) : []),
    [showDiff, dirty, savedContent, content],
  );

  const loadAll = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const [raw, profs, baks] = await Promise.all([
        api.hostsReadFile(),
        api.hostsListProfiles(),
        api.hostsListBackups(),
      ]);
      setContent(raw);
      setSavedContent(raw);
      setProfiles(profs);
      setBackups(baks);
    } catch (e) {
      pushToast({ type: 'error', title: '加载 Hosts 失败', detail: String(e) });
    }
  }, [pushToast]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const handleApply = async (nextContent = content) => {
    setSaving(true);
    try {
      const bak = await api.hostsWriteFile(nextContent);
      setContent(nextContent);
      setSavedContent(nextContent);
      pushToast({ type: 'success', title: 'Hosts 已保存并刷新 DNS', detail: `已自动备份：${bak}` });
      setBackups(await api.hostsListBackups());
    } catch (e) {
      pushToast({ type: 'error', title: '保存 Hosts 失败', detail: String(e) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProfile = async () => {
    const name = profileDraftName.trim();
    if (!name) return;
    try {
      await api.hostsSaveProfile(null, name, content, false);
      setProfiles(await api.hostsListProfiles());
      setProfileDraftName('');
      setProfileDraftOpen(false);
      pushToast({ type: 'success', title: `已保存方案「${name}」` });
    } catch (e) {
      pushToast({ type: 'error', title: '保存方案失败', detail: String(e) });
    }
  };

  return (
    <div className="flex h-full min-h-0 gap-3 overflow-hidden">
      <aside className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto pr-1">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[12px] font-semibold">
            <span>已保存方案 ({profiles.length})</span>
            <button
              onClick={() => setProfileDraftOpen((v) => !v)}
              className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
            >
              <Plus size={11} /> 另存当前
            </button>
          </div>
          {profileDraftOpen && (
            <div className="flex items-center gap-1">
              <input
                autoFocus
                value={profileDraftName}
                onChange={(e) => setProfileDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveProfile();
                  if (e.key === 'Escape') {
                    setProfileDraftOpen(false);
                    setProfileDraftName('');
                  }
                }}
                placeholder="方案名（如：开发环境）"
                className="input-field flex-1 min-w-0 px-2 py-1 text-[11.5px]"
              />
              <button
                disabled={!profileDraftName.trim()}
                onClick={() => void handleSaveProfile()}
                className="btn-accent px-2 py-1 text-[11px] cursor-pointer disabled:opacity-45"
              >
                保存
              </button>
            </div>
          )}
          {profiles.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-1 rounded-md p-2" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              <button
                onClick={() => {
                  setContent(p.content);
                  pushToast({ type: 'info', title: `已载入方案「${p.name}」到编辑器`, detail: '确认无误后点击「保存并生效」写入 hosts' });
                }}
                className="flex-1 text-left text-[12px] truncate hover:text-[var(--accent)] cursor-pointer"
                title="点击载入预览（不会立即覆盖系统 hosts）"
              >
                {p.name}
              </button>
              <button
                onClick={async () => {
                  const ok = await confirm({ title: `应用方案「${p.name}」`, message: '将用该方案覆盖系统 hosts 文件（自动创建备份并刷新 DNS）。', confirmLabel: '确认应用' });
                  if (ok) void handleApply(p.content);
                }}
                className="btn-ghost px-1.5 py-0.5 text-[10.5px] cursor-pointer shrink-0"
                style={{ color: 'var(--accent)' }}
                title="确认后直接写入系统 hosts"
              >
                应用
              </button>
              <button
                onClick={async () => {
                  const ok = await confirm({ title: `删除方案「${p.name}」`, message: '仅删除方案记录，不影响当前 hosts 文件。', danger: true, confirmLabel: '删除' });
                  if (!ok) return;
                  await api.hostsDeleteProfile(p.id);
                  setProfiles(await api.hostsListProfiles());
                }}
                className="text-red-400 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-1 text-[12px] font-semibold">
            <History size={12} /> 自动备份 ({backups.length})
          </div>
          {backups.slice(0, 10).map((b) => (
            <button
              key={b.path}
              onClick={async () => {
                const raw = await api.hostsReadBackup(b.path);
                setContent(raw);
                pushToast({ type: 'info', title: `已载入备份 ${b.name}，点击保存即可回滚` });
              }}
              className="w-full rounded-md px-2 py-1.5 text-left text-[11px] font-mono hover:bg-[var(--hover-bg)] cursor-pointer"
              style={{ border: '1px solid var(--border)' }}
            >
              <div className="truncate">{b.name}</div>
              <div className="opacity-55">{b.modifiedAt}</div>
            </button>
          ))}
        </div>
      </aside>

      <div className="flex flex-1 flex-col min-w-0 min-h-0 gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-[11.5px] truncate" style={{ color: 'var(--text-secondary)' }}>
              C:\Windows\System32\drivers\etc\hosts（保存自动备份并 flushdns）
            </span>
            {dirty && (
              <span className="rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-300 shrink-0" style={{ background: 'rgba(245,158,11,0.16)' }}>
                未保存修改
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {dirty && (
              <>
                <button
                  onClick={() => setShowDiff((v) => !v)}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] cursor-pointer"
                  style={{ color: showDiff ? 'var(--accent)' : undefined, borderColor: showDiff ? 'var(--accent)' : undefined }}
                  title="对比当前系统 hosts 与编辑器预览差异"
                >
                  <GitCompare size={12} /> {showDiff ? '返回编辑' : '对比差异'}
                </button>
                <button
                  onClick={() => {
                    setContent(savedContent);
                    setShowDiff(false);
                  }}
                  className="btn-ghost px-2.5 py-1.5 text-[11.5px] cursor-pointer"
                  title="放弃当前编辑器中的未保存修改"
                >
                  还原
                </button>
              </>
            )}
            <button onClick={() => void loadAll()} className="btn-ghost p-1.5 cursor-pointer" title="重新读取"><RefreshCw size={13} /></button>
            <button disabled={saving} onClick={() => void handleApply()} className="btn-accent flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-50">
              <Save size={13} /> 保存并生效
            </button>
          </div>
        </div>
        {showDiff && dirty ? (
          <div className="flex-1 min-h-0 overflow-auto rounded-lg font-mono text-[12px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            {diffLines.map((l, i) => (
              <div
                key={i}
                className="flex px-2 py-0.5 whitespace-pre-wrap break-all"
                style={{
                  background:
                    l.kind === 'add' ? 'rgba(16,185,129,0.16)' : l.kind === 'del' ? 'rgba(239,68,68,0.16)' : 'transparent',
                  color:
                    l.kind === 'add' ? '#6ee7b7' : l.kind === 'del' ? '#fca5a5' : 'var(--text-primary)',
                }}
              >
                <span className="w-8 shrink-0 opacity-45 select-none">{l.leftNo ?? ''}</span>
                <span className="w-8 shrink-0 opacity-45 select-none">{l.rightNo ?? ''}</span>
                <span className="w-4 shrink-0 select-none font-bold">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}</span>
                <span className="flex-1">{l.text}</span>
              </div>
            ))}
          </div>
        ) : (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                void handleApply();
              }
            }}
            className="input-field flex-1 w-full p-3 font-mono text-[12.5px] leading-relaxed selectable resize-none"
            placeholder="# 127.0.0.1 local.dev"
          />
        )}
      </div>
    </div>
  );
};

// ---------- 2. Environment Variables & Line-by-Line PATH Editor ----------

const EnvVarsTab: React.FC = () => {
  const { pushToast, confirm } = useAppStore();
  const [scope, setScope] = useState<'User' | 'Machine'>('User');
  const [vars, setVars] = useState<EnvVarEntry[]>([]);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<EnvVarEntry | null>(null);
  const [pathRows, setPathRows] = useState<string[]>([]);
  const [pathExists, setPathExists] = useState<Record<string, boolean>>({});

  const loadVars = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      setVars(await api.envListVars());
    } catch (e) {
      pushToast({ type: 'error', title: '读取环境变量失败', detail: String(e) });
    }
  }, [pushToast]);

  useEffect(() => { void loadVars(); }, [loadVars]);

  const openEdit = async (entry: EnvVarEntry) => {
    setEditing({ ...entry });
    if (entry.name.toLowerCase() === 'path') {
      const rows = entry.value.split(';').filter((s) => s.trim() !== '');
      setPathRows(rows);
      const checked = await api.envCheckPaths(rows);
      const map: Record<string, boolean> = {};
      checked.forEach(([p, ok]) => { map[p] = ok; });
      setPathExists(map);
    } else {
      setPathRows([]);
    }
  };

  const filtered = vars.filter(
    (v) => v.scope === scope && (!search.trim() || v.name.toLowerCase().includes(search.toLowerCase()) || v.value.toLowerCase().includes(search.toLowerCase())),
  );

  const handleSaveEdit = async () => {
    if (!editing || !editing.name.trim()) return;
    const finalVal = editing.name.toLowerCase() === 'path' ? pathRows.filter((s) => s.trim()).join(';') : editing.value;
    try {
      await api.envSetVar(editing.scope, editing.name.trim(), finalVal);
      pushToast({ type: 'success', title: `已保存环境变量 ${editing.name}` });
      setEditing(null);
      await loadVars();
    } catch (e) {
      pushToast({ type: 'error', title: '保存失败', detail: String(e) });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {(['User', 'Machine'] as const).map((sc) => (
          <button
            key={sc}
            onClick={() => { setScope(sc); setEditing(null); }}
            className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer"
            style={{ color: scope === sc ? 'var(--accent)' : undefined, borderColor: scope === sc ? 'var(--accent)' : undefined }}
          >
            {sc === 'User' ? '用户变量 (HKCU)' : '系统变量 (HKLM)'}
          </button>
        ))}
        <div className="relative">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="筛选变量名或值..." className="input-field w-56 px-2.5 pr-7 py-1 text-[12px]" />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer" title="清空">
              <X size={12} />
            </button>
          )}
        </div>
        <button onClick={() => setEditing({ scope, name: '', value: '' })} className="btn-accent flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer">
          <Plus size={12} /> 新建变量
        </button>
        <button onClick={() => void loadVars()} className="ml-auto btn-ghost p-1.5 cursor-pointer"><RefreshCw size={13} /></button>
      </div>

      <div className="flex flex-1 min-h-0 gap-3 overflow-hidden">
        <div className="flex-1 overflow-auto rounded-lg" style={{ border: '1px solid var(--border)' }}>
          <table className="data-table">
            <thead><tr><th className="w-44">变量名</th><th>值</th><th className="w-20 text-right">操作</th></tr></thead>
            <tbody>
              {filtered.map((v) => {
                const selected = editing?.name === v.name && editing?.scope === v.scope;
                return (
                <tr
                  key={`${v.scope}-${v.name}`}
                  onClick={() => void openEdit(v)}
                  className="cursor-pointer"
                  style={{ background: selected ? 'var(--accent-soft)' : undefined }}
                >
                  <td className="font-mono font-semibold">{v.name}</td>
                  <td className="font-mono text-[11.5px] max-w-[420px] truncate">{v.value}</td>
                  <td className="text-right">
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const ok = await confirm({ title: `删除变量 ${v.name}`, message: `确认从 ${v.scope} 环境中删除？`, danger: true, confirmLabel: '删除' });
                        if (!ok) return;
                        try {
                          await api.envDeleteVar(v.scope, v.name);
                          await loadVars();
                        } catch (err) {
                          pushToast({ type: 'error', title: '删除失败', detail: String(err) });
                        }
                      }}
                      className="text-red-400 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    未匹配到环境变量
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {editing && (
          <div className="w-[46%] shrink-0 flex flex-col min-h-0 rounded-lg p-3 gap-2.5 overflow-hidden" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            <div className="flex items-center justify-between text-[12.5px] font-semibold">
              <span>编辑：{editing.name || '新变量'} ({editing.scope})</span>
              <button onClick={() => setEditing(null)} className="text-[11px] opacity-65 hover:opacity-100 cursor-pointer">关闭</button>
            </div>
            <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="变量名" className="input-field px-2.5 py-1.5 font-mono text-[12px]" />
            {editing.name.toLowerCase() === 'path' ? (
              <>
                <div className="flex items-center gap-2 text-[11px]">
                  <button onClick={() => setPathRows([...pathRows, ''])} className="btn-ghost px-2 py-0.5 cursor-pointer">+ 添加路径</button>
                  <button onClick={() => setPathRows(Array.from(new Set(pathRows.map((p) => p.trim()).filter(Boolean))))} className="btn-ghost px-2 py-0.5 cursor-pointer">去重</button>
                  <span className="opacity-60">
                    共 {pathRows.length} 项（失效 {pathRows.filter((p) => p.trim() && pathExists[p] === false).length} 项标红）
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto space-y-1">
                  {pathRows.map((p, idx) => {
                    const missing = p.trim() && pathExists[p] === false;
                    return (
                      <div key={idx} className="flex items-center gap-1">
                        <input
                          value={p}
                          onChange={(e) => setPathRows(pathRows.map((x, i) => (i === idx ? e.target.value : x)))}
                          className={`input-field flex-1 px-2 py-1 font-mono text-[11.5px] ${missing ? 'text-red-400 border-red-500/50' : ''}`}
                        />
                        <button disabled={idx === 0} onClick={() => { const n = [...pathRows]; [n[idx - 1], n[idx]] = [n[idx], n[idx - 1]]; setPathRows(n); }} className="opacity-60 hover:opacity-100 cursor-pointer"><ArrowUp size={12} /></button>
                        <button disabled={idx === pathRows.length - 1} onClick={() => { const n = [...pathRows]; [n[idx + 1], n[idx]] = [n[idx], n[idx + 1]]; setPathRows(n); }} className="opacity-60 hover:opacity-100 cursor-pointer"><ArrowDown size={12} /></button>
                        <button onClick={() => setPathRows(pathRows.filter((_, i) => i !== idx))} className="text-red-400 cursor-pointer"><Trash2 size={12} /></button>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <textarea value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} className="input-field flex-1 p-2.5 font-mono text-[12px] selectable resize-none" />
            )}
            <div className="flex justify-end">
              <button onClick={() => void handleSaveEdit()} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">保存变更</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------- 3. Startup Items & Scheduled Tasks ----------

const StartupTab: React.FC = () => {
  const { pushToast, confirm, openAiWithPrompt } = useAppStore();
  const [sub, setSub] = useState<'startup' | 'tasks'>('startup');
  const [startups, setStartups] = useState<StartupItem[]>([]);
  const [tasks, setTasks] = useState<ScheduledTaskItem[]>([]);
  const [query, setQuery] = useState('');

  const loadAll = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const [s, t] = await Promise.all([api.startupListItems(), api.tasksList()]);
      setStartups(s);
      setTasks(t);
    } catch (e) {
      pushToast({ type: 'error', title: '加载启动项/任务失败', detail: String(e) });
    }
  }, [pushToast]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const filteredStartups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return startups;
    return startups.filter(
      (it) => it.name.toLowerCase().includes(q) || it.command.toLowerCase().includes(q) || it.scope.toLowerCase().includes(q),
    );
  }, [startups, query]);

  const filteredTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter(
      (t) => t.name.toLowerCase().includes(q) || t.path.toLowerCase().includes(q) || t.state.toLowerCase().includes(q),
    );
  }, [tasks, query]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button onClick={() => setSub('startup')} className="btn-ghost px-3 py-1 text-[12px] cursor-pointer" style={{ color: sub === 'startup' ? 'var(--accent)' : undefined, borderColor: sub === 'startup' ? 'var(--accent)' : undefined }}>
          开机启动项 ({filteredStartups.length}/{startups.length})
        </button>
        <button onClick={() => setSub('tasks')} className="btn-ghost px-3 py-1 text-[12px] cursor-pointer" style={{ color: sub === 'tasks' ? 'var(--accent)' : undefined, borderColor: sub === 'tasks' ? 'var(--accent)' : undefined }}>
          第三方计划任务 ({filteredTasks.length}/{tasks.length})
        </button>
        <div className="relative">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={sub === 'startup' ? '筛选启动项名 / 路径...' : '筛选任务名 / 路径 / 状态...'}
            className="input-field w-52 px-2.5 pr-7 py-1 text-[12px]"
          />
          {query && (
            <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer" title="清空">
              <X size={12} />
            </button>
          )}
        </div>
        <button onClick={() => void loadAll()} className="ml-auto btn-ghost p-1.5 cursor-pointer" title="刷新"><RefreshCw size={13} /></button>
      </div>
      <div className="flex-1 overflow-auto rounded-lg" style={{ border: '1px solid var(--border)' }}>
        {sub === 'startup' ? (
          <table className="data-table">
            <thead><tr><th>名称</th><th>作用域</th><th>启动命令 / 路径</th><th className="w-28 text-right">操作</th></tr></thead>
            <tbody>
              {filteredStartups.map((it, i) => (
                <tr key={i}>
                  <td className="font-semibold">{it.name}</td>
                  <td className="text-[11px] opacity-75">{it.scope}</td>
                  <td className="font-mono text-[11.5px] max-w-[480px] truncate" title={it.command}>{it.command}</td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          openAiWithPrompt(
                            `请帮我识别以下 Windows 开机启动项的来源、作用、是否安全可疑，以及禁用/保留建议（只做说明，不要帮我删）：\n- 名称：${it.name}\n- 作用域：${it.scope}\n- 位置：${it.location}\n- 命令：\`${it.command}\``,
                            true,
                          )
                        }
                        className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer whitespace-nowrap"
                        style={{ color: 'var(--accent)' }}
                        title="用 AI 识别该启动项用途与风险"
                      >
                        <Sparkles size={11} /> AI 识别
                      </button>
                      <button
                        onClick={async () => {
                          const ok = await confirm({ title: `移除启动项「${it.name}」`, message: `位置：${it.location}`, danger: true, confirmLabel: '移除' });
                          if (!ok) return;
                          try {
                            await api.startupRemoveItem(it.location, it.name);
                            await loadAll();
                          } catch (e) {
                            pushToast({ type: 'error', title: '移除失败', detail: String(e) });
                          }
                        }}
                        className="text-red-400 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredStartups.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    暂无匹配的开机启动项
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <table className="data-table">
            <thead><tr><th>任务名称</th><th>路径</th><th>状态</th><th className="w-24 text-right">操作</th></tr></thead>
            <tbody>
              {filteredTasks.map((t, i) => (
                <tr key={i}>
                  <td className="font-semibold">{t.name}</td>
                  <td className="font-mono text-[11.5px] opacity-75">{t.path}</td>
                  <td className="font-mono text-[11.5px]">{t.state}</td>
                  <td className="text-right">
                    <button
                      onClick={() =>
                        openAiWithPrompt(
                          `请帮我识别以下 Windows 计划任务的常见来源、作用、是否安全可疑，以及禁用/保留建议：\n- 名称：${t.name}\n- 路径：\`${t.path}\`\n- 状态：${t.state}`,
                          true,
                        )
                      }
                      className="btn-ghost inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer whitespace-nowrap"
                      style={{ color: 'var(--accent)' }}
                      title="用 AI 识别该计划任务用途与风险"
                    >
                      <Sparkles size={11} /> AI 识别
                    </button>
                  </td>
                </tr>
              ))}
              {filteredTasks.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    暂无匹配的计划任务
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

// ---------- 4. Disk Space Analyzer (Light TreeSize) ----------

function normalizeWinPath(raw: string): string {
  const trimmed = raw.trim().replace(/\//g, '\\');
  if (!trimmed) return '';
  const isUnc = trimmed.startsWith('\\\\');
  const body = (isUnc ? trimmed.slice(2) : trimmed).replace(/\\{2,}/g, '\\');
  let norm = isUnc ? `\\\\${body}` : body;
  if (/^[A-Za-z]:$/.test(norm)) return `${norm}\\`;
  if (/^[A-Za-z]:\\$/.test(norm)) return norm;
  if (isUnc) {
    const segs = norm.slice(2).split('\\').filter(Boolean);
    if (segs.length <= 2) return `\\\\${segs.join('\\')}`;
    return `\\\\${segs.join('\\')}`;
  }
  return norm.replace(/\\+$/, '');
}

function getParentWinPath(raw: string): string | null {
  const norm = normalizeWinPath(raw);
  if (!norm) return null;
  if (/^[A-Za-z]:\\$/.test(norm)) return null;
  if (norm.startsWith('\\\\')) {
    const segs = norm.slice(2).split('\\').filter(Boolean);
    if (segs.length <= 2) return null;
    return `\\\\${segs.slice(0, -1).join('\\')}`;
  }
  const idx = norm.lastIndexOf('\\');
  if (idx < 0) return null;
  const parent = norm.slice(0, idx);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

function buildBreadcrumbs(raw: string): { label: string; path: string }[] {
  const norm = normalizeWinPath(raw);
  if (!norm) return [];
  if (norm.startsWith('\\\\')) {
    const segs = norm.slice(2).split('\\').filter(Boolean);
    if (segs.length < 2) return [{ label: norm, path: norm }];
    const shareRoot = `\\\\${segs[0]}\\${segs[1]}`;
    const crumbs = [{ label: shareRoot, path: shareRoot }];
    let cur = shareRoot;
    for (const seg of segs.slice(2)) {
      cur = `${cur}\\${seg}`;
      crumbs.push({ label: seg, path: cur });
    }
    return crumbs;
  }
  const match = norm.match(/^([A-Za-z]:)\\?(.*)$/);
  if (!match) return [{ label: norm, path: norm }];
  const driveRoot = `${match[1]}\\`;
  const crumbs = [{ label: driveRoot, path: driveRoot }];
  const rest = match[2] ? match[2].split('\\').filter(Boolean) : [];
  let cur = match[1];
  for (const seg of rest) {
    cur = `${cur}\\${seg}`;
    crumbs.push({ label: seg, path: cur });
  }
  return crumbs;
}

const DiskUsageTab: React.FC<{
  disks: string[];
  externalNav: { path: string; seq: number } | null;
}> = ({ disks, externalNav }) => {
  const { pushToast, confirm } = useAppStore();
  const [root, setRoot] = useState('C:\\');
  const [currentPath, setCurrentPath] = useState('');
  const [nodes, setNodes] = useState<DiskUsageNode[]>([]);
  const [scanning, setScanning] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [sortState, setSortState] = useState<{ key: 'name' | 'size' | 'count'; asc: boolean }>({ key: 'size', asc: false });
  const [histState, setHistState] = useState<{ items: string[]; idx: number }>({ items: [], idx: -1 });
  const cacheRef = useRef<Map<string, DiskUsageNode[]>>(new Map());
  const scanSeqRef = useRef(0);
  const lastExtSeqRef = useRef(0);

  const navigate = useCallback(
    async (rawTarget: string, opts: { force?: boolean; recordHistory?: boolean; nextHistoryIdx?: number } = {}) => {
      if (!isTauriEnv()) return;
      const target = normalizeWinPath(rawTarget);
      if (!target) return;
      const { force = false, recordHistory = true } = opts;
      const cacheKey = target.toLowerCase();

      setRoot(target);
      setCurrentPath(target);
      if (recordHistory) {
        setHistState((prev) => {
          const base = prev.items.slice(0, prev.idx + 1);
          if (base[base.length - 1]?.toLowerCase() === cacheKey) return prev;
          const items = [...base, target];
          return { items, idx: items.length - 1 };
        });
      } else if (typeof opts.nextHistoryIdx === 'number') {
        const nextIdx = opts.nextHistoryIdx;
        setHistState((prev) => ({ ...prev, idx: nextIdx }));
      }

      const cached = !force ? cacheRef.current.get(cacheKey) : undefined;
      if (cached) {
        scanSeqRef.current += 1;
        setScanning(false);
        setNodes(cached);
        setFromCache(true);
        return;
      }

      const seq = ++scanSeqRef.current;
      setScanning(true);
      setFromCache(false);
      try {
        const res = await api.diskScanUsage(target);
        if (seq !== scanSeqRef.current) return;
        cacheRef.current.set(cacheKey, res);
        setNodes(res);
      } catch (e) {
        if (seq !== scanSeqRef.current) return;
        pushToast({ type: 'error', title: '扫描目录失败', detail: String(e) });
      } finally {
        if (seq === scanSeqRef.current) setScanning(false);
      }
    },
    [pushToast],
  );

  const activeDir = currentPath || normalizeWinPath(root);
  const parentPath = useMemo(() => getParentWinPath(activeDir), [activeDir]);
  const breadcrumbs = useMemo(() => buildBreadcrumbs(activeDir), [activeDir]);
  const totalBytes = useMemo(() => nodes.reduce((sum, n) => sum + n.sizeBytes, 0), [nodes]);
  const canBack = histState.idx > 0;
  const canForward = histState.idx >= 0 && histState.idx < histState.items.length - 1;

  useEffect(() => {
    if (!externalNav || externalNav.seq === lastExtSeqRef.current) return;
    lastExtSeqRef.current = externalNav.seq;
    void navigate(externalNav.path, { force: false, recordHistory: true });
  }, [externalNav, navigate]);

  const toggleSort = (key: 'name' | 'size' | 'count') =>
    setSortState((prev) => (prev.key === key ? { key, asc: !prev.asc } : { key, asc: key === 'name' }));

  const visibleNodes = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = q ? nodes.filter((n) => n.name.toLowerCase().includes(q)) : nodes;
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'name') cmp = a.name.localeCompare(b.name, 'zh-CN');
      else if (sortState.key === 'count') cmp = a.itemCount - b.itemCount;
      else cmp = a.sizeBytes - b.sizeBytes;
      return sortState.asc ? cmp : -cmp;
    });
  }, [nodes, filterText, sortState]);

  const handleTrash = async (n: DiskUsageNode) => {
    const ok = await confirm({
      title: `将「${n.name}」移入回收站？`,
      message: `路径：${n.path}\n大小：${formatBytes(n.sizeBytes)}\n\n将通过 Windows 回收站安全移除（可在回收站中还原）。`,
      danger: true,
      confirmLabel: '移入回收站',
    });
    if (!ok) return;
    try {
      await api.diskMoveToTrash(n.path);
      pushToast({ type: 'success', title: `已移入回收站：${n.name}` });
      cacheRef.current.delete(activeDir.toLowerCase());
      void navigate(activeDir, { force: true, recordHistory: false });
    } catch (e) {
      pushToast({ type: 'error', title: '移入回收站失败', detail: String(e) });
    }
  };

  const goBack = useCallback(() => {
    if (!canBack) return;
    const nextIdx = histState.idx - 1;
    void navigate(histState.items[nextIdx], { recordHistory: false, nextHistoryIdx: nextIdx });
  }, [canBack, histState, navigate]);

  const goForward = useCallback(() => {
    if (!canForward) return;
    const nextIdx = histState.idx + 1;
    void navigate(histState.items[nextIdx], { recordHistory: false, nextHistoryIdx: nextIdx });
  }, [canForward, histState, navigate]);

  const goUp = useCallback(() => {
    if (!parentPath) return;
    void navigate(parentPath, { force: false, recordHistory: true });
  }, [navigate, parentPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().activePage !== 'ops-tools') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        goForward();
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        goUp();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goBack, goForward, goUp]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden">
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <button
          disabled={!canBack}
          onClick={goBack}
          className="btn-ghost p-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          title="后退 (Alt+←)"
        >
          <ArrowLeft size={14} />
        </button>
        <button
          disabled={!canForward}
          onClick={goForward}
          className="btn-ghost p-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          title="前进 (Alt+→)"
        >
          <ArrowRight size={14} />
        </button>
        <button
          disabled={!parentPath}
          onClick={goUp}
          className="btn-ghost flex items-center gap-1 px-2 py-1.5 text-[12px] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
          title={parentPath ? `返回上一级：${parentPath} (Alt+↑)` : '已是根目录'}
        >
          <ArrowUp size={13} /> 上一级
        </button>
        <input
          value={root}
          onChange={(e) => setRoot(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void navigate(root, { force: true, recordHistory: true });
          }}
          className="input-field flex-1 min-w-[220px] px-3 py-1.5 font-mono text-[12px]"
          placeholder="C:\ 或 D:\projects"
        />
        <button
          disabled={scanning}
          onClick={() => void navigate(activeDir || root, { force: true, recordHistory: false })}
          className="btn-ghost p-1.5 cursor-pointer disabled:opacity-45"
          title="重新扫描当前目录（忽略缓存）"
        >
          <RefreshCw size={13} className={scanning ? 'animate-spin' : ''} />
        </button>
        <button
          onClick={async () => {
            const p = await openFileDialog({ directory: true });
            if (typeof p === 'string') void navigate(p, { force: true, recordHistory: true });
          }}
          className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer whitespace-nowrap"
        >
          <FolderOpen size={13} /> 选择目录
        </button>
        <button
          disabled={scanning}
          onClick={() => void navigate(root, { force: true, recordHistory: true })}
          className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer whitespace-nowrap disabled:opacity-55"
        >
          {scanning ? '扫描中...' : '开始分析'}
        </button>
      </div>

      {/* Drive Quick Switch & Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        {disks.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            {disks.map((drv) => {
              const norm = normalizeWinPath(drv);
              const isAct = activeDir.toLowerCase().startsWith(norm.toLowerCase());
              return (
                <button
                  key={drv}
                  onClick={() => void navigate(norm, { force: false, recordHistory: true })}
                  className="btn-ghost px-2 py-0.5 font-mono text-[11px] cursor-pointer"
                  style={{
                    background: isAct ? 'var(--accent-soft)' : undefined,
                    color: isAct ? 'var(--accent)' : 'var(--text-secondary)',
                    borderColor: isAct ? 'var(--accent)' : undefined,
                  }}
                >
                  {norm}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>双击目录或点击「进入」逐层下钻</span>
        )}
        <div className="relative">
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setFilterText(''); }}
            placeholder="过滤当前层名称 (Esc 清空)..."
            className="input-field w-52 px-2.5 pr-7 py-1 text-[11.5px]"
          />
          {filterText && (
            <button onClick={() => setFilterText('')} className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer" title="清空">
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Clickable Breadcrumb Bar */}
      {breadcrumbs.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[11.5px] shrink-0"
          style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
        >
          <div className="flex flex-wrap items-center gap-0.5 min-w-0 font-mono">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.path}>
                  {idx > 0 && <ChevronRight size={12} className="opacity-45 shrink-0" />}
                  <button
                    onClick={() => {
                      if (!isLast) void navigate(crumb.path, { force: false, recordHistory: true });
                    }}
                    className={`rounded px-1.5 py-0.5 truncate max-w-[220px] ${
                      isLast ? 'font-semibold cursor-default' : 'hover:bg-[var(--hover-bg)] cursor-pointer'
                    }`}
                    style={{ color: isLast ? 'var(--accent)' : 'var(--text-secondary)' }}
                    title={crumb.path}
                  >
                    {crumb.label}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
          {nodes.length > 0 && (
            <div className="flex items-center gap-2 text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
              {fromCache && (
                <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  已缓存
                </span>
              )}
              <span className="font-mono">
                {nodes.length} 项 · {formatBytes(totalBytes)}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="flex-1 overflow-auto rounded-lg" style={{ border: '1px solid var(--border)' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th onClick={() => toggleSort('name')} className="cursor-pointer hover:text-[var(--accent)]">
                名称 {sortState.key === 'name' ? (sortState.asc ? '↑' : '↓') : ''}
              </th>
              <th onClick={() => toggleSort('size')} className="w-28 cursor-pointer hover:text-[var(--accent)]">
                大小 {sortState.key === 'size' ? (sortState.asc ? '↑' : '↓') : ''}
              </th>
              <th className="w-44">占比</th>
              <th onClick={() => toggleSort('count')} className="w-24 cursor-pointer hover:text-[var(--accent)]">
                文件数 {sortState.key === 'count' ? (sortState.asc ? '↑' : '↓') : ''}
              </th>
              <th className="w-32 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {parentPath && (
              <tr
                onClick={goUp}
                className="cursor-pointer hover:bg-[var(--hover-bg)]"
                title={`点击返回上一级：${parentPath}`}
              >
                <td colSpan={5} className="font-mono text-[12px]" style={{ color: 'var(--accent)' }}>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <CornerLeftUp size={13} /> .. 返回上一级
                    <span className="opacity-55 font-normal truncate max-w-[420px]">({parentPath})</span>
                  </span>
                </td>
              </tr>
            )}
            {visibleNodes.map((n) => (
              <tr
                key={n.path}
                onDoubleClick={() => {
                  if (n.isDir) void navigate(n.path, { force: false, recordHistory: true });
                }}
                className={n.isDir ? 'cursor-pointer' : ''}
              >
                <td className="font-mono text-[12px]">{n.isDir ? '📁 ' : '📄 '}{n.name}</td>
                <td className="font-mono font-semibold">{formatBytes(n.sizeBytes)}</td>
                <td>
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full overflow-hidden" style={{ background: 'var(--bg-elevated)' }}>
                      <div className="h-full rounded-full" style={{ width: `${Math.max(1, n.percent)}%`, background: 'var(--accent)' }} />
                    </div>
                    <span className="font-mono text-[10.5px] w-10 text-right">{n.percent.toFixed(1)}%</span>
                  </div>
                </td>
                <td className="font-mono text-[11px] opacity-70">{n.itemCount}</td>
                <td className="text-right">
                  <div className="inline-flex items-center gap-1">
                    {n.isDir && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void navigate(n.path, { force: false, recordHistory: true });
                        }}
                        className="btn-ghost px-1.5 py-0.5 text-[10.5px] cursor-pointer"
                        style={{ color: 'var(--accent)' }}
                        title={`进入 ${n.name}`}
                      >
                        进入
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void api.openPathInExplorer(n.path);
                      }}
                      className="btn-ghost p-1 opacity-75 hover:opacity-100 cursor-pointer"
                      title="在资源管理器中打开"
                    >
                      <FolderOpen size={13} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTrash(n);
                      }}
                      className="btn-ghost p-1 text-red-400 opacity-75 hover:opacity-100 cursor-pointer"
                      title="移入回收站（可还原）"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!scanning && visibleNodes.length === 0 && (
              <tr>
                <td colSpan={5} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  {filterText.trim()
                    ? '当前层未匹配到符合过滤条件的项'
                    : currentPath
                      ? '当前目录为空或无读取权限'
                      : '选择目录后点击「开始分析」查看空间占用'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------- 5. Log File Live Tail Viewer ----------

const LogTailTab: React.FC = () => {
  const { pushToast, openAiWithPrompt } = useAppStore();
  const [filePath, setFilePath] = useState('');
  const [lines, setLines] = useState<string[]>([]);
  const [tailing, setTailing] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [level, setLevel] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const [autoScroll, setAutoScroll] = useState(true);
  const autoScrollRef = useRef(true);
  autoScrollRef.current = autoScroll;
  const offsetRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const pollOnce = useCallback(async (path: string, reset = false) => {
    if (!isTauriEnv() || !path) return;
    try {
      const chunk = await api.logReadTail(path, reset ? null : offsetRef.current, 128 * 1024);
      offsetRef.current = chunk.nextOffset;
      if (chunk.content) {
        const added = chunk.content.replace(/\r\n/g, '\n').split('\n');
        setLines((prev) => (reset ? added : [...prev, ...added].slice(-2000)));
        if (autoScrollRef.current) {
          requestAnimationFrame(() => {
            if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
          });
        }
      }
    } catch (e) {
      pushToast({ type: 'error', title: '读取日志失败', detail: String(e) });
      setTailing(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!tailing || !filePath) return;
    const timer = setInterval(() => void pollOnce(filePath, false), 1200);
    return () => clearInterval(timer);
  }, [tailing, filePath, pollOnce]);

  const visibleLines = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return lines.filter((l) => {
      if (level !== 'ALL' && !l.toUpperCase().includes(level)) return false;
      if (q && !l.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lines, keyword, level]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <input value={filePath} onChange={(e) => setFilePath(e.target.value)} placeholder="选择或输入本地日志路径..." className="input-field flex-1 min-w-[220px] px-3 py-1.5 font-mono text-[12px]" />
        <button
          onClick={async () => {
            const p = await openFileDialog({ filters: [{ name: '日志/文本', extensions: ['log', 'txt', 'out', '*'] }] });
            if (typeof p === 'string') {
              setFilePath(p);
              offsetRef.current = null;
              await pollOnce(p, true);
              setTailing(true);
            }
          }}
          className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
        >
          <FolderOpen size={13} /> 选择文件
        </button>
        <button onClick={() => setTailing((v) => !v)} disabled={!filePath} className="btn-accent flex items-center gap-1 px-3 py-1.5 text-[12px] cursor-pointer">
          {tailing ? <><Pause size={12} /> 暂停</> : <><Play size={12} /> 开始 Tail</>}
        </button>
        <select value={level} onChange={(e) => setLevel(e.target.value as 'ALL' | 'ERROR' | 'WARN' | 'INFO')} className="input-field px-2 py-1.5 text-[11.5px]">
          <option value="ALL">全部级别</option>
          <option value="ERROR">ERROR</option>
          <option value="WARN">WARN</option>
          <option value="INFO">INFO</option>
        </select>
        <div className="relative">
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="关键字过滤..." className="input-field w-40 px-2.5 pr-7 py-1.5 text-[11.5px]" />
          {keyword && (
            <button onClick={() => setKeyword('')} className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer" title="清空">
              <X size={12} />
            </button>
          )}
        </div>
        <label className="flex items-center gap-1 text-[11.5px] cursor-pointer whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
          <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} className="accent-[var(--accent)]" />
          自动滚底
        </label>
        <span className="text-[11px] font-mono opacity-65 whitespace-nowrap">
          {visibleLines.length}/{lines.length}
        </span>
        <button
          disabled={visibleLines.length === 0}
          onClick={async () => {
            await copyToClipboard(visibleLines.join('\n'));
            pushToast({ type: 'success', title: `已复制 ${visibleLines.length} 行日志` });
          }}
          className="btn-ghost p-1.5 cursor-pointer disabled:opacity-40"
          title="复制当前可见日志"
        >
          <Copy size={13} />
        </button>
        <button
          disabled={lines.length === 0}
          onClick={() => setLines([])}
          className="btn-ghost p-1.5 cursor-pointer disabled:opacity-40"
          title="清空当前显示（不影响源文件）"
        >
          <Trash2 size={13} />
        </button>
        <button
          disabled={lines.length === 0}
          onClick={() => {
            const errWarn = lines.filter((l) => /ERROR|WARN|EXCEPTION|FATAL|PANIC/i.test(l));
            const picked = errWarn.length > 0 ? Array.from(new Set(errWarn.slice(-120))) : lines.slice(-120);
            const snippet = picked.join('\n').slice(-4500);
            const modeLabel = errWarn.length > 0 ? `去重后的 ERROR/WARN 关键行（共命中 ${errWarn.length} 行）` : '末尾日志行';
            openAiWithPrompt(
              `请分析以下本地日志文件 \`${filePath || 'log'}\` 的${modeLabel}，归纳主要报错、根因与排查建议：\n\`\`\`log\n${snippet}\n\`\`\``,
              true,
            );
          }}
          className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] cursor-pointer whitespace-nowrap disabled:opacity-45"
          style={{ color: 'var(--accent)' }}
          title="优先提取去重后的 ERROR/WARN 行发给 AI 分析"
        >
          <Sparkles size={12} /> AI 分析报错
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-auto rounded-lg p-3 font-mono text-[11.5px] leading-relaxed selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        {visibleLines.length === 0 ? (
          <div className="py-12 text-center opacity-55">选择本地 `.log` 文件开始实时流式追踪</div>
        ) : (
          visibleLines.map((l, i) => {
            const upper = l.toUpperCase();
            const color = upper.includes('ERROR') ? '#f87171' : upper.includes('WARN') ? '#fbbf24' : 'var(--text-primary)';
            return <div key={i} style={{ color }} className="whitespace-pre-wrap break-all">{l}</div>;
          })
        )}
      </div>
    </div>
  );
};

// ---------- 6. System Proxy & Quick Windows Consoles ----------

const QUICK_CONSOLES = [
  { label: '服务管理', cmd: 'services.msc' },
  { label: '计划任务', cmd: 'taskschd.msc' },
  { label: '网络连接', cmd: 'ncpa.cpl' },
  { label: '系统属性', cmd: 'sysdm.cpl' },
  { label: '设备管理器', cmd: 'devmgmt.msc' },
  { label: '事件查看器', cmd: 'eventvwr.msc' },
  { label: '计算机管理', cmd: 'compmgmt.msc' },
  { label: '注册表编辑器', cmd: 'regedit.exe' },
  { label: 'CMD 终端', cmd: 'cmd.exe' },
  { label: 'PowerShell', cmd: 'powershell.exe' },
];

const ProxyConsoleTab: React.FC = () => {
  const { pushToast } = useAppStore();
  const [enabled, setEnabled] = useState(false);
  const [server, setServer] = useState('127.0.0.1:7890');
  const [overrideList, setOverrideList] = useState('localhost;127.*;10.*;192.168.*;<local>');
  const [ipText, setIpText] = useState('');
  const [busy, setBusy] = useState(false);

  const loadProxy = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const cfg = await api.sysGetProxy();
      setEnabled(cfg.enabled);
      setServer(cfg.server || '127.0.0.1:7890');
      setOverrideList(cfg.overrideList || 'localhost;127.*;10.*;192.168.*;<local>');
    } catch (e) {
      pushToast({ type: 'error', title: '读取系统代理失败', detail: String(e) });
    }
  }, [pushToast]);

  useEffect(() => {
    void loadProxy();
  }, [loadProxy]);

  const handleApplyProxy = async (nextEnabled: boolean) => {
    setBusy(true);
    try {
      await api.sysSetProxy(nextEnabled, server, overrideList);
      setEnabled(nextEnabled);
      pushToast({
        type: 'success',
        title: nextEnabled ? `系统代理已开启 (${server})` : '系统代理已关闭',
      });
    } catch (e) {
      pushToast({ type: 'error', title: '设置系统代理失败', detail: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto pr-1">
      <div className="rounded-lg p-4 space-y-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[13.5px] font-semibold flex items-center gap-2">
              <Globe size={15} style={{ color: 'var(--accent)' }} />
              Windows 系统代理（WinINET）
              <span
                className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{
                  background: enabled ? 'rgba(16,185,129,0.16)' : 'rgba(148,163,184,0.16)',
                  color: enabled ? '#34d399' : 'var(--text-secondary)',
                }}
              >
                {enabled ? '已开启' : '未开启'}
              </span>
            </div>
            <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              快速切换 Clash / v2ray / 公司代理，修改后自动通知浏览器与系统刷新。
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => void loadProxy()} className="btn-ghost p-1.5 cursor-pointer" title="重新读取">
              <RefreshCw size={13} />
            </button>
            <button
              disabled={busy || !isTauriEnv()}
              onClick={() => void handleApplyProxy(!enabled)}
              className={enabled ? 'btn-ghost px-3 py-1.5 text-[12px] text-amber-400 cursor-pointer' : 'btn-accent px-3 py-1.5 text-[12px] cursor-pointer'}
            >
              {enabled ? '一键关闭代理' : '一键开启代理'}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
          <label>
            <span className="block mb-1 opacity-70">代理地址（host:port）</span>
            <input
              value={server}
              onChange={(e) => setServer(e.target.value)}
              className="input-field w-full px-3 py-1.5 font-mono"
              placeholder="127.0.0.1:7890"
            />
          </label>
          <label>
            <span className="block mb-1 opacity-70">绕过列表（分号分隔）</span>
            <input
              value={overrideList}
              onChange={(e) => setOverrideList(e.target.value)}
              className="input-field w-full px-3 py-1.5 font-mono"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy || !isTauriEnv()}
            onClick={() => void handleApplyProxy(enabled)}
            className="btn-ghost flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer"
          >
            <Save size={12} /> 仅保存配置
          </button>
          <button
            disabled={!isTauriEnv()}
            onClick={async () => {
              try {
                const msg = await api.sysFlushDns();
                pushToast({ type: 'success', title: 'DNS 缓存已刷新', detail: msg });
              } catch (e) {
                pushToast({ type: 'error', title: '刷新 DNS 失败', detail: String(e) });
              }
            }}
            className="btn-ghost flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer"
          >
            <RefreshCw size={12} /> 刷新 DNS 缓存
          </button>
          <button
            disabled={!isTauriEnv()}
            onClick={async () => {
              try {
                setIpText(await api.sysIpSummary());
              } catch (e) {
                pushToast({ type: 'error', title: '读取网卡配置失败', detail: String(e) });
              }
            }}
            className="btn-ghost flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer"
          >
            <Terminal size={12} /> 读取本机 IP / 网关 / DNS
          </button>
        </div>
      </div>

      <div className="rounded-lg p-4 space-y-2.5" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        <div className="text-[13.5px] font-semibold">常用 Windows 管理控制台（白名单安全启动）</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
          {QUICK_CONSOLES.map((item) => (
            <button
              key={item.cmd}
              disabled={!isTauriEnv()}
              onClick={() =>
                api
                  .sysOpenConsole(item.cmd)
                  .catch((e) => pushToast({ type: 'error', title: `打开 ${item.label} 失败`, detail: String(e) }))
              }
              className="btn-ghost flex flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left cursor-pointer disabled:opacity-45"
            >
              <span className="text-[12px] font-medium">{item.label}</span>
              <span className="font-mono text-[10.5px] opacity-60">{item.cmd}</span>
            </button>
          ))}
        </div>
      </div>

      {ipText && (
        <pre
          className="rounded-lg p-3 font-mono text-[11.5px] leading-relaxed overflow-auto max-h-72 selectable whitespace-pre-wrap"
          style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
        >
          {ipText}
        </pre>
      )}
    </div>
  );
};

// ---------- 7. Full Operation Audit Logs ----------

const AuditLogsTab: React.FC = () => {
  const { pushToast } = useAppStore();
  const [logs, setLogs] = useState<OperationLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      setLogs(await api.listOperationLogs(300));
    } catch (e) {
      pushToast({ type: 'error', title: '加载审计日志失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const modules = useMemo(
    () => Array.from(new Set(logs.map((l) => l.module).filter(Boolean))),
    [logs],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (moduleFilter !== 'ALL' && l.module !== moduleFilter) return false;
      if (!q) return true;
      return (
        l.module.toLowerCase().includes(q) ||
        l.operation.toLowerCase().includes(q) ||
        l.target.toLowerCase().includes(q) ||
        l.result.toLowerCase().includes(q)
      );
    });
  }, [logs, search, moduleFilter]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[200px]">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索操作、目标、结果..."
            className="input-field w-full px-3 pr-7 py-1.5 text-[12px]"
          />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer">
              <X size={12} />
            </button>
          )}
        </div>
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="input-field px-2.5 py-1.5 text-[12px]"
        >
          <option value="ALL">全部模块 ({logs.length})</option>
          {modules.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
        <button
          onClick={() => {
            downloadTextFile('winops-audit-logs.json', JSON.stringify(filtered, null, 2), 'application/json');
            pushToast({ type: 'success', title: `已导出 ${filtered.length} 条审计记录` });
          }}
          className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
        >
          <Download size={13} /> 导出 JSON
        </button>
        <button onClick={() => void load()} className="btn-ghost p-1.5 cursor-pointer" title="刷新">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-auto rounded-md border" style={{ borderColor: 'var(--border)' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>模块</th>
              <th>环境</th>
              <th>风险</th>
              <th>操作</th>
              <th>目标</th>
              <th>结果</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((log) => (
              <tr key={log.id}>
                <td className="font-mono text-[11px] whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                  {formatTimeShort(log.createdAt)}
                </td>
                <td className="font-medium">{log.module}</td>
                <td>{log.envTag ? <EnvBadge env={log.envTag} /> : <span className="opacity-45">-</span>}</td>
                <td className="font-mono text-[11px] opacity-75">{log.riskLevel || '-'}</td>
                <td>{log.operation}</td>
                <td className="font-mono text-[11.5px] max-w-[280px] truncate selectable" title={log.target}>{log.target}</td>
                <td>
                  <span
                    className="text-[11.5px] font-medium"
                    style={{ color: log.result === 'ok' ? '#34d399' : '#f87171' }}
                  >
                    {log.result}
                  </span>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  暂无匹配的操作审计记录
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
