import React, { useState } from 'react';
import ariakeAvatarUrl from './assets/ariake_avatar.webp';
import { AriakeModal } from './AriakeModal';
import { playTap } from '../../utils/sound';

interface AriakeLauncherProps {
  /** Only rendered when Alpha mode is active */
  visible: boolean;
}

/**
 * Top-right circular avatar launcher ("冇明/Λriake") — completely independent from
 * generator panels so the Ariake plugin remains cleanly decoupled.
 */
export const AriakeLauncher: React.FC<AriakeLauncherProps> = ({ visible }) => {
  const [open, setOpen] = useState(false);

  if (!visible) return null;

  return (
    <>
      <button
        type="button"
        className="ariake-corner-launcher"
        aria-label="打开 冇明/Λriake 星星预览与审美工具"
        title="冇明 / Λriake · 审美积累 / 审丑积累 / Simai 星星渲染"
        onClick={() => {
          playTap();
          setOpen(true);
        }}
      >
        <img
          src={ariakeAvatarUrl}
          alt="冇明/Λriake"
          className="ariake-corner-avatar"
          draggable={false}
        />
        <span className="ariake-corner-label">冇明/Λriake</span>
      </button>

      <AriakeModal
        open={open}
        onClose={() => {
          playTap();
          setOpen(false);
        }}
      />
    </>
  );
};
