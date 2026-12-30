/**
 * 轻量级 Web Audio API 界面交互微音效引擎
 *
 * 特点：
 * - 零外部网络请求，单文件离线网页版与本地 EXE 均可即时发声（< 1ms 延迟）
 * - 清晰且克制的现代电子微音效，匹配暗黑霓虹视觉风格
 * - 内置全局静音开关并持久化至 localStorage
 */

const STORAGE_KEY = 'rtg_sound_enabled';
const VOLUME_STORAGE_KEY = 'rtg:sound-volume';

let audioCtx: AudioContext | null = null;
let soundEnabled = (() => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === null ? true : saved === '1';
  } catch {
    return true;
  }
})();

let soundVolume = (() => {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw === null) return 1;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
  } catch {
    return 1;
  }
})();

function getContext(): AudioContext | null {
  if (!soundEnabled || soundVolume <= 0.001) return null;
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;

  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

const soundListeners = new Set<(enabled: boolean) => void>();
const volumeListeners = new Set<(volume: number) => void>();

export function isSoundEnabled(): boolean {
  return soundEnabled;
}

export function subscribeSoundEnabled(listener: (enabled: boolean) => void): () => void {
  soundListeners.add(listener);
  return () => {
    soundListeners.delete(listener);
  };
}

export function setSoundEnabled(next: boolean): void {
  soundEnabled = next;
  try {
    localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  } catch {
    // Ignore storage quota / privacy restrictions
  }
  for (const fn of soundListeners) {
    fn(next);
  }
}

export function getSoundVolume(): number {
  return soundVolume;
}

export function subscribeSoundVolume(listener: (volume: number) => void): () => void {
  volumeListeners.add(listener);
  return () => {
    volumeListeners.delete(listener);
  };
}

export function setSoundVolume(next: number): void {
  const clamped = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 1;
  soundVolume = clamped;
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(Math.round(clamped * 100) / 100));
  } catch {
    // Ignore storage quota / privacy restrictions
  }
  for (const fn of volumeListeners) {
    fn(clamped);
  }
}

function playTone(
  ctx: AudioContext,
  opts: {
    type?: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    duration: number;
    gain: number;
    delay?: number;
  }
): void {
  const now = ctx.currentTime + (opts.delay ?? 0);
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();

  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freqStart, now);
  if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.freqEnd),
      now + opts.duration
    );
  }

  const scaledGain = Math.max(0.0002, opts.gain * soundVolume);
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.linearRampToValueAtTime(scaledGain, now + Math.min(0.008, opts.duration * 0.22));
  amp.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(amp);
  amp.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

/** 通用清脆按键反馈 */
export function playTap(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 660,
    freqEnd: 460,
    duration: 0.042,
    gain: 0.2,
  });
}

/** 插入变量关键词 x / y 或补全采纳的清脆气泡音 */
export function playTokenInsert(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 540,
    freqEnd: 900,
    duration: 0.062,
    gain: 0.22,
  });
}

/** 开关切换反馈（开：升调；关：降调） */
export function playToggle(on: boolean): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'triangle',
    freqStart: on ? 420 : 580,
    freqEnd: on ? 700 : 360,
    duration: 0.065,
    gain: 0.2,
  });
}

/** 开启 / 关闭 Alpha 语法彩虹模式的明亮琶音 */
export function playRainbowToggle(on: boolean): void {
  const ctx = getContext();
  if (!ctx) return;
  if (on) {
    playTone(ctx, { type: 'sine', freqStart: 523.25, duration: 0.08, gain: 0.18, delay: 0 });
    playTone(ctx, { type: 'sine', freqStart: 659.25, duration: 0.09, gain: 0.18, delay: 0.04 });
    playTone(ctx, { type: 'triangle', freqStart: 987.77, duration: 0.12, gain: 0.16, delay: 0.08 });
  } else {
    playTone(ctx, { type: 'sine', freqStart: 659.25, duration: 0.07, gain: 0.16, delay: 0 });
    playTone(ctx, { type: 'sine', freqStart: 440, duration: 0.09, gain: 0.16, delay: 0.045 });
  }
}

/** 点击“生成文本”的双音和弦 */
export function playGenerate(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 523.25, // C5
    freqEnd: 536,
    duration: 0.12,
    gain: 0.22,
    delay: 0,
  });
  playTone(ctx, {
    type: 'triangle',
    freqStart: 783.99, // G5
    freqEnd: 792,
    duration: 0.15,
    gain: 0.18,
    delay: 0.048,
  });
}

/** 复制 / 导出 / 导入 / 下载成功的清脆确认音 */
export function playSuccess(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 659.25, // E5
    duration: 0.075,
    gain: 0.2,
    delay: 0,
  });
  playTone(ctx, {
    type: 'sine',
    freqStart: 987.77, // B5
    duration: 0.105,
    gain: 0.18,
    delay: 0.045,
  });
}

/** 曲线添加贝塞尔节点时的晶体点按音 */
export function playNodeAdd(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 740,
    freqEnd: 1020,
    duration: 0.07,
    gain: 0.21,
  });
}

/** 删除节点 / 清空模板 / 清空历史时的柔和低音 */
export function playSoftDelete(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 360,
    freqEnd: 185,
    duration: 0.075,
    gain: 0.2,
  });
}

/** 历史记录重载时的顺滑回弹音 */
export function playRestore(): void {
  const ctx = getContext();
  if (!ctx) return;
  playTone(ctx, {
    type: 'sine',
    freqStart: 440,
    freqEnd: 680,
    duration: 0.09,
    gain: 0.2,
  });
}
