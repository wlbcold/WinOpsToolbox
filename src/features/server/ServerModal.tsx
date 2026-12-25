import React, { useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  Loader2,
  PlugZap,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/ipc';
import type { EnvTag, ServerProfile } from '@/lib/types';

export type ServerFormState = Partial<ServerProfile> & { password?: string };

interface ServerModalProps {
  initial: ServerFormState;
  existingGroups: string[];
  servers: ServerProfile[];
  onClose: () => void;
  onSave: (form: ServerFormState, connectNow: boolean) => Promise<void>;
}

export const ServerModal: React.FC<ServerModalProps> = ({
  initial,
  existingGroups,
  servers,
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState<ServerFormState>(initial);
  const [showPw, setShowPw] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const handleBrowseKey = async () => {
    const file = await openFileDialog({
      multiple: false,
      title: '选择 SSH 私钥文件',
    });
    if (typeof file === 'string') {
      setForm((prev) => ({ ...prev, keyPath: file }));
    }
  };

  const handleTest = async () => {
    if (!form.host?.trim() || !form.username?.trim()) {
      setTestResult({ ok: false, msg: '请先填写主机地址与用户名' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await api.sshTestConnectionRaw({
        id: form.id,
        groupName: form.groupName || '默认分组',
        name: form.name || form.host,
        envTag: form.envTag || 'DEV',
        host: form.host.trim(),
        port: Number(form.port) || 22,
        username: form.username.trim(),
        authType: form.authType || 'password',
        keyPath: form.keyPath || '',
        password: form.password || undefined,
        notes: form.notes || '',
        jumpServerId: form.jumpServerId || '',
      });
      setTestResult({ ok: true, msg });
    } catch (e) {
      setTestResult({ ok: false, msg: String(e) });
    } finally {
      setTesting(false);
    }
  };

  const submit = async (connectNow: boolean) => {
    setSaving(true);
    try {
      await onSave(form, connectNow);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl p-5 shadow-2xl"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[15.5px] font-semibold">
            {form.id ? '编辑 SSH 会话属性' : '新建 SSH 会话'}
          </h3>
          <button onClick={onClose} className="opacity-65 hover:opacity-100 cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <datalist id="ssh-groups-list">
          {existingGroups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>

        <div className="grid grid-cols-2 gap-3 text-[12.5px]">
          <label>
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>会话名称</span>
            <input
              value={form.name ?? ''}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field w-full px-3 py-1.5"
              placeholder="例如：跳板机 / 生产-01"
            />
          </label>
          <label>
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>所属分组</span>
            <input
              list="ssh-groups-list"
              value={form.groupName ?? '默认分组'}
              onChange={(e) => setForm({ ...form, groupName: e.target.value })}
              className="input-field w-full px-3 py-1.5"
              placeholder="默认分组"
            />
          </label>

          <label className="col-span-2 sm:col-span-1">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>主机 IP / 域名</span>
            <input
              value={form.host ?? ''}
              onChange={(e) => setForm({ ...form, host: e.target.value })}
              className="input-field w-full px-3 py-1.5 font-mono"
              placeholder="192.168.1.10"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>端口</span>
              <input
                type="number"
                value={form.port ?? 22}
                onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                className="input-field w-full px-3 py-1.5 font-mono"
              />
            </label>
            <label>
              <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>环境</span>
              <select
                value={form.envTag ?? 'DEV'}
                onChange={(e) => setForm({ ...form, envTag: e.target.value as EnvTag })}
                className="input-field w-full px-2 py-1.5"
              >
                <option value="DEV">DEV</option>
                <option value="TEST">TEST</option>
                <option value="PROD">PROD</option>
              </select>
            </label>
          </div>

          <label className="col-span-2">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              用户名（完整支持 JumpServer 等长用户名如 JMS-xxx）
            </span>
            <input
              value={form.username ?? 'root'}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              className="input-field w-full px-3 py-1.5 font-mono text-[12px]"
              placeholder="root"
            />
          </label>

          <label className="col-span-2">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>认证方式</span>
            <select
              value={form.authType ?? 'password'}
              onChange={(e) => setForm({ ...form, authType: e.target.value as 'password' | 'key' })}
              className="input-field w-full px-3 py-1.5"
            >
              <option value="password">密码 / 交互式认证（自动兼容 JumpServer keyboard-interactive）</option>
              <option value="key">SSH 私钥文件（仅保存路径，安全不上传）</option>
            </select>
          </label>

          {form.authType === 'key' && (
            <label className="col-span-2">
              <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>私钥文件路径</span>
              <div className="flex gap-2">
                <input
                  value={form.keyPath ?? ''}
                  onChange={(e) => setForm({ ...form, keyPath: e.target.value })}
                  className="input-field flex-1 px-3 py-1.5 font-mono text-[12px]"
                  placeholder="C:\Users\name\.ssh\id_ed25519"
                />
                <button
                  onClick={() => void handleBrowseKey()}
                  className="btn-ghost px-3 flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen size={13} /> 浏览
                </button>
              </div>
            </label>
          )}

          <label className="col-span-2">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              {form.authType === 'key' ? '私钥口令（无口令可留空）' : '密码 / 堡垒机令牌（加密存于 Windows 凭据管理器）'}
            </span>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                value={form.password ?? ''}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="input-field w-full pl-3 pr-9 py-1.5 font-mono text-[12px]"
                placeholder={form.hasPassword ? '已安全保存，留空则保持原密码不变' : '输入密码或令牌'}
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100 cursor-pointer"
                title={showPw ? '隐藏密码' : '显示密码'}
              >
                {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </label>

          <label className="col-span-2">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              跳板机 (ProxyJump，可选 — 最大支持 3 跳级联)
            </span>
            <select
              value={form.jumpServerId ?? ''}
              onChange={(e) => setForm({ ...form, jumpServerId: e.target.value })}
              className="input-field w-full px-3 py-1.5"
            >
              <option value="">直连（不经过跳板机）</option>
              {servers
                .filter((s) => s.id !== form.id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.username}@{s.host}:{s.port})
                  </option>
                ))}
            </select>
          </label>

          <label className="col-span-2">
            <span className="block mb-1 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>备注（可选）</span>
            <input
              value={form.notes ?? ''}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="input-field w-full px-3 py-1.5"
              placeholder="服务器用途、负责人等说明"
            />
          </label>
        </div>

        {testResult && (
          <div
            className="mt-3 flex items-start gap-2 rounded-md p-2.5 text-[12px] selectable"
            style={{
              background: testResult.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
              border: `1px solid ${testResult.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
              color: testResult.ok ? '#34d399' : '#f87171',
            }}
          >
            {testResult.ok ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <XCircle size={15} className="shrink-0 mt-0.5" />}
            <span className="break-words">{testResult.msg}</span>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <button
            disabled={testing}
            onClick={() => void handleTest()}
            className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer"
          >
            {testing ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />}
            测试连接
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-ghost px-3.5 py-1.5 text-[12.5px] cursor-pointer">
              取消
            </button>
            <button
              disabled={saving}
              onClick={() => void submit(false)}
              className="btn-ghost px-3.5 py-1.5 text-[12.5px] cursor-pointer"
            >
              仅保存
            </button>
            <button
              disabled={saving}
              onClick={() => void submit(true)}
              className="btn-accent px-4 py-1.5 text-[12.5px] font-medium cursor-pointer"
            >
              {saving ? '保存中...' : '保存并连接'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
