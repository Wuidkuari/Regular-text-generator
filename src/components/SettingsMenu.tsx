import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Code2, Moon, Palette, Settings, Sun, X } from 'lucide-react';
import {
  APP_THEMES,
  AppThemeId,
  applyDevUiTextSelect,
  loadSavedDevModeUnlocked,
  loadSavedDevUiTextSelect,
  saveDevModeUnlocked,
} from '../utils/theme';
import { playSuccess, playTap, playToggle } from '../utils/sound';

interface SettingsMenuProps {
  theme: AppThemeId;
  onThemeChange: (next: AppThemeId) => void;
}

export const SettingsMenu: React.FC<SettingsMenuProps> = ({ theme, onThemeChange }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [devUnlocked, setDevUnlocked] = useState<boolean>(() => loadSavedDevModeUnlocked());
  const [devUiSelect, setDevUiSelect] = useState<boolean>(() => loadSavedDevUiTextSelect());
  const titleTapRef = useRef<{ count: number; lastTs: number }>({ count: 0, lastTs: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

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
    const menuW = 312;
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
    </div>
  );
};
