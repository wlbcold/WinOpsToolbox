import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Check,
  Clock,
  Copy,
  KeyRound,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { EnvBadge } from '@/components/Common';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard, formatBytes } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { DbConnection, RedisBigKeyItem, RedisDbInfo, RedisKeyDetail, RedisKeySummary } from '@/lib/types';

function formatJsonCompactRedis(value: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  const childPad = '  '.repeat(indent + 1);
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((v) => v === null || typeof v !== 'object')) {
      return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
    }
    return `[\n${value.map((v) => `${childPad}${formatJsonCompactRedis(v, indent + 1)}`).join(',\n')}\n${pad}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([k, v]) => `${childPad}${JSON.stringify(k)}: ${formatJsonCompactRedis(v, indent + 1)}`).join(',\n')}\n${pad}}`;
}

interface RedisWorkbenchProps {
  connection: DbConnection;
}

const TYPE_COLOR: Record<string, string> = {
  string: '#34d399',
  hash: '#38bdf8',
  list: '#f59e0b',
  set: '#a855f7',
  zset: '#f43f5e',
};

export const RedisWorkbench: React.FC<RedisWorkbenchProps> = ({ connection }) => {
  const { pushToast, confirm, openAiWithPrompt } = useAppStore();
  const [dbs, setDbs] = useState<RedisDbInfo[]>([]);
  const [dbIndex, setDbIndex] = useState(() => Number.parseInt(connection.databaseName || '0', 10) || 0);
  const [pattern, setPattern] = useState('*');
  const [keys, setKeys] = useState<RedisKeySummary[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const keyListResize = useResizableWidth('winops_redis_keys_width_v1', 260, 180, 620, 'left');

  const [selectedKey, setSelectedKey] = useState('');
  const [detail, setDetail] = useState<RedisKeyDetail | null>(null);
  const [stringDraft, setStringDraft] = useState('');
  const [ttlDraft, setTtlDraft] = useState('');

  // Collection add inputs
  const [colField, setColField] = useState('');
  const [colVal, setColVal] = useState('');

  // New key modal
  const [newKeyOpen, setNewKeyOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyType, setNewKeyType] = useState<'string' | 'hash' | 'list' | 'set' | 'zset'>('string');
  const [newKeyField, setNewKeyField] = useState('');
  const [newKeyVal, setNewKeyVal] = useState('');
  const [newKeyTtl, setNewKeyTtl] = useState('');

  // Console
  const [showConsole, setShowConsole] = useState(false);
  const [cmdInput, setCmdInput] = useState('');
  const [cmdLogs, setCmdLogs] = useState<{ cmd: string; out: string; isErr?: boolean }[]>([]);

  // Batch delete by prefix modal
  const [batchDelOpen, setBatchDelOpen] = useState(false);
  const [batchPattern, setBatchPattern] = useState('');
  const [batchPreview, setBatchPreview] = useState<string[] | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  // Big key scan modal
  const [bigKeyOpen, setBigKeyOpen] = useState(false);
  const [bigKeyPattern, setBigKeyPattern] = useState('*');
  const [bigKeys, setBigKeys] = useState<RedisBigKeyItem[]>([]);
  const [bigKeyBusy, setBigKeyBusy] = useState(false);

  const loadDbsAndKeys = useCallback(
    async (targetDb = dbIndex, pat = pattern) => {
      if (!isTauriEnv()) return;
      setLoadingKeys(true);
      try {
        const [dbList, keyList] = await Promise.all([
          api.redisListDbs(connection.id),
          api.redisScanKeys(connection.id, targetDb, pat, 300),
        ]);
        setDbs(dbList);
        setKeys(keyList);
      } catch (e) {
        pushToast({ type: 'error', title: '加载 Redis Keys 失败', detail: String(e) });
      } finally {
        setLoadingKeys(false);
      }
    },
    [connection.id, dbIndex, pattern, pushToast],
  );

  useEffect(() => {
    void loadDbsAndKeys(dbIndex, pattern);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id, dbIndex]);

  const loadKey = useCallback(
    async (key: string) => {
      setSelectedKey(key);
      try {
        const d = await api.redisGetKey(connection.id, dbIndex, key);
        setDetail(d);
        setStringDraft(d.stringValue ?? '');
        setTtlDraft(String(d.ttl));
      } catch (e) {
        pushToast({ type: 'error', title: '读取 Key 详情失败', detail: String(e) });
      }
    },
    [connection.id, dbIndex, pushToast],
  );

  const handleSaveString = async () => {
    if (!detail) return;
    try {
      const ttl = Number.parseInt(ttlDraft, 10);
      await api.redisSetString(connection.id, dbIndex, detail.key, stringDraft, ttl > 0 ? ttl : null);
      pushToast({ type: 'success', title: `已保存 ${detail.key}` });
      await loadKey(detail.key);
    } catch (e) {
      pushToast({ type: 'error', title: '保存失败', detail: String(e) });
    }
  };

  const handleSaveTtl = async () => {
    if (!detail) return;
    const ttl = Number.parseInt(ttlDraft, 10);
    if (Number.isNaN(ttl)) return;
    try {
      await api.redisSetTtl(connection.id, dbIndex, detail.key, ttl);
      pushToast({ type: 'success', title: ttl < 0 ? '已设为永不过期' : `TTL 已更新为 ${ttl}s` });
      await loadKey(detail.key);
      void loadDbsAndKeys(dbIndex, pattern);
    } catch (e) {
      pushToast({ type: 'error', title: '设置 TTL 失败', detail: String(e) });
    }
  };

  const handleDeleteKey = async (key: string) => {
    const ok = await confirm({
      title: `删除 Redis Key`,
      message: `确认从 db${dbIndex} 删除键：\n${key}`,
      danger: true,
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      await api.redisDeleteKey(connection.id, dbIndex, key);
      if (selectedKey === key) {
        setSelectedKey('');
        setDetail(null);
      }
      pushToast({ type: 'success', title: `已删除 ${key}` });
      void loadDbsAndKeys(dbIndex, pattern);
    } catch (e) {
      pushToast({ type: 'error', title: '删除失败', detail: String(e) });
    }
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) return;
    const ttl = Number.parseInt(newKeyTtl, 10);
    try {
      if (newKeyType === 'string') {
        await api.redisSetString(connection.id, dbIndex, newKeyName.trim(), newKeyVal, ttl > 0 ? ttl : null);
      } else {
        const op = newKeyType === 'hash' ? 'hset' : newKeyType === 'list' ? 'rpush' : newKeyType === 'set' ? 'sadd' : 'zadd';
        await api.redisEditCollection(connection.id, dbIndex, newKeyName.trim(), op, newKeyField || newKeyVal, newKeyVal);
        if (ttl > 0) await api.redisSetTtl(connection.id, dbIndex, newKeyName.trim(), ttl);
      }
      setNewKeyOpen(false);
      setNewKeyName('');
      setNewKeyField('');
      setNewKeyVal('');
      setNewKeyTtl('');
      await loadDbsAndKeys(dbIndex, pattern);
      await loadKey(newKeyName.trim());
    } catch (e) {
      pushToast({ type: 'error', title: '新建 Key 失败', detail: String(e) });
    }
  };

  const handleExecCmd = async () => {
    const cmd = cmdInput.trim();
    if (!cmd) return;
    setCmdInput('');
    try {
      const out = await api.redisExecCommand(connection.id, dbIndex, cmd);
      setCmdLogs((prev) => [...prev.slice(-49), { cmd, out }]);
      if (/^(SET|DEL|EXPIRE|PERSIST|HSET|HDEL|RPUSH|LPUSH|SADD|SREM|ZADD|ZREM|FLUSHDB)/i.test(cmd)) {
        void loadDbsAndKeys(dbIndex, pattern);
      }
    } catch (e) {
      setCmdLogs((prev) => [...prev.slice(-49), { cmd, out: String(e), isErr: true }]);
    }
  };

  return (
    <div className="flex h-full flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="btn-ghost p-1 cursor-pointer shrink-0"
            title={sidebarOpen ? '收起 Key 列表' : '展开 Key 列表'}
            style={{ color: !sidebarOpen ? 'var(--accent)' : undefined }}
          >
            {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
          <KeyRound size={14} className="text-rose-400" />
          <span className="text-[13px] font-semibold">{connection.name}</span>
          <span className="font-mono text-[11px] opacity-65">{connection.host}:{connection.port}</span>
          {(connection.sslMode === 'require' || connection.sslMode === 'insecure') && (
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold"
              style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399' }}
              title={connection.sslMode === 'insecure' ? 'TLS 已启用（跳过证书校验）' : 'TLS 已启用（校验证书）'}
            >
              {connection.sslMode === 'insecure' ? 'TLS*' : 'TLS'}
            </span>
          )}
          <EnvBadge env={connection.envTag} />
          <select
            value={dbIndex}
            onChange={(e) => setDbIndex(Number(e.target.value))}
            className="input-field px-2 py-0.5 text-[11.5px] font-mono"
          >
            {(dbs.length > 0 ? dbs : Array.from({ length: 16 }, (_, i) => ({ index: i, keyCount: 0 }))).map((d) => (
              <option key={d.index} value={d.index}>
                db{d.index} ({d.keyCount})
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          {!connection.readOnly && (
            <>
              <button onClick={() => setNewKeyOpen(true)} className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer">
                <Plus size={12} /> 新建 Key
              </button>
              <button
                onClick={() => {
                  setBatchPattern(pattern !== '*' ? pattern : '');
                  setBatchPreview(null);
                  setBatchDelOpen(true);
                }}
                className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] text-red-400 cursor-pointer"
                title="按前缀批量删除 Key（强制先预览后删除）"
              >
                <Trash2 size={12} /> 批量删
              </button>
            </>
          )}
          <button
            onClick={() => {
              setBigKeyPattern(pattern || '*');
              setBigKeyOpen(true);
            }}
            className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
            title="MEMORY USAGE 大 Key 内存分析"
          >
            <BarChart3 size={12} /> 大 Key
          </button>
          <button
            onClick={() => setShowConsole((v) => !v)}
            className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
            style={{ color: showConsole ? 'var(--accent)' : undefined, borderColor: showConsole ? 'var(--accent)' : undefined }}
          >
            <Terminal size={12} /> 命令行
          </button>
          <button onClick={() => void loadDbsAndKeys(dbIndex, pattern)} className="btn-ghost p-1.5 cursor-pointer" title="刷新">
            <RefreshCw size={13} className={loadingKeys ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Main Split */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Key List */}
        {sidebarOpen && (
        <>
        <aside className="flex shrink-0 flex-col min-h-0" style={{ width: keyListResize.width, background: 'var(--bg-sidebar)' }}>
          <div className="flex items-center gap-1.5 p-2" style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="relative flex-1">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadDbsAndKeys(dbIndex, pattern);
                }}
                placeholder="SCAN 模式，如 user:*"
                className="input-field w-full pl-7 pr-2 py-1 font-mono text-[11.5px]"
              />
            </div>
            <button onClick={() => void loadDbsAndKeys(dbIndex, pattern)} className="btn-ghost px-2 py-1 text-[11px] cursor-pointer">
              查
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {keys.map((k) => {
              const active = k.key === selectedKey;
              return (
                <div
                  key={k.key}
                  onClick={() => void loadKey(k.key)}
                  className="group flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                  style={{ background: active ? 'var(--accent-soft)' : undefined }}
                >
                  <span
                    className="rounded px-1 py-0.5 text-[9px] font-mono font-bold uppercase shrink-0"
                    style={{ background: `${TYPE_COLOR[k.keyType] ?? '#94a3b8'}22`, color: TYPE_COLOR[k.keyType] ?? '#94a3b8' }}
                  >
                    {k.keyType.slice(0, 3)}
                  </span>
                  <span className="flex-1 truncate font-mono text-[11.5px]" title={k.key}>{k.key}</span>
                  {k.ttl >= 0 && <span className="text-[9.5px] font-mono opacity-50">{k.ttl}s</span>}
                </div>
              );
            })}
            {!loadingKeys && keys.length === 0 && (
              <div className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                未扫描到匹配的 Key
              </div>
            )}
          </div>
          <div className="px-2.5 py-1 text-[10.5px] font-mono" style={{ borderTop: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            已加载 {keys.length} 个键（SCAN 安全上限 300）
          </div>
        </aside>
        <ResizeHandle
          onMouseDown={keyListResize.onMouseDown}
          onDoubleClick={keyListResize.reset}
          title="左右拖拽调整 Redis Key 列表宽度（双击恢复默认）"
        />
        </>
        )}

        {/* Key Value Inspector & Optional Console */}
        <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4">
            {!detail ? (
              <div className="flex flex-1 items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                点击左侧任意 Key 查看或编辑键值内容
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5" style={{ borderBottom: '1px solid var(--border)' }}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="rounded px-1.5 py-0.5 text-[10.5px] font-mono font-bold uppercase"
                      style={{ background: `${TYPE_COLOR[detail.keyType] ?? '#94a3b8'}22`, color: TYPE_COLOR[detail.keyType] ?? '#94a3b8' }}
                    >
                      {detail.keyType}
                    </span>
                    <span className="font-mono text-[13.5px] font-semibold truncate selectable">{detail.key}</span>
                    <button onClick={async () => { await copyToClipboard(detail.key); pushToast({ type: 'success', title: '已复制 Key' }); }} className="opacity-60 hover:opacity-100 cursor-pointer">
                      <Copy size={13} />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock size={12} className="opacity-60" />
                    <input value={ttlDraft} onChange={(e) => setTtlDraft(e.target.value)} className="input-field w-20 px-2 py-0.5 font-mono text-[11.5px]" title="-1 表示永不过期" />
                    {!connection.readOnly && (
                      <button onClick={() => void handleSaveTtl()} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer">设 TTL</button>
                    )}
                    <button onClick={() => void loadKey(detail.key)} className="btn-ghost p-1 cursor-pointer"><RefreshCw size={12} /></button>
                    {!connection.readOnly && (
                      <button onClick={() => void handleDeleteKey(detail.key)} className="btn-ghost p-1 text-red-400 cursor-pointer"><Trash2 size={13} /></button>
                    )}
                  </div>
                </div>

                {detail.keyType === 'string' && (
                  <div className="flex flex-1 flex-col min-h-0 gap-2">
                    <textarea
                      readOnly={connection.readOnly}
                      value={stringDraft}
                      onChange={(e) => setStringDraft(e.target.value)}
                      className="input-field flex-1 w-full p-3 font-mono text-[12.5px] selectable resize-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => {
                          try {
                            setStringDraft(formatJsonCompactRedis(JSON.parse(stringDraft)));
                          } catch {
                            pushToast({ type: 'warning', title: '当前值不是合法 JSON' });
                          }
                        }}
                        className="btn-ghost px-3 py-1 text-[12px] cursor-pointer"
                      >
                        紧凑 JSON
                      </button>
                      <button
                        onClick={() => {
                          try {
                            setStringDraft(JSON.stringify(JSON.parse(stringDraft), null, 2));
                          } catch {
                            pushToast({ type: 'warning', title: '当前值不是合法 JSON' });
                          }
                        }}
                        className="btn-ghost px-3 py-1 text-[12px] cursor-pointer"
                      >
                        展开 JSON
                      </button>
                      {!connection.readOnly && (
                        <button onClick={() => void handleSaveString()} className="btn-accent flex items-center gap-1 px-3.5 py-1 text-[12px] cursor-pointer">
                          <Check size={12} /> 保存值
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {detail.keyType === 'hash' && (
                  <div className="flex flex-1 flex-col min-h-0 gap-2">
                    {!connection.readOnly && (
                      <div className="flex gap-2">
                        <input value={colField} onChange={(e) => setColField(e.target.value)} placeholder="Field" className="input-field w-44 px-2.5 py-1 font-mono text-[12px]" />
                        <input value={colVal} onChange={(e) => setColVal(e.target.value)} placeholder="Value" className="input-field flex-1 px-2.5 py-1 font-mono text-[12px]" />
                        <button
                          onClick={async () => {
                            if (!colField.trim()) return;
                            await api.redisEditCollection(connection.id, dbIndex, detail.key, 'hset', colField.trim(), colVal);
                            setColField(''); setColVal('');
                            await loadKey(detail.key);
                          }}
                          className="btn-accent px-3 py-1 text-[12px] cursor-pointer"
                        >
                          设置
                        </button>
                      </div>
                    )}
                    <div className="flex-1 overflow-auto rounded-md border" style={{ borderColor: 'var(--border)' }}>
                      <table className="data-table">
                        <thead><tr><th>Field</th><th>Value</th><th className="w-14 text-right">删</th></tr></thead>
                        <tbody>
                          {detail.hashEntries.map(([f, v]) => (
                            <tr key={f}>
                              <td className="font-mono font-semibold selectable">{f}</td>
                              <td className="font-mono max-w-[380px] truncate selectable">{v}</td>
                              <td className="text-right">
                                {!connection.readOnly && (
                                  <button onClick={async () => { await api.redisEditCollection(connection.id, dbIndex, detail.key, 'hdel', f, ''); await loadKey(detail.key); }} className="text-red-400 cursor-pointer"><Trash2 size={12} /></button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {(detail.keyType === 'list' || detail.keyType === 'set') && (
                  <div className="flex flex-1 flex-col min-h-0 gap-2">
                    {!connection.readOnly && (
                      <div className="flex gap-2">
                        <input value={colVal} onChange={(e) => setColVal(e.target.value)} placeholder="新增元素值" className="input-field flex-1 px-2.5 py-1 font-mono text-[12px]" />
                        <button
                          onClick={async () => {
                            if (!colVal) return;
                            await api.redisEditCollection(connection.id, dbIndex, detail.key, detail.keyType === 'list' ? 'rpush' : 'sadd', '', colVal);
                            setColVal('');
                            await loadKey(detail.key);
                          }}
                          className="btn-accent px-3 py-1 text-[12px] cursor-pointer"
                        >
                          添加
                        </button>
                      </div>
                    )}
                    <div className="flex-1 overflow-auto rounded-md border" style={{ borderColor: 'var(--border)' }}>
                      <table className="data-table">
                        <thead><tr><th className="w-12">#</th><th>成员值</th><th className="w-14 text-right">删</th></tr></thead>
                        <tbody>
                          {(detail.keyType === 'list' ? detail.listItems : detail.setMembers).map((item, idx) => (
                            <tr key={`${idx}-${item}`}>
                              <td className="font-mono opacity-50">{idx}</td>
                              <td className="font-mono selectable">{item}</td>
                              <td className="text-right">
                                {!connection.readOnly && (
                                  <button onClick={async () => { await api.redisEditCollection(connection.id, dbIndex, detail.key, detail.keyType === 'list' ? 'lrem' : 'srem', '', item); await loadKey(detail.key); }} className="text-red-400 cursor-pointer"><Trash2 size={12} /></button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {detail.keyType === 'zset' && (
                  <div className="flex flex-1 flex-col min-h-0 gap-2">
                    {!connection.readOnly && (
                      <div className="flex gap-2">
                        <input value={colField} onChange={(e) => setColField(e.target.value)} placeholder="Member" className="input-field flex-1 px-2.5 py-1 font-mono text-[12px]" />
                        <input value={colVal} onChange={(e) => setColVal(e.target.value)} placeholder="Score (数字)" className="input-field w-32 px-2.5 py-1 font-mono text-[12px]" />
                        <button
                          onClick={async () => {
                            if (!colField.trim() || !colVal.trim()) return;
                            await api.redisEditCollection(connection.id, dbIndex, detail.key, 'zadd', colField.trim(), colVal.trim());
                            setColField(''); setColVal('');
                            await loadKey(detail.key);
                          }}
                          className="btn-accent px-3 py-1 text-[12px] cursor-pointer"
                        >
                          添加/更新
                        </button>
                      </div>
                    )}
                    <div className="flex-1 overflow-auto rounded-md border" style={{ borderColor: 'var(--border)' }}>
                      <table className="data-table">
                        <thead><tr><th>Member</th><th>Score</th><th className="w-14 text-right">删</th></tr></thead>
                        <tbody>
                          {detail.zsetMembers.map(([m, s]) => (
                            <tr key={m}>
                              <td className="font-mono selectable">{m}</td>
                              <td className="font-mono font-bold" style={{ color: 'var(--accent)' }}>{s}</td>
                              <td className="text-right">
                                {!connection.readOnly && (
                                  <button onClick={async () => { await api.redisEditCollection(connection.id, dbIndex, detail.key, 'zrem', m, ''); await loadKey(detail.key); }} className="text-red-400 cursor-pointer"><Trash2 size={12} /></button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Interactive Redis CLI Console */}
          {showConsole && (
            <div className="h-52 shrink-0 flex flex-col border-t" style={{ background: 'var(--bg-editor)', borderColor: 'var(--border)' }}>
              <div className="flex-1 overflow-auto p-2.5 font-mono text-[11.5px] space-y-2 selectable">
                {cmdLogs.map((l, i) => (
                  <div key={i}>
                    <div style={{ color: 'var(--accent)' }}>redis[db{dbIndex}]&gt; {l.cmd}</div>
                    <pre className={l.isErr ? 'text-red-400 whitespace-pre-wrap' : 'opacity-90 whitespace-pre-wrap'}>{l.out}</pre>
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2 px-2.5 py-1.5 border-t" style={{ borderColor: 'var(--border)' }}>
                <span className="font-mono text-[11.5px]" style={{ color: 'var(--accent)' }}>db{dbIndex}&gt;</span>
                <input
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleExecCmd(); }}
                  placeholder="输入 Redis 命令，如 INFO server / GET foo / DBSIZE（回车执行）"
                  className="flex-1 bg-transparent font-mono text-[12px] outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* New Key Modal */}
      {newKeyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setNewKeyOpen(false)}>
          <div className="w-full max-w-md p-5 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14.5px] font-semibold">新建 Redis Key (db{dbIndex})</h3>
              <button onClick={() => setNewKeyOpen(false)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <div className="space-y-3 text-[12.5px]">
              <input value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="Key 名称" className="input-field w-full px-3 py-1.5 font-mono" />
              <select value={newKeyType} onChange={(e) => setNewKeyType(e.target.value as 'string' | 'hash' | 'list' | 'set' | 'zset')} className="input-field w-full px-3 py-1.5">
                <option value="string">STRING</option>
                <option value="hash">HASH</option>
                <option value="list">LIST</option>
                <option value="set">SET</option>
                <option value="zset">ZSET</option>
              </select>
              {(newKeyType === 'hash' || newKeyType === 'zset') && (
                <input value={newKeyField} onChange={(e) => setNewKeyField(e.target.value)} placeholder={newKeyType === 'hash' ? 'Field' : 'Member'} className="input-field w-full px-3 py-1.5 font-mono" />
              )}
              <textarea rows={3} value={newKeyVal} onChange={(e) => setNewKeyVal(e.target.value)} placeholder={newKeyType === 'zset' ? 'Score (数字)' : 'Value'} className="input-field w-full p-2.5 font-mono" />
              <input value={newKeyTtl} onChange={(e) => setNewKeyTtl(e.target.value)} placeholder="TTL 秒数（可选，留空永不过期）" className="input-field w-full px-3 py-1.5 font-mono" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setNewKeyOpen(false)} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">取消</button>
              <button onClick={() => void handleCreateKey()} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">创建</button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Delete by Prefix Modal (dry-run preview first) */}
      {batchDelOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.62)' }} onClick={() => setBatchDelOpen(false)}>
          <div className="w-full max-w-lg p-5 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14.5px] font-semibold text-red-400">按前缀批量删除 Key (db{dbIndex})</h3>
              <button onClick={() => setBatchDelOpen(false)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <p className="text-[11.5px] mb-2.5" style={{ color: 'var(--text-secondary)' }}>
              禁止使用裸通配符 <code className="kbd-chip">*</code>，必须先执行「预览匹配」确认目标清单后再使用非阻塞 <code className="kbd-chip">UNLINK</code> 删除。
            </p>
            <div className="flex gap-2 mb-3">
              <input
                value={batchPattern}
                onChange={(e) => { setBatchPattern(e.target.value); setBatchPreview(null); }}
                placeholder="例如：cache:session:*"
                className="input-field flex-1 px-3 py-1.5 font-mono text-[12px]"
              />
              <button
                disabled={batchBusy || !batchPattern.trim()}
                onClick={async () => {
                  setBatchBusy(true);
                  try {
                    const matched = await api.redisBatchDeletePrefix(connection.id, dbIndex, batchPattern.trim(), true);
                    setBatchPreview(matched);
                  } catch (e) {
                    pushToast({ type: 'error', title: '预览匹配失败', detail: String(e) });
                  } finally {
                    setBatchBusy(false);
                  }
                }}
                className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-45"
              >
                预览匹配
              </button>
            </div>
            {batchPreview && (
              <div className="rounded-md p-2.5 mb-3 text-[11.5px] max-h-56 overflow-auto font-mono" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                <div className="mb-1.5 font-sans font-semibold">
                  共匹配 {batchPreview.length} 个 Key{batchPreview.length === 0 ? '（无需删除）' : '：'}
                </div>
                {batchPreview.slice(0, 120).map((k) => (
                  <div key={k} className="truncate opacity-85">{k}</div>
                ))}
                {batchPreview.length > 120 && <div className="opacity-55 mt-1">...其余 {batchPreview.length - 120} 个未展开</div>}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setBatchDelOpen(false)} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">取消</button>
              <button
                disabled={batchBusy || !batchPreview || batchPreview.length === 0}
                onClick={async () => {
                  const ok = await confirm({
                    title: '确认批量 UNLINK 删除',
                    message: `即将从 db${dbIndex} 删除匹配「${batchPattern.trim()}」的 ${batchPreview?.length ?? 0} 个 Key！`,
                    danger: true,
                    requireText: connection.envTag === 'PROD' ? batchPattern.trim() : undefined,
                    confirmLabel: '确认删除',
                  });
                  if (!ok) return;
                  setBatchBusy(true);
                  try {
                    const deleted = await api.redisBatchDeletePrefix(connection.id, dbIndex, batchPattern.trim(), false);
                    pushToast({ type: 'success', title: `已批量删除 ${deleted.length} 个 Key` });
                    setBatchDelOpen(false);
                    setBatchPreview(null);
                    void loadDbsAndKeys(dbIndex, pattern);
                  } catch (e) {
                    pushToast({ type: 'error', title: '批量删除失败', detail: String(e) });
                  } finally {
                    setBatchBusy(false);
                  }
                }}
                className="rounded-md bg-red-600 px-4 py-1.5 text-[12px] font-medium text-white cursor-pointer disabled:opacity-40"
              >
                执行 UNLINK 删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Big Key Memory Analysis Modal */}
      {bigKeyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.62)' }} onClick={() => setBigKeyOpen(false)}>
          <div className="flex max-h-[82vh] w-full max-w-3xl flex-col p-5 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
              <h3 className="text-[14.5px] font-semibold">大 Key 内存分析 (db{dbIndex} · MEMORY USAGE)</h3>
              <div className="flex items-center gap-2">
                <button
                  disabled={bigKeys.length === 0}
                  onClick={() => {
                    const summary = bigKeys
                      .slice(0, 30)
                      .map((k) => `- ${k.key} | type=${k.keyType} | ttl=${k.ttl < 0 ? '永久' : `${k.ttl}s`} | size=${formatBytes(k.bytes)}`)
                      .join('\n');
                    openAiWithPrompt(
                      `以下是 Redis db${dbIndex}（匹配模式 \`${bigKeyPattern || '*'}\`）扫描出的 Top 大 Key 列表，请分析内存分布特征、无过期时间风险，并给出拆分与 TTL 治理建议（不要直接建议 FLUSHDB）：\n${summary}`,
                      true,
                    );
                  }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-40"
                  style={{ color: 'var(--accent)' }}
                  title="将当前大 Key 扫描结果发给 AI 分析治理建议"
                >
                  <Sparkles size={12} /> AI 分析
                </button>
                <button onClick={() => setBigKeyOpen(false)} className="cursor-pointer"><X size={15} /></button>
              </div>
            </div>
            <div className="flex gap-2 mb-3 shrink-0">
              <input
                value={bigKeyPattern}
                onChange={(e) => setBigKeyPattern(e.target.value)}
                placeholder="SCAN 模式，如 *"
                className="input-field flex-1 px-3 py-1.5 font-mono text-[12px]"
              />
              <button
                disabled={bigKeyBusy}
                onClick={async () => {
                  setBigKeyBusy(true);
                  try {
                    const list = await api.redisScanBigKeys(connection.id, dbIndex, bigKeyPattern.trim() || '*', 150);
                    setBigKeys(list);
                  } catch (e) {
                    pushToast({ type: 'error', title: '大 Key 扫描失败', detail: String(e) });
                  } finally {
                    setBigKeyBusy(false);
                  }
                }}
                className="btn-accent flex items-center gap-1 px-4 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={bigKeyBusy ? 'animate-spin' : ''} /> 开始扫描
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-auto rounded-md border" style={{ borderColor: 'var(--border)' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Key（点击定位）</th>
                    <th className="w-20">类型</th>
                    <th className="w-24">TTL</th>
                    <th className="w-28 text-right">内存占用</th>
                  </tr>
                </thead>
                <tbody>
                  {bigKeys.map((item) => (
                    <tr
                      key={item.key}
                      onClick={() => {
                        setBigKeyOpen(false);
                        void loadKey(item.key);
                      }}
                      className="cursor-pointer"
                    >
                      <td className="font-mono text-[11.5px] max-w-[340px] truncate" title={item.key}>{item.key}</td>
                      <td>
                        <span
                          className="rounded px-1.5 py-0.5 text-[9.5px] font-mono uppercase"
                          style={{ background: `${TYPE_COLOR[item.keyType] ?? '#94a3b8'}22`, color: TYPE_COLOR[item.keyType] ?? '#94a3b8' }}
                        >
                          {item.keyType}
                        </span>
                      </td>
                      <td className="font-mono text-[11.5px] opacity-75">{item.ttl < 0 ? '永久' : `${item.ttl}s`}</td>
                      <td className="font-mono text-[11.5px] text-right font-semibold" style={{ color: 'var(--accent)' }}>
                        {formatBytes(item.bytes)}
                      </td>
                    </tr>
                  ))}
                  {!bigKeyBusy && bigKeys.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        点击「开始扫描」采样最多 150 个 Key 的内存占用（按降序排列）
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
