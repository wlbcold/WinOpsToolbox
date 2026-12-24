import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { save as saveFileDialog } from '@tauri-apps/plugin-dialog';
import {
  Ban,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  Eye,
  Filter,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import {
  cellToString,
  copyToClipboard,
  exportRowsAsCsv,
  exportRowsAsInsertSql,
  exportRowsAsJson,
  exportRowsAsMarkdown,
  exportRowsAsTsv,
} from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { ColumnMeta, DbConnection, TableDataResult, TableEditBatch } from '@/lib/types';

type CellVal = string | number | boolean | null;

interface TableDataViewProps {
  connection: DbConnection;
  databaseName: string;
  tableName: string;
  isView?: boolean;
  onOpenStructure: () => void;
}

interface CellCtxMenu {
  x: number;
  y: number;
  kind: 'existing' | 'new';
  rowIdx: number;
  colIdx: number;
  col: ColumnMeta;
}

function nowDateTimeStr(dataType: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const timePart = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const t = dataType.toLowerCase();
  if (t === 'date') return datePart;
  if (t === 'time') return timePart;
  return `${datePart} ${timePart}`;
}

function sqlLit(v: CellVal): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

export const TableDataView: React.FC<TableDataViewProps> = ({
  connection,
  databaseName,
  tableName,
  isView = false,
  onOpenStructure,
}) => {
  const { pushToast, confirm } = useAppStore();
  const [data, setData] = useState<TableDataResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [orderBy, setOrderBy] = useState<string | undefined>(undefined);
  const [orderDir, setOrderDir] = useState<'ASC' | 'DESC'>('ASC');
  const [whereInput, setWhereInput] = useState('');
  const [appliedWhere, setAppliedWhere] = useState('');

  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);
  const [selectedColIdx, setSelectedColIdx] = useState<number | null>(null);
  const [editedCells, setEditedCells] = useState<Record<string, CellVal>>({});
  const [deletedRows, setDeletedRows] = useState<Set<number>>(new Set());
  const [newRows, setNewRows] = useState<Record<string, CellVal>[]>([]);
  const [editingCell, setEditingCell] = useState<{
    kind: 'existing' | 'new';
    rowIdx: number;
    colIdx: number;
    colName: string;
    draft: string;
  } | null>(null);

  const [modalEditor, setModalEditor] = useState<{
    kind: 'existing' | 'new';
    rowIdx: number;
    col: ColumnMeta;
    draft: string;
    isNull: boolean;
  } | null>(null);
  const [sqlPreview, setSqlPreview] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<CellCtxMenu | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const pkCols = useMemo(
    () => (data?.columns ?? []).filter((c) => c.isPrimaryKey).map((c) => c.name),
    [data],
  );
  const hasPk = pkCols.length > 0;
  // Navicat allows editing BOTH primary-key tables AND keyless tables (fallback to full-row LIMIT 1 match)
  const canEdit = !connection.readOnly && !isView;

  const editStats = useMemo(() => {
    const modifiedRows = new Set<number>();
    for (const k of Object.keys(editedCells)) {
      const rIdx = Number(k.slice(0, k.indexOf(':')));
      if (!deletedRows.has(rIdx)) modifiedRows.add(rIdx);
    }
    return {
      inserts: newRows.length,
      updates: modifiedRows.size,
      deletes: deletedRows.size,
      total: newRows.length + modifiedRows.size + deletedRows.size,
    };
  }, [editedCells, deletedRows, newRows]);

  const clearEdits = () => {
    setEditedCells({});
    setDeletedRows(new Set());
    setNewRows([]);
    setEditingCell(null);
  };

  useEffect(() => {
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const loadData = useCallback(
    async (opts?: { p?: number; ps?: number; ob?: string; od?: 'ASC' | 'DESC'; wf?: string }) => {
      if (!isTauriEnv()) return;
      setLoading(true);
      setError('');
      try {
        const res = await api.getTableData({
          connectionId: connection.id,
          databaseName,
          tableName,
          page: opts?.p ?? page,
          pageSize: opts?.ps ?? pageSize,
          orderBy: opts?.ob !== undefined ? opts.ob : orderBy,
          orderDir: opts?.od ?? orderDir,
          whereFilter: opts?.wf !== undefined ? opts.wf : appliedWhere,
        });
        setData(res);
        clearEdits();
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    },
    [appliedWhere, connection.id, databaseName, orderBy, orderDir, page, pageSize, tableName],
  );

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id, databaseName, tableName, page, pageSize, orderBy, orderDir, appliedWhere]);

  const totalPages = Math.max(1, Math.ceil((data?.totalCount ?? 0) / pageSize));

  const setCellValue = (kind: 'existing' | 'new', rowIdx: number, colName: string, val: CellVal) => {
    if (kind === 'existing') {
      setEditedCells((prev) => ({ ...prev, [`${rowIdx}:${colName}`]: val }));
    } else {
      setNewRows((prev) =>
        prev.map((r, i) => (i === rowIdx ? { ...r, [colName]: val } : r)),
      );
    }
  };

  const commitInlineDraft = (setNull = false) => {
    if (!editingCell) return;
    setCellValue(editingCell.kind, editingCell.rowIdx, editingCell.colName, setNull ? null : editingCell.draft);
    setEditingCell(null);
  };

  const moveInlineCell = (deltaCol: number) => {
    if (!editingCell || !data) return;
    const cols = data.columns;
    commitInlineDraft(false);
    const nextCi = editingCell.colIdx + deltaCol;
    if (nextCi >= 0 && nextCi < cols.length) {
      const col = cols[nextCi];
      const curVal =
        editingCell.kind === 'existing'
          ? (`${editingCell.rowIdx}:${col.name}` in editedCells
              ? editedCells[`${editingCell.rowIdx}:${col.name}`]
              : data.rows[editingCell.rowIdx][nextCi])
          : (newRows[editingCell.rowIdx]?.[col.name] ?? null);
      setSelectedColIdx(nextCi);
      setEditingCell({
        kind: editingCell.kind,
        rowIdx: editingCell.rowIdx,
        colIdx: nextCi,
        colName: col.name,
        draft: curVal === null ? '' : String(curVal),
      });
    }
  };

  const buildBatch = (): TableEditBatch => {
    const cols = data?.columns ?? [];
    const rows = data?.rows ?? [];
    const useFullMatch = !hasPk;

    const extractLocator = (rIdx: number): Record<string, CellVal> => {
      const loc: Record<string, CellVal> = {};
      if (hasPk) {
        for (const pkCol of pkCols) {
          const ci = cols.findIndex((c) => c.name === pkCol);
          if (ci >= 0) loc[pkCol] = rows[rIdx][ci];
        }
      } else {
        cols.forEach((c, ci) => {
          loc[c.name] = rows[rIdx][ci];
        });
      }
      return loc;
    };

    const updatesMap = new Map<number, Record<string, CellVal>>();
    for (const [k, v] of Object.entries(editedCells)) {
      const sep = k.indexOf(':');
      const rIdx = Number(k.slice(0, sep));
      const cName = k.slice(sep + 1);
      if (deletedRows.has(rIdx)) continue;
      const u = updatesMap.get(rIdx) ?? {};
      u[cName] = v;
      updatesMap.set(rIdx, u);
    }

    return {
      inserts: newRows,
      updates: Array.from(updatesMap.entries()).map(([rIdx, updates]) => ({
        pk: extractLocator(rIdx),
        updates,
        matchLimitOne: useFullMatch,
      })),
      deletes: Array.from(deletedRows).map((rIdx) => ({
        pk: extractLocator(rIdx),
        matchLimitOne: useFullMatch,
      })),
    };
  };

  const buildPreviewSqlText = (): string => {
    const batch = buildBatch();
    const q = (s: string) => (connection.dbType === 'mysql' ? `\`${s}\`` : `"${s}"`);
    const tbl = connection.dbType === 'mysql' ? `${q(databaseName)}.${q(tableName)}` : q(tableName);
    const lines: string[] = [];

    for (const row of batch.inserts) {
      const cols = Object.keys(row);
      lines.push(`INSERT INTO ${tbl} (${cols.map(q).join(', ')}) VALUES (${cols.map((c) => sqlLit(row[c])).join(', ')});`);
    }
    for (const op of batch.updates) {
      const setStr = Object.entries(op.updates).map(([k, v]) => `${q(k)} = ${sqlLit(v)}`).join(', ');
      const whereStr = Object.entries(op.pk).map(([k, v]) => (v === null ? `${q(k)} IS NULL` : `${q(k)} = ${sqlLit(v)}`)).join(' AND ');
      lines.push(`UPDATE ${tbl} SET ${setStr} WHERE ${whereStr}${op.matchLimitOne ? ' LIMIT 1' : ''};`);
    }
    for (const del of batch.deletes) {
      const whereStr = Object.entries(del.pk).map(([k, v]) => (v === null ? `${q(k)} IS NULL` : `${q(k)} = ${sqlLit(v)}`)).join(' AND ');
      lines.push(`DELETE FROM ${tbl} WHERE ${whereStr}${del.matchLimitOne ? ' LIMIT 1' : ''};`);
    }
    return lines.join('\n') || '-- 当前没有待提交的修改';
  };

  const handleCommitChanges = useCallback(async () => {
    const batch = buildBatch();
    if (batch.inserts.length + batch.updates.length + batch.deletes.length === 0) return;

    const ok = await confirm({
      title: `提交表 ${tableName} 的更改`,
      message: `即将事务性执行：\n• 新增 ${batch.inserts.length} 行\n• 修改 ${batch.updates.length} 行\n• 删除 ${batch.deletes.length} 行${!hasPk ? '\n\n注意：当前表未检测到主键，将按原行字段值 LIMIT 1 精确匹配更新/删除。' : ''}\n\n目标：${databaseName}.${tableName}（${connection.envTag}）`,
      danger: batch.deletes.length > 0 || connection.envTag === 'PROD',
      confirmLabel: '确认提交',
    });
    if (!ok) return;

    try {
      const res = await api.applyTableEdits(connection.id, databaseName, tableName, batch);
      pushToast({ type: 'success', title: res.message });
      await loadData();
    } catch (e) {
      pushToast({ type: 'error', title: '提交修改失败（事务已回滚）', detail: String(e) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, databaseName, tableName, hasPk, editedCells, deletedRows, newRows, data]);

  // Ctrl+S shortcut to save changes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && editStats.total > 0) {
        e.preventDefault();
        void handleCommitChanges();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editStats.total, handleCommitChanges]);

  const handleDuplicateRow = (rIdx: number) => {
    if (!data || !canEdit) return;
    const dup: Record<string, CellVal> = {};
    data.columns.forEach((c, ci) => {
      if (c.isPrimaryKey && (c.extra || '').toLowerCase().includes('auto_increment')) {
        dup[c.name] = null;
      } else {
        const key = `${rIdx}:${c.name}`;
        dup[c.name] = key in editedCells ? editedCells[key] : data.rows[rIdx][ci];
      }
    });
    setNewRows((prev) => [...prev, dup]);
  };

  const handleExport = async (fmt: 'csv' | 'tsv' | 'json' | 'insert' | 'md') => {
    setExportOpen(false);
    if (!data) return;
    const cols = data.columns.map((c) => c.name);
    const text =
      fmt === 'csv'
        ? exportRowsAsCsv(cols, data.rows)
        : fmt === 'tsv'
          ? exportRowsAsTsv(cols, data.rows)
          : fmt === 'json'
            ? exportRowsAsJson(cols, data.rows)
            : fmt === 'insert'
              ? exportRowsAsInsertSql(tableName, cols, data.rows)
              : exportRowsAsMarkdown(cols, data.rows);
    if (fmt === 'tsv' || fmt === 'md') {
      await copyToClipboard(text);
      pushToast({ type: 'success', title: '当前页数据已复制' });
      return;
    }
    const ext = fmt === 'insert' ? 'sql' : fmt;
    const path = await saveFileDialog({
      defaultPath: `${tableName}_p${page}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (path) {
      await api.exportQueryToFile(path, text);
      pushToast({ type: 'success', title: '导出完成', detail: path });
    }
  };

  return (
    <div className="flex h-full flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
      {/* Navicat Toolbar */}
      <div
        className="flex flex-wrap items-center gap-1.5 px-3 py-2 shrink-0"
        style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)' }}
      >
        <div className="relative flex-1 min-w-[180px]">
          <Filter size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-55" />
          <input
            value={whereInput}
            onChange={(e) => setWhereInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setPage(1);
                setAppliedWhere(whereInput);
              }
            }}
            placeholder="WHERE 筛选，例如：config_type = 'Y'（回车生效）"
            className="input-field w-full pl-7 pr-2.5 py-1 font-mono text-[12px]"
          />
        </div>
        <button onClick={() => { setPage(1); setAppliedWhere(whereInput); }} className="btn-ghost px-2.5 py-1 text-[12px] cursor-pointer">
          筛选
        </button>
        <button onClick={() => void loadData()} className="btn-ghost p-1.5 cursor-pointer" title="刷新">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>

        <div className="h-4 w-px mx-0.5" style={{ background: 'var(--border)' }} />

        <button
          disabled={!canEdit}
          onClick={() => {
            const blank: Record<string, CellVal> = {};
            for (const c of data?.columns ?? []) {
              blank[c.name] = c.extra?.toLowerCase().includes('auto_increment')
                ? null
                : c.nullable
                  ? null
                  : '';
            }
            setNewRows((prev) => [...prev, blank]);
          }}
          className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer"
        >
          <Plus size={12} /> 新增行
        </button>
        <button
          disabled={!canEdit || selectedRowIdx === null}
          onClick={() => selectedRowIdx !== null && handleDuplicateRow(selectedRowIdx)}
          className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer"
          title="复制选中行作为新行"
        >
          <CopyPlus size={12} /> 复制行
        </button>
        <button
          disabled={!canEdit || selectedRowIdx === null}
          onClick={() => {
            if (selectedRowIdx === null) return;
            setDeletedRows((prev) => {
              const next = new Set(prev);
              if (next.has(selectedRowIdx)) next.delete(selectedRowIdx);
              else next.add(selectedRowIdx);
              return next;
            });
          }}
          className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] text-red-400 cursor-pointer"
        >
          <Trash2 size={12} /> 删除行
        </button>

        {editStats.total > 0 && (
          <>
            <button
              onClick={() => setSqlPreview(buildPreviewSqlText())}
              className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer"
              title="预览待执行的 SQL"
            >
              <Eye size={12} /> SQL预览
            </button>
            <button
              onClick={() => void handleCommitChanges()}
              className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium cursor-pointer"
              title="Ctrl+S 提交更改"
            >
              <Check size={12} /> 提交 ({editStats.total})
            </button>
            <button onClick={clearEdits} className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer">
              <RotateCcw size={12} /> 放弃
            </button>
          </>
        )}

        <div className="flex items-center gap-1 ml-auto">
          <button onClick={onOpenStructure} className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer">
            <Wrench size={12} /> 设计表
          </button>
          <button onClick={() => void handleExport('tsv')} className="btn-ghost p-1.5 cursor-pointer" title="复制当前页 (TSV)">
            <Copy size={12} />
          </button>
          <div className="relative">
            <button onClick={() => setExportOpen((v) => !v)} className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer">
              <Download size={12} /> 导出
            </button>
            {exportOpen && (
              <div
                className="absolute right-0 top-7 z-30 w-36 rounded-lg p-1 shadow-xl"
                style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
              >
                {([['csv', '导出 CSV'], ['json', '导出 JSON'], ['insert', '导出 INSERT SQL'], ['md', '复制 Markdown']] as const).map(([fmt, label]) => (
                  <button key={fmt} onClick={() => void handleExport(fmt)} className="w-full rounded px-2.5 py-1.5 text-left text-[11.5px] hover:bg-[var(--hover-bg)] cursor-pointer">{label}</button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Data Grid */}
      <div className="flex-1 min-h-0 overflow-auto selectable">
        {error ? (
          <div className="p-4 text-[12.5px] font-mono text-red-400">{error}</div>
        ) : !data ? (
          <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            {loading ? '正在加载表数据...' : '暂无数据'}
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-11 text-center opacity-60">#</th>
                {data.columns.map((col) => {
                  const sorted = orderBy === col.name;
                  return (
                    <th
                      key={col.name}
                      onClick={() => {
                        if (sorted) setOrderDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
                        else {
                          setOrderBy(col.name);
                          setOrderDir('ASC');
                        }
                      }}
                      className="cursor-pointer hover:text-[var(--accent)]"
                      title={`${col.name} · ${col.dataType}${col.comment ? ` · ${col.comment}` : ''}`}
                    >
                      <div className="flex items-center gap-1 font-mono">
                        {col.isPrimaryKey && <KeyRound size={11} className="text-amber-400 shrink-0" />}
                        <span>{col.name}</span>
                        {sorted && <span style={{ color: 'var(--accent)' }}>{orderDir === 'ASC' ? '↑' : '↓'}</span>}
                      </div>
                      <div className="text-[9.5px] font-normal opacity-55 mt-0.5">{col.dataType || ' '}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {/* New Rows */}
              {newRows.map((row, nrIdx) => (
                <tr key={`new-${nrIdx}`} style={{ background: 'rgba(16,185,129,0.09)' }}>
                  <td className="text-center text-[10px] font-mono text-emerald-400 font-bold">
                    <button
                      onClick={() => setNewRows((prev) => prev.filter((_, i) => i !== nrIdx))}
                      title="移除此新增行"
                      className="hover:text-red-400 cursor-pointer"
                    >
                      NEW
                    </button>
                  </td>
                  {data.columns.map((col, ci) => {
                    const val = row[col.name] ?? null;
                    const isEd = editingCell?.kind === 'new' && editingCell.rowIdx === nrIdx && editingCell.colIdx === ci;
                    return (
                      <td
                        key={col.name}
                        onClick={() => {
                          if (!isEd) {
                            setEditingCell({ kind: 'new', rowIdx: nrIdx, colIdx: ci, colName: col.name, draft: val === null ? '' : String(val) });
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setCtxMenu({ x: Math.min(window.innerWidth - 210, e.clientX), y: Math.min(window.innerHeight - 280, e.clientY), kind: 'new', rowIdx: nrIdx, colIdx: ci, col });
                        }}
                        className="font-mono text-[12px] max-w-[280px] truncate cursor-text"
                      >
                        {isEd ? (
                          <InlineInput
                            value={editingCell.draft}
                            onChange={(draft) => setEditingCell({ ...editingCell, draft })}
                            onCommit={() => commitInlineDraft(false)}
                            onSetNull={() => commitInlineDraft(true)}
                            onCancel={() => setEditingCell(null)}
                            onTab={(shift) => moveInlineCell(shift ? -1 : 1)}
                          />
                        ) : val === null ? (
                          <em className="opacity-45">NULL</em>
                        ) : (
                          cellToString(val)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}

              {/* Existing Rows */}
              {data.rows.map((row, rIdx) => {
                const isDel = deletedRows.has(rIdx);
                const isSel = selectedRowIdx === rIdx;
                return (
                  <tr
                    key={rIdx}
                    onClick={() => setSelectedRowIdx(rIdx)}
                    style={{
                      background: isDel
                        ? 'rgba(239,68,68,0.14)'
                        : isSel
                          ? 'var(--accent-soft)'
                          : undefined,
                      textDecoration: isDel ? 'line-through' : undefined,
                      opacity: isDel ? 0.6 : 1,
                    }}
                  >
                    <td className="text-center text-[11px] font-mono opacity-45">
                      {(page - 1) * pageSize + rIdx + 1}
                    </td>
                    {data.columns.map((col, ci) => {
                      const editKey = `${rIdx}:${col.name}`;
                      const isModified = editKey in editedCells;
                      const val = isModified ? editedCells[editKey] : row[ci];
                      const isEd = editingCell?.kind === 'existing' && editingCell.rowIdx === rIdx && editingCell.colIdx === ci;
                      const isCellFocused = isSel && selectedColIdx === ci;

                      return (
                        <td
                          key={col.name}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRowIdx(rIdx);
                            setSelectedColIdx(ci);
                            if (canEdit && !isDel && e.detail === 1 && isCellFocused && !isEd) {
                              setEditingCell({ kind: 'existing', rowIdx: rIdx, colIdx: ci, colName: col.name, draft: val === null ? '' : String(val) });
                            }
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setSelectedRowIdx(rIdx);
                            setSelectedColIdx(ci);
                            if (canEdit && !isDel) {
                              setEditingCell({ kind: 'existing', rowIdx: rIdx, colIdx: ci, colName: col.name, draft: val === null ? '' : String(val) });
                            } else {
                              setModalEditor({ kind: 'existing', rowIdx: rIdx, col, draft: val === null ? '' : cellToString(val), isNull: val === null });
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedRowIdx(rIdx);
                            setSelectedColIdx(ci);
                            setCtxMenu({ x: Math.min(window.innerWidth - 210, e.clientX), y: Math.min(window.innerHeight - 310, e.clientY), kind: 'existing', rowIdx: rIdx, colIdx: ci, col });
                          }}
                          className="font-mono text-[12px] max-w-[280px] truncate"
                          style={{
                            background: isModified ? 'rgba(245,158,11,0.18)' : undefined,
                            boxShadow: isCellFocused && !isEd ? 'inset 0 0 0 1px var(--accent)' : undefined,
                            color: val === null ? 'var(--text-muted)' : 'var(--text-primary)',
                            cursor: canEdit ? 'text' : 'default',
                          }}
                          title={canEdit ? '双击（或选中后再次单击）直接修改 · 右键更多操作' : '双击查看'}
                        >
                          {isEd ? (
                            <InlineInput
                              value={editingCell.draft}
                              onChange={(draft) => setEditingCell({ ...editingCell, draft })}
                              onCommit={() => commitInlineDraft(false)}
                              onSetNull={() => commitInlineDraft(true)}
                              onCancel={() => setEditingCell(null)}
                              onTab={(shift) => moveInlineCell(shift ? -1 : 1)}
                            />
                          ) : val === null ? (
                            <em>NULL</em>
                          ) : (
                            cellToString(val)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11.5px] shrink-0"
        style={{ background: 'var(--bg-elevated)', borderTop: '1px solid var(--border)', color: 'var(--text-secondary)' }}
      >
        <div className="flex items-center gap-3">
          <span>
            共 <strong className="font-mono" style={{ color: 'var(--text-primary)' }}>{data?.totalCount ?? 0}</strong> 行
          </span>
          {data && <span className="font-mono text-emerald-400">{data.executionMs} ms</span>}
          {data && canEdit && !hasPk && (
            <span className="text-amber-400">未检测到主键（将按原行 LIMIT 1 安全匹配）</span>
          )}
          {editStats.total > 0 && (
            <span className="font-mono" style={{ color: 'var(--accent)' }}>
              待提交：+{editStats.inserts} ~{editStats.updates} -{editStats.deletes}
            </span>
          )}
          {connection.readOnly && <span className="text-amber-400">只读连接</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <select
            value={pageSize}
            onChange={(e) => {
              setPage(1);
              setPageSize(Number(e.target.value));
            }}
            className="input-field px-1.5 py-0.5 text-[11px] font-mono"
          >
            {[50, 100, 200, 500, 1000].map((s) => (
              <option key={s} value={s}>{s} 行/页</option>
            ))}
          </select>
          <button disabled={page <= 1} onClick={() => setPage(1)} className="btn-ghost p-1 cursor-pointer"><ChevronsLeft size={13} /></button>
          <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="btn-ghost p-1 cursor-pointer"><ChevronLeft size={13} /></button>
          <span className="font-mono px-1.5" style={{ color: 'var(--text-primary)' }}>{page} / {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="btn-ghost p-1 cursor-pointer"><ChevronRight size={13} /></button>
          <button disabled={page >= totalPages} onClick={() => setPage(totalPages)} className="btn-ghost p-1 cursor-pointer"><ChevronsRight size={13} /></button>
        </div>
      </div>

      {/* Cell Right-Click Context Menu */}
      {ctxMenu && data && (
        <div
          className="fixed z-50 w-48 rounded-lg p-1 shadow-2xl text-[12px]"
          style={{ left: ctxMenu.x, top: ctxMenu.y, background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {canEdit && (
            <>
              <CtxBtn icon={<Edit3 size={13} />} label="行内编辑" onClick={() => {
                const v = ctxMenu.kind === 'existing'
                  ? (`${ctxMenu.rowIdx}:${ctxMenu.col.name}` in editedCells ? editedCells[`${ctxMenu.rowIdx}:${ctxMenu.col.name}`] : data.rows[ctxMenu.rowIdx][ctxMenu.colIdx])
                  : (newRows[ctxMenu.rowIdx]?.[ctxMenu.col.name] ?? null);
                setEditingCell({ kind: ctxMenu.kind, rowIdx: ctxMenu.rowIdx, colIdx: ctxMenu.colIdx, colName: ctxMenu.col.name, draft: v === null ? '' : String(v) });
                setCtxMenu(null);
              }} />
              <CtxBtn icon={<Eye size={13} />} label="弹窗编辑 / JSON 格式化" onClick={() => {
                const v = ctxMenu.kind === 'existing'
                  ? (`${ctxMenu.rowIdx}:${ctxMenu.col.name}` in editedCells ? editedCells[`${ctxMenu.rowIdx}:${ctxMenu.col.name}`] : data.rows[ctxMenu.rowIdx][ctxMenu.colIdx])
                  : (newRows[ctxMenu.rowIdx]?.[ctxMenu.col.name] ?? null);
                setModalEditor({ kind: ctxMenu.kind, rowIdx: ctxMenu.rowIdx, col: ctxMenu.col, draft: v === null ? '' : String(v), isNull: v === null });
                setCtxMenu(null);
              }} />
              <CtxBtn icon={<Ban size={13} />} label="设为 NULL" onClick={() => { setCellValue(ctxMenu.kind, ctxMenu.rowIdx, ctxMenu.col.name, null); setCtxMenu(null); }} />
              <CtxBtn icon={<Edit3 size={13} />} label="设为空字符串 ''" onClick={() => { setCellValue(ctxMenu.kind, ctxMenu.rowIdx, ctxMenu.col.name, ''); setCtxMenu(null); }} />
              {/date|time/i.test(ctxMenu.col.dataType) && (
                <CtxBtn icon={<CalendarClock size={13} />} label="填入当前时间" onClick={() => { setCellValue(ctxMenu.kind, ctxMenu.rowIdx, ctxMenu.col.name, nowDateTimeStr(ctxMenu.col.dataType)); setCtxMenu(null); }} />
              )}
              <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
            </>
          )}
          <CtxBtn icon={<Copy size={13} />} label="复制单元格" onClick={async () => {
            const v = ctxMenu.kind === 'existing' ? data.rows[ctxMenu.rowIdx][ctxMenu.colIdx] : (newRows[ctxMenu.rowIdx]?.[ctxMenu.col.name] ?? null);
            await copyToClipboard(cellToString(v));
            pushToast({ type: 'success', title: '已复制单元格' });
            setCtxMenu(null);
          }} />
          {ctxMenu.kind === 'existing' && (
            <>
              <CtxBtn icon={<Copy size={13} />} label="复制整行为 INSERT" onClick={async () => {
                const sql = exportRowsAsInsertSql(tableName, data.columns.map((c) => c.name), [data.rows[ctxMenu.rowIdx]]);
                await copyToClipboard(sql);
                pushToast({ type: 'success', title: '已复制 INSERT SQL' });
                setCtxMenu(null);
              }} />
              <CtxBtn icon={<Copy size={13} />} label="复制整行为 JSON" onClick={async () => {
                const json = exportRowsAsJson(data.columns.map((c) => c.name), [data.rows[ctxMenu.rowIdx]]);
                await copyToClipboard(json);
                pushToast({ type: 'success', title: '已复制 JSON' });
                setCtxMenu(null);
              }} />
              {canEdit && (
                <>
                  <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
                  <CtxBtn icon={<CopyPlus size={13} />} label="复制插入新行" onClick={() => { handleDuplicateRow(ctxMenu.rowIdx); setCtxMenu(null); }} />
                  <CtxBtn icon={<Trash2 size={13} />} label={deletedRows.has(ctxMenu.rowIdx) ? '取消删除此行' : '标记删除此行'} danger onClick={() => {
                    setDeletedRows((prev) => {
                      const next = new Set(prev);
                      if (next.has(ctxMenu.rowIdx)) next.delete(ctxMenu.rowIdx);
                      else next.add(ctxMenu.rowIdx);
                      return next;
                    });
                    setCtxMenu(null);
                  }} />
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Editable Cell Modal (supports JSON pretty-print, NULL, save directly!) */}
      {modalEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(3px)' }} onClick={() => setModalEditor(null)}>
          <div className="w-full max-w-xl p-4 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[13.5px] font-semibold">{modalEditor.col.name}</span>
                <span className="text-[11px] font-mono opacity-60">{modalEditor.col.dataType}</span>
              </div>
              <button onClick={() => setModalEditor(null)} className="cursor-pointer opacity-70 hover:opacity-100"><X size={15} /></button>
            </div>
            <textarea
              autoFocus
              rows={8}
              readOnly={!canEdit}
              value={modalEditor.isNull ? '' : modalEditor.draft}
              onChange={(e) => setModalEditor({ ...modalEditor, draft: e.target.value, isNull: false })}
              placeholder={modalEditor.isNull ? '当前为 NULL（输入内容即可覆盖）' : ''}
              className="input-field w-full p-3 font-mono text-[12.5px] selectable"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5">
                {canEdit && (
                  <>
                    <button onClick={() => setModalEditor({ ...modalEditor, isNull: true, draft: '' })} className="btn-ghost px-2.5 py-1 text-[11.5px] cursor-pointer">设为 NULL</button>
                    {/date|time/i.test(modalEditor.col.dataType) && (
                      <button onClick={() => setModalEditor({ ...modalEditor, isNull: false, draft: nowDateTimeStr(modalEditor.col.dataType) })} className="btn-ghost px-2.5 py-1 text-[11.5px] cursor-pointer">当前时间</button>
                    )}
                  </>
                )}
                <button
                  onClick={() => {
                    try {
                      setModalEditor({ ...modalEditor, isNull: false, draft: JSON.stringify(JSON.parse(modalEditor.draft), null, 2) });
                    } catch {
                      pushToast({ type: 'warning', title: '内容不是合法 JSON' });
                    }
                  }}
                  className="btn-ghost px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  JSON 美化
                </button>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setModalEditor(null)} className="btn-ghost px-3 py-1 text-[12px] cursor-pointer">关闭</button>
                {canEdit && (
                  <button
                    onClick={() => {
                      setCellValue(modalEditor.kind, modalEditor.rowIdx, modalEditor.col.name, modalEditor.isNull ? null : modalEditor.draft);
                      setModalEditor(null);
                      pushToast({ type: 'info', title: '已暂存单元格修改，点击「提交」或 Ctrl+S 生效' });
                    }}
                    className="btn-accent px-4 py-1 text-[12px] font-medium cursor-pointer"
                  >
                    暂存修改
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pending SQL Preview */}
      {sqlPreview !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setSqlPreview(null)}>
          <div className="w-full max-w-2xl p-4 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-[14px] font-semibold">待提交 SQL 预览</h3>
              <button onClick={() => setSqlPreview(null)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <pre className="max-h-96 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable whitespace-pre-wrap" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              {sqlPreview}
            </pre>
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={async () => { await copyToClipboard(sqlPreview); pushToast({ type: 'success', title: '已复制 SQL' }); }} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">复制</button>
              <button onClick={() => { setSqlPreview(null); void handleCommitChanges(); }} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">确认提交</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const InlineInput: React.FC<{
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onSetNull: () => void;
  onCancel: () => void;
  onTab: (shift: boolean) => void;
}> = ({ value, onChange, onCommit, onSetNull, onCancel, onTab }) => (
  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
    <input
      autoFocus
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          onTab(e.shiftKey);
        }
      }}
      onBlur={onCommit}
      className="input-field w-full min-w-[80px] px-1.5 py-0.5 text-[12px] font-mono"
    />
    <button
      onMouseDown={(e) => {
        e.preventDefault();
        onSetNull();
      }}
      className="rounded px-1 py-0.5 text-[9.5px] shrink-0 cursor-pointer"
      style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-secondary)' }}
      title="设为 NULL"
    >
      NULL
    </button>
  </div>
);

const CtxBtn: React.FC<{ icon: React.ReactNode; label: string; danger?: boolean; onClick: () => void }> = ({
  icon,
  label,
  danger,
  onClick,
}) => (
  <button
    onClick={onClick}
    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer"
    style={{ color: danger ? '#f87171' : 'var(--text-primary)' }}
  >
    {icon}
    <span>{label}</span>
  </button>
);
