import React, { useState } from 'react';
import {
  Bookmark,
  Copy,
  FileInput,
  Loader2,
  Plus,
  Send,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { copyToClipboard, formatBytes } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { HttpFullResponse } from '@/lib/types';
import {
  buildCurlCommand,
  composeUrlWithParams,
  isLikelyCurl,
  parseCurlCommand,
  splitUrlAndParams,
  utf8ToBase64,
} from './utils';

interface KvRow {
  enabled: boolean;
  key: string;
  value: string;
}

interface SavedApiItem {
  id: string;
  name: string;
  method: string;
  url: string;
  headers: KvRow[];
  body: string;
  authType?: 'none' | 'bearer' | 'basic';
  authToken?: string;
  authUser?: string;
  authPass?: string;
}

const STORAGE_KEY = 'winops_saved_apis_v1';

const METHOD_COLOR: Record<string, string> = {
  GET: '#34d399',
  POST: '#f59e0b',
  PUT: '#38bdf8',
  PATCH: '#a855f7',
  DELETE: '#f87171',
  HEAD: '#94a3b8',
  OPTIONS: '#94a3b8',
};

const EMPTY_ROW: KvRow = { enabled: true, key: '', value: '' };

function rowsFromTuples(tuples: [string, string][]): KvRow[] {
  if (tuples.length === 0) return [{ ...EMPTY_ROW }];
  return tuples.map(([key, value]) => ({ enabled: true, key, value }));
}

function loadSavedApis(): SavedApiItem[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as SavedApiItem[];
  } catch {
    return [];
  }
}

export const ApiClientTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('https://httpbin.org/get');
  const [reqTab, setReqTab] = useState<'params' | 'headers' | 'auth' | 'body'>('params');
  const [respTab, setRespTab] = useState<'pretty' | 'raw' | 'headers'>('pretty');

  const [params, setParams] = useState<KvRow[]>([{ ...EMPTY_ROW }]);
  const [headers, setHeaders] = useState<KvRow[]>([{ enabled: true, key: 'Content-Type', value: 'application/json' }]);
  const [authType, setAuthType] = useState<'none' | 'bearer' | 'basic'>('none');
  const [authToken, setAuthToken] = useState('');
  const [authUser, setAuthUser] = useState('');
  const [authPass, setAuthPass] = useState('');
  const [body, setBody] = useState('{\n  "hello": "winops"\n}');

  const [loading, setLoading] = useState(false);
  const [resp, setResp] = useState<HttpFullResponse | null>(null);
  const [savedList, setSavedList] = useState<SavedApiItem[]>(loadSavedApis);

  const [curlModalOpen, setCurlModalOpen] = useState(false);
  const [curlDraft, setCurlDraft] = useState('');
  const apiListResize = useResizableWidth('winops_api_list_width_v1', 216, 150, 460, 'left');

  const handleUrlChange = (nextUrl: string) => {
    setUrl(nextUrl);
    if (nextUrl.includes('?')) {
      const parsed = splitUrlAndParams(nextUrl);
      const disabledRows = params.filter((p) => !p.enabled && p.key.trim() !== '');
      const nextRows = [...parsed.params.map(([key, value]) => ({ enabled: true, key, value })), ...disabledRows];
      setParams(nextRows.length > 0 ? nextRows : [{ ...EMPTY_ROW }]);
    } else if (params.some((p) => p.enabled && p.key.trim() !== '')) {
      const disabledRows = params.filter((p) => !p.enabled && p.key.trim() !== '');
      setParams(disabledRows.length > 0 ? disabledRows : [{ ...EMPTY_ROW }]);
    }
  };

  const handleParamsChange = (nextParams: KvRow[]) => {
    setParams(nextParams);
    const { baseUrl, hash } = splitUrlAndParams(url);
    setUrl(composeUrlWithParams(baseUrl, nextParams, hash));
  };

  const applyCurlText = (raw: string, closeModal = false) => {
    try {
      const parsed = parseCurlCommand(raw);
      setMethod(parsed.method);
      setUrl(parsed.url);
      setParams(rowsFromTuples(parsed.params));
      setHeaders(rowsFromTuples(parsed.headers));
      setAuthType(parsed.authType);
      setAuthToken(parsed.authToken);
      setAuthUser(parsed.authUser);
      setAuthPass(parsed.authPass);
      setBody(parsed.body);
      if (parsed.body && !['GET', 'HEAD'].includes(parsed.method)) {
        setReqTab('body');
      } else if (parsed.params.length > 0) {
        setReqTab('params');
      } else if (parsed.headers.length > 0) {
        setReqTab('headers');
      }
      if (closeModal) {
        setCurlModalOpen(false);
        setCurlDraft('');
      }
      pushToast({
        type: 'success',
        title: `已自动解析 cURL：${parsed.method} ${parsed.baseUrl.slice(0, 48)}`,
        detail: `${parsed.params.length} 个参数 · ${parsed.headers.length} 个请求头${parsed.authType !== 'none' ? ` · ${parsed.authType.toUpperCase()} 认证` : ''}`,
      });
    } catch (e) {
      pushToast({ type: 'error', title: 'cURL 解析失败', detail: String(e) });
    }
  };

  const buildFinalUrl = () => url.trim();

  const buildFinalHeaders = (): [string, string][] => {
    const hasCustomAuth =
      (authType === 'bearer' && !!authToken.trim()) ||
      (authType === 'basic' && !!(authUser || authPass));
    const list: [string, string][] = headers
      .filter((h) => h.enabled && h.key.trim() && !(hasCustomAuth && h.key.trim().toLowerCase() === 'authorization'))
      .map((h) => [h.key.trim(), h.value]);
    if (authType === 'bearer' && authToken.trim()) {
      list.push(['Authorization', `Bearer ${authToken.trim()}`]);
    } else if (authType === 'basic' && (authUser || authPass)) {
      list.push(['Authorization', `Basic ${utf8ToBase64(`${authUser}:${authPass}`)}`]);
    }
    return list;
  };

  const handleSend = async () => {
    if (!isTauriEnv()) {
      pushToast({ type: 'warning', title: '预览模式无法绕过浏览器 CORS，请在 WinOpsToolbox.exe 中发起真实请求' });
      return;
    }
    setLoading(true);
    try {
      const sendBody = method === 'GET' || method === 'HEAD' ? null : body;
      const res = await api.netHttpRequest({
        url: buildFinalUrl(),
        method,
        headers: buildFinalHeaders(),
        body: sendBody,
        timeoutSecs: 30,
      });
      setResp(res);
    } catch (e) {
      pushToast({ type: 'error', title: '请求失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  };

  const handleSave = () => {
    const name = window.prompt('输入接口名称：', url.replace(/^https?:\/\//, '').slice(0, 30));
    if (!name?.trim()) return;
    const item: SavedApiItem = {
      id: String(Date.now()),
      name: name.trim(),
      method,
      url,
      headers,
      body,
      authType,
      authToken,
      authUser,
      authPass,
    };
    const next = [item, ...savedList].slice(0, 40);
    setSavedList(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    pushToast({ type: 'success', title: `已保存接口「${item.name}」` });
  };

  const prettyResp = (() => {
    if (!resp?.body) return '';
    try { return JSON.stringify(JSON.parse(resp.body), null, 2); }
    catch { return resp.body; }
  })();

  const activeParamCount = params.filter((p) => p.enabled && p.key.trim()).length;
  const activeHeaderCount = headers.filter((h) => h.enabled && h.key.trim()).length;

  return (
    <div className="flex h-full min-h-0 gap-1.5 overflow-hidden">
      {/* Left Saved Requests */}
      <aside className="hidden md:flex shrink-0 flex-col rounded-lg overflow-hidden" style={{ width: apiListResize.width, background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        <div className="flex items-center justify-between px-3 py-2 text-[12px] font-semibold" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
          <span>收藏 / 历史 ({savedList.length})</span>
          <button onClick={handleSave} className="cursor-pointer opacity-75 hover:opacity-100" title="保存当前请求"><Bookmark size={13} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {savedList.map((item) => (
            <div
              key={item.id}
              onClick={() => {
                setMethod(item.method);
                setUrl(item.url);
                setParams(rowsFromTuples(splitUrlAndParams(item.url).params));
                setHeaders(item.headers.length > 0 ? item.headers : [{ ...EMPTY_ROW }]);
                setBody(item.body);
                setAuthType(item.authType ?? 'none');
                setAuthToken(item.authToken ?? '');
                setAuthUser(item.authUser ?? '');
                setAuthPass(item.authPass ?? '');
              }}
              className="group flex items-center gap-1.5 rounded px-2 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
            >
              <span className="font-mono text-[9.5px] font-bold w-10 shrink-0" style={{ color: METHOD_COLOR[item.method] }}>{item.method}</span>
              <span className="flex-1 truncate text-[11.5px]">{item.name}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const next = savedList.filter((x) => x.id !== item.id);
                  setSavedList(next);
                  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
                }}
                className="hidden group-hover:block text-red-400 cursor-pointer"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
          {savedList.length === 0 && (
            <div className="py-8 px-2 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
              点击「保存」收藏常用接口
            </div>
          )}
        </div>
      </aside>
      <ResizeHandle
        onMouseDown={apiListResize.onMouseDown}
        onDoubleClick={apiListResize.reset}
        className="hidden md:flex"
        showLine={false}
        title="左右拖拽调整收藏列表宽度（双击恢复默认）"
      />

      {/* Main Request / Response */}
      <div className="flex flex-1 flex-col min-w-0 min-h-0 gap-3">
        {/* URL Bar */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className="input-field px-2.5 py-2 font-mono text-[12.5px] font-bold"
            style={{ color: METHOD_COLOR[method] }}
          >
            {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
              <option key={m} value={m} style={{ color: METHOD_COLOR[m] }}>{m}</option>
            ))}
          </select>
          <input
            value={url}
            onChange={(e) => handleUrlChange(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text');
              if (isLikelyCurl(text)) {
                e.preventDefault();
                applyCurlText(text);
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleSend(); }}
            placeholder="粘贴 URL（?a=1 自动同步到 Params）或直接粘贴 cURL 命令自动解析"
            className="input-field flex-1 px-3 py-2 font-mono text-[12.5px]"
          />
          <button disabled={loading} onClick={() => void handleSend()} className="btn-accent flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-medium cursor-pointer whitespace-nowrap">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />} 发送
          </button>
          <button
            onClick={() => setCurlModalOpen(true)}
            className="btn-ghost flex items-center gap-1 px-2.5 py-2 text-[12px] cursor-pointer whitespace-nowrap"
            title="导入 cURL 命令"
          >
            <FileInput size={13} /> 导入
          </button>
          <button
            onClick={async () => {
              await copyToClipboard(buildCurlCommand(method, buildFinalUrl(), buildFinalHeaders(), body));
              pushToast({ type: 'success', title: '已复制 cURL 命令' });
            }}
            className="btn-ghost px-2.5 py-2 text-[12px] cursor-pointer whitespace-nowrap"
            title="复制为 cURL"
          >
            cURL
          </button>
          <button onClick={handleSave} className="btn-ghost p-2 cursor-pointer" title="收藏此接口">
            <Bookmark size={14} />
          </button>
        </div>

        {/* Request Config */}
        <div className="flex flex-col rounded-lg overflow-hidden h-52 shrink-0" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <div className="flex items-center gap-1 px-2 pt-1 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
            {([
              ['params', `Params${activeParamCount > 0 ? ` (${activeParamCount})` : ''}`],
              ['headers', `Headers${activeHeaderCount > 0 ? ` (${activeHeaderCount})` : ''}`],
              ['auth', authType !== 'none' ? `Auth · ${authType.toUpperCase()}` : 'Auth'],
              ['body', 'Body'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setReqTab(id)}
                className="px-3 py-1.5 text-[12px] cursor-pointer"
                style={{
                  color: reqTab === id ? 'var(--accent)' : 'var(--text-secondary)',
                  borderBottom: `2px solid ${reqTab === id ? 'var(--accent)' : 'transparent'}`,
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-auto p-2.5">
            {reqTab === 'params' && <KvEditor rows={params} onChange={handleParamsChange} />}
            {reqTab === 'headers' && <KvEditor rows={headers} onChange={setHeaders} />}
            {reqTab === 'auth' && (
              <div className="space-y-2.5 text-[12px] max-w-lg">
                <select value={authType} onChange={(e) => setAuthType(e.target.value as 'none' | 'bearer' | 'basic')} className="input-field px-2.5 py-1.5">
                  <option value="none">无认证 (No Auth)</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                </select>
                {authType === 'bearer' && (
                  <input value={authToken} onChange={(e) => setAuthToken(e.target.value)} placeholder="粘贴 JWT 或 API Token" className="input-field w-full px-3 py-1.5 font-mono" />
                )}
                {authType === 'basic' && (
                  <div className="flex gap-2">
                    <input value={authUser} onChange={(e) => setAuthUser(e.target.value)} placeholder="Username" className="input-field flex-1 px-3 py-1.5" />
                    <input type="password" value={authPass} onChange={(e) => setAuthPass(e.target.value)} placeholder="Password" className="input-field flex-1 px-3 py-1.5" />
                  </div>
                )}
              </div>
            )}
            {reqTab === 'body' && (
              <div className="flex h-full flex-col gap-1.5">
                <div className="flex justify-end">
                  <button
                    onClick={() => {
                      try { setBody(JSON.stringify(JSON.parse(body), null, 2)); }
                      catch { pushToast({ type: 'warning', title: 'JSON 格式无效' }); }
                    }}
                    className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
                  >
                    <Wand2 size={11} /> 美化 JSON
                  </button>
                </div>
                <textarea value={body} onChange={(e) => setBody(e.target.value)} className="input-field flex-1 w-full p-2 font-mono text-[12px] selectable resize-none" />
              </div>
            )}
          </div>
        </div>

        {/* Response Panel */}
        <div className="flex flex-1 flex-col min-h-0 rounded-lg overflow-hidden" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
            <div className="flex items-center gap-3 text-[12px]">
              {(['pretty', 'raw', 'headers'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setRespTab(t)}
                  className="cursor-pointer font-medium"
                  style={{ color: respTab === t ? 'var(--accent)' : 'var(--text-secondary)' }}
                >
                  {t === 'pretty' ? 'Pretty' : t === 'raw' ? 'Raw' : `Headers (${resp?.headers.length ?? 0})`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 text-[11.5px] font-mono">
              {resp && (
                <>
                  <span style={{ color: (resp.statusCode ?? 0) >= 200 && (resp.statusCode ?? 0) < 400 ? '#34d399' : '#f87171', fontWeight: 700 }}>
                    {resp.statusCode ?? 'ERR'} {resp.statusText}
                  </span>
                  <span>{resp.latencyMs} ms</span>
                  <span className="opacity-70">{formatBytes(resp.sizeBytes)}</span>
                  <button onClick={async () => { await copyToClipboard(resp.body); pushToast({ type: 'success', title: '已复制响应体' }); }} className="opacity-75 hover:opacity-100 cursor-pointer">
                    <Copy size={12} />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-auto p-3 selectable">
            {!resp ? (
              <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                通过 Rust 后端直发 HTTP/HTTPS 请求（无浏览器 CORS 限制），点击「发送」查看响应
              </div>
            ) : resp.error ? (
              <pre className="font-mono text-[12px] text-red-400 whitespace-pre-wrap">{resp.error}</pre>
            ) : respTab === 'headers' ? (
              <table className="data-table">
                <thead><tr><th>Header</th><th>Value</th></tr></thead>
                <tbody>
                  {resp.headers.map(([k, v], i) => (
                    <tr key={i}><td className="font-mono font-semibold">{k}</td><td className="font-mono break-all whitespace-normal">{v}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <pre className="font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all">
                {respTab === 'pretty' ? prettyResp : resp.body}
              </pre>
            )}
          </div>
        </div>
      </div>

      {/* cURL Import Modal */}
      {curlModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
          onClick={() => setCurlModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl p-5 shadow-2xl"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-lg)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-[15px] font-semibold">导入 cURL 命令</h3>
                <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  支持 Chrome DevTools / Postman / Apifox 复制的 Bash、CMD (^) 与 PowerShell (curl.exe) 格式；也可直接粘贴到 URL 输入框自动解析
                </p>
              </div>
              <button onClick={() => setCurlModalOpen(false)} className="opacity-60 hover:opacity-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <textarea
              autoFocus
              rows={9}
              value={curlDraft}
              onChange={(e) => setCurlDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && curlDraft.trim()) {
                  e.preventDefault();
                  applyCurlText(curlDraft, true);
                }
              }}
              placeholder={`curl -X POST 'https://api.example.com/v1/users?debug=1' \\\n  -H 'Authorization: Bearer your-token' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name":"alice"}'`}
              className="input-field w-full p-3 font-mono text-[12px] selectable resize-y"
            />
            <div className="mt-4 flex items-center justify-between">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                按 Ctrl+Enter 快速解析并填充
              </span>
              <div className="flex gap-2">
                <button onClick={() => setCurlModalOpen(false)} className="btn-ghost px-3.5 py-1.5 text-[12px] cursor-pointer">
                  取消
                </button>
                <button
                  disabled={!curlDraft.trim()}
                  onClick={() => applyCurlText(curlDraft, true)}
                  className="btn-accent px-4 py-1.5 text-[12px] font-medium cursor-pointer"
                >
                  解析并填充
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const KvEditor: React.FC<{ rows: KvRow[]; onChange: (rows: KvRow[]) => void }> = ({ rows, onChange }) => (
  <div className="space-y-1.5">
    {rows.map((r, i) => (
      <div key={i} className="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={r.enabled}
          onChange={(e) => onChange(rows.map((x, idx) => (idx === i ? { ...x, enabled: e.target.checked } : x)))}
          className="accent-[var(--accent)]"
        />
        <input
          value={r.key}
          onChange={(e) => onChange(rows.map((x, idx) => (idx === i ? { ...x, key: e.target.value } : x)))}
          placeholder="Key"
          className="input-field w-44 px-2 py-1 font-mono text-[12px]"
        />
        <input
          value={r.value}
          onChange={(e) => onChange(rows.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))}
          placeholder="Value"
          className="input-field flex-1 px-2 py-1 font-mono text-[12px]"
        />
        <button onClick={() => onChange(rows.filter((_, idx) => idx !== i))} className="text-red-400 opacity-65 hover:opacity-100 cursor-pointer">
          <Trash2 size={13} />
        </button>
      </div>
    ))}
    <button
      onClick={() => onChange([...rows, { enabled: true, key: '', value: '' }])}
      className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
    >
      <Plus size={11} /> 添加行
    </button>
  </div>
);
