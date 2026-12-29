import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowRightLeft,
  CalendarClock,
  Copy,
  Download,
  GitCompare,
  KeyRound,
  Network,
  QrCode,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { copyToClipboard, downloadTextFile } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import {
  calcIpv4Cidr,
  computeLineDiff,
  convertStructuredData,
  generateStrongPassword,
  md5Hex,
  parseCronSchedule,
  type DataFormat,
} from './extraUtils';

// ---------- 1. Diff Tool ----------

export const DiffTool: React.FC = () => {
  const openAiWithPrompt = useAppStore((s) => s.openAiWithPrompt);
  const [left, setLeft] = useState('{\n  "host": "127.0.0.1",\n  "port": 3306,\n  "timeout": 5\n}');
  const [right, setRight] = useState('{\n  "host": "10.0.0.8",\n  "port": 3306,\n  "timeout": 15,\n  "tls": true\n}');
  const [ignoreWs, setIgnoreWs] = useState(false);

  const lines = useMemo(() => computeLineDiff(left, right, ignoreWs), [left, right, ignoreWs]);
  const added = lines.filter((l) => l.kind === 'add').length;
  const removed = lines.filter((l) => l.kind === 'del').length;

  const sortJsonBoth = () => {
    const sortObj = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(sortObj);
      if (v && typeof v === 'object') {
        return Object.keys(v as Record<string, unknown>)
          .sort()
          .reduce<Record<string, unknown>>((acc, k) => {
            acc[k] = sortObj((v as Record<string, unknown>)[k]);
            return acc;
          }, {});
      }
      return v;
    };
    try { setLeft(JSON.stringify(sortObj(JSON.parse(left)), null, 2)); } catch { /* ignore */ }
    try { setRight(JSON.stringify(sortObj(JSON.parse(right)), null, 2)); } catch { /* ignore */ }
  };

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 text-[12px]">
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={ignoreWs} onChange={(e) => setIgnoreWs(e.target.checked)} className="accent-[var(--accent)]" />
            忽略行首尾空白差异
          </label>
          <button onClick={sortJsonBoth} className="btn-ghost px-2.5 py-1 text-[11.5px] cursor-pointer">
            两侧 JSON 排序后对比
          </button>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11.5px]">
          <span className="text-emerald-400">+{added} 新增</span>
          <span className="text-red-400">-{removed} 删除</span>
          <GitCompare size={13} className="opacity-60" />
          <button
            onClick={() => {
              const diffLines = lines
                .filter((l) => l.kind !== 'equal')
                .map((l) => `${l.kind === 'add' ? '+' : '-'} ${l.text}`)
                .join('\n')
                .slice(0, 3800);
              const payload = diffLines
                ? `以下是 A → B 的变更行（+${added} / -${removed}）：\n\`\`\`diff\n${diffLines}\n\`\`\``
                : `两侧文本暂无行级差异。\nA：\n\`\`\`\n${left.slice(0, 1500)}\n\`\`\``;
              openAiWithPrompt(
                `请总结以下配置/文本变更的核心差异、潜在线上风险以及上线前检查建议：\n${payload}`,
                true,
              );
            }}
            className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px] font-sans cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--accent)' }}
            title="让 AI 总结本次变更差异与潜在风险"
          >
            <Sparkles size={11} /> AI 总结差异与风险
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 h-40 shrink-0">
        <textarea value={left} onChange={(e) => setLeft(e.target.value)} placeholder="原始文本 (A)" className="input-field w-full p-2.5 font-mono text-[12px] selectable resize-none" />
        <textarea value={right} onChange={(e) => setRight(e.target.value)} placeholder="目标文本 (B)" className="input-field w-full p-2.5 font-mono text-[12px] selectable resize-none" />
      </div>

      <div className="flex-1 min-h-0 overflow-auto rounded-lg font-mono text-[12px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        {lines.map((l, i) => (
          <div
            key={i}
            className="flex px-2 py-0.5 whitespace-pre-wrap break-all"
            style={{
              background:
                l.kind === 'add' ? 'rgba(16,185,129,0.16)' : l.kind === 'del' ? 'rgba(239,68,68,0.16)' : 'transparent',
              color:
                l.kind === 'add' ? '#6ee7b7' : l.kind === 'del' ? '#fca5a5' : 'var(--text-primary)',
            }}
          >
            <span className="w-9 shrink-0 opacity-45 select-none">{l.leftNo ?? ''}</span>
            <span className="w-9 shrink-0 opacity-45 select-none">{l.rightNo ?? ''}</span>
            <span className="w-5 shrink-0 select-none font-bold">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}</span>
            <span className="flex-1">{l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---------- 2. Cron Parser Tool ----------

const CRON_PRESETS = [
  ['每分钟', '* * * * *'],
  ['每 5 分钟', '*/5 * * * *'],
  ['每小时整点', '0 * * * *'],
  ['每天 0 点', '0 0 * * *'],
  ['工作日 9:30', '30 9 * * 1-5'],
  ['Spring 每 10 秒', '*/10 * * * * *'],
];

export const CronTool: React.FC = () => {
  const { openAiWithPrompt, patchAiToolBridge, setAiCodeTarget } = useAppStore();
  const [expr, setExpr] = useState('*/5 * * * *');

  useEffect(() => {
    patchAiToolBridge({
      applyCron: (raw: string) => {
        const line = raw
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l && !l.startsWith('#'));
        if (line) setExpr(line);
      },
    });
    return () => patchAiToolBridge({ applyCron: undefined });
  }, [patchAiToolBridge]);
  const parsed = useMemo(() => {
    try { return { data: parseCronSchedule(expr, 10), error: '' }; }
    catch (e) { return { data: null, error: String(e) }; }
  }, [expr]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-2">
        <input value={expr} onChange={(e) => setExpr(e.target.value)} className="input-field w-72 px-3 py-2 font-mono text-[14px]" placeholder="*/5 * * * * 或 0 */10 * * * *" />
        {CRON_PRESETS.map(([lbl, val]) => (
          <button key={lbl} onClick={() => setExpr(val)} className="btn-ghost px-2.5 py-1.5 text-[11.5px] cursor-pointer">
            {lbl}
          </button>
        ))}
        <button
          onClick={() => {
            setAiCodeTarget('cron');
            openAiWithPrompt(
              `请帮我生成 Cron 表达式（把推荐表达式单独放在 \`\`\`cron 代码块中，同时给出 5 段标准 Linux Cron 和 6 段 Spring Cron 并说明含义）。当前表达式为 \`${expr}\`，我的调度需求是：`,
              false,
            );
          }}
          className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] cursor-pointer whitespace-nowrap"
          style={{ color: 'var(--accent)' }}
          title="用 AI 根据自然语言生成 Cron 表达式"
        >
          <Sparkles size={12} /> AI 生成 Cron
        </button>
      </div>

      {parsed.error ? (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-[12.5px] text-red-400">{parsed.error}</div>
      ) : parsed.data && (
        <>
          <div className="flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            <CalendarClock size={15} style={{ color: 'var(--accent)' }} />
            <span>{parsed.data.isSixField ? '6 段 Spring / Quartz Cron' : '5 段标准 Linux Cron'}</span>
            <span className="font-mono opacity-80">{parsed.data.summary}</span>
          </div>
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            <div className="px-3 py-2 text-[12px] font-semibold" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
              接下来 {parsed.data.nextRuns.length} 次执行时间
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {parsed.data.nextRuns.map((d, i) => (
                <div key={i} className="flex items-center justify-between px-3 py-2 font-mono text-[12.5px] selectable">
                  <span className="opacity-50">#{i + 1}</span>
                  <span>{d.toLocaleString('zh-CN', { hour12: false })}</span>
                  <span className="text-[11px] opacity-60">{['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ---------- 3. YAML / JSON / TOML / Properties Converter ----------

export const DataConvertTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [fromFmt, setFromFmt] = useState<DataFormat>('yaml');
  const [toFmt, setToFmt] = useState<DataFormat>('json');
  const [input, setInput] = useState('server:\n  host: 127.0.0.1\n  port: 8080\nfeatures:\n  - ssh\n  - database\n');
  const [output, setOutput] = useState('');
  const [err, setErr] = useState('');

  const runConvert = () => {
    try {
      setOutput(convertStructuredData(input, fromFmt, toFmt));
      setErr('');
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <select value={fromFmt} onChange={(e) => setFromFmt(e.target.value as DataFormat)} className="input-field px-2.5 py-1.5 text-[12px]">
          <option value="yaml">YAML</option>
          <option value="json">JSON</option>
          <option value="toml">TOML</option>
          <option value="properties">Properties</option>
        </select>
        <ArrowRightLeft size={14} className="opacity-60" />
        <select value={toFmt} onChange={(e) => setToFmt(e.target.value as DataFormat)} className="input-field px-2.5 py-1.5 text-[12px]">
          <option value="json">JSON</option>
          <option value="yaml">YAML</option>
          <option value="toml">TOML</option>
          <option value="properties">Properties</option>
        </select>
        <button onClick={runConvert} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">转换</button>
        <button onClick={async () => { await copyToClipboard(output); pushToast({ type: 'success', title: '已复制转换结果' }); }} className="ml-auto btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Copy size={12} /> 复制
        </button>
      </div>
      {err && <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[12px] text-red-400">{err}</div>}
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} className="input-field p-3 font-mono text-[12px] selectable resize-none" />
        <textarea readOnly value={output} className="input-field p-3 font-mono text-[12px] selectable resize-none" placeholder="点击「转换」查看结果..." />
      </div>
    </div>
  );
};

// ---------- 4. Hash / HMAC & Password Generator ----------

export const HashPasswordTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [text, setText] = useState('winops-toolbox');
  const [hmacKey, setHmacKey] = useState('');
  const [hashes, setHashes] = useState<Record<string, string>>({});

  const [pwLen, setPwLen] = useState(20);
  const [pwOpts, setPwOpts] = useState({ upper: true, lower: true, digits: true, symbols: true });
  const [pwRes, setPwRes] = useState(() => generateStrongPassword(20, { upper: true, lower: true, digits: true, symbols: true }));

  useEffect(() => {
    let active = true;
    const run = async () => {
      const enc = new TextEncoder();
      const buf = enc.encode(text);
      const toHex = (ab: ArrayBuffer) =>
        Array.from(new Uint8Array(ab))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      const next: Record<string, string> = { MD5: md5Hex(text) };
      for (const alg of ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const) {
        const digest = await crypto.subtle.digest(alg, buf);
        next[alg] = toHex(digest);
      }
      if (hmacKey) {
        const key = await crypto.subtle.importKey('raw', enc.encode(hmacKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const sig = await crypto.subtle.sign('HMAC', key, buf);
        next['HMAC-SHA256'] = toHex(sig);
      }
      if (active) setHashes(next);
    };
    void run();
    return () => { active = false; };
  }, [text, hmacKey]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto">
      <div className="space-y-2.5">
        <div className="text-[13px] font-semibold">Hash / HMAC 摘要计算</div>
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="输入待计算文本..." className="input-field lg:col-span-2 px-3 py-2 font-mono text-[12.5px]" />
          <input value={hmacKey} onChange={(e) => setHmacKey(e.target.value)} placeholder="HMAC-SHA256 密钥（可选）" className="input-field px-3 py-2 font-mono text-[12px]" />
        </div>
        <div className="rounded-lg overflow-hidden" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          {Object.entries(hashes).map(([alg, val]) => (
            <div key={alg} className="flex items-center gap-3 px-3 py-2 border-b last:border-b-0" style={{ borderColor: 'var(--border)' }}>
              <span className="w-28 shrink-0 text-[11.5px] font-semibold" style={{ color: 'var(--accent)' }}>{alg}</span>
              <span className="flex-1 truncate font-mono text-[12px] selectable">{val}</span>
              <button onClick={async () => { await copyToClipboard(val); pushToast({ type: 'success', title: `已复制 ${alg}` }); }} className="opacity-65 hover:opacity-100 cursor-pointer"><Copy size={12} /></button>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <KeyRound size={14} style={{ color: 'var(--accent)' }} /> 强密码生成器
          <span className="rounded px-1.5 py-0.5 text-[10.5px] font-mono text-emerald-400" style={{ background: 'rgba(16,185,129,0.14)' }}>
            熵值 ~{pwRes.entropyBits} bits
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[12px]">
          <input type="range" min={8} max={64} value={pwLen} onChange={(e) => setPwLen(Number(e.target.value))} />
          <span className="font-mono w-10">{pwLen} 位</span>
          {([['upper', 'A-Z'], ['lower', 'a-z'], ['digits', '0-9'], ['symbols', '!@#']] as const).map(([k, lbl]) => (
            <label key={k} className="flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={pwOpts[k]} onChange={(e) => setPwOpts({ ...pwOpts, [k]: e.target.checked })} className="accent-[var(--accent)]" />
              {lbl}
            </label>
          ))}
          <button onClick={() => setPwRes(generateStrongPassword(pwLen, pwOpts))} className="btn-accent flex items-center gap-1 px-3 py-1 text-[12px] cursor-pointer">
            <RefreshCw size={12} /> 重新生成
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input readOnly value={pwRes.password} className="input-field flex-1 px-3 py-2 font-mono text-[14px] selectable" />
          <button onClick={async () => { await copyToClipboard(pwRes.password); pushToast({ type: 'success', title: '已复制密码' }); }} className="btn-ghost px-3 py-2 cursor-pointer"><Copy size={14} /></button>
        </div>
      </div>
    </div>
  );
};

// ---------- 5. IP / CIDR Subnet Calculator ----------

export const CidrTool: React.FC = () => {
  const [input, setInput] = useState('192.168.10.25/24');
  const res = useMemo(() => {
    try { return { data: calcIpv4Cidr(input), error: '' }; }
    catch (e) { return { data: null, error: String(e) }; }
  }, [input]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-2">
        <Network size={15} style={{ color: 'var(--accent)' }} />
        <input value={input} onChange={(e) => setInput(e.target.value)} className="input-field w-64 px-3 py-2 font-mono text-[13.5px]" placeholder="192.168.1.0/24" />
        {['10.0.0.1/8', '172.16.0.1/12', '192.168.1.1/24', '192.168.1.10/28'].map((p) => (
          <button key={p} onClick={() => setInput(p)} className="btn-ghost px-2.5 py-1.5 font-mono text-[11.5px] cursor-pointer">{p}</button>
        ))}
      </div>
      {res.error ? (
        <div className="text-[12.5px] text-red-400">{res.error}</div>
      ) : res.data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[12.5px]">
          {[
            ['地址范围类型', res.data.scope],
            ['网络地址', res.data.network],
            ['广播地址', res.data.broadcast],
            ['子网掩码', res.data.mask],
            ['反掩码 (Wildcard)', res.data.wildcard],
            ['可用首地址', res.data.firstHost],
            ['可用末地址', res.data.lastHost],
            ['总 IP 数', res.data.totalIps.toLocaleString()],
            ['可用主机数', res.data.usableHosts.toLocaleString()],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg p-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{k}</div>
              <div className="mt-1 font-mono font-semibold text-[13.5px] selectable">{v}</div>
            </div>
          ))}
          <div className="sm:col-span-2 lg:col-span-3 rounded-lg p-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>二进制掩码</div>
            <div className="mt-1 font-mono text-[12.5px] selectable">{res.data.binaryMask}</div>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------- 6. QR Code Generator ----------

export const QrCodeTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [text, setText] = useState('https://github.com/wlbcold/WinOpsToolbox');
  const [size, setSize] = useState(260);
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    let active = true;
    if (!text.trim()) {
      setDataUrl('');
      return;
    }
    QRCode.toDataURL(text, { width: size, margin: 2 })
      .then((url) => { if (active) setDataUrl(url); })
      .catch(() => { if (active) setDataUrl(''); });
    return () => { active = false; };
  }, [text, size]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-3">
        <QrCode size={15} style={{ color: 'var(--accent)' }} />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="输入 URL 或任意文本..." className="input-field flex-1 min-w-[260px] px-3 py-2 font-mono text-[12.5px]" />
        <select value={size} onChange={(e) => setSize(Number(e.target.value))} className="input-field px-2.5 py-2 text-[12px]">
          <option value={180}>180px</option>
          <option value={260}>260px</option>
          <option value={400}>400px</option>
        </select>
        {dataUrl && (
          <button
            onClick={() => {
              const a = document.createElement('a');
              a.href = dataUrl;
              a.download = 'winops-qrcode.png';
              a.click();
              pushToast({ type: 'success', title: '已下载二维码 PNG' });
            }}
            className="btn-accent flex items-center gap-1 px-3 py-2 text-[12px] cursor-pointer"
          >
            <Download size={13} /> 下载 PNG
          </button>
        )}
      </div>
      <div className="flex flex-1 items-center justify-center">
        {dataUrl ? (
          <div className="rounded-xl bg-white p-4 shadow-lg">
            <img src={dataUrl} alt="QR Code" width={size} height={size} />
          </div>
        ) : (
          <span className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>输入文本自动生成离线二维码</span>
        )}
      </div>
    </div>
  );
};

// unused helper silence guard
export { downloadTextFile };
