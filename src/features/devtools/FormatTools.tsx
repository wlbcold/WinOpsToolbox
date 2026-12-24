import React, { useState } from 'react';
import { format as formatSql } from 'sql-formatter';
import { Copy, Minimize2, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';

export const JsonFormatTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [input, setInput] = useState('{"name":"WinOps Toolbox","version":"1.0.0","features":["SSH","SQL","Redis","MQTT","ClickHouse"],"active":true}');
  const [output, setOutput] = useState('');
  const [indent, setIndent] = useState<number>(2);
  const [error, setError] = useState('');

  const runFormat = (mode: 'pretty' | 'minify' | 'escape' | 'unescape' | 'sort') => {
    setError('');
    try {
      if (mode === 'escape') {
        setOutput(JSON.stringify(input));
        return;
      }
      if (mode === 'unescape') {
        const un = JSON.parse(input);
        setOutput(typeof un === 'string' ? un : JSON.stringify(un, null, indent));
        return;
      }
      const parsed = JSON.parse(input);
      if (mode === 'minify') {
        setOutput(JSON.stringify(parsed));
      } else if (mode === 'sort') {
        const sortKeys = (v: unknown): unknown => {
          if (Array.isArray(v)) return v.map(sortKeys);
          if (v && typeof v === 'object') {
            return Object.keys(v as Record<string, unknown>)
              .sort()
              .reduce<Record<string, unknown>>((acc, k) => {
                acc[k] = sortKeys((v as Record<string, unknown>)[k]);
                return acc;
              }, {});
          }
          return v;
        };
        setOutput(JSON.stringify(sortKeys(parsed), null, indent));
      } else {
        setOutput(JSON.stringify(parsed, null, indent));
      }
    } catch (e) {
      setError(`JSON 解析错误：${String(e)}`);
    }
  };

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button onClick={() => runFormat('pretty')} className="btn-accent flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer">
          <Wand2 size={13} /> 格式化校验
        </button>
        <button onClick={() => runFormat('minify')} className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Minimize2 size={13} /> 压缩单行
        </button>
        <button onClick={() => runFormat('sort')} className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Sparkles size={13} /> 按 Key 排序
        </button>
        <button onClick={() => runFormat('escape')} className="btn-ghost px-2.5 py-1.5 text-[12px] cursor-pointer">转义字符串</button>
        <button onClick={() => runFormat('unescape')} className="btn-ghost px-2.5 py-1.5 text-[12px] cursor-pointer">去转义</button>
        <select value={indent} onChange={(e) => setIndent(Number(e.target.value))} className="input-field px-2 py-1.5 text-[12px]">
          <option value={2}>2 空格</option>
          <option value={4}>4 空格</option>
        </select>
        <div className="ml-auto flex gap-1.5">
          <button
            onClick={async () => {
              await copyToClipboard(output || input);
              pushToast({ type: 'success', title: '已复制到剪贴板' });
            }}
            className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <Copy size={13} /> 复制结果
          </button>
          <button onClick={() => { setInput(''); setOutput(''); setError(''); }} className="btn-ghost p-1.5 text-red-400 cursor-pointer">
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-500/12 px-3 py-2 font-mono text-[12px] text-red-300 selectable shrink-0">
          {error}
        </div>
      )}

      <div className="grid flex-1 min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="flex flex-col min-h-0 gap-1">
          <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>输入 JSON</span>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="input-field flex-1 w-full p-3 font-mono text-[12.5px] leading-relaxed selectable resize-none"
            placeholder="粘贴 JSON 文本..."
          />
        </div>
        <div className="flex flex-col min-h-0 gap-1">
          <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>输出（{output.length} 字符）</span>
          <textarea
            readOnly
            value={output}
            className="input-field flex-1 w-full p-3 font-mono text-[12.5px] leading-relaxed selectable resize-none"
            placeholder="点击上方「格式化校验」查看结果..."
          />
        </div>
      </div>
    </div>
  );
};

export const SqlFormatTool: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [input, setInput] = useState("select u.id,u.username,o.amount,o.status from users u left join orders o on u.id=o.user_id where o.status='paid' and o.amount>100 order by o.amount desc limit 50;");
  const [output, setOutput] = useState('');
  const [lang, setLang] = useState<'mysql' | 'postgresql' | 'sqlite' | 'transactsql' | 'sql'>('mysql');
  const [kwCase, setKwCase] = useState<'upper' | 'lower' | 'preserve'>('upper');
  const [tabWidth, setTabWidth] = useState(2);

  const handleFormat = () => {
    try {
      setOutput(
        formatSql(input, {
          language: lang,
          keywordCase: kwCase,
          tabWidth,
        }),
      );
    } catch (e) {
      pushToast({ type: 'error', title: 'SQL 格式化失败', detail: String(e) });
    }
  };

  const handleMinify = () => {
    setOutput(input.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim());
  };

  return (
    <div className="flex h-full flex-col min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button onClick={handleFormat} className="btn-accent flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer">
          <Wand2 size={13} /> 格式化 SQL
        </button>
        <button onClick={handleMinify} className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer">
          <Minimize2 size={13} /> 压缩单行
        </button>
        <select value={lang} onChange={(e) => setLang(e.target.value as 'mysql' | 'postgresql' | 'sqlite' | 'transactsql' | 'sql')} className="input-field px-2.5 py-1.5 text-[12px]">
          <option value="mysql">MySQL / MariaDB</option>
          <option value="postgresql">PostgreSQL</option>
          <option value="transactsql">SQL Server (T-SQL)</option>
          <option value="sqlite">SQLite</option>
          <option value="sql">标准 SQL / ClickHouse</option>
        </select>
        <select value={kwCase} onChange={(e) => setKwCase(e.target.value as 'upper' | 'lower' | 'preserve')} className="input-field px-2.5 py-1.5 text-[12px]">
          <option value="upper">关键字大写</option>
          <option value="lower">关键字小写</option>
          <option value="preserve">保持原样</option>
        </select>
        <select value={tabWidth} onChange={(e) => setTabWidth(Number(e.target.value))} className="input-field px-2 py-1.5 text-[12px]">
          <option value={2}>缩进 2</option>
          <option value={4}>缩进 4</option>
        </select>
        <button
          onClick={async () => {
            await copyToClipboard(output || input);
            pushToast({ type: 'success', title: '已复制 SQL' });
          }}
          className="ml-auto btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
        >
          <Copy size={13} /> 复制结果
        </button>
      </div>

      <div className="grid flex-1 min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} className="input-field w-full p-3 font-mono text-[12.5px] leading-relaxed selectable resize-none" placeholder="粘贴需要美化的 SQL..." />
        <textarea readOnly value={output} className="input-field w-full p-3 font-mono text-[12.5px] leading-relaxed selectable resize-none" placeholder="格式化后的 SQL..." />
      </div>
    </div>
  );
};
