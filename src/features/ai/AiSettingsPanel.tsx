import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, isTauriEnv } from '@/lib/ipc';
import { useAppStore } from '@/store/useAppStore';
import type { AiConfig } from '@/lib/types';
import { AI_PROVIDER_PRESETS, findAiPreset } from './aiPresets';

const DEFAULT_CFG: AiConfig = {
  enabled: false,
  providerPreset: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  temperature: 0.2,
  sendSchema: true,
  sendSampleRows: false,
  timeoutSecs: 90,
  hasApiKey: false,
};

export const AiSettingsPanel: React.FC = () => {
  const { pushToast, setAiDrawerOpen } = useAppStore();
  const [cfg, setCfg] = useState<AiConfig>(DEFAULT_CFG);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    if (!isTauriEnv()) return;
    api
      .aiGetConfig()
      .then((c) => setCfg(c))
      .catch(() => {});
  }, []);

  const applyPreset = (id: string) => {
    const p = findAiPreset(id);
    setCfg((prev) => ({
      ...prev,
      providerPreset: p.id,
      baseUrl: p.baseUrl || prev.baseUrl,
      model: p.defaultModel || prev.model,
    }));
    setTestResult(null);
  };

  const handleSave = async () => {
    if (!cfg.baseUrl.trim() || !cfg.model.trim()) {
      pushToast({ type: 'warning', title: '请填写模型 Base URL 与模型名称' });
      return;
    }
    setSaving(true);
    try {
      const saved = await api.aiSaveConfig({
        enabled: cfg.enabled,
        providerPreset: cfg.providerPreset,
        baseUrl: cfg.baseUrl.trim(),
        model: cfg.model.trim(),
        temperature: cfg.temperature,
        sendSchema: cfg.sendSchema,
        sendSampleRows: cfg.sendSampleRows,
        timeoutSecs: cfg.timeoutSecs,
        apiKey: apiKeyDraft.trim() || undefined,
      });
      setCfg(saved);
      setApiKeyDraft('');
      pushToast({
        type: 'success',
        title: saved.enabled ? 'AI 配置已保存并启用' : 'AI 配置已保存（当前未启用）',
      });
    } catch (e) {
      pushToast({ type: 'error', title: '保存 AI 配置失败', detail: String(e) });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await api.aiTestConnection({
        enabled: true,
        providerPreset: cfg.providerPreset,
        baseUrl: cfg.baseUrl.trim(),
        model: cfg.model.trim(),
        temperature: cfg.temperature,
        sendSchema: cfg.sendSchema,
        sendSampleRows: cfg.sendSampleRows,
        timeoutSecs: Math.min(30, cfg.timeoutSecs),
        apiKey: apiKeyDraft.trim() || undefined,
      });
      setTestResult({ ok: true, msg });
    } catch (e) {
      setTestResult({ ok: false, msg: String(e) });
    } finally {
      setTesting(false);
    }
  };

  const handleFetchModels = async () => {
    if (!cfg.baseUrl.trim()) {
      pushToast({ type: 'warning', title: '请先填写 Base URL' });
      return;
    }
    setFetchingModels(true);
    try {
      const list = await api.aiListModels({
        enabled: true,
        providerPreset: cfg.providerPreset,
        baseUrl: cfg.baseUrl.trim(),
        model: cfg.model.trim(),
        temperature: cfg.temperature,
        sendSchema: cfg.sendSchema,
        sendSampleRows: cfg.sendSampleRows,
        timeoutSecs: 20,
        apiKey: apiKeyDraft.trim() || undefined,
      });
      setAvailableModels(list);
      if (list.length === 0) {
        pushToast({ type: 'info', title: '接口未返回可选模型列表，请手动填写' });
      } else {
        if (!cfg.model.trim() || !list.includes(cfg.model.trim())) {
          setCfg((prev) => ({ ...prev, model: list[0] }));
        }
        pushToast({ type: 'success', title: `已拉取 ${list.length} 个可用模型`, detail: '点击模型输入框即可下拉选择' });
      }
    } catch (e) {
      pushToast({ type: 'error', title: '拉取模型列表失败', detail: String(e) });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleClearKey = async () => {
    try {
      await api.aiClearApiKey();
      setCfg((prev) => ({ ...prev, hasApiKey: false }));
      setApiKeyDraft('');
      pushToast({ type: 'info', title: '已从 Windows 凭据管理器清除 API Key' });
    } catch (e) {
      pushToast({ type: 'error', title: '清除失败', detail: String(e) });
    }
  };

  const activePreset = findAiPreset(cfg.providerPreset);
  const localPresets = AI_PROVIDER_PRESETS.filter((p) => p.kind === 'local');
  const cloudPresets = AI_PROVIDER_PRESETS.filter((p) => p.kind === 'cloud');

  return (
    <div className="grid grid-cols-1 gap-5 max-w-4xl">
      {/* Enable Switch */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[14.5px] font-semibold">启用 AI 助手（可选 · 默认关闭）</h2>
          <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            支持 SQL 自然语言生成/报错修复、本机进程/端口/服务只读智能查询。不启用时不发起任何外部请求。
          </p>
        </div>
        <div className="flex items-center gap-3">
          {cfg.enabled && (
            <button
              onClick={() => setAiDrawerOpen(true)}
              className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer"
            >
              打开助手 (Ctrl+J)
            </button>
          )}
          <label className="flex items-center gap-2 text-[13px] font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => setCfg((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>{cfg.enabled ? '已启用' : '未启用'}</span>
          </label>
        </div>
      </div>

      {/* Presets */}
      <div className="surface-card space-y-4">
        <div>
          <div className="text-[12px] font-semibold mb-2 flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <Cpu size={13} className="text-emerald-400" /> 本地离线模型（数据不出本机，无需 API Key）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {localPresets.map((p) => {
              const act = cfg.providerPreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => applyPreset(p.id)}
                  className="rounded-lg p-3 text-left transition cursor-pointer"
                  style={{
                    background: act ? 'var(--accent-soft)' : 'var(--bg-editor)',
                    border: `1.5px solid ${act ? 'var(--accent)' : 'var(--border)'}`,
                  }}
                >
                  <div className="text-[12.5px] font-semibold">{p.name}</div>
                  <div className="text-[11px] opacity-70 mt-0.5">{p.note}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-[12px] font-semibold mb-2 flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <Cloud size={13} style={{ color: 'var(--accent)' }} /> 云端 OpenAI 兼容接口
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {cloudPresets.map((p) => {
              const act = cfg.providerPreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => applyPreset(p.id)}
                  className="rounded-lg p-2.5 text-left transition cursor-pointer"
                  style={{
                    background: act ? 'var(--accent-soft)' : 'var(--bg-editor)',
                    border: `1.5px solid ${act ? 'var(--accent)' : 'var(--border)'}`,
                  }}
                >
                  <div className="text-[12.5px] font-semibold truncate">{p.name}</div>
                  <div className="text-[10.5px] opacity-70 mt-0.5 truncate">{p.note}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Endpoint & Key */}
      <div className="surface-card space-y-3.5 text-[12.5px]">
        <h3 className="text-[14px] font-semibold">接口与模型配置</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label>
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>Base URL（OpenAI 兼容端点）</span>
            <input
              value={cfg.baseUrl}
              onChange={(e) => setCfg((prev) => ({ ...prev, baseUrl: e.target.value }))}
              placeholder="https://api.deepseek.com/v1"
              className="input-field w-full px-3 py-1.5 font-mono text-[12px]"
            />
          </label>
          <label>
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>模型名称</span>
            <div className="flex gap-1.5">
              <input
                list="ai-available-models"
                value={cfg.model}
                onChange={(e) => setCfg((prev) => ({ ...prev, model: e.target.value }))}
                placeholder="deepseek-chat / mimo-v2.6-pro"
                className="input-field flex-1 min-w-0 px-3 py-1.5 font-mono text-[12px]"
              />
              <button
                type="button"
                disabled={fetchingModels || !isTauriEnv()}
                onClick={() => void handleFetchModels()}
                className="btn-ghost flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] whitespace-nowrap cursor-pointer disabled:opacity-50"
                title="请求 /v1/models 拉取准确模型 ID（避免大小写填错）"
              >
                <RefreshCw size={12} className={fetchingModels ? 'animate-spin' : ''} />
                拉取
              </button>
            </div>
            <datalist id="ai-available-models">
              {availableModels.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
        </div>

        <label className="block">
          <span className="flex items-center gap-1.5 mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
            <KeyRound size={12} />
            API Key（加密保存至 Windows 凭据管理器，{activePreset.requiresKey ? '云端接口必填' : '本地模型可留空'}）
          </span>
          <div className="flex gap-2">
            <input
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder={cfg.hasApiKey ? '已安全保存，留空则保持不变' : activePreset.requiresKey ? 'sk-...' : '本地模型无需填写'}
              className="input-field flex-1 px-3 py-1.5 font-mono text-[12px]"
            />
            {cfg.hasApiKey && (
              <button
                onClick={() => void handleClearKey()}
                className="btn-ghost flex items-center gap-1 px-3 py-1.5 text-[12px] text-red-400 cursor-pointer"
                title="从系统凭据管理器删除已保存的 Key"
              >
                <Trash2 size={13} /> 清除
              </button>
            )}
          </div>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
          <div>
            <div className="flex justify-between text-[11.5px] mb-1">
              <span style={{ color: 'var(--text-secondary)' }}>采样温度 (Temperature)</span>
              <span className="font-mono" style={{ color: 'var(--accent)' }}>{cfg.temperature.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.1}
              value={cfg.temperature}
              onChange={(e) => setCfg((prev) => ({ ...prev, temperature: Number(e.target.value) }))}
              className="w-full accent-[var(--accent)]"
            />
          </div>
          <div>
            <div className="flex justify-between text-[11.5px] mb-1">
              <span style={{ color: 'var(--text-secondary)' }}>请求超时 (秒)</span>
              <span className="font-mono" style={{ color: 'var(--accent)' }}>{cfg.timeoutSecs}s</span>
            </div>
            <input
              type="range"
              min={15}
              max={180}
              step={5}
              value={cfg.timeoutSecs}
              onChange={(e) => setCfg((prev) => ({ ...prev, timeoutSecs: Number(e.target.value) }))}
              className="w-full accent-[var(--accent)]"
            />
          </div>
        </div>

        <div className="rounded-lg p-3 space-y-2.5 mt-2" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
          <div className="flex items-center gap-1.5 text-[12px] font-semibold">
            <ShieldCheck size={14} className="text-emerald-400" /> 安全与隐私控制
          </div>
          <label className="flex items-center justify-between gap-3 cursor-pointer text-[12px]">
            <span>允许发送当前库相关表结构与字段注释（不含连接密码、私钥或表数据）</span>
            <input
              type="checkbox"
              checked={cfg.sendSchema}
              onChange={(e) => setCfg((prev) => ({ ...prev, sendSchema: e.target.checked }))}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
          <div className="text-[11px] opacity-70">
            硬性策略：AI 仅拥有本机 CPU/内存/进程/端口/服务的只读查询权限；所有杀进程、释放端口、启停服务与执行 SQL 均须你手动点击按钮并经过二次确认。
          </div>
        </div>

        {testResult && (
          <div
            className="flex items-start gap-2 rounded-md p-2.5 text-[12px] selectable"
            style={{
              background: testResult.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
              border: `1px solid ${testResult.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
              color: testResult.ok ? '#34d399' : '#f87171',
            }}
          >
            {testResult.ok ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <XCircle size={15} className="shrink-0 mt-0.5" />}
            <span className="break-all">{testResult.msg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <button
            disabled={testing || !isTauriEnv()}
            onClick={() => void handleTest()}
            className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
          >
            {testing ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />}
            测试连通性
          </button>
          <button
            disabled={saving || !isTauriEnv()}
            onClick={() => void handleSave()}
            className="btn-accent px-5 py-1.5 text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存 AI 配置'}
          </button>
        </div>
      </div>
    </div>
  );
};
