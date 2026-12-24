import React, { useState } from 'react';
import {
  Binary,
  Braces,
  Clock,
  FileCode2,
  Fingerprint,
  Link,
  Regex,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { JsonFormatTool, SqlFormatTool } from './FormatTools';
import { Base64Tool, JwtTool, TimestampTool, UrlTool, UuidTool } from './CodecTools';
import { RegexTool } from './RegexTool';
import { ApiClientTool } from './ApiClientTool';

type ToolId =
  | 'json'
  | 'sql'
  | 'base64'
  | 'url'
  | 'jwt'
  | 'timestamp'
  | 'uuid'
  | 'regex'
  | 'api';

const TOOLS: { id: ToolId; label: string; group: string; icon: React.ReactNode }[] = [
  { id: 'json', label: 'JSON 格式化', group: '格式化', icon: <Braces size={15} /> },
  { id: 'sql', label: 'SQL 格式化', group: '格式化', icon: <FileCode2 size={15} /> },
  { id: 'base64', label: 'Base64 编解码', group: '编解码', icon: <Binary size={15} /> },
  { id: 'url', label: 'URL 编解码', group: '编解码', icon: <Link size={15} /> },
  { id: 'jwt', label: 'JWT 本地解析', group: '编解码', icon: <ShieldCheck size={15} /> },
  { id: 'timestamp', label: '时间戳转换', group: '生成与转换', icon: <Clock size={15} /> },
  { id: 'uuid', label: 'UUID 生成', group: '生成与转换', icon: <Fingerprint size={15} /> },
  { id: 'regex', label: '正则测试', group: '调试', icon: <Regex size={15} /> },
  { id: 'api', label: '接口请求 (API)', group: '调试', icon: <Send size={15} /> },
];

export const DevToolsPage: React.FC = () => {
  const [active, setActive] = useState<ToolId>('json');
  const activeTool = TOOLS.find((t) => t.id === active)!;

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Sub-navigation */}
      <aside
        className="flex w-48 shrink-0 flex-col py-3 px-2 gap-0.5 overflow-y-auto"
        style={{ background: 'var(--bg-sidebar)', borderRight: '1px solid var(--border)' }}
      >
        <div className="px-2 pb-2 text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          开发工具箱
        </div>
        {TOOLS.map((t) => {
          const isAct = t.id === active;
          return (
            <button
              key={t.id}
              onClick={() => setActive(t.id)}
              className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-[12.5px] transition text-left cursor-pointer"
              style={{
                background: isAct ? 'var(--accent-soft)' : 'transparent',
                color: isAct ? 'var(--accent)' : 'var(--text-secondary)',
                fontWeight: isAct ? 600 : 400,
              }}
            >
              {t.icon}
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </aside>

      {/* Main Tool Workspace */}
      <div className="flex flex-1 flex-col min-w-0 min-h-0 p-5 overflow-hidden">
        <div className="flex items-center justify-between mb-3 shrink-0">
          <div className="flex items-center gap-2">
            <span style={{ color: 'var(--accent)' }}>{activeTool.icon}</span>
            <h1 className="text-[17px] font-semibold">{activeTool.label}</h1>
          </div>
          <span className="text-[11px] whitespace-nowrap shrink-0" style={{ color: 'var(--text-muted)' }}>
            全部本地离线运行 · 不上传任何数据
          </span>
        </div>

        <div className="surface-card flex-1 min-h-0 overflow-hidden flex flex-col">
          {active === 'json' && <JsonFormatTool />}
          {active === 'sql' && <SqlFormatTool />}
          {active === 'base64' && <Base64Tool />}
          {active === 'url' && <UrlTool />}
          {active === 'jwt' && <JwtTool />}
          {active === 'timestamp' && <TimestampTool />}
          {active === 'uuid' && <UuidTool />}
          {active === 'regex' && <RegexTool />}
          {active === 'api' && <ApiClientTool />}
        </div>
      </div>
    </div>
  );
};
