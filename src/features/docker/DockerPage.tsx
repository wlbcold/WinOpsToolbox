import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Container,
  Copy,
  Download,
  FileText,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { EmptyState, SectionHeader } from '@/components/Common';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { DockerContainer, DockerImage, DockerStatus } from '@/lib/types';

export const DockerPage: React.FC = () => {
  const { pushToast, confirm, openAiWithPrompt } = useAppStore();
  const [status, setStatus] = useState<DockerStatus | null>(null);
  const [containers, setContainers] = useState<DockerContainer[]>([]);
  const [images, setImages] = useState<DockerImage[]>([]);
  const [tab, setTab] = useState<'containers' | 'images'>('containers');
  const [search, setSearch] = useState('');
  const [pullName, setPullName] = useState('');
  const [logsModal, setLogsModal] = useState<{ id: string; title: string; text: string; filter: string } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLogsModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const load = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      const st = await api.getDockerStatus();
      setStatus(st);
      if (st.available) {
        const [cs, imgs] = await Promise.all([api.listDockerContainers(), api.listDockerImages()]);
        setContainers(cs);
        setImages(imgs);
      }
    } catch (e) {
      pushToast({ type: 'error', title: '获取 Docker 状态失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAction = async (c: DockerContainer, action: 'start' | 'stop' | 'restart' | 'remove') => {
    if (action === 'remove') {
      const ok = await confirm({
        title: `删除容器「${c.names}」`,
        message: '将强制移除该容器（关联数据卷需单独清理，删除前请确认数据已备份）。',
        danger: true,
        confirmLabel: '删除容器',
      });
      if (!ok) return;
    }
    try {
      await api.dockerContainerAction(c.id, action);
      pushToast({ type: 'success', title: `容器 ${c.names} 已执行 ${action}` });
      void load();
    } catch (e) {
      pushToast({ type: 'error', title: '容器操作失败', detail: String(e) });
    }
  };

  const handleLogs = async (c: DockerContainer) => {
    try {
      const text = await api.getDockerContainerLogs(c.id, 300);
      setLogsModal({ id: c.id, title: `${c.names} 日志`, text, filter: '' });
    } catch (e) {
      pushToast({ type: 'error', title: '获取日志失败', detail: String(e) });
    }
  };

  const filteredContainers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return containers;
    return containers.filter(
      (c) =>
        c.names.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        c.ports.toLowerCase().includes(q) ||
        (c.composeProject || '').toLowerCase().includes(q),
    );
  }, [containers, search]);

  const filteredImages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return images;
    return images.filter(
      (i) =>
        i.repository.toLowerCase().includes(q) ||
        i.tag.toLowerCase().includes(q) ||
        i.id.toLowerCase().includes(q),
    );
  }, [images, search]);

  const handlePull = async () => {
    if (!pullName.trim()) return;
    try {
      pushToast({ type: 'info', title: `正在拉取镜像 ${pullName}...` });
      await api.dockerPullImage(pullName.trim());
      pushToast({ type: 'success', title: `镜像 ${pullName} 拉取完成` });
      setPullName('');
      void load();
    } catch (e) {
      pushToast({ type: 'error', title: '拉取镜像失败', detail: String(e) });
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden p-6">
      <SectionHeader
        title="Docker 管理"
        subtitle={status ? (status.available ? `Docker Engine ${status.version} · 本机连接正常` : status.message) : '容器、日志与镜像基础管理'}
        actions={
          <button onClick={() => void load()} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> 刷新
          </button>
        }
      />

      {!isTauriEnv() || !status?.available ? (
        <div className="surface-card">
          <EmptyState
            icon={<Container size={24} />}
            title={!isTauriEnv() ? '预览模式' : 'Docker 引擎当前未就绪'}
            description={
              !isTauriEnv()
                ? '打包为 WinOpsToolbox.exe 后将自动检测本机 Docker Desktop / CLI 并管理容器与镜像。'
                : status?.message || '请确认 Docker Desktop 已启动，再点击右上角刷新。'
            }
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="inline-flex rounded-lg p-1" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}>
              <button
                onClick={() => setTab('containers')}
                className="rounded-md px-3 py-1 text-[12px] cursor-pointer"
                style={{
                  background: tab === 'containers' ? 'var(--accent)' : 'transparent',
                  color: tab === 'containers' ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                容器 ({containers.length})
              </button>
              <button
                onClick={() => setTab('images')}
                className="rounded-md px-3 py-1 text-[12px] cursor-pointer"
                style={{
                  background: tab === 'images' ? 'var(--accent)' : 'transparent',
                  color: tab === 'images' ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                镜像 ({images.length})
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tab === 'containers' ? '筛选容器 / 镜像 / 端口...' : '筛选镜像 / 标签 / ID...'}
                  className="input-field w-48 pl-8 pr-7 py-1.5 text-[12px]"
                />
                {search && (
                  <button
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 opacity-55 hover:opacity-100 cursor-pointer"
                    title="清空"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              {tab === 'images' && (
                <div className="flex gap-2">
                  <input
                    value={pullName}
                    onChange={(e) => setPullName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handlePull();
                    }}
                    placeholder="镜像名，如 nginx:alpine"
                    className="input-field w-52 px-3 py-1.5 font-mono text-[12px]"
                  />
                  <button onClick={() => void handlePull()} className="btn-accent flex items-center gap-1 px-3 py-1.5 text-[12px] cursor-pointer">
                    <Download size={13} /> 拉取
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="surface-card flex flex-1 min-h-0 flex-col overflow-hidden p-0">
            <div className="flex-1 min-h-0 overflow-auto">
              {tab === 'containers' ? (
                <table className="data-table">
                <thead>
                  <tr>
                    <th>容器名</th>
                    <th>镜像</th>
                    <th>状态</th>
                    <th>端口映射</th>
                    <th>Compose</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredContainers.map((c) => {
                    const running = c.state.toLowerCase() === 'running';
                    return (
                      <tr key={c.id}>
                        <td className="font-mono font-medium">{c.names}</td>
                        <td className="font-mono text-[11.5px] opacity-80">{c.image}</td>
                        <td>
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px]"
                            style={{
                              background: running ? 'rgba(16,185,129,0.14)' : 'rgba(148,163,184,0.14)',
                              color: running ? '#34d399' : 'var(--text-secondary)',
                            }}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="font-mono text-[11px] max-w-[200px] truncate">{c.ports || '-'}</td>
                        <td className="text-[11.5px] opacity-75">{c.composeProject || '-'}</td>
                        <td className="text-right">
                          <div className="inline-flex gap-1">
                            <button onClick={() => void handleLogs(c)} className="btn-ghost p-1 cursor-pointer" title="查看日志">
                              <FileText size={13} />
                            </button>
                            {!running ? (
                              <button onClick={() => void handleAction(c, 'start')} className="btn-ghost p-1 text-emerald-400 cursor-pointer" title="启动">
                                <Play size={13} />
                              </button>
                            ) : (
                              <>
                                <button onClick={() => void handleAction(c, 'restart')} className="btn-ghost p-1 cursor-pointer" title="重启">
                                  <RotateCw size={13} />
                                </button>
                                <button onClick={() => void handleAction(c, 'stop')} className="btn-ghost p-1 text-amber-400 cursor-pointer" title="停止">
                                  <Square size={12} />
                                </button>
                              </>
                            )}
                            <button onClick={() => void handleAction(c, 'remove')} className="btn-ghost p-1 text-red-400 cursor-pointer" title="删除">
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>仓库</th>
                    <th>标签</th>
                    <th>镜像 ID</th>
                    <th>大小</th>
                    <th>创建时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredImages.map((img) => (
                    <tr key={img.id + img.tag}>
                      <td className="font-mono font-medium">{img.repository}</td>
                      <td className="font-mono text-[11.5px]" style={{ color: 'var(--accent)' }}>{img.tag}</td>
                      <td className="font-mono text-[11px] opacity-70">{img.id}</td>
                      <td className="font-mono">{img.size}</td>
                      <td className="text-[11.5px] opacity-75">{img.createdSince}</td>
                      <td className="text-right">
                        <button
                          onClick={async () => {
                            const ok = await confirm({
                              title: `删除镜像「${img.repository}:${img.tag}」`,
                              message: '删除后若需要重新使用将需再次拉取。',
                              danger: true,
                            });
                            if (!ok) return;
                            try {
                              await api.dockerRemoveImage(img.id);
                              void load();
                            } catch (e) {
                              pushToast({ type: 'error', title: '删除镜像失败', detail: String(e) });
                            }
                          }}
                          className="btn-ghost p-1 text-red-400 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )}
            </div>
          </div>
        </>
      )}

      {logsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.6)' }}
          onClick={() => setLogsModal(null)}
        >
          <div
            className="flex h-[75vh] w-full max-w-4xl flex-col p-4 shadow-2xl"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-[14px] font-semibold font-mono truncate flex-1">{logsModal.title}</h3>
              <input
                value={logsModal.filter}
                onChange={(e) => setLogsModal({ ...logsModal, filter: e.target.value })}
                placeholder="关键字过滤..."
                className="input-field w-48 px-2.5 py-1 text-[12px]"
              />
              <button
                onClick={() => {
                  const lines = logsModal.text.split('\n');
                  const matched = logsModal.filter
                    ? lines.filter((l) => l.toLowerCase().includes(logsModal.filter.toLowerCase()))
                    : lines.slice(-120);
                  const snippet = matched.join('\n').slice(-4500);
                  openAiWithPrompt(
                    `请分析以下 Docker 容器「${logsModal.title}」的日志，定位可能的报错原因、关键日志行及排查建议（如给出验证命令请放 bash 代码块）：\n\`\`\`log\n${snippet || '（当前过滤条件下无日志）'}\n\`\`\``,
                    true,
                  );
                }}
                className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer whitespace-nowrap"
                style={{ color: 'var(--accent)' }}
                title="将过滤后日志（或最近 120 行）发给右侧 AI 分析报错"
              >
                <Sparkles size={12} /> AI 分析报错
              </button>
              <button
                onClick={async () => {
                  const text = await api.getDockerContainerLogs(logsModal.id, 300);
                  setLogsModal({ ...logsModal, text });
                }}
                className="btn-ghost p-1.5 cursor-pointer"
                title="刷新日志"
              >
                <RefreshCw size={13} />
              </button>
              <button
                onClick={async () => {
                  await copyToClipboard(logsModal.text);
                  pushToast({ type: 'success', title: '已复制容器日志' });
                }}
                className="btn-ghost p-1.5 cursor-pointer"
                title="复制全部日志"
              >
                <Copy size={13} />
              </button>
              <button onClick={() => setLogsModal(null)} className="cursor-pointer p-1"><X size={16} /></button>
            </div>
            <pre
              className="flex-1 overflow-auto rounded-md p-3 font-mono text-[11.5px] selectable whitespace-pre-wrap"
              style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
            >
              {logsModal.filter
                ? logsModal.text
                    .split('\n')
                    .filter((l) => l.toLowerCase().includes(logsModal.filter.toLowerCase()))
                    .join('\n')
                : logsModal.text}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
