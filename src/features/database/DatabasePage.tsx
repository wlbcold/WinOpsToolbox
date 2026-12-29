import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open as openFileDialog, save as saveFileDialog } from '@tauri-apps/plugin-dialog';
import { useVirtualizer } from '@tanstack/react-virtual';
import { format as formatSql } from 'sql-formatter';
import {
  AlertTriangle,
  Bookmark,
  Clock,
  Copy,
  Database,
  Download,
  FileCode2,
  FolderOpen,
  GitCompare,
  History,
  KeyRound,
  Layers,
  LayoutGrid,
  Leaf,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Table2,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { EnvBadge } from '@/components/Common';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { api, isTauriEnv } from '@/lib/ipc';
import {
  cellToString,
  copyToClipboard,
  downloadTextFile,
  exportRowsAsCsv,
  exportRowsAsInsertSql,
  exportRowsAsJson,
  exportRowsAsMarkdown,
  exportRowsAsTsv,
  formatTimeShort,
} from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type {
  DatabaseInfo,
  DatabaseObjects,
  DbConnection,
  DbType,
  ServerProfile,
  SqlFavorite,
  SqlHistoryItem,
  SqlQueryResult,
  TableMeta,
} from '@/lib/types';
import { SqlCodeEditor } from './SqlCodeEditor';
import { ObjectTree } from './ObjectTree';
import { TableDataView } from './TableDataView';
import { TableStructureView } from './TableStructureView';
import { ConnectionModal, CreateDbModal } from './DatabaseModals';
import { RedisWorkbench } from './RedisWorkbench';
import { MqttWorkbench } from './MqttWorkbench';
import { MongoWorkbench } from './MongoWorkbench';
import { KafkaWorkbench } from './KafkaWorkbench';

const PREVIEW_TABLES: TableMeta[] = [
  {
    schemaName: 'main',
    name: 'users',
    objectType: 'table',
    comment: '用户表',
    rowEstimate: 5,
    engine: 'SQLite',
    ddl: '',
    columns: [
      { name: 'id', dataType: 'INTEGER', isPrimaryKey: true, nullable: false, defaultValue: '', comment: '主键' },
      { name: 'username', dataType: 'TEXT', isPrimaryKey: false, nullable: false, defaultValue: '', comment: '用户名' },
      { name: 'department', dataType: 'TEXT', isPrimaryKey: false, nullable: true, defaultValue: '', comment: '部门' },
    ],
  },
];

type WorkbenchTab =
  | {
      id: string;
      kind: 'sql';
      title: string;
      connectionId: string;
      databaseName: string;
      content: string;
      result: SqlQueryResult | null;
      error: string;
      running: boolean;
    }
  | {
      id: string;
      kind: 'table-data';
      title: string;
      connectionId: string;
      databaseName: string;
      tableName: string;
      isView: boolean;
    }
  | {
      id: string;
      kind: 'table-structure';
      title: string;
      connectionId: string;
      databaseName: string;
      tableName: string;
      isCreateMode?: boolean;
    }
  | {
      id: string;
      kind: 'objects';
      title: string;
      connectionId: string;
      databaseName: string;
    }
  | {
      id: string;
      kind: 'redis';
      title: string;
      connectionId: string;
    }
  | {
      id: string;
      kind: 'mqtt';
      title: string;
      connectionId: string;
    }
  | {
      id: string;
      kind: 'mongodb';
      title: string;
      connectionId: string;
    }
  | {
      id: string;
      kind: 'kafka';
      title: string;
      connectionId: string;
    };

const objKey = (connId: string, dbName: string) => `${connId}::${dbName}`;
const catKey = (connId: string, dbName: string, cat: string) => `${connId}::${dbName}::${cat}`;

export const DatabasePage: React.FC = () => {
  const {
    pushToast,
    confirm,
    beginTask,
    endTask,
    setAiDbContext,
    setAiSqlBridge,
    openAiWithPrompt,
    bumpTableDataRefresh,
  } = useAppStore();

  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [servers, setServers] = useState<ServerProfile[]>([]);
  const [databasesByConn, setDatabasesByConn] = useState<Record<string, DatabaseInfo[]>>({});
  const [objectsByKey, setObjectsByKey] = useState<Record<string, DatabaseObjects>>({});
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(new Set());

  const [expandedConns, setExpandedConns] = useState<Set<string>>(new Set());
  const [expandedDbs, setExpandedDbs] = useState<Set<string>>(new Set());
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());

  const [activeConnId, setActiveConnId] = useState('');
  const [activeDbName, setActiveDbName] = useState('');
  const [activeTableName, setActiveTableName] = useState('');
  const [objectsSearch, setObjectsSearch] = useState('');
  const [objectsSort, setObjectsSort] = useState<{ key: 'name' | 'objectType' | 'rowEstimate' | 'cols' | 'comment'; asc: boolean }>({ key: 'name', asc: true });

  const [tabs, setTabs] = useState<WorkbenchTab[]>([
    {
      id: 'sql-init',
      kind: 'sql',
      title: '查询 1',
      connectionId: '',
      databaseName: '',
      content: `-- 双击左侧连接展开全部数据库，双击表名直接打开表数据，右键更多操作（同 Navicat）\n-- 输入 fr 自动提示 FROM，按 Tab 补全；Ctrl+Enter 执行当前语句\n\nSELECT 1;`,
      result: null,
      error: '',
      running: false,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState('sql-init');

  const [sidePanel, setSidePanel] = useState<'none' | 'history' | 'favorites'>('none');
  const [historyItems, setHistoryItems] = useState<SqlHistoryItem[]>([]);
  const [favorites, setFavorites] = useState<SqlFavorite[]>([]);

  const [connModalState, setConnModalState] = useState<(Partial<DbConnection> & { password?: string }) | null>(null);
  const [createDbConn, setCreateDbConn] = useState<DbConnection | null>(null);
  const [cellPreview, setCellPreview] = useState<{ col: string; val: string } | null>(null);
  const [schemaDiff, setSchemaDiff] = useState<{
    srcKey: string;
    dstKey: string;
  } | null>(null);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const treeResize = useResizableWidth('winops_db_tree_width_v1', 264, 180, 680, 'left');
  const historyResize = useResizableWidth('winops_db_history_width_v1', 260, 190, 560, 'right');
  const [splitRatio, setSplitRatio] = useState(50);
  const [sortState, setSortState] = useState<{ colIdx: number; asc: boolean } | null>(null);
  const [sqlResultFilter, setSqlResultFilter] = useState('');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const splitContainerRef = useRef<HTMLDivElement>(null);
  const resultScrollRef = useRef<HTMLDivElement>(null);
  const draftsLoadedRef = useRef(false);
  const draftSaveTimerRef = useRef<number | null>(null);

  const setLoading = (key: string, busy: boolean) => {
    setLoadingKeys((prev) => {
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const fetchDatabases = useCallback(
    async (conn: DbConnection, autoExpandFirst = false) => {
      if (!isTauriEnv()) return;
      const lk = `conn::${conn.id}`;
      setLoading(lk, true);
      try {
        const list = await api.listDatabases(conn.id);
        setDatabasesByConn((prev) => ({ ...prev, [conn.id]: list }));
        setExpandedConns((prev) => new Set(prev).add(conn.id));
        if (autoExpandFirst && list.length > 0) {
          const preferred =
            (conn.databaseName && list.find((d) => d.name === conn.databaseName)) ||
            list.find((d) => !d.isSystem) ||
            list[0];
          if (preferred) {
            setActiveConnId(conn.id);
            setActiveDbName(preferred.name);
            // Update initial SQL tab if it has no connection yet
            setTabs((prev) =>
              prev.map((t) =>
                t.kind === 'sql' && !t.connectionId
                  ? { ...t, connectionId: conn.id, databaseName: preferred.name }
                  : t,
              ),
            );
          }
        }
      } catch (e) {
        pushToast({ type: 'error', title: `获取「${conn.name}」数据库列表失败`, detail: String(e) });
      } finally {
        setLoading(lk, false);
      }
    },
    [pushToast],
  );

  const fetchObjects = useCallback(
    async (conn: DbConnection, dbName: string, forceRefresh = false) => {
      if (!isTauriEnv() || !dbName) return;
      const key = objKey(conn.id, dbName);
      setLoading(key, true);
      try {
        const objs = await api.listDbObjects(conn.id, dbName, forceRefresh);
        setObjectsByKey((prev) => ({ ...prev, [key]: objs }));
        setExpandedDbs((prev) => new Set(prev).add(key));
        setExpandedCats((prev) => new Set(prev).add(catKey(conn.id, dbName, 'tables')));
        if (forceRefresh) {
          pushToast({
            type: 'success',
            title: `${dbName} 结构已刷新`,
            detail: `${objs.tables.length} 张表 · ${objs.views.length} 个视图`,
          });
        }
      } catch (e) {
        pushToast({ type: 'error', title: `读取 ${dbName} 表结构失败`, detail: String(e) });
      } finally {
        setLoading(key, false);
      }
    },
    [pushToast],
  );

  const loadConnections = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const [list, srvList, favList] = await Promise.all([
        api.listDbConnections(),
        api.listServers(),
        api.listSqlFavorites(),
      ]);
      setConnections(list);
      setServers(srvList);
      setFavorites(favList);
      if (list.length > 0 && !activeConnId) {
        const firstSql = list.find(
          (c) => c.dbType !== 'redis' && c.dbType !== 'mqtt' && c.dbType !== 'mongodb' && c.dbType !== 'kafka',
        );
        if (firstSql) {
          setActiveConnId(firstSql.id);
          void fetchDatabases(firstSql, true);
        }
      }
    } catch (e) {
      pushToast({ type: 'error', title: '加载数据库连接失败', detail: String(e) });
    }
  }, [activeConnId, fetchDatabases, pushToast]);

  useEffect(() => {
    void loadConnections();
    // Restore saved SQL drafts so open queries survive restarts
    if (isTauriEnv() && !draftsLoadedRef.current) {
      draftsLoadedRef.current = true;
      api
        .listSqlDrafts()
        .then((drafts) => {
          if (drafts.length === 0) return;
          const restored: WorkbenchTab[] = drafts.map((d) => ({
            id: d.id,
            kind: 'sql',
            title: d.title || '查询',
            connectionId: d.connectionId || '',
            databaseName: d.databaseName || '',
            content: d.content || '',
            result: null,
            error: '',
            running: false,
          }));
          setTabs(restored);
          setActiveTabId(restored[0].id);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-save open SQL tabs to SQLite drafts (debounced)
  useEffect(() => {
    if (!isTauriEnv() || !draftsLoadedRef.current) return;
    if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = window.setTimeout(() => {
      const sqlTabs = tabs.filter((t): t is Extract<WorkbenchTab, { kind: 'sql' }> => t.kind === 'sql');
      for (const t of sqlTabs) {
        if (!t.content.trim() && t.id === 'sql-init') continue;
        void api
          .saveSqlDraft({
            id: t.id,
            connectionId: t.connectionId,
            databaseName: t.databaseName,
            title: t.title,
            content: t.content,
          })
          .catch(() => {});
      }
    }, 800);
    return () => {
      if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
    };
  }, [tabs]);

  const loadHistory = useCallback(async (connId?: string) => {
    if (!isTauriEnv()) return;
    try {
      setHistoryItems(await api.listSqlHistory(connId, 80));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (sidePanel === 'history') void loadHistory(activeConnId || undefined);
  }, [sidePanel, activeConnId, loadHistory]);

  // Close export dropdown on outside click & close modals on Escape
  useEffect(() => {
    const onClick = () => setExportMenuOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().activePage !== 'database') return;
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setCellPreview(null);
        setSchemaDiff(null);
      }
    };
    window.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  const getConn = (id: string) => connections.find((c) => c.id === id) ?? null;

  const syncSidebarToTab = useCallback(
    (tab: WorkbenchTab | undefined) => {
      if (!tab) return;
      if (tab.connectionId) {
        setActiveConnId(tab.connectionId);
      }
      if (tab.kind === 'redis' || tab.kind === 'mqtt' || tab.kind === 'mongodb' || tab.kind === 'kafka') {
        setActiveDbName('');
        setActiveTableName('');
        return;
      }
      if (tab.databaseName) {
        setActiveDbName(tab.databaseName);
        setExpandedConns((prev) => new Set(prev).add(tab.connectionId));
        setExpandedDbs((prev) => new Set(prev).add(objKey(tab.connectionId, tab.databaseName)));
      } else {
        setActiveDbName('');
      }
      if (tab.kind === 'table-data' || tab.kind === 'table-structure') {
        const tbl = tab.tableName || '';
        setActiveTableName(tbl);
        if (tbl && tab.databaseName) {
          const cat = tab.kind === 'table-data' && tab.isView ? 'views' : 'tables';
          setExpandedCats((prev) => new Set(prev).add(catKey(tab.connectionId, tab.databaseName, cat)));
        }
      } else {
        setActiveTableName('');
      }
    },
    [],
  );

  const openOrFocusTab = (newTab: WorkbenchTab, keepTreeFocus = false) => {
    setTabs((prev) => {
      if (prev.some((t) => t.id === newTab.id)) return prev;
      return [...prev, newTab];
    });
    setActiveTabId(newTab.id);
    if (!keepTreeFocus) {
      syncSidebarToTab(newTab);
    }
  };

  const closeTab = (id: string) => {
    const target = tabs.find((t) => t.id === id);
    if (target?.kind === 'sql' && isTauriEnv()) {
      void api.deleteSqlDraft(id).catch(() => {});
    }
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        const fallback = next[Math.max(0, next.length - 1)];
        setActiveTabId(fallback.id);
        syncSidebarToTab(fallback);
      }
      return next;
    });
  };

  // Ctrl+W closes the active tab when more than one tab is open (scoped to database page)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().activePage !== 'database') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w' && tabs.length > 1) {
        e.preventDefault();
        closeTab(activeTabId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, tabs]);

  const handleToggleConn = (conn: DbConnection) => {
    if (expandedConns.has(conn.id)) {
      setExpandedConns((prev) => {
        const next = new Set(prev);
        next.delete(conn.id);
        return next;
      });
    } else {
      setActiveConnId(conn.id);
      if (databasesByConn[conn.id]) {
        setExpandedConns((prev) => new Set(prev).add(conn.id));
      } else {
        void fetchDatabases(conn, false);
      }
    }
  };

  const handleToggleDb = (conn: DbConnection, dbName: string) => {
    const key = objKey(conn.id, dbName);
    setActiveConnId(conn.id);
    setActiveDbName(dbName);
    if (expandedDbs.has(key)) {
      setExpandedDbs((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    } else if (objectsByKey[key]) {
      setExpandedDbs((prev) => new Set(prev).add(key));
    } else {
      void fetchObjects(conn, dbName, false);
    }
  };

  const handleOpenObjectsOverview = (conn: DbConnection, dbName: string) => {
    setActiveConnId(conn.id);
    setActiveDbName(dbName);
    const key = objKey(conn.id, dbName);
    if (!objectsByKey[key]) void fetchObjects(conn, dbName, false);
    openOrFocusTab({
      id: `obj::${conn.id}::${dbName}`,
      kind: 'objects',
      title: `${dbName} 对象`,
      connectionId: conn.id,
      databaseName: dbName,
    });
  };

  const handleOpenTableData = (conn: DbConnection, dbName: string, table: TableMeta) => {
    setActiveConnId(conn.id);
    setActiveDbName(dbName);
    openOrFocusTab({
      id: `data::${conn.id}::${dbName}::${table.name}`,
      kind: 'table-data',
      title: table.name,
      connectionId: conn.id,
      databaseName: dbName,
      tableName: table.name,
      isView: table.objectType === 'view',
    });
  };

  const handleOpenTableStructure = (conn: DbConnection, dbName: string, table: TableMeta) => {
    setActiveConnId(conn.id);
    setActiveDbName(dbName);
    openOrFocusTab({
      id: `struct::${conn.id}::${dbName}::${table.name}`,
      kind: 'table-structure',
      title: `${table.name} [结构]`,
      connectionId: conn.id,
      databaseName: dbName,
      tableName: table.name,
    });
  };

  const handleNewQuery = (
    conn?: DbConnection,
    dbName?: string,
    initialSql = '',
    keepTreeFocus = false,
  ) => {
    const cid = conn?.id ?? activeConnId ?? connections[0]?.id ?? '';
    const db = dbName ?? (activeDbName || (cid ? databasesByConn[cid]?.[0]?.name ?? '' : ''));
    const count = tabs.filter((t) => t.kind === 'sql').length + 1;
    const id = `sql-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    openOrFocusTab(
      {
        id,
        kind: 'sql',
        title: db ? `查询 ${count} (${db})` : `查询 ${count}`,
        connectionId: cid,
        databaseName: db,
        content: initialSql,
        result: null,
        error: '',
        running: false,
      },
      keepTreeFocus,
    );
    if (cid && db && !objectsByKey[objKey(cid, db)]) {
      const c = getConn(cid);
      if (c) void fetchObjects(c, db, false);
    }
  };

  const updateSqlTab = useCallback((tabId: string, patch: Partial<Extract<WorkbenchTab, { kind: 'sql' }>>) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId && t.kind === 'sql' ? { ...t, ...patch } : t)),
    );
  }, []);

  const handleRunSql = useCallback(
    async (tab: Extract<WorkbenchTab, { kind: 'sql' }>, rawSql: string) => {
      const sql = rawSql.trim();
      if (!sql) return;

      if (!isTauriEnv()) {
        updateSqlTab(tab.id, {
          error: '',
          running: false,
          result: {
            columns: ['id', 'username', 'department'],
            rows: [
              [1, 'alice', '基础架构'],
              [2, 'bob', '数据平台'],
            ],
            affectedRows: 2,
            executionMs: 1,
            truncated: false,
            statementType: 'SELECT',
            message: '预览模式结果',
          },
        });
        return;
      }

      const conn = getConn(tab.connectionId);
      if (!conn) {
        pushToast({ type: 'warning', title: '请在工具栏选择数据库连接' });
        return;
      }

      setSortState(null);
      setSqlResultFilter('');
      updateSqlTab(tab.id, { running: true, error: '' });
      beginTask();
      try {
        const risk = await api.assessSqlRisk(conn.id, sql);
        if (risk.level === 'blocked') {
          updateSqlTab(tab.id, { running: false, error: risk.reasons.join('；') });
          pushToast({ type: 'error', title: '已阻止执行', detail: risk.reasons.join('；') });
          return;
        }
        let confirmed = false;
        if (risk.level === 'danger' || risk.level === 'warning') {
          const ok = await confirm({
            title: risk.level === 'danger' ? '高危 SQL 执行确认' : '生产/变更 SQL 确认',
            message: `风险原因：\n${risk.reasons.map((r) => `• ${r}`).join('\n')}\n\n数据库：${tab.databaseName || '(未选库)'}\n${sql.slice(0, 320)}`,
            danger: risk.level === 'danger' || conn.envTag === 'PROD',
            confirmLabel: '确认执行',
            requireText:
              risk.requiresTargetConfirm && conn.envTag === 'PROD'
                ? risk.suggestedTarget || 'CONFIRM'
                : undefined,
          });
          if (!ok) {
            updateSqlTab(tab.id, { running: false });
            return;
          }
          confirmed = true;
        }

        const res = await api.executeSql(
          conn.id,
          tab.databaseName || null,
          sql,
          conn.defaultLimit || 1000,
          confirmed,
        );
        const nextDb = res.activeDatabase || tab.databaseName;
        updateSqlTab(tab.id, {
          running: false,
          result: res,
          error: '',
          databaseName: nextDb,
        });
        if (res.activeDatabase && res.activeDatabase !== tab.databaseName) {
          void fetchObjects(conn, res.activeDatabase, false);
        }
        if (/^\s*(CREATE|ALTER|DROP|RENAME)\b/i.test(sql)) {
          if (/\bDATABASE\b/i.test(sql)) void fetchDatabases(conn, false);
          else if (nextDb) void fetchObjects(conn, nextDb, true);
        }
      } catch (e) {
        updateSqlTab(tab.id, { running: false, error: String(e) });
        pushToast({ type: 'error', title: 'SQL 执行失败', detail: String(e) });
      } finally {
        endTask();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connections, beginTask, confirm, endTask, fetchDatabases, fetchObjects, pushToast, updateSqlTab],
  );

  const handleSaveConn = async (form: Partial<DbConnection> & { password?: string }) => {
    if (!form.name?.trim()) {
      pushToast({ type: 'warning', title: '请输入连接名称' });
      return;
    }
    try {
      const defaultPort =
        form.dbType === 'postgres' ? 5432 :
        form.dbType === 'sqlserver' ? 1433 :
        form.dbType === 'clickhouse' ? 8123 :
        form.dbType === 'redis' ? 6379 :
        form.dbType === 'mqtt' ? 1883 :
        form.dbType === 'mongodb' ? 27017 :
        form.dbType === 'kafka' ? 9092 : 3306;
      const saved = await api.saveDbConnection({
        id: form.id,
        groupName: form.groupName || '默认分组',
        name: form.name.trim(),
        envTag: form.envTag || 'DEV',
        dbType: form.dbType || 'mysql',
        host: form.host || '127.0.0.1',
        port: Number(form.port) || defaultPort,
        databaseName: form.databaseName || '',
        username: form.username || '',
        password: form.password || undefined,
        sslMode: form.sslMode || 'preferred',
        readOnly: !!form.readOnly,
        defaultLimit: Number(form.defaultLimit) || 1000,
        sshServerId: form.sshServerId || '',
      });
      setConnModalState(null);
      const list = await api.listDbConnections();
      setConnections(list);
      setActiveConnId(saved.id);
      if (
        saved.dbType === 'redis' ||
        saved.dbType === 'mqtt' ||
        saved.dbType === 'mongodb' ||
        saved.dbType === 'kafka'
      ) {
        openOrFocusTab({
          id: `${saved.dbType}::${saved.id}`,
          kind: saved.dbType,
          title: saved.name,
          connectionId: saved.id,
        });
      } else {
        await fetchDatabases(saved, true);
      }
      pushToast({ type: 'success', title: `已保存并加载「${saved.name}」` });
    } catch (e) {
      pushToast({ type: 'error', title: '保存连接失败', detail: String(e) });
    }
  };

  const handleCreateDemo = async () => {
    try {
      const demo = await api.createDemoSqliteDb();
      const list = await api.listDbConnections();
      setConnections(list);
      await fetchDatabases(demo, true);
      await fetchObjects(demo, 'main', true);
      handleOpenObjectsOverview(demo, 'main');
      pushToast({ type: 'success', title: '示例 SQLite 库已就绪！', detail: '含 users / orders / server_nodes' });
    } catch (e) {
      pushToast({ type: 'error', title: '创建示例库失败', detail: String(e) });
    }
  };

  const sqlTab = activeTab.kind === 'sql' ? activeTab : null;
  const sqlConn = sqlTab ? getConn(sqlTab.connectionId) : null;
  const sqlDialect: DbType = sqlConn?.dbType ?? 'mysql';
  const sqlTables: TableMeta[] = useMemo(() => {
    if (!isTauriEnv()) return PREVIEW_TABLES;
    if (!sqlTab || !sqlTab.connectionId || !sqlTab.databaseName) return [];
    const objs = objectsByKey[objKey(sqlTab.connectionId, sqlTab.databaseName)];
    if (!objs) return [];
    return [...objs.tables, ...objs.views];
  }, [objectsByKey, sqlTab]);

  // Keep global AI drawer synced with active database/table schema context & editor bridge
  useEffect(() => {
    const cid =
      activeTab.kind === 'sql' ||
      activeTab.kind === 'table-data' ||
      activeTab.kind === 'table-structure' ||
      activeTab.kind === 'objects'
        ? activeTab.connectionId
        : activeConnId;
    const dbName =
      activeTab.kind === 'sql' ||
      activeTab.kind === 'table-data' ||
      activeTab.kind === 'table-structure' ||
      activeTab.kind === 'objects'
        ? activeTab.databaseName
        : activeDbName;
    const tblName =
      activeTab.kind === 'table-data' || activeTab.kind === 'table-structure'
        ? activeTab.tableName
        : activeTableName;
    const conn = cid ? connections.find((c) => c.id === cid) : undefined;
    const objs = cid && dbName ? objectsByKey[objKey(cid, dbName)] : undefined;
    if (!conn || !dbName) {
      setAiDbContext(null);
      return;
    }
    const schemaTables = [...(objs?.tables ?? []), ...(objs?.views ?? [])].map((t) => ({
      name: t.name,
      comment: t.comment || '',
      columns: t.columns.map((col) => ({
        name: col.name,
        dataType: col.dataType,
        comment: col.comment || '',
        isPrimaryKey: col.isPrimaryKey,
      })),
    }));
    setAiDbContext({
      connectionId: conn.id,
      connectionName: conn.name,
      dbType: conn.dbType,
      databaseName: dbName,
      tableName: tblName || '',
      currentSql: activeTab.kind === 'sql' ? activeTab.content : '',
      schemaTables,
      includeSchema: true,
    });
  }, [activeTab, activeConnId, activeDbName, activeTableName, connections, objectsByKey, setAiDbContext]);

  useEffect(() => {
    setAiSqlBridge({
      insertSql: (sql) => {
        if (activeTab.kind === 'sql') {
          updateSqlTab(activeTab.id, { content: sql });
        } else {
          const c = getConn(activeConnId);
          // Preserve highlighted table focus in ObjectTree (e.g. stay on `test`)
          handleNewQuery(c ?? undefined, activeDbName, sql, true);
        }
      },
      newQuerySql: (sql) => {
        const c = getConn(activeConnId);
        handleNewQuery(c ?? undefined, activeDbName, sql, true);
      },
      runSql: async (rawSql) => {
        const sql = rawSql.trim();
        if (!sql || !isTauriEnv()) return;
        const c = getConn(
          activeTab.kind === 'sql' ||
            activeTab.kind === 'table-data' ||
            activeTab.kind === 'table-structure'
            ? activeTab.connectionId
            : activeConnId,
        );
        const db =
          activeTab.kind === 'sql' ||
          activeTab.kind === 'table-data' ||
          activeTab.kind === 'table-structure'
            ? activeTab.databaseName
            : activeDbName;
        if (!c) {
          pushToast({ type: 'warning', title: '请先选择数据库连接' });
          return;
        }
        const risk = await api.assessSqlRisk(c.id, sql);
        if (risk.level === 'blocked') {
          pushToast({ type: 'error', title: '已阻止执行', detail: risk.reasons.join('；') });
          return;
        }
        let confirmed = false;
        if (risk.level === 'danger' || risk.level === 'warning') {
          const ok = await confirm({
            title: risk.level === 'danger' ? 'AI 建议的高危 SQL 确认' : 'AI 建议的变更 SQL 确认',
            message: `风险原因：\n${risk.reasons.map((r) => `• ${r}`).join('\n')}\n\n数据库：${db || '(未选库)'}\n${sql.slice(0, 360)}`,
            danger: risk.level === 'danger' || c.envTag === 'PROD',
            confirmLabel: '确认执行',
            requireText:
              risk.requiresTargetConfirm && c.envTag === 'PROD'
                ? risk.suggestedTarget || 'CONFIRM'
                : undefined,
          });
          if (!ok) return;
          confirmed = true;
        }
        const isWriteOrDdl = /^\s*(INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP|TRUNCATE|RENAME)\b/i.test(sql);
        // Stay on the current TableData tab when executing write SQL so changes appear immediately in place!
        if (isWriteOrDdl && activeTab.kind === 'table-data') {
          try {
            const res = await api.executeSql(c.id, db || null, sql, c.defaultLimit || 1000, confirmed);
            pushToast({
              type: 'success',
              title: `${res.message}（影响 ${res.affectedRows} 行）`,
              detail: `${res.executionMs} ms · 已自动刷新当前表数据`,
            });
            bumpTableDataRefresh();
            if (/^\s*(ALTER|CREATE|DROP|RENAME)\b/i.test(sql) && db) {
              void fetchObjects(c, db, true);
            }
          } catch (e) {
            pushToast({ type: 'error', title: 'SQL 执行失败', detail: String(e) });
          }
          return;
        }
        // For SELECT or while on SQL editor, open/reuse SQL tab while keeping ObjectTree table highlight intact!
        if (activeTab.kind === 'sql') {
          updateSqlTab(activeTab.id, { content: sql });
          await handleRunSql({ ...activeTab, content: sql }, sql);
        } else {
          const count = tabs.filter((t) => t.kind === 'sql').length + 1;
          const id = `sql-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
          const newTab: Extract<WorkbenchTab, { kind: 'sql' }> = {
            id,
            kind: 'sql',
            title: db ? `查询 ${count} (${db})` : `查询 ${count}`,
            connectionId: c.id,
            databaseName: db,
            content: sql,
            result: null,
            error: '',
            running: false,
          };
          openOrFocusTab(newTab, true);
          await handleRunSql(newTab, sql);
          if (isWriteOrDdl) bumpTableDataRefresh();
        }
      },
    });
    return () => setAiSqlBridge({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab.id, activeTab.kind, activeConnId, activeDbName, connections, tabs]);

  // Filtered + sorted rows for SQL result grid
  const sortedSqlRows = useMemo(() => {
    const rawRows = sqlTab?.result?.rows ?? [];
    const q = sqlResultFilter.trim().toLowerCase();
    const rows = q
      ? rawRows.filter((r) => r.some((v) => v !== null && cellToString(v).toLowerCase().includes(q)))
      : rawRows;
    if (!sortState) return rows;
    return [...rows].sort((a, b) => {
      const av = a[sortState.colIdx];
      const bv = b[sortState.colIdx];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return sortState.asc ? av - bv : bv - av;
      return sortState.asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
    });
  }, [sqlTab?.result?.rows, sqlResultFilter, sortState]);

  const rowVirtualizer = useVirtualizer({
    count: sortedSqlRows.length,
    getScrollElement: () => resultScrollRef.current,
    estimateSize: () => 30,
    overscan: 16,
  });

  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setSplitRatio(Math.max(22, Math.min(78, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const allLoadedTables = useMemo(() => {
    const out: { key: string; label: string; conn: DbConnection; dbName: string; table: TableMeta }[] = [];
    for (const [k, objs] of Object.entries(objectsByKey)) {
      const sep = k.indexOf('::');
      if (sep < 0) continue;
      const cid = k.slice(0, sep);
      const dbName = k.slice(sep + 2);
      const conn = connections.find((c) => c.id === cid);
      if (!conn) continue;
      for (const table of objs.tables) {
        out.push({
          key: `${cid}::${dbName}::${table.name}`,
          label: `${conn.name} / ${dbName}.${table.name}`,
          conn,
          dbName,
          table,
        });
      }
    }
    return out;
  }, [objectsByKey, connections]);

  const diffReport = useMemo(() => {
    if (!schemaDiff) return null;
    const src = allLoadedTables.find((t) => t.key === schemaDiff.srcKey);
    const dst = allLoadedTables.find((t) => t.key === schemaDiff.dstKey);
    if (!src || !dst) return null;
    const srcCols = new Map(src.table.columns.map((c) => [c.name, c]));
    const dstCols = new Map(dst.table.columns.map((c) => [c.name, c]));
    const rows: { col: string; status: 'add' | 'drop' | 'mod'; srcDef: string; dstDef: string }[] = [];
    const ddl: string[] = [];
    const q = (n: string) => (dst.conn.dbType === 'postgres' ? `"${n}"` : `\`${n}\``);
    for (const [name, sc] of srcCols) {
      const dc = dstCols.get(name);
      const sDef = `${sc.dataType}${sc.nullable ? ' NULL' : ' NOT NULL'}${sc.defaultValue ? ` DEFAULT ${sc.defaultValue}` : ''}`;
      if (!dc) {
        rows.push({ col: name, status: 'add', srcDef: sDef, dstDef: '—' });
        ddl.push(`ALTER TABLE ${q(dst.table.name)} ADD COLUMN ${q(name)} ${sDef};`);
      } else {
        const dDef = `${dc.dataType}${dc.nullable ? ' NULL' : ' NOT NULL'}${dc.defaultValue ? ` DEFAULT ${dc.defaultValue}` : ''}`;
        if (sDef.toLowerCase() !== dDef.toLowerCase()) {
          rows.push({ col: name, status: 'mod', srcDef: sDef, dstDef: dDef });
          ddl.push(
            dst.conn.dbType === 'postgres'
              ? `ALTER TABLE ${q(dst.table.name)} ALTER COLUMN ${q(name)} TYPE ${sc.dataType};`
              : `ALTER TABLE ${q(dst.table.name)} MODIFY COLUMN ${q(name)} ${sDef};`,
          );
        }
      }
    }
    for (const [name, dc] of dstCols) {
      if (!srcCols.has(name)) {
        const dDef = `${dc.dataType}${dc.nullable ? ' NULL' : ' NOT NULL'}${dc.defaultValue ? ` DEFAULT ${dc.defaultValue}` : ''}`;
        rows.push({ col: name, status: 'drop', srcDef: '—', dstDef: dDef });
        ddl.push(`-- 目标表多出字段，按需手动删除：\n-- ALTER TABLE ${q(dst.table.name)} DROP COLUMN ${q(name)};`);
      }
    }
    return { src, dst, rows, ddl: ddl.join('\n') };
  }, [schemaDiff, allLoadedTables]);

  const handleExportSqlResult = async (fmt: 'csv' | 'tsv' | 'json' | 'insert' | 'md') => {
    setExportMenuOpen(false);
    const res = sqlTab?.result;
    if (!res || res.columns.length === 0) return;
    const text =
      fmt === 'csv'
        ? exportRowsAsCsv(res.columns, res.rows)
        : fmt === 'tsv'
          ? exportRowsAsTsv(res.columns, res.rows)
          : fmt === 'json'
            ? exportRowsAsJson(res.columns, res.rows)
            : fmt === 'insert'
              ? exportRowsAsInsertSql('table_name', res.columns, res.rows)
              : exportRowsAsMarkdown(res.columns, res.rows);
    if (fmt === 'tsv' || fmt === 'md' || !isTauriEnv()) {
      await copyToClipboard(text);
      if (!isTauriEnv() && (fmt === 'csv' || fmt === 'json' || fmt === 'insert')) {
        downloadTextFile(`query_result.${fmt === 'insert' ? 'sql' : fmt}`, text);
      }
      pushToast({ type: 'success', title: fmt === 'tsv' || fmt === 'md' ? '已复制到剪贴板' : '导出完成' });
      return;
    }
    const ext = fmt === 'insert' ? 'sql' : fmt;
    const path = await saveFileDialog({
      defaultPath: `query_result.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (path) {
      await api.exportQueryToFile(path, text);
      pushToast({ type: 'success', title: '结果集已导出', detail: path });
    }
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Navicat-Style Left Object Tree (collapsible & horizontally resizable) */}
      {!treeCollapsed && (
      <>
      <aside
        className="flex shrink-0 flex-col overflow-hidden"
        style={{ width: treeResize.width, background: 'var(--bg-sidebar)' }}
      >
        <ObjectTree
          connections={connections}
          databasesByConn={databasesByConn}
          objectsByKey={objectsByKey}
          loadingKeys={loadingKeys}
          expandedConns={expandedConns}
          expandedDbs={expandedDbs}
          expandedCats={expandedCats}
          expandedTables={expandedTables}
          activeConnId={activeConnId}
          activeDbName={activeDbName}
          activeTableName={activeTableName}
          isTauri={isTauriEnv()}
          onToggleConn={handleToggleConn}
          onToggleDb={handleToggleDb}
          onToggleCat={(k) =>
            setExpandedCats((prev) => {
              const n = new Set(prev);
              if (n.has(k)) n.delete(k);
              else n.add(k);
              return n;
            })
          }
          onToggleTable={(k) =>
            setExpandedTables((prev) => {
              const n = new Set(prev);
              if (n.has(k)) n.delete(k);
              else n.add(k);
              return n;
            })
          }
          onSelectDb={(conn, dbName) => {
            setActiveConnId(conn.id);
            setActiveDbName(dbName);
            setActiveTableName('');
          }}
          onSelectTable={(conn, dbName, table) => {
            setActiveConnId(conn.id);
            setActiveDbName(dbName);
            setActiveTableName(table.name);
          }}
          onSelectObjectsOverview={handleOpenObjectsOverview}
          onOpenTableData={handleOpenTableData}
          onOpenTableStructure={handleOpenTableStructure}
          onOpenMiddleware={(conn) => {
            setActiveConnId(conn.id);
            setActiveDbName('');
            if (
              conn.dbType === 'redis' ||
              conn.dbType === 'mqtt' ||
              conn.dbType === 'mongodb' ||
              conn.dbType === 'kafka'
            ) {
              openOrFocusTab({
                id: `${conn.dbType}::${conn.id}`,
                kind: conn.dbType,
                title: conn.name,
                connectionId: conn.id,
              });
            }
          }}
          onNewQuery={(conn, dbName, sql) => handleNewQuery(conn, dbName, sql)}
          onNewConnection={() =>
            setConnModalState({
              groupName: '默认分组',
              name: '',
              envTag: 'DEV',
              dbType: 'mysql',
              host: '127.0.0.1',
              port: 3306,
              databaseName: '',
              username: 'root',
              password: '',
              sslMode: 'preferred',
              readOnly: false,
              defaultLimit: 1000,
              sshServerId: '',
            })
          }
          onEditConnection={(conn) => setConnModalState({ ...conn, password: '' })}
          onTestConnection={async (conn) => {
            try {
              const msg = await api.testDbConnection(conn.id);
              pushToast({ type: 'success', title: msg });
            } catch (e) {
              pushToast({ type: 'error', title: '测试连接失败', detail: String(e) });
            }
          }}
          onDeleteConnection={async (conn) => {
            const ok = await confirm({
              title: `删除连接「${conn.name}」`,
              message: '仅删除本地连接配置与缓存元数据，不影响数据库本身。',
              danger: true,
              confirmLabel: '删除',
            });
            if (!ok) return;
            await api.deleteDbConnection(conn.id);
            const list = await api.listDbConnections();
            setConnections(list);
            if (activeConnId === conn.id) {
              setActiveConnId('');
              setActiveDbName('');
            }
          }}
          onRefreshConn={(conn) => void fetchDatabases(conn, false)}
          onRefreshDb={(conn, dbName) => void fetchObjects(conn, dbName, true)}
          onCreateDatabase={(conn) => setCreateDbConn(conn)}
          onCreateTable={(conn, dbName) =>
            openOrFocusTab({
              id: `create-tbl::${conn.id}::${dbName}::${Date.now()}`,
              kind: 'table-structure',
              title: `新建表 (${dbName})`,
              connectionId: conn.id,
              databaseName: dbName,
              tableName: '',
              isCreateMode: true,
            })
          }
          onCopyTable={async (conn, dbName, table, withData) => {
            const newName = window.prompt(`输入复制后的新表名（${withData ? '含数据' : '仅结构'}）：`, `${table.name}_copy`);
            if (!newName?.trim()) return;
            try {
              await api.copyTable(conn.id, dbName, table.name, newName.trim(), withData);
              pushToast({ type: 'success', title: `已复制为 ${newName.trim()}` });
              void fetchObjects(conn, dbName, true);
            } catch (e) {
              pushToast({ type: 'error', title: '复制表失败', detail: String(e) });
            }
          }}
          onRenameTable={async (conn, dbName, table) => {
            const newName = window.prompt(`将表 ${table.name} 重命名为：`, table.name);
            if (!newName?.trim() || newName.trim() === table.name) return;
            try {
              await api.renameTable(conn.id, dbName, table.name, newName.trim());
              pushToast({ type: 'success', title: `已重命名为 ${newName.trim()}` });
              void fetchObjects(conn, dbName, true);
            } catch (e) {
              pushToast({ type: 'error', title: '重命名表失败', detail: String(e) });
            }
          }}
          onDropDatabase={async (conn, dbName) => {
            const ok = await confirm({
              title: `删除数据库「${dbName}」`,
              message: `高危操作！将永久删除 ${conn.name} 上的整个数据库 ${dbName} 及其所有表和数据！`,
              danger: true,
              requireText: dbName,
              confirmLabel: '永久删除',
            });
            if (!ok) return;
            try {
              await api.dropDatabase(conn.id, dbName);
              pushToast({ type: 'success', title: `已删除数据库 ${dbName}` });
              void fetchDatabases(conn, false);
            } catch (e) {
              pushToast({ type: 'error', title: '删除数据库失败', detail: String(e) });
            }
          }}
          onTruncateTable={async (conn, dbName, table) => {
            const ok = await confirm({
              title: `清空表「${table.name}」`,
              message: `将清空 ${dbName}.${table.name} 的全部记录，无法回滚。`,
              danger: true,
              requireText: conn.envTag === 'PROD' ? table.name : undefined,
              confirmLabel: '清空表',
            });
            if (!ok) return;
            try {
              await api.tableDdlAction(conn.id, dbName, table.name, 'truncate', false);
              pushToast({ type: 'success', title: `表 ${table.name} 已清空` });
              void fetchObjects(conn, dbName, true);
            } catch (e) {
              pushToast({ type: 'error', title: '清空表失败', detail: String(e) });
            }
          }}
          onDropTable={async (conn, dbName, table) => {
            const ok = await confirm({
              title: `删除${table.objectType === 'view' ? '视图' : '表'}「${table.name}」`,
              message: `将永久删除 ${dbName}.${table.name} 及其结构和数据！`,
              danger: true,
              requireText: conn.envTag === 'PROD' ? table.name : undefined,
              confirmLabel: '永久删除',
            });
            if (!ok) return;
            try {
              await api.tableDdlAction(conn.id, dbName, table.name, 'drop', table.objectType === 'view');
              pushToast({ type: 'success', title: `已删除 ${table.name}` });
              void fetchObjects(conn, dbName, true);
            } catch (e) {
              pushToast({ type: 'error', title: '删除失败', detail: String(e) });
            }
          }}
          onExportTableDump={async (conn, dbName, table) => {
            if (!isTauriEnv()) return;
            try {
              const target = await saveFileDialog({
                defaultPath: `${dbName}_${table.name}.sql`,
                filters: [{ name: 'SQL Dump', extensions: ['sql'] }],
              });
              if (!target) return;
              const rows = await api.exportTableSqlDump(conn.id, dbName, table.name, target);
              pushToast({ type: 'success', title: `SQL 转储完成（${rows} 行）`, detail: target });
            } catch (e) {
              pushToast({ type: 'error', title: '导出 SQL 转储失败', detail: String(e) });
            }
          }}
          onCompareTableSchema={(conn, dbName, table) => {
            const srcKey = `${conn.id}::${dbName}::${table.name}`;
            const other = allLoadedTables.find((t) => t.key !== srcKey);
            setSchemaDiff({ srcKey, dstKey: other?.key ?? srcKey });
          }}
          onCopyText={async (text, label) => {
            await copyToClipboard(text);
            pushToast({ type: 'success', title: label });
          }}
          onCreateDemo={() => void handleCreateDemo()}
        />
      </aside>
      <ResizeHandle
        onMouseDown={treeResize.onMouseDown}
        onDoubleClick={treeResize.reset}
        title="左右拖拽调整对象浏览器宽度（双击恢复默认）"
      />
      </>
      )}

      {/* Main Navicat Multi-Tab Workspace */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Tabs Bar */}
        <div
          className="flex items-center justify-between gap-1 px-2 pt-1.5 shrink-0"
          style={{ background: 'var(--bg-sidebar)', borderBottom: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-1 overflow-x-auto min-w-0">
            <button
              onClick={() => setTreeCollapsed((v) => !v)}
              className="mb-1 mr-0.5 flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
              style={{ color: treeCollapsed ? 'var(--accent)' : 'var(--text-secondary)' }}
              title={treeCollapsed ? '展开对象浏览器' : '收起对象浏览器（增大工作区视野）'}
            >
              {treeCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
            </button>
            {tabs.map((t) => {
              const act = t.id === activeTabId;
              const Icon =
                t.kind === 'sql'
                  ? FileCode2
                  : t.kind === 'table-data'
                    ? Table2
                    : t.kind === 'table-structure'
                      ? Wrench
                      : t.kind === 'redis'
                        ? KeyRound
                        : t.kind === 'mqtt'
                          ? Radio
                          : t.kind === 'mongodb'
                            ? Leaf
                            : t.kind === 'kafka'
                              ? Layers
                              : LayoutGrid;
              return (
                <div
                  key={t.id}
                  onClick={() => {
                    setActiveTabId(t.id);
                    syncSidebarToTab(t);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && tabs.length > 1) {
                      e.preventDefault();
                      closeTab(t.id);
                    }
                  }}
                  title="点击切换并定位 · 鼠标中键或 Ctrl+W 关闭"
                  className="flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-[12px] cursor-pointer whitespace-nowrap transition"
                  style={{
                    background: act ? 'var(--bg-surface)' : 'transparent',
                    color: act ? 'var(--text-primary)' : 'var(--text-secondary)',
                    border: act ? '1px solid var(--border)' : '1px solid transparent',
                    borderBottomColor: act ? 'var(--bg-surface)' : 'transparent',
                    marginBottom: -1,
                  }}
                >
                  <Icon
                    size={12}
                    style={{
                      color:
                        act
                          ? t.kind === 'table-data'
                            ? '#34d399'
                            : t.kind === 'table-structure'
                              ? '#f59e0b'
                              : 'var(--accent)'
                          : 'inherit',
                    }}
                  />
                  <span>{t.title}</span>
                  {tabs.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(t.id);
                      }}
                      className="opacity-45 hover:opacity-100 cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              onClick={() => handleNewQuery()}
              className="mb-1 flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
              style={{ color: 'var(--text-secondary)' }}
              title="新建 SQL 查询标签页"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="flex items-center gap-1 pb-1 shrink-0">
            <button
              onClick={() => setSidePanel((p) => (p === 'history' ? 'none' : 'history'))}
              className="flex items-center gap-1 rounded px-2 py-1 text-[11px] cursor-pointer"
              style={{
                background: sidePanel === 'history' ? 'var(--accent-soft)' : 'transparent',
                color: sidePanel === 'history' ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <History size={12} /> 历史
            </button>
            <button
              onClick={() => setSidePanel((p) => (p === 'favorites' ? 'none' : 'favorites'))}
              className="flex items-center gap-1 rounded px-2 py-1 text-[11px] cursor-pointer"
              style={{
                background: sidePanel === 'favorites' ? 'var(--accent-soft)' : 'transparent',
                color: sidePanel === 'favorites' ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Bookmark size={12} /> 收藏
            </button>
          </div>
        </div>

        {/* Workspace Body + Optional Right Drawer */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
            {/* Tab Kind 1: SQL Query Editor */}
            {activeTab.kind === 'sql' && (
              <>
                {sqlConn?.envTag === 'PROD' && (
                  <div className="flex items-center gap-2 bg-red-600/20 px-4 py-1 text-[11.5px] font-medium text-red-300 border-b border-red-500/35">
                    <AlertTriangle size={13} />
                    生产环境（PROD）— 高危写操作需要输入目标对象名确认
                  </div>
                )}

                {/* SQL Toolbar with Connection + Database Selector */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 shrink-0"
                  style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)' }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void handleRunSql(activeTab, activeTab.content)}
                      disabled={activeTab.running}
                      className="btn-accent flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium cursor-pointer"
                    >
                      <Play size={12} fill="currentColor" />
                      {activeTab.running ? '执行中...' : '运行'}
                    </button>

                    {/* Connection Selector */}
                    <select
                      value={activeTab.connectionId}
                      onChange={(e) => {
                        const cid = e.target.value;
                        const c = getConn(cid);
                        const dbs = databasesByConn[cid] ?? [];
                        const nextDb = c?.databaseName || dbs.find((d) => !d.isSystem)?.name || '';
                        updateSqlTab(activeTab.id, { connectionId: cid, databaseName: nextDb });
                        if (c && !databasesByConn[cid]) void fetchDatabases(c, false);
                      }}
                      className="input-field max-w-[170px] px-2 py-1 text-[12px]"
                    >
                      <option value="">选择连接...</option>
                      {connections
                        .filter(
                          (c) =>
                            c.dbType !== 'redis' &&
                            c.dbType !== 'mqtt' &&
                            c.dbType !== 'mongodb' &&
                            c.dbType !== 'kafka',
                        )
                        .map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                    </select>

                    {/* Database Selector (prevents 1046 No database selected!) */}
                    <select
                      value={activeTab.databaseName}
                      onChange={(e) => {
                        const dbName = e.target.value;
                        updateSqlTab(activeTab.id, { databaseName: dbName });
                        if (sqlConn && dbName && !objectsByKey[objKey(sqlConn.id, dbName)]) {
                          void fetchObjects(sqlConn, dbName, false);
                        }
                      }}
                      className="input-field max-w-[180px] px-2 py-1 text-[12px] font-mono"
                    >
                      <option value="">(选择数据库)</option>
                      {(databasesByConn[activeTab.connectionId] ?? []).map((d) => (
                        <option key={d.name} value={d.name}>
                          {d.name}{d.isSystem ? ' [系统]' : ''}
                        </option>
                      ))}
                    </select>

                    <button
                      onClick={() => {
                        try {
                          const lang =
                            sqlDialect === 'mysql' ? 'mysql' :
                            sqlDialect === 'postgres' ? 'postgresql' :
                            sqlDialect === 'sqlite' ? 'sqlite' :
                            sqlDialect === 'sqlserver' ? 'transactsql' : 'sql';
                          updateSqlTab(activeTab.id, { content: formatSql(activeTab.content, { language: lang, tabWidth: 2 }) });
                        } catch (e) {
                          pushToast({ type: 'warning', title: '格式化失败', detail: String(e) });
                        }
                      }}
                      className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[12px] cursor-pointer"
                    >
                      <Wand2 size={12} /> 格式化
                    </button>
                    <button
                      onClick={() => void handleRunSql(activeTab, `EXPLAIN ${activeTab.content.replace(/;\s*$/, '')}`)}
                      className="btn-ghost px-2 py-1 text-[12px] cursor-pointer"
                    >
                      EXPLAIN
                    </button>
                    <button
                      onClick={() =>
                        openAiWithPrompt(
                          activeTab.content.trim()
                            ? ''
                            : `请在当前数据库 ${activeTab.databaseName || ''} 中帮我生成 SQL：`,
                          false,
                        )
                      }
                      className="btn-ghost flex items-center gap-1 px-2 py-1 text-[12px] cursor-pointer"
                      style={{ color: 'var(--accent)', borderColor: 'var(--accent)' }}
                      title="打开 AI 助手生成/解释 SQL (Ctrl+J)"
                    >
                      <Sparkles size={12} /> AI 写 SQL
                    </button>
                    {isTauriEnv() && (
                      <button
                        onClick={async () => {
                          try {
                            const picked = await openFileDialog({
                              multiple: false,
                              filters: [{ name: 'SQL 脚本', extensions: ['sql', 'txt'] }],
                            });
                            if (typeof picked !== 'string') return;
                            const text = await api.importSqlFile(picked);
                            updateSqlTab(activeTab.id, { content: text });
                            pushToast({ type: 'success', title: '已导入 SQL 文件到编辑器', detail: picked });
                          } catch (e) {
                            pushToast({ type: 'error', title: '导入 SQL 失败', detail: String(e) });
                          }
                        }}
                        className="btn-ghost flex items-center gap-1 px-2 py-1 text-[12px] cursor-pointer"
                        title="从本地导入 .sql 脚本到当前编辑器"
                      >
                        <FolderOpen size={12} /> 导入 .sql
                      </button>
                    )}
                    {isTauriEnv() && (
                      <button
                        onClick={async () => {
                          if (!activeTab.content.trim()) return;
                          await api.saveSqlFavorite({
                            name: `${activeTab.databaseName || 'SQL'} (${new Date().toLocaleTimeString('zh-CN', { hour12: false })})`,
                            dbType: sqlDialect,
                            sqlText: activeTab.content,
                            description: sqlConn?.name ?? '',
                          });
                          setFavorites(await api.listSqlFavorites());
                          pushToast({ type: 'success', title: '已收藏 SQL' });
                        }}
                        className="btn-ghost p-1.5 cursor-pointer"
                        title="收藏当前 SQL"
                      >
                        <Bookmark size={13} />
                      </button>
                    )}
                  </div>

                  <div className="hidden xl:flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <span><code className="kbd-chip">fr</code> → <code className="kbd-chip">FROM</code></span>
                    <span><code className="kbd-chip">Tab</code> 补全</span>
                    <span><code className="kbd-chip">Ctrl+Enter</code> 执行</span>
                  </div>
                </div>

                {/* Editor + Results Split */}
                <div ref={splitContainerRef} className="flex flex-1 flex-col min-h-0 overflow-hidden">
                  <div style={{ height: `${splitRatio}%` }} className="min-h-[120px] overflow-hidden">
                    <SqlCodeEditor
                      value={activeTab.content}
                      dialect={sqlDialect}
                      tables={sqlTables}
                      onChange={(val) => updateSqlTab(activeTab.id, { content: val })}
                      onExecuteCurrent={(stmt) => void handleRunSql(activeTab, stmt)}
                      onExecuteAll={(sql) => void handleRunSql(activeTab, sql)}
                      onFormat={() => {
                        try {
                          const lang =
                            sqlDialect === 'mysql' ? 'mysql' :
                            sqlDialect === 'postgres' ? 'postgresql' :
                            sqlDialect === 'sqlite' ? 'sqlite' :
                            sqlDialect === 'sqlserver' ? 'transactsql' : 'sql';
                          updateSqlTab(activeTab.id, { content: formatSql(activeTab.content, { language: lang, tabWidth: 2 }) });
                        } catch {
                          // ignore
                        }
                      }}
                    />
                  </div>
                  <div
                    onMouseDown={startSplitDrag}
                    className="h-1.5 shrink-0 cursor-row-resize hover:bg-[var(--accent)] transition"
                    style={{ background: 'var(--border)' }}
                  />
                  <div className="flex flex-1 flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
                    <div
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px] shrink-0"
                      style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-semibold">查询结果</span>
                        {activeTab.result && (
                          <>
                            <span className="flex items-center gap-1 font-mono text-emerald-400">
                              <Clock size={11} /> {activeTab.result.executionMs} ms
                            </span>
                            <span style={{ color: 'var(--text-secondary)' }}>
                              {activeTab.result.columns.length > 0
                                ? sqlResultFilter.trim()
                                  ? `匹配 ${sortedSqlRows.length} / ${activeTab.result.rows.length} 行${activeTab.result.truncated ? '（已截断）' : ''}`
                                  : `共 ${activeTab.result.rows.length} 行${activeTab.result.truncated ? '（已截断）' : ''}`
                                : activeTab.result.message}
                            </span>
                          </>
                        )}
                      </div>
                      {activeTab.result && activeTab.result.columns.length > 0 && (
                        <div className="relative flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <div className="relative">
                            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 opacity-50" />
                            <input
                              value={sqlResultFilter}
                              onChange={(e) => setSqlResultFilter(e.target.value)}
                              placeholder="筛选结果..."
                              className="input-field w-32 pl-6 pr-5 py-0.5 text-[11px]"
                            />
                            {sqlResultFilter && (
                              <button
                                onClick={() => setSqlResultFilter('')}
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
                              >
                                <X size={10} />
                              </button>
                            )}
                          </div>
                          <button onClick={() => void handleExportSqlResult('tsv')} className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer">
                            <Copy size={11} /> 复制
                          </button>
                          <button onClick={() => setExportMenuOpen((v) => !v)} className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer">
                            <Download size={11} /> 导出
                          </button>
                          {exportMenuOpen && (
                            <div
                              className="absolute right-0 top-6 z-30 w-36 rounded-lg p-1 shadow-xl"
                              style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
                            >
                              {([['csv', '导出 CSV'], ['json', '导出 JSON'], ['insert', '导出 INSERT SQL'], ['md', '复制 Markdown']] as const).map(([f, l]) => (
                                <button key={f} onClick={() => void handleExportSqlResult(f)} className="w-full rounded px-2.5 py-1.5 text-left text-[11.5px] hover:bg-[var(--hover-bg)] cursor-pointer">{l}</button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {activeTab.error ? (
                      <div className="p-4 font-mono text-[12.5px] text-red-400 selectable whitespace-pre-wrap overflow-auto space-y-2">
                        <div>{activeTab.error}</div>
                        {activeTab.error.includes('1046') && (
                          <div className="text-[12px] text-amber-300">
                            提示：请在上方下拉框选择一个数据库，或在语句前加上 <code className="kbd-chip">USE 数据库名;</code>
                          </div>
                        )}
                        <div>
                          <button
                            onClick={() =>
                              openAiWithPrompt(
                                `以下 SQL 执行报错了，请结合当前表结构分析原因并给出修正后的 SQL：\n\n报错信息：${activeTab.error}\n\n原 SQL：\n\`\`\`sql\n${activeTab.content}\n\`\`\``,
                                true,
                              )
                            }
                            className="btn-ghost inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-sans cursor-pointer"
                            style={{ color: 'var(--accent)', borderColor: 'var(--accent)' }}
                          >
                            <Sparkles size={12} /> AI 一键修复此 SQL
                          </button>
                        </div>
                      </div>
                    ) : !activeTab.result ? (
                      <div className="flex flex-1 items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                        选择数据库后点击「运行」或双击左侧表名直接浏览数据
                      </div>
                    ) : activeTab.result.columns.length === 0 ? (
                      <div className="p-5 text-[13px] text-emerald-400">
                        {activeTab.result.message}（影响行数：{activeTab.result.affectedRows}）
                      </div>
                    ) : (
                      <div ref={resultScrollRef} className="flex-1 overflow-auto selectable">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th className="w-10 text-center opacity-55">#</th>
                              {activeTab.result.columns.map((col, idx) => (
                                <th
                                  key={col + idx}
                                  onClick={() => setSortState((p) => (p?.colIdx === idx ? { colIdx: idx, asc: !p.asc } : { colIdx: idx, asc: true }))}
                                  className="cursor-pointer hover:text-[var(--accent)] font-mono"
                                >
                                  {col} {sortState?.colIdx === idx ? (sortState.asc ? '↑' : '↓') : ''}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {rowVirtualizer.getVirtualItems().length > 0 && (
                              <tr style={{ height: rowVirtualizer.getVirtualItems()[0].start }}>
                                <td colSpan={activeTab.result.columns.length + 1} style={{ padding: 0, border: 0 }} />
                              </tr>
                            )}
                            {rowVirtualizer.getVirtualItems().map((vRow) => {
                              const row = sortedSqlRows[vRow.index];
                              return (
                                <tr key={vRow.index} style={{ height: 30 }}>
                                  <td className="text-center text-[11px] font-mono opacity-45">{vRow.index + 1}</td>
                                  {row.map((val, ci) => (
                                    <td
                                      key={ci}
                                      onDoubleClick={() => setCellPreview({ col: activeTab.result!.columns[ci], val: cellToString(val) })}
                                      className="max-w-[260px] truncate font-mono text-[12px]"
                                      style={{ color: val === null ? 'var(--text-muted)' : 'var(--text-primary)' }}
                                    >
                                      {val === null ? <em>NULL</em> : cellToString(val)}
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                            {rowVirtualizer.getVirtualItems().length > 0 && (
                              <tr style={{ height: rowVirtualizer.getTotalSize() - rowVirtualizer.getVirtualItems()[rowVirtualizer.getVirtualItems().length - 1].end }}>
                                <td colSpan={activeTab.result.columns.length + 1} style={{ padding: 0, border: 0 }} />
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* Tab Kind 2: Navicat Table Data View */}
            {activeTab.kind === 'table-data' && (() => {
              const c = getConn(activeTab.connectionId);
              if (!c) return null;
              return (
                <TableDataView
                  connection={c}
                  databaseName={activeTab.databaseName}
                  tableName={activeTab.tableName}
                  isView={activeTab.isView}
                  onOpenStructure={() =>
                    openOrFocusTab({
                      id: `struct::${c.id}::${activeTab.databaseName}::${activeTab.tableName}`,
                      kind: 'table-structure',
                      title: `${activeTab.tableName} [结构]`,
                      connectionId: c.id,
                      databaseName: activeTab.databaseName,
                      tableName: activeTab.tableName,
                    })
                  }
                />
              );
            })()}

            {/* Tab Kind 3: Navicat Table Structure / Design View */}
            {activeTab.kind === 'table-structure' && (() => {
              const c = getConn(activeTab.connectionId);
              if (!c) return null;
              return (
                <TableStructureView
                  connection={c}
                  databaseName={activeTab.databaseName}
                  tableName={activeTab.tableName}
                  isCreateMode={activeTab.isCreateMode}
                  onOpenData={
                    activeTab.isCreateMode
                      ? undefined
                      : () =>
                          openOrFocusTab({
                            id: `data::${c.id}::${activeTab.databaseName}::${activeTab.tableName}`,
                            kind: 'table-data',
                            title: activeTab.tableName,
                            connectionId: c.id,
                            databaseName: activeTab.databaseName,
                            tableName: activeTab.tableName,
                            isView: false,
                          })
                  }
                  onOpenSql={(ddl) => handleNewQuery(c, activeTab.databaseName, ddl)}
                  onSchemaChanged={(createdName) => {
                    void fetchObjects(c, activeTab.databaseName, true);
                    if (createdName) {
                      closeTab(activeTab.id);
                      openOrFocusTab({
                        id: `struct::${c.id}::${activeTab.databaseName}::${createdName}`,
                        kind: 'table-structure',
                        title: `${createdName} [结构]`,
                        connectionId: c.id,
                        databaseName: activeTab.databaseName,
                        tableName: createdName,
                      });
                    }
                  }}
                />
              );
            })()}

            {/* Tab Kind 4: Navicat Objects Overview Grid */}
            {activeTab.kind === 'redis' && (() => {
              const c = getConn(activeTab.connectionId);
              return c ? <RedisWorkbench connection={c} /> : null;
            })()}

            {activeTab.kind === 'mqtt' && (() => {
              const c = getConn(activeTab.connectionId);
              return c ? <MqttWorkbench connection={c} /> : null;
            })()}

            {activeTab.kind === 'mongodb' && (() => {
              const c = getConn(activeTab.connectionId);
              return c ? <MongoWorkbench connection={c} /> : null;
            })()}

            {activeTab.kind === 'kafka' && (() => {
              const c = getConn(activeTab.connectionId);
              return c ? <KafkaWorkbench connection={c} /> : null;
            })()}

            {activeTab.kind === 'objects' && (() => {
              const c = getConn(activeTab.connectionId);
              const objs = objectsByKey[objKey(activeTab.connectionId, activeTab.databaseName)];
              if (!c) return null;
              const oq = objectsSearch.trim().toLowerCase();
              const allItems = [...(objs?.tables ?? []), ...(objs?.views ?? [])];
              const filteredItems = allItems
                .filter((t) => {
                  if (!oq) return true;
                  return (
                    t.name.toLowerCase().includes(oq) ||
                    (t.comment && t.comment.toLowerCase().includes(oq)) ||
                    t.columns.some(
                      (col) => col.name.toLowerCase().includes(oq) || (col.comment && col.comment.toLowerCase().includes(oq)),
                    )
                  );
                })
                .sort((a, b) => {
                  let cmp = 0;
                  if (objectsSort.key === 'rowEstimate') cmp = (a.rowEstimate ?? -1) - (b.rowEstimate ?? -1);
                  else if (objectsSort.key === 'cols') cmp = a.columns.length - b.columns.length;
                  else cmp = String(a[objectsSort.key] ?? '').localeCompare(String(b[objectsSort.key] ?? ''), 'zh-CN');
                  return objectsSort.asc ? cmp : -cmp;
                });
              const toggleObjSort = (key: 'name' | 'objectType' | 'rowEstimate' | 'cols' | 'comment') =>
                setObjectsSort((p) => (p.key === key ? { key, asc: !p.asc } : { key, asc: true }));
              return (
                <div className="flex flex-1 flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div className="flex items-center gap-2">
                      <Database size={16} style={{ color: 'var(--accent)' }} />
                      <span className="font-mono font-semibold text-[14px]">{activeTab.databaseName}</span>
                      <EnvBadge env={c.envTag} />
                      <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        {objs
                          ? `${oq ? `命中 ${filteredItems.length} / ` : ''}${objs.tables.length} 张表 · ${objs.views.length} 个视图 · ${objs.routines.length} 个函数`
                          : '加载中...'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                        <input
                          value={objectsSearch}
                          onChange={(e) => setObjectsSearch(e.target.value)}
                          placeholder="搜索表名、注释、字段..."
                          className="input-field w-52 pl-7 pr-7 py-1 text-[12px]"
                        />
                        {objectsSearch && (
                          <button
                            onClick={() => setObjectsSearch('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
                            title="清空"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <button onClick={() => handleNewQuery(c, activeTab.databaseName)} className="btn-accent flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer">
                        <FileCode2 size={12} /> 新建查询
                      </button>
                      <button onClick={() => void fetchObjects(c, activeTab.databaseName, true)} className="btn-ghost p-1.5 cursor-pointer" title="刷新表列表">
                        <RefreshCw size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th onClick={() => toggleObjSort('name')} className="cursor-pointer hover:text-[var(--accent)]">
                            对象名 {objectsSort.key === 'name' ? (objectsSort.asc ? '↑' : '↓') : ''}
                          </th>
                          <th onClick={() => toggleObjSort('objectType')} className="cursor-pointer hover:text-[var(--accent)]">
                            类型 {objectsSort.key === 'objectType' ? (objectsSort.asc ? '↑' : '↓') : ''}
                          </th>
                          <th>引擎</th>
                          <th onClick={() => toggleObjSort('rowEstimate')} className="cursor-pointer hover:text-[var(--accent)]">
                            估计行数 {objectsSort.key === 'rowEstimate' ? (objectsSort.asc ? '↑' : '↓') : ''}
                          </th>
                          <th onClick={() => toggleObjSort('cols')} className="cursor-pointer hover:text-[var(--accent)]">
                            字段数 {objectsSort.key === 'cols' ? (objectsSort.asc ? '↑' : '↓') : ''}
                          </th>
                          <th onClick={() => toggleObjSort('comment')} className="cursor-pointer hover:text-[var(--accent)]">
                            注释 {objectsSort.key === 'comment' ? (objectsSort.asc ? '↑' : '↓') : ''}
                          </th>
                          <th className="text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredItems.map((t) => {
                          const isRowActive = activeConnId === c.id && activeDbName === activeTab.databaseName && activeTableName === t.name;
                          return (
                          <tr
                            key={t.name}
                            onClick={() => {
                              setActiveConnId(c.id);
                              setActiveDbName(activeTab.databaseName);
                              setActiveTableName(t.name);
                            }}
                            onDoubleClick={() => handleOpenTableData(c, activeTab.databaseName, t)}
                            style={{
                              background: isRowActive ? 'var(--accent-soft)' : undefined,
                            }}
                          >
                            <td className="font-mono font-semibold cursor-pointer hover:text-[var(--accent)]" onClick={() => handleOpenTableData(c, activeTab.databaseName, t)}>
                              {t.name}
                            </td>
                            <td>
                              <span className="rounded px-1.5 py-0.5 text-[10.5px]" style={{ background: t.objectType === 'view' ? 'rgba(56,189,248,0.14)' : 'rgba(16,185,129,0.14)', color: t.objectType === 'view' ? '#38bdf8' : '#34d399' }}>
                                {t.objectType === 'view' ? 'VIEW' : 'TABLE'}
                              </span>
                            </td>
                            <td className="text-[11.5px] opacity-75">{t.engine || '-'}</td>
                            <td className="font-mono text-[11.5px]">{t.rowEstimate ?? '-'}</td>
                            <td className="font-mono text-[11.5px]">{t.columns.length}</td>
                            <td className="text-[11.5px] max-w-[260px] truncate" title={t.comment} style={{ color: 'var(--text-secondary)' }}>{t.comment || '-'}</td>
                            <td className="text-right">
                              <div className="inline-flex gap-1">
                                <button onClick={() => handleOpenTableData(c, activeTab.databaseName, t)} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer">数据</button>
                                <button onClick={() => handleOpenTableStructure(c, activeTab.databaseName, t)} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer">结构</button>
                                <button
                                  onClick={() =>
                                    handleNewQuery(c, activeTab.databaseName, `SELECT *\nFROM ${t.name}\nLIMIT 100;`)
                                  }
                                  className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer"
                                >
                                  查询
                                </button>
                              </div>
                            </td>
                          </tr>
                          );
                        })}
                        {filteredItems.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                              {oq ? `未找到匹配「${objectsSearch}」的表或视图` : '当前数据库暂无表或视图'}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Optional Right History / Favorites Drawer */}
          {sidePanel !== 'none' && (
            <>
              <ResizeHandle
                onMouseDown={historyResize.onMouseDown}
                onDoubleClick={historyResize.reset}
                title="左右拖拽调整历史/收藏栏宽度（双击恢复默认）"
              />
              <aside
                className="shrink-0 overflow-y-auto p-2.5 space-y-2"
                style={{ width: historyResize.width, background: 'var(--bg-sidebar)' }}
              >
              <div className="flex items-center justify-between px-1">
                <span className="text-[12px] font-semibold">
                  {sidePanel === 'history' ? 'SQL 执行历史' : 'SQL 收藏'}
                </span>
                <button onClick={() => setSidePanel('none')} className="opacity-60 hover:opacity-100 cursor-pointer"><X size={13} /></button>
              </div>
              {sidePanel === 'history' ? (
                historyItems.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => handleNewQuery(getConn(h.connectionId) ?? undefined, h.databaseName, h.sqlText)}
                    className="w-full rounded-md p-2 text-left transition hover:border-[var(--accent)] cursor-pointer"
                    style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
                  >
                    <div className="font-mono text-[11px] line-clamp-2 break-all">{h.sqlText}</div>
                    <div className="mt-1 flex justify-between text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      <span style={{ color: h.status === 'ok' ? '#34d399' : '#f87171' }}>
                        {h.status === 'ok' ? `${h.rowCount} 行 · ${h.durationMs}ms` : '错误'}
                      </span>
                      <span>{formatTimeShort(h.executedAt)}</span>
                    </div>
                  </button>
                ))
              ) : (
                favorites.map((fav) => (
                  <div key={fav.id} className="rounded-md p-2" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                    <div className="flex items-center justify-between gap-1">
                      <button
                        onClick={() => handleNewQuery(undefined, activeDbName, fav.sqlText)}
                        className="text-[12px] font-medium truncate flex-1 text-left hover:underline cursor-pointer"
                      >
                        {fav.name}
                      </button>
                      <button
                        onClick={async () => {
                          await api.deleteSqlFavorite(fav.id);
                          setFavorites(await api.listSqlFavorites());
                        }}
                        className="text-red-400 opacity-60 hover:opacity-100 cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div className="mt-1 font-mono text-[10.5px] line-clamp-2 opacity-70">{fav.sqlText}</div>
                  </div>
                ))
              )}
              </aside>
            </>
          )}
        </div>
      </div>

      {/* Modals */}
      {connModalState && (
        <ConnectionModal
          initial={connModalState}
          servers={servers}
          onClose={() => setConnModalState(null)}
          onSave={handleSaveConn}
        />
      )}

      {createDbConn && (
        <CreateDbModal
          dbType={createDbConn.dbType}
          onClose={() => setCreateDbConn(null)}
          onSubmit={async (name, charset, collation) => {
            try {
              await api.createDatabase(createDbConn.id, name, charset, collation);
              pushToast({ type: 'success', title: `数据库 ${name} 创建成功` });
              setCreateDbConn(null);
              void fetchDatabases(createDbConn, false);
            } catch (e) {
              pushToast({ type: 'error', title: '创建数据库失败', detail: String(e) });
            }
          }}
        />
      )}

      {schemaDiff && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.62)' }}
          onClick={() => setSchemaDiff(null)}
        >
          <div
            className="flex max-h-[84vh] w-full max-w-4xl flex-col p-5 shadow-2xl"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3 shrink-0">
              <div className="flex items-center gap-2">
                <GitCompare size={16} style={{ color: 'var(--accent)' }} />
                <h3 className="text-[14.5px] font-semibold">表结构 Diff 对比（基于已展开的表）</h3>
              </div>
              <button onClick={() => setSchemaDiff(null)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3 text-[12px] shrink-0">
              <label>
                <span className="block mb-1 opacity-70">源表（基准）</span>
                <select
                  value={schemaDiff.srcKey}
                  onChange={(e) => setSchemaDiff({ ...schemaDiff, srcKey: e.target.value })}
                  className="input-field w-full px-2.5 py-1.5 font-mono text-[11.5px]"
                >
                  {allLoadedTables.map((t) => (
                    <option key={t.key} value={t.key}>{t.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="block mb-1 opacity-70">目标表（生成同步 DDL）</span>
                <select
                  value={schemaDiff.dstKey}
                  onChange={(e) => setSchemaDiff({ ...schemaDiff, dstKey: e.target.value })}
                  className="input-field w-full px-2.5 py-1.5 font-mono text-[11.5px]"
                >
                  {allLoadedTables.map((t) => (
                    <option key={t.key} value={t.key}>{t.label}</option>
                  ))}
                </select>
              </label>
            </div>

            {diffReport && (
              <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
                <div className="flex-1 min-h-[140px] overflow-auto rounded-md border" style={{ borderColor: 'var(--border)' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>字段</th>
                        <th className="w-20">差异</th>
                        <th>源表定义</th>
                        <th>目标表定义</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diffReport.rows.map((r) => (
                        <tr key={r.col}>
                          <td className="font-mono font-semibold">{r.col}</td>
                          <td>
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                background: r.status === 'add' ? 'rgba(16,185,129,0.16)' : r.status === 'drop' ? 'rgba(239,68,68,0.16)' : 'rgba(245,158,11,0.16)',
                                color: r.status === 'add' ? '#34d399' : r.status === 'drop' ? '#f87171' : '#fbbf24',
                              }}
                            >
                              {r.status === 'add' ? '缺失' : r.status === 'drop' ? '多出' : '变更'}
                            </span>
                          </td>
                          <td className="font-mono text-[11.5px]">{r.srcDef}</td>
                          <td className="font-mono text-[11.5px] opacity-80">{r.dstDef}</td>
                        </tr>
                      ))}
                      {diffReport.rows.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-[12px] text-emerald-400">
                            两张表字段名称、类型与可空约束完全一致
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {diffReport.ddl && (
                  <div className="shrink-0 space-y-1.5">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-semibold">预览同步 DDL</span>
                      <div className="flex gap-2">
                        <button
                          onClick={async () => {
                            await copyToClipboard(diffReport.ddl);
                            pushToast({ type: 'success', title: '已复制同步 DDL' });
                          }}
                          className="btn-ghost px-2.5 py-1 text-[11.5px] cursor-pointer"
                        >
                          复制 SQL
                        </button>
                        <button
                          onClick={() => {
                            handleNewQuery(diffReport.dst.conn, diffReport.dst.dbName, diffReport.ddl);
                            setSchemaDiff(null);
                          }}
                          className="btn-accent px-3 py-1 text-[11.5px] cursor-pointer"
                        >
                          在查询页打开
                        </button>
                      </div>
                    </div>
                    <pre className="max-h-36 overflow-auto rounded-md p-2.5 font-mono text-[11.5px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                      {diffReport.ddl}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {cellPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.58)' }}
          onClick={() => setCellPreview(null)}
        >
          <div
            className="w-full max-w-lg p-4 shadow-2xl"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono text-[13px] font-semibold">{cellPreview.col}</span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={async () => {
                    await copyToClipboard(cellPreview.val);
                    pushToast({ type: 'success', title: '已复制单元格内容' });
                  }}
                  className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
                >
                  <Copy size={11} /> 复制
                </button>
                <button onClick={() => setCellPreview(null)} className="cursor-pointer"><X size={15} /></button>
              </div>
            </div>
            <pre className="max-h-80 overflow-auto rounded-md p-3 font-mono text-[12px] selectable whitespace-pre-wrap break-all" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              {(() => {
                try {
                  return JSON.stringify(JSON.parse(cellPreview.val), null, 2);
                } catch {
                  return cellPreview.val;
                }
              })()}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
