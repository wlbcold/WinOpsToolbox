import React, { useEffect, useState } from 'react';
import { open as openFileDialog, save as saveFileDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  Check,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Lock,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Sun,
  Upload,
} from 'lucide-react';
import { EnvBadge, SectionHeader } from '@/components/Common';
import { AiSettingsPanel } from '@/features/ai/AiSettingsPanel';
import { api, isTauriEnv } from '@/lib/ipc';
import { ACCENT_SWATCHES, THEME_PRESETS } from '@/lib/theme';
import { downloadTextFile } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import type { AppPathsInfo, SqlCaseMode, ThemeColors, UiDensity, UpdateCheckResult } from '@/lib/types';

const COLOR_FIELDS: { key: keyof ThemeColors; label: string; desc: string }[] = [
  { key: 'accent', label: '主强调色', desc: '按钮、激活态、光标、焦点环' },
  { key: 'bgApp', label: '窗口底色', desc: '最底层主背景颜色' },
  { key: 'bgSidebar', label: '侧边栏背景', desc: '顶部标题栏与左侧导航背景' },
  { key: 'bgSurface', label: '卡片表面色', desc: '面板、表格容器、弹窗底色' },
  { key: 'bgElevated', label: '悬浮层背景', desc: '表头、次级按钮、选中底色' },
  { key: 'bgEditor', label: '编辑器/终端底色', desc: 'SQL 编辑器与输入框背景' },
  { key: 'textPrimary', label: '主文字颜色', desc: '标题、正文、数据数值' },
  { key: 'textSecondary', label: '次级文字颜色', desc: '说明文本、图标、时间戳' },
  { key: 'border', label: '边框分割线', desc: '卡片与布局分割线颜色' },
];

export const SettingsPage: React.FC<{ appPaths: AppPathsInfo | null }> = ({ appPaths }) => {
  const {
    theme,
    setThemeMode,
    setThemePreset,
    setThemeColor,
    updateTheme,
    importThemeJson,
    resetTheme,
    pushToast,
    confirm,
    settingsTab,
    setSettingsTab,
  } = useAppStore();
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const tab = settingsTab;
  const setTab = setSettingsTab;
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [backupPass, setBackupPass] = useState('');
  const [includeSecrets, setIncludeSecrets] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);

  useEffect(() => {
    setImportText('');
  }, [showImport]);

  useEffect(() => {
    if (!isTauriEnv()) return;
    api
      .getSettings()
      .then((m) => {
        if (m.minimize_to_tray !== undefined) {
          setMinimizeToTray(m.minimize_to_tray !== 'false');
        }
      })
      .catch(() => {});
  }, []);

  const handleToggleTray = async (checked: boolean) => {
    setMinimizeToTray(checked);
    try {
      await api.setMinimizeToTray(checked);
      pushToast({
        type: 'success',
        title: checked ? '已开启关闭时最小化到托盘' : '已设为关闭窗口直接退出',
      });
    } catch (e) {
      pushToast({ type: 'error', title: '保存托盘设置失败', detail: String(e) });
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await api.checkLatestRelease();
      setUpdateResult(res);
      pushToast({
        type: res.hasUpdate ? 'info' : 'success',
        title: res.hasUpdate ? `发现新版本 v${res.latestVersion}` : `当前已是最新版本 (v${res.currentVersion})`,
      });
    } catch (e) {
      pushToast({ type: 'error', title: '检查更新失败', detail: String(e) });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleExportEncrypted = async () => {
    if (backupPass.length < 4) {
      pushToast({ type: 'warning', title: '请输入至少 4 位加密口令' });
      return;
    }
    setBackupBusy(true);
    try {
      const bundle = await api.exportEncryptedConfig(backupPass, includeSecrets);
      const target = await saveFileDialog({
        defaultPath: `winops-config-${new Date().toISOString().slice(0, 10)}.winops`,
        filters: [{ name: 'WinOps 加密配置包', extensions: ['winops', 'json'] }],
      });
      if (target) {
        await api.exportQueryToFile(target, bundle);
        pushToast({ type: 'success', title: '加密配置已导出', detail: target });
      }
    } catch (e) {
      pushToast({ type: 'error', title: '导出失败', detail: String(e) });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportEncrypted = async () => {
    if (!backupPass) {
      pushToast({ type: 'warning', title: '请先输入解密口令' });
      return;
    }
    const picked = await openFileDialog({
      multiple: false,
      filters: [{ name: 'WinOps 加密配置包', extensions: ['winops', 'json'] }],
    });
    if (typeof picked !== 'string') return;
    setBackupBusy(true);
    try {
      const raw = await api.importSqlFile(picked);
      const summary = await api.importEncryptedConfig(raw, backupPass);
      pushToast({ type: 'success', title: '加密配置导入成功', detail: summary });
    } catch (e) {
      pushToast({ type: 'error', title: '导入失败（请核对口令与文件）', detail: String(e) });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportTheme = () => {
    const json = JSON.stringify(theme, null, 2);
    downloadTextFile(`winops-theme-${theme.presetId}.json`, json, 'application/json');
    pushToast({ type: 'success', title: '主题配置已导出' });
  };

  const handleImportTheme = () => {
    if (importThemeJson(importText)) {
      pushToast({ type: 'success', title: '自定义主题已导入并生效' });
      setShowImport(false);
    } else {
      pushToast({ type: 'error', title: '主题 JSON 格式无效', detail: '需要包含 colors.accent 与 colors.bgApp 等字段' });
    }
  };

  const handleBackup = async () => {
    try {
      const target = await api.backupDatabase();
      pushToast({ type: 'success', title: '本地 SQLite 备份成功', detail: target });
    } catch (e) {
      pushToast({ type: 'error', title: '备份失败', detail: String(e) });
    }
  };

  const handleElevate = async () => {
    const ok = await confirm({
      title: '以管理员权限重启',
      message: '即将触发 Windows UAC 提权确认，重启后可以管理受保护的系统服务与高权限进程。确定继续？',
      confirmLabel: '重启为管理员',
    });
    if (!ok) return;
    try {
      await api.restartAsAdmin();
    } catch (e) {
      pushToast({ type: 'error', title: '提权重启失败', detail: String(e) });
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <SectionHeader
        title="设置与自定义配色"
        subtitle="所有外观颜色、编辑器偏好均实时生效并持久化到本地 SQLite"
        actions={
          <div className="flex items-center gap-2">
            <button onClick={handleExportTheme} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer">
              <Download size={13} />
              导出主题
            </button>
            <button onClick={() => setShowImport((v) => !v)} className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer">
              <Upload size={13} />
              导入主题
            </button>
            <button
              onClick={() => {
                resetTheme();
                pushToast({ type: 'info', title: '已恢复默认主题' });
              }}
              className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
            >
              <RotateCcw size={13} />
              恢复默认
            </button>
          </div>
        }
      />

      {/* Tabs */}
      <div
        className="inline-flex rounded-lg p-1 mb-5"
        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
      >
        {(
          [
            ['theme', '外观与配色', Palette],
            ['editor', 'SQL 与终端', Database],
            ['ai', 'AI 助手', Sparkles],
            ['system', '单机数据与权限', Shield],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className="flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-[12.5px] font-medium transition cursor-pointer"
              style={{
                background: active ? 'var(--accent)' : 'transparent',
                color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <Icon size={14} />
              {label}
            </button>
          );
        })}
      </div>

      {showImport && (
        <div className="surface-card mb-5">
          <div className="text-[13px] font-semibold mb-2">粘贴主题 JSON</div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={5}
            className="input-field w-full p-2.5 text-[12px] font-mono selectable"
            placeholder='{"colors": {"accent": "#10b981", "bgApp": "#0a0f0e", ...}}'
          />
          <div className="mt-2 flex justify-end gap-2">
            <button onClick={() => setShowImport(false)} className="btn-ghost px-3 py-1 text-[12px] cursor-pointer">
              取消
            </button>
            <button onClick={handleImportTheme} className="btn-accent px-3 py-1 text-[12px] cursor-pointer">
              应用 JSON
            </button>
          </div>
        </div>
      )}

      {tab === 'theme' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="xl:col-span-2 flex flex-col gap-5">
            {/* Mode & Presets */}
            <div className="surface-card">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-[14px] font-semibold">色彩模式与精选预设</h2>
                  <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    点击任意预设立即切换全站、SQL 编辑器与 SSH 终端配色
                  </p>
                </div>
                <div className="flex gap-1 rounded-lg p-1" style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}>
                  {(
                    [
                      ['dark', Moon, '深色'],
                      ['light', Sun, '浅色'],
                      ['system', Monitor, '跟随系统'],
                    ] as const
                  ).map(([m, Icon, label]) => (
                    <button
                      key={m}
                      onClick={() => setThemeMode(m)}
                      className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] transition cursor-pointer"
                      style={{
                        background: theme.mode === m ? 'var(--accent-soft)' : 'transparent',
                        color: theme.mode === m ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    >
                      <Icon size={13} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {THEME_PRESETS.map((preset) => {
                  const active = theme.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      onClick={() => setThemePreset(preset.id)}
                      className="relative flex flex-col gap-2 rounded-[var(--radius)] p-2.5 text-left transition cursor-pointer"
                      style={{
                        background: preset.colors.bgSurface,
                        border: `1.5px solid ${active ? preset.colors.accent : preset.colors.border}`,
                        boxShadow: active ? `0 0 0 3px ${preset.colors.accent}2a` : 'none',
                      }}
                    >
                      {active && (
                        <span
                          className="absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full"
                          style={{ background: preset.colors.accent, color: '#fff' }}
                        >
                          <Check size={10} />
                        </span>
                      )}
                      {/* Mini UI Preview */}
                      <div
                        className="flex h-12 w-full overflow-hidden rounded-md border"
                        style={{ borderColor: preset.colors.border, background: preset.colors.bgApp }}
                      >
                        <div className="w-6 shrink-0 p-1" style={{ background: preset.colors.bgSidebar }}>
                          <div className="h-1.5 w-3 rounded-full mb-1" style={{ background: preset.colors.accent }} />
                          <div className="h-1 w-3 rounded-full opacity-35" style={{ background: preset.colors.textSecondary }} />
                        </div>
                        <div className="flex-1 p-1.5 flex flex-col justify-between">
                          <div className="h-1.5 w-10 rounded-full opacity-60" style={{ background: preset.colors.textPrimary }} />
                          <div className="flex gap-1">
                            <div className="h-4 flex-1 rounded" style={{ background: preset.colors.bgEditor }} />
                            <div className="h-4 w-5 rounded" style={{ background: preset.colors.accent }} />
                          </div>
                        </div>
                      </div>
                      <div>
                        <div className="text-[12.5px] font-semibold" style={{ color: preset.colors.textPrimary }}>
                          {preset.name}
                        </div>
                        <div className="text-[10.5px]" style={{ color: preset.colors.textSecondary }}>
                          {preset.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Color Pickers */}
            <div className="surface-card">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-[14px] font-semibold">自定义调色板</h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      onClick={() => setThemeColor('accent', hex)}
                      title={`主色 ${hex}`}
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
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {COLOR_FIELDS.map((field) => (
                  <label
                    key={field.key}
                    className="flex items-center gap-3 rounded-[var(--radius-sm)] p-2.5 cursor-pointer transition hover:border-[var(--border-strong)]"
                    style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
                  >
                    <input
                      type="color"
                      value={theme.colors[field.key]}
                      onChange={(e) => setThemeColor(field.key, e.target.value)}
                      className="h-9 w-9 shrink-0 cursor-pointer rounded-md border-0 bg-transparent p-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                        {field.label}
                      </div>
                      <div className="text-[10.5px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {field.desc}
                      </div>
                      <div className="text-[10.5px] font-mono mt-0.5 uppercase" style={{ color: 'var(--accent)' }}>
                        {theme.colors[field.key]}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Right Live Preview & Layout Controls */}
          <div className="flex flex-col gap-5">
            <div className="surface-card">
              <h2 className="text-[14px] font-semibold mb-3">实时效果预览</h2>
              <div
                className="rounded-[var(--radius)] p-3.5"
                style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--accent)' }} />
                    <span className="text-[12.5px] font-semibold">orders_db</span>
                  </div>
                  <EnvBadge env="DEV" />
                </div>
                <pre
                  className="rounded-md p-2.5 font-mono text-[12px] overflow-x-auto"
                  style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                >
                  <span style={{ color: 'var(--accent)', fontWeight: 700 }}>SELECT</span> id, amount{'\n'}
                  <span style={{ color: 'var(--accent)', fontWeight: 700 }}>FROM</span> orders{'\n'}
                  <span style={{ color: 'var(--accent)', fontWeight: 700 }}>WHERE</span> status ={' '}
                  <span className="text-emerald-400">&apos;paid&apos;</span>;
                </pre>
                <div className="mt-3 flex gap-2">
                  <button className="btn-accent flex-1 py-1.5 text-[12px] font-medium cursor-pointer">执行 SQL</button>
                  <button className="btn-ghost px-3 py-1.5 text-[12px] cursor-pointer">格式化</button>
                </div>
              </div>
            </div>

            <div className="surface-card flex flex-col gap-4">
              <h2 className="text-[14px] font-semibold">界面布局与圆角</h2>

              <div>
                <div className="flex justify-between text-[12px] mb-1.5">
                  <span>组件圆角</span>
                  <span className="font-mono" style={{ color: 'var(--accent)' }}>{theme.radius}px</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={18}
                  value={theme.radius}
                  onChange={(e) => updateTheme({ radius: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>

              <div>
                <div className="text-[12px] mb-1.5">信息密度</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['compact', '紧凑'],
                      ['standard', '标准'],
                      ['comfortable', '宽松'],
                    ] as [UiDensity, string][]
                  ).map(([d, label]) => (
                    <button
                      key={d}
                      onClick={() => updateTheme({ density: d })}
                      className="rounded-[var(--radius-sm)] py-1.5 text-[12px] transition cursor-pointer"
                      style={{
                        background: theme.density === d ? 'var(--accent-soft)' : 'var(--bg-editor)',
                        border: `1px solid ${theme.density === d ? 'var(--accent)' : 'var(--border)'}`,
                        color: theme.density === d ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between text-[12.5px] cursor-pointer">
                <span>侧栏毛玻璃质感</span>
                <input
                  type="checkbox"
                  checked={theme.glassSidebar}
                  onChange={(e) => updateTheme({ glassSidebar: e.target.checked })}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {tab === 'editor' && (
        <div className="grid grid-cols-1 gap-5 max-w-3xl">
          <div className="surface-card flex flex-col gap-5">
            <h2 className="text-[14px] font-semibold">SQL 智能补全与编辑器设置</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex justify-between text-[12px] mb-1.5">
                  <span>SQL 编辑器字号</span>
                  <span className="font-mono" style={{ color: 'var(--accent)' }}>{theme.editorFontSize}px</span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={18}
                  step={0.5}
                  value={theme.editorFontSize}
                  onChange={(e) => updateTheme({ editorFontSize: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>

              <div>
                <div className="flex justify-between text-[12px] mb-1.5">
                  <span>SSH 终端字号</span>
                  <span className="font-mono" style={{ color: 'var(--accent)' }}>{theme.terminalFontSize}px</span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={18}
                  step={1}
                  value={theme.terminalFontSize}
                  onChange={(e) => updateTheme({ terminalFontSize: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
            </div>

            <div>
              <div className="text-[12.5px] font-medium mb-2">补全关键字大小写（例如输入 fr）</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['upper', '大写（FROM）'],
                    ['lower', '小写（from）'],
                    ['preserve', '跟随输入大小写'],
                  ] as [SqlCaseMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => updateTheme({ sqlCaseMode: mode })}
                    className="rounded-[var(--radius-sm)] py-2 text-[12px] transition cursor-pointer"
                    style={{
                      background: theme.sqlCaseMode === mode ? 'var(--accent-soft)' : 'var(--bg-editor)',
                      border: `1px solid ${theme.sqlCaseMode === mode ? 'var(--accent)' : 'var(--border)'}`,
                      color: theme.sqlCaseMode === mode ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-[13px] font-medium">按 Enter 也接受补全</div>
                <div className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  关闭时仅使用 Tab 接受补全，Enter 正常换行（推荐，避免误选）
                </div>
              </div>
              <input
                type="checkbox"
                checked={theme.acceptOnEnter}
                onChange={(e) => updateTheme({ acceptOnEnter: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>
          </div>

          <div className="surface-card">
            <h2 className="text-[14px] font-semibold mb-3">常用快捷键</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12.5px]">
              {[
                ['Ctrl + K', '打开全局命令面板 / 切换主题'],
                ['Tab', '接受当前 SQL 智能补全'],
                ['Ctrl + Space / Alt + /', '手动触发 SQL 补全弹窗'],
                ['Ctrl + Enter', '执行光标所在单条 SQL 语句'],
                ['F5 / Ctrl + Shift + Enter', '执行选中或全部 SQL'],
                ['Ctrl + Shift + F', '格式化当前 SQL 语句'],
                ['Ctrl + /', '注释 / 取消注释 SQL 行'],
                ['Esc', '关闭弹窗 / 补全菜单'],
              ].map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between rounded-md px-3 py-2"
                  style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
                >
                  <span style={{ color: 'var(--text-secondary)' }}>{desc}</span>
                  <span className="kbd-chip shrink-0 ml-2">{key}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'ai' && <AiSettingsPanel />}

      {tab === 'system' && (
        <div className="grid grid-cols-1 gap-5 max-w-3xl">
          <div className="surface-card">
            <h2 className="text-[14px] font-semibold mb-3">本地单机数据目录与备份</h2>
            {appPaths ? (
              <div className="space-y-2.5 text-[12.5px]">
                {[
                  ['运行模式', appPaths.isPortable ? '便携模式（同目录 .portable）' : '标准安装模式（%APPDATA%）'],
                  ['数据目录', appPaths.dataDir],
                  ['主 SQLite 库', appPaths.dbPath],
                  ['日志目录', appPaths.logsDir],
                  ['备份目录', appPaths.backupsDir],
                  ['系统版本', appPaths.osVersion],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2"
                    style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
                    <span className="font-mono text-[11.5px] selectable break-all">{val}</span>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2 pt-2">
                  <button onClick={handleBackup} className="btn-accent flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer">
                    <Database size={14} />
                    立即备份 SQLite
                  </button>
                  <button
                    onClick={() => api.openPathInExplorer(appPaths.dataDir).catch(() => {})}
                    className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer"
                  >
                    <FolderOpen size={14} />
                    打开数据目录
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                {isTauriEnv()
                  ? '正在读取本地路径信息...'
                  : '当前为浏览器预览模式。打包为 WinOpsToolbox.exe 后将自动在 %APPDATA%\\WinOpsToolbox\\ 创建本地 WAL SQLite 数据库。'}
              </p>
            )}
          </div>

          <div className="surface-card flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold">权限管理</h2>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                默认以标准用户权限启动更安全；仅在需要管理受保护服务或结束系统进程时按需提权。
              </p>
            </div>
            {isTauriEnv() && !appPaths?.isAdmin && (
              <button onClick={handleElevate} className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer">
                <Shield size={14} />
                以管理员权限重启
              </button>
            )}
          </div>

          <div className="surface-card flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold">系统托盘驻留</h2>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                开启后点击右上角关闭按钮将最小化到右下角系统托盘，可在托盘菜单中恢复或彻底退出。
              </p>
            </div>
            <label className="flex items-center gap-2 text-[12.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={minimizeToTray}
                onChange={(e) => void handleToggleTray(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>关闭时最小化到托盘</span>
            </label>
          </div>

          <div className="surface-card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold">加密配置迁移（.winops）</h2>
                <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  使用 PBKDF2-HMAC-SHA256 + AES-256-CBC + HMAC-SHA256（Encrypt-then-MAC）离线加密导出/恢复数据库、SSH 与配置。
                </p>
              </div>
              <Lock size={16} style={{ color: 'var(--accent)' }} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="password"
                value={backupPass}
                onChange={(e) => setBackupPass(e.target.value)}
                placeholder="输入加密 / 解密口令（至少 4 位）"
                className="input-field flex-1 min-w-[200px] px-3 py-1.5 font-mono text-[12px]"
              />
              <label className="flex items-center gap-1.5 text-[12px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSecrets}
                  onChange={(e) => setIncludeSecrets(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                包含凭据密码
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                disabled={backupBusy || !isTauriEnv()}
                onClick={() => void handleExportEncrypted()}
                className="btn-accent flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                <Download size={14} /> 导出加密配置
              </button>
              <button
                disabled={backupBusy || !isTauriEnv()}
                onClick={() => void handleImportEncrypted()}
                className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                <Upload size={14} /> 导入加密配置
              </button>
            </div>
          </div>

          <div className="surface-card space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold">检查新版本</h2>
                <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  从 GitHub Releases（wlbcold/WinOpsToolbox）查询最新安装包，无遥测上报。
                </p>
              </div>
              <button
                disabled={checkingUpdate || !isTauriEnv()}
                onClick={() => void handleCheckUpdate()}
                className="btn-ghost flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={checkingUpdate ? 'animate-spin' : ''} />
                立即检查更新
              </button>
            </div>
            {updateResult && (
              <div
                className="rounded-md p-3 text-[12px] space-y-1.5"
                style={{ background: 'var(--bg-editor)', border: '1px solid var(--border)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    当前 <strong className="font-mono">v{updateResult.currentVersion}</strong> · 最新{' '}
                    <strong className="font-mono" style={{ color: updateResult.hasUpdate ? 'var(--accent)' : '#34d399' }}>
                      v{updateResult.latestVersion}
                    </strong>
                  </span>
                  {updateResult.releaseUrl && (
                    <button
                      onClick={() => void openUrl(updateResult.releaseUrl).catch(() => {})}
                      className="flex items-center gap-1 text-[11.5px] cursor-pointer hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      打开 Release 页面 <ExternalLink size={12} />
                    </button>
                  )}
                </div>
                {updateResult.releaseNotes && (
                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap text-[11.5px] opacity-80 font-mono">
                    {updateResult.releaseNotes}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
