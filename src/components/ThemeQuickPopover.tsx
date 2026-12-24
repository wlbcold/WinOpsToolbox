import React, { useEffect, useRef, useState } from 'react';
import { Monitor, Moon, Palette, SlidersHorizontal, Sun } from 'lucide-react';
import { ACCENT_SWATCHES, THEME_PRESETS } from '@/lib/theme';
import { useAppStore } from '@/store/useAppStore';

export const ThemeQuickPopover: React.FC = () => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { theme, setThemePreset, setThemeColor, setThemeMode, setActivePage } = useAppStore();

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition hover:bg-[var(--hover-bg)] cursor-pointer"
        style={{ color: 'var(--text-secondary)' }}
        title="快速切换界面配色"
      >
        <span
          className="h-3 w-3 rounded-full shadow-sm"
          style={{ background: theme.colors.accent, border: '1px solid var(--border-strong)' }}
        />
        <Palette size={13} />
      </button>

      {open && (
        <div
          className="fixed right-16 top-10 z-50 w-72 p-3.5 shadow-2xl"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius-lg)',
          }}
        >
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              快速自定义外观
            </span>
            <div className="flex gap-1 rounded-md p-0.5" style={{ background: 'var(--bg-editor)' }}>
              {(
                [
                  ['dark', Moon, '深色'],
                  ['light', Sun, '浅色'],
                  ['system', Monitor, '系统'],
                ] as const
              ).map(([m, Icon, label]) => (
                <button
                  key={m}
                  onClick={() => setThemeMode(m)}
                  title={label}
                  className="rounded px-1.5 py-1 transition cursor-pointer"
                  style={{
                    background: theme.mode === m ? 'var(--accent-soft)' : 'transparent',
                    color: theme.mode === m ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  <Icon size={12} />
                </button>
              ))}
            </div>
          </div>

          <div className="text-[11px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>
            主题预设
          </div>
          <div className="grid grid-cols-4 gap-1.5 mb-3">
            {THEME_PRESETS.map((preset) => {
              const active = theme.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  onClick={() => setThemePreset(preset.id)}
                  className="group flex flex-col items-center gap-1 rounded-lg p-1.5 transition cursor-pointer"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                  }}
                  title={preset.name}
                >
                  <div className="flex items-center gap-0.5">
                    <span
                      className="h-3.5 w-3.5 rounded-sm"
                      style={{
                        background: preset.colors.bgApp,
                        border: `1px solid ${preset.mode === 'light' ? 'rgba(15,23,42,0.22)' : 'rgba(255,255,255,0.22)'}`,
                      }}
                    />
                    <span
                      className="h-3.5 w-3.5 rounded-sm"
                      style={{
                        background: preset.colors.accent,
                        border: `1px solid ${preset.mode === 'light' ? 'rgba(15,23,42,0.22)' : 'rgba(255,255,255,0.22)'}`,
                      }}
                    />
                  </div>
                  <span
                    className="text-[10px] truncate w-full text-center"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {preset.name.slice(0, 4)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="text-[11px] mb-1.5 flex items-center justify-between" style={{ color: 'var(--text-secondary)' }}>
            <span>强调色</span>
            <span className="font-mono text-[10px]">{theme.colors.accent.toUpperCase()}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mb-3">
            {ACCENT_SWATCHES.map((hex) => (
              <button
                key={hex}
                onClick={() => setThemeColor('accent', hex)}
                className="h-5 w-5 rounded-full transition hover:scale-110 cursor-pointer"
                style={{
                  background: hex,
                  boxShadow:
                    theme.colors.accent.toLowerCase() === hex.toLowerCase()
                      ? '0 0 0 2px var(--bg-surface), 0 0 0 4px var(--text-primary)'
                      : 'none',
                }}
              />
            ))}
            <label
              className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed text-[10px] cursor-pointer"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
              title="自定义任意强调色"
            >
              +
              <input
                type="color"
                className="sr-only"
                value={theme.colors.accent}
                onChange={(e) => setThemeColor('accent', e.target.value)}
              />
            </label>
          </div>

          <button
            onClick={() => {
              setOpen(false);
              setActivePage('settings');
            }}
            className="btn-ghost w-full flex items-center justify-center gap-1.5 py-1.5 text-[12px] cursor-pointer"
          >
            <SlidersHorizontal size={13} />
            打开完整配色与字体设置
          </button>
        </div>
      )}
    </div>
  );
};
