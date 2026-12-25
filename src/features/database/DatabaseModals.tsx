import React, { useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { CheckCircle2, FolderOpen, Loader2, PlugZap, X, XCircle } from 'lucide-react';
import { api } from '@/lib/ipc';
import type { DbConnection, DbType, EnvTag, ServerProfile } from '@/lib/types';

interface ConnectionModalProps {
  initial: Partial<DbConnection> & { password?: string };
  servers: ServerProfile[];
  onClose: () => void;
  onSave: (conn: Partial<DbConnection> & { password?: string }) => Promise<void>;
}

export const ConnectionModal: React.FC<ConnectionModalProps> = ({
  initial,
  servers,
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState(initial);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const handleBrowse = async () => {
    const file = await openFileDialog({
      filters: [{ name: 'SQLite 数据库', extensions: ['db', 'sqlite', 'sqlite3'] }],
    });
    if (typeof file === 'string') {
      setForm((prev) => ({
        ...prev,
        databaseName: file,
        name: prev.name || file.split(/[\\/]/).pop() || 'SQLite',
      }));
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const defaultPort =
        form.dbType === 'postgres' ? 5432 :
        form.dbType === 'sqlserver' ? 1433 :
        form.dbType === 'clickhouse' ? 8123 :
        form.dbType === 'redis' ? 6379 :
        form.dbType === 'mqtt' ? 1883 :
        form.dbType === 'mongodb' ? 27017 :
        form.dbType === 'kafka' ? 9092 : 3306;
      const msg = await api.testDbConnectionRaw({
        id: form.id,
        groupName: form.groupName || '默认分组',
        name: form.name || 'test',
        envTag: form.envTag || 'DEV',
        dbType: form.dbType || 'mysql',
        host: form.host || '127.0.0.1',
        port: Number(form.port) || defaultPort,
        databaseName: form.databaseName || '',
        username: form.username || '',
        password: form.password || '',
        sslMode: form.sslMode || 'preferred',
        readOnly: !!form.readOnly,
        defaultLimit: Number(form.defaultLimit) || 1000,
        sshServerId: form.sshServerId || '',
      });
      setTestResult({ ok: true, msg });
    } catch (e) {
      setTestResult({ ok: false, msg: String(e) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg p-5 shadow-2xl"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[15px] font-semibold">
            {form.id ? '编辑数据库连接' : '新建数据库连接'}
          </h3>
          <button onClick={onClose} className="opacity-60 hover:opacity-100 cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-[12.5px]">
          <label className="col-span-2">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>连接名称</span>
            <input
              value={form.name ?? ''}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field w-full px-3 py-1.5"
              placeholder="例如：本地 MySQL"
            />
          </label>

          <label>
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>连接类型</span>
            <select
              value={form.dbType ?? 'mysql'}
              onChange={(e) => {
                const t = e.target.value as DbType;
                const defaultPort =
                  t === 'mysql' ? 3306 :
                  t === 'postgres' ? 5432 :
                  t === 'sqlserver' ? 1433 :
                  t === 'clickhouse' ? 8123 :
                  t === 'redis' ? 6379 :
                  t === 'mqtt' ? 1883 :
                  t === 'mongodb' ? 27017 :
                  t === 'kafka' ? 9092 : 0;
                const defaultUser =
                  t === 'mysql' ? 'root' :
                  t === 'postgres' ? 'postgres' :
                  t === 'sqlserver' ? 'sa' :
                  t === 'clickhouse' ? 'default' : '';
                const defaultSsl =
                  t === 'mqtt' || t === 'redis' || t === 'mongodb' || t === 'kafka' || t === 'clickhouse'
                    ? 'disable'
                    : 'preferred';
                setForm({
                  ...form,
                  dbType: t,
                  port: defaultPort,
                  username: defaultUser,
                  databaseName: t === 'redis' ? '0' : '',
                  sslMode: defaultSsl,
                });
              }}
              className="input-field w-full px-3 py-1.5"
            >
              <option value="mysql">MySQL / MariaDB</option>
              <option value="postgres">PostgreSQL</option>
              <option value="sqlserver">SQL Server (MSSQL)</option>
              <option value="sqlite">SQLite (本地文件)</option>
              <option value="clickhouse">ClickHouse (HTTP)</option>
              <option value="mongodb">MongoDB (文档数据库)</option>
              <option value="redis">Redis (键值缓存 · 支持 TLS)</option>
              <option value="kafka">Kafka (消息队列 · 纯 Rust)</option>
              <option value="mqtt">MQTT Broker (物联网消息)</option>
            </select>
          </label>

          <label>
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>环境标签</span>
            <select
              value={form.envTag ?? 'DEV'}
              onChange={(e) => setForm({ ...form, envTag: e.target.value as EnvTag })}
              className="input-field w-full px-3 py-1.5"
            >
              <option value="DEV">DEV 开发</option>
              <option value="TEST">TEST 测试</option>
              <option value="PROD">PROD 生产（强确认）</option>
            </select>
          </label>

          {form.dbType === 'sqlite' ? (
            <label className="col-span-2">
              <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>SQLite 文件路径</span>
              <div className="flex gap-2">
                <input
                  value={form.databaseName ?? ''}
                  onChange={(e) => setForm({ ...form, databaseName: e.target.value })}
                  className="input-field flex-1 px-3 py-1.5 font-mono text-[12px]"
                  placeholder="C:\data\app.db"
                />
                <button onClick={() => void handleBrowse()} className="btn-ghost px-3 flex items-center gap-1 cursor-pointer">
                  <FolderOpen size={13} /> 浏览
                </button>
              </div>
            </label>
          ) : (
            <>
              <label>
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  {form.dbType === 'kafka'
                    ? 'Broker 地址（多个用逗号分隔）'
                    : form.dbType === 'mongodb'
                      ? '主机（或完整 mongodb:// URI）'
                      : '主机'}
                </span>
                <input
                  value={form.host ?? '127.0.0.1'}
                  onChange={(e) => setForm({ ...form, host: e.target.value })}
                  className="input-field w-full px-3 py-1.5 font-mono"
                  placeholder={
                    form.dbType === 'kafka'
                      ? '127.0.0.1:9092,127.0.0.2:9092'
                      : form.dbType === 'mongodb'
                        ? '127.0.0.1 或 mongodb+srv://...'
                        : '127.0.0.1'
                  }
                />
              </label>
              <label>
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>端口</span>
                <input
                  type="number"
                  value={form.port ?? 3306}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                  className="input-field w-full px-3 py-1.5 font-mono"
                />
              </label>
              <label>
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>用户名</span>
                <input
                  value={form.username ?? ''}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  className="input-field w-full px-3 py-1.5 font-mono"
                />
              </label>
              <label>
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>密码（存系统凭据管理器）</span>
                <input
                  type="password"
                  value={form.password ?? ''}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="input-field w-full px-3 py-1.5"
                  placeholder={form.hasPassword ? '已保存，留空保持不变' : '输入密码'}
                />
              </label>
              <label className="col-span-2">
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  {form.dbType === 'redis'
                    ? '默认 DB 编号（0~15）'
                    : form.dbType === 'mqtt'
                      ? 'Client ID（可留空自动生成）'
                      : form.dbType === 'kafka'
                        ? '备注 / 默认 Topic（可留空，连接后浏览全部 Topic）'
                        : '默认数据库（可留空，连接后在左侧树中展开查看全部数据库）'}
                </span>
                <input
                  value={form.databaseName ?? ''}
                  onChange={(e) => setForm({ ...form, databaseName: e.target.value })}
                  className="input-field w-full px-3 py-1.5 font-mono"
                  placeholder={
                    form.dbType === 'redis'
                      ? '0'
                      : form.dbType === 'mqtt'
                        ? '留空自动生成 winops-xxxx'
                        : form.dbType === 'kafka'
                          ? '可留空'
                          : '留空 = 显示实例下所有库（同 Navicat）'
                  }
                />
              </label>
              {(form.dbType === 'clickhouse' ||
                form.dbType === 'mqtt' ||
                form.dbType === 'redis' ||
                form.dbType === 'mongodb' ||
                form.dbType === 'kafka' ||
                form.dbType === 'sqlserver') && (
                <label className="col-span-2">
                  <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                    {form.dbType === 'clickhouse'
                      ? '协议（HTTP / HTTPS）'
                      : '传输加密（TLS / SSL）'}
                  </span>
                  <select
                    value={form.sslMode ?? (form.dbType === 'sqlserver' ? 'preferred' : 'disable')}
                    onChange={(e) => setForm({ ...form, sslMode: e.target.value })}
                    className="input-field w-full px-3 py-1.5"
                  >
                    {form.dbType === 'clickhouse' ? (
                      <>
                        <option value="disable">HTTP（默认端口 8123）</option>
                        <option value="require">HTTPS / TLS（默认端口 8443）</option>
                      </>
                    ) : form.dbType === 'mqtt' ? (
                      <>
                        <option value="disable">明文 TCP（默认端口 1883）</option>
                        <option value="require">TLS 加密（默认端口 8883）</option>
                      </>
                    ) : form.dbType === 'sqlserver' ? (
                      <>
                        <option value="preferred">加密并信任自签名证书（推荐，兼容本地/Docker）</option>
                        <option value="require">严格 TLS 校验证书</option>
                        <option value="disable">禁用加密（NotSupported）</option>
                      </>
                    ) : (
                      <>
                        <option value="disable">明文 TCP（不启用 TLS）</option>
                        <option value="require">TLS 加密（严格校验证书）</option>
                        <option value="insecure">TLS 加密（跳过证书校验，自签名适用）</option>
                      </>
                    )}
                  </select>
                </label>
              )}
              {servers.length > 0 && (
                <label className="col-span-2">
                  <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>SSH 隧道转发（选择后自动经堡垒机本地端口转发）</span>
                  <select
                    value={form.sshServerId ?? ''}
                    onChange={(e) => setForm({ ...form, sshServerId: e.target.value })}
                    className="input-field w-full px-3 py-1.5"
                  >
                    <option value="">直连</option>
                    {servers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} ({s.host}:{s.port})</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}

          <label className="flex items-center gap-2 col-span-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={!!form.readOnly}
              onChange={(e) => setForm({ ...form, readOnly: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>开启只读保护（后端硬性阻止写入与 DDL 语句）</span>
          </label>
        </div>

        {testResult && (
          <div
            className="mt-3 flex items-start gap-2 rounded-md p-2.5 text-[12px] selectable"
            style={{
              background: testResult.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
              border: `1px solid ${testResult.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
              color: testResult.ok ? '#34d399' : '#f87171',
            }}
          >
            {testResult.ok ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <XCircle size={15} className="shrink-0 mt-0.5" />}
            <span className="break-all">{testResult.msg}</span>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          <button
            disabled={testing}
            onClick={() => void handleTest()}
            className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer"
          >
            {testing ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />}
            测试连接
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-ghost px-3.5 py-1.5 text-[12.5px] cursor-pointer">
              取消
            </button>
            <button
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSave(form);
                } finally {
                  setSaving(false);
                }
              }}
              className="btn-accent px-4 py-1.5 text-[12.5px] font-medium cursor-pointer"
            >
              {saving ? '保存中...' : '保存并连接'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const CreateDbModal: React.FC<{
  dbType: DbType;
  onClose: () => void;
  onSubmit: (name: string, charset: string, collation: string) => Promise<void>;
}> = ({ dbType, onClose, onSubmit }) => {
  const [name, setName] = useState('');
  const [charset, setCharset] = useState('utf8mb4');
  const [collation, setCollation] = useState('utf8mb4_unicode_ci');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.6)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm p-5 shadow-2xl"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-[15px] font-semibold mb-3">新建数据库</h3>
        <div className="space-y-3 text-[12.5px]">
          <label className="block">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>数据库名</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="input-field w-full px-3 py-1.5 font-mono" placeholder="例如：my_app" />
          </label>
          {dbType === 'mysql' && (
            <>
              <label className="block">
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>字符集</span>
                <select value={charset} onChange={(e) => setCharset(e.target.value)} className="input-field w-full px-3 py-1.5 font-mono">
                  <option value="utf8mb4">utf8mb4</option>
                  <option value="utf8">utf8</option>
                  <option value="latin1">latin1</option>
                </select>
              </label>
              <label className="block">
                <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>排序规则</span>
                <select value={collation} onChange={(e) => setCollation(e.target.value)} className="input-field w-full px-3 py-1.5 font-mono">
                  <option value="utf8mb4_unicode_ci">utf8mb4_unicode_ci</option>
                  <option value="utf8mb4_general_ci">utf8mb4_general_ci</option>
                  <option value="utf8mb4_0900_ai_ci">utf8mb4_0900_ai_ci</option>
                </select>
              </label>
            </>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">取消</button>
          <button
            disabled={!name.trim()}
            onClick={() => void onSubmit(name.trim(), charset, collation)}
            className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer"
          >
            创建
          </button>
        </div>
      </div>
    </div>
  );
};
