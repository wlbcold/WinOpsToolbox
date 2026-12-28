import React, { useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import {
  chmodBitsToOctal,
  chmodBitsToSymbolic,
  convertListItems,
  decodeHtmlEntities,
  decodeUnicode,
  encodeHtmlEntities,
  encodeUnicode,
  octalToChmodBits,
  type ChmodBits,
  type ListConvertMode,
} from './dailyUtils';

// ---------- 1. SQL IN / List Converter ----------

export const ListToSqlTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [input, setInput] = useState('ORD20261228001\nORD20261228002\nORD20261228001\nORD20261228003');
  const [mode, setMode] = useState<ListConvertMode>('sql-str-in');
  const [dedupe, setDedupe] = useState(true);
  const [trim, setTrim] = useState(true);
  const [dropEmpty, setDropEmpty] = useState(true);
  const [perLine, setPerLine] = useState(0);

  const result = useMemo(
    () => convertListItems(input, { mode, dedupe, trim, dropEmpty, perLine }),
    [input, mode, dedupe, trim, dropEmpty, perLine],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2.5 text-[12px] shrink-0">
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as ListConvertMode)}
          className="input-field px-2.5 py-1.5"
        >
          <option value="sql-str-in">SQL 字符串 IN (&apos;a&apos;, &apos;b&apos;)</option>
          <option value="sql-num-in">SQL 数字 IN (1, 2, 3)</option>
          <option value="comma-single">单引号逗号分隔</option>
          <option value="comma-double">双引号逗号分隔</option>
          <option value="comma">纯逗号分隔</option>
          <option value="json-array">JSON 字符串数组</option>
          <option value="lines">仅去重/换行整理</option>
        </select>
        <label className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={dedupe} onChange={(e) => setDedupe(e.target.checked)} className="accent-[var(--accent)]" /> 去重
        </label>
        <label className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={trim} onChange={(e) => setTrim(e.target.checked)} className="accent-[var(--accent)]" /> 去首尾空格
        </label>
        <label className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={dropEmpty} onChange={(e) => setDropEmpty(e.target.checked)} className="accent-[var(--accent)]" /> 去空行
        </label>
        <label className="flex items-center gap-1">
          <span className="opacity-70">每行条数</span>
          <input
            type="number"
            min={0}
            max={50}
            value={perLine}
            onChange={(e) => setPerLine(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
            className="input-field w-14 px-2 py-1 font-mono text-[11.5px]"
            title="0 表示不换行"
          />
        </label>
        <span className="ml-auto font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          输入 {result.inputCount} · 输出 <strong style={{ color: 'var(--accent)' }}>{result.outputCount}</strong> · 去重 {result.duplicateCount}
        </span>
      </div>

      <div className="grid flex-1 min-h-0 grid-cols-1 md:grid-cols-2 gap-3">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="每行粘贴一个 ID / 订单号 / 编码（支持从 Excel 直接粘贴）..."
          className="input-field h-full w-full p-3 font-mono text-[12px] selectable resize-none"
        />
        <div className="relative h-full min-h-0">
          <textarea
            readOnly
            value={result.output}
            className="input-field h-full w-full p-3 pr-16 font-mono text-[12px] selectable resize-none"
          />
          <button
            onClick={async () => {
              await copyToClipboard(result.output);
              pushToast({ type: 'success', title: `已复制 ${result.outputCount} 项结果` });
            }}
            className="btn-accent absolute right-2.5 top-2.5 flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer"
          >
            <Copy size={12} /> 复制
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------- 2. Unicode / HTML Entity Codec ----------

export const EscapeCodecTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [input, setInput] = useState('你好 WinOps <Toolbox> & "2026"');
  const [output, setOutput] = useState('');
  const [asciiOnly, setAsciiOnly] = useState(true);

  const run = (fn: () => string) => {
    try {
      setOutput(fn());
    } catch (e) {
      pushToast({ type: 'error', title: '转换失败', detail: String(e) });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button onClick={() => run(() => encodeUnicode(input, asciiOnly))} className="btn-accent px-3 py-1.5 text-[12px] cursor-pointer">
          中文 → Unicode
        </button>
        <button onClick={() => run(() => decodeUnicode(input))} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">
          Unicode → 中文
        </button>
        <button onClick={() => run(() => encodeHtmlEntities(input))} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">
          HTML 实体转义
        </button>
        <button onClick={() => run(() => decodeHtmlEntities(input))} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">
          HTML 实体还原
        </button>
        <button onClick={() => run(() => JSON.stringify(input))} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">
          JSON 字符串转义
        </button>
        <button
          onClick={() =>
            run(() => {
              const t = input.trim();
              return JSON.parse(t.startsWith('"') ? t : `"${t}"`) as string;
            })
          }
          className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer"
        >
          JSON 字符串反转义
        </button>
        <label className="ml-auto flex items-center gap-1.5 text-[11.5px] cursor-pointer">
          <input type="checkbox" checked={asciiOnly} onChange={(e) => setAsciiOnly(e.target.checked)} className="accent-[var(--accent)]" />
          保留 ASCII
        </label>
      </div>
      <div className="grid flex-1 min-h-0 grid-cols-1 md:grid-cols-2 gap-3">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入原始文本或转义串（例如 \u4e2d\u6587）..."
          className="input-field h-full w-full p-3 font-mono text-[12px] selectable resize-none"
        />
        <div className="relative h-full min-h-0">
          <textarea
            readOnly
            value={output}
            className="input-field h-full w-full p-3 pr-16 font-mono text-[12px] selectable resize-none"
          />
          <button
            onClick={async () => {
              await copyToClipboard(output);
              pushToast({ type: 'success', title: '已复制转换结果' });
            }}
            className="btn-ghost absolute right-2.5 top-2.5 flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer"
          >
            <Copy size={12} /> 复制
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------- 3. Linux chmod Permission Calculator ----------

const CHMOD_PRESETS = [
  { code: '600', desc: 'SSH 私钥 / 敏感配置' },
  { code: '644', desc: '普通文本 / 网页静态资源' },
  { code: '700', desc: '仅属主目录 / 脚本' },
  { code: '755', desc: '目录 / 可执行程序' },
  { code: '775', desc: '团队共享目录' },
  { code: '777', desc: '完全开放（慎用）' },
];

export const ChmodTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [bits, setBits] = useState<ChmodBits>({
    owner: [true, true, true],
    group: [true, false, true],
    other: [true, false, true],
  });
  const [targetPath, setTargetPath] = useState('/opt/app/start.sh');

  const octal = chmodBitsToOctal(bits);
  const symbolic = chmodBitsToSymbolic(bits);
  const cmd = `chmod ${octal} ${targetPath || 'file'}`;

  const toggle = (role: keyof ChmodBits, idx: 0 | 1 | 2) => {
    setBits((prev) => {
      const next: [boolean, boolean, boolean] = [...prev[role]] as [boolean, boolean, boolean];
      next[idx] = !next[idx];
      return { ...prev, [role]: next };
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {([
          ['owner', '属主 (Owner / u)'],
          ['group', '属组 (Group / g)'],
          ['other', '其他人 (Other / o)'],
        ] as const).map(([role, label]) => (
          <div key={role} className="rounded-lg p-4 space-y-2.5" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            <div className="text-[13px] font-semibold">{label}</div>
            {([
              [0, '读取 (r = 4)'],
              [1, '写入 (w = 2)'],
              [2, '执行 (x = 1)'],
            ] as const).map(([idx, lbl]) => (
              <label key={idx} className="flex items-center gap-2 text-[12.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={bits[role][idx]}
                  onChange={() => toggle(role, idx)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span>{lbl}</span>
              </label>
            ))}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px]">
        <label className="rounded-lg p-4 block" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <span className="block text-[11.5px] opacity-70 mb-1">八进制权限值（可手动输入 000~777）</span>
          <input
            value={octal}
            onChange={(e) => {
              const parsed = octalToChmodBits(e.target.value);
              if (parsed) setBits(parsed);
            }}
            maxLength={4}
            className="input-field w-full px-3 py-2 font-mono text-[20px] font-bold"
            style={{ color: 'var(--accent)' }}
          />
        </label>
        <div className="rounded-lg p-4" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <div className="text-[11.5px] opacity-70 mb-1">符号权限串</div>
          <div className="font-mono text-[20px] font-bold py-1.5 selectable">{symbolic}</div>
        </div>
      </div>

      <div className="rounded-lg p-4 space-y-2.5" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={targetPath}
            onChange={(e) => setTargetPath(e.target.value)}
            placeholder="目标路径"
            className="input-field flex-1 min-w-[200px] px-3 py-1.5 font-mono text-[12px]"
          />
          <button
            onClick={async () => {
              await copyToClipboard(cmd);
              pushToast({ type: 'success', title: '已复制 chmod 命令' });
            }}
            className="btn-accent flex items-center gap-1 px-3 py-1.5 text-[12px] cursor-pointer"
          >
            <Copy size={13} /> 复制命令
          </button>
        </div>
        <div className="font-mono text-[12.5px] px-3 py-2 rounded selectable" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}>
          {cmd}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {CHMOD_PRESETS.map((p) => (
          <button
            key={p.code}
            onClick={() => {
              const parsed = octalToChmodBits(p.code);
              if (parsed) setBits(parsed);
            }}
            className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer"
          >
            <span className="font-mono font-bold mr-1.5" style={{ color: 'var(--accent)' }}>{p.code}</span>
            <span className="opacity-75">{p.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
