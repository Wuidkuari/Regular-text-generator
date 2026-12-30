import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Code2,
  Database,
  ExternalLink,
  Moon,
  Palette,
  RefreshCw,
  ScrollText,
  Settings,
  Sun,
  Trash2,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  APP_VERSION,
  CHANGELOG_RELEASES,
  GITHUB_RELEASES_URL,
  ReleaseChangelogEntry,
  fetchGitHubReleaseChangelog,
} from '../config/changelog';
import {
  APP_THEMES,
  AppThemeId,
  applyDevUiTextSelect,
  loadSavedDevModeUnlocked,
  loadSavedDevUiTextSelect,
  saveDevModeUnlocked,
} from '../utils/theme';
import {
  getSoundVolume,
  isSoundEnabled,
  playSoftDelete,
  playSuccess,
  playTap,
  playToggle,
  setSoundEnabled,
  setSoundVolume,
  subscribeSoundEnabled,
  subscribeSoundVolume,
} from '../utils/sound';
import {
  AutoSaveConfig,
  StateRetentionMode,
  StorageUsageStats,
  formatBytesCompact,
  getStorageUsageStats,
  loadUsername,
  saveUsername,
} from '../utils/storageEngine';
import { NumericInput } from './NumericInput';

function renderInlineCodeNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const codeRe = /`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = codeRe.exec(text)) !== null) {
    if (m.index > last) {
      out.push(<React.Fragment key={`${keyPrefix}-t${idx++}`}>{text.slice(last, m.index)}</React.Fragment>);
    }
    out.push(
      <code key={`${keyPrefix}-c${idx++}`} className="changelog-inline-code">
        {m[1]}
      </code>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push(<React.Fragment key={`${keyPrefix}-t${idx++}`}>{text.slice(last)}</React.Fragment>);
  }
  return out;
}

function renderInlineChangelogText(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const boldRe = /\*\*([^*]+)\*\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = boldRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(...renderInlineCodeNodes(text.slice(lastIdx, match.index), `p${key++}`));
    }
    nodes.push(<strong key={`b${key++}`}>{renderInlineCodeNodes(match[1], `bi${key}`)}</strong>);
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < text.length) {
    nodes.push(...renderInlineCodeNodes(text.slice(lastIdx), `p${key++}`));
  }
  return nodes;
}

interface SettingsMenuProps {
  theme: AppThemeId;
  onThemeChange: (next: AppThemeId) => void;
  retentionMode: StateRetentionMode;
  onRetentionModeChange: (next: StateRetentionMode) => void;
  autoSaveConfig: AutoSaveConfig;
  onAutoSaveConfigChange: (next: AutoSaveConfig) => void;
  onClearAllCache: () => Promise<void>;
}

const AUTOSAVE_PRESETS: ReadonlyArray<{ sec: number; label: string }> = [
  { sec: 30, label: '30s' },
  { sec: 60, label: '1m' },
  { sec: 180, label: '3m' },
  { sec: 300, label: '5m' },
];

export const SettingsMenu: React.FC<SettingsMenuProps> = ({
  theme,
  onThemeChange,
  retentionMode,
  onRetentionModeChange,
  autoSaveConfig,
  onAutoSaveConfigChange,
  onClearAllCache,
}) => {
  const [open, setOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [activeChangelogVer, setActiveChangelogVer] = useState<string>(APP_VERSION);
  const hasStaticCurrentRelease = CHANGELOG_RELEASES.some((r) => r.version === APP_VERSION);
  const [liveReleaseState, setLiveReleaseState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ok'; entry: ReleaseChangelogEntry }
    | { status: 'not_found' }
    | { status: 'error'; message: string }
  >({ status: 'idle' });
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [devUnlocked, setDevUnlocked] = useState<boolean>(() => loadSavedDevModeUnlocked());
  const [devUiSelect, setDevUiSelect] = useState<boolean>(() => loadSavedDevUiTextSelect());
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundEnabled());
  const [soundVol, setSoundVol] = useState<number>(() => getSoundVolume());
  const [username, setUsername] = useState<string>(() => loadUsername());
  const [storageStats, setStorageStats] = useState<StorageUsageStats | null>(null);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const clearConfirmTimerRef = useRef<number | null>(null);
  const lastVolPreviewRef = useRef<number>(0);

  useEffect(() => subscribeSoundEnabled(setSoundOn), []);
  useEffect(() => subscribeSoundVolume(setSoundVol), []);

  useEffect(() => {
    if (!open) {
      setConfirmClearCache(false);
      return;
    }
    let cancelled = false;
    getStorageUsageStats().then((st) => {
      if (!cancelled) setStorageStats(st);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const titleTapRef = useRef<{ count: number; lastTs: number }>({ count: 0, lastTs: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const changelogBackdropDownRef = useRef(false);
  const changelogCardRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    if (!changelogOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        playTap();
        setChangelogOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [changelogOpen]);

  const loadLiveCurrentRelease = (forceRefresh = false) => {
    if (hasStaticCurrentRelease) return;
    setLiveReleaseState({ status: 'loading' });
    fetchGitHubReleaseChangelog(APP_VERSION, forceRefresh).then((res) => {
      if (res.status === 'ok') {
        setLiveReleaseState({ status: 'ok', entry: res.entry });
      } else if (res.status === 'not_found') {
        setLiveReleaseState({ status: 'not_found' });
      } else {
        setLiveReleaseState({ status: 'error', message: res.message });
      }
    });
  };

  useEffect(() => {
    if (!changelogOpen || hasStaticCurrentRelease) return;
    if (liveReleaseState.status === 'idle') {
      loadLiveCurrentRelease(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changelogOpen, hasStaticCurrentRelease]);

  const displayedReleases: readonly ReleaseChangelogEntry[] =
    !hasStaticCurrentRelease && liveReleaseState.status === 'ok'
      ? [liveReleaseState.entry, ...CHANGELOG_RELEASES]
      : CHANGELOG_RELEASES;

  const unlockDevMode = () => {
    setDevUnlocked(true);
    saveDevModeUnlocked(true);
    playSuccess();
  };

  const handleTitleClick = () => {
    if (devUnlocked) return;
    const now = Date.now();
    if (now - titleTapRef.current.lastTs > 1800) {
      titleTapRef.current = { count: 1, lastTs: now };
    } else {
      titleTapRef.current = { count: titleTapRef.current.count + 1, lastTs: now };
    }
    if (titleTapRef.current.count >= 5) {
      titleTapRef.current = { count: 0, lastTs: 0 };
      unlockDevMode();
    }
  };

  // Also allow Ctrl+Shift+Alt+D anywhere to unlock/reveal Developer Options inside Settings
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setDevUnlocked((prev) => {
          const next = !prev;
          saveDevModeUnlocked(next);
          if (next) {
            playSuccess();
            setOpen(true);
          } else {
            playTap();
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  const updatePos = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuW = 336;
    const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, rect.left));
    const top = Math.min(window.innerHeight - 160, rect.bottom + 8);
    setPos({ top, left });
  };

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onRelayout = () => updatePos();
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onRelayout);
    window.addEventListener('scroll', onRelayout, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onRelayout);
      window.removeEventListener('scroll', onRelayout, true);
    };
  }, [open]);

  const neonThemes = APP_THEMES.filter((t) => t.family === 'neon');
  const alphaThemes = APP_THEMES.filter((t) => t.family === 'alpha');

  return (
    <div className="app-top-corner-bar">
      <button
        ref={btnRef}
        type="button"
        className={`app-settings-trigger ${open ? 'active' : ''}`}
        aria-label="页面设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="页面设置（主题切换等）"
        onClick={() => {
          playTap();
          setOpen((v) => !v);
        }}
      >
        <Settings size={15} className="app-settings-gear" />
        <span className="app-settings-label">设置</span>
      </button>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            className="settings-popover"
            role="dialog"
            aria-label="页面设置"
            style={{
              position: 'fixed',
              top: `${pos.top}px`,
              left: `${pos.left}px`,
            }}
          >
            <div className="settings-popover-header">
              <div className="settings-popover-title" onClick={handleTitleClick}>
                <Palette size={14} />
                <span>外观与页面设置</span>
              </div>
              <button
                type="button"
                className="settings-close-btn"
                aria-label="关闭设置"
                onClick={() => {
                  playTap();
                  setOpen(false);
                }}
              >
                <X size={14} />
              </button>
            </div>

            <div className="settings-sound-box">
              <div className="settings-sound-row">
                <div className="settings-sound-label">
                  {soundOn && soundVol > 0.001 ? (
                    <Volume2 size={14} className="settings-sound-icon" />
                  ) : (
                    <VolumeX size={14} className="settings-sound-icon muted" />
                  )}
                  <span>界面交互音效</span>
                </div>
                <label
                  className="mini-switch-btn"
                  title={soundOn ? '关闭交互音效' : '开启交互音效'}
                >
                  <input
                    type="checkbox"
                    checked={soundOn}
                    aria-label="界面交互音效"
                    onChange={(e) => {
                      const next = e.target.checked;
                      setSoundEnabled(next);
                      if (next) playToggle(true);
                    }}
                  />
                  <span className={`mini-switch-track ${soundOn ? 'checked' : ''}`}>
                    <span className="mini-switch-thumb" />
                  </span>
                </label>
              </div>
              <div className={`settings-volume-row ${soundOn ? '' : 'disabled'}`}>
                <span className="settings-volume-label">音量</span>
                <input
                  type="range"
                  className="settings-volume-slider"
                  min={0}
                  max={100}
                  step={1}
                  disabled={!soundOn}
                  value={Math.round(soundVol * 100)}
                  aria-label="音效音量"
                  onChange={(e) => {
                    const next = Number(e.target.value) / 100;
                    setSoundVolume(next);
                    const now = Date.now();
                    if (now - lastVolPreviewRef.current > 140) {
                      lastVolPreviewRef.current = now;
                      playTap();
                    }
                  }}
                />
                <span className="settings-volume-val">{Math.round(soundVol * 100)}%</span>
              </div>
            </div>

            <div className="settings-inline-field">
              <label
                className="settings-inline-label"
                htmlFor="input-settings-username"
                title="持久保存于本地；填写后每次回到页面顶部会弹出欢迎提示"
              >
                <User size={13} className="settings-sound-icon" />
                <span>用户名</span>
              </label>
              <input
                id="input-settings-username"
                type="text"
                className="dark-input settings-username-input"
                value={username}
                maxLength={24}
                placeholder="未设置"
                onChange={(e) => {
                  const v = e.target.value;
                  setUsername(v);
                  saveUsername(v);
                }}
                onBlur={() => {
                  const clean = saveUsername(username);
                  setUsername(clean);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const clean = saveUsername(username);
                    setUsername(clean);
                    e.currentTarget.blur();
                  }
                }}
              />
            </div>

            <div className="settings-section">
              <div className="settings-section-label">默认流光风格（圆角胶囊）</div>
              <div className="settings-theme-grid">
                {neonThemes.map((item) => {
                  const active = theme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`settings-theme-card ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => {
                        playTap();
                        onThemeChange(item.id);
                      }}
                    >
                      <div className="settings-theme-card-top">
                        <span className="settings-theme-name">
                          {item.brightness === 'dark' ? <Moon size={12} /> : <Sun size={12} />}
                          <span>{item.name}</span>
                        </span>
                        {active && <Check size={12} className="settings-theme-check" />}
                      </div>
                      <div className="settings-theme-swatches" aria-hidden="true">
                        <span style={{ background: item.swatches[0] }} />
                        <span style={{ background: item.swatches[1] }} />
                        <span style={{ background: item.swatches[2] }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-section">
              <div className="settings-section-label">MajdataAlpha Edit 风格（紧凑桌面）</div>
              <div className="settings-theme-grid">
                {alphaThemes.map((item) => {
                  const active = theme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`settings-theme-card alpha-style-card ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => {
                        playTap();
                        onThemeChange(item.id);
                      }}
                    >
                      <div className="settings-theme-card-top">
                        <span className="settings-theme-name">
                          {item.brightness === 'dark' ? <Moon size={12} /> : <Sun size={12} />}
                          <span>{item.name}</span>
                        </span>
                        {active && <Check size={12} className="settings-theme-check" />}
                      </div>
                      <div className="settings-theme-swatches alpha-swatches" aria-hidden="true">
                        <span style={{ background: item.swatches[0] }} />
                        <span style={{ background: item.swatches[1] }} />
                        <span style={{ background: item.swatches[2] }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-section settings-storage-section">
              <div className="settings-inline-row">
                <span
                  className="settings-section-label"
                  title={
                    '控制页面参数状态的保留方式（此选项本身持久保留）：\n• 关闭：每次打开恢复默认参数\n• 仅刷新保留：存入 sessionStorage，刷新保留、关页清空\n• 持久保留：存入本地 IndexedDB，按 Ctrl+S 手动保存；未保存离开页面时提醒'
                  }
                >
                  状态保留
                </span>
                <div className="mini-segment" role="group" aria-label="状态保留模式">
                  {(
                    [
                      { id: 'off', label: '关闭', tip: '每次打开恢复默认参数' },
                      {
                        id: 'session',
                        label: '仅刷新',
                        tip: '使用 sessionStorage：刷新不丢参数，关闭标签页清空',
                      },
                      {
                        id: 'persistent',
                        label: '持久保留',
                        tip: '使用 IndexedDB + gzip 持久化保存；支持 Ctrl+S 手动保存与未保存离开提醒',
                      },
                    ] as ReadonlyArray<{ id: StateRetentionMode; label: string; tip: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.tip}
                      className={`mini-seg-btn seg-cyan ${retentionMode === opt.id ? 'active' : ''}`}
                      onClick={() => {
                        if (retentionMode !== opt.id) playTap();
                        onRetentionModeChange(opt.id);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-inline-row">
                <span
                  className="settings-section-label"
                  title={
                    '默认关闭。开启后在“仅刷新”或“持久保留”模式下，\n有未保存修改时按设定间隔自动保存状态（手动 Ctrl+S 随时可用）。'
                  }
                >
                  定时自动保存
                </span>
                <label
                  className="mini-switch-btn"
                  title={autoSaveConfig.enabled ? '关闭定时自动保存' : '开启定时自动保存'}
                >
                  <input
                    type="checkbox"
                    checked={autoSaveConfig.enabled}
                    aria-label="定时自动保存"
                    onChange={(e) => {
                      const next = e.target.checked;
                      playToggle(next);
                      onAutoSaveConfigChange({ ...autoSaveConfig, enabled: next });
                    }}
                  />
                  <span className={`mini-switch-track ${autoSaveConfig.enabled ? 'checked' : ''}`}>
                    <span className="mini-switch-thumb" />
                  </span>
                </label>
              </div>

              {autoSaveConfig.enabled && (
                <div className="settings-autosave-row">
                  <div className="settings-autosave-input-wrap">
                    <span className="settings-volume-label">间隔</span>
                    <NumericInput
                      id="input-settings-autosave-sec"
                      className="dark-input settings-autosave-num"
                      value={autoSaveConfig.intervalSec}
                      mode="integer"
                      allowNegative={false}
                      min={10}
                      max={3600}
                      fallback={60}
                      onCommit={(intervalSec) =>
                        onAutoSaveConfigChange({ ...autoSaveConfig, intervalSec })
                      }
                    />
                    <span className="settings-volume-label">秒</span>
                  </div>
                  <div className="preset-group" role="group">
                    {AUTOSAVE_PRESETS.map((p) => (
                      <button
                        key={p.sec}
                        type="button"
                        className={`preset-btn preset-btn-sm ${
                          autoSaveConfig.intervalSec === p.sec ? 'active' : ''
                        }`}
                        onClick={() => {
                          playTap();
                          onAutoSaveConfigChange({ ...autoSaveConfig, intervalSec: p.sec });
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="settings-cache-row">
                <span
                  className="settings-cache-meta"
                  title={
                    storageStats
                      ? `主引擎：${storageStats.engine}（支持 gzip 压缩，突破 5MB 限制）\n工作区快照：${formatBytesCompact(storageStats.snapshotBytes)}\n个人预设（${storageStats.presetCount} 条）：${formatBytesCompact(storageStats.presetsBytes)}\n历史记录（${storageStats.historyCount} 条）：${formatBytesCompact(storageStats.historyBytes)}\n基础偏好：${formatBytesCompact(storageStats.prefsBytes)}`
                      : '正在统计本地缓存占用...'
                  }
                >
                  <Database size={12} />
                  <span>
                    本地缓存 {storageStats ? formatBytesCompact(storageStats.totalBytes) : '…'}
                  </span>
                </span>
                <button
                  type="button"
                  className={`settings-clear-cache-btn ${confirmClearCache ? 'confirming' : ''}`}
                  title="清空所有本地缓存（工作区快照、个人预设、历史记录、用户名与习惯）并恢复默认"
                  onClick={async () => {
                    if (!confirmClearCache) {
                      playTap();
                      setConfirmClearCache(true);
                      if (clearConfirmTimerRef.current) {
                        window.clearTimeout(clearConfirmTimerRef.current);
                      }
                      clearConfirmTimerRef.current = window.setTimeout(() => {
                        setConfirmClearCache(false);
                      }, 3200);
                      return;
                    }
                    if (clearConfirmTimerRef.current) {
                      window.clearTimeout(clearConfirmTimerRef.current);
                    }
                    setConfirmClearCache(false);
                    playSoftDelete();
                    setUsername('');
                    await onClearAllCache();
                    const fresh = await getStorageUsageStats();
                    setStorageStats(fresh);
                  }}
                >
                  <Trash2 size={11} />
                  <span>{confirmClearCache ? '确认清空？' : '清空缓存'}</span>
                </button>
              </div>
            </div>

            <div className="settings-footer-bar">
              <span className="settings-version-pill" title={`当前版本 ${APP_VERSION}`}>
                版本 {APP_VERSION}
              </span>
              <button
                type="button"
                className="settings-changelog-btn"
                onClick={() => {
                  playTap();
                  setOpen(false);
                  setActiveChangelogVer(APP_VERSION);
                  setChangelogOpen(true);
                }}
              >
                <ScrollText size={12} />
                <span>查看更新日志</span>
              </button>
            </div>

            {devUnlocked && (
              <div className="settings-section settings-dev-section">
                <div className="settings-dev-header">
                  <span className="settings-section-label settings-dev-label">
                    <Code2 size={12} />
                    <span>开发者选项</span>
                  </span>
                  <button
                    type="button"
                    className="settings-dev-hide-btn"
                    title="隐藏开发者选项（保留当前开关状态，可再次触发恢复显示）"
                    onClick={() => {
                      playTap();
                      setDevUnlocked(false);
                      saveDevModeUnlocked(false);
                    }}
                  >
                    隐藏
                  </button>
                </div>
                <label
                  className="preserve-check"
                  title="开启后允许用鼠标划选并复制页面上任意按钮、标题、提示等 UI 文字"
                >
                  <input
                    type="checkbox"
                    checked={devUiSelect}
                    onChange={(e) => {
                      const next = e.target.checked;
                      playToggle(next);
                      setDevUiSelect(next);
                      applyDevUiTextSelect(next);
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {devUiSelect && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">允许选择页面 UI 文字</span>
                </label>
              </div>
            )}
          </div>,
          document.body
        )}

      {changelogOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="changelog-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="更新日志"
            onPointerDown={(e) => {
              changelogBackdropDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (changelogBackdropDownRef.current && e.target === e.currentTarget) {
                playTap();
                setChangelogOpen(false);
              }
              changelogBackdropDownRef.current = false;
            }}
          >
            <div className="changelog-modal-card">
              <div className="changelog-modal-header">
                <div className="changelog-modal-title-wrap">
                  <ScrollText size={16} className="changelog-title-icon" />
                  <h3 className="changelog-modal-title">更新日志</h3>
                  <span className="changelog-current-badge">{APP_VERSION}</span>
                  <span className="changelog-count-meta">
                    共 {hasStaticCurrentRelease ? CHANGELOG_RELEASES.length : CHANGELOG_RELEASES.length + 1} 个版本
                  </span>
                </div>
                <div className="changelog-modal-header-actions">
                  <a
                    className="changelog-github-link"
                    href={GITHUB_RELEASES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="在 GitHub 上查看所有 Release"
                  >
                    <span>GitHub Releases</span>
                    <ExternalLink size={12} />
                  </a>
                  <button
                    type="button"
                    className="settings-close-btn"
                    aria-label="关闭更新日志"
                    onClick={() => {
                      playTap();
                      setChangelogOpen(false);
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              <div className="changelog-version-nav" role="navigation" aria-label="版本快速跳转">
                {!hasStaticCurrentRelease && liveReleaseState.status !== 'ok' && (
                  <button
                    key={APP_VERSION}
                    type="button"
                    className={`changelog-ver-pill ${
                      activeChangelogVer === APP_VERSION ? 'active' : ''
                    }`}
                    onClick={() => {
                      playTap();
                      setActiveChangelogVer(APP_VERSION);
                      const el = changelogCardRefs.current[APP_VERSION];
                      if (el) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    }}
                  >
                    {APP_VERSION}
                  </button>
                )}
                {displayedReleases.map((rel) => (
                  <button
                    key={rel.version}
                    type="button"
                    className={`changelog-ver-pill ${
                      activeChangelogVer === rel.version ? 'active' : ''
                    }`}
                    onClick={() => {
                      playTap();
                      setActiveChangelogVer(rel.version);
                      const el = changelogCardRefs.current[rel.version];
                      if (el) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    }}
                  >
                    {rel.version}
                  </button>
                ))}
              </div>

              <div className="changelog-modal-body">
                {!hasStaticCurrentRelease && liveReleaseState.status !== 'ok' && (
                  <article
                    ref={(el) => {
                      changelogCardRefs.current[APP_VERSION] = el;
                    }}
                    className="changelog-release-card latest"
                  >
                    <header className="changelog-release-head">
                      <div className="changelog-release-head-left">
                        <span className="changelog-release-ver">{APP_VERSION}</span>
                        <span className="changelog-latest-tag">当前版本</span>
                        <span className="changelog-release-title">{APP_VERSION} 更新说明</span>
                      </div>
                      <div className="changelog-release-head-right">
                        <button
                          type="button"
                          className="changelog-live-refresh-btn"
                          title="从 GitHub Releases 重新拉取当前版本更新日志"
                          disabled={liveReleaseState.status === 'loading'}
                          onClick={() => {
                            playTap();
                            loadLiveCurrentRelease(true);
                          }}
                        >
                          <RefreshCw
                            size={11}
                            className={liveReleaseState.status === 'loading' ? 'spin' : ''}
                          />
                          <span>{liveReleaseState.status === 'loading' ? '拉取中' : '刷新'}</span>
                        </button>
                        <a
                          className="changelog-tag-link"
                          href={`${GITHUB_RELEASES_URL}/tag/${APP_VERSION}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`查看 ${APP_VERSION} GitHub Release`}
                        >
                          <ExternalLink size={11} />
                        </a>
                      </div>
                    </header>
                    <div className="changelog-live-placeholder">
                      {liveReleaseState.status === 'loading'
                        ? `正在从 GitHub Releases 获取 ${APP_VERSION} 更新日志…`
                        : liveReleaseState.status === 'not_found'
                        ? `GitHub 上尚未发布 ${APP_VERSION} Release，发布后点击上方“刷新”即可自动同步。`
                        : liveReleaseState.status === 'error'
                        ? `暂未获取到 ${APP_VERSION} 更新日志（${liveReleaseState.message}）。`
                        : `准备从 GitHub Releases 同步 ${APP_VERSION} 更新日志…`}
                    </div>
                  </article>
                )}

                {displayedReleases.map((rel, idx) => {
                  const isLiveCard =
                    !hasStaticCurrentRelease && liveReleaseState.status === 'ok' && idx === 0;
                  return (
                    <article
                      key={rel.version}
                      ref={(el) => {
                        changelogCardRefs.current[rel.version] = el;
                      }}
                      className={`changelog-release-card ${
                        (hasStaticCurrentRelease && idx === 0) || isLiveCard ? 'latest' : ''
                      }`}
                    >
                      <header className="changelog-release-head">
                        <div className="changelog-release-head-left">
                          <span className="changelog-release-ver">{rel.version}</span>
                          {((hasStaticCurrentRelease && idx === 0) || isLiveCard) && (
                            <span className="changelog-latest-tag">
                              {isLiveCard ? '最新 · 实时同步' : '最新'}
                            </span>
                          )}
                          <span className="changelog-release-title">{rel.title}</span>
                        </div>
                        <div className="changelog-release-head-right">
                          {isLiveCard && (
                            <button
                              type="button"
                              className="changelog-live-refresh-btn"
                              title="从 GitHub Releases 强制重新拉取当前版本更新日志"
                              onClick={() => {
                                playTap();
                                loadLiveCurrentRelease(true);
                              }}
                            >
                              <RefreshCw size={11} />
                              <span>刷新</span>
                            </button>
                          )}
                          <time className="changelog-release-date">{rel.date}</time>
                          <a
                            className="changelog-tag-link"
                            href={rel.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`查看 ${rel.version} GitHub Release`}
                          >
                            <ExternalLink size={11} />
                          </a>
                        </div>
                      </header>

                      <div className="changelog-release-sections">
                        {rel.sections.map((sec, sIdx) => (
                          <div key={sIdx} className="changelog-section-block">
                            <h4 className="changelog-section-heading">{sec.title}</h4>
                            <ul className="changelog-list">
                              {sec.items.map((item, iIdx) => (
                                <li key={iIdx} className="changelog-list-item">
                                  <span>{renderInlineChangelogText(item.text)}</span>
                                  {item.children && item.children.length > 0 && (
                                    <ul className="changelog-sublist">
                                      {item.children.map((sub, subIdx) => (
                                        <li key={subIdx} className="changelog-sublist-item">
                                          {renderInlineChangelogText(sub)}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
