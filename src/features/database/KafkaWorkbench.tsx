import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { save as saveFileDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowDownUp,
  Columns2,
  Copy,
  Download,
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rows2,
  Search,
  Send,
  Sparkles,
  Trash2,
  Wand2,
  WrapText,
  X,
} from 'lucide-react';
import { EnvBadge } from '@/components/Common';
import { ResizeHandle, useResizableWidth } from '@/components/ResizeHandle';
import { api, isTauriEnv } from '@/lib/ipc';
import { copyToClipboard, downloadTextFile, formatBytes } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type {
  DbConnection,
  KafkaMessageRecord,
  KafkaPartitionInfo,
  KafkaTopicInfo,
} from '@/lib/types';

interface KafkaWorkbenchProps {
  connection: DbConnection;
}

/**
 * Formats JSON keeping flat arrays of primitives (e.g. sensor waveforms `[1.503, 1.502, ...]`)
 * on a single readable line instead of expanding thousands of numbers one per line.
 */
function formatJsonCompact(value: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  const childPad = '  '.repeat(indent + 1);
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const allPrimitive = value.every((v) => v === null || typeof v !== 'object');
    if (allPrimitive) {
      return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
    }
    const items = value.map((v) => `${childPad}${formatJsonCompact(v, indent + 1)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([k, v]) => `${childPad}${JSON.stringify(k)}: ${formatJsonCompact(v, indent + 1)}`);
  return `{\n${lines.join(',\n')}\n${pad}}`;
}

function formatTimeCompact(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export const KafkaWorkbench: React.FC<KafkaWorkbenchProps> = ({ connection }) => {
  const { pushToast, confirm, openAiWithPrompt } = useAppStore();
  const [topics, setTopics] = useState<KafkaTopicInfo[]>([]);
  const [filter, setFilter] = useState('');
  const [activeTopic, setActiveTopic] = useState('');
  const [partitions, setPartitions] = useState<KafkaPartitionInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const [tab, setTab] = useState<'consume' | 'produce' | 'partitions'>('consume');

  // Layout controls to prevent crowding
  const [topicSidebarOpen, setTopicSidebarOpen] = useState(true);
  const topicResize = useResizableWidth('winops_kafka_topics_width_v1', 200, 150, 500, 'left');
  const [splitLayout, setSplitLayout] = useState<'vertical' | 'horizontal'>('vertical');
  const [splitPct, setSplitPct] = useState(46);
  const [jsonMode, setJsonMode] = useState<'compact' | 'expanded' | 'raw'>('compact');
  const [wrapLines, setWrapLines] = useState(true);
  const [newestFirst, setNewestFirst] = useState(true);
  const [msgFilter, setMsgFilter] = useState('');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const splitBoxRef = useRef<HTMLDivElement>(null);

  // Consume state
  const [selectedPart, setSelectedPart] = useState(0);
  const [offsetMode, setOffsetMode] = useState<'latest' | 'earliest' | 'offset'>('latest');
  const [startOffset, setStartOffset] = useState('0');
  const [fetchLimit, setFetchLimit] = useState(30);
  const [messages, setMessages] = useState<KafkaMessageRecord[]>([]);
  const [selectedMsg, setSelectedMsg] = useState<KafkaMessageRecord | null>(null);
  const [liveTail, setLiveTail] = useState(false);
  const lastOffsetRef = useRef<number | null>(null);
  const pollingRef = useRef(false);

  // Produce state
  const [prodPart, setProdPart] = useState(0);
  const [prodKey, setProdKey] = useState('');
  const [prodVal, setProdVal] = useState('{\n  "event": "hello-kafka"\n}');
  const [prodHeaders, setProdHeaders] = useState<{ k: string; v: string }[]>([]);

  // Create Topic modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTopicName, setNewTopicName] = useState('');
  const [newTopicParts, setNewTopicParts] = useState(1);
  const [newTopicRepl, setNewTopicRepl] = useState(1);

  const loadTopics = useCallback(async () => {
    if (!isTauriEnv()) return;
    setLoading(true);
    try {
      const list = await api.kafkaListTopics(connection.id);
      setTopics(list);
      if (list.length > 0 && !activeTopic) {
        setActiveTopic(list[0].name);
      }
      // Automatically collapse the topic sidebar when there is only 1 topic so data gets full width
      if (list.length <= 1) {
        setTopicSidebarOpen(false);
      }
    } catch (e) {
      pushToast({ type: 'error', title: '获取 Kafka Topic 列表失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [connection.id, activeTopic, pushToast]);

  const loadPartitions = useCallback(
    async (topic: string) => {
      if (!isTauriEnv() || !topic) return;
      try {
        const list = await api.kafkaTopicPartitions(connection.id, topic);
        setPartitions(list);
        if (list.length > 0 && !list.some((p) => p.partition === selectedPart)) {
          setSelectedPart(list[0].partition);
          setProdPart(list[0].partition);
        }
      } catch (e) {
        pushToast({ type: 'error', title: '读取分区水位失败', detail: String(e) });
      }
    },
    [connection.id, selectedPart, pushToast],
  );

  const handleFetch = useCallback(async () => {
    if (!activeTopic) return;
    setLoading(true);
    try {
      const list = await api.kafkaFetchMessages({
        connectionId: connection.id,
        topic: activeTopic,
        partition: selectedPart,
        offsetMode,
        startOffset: Number.parseInt(startOffset, 10) || 0,
        limit: fetchLimit,
      });
      setMessages(list);
      if (list.length > 0) {
        lastOffsetRef.current = Math.max(...list.map((m) => m.offset));
      }
      setSelectedMsg(newestFirst ? (list[list.length - 1] ?? null) : (list[0] ?? null));
    } catch (e) {
      pushToast({ type: 'error', title: '拉取 Kafka 消息失败', detail: String(e) });
    } finally {
      setLoading(false);
    }
  }, [connection.id, activeTopic, selectedPart, offsetMode, startOffset, fetchLimit, newestFirst, pushToast]);

  const handleExportMessages = async () => {
    if (displayedMessages.length === 0) {
      pushToast({ type: 'warning', title: '当前无可导出的消息' });
      return;
    }
    const content = JSON.stringify(displayedMessages, null, 2);
    const defaultName = `kafka-${activeTopic || 'topic'}-p${selectedPart}.json`.replace(/[^\w.-]+/g, '_');
    if (!isTauriEnv()) {
      downloadTextFile(defaultName, content, 'application/json');
      return;
    }
    try {
      const target = await saveFileDialog({
        defaultPath: defaultName,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (target) {
        await api.exportQueryToFile(target, content);
        pushToast({ type: 'success', title: `已导出 ${displayedMessages.length} 条消息`, detail: target });
      }
    } catch (e) {
      pushToast({ type: 'error', title: '导出失败', detail: String(e) });
    }
  };

  useEffect(() => {
    if (!liveTail || !activeTopic || !isTauriEnv()) return;
    const poll = async () => {
      if (pollingRef.current) return;
      pollingRef.current = true;
      try {
        const nextList = await api.kafkaFetchMessages({
          connectionId: connection.id,
          topic: activeTopic,
          partition: selectedPart,
          offsetMode: lastOffsetRef.current !== null ? 'offset' : 'latest',
          startOffset: lastOffsetRef.current !== null ? lastOffsetRef.current + 1 : 0,
          limit: 50,
        });
        if (nextList.length > 0) {
          lastOffsetRef.current = Math.max(
            lastOffsetRef.current ?? -1,
            ...nextList.map((m) => m.offset),
          );
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => `${m.partition}-${m.offset}`));
            const merged = [...prev];
            for (const item of nextList) {
              const k = `${item.partition}-${item.offset}`;
              if (!seen.has(k)) {
                seen.add(k);
                merged.push(item);
              }
            }
            return merged.slice(-500);
          });
        }
      } catch {
        // Keep polling quiet on transient timeouts
      } finally {
        pollingRef.current = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    return () => window.clearInterval(timer);
  }, [liveTail, activeTopic, connection.id, selectedPart]);

  useEffect(() => {
    void loadTopics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.id]);

  useEffect(() => {
    if (activeTopic) {
      void loadPartitions(activeTopic);
      setMessages([]);
      setSelectedMsg(null);
      setLiveTail(false);
      lastOffsetRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTopic]);

  useEffect(() => {
    lastOffsetRef.current = null;
  }, [selectedPart]);

  const handleProduce = async () => {
    if (!activeTopic) return;
    try {
      const headers: [string, string][] = prodHeaders.filter((h) => h.k.trim()).map((h) => [h.k.trim(), h.v]);
      const offset = await api.kafkaProduceMessage({
        connectionId: connection.id,
        topic: activeTopic,
        partition: prodPart,
        key: prodKey,
        value: prodVal,
        headers,
      });
      pushToast({ type: 'success', title: `消息发送成功！offset=${offset}` });
      void loadPartitions(activeTopic);
    } catch (e) {
      pushToast({ type: 'error', title: '发送消息失败', detail: String(e) });
    }
  };

  const handleCreateTopic = async () => {
    if (!newTopicName.trim()) return;
    try {
      await api.kafkaCreateTopic(connection.id, newTopicName.trim(), newTopicParts, newTopicRepl);
      setCreateOpen(false);
      setNewTopicName('');
      pushToast({ type: 'success', title: `Topic「${newTopicName.trim()}」创建成功` });
      await loadTopics();
      setActiveTopic(newTopicName.trim());
    } catch (e) {
      pushToast({ type: 'error', title: '创建 Topic 失败', detail: String(e) });
    }
  };

  const handleDeleteTopic = async (name: string) => {
    const ok = await confirm({
      title: `删除 Topic「${name}」`,
      message: `将删除 Kafka Topic ${name} 及其所有分区数据！`,
      danger: true,
      confirmLabel: '删除',
    });
    if (!ok) return;
    try {
      await api.kafkaDeleteTopic(connection.id, name);
      if (activeTopic === name) setActiveTopic('');
      pushToast({ type: 'success', title: `已删除 Topic ${name}` });
      await loadTopics();
    } catch (e) {
      pushToast({ type: 'error', title: '删除 Topic 失败', detail: String(e) });
    }
  };

  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const box = splitBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct =
        splitLayout === 'vertical'
          ? ((ev.clientY - rect.top) / rect.height) * 100
          : ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(20, Math.min(80, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const visibleTopics = topics.filter(
    (t) => !filter.trim() || t.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  const displayedMessages = useMemo(() => {
    const q = msgFilter.trim().toLowerCase();
    const filtered = q
      ? messages.filter(
          (m) =>
            m.key.toLowerCase().includes(q) ||
            m.value.toLowerCase().includes(q) ||
            String(m.offset).includes(q),
        )
      : messages;
    return newestFirst ? [...filtered].reverse() : filtered;
  }, [messages, msgFilter, newestFirst]);

  const formattedPayload = useMemo(() => {
    if (!selectedMsg) return '';
    if (jsonMode === 'raw') return selectedMsg.value;
    try {
      const parsed: unknown = JSON.parse(selectedMsg.value);
      return jsonMode === 'compact' ? formatJsonCompact(parsed) : JSON.stringify(parsed, null, 2);
    } catch {
      return selectedMsg.value;
    }
  }, [selectedMsg, jsonMode]);

  const isTls = connection.sslMode === 'require' || connection.sslMode === 'insecure';
  const payloadBytes = selectedMsg ? new TextEncoder().encode(selectedMsg.value).length : 0;

  return (
    <div className="flex h-full flex-col min-h-0 overflow-hidden" style={{ background: 'var(--bg-surface)' }}>
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setTopicSidebarOpen((v) => !v)}
            className="btn-ghost p-1 cursor-pointer shrink-0"
            title={topicSidebarOpen ? '收起 Topic 列表' : '展开 Topic 列表'}
            style={{ color: !topicSidebarOpen ? 'var(--accent)' : undefined }}
          >
            {topicSidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
          <Layers size={14} className="text-orange-400 shrink-0" />
          <span className="text-[13px] font-semibold truncate">{connection.name}</span>
          <span className="hidden sm:inline font-mono text-[11px] opacity-60 truncate max-w-[180px]">{connection.host}</span>
          {isTls && (
            <span className="rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold shrink-0" style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399' }}>
              {connection.sslMode === 'insecure' ? 'TLS*' : 'TLS'}
            </span>
          )}
          <EnvBadge env={connection.envTag} />
          {!topicSidebarOpen && topics.length > 0 && (
            <select
              value={activeTopic}
              onChange={(e) => setActiveTopic(e.target.value)}
              className="input-field px-2 py-0.5 font-mono text-[11.5px] max-w-[200px]"
              title="切换 Topic"
            >
              {topics.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name} (P{t.partitions.length})
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!connection.readOnly && (
            <button onClick={() => setCreateOpen(true)} className="btn-accent flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer whitespace-nowrap">
              <Plus size={12} /> 新建 Topic
            </button>
          )}
          <button onClick={() => void loadTopics()} className="btn-ghost p-1.5 cursor-pointer" title="刷新 Topics">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Main Split */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Topic Sidebar (collapsible & resizable) */}
        {topicSidebarOpen && (
          <>
          <aside className="flex shrink-0 flex-col min-h-0" style={{ width: topicResize.width, background: 'var(--bg-sidebar)' }}>
            <div className="p-2" style={{ borderBottom: '1px solid var(--border)' }}>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`筛选 Topic (${topics.length})`}
                className="input-field w-full px-2 py-1 text-[11.5px]"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {visibleTopics.map((t) => {
                const act = t.name === activeTopic;
                return (
                  <div
                    key={t.name}
                    onClick={() => setActiveTopic(t.name)}
                    className="group flex items-center gap-1.5 rounded-md px-2 py-1.5 cursor-pointer hover:bg-[var(--hover-bg)]"
                    style={{ background: act ? 'var(--accent-soft)' : undefined }}
                  >
                    <span className="flex-1 truncate font-mono text-[11.5px]" title={t.name}>{t.name}</span>
                    <span className="text-[10px] font-mono opacity-55">P{t.partitions.length}</span>
                    {!connection.readOnly && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteTopic(t.name);
                        }}
                        className="hidden group-hover:block text-red-400 cursor-pointer"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
              {!loading && visibleTopics.length === 0 && (
                <div className="py-8 px-2 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  暂无 Topic
                </div>
              )}
            </div>
            <div className="px-2 py-1 text-[10px]" style={{ borderTop: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              rskafka · TCP / TLS
            </div>
          </aside>
          <ResizeHandle
            onMouseDown={topicResize.onMouseDown}
            onDoubleClick={topicResize.reset}
            title="左右拖拽调整 Topic 列表宽度（双击恢复默认）"
          />
          </>
        )}

        {/* Topic Workspace */}
        <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          {!activeTopic ? (
            <div className="flex flex-1 items-center justify-center text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
              点击左侧 Topic 浏览分区消息、水位或发送测试消息
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between px-3 pt-1 shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-elevated)' }}>
                <div className="flex items-center gap-1">
                  {([['consume', '消息浏览'], ['produce', '发送消息'], ['partitions', `分区水位 (${partitions.length})`]] as const).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setTab(id)}
                      className="px-3 py-1.5 text-[12px] cursor-pointer whitespace-nowrap"
                      style={{
                        color: tab === id ? 'var(--accent)' : 'var(--text-secondary)',
                        borderBottom: `2px solid ${tab === id ? 'var(--accent)' : 'transparent'}`,
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {tab === 'consume' && (
                    <div className="flex items-center gap-0.5 rounded p-0.5" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}>
                      <button
                        onClick={() => setSplitLayout('vertical')}
                        className="rounded p-1 cursor-pointer"
                        style={{ background: splitLayout === 'vertical' ? 'var(--accent-soft)' : 'transparent', color: splitLayout === 'vertical' ? 'var(--accent)' : 'var(--text-secondary)' }}
                        title="上下分栏（宽屏展示全）"
                      >
                        <Rows2 size={12} />
                      </button>
                      <button
                        onClick={() => setSplitLayout('horizontal')}
                        className="rounded p-1 cursor-pointer"
                        style={{ background: splitLayout === 'horizontal' ? 'var(--accent-soft)' : 'transparent', color: splitLayout === 'horizontal' ? 'var(--accent)' : 'var(--text-secondary)' }}
                        title="左右分栏"
                      >
                        <Columns2 size={12} />
                      </button>
                    </div>
                  )}
                  <span className="font-mono text-[12px] font-semibold truncate max-w-[220px]">{activeTopic}</span>
                </div>
              </div>

              {tab === 'consume' && (
                <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
                  {/* Consume Controls */}
                  <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
                    <select value={selectedPart} onChange={(e) => setSelectedPart(Number(e.target.value))} className="input-field px-2 py-1 font-mono text-[11.5px]">
                      {(partitions.length > 0 ? partitions : [{ partition: 0, earliestOffset: 0, latestOffset: 0, messageCount: 0 }]).map((p) => (
                        <option key={p.partition} value={p.partition}>
                          P{p.partition} ({p.earliestOffset}..{p.latestOffset})
                        </option>
                      ))}
                    </select>
                    <select value={offsetMode} onChange={(e) => setOffsetMode(e.target.value as 'latest' | 'earliest' | 'offset')} className="input-field px-2 py-1 text-[11.5px]">
                      <option value="latest">最新 N 条</option>
                      <option value="earliest">从头开始</option>
                      <option value="offset">指定 Offset</option>
                    </select>
                    {offsetMode === 'offset' && (
                      <input value={startOffset} onChange={(e) => setStartOffset(e.target.value)} className="input-field w-24 px-2 py-1 font-mono text-[11.5px]" />
                    )}
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={fetchLimit}
                      onChange={(e) => setFetchLimit(Math.max(1, Math.min(200, Number(e.target.value) || 30)))}
                      className="input-field w-14 px-2 py-1 font-mono text-[11.5px]"
                      title="拉取条数"
                    />
                    <button onClick={() => void handleFetch()} disabled={loading} className="btn-accent flex items-center gap-1 px-3 py-1 text-[11.5px] cursor-pointer whitespace-nowrap">
                      <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> 拉取消息
                    </button>
                    <button
                      onClick={() => setLiveTail((v) => !v)}
                      className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer whitespace-nowrap"
                      style={{
                        background: liveTail ? 'rgba(16,185,129,0.16)' : undefined,
                        borderColor: liveTail ? '#10b981' : undefined,
                        color: liveTail ? '#34d399' : undefined,
                      }}
                      title="每 2.5 秒增量拉取新消息（上限保留 500 条）"
                    >
                      {liveTail ? <Pause size={12} /> : <Play size={12} />}
                      {liveTail ? '追踪中' : 'Live Tail'}
                    </button>
                    <button
                      onClick={() => void handleExportMessages()}
                      disabled={displayedMessages.length === 0}
                      className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11.5px] cursor-pointer whitespace-nowrap disabled:opacity-45"
                      title="将当前列表消息导出为 JSON"
                    >
                      <Download size={12} /> 导出 JSON
                    </button>

                    <div className="ml-auto flex items-center gap-1.5">
                      <div className="relative">
                        <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 opacity-50" />
                        <input
                          value={msgFilter}
                          onChange={(e) => setMsgFilter(e.target.value)}
                          placeholder="筛选已拉取消息..."
                          className="input-field w-40 pl-6 pr-2 py-1 text-[11px]"
                        />
                      </div>
                      <button
                        onClick={() => setNewestFirst((v) => !v)}
                        className="btn-ghost flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer whitespace-nowrap"
                        title="切换 Offset 排序"
                      >
                        <ArrowDownUp size={11} /> {newestFirst ? '最新在上' : '正序'}
                      </button>
                    </div>
                  </div>

                  {/* Resizable Split Message Table + Payload Inspector */}
                  <div
                    ref={splitBoxRef}
                    className={`flex flex-1 min-h-0 min-w-0 overflow-hidden ${splitLayout === 'vertical' ? 'flex-col' : 'flex-row'}`}
                  >
                    {/* Message Table */}
                    <div
                      className="min-h-0 min-w-0 overflow-auto"
                      style={
                        splitLayout === 'vertical'
                          ? { height: `${splitPct}%` }
                          : { width: `${splitPct}%` }
                      }
                    >
                      <table className="data-table w-full table-fixed">
                        <thead>
                          <tr>
                            <th className="w-[74px]">Offset</th>
                            <th className="w-[78px]">时间</th>
                            <th className="w-[120px]">Key</th>
                            <th>Payload 预览</th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayedMessages.map((m) => (
                            <tr
                              key={`${m.partition}-${m.offset}`}
                              onClick={() => setSelectedMsg(m)}
                              className="cursor-pointer"
                              style={{ background: selectedMsg?.offset === m.offset ? 'var(--accent-soft)' : undefined }}
                            >
                              <td className="font-mono text-[11.5px]">{m.offset}</td>
                              <td
                                className="font-mono text-[11px] opacity-75"
                                title={new Date(m.timestamp).toLocaleString('zh-CN', { hour12: false })}
                              >
                                {formatTimeCompact(m.timestamp)}
                              </td>
                              <td className="font-mono text-[11.5px] truncate" title={m.key}>{m.key || '-'}</td>
                              <td className="font-mono text-[11.5px] truncate opacity-90" title={m.value.slice(0, 400)}>
                                {m.value}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {displayedMessages.length === 0 && (
                        <div className="py-10 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                          {messages.length === 0 ? '点击「拉取消息」从所选分区读取数据' : '无匹配筛选条件的消息'}
                        </div>
                      )}
                    </div>

                    {/* Draggable Divider */}
                    <div
                      onMouseDown={startSplitDrag}
                      className={
                        splitLayout === 'vertical'
                          ? 'h-1.5 shrink-0 cursor-row-resize hover:bg-[var(--accent)] transition'
                          : 'w-1.5 shrink-0 cursor-col-resize hover:bg-[var(--accent)] transition'
                      }
                      style={{ background: 'var(--border)' }}
                      title="拖拽调整分栏大小"
                    />

                    {/* Payload Detail Inspector */}
                    <div className="flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden" style={{ background: 'var(--bg-editor)' }}>
                      {selectedMsg ? (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
                            <div className="flex items-center gap-2 font-mono text-[11.5px] min-w-0">
                              <span className="font-semibold">P{selectedMsg.partition} · Offset {selectedMsg.offset}</span>
                              <span className="opacity-65 hidden sm:inline">
                                {new Date(selectedMsg.timestamp).toLocaleString('zh-CN', { hour12: false })}
                              </span>
                              <span className="rounded px-1.5 py-0.5 text-[10px] opacity-80" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                                {formatBytes(payloadBytes)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <div className="flex items-center rounded p-0.5 text-[10.5px]" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}>
                                {([['compact', '紧凑数组'], ['expanded', '完整展开'], ['raw', 'Raw']] as const).map(([mode, lbl]) => (
                                  <button
                                    key={mode}
                                    onClick={() => setJsonMode(mode)}
                                    className="rounded px-1.5 py-0.5 cursor-pointer"
                                    style={{
                                      background: jsonMode === mode ? 'var(--accent-soft)' : 'transparent',
                                      color: jsonMode === mode ? 'var(--accent)' : 'var(--text-secondary)',
                                    }}
                                  >
                                    {lbl}
                                  </button>
                                ))}
                              </div>
                              <button
                                onClick={() => setWrapLines((v) => !v)}
                                className="btn-ghost p-1 cursor-pointer"
                                style={{ color: wrapLines ? 'var(--accent)' : undefined }}
                                title={wrapLines ? '已开启自动换行（点击关闭）' : '点击开启自动换行'}
                              >
                                <WrapText size={12} />
                              </button>
                              <button
                                onClick={async () => {
                                  await copyToClipboard(formattedPayload);
                                  pushToast({ type: 'success', title: '已复制 Payload' });
                                }}
                                className="btn-ghost p-1 cursor-pointer"
                                title="复制当前格式内容"
                              >
                                <Copy size={12} />
                              </button>
                              <button
                                onClick={() => {
                                  const hdrText = selectedMsg.headers.length
                                    ? `\nHeaders: ${selectedMsg.headers.map(([k, v]) => `${k}=${v}`).join(', ')}`
                                    : '';
                                  const body = formattedPayload.slice(0, 4000);
                                  const trunc = formattedPayload.length > 4000 ? '\n（已截取前 4000 字符）' : '';
                                  openAiWithPrompt(
                                    `请解读以下 Kafka 消息（Topic: \`${activeTopic}\`, Partition: ${selectedMsg.partition}, Offset: ${selectedMsg.offset}, Key: \`${selectedMsg.key || '-'}\`${hdrText}），说明核心字段业务含义、异常点或数据特征：\n\`\`\`json\n${body}\n\`\`\`${trunc}`,
                                    true,
                                  );
                                }}
                                className="btn-ghost flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] cursor-pointer whitespace-nowrap"
                                style={{ color: 'var(--accent)' }}
                                title="发送当前消息至 AI 解读字段与内容"
                              >
                                <Sparkles size={11} /> AI 解读消息
                              </button>
                              <button
                                onClick={() => setFullscreenOpen(true)}
                                className="btn-ghost p-1 cursor-pointer"
                                title="全屏放大查看"
                              >
                                <Maximize2 size={12} />
                              </button>
                            </div>
                          </div>

                          {selectedMsg.headers.length > 0 && (
                            <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-3 py-1 text-[11px] font-mono opacity-85 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
                              {selectedMsg.headers.map(([k, v], i) => (
                                <span key={i}><span className="opacity-60">{k}:</span> {v}</span>
                              ))}
                            </div>
                          )}

                          <pre
                            className={`flex-1 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed selectable ${
                              wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                            }`}
                          >
                            {formattedPayload}
                          </pre>
                        </>
                      ) : (
                        <div className="flex h-full items-center justify-center text-[12px]" style={{ color: 'var(--text-muted)' }}>
                          选择消息查看完整 JSON 与 Headers
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'produce' && (
                <div className="flex flex-1 flex-col min-h-0 p-4 gap-3 overflow-auto">
                  {connection.readOnly ? (
                    <div className="text-[12.5px] text-amber-400">当前连接为只读保护模式，不允许发送消息。</div>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <label className="text-[12px]">
                          <span className="mr-1.5 opacity-70">分区</span>
                          <select value={prodPart} onChange={(e) => setProdPart(Number(e.target.value))} className="input-field px-2 py-1 font-mono">
                            {(partitions.length > 0 ? partitions : [{ partition: 0 }]).map((p) => (
                              <option key={p.partition} value={p.partition}>{p.partition}</option>
                            ))}
                          </select>
                        </label>
                        <input value={prodKey} onChange={(e) => setProdKey(e.target.value)} placeholder="Message Key（可选）" className="input-field flex-1 min-w-[200px] px-3 py-1 font-mono text-[12px]" />
                        <button
                          onClick={() => {
                            try { setProdVal(JSON.stringify(JSON.parse(prodVal), null, 2)); }
                            catch { pushToast({ type: 'warning', title: 'JSON 格式无效' }); }
                          }}
                          className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
                        >
                          <Wand2 size={12} /> 美化 JSON
                        </button>
                      </div>
                      <textarea
                        value={prodVal}
                        onChange={(e) => setProdVal(e.target.value)}
                        className="input-field flex-1 min-h-[180px] p-3 font-mono text-[12px] selectable resize-none"
                      />
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                          <span>Headers ({prodHeaders.length})</span>
                          <button onClick={() => setProdHeaders([...prodHeaders, { k: '', v: '' }])} className="btn-ghost px-2 py-0.5 text-[11px] cursor-pointer">+ Header</button>
                        </div>
                        {prodHeaders.map((h, i) => (
                          <div key={i} className="flex gap-2">
                            <input value={h.k} onChange={(e) => setProdHeaders(prodHeaders.map((x, idx) => (idx === i ? { ...x, k: e.target.value } : x)))} placeholder="Key" className="input-field w-40 px-2 py-1 font-mono text-[11.5px]" />
                            <input value={h.v} onChange={(e) => setProdHeaders(prodHeaders.map((x, idx) => (idx === i ? { ...x, v: e.target.value } : x)))} placeholder="Value" className="input-field flex-1 px-2 py-1 font-mono text-[11.5px]" />
                            <button onClick={() => setProdHeaders(prodHeaders.filter((_, idx) => idx !== i))} className="text-red-400 cursor-pointer"><Trash2 size={12} /></button>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <button onClick={() => void handleProduce()} className="btn-accent flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] font-medium cursor-pointer">
                          <Send size={13} /> 发送到 {activeTopic}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {tab === 'partitions' && (
                <div className="flex-1 overflow-auto">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Partition</th>
                        <th>Earliest Offset</th>
                        <th>Latest Offset (HW)</th>
                        <th>估计消息数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {partitions.map((p) => (
                        <tr key={p.partition}>
                          <td className="font-mono font-semibold">{p.partition}</td>
                          <td className="font-mono">{p.earliestOffset}</td>
                          <td className="font-mono">{p.latestOffset}</td>
                          <td className="font-mono text-emerald-400">{p.messageCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Fullscreen Payload Modal */}
      {fullscreenOpen && selectedMsg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-5"
          style={{ background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)' }}
          onClick={() => setFullscreenOpen(false)}
        >
          <div
            className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden shadow-2xl"
            style={{ background: 'var(--bg-editor)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 shrink-0" style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' }}>
              <div className="flex items-center gap-2 font-mono text-[12.5px]">
                <span className="font-semibold">{activeTopic} · P{selectedMsg.partition} · Offset {selectedMsg.offset}</span>
                <span className="opacity-65">{new Date(selectedMsg.timestamp).toLocaleString('zh-CN', { hour12: false })}</span>
                <span className="rounded px-1.5 py-0.5 text-[10.5px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  {formatBytes(payloadBytes)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={async () => {
                    await copyToClipboard(formattedPayload);
                    pushToast({ type: 'success', title: '已复制 Payload' });
                  }}
                  className="btn-ghost flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  <Copy size={12} /> 复制
                </button>
                <button onClick={() => setFullscreenOpen(false)} className="opacity-70 hover:opacity-100 cursor-pointer p-1">
                  <X size={16} />
                </button>
              </div>
            </div>
            <pre
              className={`flex-1 overflow-auto p-4 font-mono text-[12px] leading-relaxed selectable ${
                wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
              }`}
            >
              {formattedPayload}
            </pre>
          </div>
        </div>
      )}

      {/* Create Topic Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setCreateOpen(false)}>
          <div className="w-full max-w-sm p-5 shadow-2xl" style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-lg)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14.5px] font-semibold">新建 Kafka Topic</h3>
              <button onClick={() => setCreateOpen(false)} className="cursor-pointer"><X size={15} /></button>
            </div>
            <div className="space-y-3 text-[12.5px]">
              <input value={newTopicName} onChange={(e) => setNewTopicName(e.target.value)} placeholder="Topic 名称" className="input-field w-full px-3 py-1.5 font-mono" />
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="block mb-1 text-[11px] opacity-70">分区数</span>
                  <input type="number" min={1} value={newTopicParts} onChange={(e) => setNewTopicParts(Math.max(1, Number(e.target.value) || 1))} className="input-field w-full px-2.5 py-1.5 font-mono" />
                </label>
                <label>
                  <span className="block mb-1 text-[11px] opacity-70">副本因子</span>
                  <input type="number" min={1} value={newTopicRepl} onChange={(e) => setNewTopicRepl(Math.max(1, Number(e.target.value) || 1))} className="input-field w-full px-2.5 py-1.5 font-mono" />
                </label>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setCreateOpen(false)} className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">取消</button>
              <button onClick={() => void handleCreateTopic()} className="btn-accent px-4 py-1.5 text-[12px] cursor-pointer">创建</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
