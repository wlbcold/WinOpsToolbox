import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Sparkles } from 'lucide-react';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';

const PRESETS = [
  { name: '手机号', pattern: '1[3-9]\\d{9}' },
  { name: '邮箱', pattern: '[\\w.-]+@[\\w.-]+\\.\\w+' },
  { name: 'IPv4', pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b' },
  { name: 'URL', pattern: 'https?:\\/\\/[\\w\\-._~:/?#[\\]@!$&\'()*+,;=%]+' },
  { name: '日期', pattern: '\\d{4}-\\d{2}-\\d{2}' },
  { name: '中文', pattern: '[\\u4e00-\\u9fa5]+' },
  { name: 'UUID', pattern: '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' },
];

export const RegexTool: React.FC = () => {
  const { pushToast, openAiWithPrompt, patchAiToolBridge, setAiCodeTarget } = useAppStore();
  const [pattern, setPattern] = useState('(\\w+@[\\w.-]+\\.\\w+)');
  const [flags, setFlags] = useState('gi');
  const [text, setText] = useState('联系邮箱：alice@winops.local、ops@company.cn\n节点 IP：192.168.1.10 / 10.0.0.22\n手机：13800138000\n日期：2026-12-24');
  const [replaceWith, setReplaceWith] = useState('[$1]');

  useEffect(() => {
    patchAiToolBridge({
      applyRegex: (raw: string) => {
        const trimmed = raw.trim().split('\n')[0]?.trim() ?? '';
        const slashMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
        if (slashMatch) {
          setPattern(slashMatch[1]);
          if (slashMatch[2]) setFlags(slashMatch[2]);
        } else {
          setPattern(trimmed);
        }
      },
    });
    return () => patchAiToolBridge({ applyRegex: undefined });
  }, [patchAiToolBridge]);

  const toggleFlag = (f: string) =>
    setFlags((prev) => (prev.includes(f) ? prev.replace(f, '') : prev + f));

  const evalRes = useMemo(() => {
    if (!pattern) return { error: '', matches: [] as { match: string; index: number; groups: string[] }[], parts: [] as { text: string; hit: boolean }[], replaced: text };
    try {
      const safeFlags = flags.includes('g') ? flags : `${flags}g`;
      const re = new RegExp(pattern, safeFlags);
      const matches: { match: string; index: number; groups: string[] }[] = [];
      const parts: { text: string; hit: boolean }[] = [];
      let lastIdx = 0;
      let m: RegExpExecArray | null;
      let guard = 0;
      while ((m = re.exec(text)) !== null && guard < 500) {
        guard++;
        if (m.index > lastIdx) parts.push({ text: text.slice(lastIdx, m.index), hit: false });
        parts.push({ text: m[0], hit: true });
        matches.push({ match: m[0], index: m.index, groups: m.slice(1) });
        lastIdx = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (lastIdx < text.length) parts.push({ text: text.slice(lastIdx), hit: false });
      const replaced = text.replace(new RegExp(pattern, flags), replaceWith);
      return { error: '', matches, parts, replaced };
    } catch (e) {
      return { error: String(e), matches: [], parts: [{ text, hit: false }], replaced: text };
    }
  }, [pattern, flags, text, replaceWith]);

  return (
    <div className="flex h-full flex-col min-h-0 gap-3 overflow-y-auto">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 min-w-[260px] items-center rounded-[var(--radius-sm)] px-2.5" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <span className="font-mono opacity-50">/</span>
          <input value={pattern} onChange={(e) => setPattern(e.target.value)} className="flex-1 bg-transparent px-1.5 py-1.5 font-mono text-[13px] outline-none" placeholder="输入正则表达式..." />
          <span className="font-mono opacity-50">/{flags}</span>
        </div>
        <div className="flex gap-1">
          {['g', 'i', 'm', 's'].map((f) => {
            const on = flags.includes(f);
            return (
              <button
                key={f}
                onClick={() => toggleFlag(f)}
                className="rounded px-2 py-1.5 font-mono text-[11.5px] font-bold cursor-pointer"
                style={{
                  background: on ? 'var(--accent)' : 'var(--bg-editor)',
                  color: on ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                }}
              >
                {f}
              </button>
            );
          })}
        </div>
        <button onClick={async () => { await copyToClipboard(pattern); pushToast({ type: 'success', title: '已复制正则' }); }} className="btn-ghost p-2 cursor-pointer" title="复制正则">
          <Copy size={13} />
        </button>
        <button
          onClick={() => {
            setAiCodeTarget('regex');
            const sample = text.slice(0, 600);
            openAiWithPrompt(
              `请帮我编写一条 JavaScript 正则表达式（放在 \`\`\`regex 代码块中，flags: ${flags || 'g'}），当前正则为 \`${pattern}\`，示例文本：\n\`\`\`text\n${sample}\n\`\`\`\n我的匹配需求是：`,
              false,
            );
          }}
          className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] cursor-pointer whitespace-nowrap"
          style={{ color: 'var(--accent)' }}
          title="用 AI 根据自然语言需求生成正则"
        >
          <Sparkles size={12} /> AI 生成正则
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.name} onClick={() => setPattern(p.pattern)} className="btn-ghost px-2.5 py-0.5 text-[11px] cursor-pointer">
            {p.name}
          </button>
        ))}
      </div>

      {evalRes.error && (
        <div className="rounded-md bg-red-500/12 border border-red-500/40 px-3 py-1.5 font-mono text-[12px] text-red-300">{evalRes.error}</div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 min-h-[190px]">
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>待匹配文本</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} className="input-field flex-1 min-h-[160px] p-3 font-mono text-[12.5px] selectable resize-none" />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>高亮预览（匹配 <strong style={{ color: 'var(--accent)' }}>{evalRes.matches.length}</strong> 处）</span>
          <div className="flex-1 min-h-[160px] overflow-auto rounded-[var(--radius-sm)] p-3 font-mono text-[12.5px] whitespace-pre-wrap selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
            {evalRes.parts.map((p, i) =>
              p.hit ? (
                <mark key={i} className="rounded px-0.5" style={{ background: 'var(--accent-soft)', color: 'var(--text-primary)', boxShadow: 'inset 0 -2px 0 var(--accent)' }}>
                  {p.text}
                </mark>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded-lg border overflow-hidden" style={{ borderColor: 'var(--border)', background: 'var(--bg-editor)' }}>
          <div className="px-3 py-1.5 text-[11.5px] font-semibold" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>匹配与捕获组</div>
          <div className="max-h-44 overflow-auto">
            <table className="data-table">
              <thead><tr><th>#</th><th>匹配文本</th><th>位置</th><th>分组</th></tr></thead>
              <tbody>
                {evalRes.matches.map((m, i) => (
                  <tr key={i}>
                    <td className="font-mono opacity-55">{i + 1}</td>
                    <td className="font-mono font-semibold selectable" style={{ color: 'var(--accent)' }}>{m.match}</td>
                    <td className="font-mono opacity-70">{m.index}</td>
                    <td className="font-mono text-[11px]">{m.groups.length ? m.groups.map((g, gi) => `$${gi + 1}=${g}`).join('  ') : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 rounded-lg border p-3" style={{ borderColor: 'var(--border)', background: 'var(--bg-editor)' }}>
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-semibold">替换为</span>
            <input value={replaceWith} onChange={(e) => setReplaceWith(e.target.value)} className="input-field flex-1 px-2 py-1 font-mono text-[12px]" placeholder="支持 $1 $2" />
          </div>
          <pre className="flex-1 max-h-36 overflow-auto font-mono text-[12px] whitespace-pre-wrap selectable">{evalRes.replaced}</pre>
        </div>
      </div>
    </div>
  );
};
