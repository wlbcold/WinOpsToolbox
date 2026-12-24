import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, Clock, Copy, Fingerprint, ShieldCheck } from 'lucide-react';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import {
  base64ToUtf8,
  decodeJwtLocal,
  generateUuidV4,
  parseQueryParams,
  parseTimestampAuto,
  utf8ToBase64,
} from './utils';

export const Base64Tool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [input, setInput] = useState('WinOps Toolbox 运维工具箱');
  const [output, setOutput] = useState('');
  const [urlSafe, setUrlSafe] = useState(false);

  const encode = () => {
    try { setOutput(utf8ToBase64(input, urlSafe)); }
    catch (e) { pushToast({ type: 'error', title: '编码失败', detail: String(e) }); }
  };
  const decode = () => {
    try { setOutput(base64ToUtf8(input)); }
    catch (e) { pushToast({ type: 'error', title: '解码失败', detail: String(e) }); }
  };

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={encode} className="btn-accent px-3.5 py-1.5 text-[12px] cursor-pointer">Base64 编码</button>
        <button onClick={decode} className="btn-ghost px-3.5 py-1.5 text-[12px] cursor-pointer">Base64 解码</button>
        <label className="flex items-center gap-1.5 text-[12px] ml-2 cursor-pointer">
          <input type="checkbox" checked={urlSafe} onChange={(e) => setUrlSafe(e.target.checked)} className="accent-[var(--accent)]" />
          URL-Safe（替换 +/=）
        </label>
        <button onClick={() => { setInput(output); setOutput(input); }} className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <ArrowRightLeft size={12} /> 交换
        </button>
        <button onClick={async () => { await copyToClipboard(output); pushToast({ type: 'success', title: '已复制' }); }} className="ml-auto btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Copy size={12} /> 复制
        </button>
      </div>
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} className="input-field p-3 font-mono text-[12.5px] selectable resize-none" placeholder="输入原文或 Base64 字符串（完整支持中文 UTF-8）" />
        <textarea readOnly value={output} className="input-field p-3 font-mono text-[12.5px] selectable resize-none" placeholder="输出结果..." />
      </div>
    </div>
  );
};

export const UrlTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [input, setInput] = useState('https://example.com/search?q=运维工具箱&page=1&env=prod');
  const [output, setOutput] = useState('');
  const [mode, setMode] = useState<'component' | 'uri'>('component');

  const queryPairs = parseQueryParams(input);

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setOutput(mode === 'component' ? encodeURIComponent(input) : encodeURI(input))} className="btn-accent px-3.5 py-1.5 text-[12px] cursor-pointer">URL 编码</button>
        <button
          onClick={() => {
            try { setOutput(mode === 'component' ? decodeURIComponent(input) : decodeURI(input)); }
            catch (e) { pushToast({ type: 'error', title: '解码失败', detail: String(e) }); }
          }}
          className="btn-ghost px-3.5 py-1.5 text-[12px] cursor-pointer"
        >
          URL 解码
        </button>
        <select value={mode} onChange={(e) => setMode(e.target.value as 'component' | 'uri')} className="input-field px-2.5 py-1.5 text-[12px]">
          <option value="component">encodeURIComponent（参数级）</option>
          <option value="uri">encodeURI（完整 URL 级）</option>
        </select>
        <button onClick={async () => { await copyToClipboard(output); pushToast({ type: 'success', title: '已复制' }); }} className="ml-auto btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Copy size={12} /> 复制
        </button>
      </div>
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} className="input-field p-3 font-mono text-[12.5px] selectable resize-none" />
        <textarea readOnly value={output} className="input-field p-3 font-mono text-[12.5px] selectable resize-none" />
      </div>
      {queryPairs.length > 0 && (
        <div className="h-44 shrink-0 overflow-auto rounded-lg border" style={{ borderColor: 'var(--border)', background: 'var(--bg-editor)' }}>
          <table className="data-table">
            <thead><tr><th className="w-56">Query 参数名</th><th>解码后值</th></tr></thead>
            <tbody>
              {queryPairs.map(([k, v], i) => (
                <tr key={i}><td className="font-mono font-semibold selectable">{k}</td><td className="font-mono selectable">{v}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const JwtTool: React.FC = () => {
  const [token, setToken] = useState(
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhZG1pbiIsIm5hbWUiOiJXaW5PcHMiLCJyb2xlIjoic3JlIiwiaWF0IjoxNzM1MDAwMDAwLCJleHAiOjIxMDAwMDAwMDB9.sample-signature-not-verified',
  );
  let decoded: ReturnType<typeof decodeJwtLocal> | null = null;
  let err = '';
  if (token.trim()) {
    try { decoded = decodeJwtLocal(token); }
    catch (e) { err = String(e); }
  }

  return (
    <div className="flex h-full flex-col min-h-0 gap-3 overflow-y-auto">
      <div className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
        <ShieldCheck size={14} className="text-emerald-400" />
        纯本地离线解析，Token 绝不离开本机或上传到任何服务器。
      </div>
      <textarea value={token} onChange={(e) => setToken(e.target.value)} rows={4} className="input-field p-3 font-mono text-[12px] selectable resize-none shrink-0" placeholder="粘贴 JWT Token（支持带 Bearer 前缀）" />
      {err && <div className="rounded-md bg-red-500/12 border border-red-500/40 px-3 py-2 text-[12px] text-red-300">{err}</div>}
      {decoded && (
        <>
          <div className="flex flex-wrap gap-3 text-[12px]">
            {decoded.isExpired !== null && (
              <span className={`rounded-full px-2.5 py-0.5 font-semibold ${decoded.isExpired ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                {decoded.isExpired ? '已过期' : '有效期内'}
              </span>
            )}
            {decoded.iatIso && <span className="font-mono opacity-80">签发(iat): {decoded.iatIso}</span>}
            {decoded.nbfIso && <span className="font-mono opacity-80">生效(nbf): {decoded.nbfIso}</span>}
            {decoded.expIso && <span className="font-mono opacity-80">过期(exp): {decoded.expIso}</span>}
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 flex-1 min-h-[200px]">
            <div className="flex flex-col gap-1">
              <span className="text-[11.5px] font-semibold" style={{ color: 'var(--accent)' }}>Header</span>
              <pre className="flex-1 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                {JSON.stringify(decoded.header, null, 2)}
              </pre>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11.5px] font-semibold text-emerald-400">Payload</span>
              <pre className="flex-1 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                {JSON.stringify(decoded.payload, null, 2)}
              </pre>
            </div>
          </div>
          <div className="rounded-lg p-2.5 font-mono text-[11px] break-all selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
            Signature: {decoded.signature}
          </div>
        </>
      )}
    </div>
  );
};

export const TimestampTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [dateInput, setDateInput] = useState(() => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  });
  const [tsResult, setTsResult] = useState<{ local: string; utc: string; iso: string; unit: string } | null>(null);
  const [dateResult, setDateResult] = useState<{ s: number; ms: number } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const convertTs = (raw = tsInput) => {
    try {
      const { ms, unit } = parseTimestampAuto(raw);
      const d = new Date(ms);
      setTsResult({
        local: d.toLocaleString('zh-CN', { hour12: false }),
        utc: d.toUTCString(),
        iso: d.toISOString(),
        unit: unit === 's' ? '10 位秒级' : '13 位毫秒级',
      });
    } catch (e) {
      pushToast({ type: 'error', title: String(e) });
    }
  };

  const convertDate = (raw = dateInput) => {
    const normalized = raw.trim().replace(/-/g, '/');
    const ms = new Date(normalized).getTime();
    if (Number.isNaN(ms)) {
      pushToast({ type: 'error', title: '日期格式无效，示例：2026-12-24 14:30:00' });
      return;
    }
    setDateResult({ s: Math.floor(ms / 1000), ms });
  };

  return (
    <div className="space-y-4 overflow-y-auto h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg p-4" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2.5">
          <Clock size={18} style={{ color: 'var(--accent)' }} />
          <div>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>当前 Unix 时间戳</div>
            <div className="flex flex-wrap items-center gap-4 mt-0.5 font-mono">
              <button onClick={() => { copyToClipboard(String(Math.floor(nowMs / 1000))); pushToast({ type: 'success', title: '已复制秒级时间戳' }); }} className="text-[18px] font-bold hover:text-[var(--accent)] cursor-pointer">
                {Math.floor(nowMs / 1000)} <span className="text-[11px] font-normal opacity-60">秒</span>
              </button>
              <button onClick={() => { copyToClipboard(String(nowMs)); pushToast({ type: 'success', title: '已复制毫秒级时间戳' }); }} className="text-[16px] font-semibold opacity-85 hover:text-[var(--accent)] cursor-pointer">
                {nowMs} <span className="text-[11px] font-normal opacity-60">毫秒</span>
              </button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            ['今天 0 点', () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }],
            ['昨天 0 点', () => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(0, 0, 0, 0); return d.getTime(); }],
            ['7 天前', () => Date.now() - 7 * 86400 * 1000],
          ].map(([label, fn]) => (
            <button
              key={label as string}
              onClick={() => {
                const v = String(Math.floor((fn as () => number)() / 1000));
                setTsInput(v);
                convertTs(v);
              }}
              className="btn-ghost px-2.5 py-1 text-[11.5px] cursor-pointer"
            >
              {label as string}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg p-4 space-y-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <h3 className="text-[13.5px] font-semibold">时间戳 → 日期时间</h3>
          <div className="flex gap-2">
            <input value={tsInput} onChange={(e) => setTsInput(e.target.value)} className="input-field flex-1 px-3 py-1.5 font-mono text-[13px]" placeholder="自动识别 10 位秒 / 13 位毫秒" />
            <button onClick={() => convertTs()} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">转换</button>
          </div>
          {tsResult && (
            <div className="space-y-1.5 text-[12.5px] font-mono pt-1 selectable">
              <div>识别类型：<span style={{ color: 'var(--accent)' }}>{tsResult.unit}</span></div>
              <div>本地时间：<strong>{tsResult.local}</strong></div>
              <div>UTC 时间：{tsResult.utc}</div>
              <div>ISO 8601：{tsResult.iso}</div>
            </div>
          )}
        </div>

        <div className="rounded-lg p-4 space-y-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <h3 className="text-[13.5px] font-semibold">日期时间 → 时间戳</h3>
          <div className="flex gap-2">
            <input value={dateInput} onChange={(e) => setDateInput(e.target.value)} className="input-field flex-1 px-3 py-1.5 font-mono text-[13px]" placeholder="2026-12-24 14:30:00" />
            <button onClick={() => convertDate()} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">转换</button>
          </div>
          {dateResult && (
            <div className="space-y-1.5 text-[12.5px] font-mono pt-1 selectable">
              <div>秒级（10 位）：<strong style={{ color: 'var(--accent)' }}>{dateResult.s}</strong></div>
              <div>毫秒（13 位）：<strong>{dateResult.ms}</strong></div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const UuidTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [count, setCount] = useState(5);
  const [upper, setUpper] = useState(false);
  const [noDash, setNoDash] = useState(false);
  const [quoteSql, setQuoteSql] = useState(false);
  const [list, setList] = useState<string[]>(() => Array.from({ length: 5 }, generateUuidV4));

  const regenerate = (n = count) => setList(Array.from({ length: Math.max(1, Math.min(200, n)) }, generateUuidV4));

  const formatted = list.map((id) => {
    let v = id;
    if (noDash) v = v.replace(/-/g, '');
    if (upper) v = v.toUpperCase();
    return v;
  });
  const outputText = quoteSql ? formatted.map((x) => `'${x}'`).join(',\n') : formatted.join('\n');

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-[12px]">
          <Fingerprint size={14} style={{ color: 'var(--accent)' }} />
          数量
          <input type="number" min={1} max={200} value={count} onChange={(e) => setCount(Number(e.target.value))} className="input-field w-20 px-2 py-1 font-mono" />
        </div>
        <button onClick={() => regenerate()} className="btn-accent px-3.5 py-1.5 text-[12px] cursor-pointer">批量生成 UUID v4</button>
        <label className="flex items-center gap-1.5 text-[12px] cursor-pointer"><input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} className="accent-[var(--accent)]" />大写</label>
        <label className="flex items-center gap-1.5 text-[12px] cursor-pointer"><input type="checkbox" checked={noDash} onChange={(e) => setNoDash(e.target.checked)} className="accent-[var(--accent)]" />去横线</label>
        <label className="flex items-center gap-1.5 text-[12px] cursor-pointer"><input type="checkbox" checked={quoteSql} onChange={(e) => setQuoteSql(e.target.checked)} className="accent-[var(--accent)]" />SQL 引号逗号</label>
        <button onClick={async () => { await copyToClipboard(outputText); pushToast({ type: 'success', title: `已复制 ${formatted.length} 个 UUID` }); }} className="ml-auto btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Copy size={12} /> 复制全部
        </button>
      </div>
      <textarea readOnly value={outputText} className="input-field flex-1 w-full p-3 font-mono text-[13px] leading-7 selectable resize-none" />
    </div>
  );
};
