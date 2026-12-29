import React, { useCallback, useEffect, useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import {
  Bookmark,
  Code2,
  Copy,
  FileInput,
  FolderOpen,
  History,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { copyToClipboard, formatBytes } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type {
  ApiEnv,
  ApiHistoryRecord,
  ApiRequestRecord,
  HttpFullResponse,
  MultipartField,
} from '@/lib/types';
import {
  buildCurlCommand,
  composeUrlWithParams,
  isLikelyCurl,
  parseCurlCommand,
  splitUrlAndParams,
  utf8ToBase64,
} from './utils';
import { interpolateEnvVars, jsonToTypedCode } from './extraUtils';

interface KvRow {
  enabled: boolean;
  key: string;
  value: string;
}

const LEGACY_STORAGE_KEY = 'winops_saved_apis_v1';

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

export const ApiClientTool: React.FC = () => {
  const { pushToast, openAiWithPrompt, patchAiToolBridge, setAiCodeTarget } = useAppStore();
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('https://httpbin.org/get');
  const [reqTab, setReqTab] = useState<'params' | 'headers' | 'auth' | 'body'>('params');
  const [respTab, setRespTab] = useState<'pretty' | 'raw' | 'headers'>('pretty');
  const [sideTab, setSideTab] = useState<'saved' | 'history'>('saved');

  const [params, setParams] = useState<KvRow[]>([{ ...EMPTY_ROW }]);
  const [headers, setHeaders] = useState<KvRow[]>([{ enabled: true, key: 'Content-Type', value: 'application/json' }]);
  const [authType, setAuthType] = useState<'none' | 'bearer' | 'basic'>('none');
  const [authToken, setAuthToken] = useState('');
  const [authUser, setAuthUser] = useState('');
  const [authPass, setAuthPass] = useState('');
  const [bodyType, setBodyType] = useState<'raw' | 'multipart'>('raw');
  const [body, setBody] = useState('{\n  "hello": "winops"\n}');
  const [multipartRows, setMultipartRows] = useState<MultipartField[]>([]);
  const [insecureTls, setInsecureTls] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resp, setResp] = useState<HttpFullResponse | null>(null);

  const [savedList, setSavedList] = useState<ApiRequestRecord[]>([]);
  const [historyList, setHistoryList] = useState<ApiHistoryRecord[]>([]);
  const [envs, setEnvs] = useState<ApiEnv[]>([]);
  const [activeEnvId, setActiveEnvId] = useState('');

  const [curlModalOpen, setCurlModalOpen] = useState(false);
  const [curlDraft, setCurlDraft] = useState('');
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envNameDraft, setEnvNameDraft] = useState('');
  const [envJsonDraft, setEnvJsonDraft] = useState('{\n  "baseUrl": "https://httpbin.org",\n  "token": ""\n}');
  const [codegenModal, setCodegenModal] = useState<{ lang: 'ts' | 'java' | 'go' | 'rust'; code: string } | null>(null);

  const apiListResize = useResizableWidth('winops_api_list_width_v1', 236, 160, 460, 'left');

  useEffect(() => {
    patchAiToolBridge({
      applyApiBody: (json: string) => {
        setReqTab('body');
        setBodyType('raw');
        setBody(json);
      },
    });
    return () => patchAiToolBridge({ applyApiBody: undefined });
  }, [patchAiToolBridge]);

  const loadAllFromDb = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const [reqs, hist, envList] = await Promise.all([
        api.apiListRequests(),
        api.apiListHistory(60),
        api.apiListEnvs(),
      ]);
      // One-time migration from legacy localStorage saved APIs
      if (reqs.length === 0) {
        try {
          const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
          if (legacyRaw) {
            const legacy = JSON.parse(legacyRaw) as { id: string; name: string; method: string; url: string; headers: KvRow[]; body: string; authType?: string; authToken?: string; authUser?: string; authPass?: string }[];
            for (const item of legacy) {
              await api.apiSaveRequest({
                id: '',
                collectionName: '已迁移',
                name: item.name,
                method: item.method,
                url: item.url,
                paramsJson: '[]',
                headersJson: JSON.stringify(item.headers ?? []),
                authType: item.authType ?? 'none',
                authToken: item.authToken ?? '',
                authUser: item.authUser ?? '',
                authPass: item.authPass ?? '',
                bodyType: 'raw',
                body: item.body ?? '',
                updatedAt: '',
              });
            }
            localStorage.removeItem(LEGACY_STORAGE_KEY);
            setSavedList(await api.apiListRequests());
          } else {
            setSavedList(reqs);
          }
        } catch {
          setSavedList(reqs);
        }
      } else {
        setSavedList(reqs);
      }
      setHistoryList(hist);
      setEnvs(envList);
      const act = envList.find((e) => e.isActive);
      if (act && !activeEnvId) setActiveEnvId(act.id);
    } catch (e) {
      pushToast({ type: 'error', title: '加载接口数据失败', detail: String(e) });
    }
  }, [activeEnvId, pushToast]);

  useEffect(() => {
    void loadAllFromDb();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeEnvVars = (): Record<string, string> => {
    const found = envs.find((e) => e.id === activeEnvId);
    if (!found) return {};
    try { return JSON.parse(found.varsJson) as Record<string, string>; }
    catch { return {}; }
  };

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
      setBodyType('raw');
      setBody(parsed.body);
      if (parsed.body && !['GET', 'HEAD'].includes(parsed.method)) setReqTab('body');
      else if (parsed.params.length > 0) setReqTab('params');
      else if (parsed.headers.length > 0) setReqTab('headers');
      if (closeModal) {
        setCurlModalOpen(false);
        setCurlDraft('');
      }
      pushToast({
        type: 'success',
        title: `已自动解析 cURL：${parsed.method} ${parsed.baseUrl.slice(0, 48)}`,
        detail: `${parsed.params.length} 个参数 · ${parsed.headers.length} 个请求头`,
      });
    } catch (e) {
      pushToast({ type: 'error', title: 'cURL 解析失败', detail: String(e) });
    }
  };

  const buildFinalHeaders = (vars: Record<string, string>): [string, string][] => {
    const hasCustomAuth =
      (authType === 'bearer' && !!authToken.trim()) ||
      (authType === 'basic' && !!(authUser || authPass));
    const list: [string, string][] = headers
      .filter((h) => h.enabled && h.key.trim() && !(hasCustomAuth && h.key.trim().toLowerCase() === 'authorization'))
      .map((h) => [interpolateEnvVars(h.key.trim(), vars), interpolateEnvVars(h.value, vars)]);
    if (authType === 'bearer' && authToken.trim()) {
      list.push(['Authorization', `Bearer ${interpolateEnvVars(authToken.trim(), vars)}`]);
    } else if (authType === 'basic' && (authUser || authPass)) {
      const u = interpolateEnvVars(authUser, vars);
      const p = interpolateEnvVars(authPass, vars);
      list.push(['Authorization', `Basic ${utf8ToBase64(`${u}:${p}`)}`]);
    }
    return list;
  };

  const handleSend = async () => {
    if (!isTauriEnv()) {
      pushToast({ type: 'warning', title: '预览模式无法绕过浏览器 CORS，请在 WinOpsToolbox.exe 中发起真实请求' });
      return;
    }
    const vars = activeEnvVars();
    const finalUrl = interpolateEnvVars(url.trim(), vars);
    const finalHeaders = buildFinalHeaders(vars);
    const finalBody =
      method === 'GET' || method === 'HEAD' || bodyType === 'multipart'
        ? null
        : interpolateEnvVars(body, vars);
    const mpFields =
      bodyType === 'multipart' && method !== 'GET' && method !== 'HEAD'
        ? multipartRows.map((f) => ({ ...f, value: f.isFile ? f.value : interpolateEnvVars(f.value, vars) }))
        : [];
    setLoading(true);
    try {
      const res = await api.netHttpRequest({
        url: finalUrl,
        method,
        headers: finalHeaders,
        body: finalBody,
        timeoutSecs: 30,
        insecureTls,
        multipartFields: mpFields,
        recordHistory: true,
        requestJson: JSON.stringify({ method, url, params, headers, authType, authToken, authUser, authPass, bodyType, body }),
      });
      setResp(res);
      setHistoryList(await api.apiListHistory(60));
    } catch (e) {
      pushToast({ type: 'error', title: '请求失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    const name = window.prompt('输入接口名称：', url.replace(/^https?:\/\//, '').slice(0, 32));
    if (!name?.trim()) return;
    const col = window.prompt('所属集合分组：', '默认集合') || '默认集合';
    if (!isTauriEnv()) return;
    try {
      await api.apiSaveRequest({
        id: '',
        collectionName: col.trim(),
        name: name.trim(),
        method,
        url,
        paramsJson: JSON.stringify(params),
        headersJson: JSON.stringify(headers),
        authType,
        authToken,
        authUser,
        authPass,
        bodyType,
        body,
        updatedAt: '',
      });
      setSavedList(await api.apiListRequests());
      pushToast({ type: 'success', title: `已保存至 SQLite 集合「${col.trim()}」` });
    } catch (e) {
      pushToast({ type: 'error', title: '保存失败', detail: String(e) });
    }
  };

  const restoreRequest = (obj: {
    method: string;
    url: string;
    params?: KvRow[];
    headers?: KvRow[];
    authType?: string;
    authToken?: string;
    authUser?: string;
    authPass?: string;
    bodyType?: string;
    body?: string;
  }) => {
    setMethod(obj.method);
    setUrl(obj.url);
    setParams(obj.params && obj.params.length > 0 ? obj.params : rowsFromTuples(splitUrlAndParams(obj.url).params));
    setHeaders(obj.headers && obj.headers.length > 0 ? obj.headers : [{ ...EMPTY_ROW }]);
    setAuthType((obj.authType as 'none' | 'bearer' | 'basic') ?? 'none');
    setAuthToken(obj.authToken ?? '');
    setAuthUser(obj.authUser ?? '');
    setAuthPass(obj.authPass ?? '');
    setBodyType((obj.bodyType as 'raw' | 'multipart') ?? 'raw');
    setBody(obj.body ?? '');
  };

  const prettyResp = (() => {
    if (!resp?.body) return '';
    try { return JSON.stringify(JSON.parse(resp.body), null, 2); }
    catch { return resp.body; }
  })();

  const openCodegen = (lang: 'ts' | 'java' | 'go' | 'rust') => {
    if (!resp?.body) return;
    try {
      setCodegenModal({ lang, code: jsonToTypedCode(resp.body, lang, 'ApiResponse') });
    } catch (e) {
      pushToast({ type: 'warning', title: '响应体不是可生成代码的 JSON 对象', detail: String(e) });
    }
  };

  const collections = Array.from(new Set(savedList.map((x) => x.collectionName || '默认集合')));
  const activeParamCount = params.filter((p) => p.enabled && p.key.trim()).length;
  const activeHeaderCount = headers.filter((h) => h.enabled && h.key.trim()).length;

  return (
    <div className="flex h-full min-h-0 gap-1.5 overflow-hidden">
      {/* Left SQLite Collections / History */}
      <aside className="hidden md:flex shrink-0 flex-col rounded-lg overflow-hidden" style={{ width: apiListResize.width, background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        <div className="flex items-center justify-between px-2 py-1.5 text-[11.5px]" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
          <div className="flex items-center gap-1">
            <button onClick={() => setSideTab('saved')} className="px-2 py-0.5 rounded cursor-pointer" style={{ background: sideTab === 'saved' ? 'var(--accent-soft)' : 'transparent', color: sideTab === 'saved' ? 'var(--accent)' : 'var(--text-secondary)' }}>
              集合 ({savedList.length})
            </button>
            <button onClick={() => setSideTab('history')} className="px-2 py-0.5 rounded cursor-pointer flex items-center gap-1" style={{ background: sideTab === 'history' ? 'var(--accent-soft)' : 'transparent', color: sideTab === 'history' ? 'var(--accent)' : 'var(--text-secondary)' }}>
              <History size={11} /> 历史
            </button>
          </div>
          {sideTab === 'saved' ? (
            <button onClick={() => void handleSave()} className="cursor-pointer opacity-75 hover:opacity-100" title="保存当前请求"><Bookmark size={13} /></button>
          ) : (
            <button onClick={async () => { await api.apiClearHistory(); setHistoryList([]); }} className="cursor-pointer opacity-70 hover:text-red-400" title="清空历史"><Trash2 size={12} /></button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
          {sideTab === 'saved' ? (
            collections.length === 0 ? (
              <div className="py-8 px-2 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>点击「保存」写入 SQLite 集合</div>
            ) : collections.map((col) => (
              <div key={col} className="space-y-0.5">
                <div className="px-1.5 text-[10px] font-semibold uppercase opacity-55">{col}</div>
                {savedList.filter((x) => (x.collectionName || '默认集合') === col).map((item) => (
                  <div
                    key={item.id}
                    onClick={() => {
                      let pRows: KvRow[] = [];
                      let hRows: KvRow[] = [];
                      try { pRows = JSON.parse(item.paramsJson) as KvRow[]; } catch { /* ignore */ }
                      try { hRows = JSON.parse(item.headersJson) as KvRow[]; } catch { /* ignore */ }
                      restoreRequest({ ...item, params: pRows, headers: hRows });
                    }}
                    className="group flex items-center gap-1.5 rounded px-2 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                  >
                    <span className="font-mono text-[9.5px] font-bold w-10 shrink-0" style={{ color: METHOD_COLOR[item.method] }}>{item.method}</span>
                    <span className="flex-1 truncate text-[11.5px]">{item.name}</span>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.apiDeleteRequest(item.id);
                        setSavedList(await api.apiListRequests());
                      }}
                      className="hidden group-hover:block text-red-400 cursor-pointer"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            ))
          ) : (
            historyList.map((h) => (
              <div
                key={h.id}
                onClick={() => {
                  try { restoreRequest(JSON.parse(h.requestJson)); }
                  catch { setMethod(h.method); setUrl(h.url); }
                }}
                className="rounded px-2 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
              >
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[9.5px] font-bold w-9 shrink-0" style={{ color: METHOD_COLOR[h.method] }}>{h.method}</span>
                  <span className="flex-1 truncate font-mono text-[10.5px]">{h.url}</span>
                </div>
                <div className="flex justify-between text-[9.5px] opacity-60 mt-0.5 font-mono">
                  <span>{h.statusCode ?? 'ERR'}</span>
                  <span>{h.latencyMs}ms</span>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
      <ResizeHandle
        onMouseDown={apiListResize.onMouseDown}
        onDoubleClick={apiListResize.reset}
        className="hidden md:flex"
        showLine={false}
        title="左右拖拽调整集合列表宽度（双击恢复默认）"
      />

      {/* Main Request / Response */}
      <div className="flex flex-1 flex-col min-w-0 min-h-0 gap-2.5">
        {/* Env & TLS bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11.5px]">
          <div className="flex items-center gap-1.5">
            <span style={{ color: 'var(--text-secondary)' }}>环境：</span>
            <select
              value={activeEnvId}
              onChange={(e) => setActiveEnvId(e.target.value)}
              className="input-field px-2 py-0.5 text-[11.5px]"
            >
              <option value="">无环境变量</option>
              {envs.map((ev) => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
            </select>
            <button onClick={() => setEnvModalOpen(true)} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer">+ 管理环境</button>
            <span className="hidden xl:inline opacity-55">支持 {'{{baseUrl}}'} 变量替换</span>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer opacity-85" title="调试本地自签名 HTTPS 接口时可勾选">
            <input type="checkbox" checked={insecureTls} onChange={(e) => setInsecureTls(e.target.checked)} className="accent-[var(--accent)]" />
            <ShieldAlert size={12} className={insecureTls ? 'text-amber-400' : 'opacity-60'} />
            <span>忽略自签名证书</span>
          </label>
        </div>

        {/* URL Bar */}
        <div className="flex items-center gap-2 shrink-0">
          <select value={method} onChange={(e) => setMethod(e.target.value)} className="input-field px-2.5 py-2 font-mono text-[12.5px] font-bold" style={{ color: METHOD_COLOR[method] }}>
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
            placeholder="粘贴 URL（?a=1 同步 Params）或直接粘贴 cURL 自动解析"
            className="input-field flex-1 px-3 py-2 font-mono text-[12.5px]"
          />
          <button disabled={loading} onClick={() => void handleSend()} className="btn-accent flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-medium cursor-pointer whitespace-nowrap">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />} 发送
          </button>
          <button onClick={() => setCurlModalOpen(true)} className="btn-ghost flex items-center gap-1 px-2.5 py-2 text-[12px] cursor-pointer whitespace-nowrap" title="导入 cURL">
            <FileInput size={13} /> 导入
          </button>
          <button
            onClick={async () => {
              const vars = activeEnvVars();
              await copyToClipboard(buildCurlCommand(method, interpolateEnvVars(url, vars), buildFinalHeaders(vars), body));
              pushToast({ type: 'success', title: '已复制 cURL 命令' });
            }}
            className="btn-ghost px-2.5 py-2 text-[12px] cursor-pointer whitespace-nowrap"
          >
            cURL
          </button>
          <button onClick={() => void handleSave()} className="btn-ghost p-2 cursor-pointer" title="保存至 SQLite 集合">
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
              ['body', bodyType === 'multipart' ? `Body (Form)` : 'Body'],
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
                {authType === 'bearer' && <input value={authToken} onChange={(e) => setAuthToken(e.target.value)} placeholder="JWT 或 {{token}}" className="input-field w-full px-3 py-1.5 font-mono" />}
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
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[11.5px]">
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input type="radio" checked={bodyType === 'raw'} onChange={() => setBodyType('raw')} /> Raw / JSON
                    </label>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input type="radio" checked={bodyType === 'multipart'} onChange={() => setBodyType('multipart')} /> multipart/form-data（文件上传）
                    </label>
                  </div>
                  {bodyType === 'raw' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setAiCodeTarget('api-body');
                          openAiWithPrompt(
                            `请为接口 \`${method} ${url}\` 生成一份符合实际业务的合法 JSON Mock 请求体（放在 \`\`\`json 代码块中）。当前请求体参考：\n\`\`\`json\n${body.slice(0, 1500)}\n\`\`\`\n补充说明或字段要求：`,
                            false,
                          );
                        }}
                        className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
                        style={{ color: 'var(--accent)' }}
                        title="用 AI 生成 Mock JSON 请求体"
                      >
                        <Sparkles size={11} /> AI 造 Mock
                      </button>
                      <button onClick={() => { try { setBody(JSON.stringify(JSON.parse(body), null, 2)); } catch { pushToast({ type: 'warning', title: 'JSON 格式无效' }); } }} className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer">
                        <Wand2 size={11} /> 美化 JSON
                      </button>
                    </div>
                  )}
                </div>
                {bodyType === 'raw' ? (
                  <textarea value={body} onChange={(e) => setBody(e.target.value)} className="input-field flex-1 w-full p-2 font-mono text-[12px] selectable resize-none" />
                ) : (
                  <div className="space-y-1.5 overflow-auto">
                    {multipartRows.map((f, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input value={f.name} onChange={(e) => setMultipartRows(multipartRows.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} placeholder="字段名" className="input-field w-36 px-2 py-1 font-mono text-[11.5px]" />
                        <select value={f.isFile ? 'file' : 'text'} onChange={(e) => setMultipartRows(multipartRows.map((x, i) => (i === idx ? { ...x, isFile: e.target.value === 'file', value: '' } : x)))} className="input-field px-2 py-1 text-[11px]">
                          <option value="text">文本</option>
                          <option value="file">文件</option>
                        </select>
                        <input value={f.value} onChange={(e) => setMultipartRows(multipartRows.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))} placeholder={f.isFile ? '本地文件路径' : '值'} className="input-field flex-1 px-2 py-1 font-mono text-[11.5px]" />
                        {f.isFile && (
                          <button
                            onClick={async () => {
                              const p = await openFileDialog();
                              if (typeof p === 'string') setMultipartRows(multipartRows.map((x, i) => (i === idx ? { ...x, value: p } : x)));
                            }}
                            className="btn-ghost p-1 cursor-pointer"
                          >
                            <FolderOpen size={12} />
                          </button>
                        )}
                        <button onClick={() => setMultipartRows(multipartRows.filter((_, i) => i !== idx))} className="text-red-400 cursor-pointer"><Trash2 size={12} /></button>
                      </div>
                    ))}
                    <button onClick={() => setMultipartRows([...multipartRows, { name: '', value: '', isFile: false }])} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer">+ 添加表单项</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Response Panel */}
        <div className="flex flex-1 flex-col min-h-0 rounded-lg overflow-hidden" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
            <div className="flex items-center gap-3 text-[12px]">
              {(['pretty', 'raw', 'headers'] as const).map((t) => (
                <button key={t} onClick={() => setRespTab(t)} className="cursor-pointer font-medium" style={{ color: respTab === t ? 'var(--accent)' : 'var(--text-secondary)' }}>
                  {t === 'pretty' ? 'Pretty' : t === 'raw' ? 'Raw' : `Headers (${resp?.headers.length ?? 0})`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              {resp && (
                <>
                  <button
                    onClick={() => {
                      const rawContent = resp.error ? `请求错误: ${resp.error}` : resp.body.slice(0, 4000);
                      const trunc = !resp.error && resp.body.length > 4000 ? '\n（已截取前 4000 字符）' : '';
                      openAiWithPrompt(
                        `请分析以下接口响应（\`${method} ${url}\` | 状态: ${resp.statusCode ?? 'ERR'} ${resp.statusText} | 耗时: ${resp.latencyMs} ms），说明数据结构/报错原因及排查建议：\n\`\`\`\n${rawContent}\n\`\`\`${trunc}`,
                        true,
                      );
                    }}
                    className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-sans cursor-pointer whitespace-nowrap"
                    style={{ color: 'var(--accent)' }}
                    title="让 AI 分析当前响应体或报错原因"
                  >
                    <Sparkles size={11} /> AI 分析响应
                  </button>
                  {resp.body && (
                    <div className="hidden sm:flex items-center gap-1 mr-1">
                      <Code2 size={12} className="opacity-60" />
                      {(['ts', 'java', 'go', 'rust'] as const).map((l) => (
                        <button key={l} onClick={() => openCodegen(l)} className="btn-ghost px-1.5 py-0.5 text-[10px] uppercase cursor-pointer">
                          {l}
                        </button>
                      ))}
                    </div>
                  )}
                  <span style={{ color: (resp.statusCode ?? 0) >= 200 && (resp.statusCode ?? 0) < 400 ? '#34d399' : '#f87171', fontWeight: 700 }}>
                    {resp.statusCode ?? 'ERR'} {resp.statusText}
                  </span>
                  <span>{resp.latencyMs} ms</span>
                  <span className="opacity-70">{formatBytes(resp.sizeBytes)}</span>
                  <button onClick={async () => { await copyToClipboard(resp.body); pushToast({ type: 'success', title: '已复制响应体' }); }} className="opacity-75 hover:opacity-100 cursor-pointer"><Copy size={12} /></button>
                </>
              )}
            </div>
          </div>
          <div className="flex-1 overflow-auto p-3 selectable">
            {!resp ? (
              <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                通过 Rust 后端直发 HTTP/HTTPS 请求（无 CORS 限制），支持变量替换、文件上传与一键生成 TS/Java/Go/Rust 代码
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
              <pre className="font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all">{respTab === 'pretty' ? prettyResp : resp.body}</pre>
            )}
          </div>
        </div>
      </div>

      {/* cURL Import Modal */}
      {curlModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }} onClick={() => setCurlModalOpen(false)}>
          <div className="w-full max-w-2xl p-5 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[15px] font-semibold">导入 cURL 命令</h3>
              <button onClick={() => setCurlModalOpen(false)} className="cursor-pointer"><X size={16} /></button>
            </div>
            <textarea autoFocus rows={8} value={curlDraft} onChange={(e) => setCurlDraft(e.target.value)} className="input-field w-full p-3 font-mono text-[12px] selectable" placeholder="粘贴 Bash / CMD (^) / PowerShell curl.exe 命令..." />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setCurlModalOpen(false)} className="btn-ghost px-3.5 py-1.5 text-[12px] cursor-pointer">取消</button>
              <button disabled={!curlDraft.trim()} onClick={() => applyCurlText(curlDraft, true)} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">解析并填充</button>
            </div>
          </div>
        </div>
      )}

      {/* Environment Manager Modal */}
      {envModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setEnvModalOpen(false)}>
          <div className="w-full max-w-lg p-5 shadow-2xl space-y-3" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-[14.5px] font-semibold">环境变量管理</h3>
              <button onClick={() => setEnvModalOpen(false)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {envs.map((ev) => (
                <div key={ev.id} className="flex items-center gap-1 rounded px-2 py-1 text-[11.5px]" style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)' }}>
                  <button onClick={() => { setActiveEnvId(ev.id); setEnvNameDraft(ev.name); setEnvJsonDraft(ev.varsJson); }} className="cursor-pointer">{ev.name}</button>
                  <button onClick={async () => { await api.apiDeleteEnv(ev.id); setEnvs(await api.apiListEnvs()); }} className="text-red-400 cursor-pointer"><Trash2 size={10} /></button>
                </div>
              ))}
            </div>
            <input value={envNameDraft} onChange={(e) => setEnvNameDraft(e.target.value)} placeholder="环境名称（如 DEV / PROD）" className="input-field w-full px-3 py-1.5 text-[12px]" />
            <textarea rows={6} value={envJsonDraft} onChange={(e) => setEnvJsonDraft(e.target.value)} className="input-field w-full p-2.5 font-mono text-[12px] selectable" />
            <div className="flex justify-end gap-2">
              <button onClick={() => setEnvModalOpen(false)} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">关闭</button>
              <button
                onClick={async () => {
                  if (!envNameDraft.trim()) return;
                  try {
                    JSON.parse(envJsonDraft);
                    const saved = await api.apiSaveEnv(null, envNameDraft.trim(), envJsonDraft, true);
                    setEnvs(await api.apiListEnvs());
                    setActiveEnvId(saved.id);
                    setEnvNameDraft('');
                    pushToast({ type: 'success', title: `已保存环境「${saved.name}」` });
                  } catch (e) {
                    pushToast({ type: 'error', title: '环境 JSON 格式错误', detail: String(e) });
                  }
                }}
                className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer"
              >
                保存环境
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Codegen Modal */}
      {codegenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)' }} onClick={() => setCodegenModal(null)}>
          <div className="w-full max-w-2xl p-5 shadow-2xl flex flex-col gap-3" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-[14.5px] font-semibold">响应 JSON → {codegenModal.lang.toUpperCase()} 结构体</h3>
              <div className="flex items-center gap-2">
                <button onClick={async () => { await copyToClipboard(codegenModal.code); pushToast({ type: 'success', title: '已复制生成代码' }); }} className="btn-accent px-3 py-1 text-[11.5px] cursor-pointer">复制</button>
                <button onClick={() => setCodegenModal(null)} className="cursor-pointer"><X size={15} /></button>
              </div>
            </div>
            <pre className="max-h-[65vh] overflow-auto rounded-lg p-3 font-mono text-[12px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              {codegenModal.code}
            </pre>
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
        <input type="checkbox" checked={r.enabled} onChange={(e) => onChange(rows.map((x, idx) => (idx === i ? { ...x, enabled: e.target.checked } : x)))} className="accent-[var(--accent)]" />
        <input value={r.key} onChange={(e) => onChange(rows.map((x, idx) => (idx === i ? { ...x, key: e.target.value } : x)))} placeholder="Key" className="input-field w-44 px-2 py-1 font-mono text-[12px]" />
        <input value={r.value} onChange={(e) => onChange(rows.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))} placeholder="Value" className="input-field flex-1 px-2 py-1 font-mono text-[12px]" />
        <button onClick={() => onChange(rows.filter((_, idx) => idx !== i))} className="text-red-400 opacity-65 hover:opacity-100 cursor-pointer"><Trash2 size={13} /></button>
      </div>
    ))}
    <button onClick={() => onChange([...rows, { enabled: true, key: '', value: '' }])} className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"><Plus size={11} /> 添加行</button>
  </div>
);
