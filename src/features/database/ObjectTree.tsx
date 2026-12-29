import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  Database,
  Download,
  Edit3,
  Eraser,
  Eye,
  EyeOff,
  FileCode2,
  FolderPlus,
  GitCompare,
  KeyRound,
  Layers,
  Leaf,
  Loader2,
  Lock,
  PlugZap,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Table2,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { EnvBadge } from '@/components/Common';
import { useAppStore } from '@/store/useAppStore';
import type {
  DatabaseInfo,
  DatabaseObjects,
  DbConnection,
  TableMeta,
} from '@/lib/types';

export interface TreeContextMenu {
  x: number;
  y: number;
  kind: 'connection' | 'database' | 'table' | 'view';
  connection: DbConnection;
  databaseName?: string;
  table?: TableMeta;
}

interface ObjectTreeProps {
  connections: DbConnection[];
  databasesByConn: Record<string, DatabaseInfo[]>;
  objectsByKey: Record<string, DatabaseObjects>;
  loadingKeys: Set<string>;
  expandedConns: Set<string>;
  expandedDbs: Set<string>;
  expandedCats: Set<string>;
  expandedTables: Set<string>;
  activeConnId: string;
  activeDbName: string;
  activeTableName: string;
  isTauri: boolean;
  onToggleConn: (conn: DbConnection) => void;
  onToggleDb: (conn: DbConnection, dbName: string) => void;
  onToggleCat: (key: string) => void;
  onToggleTable: (key: string) => void;
  onSelectDb: (conn: DbConnection, dbName: string) => void;
  onSelectTable: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onOpenTableData: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onOpenTableStructure: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onOpenMiddleware: (conn: DbConnection) => void;
  onNewQuery: (conn: DbConnection, dbName: string, initialSql?: string) => void;
  onNewConnection: () => void;
  onEditConnection: (conn: DbConnection) => void;
  onTestConnection: (conn: DbConnection) => void;
  onDeleteConnection: (conn: DbConnection) => void;
  onRefreshConn: (conn: DbConnection) => void;
  onRefreshDb: (conn: DbConnection, dbName: string) => void;
  onCreateDatabase: (conn: DbConnection) => void;
  onDropDatabase: (conn: DbConnection, dbName: string) => void;
  onCreateTable: (conn: DbConnection, dbName: string) => void;
  onCopyTable: (conn: DbConnection, dbName: string, table: TableMeta, withData: boolean) => void;
  onRenameTable: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onTruncateTable: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onDropTable: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onExportTableDump: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onCompareTableSchema: (conn: DbConnection, dbName: string, table: TableMeta) => void;
  onCopyText: (text: string, label: string) => void;
  onCreateDemo: () => void;
  onSelectObjectsOverview: (conn: DbConnection, dbName: string) => void;
}

const objKey = (connId: string, dbName: string) => `${connId}::${dbName}`;
const catKey = (connId: string, dbName: string, cat: string) => `${connId}::${dbName}::${cat}`;
const tblKey = (connId: string, dbName: string, name: string) => `${connId}::${dbName}::tbl::${name}`;

export const ObjectTree: React.FC<ObjectTreeProps> = ({
  connections,
  databasesByConn,
  objectsByKey,
  loadingKeys,
  expandedConns,
  expandedDbs,
  expandedCats,
  expandedTables,
  activeConnId,
  activeDbName,
  activeTableName,
  isTauri,
  onToggleConn,
  onToggleDb,
  onToggleCat,
  onToggleTable,
  onSelectDb,
  onSelectTable,
  onOpenTableData,
  onOpenTableStructure,
  onOpenMiddleware,
  onNewQuery,
  onNewConnection,
  onEditConnection,
  onTestConnection,
  onDeleteConnection,
  onRefreshConn,
  onRefreshDb,
  onCreateDatabase,
  onDropDatabase,
  onCreateTable,
  onCopyTable,
  onRenameTable,
  onTruncateTable,
  onDropTable,
  onExportTableDump,
  onCompareTableSchema,
  onCopyText,
  onCreateDemo,
  onSelectObjectsOverview,
}) => {
  const [filter, setFilter] = useState('');
  const [showSystemDbs, setShowSystemDbs] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<TreeContextMenu | null>(null);
  const treeScrollRef = useRef<HTMLDivElement>(null);
  const lastTreeScrollRef = useRef(0);
  const activePage = useAppStore((s) => s.activePage);

  // Restore exact tree scroll position when returning from another module (keep-alive)
  useEffect(() => {
    if (activePage === 'database' && treeScrollRef.current) {
      treeScrollRef.current.scrollTop = lastTreeScrollRef.current;
    }
  }, [activePage]);

  useEffect(() => {
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
    };
  }, []);

  // Scroll the highlighted connection/database/table into view when switching tabs
  useEffect(() => {
    const box = treeScrollRef.current;
    if (!box) return;
    const timer = window.setTimeout(() => {
      const target = box.querySelector('[data-tree-active="true"]');
      if (target instanceof HTMLElement) {
        target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeConnId, activeDbName, activeTableName]);

  const openCtx = (e: React.MouseEvent, menu: Omit<TreeContextMenu, 'x' | 'y'>) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(window.innerWidth - 210, e.clientX);
    const y = Math.min(window.innerHeight - 300, e.clientY);
    setCtxMenu({ ...menu, x, y });
  };

  const q = filter.trim().toLowerCase();
  const isFiltering = q.length > 0;

  const totalMatchedObjects = useMemo(() => {
    if (!isFiltering) return 0;
    let count = 0;
    for (const objs of Object.values(objectsByKey)) {
      for (const t of [...objs.tables, ...objs.views]) {
        if (
          t.name.toLowerCase().includes(q) ||
          (t.comment && t.comment.toLowerCase().includes(q)) ||
          t.columns.some(
            (c) => c.name.toLowerCase().includes(q) || (c.comment && c.comment.toLowerCase().includes(q)),
          )
        ) {
          count += 1;
        }
      }
    }
    return count;
  }, [isFiltering, objectsByKey, q]);

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Tree Toolbar */}
      <div className="px-2.5 pt-2.5 pb-2 space-y-2 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center justify-between gap-1">
          <span className="text-[12px] font-semibold flex items-center gap-1.5">
            <Database size={14} style={{ color: 'var(--accent)' }} />
            对象浏览器
          </span>
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => setShowSystemDbs((v) => !v)}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--hover-bg)] cursor-pointer"
              style={{ color: showSystemDbs ? 'var(--accent)' : 'var(--text-secondary)' }}
              title={showSystemDbs ? '隐藏系统库 (information_schema 等)' : '显示系统库'}
            >
              {showSystemDbs ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
            <button
              onClick={onNewConnection}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--hover-bg)] cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              title="新建数据库连接"
            >
              <Plus size={14} />
            </button>
            {isTauri && (
              <button
                onClick={onCreateDemo}
                className="flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium cursor-pointer"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                title="创建示例 SQLite 数据库"
              >
                <Sparkles size={11} /> 示例
              </button>
            )}
          </div>
        </div>
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="搜索连接、库名、表名、注释、字段..."
            className="input-field w-full pl-7 pr-7 py-1 text-[11.5px]"
          />
          {filter && (
            <button
              onClick={() => setFilter('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
              title="清空搜索"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {isFiltering && (
          <div className="flex items-center justify-between text-[10.5px] px-0.5" style={{ color: 'var(--text-secondary)' }}>
            <span>已自动展开匹配项</span>
            <span className="font-mono" style={{ color: 'var(--accent)' }}>命中表/视图 {totalMatchedObjects}</span>
          </div>
        )}
      </div>

      {/* Tree Content */}
      <div
        ref={treeScrollRef}
        onScroll={(e) => {
          lastTreeScrollRef.current = e.currentTarget.scrollTop;
        }}
        className="flex-1 overflow-y-auto px-1.5 py-1.5 select-none"
      >
        {connections.length === 0 ? (
          <div className="px-3 py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            {isTauri ? (
              <>
                <p>暂无数据库连接</p>
                <div className="mt-3 flex flex-col gap-2">
                  <button onClick={onNewConnection} className="btn-accent py-1.5 text-[12px] cursor-pointer">
                    + 新建连接
                  </button>
                  <button onClick={onCreateDemo} className="btn-ghost py-1.5 text-[12px] cursor-pointer">
                    创建示例 SQLite 库
                  </button>
                </div>
              </>
            ) : (
              '预览模式：打包为 .exe 后可展开真实 MySQL / PostgreSQL / SQLite 连接树'
            )}
          </div>
        ) : (
          connections.map((conn) => {
            const matchTableMeta = (t: TableMeta, dbName: string) =>
              !q ||
              t.name.toLowerCase().includes(q) ||
              (t.comment && t.comment.toLowerCase().includes(q)) ||
              dbName.toLowerCase().includes(q) ||
              t.columns.some(
                (c) => c.name.toLowerCase().includes(q) || (c.comment && c.comment.toLowerCase().includes(q)),
              );
            const allDbs = databasesByConn[conn.id] ?? [];
            const visibleDbs = allDbs.filter((d) => {
              if (!showSystemDbs && d.isSystem) return false;
              if (!q) return true;
              if (d.name.toLowerCase().includes(q) || conn.name.toLowerCase().includes(q)) return true;
              const objs = objectsByKey[objKey(conn.id, d.name)];
              if (!objs) return false;
              return (
                objs.tables.some((t) => matchTableMeta(t, d.name)) ||
                objs.views.some((v) => matchTableMeta(v, d.name))
              );
            });
            const isConnOpen = expandedConns.has(conn.id) || (isFiltering && visibleDbs.length > 0);
            const isConnLoading = loadingKeys.has(`conn::${conn.id}`);
            const isMiddleware =
              conn.dbType === 'redis' ||
              conn.dbType === 'mqtt' ||
              conn.dbType === 'mongodb' ||
              conn.dbType === 'kafka';
            const dbTypeColor =
              conn.dbType === 'mysql' ? '#38bdf8' :
              conn.dbType === 'postgres' ? '#818cf8' :
              conn.dbType === 'sqlserver' ? '#ef4444' :
              conn.dbType === 'clickhouse' ? '#f59e0b' :
              conn.dbType === 'mongodb' ? '#10b981' :
              conn.dbType === 'redis' ? '#f43f5e' :
              conn.dbType === 'kafka' ? '#f97316' :
              conn.dbType === 'mqtt' ? '#14b8a6' :
              '#34d399';
            const isTls = conn.sslMode === 'require' || conn.sslMode === 'insecure';

            return (
              <div key={conn.id} className="mb-1">
                {/* Level 1: Connection */}
                <div
                  data-tree-active={activeConnId === conn.id && !activeDbName && !activeTableName ? 'true' : undefined}
                  onClick={() => (isMiddleware ? onOpenMiddleware(conn) : onToggleConn(conn))}
                  onContextMenu={(e) => openCtx(e, { kind: 'connection', connection: conn })}
                  className="group flex items-center gap-1.5 rounded-md px-1.5 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                  style={{
                    background: activeConnId === conn.id && !activeDbName ? 'var(--accent-soft)' : undefined,
                    boxShadow: activeConnId === conn.id && !activeDbName ? 'inset 3px 0 0 var(--accent)' : undefined,
                  }}
                >
                  {isMiddleware ? (
                    <span className="w-3 shrink-0" />
                  ) : isConnLoading ? (
                    <Loader2 size={13} className="animate-spin shrink-0 opacity-70" />
                  ) : isConnOpen ? (
                    <ChevronDown size={13} className="shrink-0 opacity-65" />
                  ) : (
                    <ChevronRight size={13} className="shrink-0 opacity-65" />
                  )}
                  {conn.dbType === 'redis' ? (
                    <KeyRound size={14} style={{ color: dbTypeColor }} className="shrink-0" />
                  ) : conn.dbType === 'mqtt' ? (
                    <Radio size={14} style={{ color: dbTypeColor }} className="shrink-0" />
                  ) : conn.dbType === 'mongodb' ? (
                    <Leaf size={14} style={{ color: dbTypeColor }} className="shrink-0" />
                  ) : conn.dbType === 'kafka' ? (
                    <Layers size={14} style={{ color: dbTypeColor }} className="shrink-0" />
                  ) : (
                    <Server size={14} style={{ color: dbTypeColor }} className="shrink-0" />
                  )}
                  <span className="flex-1 truncate text-[12.5px] font-semibold" title={`${conn.dbType.toUpperCase()} · ${conn.host}:${conn.port}`}>
                    {conn.name}
                  </span>
                  {isMiddleware && (
                    <span className="rounded px-1 py-0.5 text-[9px] font-mono uppercase opacity-75" style={{ background: `${dbTypeColor}22`, color: dbTypeColor }}>
                      {conn.dbType === 'mongodb' ? 'mongo' : conn.dbType}
                      {isTls ? '·tls' : ''}
                    </span>
                  )}
                  {conn.readOnly && (
                    <span title="只读保护">
                      <Lock size={11} className="text-amber-400 shrink-0" />
                    </span>
                  )}
                  <EnvBadge env={conn.envTag} />
                </div>

                {/* Level 2: Databases */}
                {isConnOpen && (
                  <div className="ml-2.5 pl-1 border-l" style={{ borderColor: 'var(--border)' }}>
                    {isConnLoading && allDbs.length === 0 ? (
                      <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        正在加载数据库列表...
                      </div>
                    ) : visibleDbs.length === 0 ? (
                      <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {allDbs.length === 0 ? '右键刷新或检查连接' : '无匹配数据库'}
                      </div>
                    ) : (
                      visibleDbs.map((db) => {
                        const dk = objKey(conn.id, db.name);
                        const isDbLoading = loadingKeys.has(dk);
                        const isDbActive = activeConnId === conn.id && activeDbName === db.name && !activeTableName;
                        const isDbContainingActiveTable = activeConnId === conn.id && activeDbName === db.name && Boolean(activeTableName);
                        const objs = objectsByKey[dk];

                        const matchTable = (t: TableMeta) => matchTableMeta(t, db.name);

                        const tables = (objs?.tables ?? []).filter(matchTable);
                        const views = (objs?.views ?? []).filter(matchTable);
                        const routines = (objs?.routines ?? []).filter(
                          (r) => !q || r.name.toLowerCase().includes(q) || db.name.toLowerCase().includes(q),
                        );
                        const hasFilterHits = isFiltering && objs && (tables.length > 0 || views.length > 0 || routines.length > 0);
                        const isDbOpen = expandedDbs.has(dk) || Boolean(hasFilterHits);

                        return (
                          <div key={dk} className="my-0.5">
                            <div
                              data-tree-active={isDbActive ? 'true' : undefined}
                              onClick={() => onSelectDb(conn, db.name)}
                              onDoubleClick={() => onToggleDb(conn, db.name)}
                              onContextMenu={(e) =>
                                openCtx(e, { kind: 'database', connection: conn, databaseName: db.name })
                              }
                              className="group flex items-center gap-1.5 rounded-md px-1.5 py-1 cursor-pointer hover:bg-[var(--hover-bg)]"
                              style={{
                                background: isDbActive
                                  ? 'var(--accent-soft)'
                                  : isDbContainingActiveTable
                                    ? 'rgba(148,163,184,0.08)'
                                    : undefined,
                                boxShadow: isDbActive ? 'inset 3px 0 0 var(--accent)' : undefined,
                                opacity: db.isSystem ? 0.65 : 1,
                              }}
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleDb(conn, db.name);
                                }}
                                className="flex items-center justify-center cursor-pointer"
                              >
                                {isDbLoading ? (
                                  <Loader2 size={12} className="animate-spin opacity-70" />
                                ) : isDbOpen ? (
                                  <ChevronDown size={12} className="opacity-65" />
                                ) : (
                                  <ChevronRight size={12} className="opacity-65" />
                                )}
                              </button>
                              <Database
                                size={13}
                                style={{ color: isDbActive ? 'var(--accent)' : '#f59e0b' }}
                                className="shrink-0"
                              />
                              <span
                                className="flex-1 truncate text-[12px] font-mono"
                                style={{ fontWeight: isDbActive ? 700 : 500 }}
                                title={`${db.name} (${db.charset || '-'})`}
                              >
                                {db.name}
                              </span>
                              {db.tableCount >= 0 && (
                                <span className="text-[10px] font-mono opacity-45">{db.tableCount}</span>
                              )}
                            </div>

                            {/* Level 3: Categories */}
                            {isDbOpen && objs && (
                              <div className="ml-2.5 pl-1 border-l" style={{ borderColor: 'var(--border)' }}>
                                {/* Tables Category */}
                                {(() => {
                                  const ck = catKey(conn.id, db.name, 'tables');
                                  const isOpen = expandedCats.has(ck) || (isFiltering && tables.length > 0);
                                  return (
                                    <div>
                                      <div
                                        onClick={() => {
                                          onToggleCat(ck);
                                          onSelectObjectsOverview(conn, db.name);
                                        }}
                                        className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[11.5px] cursor-pointer hover:bg-[var(--hover-bg)]"
                                        style={{ color: 'var(--text-secondary)' }}
                                      >
                                        {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                        <Table2 size={12} className="text-emerald-400" />
                                        <span className="flex-1">表</span>
                                        <span className="font-mono text-[10px] opacity-60">{tables.length}</span>
                                      </div>
                                      {isOpen && (
                                        <div className="ml-2 pl-1 border-l" style={{ borderColor: 'var(--border)' }}>
                                          {tables.map((t) => {
                                            const tk = tblKey(conn.id, db.name, t.name);
                                            const tOpen = expandedTables.has(tk);
                                            const isTblActive =
                                              activeConnId === conn.id &&
                                              activeDbName === db.name &&
                                              activeTableName === t.name;
                                            return (
                                              <div key={tk}>
                                                <div
                                                  data-tree-active={isTblActive ? 'true' : undefined}
                                                  onClick={() => onSelectTable(conn, db.name, t)}
                                                  onDoubleClick={() => onOpenTableData(conn, db.name, t)}
                                                  onContextMenu={(e) =>
                                                    openCtx(e, {
                                                      kind: 'table',
                                                      connection: conn,
                                                      databaseName: db.name,
                                                      table: t,
                                                    })
                                                  }
                                                  className="group flex items-center gap-1 rounded px-1 py-0.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                                                  style={{
                                                    background: isTblActive ? 'var(--accent-soft)' : undefined,
                                                    boxShadow: isTblActive ? 'inset 3px 0 0 var(--accent)' : undefined,
                                                    color: isTblActive ? 'var(--accent)' : undefined,
                                                  }}
                                                  title={`${t.name}${t.comment ? ` · ${t.comment}` : ''}\n双击打开表数据，右键更多操作`}
                                                >
                                                  <button
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      onToggleTable(tk);
                                                    }}
                                                    className="opacity-55 hover:opacity-100 cursor-pointer"
                                                  >
                                                    {tOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                                  </button>
                                                  <Table2 size={12} className="text-emerald-400/90 shrink-0" />
                                                  <span className={`truncate text-[11.5px] font-mono ${isTblActive ? 'font-bold' : ''} ${t.comment ? 'max-w-[65%]' : 'flex-1'}`}>
                                                    {t.name}
                                                  </span>
                                                  {t.comment && (
                                                    <span className="flex-1 truncate text-[10px] opacity-55 ml-1" style={{ color: 'var(--text-secondary)' }}>
                                                      {t.comment}
                                                    </span>
                                                  )}
                                                  <button
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      onOpenTableStructure(conn, db.name, t);
                                                    }}
                                                    className="hidden group-hover:flex rounded px-1 text-[9.5px] hover:bg-[var(--accent-soft)] cursor-pointer shrink-0"
                                                    style={{ color: 'var(--accent)' }}
                                                    title="设计表 / 结构与 DDL"
                                                  >
                                                    结构
                                                  </button>
                                                </div>
                                                {tOpen && (
                                                  <div className="ml-4 pl-1.5 border-l" style={{ borderColor: 'var(--border)' }}>
                                                    {t.columns.map((c) => (
                                                      <div
                                                        key={c.name}
                                                        className="flex items-center gap-1.5 py-0.5 px-1 text-[10.5px] font-mono opacity-85"
                                                        title={`${c.name} · ${c.dataType}${c.comment ? ` · ${c.comment}` : ''}`}
                                                      >
                                                        {c.isPrimaryKey ? (
                                                          <KeyRound size={10} className="text-amber-400 shrink-0" />
                                                        ) : (
                                                          <Columns3 size={10} className="text-sky-400 shrink-0 opacity-75" />
                                                        )}
                                                        <span className="truncate">{c.name}</span>
                                                        {c.comment && (
                                                          <span className="truncate text-[9.5px] opacity-60 font-sans" style={{ color: 'var(--text-secondary)' }}>
                                                            {c.comment}
                                                          </span>
                                                        )}
                                                        <span className="ml-auto text-[9.5px] opacity-45 shrink-0">{c.dataType}</span>
                                                      </div>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                          {tables.length === 0 && (
                                            <div className="px-2 py-0.5 text-[10.5px] opacity-50">空</div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                {/* Views Category */}
                                {views.length > 0 && (() => {
                                  const ck = catKey(conn.id, db.name, 'views');
                                  const isOpen = expandedCats.has(ck) || (isFiltering && views.length > 0);
                                  return (
                                    <div>
                                      <div
                                        onClick={() => onToggleCat(ck)}
                                        className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[11.5px] cursor-pointer hover:bg-[var(--hover-bg)]"
                                        style={{ color: 'var(--text-secondary)' }}
                                      >
                                        {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                        <Eye size={12} className="text-sky-400" />
                                        <span className="flex-1">视图</span>
                                        <span className="font-mono text-[10px] opacity-60">{views.length}</span>
                                      </div>
                                      {isOpen && (
                                        <div className="ml-2 pl-1 border-l" style={{ borderColor: 'var(--border)' }}>
                                          {views.map((v) => {
                                            const isViewActive =
                                              activeConnId === conn.id &&
                                              activeDbName === db.name &&
                                              activeTableName === v.name;
                                            return (
                                              <div
                                                key={v.name}
                                                data-tree-active={isViewActive ? 'true' : undefined}
                                                onClick={() => onSelectTable(conn, db.name, v)}
                                                onDoubleClick={() => onOpenTableData(conn, db.name, v)}
                                                onContextMenu={(e) =>
                                                  openCtx(e, { kind: 'view', connection: conn, databaseName: db.name, table: v })
                                                }
                                                className="flex items-center gap-1.5 rounded px-1.5 py-0.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                                                style={{
                                                  background: isViewActive ? 'var(--accent-soft)' : undefined,
                                                  boxShadow: isViewActive ? 'inset 3px 0 0 var(--accent)' : undefined,
                                                  color: isViewActive ? 'var(--accent)' : undefined,
                                                }}
                                              >
                                                <Eye size={11} className="text-sky-400/90 shrink-0" />
                                                <span className={`flex-1 truncate text-[11.5px] font-mono ${isViewActive ? 'font-bold' : ''}`}>{v.name}</span>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                {/* Functions / Procedures Category */}
                                {routines.length > 0 && (() => {
                                  const ck = catKey(conn.id, db.name, 'routines');
                                  const isOpen = expandedCats.has(ck);
                                  return (
                                    <div>
                                      <div
                                        onClick={() => onToggleCat(ck)}
                                        className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[11.5px] cursor-pointer hover:bg-[var(--hover-bg)]"
                                        style={{ color: 'var(--text-secondary)' }}
                                      >
                                        {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                        <Braces size={12} className="text-purple-400" />
                                        <span className="flex-1">函数 / 过程</span>
                                        <span className="font-mono text-[10px] opacity-60">{routines.length}</span>
                                      </div>
                                      {isOpen && (
                                        <div className="ml-2 pl-1 border-l" style={{ borderColor: 'var(--border)' }}>
                                          {routines.map((r) => (
                                            <div
                                              key={`${r.routineType}:${r.name}`}
                                              className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11.5px] font-mono opacity-85"
                                              title={`${r.routineType} ${r.returnType}`}
                                            >
                                              <Braces size={11} className="text-purple-400 shrink-0" />
                                              <span className="truncate flex-1">{r.name}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Right-click Context Menu */}
      {ctxMenu && (
        <div
          className="fixed z-50 w-48 rounded-lg p-1 shadow-2xl text-[12px]"
          style={{
            left: ctxMenu.x,
            top: ctxMenu.y,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-strong)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === 'connection' && (
            <>
              {(ctxMenu.connection.dbType === 'redis' ||
                ctxMenu.connection.dbType === 'mqtt' ||
                ctxMenu.connection.dbType === 'mongodb' ||
                ctxMenu.connection.dbType === 'kafka') ? (
                <MenuBtn
                  icon={
                    ctxMenu.connection.dbType === 'redis' ? <KeyRound size={13} /> :
                    ctxMenu.connection.dbType === 'mongodb' ? <Leaf size={13} /> :
                    ctxMenu.connection.dbType === 'kafka' ? <Layers size={13} /> :
                    <Radio size={13} />
                  }
                  label="打开工作台"
                  onClick={() => { onOpenMiddleware(ctxMenu.connection); setCtxMenu(null); }}
                />
              ) : (
                <>
                  <MenuBtn icon={<RefreshCw size={13} />} label="刷新数据库列表" onClick={() => { onRefreshConn(ctxMenu.connection); setCtxMenu(null); }} />
                  <MenuBtn icon={<FileCode2 size={13} />} label="新建查询" onClick={() => { onNewQuery(ctxMenu.connection, ctxMenu.connection.databaseName || ''); setCtxMenu(null); }} />
                  {ctxMenu.connection.dbType !== 'sqlite' && (
                    <MenuBtn icon={<FolderPlus size={13} />} label="新建数据库..." onClick={() => { onCreateDatabase(ctxMenu.connection); setCtxMenu(null); }} />
                  )}
                </>
              )}
              <MenuBtn icon={<PlugZap size={13} />} label="测试连接" onClick={() => { onTestConnection(ctxMenu.connection); setCtxMenu(null); }} />
              <MenuSep />
              <MenuBtn icon={<Edit3 size={13} />} label="编辑连接" onClick={() => { onEditConnection(ctxMenu.connection); setCtxMenu(null); }} />
              <MenuBtn icon={<Trash2 size={13} />} label="删除连接" danger onClick={() => { onDeleteConnection(ctxMenu.connection); setCtxMenu(null); }} />
            </>
          )}

          {ctxMenu.kind === 'database' && ctxMenu.databaseName && (
            <>
              <MenuBtn icon={<Table2 size={13} />} label="查看对象列表" onClick={() => { onSelectObjectsOverview(ctxMenu.connection, ctxMenu.databaseName!); setCtxMenu(null); }} />
              <MenuBtn icon={<FileCode2 size={13} />} label="新建查询（此库）" onClick={() => { onNewQuery(ctxMenu.connection, ctxMenu.databaseName!); setCtxMenu(null); }} />
              <MenuBtn icon={<Plus size={13} />} label="新建表..." onClick={() => { onCreateTable(ctxMenu.connection, ctxMenu.databaseName!); setCtxMenu(null); }} />
              <MenuBtn icon={<RefreshCw size={13} />} label="刷新表结构" onClick={() => { onRefreshDb(ctxMenu.connection, ctxMenu.databaseName!); setCtxMenu(null); }} />
              <MenuBtn icon={<Copy size={13} />} label="复制数据库名" onClick={() => { onCopyText(ctxMenu.databaseName!, '已复制库名'); setCtxMenu(null); }} />
              {ctxMenu.connection.dbType !== 'sqlite' && (
                <>
                  <MenuSep />
                  <MenuBtn icon={<Trash2 size={13} />} label="删除数据库..." danger onClick={() => { onDropDatabase(ctxMenu.connection, ctxMenu.databaseName!); setCtxMenu(null); }} />
                </>
              )}
            </>
          )}

          {(ctxMenu.kind === 'table' || ctxMenu.kind === 'view') && ctxMenu.table && ctxMenu.databaseName && (
            <>
              <MenuBtn icon={<Table2 size={13} />} label={ctxMenu.kind === 'view' ? '打开视图数据' : '打开表（数据）'} onClick={() => { onOpenTableData(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
              <MenuBtn icon={<Wrench size={13} />} label="设计表 / 结构 DDL" onClick={() => { onOpenTableStructure(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
              <MenuBtn
                icon={<FileCode2 size={13} />}
                label="生成 SELECT 查询"
                onClick={() => {
                  const cols = ctxMenu.table!.columns.map((c) => c.name).join(', ') || '*';
                  onNewQuery(
                    ctxMenu.connection,
                    ctxMenu.databaseName!,
                    `SELECT ${cols}\nFROM ${ctxMenu.table!.name}\nLIMIT 100;`,
                  );
                  setCtxMenu(null);
                }}
              />
              <MenuBtn icon={<Copy size={13} />} label="复制表名" onClick={() => { onCopyText(ctxMenu.table!.name, '已复制表名'); setCtxMenu(null); }} />
              {ctxMenu.kind === 'table' && (
                <>
                  <MenuBtn icon={<Download size={13} />} label="导出 SQL 转储..." onClick={() => { onExportTableDump(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
                  <MenuBtn icon={<GitCompare size={13} />} label="结构 Diff 对比..." onClick={() => { onCompareTableSchema(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
                  <MenuBtn icon={<Edit3 size={13} />} label="重命名表..." onClick={() => { onRenameTable(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
                  <MenuBtn icon={<Copy size={13} />} label="复制表（仅结构）" onClick={() => { onCopyTable(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!, false); setCtxMenu(null); }} />
                  <MenuBtn icon={<Copy size={13} />} label="复制表（结构+数据）" onClick={() => { onCopyTable(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!, true); setCtxMenu(null); }} />
                </>
              )}
              <MenuSep />
              {ctxMenu.kind === 'table' && (
                <MenuBtn icon={<Eraser size={13} />} label="清空表 (TRUNCATE)..." danger onClick={() => { onTruncateTable(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
              )}
              <MenuBtn icon={<Trash2 size={13} />} label={ctxMenu.kind === 'view' ? '删除视图...' : '删除表 (DROP)...'} danger onClick={() => { onDropTable(ctxMenu.connection, ctxMenu.databaseName!, ctxMenu.table!); setCtxMenu(null); }} />
            </>
          )}
        </div>
      )}
    </div>
  );
};

const MenuBtn: React.FC<{ icon: React.ReactNode; label: string; danger?: boolean; onClick: () => void }> = ({
  icon,
  label,
  danger,
  onClick,
}) => (
  <button
    onClick={onClick}
    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left transition hover:bg-[var(--hover-bg)] cursor-pointer"
    style={{ color: danger ? '#f87171' : 'var(--text-primary)' }}
  >
    <span className="opacity-85">{icon}</span>
    <span>{label}</span>
  </button>
);

const MenuSep: React.FC = () => (
  <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
);
