import type { ThemeColors, ThemeConfig, ThemePreset } from './types';

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'midnight-indigo',
    name: '午夜靛蓝',
    subtitle: '深邃专业 · 默认推荐',
    mode: 'dark',
    colors: {
      accent: '#6366f1',
      bgApp: '#0b0e14',
      bgSidebar: '#10141e',
      bgSurface: '#131926',
      bgElevated: '#1a2234',
      bgEditor: '#0d111a',
      textPrimary: '#e6ebf5',
      textSecondary: '#8f9bb3',
      border: '#232c40',
    },
  },
  {
    id: 'obsidian-emerald',
    name: '曜石翠绿',
    subtitle: '黑客终端 · 低眩光',
    mode: 'dark',
    colors: {
      accent: '#10b981',
      bgApp: '#0a0f0e',
      bgSidebar: '#0f1614',
      bgSurface: '#131d1a',
      bgElevated: '#1a2824',
      bgEditor: '#0b1210',
      textPrimary: '#e6f2ee',
      textSecondary: '#8aa79d',
      border: '#22352f',
    },
  },
  {
    id: 'nord-frost',
    name: '北欧霜蓝',
    subtitle: '冷静柔和 · 护眼耐看',
    mode: 'dark',
    colors: {
      accent: '#88c0d0',
      bgApp: '#1b2029',
      bgSidebar: '#212733',
      bgSurface: '#272e3b',
      bgElevated: '#313a4a',
      bgEditor: '#1e242e',
      textPrimary: '#eceff4',
      textSecondary: '#9aa5b8',
      border: '#384355',
    },
  },
  {
    id: 'violet-pulse',
    name: '极光紫韵',
    subtitle: '炫彩科技 · 高对比',
    mode: 'dark',
    colors: {
      accent: '#a855f7',
      bgApp: '#0d0a14',
      bgSidebar: '#130e1f',
      bgSurface: '#191329',
      bgElevated: '#231b38',
      bgEditor: '#0f0b18',
      textPrimary: '#efe9f7',
      textSecondary: '#a093b8',
      border: '#2e2347',
    },
  },
  {
    id: 'solar-ember',
    name: '琥珀余晖',
    subtitle: '暖调石墨 · 醒目聚焦',
    mode: 'dark',
    colors: {
      accent: '#f59e0b',
      bgApp: '#110f0d',
      bgSidebar: '#181411',
      bgSurface: '#1e1a16',
      bgElevated: '#28221c',
      bgEditor: '#13100d',
      textPrimary: '#f5efe8',
      textSecondary: '#ab9f91',
      border: '#352d25',
    },
  },
  {
    id: 'sakura-rose',
    name: '绯樱暮色',
    subtitle: '温润浪漫 · 别致撞色',
    mode: 'dark',
    colors: {
      accent: '#f43f5e',
      bgApp: '#120d11',
      bgSidebar: '#191218',
      bgSurface: '#211720',
      bgElevated: '#2c1f2a',
      bgEditor: '#140e13',
      textPrimary: '#f7ecf1',
      textSecondary: '#ad94a0',
      border: '#392836',
    },
  },
  {
    id: 'clean-light',
    name: '纯净云白',
    subtitle: '明亮通透 · 日间首选',
    mode: 'light',
    colors: {
      accent: '#4f46e5',
      bgApp: '#f4f6fa',
      bgSidebar: '#ffffff',
      bgSurface: '#ffffff',
      bgElevated: '#f1f4f9',
      bgEditor: '#fafbfd',
      textPrimary: '#0f172a',
      textSecondary: '#5b667a',
      border: '#e1e6ef',
    },
  },
  {
    id: 'warm-paper',
    name: '暖纸书卷',
    subtitle: '柔和米白 · 久看不累',
    mode: 'light',
    colors: {
      accent: '#0f766e',
      bgApp: '#f6f2ea',
      bgSidebar: '#fcfaf5',
      bgSurface: '#fffdf9',
      bgElevated: '#efe9dd',
      bgEditor: '#fbf8f2',
      textPrimary: '#1f1c18',
      textSecondary: '#6b6257',
      border: '#e2d9c8',
    },
  },
];

export const ACCENT_SWATCHES = [
  '#6366f1',
  '#3b82f6',
  '#06b6d4',
  '#10b981',
  '#22c55e',
  '#eab308',
  '#f59e0b',
  '#f97316',
  '#f43f5e',
  '#ec4899',
  '#a855f7',
  '#64748b',
];

export const DEFAULT_THEME_CONFIG: ThemeConfig = {
  mode: 'dark',
  presetId: 'midnight-indigo',
  colors: { ...THEME_PRESETS[0].colors },
  radius: 10,
  density: 'standard',
  editorFontSize: 13.5,
  terminalFontSize: 13,
  sqlCaseMode: 'upper',
  acceptOnEnter: false,
  glassSidebar: true,
};

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [99, 102, 241];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastForeground(hex: string): string {
  return getLuminance(hex) > 0.45 ? '#0f172a' : '#ffffff';
}

export function shiftColor(hex: string, amount: number): string {
  const [r, g, b] = parseHex(hex);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const nr = clamp(r + amount);
  const ng = clamp(g + amount);
  const nb = clamp(b + amount);
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

export function isLightHex(hex: string): boolean {
  return getLuminance(hex) > 0.5;
}

export function deriveColorsForMode(colors: ThemeColors, targetMode: 'dark' | 'light'): ThemeColors {
  const currentIsLight = isLightHex(colors.bgApp);
  if ((targetMode === 'light') === currentIsLight) {
    return colors;
  }
  const fallbackPreset =
    THEME_PRESETS.find((p) => p.mode === targetMode) ?? THEME_PRESETS[0];
  return {
    ...fallbackPreset.colors,
    accent: colors.accent,
  };
}

export function applyThemeToDom(config: ThemeConfig): 'dark' | 'light' {
  const systemLight =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: light)').matches;
  const effectiveMode: 'dark' | 'light' =
    config.mode === 'system' ? (systemLight ? 'light' : 'dark') : config.mode;
  const c = config.colors;
  const root = document.documentElement;
  root.setAttribute('data-theme', effectiveMode);
  root.setAttribute('data-density', config.density);

  const accentFg = getContrastForeground(c.accent);
  const accentHover = isLightHex(c.accent) ? shiftColor(c.accent, -22) : shiftColor(c.accent, 22);

  root.style.setProperty('--accent', c.accent);
  root.style.setProperty('--accent-hover', accentHover);
  root.style.setProperty('--accent-fg', accentFg);
  root.style.setProperty('--accent-soft', hexToRgba(c.accent, effectiveMode === 'dark' ? 0.16 : 0.12));
  root.style.setProperty('--accent-ring', hexToRgba(c.accent, 0.35));

  root.style.setProperty('--bg-app', c.bgApp);
  root.style.setProperty(
    '--bg-sidebar',
    config.glassSidebar ? hexToRgba(c.bgSidebar, effectiveMode === 'dark' ? 0.88 : 0.92) : c.bgSidebar,
  );
  root.style.setProperty('--bg-surface', c.bgSurface);
  root.style.setProperty('--bg-elevated', c.bgElevated);
  root.style.setProperty('--bg-editor', c.bgEditor);
  root.style.setProperty('--text-primary', c.textPrimary);
  root.style.setProperty('--text-secondary', c.textSecondary);
  root.style.setProperty('--text-muted', hexToRgba(c.textSecondary, 0.72));
  root.style.setProperty('--border', c.border);
  root.style.setProperty('--border-strong', isLightHex(c.border) ? shiftColor(c.border, -18) : shiftColor(c.border, 22));
  root.style.setProperty('--hover-bg', isLightHex(c.bgSurface) ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.05)');
  root.style.setProperty('--radius', `${config.radius}px`);
  root.style.setProperty('--radius-sm', `${Math.max(4, config.radius - 3)}px`);
  root.style.setProperty('--radius-lg', `${Math.min(20, config.radius + 4)}px`);
  root.style.setProperty('--editor-font-size', `${config.editorFontSize}px`);
  root.style.setProperty('--terminal-font-size', `${config.terminalFontSize}px`);

  return effectiveMode;
}
