import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Container,
  Cpu,
  Database,
  Globe,
  Hammer,
  HardDrive,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Wrench,
} from 'lucide-react';
import { AreaChart } from '@/components/AreaChart';
import { EnvBadge, SectionHeader } from '@/components/Common';
import { api, isTauriEnv } from '@/lib/ipc';
import { formatBytes, formatSpeed, formatTimeShort, formatUptime } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { OperationLogItem, SystemSnapshot } from '@/lib/types';

interface DashboardPageProps {
  snapshot: SystemSnapshot | null;
  cpuHistory: number[];
  memHistory: number[];
  rxHistory: number[];
  txHistory: number[];
  onRefresh: () => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  snapshot,
  cpuHistory,
  memHistory,
  rxHistory,
  txHistory,
  onRefresh,
}) => {
  const { setActivePage, openOpsTab } = useAppStore();
  const [logs, setLogs] = useState<OperationLogItem[]>([]);

  useEffect(() => {
    if (!isTauriEnv()) return;
    api
      .listOperationLogs(8)
      .then(setLogs)
      .catch(() => {});
  }, []);

  const primaryDisk = snapshot?.disks[0];

  const quickActions = [
    { label: '数据库 / SQL', desc: '智能补全 · Navicat 筛选', icon: <Database size={18} />, page: 'database' as const },
    { label: 'SSH 终端', desc: '分屏 / 广播 / ProxyJump', icon: <Terminal size={18} />, page: 'server' as const },
    { label: '运维套件', desc: 'Hosts / PATH / 磁盘 / 日志', icon: <SlidersHorizontal size={18} />, page: 'ops-tools' as const },
    { label: '开发工具箱', desc: '18 项离线开发与 API 工具', icon: <Hammer size={18} />, page: 'devtools' as const },
    { label: 'Docker 管理', desc: '容器与镜像', icon: <Container size={18} />, page: 'docker' as const },
    { label: '网络诊断', desc: 'Ping / DNS / SSL 证书', icon: <Globe size={18} />, page: 'network' as const },
    { label: 'Windows 服务', desc: '状态与启停', icon: <Wrench size={18} />, page: 'system-services' as const },
    { label: '自定义配色', desc: '深浅 / 主题色 / 加密备份', icon: <Palette size={18} />, page: 'settings' as const },
  ];

  return (
    <div className="h-full overflow-y-auto p-6">
      <SectionHeader
        title="工作台"
        subtitle={
          snapshot
            ? `${snapshot.hostname} · ${snapshot.osName} ${snapshot.osVersion} · 已运行 ${formatUptime(snapshot.uptimeSeconds)}`
            : '单机本地运维与数据库一体化工作台'
        }
        actions={
          <button onClick={onRefresh} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] cursor-pointer">
            <RefreshCw size={13} />
            刷新概览
          </button>
        }
      />

      {/* Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-5">
        <div
          className="surface-card surface-card-hover cursor-pointer"
          onClick={() => setActivePage('system-monitor')}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>CPU 使用率</span>
            <Cpu size={16} style={{ color: 'var(--accent)' }} />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-[26px] font-bold font-mono tracking-tight">
              {snapshot ? `${snapshot.cpuUsage.toFixed(1)}%` : '--'}
            </span>
            <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {snapshot ? `${snapshot.cpuCoreCount} 核心` : '预览模式'}
            </span>
          </div>
          <div className="mt-2">
            <AreaChart
              compact
              showGrid={false}
              height={46}
              max={100}
              series={[{ label: 'CPU', data: cpuHistory.length ? cpuHistory : [12, 18, 15, 22, 19, 25, 21] }]}
            />
          </div>
        </div>

        <div
          className="surface-card surface-card-hover cursor-pointer"
          onClick={() => setActivePage('system-monitor')}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>内存占用</span>
            <Activity size={16} className="text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-[26px] font-bold font-mono tracking-tight">
              {snapshot ? `${snapshot.memUsagePercent.toFixed(1)}%` : '--'}
            </span>
            <span className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
              {snapshot ? `${formatBytes(snapshot.memUsedBytes)} / ${formatBytes(snapshot.memTotalBytes)}` : '预览模式'}
            </span>
          </div>
          <div className="mt-2">
            <AreaChart
              compact
              showGrid={false}
              height={46}
              max={100}
              series={[
                {
                  label: '内存',
                  data: memHistory.length ? memHistory : [42, 44, 43, 45, 44, 46, 45],
                  color: '#10b981',
                },
              ]}
            />
          </div>
        </div>

        <div
          className="surface-card surface-card-hover cursor-pointer"
          onClick={() => setActivePage('system-monitor')}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>主磁盘空间</span>
            <HardDrive size={16} className="text-sky-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-[26px] font-bold font-mono tracking-tight">
              {primaryDisk ? `${primaryDisk.usagePercent.toFixed(1)}%` : '--'}
            </span>
            <span className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
              {primaryDisk ? `剩 ${formatBytes(primaryDisk.freeBytes)}` : '预览模式'}
            </span>
          </div>
          <div className="mt-5 h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--bg-elevated)' }}>
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${primaryDisk ? primaryDisk.usagePercent : 48}%`,
                background: primaryDisk && primaryDisk.usagePercent > 85 ? '#ef4444' : 'var(--accent)',
              }}
            />
          </div>
          <div className="mt-2 flex justify-between items-center text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span>{primaryDisk?.mountPoint ?? 'C:\\'}</span>
            {primaryDisk ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  openOpsTab('disk', primaryDisk.mountPoint);
                }}
                className="hover:underline cursor-pointer"
                style={{ color: 'var(--accent)' }}
                title={`跳转至运维套件分析 ${primaryDisk.mountPoint}`}
              >
                分析空间 →
              </button>
            ) : (
              <span>{snapshot ? `${snapshot.disks.length} 个磁盘卷` : ''}</span>
            )}
          </div>
        </div>

        <div
          className="surface-card surface-card-hover cursor-pointer"
          onClick={() => setActivePage('system-ports')}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>实时网络吞吐</span>
            <Globe size={16} className="text-amber-400" />
          </div>
          <div className="mt-2 flex flex-col gap-1">
            <div className="flex items-center justify-between text-[13px] font-mono">
              <span className="flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                <ArrowDownRight size={13} className="text-emerald-400" /> 下行
              </span>
              <strong>{snapshot ? formatSpeed(snapshot.totalRxPerSec) : '0 B/s'}</strong>
            </div>
            <div className="flex items-center justify-between text-[13px] font-mono">
              <span className="flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                <ArrowUpRight size={13} style={{ color: 'var(--accent)' }} /> 上行
              </span>
              <strong>{snapshot ? formatSpeed(snapshot.totalTxPerSec) : '0 B/s'}</strong>
            </div>
          </div>
          <div className="mt-2">
            <AreaChart
              compact
              showGrid={false}
              height={34}
              unit=" KB/s"
              series={[
                { label: '下行', data: rxHistory.length ? rxHistory : [8, 12, 9, 18, 10, 14], color: '#10b981' },
                { label: '上行', data: txHistory.length ? txHistory : [3, 5, 4, 8, 6, 4], color: 'var(--accent)' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="mb-5">
        <h2 className="text-[13px] font-semibold mb-2.5" style={{ color: 'var(--text-secondary)' }}>
          快捷入口
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {quickActions.map((qa) => (
            <button
              key={qa.label}
              onClick={() => setActivePage(qa.page)}
              className="surface-card surface-card-hover flex flex-col items-start gap-2 text-left cursor-pointer"
            >
              <div
                className="flex h-9 w-9 items-center justify-center rounded-lg"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {qa.icon}
              </div>
              <div>
                <div className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {qa.label}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {qa.desc}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Highlight & Logs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="surface-card xl:col-span-3">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[13.5px] font-semibold flex items-center gap-2">
              <ShieldCheck size={15} style={{ color: 'var(--accent)' }} />
              近期操作审计
            </h2>
            <button
              onClick={() => openOpsTab('audit')}
              className="text-[11.5px] hover:underline cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              查看全部审计日志 →
            </button>
          </div>
          {logs.length === 0 ? (
            <div className="py-8 text-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
              暂无操作记录。连接数据库、执行 SQL、管理进程/服务后将在此自动记录。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>模块</th>
                    <th>环境</th>
                    <th>操作</th>
                    <th>目标</th>
                    <th>结果</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="font-medium">{log.module}</td>
                      <td>{log.envTag ? <EnvBadge env={log.envTag} /> : <span className="text-[11px] opacity-50">-</span>}</td>
                      <td>{log.operation}</td>
                      <td className="font-mono text-[11.5px] max-w-[180px] truncate">{log.target}</td>
                      <td>
                        <span
                          className="text-[11.5px]"
                          style={{ color: log.result === 'ok' ? '#34d399' : '#f87171' }}
                        >
                          {log.result}
                        </span>
                      </td>
                      <td className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        {formatTimeShort(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="surface-card xl:col-span-2 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-[13.5px] font-semibold flex items-center gap-2 mb-3">
              <Server size={15} style={{ color: 'var(--accent)' }} />
              SQL 智能补全与安全特性
            </h2>
            <ul className="space-y-2.5 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0" style={{ background: 'var(--accent)' }} />
                <span>
                  输入 <code className="kbd-chip">fr</code> 首位提示 <code className="kbd-chip">FROM</code>，按 <code className="kbd-chip">Tab</code> 一键补全
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0" style={{ background: '#10b981' }} />
                <span>
                  支持表名、字段名、别名（如 <code className="kbd-chip">u.</code>）与中文输入法兼容
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0" style={{ background: '#f59e0b' }} />
                <span>
                  后端静态拦截 <code className="kbd-chip">DROP</code> / 无 <code className="kbd-chip">WHERE</code> 的删除更新
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0" style={{ background: '#38bdf8' }} />
                <span>
                  支持任意自定义界面主色、底色、编辑器背景、圆角与字号
                </span>
              </li>
            </ul>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setActivePage('database')}
              className="btn-accent flex-1 py-2 text-[12.5px] font-medium cursor-pointer"
            >
              打开 SQL 编辑器
            </button>
            <button
              onClick={() => setActivePage('settings')}
              className="btn-ghost px-3.5 py-2 text-[12.5px] cursor-pointer"
            >
              调色
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
