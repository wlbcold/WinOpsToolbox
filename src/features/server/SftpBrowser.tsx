import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openFileDialog, save as saveFileDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowUp,
  Copy,
  Download,
  Edit3,
  File,
  Folder,
  FolderPlus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard, formatBytes } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { ServerProfile, SftpEntry } from '@/lib/types';

interface SftpBrowserProps {
  server: ServerProfile;
  compact?: boolean;
}

const QUICK_PATHS = ['/', '/root', '/home', '/etc', '/var/log', '/opt'];

export const SftpBrowser: React.FC<SftpBrowserProps> = ({ server, compact = false }) => {
  const { pushToast, confirm, openAiWithPrompt } = useAppStore();
  const [path, setPath] = useState('/');
  const [pathInput, setPathInput] = useState('/');
  const [filter, setFilter] = useState('');
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [editingFile, setEditingFile] = useState<{ path: string; name: string; content: string; saving: boolean } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; entry: SftpEntry } | null>(null);
  const dropZoneRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef('/');
  pathRef.current = path;

  useEffect(() => {
    const close = () => setCtx(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const loadDir = useCallback(
    async (targetPath: string) => {
      if (!isTauriEnv()) return;
      setLoading(true);
      try {
        const list = await api.sftpListDir(server.id, targetPath);
        setEntries(list);
        setPath(targetPath);
        setPathInput(targetPath);
      } catch (e) {
        pushToast({ type: 'error', title: 'SFTP 读取目录失败', detail: String(e) });
      } finally {
        setLoading(false);
      }
    },
    [pushToast, server.id],
  );

  useEffect(() => {
    void loadDir('/');
  }, [server.id, loadDir]);

  // Tauri 2 native file drag-and-drop upload
  useEffect(() => {
    if (!isTauriEnv()) return;
    let unlisten: (() => void) | undefined;
    const isInsideZone = (pos?: { x: number; y: number }) => {
      const el = dropZoneRef.current;
      if (!el || !pos) return true;
      const dpr = window.devicePixelRatio || 1;
      const rect = el.getBoundingClientRect();
      const x = pos.x / dpr;
      const y = pos.y / dpr;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          setIsDragOver(isInsideZone(payload.position));
        } else if (payload.type === 'leave') {
          setIsDragOver(false);
        } else if (payload.type === 'drop') {
          const hit = isInsideZone(payload.position);
          setIsDragOver(false);
          if (!hit || !payload.paths.length) return;
          void (async () => {
            const targetDir = pathRef.current;
            let okCount = 0;
            for (const local of payload.paths) {
              const fileName = local.split(/[\\/]/).pop() || 'upload.bin';
              const remote = targetDir === '/' ? `/${fileName}` : `${targetDir.replace(/\/$/, '')}/${fileName}`;
              try {
                await api.sftpUpload(server.id, local, remote);
                okCount += 1;
              } catch (e) {
                pushToast({ type: 'error', title: `上传 ${fileName} 失败`, detail: String(e) });
              }
            }
            if (okCount > 0) {
              pushToast({ type: 'success', title: `拖拽上传完成（${okCount}/${payload.paths.length} 个文件）`, detail: targetDir });
              void loadDir(targetDir);
            }
          })();
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [server.id, loadDir, pushToast]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, filter]);

  const handleOpenFile = async (entry: SftpEntry) => {
    if (entry.isDir) {
      void loadDir(entry.path);
      return;
    }
    try {
      const content = await api.sftpReadText(server.id, entry.path);
      setEditingFile({ path: entry.path, name: entry.name, content, saving: false });
    } catch (e) {
      pushToast({ type: 'warning', title: '无法在线打开', detail: String(e) });
    }
  };

  const handleUpload = async () => {
    const local = await openFileDialog({ multiple: false });
    if (typeof local !== 'string') return;
    const fileName = local.split(/[\\/]/).pop() || 'upload.bin';
    const remote = path === '/' ? `/${fileName}` : `${path.replace(/\/$/, '')}/${fileName}`;
    try {
      pushToast({ type: 'info', title: `正在上传 ${fileName}...` });
      await api.sftpUpload(server.id, local, remote);
      pushToast({ type: 'success', title: '上传完成', detail: remote });
      void loadDir(path);
    } catch (e) {
      pushToast({ type: 'error', title: '上传失败', detail: String(e) });
    }
  };

  const handleDownload = async (entry: SftpEntry) => {
    const local = await saveFileDialog({ defaultPath: entry.name });
    if (!local) return;
    try {
      await api.sftpDownload(server.id, entry.path, local);
      pushToast({ type: 'success', title: '下载完成', detail: local });
    } catch (e) {
      pushToast({ type: 'error', title: '下载失败', detail: String(e) });
    }
  };

  const handleMkdir = async () => {
    const name = window.prompt('输入新目录名称：');
    if (!name?.trim()) return;
    const remote = path === '/' ? `/${name.trim()}` : `${path.replace(/\/$/, '')}/${name.trim()}`;
    try {
      await api.sftpMkdir(server.id, remote);
      void loadDir(path);
    } catch (e) {
      pushToast({ type: 'error', title: '创建目录失败', detail: String(e) });
    }
  };

  const handleRename = async (entry: SftpEntry) => {
    const nextName = window.prompt('重命名为：', entry.name);
    if (!nextName?.trim() || nextName.trim() === entry.name) return;
    const parent = entry.path.slice(0, entry.path.lastIndexOf('/')) || '/';
    const toPath = parent === '/' ? `/${nextName.trim()}` : `${parent}/${nextName.trim()}`;
    try {
      await api.sftpRename(server.id, entry.path, toPath);
      void loadDir(path);
    } catch (e) {
      pushToast({ type: 'error', title: '重命名失败', detail: String(e) });
    }
  };

  const handleRemove = async (entry: SftpEntry) => {
    const ok = await confirm({
      title: `删除${entry.isDir ? '目录' : '文件'}「${entry.name}」`,
      message: `远端路径：${entry.path}`,
      danger: true,
    });
    if (!ok) return;
    try {
      await api.sftpRemove(server.id, entry.path, entry.isDir);
      void loadDir(path);
    } catch (e) {
      pushToast({ type: 'error', title: '删除失败', detail: String(e) });
    }
  };

  return (
    <div
      ref={dropZoneRef}
      className="relative flex h-full flex-col min-h-0 overflow-hidden"
      style={{ background: 'var(--bg-surface)' }}
    >
      {isDragOver && (
        <div
          className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-lg border-2 border-dashed text-[14px] font-semibold"
          style={{
            background: 'rgba(15, 23, 42, 0.72)',
            borderColor: 'var(--accent)',
            color: 'var(--accent)',
            backdropFilter: 'blur(2px)',
          }}
        >
          松开鼠标将文件上传至：{path}
        </div>
      )}
      {/* Path & Actions Bar */}
      <div
        className={`flex flex-wrap items-center gap-1.5 px-3 ${compact ? 'py-1.5' : 'py-2'} shrink-0`}
        style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}
      >
        <button
          onClick={() => {
            const parent = path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
            void loadDir(parent);
          }}
          className="btn-ghost p-1 cursor-pointer"
          title="上级目录"
        >
          <ArrowUp size={13} />
        </button>
        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void loadDir(pathInput.trim() || '/');
          }}
          className="input-field flex-1 min-w-[160px] px-2.5 py-1 font-mono text-[11.5px]"
        />
        {!compact && (
          <div className="hidden xl:flex items-center gap-1">
            {QUICK_PATHS.map((qp) => (
              <button
                key={qp}
                onClick={() => void loadDir(qp)}
                className="rounded px-1.5 py-0.5 text-[10.5px] font-mono hover:bg-[var(--hover-bg)] cursor-pointer"
                style={{ color: path === qp ? 'var(--accent)' : 'var(--text-secondary)' }}
              >
                {qp}
              </button>
            ))}
          </div>
        )}
        <div className="relative">
          <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 opacity-50" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="过滤文件..."
            className="input-field w-28 pl-6 pr-2 py-1 text-[11px]"
          />
        </div>
        <button onClick={() => void loadDir(path)} className="btn-ghost p-1 cursor-pointer" title="刷新">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>
        <button onClick={() => void handleMkdir()} className="btn-ghost p-1 cursor-pointer" title="新建目录">
          <FolderPlus size={13} />
        </button>
        <button onClick={() => void handleUpload()} className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer whitespace-nowrap">
          <Upload size={12} /> 上传
        </button>
      </div>

      {/* File Table */}
      <div className="flex-1 min-h-0 overflow-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>大小</th>
              <th>权限</th>
              <th>修改时间</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((en) => (
              <tr
                key={en.path}
                onDoubleClick={() => void handleOpenFile(en)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtx({ x: Math.min(window.innerWidth - 180, e.clientX), y: Math.min(window.innerHeight - 230, e.clientY), entry: en });
                }}
              >
                <td className="font-mono">
                  <div className="flex items-center gap-2 cursor-pointer" onDoubleClick={() => void handleOpenFile(en)}>
                    {en.isDir ? <Folder size={13} className="text-amber-400 shrink-0" /> : <File size={13} className="opacity-70 shrink-0" />}
                    <span className={en.isDir ? 'font-semibold hover:text-[var(--accent)]' : 'hover:text-[var(--accent)]'}>{en.name}</span>
                  </div>
                </td>
                <td className="font-mono text-[11px]">{en.isDir ? '-' : formatBytes(en.size)}</td>
                <td className="font-mono text-[11px] opacity-75">{en.permissions}</td>
                <td className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{en.modifiedAt}</td>
                <td className="text-right">
                  <div className="inline-flex gap-1">
                    {!en.isDir && (
                      <>
                        <button onClick={() => void handleOpenFile(en)} className="btn-ghost p-1 cursor-pointer" title="在线查看/编辑">
                          <Edit3 size={12} />
                        </button>
                        <button onClick={() => void handleDownload(en)} className="btn-ghost p-1 cursor-pointer" title="下载">
                          <Download size={12} />
                        </button>
                      </>
                    )}
                    <button onClick={() => void handleRemove(en)} className="btn-ghost p-1 text-red-400 cursor-pointer" title="删除">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  当前目录为空
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Context Menu */}
      {ctx && (
        <div
          className="fixed z-50 w-44 rounded-lg p-1 shadow-2xl text-[12px]"
          style={{ left: ctx.x, top: ctx.y, background: 'var(--bg-surface)', border: '1px solid var(--border-strong)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => { void handleOpenFile(ctx.entry); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            {ctx.entry.isDir ? <Folder size={12} /> : <Edit3 size={12} />} {ctx.entry.isDir ? '打开目录' : '在线编辑/查看'}
          </button>
          {!ctx.entry.isDir && (
            <button onClick={() => { void handleDownload(ctx.entry); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
              <Download size={12} /> 下载到本地
            </button>
          )}
          <button onClick={() => { void handleRename(ctx.entry); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <Edit3 size={12} /> 重命名
          </button>
          <button onClick={async () => { await copyToClipboard(ctx.entry.path); pushToast({ type: 'success', title: '已复制路径' }); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer">
            <Copy size={12} /> 复制完整路径
          </button>
          <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
          <button onClick={() => { void handleRemove(ctx.entry); setCtx(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-red-400 hover:bg-[var(--hover-bg)] cursor-pointer">
            <Trash2 size={12} /> 删除
          </button>
        </div>
      )}

      {/* Online Text Editor Modal */}
      {editingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setEditingFile(null)}>
          <div className="flex h-[78vh] w-full max-w-4xl flex-col p-4 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="font-mono text-[13px] font-semibold truncate">{editingFile.path}</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const snippet = editingFile.content.slice(0, 4000);
                    const truncNote = editingFile.content.length > 4000 ? '\n（文件较长，已截取前 4000 字符）' : '';
                    openAiWithPrompt(
                      `请检查远端主机 ${server.name} (${server.host}) 上的配置文件 \`${editingFile.path}\`，指出潜在语法错误、安全风险与优化建议：\n\`\`\`\n${snippet}\n\`\`\`${truncNote}`,
                      true,
                    );
                  }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[12px] cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                  title="发送配置内容至右侧 AI 助手检查（只读分析）"
                >
                  <Sparkles size={12} /> AI 检查配置
                </button>
                <button
                  disabled={editingFile.saving}
                  onClick={async () => {
                    setEditingFile({ ...editingFile, saving: true });
                    try {
                      await api.sftpWriteText(server.id, editingFile.path, editingFile.content);
                      pushToast({ type: 'success', title: '远端文件已保存' });
                      setEditingFile(null);
                      void loadDir(path);
                    } catch (e) {
                      pushToast({ type: 'error', title: '保存远端文件失败', detail: String(e) });
                      setEditingFile((prev) => (prev ? { ...prev, saving: false } : null));
                    }
                  }}
                  className="btn-accent flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer"
                >
                  <Save size={12} /> {editingFile.saving ? '保存中...' : '保存写回'}
                </button>
                <button onClick={() => setEditingFile(null)} className="cursor-pointer opacity-70 hover:opacity-100"><X size={16} /></button>
              </div>
            </div>
            <textarea
              value={editingFile.content}
              onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
              className="input-field flex-1 w-full p-3 font-mono text-[12.5px] leading-relaxed selectable resize-none"
            />
          </div>
        </div>
      )}
    </div>
  );
};
