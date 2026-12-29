import React, { useState } from 'react';
import { Copy, Globe, Loader2, Lock, Play, Route, Search, ShieldCheck } from 'lucide-react';
import { SectionHeader } from '@/components/Common';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { DnsRecord, HttpProbeResult, PingResult, TcpCheckResult, TlsCertInfo } from '@/lib/types';

export const NetworkPage: React.FC = () => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [tab, setTab] = useState<'ping' | 'dns' | 'tcp' | 'http' | 'ssl' | 'trace'>('ping');
  const [loading, setLoading] = useState(false);

  const [pingHost, setPingHost] = useState('223.5.5.5');
  const [pingCount, setPingCount] = useState(4);
  const [pingResult, setPingResult] = useState<PingResult | null>(null);

  const [dnsDomain, setDnsDomain] = useState('github.com');
  const [dnsType, setDnsType] = useState('A');
  const [dnsServer, setDnsServer] = useState('');
  const [dnsRecords, setDnsRecords] = useState<DnsRecord[]>([]);

  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPortsText, setTcpPortsText] = useState('22, 80, 443, 3306, 5432, 6379');
  const [tcpResults, setTcpResults] = useState<TcpCheckResult[]>([]);

  const [httpUrl, setHttpUrl] = useState('https://www.baidu.com');
  const [httpMethod, setHttpMethod] = useState('GET');
  const [httpResult, setHttpResult] = useState<HttpProbeResult | null>(null);

  const [traceHost, setTraceHost] = useState('223.5.5.5');
  const [traceOutput, setTraceOutput] = useState('');

  const [sslHost, setSslHost] = useState('github.com');
  const [sslPort, setSslPort] = useState(443);
  const [sslResult, setSslResult] = useState<TlsCertInfo | null>(null);

  const run = async (fn: () => Promise<void>) => {
    if (!isTauriEnv()) {
      pushToast({ type: 'warning', title: '当前为浏览器预览模式，打包为 .exe 后可执行真实网络诊断' });
      return;
    }
    setLoading(true);
    try {
      await fn();
    } catch (e) {
      pushToast({ type: 'error', title: '检测失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden p-6">
      <SectionHeader
        title="网络诊断"
        subtitle="Ping、DNS 查询、TCP 端口批量连通性、HTTP/HTTPS 检测与 Traceroute"
      />

      <div
        className="flex flex-wrap w-fit max-w-full gap-1 rounded-lg p-1 mb-4"
        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
      >
        {(
          [
            ['ping', 'Ping', Globe],
            ['dns', 'DNS 查询', Search],
            ['tcp', 'TCP 端口', ShieldCheck],
            ['http', 'HTTP/HTTPS', Globe],
            ['ssl', 'SSL 证书', Lock],
            ['trace', 'Traceroute', Route],
          ] as const
        ).map(([id, label, Icon]) => {
          const act = tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] cursor-pointer"
              style={{
                background: act ? 'var(--accent)' : 'transparent',
                color: act ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <Icon size={13} /> {label}
            </button>
          );
        })}
      </div>

      <div className="surface-card flex-1 min-h-0 flex flex-col overflow-hidden">
        {tab === 'ping' && (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              <input
                value={pingHost}
                onChange={(e) => setPingHost(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setPingResult(await api.netPing(pingHost, pingCount))); }}
                className="input-field flex-1 min-w-[200px] px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="主机或 IP（回车开始 Ping）"
              />
              <input type="number" min={1} max={10} value={pingCount} onChange={(e) => setPingCount(Number(e.target.value))} className="input-field w-20 px-2.5 py-1.5 font-mono text-[12.5px]" />
              <button disabled={loading} onClick={() => void run(async () => setPingResult(await api.netPing(pingHost, pingCount)))} className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] cursor-pointer">
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 开始 Ping
              </button>
              {pingResult && (
                <button
                  onClick={async () => { await copyToClipboard(pingResult.rawOutput); pushToast({ type: 'success', title: '已复制 Ping 结果' }); }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
                  title="复制原始输出"
                >
                  <Copy size={13} /> 复制
                </button>
              )}
            </div>
            {pingResult && (
              <div className="flex flex-col flex-1 min-h-0 gap-3">
                <div className="grid grid-cols-4 gap-3">
                  {[
                    ['丢包率', `${pingResult.lostPercent.toFixed(0)}%`],
                    ['最小延迟', pingResult.minMs !== null ? `${pingResult.minMs} ms` : '-'],
                    ['平均延迟', pingResult.avgMs !== null ? `${pingResult.avgMs} ms` : '-'],
                    ['最大延迟', pingResult.maxMs !== null ? `${pingResult.maxMs} ms` : '-'],
                  ].map(([l, v]) => (
                    <div key={l} className="rounded-lg p-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{l}</div>
                      <div className="text-[18px] font-mono font-bold mt-0.5">{v}</div>
                    </div>
                  ))}
                </div>
                <pre className="flex-1 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable whitespace-pre-wrap" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                  {pingResult.rawOutput}
                </pre>
              </div>
            )}
          </>
        )}

        {tab === 'dns' && (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              <input
                value={dnsDomain}
                onChange={(e) => setDnsDomain(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setDnsRecords(await api.netDnsLookup(dnsDomain, dnsType, dnsServer))); }}
                className="input-field flex-1 min-w-[200px] px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="域名（回车查询）"
              />
              <select value={dnsType} onChange={(e) => setDnsType(e.target.value)} className="input-field px-3 py-1.5 font-mono text-[12.5px]">
                {['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input
                value={dnsServer}
                onChange={(e) => setDnsServer(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setDnsRecords(await api.netDnsLookup(dnsDomain, dnsType, dnsServer))); }}
                className="input-field w-40 px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="DNS 服务器(可选)"
              />
              <button disabled={loading} onClick={() => void run(async () => setDnsRecords(await api.netDnsLookup(dnsDomain, dnsType, dnsServer)))} className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] cursor-pointer">
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} 查询
              </button>
            </div>
            <div className="flex-1 overflow-auto">
              <table className="data-table">
                <thead><tr><th>类型</th><th>记录值</th><th>名称 / 备注</th></tr></thead>
                <tbody>
                  {dnsRecords.map((r, i) => (
                    <tr key={i}>
                      <td><span className="kbd-chip">{r.recordType}</span></td>
                      <td className="font-mono selectable">{r.value}</td>
                      <td className="opacity-75 text-[12px]">{r.name}</td>
                    </tr>
                  ))}
                  {!loading && dnsRecords.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        输入域名并按回车或点击「查询」查看 DNS 解析记录
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {tab === 'tcp' && (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              <input
                value={tcpHost}
                onChange={(e) => setTcpHost(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !loading) {
                    void run(async () => {
                      const ports = tcpPortsText.split(/[,\s]+/).map((s) => Number.parseInt(s, 10)).filter((n) => n > 0 && n <= 65535);
                      setTcpResults(await api.netTcpCheck(tcpHost, ports, 2500));
                    });
                  }
                }}
                className="input-field w-56 px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="主机或 IP"
              />
              <input
                value={tcpPortsText}
                onChange={(e) => setTcpPortsText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !loading) {
                    void run(async () => {
                      const ports = tcpPortsText.split(/[,\s]+/).map((s) => Number.parseInt(s, 10)).filter((n) => n > 0 && n <= 65535);
                      setTcpResults(await api.netTcpCheck(tcpHost, ports, 2500));
                    });
                  }
                }}
                className="input-field flex-1 min-w-[220px] px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="端口，逗号分隔（回车批量检测）"
              />
              <button
                disabled={loading}
                onClick={() =>
                  void run(async () => {
                    const ports = tcpPortsText
                      .split(/[,\s]+/)
                      .map((s) => Number.parseInt(s, 10))
                      .filter((n) => n > 0 && n <= 65535);
                    setTcpResults(await api.netTcpCheck(tcpHost, ports, 2500));
                  })
                }
                className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] cursor-pointer"
              >
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 批量检测
              </button>
            </div>
            <div className="flex-1 overflow-auto">
              <table className="data-table">
                <thead><tr><th>目标</th><th>端口</th><th>状态</th><th>延迟</th><th>说明</th></tr></thead>
                <tbody>
                  {tcpResults.map((r) => (
                    <tr key={r.port}>
                      <td className="font-mono">{r.host}</td>
                      <td className="font-mono font-bold">{r.port}</td>
                      <td>
                        <span style={{ color: r.reachable ? '#34d399' : '#f87171', fontWeight: 600 }}>
                          {r.reachable ? '可达' : '不可达'}
                        </span>
                      </td>
                      <td className="font-mono">{r.latencyMs !== null ? `${r.latencyMs} ms` : '-'}</td>
                      <td className="text-[11.5px] opacity-75">{r.error || 'TCP 握手成功'}</td>
                    </tr>
                  ))}
                  {!loading && tcpResults.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        输入主机与端口列表（逗号或空格分隔），回车即可批量检测连通性
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {tab === 'http' && (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              <select value={httpMethod} onChange={(e) => setHttpMethod(e.target.value)} className="input-field px-3 py-1.5 font-mono text-[12.5px]">
                {['GET', 'HEAD', 'POST'].map((m) => <option key={m}>{m}</option>)}
              </select>
              <input
                value={httpUrl}
                onChange={(e) => setHttpUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setHttpResult(await api.netHttpProbe(httpUrl, httpMethod))); }}
                className="input-field flex-1 min-w-[260px] px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="https://...（回车发起探测）"
              />
              <button disabled={loading} onClick={() => void run(async () => setHttpResult(await api.netHttpProbe(httpUrl, httpMethod)))} className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] cursor-pointer">
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 发起探测
              </button>
              {httpResult && (
                <button
                  onClick={async () => {
                    await copyToClipboard(`${httpResult.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${httpResult.bodyPreview}`);
                    pushToast({ type: 'success', title: '已复制响应摘要' });
                  }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
                >
                  <Copy size={13} /> 复制
                </button>
              )}
            </div>
            {httpResult && (
              <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-auto">
                <div className="flex flex-wrap items-center gap-4 text-[13px]">
                  <span>状态码：<strong className="font-mono" style={{ color: (httpResult.statusCode ?? 0) < 400 ? '#34d399' : '#f87171' }}>{httpResult.statusCode ?? 'ERR'} {httpResult.statusText}</strong></span>
                  <span>耗时：<strong className="font-mono">{httpResult.latencyMs} ms</strong></span>
                  {httpResult.error && <span className="text-red-400">{httpResult.error}</span>}
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 flex-1 min-h-0">
                  <pre className="overflow-auto rounded-lg p-3 font-mono text-[11.5px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                    {httpResult.headers.map(([k, v]) => `${k}: ${v}`).join('\n') || '(无响应头)'}
                  </pre>
                  <pre className="overflow-auto rounded-lg p-3 font-mono text-[11.5px] selectable whitespace-pre-wrap break-all" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                    {httpResult.bodyPreview || '(无响应体预览)'}
                  </pre>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'ssl' && (
          <>
            <div className="flex flex-wrap gap-2 mb-4">
              <input
                value={sslHost}
                onChange={(e) => setSslHost(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setSslResult(await api.netInspectTlsCert(sslHost, sslPort))); }}
                className="input-field flex-1 min-w-[220px] px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="域名或 IP（如 github.com，回车检测）"
              />
              <input
                type="number"
                min={1}
                max={65535}
                value={sslPort}
                onChange={(e) => setSslPort(Number(e.target.value) || 443)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setSslResult(await api.netInspectTlsCert(sslHost, sslPort))); }}
                className="input-field w-24 px-2.5 py-1.5 font-mono text-[12.5px]"
              />
              <button disabled={loading} onClick={() => void run(async () => setSslResult(await api.netInspectTlsCert(sslHost, sslPort)))} className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] cursor-pointer">
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Lock size={13} />} 检测证书
              </button>
              {sslResult && (
                <button
                  onClick={async () => { await copyToClipboard(JSON.stringify(sslResult, null, 2)); pushToast({ type: 'success', title: '已复制证书详情 JSON' }); }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
                >
                  <Copy size={13} /> 复制
                </button>
              )}
            </div>
            {sslResult && (
              <div className="flex-1 min-h-0 overflow-auto space-y-3 text-[12.5px]">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-lg p-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>剩余有效期</div>
                    <div className="mt-1 font-mono text-[20px] font-bold" style={{ color: sslResult.isExpired ? '#f87171' : sslResult.daysRemaining < 30 ? '#fbbf24' : '#34d399' }}>
                      {sslResult.isExpired ? `已过期 ${Math.abs(sslResult.daysRemaining)} 天` : `${sslResult.daysRemaining} 天`}
                    </div>
                  </div>
                  <div className="rounded-lg p-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>TLS 版本 / 证书链</div>
                    <div className="mt-1 font-mono text-[15px] font-semibold">{sslResult.tlsVersion} · {sslResult.chainLength} 级</div>
                  </div>
                  <div className="rounded-lg p-3" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>过期时间</div>
                    <div className="mt-1 font-mono text-[13.5px] font-semibold">{sslResult.notAfter}</div>
                  </div>
                </div>
                <div className="rounded-lg p-3 space-y-2 font-mono text-[12px] selectable" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                  <div><span className="opacity-60">Subject: </span>{sslResult.subject}</div>
                  <div><span className="opacity-60">Issuer: </span>{sslResult.issuer}</div>
                  <div><span className="opacity-60">Valid From: </span>{sslResult.notBefore}</div>
                  <div><span className="opacity-60">Serial: </span>{sslResult.serial}</div>
                  <div><span className="opacity-60">Algorithm: </span>{sslResult.signatureAlgorithm}</div>
                  <div>
                    <span className="opacity-60">SAN ({sslResult.sanNames.length}): </span>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {sslResult.sanNames.map((s) => <span key={s} className="kbd-chip">{s}</span>)}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'trace' && (
          <>
            <div className="flex gap-2 mb-4">
              <input
                value={traceHost}
                onChange={(e) => setTraceHost(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !loading) void run(async () => setTraceOutput(await api.netTraceroute(traceHost))); }}
                className="input-field flex-1 px-3 py-1.5 font-mono text-[12.5px]"
                placeholder="目标主机或 IP（回车开始追踪）"
              />
              <button disabled={loading} onClick={() => void run(async () => setTraceOutput(await api.netTraceroute(traceHost)))} className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] cursor-pointer">
                {loading ? <Loader2 size={13} className="animate-spin" /> : <Route size={13} />} 路由追踪
              </button>
              {traceOutput && (
                <button
                  onClick={async () => { await copyToClipboard(traceOutput); pushToast({ type: 'success', title: '已复制路由追踪结果' }); }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
                >
                  <Copy size={13} /> 复制
                </button>
              )}
            </div>
            <pre className="flex-1 overflow-auto rounded-lg p-3 font-mono text-[12px] selectable whitespace-pre-wrap" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
              {traceOutput || '点击「路由追踪」执行 tracert（可能需要 10～30 秒）'}
            </pre>
          </>
        )}
      </div>
    </div>
  );
};
