import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Leaf,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RefreshCw,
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
import type { DbConnection, MongoCollectionInfo, MongoDbInfo } from '@/lib/types';

function formatJsonCompactMongo(value: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  const childPad = '  '.repeat(indent + 1);
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((v) => v === null || typeof v !== 'object')) {
      return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
    }
    return `[\n${value.map((v) => `${childPad}${formatJsonCompactMongo(v, indent + 1)}`).join(',\n')}\n${pad}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([k, v]) => `${childPad}${JSON.stringify(k)}: ${formatJsonCompactMongo(v, indent + 1)}`).join(',\n')}\n${pad}}`;
}

interface MongoWorkbenchProps {
  connection: DbConnection;
}

export const MongoWorkbench: React.FC<MongoWorkbenchProps> = ({ connection }) => {
  const { pushToast, confirm, openAiWithPrompt, patchAiToolBridge, setAiCodeTarget } = useAppStore();
  const [dbs, setDbs] = useState<MongoDbInfo[]>([]);
  const [activeDb, setActiveDb] = useState(connection.databaseName || '');
  const [collections, setCollections] = useState<MongoCollectionInfo[]>([]);
  const [activeColl, setActiveColl] = useState('');
  const [loading, setLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [compactJson, setCompactJson] = useState(true);
  const collListResize = useResizableWidth('winops_mongo_colls_width_v1', 220, 160, 520, 'left');

  const [filterJson, setFilterJson] = useState('{}');
  const [sortJson, setSortJson] = useState('{"_id": -1}');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [docs, setDocs] = useState<Record<string, unknown>[]>([]);
  const [total, setTotal] = useState(0);
  const [latencyMs, setLatencyMs] = useState(0);

  // Document Editor Modal (insert or edit)
  const [docModal, setDocModal] = useState<{
    mode: 'insert' | 'edit';
    idJson?: string;
    targetColl?: string;
    text: string;
  } | null>(null);

  // Command Console
  const [showConsole, setShowConsole] = useState(false);
  const [cmdInput, setCmdInput] = useState('{"dbStats": 1}');
  const [cmdOutput, setCmdOutput] = useState('');

  useEffect(() => {
    patchAiToolBridge({
      applyMongoFilter: (json: string) => {
        setFilterJson(json.trim());
      },
    });
    return () => patchAiToolBridge({ applyMongoFilter: undefined });
  }, [patchAiToolBridge]);

  const loadDbs = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      const list = await api.mongoListDbs(connection.id);
      setDbs(list);
      if (!activeDb && list.length > 0) {
        const preferred =
          (connection.databaseName && list.find((d) => d.name === connection.databaseName)?.name) ||
          list.find((d) => !['admin', 'local', 'config'].includes(d.name))?.name ||
          list[0].name;
        setActiveDb(preferred);
      }
    } catch (e) {
      pushToast({ type: 'error', title: '获取 MongoDB 数据库列表失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [connection.id, connection.databaseName, activeDb, pushToast]);

  const loadCollections = useCallback(
    async (dbName: string) => {
      if (!isTauriEnv() || !dbName) return;
      setLoading(true);
      try {
        const list = await api.mongoListCollections(connection.id, dbName);
        setCollections(list);
        if (list.length > 0 && !list.some((c) => c.name === activeColl)) {
          setActiveColl(list[0].name);
        } else if (list.length === 0) {
          setActiveColl('');
          setDocs([]);
          setTotal(0);
        }
      } catch (e) {
        pushToast({ type: 'error', title: `获取 ${dbName} 集合失败`, detail: String(e) });
      } finally {
        setLoading(false);
      }
    },
    [connection.id, activeColl, pushToast],
  );

  const loadDocs = useCallback(
    async (dbName = activeDb, collName = activeColl, nextPage = page) => {
      if (!isTauriEnv() || !dbName || !collName) return;
      setLoading(true);
      try {
        const res = await api.mongoFindDocs({
          connectionId: connection.id,
          databaseName: dbName,
          collection: collName,
          filterJson,
          sortJson,
          skip: (nextPage - 1) * pageSize,
          limit: pageSize,
        });
        setDocs(res.docs);
        setTotal(res.total);
        setLatencyMs(res.latencyMs);
      } catch (e) {
        pushToast({ type: 'error', title: '查询文档失败', detail: String(e) });
      } finally {
        setLoading(false);
      }
    },
    [connection.id, activeDb, activeColl, page, filterJson, sortJson, pushToast],
  );

  useEffect(() => {
    void loadDbs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id]);

  useEffect(() => {
    if (activeDb) void loadCollections(activeDb);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDb]);

  useEffect(() => {
    if (activeDb && activeColl) {
      setPage(1);
      void loadDocs(activeDb, activeColl, 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDb, activeColl]);

  const handleSaveDoc = async () => {
    if (!docModal || !activeDb) return;
    const coll = (docModal.targetColl || activeColl).trim();
    if (!coll) {
      pushToast({ type: 'warning', title: '请输入集合名称' });
      return;
    }
    try {
      if (docModal.mode === 'insert') {
        await api.mongoInsertDoc(connection.id, activeDb, coll, docModal.text);
        pushToast({ type: 'success', title: `已插入文档到 ${coll}` });
        await loadCollections(activeDb);
        setActiveColl(coll);
      } else if (docModal.idJson) {
        await api.mongoUpdateDoc(connection.id, activeDb, coll, docModal.idJson, docModal.text);
        pushToast({ type: 'success', title: '文档已更新' });
      }
      setDocModal(null);
      await loadDocs(activeDb, coll, page);
    } catch (e) {
      pushToast({ type: 'error', title: '保存文档失败', detail: String(e) });
    }
  };

  const handleDeleteDoc = async (doc: Record<string, unknown>) => {
    if (doc._id === undefined) {
      pushToast({ type: 'warning', title: '文档缺少 _id，无法按主键删除' });
      return;
    }
    const idJson = JSON.stringify(doc._id);
    const ok = await confirm({
      title: '删除 MongoDB 文档',
      message: `确认从 ${activeDb}.${activeColl} 删除文档：\n_id: ${idJson}`,
      danger: true,
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      await api.mongoDeleteDoc(connection.id, activeDb, activeColl, idJson);
      pushToast({ type: 'success', title: '文档已删除' });
      await loadDocs(activeDb, activeColl, page);
    } catch (e) {
      pushToast({ type: 'error', title: '删除文档失败', detail: String(e) });
    }
  };

  const handleDropCollection = async (collName: string) => {
    const ok = await confirm({
      title: `删除集合「${collName}」`,
      message: `将永久删除 ${activeDb}.${collName} 及全部文档！`,
      danger: true,
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      await api.mongoDropCollection(connection.id, activeDb, collName);
      pushToast({ type: 'success', title: `集合 ${collName} 已删除` });
      if (activeColl === collName) setActiveColl('');
      await loadCollections(activeDb);
    } catch (e) {
      pushToast({ type: 'error', title: '删除集合失败', detail: String(e) });
    }
  };

  const handleRunCmd = async () => {
    if (!activeDb) return;
    try {
      const res = await api.mongoRunCommand(connection.id, activeDb, cmdInput);
      setCmdOutput(JSON.stringify(res, null, 2));
    } catch (e) {
      setCmdOutput(`错误: ${String(e)}`);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const isTls = connection.sslMode === 'require' || connection.sslMode === 'insecure';

  return (
    <div className="flex h-full flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="btn-ghost p-1 cursor-pointer shrink-0"
            title={sidebarOpen ? '收起集合列表' : '展开集合列表'}
            style={{ color: !sidebarOpen ? 'var(--accent)' : undefined }}
          >
            {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
          <Leaf size={14} className="text-emerald-400" />
          <span className="text-[13px] font-semibold">{connection.name}</span>
          <span className="font-mono text-[11px] opacity-65">{connection.host}:{connection.port}</span>
          {isTls && (
            <span className="rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold" style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399' }}>
              {connection.sslMode === 'insecure' ? 'TLS*' : 'TLS'}
            </span>
          )}
          <EnvBadge env={connection.envTag} />
          <select
            value={activeDb}
            onChange={(e) => setActiveDb(e.target.value)}
            className="input-field px-2 py-0.5 text-[11.5px] font-mono max-w-[180px]"
          >
            <option value="">选择数据库...</option>
            {dbs.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name} ({formatBytes(d.sizeOnDisk)})
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          {!connection.readOnly && activeDb && (
            <button
              onClick={() =>
                setDocModal({
                  mode: 'insert',
                  targetColl: activeColl || 'new_collection',
                  text: '{\n  "name": "example",\n  "createdAt": "2026-12-24"\n}',
                })
              }
              className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
            >
              <Plus size={12} /> 新建文档
            </button>
          )}
          <button
            onClick={() => setCompactJson((v) => !v)}
            className="btn-ghost px-2 py-1 text-[11px] cursor-pointer"
            style={{ color: compactJson ? 'var(--accent)' : undefined }}
            title="切换紧凑数组展示"
          >
            {compactJson ? '紧凑 JSON' : '展开 JSON'}
          </button>
          <button
            onClick={() => setShowConsole((v) => !v)}
            className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
            style={{ color: showConsole ? 'var(--accent)' : undefined, borderColor: showConsole ? 'var(--accent)' : undefined }}
          >
            <Terminal size={12} /> 命令
          </button>
          <button onClick={() => { void loadDbs(); if (activeDb) void loadCollections(activeDb); }} className="btn-ghost p-1.5 cursor-pointer" title="刷新">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Main Split */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Collections Sidebar */}
        {sidebarOpen && (
        <>
        <aside className="flex shrink-0 flex-col min-h-0" style={{ width: collListResize.width, background: 'var(--bg-sidebar)' }}>
          <div className="px-3 py-2 text-[11.5px] font-semibold" style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
            集合列表 ({collections.length})
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {collections.map((c) => {
              const active = c.name === activeColl;
              return (
                <div
                  key={c.name}
                  onClick={() => setActiveColl(c.name)}
                  className="group flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                  style={{ background: active ? 'var(--accent-soft)' : undefined }}
                >
                  <span className="flex-1 truncate font-mono text-[12px]" title={c.name}>{c.name}</span>
                  <span className="text-[10px] font-mono opacity-55">{c.docCount}</span>
                  {!connection.readOnly && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDropCollection(c.name);
                      }}
                      className="hidden group-hover:block text-red-400 cursor-pointer"
                      title="删除集合"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}
            {!loading && collections.length === 0 && (
              <div className="py-8 px-2 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                当前数据库暂无集合
              </div>
            )}
          </div>
        </aside>
        <ResizeHandle
          onMouseDown={collListResize.onMouseDown}
          onDoubleClick={collListResize.reset}
          title="左右拖拽调整集合列表宽度（双击恢复默认）"
        />
        </>
        )}

        {/* Docs Workspace */}
        <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          {/* Filter / Sort Bar */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
              <span className="text-[11px] font-mono opacity-65 shrink-0">Filter</span>
              <input
                value={filterJson}
                onChange={(e) => setFilterJson(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); void loadDocs(activeDb, activeColl, 1); } }}
                className="input-field flex-1 px-2.5 py-1 font-mono text-[11.5px]"
                placeholder='{"status": "active"}'
              />
              <button
                onClick={() => {
                  setAiCodeTarget('mongo-filter');
                  const sampleKeys = docs[0] ? Object.keys(docs[0]).slice(0, 24).join(', ') : '未知（尚未加载文档）';
                  openAiWithPrompt(
                    `请帮我为 MongoDB 集合 \`${activeDb || '<db>'}.${activeColl || '<collection>'}\` 编写严格合法的 JSON 查询 Filter（当前 Filter: \`${filterJson}\`）。\n参考示例文档字段：${sampleKeys}\n我的查询条件是：`,
                    false,
                  );
                }}
                className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap shrink-0"
                style={{ color: 'var(--accent)' }}
                title="让 AI 根据自然语言编写 MongoDB JSON Filter"
              >
                <Sparkles size={11} /> AI 写 Filter
              </button>
            </div>
            <div className="flex items-center gap-1.5 w-48">
              <span className="text-[11px] font-mono opacity-65 shrink-0">Sort</span>
              <input
                value={sortJson}
                onChange={(e) => setSortJson(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); void loadDocs(activeDb, activeColl, 1); } }}
                className="input-field flex-1 px-2 py-1 font-mono text-[11.5px]"
              />
            </div>
            <button
              onClick={() => { setPage(1); void loadDocs(activeDb, activeColl, 1); }}
              className="btn-accent flex items-center gap-1 px-3 py-1 text-[11.5px] cursor-pointer"
            >
              <Play size={11} fill="currentColor" /> 查询
            </button>
          </div>

          {/* Document Cards List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 selectable">
            {!activeColl ? (
              <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                选择左侧数据库与集合以浏览 JSON 文档
              </div>
            ) : docs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                无匹配文档
              </div>
            ) : (
              docs.map((doc, idx) => {
                const jsonStr = compactJson ? formatJsonCompactMongo(doc) : JSON.stringify(doc, null, 2);
                const idLabel = doc._id !== undefined ? JSON.stringify(doc._id) : `#${(page - 1) * pageSize + idx + 1}`;
                return (
                  <div
                    key={`${idLabel}-${idx}`}
                    className="rounded-lg overflow-hidden"
                    style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
                  >
                    <div
                      className="flex items-center justify-between gap-2 px-3 py-1 text-[11px]"
                      style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}
                    >
                      <span className="font-mono opacity-80 truncate">_id: {idLabel}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={async () => { await copyToClipboard(jsonStr); pushToast({ type: 'success', title: '已复制文档 JSON' }); }}
                          className="opacity-65 hover:opacity-100 cursor-pointer"
                          title="复制"
                        >
                          <Copy size={12} />
                        </button>
                        {!connection.readOnly && doc._id !== undefined && (
                          <>
                            <button
                              onClick={() => setDocModal({ mode: 'edit', idJson: JSON.stringify(doc._id), targetColl: activeColl, text: jsonStr })}
                              className="opacity-65 hover:opacity-100 cursor-pointer"
                              title="编辑"
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              onClick={() => void handleDeleteDoc(doc)}
                              className="text-red-400 opacity-75 hover:opacity-100 cursor-pointer"
                              title="删除"
                            >
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <pre className="p-3 font-mono text-[11.5px] leading-relaxed overflow-x-auto whitespace-pre-wrap break-all">
                      {jsonStr}
                    </pre>
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination Footer */}
          <div className="flex items-center justify-between px-3 py-1.5 text-[11.5px] shrink-0" style={{ background: 'var(--bg-elevated)', borderTop: '1px solid var(--border)' }}>
            <span className="font-mono opacity-75">
              共 {total} 条文档 · {latencyMs} ms
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => { const np = page - 1; setPage(np); void loadDocs(activeDb, activeColl, np); }}
                className="btn-ghost p-1 cursor-pointer disabled:opacity-40"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="font-mono">{page} / {totalPages}</span>
              <button
                disabled={page >= totalPages}
                onClick={() => { const np = page + 1; setPage(np); void loadDocs(activeDb, activeColl, np); }}
                className="btn-ghost p-1 cursor-pointer disabled:opacity-40"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          </div>

          {/* Run Command Console */}
          {showConsole && (
            <div className="h-44 shrink-0 flex flex-col border-t" style={{ background: 'var(--bg-editor)', borderColor: 'var(--border)' }}>
              <div className="flex items-center gap-2 px-2.5 py-1.5 border-b" style={{ borderColor: 'var(--border)' }}>
                <input
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleRunCmd(); }}
                  placeholder='{"dbStats": 1} 或 {"listCollections": 1}'
                  className="input-field flex-1 px-2 py-1 font-mono text-[11.5px]"
                />
                <button onClick={() => void handleRunCmd()} className="btn-accent px-3 py-1 text-[11.5px] cursor-pointer">
                  执行命令
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-2.5 font-mono text-[11.5px] selectable whitespace-pre-wrap">
                {cmdOutput || '示例：{"dbStats": 1} / {"serverStatus": 1} / {"buildInfo": 1}'}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Insert / Edit Document Modal */}
      {docModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setDocModal(null)}>
          <div
            className="w-full max-w-xl p-5 shadow-2xl"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14.5px] font-semibold">
                {docModal.mode === 'insert' ? '新建 MongoDB 文档' : `编辑文档 (${docModal.idJson})`}
              </h3>
              <button onClick={() => setDocModal(null)} className="cursor-pointer"><X size={15} /></button>
            </div>
            {docModal.mode === 'insert' && (
              <label className="block mb-2.5 text-[12px]">
                <span className="block mb-1 opacity-75">目标集合（不存在将自动创建）</span>
                <input
                  value={docModal.targetColl ?? ''}
                  onChange={(e) => setDocModal({ ...docModal, targetColl: e.target.value })}
                  className="input-field w-full px-3 py-1.5 font-mono"
                />
              </label>
            )}
            <textarea
              rows={12}
              value={docModal.text}
              onChange={(e) => setDocModal({ ...docModal, text: e.target.value })}
              className="input-field w-full p-3 font-mono text-[12px] selectable resize-y"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setDocModal(null)} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">取消</button>
              <button onClick={() => void handleSaveDoc()} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
