import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  BookmarkPlus,
  Check,
  FolderOpen,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { UserPreset } from '../utils/storageEngine';
import { playRestore, playSoftDelete, playSuccess, playTap } from '../utils/sound';

interface PresetLibraryModalProps {
  open: boolean;
  presets: UserPreset[];
  defaultPresetName: string;
  currentModuleLabel: string;
  onClose: () => void;
  onSaveNewPreset: (name: string) => Promise<void>;
  onLoadPreset: (preset: UserPreset) => void;
  onOverwritePreset: (preset: UserPreset) => Promise<void>;
  onRenamePreset: (presetId: string, nextName: string) => Promise<void>;
  onDeletePreset: (presetId: string) => Promise<void>;
}

function formatPresetTime(ts: number): string {
  try {
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return '';
  }
}

export const PresetLibraryModal: React.FC<PresetLibraryModalProps> = ({
  open,
  presets,
  defaultPresetName,
  currentModuleLabel,
  onClose,
  onSaveNewPreset,
  onLoadPreset,
  onOverwritePreset,
  onRenamePreset,
  onDeletePreset,
}) => {
  const [nameDraft, setNameDraft] = useState(defaultPresetName);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const backdropDownRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      return;
    }
    setNameDraft(defaultPresetName);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        playTap();
        if (renamingId) setRenamingId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, defaultPresetName, renamingId, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleCreate = async () => {
    const finalName = nameDraft.trim() || defaultPresetName;
    await onSaveNewPreset(finalName);
    playSuccess();
  };

  const handleCommitRename = async (presetId: string) => {
    const next = renameDraft.trim();
    setRenamingId(null);
    if (!next) return;
    await onRenamePreset(presetId, next);
    playSuccess();
  };

  return createPortal(
    <div
      className="changelog-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="个人预设库"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          playTap();
          onClose();
        }
        backdropDownRef.current = false;
      }}
    >
      <div className="preset-modal-card">
        <div className="changelog-modal-header">
          <div className="changelog-modal-title-wrap">
            <Bookmark size={15} className="changelog-title-icon" />
            <h3 className="changelog-modal-title">个人预设库</h3>
            <span className="changelog-count-meta">{presets.length} 条收藏</span>
          </div>
          <button
            type="button"
            className="settings-close-btn"
            aria-label="关闭预设库"
            onClick={() => {
              playTap();
              onClose();
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="preset-save-bar">
          <input
            ref={nameInputRef}
            type="text"
            className="dark-input preset-name-input"
            value={nameDraft}
            maxLength={40}
            placeholder={defaultPresetName}
            title={`收藏当前「${currentModuleLabel}」及完整工作区参数；刷新页面后持续保留`}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleCreate();
              }
            }}
          />
          <button
            type="button"
            className="preset-save-cta"
            title="将当前配置收藏为新预设（持久保存在本地）"
            onClick={handleCreate}
          >
            <BookmarkPlus size={13} />
            <span>收藏当前</span>
          </button>
        </div>

        <div className="preset-modal-body">
          {presets.length === 0 ? (
            <div className="preset-empty-state">暂无收藏预设</div>
          ) : (
            <div className="preset-list">
              {presets.map((p) => {
                const isRenaming = renamingId === p.id;
                return (
                  <div key={p.id} className="preset-item-card">
                    <div className="preset-item-main">
                      {isRenaming ? (
                        <div className="preset-rename-row">
                          <input
                            type="text"
                            className="dark-input preset-rename-input"
                            value={renameDraft}
                            maxLength={40}
                            autoFocus
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleCommitRename(p.id);
                              } else if (e.key === 'Escape') {
                                e.stopPropagation();
                                setRenamingId(null);
                              }
                            }}
                            onBlur={() => handleCommitRename(p.id)}
                          />
                          <button
                            type="button"
                            className="preset-icon-btn"
                            title="确认重命名"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleCommitRename(p.id)}
                          >
                            <Check size={12} />
                          </button>
                        </div>
                      ) : (
                        <div className="preset-item-title-row">
                          <span className="preset-item-name" title={p.name}>
                            {p.name}
                          </span>
                          <span className="preset-item-module">{p.moduleLabel}</span>
                        </div>
                      )}
                      <span className="preset-item-time">{formatPresetTime(p.updatedAt)}</span>
                    </div>

                    <div className="preset-item-actions">
                      <button
                        type="button"
                        className="preset-load-btn"
                        title="加载此预设"
                        onClick={() => {
                          playRestore();
                          onLoadPreset(p);
                          onClose();
                        }}
                      >
                        <FolderOpen size={12} />
                        <span>加载</span>
                      </button>
                      <button
                        type="button"
                        className="preset-icon-btn"
                        title="用当前设置覆盖此预设"
                        onClick={async () => {
                          await onOverwritePreset(p);
                          playSuccess();
                        }}
                      >
                        <RefreshCw size={12} />
                      </button>
                      <button
                        type="button"
                        className="preset-icon-btn"
                        title="重命名预设"
                        onClick={() => {
                          playTap();
                          setRenamingId(p.id);
                          setRenameDraft(p.name);
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="preset-icon-btn danger"
                        title="删除预设"
                        onClick={async () => {
                          playSoftDelete();
                          await onDeletePreset(p.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
