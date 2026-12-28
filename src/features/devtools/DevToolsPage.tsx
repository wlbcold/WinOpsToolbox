import React, { useState } from 'react';
import {
  ArrowRightLeft,
  Binary,
  Braces,
  CalendarClock,
  Clock,
  FileCode2,
  Fingerprint,
  GitCompare,
  Hash,
  Link,
  ListChecks,
  Lock,
  Network,
  QrCode,
  Regex,
  Send,
  ShieldCheck,
  Type,
} from 'lucide-react';
import { JsonFormatTool, SqlFormatTool } from './FormatTools';
import { Base64Tool, JwtTool, TimestampTool, UrlTool, UuidTool } from './CodecTools';
import { RegexTool } from './RegexTool';
import { ApiClientTool } from './ApiClientTool';
import {
  CidrTool,
  CronTool,
  DataConvertTool,
  DiffTool,
  HashPasswordTool,
  QrCodeTool,
} from './ExtraTools';
import { ChmodTool, EscapeCodecTool, ListToSqlTool } from './DailyTools';

type ToolId =
  | 'json'
  | 'sql'
  | 'list-sql'
  | 'convert'
  | 'diff'
  | 'base64'
  | 'url'
  | 'escape'
  | 'jwt'
  | 'hash'
  | 'chmod'
  | 'timestamp'
  | 'cron'
  | 'uuid'
  | 'cidr'
  | 'qr'
  | 'regex'
  | 'api';

const TOOLS: { id: ToolId; label: string; group: string; icon: React.ReactNode }[] = [
  { id: 'json', label: 'JSON 格式化', group: '格式化与对比', icon: <Braces size={15} /> },
  { id: 'sql', label: 'SQL 格式化', group: '格式化与对比', icon: <FileCode2 size={15} /> },
  { id: 'list-sql', label: 'SQL IN 列表转换', group: '格式化与对比', icon: <ListChecks size={15} /> },
  { id: 'convert', label: 'YAML / TOML 互转', group: '格式化与对比', icon: <ArrowRightLeft size={15} /> },
  { id: 'diff', label: '文本 / JSON 对比', group: '格式化与对比', icon: <GitCompare size={15} /> },
  { id: 'base64', label: 'Base64 编解码', group: '编解码与安全', icon: <Binary size={15} /> },
  { id: 'url', label: 'URL 编解码', group: '编解码与安全', icon: <Link size={15} /> },
  { id: 'escape', label: 'Unicode / HTML 转义', group: '编解码与安全', icon: <Type size={15} /> },
  { id: 'jwt', label: 'JWT 本地解析', group: '编解码与安全', icon: <ShieldCheck size={15} /> },
  { id: 'hash', label: 'Hash / 强密码', group: '编解码与安全', icon: <Hash size={15} /> },
  { id: 'chmod', label: 'chmod 权限计算', group: '编解码与安全', icon: <Lock size={15} /> },
  { id: 'timestamp', label: '时间戳转换', group: '生成与网络', icon: <Clock size={15} /> },
  { id: 'cron', label: 'Cron 解析器', group: '生成与网络', icon: <CalendarClock size={15} /> },
  { id: 'uuid', label: 'UUID 生成', group: '生成与网络', icon: <Fingerprint size={15} /> },
  { id: 'cidr', label: 'IP / CIDR 计算', group: '生成与网络', icon: <Network size={15} /> },
  { id: 'qr', label: '二维码生成', group: '生成与网络', icon: <QrCode size={15} /> },
  { id: 'regex', label: '正则测试', group: '调试', icon: <Regex size={15} /> },
  { id: 'api', label: '接口请求 (API)', group: '调试', icon: <Send size={15} /> },
];

export const DevToolsPage: React.FC = () => {
  const [active, setActive] = useState<ToolId>('json');
  const activeTool = TOOLS.find((t) => t.id === active)!;
  const groups = Array.from(new Set(TOOLS.map((t) => t.group)));

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Sub-navigation */}
      <aside
        className="flex w-48 shrink-0 flex-col py-3 px-2 gap-0.5 overflow-y-auto"
        style={{ background: 'var(--bg-sidebar)', borderRight: '1px solid var(--border)' }}
      >
        <div className="px-2 pb-1.5 text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          开发工具箱
        </div>
        {groups.map((grp) => (
          <div key={grp} className="mb-1.5">
            <div className="px-2 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              {grp}
            </div>
            {TOOLS.filter((t) => t.group === grp).map((t) => {
              const isAct = t.id === active;
              return (
                <button
                  key={t.id}
                  onClick={() => setActive(t.id)}
                  className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[12px] transition text-left cursor-pointer"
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
          </div>
        ))}
      </aside>

      {/* Main Tool Workspace */}
      <div className="flex flex-1 flex-col min-w-0 min-h-0 p-5 overflow-hidden">
        <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span style={{ color: 'var(--accent)' }}>{activeTool.icon}</span>
            <h1 className="text-[17px] font-semibold truncate">{activeTool.label}</h1>
          </div>
          <span className="text-[11px] whitespace-nowrap shrink-0" style={{ color: 'var(--text-muted)' }}>
            全部本地离线运行 · 不上传任何数据
          </span>
        </div>

        <div className="surface-card flex-1 min-h-0 overflow-hidden flex flex-col">
          {active === 'json' && <JsonFormatTool />}
          {active === 'sql' && <SqlFormatTool />}
          {active === 'list-sql' && <ListToSqlTool />}
          {active === 'convert' && <DataConvertTool />}
          {active === 'diff' && <DiffTool />}
          {active === 'base64' && <Base64Tool />}
          {active === 'url' && <UrlTool />}
          {active === 'escape' && <EscapeCodecTool />}
          {active === 'jwt' && <JwtTool />}
          {active === 'hash' && <HashPasswordTool />}
          {active === 'chmod' && <ChmodTool />}
          {active === 'timestamp' && <TimestampTool />}
          {active === 'cron' && <CronTool />}
          {active === 'uuid' && <UuidTool />}
          {active === 'cidr' && <CidrTool />}
          {active === 'qr' && <QrCodeTool />}
          {active === 'regex' && <RegexTool />}
          {active === 'api' && <ApiClientTool />}
        </div>
      </div>
    </div>
  );
};
