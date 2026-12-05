/**
 * RGB 渐变插值引擎：支持 7 种色彩空间渐变算法与进度循环（Ping-Pong）过渡
 *
 * - srgb:        标准 RGB 线性（MajdataAlpha 同款，互补色中间会经过灰色）
 * - hsl_short:   HSL 色相最短路径（绕过灰色区域，明度线性变化）
 * - hsl_long:    HSL 色相长路径（彩虹远弧过渡，明度线性变化）
 * - hsv_short:   HSV 色相过渡（保持高饱和度，明度 V 线性）
 * - oklab:       Oklab 感知均匀线性（柔和自然，不发暗发灰）
 * - oklch_short: Oklch 感知色相（绕过灰色，感知亮度 L 严格线性）
 * - lab:         CIE Lab 感知线性过渡
 */

export type RgbGradientAlgorithm =
  | 'srgb'
  | 'hsl_short'
  | 'hsl_long'
  | 'hsv_short'
  | 'oklab'
  | 'oklch_short'
  | 'lab';

export interface RgbGradientAlgorithmSpec {
  id: RgbGradientAlgorithm;
  label: string;
  shortLabel: string;
}

export const RGB_GRADIENT_ALGORITHMS: RgbGradientAlgorithmSpec[] = [
  {
    id: 'srgb',
    label: 'RGB 线性（MajdataAlpha 默认，可能经过灰色）',
    shortLabel: 'RGB 线性',
  },
  {
    id: 'hsl_short',
    label: 'HSL 色相最短路径（绕过灰色 · 明度线性）',
    shortLabel: 'HSL 短弧',
  },
  {
    id: 'hsl_long',
    label: 'HSL 色相长路径（彩虹远弧 · 明度线性）',
    shortLabel: 'HSL 长弧',
  },
  {
    id: 'hsv_short',
    label: 'HSV 色相过渡（高饱和鲜艳）',
    shortLabel: 'HSV 色相',
  },
  {
    id: 'oklab',
    label: 'Oklab 感知均匀（现代推荐 · 过渡自然）',
    shortLabel: 'Oklab 均匀',
  },
  {
    id: 'oklch_short',
    label: 'Oklch 感知色相（绕过灰色 · 感知亮度线性）',
    shortLabel: 'Oklch 色相',
  },
  {
    id: 'lab',
    label: 'CIE Lab 感知线性',
    shortLabel: 'CIE Lab',
  },
];

export const RGB_GRADIENT_ALGO_MAP: Record<RgbGradientAlgorithm, RgbGradientAlgorithmSpec> =
  Object.fromEntries(RGB_GRADIENT_ALGORITHMS.map((a) => [a.id, a])) as Record<
    RgbGradientAlgorithm,
    RgbGradientAlgorithmSpec
  >;

export function normalizeHex6(raw: string, fallback = 'FFFFFF'): string {
  const clean = raw.replace(/^#/, '').trim().toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean)) return clean;
  if (/^[0-9A-F]{3}$/.test(clean)) {
    return `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  return fallback;
}

export function hexToRgb255(hex: string): [number, number, number] {
  const h = normalizeHex6(hex, '000000');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

export function rgb255ToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0)))
      .toString(16)
      .toUpperCase()
      .padStart(2, '0');
  return `${toByte(r)}${toByte(g)}${toByte(b)}`;
}

/**
 * Ping-pong cycling for progress outside [0, 1]:
 * 0 -> 1: start -> end
 * 1 -> 2: end -> start
 * 2 -> 3: start -> end
 */
export function pingPongProgress(p: number): number {
  if (!Number.isFinite(p)) return 0;
  const mod2 = ((p % 2) + 2) % 2;
  return mod2 <= 1 ? mod2 : 2 - mod2;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function interpHue(h1: number, h2: number, t: number, mode: 'short' | 'long'): number {
  let diff = ((h2 - h1) % 360 + 540) % 360 - 180; // [-180, 180)
  if (mode === 'long') {
    if (Math.abs(diff) < 1e-6) {
      diff = 360;
    } else if (diff > 0) {
      diff -= 360;
    } else {
      diff += 360;
    }
  }
  return ((h1 + diff * t) % 360 + 360) % 360;
}

// ---------- HSL ----------
function rgbToHsl(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-7) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [clamp01(r + m) * 255, clamp01(g + m) * 255, clamp01(b + m) * 255];
}

// ---------- HSV ----------
function rgbToHsv(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const s = max < 1e-7 ? 0 : d / max;
  let h = 0;
  if (d >= 1e-7) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return [h, s, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [clamp01(r + m) * 255, clamp01(g + m) * 255, clamp01(b + m) * 255];
}

// ---------- Linear sRGB <-> Oklab / Oklch ----------
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = clamp01(c);
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

function rgbToOklab(r255: number, g255: number, b255: number): [number, number, number] {
  const r = srgbToLinear(r255 / 255);
  const g = srgbToLinear(g255 / 255);
  const b = srgbToLinear(b255 / 255);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [linearToSrgb(r) * 255, linearToSrgb(g) * 255, linearToSrgb(bl) * 255];
}

// ---------- CIE Lab (D65) ----------
function rgbToLab(r255: number, g255: number, b255: number): [number, number, number] {
  const r = srgbToLinear(r255 / 255);
  const g = srgbToLinear(g255 / 255);
  const b = srgbToLinear(b255 / 255);

  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;

  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const inv = (v: number) => {
    const v3 = v * v * v;
    return v3 > 0.008856 ? v3 : (v - 16 / 116) / 7.787;
  };
  const x = inv(fx) * 0.95047;
  const y = inv(fy);
  const z = inv(fz) * 1.08883;

  const r = +3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const g = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const bl = +0.0556434 * x - 0.2040259 * y + 1.0572252 * z;

  return [linearToSrgb(r) * 255, linearToSrgb(g) * 255, linearToSrgb(bl) * 255];
}

/**
 * Evaluate RGB [0..255] for a gradient transition at arbitrary progress `progressRaw`
 * (values outside [0, 1] cycle uniformly via pingPongProgress).
 */
export function interpolateRgbGradient(
  startHex: string,
  endHex: string,
  algorithm: RgbGradientAlgorithm,
  progressRaw: number
): [number, number, number] {
  const t = pingPongProgress(progressRaw);
  const [r1, g1, b1] = hexToRgb255(startHex);
  const [r2, g2, b2] = hexToRgb255(endHex);

  switch (algorithm) {
    case 'srgb':
      return [lerp(r1, r2, t), lerp(g1, g2, t), lerp(b1, b2, t)];

    case 'hsl_short':
    case 'hsl_long': {
      const [h1, s1, l1] = rgbToHsl(r1, g1, b1);
      const [h2, s2, l2] = rgbToHsl(r2, g2, b2);
      const gray1 = s1 < 1e-4;
      const gray2 = s2 < 1e-4;
      const h =
        gray1 && gray2
          ? 0
          : gray1
          ? h2
          : gray2
          ? h1
          : interpHue(h1, h2, t, algorithm === 'hsl_short' ? 'short' : 'long');
      return hslToRgb(h, lerp(s1, s2, t), lerp(l1, l2, t));
    }

    case 'hsv_short': {
      const [h1, s1, v1] = rgbToHsv(r1, g1, b1);
      const [h2, s2, v2] = rgbToHsv(r2, g2, b2);
      const gray1 = s1 < 1e-4;
      const gray2 = s2 < 1e-4;
      const h = gray1 && gray2 ? 0 : gray1 ? h2 : gray2 ? h1 : interpHue(h1, h2, t, 'short');
      return hsvToRgb(h, lerp(s1, s2, t), lerp(v1, v2, t));
    }

    case 'oklab': {
      const [L1, a1, b1_] = rgbToOklab(r1, g1, b1);
      const [L2, a2, b2_] = rgbToOklab(r2, g2, b2);
      return oklabToRgb(lerp(L1, L2, t), lerp(a1, a2, t), lerp(b1_, b2_, t));
    }

    case 'oklch_short': {
      const [L1, a1, b1_] = rgbToOklab(r1, g1, b1);
      const [L2, a2, b2_] = rgbToOklab(r2, g2, b2);
      const c1 = Math.hypot(a1, b1_);
      const c2 = Math.hypot(a2, b2_);
      const h1 = (Math.atan2(b1_, a1) * 180) / Math.PI;
      const h2 = (Math.atan2(b2_, a2) * 180) / Math.PI;
      const gray1 = c1 < 1e-4;
      const gray2 = c2 < 1e-4;
      const hDeg =
        gray1 && gray2 ? 0 : gray1 ? h2 : gray2 ? h1 : interpHue(h1, h2, t, 'short');
      const hRad = (hDeg * Math.PI) / 180;
      const c = lerp(c1, c2, t);
      return oklabToRgb(lerp(L1, L2, t), c * Math.cos(hRad), c * Math.sin(hRad));
    }

    case 'lab': {
      const [L1, a1, b1_] = rgbToLab(r1, g1, b1);
      const [L2, a2, b2_] = rgbToLab(r2, g2, b2);
      return labToRgb(lerp(L1, L2, t), lerp(a1, a2, t), lerp(b1_, b2_, t));
    }
  }
}
