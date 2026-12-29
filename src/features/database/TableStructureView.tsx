import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  FileCode2,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { DbConnection, DbType, TableStructureDetail } from '@/lib/types';

interface EditableCol {
  uid: string;
  origName: string | null;
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  autoIncrement: boolean;
  defaultValue: string;
  comment: string;
  deleted: boolean;
  origSnapshot?: {
    name: string;
    dataType: string;
    nullable: boolean;
    isPrimaryKey: boolean;
    autoIncrement: boolean;
    defaultValue: string;
    comment: string;
  };
}

interface EditableIdx {
  uid: string;
  origName: string | null;
  name: string;
  columns: string; // comma-separated
  unique: boolean;
  indexType: string;
  deleted: boolean;
}

const COMMON_TYPES: Record<DbType, string[]> = {
  mysql: ['bigint', 'int', 'tinyint(1)', 'varchar(255)', 'varchar(100)', 'varchar(50)', 'char(1)', 'text', 'longtext', 'decimal(10,2)', 'double', 'datetime', 'date', 'time', 'timestamp', 'json', 'blob'],
  postgres: ['bigserial', 'bigint', 'integer', 'smallint', 'varchar(255)', 'text', 'boolean', 'numeric(10,2)', 'double precision', 'timestamp', 'timestamptz', 'date', 'uuid', 'jsonb', 'bytea'],
  sqlite: ['INTEGER', 'TEXT', 'REAL', 'BLOB', 'NUMERIC'],
  clickhouse: ['UInt64', 'Int64', 'Int32', 'Float64', 'String', 'Date', 'DateTime', 'Nullable(String)', 'LowCardinality(String)', 'Decimal(10,2)'],
  sqlserver: ['bigint', 'int', 'smallint', 'tinyint', 'bit', 'nvarchar(255)', 'nvarchar(100)', 'nvarchar(MAX)', 'varchar(255)', 'decimal(10,2)', 'float', 'date', 'datetime2', 'datetimeoffset', 'uniqueidentifier', 'varbinary(MAX)'],
  redis: [],
  mqtt: [],
  mongodb: [],
  kafka: [],
};

interface TableStructureViewProps {
  connection: DbConnection;
  databaseName: string;
  tableName: string; // empty when creating a new table
  isCreateMode?: boolean;
  onOpenData?: () => void;
  onOpenSql: (sql: string) => void;
  onSchemaChanged?: (createdTableName?: string) => void;
}

const qId = (dbType: DbType, name: string) =>
  dbType === 'mysql' || dbType === 'clickhouse'
    ? `\`${name.replace(/`/g, '``')}\``
    : dbType === 'sqlserver'
      ? `[${name.replace(/\]/g, ']]')}]`
      : `"${name.replace(/"/g, '""')}"`;

const escStr = (s: string) => `'${s.replace(/'/g, "''")}'`;

function formatDefaultExpr(dbType: DbType, raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (/^(NULL|CURRENT_TIMESTAMP|NOW\(\)|TRUE|FALSE|CURRENT_DATE)/i.test(t) || /^-?\d+(\.\d+)?$/.test(t)) {
    return t;
  }
  if (t.startsWith("'") && t.endsWith("'")) return t;
  return dbType === 'sqlite' ? escStr(t) : escStr(t);
}

export const TableStructureView: React.FC<TableStructureViewProps> = ({
  connection,
  databaseName,
  tableName,
  isCreateMode = false,
  onOpenData,
  onOpenSql,
  onSchemaChanged,
}) => {
  const { pushToast, confirm } = useAppStore();
  const [detail, setDetail] = useState<TableStructureDetail | null>(null);
  const [tab, setTab] = useState<'columns' | 'indexes' | 'fks' | 'options' | 'ddl'>('columns');
  const [loading, setLoading] = useState(false);

  const [cols, setCols] = useState<EditableCol[]>([]);
  const [idxs, setIdxs] = useState<EditableIdx[]>([]);
  const [tblName, setTblName] = useState(isCreateMode ? 'new_table' : tableName);
  const [tblEngine, setTblEngine] = useState('InnoDB');
  const [tblComment, setTblComment] = useState('');
  const [previewSql, setPreviewSql] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);

  const readOnly = connection.readOnly;
  const dbType = connection.dbType;

  const hydrateFromDetail = (d: TableStructureDetail) => {
    setDetail(d);
    setTblName(d.tableName);
    setTblEngine(d.engine || 'InnoDB');
    setTblComment(d.comment || '');
    setCols(
      d.columns.map((c, i) => {
        const ai = (c.extra || '').toLowerCase().includes('auto_increment');
        const snap = {
          name: c.name,
          dataType: c.dataType,
          nullable: c.nullable,
          isPrimaryKey: c.isPrimaryKey,
          autoIncrement: ai,
          defaultValue: c.defaultValue,
          comment: c.comment,
        };
        return {
          uid: `c-${i}-${c.name}`,
          origName: c.name,
          deleted: false,
          ...snap,
          origSnapshot: snap,
        };
      }),
    );
    setIdxs(
      d.indexes.map((ix, i) => ({
        uid: `i-${i}-${ix.name}`,
        origName: ix.name,
        name: ix.name,
        columns: ix.columns.join(', '),
        unique: ix.unique,
        indexType: ix.indexType || 'BTREE',
        deleted: false,
      })),
    );
  };

  const load = useCallback(async () => {
    if (isCreateMode) {
      setCols([
        {
          uid: 'init-id',
          origName: null,
          name: 'id',
          dataType: dbType === 'sqlite' ? 'INTEGER' : dbType === 'postgres' ? 'bigserial' : 'bigint',
          nullable: false,
          isPrimaryKey: true,
          autoIncrement: dbType === 'mysql',
          defaultValue: '',
          comment: '主键ID',
          deleted: false,
        },
        {
          uid: 'init-name',
          origName: null,
          name: 'name',
          dataType: dbType === 'sqlite' ? 'TEXT' : 'varchar(100)',
          nullable: false,
          isPrimaryKey: false,
          autoIncrement: false,
          defaultValue: '',
          comment: '名称',
          deleted: false,
        },
      ]);
      setIdxs([]);
      return;
    }
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      const d = await api.getTableStructure(connection.id, databaseName, tableName);
      hydrateFromDetail(d);
    } catch (e) {
      pushToast({ type: 'error', title: '读取表结构失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id, databaseName, dbType, isCreateMode, tableName]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().activePage !== 'database') return;
      if (e.key === 'Escape') setPreviewSql(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const buildColDef = (c: EditableCol): string => {
    const parts = [qId(dbType, c.name.trim()), c.dataType.trim() || 'varchar(255)'];
    if (!c.nullable) parts.push('NOT NULL');
    else if (dbType === 'mysql') parts.push('NULL');

    if (c.autoIncrement && dbType === 'mysql') {
      parts.push('AUTO_INCREMENT');
    } else if (c.defaultValue.trim()) {
      parts.push(`DEFAULT ${formatDefaultExpr(dbType, c.defaultValue)}`);
    }
    if (dbType === 'mysql' && c.comment.trim()) {
      parts.push(`COMMENT ${escStr(c.comment.trim())}`);
    }
    return parts.join(' ');
  };

  const generatedStatements = useMemo<string[]>(() => {
    const qTbl =
      dbType === 'mysql'
        ? `${qId('mysql', databaseName)}.${qId('mysql', isCreateMode ? tblName.trim() : tableName)}`
        : qId(dbType, isCreateMode ? tblName.trim() : tableName);

    if (isCreateMode) {
      const liveCols = cols.filter((c) => !c.deleted && c.name.trim());
      if (!tblName.trim() || liveCols.length === 0) return [];
      const colLines = liveCols.map((c) => `  ${buildColDef(c)}`);
      const pks = liveCols.filter((c) => c.isPrimaryKey).map((c) => qId(dbType, c.name.trim()));
      if (pks.length > 0) colLines.push(`  PRIMARY KEY (${pks.join(', ')})`);
      for (const ix of idxs.filter((i) => !i.deleted && i.name.trim() && i.columns.trim())) {
        const colList = ix.columns.split(',').map((s) => qId(dbType, s.trim())).join(', ');
        if (dbType === 'mysql') {
          colLines.push(`  ${ix.unique ? 'UNIQUE ' : ''}KEY ${qId('mysql', ix.name.trim())} (${colList})`);
        }
      }
      let ddl = `CREATE TABLE ${qTbl} (\n${colLines.join(',\n')}\n)`;
      if (dbType === 'mysql') {
        ddl += ` ENGINE=${tblEngine || 'InnoDB'} DEFAULT CHARSET=utf8mb4`;
        if (tblComment.trim()) ddl += ` COMMENT=${escStr(tblComment.trim())}`;
      }
      const stmts = [`${ddl};`];
      if (dbType !== 'mysql') {
        for (const ix of idxs.filter((i) => !i.deleted && i.name.trim() && i.columns.trim())) {
          const colList = ix.columns.split(',').map((s) => qId(dbType, s.trim())).join(', ');
          stmts.push(`CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${qId(dbType, ix.name.trim())} ON ${qTbl} (${colList});`);
        }
      }
      return stmts;
    }

    if (!detail) return [];
    const stmts: string[] = [];

    // 1. Deleted columns
    for (const c of cols) {
      if (c.deleted && c.origName) {
        stmts.push(`ALTER TABLE ${qTbl} DROP COLUMN ${qId(dbType, c.origName)};`);
      }
    }

    // 2. Added & Modified columns
    let prevName: string | null = null;
    for (const c of cols) {
      if (c.deleted || !c.name.trim()) continue;
      if (!c.origName) {
        if (dbType === 'mysql') {
          const pos = prevName ? ` AFTER ${qId('mysql', prevName)}` : ' FIRST';
          stmts.push(`ALTER TABLE ${qTbl} ADD COLUMN ${buildColDef(c)}${pos};`);
        } else {
          stmts.push(`ALTER TABLE ${qTbl} ADD COLUMN ${buildColDef(c)};`);
        }
      } else if (c.origSnapshot) {
        const s = c.origSnapshot;
        const changed =
          s.name !== c.name ||
          s.dataType !== c.dataType ||
          s.nullable !== c.nullable ||
          s.autoIncrement !== c.autoIncrement ||
          s.defaultValue !== c.defaultValue ||
          s.comment !== c.comment;
        if (changed) {
          if (dbType === 'mysql') {
            stmts.push(`ALTER TABLE ${qTbl} CHANGE COLUMN ${qId('mysql', c.origName)} ${buildColDef(c)};`);
          } else if (dbType === 'postgres') {
            if (s.name !== c.name) stmts.push(`ALTER TABLE ${qTbl} RENAME COLUMN ${qId('postgres', s.name)} TO ${qId('postgres', c.name)};`);
            if (s.dataType !== c.dataType) stmts.push(`ALTER TABLE ${qTbl} ALTER COLUMN ${qId('postgres', c.name)} TYPE ${c.dataType};`);
            if (s.nullable !== c.nullable) stmts.push(`ALTER TABLE ${qTbl} ALTER COLUMN ${qId('postgres', c.name)} ${c.nullable ? 'DROP' : 'SET'} NOT NULL;`);
          } else if (s.name !== c.name) {
            stmts.push(`ALTER TABLE ${qTbl} RENAME COLUMN ${qId('sqlite', s.name)} TO ${qId('sqlite', c.name)};`);
          }
        }
      }
      prevName = c.name.trim();
    }

    // 3. Indexes
    for (const ix of idxs) {
      if (ix.deleted && ix.origName && ix.origName !== 'PRIMARY') {
        stmts.push(
          dbType === 'mysql'
            ? `ALTER TABLE ${qTbl} DROP INDEX ${qId('mysql', ix.origName)};`
            : `DROP INDEX ${qId(dbType, ix.origName)};`,
        );
      } else if (!ix.deleted && !ix.origName && ix.name.trim() && ix.columns.trim()) {
        const colList = ix.columns.split(',').map((s) => qId(dbType, s.trim())).join(', ');
        if (dbType === 'mysql') {
          const prefix = ix.indexType === 'FULLTEXT' ? 'FULLTEXT ' : ix.unique ? 'UNIQUE ' : '';
          stmts.push(`ALTER TABLE ${qTbl} ADD ${prefix}INDEX ${qId('mysql', ix.name.trim())} (${colList});`);
        } else {
          stmts.push(`CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${qId(dbType, ix.name.trim())} ON ${qTbl} (${colList});`);
        }
      }
    }

    // 4. Table options (comment/engine)
    if (dbType === 'mysql') {
      if (tblComment !== (detail.comment || '')) {
        stmts.push(`ALTER TABLE ${qTbl} COMMENT = ${escStr(tblComment)};`);
      }
      if (tblEngine && tblEngine !== (detail.engine || '')) {
        stmts.push(`ALTER TABLE ${qTbl} ENGINE = ${tblEngine};`);
      }
    }

    // 5. Rename table last if modified
    if (tblName.trim() && tblName.trim() !== tableName) {
      if (dbType === 'mysql') {
        stmts.push(`RENAME TABLE ${qTbl} TO ${qId('mysql', databaseName)}.${qId('mysql', tblName.trim())};`);
      } else {
        stmts.push(`ALTER TABLE ${qTbl} RENAME TO ${qId(dbType, tblName.trim())};`);
      }
    }

    return stmts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, idxs, tblName, tblEngine, tblComment, detail, isCreateMode, databaseName, tableName, dbType]);

  const isDirty = generatedStatements.length > 0;

  const handleSave = async () => {
    if (generatedStatements.length === 0) return;
    const hasDrop = generatedStatements.some((s) => /\bDROP\b/i.test(s));
    const ok = await confirm({
      title: isCreateMode ? `创建表「${tblName}」` : `应用表「${tableName}」结构变更`,
      message: `即将执行 ${generatedStatements.length} 条 DDL 语句：\n\n${generatedStatements.slice(0, 6).join('\n')}${generatedStatements.length > 6 ? '\n...' : ''}`,
      danger: hasDrop || connection.envTag === 'PROD',
      confirmLabel: isCreateMode ? '创建表' : '保存结构',
    });
    if (!ok) return;

    setSaving(true);
    try {
      const msg = await api.execDdlStatements(connection.id, databaseName, generatedStatements);
      pushToast({ type: 'success', title: msg });
      onSchemaChanged?.(isCreateMode ? tblName.trim() : undefined);
      if (!isCreateMode) await load();
    } catch (e) {
      pushToast({ type: 'error', title: '执行表结构变更失败', detail: String(e) });
    } finally {
      setSaving(false);
    }
  };

  const updateCol = (uid: string, patch: Partial<EditableCol>) =>
    setCols((prev) => prev.map((c) => (c.uid === uid ? { ...c, ...patch } : c)));

  return (
    <div className="flex h-full flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
      <datalist id={`sql-types-${dbType}`}>
        {COMMON_TYPES[dbType].map((t) => <option key={t} value={t} />)}
      </datalist>

      {/* Top Tabs & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md p-0.5" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            {(
              [
                ['columns', `字段 (${cols.filter((c) => !c.deleted).length})`],
                ['indexes', `索引 (${idxs.filter((i) => !i.deleted).length})`],
                ['fks', `外键 (${detail?.foreignKeys.length ?? 0})`],
                ['options', '表选项'],
                ['ddl', 'DDL'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className="rounded px-2.5 py-1 text-[11.5px] cursor-pointer"
                style={{
                  background: tab === id ? 'var(--accent)' : 'transparent',
                  color: tab === id ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {isCreateMode && (
            <input
              value={tblName}
              onChange={(e) => setTblName(e.target.value)}
              placeholder="输入新表名..."
              className="input-field w-44 px-2.5 py-1 font-mono text-[12px]"
            />
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isDirty && (
            <>
              <button onClick={() => setPreviewSql(generatedStatements)} className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer">
                <Eye size={12} /> 预览 SQL ({generatedStatements.length})
              </button>
              <button disabled={saving || readOnly} onClick={() => void handleSave()} className="btn-accent flex items-center gap-1 px-3 py-1 text-[11.5px] font-medium cursor-pointer">
                <Check size={12} /> {saving ? '执行中...' : isCreateMode ? '创建表' : '保存变更'}
              </button>
              {!isCreateMode && (
                <button onClick={() => detail && hydrateFromDetail(detail)} className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer">
                  <RotateCcw size={12} /> 放弃
                </button>
              )}
            </>
          )}
          {!isCreateMode && onOpenData && (
            <button onClick={onOpenData} className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer">
              <Table2 size={12} /> 浏览数据
            </button>
          )}
          {!isCreateMode && (
            <button onClick={() => void load()} className="btn-ghost p-1.5 cursor-pointer" title="刷新结构">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto p-3">
        {tab === 'columns' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                {readOnly ? '只读连接不可修改表结构' : '可直接修改字段名、类型、NULL、默认值与注释，点击右上角「保存变更」生效'}
              </span>
              {!readOnly && (
                <button
                  onClick={() =>
                    setCols((prev) => [
                      ...prev,
                      {
                        uid: `new-${Date.now()}`,
                        origName: null,
                        name: `col_${prev.length + 1}`,
                        dataType: dbType === 'sqlite' ? 'TEXT' : 'varchar(255)',
                        nullable: true,
                        isPrimaryKey: false,
                        autoIncrement: false,
                        defaultValue: '',
                        comment: '',
                        deleted: false,
                      },
                    ])
                  }
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  <Plus size={12} /> 添加字段
                </button>
              )}
            </div>

            <table className="data-table">
              <thead>
                <tr>
                  <th>字段名</th>
                  <th>数据类型</th>
                  <th className="text-center">NULL</th>
                  <th className="text-center">主键</th>
                  {dbType === 'mysql' && <th className="text-center">自增</th>}
                  <th>默认值</th>
                  {(dbType === 'mysql' || dbType === 'postgres' || dbType === 'clickhouse') && <th>注释</th>}
                  {!readOnly && <th className="w-12 text-center">删</th>}
                </tr>
              </thead>
              <tbody>
                {cols.map((c) => {
                  const isNew = !c.origName;
                  return (
                    <tr
                      key={c.uid}
                      style={{
                        background: c.deleted ? 'rgba(239,68,68,0.12)' : isNew ? 'rgba(16,185,129,0.08)' : undefined,
                        opacity: c.deleted ? 0.55 : 1,
                      }}
                    >
                      <td>
                        <input
                          disabled={readOnly || c.deleted}
                          value={c.name}
                          onChange={(e) => updateCol(c.uid, { name: e.target.value })}
                          className="input-field w-40 px-2 py-1 font-mono text-[12px]"
                        />
                      </td>
                      <td>
                        <input
                          disabled={readOnly || c.deleted}
                          list={`sql-types-${dbType}`}
                          value={c.dataType}
                          onChange={(e) => updateCol(c.uid, { dataType: e.target.value })}
                          className="input-field w-36 px-2 py-1 font-mono text-[12px]"
                        />
                      </td>
                      <td className="text-center">
                        <input
                          disabled={readOnly || c.deleted}
                          type="checkbox"
                          checked={c.nullable}
                          onChange={(e) => updateCol(c.uid, { nullable: e.target.checked })}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                      </td>
                      <td className="text-center">
                        <button
                          disabled={readOnly || c.deleted || !isCreateMode}
                          onClick={() => updateCol(c.uid, { isPrimaryKey: !c.isPrimaryKey, nullable: false })}
                          className="cursor-pointer disabled:cursor-default"
                          title={isCreateMode ? '切换主键' : '主键状态'}
                        >
                          <KeyRound size={14} className={c.isPrimaryKey ? 'text-amber-400' : 'opacity-20'} />
                        </button>
                      </td>
                      {dbType === 'mysql' && (
                        <td className="text-center">
                          <input
                            disabled={readOnly || c.deleted}
                            type="checkbox"
                            checked={c.autoIncrement}
                            onChange={(e) => updateCol(c.uid, { autoIncrement: e.target.checked })}
                            className="h-4 w-4 accent-[var(--accent)]"
                          />
                        </td>
                      )}
                      <td>
                        <input
                          disabled={readOnly || c.deleted}
                          value={c.defaultValue}
                          onChange={(e) => updateCol(c.uid, { defaultValue: e.target.value })}
                          placeholder="无"
                          className="input-field w-32 px-2 py-1 font-mono text-[12px]"
                        />
                      </td>
                      {(dbType === 'mysql' || dbType === 'postgres' || dbType === 'clickhouse') && (
                        <td>
                          <input
                            disabled={readOnly || c.deleted || dbType !== 'mysql'}
                            value={c.comment}
                            onChange={(e) => updateCol(c.uid, { comment: e.target.value })}
                            placeholder={dbType === 'mysql' ? '字段说明' : '（当前驱动只读展示）'}
                            title={c.comment}
                            className="input-field w-44 px-2 py-1 text-[12px]"
                          />
                        </td>
                      )}
                      {!readOnly && (
                        <td className="text-center">
                          <button
                            onClick={() =>
                              c.origName
                                ? updateCol(c.uid, { deleted: !c.deleted })
                                : setCols((prev) => prev.filter((x) => x.uid !== c.uid))
                            }
                            className="p-1 text-red-400 hover:bg-red-500/15 rounded cursor-pointer"
                            title={c.deleted ? '撤销删除' : '删除字段'}
                          >
                            {c.deleted ? <RotateCcw size={13} /> : <Trash2 size={13} />}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'indexes' && (
          <div className="space-y-2">
            {!readOnly && (
              <div className="flex justify-end">
                <button
                  onClick={() =>
                    setIdxs((prev) => [
                      ...prev,
                      {
                        uid: `new-idx-${Date.now()}`,
                        origName: null,
                        name: `idx_${tblName}_${prev.length + 1}`,
                        columns: cols[0]?.name ?? '',
                        unique: false,
                        indexType: 'BTREE',
                        deleted: false,
                      },
                    ])
                  }
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  <Plus size={12} /> 添加索引
                </button>
              </div>
            )}
            <table className="data-table">
              <thead>
                <tr><th>索引名</th><th>包含字段（逗号分隔）</th><th>唯一</th><th>类型</th>{!readOnly && <th className="w-12 text-center">删</th>}</tr>
              </thead>
              <tbody>
                {idxs.map((ix) => {
                  const locked = !!ix.origName;
                  return (
                    <tr key={ix.uid} style={{ opacity: ix.deleted ? 0.5 : 1, background: ix.deleted ? 'rgba(239,68,68,0.12)' : !ix.origName ? 'rgba(16,185,129,0.08)' : undefined }}>
                      <td>
                        <input disabled={locked || readOnly} value={ix.name} onChange={(e) => setIdxs((prev) => prev.map((x) => (x.uid === ix.uid ? { ...x, name: e.target.value } : x)))} className="input-field w-44 px-2 py-1 font-mono text-[12px]" />
                      </td>
                      <td>
                        <input disabled={locked || readOnly} value={ix.columns} onChange={(e) => setIdxs((prev) => prev.map((x) => (x.uid === ix.uid ? { ...x, columns: e.target.value } : x)))} className="input-field w-64 px-2 py-1 font-mono text-[12px]" />
                      </td>
                      <td>
                        <input disabled={locked || readOnly} type="checkbox" checked={ix.unique} onChange={(e) => setIdxs((prev) => prev.map((x) => (x.uid === ix.uid ? { ...x, unique: e.target.checked } : x)))} className="h-4 w-4 accent-[var(--accent)]" />
                      </td>
                      <td>
                        <select disabled={locked || readOnly} value={ix.indexType} onChange={(e) => setIdxs((prev) => prev.map((x) => (x.uid === ix.uid ? { ...x, indexType: e.target.value } : x)))} className="input-field px-2 py-1 font-mono text-[11.5px]">
                          <option value="BTREE">BTREE</option>
                          <option value="HASH">HASH</option>
                          {dbType === 'mysql' && <option value="FULLTEXT">FULLTEXT</option>}
                        </select>
                      </td>
                      {!readOnly && (
                        <td className="text-center">
                          {ix.origName !== 'PRIMARY' && (
                            <button
                              onClick={() =>
                                ix.origName
                                  ? setIdxs((prev) => prev.map((x) => (x.uid === ix.uid ? { ...x, deleted: !x.deleted } : x)))
                                  : setIdxs((prev) => prev.filter((x) => x.uid !== ix.uid))
                              }
                              className="p-1 text-red-400 rounded hover:bg-red-500/15 cursor-pointer"
                            >
                              {ix.deleted ? <RotateCcw size={13} /> : <Trash2 size={13} />}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'fks' && (
          <table className="data-table">
            <thead>
              <tr><th>约束名</th><th>本表字段</th><th>引用表</th><th>引用字段</th></tr>
            </thead>
            <tbody>
              {(detail?.foreignKeys ?? []).map((fk) => (
                <tr key={fk.name + fk.column}>
                  <td className="font-mono flex items-center gap-1.5"><Link2 size={12} className="opacity-60" />{fk.name}</td>
                  <td className="font-mono">{fk.column}</td>
                  <td className="font-mono text-emerald-400">{fk.refTable}</td>
                  <td className="font-mono">{fk.refColumn}</td>
                </tr>
              ))}
              {(detail?.foreignKeys ?? []).length === 0 && (
                <tr><td colSpan={4} className="text-center opacity-55 py-8">无外键约束</td></tr>
              )}
            </tbody>
          </table>
        )}

        {tab === 'options' && (
          <div className="max-w-lg space-y-4 p-2 text-[12.5px]">
            <label className="block">
              <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>表名（修改并保存即执行 RENAME）</span>
              <input disabled={readOnly} value={tblName} onChange={(e) => setTblName(e.target.value)} className="input-field w-full px-3 py-1.5 font-mono" />
            </label>
            {dbType === 'mysql' && (
              <>
                <label className="block">
                  <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>存储引擎</span>
                  <select disabled={readOnly} value={tblEngine} onChange={(e) => setTblEngine(e.target.value)} className="input-field w-full px-3 py-1.5 font-mono">
                    <option value="InnoDB">InnoDB</option>
                    <option value="MyISAM">MyISAM</option>
                    <option value="MEMORY">MEMORY</option>
                  </select>
                </label>
                <label className="block">
                  <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>表注释</span>
                  <input disabled={readOnly} value={tblComment} onChange={(e) => setTblComment(e.target.value)} className="input-field w-full px-3 py-1.5" placeholder="例如：系统参数配置表" />
                </label>
              </>
            )}
          </div>
        )}

        {tab === 'ddl' && (
          <div className="flex flex-col h-full gap-3">
            {isDirty && (
              <div>
                <div className="text-[12px] font-semibold mb-1.5" style={{ color: 'var(--accent)' }}>待执行的变更 SQL</div>
                <pre className="rounded-lg p-3 font-mono text-[12px] selectable whitespace-pre-wrap" style={{ background: 'var(--bg-editor)', border: '1px solid var(--accent)' }}>
                  {generatedStatements.join('\n')}
                </pre>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>当前数据库 DDL</span>
              <div className="flex gap-2">
                <button
                  onClick={async () => {
                    await copyToClipboard(detail?.ddl || generatedStatements.join('\n'));
                    pushToast({ type: 'success', title: 'DDL 已复制' });
                  }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  <Copy size={12} /> 复制
                </button>
                <button
                  onClick={() => onOpenSql(detail?.ddl || generatedStatements.join('\n'))}
                  className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  <FileCode2 size={12} /> 在查询中打开
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable whitespace-pre-wrap" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              {detail?.ddl || generatedStatements.join('\n') || '-- 暂无 DDL'}
            </pre>
          </div>
        )}
      </div>

      {/* Preview SQL Modal */}
      {previewSql && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setPreviewSql(null)}>
          <div className="w-full max-w-2xl p-4 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-[14px] font-semibold">DDL 变更 SQL 预览</h3>
              <button onClick={() => setPreviewSql(null)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <pre className="max-h-96 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable whitespace-pre-wrap" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              {previewSql.join('\n')}
            </pre>
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={async () => { await copyToClipboard(previewSql.join('\n')); pushToast({ type: 'success', title: '已复制 DDL' }); }} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">复制</button>
              <button onClick={() => { setPreviewSql(null); void handleSave(); }} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">确认执行</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
