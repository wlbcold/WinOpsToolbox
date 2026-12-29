import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { EnvTag } from '@/lib/types';

export const EnvBadge: React.FC<{ env: EnvTag | string }> = ({ env }) => {
  const upper = env.toUpperCase();
  const styles =
    upper === 'PROD'
      ? { bg: 'rgba(239, 68, 68, 0.16)', fg: '#f87171', border: 'rgba(239, 68, 68, 0.35)' }
      : upper === 'TEST'
        ? { bg: 'rgba(56, 189, 248, 0.14)', fg: '#38bdf8', border: 'rgba(56, 189, 248, 0.35)' }
        : { bg: 'rgba(16, 185, 129, 0.14)', fg: '#34d399', border: 'rgba(16, 185, 129, 0.35)' };
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider"
      style={{ background: styles.bg, color: styles.fg, border: `1px solid ${styles.border}` }}
    >
      {upper}
    </span>
  );
};

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
    <div>
      <h1 className="text-[19px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
        {title}
      </h1>
      {subtitle && (
        <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center py-14 px-6 text-center">
    <div
      className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl"
      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
    >
      {icon}
    </div>
    <p className="text-[14px] font-medium" style={{ color: 'var(--text-primary)' }}>
      {title}
    </p>
    <p className="mt-1 max-w-md text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const ConfirmModal: React.FC = () => {
  const confirmState = useAppStore((s) => s.confirmState);
  const closeConfirm = useAppStore((s) => s.closeConfirm);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    setTyped('');
  }, [confirmState]);

  if (!confirmState) return null;

  const canConfirm = !confirmState.requireText || typed.trim() === confirmState.requireText.trim();

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      style={{ background: 'rgba(0, 0, 0, 0.58)', backdropFilter: 'blur(4px)' }}
      onClick={() => closeConfirm(false)}
    >
      <div
        className="w-full max-w-md shadow-2xl"
        style={{
          background: 'var(--bg-surface)',
          border: `1px solid ${confirmState.danger ? 'rgba(239,68,68,0.45)' : 'var(--border-strong)'}`,
          borderRadius: 'var(--radius-lg)',
          padding: '20px',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
            style={{
              background: confirmState.danger ? 'rgba(239, 68, 68, 0.16)' : 'var(--accent-soft)',
              color: confirmState.danger ? '#f87171' : 'var(--accent)',
            }}
          >
            <AlertTriangle size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              {confirmState.title}
            </h3>
            <p
              className="mt-1.5 text-[12.5px] leading-relaxed whitespace-pre-wrap selectable"
              style={{ color: 'var(--text-secondary)' }}
            >
              {confirmState.message}
            </p>
            {confirmState.requireText && (
              <div className="mt-3">
                <label className="block text-[11.5px] mb-1" style={{ color: 'var(--text-secondary)' }}>
                  请输入 <code className="font-mono font-bold text-red-400">{confirmState.requireText}</code> 以确认：
                </label>
                <input
                  type="text"
                  autoFocus
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  className="input-field w-full px-3 py-1.5 text-[12.5px] font-mono"
                  placeholder={confirmState.requireText}
                />
              </div>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost px-3.5 py-1.5 text-[12.5px]" onClick={() => closeConfirm(false)}>
            {confirmState.cancelLabel ?? '取消'}
          </button>
          <button
            disabled={!canConfirm}
            className={confirmState.danger ? 'rounded-[var(--radius-sm)] px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-red-600 hover:bg-red-500 disabled:opacity-45 cursor-pointer' : 'btn-accent px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer'}
            onClick={() => closeConfirm(true)}
          >
            {confirmState.confirmLabel ?? '确认执行'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ToastContainer: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-11 right-4 z-[90] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
          ) : t.type === 'error' ? (
            <XCircle size={16} className="text-red-400 shrink-0" />
          ) : t.type === 'warning' ? (
            <AlertTriangle size={16} className="text-amber-400 shrink-0" />
          ) : (
            <Info size={16} style={{ color: 'var(--accent)' }} className="shrink-0" />
          );
        const borderColor =
          t.type === 'error'
            ? 'rgba(239,68,68,0.45)'
            : t.type === 'success'
              ? 'rgba(16,185,129,0.4)'
              : t.type === 'warning'
                ? 'rgba(245,158,11,0.4)'
                : 'var(--border-strong)';
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-lg p-3 shadow-xl selectable"
            style={{
              background: 'var(--bg-surface)',
              border: `1px solid ${borderColor}`,
            }}
          >
            {icon}
            <div className="flex-1 min-w-0">
              <div className="text-[12.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                {t.title}
              </div>
              {t.detail && (
                <div
                  className="mt-0.5 text-[11.5px] break-words line-clamp-3"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t.detail}
                </div>
              )}
            </div>
            <button
              onClick={() => dismissToast(t.id)}
              className="opacity-60 hover:opacity-100 cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
