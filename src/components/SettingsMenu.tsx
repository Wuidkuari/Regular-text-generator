import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Moon, Palette, Settings, Sun, X } from 'lucide-react';
import { APP_THEMES, AppThemeId } from '../utils/theme';
import { playTap } from '../utils/sound';

interface SettingsMenuProps {
  theme: AppThemeId;
  onThemeChange: (next: AppThemeId) => void;
}

export const SettingsMenu: React.FC<SettingsMenuProps> = ({ theme, onThemeChange }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const updatePos = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuW = 312;
    const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, rect.left));
    const top = Math.min(window.innerHeight - 120, rect.bottom + 8);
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
        <span>设置</span>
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
              <div className="settings-popover-title">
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
          </div>,
          document.body
        )}
    </div>
  );
};
