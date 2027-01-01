/**
 * Shared Multiplicative SV Superposition & Alpha Built-In Easing Library.
 *
 * Used by:
 * - `aqConverter.ts` (SV function pair transitions, global base SV, source SV × AQ SV)
 * - `argConverter.ts` (source SV × Arg SV across main & pre-existing overlay streams)
 * - `spacingConverter.ts` (source SV × Spacing SV across main & pre-existing overlay streams)
 *
 * Zero-impact guarantee: every converter checks `timeline.hasAnySv` before invoking
 * any composition routine, so charts without `<SV*...>` remain 100% untouched.
 */

import { findKnownAlphaTagEnd } from './alphaSyntax';
import { formatNumericValue } from './generator';

export type SourceSvCombineMode = 'multiply' | 'add';

/**
 * Fast check whether a Simai/Alpha chart fragment contains any `<SV*...>` tag
 * (ignoring `||` and `|*...*|` comments, scanning main stream and `@`/`@*...*@` overlays).
 */
export function chartHasSourceSvTag(source: string): boolean {
  if (!source || !source.includes('<')) return false;
  const len = source.length;
  let i = 0;
  while (i < len) {
    const ch = source[i];
    if (ch === '|' && source[i + 1] === '*') {
      const close = source.indexOf('*|', i + 2);
      i = close < 0 ? len : close + 2;
      continue;
    }
    if (ch === '|' && source[i + 1] === '|') {
      const nl = source.indexOf('\n', i + 2);
      i = nl < 0 ? len : nl + 1;
      continue;
    }
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(source, i);
      if (close !== -1) {
        const inner = source.slice(i + 1, close);
        const starIdx = inner.indexOf('*');
        if (starIdx > 0 && inner.slice(0, starIdx).trim().toUpperCase() === 'SV') {
          return true;
        }
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return false;
}

// =========================================================================
// 1. Alpha Built-In Easing Library (all 24 MajdataViewAlpha functions)
// =========================================================================

export interface AlphaEasingGroupOption {
  group: string;
  items: ReadonlyArray<{ id: string; label: string }>;
}

export const ALPHA_EASING_UI_GROUPS: readonly AlphaEasingGroupOption[] = [
  {
    group: '线性 / 平滑',
    items: [
      { id: 'linear', label: 'linear（线性）' },
      { id: 'smoothstep', label: 'smoothstep（平滑阶跃）' },
      { id: 'smootherstep', label: 'smootherstep（高阶平滑）' },
    ],
  },
  {
    group: '幂次（二次）',
    items: [
      { id: 'easein', label: 'easein（缓入）' },
      { id: 'easeout', label: 'easeout（缓出）' },
      { id: 'easeinout', label: 'easeinout（缓入缓出）' },
    ],
  },
  {
    group: '正弦',
    items: [
      { id: 'sinein', label: 'sinein（正弦缓入）' },
      { id: 'sineout', label: 'sineout（正弦缓出）' },
      { id: 'sineinout', label: 'sineinout（正弦缓入缓出）' },
    ],
  },
  {
    group: '指数',
    items: [
      { id: 'expoin', label: 'expoin（指数缓入）' },
      { id: 'expoout', label: 'expoout（指数缓出）' },
      { id: 'expoinout', label: 'expoinout（指数缓入缓出）' },
    ],
  },
  {
    group: '圆弧',
    items: [
      { id: 'circin', label: 'circin（圆弧缓入）' },
      { id: 'circout', label: 'circout（圆弧缓出）' },
      { id: 'circinout', label: 'circinout（圆弧缓入缓出）' },
    ],
  },
  {
    group: '物理（回弹 / 弹性 / 弹跳）',
    items: [
      { id: 'backin', label: 'backin（回弹缓入）' },
      { id: 'backout', label: 'backout（回弹缓出）' },
      { id: 'backinout', label: 'backinout（回弹缓入缓出）' },
      { id: 'elasticin', label: 'elasticin（弹性缓入）' },
      { id: 'elasticout', label: 'elasticout（弹性缓出）' },
      { id: 'elasticinout', label: 'elasticinout（弹性缓入缓出）' },
      { id: 'bouncein', label: 'bouncein（弹跳缓入）' },
      { id: 'bounceout', label: 'bounceout（弹跳缓出）' },
      { id: 'bounceinout', label: 'bounceinout（弹跳缓入缓出）' },
    ],
  },
];

function bounceOutFn(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) {
    const t = x - 1.5 / d1;
    return n1 * t * t + 0.75;
  }
  if (x < 2.5 / d1) {
    const t = x - 2.25 / d1;
    return n1 * t * t + 0.9375;
  }
  const t = x - 2.625 / d1;
  return n1 * t * t + 0.984375;
}

export function evalAlphaBuiltInEasing(name: string, uRaw: number, power = 2): number {
  const u = Math.max(0, Math.min(1, uRaw));
  const p = Math.max(0.1, Math.min(100, Number.isFinite(power) && power > 0 ? power : 2));
  const key = name.trim().toLowerCase();
  const c1 = 1.70158;
  const c2 = c1 * 1.525;
  const c3 = c1 + 1;
  const c4 = (2 * Math.PI) / 3;
  const c5 = (2 * Math.PI) / 4.5;

  switch (key) {
    case 'linear':
      return u;
    case 'easein':
      return Math.pow(u, p);
    case 'easeout':
      return 1 - Math.pow(1 - u, p);
    case 'easeinout':
      return u < 0.5
        ? Math.pow(2 * u, p) * 0.5
        : 1 - Math.pow(2 * (1 - u), p) * 0.5;
    case 'sinein':
      return 1 - Math.cos((u * Math.PI) / 2);
    case 'sineout':
      return Math.sin((u * Math.PI) / 2);
    case 'sineinout':
      return -(Math.cos(Math.PI * u) - 1) / 2;
    case 'expoin':
      return u === 0 ? 0 : Math.pow(2, 10 * u - 10);
    case 'expoout':
      return u === 1 ? 1 : 1 - Math.pow(2, -10 * u);
    case 'expoinout':
      if (u === 0) return 0;
      if (u === 1) return 1;
      return u < 0.5
        ? Math.pow(2, 20 * u - 10) / 2
        : (2 - Math.pow(2, -20 * u + 10)) / 2;
    case 'circin':
      return 1 - Math.sqrt(Math.max(0, 1 - u * u));
    case 'circout':
      return Math.sqrt(Math.max(0, 1 - (u - 1) * (u - 1)));
    case 'circinout':
      return u < 0.5
        ? (1 - Math.sqrt(Math.max(0, 1 - 4 * u * u))) / 2
        : (Math.sqrt(Math.max(0, 1 - Math.pow(-2 * u + 2, 2))) + 1) / 2;
    case 'smoothstep':
      return u * u * (3 - 2 * u);
    case 'smootherstep':
      return u * u * u * (u * (u * 6 - 15) + 10);
    case 'backin':
      return c3 * u * u * u - c1 * u * u;
    case 'backout':
      return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
    case 'backinout':
      return u < 0.5
        ? (Math.pow(2 * u, 2) * ((c2 + 1) * 2 * u - c2)) / 2
        : (Math.pow(2 * u - 2, 2) * ((c2 + 1) * (u * 2 - 2) + c2) + 2) / 2;
    case 'elasticin':
      return u === 0
        ? 0
        : u === 1
        ? 1
        : -Math.pow(2, 10 * u - 10) * Math.sin((u * 10 - 10.75) * c4);
    case 'elasticout':
      return u === 0
        ? 0
        : u === 1
        ? 1
        : Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * c4) + 1;
    case 'elasticinout':
      return u === 0
        ? 0
        : u === 1
        ? 1
        : u < 0.5
        ? -(Math.pow(2, 20 * u - 10) * Math.sin((20 * u - 11.125) * c5)) / 2
        : (Math.pow(2, -20 * u + 10) * Math.sin((20 * u - 11.125) * c5)) / 2 + 1;
    case 'bouncein':
      return 1 - bounceOutFn(1 - u);
    case 'bounceout':
      return bounceOutFn(u);
    case 'bounceinout':
      return u < 0.5
        ? (1 - bounceOutFn(1 - 2 * u)) / 2
        : (1 + bounceOutFn(2 * u - 1)) / 2;
    default:
      return u;
  }
}

const easingMeanCache = new Map<string, number>();

/** High-accuracy definite integral `∫_0^1 E(u) du` via 128-subinterval composite Simpson's rule. */
export function meanAlphaBuiltInEasing(name: string, power = 2): number {
  const key = `${name.trim().toLowerCase()}::${power}`;
  const cached = easingMeanCache.get(key);
  if (cached !== undefined) return cached;
  const N = 128;
  let sum = evalAlphaBuiltInEasing(name, 0, power) + evalAlphaBuiltInEasing(name, 1, power);
  for (let i = 1; i < N; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * evalAlphaBuiltInEasing(name, i / N, power);
  }
  const res = sum / (3 * N);
  easingMeanCache.set(key, res);
  return res;
}

/**
 * Compute peak delta SV `V_peak` for a two-slot Alpha SV transition pair:
 * - Slot 1 (`dt1`): `B -> B + V_peak` via `riseEase`
 * - Slot 2 (`dt2`): `B + V_peak -> B` via `fallEase`
 * so the net extra integral equals `jumpSvSec = jumpRadius / vEff` identically to a constant pulse.
 */
export function computeAqFuncPairPeak(
  jumpSvSec: number,
  dt1: number,
  dt2: number,
  riseEase: string,
  fallEase: string
): number {
  const meanRise = meanAlphaBuiltInEasing(riseEase);
  const meanFall = meanAlphaBuiltInEasing(fallEase);
  const effDt = dt1 * meanRise + dt2 * (1 - meanFall);
  if (!Number.isFinite(effDt) || Math.abs(effDt) < 1e-9) {
    return jumpSvSec / Math.max(1e-9, dt1 + dt2);
  }
  return jumpSvSec / effDt;
}

/**
 * Compute delta SV `V_delta` for a single-sided Alpha SV transition on ONE pulse slot (`dt`):
 * - `side === 'rise'` (fall disabled): `B -> B + V_delta` via `ease`, extra integral = `V_delta * dt * mean(ease)`
 * - `side === 'fall'` (rise disabled): `B + V_delta -> B` via `ease`, extra integral = `V_delta * dt * (1 - mean(ease))`
 * Guarantees exact same displacement integral `jumpSvSec` as the constant or two-sided pulse.
 */
export function computeAqSingleFuncDelta(
  jumpSvSec: number,
  dt: number,
  ease: string,
  side: 'rise' | 'fall'
): number {
  const mean = meanAlphaBuiltInEasing(ease);
  const effWeight = side === 'rise' ? mean : 1 - mean;
  const effDt = dt * effWeight;
  if (!Number.isFinite(effDt) || Math.abs(effDt) < 1e-6) {
    return jumpSvSec / Math.max(1e-9, dt);
  }
  return jumpSvSec / effDt;
}

// =========================================================================
// 2. Exact Rational Helpers (compatible with `Rat` in argConverter.ts)
// =========================================================================

export interface SvRat {
  n: number;
  d: number;
}

function gcdNum(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function svRat(n: number, d = 1): SvRat {
  if (d === 0) return { n: 0, d: 1 };
  let nn = Math.round(n);
  let dd = Math.round(d);
  if (dd < 0) {
    nn = -nn;
    dd = -dd;
  }
  if (nn === 0) return { n: 0, d: 1 };
  const g = gcdNum(nn, dd);
  return { n: nn / g, d: dd / g };
}

export function svRatAdd(a: SvRat, b: SvRat): SvRat {
  const g = gcdNum(a.d, b.d);
  const multA = b.d / g;
  const multB = a.d / g;
  return svRat(a.n * multA + b.n * multB, (a.d / g) * b.d);
}

export function svRatSub(a: SvRat, b: SvRat): SvRat {
  return svRatAdd(a, { n: -b.n, d: b.d });
}

export function svRatCmp(a: SvRat, b: SvRat): number {
  const diff = a.n * b.d - b.n * a.d;
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}

export function svRatToNum(a: SvRat): number {
  return a.n / a.d;
}

export function svRatKey(a: SvRat): string {
  return `${a.n}/${a.d}`;
}

function decimalToSvRat(val: number, maxDen = 4096): SvRat {
  if (!Number.isFinite(val) || Math.abs(val) < 1e-12) return { n: 0, d: 1 };
  const sign = val < 0 ? -1 : 1;
  const abs = Math.abs(val);
  let h0 = 0;
  let k0 = 1;
  let h1 = 1;
  let k1 = 0;
  let x = abs;
  for (let iter = 0; iter < 20; iter++) {
    const a = Math.floor(x);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (k2 > maxDen) break;
    h0 = h1;
    k0 = k1;
    h1 = h2;
    k1 = k2;
    const frac = x - a;
    if (frac < 1e-10) break;
    x = 1 / frac;
  }
  return svRat(sign * h1, k1);
}

function formatSvCleanNum(v: number, precision = 4): string {
  if (!Number.isFinite(v)) return '0';
  const s = formatNumericValue(v, precision);
  // Strip redundant trailing zeros after decimal when precision > 0
  if (s.includes('.')) {
    const trimmed = s.replace(/\.?0+$/, '');
    return trimmed === '-0' || trimmed === '' ? '0' : trimmed;
  }
  return s === '-0' ? '0' : s;
}

export function parseSvDurationSpec(
  raw: string,
  bpm: number
): { durRat: SvRat | null; durSec: number } {
  const s = raw.trim();
  const safeBpm = Math.max(1, bpm || 120);
  const wholeSec = 240 / safeBpm;
  if (!s) return { durRat: { n: 0, d: 1 }, durSec: 0 };

  if (s.startsWith('#')) {
    const sec = Number(s.slice(1).trim());
    if (!Number.isFinite(sec) || sec <= 0) return { durRat: { n: 0, d: 1 }, durSec: 0 };
    const r = decimalToSvRat(sec / wholeSec, 2048);
    return { durRat: r, durSec: sec };
  }

  const hashIdx = s.indexOf('#');
  if (hashIdx > 0) {
    const customBpm = Number(s.slice(0, hashIdx).trim());
    const rest = s.slice(hashIdx + 1).trim();
    const effBpm = Number.isFinite(customBpm) && customBpm > 0 ? customBpm : safeBpm;
    const sub = parseSvDurationSpec(rest, effBpm);
    const r = decimalToSvRat(sub.durSec / wholeSec, 2048);
    return { durRat: r, durSec: sub.durSec };
  }

  const colonIdx = s.indexOf(':');
  if (colonIdx > 0) {
    const den = Number(s.slice(0, colonIdx).trim());
    const num = Number(s.slice(colonIdx + 1).trim());
    if (Number.isFinite(den) && Number.isFinite(num) && den > 0 && num >= 0) {
      const durSec = wholeSec * (num / den);
      if (Math.abs(den - Math.round(den)) < 1e-6 && Math.abs(num - Math.round(num)) < 1e-6) {
        return { durRat: svRat(Math.round(num), Math.round(den)), durSec };
      }
      return { durRat: decimalToSvRat(num / den, 2048), durSec };
    }
    return { durRat: { n: 0, d: 1 }, durSec: 0 };
  }

  const sec = Number(s);
  if (Number.isFinite(sec) && sec > 0) {
    return { durRat: decimalToSvRat(sec / wholeSec, 2048), durSec: sec };
  }
  return { durRat: { n: 0, d: 1 }, durSec: 0 };
}

export function formatSvDurFromRat(r: SvRat, bpm: number): string {
  if (r.n <= 0 || r.d <= 0) return '1:0';
  if (r.d <= 8192) {
    return `${r.d}:${r.n}`;
  }
  const sec = (240 / Math.max(1, bpm)) * (r.n / r.d);
  return `#${formatSvCleanNum(sec, 4)}`;
}

// =========================================================================
// 3. Parsing `<SV*...>` Tags & Building Source SV Timelines
// =========================================================================

export interface SvTransitionSpec {
  v0: number;
  v1: number;
  durRat: SvRat | null;
  durSec: number;
  durRaw: string;
  easing: string;
  power: number;
  hasExplicitPower: boolean;
}

export type SvChannelValue =
  | { kind: 'const'; value: number }
  | { kind: 'null' }
  | { kind: 'transition'; trans: SvTransitionSpec };

export interface ParsedSvTagEntry {
  /** '' = global SV, else lowercase target name ('tap', 'hold', 'slide', ...) */
  target: string;
  value: SvChannelValue;
}

export interface SourceSvEvent {
  pos: SvRat | null;
  timeSec: number;
  bpm: number;
  target: string;
  value: SvChannelValue;
  seq: number;
}

export interface SourceSvTimeline {
  hasAnySv: boolean;
  events: SourceSvEvent[];
  explicitTargets: string[];
}

export function createEmptySourceSvTimeline(): SourceSvTimeline {
  return { hasAnySv: false, events: [], explicitTargets: [] };
}

function splitBalancedTopCommas(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

export function parseSvValueExpr(valStrRaw: string, bpm: number): SvChannelValue | null {
  const valStr = valStrRaw.trim();
  if (!valStr) return null;
  if (valStr.toUpperCase() === 'NULL') {
    return { kind: 'null' };
  }
  if (valStr.startsWith('(') && valStr.endsWith(')')) {
    const inner = valStr.slice(1, -1).trim();
    const args = splitBalancedTopCommas(inner);
    if (args.length === 1) {
      const n = Number(args[0]);
      return Number.isFinite(n) ? { kind: 'const', value: n } : null;
    }
    if (args.length >= 4 && args.length <= 5) {
      const v0 = Number(args[0]);
      const v1 = Number(args[1]);
      if (!Number.isFinite(v0) || !Number.isFinite(v1)) return null;
      const durRaw = args[2].trim();
      const { durRat, durSec } = parseSvDurationSpec(durRaw, bpm);
      const easing = args[3].trim().toLowerCase() || 'linear';
      const hasExplicitPower = args.length === 5 && args[4].trim().length > 0;
      const rawP = hasExplicitPower ? Number(args[4]) : 2;
      const power = Number.isFinite(rawP) && rawP > 0 ? rawP : 2;
      return {
        kind: 'transition',
        trans: {
          v0,
          v1,
          durRat,
          durSec,
          durRaw,
          easing,
          power,
          hasExplicitPower,
        },
      };
    }
    return null;
  }
  const n = Number(valStr);
  return Number.isFinite(n) ? { kind: 'const', value: n } : null;
}

export function parseSvCommandTag(rawTag: string, bpm: number): ParsedSvTagEntry[] {
  const trimmed = rawTag.trim();
  if (!trimmed.startsWith('<') || !trimmed.endsWith('>')) return [];
  const inner = trimmed.slice(1, -1);
  const starIdx = inner.indexOf('*');
  if (starIdx <= 0) return [];
  const cmd = inner.slice(0, starIdx).trim().toUpperCase();
  if (cmd !== 'SV') return [];

  const body = inner.slice(starIdx + 1).trim();
  if (!body) return [];

  const parts = splitBalancedTopCommas(body);
  const entries: ParsedSvTagEntry[] = [];
  for (const part of parts) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    if (eqIdx > 0 && !part.startsWith('(')) {
      const target = part.slice(0, eqIdx).trim().toLowerCase();
      const val = parseSvValueExpr(part.slice(eqIdx + 1), bpm);
      if (target && val) {
        entries.push({ target, value: val });
      }
    } else {
      const val = parseSvValueExpr(part, bpm);
      if (val) {
        entries.push({ target: '', value: val });
      }
    }
  }
  return entries;
}

export function formatSvTransitionExpr(
  v0: number,
  v1: number,
  durStr: string,
  easing: string,
  precision: number,
  power = 2,
  hasExplicitPower = false
): string {
  const s0 = formatSvCleanNum(v0, precision);
  const s1 = formatSvCleanNum(v1, precision);
  const fn = easing.trim().toLowerCase() || 'linear';
  const needsPower =
    hasExplicitPower &&
    (fn === 'easein' || fn === 'easeout' || fn === 'easeinout') &&
    Math.abs(power - 2) > 1e-4;
  return needsPower
    ? `(${s0},${s1},${durStr},${fn},${formatSvCleanNum(power, 3)})`
    : `(${s0},${s1},${durStr},${fn})`;
}

export function buildSourceSvTimeline(events: SourceSvEvent[]): SourceSvTimeline {
  if (events.length === 0) return createEmptySourceSvTimeline();
  const sorted = [...events].sort((a, b) =>
    Math.abs(a.timeSec - b.timeSec) > 1e-9 ? a.timeSec - b.timeSec : a.seq - b.seq
  );
  const targetSet = new Set<string>();
  for (const ev of sorted) {
    if (ev.target) targetSet.add(ev.target);
  }
  return {
    hasAnySv: true,
    events: sorted,
    explicitTargets: Array.from(targetSet).sort(),
  };
}

export function extractSourceSvTimelineFromMainSlots(
  slots: ReadonlyArray<{
    pos: SvRat;
    bpm: number;
    dur: SvRat;
    effectTags: ReadonlyArray<{ cmdName: string; raw: string }>;
  }>
): SourceSvTimeline {
  const events: SourceSvEvent[] = [];
  let accSec = 0;
  let seq = 0;
  for (const sl of slots) {
    for (const tg of sl.effectTags) {
      if (tg.cmdName.toUpperCase() !== 'SV') continue;
      const entries = parseSvCommandTag(tg.raw, sl.bpm);
      for (const entry of entries) {
        events.push({
          pos: sl.pos,
          timeSec: accSec,
          bpm: sl.bpm,
          target: entry.target,
          value: entry.value,
          seq: seq++,
        });
      }
    }
    accSec += (240 / Math.max(1, sl.bpm)) * svRatToNum(sl.dur);
  }
  return buildSourceSvTimeline(events);
}

// =========================================================================
// 4. Evaluating Source SV Timeline at Arbitrary Timestamps
// =========================================================================

interface ActiveSourceSvState {
  startSec: number;
  value: SvChannelValue;
  hasTypedOverride: boolean;
}

function getActiveSourceSvAt(
  timeline: SourceSvTimeline,
  target: string,
  timeSec: number
): ActiveSourceSvState {
  let globalEv: SourceSvEvent | null = null;
  let typedEv: SourceSvEvent | null = null;
  const EPS = 1e-7;
  for (const ev of timeline.events) {
    if (ev.timeSec > timeSec + EPS) break;
    if (ev.target === '') {
      globalEv = ev.value.kind === 'null' ? null : ev;
    } else if (target && ev.target === target) {
      typedEv = ev.value.kind === 'null' ? null : ev;
    }
  }
  const active = typedEv ?? globalEv;
  if (!active) {
    return {
      startSec: 0,
      value: { kind: 'const', value: 1 },
      hasTypedOverride: false,
    };
  }
  return {
    startSec: active.timeSec,
    value: active.value,
    hasTypedOverride: typedEv !== null,
  };
}

export function hasActiveTypedSourceSvAt(
  timeline: SourceSvTimeline,
  target: string,
  timeSec: number
): boolean {
  if (!timeline.hasAnySv || !target) return false;
  return getActiveSourceSvAt(timeline, target, timeSec).hasTypedOverride;
}

export function evaluateSourceSvScalar(
  timeline: SourceSvTimeline,
  target: string,
  timeSec: number
): number {
  if (!timeline.hasAnySv) return 1;
  const st = getActiveSourceSvAt(timeline, target, timeSec);
  if (st.value.kind === 'const') return st.value.value;
  if (st.value.kind === 'null') return 1;
  const tr = st.value.trans;
  if (tr.durSec <= 1e-9) return tr.v1;
  const u = Math.max(0, Math.min(1, (timeSec - st.startSec) / tr.durSec));
  return tr.v0 + (tr.v1 - tr.v0) * evalAlphaBuiltInEasing(tr.easing, u, tr.power);
}

/**
 * Snapshot effective end-of-segment SV state for every channel (`''` + explicit targets)
 * so split main-stream segments around `@` overlays preserve continuous SV state.
 */
export function snapshotSourceSvAtTime(
  timeline: SourceSvTimeline,
  endTimeSec: number
): SourceSvEvent[] {
  if (!timeline.hasAnySv) return [];
  const snap: SourceSvEvent[] = [];
  let seq = 0;
  const globalVal = evaluateSourceSvScalar(timeline, '', endTimeSec);
  if (Math.abs(globalVal - 1) > 1e-6) {
    snap.push({
      pos: { n: 0, d: 1 },
      timeSec: 0,
      bpm: 120,
      target: '',
      value: { kind: 'const', value: globalVal },
      seq: seq++,
    });
  }
  for (const tg of timeline.explicitTargets) {
    const st = getActiveSourceSvAt(timeline, tg, endTimeSec);
    if (st.hasTypedOverride) {
      const val = evaluateSourceSvScalar(timeline, tg, endTimeSec);
      snap.push({
        pos: { n: 0, d: 1 },
        timeSec: 0,
        bpm: 120,
        target: tg,
        value: { kind: 'const', value: val },
        seq: seq++,
      });
    }
  }
  return snap;
}

// =========================================================================
// 5. AQ Single Sub-Slot Multiplicative Superposition (`SV_aq × SV_orig`)
// =========================================================================

export type AqPresetSubslotSv =
  | { kind: 'const'; value: number }
  | {
      kind: 'transition';
      v0: number;
      v1: number;
      durStr: string;
      easing: string;
      power?: number;
    };

export interface AqMultipliedSubslotResult {
  expr: string;
  isConst: boolean;
  constVal: number;
  endVal: number;
}

const FIT_EASING_CANDIDATES: ReadonlyArray<string> = [
  'linear',
  'sineinout',
  'smoothstep',
  'easein',
  'easeout',
  'sinein',
  'sineout',
  'expoin',
  'expoout',
];

function pickBestSingleEasing(
  evalFn: (u: number) => number,
  preferredEase?: string
): string {
  const s0 = evalFn(0);
  const s1 = evalFn(1);
  const span = Math.abs(s1 - s0);
  if (span < 1e-7) return 'linear';
  const N = 16;
  const vals = new Array<number>(N + 1);
  for (let i = 0; i <= N; i++) vals[i] = evalFn(i / N);

  const candidates = preferredEase
    ? [preferredEase, ...FIT_EASING_CANDIDATES.filter((c) => c !== preferredEase)]
    : [...FIT_EASING_CANDIDATES];

  let bestName = candidates[0];
  let bestErr = Infinity;
  for (const name of candidates) {
    let maxE = 0;
    for (let i = 1; i < N; i++) {
      const pred = s0 + (s1 - s0) * evalAlphaBuiltInEasing(name, i / N);
      const e = Math.abs(vals[i] - pred);
      if (e > maxE) maxE = e;
    }
    const bonus = name === preferredEase ? 0 : 0.002 * span;
    if (maxE + bonus < bestErr) {
      bestErr = maxE + bonus;
      bestName = name;
    }
  }
  return bestName;
}

export function multiplyAqSubslotSv(params: {
  preset: AqPresetSubslotSv;
  sourceTimeline: SourceSvTimeline;
  target: string;
  t0: number;
  t1: number;
  bpm: number;
  slotDurStr: string;
  precision: number;
  combineMode?: SourceSvCombineMode;
}): AqMultipliedSubslotResult {
  const {
    preset,
    sourceTimeline,
    target,
    t0,
    t1,
    bpm,
    slotDurStr,
    precision,
    combineMode = 'multiply',
  } = params;
  const isAdd = combineMode === 'add';
  const combineVal = (p: number, o: number): number => (isAdd ? p + o : p * o);
  const dt = Math.max(1e-9, t1 - t0);
  const EPS = 1e-6;

  // Query active source SV at start of sub-slot (original slot boundaries never fall strictly inside (t0, t1))
  const st = getActiveSourceSvAt(sourceTimeline, target, t0);
  const srcTrans = st.value.kind === 'transition' ? st.value.trans : null;
  const transEndSec = srcTrans ? st.startSec + srcTrans.durSec : -1;
  const transStillMoving = srcTrans !== null && srcTrans.durSec > 1e-9 && transEndSec > t0 + EPS;

  if (!transStillMoving) {
    // Source SV is exact constant `o` throughout [t0, t1]
    const o =
      st.value.kind === 'const'
        ? st.value.value
        : st.value.kind === 'transition'
        ? st.value.trans.v1
        : 1;
    if (preset.kind === 'const') {
      const v = combineVal(preset.value, o);
      return {
        expr: formatSvCleanNum(v, precision),
        isConst: true,
        constVal: v,
        endVal: v,
      };
    }
    const a = combineVal(preset.v0, o);
    const b = combineVal(preset.v1, o);
    if (Math.abs(a - b) < 1e-7) {
      return {
        expr: formatSvCleanNum(a, precision),
        isConst: true,
        constVal: a,
        endVal: a,
      };
    }
    return {
      expr: formatSvTransitionExpr(a, b, preset.durStr, preset.easing, precision, preset.power ?? 2),
      isConst: false,
      constVal: NaN,
      endVal: b,
    };
  }

  // Source SV is actively transitioning across at least part of [t0, t1]
  const tr = srcTrans!;
  const evalO = (t: number): number => {
    const u = Math.max(0, Math.min(1, (t - st.startSec) / tr.durSec));
    return tr.v0 + (tr.v1 - tr.v0) * evalAlphaBuiltInEasing(tr.easing, u, tr.power);
  };

  if (preset.kind === 'const') {
    const p = preset.value;
    if (!isAdd && Math.abs(p) < 1e-9) {
      return { expr: '0', isConst: true, constVal: 0, endVal: 0 };
    }
    // Full source transition fits inside [t0, t1] and starts at t0
    if (Math.abs(st.startSec - t0) <= EPS && transEndSec <= t1 + EPS) {
      const a = combineVal(p, tr.v0);
      const b = combineVal(p, tr.v1);
      return {
        expr: formatSvTransitionExpr(
          a,
          b,
          tr.durRaw,
          tr.easing,
          precision,
          tr.power,
          tr.hasExplicitPower
        ),
        isConst: false,
        constVal: NaN,
        endVal: b,
      };
    }
    // Transition ends strictly before t1 -> emit remaining transition duration (ViewAlpha holds end value after!)
    if (transEndSec < t1 - EPS) {
      const remSec = Math.max(1e-6, transEndSec - t0);
      const a = combineVal(p, evalO(t0));
      const b = combineVal(p, tr.v1);
      if (Math.abs(a - b) < 1e-7) {
        return { expr: formatSvCleanNum(b, precision), isConst: true, constVal: b, endVal: b };
      }
      const remRat = decimalToSvRat(remSec / (240 / Math.max(1, bpm)), 2048);
      const remDurStr =
        Math.abs((240 / Math.max(1, bpm)) * svRatToNum(remRat) - remSec) < 1e-5
          ? formatSvDurFromRat(remRat, bpm)
          : `#${formatSvCleanNum(remSec, 4)}`;
      const bestEase =
        tr.easing === 'linear'
          ? 'linear'
          : pickBestSingleEasing((u) => combineVal(p, evalO(t0 + u * remSec)), tr.easing);
      return {
        expr: formatSvTransitionExpr(a, b, remDurStr, bestEase, precision),
        isConst: false,
        constVal: NaN,
        endVal: b,
      };
    }
    // Active across entire [t0, t1]
    const a = combineVal(p, evalO(t0));
    const b = combineVal(p, evalO(t1));
    if (Math.abs(a - b) < 1e-7) {
      return { expr: formatSvCleanNum(a, precision), isConst: true, constVal: a, endVal: a };
    }
    const bestEase =
      tr.easing === 'linear'
        ? 'linear'
        : pickBestSingleEasing((u) => combineVal(p, evalO(t0 + u * dt)), tr.easing);
    return {
      expr: formatSvTransitionExpr(a, b, slotDurStr, bestEase, precision),
      isConst: false,
      constVal: NaN,
      endVal: b,
    };
  }

  // Both AQ preset AND source SV are transitions across [t0, t1]
  const evalCombined = (u: number): number => {
    const pVal =
      preset.v0 + (preset.v1 - preset.v0) * evalAlphaBuiltInEasing(preset.easing, u, preset.power ?? 2);
    const oVal = evalO(t0 + u * dt);
    return combineVal(pVal, oVal);
  };
  const s0 = evalCombined(0);
  const s1 = evalCombined(1);
  if (Math.abs(s1 - s0) < 1e-7) {
    // Same endpoints: preserve exact integral via Simpson mean
    const N = 16;
    let sum = evalCombined(0) + evalCombined(1);
    for (let i = 1; i < N; i++) sum += (i % 2 === 0 ? 2 : 4) * evalCombined(i / N);
    const mean = sum / (3 * N);
    return { expr: formatSvCleanNum(mean, precision), isConst: true, constVal: mean, endVal: s1 };
  }
  const bestEase =
    isAdd && preset.easing === 'linear' && tr.easing === 'linear'
      ? 'linear'
      : pickBestSingleEasing(evalCombined, preset.easing);
  return {
    expr: formatSvTransitionExpr(s0, s1, preset.durStr, bestEase, precision),
    isConst: false,
    constVal: NaN,
    endVal: s1,
  };
}

// =========================================================================
// 6. Full Timeline Multiplicative Composition for Arg & Spacing Converters
// =========================================================================

interface TimelinePiece {
  start: SvRat;
  end: SvRat;
  kind: 'const' | 'transition';
  constVal: number;
  // Transition metadata (when kind === 'transition'):
  transStart: SvRat;
  transDur: SvRat;
  v0: number;
  v1: number;
  easing: string;
  power: number;
  hasExplicitPower: boolean;
}

function evalTimelinePiece(piece: TimelinePiece, pos: SvRat): number {
  if (piece.kind === 'const') return piece.constVal;
  const durNum = svRatToNum(piece.transDur);
  if (durNum <= 1e-12) return piece.v1;
  const elapsedNum = svRatToNum(svRatSub(pos, piece.transStart));
  const u = Math.max(0, Math.min(1, elapsedNum / durNum));
  return piece.v0 + (piece.v1 - piece.v0) * evalAlphaBuiltInEasing(piece.easing, u, piece.power);
}

function buildPresetPieces(
  presetEvents: ReadonlyArray<{ pos: SvRat; svExpr: string }>,
  originPos: SvRat,
  endPos: SvRat,
  bpm: number
): TimelinePiece[] {
  const sorted = [...presetEvents].sort((a, b) => svRatCmp(a.pos, b.pos));
  // Deduplicate simultaneous events (last wins)
  const dedup: Array<{ pos: SvRat; svExpr: string }> = [];
  for (const ev of sorted) {
    if (dedup.length > 0 && svRatCmp(dedup[dedup.length - 1].pos, ev.pos) === 0) {
      dedup[dedup.length - 1] = ev;
    } else {
      dedup.push(ev);
    }
  }

  // Raw state changes (starting with default constant 1 at origin)
  interface RawState {
    changePos: SvRat;
    originPos: SvRat;
    val: SvChannelValue;
  }
  const states: RawState[] = [];
  let initial: RawState = {
    changePos: originPos,
    originPos,
    val: { kind: 'const', value: 1 },
  };
  for (const ev of dedup) {
    const parsed = parseSvValueExpr(ev.svExpr, bpm) ?? { kind: 'const', value: 1 };
    if (svRatCmp(ev.pos, originPos) <= 0) {
      initial = { changePos: originPos, originPos: ev.pos, val: parsed };
    } else if (svRatCmp(ev.pos, endPos) <= 0) {
      states.push({ changePos: ev.pos, originPos: ev.pos, val: parsed });
    }
  }
  states.unshift(initial);

  return expandStatesToPieces(states, originPos, endPos);
}

function buildShiftedSourcePieces(
  timeline: SourceSvTimeline,
  target: string,
  bodyShiftRat: SvRat,
  originPos: SvRat,
  endPos: SvRat,
  combineMode: SourceSvCombineMode = 'multiply'
): TimelinePiece[] {
  const isAdd = combineMode === 'add';
  interface RawState {
    changePos: SvRat;
    originPos: SvRat;
    val: SvChannelValue;
  }
  const states: RawState[] = [];
  let globalEv: { originPos: SvRat; val: SvChannelValue } | null = null;
  let typedEv: { originPos: SvRat; val: SvChannelValue } | null = null;

  // Group simultaneous source events at identical positions so typed/global resolve cleanly
  const shiftedEvs = timeline.events
    .filter((ev) => ev.pos !== null && (ev.target === '' || (target !== '' && ev.target === target)))
    .map((ev) => ({
      pos: svRatAdd(bodyShiftRat, ev.pos!),
      target: ev.target,
      value: ev.value,
      seq: ev.seq,
    }))
    .sort((a, b) => {
      const c = svRatCmp(a.pos, b.pos);
      return c !== 0 ? c : a.seq - b.seq;
    });

  // Before source snippet starts (`pos < bodyShiftRat`), use the no-op identity (`1` for multiply, `0` for add).
  // Once the source snippet begins at `bodyShiftRat`, default source SV is `1` (unless overridden at `pos == bodyShiftRat`).
  const preSnippetIdentity = isAdd ? 0 : 1;
  let idx = 0;
  let initialState: RawState = {
    changePos: originPos,
    originPos,
    val: {
      kind: 'const',
      value: svRatCmp(originPos, bodyShiftRat) < 0 ? preSnippetIdentity : 1,
    },
  };
  let enteredSourceSnippet = svRatCmp(originPos, bodyShiftRat) >= 0;

  while (idx < shiftedEvs.length) {
    const curPos = shiftedEvs[idx].pos;
    if (svRatCmp(curPos, endPos) > 0) break;

    // If first source event occurs strictly AFTER `bodyShiftRat`, enter source snippet at `bodyShiftRat` with default SV=1
    if (
      isAdd &&
      !enteredSourceSnippet &&
      svRatCmp(bodyShiftRat, originPos) > 0 &&
      svRatCmp(bodyShiftRat, curPos) < 0 &&
      svRatCmp(bodyShiftRat, endPos) < 0
    ) {
      states.push({
        changePos: bodyShiftRat,
        originPos: bodyShiftRat,
        val: { kind: 'const', value: 1 },
      });
      enteredSourceSnippet = true;
    }

    while (idx < shiftedEvs.length && svRatCmp(shiftedEvs[idx].pos, curPos) === 0) {
      const ev = shiftedEvs[idx++];
      if (ev.target === '') {
        globalEv = ev.value.kind === 'null' ? null : { originPos: curPos, val: ev.value };
      } else {
        typedEv = ev.value.kind === 'null' ? null : { originPos: curPos, val: ev.value };
      }
    }
    if (svRatCmp(curPos, bodyShiftRat) >= 0) {
      enteredSourceSnippet = true;
    }
    const active = typedEv ?? globalEv;
    const effState: RawState = active
      ? { changePos: curPos, originPos: active.originPos, val: active.val }
      : { changePos: curPos, originPos: curPos, val: { kind: 'const', value: 1 } };
    if (svRatCmp(curPos, originPos) <= 0) {
      initialState = { ...effState, changePos: originPos };
    } else {
      const prev = states.length > 0 ? states[states.length - 1] : initialState;
      if (prev.originPos !== effState.originPos || prev.val !== effState.val) {
        states.push(effState);
      }
    }
  }

  // If no source event occurred at/before `endPos` yet, still enter `bodyShiftRat` with SV=1 in add mode
  if (
    isAdd &&
    !enteredSourceSnippet &&
    svRatCmp(bodyShiftRat, originPos) > 0 &&
    svRatCmp(bodyShiftRat, endPos) < 0
  ) {
    states.push({
      changePos: bodyShiftRat,
      originPos: bodyShiftRat,
      val: { kind: 'const', value: 1 },
    });
  }

  states.unshift(initialState);

  return expandStatesToPieces(states, originPos, endPos);
}

function expandStatesToPieces(
  states: ReadonlyArray<{ changePos: SvRat; originPos: SvRat; val: SvChannelValue }>,
  originPos: SvRat,
  endPos: SvRat
): TimelinePiece[] {
  const pieces: TimelinePiece[] = [];
  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    const segStart = i === 0 ? originPos : st.changePos;
    const nextStart = i + 1 < states.length ? states[i + 1].changePos : endPos;
    const segEnd = svRatCmp(nextStart, endPos) < 0 ? nextStart : endPos;
    if (svRatCmp(segEnd, segStart) <= 0) continue;

    if (st.val.kind === 'const' || st.val.kind === 'null') {
      const c = st.val.kind === 'const' ? st.val.value : 1;
      pieces.push({
        start: segStart,
        end: segEnd,
        kind: 'const',
        constVal: c,
        transStart: segStart,
        transDur: { n: 0, d: 1 },
        v0: c,
        v1: c,
        easing: 'linear',
        power: 2,
        hasExplicitPower: false,
      });
    } else {
      const tr = st.val.trans;
      const durRat = tr.durRat && tr.durRat.n > 0 ? tr.durRat : { n: 0, d: 1 };
      const transEnd = svRatAdd(st.originPos, durRat);
      if (durRat.n <= 0 || svRatCmp(transEnd, segStart) <= 0) {
        // Transition already completed before segStart -> constant v1
        pieces.push({
          start: segStart,
          end: segEnd,
          kind: 'const',
          constVal: tr.v1,
          transStart: segStart,
          transDur: { n: 0, d: 1 },
          v0: tr.v1,
          v1: tr.v1,
          easing: 'linear',
          power: 2,
          hasExplicitPower: false,
        });
      } else if (svRatCmp(transEnd, segEnd) < 0) {
        // Active transition on [segStart, transEnd], then constant v1 on [transEnd, segEnd]
        pieces.push({
          start: segStart,
          end: transEnd,
          kind: 'transition',
          constVal: tr.v0,
          transStart: st.originPos,
          transDur: durRat,
          v0: tr.v0,
          v1: tr.v1,
          easing: tr.easing,
          power: tr.power,
          hasExplicitPower: tr.hasExplicitPower,
        });
        pieces.push({
          start: transEnd,
          end: segEnd,
          kind: 'const',
          constVal: tr.v1,
          transStart: transEnd,
          transDur: { n: 0, d: 1 },
          v0: tr.v1,
          v1: tr.v1,
          easing: 'linear',
          power: 2,
          hasExplicitPower: false,
        });
      } else {
        pieces.push({
          start: segStart,
          end: segEnd,
          kind: 'transition',
          constVal: tr.v0,
          transStart: st.originPos,
          transDur: durRat,
          v0: tr.v0,
          v1: tr.v1,
          easing: tr.easing,
          power: tr.power,
          hasExplicitPower: tr.hasExplicitPower,
        });
      }
    }
  }
  return pieces;
}

function findPieceCovering(pieces: TimelinePiece[], pos: SvRat): TimelinePiece {
  for (const p of pieces) {
    if (svRatCmp(p.start, pos) <= 0 && svRatCmp(pos, p.end) < 0) return p;
  }
  if (pieces.length > 0) {
    const last = pieces[pieces.length - 1];
    const v = evalTimelinePiece(last, last.end);
    return {
      start: pos,
      end: pos,
      kind: 'const',
      constVal: v,
      transStart: pos,
      transDur: { n: 0, d: 1 },
      v0: v,
      v1: v,
      easing: 'linear',
      power: 2,
      hasExplicitPower: false,
    };
  }
  return {
    start: pos,
    end: pos,
    kind: 'const',
    constVal: 1,
    transStart: pos,
    transDur: { n: 0, d: 1 },
    v0: 1,
    v1: 1,
    easing: 'linear',
    power: 2,
    hasExplicitPower: false,
  };
}

/**
 * Fit an arbitrary smooth product curve `evalProd(u)` (`u ∈ [0, 1]`) over rational span `[segA, segB]`
 * into minimal Alpha `<SV*...>` events (using Alpha transition functions when `useSvFunc`, or
 * discrete sampling at `sampleDiv` otherwise).
 */
function fitProductSpanToEvents(params: {
  segA: SvRat;
  segB: SvRat;
  evalProd: (u: number) => number;
  bpm: number;
  precision: number;
  useSvFunc: boolean;
  maxFuncDiv: number;
  sampleDiv: number;
}): Array<{ pos: SvRat; svExpr: string; endVal: number }> {
  const { segA, segB, evalProd, bpm, precision, useSvFunc, maxFuncDiv, sampleDiv } = params;
  const spanRat = svRatSub(segB, segA);
  const spanNum = svRatToNum(spanRat);
  if (spanNum <= 1e-12) return [];

  if (!useSvFunc) {
    const grid = Math.max(1, Math.min(2048, Math.round(sampleDiv || 64)));
    const stepCount = Math.max(1, Math.min(512, Math.round(spanNum * grid)));
    const out: Array<{ pos: SvRat; svExpr: string; endVal: number }> = [];
    for (let k = 0; k < stepCount; k++) {
      const uMid = (k + 0.5) / stepCount;
      const val = evalProd(uMid);
      const frac = svRat(k, stepCount);
      const off = svRat(spanRat.n * frac.n, spanRat.d * frac.d);
      const pos = svRatAdd(segA, off);
      out.push({ pos, svExpr: formatSvCleanNum(val, precision), endVal: val });
    }
    return out;
  }

  // Adaptive piecewise Alpha transition fit (split recursively at midpoints up to maxFuncDiv)
  const minSubSpan = 1 / Math.max(8, Math.min(2048, Math.round(maxFuncDiv || 256)));
  let vMin = Infinity;
  let vMax = -Infinity;
  for (let i = 0; i <= 16; i++) {
    const v = evalProd(i / 16);
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const tol = Math.max(0.015, (vMax - vMin) * 0.02);

  interface FitSeg {
    a: SvRat;
    b: SvRat;
    uA: number;
    uB: number;
  }
  const out: Array<{ pos: SvRat; svExpr: string; endVal: number }> = [];

  const processSeg = (seg: FitSeg, depth: number): void => {
    const subSpan = svRatSub(seg.b, seg.a);
    const subSpanNum = svRatToNum(subSpan);
    const evalSub = (u: number) => evalProd(seg.uA + u * (seg.uB - seg.uA));
    const s0 = evalSub(0);
    const s1 = evalSub(1);

    // Check constant
    let mean = 0;
    const N = 12;
    const samples: number[] = new Array(N + 1);
    for (let i = 0; i <= N; i++) {
      samples[i] = evalSub(i / N);
      mean += samples[i];
    }
    mean /= N + 1;
    let constErr = 0;
    for (let i = 0; i <= N; i++) constErr = Math.max(constErr, Math.abs(samples[i] - mean));
    if (constErr <= tol * 0.5) {
      out.push({ pos: seg.a, svExpr: formatSvCleanNum(mean, precision), endVal: mean });
      return;
    }

    // Best Alpha transition fit
    const bestEase = pickBestSingleEasing(evalSub);
    let maxErr = 0;
    for (let i = 1; i < N; i++) {
      const pred = s0 + (s1 - s0) * evalAlphaBuiltInEasing(bestEase, i / N);
      maxErr = Math.max(maxErr, Math.abs(samples[i] - pred));
    }

    if (maxErr <= tol || depth >= 4 || subSpanNum * 0.5 < minSubSpan - 1e-9) {
      if (Math.abs(s1 - s0) < 1e-6) {
        out.push({ pos: seg.a, svExpr: formatSvCleanNum(mean, precision), endVal: mean });
      } else {
        const durStr = formatSvDurFromRat(subSpan, bpm);
        out.push({
          pos: seg.a,
          svExpr: formatSvTransitionExpr(s0, s1, durStr, bestEase, precision),
          endVal: s1,
        });
      }
      return;
    }

    // Split at exact rational midpoint
    const halfSpan = svRat(subSpan.n, subSpan.d * 2);
    const midPos = svRatAdd(seg.a, halfSpan);
    const midU = 0.5 * (seg.uA + seg.uB);
    processSeg({ a: seg.a, b: midPos, uA: seg.uA, uB: midU }, depth + 1);
    processSeg({ a: midPos, b: seg.b, uA: midU, uB: seg.uB }, depth + 1);
  };

  processSeg({ a: segA, b: segB, uA: 0, uB: 1 }, 0);
  return out;
}

/**
 * Multiply a split stream's preset SV event list with a source stream's `SourceSvTimeline`
 * (shifted by `bodyShiftRat`) on `[streamOriginPos, streamEndPos]`.
 */
export function composeTimelineWithSourceSv(params: {
  presetEvents: ReadonlyArray<{ pos: SvRat; svExpr: string }>;
  sourceTimeline: SourceSvTimeline;
  sourceTarget: string;
  bodyShiftRat: SvRat;
  streamOriginPos: SvRat;
  streamEndPos: SvRat;
  includeEndBoundary?: boolean;
  bpm: number;
  precision: number;
  useSvFunc: boolean;
  maxFuncDiv: number;
  sampleDiv: number;
  combineMode?: SourceSvCombineMode;
}): Array<{ pos: SvRat; svExpr: string }> {
  const {
    presetEvents,
    sourceTimeline,
    sourceTarget,
    bodyShiftRat,
    streamOriginPos,
    streamEndPos,
    includeEndBoundary = false,
    bpm,
    precision,
    useSvFunc,
    maxFuncDiv,
    sampleDiv,
    combineMode = 'multiply',
  } = params;

  if (!sourceTimeline.hasAnySv) {
    return presetEvents.map((e) => ({ pos: e.pos, svExpr: e.svExpr }));
  }

  const isAdd = combineMode === 'add';
  const combineVal = (p: number, o: number): number => (isAdd ? p + o : p * o);

  const presetPieces = buildPresetPieces(presetEvents, streamOriginPos, streamEndPos, bpm);
  const sourcePieces = buildShiftedSourcePieces(
    sourceTimeline,
    sourceTarget,
    bodyShiftRat,
    streamOriginPos,
    streamEndPos,
    combineMode
  );

  // Collect exact rational breakpoint union
  const bpMap = new Map<string, SvRat>();
  const addBp = (p: SvRat) => {
    if (svRatCmp(p, streamOriginPos) >= 0 && svRatCmp(p, streamEndPos) <= 0) {
      bpMap.set(svRatKey(p), p);
    }
  };
  addBp(streamOriginPos);
  addBp(streamEndPos);
  for (const p of presetPieces) {
    addBp(p.start);
    addBp(p.end);
  }
  for (const p of sourcePieces) {
    addBp(p.start);
    addBp(p.end);
  }
  const bps = Array.from(bpMap.values()).sort(svRatCmp);

  const rawOut: Array<{ pos: SvRat; svExpr: string; isConst: boolean; endVal: number }> = [];

  for (let i = 0; i < bps.length - 1; i++) {
    const a = bps[i];
    const b = bps[i + 1];
    if (svRatCmp(b, a) <= 0) continue;

    const pSeg = findPieceCovering(presetPieces, a);
    const oSeg = findPieceCovering(sourcePieces, a);
    const spanRat = svRatSub(b, a);
    const spanDurStr = formatSvDurFromRat(spanRat, bpm);

    // Case 1: Both constant
    if (pSeg.kind === 'const' && oSeg.kind === 'const') {
      const v = combineVal(pSeg.constVal, oSeg.constVal);
      rawOut.push({ pos: a, svExpr: formatSvCleanNum(v, precision), isConst: true, endVal: v });
      continue;
    }

    // Case 2 (multiply only): One is exact zero constant -> product is exact 0
    if (
      !isAdd &&
      ((pSeg.kind === 'const' && Math.abs(pSeg.constVal) < 1e-9) ||
        (oSeg.kind === 'const' && Math.abs(oSeg.constVal) < 1e-9))
    ) {
      rawOut.push({ pos: a, svExpr: '0', isConst: true, endVal: 0 });
      continue;
    }

    // Case 3: Transition combined with Constant (exact when full transition or linear!)
    if (pSeg.kind === 'transition' && oSeg.kind === 'const') {
      const c = oSeg.constVal;
      const isFull =
        svRatCmp(a, pSeg.transStart) === 0 &&
        svRatCmp(b, svRatAdd(pSeg.transStart, pSeg.transDur)) === 0;
      if (isFull) {
        const s0 = combineVal(pSeg.v0, c);
        const s1 = combineVal(pSeg.v1, c);
        rawOut.push({
          pos: a,
          svExpr: formatSvTransitionExpr(
            s0,
            s1,
            spanDurStr,
            pSeg.easing,
            precision,
            pSeg.power,
            pSeg.hasExplicitPower
          ),
          isConst: false,
          endVal: s1,
        });
        continue;
      }
      if (pSeg.easing === 'linear') {
        const s0 = combineVal(evalTimelinePiece(pSeg, a), c);
        const s1 = combineVal(evalTimelinePiece(pSeg, b), c);
        rawOut.push({
          pos: a,
          svExpr: formatSvTransitionExpr(s0, s1, spanDurStr, 'linear', precision),
          isConst: false,
          endVal: s1,
        });
        continue;
      }
    }

    if (oSeg.kind === 'transition' && pSeg.kind === 'const') {
      const c = pSeg.constVal;
      const isFull =
        svRatCmp(a, oSeg.transStart) === 0 &&
        svRatCmp(b, svRatAdd(oSeg.transStart, oSeg.transDur)) === 0;
      if (isFull) {
        const s0 = combineVal(c, oSeg.v0);
        const s1 = combineVal(c, oSeg.v1);
        rawOut.push({
          pos: a,
          svExpr: formatSvTransitionExpr(
            s0,
            s1,
            spanDurStr,
            oSeg.easing,
            precision,
            oSeg.power,
            oSeg.hasExplicitPower
          ),
          isConst: false,
          endVal: s1,
        });
        continue;
      }
      if (oSeg.easing === 'linear') {
        const s0 = combineVal(c, evalTimelinePiece(oSeg, a));
        const s1 = combineVal(c, evalTimelinePiece(oSeg, b));
        rawOut.push({
          pos: a,
          svExpr: formatSvTransitionExpr(s0, s1, spanDurStr, 'linear', precision),
          isConst: false,
          endVal: s1,
        });
        continue;
      }
    }

    // Case 3b (add only): Linear + Linear OR identical aligned Transition + Transition is EXACT!
    if (isAdd && pSeg.kind === 'transition' && oSeg.kind === 'transition') {
      if (pSeg.easing === 'linear' && oSeg.easing === 'linear') {
        const s0 = evalTimelinePiece(pSeg, a) + evalTimelinePiece(oSeg, a);
        const s1 = evalTimelinePiece(pSeg, b) + evalTimelinePiece(oSeg, b);
        if (Math.abs(s1 - s0) < 1e-7) {
          rawOut.push({ pos: a, svExpr: formatSvCleanNum(s0, precision), isConst: true, endVal: s0 });
        } else {
          rawOut.push({
            pos: a,
            svExpr: formatSvTransitionExpr(s0, s1, spanDurStr, 'linear', precision),
            isConst: false,
            endVal: s1,
          });
        }
        continue;
      }
      if (
        pSeg.easing === oSeg.easing &&
        Math.abs(pSeg.power - oSeg.power) < 1e-6 &&
        svRatCmp(pSeg.transStart, a) === 0 &&
        svRatCmp(oSeg.transStart, a) === 0 &&
        svRatCmp(svRatAdd(pSeg.transStart, pSeg.transDur), b) === 0 &&
        svRatCmp(svRatAdd(oSeg.transStart, oSeg.transDur), b) === 0
      ) {
        const s0 = pSeg.v0 + oSeg.v0;
        const s1 = pSeg.v1 + oSeg.v1;
        if (Math.abs(s1 - s0) < 1e-7) {
          rawOut.push({ pos: a, svExpr: formatSvCleanNum(s0, precision), isConst: true, endVal: s0 });
        } else {
          rawOut.push({
            pos: a,
            svExpr: formatSvTransitionExpr(
              s0,
              s1,
              spanDurStr,
              pSeg.easing,
              precision,
              pSeg.power,
              pSeg.hasExplicitPower || oSeg.hasExplicitPower
            ),
            isConst: false,
            endVal: s1,
          });
        }
        continue;
      }
    }

    // Case 4: Partial nonlinear slice or Transition ×/+ Transition -> fit combined curve
    const aNum = svRatToNum(a);
    const spanNum = svRatToNum(spanRat);
    const evalPieceAtNum = (seg: TimelinePiece, tNum: number): number => {
      if (seg.kind === 'const') return seg.constVal;
      const dNum = svRatToNum(seg.transDur);
      if (dNum <= 1e-12) return seg.v1;
      const u = Math.max(0, Math.min(1, (tNum - svRatToNum(seg.transStart)) / dNum));
      return seg.v0 + (seg.v1 - seg.v0) * evalAlphaBuiltInEasing(seg.easing, u, seg.power);
    };
    const fitted = fitProductSpanToEvents({
      segA: a,
      segB: b,
      evalProd: (u) => {
        const tNum = aNum + u * spanNum;
        return combineVal(evalPieceAtNum(pSeg, tNum), evalPieceAtNum(oSeg, tNum));
      },
      bpm,
      precision,
      useSvFunc,
      maxFuncDiv,
      sampleDiv,
    });
    for (const f of fitted) {
      rawOut.push({
        pos: f.pos,
        svExpr: f.svExpr,
        isConst: !f.svExpr.startsWith('('),
        endVal: f.endVal,
      });
    }
  }

  // Optional boundary event at streamEndPos (only when requested, e.g. Hold/Slide post-hit restore)
  if (includeEndBoundary) {
    const endPreset = presetEvents.filter((e) => svRatCmp(e.pos, streamEndPos) === 0);
    if (endPreset.length > 0) {
      const pVal = parseSvValueExpr(endPreset[endPreset.length - 1].svExpr, bpm);
      const srcOffset = svRatSub(streamEndPos, bodyShiftRat);
      const oAtEnd =
        srcOffset.n < 0
          ? isAdd
            ? 0
            : 1
          : evaluateSourceSvScalar(
              sourceTimeline,
              sourceTarget,
              (240 / Math.max(1, bpm)) * svRatToNum(srcOffset)
            );
      if (pVal && pVal.kind === 'const') {
        const v = combineVal(pVal.value, oAtEnd);
        rawOut.push({
          pos: streamEndPos,
          svExpr: formatSvCleanNum(v, precision),
          isConst: true,
          endVal: v,
        });
      }
    }
  }

  // Deduplicate redundant consecutive constant SVs (including when a transition already ended at that value)
  const finalOut: Array<{ pos: SvRat; svExpr: string }> = [];
  let activeEndStr: string | null = null;
  let lastWasConst = true;
  for (const item of rawOut) {
    if (item.isConst) {
      if (activeEndStr !== null && item.svExpr === activeEndStr && lastWasConst) {
        continue;
      }
      if (activeEndStr !== null && item.svExpr === activeEndStr && !lastWasConst) {
        // Previous transition ALREADY ended at this exact constant SV -> no redundant constant tag needed!
        lastWasConst = true;
        continue;
      }
      activeEndStr = item.svExpr;
      lastWasConst = true;
      finalOut.push({ pos: item.pos, svExpr: item.svExpr });
    } else {
      activeEndStr = formatSvCleanNum(item.endVal, precision);
      lastWasConst = false;
      finalOut.push({ pos: item.pos, svExpr: item.svExpr });
    }
  }

  // If the stream only needs default SV=1 from start and never changes, keep minimal output
  return finalOut;
}

/**
 * Determine MajdataViewAlpha SV target priority keys (`mine > break > each > type`)
 * for a single Simai note token (used by Arg & Spacing to resolve per-note source SV overrides).
 */
export function resolveNoteSvTargetPriority(
  rawTok: string,
  slotHasMultipleNotes: boolean
): string[] {
  const clean = rawTok.replace(/~\[[^\]]*\]/g, '').trim();
  const keys: string[] = [];
  if (!clean) return keys;
  const isTouch = /^(?:[ABDE][1-8]|C[12]?)/.test(clean);
  const isNoise = /^X(?:[ABDE][1-8]|C[12]?)/.test(clean);
  const hasHold = !isNoise && /[hH]/.test(clean) && !/(?:pp|qq|[-^v<>pqszVw])/.test(clean);
  const isSlide = /^[1-8][^\[]*(?:pp|qq|[-^v<>pqszVw])/.test(clean);
  const isMine = !isNoise && /m(?![a-z])/.test(clean.replace(/\[[^\]]*\]/g, ''));
  const isBreak = !isNoise && /b(?![a-z])/.test(clean.replace(/\[[^\]]*\]/g, ''));
  const isStarHead = !isNoise && !isSlide && /^[1-8][bxhf$!?@md]*\$/.test(clean);

  if (isMine) keys.push('mine');
  if (isBreak) keys.push('break');
  if (slotHasMultipleNotes) keys.push('each');

  if (isNoise) keys.push('blockarea');
  else if (isTouch) keys.push(hasHold ? 'touchhold' : 'touch');
  else if (isSlide) {
    keys.push('slide');
    keys.push('star');
  } else if (isStarHead) keys.push('star');
  else if (hasHold) keys.push('hold');
  else keys.push('tap');

  return keys;
}

/**
 * Pick the highest-priority target key from `noteKeys` that is explicitly overridden in `timeline`
 * (or `''` if the note uses global SV).
 */
export function pickEffectiveSourceSvTarget(
  timeline: SourceSvTimeline,
  noteKeys: ReadonlyArray<string>
): string {
  if (!timeline.hasAnySv || timeline.explicitTargets.length === 0) return '';
  for (const k of noteKeys) {
    if (timeline.explicitTargets.includes(k)) return k;
  }
  return '';
}

/**
 * Shared stream-level SV emitter for Arg & Spacing split streams:
 * - Fast-path (`!sourceTimeline.hasAnySv`): emits `presetEvents` directly via `emitSvTagForGroup` (0% change).
 * - Superposition path: multiplies `presetEvents` by `sourceTimeline` (per distinct effective note target
 *   present in the split stream, combining simultaneous typed overrides into a single `<SV*...>` tag).
 */
export function emitComposedStreamSvTags(params: {
  presetEvents: ReadonlyArray<{ pos: SvRat; svExpr: string }>;
  sourceTimeline: SourceSvTimeline;
  groupNotes: ReadonlyArray<{ rawTok: string; slotHasMultipleNotes: boolean }>;
  groupHasSlide?: boolean;
  emitSvTagForGroup: (valExpr: string) => string;
  bodyShiftRat: SvRat;
  streamOriginPos: SvRat;
  streamEndPos: SvRat;
  includeEndBoundary: boolean;
  bpm: number;
  precision: number;
  useSvFunc: boolean;
  maxFuncDiv: number;
  sampleDiv: number;
  combineMode?: SourceSvCombineMode;
  pushTagAt: (pos: SvRat, tag: string) => void;
}): void {
  const {
    presetEvents,
    sourceTimeline,
    groupNotes,
    groupHasSlide = false,
    emitSvTagForGroup,
    bodyShiftRat,
    streamOriginPos,
    streamEndPos,
    includeEndBoundary,
    bpm,
    precision,
    useSvFunc,
    maxFuncDiv,
    sampleDiv,
    combineMode = 'multiply',
    pushTagAt,
  } = params;

  if (!sourceTimeline.hasAnySv) {
    for (const ev of presetEvents) {
      pushTagAt(ev.pos, emitSvTagForGroup(ev.svExpr));
    }
    return;
  }

  // Deduplicate simultaneous preset events (last wins) before composition
  const sortedPreset = [...presetEvents].sort((a, b) => svRatCmp(a.pos, b.pos));
  const cleanPreset: Array<{ pos: SvRat; svExpr: string }> = [];
  for (const ev of sortedPreset) {
    if (cleanPreset.length > 0 && svRatCmp(cleanPreset[cleanPreset.length - 1].pos, ev.pos) === 0) {
      cleanPreset[cleanPreset.length - 1] = ev;
    } else {
      cleanPreset.push(ev);
    }
  }

  // Identify distinct effective source SV channels used by migrated notes in this stream
  const usedTargets = new Set<string>();
  for (const nt of groupNotes) {
    const prio = resolveNoteSvTargetPriority(nt.rawTok, nt.slotHasMultipleNotes);
    usedTargets.add(pickEffectiveSourceSvTarget(sourceTimeline, prio));
  }
  if (usedTargets.size === 0) usedTargets.add('');

  if (usedTargets.size === 1) {
    const srcTg = Array.from(usedTargets)[0];
    const composed = composeTimelineWithSourceSv({
      presetEvents: cleanPreset,
      sourceTimeline,
      sourceTarget: srcTg,
      bodyShiftRat,
      streamOriginPos,
      streamEndPos,
      includeEndBoundary,
      bpm,
      precision,
      useSvFunc,
      maxFuncDiv,
      sampleDiv,
      combineMode,
    });
    for (const ev of composed) {
      pushTagAt(ev.pos, emitSvTagForGroup(ev.svExpr));
    }
    return;
  }

  // Multi-target stream (e.g. Each chord with both tap & hold where source chart has distinct tap/hold SVs)
  const typedByPos = new Map<string, { pos: SvRat; entries: string[] }>();
  const addTyped = (pos: SvRat, entryStr: string) => {
    const k = svRatKey(pos);
    let entry = typedByPos.get(k);
    if (!entry) {
      entry = { pos, entries: [] };
      typedByPos.set(k, entry);
    }
    entry.entries.push(entryStr);
  };

  if (usedTargets.has('')) {
    const composedGlobal = composeTimelineWithSourceSv({
      presetEvents: cleanPreset,
      sourceTimeline,
      sourceTarget: '',
      bodyShiftRat,
      streamOriginPos,
      streamEndPos,
      includeEndBoundary,
      bpm,
      precision,
      useSvFunc,
      maxFuncDiv,
      sampleDiv,
      combineMode,
    });
    for (const ev of composedGlobal) {
      pushTagAt(ev.pos, `<SV*${ev.svExpr}>`);
      if (groupHasSlide && !usedTargets.has('slide')) {
        addTyped(ev.pos, `slide=${ev.svExpr}`);
      }
    }
  }

  for (const tg of Array.from(usedTargets).sort()) {
    if (!tg) continue;
    const composedTyped = composeTimelineWithSourceSv({
      presetEvents: cleanPreset,
      sourceTimeline,
      sourceTarget: tg,
      bodyShiftRat,
      streamOriginPos,
      streamEndPos,
      includeEndBoundary,
      bpm,
      precision,
      useSvFunc,
      maxFuncDiv,
      sampleDiv,
      combineMode,
    });
    for (const ev of composedTyped) {
      addTyped(ev.pos, `${tg}=${ev.svExpr}`);
    }
  }

  const sortedTyped = Array.from(typedByPos.values()).sort((a, b) => svRatCmp(a.pos, b.pos));
  for (const item of sortedTyped) {
    pushTagAt(item.pos, `<SV*${item.entries.join(',')}>`);
  }
}
