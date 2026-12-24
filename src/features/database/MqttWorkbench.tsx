import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Pause,
  Play,
  Plus,
  Radio,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { EnvBadge } from '@/components/Common';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { api, isTauriEnv } from '@/lib/ipc';
import { formatBytes } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { DbConnection, MqttMessageEvent, MqttStatusEvent } from '@/lib/types';

interface MqttWorkbenchProps {
  connection: DbConnection;
}

interface SubItem {
  topic: string;
  qos: number;
  count: number;
}

export const MqttWorkbench: React.FC<MqttWorkbenchProps> = ({ connection }) => {
  const pushToast = useAppStore((s) => s.pushToast);
  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const [statusMsg, setStatusMsg] = useState('未连接');
  const [clientId, setClientId] = useState(connection.databaseName || '');

  const [subs, setSubs] = useState<SubItem[]>([]);
  const [subTopic, setSubTopic] = useState('#');
  const [subQos, setSubQos] = useState(0);
  const subListResize = useResizableWidth('winops_mqtt_subs_width_v1', 260, 180, 540, 'left');

  const [messages, setMessages] = useState<MqttMessageEvent[]>([]);
  const [selectedMsgIdx, setSelectedMsgIdx] = useState<number | null>(null);
  const [filterText, setFilterText] = useState('');
  const [paused, setPaused] = useState(false);
  const [payloadView, setPayloadView] = useState<'text' | 'json' | 'hex'>('json');

  const [pubTopic, setPubTopic] = useState('test/winops');
  const [pubQos, setPubQos] = useState(0);
  const [pubRetain, setPubRetain] = useState(false);
  const [pubPayload, setPubPayload] = useState('{\n  "msg": "hello from WinOps Toolbox"\n}');

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (!isTauriEnv()) return;
    let unMsg: (() => void) | undefined;
    let unSt: (() => void) | undefined;

    void listen<MqttMessageEvent>(`mqtt-msg:${connection.id}`, (ev) => {
      if (pausedRef.current) return;
      const m = ev.payload;
      setMessages((prev) => [m, ...prev].slice(0, 500));
      setSubs((prev) =>
        prev.map((s) => (topicMatches(s.topic, m.topic) ? { ...s, count: s.count + 1 } : s)),
      );
    }).then((fn) => {
      unMsg = fn;
    });

    void listen<MqttStatusEvent>(`mqtt-status:${connection.id}`, (ev) => {
      setStatus(ev.payload.status);
      setStatusMsg(ev.payload.message);
      if (ev.payload.status === 'error') {
        pushToast({ type: 'error', title: 'MQTT 连接异常', detail: ev.payload.message });
      }
    }).then((fn) => {
      unSt = fn;
    });

    return () => {
      unMsg?.();
      unSt?.();
      void api.mqttDisconnect(connection.id).catch(() => {});
    };
  }, [connection.id, pushToast]);

  const handleToggleConnect = async () => {
    if (status === 'connected' || status === 'connecting') {
      await api.mqttDisconnect(connection.id);
      setStatus('disconnected');
      setStatusMsg('已断开');
      return;
    }
    setStatus('connecting');
    setStatusMsg('正在连接...');
    try {
      await api.mqttConnect(connection.id, clientId.trim() || undefined);
    } catch (e) {
      setStatus('error');
      setStatusMsg(String(e));
      pushToast({ type: 'error', title: 'MQTT 连接失败', detail: String(e) });
    }
  };

  const handleSubscribe = async () => {
    const t = subTopic.trim();
    if (!t) return;
    try {
      await api.mqttSubscribe(connection.id, t, subQos);
      setSubs((prev) => (prev.some((x) => x.topic === t) ? prev : [...prev, { topic: t, qos: subQos, count: 0 }]));
      pushToast({ type: 'success', title: `已订阅 ${t}` });
    } catch (e) {
      pushToast({ type: 'error', title: '订阅失败', detail: String(e) });
    }
  };

  const handlePublish = async () => {
    if (!pubTopic.trim()) return;
    try {
      await api.mqttPublish(connection.id, pubTopic.trim(), pubPayload, pubQos, pubRetain);
      pushToast({ type: 'success', title: `已发布至 ${pubTopic.trim()}` });
    } catch (e) {
      pushToast({ type: 'error', title: '发布失败', detail: String(e) });
    }
  };

  const filteredMsgs = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) => m.topic.toLowerCase().includes(q) || m.payload.toLowerCase().includes(q),
    );
  }, [messages, filterText]);

  const selectedMsg = selectedMsgIdx !== null ? filteredMsgs[selectedMsgIdx] ?? null : null;

  return (
    <div className="flex h-full flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
      {/* Top Broker Connection Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2.5">
          <Radio size={15} style={{ color: status === 'connected' ? '#34d399' : '#94a3b8' }} />
          <span className="text-[13px] font-semibold">{connection.name}</span>
          <span className="font-mono text-[11px] opacity-65">
            {connection.sslMode === 'require' ? 'mqtts' : 'mqtt'}://{connection.host}:{connection.port}
          </span>
          <EnvBadge env={connection.envTag} />
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px]"
            style={{
              background: status === 'connected' ? 'rgba(16,185,129,0.16)' : status === 'error' ? 'rgba(239,68,68,0.16)' : 'rgba(148,163,184,0.14)',
              color: status === 'connected' ? '#34d399' : status === 'error' ? '#f87171' : 'var(--text-secondary)',
            }}
          >
            {statusMsg}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            disabled={status === 'connected'}
            placeholder="Client ID (自动)"
            className="input-field w-36 px-2 py-1 font-mono text-[11.5px]"
          />
          <button
            onClick={() => void handleToggleConnect()}
            className={status === 'connected' ? 'btn-ghost px-3 py-1 text-[12px] text-red-400 cursor-pointer' : 'btn-accent px-3.5 py-1 text-[12px] font-medium cursor-pointer'}
          >
            {status === 'connected' ? '断开连接' : status === 'connecting' ? '连接中...' : '连接 Broker'}
          </button>
        </div>
      </div>

      {/* Main Split */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Subscriptions */}
        <aside className="flex shrink-0 flex-col min-h-0" style={{ width: subListResize.width, background: 'var(--bg-sidebar)' }}>
          <div className="p-2.5 space-y-2" style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="text-[12px] font-semibold">订阅 Topic</div>
            <input
              value={subTopic}
              onChange={(e) => setSubTopic(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleSubscribe(); }}
              placeholder="例如 sensor/+/temp 或 #"
              className="input-field w-full px-2.5 py-1 font-mono text-[12px]"
            />
            <div className="flex gap-1.5">
              <select value={subQos} onChange={(e) => setSubQos(Number(e.target.value))} className="input-field px-2 py-1 text-[11.5px] font-mono">
                <option value={0}>QoS 0</option>
                <option value={1}>QoS 1</option>
                <option value={2}>QoS 2</option>
              </select>
              <button onClick={() => void handleSubscribe()} className="btn-accent flex-1 flex items-center justify-center gap-1 py-1 text-[11.5px] cursor-pointer">
                <Plus size={12} /> 订阅
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {subs.map((s) => (
              <div key={s.topic} className="flex items-center gap-2 rounded-md px-2.5 py-2" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                <div className="flex-1 min-w-0">
                  <div className="font-mono text-[11.5px] font-semibold truncate">{s.topic}</div>
                  <div className="text-[10px] opacity-60 font-mono">QoS {s.qos} · {s.count} 条</div>
                </div>
                <button
                  onClick={async () => {
                    await api.mqttUnsubscribe(connection.id, s.topic).catch(() => {});
                    setSubs((prev) => prev.filter((x) => x.topic !== s.topic));
                  }}
                  className="opacity-55 hover:opacity-100 text-red-400 cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {subs.length === 0 && (
              <div className="py-8 text-center text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                连接后添加 Topic 开始实时监听
              </div>
            )}
          </div>
        </aside>
        <ResizeHandle
          onMouseDown={subListResize.onMouseDown}
          onDoubleClick={subListResize.reset}
          title="左右拖拽调整订阅列表宽度（双击恢复默认）"
        />

        {/* Right: Message Stream + Inspector + Publisher */}
        <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          {/* Stream Filter Bar */}
          <div className="flex items-center gap-2 px-3 py-1.5 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
            <input
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="按 Topic 或 Payload 关键字过滤..."
              className="input-field flex-1 px-2.5 py-1 text-[11.5px]"
            />
            <span className="text-[11px] font-mono opacity-65">{filteredMsgs.length} 条</span>
            <button onClick={() => setPaused((v) => !v)} className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer">
              {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? '继续' : '暂停'}
            </button>
            <button onClick={() => { setMessages([]); setSelectedMsgIdx(null); }} className="btn-ghost p-1 text-red-400 cursor-pointer" title="清空消息">
              <Trash2 size={13} />
            </button>
          </div>

          {/* Messages Split */}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5 min-w-0">
              {filteredMsgs.map((m, idx) => (
                <div
                  key={`${m.timestamp}-${idx}`}
                  onClick={() => setSelectedMsgIdx(idx)}
                  className="rounded-md p-2 cursor-pointer transition hover:border-[var(--accent)]"
                  style={{
                    background: selectedMsgIdx === idx ? 'var(--accent-soft)' : 'var(--bg-editor)',
                    border: `1px solid ${selectedMsgIdx === idx ? 'var(--accent)' : 'var(--border)'}`,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono font-semibold truncate" style={{ color: 'var(--accent)' }}>{m.topic}</span>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] opacity-70">
                      <span>QoS{m.qos}</span>
                      {m.retain && <span className="text-amber-400">R</span>}
                      <span>{formatBytes(m.size, 0)}</span>
                      <span>{new Date(m.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}</span>
                    </div>
                  </div>
                  <div className="mt-1 font-mono text-[11.5px] line-clamp-2 break-all opacity-90">{m.payload}</div>
                </div>
              ))}
              {filteredMsgs.length === 0 && (
                <div className="py-12 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  暂无收到的 MQTT 消息
                </div>
              )}
            </div>

            {selectedMsg && (
              <div className="w-80 shrink-0 flex flex-col border-l p-2.5 gap-2" style={{ borderColor: 'var(--border)', background: 'var(--bg-sidebar)' }}>
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold">消息详情</span>
                  <div className="flex gap-1 text-[10.5px]">
                    {(['json', 'text', 'hex'] as const).map((mode) => (
                      <button
                        key={mode}
                        onClick={() => setPayloadView(mode)}
                        className="rounded px-1.5 py-0.5 uppercase cursor-pointer"
                        style={{
                          background: payloadView === mode ? 'var(--accent)' : 'var(--bg-elevated)',
                          color: payloadView === mode ? 'var(--accent-fg)' : 'var(--text-secondary)',
                        }}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
                <pre className="flex-1 overflow-auto rounded-md p-2.5 font-mono text-[11.5px] selectable whitespace-pre-wrap break-all" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                  {payloadView === 'hex'
                    ? selectedMsg.payloadHex
                    : payloadView === 'json'
                      ? (() => {
                          try { return JSON.stringify(JSON.parse(selectedMsg.payload), null, 2); }
                          catch { return selectedMsg.payload; }
                        })()
                      : selectedMsg.payload}
                </pre>
              </div>
            )}
          </div>

          {/* Publisher Bar */}
          <div className="shrink-0 p-2.5 border-t space-y-2" style={{ borderColor: 'var(--border)', background: 'var(--bg-sidebar)' }}>
            <div className="flex flex-wrap items-center gap-2">
              <input value={pubTopic} onChange={(e) => setPubTopic(e.target.value)} placeholder="发布 Topic" className="input-field flex-1 min-w-[180px] px-2.5 py-1 font-mono text-[12px]" />
              <select value={pubQos} onChange={(e) => setPubQos(Number(e.target.value))} className="input-field px-2 py-1 text-[11.5px] font-mono">
                <option value={0}>QoS 0</option>
                <option value={1}>QoS 1</option>
                <option value={2}>QoS 2</option>
              </select>
              <label className="flex items-center gap-1 text-[11.5px] cursor-pointer">
                <input type="checkbox" checked={pubRetain} onChange={(e) => setPubRetain(e.target.checked)} className="accent-[var(--accent)]" />
                Retain
              </label>
              <button
                disabled={connection.readOnly || status !== 'connected'}
                onClick={() => void handlePublish()}
                className="btn-accent flex items-center gap-1.5 px-3.5 py-1 text-[12px] font-medium cursor-pointer"
              >
                <Send size={12} /> 发布
              </button>
            </div>
            <textarea
              rows={3}
              value={pubPayload}
              onChange={(e) => setPubPayload(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handlePublish();
                }
              }}
              placeholder="消息 Payload（Ctrl+Enter 快速发布）"
              className="input-field w-full p-2 font-mono text-[12px] selectable resize-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}
