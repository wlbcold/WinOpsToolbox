import { create } from 'zustand';
import {
  DEFAULT_THEME_CONFIG,
  THEME_PRESETS,
  applyThemeToDom,
  deriveColorsForMode,
} from '@/lib/theme';
import { api, isTauriEnv } from '@/lib/ipc';
import type { AiDbContext, AiSshContext, NavPage, ThemeColors, ThemeConfig, ThemeMode } from '@/lib/types';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  detail?: string;
}

export interface ConfirmState {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  requireText?: string;
  resolve: (confirmed: boolean) => void;
}

const LOCAL_THEME_KEY = 'winops_toolbox_theme_v1';

function loadCachedTheme(): ThemeConfig {
  try {
    const raw = localStorage.getItem(LOCAL_THEME_KEY);
    if (!raw) return DEFAULT_THEME_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ThemeConfig>;
    return {
      ...DEFAULT_THEME_CONFIG,
      ...parsed,
      colors: {
        ...DEFAULT_THEME_CONFIG.colors,
        ...(parsed.colors ?? {}),
      },
    };
  } catch {
    return DEFAULT_THEME_CONFIG;
  }
}

function persistTheme(config: ThemeConfig) {
  try {
    localStorage.setItem(LOCAL_THEME_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
  if (isTauriEnv()) {
    void api.saveSetting('theme_config', JSON.stringify(config)).catch(() => {
      // backend may still be initializing
    });
  }
}

interface AppState {
  activePage: NavPage;
  setActivePage: (page: NavPage) => void;
  focusPid: number | null;
  jumpToProcess: (pid: number) => void;
  clearFocusPid: () => void;

  theme: ThemeConfig;
  effectiveMode: 'dark' | 'light';
  initTheme: () => Promise<void>;
  setThemePreset: (presetId: string) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setThemeColor: <K extends keyof ThemeColors>(key: K, value: string) => void;
  updateTheme: (patch: Partial<Omit<ThemeConfig, 'colors'>>) => void;
  importThemeJson: (json: string) => boolean;
  resetTheme: () => void;

  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;

  settingsTab: 'theme' | 'editor' | 'ai' | 'system';
  setSettingsTab: (tab: 'theme' | 'editor' | 'ai' | 'system') => void;
  openAiSettings: () => void;

  aiDrawerOpen: boolean;
  setAiDrawerOpen: (open: boolean) => void;
  aiPendingPrompt: { prompt: string; autoSend?: boolean; seq: number } | null;
  openAiWithPrompt: (prompt: string, autoSend?: boolean) => void;
  clearAiPendingPrompt: () => void;
  aiDbContext: AiDbContext | null;
  setAiDbContext: (ctx: AiDbContext | null) => void;
  aiSqlBridge: {
    insertSql?: (sql: string) => void;
    newQuerySql?: (sql: string) => void;
    runSql?: (sql: string) => Promise<void>;
  };
  setAiSqlBridge: (bridge: {
    insertSql?: (sql: string) => void;
    newQuerySql?: (sql: string) => void;
    runSql?: (sql: string) => Promise<void>;
  }) => void;
  aiSshContext: AiSshContext | null;
  setAiSshContext: (ctx: AiSshContext | null) => void;
  aiSshBridge: {
    sendToTerminal?: (cmd: string) => void;
    fillBroadcast?: (cmd: string) => void;
    saveQuickCmd?: (cmd: string) => Promise<void>;
  };
  setAiSshBridge: (bridge: {
    sendToTerminal?: (cmd: string) => void;
    fillBroadcast?: (cmd: string) => void;
    saveQuickCmd?: (cmd: string) => Promise<void>;
  }) => void;
  aiCodeTarget: 'api-body' | 'mongo-filter' | 'regex' | 'cron' | null;
  setAiCodeTarget: (target: 'api-body' | 'mongo-filter' | 'regex' | 'cron' | null) => void;
  aiToolBridge: {
    applyApiBody?: (json: string) => void;
    applyMongoFilter?: (json: string) => void;
    applyRegex?: (pattern: string) => void;
    applyCron?: (expr: string) => void;
  };
  patchAiToolBridge: (patch: {
    applyApiBody?: ((json: string) => void) | undefined;
    applyMongoFilter?: ((json: string) => void) | undefined;
    applyRegex?: ((pattern: string) => void) | undefined;
    applyCron?: ((expr: string) => void) | undefined;
  }) => void;

  opsNavRequest: {
    tab: 'hosts' | 'env' | 'startup' | 'disk' | 'logs' | 'proxy' | 'audit';
    diskPath?: string;
    seq: number;
  } | null;
  openOpsTab: (tab: 'hosts' | 'env' | 'startup' | 'disk' | 'logs' | 'proxy' | 'audit', diskPath?: string) => void;
  clearOpsNavRequest: () => void;

  tableDataRefreshSeq: number;
  bumpTableDataRefresh: () => void;

  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;

  confirmState: ConfirmState | null;
  confirm: (opts: Omit<ConfirmState, 'resolve'>) => Promise<boolean>;
  closeConfirm: (result: boolean) => void;

  activeTasks: number;
  beginTask: () => void;
  endTask: () => void;
}

const initialTheme = loadCachedTheme();
const initialEffective =
  typeof document !== 'undefined' ? applyThemeToDom(initialTheme) : 'dark';

export const useAppStore = create<AppState>((set, get) => ({
  activePage: 'dashboard',
  setActivePage: (page) => set({ activePage: page }),
  focusPid: null,
  jumpToProcess: (pid) => set({ activePage: 'system-processes', focusPid: pid }),
  clearFocusPid: () => set({ focusPid: null }),

  theme: initialTheme,
  effectiveMode: initialEffective,

  initTheme: async () => {
    let next = get().theme;
    if (isTauriEnv()) {
      try {
        const settings = await api.getSettings();
        if (settings.theme_config) {
          const parsed = JSON.parse(settings.theme_config) as Partial<ThemeConfig>;
          next = {
            ...DEFAULT_THEME_CONFIG,
            ...parsed,
            colors: {
              ...DEFAULT_THEME_CONFIG.colors,
              ...(parsed.colors ?? {}),
            },
          };
          localStorage.setItem(LOCAL_THEME_KEY, JSON.stringify(next));
        }
      } catch {
        // fallback to cached theme
      }
    }
    const effective = applyThemeToDom(next);
    set({ theme: next, effectiveMode: effective });
  },

  setThemePreset: (presetId) => {
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const prev = get().theme;
    const next: ThemeConfig = {
      ...prev,
      mode: preset.mode,
      presetId: preset.id,
      colors: { ...preset.colors },
    };
    const effective = applyThemeToDom(next);
    persistTheme(next);
    set({ theme: next, effectiveMode: effective });
  },

  setThemeMode: (mode) => {
    const prev = get().theme;
    const systemLight =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)').matches;
    const target: 'dark' | 'light' =
      mode === 'system' ? (systemLight ? 'light' : 'dark') : mode;
    const colors = deriveColorsForMode(prev.colors, target);
    const next: ThemeConfig = {
      ...prev,
      mode,
      presetId: 'custom',
      colors,
    };
    const effective = applyThemeToDom(next);
    persistTheme(next);
    set({ theme: next, effectiveMode: effective });
  },

  setThemeColor: (key, value) => {
    const prev = get().theme;
    const next: ThemeConfig = {
      ...prev,
      presetId: 'custom',
      colors: {
        ...prev.colors,
        [key]: value,
      },
    };
    const effective = applyThemeToDom(next);
    persistTheme(next);
    set({ theme: next, effectiveMode: effective });
  },

  updateTheme: (patch) => {
    const prev = get().theme;
    const next: ThemeConfig = {
      ...prev,
      ...patch,
    };
    const effective = applyThemeToDom(next);
    persistTheme(next);
    set({ theme: next, effectiveMode: effective });
  },

  importThemeJson: (json) => {
    try {
      const parsed = JSON.parse(json) as Partial<ThemeConfig>;
      if (!parsed.colors || !parsed.colors.accent || !parsed.colors.bgApp) {
        return false;
      }
      const next: ThemeConfig = {
        ...DEFAULT_THEME_CONFIG,
        ...parsed,
        presetId: 'custom',
        colors: {
          ...DEFAULT_THEME_CONFIG.colors,
          ...parsed.colors,
        },
      };
      const effective = applyThemeToDom(next);
      persistTheme(next);
      set({ theme: next, effectiveMode: effective });
      return true;
    } catch {
      return false;
    }
  },

  resetTheme: () => {
    const next: ThemeConfig = {
      ...DEFAULT_THEME_CONFIG,
      colors: { ...DEFAULT_THEME_CONFIG.colors },
    };
    const effective = applyThemeToDom(next);
    persistTheme(next);
    set({ theme: next, effectiveMode: effective });
  },

  commandPaletteOpen: false,
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  settingsTab: 'theme',
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  openAiSettings: () => set({ activePage: 'settings', settingsTab: 'ai', aiDrawerOpen: false }),

  aiDrawerOpen: false,
  setAiDrawerOpen: (aiDrawerOpen) => set({ aiDrawerOpen }),
  aiPendingPrompt: null,
  openAiWithPrompt: (prompt, autoSend = false) =>
    set({
      aiDrawerOpen: true,
      aiPendingPrompt: { prompt, autoSend, seq: Date.now() },
    }),
  clearAiPendingPrompt: () => set({ aiPendingPrompt: null }),
  aiDbContext: null,
  setAiDbContext: (aiDbContext) => set({ aiDbContext }),
  aiSqlBridge: {},
  setAiSqlBridge: (aiSqlBridge) => set({ aiSqlBridge }),
  aiSshContext: null,
  setAiSshContext: (aiSshContext) => set({ aiSshContext }),
  aiSshBridge: {},
  setAiSshBridge: (aiSshBridge) => set({ aiSshBridge }),
  aiCodeTarget: null,
  setAiCodeTarget: (aiCodeTarget) => set({ aiCodeTarget }),
  aiToolBridge: {},
  patchAiToolBridge: (patch) => set((s) => ({ aiToolBridge: { ...s.aiToolBridge, ...patch } })),
  opsNavRequest: null,
  openOpsTab: (tab, diskPath) =>
    set({ activePage: 'ops-tools', opsNavRequest: { tab, diskPath, seq: Date.now() } }),
  clearOpsNavRequest: () => set({ opsNavRequest: null }),

  tableDataRefreshSeq: 0,
  bumpTableDataRefresh: () => set((s) => ({ tableDataRefreshSeq: s.tableDataRefreshSeq + 1 })),

  toasts: [],
  pushToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...toast, id }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, toast.type === 'error' ? 5600 : 3400);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  confirmState: null,
  confirm: (opts) =>
    new Promise<boolean>((resolve) => {
      set({ confirmState: { ...opts, resolve } });
    }),
  closeConfirm: (result) => {
    const cur = get().confirmState;
    if (cur) {
      cur.resolve(result);
    }
    set({ confirmState: null });
  },

  activeTasks: 0,
  beginTask: () => set((s) => ({ activeTasks: s.activeTasks + 1 })),
  endTask: () => set((s) => ({ activeTasks: Math.max(0, s.activeTasks - 1) })),
}));
