import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  FolderOpen,
  HardDrive,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { AreaChart } from '@/components/AreaChart';
import { EmptyState, SectionHeader } from '@/components/Common';
import { api, isTauriEnv } from '@/lib/ipc';
import { formatBytes, formatPercent, formatSpeed, formatUptime } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { PortInfo, ProcessInfo, ServiceInfo, SystemSnapshot } from '@/lib/types';

export const SystemMonitorPage: React.FC<{
  snapshot: SystemSnapshot | null;
  cpuHistory: number[];
  memHistory: number[];
  rxHistory: number[];
  txHistory: number[];
  onRefresh: () => void;
}> = ({ snapshot, cpuHistory, memHistory, rxHistory, txHistory, onRefresh }) => {
  const openOpsTab = useAppStore((s) => s.openOpsTab);
  if (!snapshot) {
    return (
      <div className="h-full p-6">
        <SectionHeader title="系统监控" subtitle="CPU、内存、磁盘、网络实时趋势" />
        <div className="surface-card">
          <EmptyState
            icon={<Activity size={22} />}
            title={isTauriEnv() ? '正在采集本机指标...' : '需要桌面客户端运行'}
            description={
              isTauriEnv()
                ? '稍候将自动刷新 CPU、内存、磁盘与网络实时曲线。'
                : '当前处于浏览器预览模式；打包为 WinOpsToolbox.exe 后可直接读取 Windows 本机真实硬件与系统指标。'
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-6">
      <SectionHeader
        title="系统监控"
        subtitle={`${snapshot.cpuBrand} · ${snapshot.cpuCoreCount} 核心 · 已运行 ${formatUptime(snapshot.uptimeSeconds)}`}
        actions={
          <button onClick={onRefresh} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer">
            <RefreshCw size={13} /> 立即采样
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 mb-5">
        <div className="surface-card">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[13.5px] font-semibold flex items-center gap-2">
              <Cpu size={15} style={{ color: 'var(--accent)' }} /> CPU 使用率
            </span>
            <span className="font-mono text-[18px] font-bold" style={{ color: 'var(--accent)' }}>
              {formatPercent(snapshot.cpuUsage)}
            </span>
          </div>
          <AreaChart height={160} max={100} series={[{ label: 'CPU', data: cpuHistory }]} />
          <div className="mt-4 grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-1.5">
            {snapshot.cpuCores.slice(0, 24).map((c) => (
              <div
                key={c.index}
                className="rounded px-2 py-1 text-center"
                style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
              >
                <div className="text-[9.5px] opacity-60">C{c.index}</div>
                <div className="text-[11px] font-mono font-semibold">{c.usage.toFixed(0)}%</div>
                <div className="mt-0.5 h-1 rounded-full overflow-hidden" style={{ background: 'var(--bg-elevated)' }}>
                  <div className="h-full" style={{ width: `${Math.min(100, c.usage)}%`, background: 'var(--accent)' }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="surface-card">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[13.5px] font-semibold">内存使用率</span>
              <span className="font-mono text-[13px]">
                <strong className="text-emerald-400">{formatBytes(snapshot.memUsedBytes)}</strong> /{' '}
                {formatBytes(snapshot.memTotalBytes)} ({formatPercent(snapshot.memUsagePercent)})
              </span>
            </div>
            <AreaChart
              height={110}
              max={100}
              series={[{ label: '内存', data: memHistory, color: '#10b981' }]}
            />
          </div>

          <div className="surface-card">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[13.5px] font-semibold">网络速率</span>
              <span className="font-mono text-[12px]">
                <span className="text-emerald-400 mr-3">↓ {formatSpeed(snapshot.totalRxPerSec)}</span>
                <span style={{ color: 'var(--accent)' }}>↑ {formatSpeed(snapshot.totalTxPerSec)}</span>
              </span>
            </div>
            <AreaChart
              height={110}
              unit=" KB/s"
              series={[
                { label: '下行', data: rxHistory, color: '#10b981' },
                { label: '上行', data: txHistory, color: 'var(--accent)' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Disks */}
      <div className="surface-card mb-5">
        <h2 className="text-[13.5px] font-semibold mb-3 flex items-center gap-2">
          <HardDrive size={15} className="text-sky-400" /> 磁盘卷
        </h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {snapshot.disks.map((d) => (
            <div
              key={d.mountPoint + d.name}
              onClick={() => openOpsTab('disk', d.mountPoint)}
              className="rounded-[var(--radius-sm)] p-3 cursor-pointer transition hover:border-[var(--accent)]"
              style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
              title={`点击分析 ${d.mountPoint} 磁盘空间占用`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono text-[13px] font-semibold">{d.mountPoint}</span>
                <span className="text-[11px] opacity-60">{d.fileSystem} · 分析 →</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden mb-1.5" style={{ background: 'var(--bg-elevated)' }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.min(100, d.usagePercent)}%`,
                    background: d.usagePercent > 88 ? '#ef4444' : 'var(--accent)',
                  }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                <span>已用 {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)}</span>
                <span>剩 {formatBytes(d.freeBytes)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Network Interfaces */}
      <div className="surface-card">
        <h2 className="text-[13.5px] font-semibold mb-3 flex items-center gap-2">
          <Network size={15} className="text-amber-400" /> 网络接口
        </h2>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>接口名</th>
                <th>下行速率</th>
                <th>上行速率</th>
                <th>累计接收</th>
                <th>累计发送</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.networks.map((n) => (
                <tr key={n.name}>
                  <td className="font-medium">{n.name}</td>
                  <td className="font-mono text-emerald-400">{formatSpeed(n.rxPerSec)}</td>
                  <td className="font-mono" style={{ color: 'var(--accent)' }}>{formatSpeed(n.txPerSec)}</td>
                  <td className="font-mono">{formatBytes(n.rxBytes)}</td>
                  <td className="font-mono">{formatBytes(n.txBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const ProcessesPage: React.FC = () => {
  const { pushToast, confirm, focusPid, clearFocusPid } = useAppStore();
  const [items, setItems] = useState<ProcessInfo[]>([]);
  const [query, setQuery] = useState('');
  const [sortState, setSortState] = useState<{ key: 'mem' | 'cpu' | 'pid' | 'name'; asc: boolean }>({ key: 'mem', asc: false });
  const [loading, setLoading] = useState(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState(0);

  const load = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      setItems(await api.listProcesses());
    } catch (e) {
      pushToast({ type: 'error', title: '获取进程列表失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefreshSec || !isTauriEnv()) return;
    const t = setInterval(() => {
      if (useAppStore.getState().activePage === 'system-processes') void load();
    }, autoRefreshSec * 1000);
    return () => clearInterval(t);
  }, [autoRefreshSec, load]);

  useEffect(() => {
    if (focusPid !== null) {
      setQuery(String(focusPid));
      clearFocusPid();
    }
  }, [focusPid, clearFocusPid]);

  const toggleSort = (key: 'mem' | 'cpu' | 'pid' | 'name') =>
    setSortState((prev) =>
      prev.key === key ? { key, asc: !prev.asc } : { key, asc: key === 'pid' || key === 'name' },
    );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            String(p.pid).includes(q) ||
            p.exePath.toLowerCase().includes(q),
        )
      : items;
    return [...list]
      .sort((a, b) => {
        let cmp = 0;
        if (sortState.key === 'cpu') cmp = a.cpuUsage - b.cpuUsage;
        else if (sortState.key === 'mem') cmp = a.memoryBytes - b.memoryBytes;
        else if (sortState.key === 'pid') cmp = a.pid - b.pid;
        else cmp = a.name.localeCompare(b.name);
        return sortState.asc ? cmp : -cmp;
      })
      .slice(0, 300);
  }, [items, query, sortState]);

  const handleKill = async (p: ProcessInfo) => {
    const ok = await confirm({
      title: `结束进程「${p.name}」`,
      message: `PID: ${p.pid}\n内存占用: ${formatBytes(p.memoryBytes)}\n路径: ${p.exePath || '未知'}\n\n强制结束可能导致未保存数据丢失。`,
      danger: true,
      confirmLabel: '结束进程',
    });
    if (!ok) return;
    try {
      await api.killProcess(p.pid);
      pushToast({ type: 'success', title: `已结束进程 ${p.name} (${p.pid})` });
      void load();
    } catch (e) {
      pushToast({ type: 'error', title: '结束进程失败（可能需要管理员权限）', detail: String(e) });
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden p-6">
      <SectionHeader
        title="进程管理"
        subtitle={`共 ${items.length} 个活动进程（${query.trim() ? `匹配 ${filtered.length} 项，` : ''}最多显示 300 项）`}
        actions={
          <>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                placeholder="筛选进程名 / PID / 路径"
                className="input-field w-48 pl-8 pr-7 py-1.5 text-[12px]"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
                  title="清空"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <select
              value={sortState.key}
              onChange={(e) => {
                const key = e.target.value as 'mem' | 'cpu' | 'pid' | 'name';
                setSortState({ key, asc: key === 'pid' || key === 'name' });
              }}
              className="input-field px-2.5 py-1.5 text-[12px]"
            >
              <option value="mem">按内存排序</option>
              <option value="cpu">按 CPU 排序</option>
              <option value="pid">按 PID 排序</option>
              <option value="name">按名称排序</option>
            </select>
            <select
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="input-field px-2 py-1.5 text-[12px]"
              title="自动刷新频率"
            >
              <option value={0}>手动刷新</option>
              <option value={3}>每 3s</option>
              <option value={5}>每 5s</option>
            </select>
            <button onClick={() => void load()} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] whitespace-nowrap cursor-pointer">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> 刷新
            </button>
          </>
        }
      />

      <div className="surface-card flex flex-1 min-h-0 flex-col overflow-hidden p-0">
        {!isTauriEnv() ? (
          <EmptyState icon={<Cpu size={22} />} title="预览模式" description="打包为 WinOpsToolbox.exe 后可查看和结束本机进程。" />
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th onClick={() => toggleSort('pid')} className="cursor-pointer hover:text-[var(--accent)]">PID {sortState.key === 'pid' ? (sortState.asc ? '↑' : '↓') : ''}</th>
                  <th onClick={() => toggleSort('name')} className="cursor-pointer hover:text-[var(--accent)]">进程名 {sortState.key === 'name' ? (sortState.asc ? '↑' : '↓') : ''}</th>
                  <th onClick={() => toggleSort('cpu')} className="cursor-pointer hover:text-[var(--accent)]">CPU {sortState.key === 'cpu' ? (sortState.asc ? '↑' : '↓') : ''}</th>
                  <th onClick={() => toggleSort('mem')} className="cursor-pointer hover:text-[var(--accent)]">内存 {sortState.key === 'mem' ? (sortState.asc ? '↑' : '↓') : ''}</th>
                  <th>可执行文件路径</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.pid}>
                    <td className="font-mono opacity-75">{p.pid}</td>
                    <td className="font-medium">{p.name}</td>
                    <td className="font-mono">{p.cpuUsage.toFixed(1)}%</td>
                    <td className="font-mono">{formatBytes(p.memoryBytes)}</td>
                    <td className="font-mono text-[11px] max-w-[340px] truncate opacity-75" title={p.exePath}>
                      {p.exePath || '-'}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1">
                        {p.exePath && (
                          <button
                            onClick={() => api.openPathInExplorer(p.exePath).catch(() => {})}
                            className="btn-ghost p-1 cursor-pointer"
                            title="打开所在目录"
                          >
                            <FolderOpen size={13} />
                          </button>
                        )}
                        <button
                          onClick={() => void handleKill(p)}
                          className="rounded p-1 text-red-400 hover:bg-red-500/15 cursor-pointer"
                          title="结束进程"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      未匹配到符合条件的进程
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

function formatServiceStatus(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes('running')) return '运行中';
  if (s.includes('stopped')) return '已停止';
  if (s.includes('paused')) return '已暂停';
  if (s.includes('startpending')) return '启动中';
  if (s.includes('stoppending')) return '停止中';
  return raw;
}

function formatStartType(raw: string): string {
  const s = raw.toLowerCase();
  if (s === 'automatic' || s === 'auto') return '自动';
  if (s === 'manual') return '手动';
  if (s === 'disabled') return '禁用';
  if (s === 'boot') return '引导';
  if (s === 'system') return '系统';
  return raw;
}

export const ServicesPage: React.FC = () => {
  const { pushToast, confirm } = useAppStore();
  const [services, setServices] = useState<ServiceInfo[]>([]);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'Running' | 'Stopped'>('all');
  const [sortState, setSortState] = useState<{ key: 'name' | 'displayName' | 'status' | 'startType'; asc: boolean }>({ key: 'name', asc: true });
  const [loading, setLoading] = useState(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState(0);

  const load = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      setServices(await api.listServices());
    } catch (e) {
      pushToast({ type: 'error', title: '获取 Windows 服务失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefreshSec || !isTauriEnv()) return;
    const t = setInterval(() => {
      if (useAppStore.getState().activePage === 'system-services') void load();
    }, autoRefreshSec * 1000);
    return () => clearInterval(t);
  }, [autoRefreshSec, load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = services.filter((s) => {
      if (stateFilter !== 'all' && !s.status.toLowerCase().includes(stateFilter.toLowerCase())) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.displayName.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      const av = a[sortState.key] ?? '';
      const bv = b[sortState.key] ?? '';
      return sortState.asc ? av.localeCompare(bv, 'zh-CN') : bv.localeCompare(av, 'zh-CN');
    });
  }, [services, query, stateFilter, sortState]);

  const toggleSort = (key: 'name' | 'displayName' | 'status' | 'startType') =>
    setSortState((prev) => (prev.key === key ? { key, asc: !prev.asc } : { key, asc: true }));

  const handleControl = async (svc: ServiceInfo, action: 'start' | 'stop' | 'restart') => {
    if (action !== 'start') {
      const ok = await confirm({
        title: `${action === 'stop' ? '停止' : '重启'}服务「${svc.displayName}」`,
        message: `服务名：${svc.name}\n停止关键系统服务可能影响依赖功能，且通常需要管理员权限。`,
        danger: action === 'stop',
        confirmLabel: action === 'stop' ? '停止服务' : '重启服务',
      });
      if (!ok) return;
    }
    try {
      await api.controlService(svc.name, action);
      pushToast({ type: 'success', title: `服务 ${svc.name} 已执行 ${action}` });
      void load();
    } catch (e) {
      pushToast({ type: 'error', title: '操作服务失败（可能需要管理员权限）', detail: String(e) });
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden p-6">
      <SectionHeader
        title="Windows 服务管理"
        subtitle={`共 ${services.length} 项服务（显示 ${filtered.length} 项，管理受保护服务请按需提权）`}
        actions={
          <>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                placeholder="筛选服务名 / 显示名"
                className="input-field w-48 pl-8 pr-7 py-1.5 text-[12px]"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
                  title="清空"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value as 'all' | 'Running' | 'Stopped')}
              className="input-field px-2.5 py-1.5 text-[12px]"
            >
              <option value="all">全部状态</option>
              <option value="Running">运行中</option>
              <option value="Stopped">已停止</option>
            </select>
            <select
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="input-field px-2 py-1.5 text-[12px]"
              title="自动刷新频率"
            >
              <option value={0}>手动刷新</option>
              <option value={3}>每 3s</option>
              <option value={5}>每 5s</option>
            </select>
            <select
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="input-field px-2 py-1.5 text-[12px]"
              title="自动刷新频率"
            >
              <option value={0}>手动刷新</option>
              <option value={3}>每 3s</option>
              <option value={5}>每 5s</option>
            </select>
            <button onClick={() => void load()} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] whitespace-nowrap cursor-pointer">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> 刷新
            </button>
          </>
        }
      />

      <div className="surface-card flex flex-1 min-h-0 flex-col overflow-hidden p-0">
        {!isTauriEnv() ? (
          <EmptyState icon={<Wrench size={22} />} title="预览模式" description="打包为 WinOpsToolbox.exe 后可查询和启停 Windows 服务。" />
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th onClick={() => toggleSort('name')} className="cursor-pointer hover:text-[var(--accent)]">
                    服务名 {sortState.key === 'name' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th onClick={() => toggleSort('displayName')} className="cursor-pointer hover:text-[var(--accent)]">
                    显示名称 {sortState.key === 'displayName' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th onClick={() => toggleSort('status')} className="cursor-pointer hover:text-[var(--accent)]">
                    状态 {sortState.key === 'status' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th onClick={() => toggleSort('startType')} className="cursor-pointer hover:text-[var(--accent)]">
                    启动类型 {sortState.key === 'startType' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => {
                  const running = s.status.toLowerCase().includes('running');
                  return (
                    <tr key={s.name}>
                      <td className="font-mono font-medium">{s.name}</td>
                      <td className="max-w-[340px] truncate" title={s.displayName}>{s.displayName}</td>
                      <td>
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            background: running ? 'rgba(16,185,129,0.14)' : 'rgba(148,163,184,0.14)',
                            color: running ? '#34d399' : 'var(--text-secondary)',
                          }}
                        >
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: running ? '#34d399' : '#64748b' }} />
                          {formatServiceStatus(s.status)}
                        </span>
                      </td>
                      <td className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{formatStartType(s.startType)}</td>
                      <td className="text-right">
                        <div className="inline-flex gap-1">
                          {!running ? (
                            <button
                              onClick={() => void handleControl(s, 'start')}
                              className="btn-ghost p-1 text-emerald-400 cursor-pointer"
                              title="启动"
                            >
                              <Play size={13} />
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => void handleControl(s, 'restart')}
                                className="btn-ghost p-1 cursor-pointer"
                                title="重启"
                              >
                                <RotateCw size={13} />
                              </button>
                              <button
                                onClick={() => void handleControl(s, 'stop')}
                                className="btn-ghost p-1 text-red-400 cursor-pointer"
                                title="停止"
                              >
                                <Square size={12} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!loading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      未匹配到符合条件的 Windows 服务
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const PortsPage: React.FC = () => {
  const { pushToast, confirm, jumpToProcess } = useAppStore();
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [query, setQuery] = useState('');
  const [proto, setProto] = useState<'ALL' | 'TCP' | 'UDP'>('ALL');
  const [connStateFilter, setConnStateFilter] = useState<'ALL' | 'LISTEN' | 'ESTABLISHED'>('ALL');
  const [sortState, setSortState] = useState<{ key: 'protocol' | 'localPort' | 'state' | 'pid' | 'processName'; asc: boolean }>({ key: 'localPort', asc: true });
  const [loading, setLoading] = useState(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState(0);

  const load = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      setPorts(await api.listPorts());
    } catch (e) {
      pushToast({ type: 'error', title: '获取端口列表失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefreshSec || !isTauriEnv()) return;
    const t = setInterval(() => {
      if (useAppStore.getState().activePage === 'system-ports') void load();
    }, autoRefreshSec * 1000);
    return () => clearInterval(t);
  }, [autoRefreshSec, load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = ports.filter((p) => {
      if (proto !== 'ALL' && p.protocol !== proto) return false;
      if (connStateFilter === 'LISTEN' && !(p.state || '').toUpperCase().includes('LISTEN')) return false;
      if (connStateFilter === 'ESTABLISHED' && !(p.state || '').toUpperCase().includes('ESTABLISHED')) return false;
      if (!q) return true;
      return (
        String(p.localPort).includes(q) ||
        String(p.pid).includes(q) ||
        p.processName.toLowerCase().includes(q) ||
        p.localAddress.includes(q)
      );
    });
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'localPort') cmp = a.localPort - b.localPort;
      else if (sortState.key === 'pid') cmp = a.pid - b.pid;
      else cmp = String(a[sortState.key] ?? '').localeCompare(String(b[sortState.key] ?? ''));
      return sortState.asc ? cmp : -cmp;
    });
  }, [ports, query, proto, connStateFilter, sortState]);

  const handleKillByPort = async (p: PortInfo) => {
    if (p.pid <= 0) return;
    const ok = await confirm({
      title: `结束占用端口 ${p.localPort} 的进程`,
      message: `进程：${p.processName || '未知'}\nPID：${p.pid}\n协议地址：${p.protocol} ${p.localAddress}:${p.localPort}\n\n强制结束进程可能导致未保存数据丢失。`,
      danger: true,
      confirmLabel: '结束进程',
    });
    if (!ok) return;
    try {
      await api.killProcess(p.pid);
      pushToast({ type: 'success', title: `已释放端口 ${p.localPort}（结束 PID ${p.pid}）` });
      void load();
    } catch (e) {
      pushToast({ type: 'error', title: '结束进程失败（可能需要管理员权限）', detail: String(e) });
    }
  };

  const toggleSort = (key: 'protocol' | 'localPort' | 'state' | 'pid' | 'processName') =>
    setSortState((prev) => (prev.key === key ? { key, asc: !prev.asc } : { key, asc: true }));

  return (
    <div className="flex h-full flex-col overflow-hidden p-6">
      <SectionHeader
        title="本机端口占用"
        subtitle={`共 ${ports.length} 条记录${query.trim() || proto !== 'ALL' || connStateFilter !== 'ALL' ? `（当前显示 ${filtered.length} 条）` : ''}，点击 PID 跳转进程或右侧一键释放端口`}
        actions={
          <>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                placeholder="筛选端口 / 进程 / PID"
                className="input-field w-48 pl-8 pr-7 py-1.5 text-[12px]"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
                  title="清空"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <select
              value={proto}
              onChange={(e) => setProto(e.target.value as 'ALL' | 'TCP' | 'UDP')}
              className="input-field px-2.5 py-1.5 text-[12px]"
            >
              <option value="ALL">TCP + UDP</option>
              <option value="TCP">仅 TCP</option>
              <option value="UDP">仅 UDP</option>
            </select>
            <select
              value={connStateFilter}
              onChange={(e) => setConnStateFilter(e.target.value as 'ALL' | 'LISTEN' | 'ESTABLISHED')}
              className="input-field px-2.5 py-1.5 text-[12px]"
            >
              <option value="ALL">全部状态</option>
              <option value="LISTEN">监听中 (LISTEN)</option>
              <option value="ESTABLISHED">已连接</option>
            </select>
            <select
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="input-field px-2 py-1.5 text-[12px]"
              title="自动刷新频率"
            >
              <option value={0}>手动刷新</option>
              <option value={3}>每 3s</option>
              <option value={5}>每 5s</option>
            </select>
            <select
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              className="input-field px-2 py-1.5 text-[12px]"
              title="自动刷新频率"
            >
              <option value={0}>手动刷新</option>
              <option value={3}>每 3s</option>
              <option value={5}>每 5s</option>
            </select>
            <button onClick={() => void load()} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] whitespace-nowrap cursor-pointer">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> 刷新
            </button>
          </>
        }
      />

      <div className="surface-card flex flex-1 min-h-0 flex-col overflow-hidden p-0">
        {!isTauriEnv() ? (
          <EmptyState icon={<Network size={22} />} title="预览模式" description="打包为 WinOpsToolbox.exe 后可查看本机 TCP/UDP 端口与进程关联。" />
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th onClick={() => toggleSort('protocol')} className="cursor-pointer hover:text-[var(--accent)]">
                    协议 {sortState.key === 'protocol' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th>本地地址</th>
                  <th onClick={() => toggleSort('localPort')} className="cursor-pointer hover:text-[var(--accent)]">
                    本地端口 {sortState.key === 'localPort' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th>远端地址</th>
                  <th onClick={() => toggleSort('state')} className="cursor-pointer hover:text-[var(--accent)]">
                    状态 {sortState.key === 'state' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th onClick={() => toggleSort('pid')} className="cursor-pointer hover:text-[var(--accent)]">
                    PID {sortState.key === 'pid' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th onClick={() => toggleSort('processName')} className="cursor-pointer hover:text-[var(--accent)]">
                    关联进程 {sortState.key === 'processName' ? (sortState.asc ? '↑' : '↓') : ''}
                  </th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p, i) => (
                  <tr key={`${p.protocol}-${p.localAddress}-${p.localPort}-${p.pid}-${i}`}>
                    <td>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10.5px] font-mono font-bold"
                        style={{
                          background: p.protocol === 'TCP' ? 'var(--accent-soft)' : 'rgba(16,185,129,0.14)',
                          color: p.protocol === 'TCP' ? 'var(--accent)' : '#34d399',
                        }}
                      >
                        {p.protocol}
                      </span>
                    </td>
                    <td className="font-mono">{p.localAddress}</td>
                    <td className="font-mono font-bold" style={{ color: 'var(--accent)' }}>{p.localPort}</td>
                    <td className="font-mono opacity-75">
                      {p.remotePort ? `${p.remoteAddress}:${p.remotePort}` : p.remoteAddress || '-'}
                    </td>
                    <td className="text-[11.5px]">{p.state || '-'}</td>
                    <td>
                      {p.pid > 0 ? (
                        <button
                          onClick={() => jumpToProcess(p.pid)}
                          className="font-mono underline-offset-2 hover:underline cursor-pointer"
                          style={{ color: 'var(--accent)' }}
                        >
                          {p.pid}
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="font-medium">{p.processName || '-'}</td>
                    <td className="text-right">
                      {p.pid > 0 ? (
                        <button
                          onClick={() => void handleKillByPort(p)}
                          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-red-400 hover:bg-red-500/15 cursor-pointer"
                          title={`结束进程 PID ${p.pid} 以释放端口 ${p.localPort}`}
                        >
                          <Trash2 size={11} /> 释放
                        </button>
                      ) : (
                        <span className="opacity-35 text-[11px]">-</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!loading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      未匹配到符合条件的端口记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
