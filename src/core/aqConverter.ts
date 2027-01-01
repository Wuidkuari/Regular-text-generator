/**
 * One-Click Astral Quantization (AQ) Stop-Motion SV Converter ("一键转换成aq变速").
 *
 * Transforms any Simai chart segment so that all pending notes remain completely
 * frozen on screen (`<SV*0>`), and right before each hit moment an ultra-brief
 * high-SV pulse teleports the nearest note onto the judgement line (`DESTROY = 4.8`)
 * while advancing every subsequent note by a user-controlled radial spacing `Δr`.
 *
 * Exact binary subdivision identity (zero rhythm drift):
 *   1/D = 1/(2D) + 1/(4D) + ... + 1/(2^k·D) + 1/(2^k·D)
 *   δt  = 240 / (BPM · 2^k · D)
 *   SV  = Δr / (v_eff · δt)
 */

import {
  analyzeAlphaOutput,
  findKnownAlphaTagEnd,
  formatNoteStreamBlock,
} from './alphaSyntax';
import { GenerationResult, formatNumericValue } from './generator';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  toViewNoteSpeed,
} from './noteMonitorSim';
import { QuickNoteTarget } from './quickGen';
import {
  AqPresetSubslotSv,
  SourceSvCombineMode,
  SourceSvEvent,
  SourceSvTimeline,
  buildSourceSvTimeline,
  computeAqFuncPairPeak,
  computeAqSingleFuncDelta,
  evaluateSourceSvScalar,
  formatSvTransitionExpr,
  hasActiveTypedSourceSvAt,
  multiplyAqSubslotSv,
  parseSvCommandTag,
  snapshotSourceSvAtTime,
} from './svSuperposition';

export type AqSpacingMode = 'uniform' | 'proportional';
export type AqNearestDistMode = 'unchanged' | 'zero' | 'custom';

export interface AqConvertConfig {
  /** Source Simai chart segment to convert */
  sourceChart: string;
  /** Fallback BPM when the chart segment has no leading `(bpm)` */
  fallbackBpm: number;
  /** Fallback subdivision when the chart segment has no leading `{div}` */
  fallbackDiv: number;
  /** Upper bound for binary-subdivision teleport pulse (higher = crisper teleport) */
  maxDiv: number;
  /** Desired radial spacing Δr between adjacent notes on screen (in MajdataView radius units) */
  noteSpacing: number;
  /** 'uniform' = constant Δr per hit; 'proportional' = Δr per beat scaled by musical gap */
  spacingMode: AqSpacingMode;
  /** Nearest pending note distance to JLINE: 'unchanged' (k=1) | 'zero' (k=0) | 'custom' (k=nearestDistRatio) */
  nearestDistMode: AqNearestDistMode;
  /** Distance ratio k relative to default spacing when nearestDistMode === 'custom' (allows negative overshoot) */
  nearestDistRatio: number;
  /** Also apply AQ SV transition at Hold / TouchHold tail judgement moments (default ON) */
  applySvAtHoldTail: boolean;
  /** Optional Hold beat-advance subdivision N (beats per measure, 0 = disabled; independent of applySvAtHoldTail) */
  holdAdvanceBeatsPerMeasure: number;
  /** Also apply AQ SV transition at Slide (star) launch / startup beat moments */
  applySvAtSlideStart: boolean;
  /** Optional Slide beat-advance subdivision N (beats per measure, 0 = disabled) */
  slideAdvanceBeatsPerMeasure: number;
  /** Insert Slide `<SV*slide=...>` advance pulses whenever another note is hit during an active Slide */
  slideAdvanceOnOtherNotes: boolean;
  /** When Slide advance is enabled, emit constant SV pulses `{maxDiv}<SV*slide=1>,<SV*slide=0>` instead of `<SV*slide=(1,0,...,linear)>` */
  slideAdvanceNoFunc: boolean;
  /** When Slide advance is enabled, add an extra slide pulse at `maxDiv/2` before Slide end so star does not linger at endpoint (default ON) */
  slideNoStayAtEnd: boolean;
  /** Decimal digits for generated SV values */
  precision: number;
  /** Global additive base SV offset (default 0; e.g. 0.5 makes pause SV=0.5 and adds +0.5 to pulses) */
  globalBaseSv: number;
  /** Use Alpha built-in SV transition functions across highest-div pulse slots instead of constant pulses */
  useSvFuncTransition: boolean;
  /** Enable rising half (`B -> V_end`) when useSvFuncTransition is true (default true) */
  svFuncEnableRise: boolean;
  /** Enable falling half (`V_start -> B`) when useSvFuncTransition is true (default true) */
  svFuncEnableFall: boolean;
  /** Alpha built-in easing function for rising half (`B -> B + V_peak`) */
  svFuncRiseEase: string;
  /** Alpha built-in easing function for falling half (`B + V_peak -> B`) */
  svFuncFallEase: string;
  /** How to combine source chart `<SV*...>` tags when present: 'multiply' (default) | 'add' */
  sourceSvCombineMode: SourceSvCombineMode;
  /** Empty = global <SV*...>; non-empty = combined multi-target <SV*tap=...,hold=...> */
  targets: QuickNoteTarget[];
  /** Group N notes (or N slots when noteGroupIncludeEmptySlots is true) and apply AQ SV on each group's first note (default 1) */
  noteGroupSize: number;
  /** When noteGroupSize > 1, count empty slots in each group (pure slot grouping) */
  noteGroupIncludeEmptySlots: boolean;
  /** Fixed-interval AQ mode: disables all "更多设置" options and triggers AQ pulses at a fixed duration interval */
  fixedIntervalEnabled: boolean;
  /** Fixed interval duration expression (e.g. '8:1', '4:1', or seconds like '0.5') */
  fixedIntervalExpr: string;
  /** In fixed-interval mode, also apply synchronized stop-motion SV pulses to active Slides (skipping pulses/functions that overflow slide duration) */
  fixedIntervalApplyToSlide: boolean;
  /** Replace the final <SV*...> tag with <SV*1> to restore normal scroll speed */
  restoreSvAtEnd: boolean;
  /** Start a new line for each original note-bearing slot */
  wrapPerNote: boolean;
  /** Max characters per line (0 = disabled); can be combined with wrapPerNote */
  wrapMaxCharsPerLine: number;
  /** Preserve complete comma-terminated items when wrapping by max chars */
  wrapPreserveItems: boolean;
}

export const DEFAULT_AQ_SOURCE_CHART = '(120)\n{8}1,2,3,4,5,6,7,8,';
export const AQ_TRACK_VISIBLE_SPAN = DEFAULT_DESTROY_RADIUS - DEFAULT_SPAWN_RADIUS; // 3.575

export function createDefaultAqConvertConfig(): AqConvertConfig {
  return {
    sourceChart: DEFAULT_AQ_SOURCE_CHART,
    fallbackBpm: 120,
    fallbackDiv: 8,
    maxDiv: 512,
    noteSpacing: 1,
    spacingMode: 'uniform',
    nearestDistMode: 'unchanged',
    nearestDistRatio: 1,
    applySvAtHoldTail: true,
    holdAdvanceBeatsPerMeasure: 0,
    applySvAtSlideStart: false,
    slideAdvanceBeatsPerMeasure: 0,
    slideAdvanceOnOtherNotes: false,
    slideAdvanceNoFunc: false,
    slideNoStayAtEnd: true,
    precision: 2,
    globalBaseSv: 0,
    useSvFuncTransition: false,
    svFuncEnableRise: true,
    svFuncEnableFall: true,
    svFuncRiseEase: 'linear',
    svFuncFallEase: 'linear',
    sourceSvCombineMode: 'multiply',
    targets: [],
    noteGroupSize: 1,
    noteGroupIncludeEmptySlots: false,
    fixedIntervalEnabled: false,
    fixedIntervalExpr: '8:1',
    fixedIntervalApplyToSlide: false,
    restoreSvAtEnd: false,
    wrapPerNote: false,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
  };
}

export function cloneAqConvertConfig(cfg: AqConvertConfig): AqConvertConfig {
  return {
    ...createDefaultAqConvertConfig(),
    ...cfg,
    targets: [...(cfg.targets ?? [])],
  };
}

export function areAqConvertConfigsEqual(
  a: AqConvertConfig,
  b: AqConvertConfig,
  hsA = 7.5,
  hsB = 7.5
): boolean {
  if (Math.abs(hsA - hsB) > 1e-6) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

interface SlideSpanSec {
  waitSec: number;
  shootSec: number;
}

interface ParsedAqSlot {
  bpm: number;
  div: number;
  fixedSlotSec: number | null;
  slotDurationSec: number;
  startTime: number;
  endTime: number;
  bpmPrefix: string[];
  bodyContent: string;
  hasNote: boolean;
  /** Positive Hold / TouchHold durations (in seconds) starting at this slot */
  holdDurationsSec: number[];
  /** Slide (star) branch launch wait + travel durations (in seconds) starting at this slot */
  slideSpansSec: SlideSpanSec[];
  hadNewlineBefore: boolean;
}

interface AqWorkSlot {
  bpm: number;
  /** Exact rational whole-note duration `wholeNum / wholeDen` (null when fixedSlotSec or non-integer div) */
  wholeNum: number | null;
  wholeDen: number | null;
  /** Fallback non-integer div when wholeNum/wholeDen are null and fixedSlotSec is null */
  rawDiv: number;
  fixedSlotSec: number | null;
  slotDurationSec: number;
  startTime: number;
  endTime: number;
  bpmPrefix: string[];
  bodyContent: string;
  hasNote: boolean;
  /** True for real note slots AND virtual Hold-tail / Hold-beat / Slide-start global SV transition points */
  hasSvEvent: boolean;
  /** True when a Slide per-measure advance or pre-end `<SV*slide=...>` pulse triggers at the start of this slot */
  hasSlidePulse: boolean;
  hadNewlineBefore: boolean;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function lcmInt(a: number, b: number): number {
  const x = Math.abs(Math.round(a));
  const y = Math.abs(Math.round(b));
  if (x === 0 || y === 0) return 0;
  return (x / gcdInt(x, y)) * y;
}

/**
 * Recognize a positive float `val` as an exact rational `p / q` with `1 <= q <= maxDen`
 * within `tol`, using best rational approximation (continued fraction / Stern-Brocot).
 */
function findExactRational(val: number, maxDen: number, tol = 1e-6): [number, number] | null {
  if (!Number.isFinite(val) || val <= 0 || maxDen < 1) return null;
  let bestP = 0;
  let bestQ = 1;
  let bestErr = Infinity;
  // Fast scan via continued fraction convergents & semi-convergents
  let h0 = 0;
  let k0 = 1;
  let h1 = 1;
  let k1 = 0;
  let x = val;
  for (let iter = 0; iter < 24; iter++) {
    const a = Math.floor(x);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (k2 > maxDen) {
      const m = Math.floor((maxDen - k0) / k1);
      if (m > 0) {
        const hs = m * h1 + h0;
        const ks = m * k1 + k0;
        const err = Math.abs(val - hs / ks);
        if (err < bestErr) {
          bestErr = err;
          bestP = hs;
          bestQ = ks;
        }
      }
      break;
    }
    const err = Math.abs(val - h2 / k2);
    if (err < bestErr) {
      bestErr = err;
      bestP = h2;
      bestQ = k2;
    }
    if (err <= tol) break;
    const frac = x - a;
    if (frac < 1e-12) break;
    x = 1 / frac;
    h0 = h1;
    k0 = k1;
    h1 = h2;
    k1 = k2;
  }
  if (bestErr <= tol && bestP > 0 && bestQ >= 1 && bestQ <= maxDen) {
    const g = gcdInt(bestP, bestQ);
    return [bestP / g, bestQ / g];
  }
  return null;
}

function parseSimaiHoldDurationSec(raw: string, bpm: number): number {
  const s = raw.trim();
  if (!s) return 0;
  // Ignore slide `##` wait-time durations (Hold brackets don't use `##`)
  if (s.includes('##')) return 0;
  if (s.startsWith('#')) {
    const sec = Number(s.slice(1).trim());
    return Number.isFinite(sec) && sec > 0 ? sec : 0;
  }
  const hashIdx = s.indexOf('#');
  if (hashIdx !== -1) {
    const customBpm = Number(s.slice(0, hashIdx).trim());
    const rest = s.slice(hashIdx + 1).trim();
    if (!Number.isFinite(customBpm) || customBpm <= 0) return 0;
    const colon = rest.indexOf(':');
    if (colon !== -1) {
      const den = Number(rest.slice(0, colon).trim());
      const num = Number(rest.slice(colon + 1).trim());
      if (Number.isFinite(den) && Number.isFinite(num) && den > 0 && num > 0) {
        return (240 / customBpm) * (num / den);
      }
    } else {
      const sec = Number(rest);
      return Number.isFinite(sec) && sec > 0 ? sec : 0;
    }
    return 0;
  }
  const colon = s.indexOf(':');
  if (colon !== -1) {
    const den = Number(s.slice(0, colon).trim());
    const num = Number(s.slice(colon + 1).trim());
    if (Number.isFinite(den) && Number.isFinite(num) && den > 0 && num > 0) {
      return (240 / bpm) * (num / den);
    }
  }
  return 0;
}

/** Extract all positive Hold / TouchHold durations (in seconds) from a slot body without Alpha tags */
function extractHoldDurationsSec(bodyWithoutTags: string, bpm: number): number[] {
  const cleaned = bodyWithoutTags
    .replace(/~\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned || cleaned === 'E' || !cleaned.includes('h')) return [];

  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    else if ((ch === '/' || ch === '`') && depth === 0) {
      parts.push(cleaned.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(cleaned.slice(start));

  const durations: number[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p || !p.includes('h') || p.startsWith('X')) continue;
    // Match Button Hold `^[1-8][mods]\[dur\][mods]` (with 'h' before or after [dur]) or TouchHold
    const btnMatch = p.match(/^[1-8]([bxhf$!?@md]*)\[([^\]]+)\]([bxhf$!?@md]*)/);
    if (btnMatch && (btnMatch[1] + btnMatch[3]).includes('h')) {
      const d = parseSimaiHoldDurationSec(btnMatch[2], bpm);
      if (d > 1e-6) durations.push(d);
      continue;
    }
    const touchMatch = p.match(/^(?:[ABDE][1-8]|C[12]?)([fhm]*)\[([^\]]+)\]([fhm]*)/);
    if (touchMatch && (touchMatch[1] + touchMatch[3]).includes('h')) {
      const d = parseSimaiHoldDurationSec(touchMatch[2], bpm);
      if (d > 1e-6) durations.push(d);
    }
  }
  return durations;
}

/**
 * Parse the launch wait delay (启动拍等待时长, in seconds) from a Simai Slide `[...]` bracket:
 * - `[waitSec##...]` (e.g. `[1##8:1]`, `[0.3333##1.549]`): explicit wait seconds (or beat fraction before `##`)
 * - `[#sec]`: default 1 beat at current BPM (`60 / bpm`)
 * - `[customBpm#den:num]` / `[customBpm#sec]`: 1 beat at `customBpm` (`60 / customBpm`)
 * - `[den:num]`: default 1 beat at current BPM (`60 / bpm`)
 */
function parseSimaiSlideWaitSec(raw: string, bpm: number): number {
  const s = raw.trim();
  if (!s) return 0;

  const dblHash = s.indexOf('##');
  if (dblHash !== -1) {
    const waitPart = s.slice(0, dblHash).trim();
    if (!waitPart) return 0;
    if (waitPart.includes(':')) {
      return parseSimaiHoldDurationSec(waitPart, bpm);
    }
    const sec = Number(waitPart);
    return Number.isFinite(sec) && sec > 0 ? sec : 0;
  }

  if (s.startsWith('#')) {
    const sec = Number(s.slice(1).trim());
    return Number.isFinite(sec) && sec > 0 ? 60 / bpm : 0;
  }

  const singleHash = s.indexOf('#');
  if (singleHash !== -1) {
    const customBpm = Number(s.slice(0, singleHash).trim());
    return Number.isFinite(customBpm) && customBpm > 0 ? 60 / customBpm : 0;
  }

  if (s.includes(':')) {
    const [denStr, numStr] = s.split(':');
    const den = Number(denStr?.trim());
    const num = Number(numStr?.trim());
    if (Number.isFinite(den) && Number.isFinite(num) && den > 0 && num >= 0) {
      return 60 / bpm;
    }
  }
  return 0;
}

/**
 * Parse the travel duration (星星运行总时长, in seconds) from a single Simai Slide `[...]` bracket:
 * - `[wait##travel]` -> travel can be `bpm#den:num`, `bpm#sec`, `den:num`, or `sec`
 * - `[#sec]` -> `sec`
 * - `[customBpm#den:num]` / `[customBpm#sec]`
 * - `[den:num]` -> `(240 / bpm) * (num / den)`
 */
function parseSimaiSlideTravelSec(raw: string, bpm: number): number {
  const s = raw.trim();
  if (!s) return 0;
  const dblHash = s.indexOf('##');
  if (dblHash !== -1) {
    const rest = s.slice(dblHash + 2).trim();
    if (!rest) return 0;
    if (rest.includes('#') || rest.includes(':')) {
      return parseSimaiHoldDurationSec(rest, bpm);
    }
    const sec = Number(rest);
    return Number.isFinite(sec) && sec > 0 ? sec : 0;
  }
  return parseSimaiHoldDurationSec(s, bpm);
}

/**
 * Extract all Slide launch wait + travel duration spans (in seconds) from a slot body without Alpha tags.
 * Supports multi-branch `*`-split slides (each branch evaluated independently), Each `/`-split notes,
 * chained segments (summing travel durations across all brackets in a branch), and modifiers.
 */
function extractSlideSpansSec(bodyWithoutTags: string, bpm: number): SlideSpanSec[] {
  const cleaned = bodyWithoutTags
    .replace(/~\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned || cleaned === 'E' || !cleaned.includes('[')) return [];

  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    else if ((ch === '/' || ch === '`') && depth === 0) {
      parts.push(cleaned.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(cleaned.slice(start));

  const spans: SlideSpanSec[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p || !/^[1-8]/.test(p) || !p.includes('[')) continue;

    // Strip leading button digit + head modifiers
    const headM = p.match(/^[1-8]([bxhf$!?@md]*)/);
    if (!headM) continue;
    let rest = p.slice(headM[0].length);
    // If the head itself is a Hold with `[dur]` (and optional trailing modifiers like `1h[4:1]b`) followed by a slide, skip it
    if (rest.startsWith('[')) {
      const closeH = rest.indexOf(']');
      if (closeH !== -1) {
        rest = rest.slice(closeH + 1).replace(/^[bxhf$!?@md]+/, '');
      }
    }
    if (!rest || !/^(?:pp|qq|[-^v<>pqszVw])/.test(rest)) continue;

    // Split `*`-separated branches outside `[...]`
    const branches: string[] = [];
    let bDepth = 0;
    let bStart = 0;
    for (let k = 0; k < rest.length; k++) {
      const c = rest[k];
      if (c === '[') bDepth++;
      else if (c === ']' && bDepth > 0) bDepth--;
      else if (c === '*' && bDepth === 0) {
        branches.push(rest.slice(bStart, k));
        bStart = k + 1;
      }
    }
    branches.push(rest.slice(bStart));

    for (const br of branches) {
      if (!br || !/^(?:pp|qq|[-^v<>pqszVw])/.test(br)) continue;
      let pos = 0;
      let firstBracket = true;
      let waitSec = 0;
      let shootSec = 0;
      while (pos < br.length) {
        const openIdx = br.indexOf('[', pos);
        if (openIdx === -1) break;
        const closeIdx = br.indexOf(']', openIdx + 1);
        if (closeIdx === -1) break;
        const inside = br.slice(openIdx + 1, closeIdx);
        if (firstBracket) {
          waitSec = parseSimaiSlideWaitSec(inside, bpm);
          firstBracket = false;
        }
        shootSec += parseSimaiSlideTravelSec(inside, bpm);
        pos = closeIdx + 1;
      }
      if (!firstBracket && (waitSec > 1e-6 || shootSec > 1e-6)) {
        spans.push({ waitSec, shootSec });
      }
    }
  }
  return spans;
}

function formatCleanNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Math.round(v * 10000) / 10000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function slotBodyHasPlayableNote(bodyWithoutTags: string): boolean {
  const cleaned = bodyWithoutTags
    .replace(/~\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned || cleaned === 'E') return false;
  // Split by Each separator `/` or `` ` `` outside brackets
  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    else if ((ch === '/' || ch === '`') && depth === 0) {
      parts.push(cleaned.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(cleaned.slice(start));

  for (const raw of parts) {
    const p = raw.trim();
    if (!p || p === 'E') continue;
    if (/^[1-8]/.test(p)) return true;
    if (/^X(?:[ABDE][1-8]|C[12]?)/.test(p)) return true;
    if (/^(?:[ABDE][1-8]|C[12]?)/.test(p)) return true;
  }
  return false;
}

function filterSourceSvTagForUntargeted(rawTag: string, aqTargets: ReadonlyArray<string>): string {
  if (aqTargets.length === 0) return '';
  const targetSet = new Set(aqTargets.map((t) => t.toLowerCase()));
  const inner = rawTag.slice(1, -1);
  const starIdx = inner.indexOf('*');
  if (starIdx <= 0) return '';
  const body = inner.slice(starIdx + 1).trim();
  if (!body) return '';
  // Split top-level comma entries outside (...)
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (c === '(') depth++;
    else if (c === ')' && depth > 0) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(body.slice(start, k).trim());
      start = k + 1;
    }
  }
  parts.push(body.slice(start).trim());

  const kept: string[] = [];
  for (const p of parts) {
    if (!p) continue;
    const eq = p.indexOf('=');
    if (eq > 0 && !p.startsWith('(')) {
      const tg = p.slice(0, eq).trim().toLowerCase();
      if (!targetSet.has(tg)) kept.push(p);
    } else {
      // Global SV entry stays intact for non-AQ note types; AQ-targeted types override it
      kept.push(p);
    }
  }
  return kept.length > 0 ? `<SV*${kept.join(',')}>` : '';
}

function parseSourceSlotsForAq(
  source: string,
  fallbackBpm: number,
  fallbackDiv: number,
  aqTargets: QuickNoteTarget[],
  initialSvEvents: ReadonlyArray<SourceSvEvent> = []
): {
  slots: ParsedAqSlot[];
  firstExplicitBpm: number | null;
  firstExplicitDiv: number | null;
  sourceSvTimeline: SourceSvTimeline;
} {
  const slots: ParsedAqSlot[] = [];
  const sourceSvEvents: SourceSvEvent[] = initialSvEvents.map((e, idx) => ({
    ...e,
    timeSec: 0,
    seq: idx,
  }));
  let svSeq = sourceSvEvents.length;
  let bpm = Math.max(1, fallbackBpm || 120);
  let div = Math.max(1, Math.round(fallbackDiv || 8));
  let fixedSlotSec: number | null = null;
  let firstExplicitBpm: number | null = null;
  let firstExplicitDiv: number | null = null;
  let currentTime = 0;

  let bpmPrefix: string[] = [];
  let bodyContent = '';
  let bodyWithoutTags = '';
  let sawNewline = false;

  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];

    // Comments `|* ... *|` and `|| ...`
    if (ch === '|' && source[i + 1] === '*') {
      const close = source.indexOf('*|', i + 2);
      i = close < 0 ? len : close + 2;
      continue;
    }
    if (ch === '|' && source[i + 1] === '|') {
      const nl = source.indexOf('\n', i + 2);
      i = nl < 0 ? len : nl + 1;
      sawNewline = true;
      continue;
    }

    // BPM `(150)`
    if (ch === '(') {
      const close = source.indexOf(')', i + 1);
      if (close !== -1) {
        const inner = source.slice(i + 1, close).trim();
        const v = Number(inner);
        if (Number.isFinite(v) && v > 0) {
          bpm = v;
          if (firstExplicitBpm === null) firstExplicitBpm = v;
          bpmPrefix.push(`(${formatCleanNum(v)})`);
        }
        i = close + 1;
        continue;
      }
    }

    // Subdivision `{8}` or `{#0.25}`
    if (ch === '{') {
      const close = source.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = source.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) {
            fixedSlotSec = sec;
          }
        } else {
          const d = Number(inner);
          if (Number.isFinite(d) && d > 0) {
            div = d;
            fixedSlotSec = null;
            if (firstExplicitDiv === null) firstExplicitDiv = d;
          }
        }
        i = close + 1;
        continue;
      }
    }

    // Alpha effect command `<CMD*...>` (ignore Simai arc-slide `<` / `>`)
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(source, i);
      if (close !== -1) {
        const rawTag = source.slice(i, close + 1);
        const inner = source.slice(i + 1, close);
        const starIdx = inner.indexOf('*');
        const cmdName = starIdx > 0 ? inner.slice(0, starIdx).trim().toUpperCase() : '';
        if (cmdName === 'SV') {
          const entries = parseSvCommandTag(rawTag, bpm);
          for (const entry of entries) {
            sourceSvEvents.push({
              pos: null,
              timeSec: currentTime,
              bpm,
              target: entry.target,
              value: entry.value,
              seq: svSeq++,
            });
          }
          const preserved = filterSourceSvTagForUntargeted(rawTag, aqTargets);
          if (preserved) {
            bodyContent += preserved;
          }
        } else {
          bodyContent += rawTag;
        }
        i = close + 1;
        continue;
      }
    }

    // Slot delimiter `,`
    if (ch === ',') {
      const dt = fixedSlotSec !== null ? fixedSlotSec : 240 / (bpm * div);
      const startTime = currentTime;
      const endTime = startTime + dt;
      const trimmedBody = bodyContent.trim();
      slots.push({
        bpm,
        div,
        fixedSlotSec,
        slotDurationSec: dt,
        startTime,
        endTime,
        bpmPrefix,
        bodyContent: trimmedBody,
        hasNote: slotBodyHasPlayableNote(bodyWithoutTags),
        holdDurationsSec: extractHoldDurationsSec(bodyWithoutTags, bpm),
        slideSpansSec: extractSlideSpansSec(bodyWithoutTags, bpm),
        hadNewlineBefore: sawNewline,
      });
      currentTime = endTime;
      bpmPrefix = [];
      bodyContent = '';
      bodyWithoutTags = '';
      sawNewline = false;
      i++;
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      if (bodyContent.trim().length === 0) {
        sawNewline = true;
      }
      i++;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }

    bodyContent += ch;
    bodyWithoutTags += ch;
    i++;
  }

  return {
    slots,
    firstExplicitBpm,
    firstExplicitDiv,
    sourceSvTimeline: buildSourceSvTimeline(sourceSvEvents),
  };
}

export type AqExtractedFieldState =
  | { kind: 'none' }
  | { kind: 'single'; display: string; numericValue?: number }
  | { kind: 'varying' };

export interface AqSourceMeta {
  bpmState: AqExtractedFieldState;
  divState: AqExtractedFieldState;
}

/**
 * Inspect explicit `(bpm)` and `{div}` / `{#sec}` markers in `source` (ignoring comments)
 * so the UI can lock BPM / 分音 inputs when present or display "变化" when varying.
 */
export function inspectAqSourceMeta(source: string): AqSourceMeta {
  const bpmSet = new Set<string>();
  let singleBpmNum: number | undefined;
  const divSet = new Set<string>();
  let singleDivNum: number | undefined;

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
        i = close + 1;
        continue;
      }
    }
    if (ch === '(') {
      const close = source.indexOf(')', i + 1);
      if (close !== -1) {
        const inner = source.slice(i + 1, close).trim();
        const v = Number(inner);
        if (Number.isFinite(v) && v > 0) {
          bpmSet.add(formatCleanNum(v));
          singleBpmNum = v;
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === '{') {
      const close = source.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = source.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) {
            divSet.add(`#${formatCleanNum(sec)}`);
            singleDivNum = undefined;
          }
        } else {
          const d = Number(inner);
          if (Number.isFinite(d) && d > 0) {
            divSet.add(formatCleanNum(d));
            singleDivNum = d;
          }
        }
        i = close + 1;
        continue;
      }
    }
    i++;
  }

  const bpmArr = Array.from(bpmSet);
  const divArr = Array.from(divSet);
  return {
    bpmState:
      bpmArr.length === 0
        ? { kind: 'none' }
        : bpmArr.length === 1
        ? { kind: 'single', display: bpmArr[0], numericValue: singleBpmNum }
        : { kind: 'varying' },
    divState:
      divArr.length === 0
        ? { kind: 'none' }
        : divArr.length === 1
        ? { kind: 'single', display: divArr[0], numericValue: singleDivNum }
        : { kind: 'varying' },
  };
}

export interface ParsedAqFixedInterval {
  kind: 'ratio' | 'seconds';
  num: number;
  den: number;
  sec: number;
}

/**
 * Parse a fixed-interval duration expression:
 * - Simai beat ratio `den:num` (e.g. `8:1`, `4:1`, `16:3`, `1:1`) -> whole-note fraction `num / den`
 * - Positive decimal seconds (e.g. `0.25`, `0.5`) -> fixed wall-clock seconds
 */
export function parseAqFixedIntervalExpr(raw: string): ParsedAqFixedInterval | null {
  const s = (raw || '').trim();
  if (!s) return null;
  const colonIdx = s.indexOf(':');
  if (colonIdx > 0) {
    const den = Number(s.slice(0, colonIdx).trim());
    const num = Number(s.slice(colonIdx + 1).trim());
    if (Number.isFinite(den) && Number.isFinite(num) && den > 0 && num > 0) {
      return { kind: 'ratio', num, den, sec: 0 };
    }
    return null;
  }
  const sec = Number(s);
  if (Number.isFinite(sec) && sec > 0) {
    return { kind: 'seconds', num: 0, den: 1, sec };
  }
  return null;
}

interface FixedSlideWindow {
  tLaunch: number;
  tEnd: number;
  lastFittedPulseT: number;
  shootSec: number;
}

function buildSvTag(targets: QuickNoteTarget[], valStr: string): string {
  if (targets.length === 0) return `<SV*${valStr}>`;
  return `<SV*${targets.map((tg) => `${tg}=${valStr}`).join(',')}>`;
}

/**
 * Build working slots by injecting virtual split points from:
 * - Global SV events (`hasSvEvent`): Hold tail, Hold per-measure beat advance, Slide launch beat
 * - Slide-only SV pulses (`hasSlidePulse`): Slide per-measure beat advance & optional pre-end pulse
 * Global SV events and Slide-only pulses are tracked independently so Slide-only split points
 * never trigger global Tap/Hold jumps, while coexisting cleanly when they fall on the same slot.
 */
const sourceReportCache = { text: '', report: null as ReturnType<typeof analyzeAlphaOutput> | null };

function getCachedAqSourceReport(source: string): ReturnType<typeof analyzeAlphaOutput> {
  if (sourceReportCache.report && sourceReportCache.text === source) {
    return sourceReportCache.report;
  }
  const rep = analyzeAlphaOutput(source);
  sourceReportCache.text = source;
  sourceReportCache.report = rep;
  return rep;
}

function lowerBoundNumber(arr: ReadonlyArray<number>, target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function buildAqWorkSlots(
  slots: ParsedAqSlot[],
  cfg: AqConvertConfig,
  maxDiv: number,
  fixedIntervalParsed: ParsedAqFixedInterval | null
): {
  workSlots: AqWorkSlot[];
  hasTrailingEndEvent: boolean;
  usedApproxTail: boolean;
  activeSlideWindows: FixedSlideWindow[];
  skippedShortSlides: number;
} {
  const EPS = 1e-5;
  const chartEndTime = slots.length > 0 ? slots[slots.length - 1].endTime : 0;

  // O(log N) binary search for active BPM at timestamp `t` (replaces O(N) backward scan)
  const findBpmAtTime = (t: number, fallbackBpm: number): number => {
    const n = slots.length;
    if (n === 0) return fallbackBpm;
    let lo = 0;
    let hi = n - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (slots[mid].startTime <= t + EPS) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans >= 0 ? slots[ans].bpm : fallbackBpm;
  };

  interface VirtualPoint {
    time: number;
    isGlobal: boolean;
    isSlide: boolean;
  }

  const rawPoints: VirtualPoint[] = [];
  const activeSlideWindows: FixedSlideWindow[] = [];
  let skippedShortSlides = 0;

  // Determine which original note slots trigger a global AQ pulse (respecting Note Grouping when not in fixed-interval mode)
  const slotTriggersNoteSv: boolean[] = new Array(slots.length).fill(false);
  const isFixedMode = Boolean(cfg.fixedIntervalEnabled && fixedIntervalParsed);

  if (isFixedMode && fixedIntervalParsed) {
    // ── Fixed-Interval Mode: ignore all "更多设置" rules, pulse at strict fixed interval ──
    const fallbackBpm = slots.length > 0 ? slots[0].bpm : Math.max(1, Number(cfg.fallbackBpm) || 120);
    const fixedPulseTimes: number[] = [];
    let curT = 0;
    for (let iter = 0; iter < 4096; iter++) {
      const bpmNow = findBpmAtTime(curT, fallbackBpm);
      const stepSec =
        fixedIntervalParsed.kind === 'seconds'
          ? fixedIntervalParsed.sec
          : (240 / Math.max(1, bpmNow)) * (fixedIntervalParsed.num / fixedIntervalParsed.den);
      if (!Number.isFinite(stepSec) || stepSec <= 1e-5) break;
      const nextT = curT + stepSec;
      if (nextT > chartEndTime + EPS) break;
      fixedPulseTimes.push(nextT);
      rawPoints.push({ time: nextT, isGlobal: true, isSlide: false });
      curT = nextT;
    }

    // Optional synchronized Slide stop-motion windows (skipping slides too short or overflowing)
    if (cfg.fixedIntervalApplyToSlide && fixedPulseTimes.length > 0) {
      const bothSides = Boolean(
        cfg.useSvFuncTransition &&
          (cfg.svFuncEnableRise !== false) &&
          (cfg.svFuncEnableFall !== false)
      );
      const pulseSlotFactor = bothSides ? 2 : 1;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (slot.slideSpansSec.length === 0) continue;
        for (const span of slot.slideSpansSec) {
          if (span.shootSec <= 1e-6) continue;
          const tLaunch = slot.startTime + span.waitSec;
          const tEnd = tLaunch + span.shootSec;
          if (tLaunch >= chartEndTime - EPS) continue;
          const launchBpm = findBpmAtTime(tLaunch, slot.bpm);
          const minPulseSpan = (pulseSlotFactor * 240) / (Math.max(1, launchBpm) * maxDiv);

          // Binary-search only fixedPulseTimes inside [tLaunch, tEnd] (O(log P) instead of O(P))
          const startIdx = lowerBoundNumber(fixedPulseTimes, tLaunch - EPS);
          let lastFittedPulseT = -1;
          for (let p = startIdx; p < fixedPulseTimes.length; p++) {
            const tp = fixedPulseTimes[p];
            if (tp > tEnd + EPS) break;
            const pBpm = findBpmAtTime(Math.max(0, tp - EPS), launchBpm);
            const pSpan = (pulseSlotFactor * 240) / (Math.max(1, pBpm) * maxDiv);
            if (tp - pSpan >= tLaunch - EPS) {
              lastFittedPulseT = tp;
            }
          }

          if (span.shootSec <= minPulseSpan + EPS || lastFittedPulseT < 0) {
            skippedShortSlides++;
            continue;
          }

          activeSlideWindows.push({
            tLaunch,
            tEnd,
            lastFittedPulseT,
            shootSec: span.shootSec,
          });
          // Inject non-global split boundaries at tLaunch and lastFittedPulseT so <SV*slide=...> toggles cleanly
          if (tLaunch > EPS && tLaunch < chartEndTime - EPS) {
            rawPoints.push({ time: tLaunch, isGlobal: false, isSlide: false });
          }
          if (lastFittedPulseT > EPS && lastFittedPulseT < chartEndTime - EPS) {
            rawPoints.push({ time: lastFittedPulseT, isGlobal: false, isSlide: false });
          }
        }
      }
    }
  } else {
    // ── Normal AQ Mode (with optional Note Grouping + "更多设置") ──
    const groupSize = Math.max(1, Math.min(64, Math.round(Number(cfg.noteGroupSize) || 1)));
    if (groupSize <= 1) {
      for (let i = 0; i < slots.length; i++) {
        slotTriggersNoteSv[i] = slots[i].hasNote;
      }
    } else if (cfg.noteGroupIncludeEmptySlots) {
      // Slot-based grouping: empty slots count toward group size; first note in each non-empty group gets AQ SV
      const seenGroups = new Set<number>();
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i].hasNote) continue;
        const g = Math.floor(i / groupSize);
        if (!seenGroups.has(g)) {
          seenGroups.add(g);
          slotTriggersNoteSv[i] = true;
        }
      }
    } else {
      // Note-based grouping: group consecutive notes by groupSize; first note of each group gets AQ SV
      let noteOrdinal = 0;
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i].hasNote) continue;
        if (noteOrdinal % groupSize === 0) {
          slotTriggersNoteSv[i] = true;
        }
        noteOrdinal++;
      }
    }

    // 1. Collect all virtual event timestamps from "更多设置"
    const beatN =
      Number.isFinite(cfg.holdAdvanceBeatsPerMeasure) && cfg.holdAdvanceBeatsPerMeasure > 0
        ? cfg.holdAdvanceBeatsPerMeasure
        : 0;
    const slideBeatN =
      Number.isFinite(cfg.slideAdvanceBeatsPerMeasure) && cfg.slideAdvanceBeatsPerMeasure > 0
        ? cfg.slideAdvanceBeatsPerMeasure
        : 0;
    const slideOnOtherNotes = Boolean(cfg.slideAdvanceOnOtherNotes);
    const slideAdvanceActive = slideBeatN > 0 || slideOnOtherNotes;
    const noteHitTimes = slideOnOtherNotes
      ? slots.filter((s) => s.hasNote).map((s) => s.startTime)
      : [];

    if (cfg.applySvAtHoldTail || beatN > 0 || cfg.applySvAtSlideStart || slideAdvanceActive) {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const tHead = slot.startTime;
        if ((cfg.applySvAtHoldTail || beatN > 0) && slot.holdDurationsSec.length > 0) {
          for (const durSec of slot.holdDurationsSec) {
            const tTail = tHead + durSec;
            if (cfg.applySvAtHoldTail && tTail <= chartEndTime + EPS) {
              rawPoints.push({ time: tTail, isGlobal: true, isSlide: false });
            }
            if (beatN > 0) {
              const stepSec = 240 / (slot.bpm * beatN);
              if (stepSec > 1e-5) {
                for (let m = 1; m <= 512; m++) {
                  const tBeat = tHead + m * stepSec;
                  if (tBeat > tTail + EPS || tBeat > chartEndTime + EPS) break;
                  rawPoints.push({ time: tBeat, isGlobal: true, isSlide: false });
                }
              }
            }
          }
        }
        if ((cfg.applySvAtSlideStart || slideAdvanceActive) && slot.slideSpansSec.length > 0) {
          for (const span of slot.slideSpansSec) {
            const tLaunch = tHead + span.waitSec;
            if (cfg.applySvAtSlideStart && span.waitSec > 1e-6 && tLaunch <= chartEndTime + EPS) {
              rawPoints.push({ time: tLaunch, isGlobal: true, isSlide: false });
            }
            if (slideAdvanceActive && span.shootSec > 1e-6) {
              const tEnd = tLaunch + span.shootSec;
              const launchBpm = findBpmAtTime(tLaunch, slot.bpm);
              if (slideBeatN > 0) {
                const stepSec = 240 / (launchBpm * slideBeatN);
                if (stepSec > 1e-5) {
                  for (let m = 0; m <= 512; m++) {
                    const tPulse = tLaunch + m * stepSec;
                    if (tPulse >= tEnd - EPS || tPulse >= chartEndTime - EPS) break;
                    rawPoints.push({ time: tPulse, isGlobal: false, isSlide: true });
                  }
                }
              }
              if (slideOnOtherNotes) {
                const startN = lowerBoundNumber(noteHitTimes, tLaunch - EPS);
                for (let nIdx = startN; nIdx < noteHitTimes.length; nIdx++) {
                  const tNote = noteHitTimes[nIdx];
                  if (tNote >= tEnd - EPS || tNote >= chartEndTime - EPS) break;
                  rawPoints.push({ time: tNote, isGlobal: false, isSlide: true });
                }
              }
              if (cfg.slideNoStayAtEnd && tEnd <= chartEndTime + EPS) {
                const endBpm = findBpmAtTime(tEnd - EPS, launchBpm);
                const preOffsetSec = 480 / (endBpm * maxDiv);
                const tPreEnd = tEnd - preOffsetSec;
                if (tPreEnd > tLaunch + EPS && tPreEnd < chartEndTime - EPS) {
                  rawPoints.push({ time: tPreEnd, isGlobal: false, isSlide: true });
                }
              }
            }
          }
        }
      }
    }
  }

  // Sort & merge virtual targets within EPS (OR-ing isGlobal & isSlide flags)
  rawPoints.sort((a, b) => a.time - b.time);
  const virtualPoints: VirtualPoint[] = [];
  for (const pt of rawPoints) {
    const prev = virtualPoints[virtualPoints.length - 1];
    if (prev && pt.time - prev.time <= EPS) {
      prev.isGlobal = prev.isGlobal || pt.isGlobal;
      prev.isSlide = prev.isSlide || pt.isSlide;
    } else {
      virtualPoints.push({ ...pt });
    }
  }

  // 2. Map virtual points onto slot boundaries or split slots cleanly
  const boundaryGlobalSlots = new Set<number>();
  const boundarySlideSlots = new Set<number>();
  const interiorBySlot = new Map<number, VirtualPoint[]>();
  let vCursor = 0;
  for (let i = 0; i < slots.length && vCursor < virtualPoints.length; i++) {
    const slot = slots[i];
    while (vCursor < virtualPoints.length && virtualPoints[vCursor].time <= slot.startTime + EPS) {
      const vp = virtualPoints[vCursor];
      if (Math.abs(vp.time - slot.startTime) <= EPS) {
        if (vp.isGlobal) boundaryGlobalSlots.add(i);
        if (vp.isSlide) boundarySlideSlots.add(i);
      }
      vCursor++;
    }
    while (vCursor < virtualPoints.length && virtualPoints[vCursor].time < slot.endTime - EPS) {
      let arr = interiorBySlot.get(i);
      if (!arr) {
        arr = [];
        interiorBySlot.set(i, arr);
      }
      arr.push(virtualPoints[vCursor]);
      vCursor++;
    }
    while (vCursor < virtualPoints.length && virtualPoints[vCursor].time <= slot.endTime + EPS) {
      const vp = virtualPoints[vCursor];
      if (vp.isGlobal) boundaryGlobalSlots.add(i + 1);
      if (vp.isSlide) boundarySlideSlots.add(i + 1);
      vCursor++;
    }
  }

  const workSlots: AqWorkSlot[] = [];
  let usedApproxTail = false;
  const halfMaxDivBudget = Math.max(8, Math.floor(maxDiv / 2));

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const isIntDiv = slot.fixedSlotSec === null && Math.abs(slot.div - Math.round(slot.div)) < 1e-6;
    const baseDiv = isIntDiv ? Math.max(1, Math.round(slot.div)) : 0;
    const interior = interiorBySlot.get(i);
    const startHasGlobal = boundaryGlobalSlots.has(i);
    const startHasSlide = boundarySlideSlots.has(i);

    if (!interior || interior.length === 0) {
      workSlots.push({
        bpm: slot.bpm,
        wholeNum: isIntDiv ? 1 : null,
        wholeDen: isIntDiv ? baseDiv : null,
        rawDiv: slot.div,
        fixedSlotSec: slot.fixedSlotSec,
        slotDurationSec: slot.slotDurationSec,
        startTime: slot.startTime,
        endTime: slot.endTime,
        bpmPrefix: slot.bpmPrefix,
        bodyContent: slot.bodyContent,
        hasNote: slot.hasNote,
        hasSvEvent: slotTriggersNoteSv[i] || startHasGlobal,
        hasSlidePulse: startHasSlide,
        hadNewlineBefore: slot.hadNewlineBefore,
      });
      continue;
    }

    // Slot contains interior virtual event(s) -> split while keeping exact total duration
    if (!isIntDiv) {
      const cuts: Array<{ time: number; isGlobal: boolean; isSlide: boolean }> = [
        { time: slot.startTime, isGlobal: slotTriggersNoteSv[i] || startHasGlobal, isSlide: startHasSlide },
        ...interior,
        { time: slot.endTime, isGlobal: false, isSlide: false },
      ];
      for (let c = 0; c < cuts.length - 1; c++) {
        const segStart = cuts[c].time;
        const segEnd = cuts[c + 1].time;
        const segDur = segEnd - segStart;
        if (segDur <= 1e-6) continue;
        const isFirst = c === 0;
        workSlots.push({
          bpm: slot.bpm,
          wholeNum: null,
          wholeDen: null,
          rawDiv: slot.div,
          fixedSlotSec: segDur,
          slotDurationSec: segDur,
          startTime: segStart,
          endTime: segEnd,
          bpmPrefix: isFirst ? slot.bpmPrefix : [],
          bodyContent: isFirst ? slot.bodyContent : '',
          hasNote: isFirst ? slot.hasNote : false,
          hasSvEvent: cuts[c].isGlobal,
          hasSlidePulse: cuts[c].isSlide,
          hadNewlineBefore: isFirst ? slot.hadNewlineBefore : false,
        });
      }
      continue;
    }

    // Integer-div slot (`1 / baseDiv` whole note): try exact small-LCM rational split first
    const wholeNoteSec = 240 / slot.bpm;
    const wOffs = interior.map((pt) => (pt.time - slot.startTime) / wholeNoteSec);
    const needsSubHalfRoom = interior.some(
      (pt) => pt.isGlobal || (pt.isSlide && cfg.slideAdvanceNoFunc)
    );
    const gridBudget = needsSubHalfRoom ? halfMaxDivBudget : maxDiv;

    let gridDen = baseDiv;
    let exactOk = true;
    for (const w of wOffs) {
      const rat = findExactRational(w, gridBudget, 1e-6);
      if (!rat) {
        exactOk = false;
        break;
      }
      const nextLcm = lcmInt(gridDen, rat[1]);
      if (nextLcm <= 0 || nextLcm > gridBudget) {
        exactOk = false;
        break;
      }
      gridDen = nextLcm;
    }

    let totalTicks: number;
    let tickCuts: number[];

    if (exactOk) {
      totalTicks = Math.round(gridDen / baseDiv);
      tickCuts = wOffs.map((w) => Math.round(w * gridDen));
    } else {
      // Nearest-earlier floor approximation within `gridBudget` (never overshoots target, zero drift on real notes!)
      usedApproxTail = true;
      let pow2 = 1;
      while (baseDiv * pow2 * 2 <= gridBudget && pow2 < 16384) {
        pow2 *= 2;
      }
      gridDen = baseDiv * pow2;
      totalTicks = pow2;
      if (totalTicks < 2) {
        const mult = Math.max(1, Math.floor(maxDiv / baseDiv));
        gridDen = baseDiv * mult;
        totalTicks = mult;
      }
      tickCuts = wOffs.map((w) => Math.floor(w * gridDen + 1e-9));
    }

    // Normalize & merge tick cuts strictly within (0, totalTicks), preserving global vs slide flags
    const cleanCuts: number[] = [];
    const tickGlobal = new Set<number>();
    const tickSlide = new Set<number>();
    for (let idx = 0; idx < tickCuts.length; idx++) {
      const rawTick = tickCuts[idx];
      const vp = interior[idx];
      if (rawTick <= 0) {
        if (vp.isGlobal) boundaryGlobalSlots.add(i);
        if (vp.isSlide) boundarySlideSlots.add(i);
        continue;
      }
      if (rawTick >= totalTicks) {
        if (vp.isGlobal) boundaryGlobalSlots.add(i + 1);
        if (vp.isSlide) boundarySlideSlots.add(i + 1);
        continue;
      }
      if (vp.isGlobal) tickGlobal.add(rawTick);
      if (vp.isSlide) tickSlide.add(rawTick);
      if (cleanCuts.length === 0 || rawTick > cleanCuts[cleanCuts.length - 1]) {
        cleanCuts.push(rawTick);
      }
    }

    const bounds = [0, ...cleanCuts, totalTicks];
    const effStartGlobal = startHasGlobal || boundaryGlobalSlots.has(i);
    const effStartSlide = startHasSlide || boundarySlideSlots.has(i);
    for (let c = 0; c < bounds.length - 1; c++) {
      const tickA = bounds[c];
      const tickB = bounds[c + 1];
      const segTicks = tickB - tickA;
      if (segTicks <= 0) continue;
      const g = gcdInt(segTicks, gridDen);
      const wNum = segTicks / g;
      const wDen = gridDen / g;
      const segStart = slot.startTime + (tickA / gridDen) * wholeNoteSec;
      const segEnd = slot.startTime + (tickB / gridDen) * wholeNoteSec;
      const isFirst = c === 0;
      workSlots.push({
        bpm: slot.bpm,
        wholeNum: wNum,
        wholeDen: wDen,
        rawDiv: wDen / wNum,
        fixedSlotSec: null,
        slotDurationSec: segEnd - segStart,
        startTime: segStart,
        endTime: segEnd,
        bpmPrefix: isFirst ? slot.bpmPrefix : [],
        bodyContent: isFirst ? slot.bodyContent : '',
        hasNote: isFirst ? slot.hasNote : false,
        hasSvEvent: isFirst ? slotTriggersNoteSv[i] || effStartGlobal : tickGlobal.has(tickA),
        hasSlidePulse: isFirst ? effStartSlide : tickSlide.has(tickA),
        hadNewlineBefore: isFirst ? slot.hadNewlineBefore : false,
      });
    }
  }

  return {
    workSlots,
    hasTrailingEndEvent: boundaryGlobalSlots.has(slots.length),
    usedApproxTail,
    activeSlideWindows,
    skippedShortSlides,
  };
}

interface AqEmitChannelState {
  isConst: boolean;
  expr: string;
  endVal: number;
  wasTypedOverride: boolean;
}

interface AqEmitState {
  svIsBase: boolean;
  fixedSlideModeState: 'unset' | 'normal' | 'base' | 'pulsed';
  lastEmittedDiv: number | null;
  lastEmittedFixed: number | null;
  maxUsedPulseDiv: number;
  maxSvVal: number;
  minSvVal: number;
  pulseCount: number;
  exceededMaxDivWarning: boolean;
  /** Used ONLY when `sourceSvTimeline.hasAnySv === true` to avoid redundant multiplied SV tags */
  channelState: Map<string, AqEmitChannelState>;
}

/**
 * Emit a sequence of Simai `{div}` comma items totaling exact rational duration `wNum / wDen`
 * (or fixed seconds), optionally placing leading/trailing constant SV pulses or smooth
 * two-slot Alpha SV transition pairs, plus optional global base SV offset and multiplicative
 * source-chart SV superposition.
 */
function emitAqWorkSlotItems(params: {
  slot: AqWorkSlot;
  inlineBpmPrefix: string;
  frontJump: number;
  backJump: number;
  maxDiv: number;
  vEff: number;
  precision: number;
  globalBaseSv: number;
  useSvFuncTransition: boolean;
  svFuncEnableRise: boolean;
  svFuncEnableFall: boolean;
  svFuncRiseEase: string;
  svFuncFallEase: string;
  targets: QuickNoteTarget[];
  slideAdvanceNoFunc: boolean;
  slideFuncDurStr: string;
  fixedSlideCtx?: {
    windows: FixedSlideWindow[];
    prevPulseTime: number;
    intervalGapSec: number;
  } | null;
  sourceSvTimeline: SourceSvTimeline;
  sourceSvCombineMode: SourceSvCombineMode;
  state: AqEmitState;
}): string[] {
  const {
    slot,
    inlineBpmPrefix,
    frontJump,
    backJump,
    maxDiv,
    vEff,
    precision,
    globalBaseSv,
    useSvFuncTransition,
    svFuncEnableRise,
    svFuncEnableFall,
    svFuncRiseEase,
    svFuncFallEase,
    targets,
    slideAdvanceNoFunc,
    slideFuncDurStr,
    fixedSlideCtx,
    sourceSvTimeline,
    sourceSvCombineMode,
    state,
  } = params;

  const hasFront = Math.abs(frontJump) > 1e-7;
  const hasBack = Math.abs(backJump) > 1e-7;
  const effEnableRise = svFuncEnableRise || !svFuncEnableFall;
  const effEnableFall = svFuncEnableFall;
  const funcPulseSlots = useSvFuncTransition ? (effEnableRise && effEnableFall ? 2 : 1) : 1;
  const hasSlidePairFunc = slot.hasSlidePulse && !slideAdvanceNoFunc && useSvFuncTransition;
  const slideFuncNeedsTrailingOff = hasSlidePairFunc && effEnableRise && !effEnableFall;
  const hasSlideSingleFunc = slot.hasSlidePulse && !slideAdvanceNoFunc && !useSvFuncTransition;
  const hasSlideNoFunc = slot.hasSlidePulse && slideAdvanceNoFunc;
  const hasSourceSv = sourceSvTimeline.hasAnySv;
  const baseSvStr = formatCleanNum(globalBaseSv);
  const items: string[] = [];

  const emitDivPrefix = (divVal: number): string => {
    if (state.lastEmittedDiv !== divVal || state.lastEmittedFixed !== null) {
      state.lastEmittedDiv = divVal;
      state.lastEmittedFixed = null;
      return `{${formatCleanNum(divVal)}}`;
    }
    return '';
  };

  const emitFixedPrefix = (secVal: number): string => {
    if (state.lastEmittedFixed !== secVal) {
      state.lastEmittedFixed = secVal;
      state.lastEmittedDiv = null;
      return `{#${formatCleanNum(secVal)}}`;
    }
    return '';
  };

  const recordPulseMetric = (val: number) => {
    if (Number.isFinite(val)) {
      state.maxSvVal = Math.max(state.maxSvVal, val);
      state.minSvVal = Math.min(state.minSvVal, val);
    }
  };

  const formatAqConstVal = (v: number): string => {
    if (Math.abs(v - globalBaseSv) < 1e-7) return baseSvStr;
    return formatNumericValue(v, precision);
  };

  /**
   * Build SV tag(s) for a single emitted sub-slot `[t0, t1]` with duration token `slotDurStr`,
   * applying fast-path when `!hasSourceSv` and full multiplicative superposition when `hasSourceSv`.
   */
  const buildSubslotSvTags = (
    mainPreset: AqPresetSubslotSv,
    t0: number,
    t1: number,
    slotDurStr: string,
    slidePreset: AqPresetSubslotSv | null
  ): string => {
    // ── Fast path: input chart has NO `<SV*...>` tags (100% zero-impact) ──
    if (!hasSourceSv) {
      const targetsIncludeSlide = targets.includes('slide');
      let mainStr = '';
      let needMain = false;

      if (mainPreset.kind === 'const') {
        const isBase = Math.abs(mainPreset.value - globalBaseSv) < 1e-7;
        if (!(isBase && state.svIsBase)) {
          mainStr = formatAqConstVal(mainPreset.value);
          needMain = true;
          state.svIsBase = isBase;
        }
      } else {
        mainStr = formatSvTransitionExpr(
          mainPreset.v0,
          mainPreset.v1,
          mainPreset.durStr,
          mainPreset.easing,
          precision,
          mainPreset.power ?? 2
        );
        needMain = true;
        state.svIsBase = Math.abs(mainPreset.v1 - globalBaseSv) < 1e-7;
      }

      let slideStr = '';
      if (slidePreset) {
        slideStr =
          slidePreset.kind === 'const'
            ? formatCleanNum(slidePreset.value)
            : formatSvTransitionExpr(
                slidePreset.v0,
                slidePreset.v1,
                slidePreset.durStr,
                slidePreset.easing,
                precision,
                slidePreset.power ?? 2
              );
      }

      // Avoid duplicate `slide=` key if both `targets` includes `slide` and `slidePreset` is active
      if (needMain && slidePreset && targetsIncludeSlide) {
        const entries = targets.map((tg) => `${tg}=${tg === 'slide' ? slideStr : mainStr}`);
        return `<SV*${entries.join(',')}>`;
      }

      let out = '';
      if (needMain) {
        out += buildSvTag(targets, mainStr);
      }
      if (slidePreset) {
        out += `<SV*slide=${slideStr}>`;
      }
      return out;
    }

    // ── Superposition path: multiply AQ preset SV × source stream SV ──
    const emitChannelIfChanged = (
      chanKey: string,
      preset: AqPresetSubslotSv,
      sourceTarget: string
    ): string | null => {
      const res = multiplyAqSubslotSv({
        preset,
        sourceTimeline: sourceSvTimeline,
        target: sourceTarget,
        t0,
        t1,
        bpm: slot.bpm,
        slotDurStr,
        precision,
        combineMode: sourceSvCombineMode,
      });
      const prev = state.channelState.get(chanKey);
      const unchangedConst =
        res.isConst &&
        prev !== undefined &&
        Math.abs(prev.endVal - res.constVal) < 1e-6 &&
        (!prev.isConst || prev.expr === res.expr);
      state.channelState.set(chanKey, {
        isConst: res.isConst,
        expr: res.expr,
        endVal: res.endVal,
        wasTypedOverride: true,
      });
      return unchangedConst ? null : res.expr;
    };

    const outTags: string[] = [];
    const typedEntries: string[] = [];

    if (targets.length === 0) {
      // Global AQ: multiply global channel `''` + every active explicit target in source chart
      const gExpr = emitChannelIfChanged('', mainPreset, '');
      if (gExpr !== null) {
        outTags.push(`<SV*${gExpr}>`);
      }

      for (const tg of sourceSvTimeline.explicitTargets) {
        if (tg === 'slide' && slidePreset) continue;
        const activeNow = hasActiveTypedSourceSvAt(sourceSvTimeline, tg, t0);
        const prev = state.channelState.get(tg);
        if (activeNow) {
          const tExpr = emitChannelIfChanged(tg, mainPreset, tg);
          if (tExpr !== null) {
            typedEntries.push(`${tg}=${tExpr}`);
          }
        } else if (prev && prev.wasTypedOverride) {
          // Source chart reset `<SV*tg=NULL>` -> reset so tg falls back to multiplied global AQ SV
          state.channelState.delete(tg);
          typedEntries.push(`${tg}=NULL`);
        }
      }

      if (slidePreset) {
        const sExpr = emitChannelIfChanged('slide', slidePreset, 'slide');
        if (sExpr !== null) {
          typedEntries.push(`slide=${sExpr}`);
        }
      }
    } else {
      // Targeted AQ: multiply each selected AQ target against its effective source SV
      for (const tg of targets) {
        const effPreset = tg === 'slide' && slidePreset ? slidePreset : mainPreset;
        const tExpr = emitChannelIfChanged(tg, effPreset, tg);
        if (tExpr !== null) {
          typedEntries.push(`${tg}=${tExpr}`);
        }
      }
      if (slidePreset && !targets.includes('slide')) {
        const sExpr = emitChannelIfChanged('slide', slidePreset, 'slide');
        if (sExpr !== null) {
          typedEntries.push(`slide=${sExpr}`);
        }
      }
    }

    if (typedEntries.length > 0) {
      outTags.push(`<SV*${typedEntries.join(',')}>`);
    }
    return outTags.join('');
  };

  const singleSlideFuncPreset: AqPresetSubslotSv | null = hasSlideSingleFunc
    ? {
        kind: 'transition',
        v0: globalBaseSv + 1,
        v1: globalBaseSv,
        durStr: slideFuncDurStr,
        easing: 'linear',
      }
    : null;

  const baseConstPreset: AqPresetSubslotSv = { kind: 'const', value: globalBaseSv };
  const slideConstOnPreset: AqPresetSubslotSv = { kind: 'const', value: globalBaseSv + 1 };
  const slideConstOffPreset: AqPresetSubslotSv = { kind: 'const', value: globalBaseSv };
  const slideNormalOnePreset: AqPresetSubslotSv = { kind: 'const', value: 1 };

  const SLIDE_EPS = 1e-5;
  const getFixedFreezeSlidePreset = (t0: number, t1: number): AqPresetSubslotSv | null => {
    if (!fixedSlideCtx) return null;
    const mid = 0.5 * (t0 + t1);
    const inActive = fixedSlideCtx.windows.some(
      (w) => mid >= w.tLaunch - SLIDE_EPS && mid <= w.lastFittedPulseT + SLIDE_EPS
    );
    if (inActive) {
      if (state.fixedSlideModeState !== 'base') {
        state.fixedSlideModeState = 'base';
        return baseConstPreset;
      }
      return null;
    }
    if (state.fixedSlideModeState === 'base' || state.fixedSlideModeState === 'pulsed') {
      state.fixedSlideModeState = 'normal';
      return slideNormalOnePreset;
    }
    return null;
  };

  const getFixedBackPulseSlidePresets = (
    pulseStart: number,
    pulseEnd: number,
    pulseDt: number,
    durStr: string
  ): AqPresetSubslotSv[] | null => {
    if (!fixedSlideCtx || fixedSlideCtx.windows.length === 0) return null;
    // Any slide active at pulseStart must NOT be overflowed by [pulseStart, pulseEnd]
    const activeAtStart = fixedSlideCtx.windows.filter(
      (w) => pulseStart >= w.tLaunch - SLIDE_EPS && pulseStart < w.tEnd - SLIDE_EPS
    );
    if (activeAtStart.length === 0) return null;
    const anyOverflows = activeAtStart.some((w) => pulseEnd > w.tEnd + SLIDE_EPS);
    if (anyOverflows) return null;

    // Pick earliest-started active slide to compute exact elapsed slide time since last pulse or launch
    const refWin = activeAtStart.reduce((a, b) => (a.tLaunch <= b.tLaunch ? a : b));
    const elapsedSlideSec = Math.max(
      1e-6,
      Math.min(fixedSlideCtx.intervalGapSec, pulseEnd - Math.max(refWin.tLaunch, fixedSlideCtx.prevPulseTime))
    );
    const slideJumpSvSec = (1 - globalBaseSv) * elapsedSlideSec;

    if (!useSvFuncTransition) {
      const svVal = globalBaseSv + slideJumpSvSec / Math.max(1e-9, pulseDt);
      state.fixedSlideModeState = 'pulsed';
      return [{ kind: 'const', value: svVal }];
    }
    if (effEnableRise && !effEnableFall) {
      const endSv =
        globalBaseSv + computeAqSingleFuncDelta(slideJumpSvSec, pulseDt, svFuncRiseEase, 'rise');
      state.fixedSlideModeState = 'pulsed';
      return [
        {
          kind: 'transition',
          v0: globalBaseSv,
          v1: endSv,
          durStr,
          easing: svFuncRiseEase,
        },
      ];
    }
    if (!effEnableRise && effEnableFall) {
      const startSv =
        globalBaseSv + computeAqSingleFuncDelta(slideJumpSvSec, pulseDt, svFuncFallEase, 'fall');
      state.fixedSlideModeState = 'base';
      return [
        {
          kind: 'transition',
          v0: startSv,
          v1: globalBaseSv,
          durStr,
          easing: svFuncFallEase,
        },
      ];
    }
    const peakDelta = computeAqFuncPairPeak(
      slideJumpSvSec,
      pulseDt,
      pulseDt,
      svFuncRiseEase,
      svFuncFallEase
    );
    const peakSv = globalBaseSv + peakDelta;
    state.fixedSlideModeState = 'base';
    return [
      {
        kind: 'transition',
        v0: globalBaseSv,
        v1: peakSv,
        durStr,
        easing: svFuncRiseEase,
      },
      {
        kind: 'transition',
        v0: peakSv,
        v1: globalBaseSv,
        durStr,
        easing: svFuncFallEase,
      },
    ];
  };

  // Case 1: Pure freeze/base slot (no front, back, constant-SV slide pulse, or pair-func slide pulse)
  if (!hasFront && !hasBack && !hasSlideNoFunc && !hasSlidePairFunc) {
    if (slot.fixedSlotSec !== null || slot.wholeNum === null || slot.wholeDen === null) {
      const slotDurStr =
        slot.fixedSlotSec !== null
          ? `#${formatCleanNum(slot.fixedSlotSec)}`
          : `${formatCleanNum(slot.rawDiv)}:1`;
      let head = inlineBpmPrefix;
      head +=
        slot.fixedSlotSec !== null
          ? emitFixedPrefix(slot.fixedSlotSec)
          : emitDivPrefix(slot.rawDiv);
      const slideP = singleSlideFuncPreset ?? getFixedFreezeSlidePreset(slot.startTime, slot.endTime);
      head += buildSubslotSvTags(
        baseConstPreset,
        slot.startTime,
        slot.endTime,
        slotDurStr,
        slideP
      );
      items.push(`${head}${slot.bodyContent},`);
      return items;
    }

    const wNum = slot.wholeNum;
    const wDen = slot.wholeDen;
    let rem = wNum;
    let first = true;
    const pieces: number[] = [];
    let curDen = wDen;
    let curUnit = 1;
    const availUnits: Array<{ unit: number; div: number }> = [{ unit: 1, div: wDen }];
    while (curDen % 2 === 0 && curDen > 1) {
      curDen /= 2;
      curUnit *= 2;
      availUnits.push({ unit: curUnit, div: curDen });
    }
    for (let u = availUnits.length - 1; u >= 0 && rem > 0; u--) {
      while (rem >= availUnits[u].unit) {
        pieces.push(availUnits[u].div);
        rem -= availUnits[u].unit;
      }
    }
    let curT = slot.startTime;
    for (const d of pieces) {
      const segDt = 240 / (slot.bpm * d);
      const nextT = curT + segDt;
      let head = first ? inlineBpmPrefix : '';
      head += emitDivPrefix(d);
      const slideP = (first ? singleSlideFuncPreset : null) ?? getFixedFreezeSlidePreset(curT, nextT);
      head += buildSubslotSvTags(
        baseConstPreset,
        curT,
        nextT,
        `${formatCleanNum(d)}:1`,
        slideP
      );
      items.push(`${head}${first ? slot.bodyContent : ''},`);
      curT = nextT;
      first = false;
    }
    return items;
  }

  // Helper to emit a 1-slot constant pulse, 1-slot single-side SV function, OR 2-slot SV transition pair
  const makeJumpPresets = (
    jumpRadius: number,
    pulseDt: number,
    durStr: string
  ): AqPresetSubslotSv[] => {
    const jumpSvSec = jumpRadius / Math.max(1e-9, vEff);
    if (!useSvFuncTransition) {
      const svVal = globalBaseSv + jumpSvSec / Math.max(1e-9, pulseDt);
      recordPulseMetric(svVal);
      return [{ kind: 'const', value: svVal }];
    }
    if (effEnableRise && !effEnableFall) {
      const endSv =
        globalBaseSv + computeAqSingleFuncDelta(jumpSvSec, pulseDt, svFuncRiseEase, 'rise');
      recordPulseMetric(endSv);
      return [
        {
          kind: 'transition',
          v0: globalBaseSv,
          v1: endSv,
          durStr,
          easing: svFuncRiseEase,
        },
      ];
    }
    if (!effEnableRise && effEnableFall) {
      const startSv =
        globalBaseSv + computeAqSingleFuncDelta(jumpSvSec, pulseDt, svFuncFallEase, 'fall');
      recordPulseMetric(startSv);
      return [
        {
          kind: 'transition',
          v0: startSv,
          v1: globalBaseSv,
          durStr,
          easing: svFuncFallEase,
        },
      ];
    }
    const peakDelta = computeAqFuncPairPeak(
      jumpSvSec,
      pulseDt,
      pulseDt,
      svFuncRiseEase,
      svFuncFallEase
    );
    const peakSv = globalBaseSv + peakDelta;
    recordPulseMetric(peakSv);
    return [
      {
        kind: 'transition',
        v0: globalBaseSv,
        v1: peakSv,
        durStr,
        easing: svFuncRiseEase,
      },
      {
        kind: 'transition',
        v0: peakSv,
        v1: globalBaseSv,
        durStr,
        easing: svFuncFallEase,
      },
    ];
  };

  const makeSlidePairPresets = (pulseDt: number, durStr: string): AqPresetSubslotSv[] => {
    const targetSlideSvSec = 240 / (slot.bpm * maxDiv);
    if (effEnableRise && !effEnableFall) {
      const endSv =
        globalBaseSv + computeAqSingleFuncDelta(targetSlideSvSec, pulseDt, svFuncRiseEase, 'rise');
      return [
        {
          kind: 'transition',
          v0: globalBaseSv,
          v1: endSv,
          durStr,
          easing: svFuncRiseEase,
        },
      ];
    }
    if (!effEnableRise && effEnableFall) {
      const startSv =
        globalBaseSv + computeAqSingleFuncDelta(targetSlideSvSec, pulseDt, svFuncFallEase, 'fall');
      return [
        {
          kind: 'transition',
          v0: startSv,
          v1: globalBaseSv,
          durStr,
          easing: svFuncFallEase,
        },
      ];
    }
    const peakDelta = computeAqFuncPairPeak(
      targetSlideSvSec,
      pulseDt,
      pulseDt,
      svFuncRiseEase,
      svFuncFallEase
    );
    const peakSv = globalBaseSv + peakDelta;
    return [
      {
        kind: 'transition',
        v0: globalBaseSv,
        v1: peakSv,
        durStr,
        easing: svFuncRiseEase,
      },
      {
        kind: 'transition',
        v0: peakSv,
        v1: globalBaseSv,
        durStr,
        easing: svFuncFallEase,
      },
    ];
  };

  // Case 2: Fixed-second or non-integer-div slot with pulses
  if (slot.fixedSlotSec !== null || slot.wholeNum === null || slot.wholeDen === null) {
    const totalSec = slot.slotDurationSec;
    const targetPulseSec = 240 / (slot.bpm * maxDiv);
    const leadTicks = hasFront
      ? funcPulseSlots
      : hasSlidePairFunc
      ? funcPulseSlots
      : hasSlideNoFunc
      ? 1
      : 0;
    const backTicks = hasBack ? funcPulseSlots : 0;
    const needSlots = Math.max(
      2,
      leadTicks + backTicks + ((hasSlideNoFunc || slideFuncNeedsTrailingOff) && !hasFront && !hasBack ? 1 : 0)
    );
    const maxSinglePulse = totalSec / needSlots;
    const pulseSec = Math.min(maxSinglePulse, targetPulseSec);
    const freezeSec = Math.max(0, totalSec - (leadTicks + backTicks) * pulseSec);
    const pulseDurStr = `#${formatCleanNum(pulseSec)}`;

    let curT = slot.startTime;
    let bodyPlaced = false;
    let slideOffPending = hasSlideNoFunc || slideFuncNeedsTrailingOff;
    const slidePair = hasSlidePairFunc ? makeSlidePairPresets(pulseSec, pulseDurStr) : null;

    if (leadTicks > 0) {
      const frontPresets: AqPresetSubslotSv[] = hasFront
        ? makeJumpPresets(frontJump, pulseSec, pulseDurStr)
        : Array.from({ length: leadTicks }, () => baseConstPreset);
      if (hasFront) state.pulseCount++;
      for (let k = 0; k < leadTicks; k++) {
        const nextT = curT + pulseSec;
        const slideP: AqPresetSubslotSv | null =
          slidePair && k < slidePair.length
            ? slidePair[k]
            : hasSlideNoFunc && k === 0
            ? slideConstOnPreset
            : (hasSlideNoFunc || slideFuncNeedsTrailingOff) && k >= 1 && slideOffPending
            ? ((slideOffPending = false), slideConstOffPreset)
            : !bodyPlaced
            ? singleSlideFuncPreset
            : null;
        const head = `${bodyPlaced ? '' : inlineBpmPrefix}${emitFixedPrefix(pulseSec)}${buildSubslotSvTags(
          frontPresets[k],
          curT,
          nextT,
          pulseDurStr,
          slideP
        )}`;
        items.push(`${head}${bodyPlaced ? '' : slot.bodyContent},`);
        bodyPlaced = true;
        curT = nextT;
      }
    }

    if (freezeSec > 1e-6) {
      const nextT = curT + freezeSec;
      const freezeDurStr = `#${formatCleanNum(freezeSec)}`;
      const slideP: AqPresetSubslotSv | null = slideOffPending
        ? ((slideOffPending = false), slideConstOffPreset)
        : !bodyPlaced && singleSlideFuncPreset
        ? singleSlideFuncPreset
        : getFixedFreezeSlidePreset(curT, nextT);
      const head = `${bodyPlaced ? '' : inlineBpmPrefix}${emitFixedPrefix(freezeSec)}${buildSubslotSvTags(
        baseConstPreset,
        curT,
        nextT,
        freezeDurStr,
        slideP
      )}`;
      items.push(`${head}${bodyPlaced ? '' : slot.bodyContent},`);
      bodyPlaced = true;
      curT = nextT;
    }

    if (backTicks > 0) {
      const backPresets = makeJumpPresets(backJump, pulseSec, pulseDurStr);
      const fixedBackSlidePresets = getFixedBackPulseSlidePresets(
        curT,
        curT + backTicks * pulseSec,
        pulseSec,
        pulseDurStr
      );
      state.pulseCount++;
      for (let k = 0; k < backTicks; k++) {
        const nextT = curT + pulseSec;
        const slideP: AqPresetSubslotSv | null = fixedBackSlidePresets
          ? fixedBackSlidePresets[k]
          : slideOffPending
          ? ((slideOffPending = false), slideConstOffPreset)
          : !bodyPlaced && singleSlideFuncPreset
          ? singleSlideFuncPreset
          : getFixedFreezeSlidePreset(curT, nextT);
        const head = `${bodyPlaced ? '' : inlineBpmPrefix}${emitFixedPrefix(pulseSec)}${buildSubslotSvTags(
          backPresets[k],
          curT,
          nextT,
          pulseDurStr,
          slideP
        )}`;
        items.push(`${head}${bodyPlaced ? '' : slot.bodyContent},`);
        bodyPlaced = true;
        curT = nextT;
      }
    }
    return items;
  }

  // Case 3: Exact rational `wNum / wDen` with leading, trailing, and/or slide pulses
  const wNum = slot.wholeNum;
  const wDen = slot.wholeDen;
  const leadTicks = hasFront
    ? funcPulseSlots
    : hasSlidePairFunc
    ? funcPulseSlots
    : hasSlideNoFunc
    ? 1
    : 0;
  const backTicks = hasBack ? funcPulseSlots : 0;
  const minTicksNeeded = Math.max(
    2,
    leadTicks + backTicks + ((hasSlideNoFunc || slideFuncNeedsTrailingOff) && !hasFront && !hasBack ? 1 : 0),
    leadTicks > 0 && backTicks > 0 && funcPulseSlots === 1 ? 3 : 0
  );

  let steps = 0;
  let pow2 = 1;
  while (wDen * pow2 * 2 <= maxDiv && steps < 14) {
    pow2 *= 2;
    steps++;
  }
  while (wNum * pow2 < minTicksNeeded && steps < 16) {
    pow2 *= 2;
    steps++;
    if (wDen * pow2 > maxDiv) {
      state.exceededMaxDivWarning = true;
    }
  }
  const pulseDiv = wDen * pow2;
  state.maxUsedPulseDiv = Math.max(state.maxUsedPulseDiv, pulseDiv);
  const pulseDt = 240 / (slot.bpm * pulseDiv);
  const pulseDurStr = `${formatCleanNum(pulseDiv)}:1`;

  const totalTicks = wNum * pow2;
  const midTicks = totalTicks - leadTicks - backTicks;

  const midDivs: number[] = [];
  if (midTicks > 0) {
    const unitList: Array<{ unit: number; div: number }> = [];
    let u = 1;
    let d = pulseDiv;
    unitList.push({ unit: u, div: d });
    while (d % 2 === 0 && d > 1) {
      d /= 2;
      u *= 2;
      unitList.push({ unit: u, div: d });
    }
    let rem = midTicks;
    for (let idx = unitList.length - 1; idx >= 0 && rem > 0; idx--) {
      while (rem >= unitList[idx].unit) {
        midDivs.push(unitList[idx].div);
        rem -= unitList[idx].unit;
      }
    }
    // Front-only or slide-only lead pulse (no back pulse): ascending duration ({64},{32},...{8})
    if (leadTicks > 0 && backTicks === 0) {
      midDivs.reverse();
    }
  }

  let curT = slot.startTime;
  let bodyPlaced = false;
  let slideOffPending = hasSlideNoFunc || slideFuncNeedsTrailingOff;
  const slidePair = hasSlidePairFunc ? makeSlidePairPresets(pulseDt, pulseDurStr) : null;

  if (leadTicks > 0) {
    const frontPresets: AqPresetSubslotSv[] = hasFront
      ? makeJumpPresets(frontJump, pulseDt, pulseDurStr)
      : Array.from({ length: leadTicks }, () => baseConstPreset);
    if (hasFront) state.pulseCount++;
    for (let k = 0; k < leadTicks; k++) {
      const nextT = curT + pulseDt;
      const slideP: AqPresetSubslotSv | null =
        slidePair && k < slidePair.length
          ? slidePair[k]
          : hasSlideNoFunc && k === 0
          ? slideConstOnPreset
          : (hasSlideNoFunc || slideFuncNeedsTrailingOff) && k >= 1 && slideOffPending
          ? ((slideOffPending = false), slideConstOffPreset)
          : !bodyPlaced
          ? singleSlideFuncPreset
          : null;
      const head = `${bodyPlaced ? '' : inlineBpmPrefix}${emitDivPrefix(pulseDiv)}${buildSubslotSvTags(
        frontPresets[k],
        curT,
        nextT,
        pulseDurStr,
        slideP
      )}`;
      items.push(`${head}${bodyPlaced ? '' : slot.bodyContent},`);
      bodyPlaced = true;
      curT = nextT;
    }
  }

  for (let m = 0; m < midDivs.length; m++) {
    const d = midDivs[m];
    const segDt = 240 / (slot.bpm * d);
    const nextT = curT + segDt;
    const slideP: AqPresetSubslotSv | null = slideOffPending
      ? ((slideOffPending = false), slideConstOffPreset)
      : !bodyPlaced && singleSlideFuncPreset
      ? singleSlideFuncPreset
      : getFixedFreezeSlidePreset(curT, nextT);
    const head = `${bodyPlaced ? '' : inlineBpmPrefix}${emitDivPrefix(d)}${buildSubslotSvTags(
      baseConstPreset,
      curT,
      nextT,
      `${formatCleanNum(d)}:1`,
      slideP
    )}`;
    items.push(`${head}${bodyPlaced ? '' : slot.bodyContent},`);
    bodyPlaced = true;
    curT = nextT;
  }

  if (backTicks > 0) {
    const backPresets = makeJumpPresets(backJump, pulseDt, pulseDurStr);
    const fixedBackSlidePresets = getFixedBackPulseSlidePresets(
      curT,
      curT + backTicks * pulseDt,
      pulseDt,
      pulseDurStr
    );
    state.pulseCount++;
    for (let k = 0; k < backTicks; k++) {
      const nextT = curT + pulseDt;
      const slideP: AqPresetSubslotSv | null = fixedBackSlidePresets
        ? fixedBackSlidePresets[k]
        : slideOffPending
        ? ((slideOffPending = false), slideConstOffPreset)
        : !bodyPlaced && singleSlideFuncPreset
        ? singleSlideFuncPreset
        : getFixedFreezeSlidePreset(curT, nextT);
      const head = `${bodyPlaced ? '' : inlineBpmPrefix}${emitDivPrefix(pulseDiv)}${buildSubslotSvTags(
        backPresets[k],
        curT,
        nextT,
        pulseDurStr,
        slideP
      )}`;
      items.push(`${head}${bodyPlaced ? '' : slot.bodyContent},`);
      bodyPlaced = true;
      curT = nextT;
    }
  }

  return items;
}

const AQ_SECTION_COLOR_RE = /^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/;

interface AqStreamSegment {
  kind: 'main' | 'single_stream' | 'multi_stream' | 'literal';
  text: string;
}

function splitAqSourceByNoteStreams(source: string): AqStreamSegment[] | null {
  const normalized = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.includes('@')) return null;

  const lines = normalized.split('\n');
  const segments: AqStreamSegment[] = [];
  let mainBuf: string[] = [];
  let inMultiStream = false;
  let multiBuf: string[] = [];
  let inBlockComment = false;
  let foundAnyStreamOrMarker = false;

  const flushMain = () => {
    if (mainBuf.length > 0) {
      const joined = mainBuf.join('\n');
      if (joined.trim()) segments.push({ kind: 'main', text: joined });
      mainBuf = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (inBlockComment) {
      (inMultiStream ? multiBuf : mainBuf).push(rawLine);
      if (rawLine.includes('*|')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('|*') && !rawLine.includes('*|', rawLine.indexOf('|*') + 2)) {
      inBlockComment = true;
      (inMultiStream ? multiBuf : mainBuf).push(rawLine);
      continue;
    }

    if (inMultiStream) {
      if (trimmed === '*@') {
        segments.push({ kind: 'multi_stream', text: multiBuf.join('\n') });
        multiBuf = [];
        inMultiStream = false;
        continue;
      }
      multiBuf.push(rawLine);
      continue;
    }

    if (trimmed === '@*') {
      foundAnyStreamOrMarker = true;
      flushMain();
      inMultiStream = true;
      multiBuf = [];
      continue;
    }

    const secMatch = trimmed.match(AQ_SECTION_COLOR_RE);
    if (secMatch && secMatch[0].length === trimmed.length) {
      foundAnyStreamOrMarker = true;
      flushMain();
      segments.push({ kind: 'literal', text: trimmed });
      continue;
    }

    if (trimmed.startsWith('@') && !secMatch) {
      foundAnyStreamOrMarker = true;
      flushMain();
      segments.push({ kind: 'single_stream', text: trimmed.slice(1).trimStart() });
      continue;
    }

    mainBuf.push(rawLine);
  }

  if (inMultiStream && multiBuf.length > 0) {
    segments.push({ kind: 'multi_stream', text: multiBuf.join('\n') });
  }
  flushMain();

  return foundAnyStreamOrMarker ? segments : null;
}

function trackLastBpmDiv(text: string, curBpm: number, curDiv: number): { bpm: number; div: number } {
  let bpm = curBpm;
  let div = curDiv;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '|' && text[i + 1] === '*') {
      const end = text.indexOf('*|', i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (ch === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      i = nl === -1 ? text.length : nl + 1;
      continue;
    }
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
    }
    if (ch === '(') {
      const close = text.indexOf(')', i + 1);
      if (close !== -1) {
        const v = Number(text.slice(i + 1, close).trim());
        if (Number.isFinite(v) && v > 0) bpm = v;
        i = close + 1;
        continue;
      }
    }
    if (ch === '{') {
      const close = text.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = text.slice(i + 1, close).trim();
        if (!inner.startsWith('#')) {
          const d = Number(inner);
          if (Number.isFinite(d) && d > 0) div = d;
        }
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return { bpm, div };
}

export function convertChartToAqSv(
  cfg: AqConvertConfig,
  baseRingSpeed = 7.5
): GenerationResult {
  const streamSegments = splitAqSourceByNoteStreams(cfg.sourceChart);
  if (streamSegments) {
    const fallbackBpm = Math.max(1, Number(cfg.fallbackBpm) || 120);
    const fallbackDiv = Math.max(1, Math.round(Number(cfg.fallbackDiv) || 8));
    const precision = Math.max(0, Math.min(6, Math.round(cfg.precision)));
    const sourceReport = getCachedAqSourceReport(cfg.sourceChart);
    if (sourceReport.hasErrors) {
      const firstErr = sourceReport.issues.find((it) => it.severity === 'error')?.message;
      return {
        ok: false,
        allValid: false,
        errorMessage: firstErr ? `待转换谱面存在语法错误：${firstErr}` : '待转换谱面存在语法错误',
        formulaErrors: {},
        outputText: '',
        renderedChunks: [],
        samples: [],
        sampleCount: 0,
        precision,
        charCount: 0,
        validations: [],
        hasOutOfBounds: false,
        oobSpans: [],
        alphaTemplateReport: sourceReport,
        alphaOutputReport: null,
        hoistedBpm: fallbackBpm,
        hoistedDiv: fallbackDiv,
      };
    }

    let runningBpm = fallbackBpm;
    let runningDiv = fallbackDiv;
    let runningMainSvEvents: SourceSvEvent[] = [];
    const outBlocks: string[] = [];
    let totalSamples = 0;
    let firstBpm: number | null = null;
    let firstDiv: number | null = null;
    let anySourceSvMultiplied = false;

    for (const seg of streamSegments) {
      if (seg.kind === 'literal') {
        outBlocks.push(seg.text);
        continue;
      }
      if (!seg.text.trim()) continue;
      const isOverlay = seg.kind !== 'main';
      const subOut = convertSingleStreamToAqSvInternal(
        { ...cfg, sourceChart: seg.text, fallbackBpm: runningBpm, fallbackDiv: runningDiv },
        baseRingSpeed,
        isOverlay ? [] : runningMainSvEvents,
        isOverlay
      );
      const subRes = subOut.result;
      if (!subRes.ok) {
        if (seg.kind === 'main') {
          const next = trackLastBpmDiv(seg.text, runningBpm, runningDiv);
          runningBpm = next.bpm;
          runningDiv = next.div;
        }
        outBlocks.push(
          seg.kind === 'single_stream'
            ? `@${seg.text}`
            : seg.kind === 'multi_stream'
            ? `@*\n${seg.text}\n*@`
            : seg.text
        );
        continue;
      }
      totalSamples += subRes.sampleCount;
      if (subOut.usedSourceSv) anySourceSvMultiplied = true;
      if (firstBpm === null && subRes.hoistedBpm !== null) firstBpm = subRes.hoistedBpm;
      if (firstDiv === null && subRes.hoistedDiv !== null) firstDiv = subRes.hoistedDiv;

      if (seg.kind === 'main') {
        const next = trackLastBpmDiv(seg.text, runningBpm, runningDiv);
        runningBpm = next.bpm;
        runningDiv = next.div;
        runningMainSvEvents = subOut.endingSvSnapshot;
        outBlocks.push(subRes.outputText);
      } else {
        const streamMaxChars = cfg.wrapMaxCharsPerLine > 0 ? cfg.wrapMaxCharsPerLine : 0;
        outBlocks.push(formatNoteStreamBlock(subRes.outputText, streamMaxChars));
      }
    }

    const outputText = outBlocks.join('\n');
    const alphaOutputReport = analyzeAlphaOutput(outputText);
    const multiValidations: Array<{ label: string; passed: boolean }> = [
      { label: `音符流分段: ${streamSegments.length} 段`, passed: true },
      {
        label: `最大分音 ≤{${Math.max(8, Math.min(8192, Math.round(Number(cfg.maxDiv) || 512)))}}`,
        passed: true,
      },
      {
        label: `间距 ${formatCleanNum(Math.max(0.05, Math.min(8, Number(cfg.noteSpacing) || 0.9)))}`,
        passed: true,
      },
    ];
    if (cfg.useSvFuncTransition) {
      const enR = cfg.svFuncEnableRise !== false || cfg.svFuncEnableFall === false;
      const enF = cfg.svFuncEnableFall !== false;
      multiValidations.push({
        label:
          enR && enF
            ? `SV函数过渡 (${cfg.svFuncRiseEase}/${cfg.svFuncFallEase})`
            : enR
            ? `SV函数过渡 (仅升速·${cfg.svFuncRiseEase})`
            : `SV函数过渡 (仅降速·${cfg.svFuncFallEase})`,
        passed: true,
      });
    }
    if (anySourceSvMultiplied) {
      multiValidations.push({
        label: cfg.sourceSvCombineMode === 'add' ? '已加法叠加原谱 SV' : '已乘法叠加原谱 SV',
        passed: true,
      });
    }
    return {
      ok: true,
      allValid: true,
      formulaErrors: {},
      outputText,
      renderedChunks: outBlocks,
      samples: [],
      sampleCount: totalSamples,
      precision,
      charCount: outputText.length,
      validations: multiValidations,
      hasOutOfBounds: false,
      oobSpans: [],
      alphaTemplateReport: sourceReport,
      alphaOutputReport,
      hoistedBpm: firstBpm ?? fallbackBpm,
      hoistedDiv: firstDiv ?? fallbackDiv,
    };
  }

  return convertSingleStreamToAqSvInternal(cfg, baseRingSpeed, [], false).result;
}

function rewriteLastAqSvTagForRestore(
  tag: string,
  targets: QuickNoteTarget[],
  sourceSvTimeline: SourceSvTimeline,
  endTimeSec: number,
  precision: number,
  useSvFuncTransition: boolean
): string {
  const getRestoreValStr = (tg: string): string => {
    const mult = sourceSvTimeline.hasAnySv
      ? evaluateSourceSvScalar(sourceSvTimeline, tg, endTimeSec)
      : 1;
    return formatCleanNum(Number(formatNumericValue(mult, precision)));
  };

  if (!useSvFuncTransition) {
    if (targets.length === 0) {
      return `<SV*${getRestoreValStr('')}>`;
    }
    return `<SV*${targets.map((tg) => `${tg}=${getRestoreValStr(tg)}`).join(',')}>`;
  }

  // In SV function transition mode, smoothly land the final falling transition onto restoreVal
  const rewriteExpr = (expr: string, restoreStr: string): string => {
    const trimmed = expr.trim();
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      const inner = trimmed.slice(1, -1);
      const parts = inner.split(',');
      if (parts.length >= 4) {
        if (Math.abs(Number(parts[0]) - Number(restoreStr)) < 1e-6) {
          return restoreStr;
        }
        parts[1] = restoreStr;
        return `(${parts.join(',')})`;
      }
    }
    return restoreStr;
  };

  const inner = tag.slice(1, -1);
  const starIdx = inner.indexOf('*');
  if (starIdx <= 0) return buildSvTag(targets, getRestoreValStr(''));
  const body = inner.slice(starIdx + 1).trim();

  // Split top-level entries
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '(') depth++;
    else if (c === ')' && depth > 0) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(body.slice(start).trim());

  const rewritten = parts.map((p) => {
    const eq = p.indexOf('=');
    if (eq > 0 && !p.startsWith('(')) {
      const tg = p.slice(0, eq).trim().toLowerCase();
      const val = p.slice(eq + 1).trim();
      return `${tg}=${rewriteExpr(val, getRestoreValStr(tg))}`;
    }
    return rewriteExpr(p, getRestoreValStr(''));
  });
  return `<SV*${rewritten.join(',')}>`;
}

function convertSingleStreamToAqSvInternal(
  cfg: AqConvertConfig,
  baseRingSpeed = 7.5,
  initialSvEvents: ReadonlyArray<SourceSvEvent> = [],
  isOverlayStream = false
): {
  result: GenerationResult;
  endingSvSnapshot: SourceSvEvent[];
  usedSourceSv: boolean;
} {
  const fallbackBpm = Math.max(1, Number(cfg.fallbackBpm) || 120);
  const fallbackDiv = Math.max(1, Math.round(Number(cfg.fallbackDiv) || 8));
  const maxDiv = Math.max(8, Math.min(8192, Math.round(Number(cfg.maxDiv) || 512)));
  const noteSpacing = Math.max(0.05, Math.min(8, Number(cfg.noteSpacing) || 0.9));
  const precision = Math.max(0, Math.min(6, Math.round(cfg.precision)));
  const globalBaseSv = Number.isFinite(cfg.globalBaseSv) ? cfg.globalBaseSv : 0;
  const useSvFuncTransition = Boolean(cfg.useSvFuncTransition);
  const svFuncEnableRise = cfg.svFuncEnableRise !== false || cfg.svFuncEnableFall === false;
  const svFuncEnableFall = cfg.svFuncEnableFall !== false;
  const svFuncRiseEase = (cfg.svFuncRiseEase || 'linear').trim().toLowerCase();
  const svFuncFallEase = (cfg.svFuncFallEase || 'linear').trim().toLowerCase();
  const vEff = toViewNoteSpeed(baseRingSpeed);

  const isFixedMode = Boolean(cfg.fixedIntervalEnabled);
  const fixedIntervalParsed = isFixedMode
    ? parseAqFixedIntervalExpr(cfg.fixedIntervalExpr)
    : null;
  const effectiveTargets: QuickNoteTarget[] = isFixedMode ? [] : cfg.targets;

  const distRatio = isFixedMode
    ? 1
    : cfg.nearestDistMode === 'zero'
    ? 0
    : cfg.nearestDistMode === 'custom'
    ? Number.isFinite(cfg.nearestDistRatio)
      ? cfg.nearestDistRatio
      : 1
    : 1;

  const makeErr = (msg: string): {
    result: GenerationResult;
    endingSvSnapshot: SourceSvEvent[];
    usedSourceSv: boolean;
  } => ({
    result: {
      ok: false,
      allValid: false,
      errorMessage: msg,
      formulaErrors: {},
      outputText: '',
      renderedChunks: [],
      samples: [],
      sampleCount: 0,
      precision,
      charCount: 0,
      validations: [],
      hasOutOfBounds: false,
      oobSpans: [],
      alphaTemplateReport: null,
      alphaOutputReport: null,
      hoistedBpm: fallbackBpm,
      hoistedDiv: fallbackDiv,
    },
    endingSvSnapshot: [...initialSvEvents],
    usedSourceSv: false,
  });

  if (!cfg.sourceChart.trim()) {
    return makeErr('请输入需要转换的谱面段落（例如 {8}1,2,3,4,）');
  }

  if (isFixedMode && !fixedIntervalParsed) {
    return makeErr('请输入有效的固定间隔时长（例如 8:1、4:1 或秒数 0.5）');
  }

  const sourceReport = getCachedAqSourceReport(cfg.sourceChart);
  if (sourceReport.hasErrors) {
    const firstErr = sourceReport.issues.find((it) => it.severity === 'error')?.message;
    const err = makeErr(
      firstErr ? `待转换谱面存在语法错误：${firstErr}` : '待转换谱面存在语法错误'
    );
    err.result.alphaTemplateReport = sourceReport;
    return err;
  }

  const { slots, firstExplicitBpm, firstExplicitDiv, sourceSvTimeline } = parseSourceSlotsForAq(
    cfg.sourceChart,
    fallbackBpm,
    fallbackDiv,
    effectiveTargets,
    initialSvEvents
  );

  if (slots.length === 0) {
    return makeErr('未识别到带逗号 `,` 的有效谱面拍位，请确认输入段落以逗号分隔');
  }

  const {
    workSlots,
    hasTrailingEndEvent,
    usedApproxTail,
    activeSlideWindows,
    skippedShortSlides,
  } = buildAqWorkSlots(slots, cfg, maxDiv, fixedIntervalParsed);
  const noteCount = workSlots.filter((s) => s.hasNote).length;
  const chartEndTime = workSlots.length > 0 ? workSlots[workSlots.length - 1].endTime : 0;

  // Locate all SV event slot indices (real notes/group heads + Hold tail / Slide start, OR fixed-interval boundaries)
  const eventIndices: number[] = [];
  for (let i = 0; i < workSlots.length; i++) {
    if (workSlots[i].hasSvEvent) eventIndices.push(i);
  }
  const lastEventSlotIdx = eventIndices.length > 0 ? eventIndices[eventIndices.length - 1] : -1;
  const includeFinalSlotPulse =
    eventIndices.length > 0 &&
    (hasTrailingEndEvent || workSlots[workSlots.length - 1].hasNote);

  // Build ordered event intervals [startIdx, endIdx) for spacing & front/back jump allocation
  interface EventInterval {
    startIdx: number;
    endIdx: number; // exclusive
    gapSec: number;
    isLeadingRest: boolean;
  }
  const intervals: EventInterval[] = [];
  if (isFixedMode) {
    const fixedBoundaries: number[] = [];
    for (const idx of eventIndices) {
      if (idx > 0) fixedBoundaries.push(idx);
    }
    if (hasTrailingEndEvent) fixedBoundaries.push(workSlots.length);
    let prevIdx = 0;
    for (const endIdx of fixedBoundaries) {
      if (endIdx > prevIdx) {
        const endTime = endIdx < workSlots.length ? workSlots[endIdx].startTime : chartEndTime;
        intervals.push({
          startIdx: prevIdx,
          endIdx,
          gapSec: Math.max(1e-6, endTime - workSlots[prevIdx].startTime),
          isLeadingRest: false,
        });
        prevIdx = endIdx;
      }
    }
  } else if (eventIndices.length > 0) {
    if (eventIndices[0] > 0) {
      intervals.push({
        startIdx: 0,
        endIdx: eventIndices[0],
        gapSec: Math.max(1e-6, workSlots[eventIndices[0]].startTime - workSlots[0].startTime),
        isLeadingRest: true,
      });
    }
    for (let e = 0; e < eventIndices.length - 1; e++) {
      const a = eventIndices[e];
      const b = eventIndices[e + 1];
      intervals.push({
        startIdx: a,
        endIdx: b,
        gapSec: Math.max(1e-6, workSlots[b].startTime - workSlots[a].startTime),
        isLeadingRest: false,
      });
    }
    if (includeFinalSlotPulse) {
      const a = lastEventSlotIdx;
      const endT = workSlots[workSlots.length - 1].endTime;
      intervals.push({
        startIdx: a,
        endIdx: workSlots.length,
        gapSec: Math.max(1e-6, endT - workSlots[a].startTime),
        isLeadingRest: false,
      });
    }
  }

  // Median gap for proportional mode (keeps identical spacing when all gaps are equal)
  const refGapSec = (() => {
    const gaps = intervals.map((iv) => iv.gapSec);
    if (gaps.length === 0) return 0.25;
    const sorted = [...gaps].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  })();

  // Assign per-slot frontJump (at slot start) and backJump (at slot end)
  const frontJumpBySlot = new Float64Array(workSlots.length);
  const backJumpBySlot = new Float64Array(workSlots.length);
  const fixedIntervalMetaBySlot: Array<{ prevPulseTime: number; intervalGapSec: number } | null> =
    new Array(workSlots.length).fill(null);

  for (const iv of intervals) {
    const jumpRadius =
      cfg.spacingMode === 'proportional'
        ? noteSpacing * (iv.gapSec / Math.max(1e-6, refGapSec))
        : noteSpacing;
    if (iv.isLeadingRest) {
      backJumpBySlot[iv.endIdx - 1] += distRatio * jumpRadius;
    } else {
      frontJumpBySlot[iv.startIdx] += (1 - distRatio) * jumpRadius;
      backJumpBySlot[iv.endIdx - 1] += distRatio * jumpRadius;
    }
    if (isFixedMode) {
      const prevPulseTime = workSlots[iv.startIdx].startTime;
      for (let sIdx = iv.startIdx; sIdx < iv.endIdx; sIdx++) {
        fixedIntervalMetaBySlot[sIdx] = { prevPulseTime, intervalGapSec: iv.gapSec };
      }
    }
  }

  const slideFuncDurStr = maxDiv % 2 === 0 ? `${maxDiv / 2}:1` : `${maxDiv}:2`;
  const slotGroups: Array<{
    leadingBpmLine: string | null;
    breakBefore: boolean;
    items: string[];
  }> = [];

  const emitState: AqEmitState = {
    svIsBase: false,
    fixedSlideModeState: 'unset',
    lastEmittedDiv: null,
    lastEmittedFixed: null,
    maxUsedPulseDiv: 0,
    maxSvVal: -Infinity,
    minSvVal: Infinity,
    pulseCount: 0,
    exceededMaxDivWarning: false,
    channelState: new Map(),
  };

  // Sort activeSlideWindows once by tLaunch so per-slot overlap lookup is O(1) amortized
  const sortedSlideWindows =
    isFixedMode && cfg.fixedIntervalApplyToSlide && activeSlideWindows.length > 0
      ? [...activeSlideWindows].sort((a, b) => a.tLaunch - b.tLaunch)
      : [];
  const activeWinQueue: FixedSlideWindow[] = [];
  let slideWinCursor = 0;

  for (let i = 0; i < workSlots.length; i++) {
    const slot = workSlots[i];
    let leadingBpmLine: string | null = null;
    let inlineBpmPrefix = '';
    if (!isOverlayStream && slot.bpmPrefix.length > 0) {
      if (i === 0) {
        leadingBpmLine = slot.bpmPrefix.join('');
      } else {
        inlineBpmPrefix = slot.bpmPrefix.join('');
      }
    }
    const breakBefore = i > 0 && (cfg.wrapPerNote ? slot.hasNote : slot.hadNewlineBefore);
    const meta = fixedIntervalMetaBySlot[i];
    let fixedSlideCtx: {
      windows: FixedSlideWindow[];
      prevPulseTime: number;
      intervalGapSec: number;
    } | null = null;
    if (sortedSlideWindows.length > 0) {
      while (
        slideWinCursor < sortedSlideWindows.length &&
        sortedSlideWindows[slideWinCursor].tLaunch <= slot.endTime + 1e-5
      ) {
        activeWinQueue.push(sortedSlideWindows[slideWinCursor++]);
      }
      // Evict windows that ended strictly before this slot starts
      let writeIdx = 0;
      for (let q = 0; q < activeWinQueue.length; q++) {
        if (activeWinQueue[q].tEnd >= slot.startTime - 1e-5) {
          activeWinQueue[writeIdx++] = activeWinQueue[q];
        }
      }
      activeWinQueue.length = writeIdx;
      if (activeWinQueue.length > 0 || emitState.fixedSlideModeState === 'base' || emitState.fixedSlideModeState === 'pulsed') {
        fixedSlideCtx = {
          windows: activeWinQueue,
          prevPulseTime: meta ? meta.prevPulseTime : slot.startTime,
          intervalGapSec: meta ? meta.intervalGapSec : slot.slotDurationSec,
        };
      }
    }

    const items = emitAqWorkSlotItems({
      slot,
      inlineBpmPrefix,
      frontJump: frontJumpBySlot[i],
      backJump: backJumpBySlot[i],
      maxDiv,
      vEff,
      precision,
      globalBaseSv,
      useSvFuncTransition,
      svFuncEnableRise,
      svFuncEnableFall,
      svFuncRiseEase,
      svFuncFallEase,
      targets: effectiveTargets,
      slideAdvanceNoFunc: isFixedMode ? false : cfg.slideAdvanceNoFunc,
      slideFuncDurStr,
      fixedSlideCtx,
      sourceSvTimeline,
      sourceSvCombineMode: cfg.sourceSvCombineMode === 'add' ? 'add' : 'multiply',
      state: emitState,
    });

    slotGroups.push({ leadingBpmLine, breakBefore, items });
  }

  // Restore final SV (1 × sourceSv_end) when restoreSvAtEnd is enabled
  if (cfg.restoreSvAtEnd) {
    const skipSlideOnly =
      (isFixedMode && cfg.fixedIntervalApplyToSlide) ||
      (!isFixedMode && (cfg.slideAdvanceBeatsPerMeasure > 0 || cfg.slideAdvanceOnOtherNotes));
    outer: for (let g = slotGroups.length - 1; g >= 0; g--) {
      const arr = slotGroups[g].items;
      for (let k = arr.length - 1; k >= 0; k--) {
        let searchFrom = arr[k].length;
        while (searchFrom > 0) {
          const idx = arr[k].lastIndexOf('<SV*', searchFrom - 1);
          if (idx === -1) break;
          const closeIdx = arr[k].indexOf('>', idx);
          if (closeIdx !== -1) {
            const tag = arr[k].slice(idx, closeIdx + 1);
            if (!(skipSlideOnly && tag.startsWith('<SV*slide='))) {
              const replacement = rewriteLastAqSvTagForRestore(
                tag,
                effectiveTargets,
                sourceSvTimeline,
                chartEndTime,
                precision,
                useSvFuncTransition
              );
              arr[k] = arr[k].slice(0, idx) + replacement + arr[k].slice(closeIdx + 1);
              break outer;
            }
          }
          searchFrom = idx;
        }
      }
    }
    // In fixed-interval + slide mode, also ensure the last slide SV tag lands cleanly on 1×sourceSv
    if (isFixedMode && cfg.fixedIntervalApplyToSlide && emitState.fixedSlideModeState !== 'unset' && emitState.fixedSlideModeState !== 'normal') {
      slideRestore: for (let g = slotGroups.length - 1; g >= 0; g--) {
        const arr = slotGroups[g].items;
        for (let k = arr.length - 1; k >= 0; k--) {
          const idx = arr[k].lastIndexOf('<SV*slide=');
          if (idx === -1) continue;
          const closeIdx = arr[k].indexOf('>', idx);
          if (closeIdx !== -1) {
            const tag = arr[k].slice(idx, closeIdx + 1);
            const replacement = rewriteLastAqSvTagForRestore(
              tag,
              ['slide'],
              sourceSvTimeline,
              chartEndTime,
              precision,
              useSvFuncTransition
            );
            arr[k] = arr[k].slice(0, idx) + replacement + arr[k].slice(closeIdx + 1);
            break slideRestore;
          }
        }
      }
    }
  }

  // Assemble logical lines (per-note or original newlines), then apply optional maxCharsPerLine wrapping within each line
  const maxChars = Math.max(0, Math.round(Number(cfg.wrapMaxCharsPerLine) || 0));
  const preserveItems = cfg.wrapPreserveItems !== false;
  const wrapLineItems = (lineItems: string[]): string[] => {
    if (lineItems.length === 0) return [];
    if (maxChars <= 0) return [lineItems.join('')];
    if (!preserveItems) {
      const joined = lineItems.join('');
      const out: string[] = [];
      for (let p = 0; p < joined.length; p += maxChars) {
        out.push(joined.slice(p, p + maxChars));
      }
      return out;
    }
    const out: string[] = [];
    let cur = '';
    for (const it of lineItems) {
      if (cur.length > 0 && cur.length + it.length > maxChars) {
        out.push(cur);
        cur = it;
      } else {
        cur += it;
      }
    }
    if (cur.length > 0) out.push(cur);
    return out;
  };

  const finalLines: string[] = [];
  let currentLineItems: string[] = [];
  for (const grp of slotGroups) {
    if (grp.leadingBpmLine) {
      if (currentLineItems.length > 0) {
        finalLines.push(...wrapLineItems(currentLineItems));
        currentLineItems = [];
      }
      finalLines.push(grp.leadingBpmLine);
    }
    if (grp.breakBefore && currentLineItems.length > 0) {
      finalLines.push(...wrapLineItems(currentLineItems));
      currentLineItems = [];
    }
    currentLineItems.push(...grp.items);
  }
  if (currentLineItems.length > 0) {
    finalLines.push(...wrapLineItems(currentLineItems));
  }

  const outChunks = slotGroups.map((g) => g.items.join(''));
  const outputText = finalLines.join('\n');

  const alphaOutputReport = analyzeAlphaOutput(outputText);
  if (emitState.exceededMaxDivWarning) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `原始谱面中存在大于最大分音 (${maxDiv}) 一半的分音，已自动倍频以保证瞬移脉冲生效`,
    });
    alphaOutputReport.hasWarnings = true;
  }
  if (usedApproxTail) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: isFixedMode
        ? `固定间隔无法在最大分音 (${maxDiv}) 内整除，已向下近似至最近拍位以保持音符时机准确`
        : `部分 Hold 时长或星星启动拍无法在最大分音 (${maxDiv}) 内整除，已向下近似至对应时刻前最近拍位以保持音符时机准确`,
    });
    alphaOutputReport.hasWarnings = true;
  }
  if (noteCount === 0 && !isFixedMode) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: '输入谱面段落中未检测到音符，未插入瞬移脉冲',
    });
    alphaOutputReport.hasWarnings = true;
  }

  const svLabel =
    emitState.pulseCount === 0 || !Number.isFinite(emitState.maxSvVal)
      ? '无脉冲'
      : Math.abs(emitState.maxSvVal - emitState.minSvVal) < 1e-3
      ? `${useSvFuncTransition ? '峰值' : ''}SV ${formatNumericValue(emitState.maxSvVal, precision)}`
      : `${useSvFuncTransition ? '峰值' : ''}SV ${formatNumericValue(emitState.minSvVal, precision)}~${formatNumericValue(emitState.maxSvVal, precision)}`;

  const validations: Array<{ label: string; passed: boolean }> = [
    { label: `音符: ${noteCount} 个 · 脉冲: ${emitState.pulseCount} 次`, passed: true },
    { label: `瞬移: ${svLabel} (≤{${emitState.maxUsedPulseDiv || maxDiv}})`, passed: true },
    { label: `间距 ${formatCleanNum(noteSpacing)}`, passed: true },
  ];
  if (isFixedMode) {
    validations.push({
      label: `固定间隔 ${cfg.fixedIntervalExpr.trim()}${
        cfg.fixedIntervalApplyToSlide
          ? activeSlideWindows.length > 0
            ? ` · Slide同步(${activeSlideWindows.length}条)`
            : skippedShortSlides > 0
            ? ` · 短Slide已自动跳过(${skippedShortSlides}条)`
            : ' · 含Slide'
          : ''
      }`,
      passed: true,
    });
  } else if (cfg.noteGroupSize > 1) {
    validations.push({
      label: `分组: 每 ${Math.round(cfg.noteGroupSize)} ${cfg.noteGroupIncludeEmptySlots ? '槽' : '音符'}`,
      passed: true,
    });
  }
  if (useSvFuncTransition) {
    validations.push({
      label:
        svFuncEnableRise && svFuncEnableFall
          ? `SV函数 (${svFuncRiseEase}→${svFuncFallEase})`
          : svFuncEnableRise
          ? `SV函数 (仅升速·${svFuncRiseEase})`
          : `SV函数 (仅降速·${svFuncFallEase})`,
      passed: true,
    });
  }
  if (Math.abs(globalBaseSv) > 1e-6) {
    validations.push({
      label: `全局SV ${globalBaseSv > 0 ? '+' : ''}${formatCleanNum(globalBaseSv)}`,
      passed: true,
    });
  }
  if (sourceSvTimeline.hasAnySv) {
    validations.push({
      label: cfg.sourceSvCombineMode === 'add' ? '已加法叠加原谱 SV' : '已乘法叠加原谱 SV',
      passed: true,
    });
  }

  return {
    result: {
      ok: true,
      allValid: true,
      formulaErrors: {},
      outputText,
      renderedChunks: outChunks,
      samples: [],
      sampleCount: workSlots.length,
      precision,
      charCount: outputText.length,
      validations,
      hasOutOfBounds: false,
      oobSpans: [],
      alphaTemplateReport: sourceReport,
      alphaOutputReport,
      hoistedBpm: firstExplicitBpm ?? fallbackBpm,
      hoistedDiv: firstExplicitDiv ?? fallbackDiv,
    },
    endingSvSnapshot: snapshotSourceSvAtTime(sourceSvTimeline, chartEndTime),
    usedSourceSv: sourceSvTimeline.hasAnySv,
  };
}
