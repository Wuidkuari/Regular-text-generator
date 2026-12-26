/**
 * Fake Note Overflow Fixer ("fake超界修复") — specialized MajdataViewAlpha tool.
 *
 * Problem solved:
 * In MajdataViewAlpha (`FakeNoteLifetime.cs` / `NoteDrop.cs`), fake notes (`<FAKE*True>`)
 * disable judgement and therefore stay visible for `MissWindow = 0.15s` past their normal
 * judge/tail/slide end time (flying past the judge ring for Taps/Stars, lingering at the
 * ring for Holds, or lingering after completion for Slides).
 *
 * Algorithm (Interval-Graph Stream Packing + Minimal-Subdivision Typed ALPHAV Restoration):
 * 1. Parse every existing stream (main stream + any `@` / `@* ... *@` overlay streams) into
 *    exact rational whole-note positions while extracting the chart's actual `SV`, `HS`
 *    (default 1), `SPAWN`, `DESTROY`, `BOUNCE`, `FAKE`, and `ALPHA`/`ALPHAV` states.
 * 2. Compute each note's exact `t_appear` (crossing APPEAR line using the user's View speed
 *    setting + chart HS/SV/SPAWN/DESTROY/BOUNCE), `t_hide` (normal judge/tail/slide end),
 *    and `t_expire = t_hide + 0.15s + 0.015s` (FakeNoteLifetime cutoff + 1-frame safety margin).
 * 3. Prefer typed `<ALPHAV*type=0>` (separating `star` from `slide,slidestar`) so hiding a
 *    fake note never hides unrelated note categories, and restore with `<ALPHAV*type=NULL>`
 *    (or exact continuation value/transition when a typed `ALPHAV` existed in source) so
 *    global `ALPHAV` commands & transition functions resume seamlessly.
 * 4. Keep all real notes anchored in their original stream. Pack conflicting fake notes
 *    (whose `[t_hide, t_expire]` overlaps another same-channel note's `[t_appear, t_hide)`)
 *    into the minimum number of parallel `@* ... *@` overlay streams, reusing an overlay
 *    stream whenever its prior fake notes have expired before the new note's `t_appear`.
 *    Compound star-slides (`1-5[8:1]`) split cleanly into `1$` and `1?-5[8:1]` if only
 *    one half is fake and conflicts.
 * 5. Place each `<ALPHAV*...>` restore inside `[t_expire, nextAppear)` at the earliest
 *    existing chart slot first (zero extra subdivisions), falling back to the coarsest clean
 *    musical subdivision (`{4}`, `{8}`, `{12}`, `{16}`, ...).
 * 6. Hoist the initial BPM to the very top of the output so all `@* ... *@` streams share it.
 */

import {
  analyzeAlphaOutput,
  findKnownAlphaTagEnd,
  formatNoteStreamBlock,
} from './alphaSyntax';
import { AqSourceMeta, inspectAqSourceMeta } from './aqConverter';
import { GenerationResult, WrapMode } from './generator';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  SPAWN_SCALE_DISTANCE,
  toViewNoteSpeed,
} from './noteMonitorSim';

/** Exact MajdataViewAlpha `NoteDrop.MissWindow` (0.15s) + generous frame safety margin */
export const FAKE_MISS_WINDOW_SEC = 0.15;
export const FAKE_SAFETY_MARGIN_SEC = 0.04;
export const FAKE_OVERFLOW_DURATION_SEC = FAKE_MISS_WINDOW_SEC + FAKE_SAFETY_MARGIN_SEC;
export const FAKE_TOUCH_SLIDE_OVERFLOW_DURATION_SEC = 0.30 + FAKE_SAFETY_MARGIN_SEC;

function getFakeOverflowDurationSec(kind: NoteBaseKind): number {
  if (kind === 'touch' || kind === 'touchhold' || kind === 'slide') {
    return FAKE_TOUCH_SLIDE_OVERFLOW_DURATION_SEC;
  }
  return FAKE_OVERFLOW_DURATION_SEC;
}

export interface FakeFixConfig {
  sourceChart: string;
  /** MajdataView ring speed setting (default 7.5; chart <HS*...> is read directly from chart) */
  viewRingSpeed: number;
  fallbackBpm: number;
  fallbackDiv: number;
  wrapMode: WrapMode;
  wrapEvery: number;
  wrapChars: number;
  wrapPreserveItems: boolean;
}

export const DEFAULT_FAKE_FIX_SOURCE_CHART =
  '(140)\n{8}<FAKE*TRUE>1,2,<FAKE*FALSE>3,4,5,6,7,8,';

export function createDefaultFakeFixConfig(): FakeFixConfig {
  return {
    sourceChart: DEFAULT_FAKE_FIX_SOURCE_CHART,
    viewRingSpeed: 7.5,
    fallbackBpm: 120,
    fallbackDiv: 16,
    wrapMode: 'items',
    wrapEvery: 0,
    wrapChars: 0,
    wrapPreserveItems: true,
  };
}

export function cloneFakeFixConfig(cfg: FakeFixConfig): FakeFixConfig {
  return { ...cfg };
}

export function areFakeFixConfigsEqual(a: FakeFixConfig, b: FakeFixConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function analyzeFakeFixSourceMeta(source: string): AqSourceMeta {
  return inspectAqSourceMeta(source);
}

// =========================================================================
// Exact Rational Whole-Note Arithmetic
// =========================================================================

interface Rat {
  n: number;
  d: number;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function rat(n: number, d = 1): Rat {
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return { n: 0, d: 1 };
  const sign = d < 0 ? -1 : 1;
  const nn = Math.round(n) * sign;
  const dd = Math.round(Math.abs(d));
  if (nn === 0) return { n: 0, d: 1 };
  const g = gcdInt(nn, dd);
  return { n: nn / g, d: dd / g };
}

function ratAdd(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

function ratSub(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d);
}

function ratCmp(a: Rat, b: Rat): number {
  const diff = a.n * b.d - b.n * a.d;
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}

function ratKey(r: Rat): string {
  return `${r.n}/${r.d}`;
}

function ratToNum(r: Rat): number {
  return r.n / r.d;
}

function formatNumClean(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Math.round(v * 10 ** digits) / 10 ** digits;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

// =========================================================================
// Helpers: Alpha Tag Parsing, Transitions & Simai Note Classification
// =========================================================================

interface ParsedTransition {
  from: number;
  to: number;
  durSec: number;
  fn: string;
  power?: number;
  startSec: number;
}

interface ParsedEffectRec {
  cmd: string;
  target: string; // '' = global, else lowercase target name
  rawTag: string;
  timeSec: number;
  pos: Rat;
  order: number;
  reset: boolean;
  numVal: number;
  boolVal: boolean;
  transition: ParsedTransition | null;
}

function splitBalancedCommas(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out;
}

function parseDurSecSimple(raw: string, bpm: number): number {
  const s = raw.trim();
  if (!s) return 0;
  const safeBpm = Math.max(1, bpm || 120);
  const wholeSec = 240 / safeBpm;
  if (s.startsWith('#')) {
    const v = Number(s.slice(1).trim());
    return Number.isFinite(v) && v >= 0 ? v : 0;
  }
  const hashIdx = s.indexOf('#');
  if (hashIdx > 0) {
    const cBpm = Number(s.slice(0, hashIdx).trim());
    if (Number.isFinite(cBpm) && cBpm > 0) {
      return parseDurSecSimple(s.slice(hashIdx + 1), cBpm);
    }
  }
  const colonM = s.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (colonM) {
    const den = Number(colonM[1]);
    const num = Number(colonM[2]);
    return den > 0 && Number.isFinite(num) && num >= 0 ? (num / den) * wholeSec : 0;
  }
  const numV = Number(s);
  return Number.isFinite(numV) && numV >= 0 ? numV : 0;
}

function parseSlideTimingSimple(raw: string, bpm: number): { waitSec: number; durSec: number } {
  const safeBpm = Math.max(1, bpm || 120);
  const defWait = 60 / safeBpm;
  const s = raw.trim();
  if (!s) return { waitSec: defWait, durSec: defWait };
  const dblIdx = s.indexOf('##');
  if (dblIdx >= 0) {
    const w = Number(s.slice(0, dblIdx).trim());
    return {
      waitSec: Number.isFinite(w) && w >= 0 ? w : defWait,
      durSec: parseDurSecSimple(s.slice(dblIdx + 2), safeBpm),
    };
  }
  if (s.startsWith('#')) {
    return { waitSec: defWait, durSec: parseDurSecSimple(s, safeBpm) };
  }
  const singleIdx = s.indexOf('#');
  if (singleIdx > 0) {
    const cBpm = Number(s.slice(0, singleIdx).trim());
    const effBpm = Number.isFinite(cBpm) && cBpm > 0 ? cBpm : safeBpm;
    return {
      waitSec: 60 / effBpm,
      durSec: parseDurSecSimple(s.slice(singleIdx + 1), effBpm),
    };
  }
  return { waitSec: defWait, durSec: parseDurSecSimple(s, safeBpm) };
}

function parseTransitionTuple(
  valStr: string,
  bpm: number,
  startSec: number
): ParsedTransition | null {
  const s = valStr.trim();
  if (!s.startsWith('(') || !s.endsWith(')')) return null;
  const parts = splitBalancedCommas(s.slice(1, -1));
  if (parts.length < 4) return null;
  const from = Number(parts[0]);
  const to = Number(parts[1]);
  const durSec = parseDurSecSimple(parts[2], bpm);
  const fn = parts[3].trim();
  const power = parts.length >= 5 ? Number(parts[4]) : undefined;
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(durSec > 0) || !fn) return null;
  return {
    from,
    to,
    durSec,
    fn,
    power: Number.isFinite(power) ? power : undefined,
    startSec,
  };
}

function evalEasingUnit(fn: string, uRaw: number, power = 2): number {
  const u = Math.max(0, Math.min(1, uRaw));
  const f = fn.toLowerCase();
  const p = Number.isFinite(power) && power > 0 ? power : 2;
  if (f === 'linear') return u;
  if (f === 'easein') return Math.pow(u, p);
  if (f === 'easeout') return 1 - Math.pow(1 - u, p);
  if (f === 'easeinout') {
    return u < 0.5 ? 0.5 * Math.pow(2 * u, p) : 1 - 0.5 * Math.pow(2 * (1 - u), p);
  }
  if (f === 'sinein') return 1 - Math.cos((u * Math.PI) / 2);
  if (f === 'sineout') return Math.sin((u * Math.PI) / 2);
  if (f === 'sineinout') return 0.5 * (1 - Math.cos(Math.PI * u));
  if (f === 'expoin') return u <= 0 ? 0 : Math.pow(2, 10 * (u - 1));
  if (f === 'expoout') return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u);
  if (f === 'expoinout') {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    return u < 0.5 ? 0.5 * Math.pow(2, 20 * u - 10) : 1 - 0.5 * Math.pow(2, -20 * u + 10);
  }
  if (f === 'circin') return 1 - Math.sqrt(Math.max(0, 1 - u * u));
  if (f === 'circout') return Math.sqrt(Math.max(0, 1 - (u - 1) * (u - 1)));
  if (f === 'smoothstep') return u * u * (3 - 2 * u);
  if (f === 'smootherstep') return u * u * u * (u * (u * 6 - 15) + 10);
  return u;
}

function evalTransitionAt(tr: ParsedTransition, t: number): number {
  if (tr.durSec <= 1e-6) return tr.to;
  const u = Math.max(0, Math.min(1, (t - tr.startSec) / tr.durSec));
  return tr.from + (tr.to - tr.from) * evalEasingUnit(tr.fn, u, tr.power);
}

// =========================================================================
// Note Token Parsing & Compound Star-Slide Splitting
// =========================================================================

type NoteBaseKind = 'tap' | 'hold' | 'star' | 'slide' | 'touch' | 'touchhold' | 'blockarea';

interface AnalyzedNoteAtom {
  rawToken: string;
  baseKind: NoteBaseKind;
  isBreak: boolean;
  isEach: boolean;
  isMine: boolean;
  isCompoundStarSlide: boolean;
  /** If compound star-slide (`1-5[8:1]`), exact split forms for star-only (`1$`) and headless slide (`1?-5[8:1]`) */
  starHeadOnlyToken?: string;
  headlessSlideToken?: string;
  isFakeHead?: boolean;
  isFakeSlide?: boolean;
  holdDurationSec: number;
  holdDurationWholeRat: Rat | null;
  slideWaitSec: number;
  slideDurationSec: number;
  slideEndOffsetWholeRat: Rat | null;
}

function parseExactColonRat(durRaw: string): Rat | null {
  const m = durRaw.trim().match(/^(\d+)\s*:\s*(\d+)$/);
  if (!m) return null;
  const den = Number(m[1]);
  const num = Number(m[2]);
  return den > 0 && num >= 0 ? rat(num, den) : null;
}

function extractNoteBrackets(tok: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < tok.length; i++) {
    if (tok[i] === '[' && tok[i - 1] !== '~') {
      const close = tok.indexOf(']', i + 1);
      if (close !== -1) {
        out.push(tok.slice(i + 1, close));
        i = close;
      }
    }
  }
  return out;
}

function analyzeSimaiNoteToken(
  tok: string,
  bpm: number,
  slotNoteCount: number
): AnalyzedNoteAtom | null {
  const trimmed = tok.trim();
  if (!trimmed || trimmed === 'E') return null;
  const clean = trimmed.replace(/~\[[^\]]*\]/g, '');
  const brackets = extractNoteBrackets(trimmed);

  // 1. BlockArea / NoiseZone (`XA1[4:1]`)
  if (/^X(?:[ABDE][1-8]|C[12]?)/.test(clean)) {
    const durSec = brackets[0] ? parseDurSecSimple(brackets[0], bpm) : 0;
    return {
      rawToken: trimmed,
      baseKind: 'blockarea',
      isBreak: false,
      isEach: slotNoteCount > 1,
      isMine: false,
      isCompoundStarSlide: false,
      holdDurationSec: durSec,
      holdDurationWholeRat: brackets[0] ? parseExactColonRat(brackets[0]) : null,
      slideWaitSec: 0,
      slideDurationSec: 0,
      slideEndOffsetWholeRat: null,
    };
  }

  // 2. Touch / TouchHold (`A1`, `C1h[4:1]`, `B1m`, etc.)
  if (/^[ABCDE]/.test(clean)) {
    const isHold = clean.includes('h');
    const isMine = clean.includes('m');
    const isBreak = clean.includes('b');
    const durSec = isHold && brackets[0] ? parseDurSecSimple(brackets[0], bpm) : 0;
    return {
      rawToken: trimmed,
      baseKind: isHold ? 'touchhold' : 'touch',
      isBreak,
      isEach: slotNoteCount > 1,
      isMine,
      isCompoundStarSlide: false,
      holdDurationSec: durSec,
      holdDurationWholeRat: isHold && brackets[0] ? parseExactColonRat(brackets[0]) : null,
      slideWaitSec: 0,
      slideDurationSec: 0,
      slideEndOffsetWholeRat: null,
    };
  }

  // 3. Ring note: Tap / Hold / Star / Slide
  const m = clean.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  if (!m) return null;
  const btn = m[1];
  const preMod = m[2] ?? '';
  const postMod = m[4] ?? '';
  const mods = preMod + postMod;
  const tail = m[5] ?? '';
  const hasSlidePath = /^(?:pp|qq|[-^v<>pqszVw])/.test(tail);

  if (hasSlidePath) {
    const isHeadless = mods.includes('?') || mods.includes('!');
    const isMineHead = mods.includes('m');
    const isBreakHead = mods.includes('b');
    let waitSec = 60 / Math.max(1, bpm || 120);
    let totalSlideDur = 0;
    let exactWaitPlusDurRat: Rat | null = null;

    // Properly handle parallel `*` branches (`5-3[16:1]b*v2[16:1]b`): sum sequential chain brackets
    // inside each branch, then take the MAXIMUM end time across `*`-separated parallel branches!
    const pathStartIdxTmp = trimmed.search(/(?:pp|qq|[-^v<>pqszVw])/);
    const tailForBranches = pathStartIdxTmp > 0 ? trimmed.slice(pathStartIdxTmp) : tail;
    const rawBranches: string[] = [];
    {
      let cur = '';
      let depth = 0;
      for (let bi = 0; bi < tailForBranches.length; bi++) {
        const ch = tailForBranches[bi];
        if (ch === '[') depth++;
        else if (ch === ']' && depth > 0) depth--;
        else if (ch === '*' && depth === 0) {
          rawBranches.push(cur);
          cur = '';
          continue;
        }
        cur += ch;
      }
      rawBranches.push(cur);
    }

    let bestEndSec = -1;
    let bestExactRat: Rat | null = null;
    let allBranchesExact = true;

    for (const brStr of rawBranches) {
      const brBrackets = extractNoteBrackets(brStr);
      if (brBrackets.length === 0) continue;
      const first = parseSlideTimingSimple(brBrackets[0], bpm);
      const bWait = first.waitSec;
      let bDur = first.durSec;
      for (let k = 1; k < brBrackets.length; k++) {
        bDur += parseSlideTimingSimple(brBrackets[k], bpm).durSec;
      }
      const bTotal = bWait + bDur;

      let bExact: Rat | null = null;
      if (!brBrackets[0].includes('#')) {
        let acc = rat(1, 4);
        let ok = true;
        for (const br of brBrackets) {
          const r = parseExactColonRat(br);
          if (!r) {
            ok = false;
            break;
          }
          acc = ratAdd(acc, r);
        }
        if (ok) bExact = acc;
      }
      if (!bExact) allBranchesExact = false;

      if (bTotal > bestEndSec) {
        bestEndSec = bTotal;
        waitSec = bWait;
        totalSlideDur = bDur;
        bestExactRat = bExact;
      }
    }
    if (allBranchesExact && bestExactRat) {
      exactWaitPlusDurRat = bestExactRat;
    }

    if (isHeadless) {
      return {
        rawToken: trimmed,
        baseKind: 'slide',
        isBreak: /(?:^|\])b|b(?:\[|$)/.test(tail),
        isEach: slotNoteCount > 1,
        isMine: tail.includes('m'),
        isCompoundStarSlide: false,
        holdDurationSec: 0,
        holdDurationWholeRat: null,
        slideWaitSec: waitSec,
        slideDurationSec: totalSlideDur,
        slideEndOffsetWholeRat: exactWaitPlusDurRat,
      };
    }

    // Compound star-slide: build clean split tokens (`1$` + `1?-5[8:1]`) in case only one half needs offloading
    const pathStartIdx = trimmed.search(/(?:pp|qq|[-^v<>pqszVw])/);
    const headRaw = pathStartIdx > 0 ? trimmed.slice(0, pathStartIdx) : `${btn}${preMod}`;
    const tailRaw = pathStartIdx > 0 ? trimmed.slice(pathStartIdx) : tail;
    const starHeadOnly = headRaw.includes('$') ? headRaw : `${headRaw}$`;
    const headlessSlide = `${btn}${mods.includes('d') ? 'd' : ''}?${tailRaw}`;

    return {
      rawToken: trimmed,
      baseKind: 'star',
      isBreak: isBreakHead,
      isEach: slotNoteCount > 1,
      isMine: isMineHead,
      isCompoundStarSlide: true,
      starHeadOnlyToken: starHeadOnly,
      headlessSlideToken: headlessSlide,
      holdDurationSec: 0,
      holdDurationWholeRat: null,
      slideWaitSec: waitSec,
      slideDurationSec: totalSlideDur,
      slideEndOffsetWholeRat: exactWaitPlusDurRat,
    };
  }

  const isStar = mods.includes('$');
  const isHold = mods.includes('h');
  const isBreak = mods.includes('b');
  const isMine = mods.includes('m');
  const durSec = isHold && brackets[0] ? parseDurSecSimple(brackets[0], bpm) : 0;

  return {
    rawToken: trimmed,
    baseKind: isStar ? 'star' : isHold ? 'hold' : 'tap',
    isBreak,
    isEach: slotNoteCount > 1,
    isMine,
    isCompoundStarSlide: false,
    holdDurationSec: durSec,
    holdDurationWholeRat: isHold && brackets[0] ? parseExactColonRat(brackets[0]) : null,
    slideWaitSec: 0,
    slideDurationSec: 0,
    slideEndOffsetWholeRat: null,
  };
}

// =========================================================================
// Multi-Stream Rational Chart Parser
// =========================================================================

interface StreamSlotRaw {
  pos: Rat;
  timeSec: number;
  bpmAtSlot: number;
  explicitBpm: number | null;
  noteTokens: string[];
  effectTags: string[];
  div: number;
}

interface ParsedSourceStream {
  id: number; // 0 = main, 1+ = pre-existing overlay stream
  isMain: boolean;
  slots: StreamSlotRaw[];
  effects: ParsedEffectRec[];
  totalPos: Rat;
  totalSec: number;
}

interface BpmSegment {
  startPos: Rat;
  startSec: number;
  bpm: number;
}

function posToSecOnBpmTimeline(pos: Rat, segments: BpmSegment[], fallbackBpm: number): number {
  if (segments.length === 0) return ratToNum(pos) * (240 / Math.max(1, fallbackBpm));
  let seg = segments[0];
  for (let i = 1; i < segments.length; i++) {
    if (ratCmp(segments[i].startPos, pos) <= 0) {
      seg = segments[i];
    } else {
      break;
    }
  }
  const deltaWhole = ratToNum(ratSub(pos, seg.startPos));
  return seg.startSec + deltaWhole * (240 / Math.max(1, seg.bpm));
}

function secToBpmAtTime(sec: number, segments: BpmSegment[], fallbackBpm: number): number {
  if (segments.length === 0) return fallbackBpm;
  let seg = segments[0];
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].startSec <= sec + 1e-6) seg = segments[i];
    else break;
  }
  return seg.bpm;
}

function parseEffectRecordsFromTag(
  rawTag: string,
  timeSec: number,
  pos: Rat,
  bpm: number,
  orderRef: { cur: number },
  out: ParsedEffectRec[]
): void {
  const starIdx = rawTag.indexOf('*');
  if (starIdx <= 1) return;
  const cmd = rawTag.slice(1, starIdx).trim().toUpperCase();
  const body = rawTag.slice(starIdx + 1, -1).trim();
  const tracked = new Set([
    'SV',
    'HS',
    'SPAWN',
    'DESTROY',
    'BOUNCE',
    'FAKE',
    'ALPHA',
    'ALPHAV',
  ]);
  if (!tracked.has(cmd)) return;

  const segs = splitBalancedCommas(body);
  for (const seg of segs) {
    if (!seg) continue;
    let target = '';
    let valStr = seg;
    const eqIdx = seg.indexOf('=');
    if (eqIdx > 0) {
      target = seg.slice(0, eqIdx).trim().toLowerCase();
      valStr = seg.slice(eqIdx + 1).trim();
    }
    const reset = valStr === 'NULL' || (cmd === 'BOUNCE' && valStr.toLowerCase() === 'false');
    let numVal = 0;
    let boolVal = false;
    let transition: ParsedTransition | null = null;
    if (!reset) {
      if (cmd === 'FAKE') {
        boolVal = valStr === '1' || valStr.toLowerCase() === 'true';
      } else if (cmd === 'BOUNCE') {
        numVal = parseDurSecSimple(valStr, bpm);
      } else {
        transition = parseTransitionTuple(valStr, bpm, timeSec);
        if (transition) {
          numVal = transition.from;
        } else {
          const v = Number(valStr);
          numVal = Number.isFinite(v) ? v : cmd === 'SV' || cmd === 'HS' || cmd === 'ALPHA' || cmd === 'ALPHAV' ? 1 : 0;
        }
      }
    }
    out.push({
      cmd,
      target,
      rawTag,
      timeSec,
      pos,
      order: orderRef.cur++,
      reset,
      numVal,
      boolVal,
      transition,
    });
  }
}

function parseSourceStreams(
  source: string,
  fallbackBpm: number,
  fallbackDiv: number
): {
  streams: ParsedSourceStream[];
  bpmSegments: BpmSegment[];
  initialBpm: number;
} {
  const text = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const len = text.length;

  // First pass: extract main stream & overlay blocks along with exact main BPM timeline
  const rawOverlayBlocks: Array<{ text: string }> = [];
  let mainText = '';
  let i = 0;
  let atLineStart = true;

  while (i < len) {
    const ch = text[i];
    if (ch === '|' && text[i + 1] === '*') {
      const end = text.indexOf('*|', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      atLineStart = true;
      continue;
    }
    if (ch === '@' && text[i + 1] === '*') {
      const close = text.indexOf('*@', i + 2);
      const body = close === -1 ? text.slice(i + 2) : text.slice(i + 2, close);
      rawOverlayBlocks.push({ text: body });
      i = close === -1 ? len : close + 2;
      continue;
    }
    if (
      atLineStart &&
      ch === '@' &&
      text[i + 1] !== '*' &&
      !/^(?:NULL\b|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?(?![0-9a-fA-F]))/.test(text.slice(i + 1))
    ) {
      const nl = text.indexOf('\n', i + 1);
      const lineBody = nl === -1 ? text.slice(i + 1) : text.slice(i + 1, nl);
      rawOverlayBlocks.push({ text: lineBody });
      i = nl === -1 ? len : nl + 1;
      atLineStart = true;
      continue;
    }
    if (ch === '\n') {
      atLineStart = true;
      mainText += ch;
      i++;
      continue;
    }
    if (ch !== ' ' && ch !== '\t') atLineStart = false;
    mainText += ch;
    i++;
  }

  // Helper to scan a single stream body into rational slots
  const bpmSegments: BpmSegment[] = [];
  let initialBpm = Math.max(1, fallbackBpm || 120);
  let sawAnyMainBpm = false;

  const parseSingleStreamText = (
    body: string,
    id: number,
    isMain: boolean,
    refBpmSegments: BpmSegment[]
  ): ParsedSourceStream => {
    const slots: StreamSlotRaw[] = [];
    const effects: ParsedEffectRec[] = [];
    const orderRef = { cur: 0 };
    let curBpm = initialBpm;
    let curDiv = Math.max(1, Math.round(fallbackDiv) || 16);
    let curPos = rat(0, 1);
    let curSec = 0;

    let slotBpm: number | null = null;
    let slotNotesBuf = '';
    let slotEffectTags: string[] = [];

    const flushSlot = () => {
      const slotTimeSec = isMain
        ? curSec
        : posToSecOnBpmTimeline(curPos, refBpmSegments, initialBpm);
      const slotEffBpm = isMain ? curBpm : secToBpmAtTime(slotTimeSec, refBpmSegments, initialBpm);

      for (const tg of slotEffectTags) {
        parseEffectRecordsFromTag(tg, slotTimeSec, curPos, slotEffBpm, orderRef, effects);
      }

      const trimmed = slotNotesBuf.replace(/\s+/g, '');
      const noteTokens = trimmed
        ? splitSlotNotesOutsideBrackets(trimmed).filter((p) => p.length > 0 && p !== 'E')
        : [];

      slots.push({
        pos: curPos,
        timeSec: slotTimeSec,
        bpmAtSlot: slotEffBpm,
        explicitBpm: slotBpm,
        noteTokens,
        effectTags: slotEffectTags,
        div: curDiv,
      });

      const stepRat = rat(1, curDiv);
      curPos = ratAdd(curPos, stepRat);
      if (isMain) {
        curSec += ratToNum(stepRat) * (240 / Math.max(1, curBpm));
      }
      slotBpm = null;
      slotNotesBuf = '';
      slotEffectTags = [];
    };

    let p = 0;
    const n = body.length;
    while (p < n) {
      const c = body[p];
      if (c === '|' && body[p + 1] === '*') {
        const end = body.indexOf('*|', p + 2);
        p = end === -1 ? n : end + 2;
        continue;
      }
      if (c === '|' && body[p + 1] === '|') {
        const nl = body.indexOf('\n', p + 2);
        p = nl === -1 ? n : nl + 1;
        continue;
      }
      if (c === '@') {
        const secM = body.slice(p + 1).match(/^(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)\b/);
        if (secM) {
          p += 1 + secM[0].length;
          continue;
        }
        p++;
        continue;
      }
      if (c === '(') {
        const close = body.indexOf(')', p + 1);
        if (close !== -1) {
          const val = Number(body.slice(p + 1, close).trim());
          if (Number.isFinite(val) && val > 0) {
            curBpm = val;
            if (isMain) {
              if (!sawAnyMainBpm) {
                initialBpm = val;
                sawAnyMainBpm = true;
              }
              slotBpm = val;
              if (
                bpmSegments.length === 0 ||
                ratCmp(bpmSegments[bpmSegments.length - 1].startPos, curPos) < 0
              ) {
                bpmSegments.push({ startPos: curPos, startSec: curSec, bpm: val });
              } else {
                bpmSegments[bpmSegments.length - 1].bpm = val;
              }
            }
            p = close + 1;
            continue;
          }
        }
      }
      if (c === '{') {
        const close = body.indexOf('}', p + 1);
        if (close !== -1) {
          const inner = body.slice(p + 1, close).trim();
          if (inner.startsWith('#')) {
            const sec = Number(inner.slice(1).trim());
            if (Number.isFinite(sec) && sec > 0) {
              curDiv = Math.max(1, Math.min(256, Math.round(240 / (curBpm * sec))));
            }
          } else {
            const val = Number(inner);
            if (Number.isFinite(val) && val > 0) {
              curDiv = Math.max(1, Math.round(val));
            }
          }
          p = close + 1;
          continue;
        }
      }
      if (c === '<') {
        const tagEnd = findKnownAlphaTagEnd(body, p);
        if (tagEnd !== -1) {
          slotEffectTags.push(body.slice(p, tagEnd + 1));
          p = tagEnd + 1;
          continue;
        }
      }
      if (c === ',') {
        flushSlot();
        p++;
        continue;
      }
      if (c === 'E' && (p === n - 1 || /[\s\r\n]/.test(body[p + 1]))) {
        p++;
        continue;
      }
      slotNotesBuf += c;
      p++;
    }

    // Also capture any trailing effects after the last comma (e.g. `<ALPHAV*1><FAKE*FALSE>`)
    if (slotEffectTags.length > 0) {
      const tailSec = isMain ? curSec : posToSecOnBpmTimeline(curPos, refBpmSegments, initialBpm);
      const tailBpm = isMain ? curBpm : secToBpmAtTime(tailSec, refBpmSegments, initialBpm);
      for (const tg of slotEffectTags) {
        parseEffectRecordsFromTag(tg, tailSec, curPos, tailBpm, orderRef, effects);
      }
      slots.push({
        pos: curPos,
        timeSec: tailSec,
        bpmAtSlot: tailBpm,
        explicitBpm: null,
        noteTokens: [],
        effectTags: slotEffectTags,
        div: curDiv,
      });
    }

    const totalSec = isMain ? curSec : posToSecOnBpmTimeline(curPos, refBpmSegments, initialBpm);
    return { id, isMain, slots, effects, totalPos: curPos, totalSec };
  };

  // Parse main stream first to establish the authoritative BPM timeline
  const mainStream = parseSingleStreamText(mainText, 0, true, bpmSegments);
  if (bpmSegments.length === 0) {
    bpmSegments.push({ startPos: rat(0, 1), startSec: 0, bpm: initialBpm });
  }

  const streams: ParsedSourceStream[] = [];
  rawOverlayBlocks.forEach((blk, idx) => {
    const parsedOv = parseSingleStreamText(blk.text, idx + 1, false, bpmSegments);
    if (parsedOv.slots.length > 0) streams.push(parsedOv);
  });
  streams.push(mainStream);

  return { streams, bpmSegments, initialBpm };
}

function splitSlotNotesOutsideBrackets(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    else if (ch === '/' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

// =========================================================================
// Physics: Exact SV Integration, HS Lookup, APPEAR Time & Typed ALPHA Lookup
// =========================================================================

interface SimpleSvPt {
  time: number;
  cum: number;
  sv: number;
}

function buildStreamSvCurve(effects: ParsedEffectRec[], targetKeys: string[]): SimpleSvPt[] {
  const svEvs = effects.filter((e) => e.cmd === 'SV');
  let activeTyped = '';
  for (const tk of targetKeys) {
    if (svEvs.some((e) => e.target === tk)) {
      activeTyped = tk;
      break;
    }
  }
  const rel = svEvs
    .filter((e) => e.target === '' || (activeTyped !== '' && e.target === activeTyped))
    .sort((a, b) => (a.timeSec !== b.timeSec ? a.timeSec - b.timeSec : a.order - b.order));
  if (rel.length === 0) return [{ time: 0, cum: 0, sv: 1 }];

  // Sample transition curves densely for accurate integral
  const tSet = new Set<number>([0]);
  for (const ev of rel) {
    tSet.add(ev.timeSec);
    if (ev.transition) {
      const steps = 16;
      for (let s = 1; s <= steps; s++) {
        tSet.add(ev.timeSec + (ev.transition.durSec * s) / steps);
      }
    }
  }
  const times = Array.from(tSet).sort((a, b) => a - b);

  const evalSvAt = (t: number): number => {
    const findLatest = (tgt: string): ParsedEffectRec | null => {
      let best: ParsedEffectRec | null = null;
      for (const e of rel) {
        if (e.target === tgt && e.timeSec <= t + 1e-6) best = e;
      }
      return best && !best.reset ? best : null;
    };
    const ev = (activeTyped ? findLatest(activeTyped) : null) ?? findLatest('');
    if (!ev) return 1;
    if (ev.transition) return evalTransitionAt(ev.transition, t);
    return ev.numVal;
  };

  const pts: SimpleSvPt[] = [];
  let cum = 0;
  for (let idx = 0; idx < times.length; idx++) {
    const t = times[idx];
    const sv = evalSvAt(t);
    if (idx > 0) {
      const prev = pts[idx - 1];
      const dt = t - prev.time;
      cum += 0.5 * (prev.sv + sv) * dt;
    }
    pts.push({ time: t, cum, sv });
  }
  return pts;
}

function queryCumSv(pts: SimpleSvPt[], t: number): number {
  if (pts.length === 0) return t;
  if (t <= pts[0].time) return pts[0].cum + (t - pts[0].time) * pts[0].sv;
  const last = pts[pts.length - 1];
  if (t >= last.time) return last.cum + (t - last.time) * last.sv;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].time <= t) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const span = Math.max(1e-9, b.time - a.time);
  const f = (t - a.time) / span;
  const svAtT = a.sv + (b.sv - a.sv) * f;
  return a.cum + 0.5 * (a.sv + svAtT) * (t - a.time);
}

function lookupActiveEffect(
  effects: ParsedEffectRec[],
  cmd: string,
  timeSec: number,
  targetPriority: string[],
  allowGlobal = true
): ParsedEffectRec | null {
  const findBest = (tgt: string): ParsedEffectRec | null => {
    let best: ParsedEffectRec | null = null;
    for (const e of effects) {
      if (e.cmd === cmd && e.target === tgt && e.timeSec <= timeSec + 1e-6) {
        if (!best || e.timeSec > best.timeSec || (e.timeSec === best.timeSec && e.order >= best.order)) {
          best = e;
        }
      }
    }
    return best && !best.reset ? best : null;
  };
  for (const tk of targetPriority) {
    const hit = findBest(tk);
    if (hit) return hit;
  }
  return allowGlobal ? findBest('') : null;
}

function lookupTypedAlphaVOnly(
  effects: ParsedEffectRec[],
  timeSec: number,
  target: string
): ParsedEffectRec | null {
  let best: ParsedEffectRec | null = null;
  for (const e of effects) {
    if (e.cmd === 'ALPHAV' && e.target === target && e.timeSec <= timeSec + 1e-6) {
      if (!best || e.timeSec > best.timeSec || (e.timeSec === best.timeSec && e.order >= best.order)) {
        best = e;
      }
    }
  }
  return best && !best.reset ? best : null;
}

function buildTargetPriority(
  kind: NoteBaseKind,
  isMine: boolean,
  isBreak: boolean,
  isEach: boolean
): string[] {
  const out: string[] = [];
  if (isMine) out.push('mine');
  if (isBreak) out.push('break');
  if (isEach) out.push('each');
  out.push(kind);
  if (kind === 'star') out.push('tap');
  return out;
}

/**
 * Resolve which ALPHAV target key(s) cleanly isolate this note without interfering with
 * other note categories (especially separating `star` head from `slide`/`slidestar` body!).
 */
function resolveAlphaVChannelsForNote(
  kind: NoteBaseKind,
  isMine: boolean,
  isBreak: boolean,
  isEach: boolean,
  streamEffects: ParsedEffectRec[]
): string[] {
  // Per MajdataViewAlpha (`JsonDataLoader.cs`): mines ONLY respond to `mine`, never to tap/touch/global!
  if (isMine) return ['mine'];
  if (kind === 'slide') return ['slide', 'slidestar'];
  // If chart explicitly applies typed FAKE/ALPHAV on break/each, honor that exact sub-channel
  const hasTyped = (t: string) =>
    streamEffects.some((e) => (e.cmd === 'FAKE' || e.cmd === 'ALPHAV') && e.target === t);
  if (isBreak && hasTyped('break')) return ['break'];
  if (isEach && hasTyped('each')) return ['each'];
  return [kind];
}

function evalSourceLiveAlphaAt(
  effects: ParsedEffectRec[],
  targetPriority: string[],
  isMine: boolean,
  t: number
): number {
  const ev = lookupActiveEffect(effects, 'ALPHAV', t, targetPriority, !isMine);
  if (!ev) return 1;
  if (ev.transition) return Math.max(0, Math.min(1, evalTransitionAt(ev.transition, t)));
  return Math.max(0, Math.min(1, ev.numVal));
}

/**
 * Check whether source live `ALPHAV` keeps a note completely invisible (`<= 0.001`)
 * across the entire interval `[startSec, endSec]` (including every ALPHAV transition point inside it).
 */
function isIntervalFullyHiddenBySourceAlphaV(
  effects: ParsedEffectRec[],
  targetPriority: string[],
  isMine: boolean,
  startSec: number,
  endSec: number
): boolean {
  const lo = Math.max(0, startSec);
  const hi = Math.max(lo, endSec);
  const probes = new Set<number>([lo, hi, (lo + hi) * 0.5]);
  for (const e of effects) {
    if (e.cmd !== 'ALPHAV') continue;
    if (e.timeSec >= lo - 0.002 && e.timeSec <= hi + 0.002) {
      probes.add(Math.max(lo, Math.min(hi, e.timeSec + 0.0005)));
      if (e.timeSec > lo + 0.001) probes.add(Math.max(lo, e.timeSec - 0.0005));
    }
    if (e.transition) {
      const trEnd = e.timeSec + e.transition.durSec;
      if (trEnd >= lo && e.timeSec <= hi) {
        const s0 = Math.max(lo, e.timeSec);
        const s1 = Math.min(hi, trEnd);
        for (let k = 1; k <= 4; k++) {
          probes.add(s0 + ((s1 - s0) * k) / 4);
        }
      }
    }
  }
  for (const t of probes) {
    if (evalSourceLiveAlphaAt(effects, targetPriority, isMine, t) > 0.001) {
      return false;
    }
  }
  return true;
}

function computeNoteAppearTimeSec(
  kind: NoteBaseKind,
  judgeSec: number,
  bpmAtJudge: number,
  viewSpeed: number,
  effects: ParsedEffectRec[],
  targetPriority: string[]
): number {
  const hsEv = lookupActiveEffect(effects, 'HS', judgeSec, targetPriority, true);
  const hs = hsEv ? (hsEv.transition ? hsEv.transition.from : hsEv.numVal) : 1;
  const absHs = Math.max(0.05, Math.abs(hs));

  if (kind === 'slide') {
    // Slide guide fades in up to 1 beat before star head judge
    return judgeSec - 60 / Math.max(1, bpmAtJudge || 120);
  }
  if (kind === 'touch' || kind === 'touchhold') {
    return judgeSec - 0.6 / absHs;
  }
  if (kind === 'blockarea') {
    return judgeSec - 0.5 / absHs;
  }

  // Ring note (tap / hold / star): exact SV + HS + SPAWN + DESTROY + BOUNCE calculation
  const bounceEv = lookupActiveEffect(effects, 'BOUNCE', judgeSec, targetPriority, true);
  if (bounceEv && bounceEv.numVal > 0) {
    return judgeSec - bounceEv.numVal / absHs;
  }

  const spawnEv = lookupActiveEffect(effects, 'SPAWN', judgeSec, targetPriority, true);
  const destroyEv = lookupActiveEffect(effects, 'DESTROY', judgeSec, targetPriority, true);
  const spawnR = spawnEv ? spawnEv.numVal : DEFAULT_SPAWN_RADIUS;
  const destroyR = destroyEv ? destroyEv.numVal : DEFAULT_DESTROY_RADIUS;
  const pathLen = Math.abs(destroyR - spawnR);
  const dir = Math.abs(destroyR - spawnR) <= 1e-6 ? 1 : Math.sign(destroyR - spawnR);
  const effSpeed = viewSpeed * hs;
  const absEffSpeed = Math.max(0.05, Math.abs(effSpeed));
  const nominalApproach = (pathLen + SPAWN_SCALE_DISTANCE) / absEffSpeed;

  const svCurve = buildStreamSvCurve(effects, targetPriority);
  if (svCurve.length <= 1 && Math.abs(svCurve[0].sv - 1) < 1e-6) {
    return judgeSec - nominalApproach;
  }

  // Scan backward along SV curve to locate earliest crossing into [APPEAR, DESTROY]
  const noteScroll = queryCumSv(svCurve, judgeSec);
  const maxLookback = Math.min(8, Math.max(nominalApproach * 3, 2.5));
  const scanStart = Math.min(0, judgeSec - maxLookback);
  const steps = 240;
  for (let k = 0; k <= steps; k++) {
    const t = scanStart + ((judgeSec - scanStart) * k) / steps;
    const r = destroyR - dir * effSpeed * (noteScroll - queryCumSv(svCurve, t));
    const pathPos = (r - spawnR) * dir;
    if (pathPos >= -SPAWN_SCALE_DISTANCE - 1e-3) {
      return Math.min(t, judgeSec - 0.08);
    }
  }
  return judgeSec - nominalApproach;
}

// =========================================================================
// Core Interval-Graph Packing & Minimal-Subdivision ALPHAV Injector
// =========================================================================

interface FixNoteUnit {
  id: number;
  slotIdx: number;
  pos: Rat;
  judgeSec: number;
  bpmAtJudge: number;
  token: string;
  baseKind: NoteBaseKind;
  channels: string[]; // ALPHAV target channel(s) e.g. ['tap'] or ['slide', 'slidestar']
  isFake: boolean;
  /** False when source stream's own <ALPHAV*0> already covers [tHide, tExpire] completely */
  needsAlphaVHide: boolean;
  tAppear: number;
  tHide: number;
  tExpire: number;
  hidePos: Rat; // exact or quantized rational whole-note position for tHide
  /** Group key for simultaneous fake notes on same channel & hide time so Each pairs stay together */
  simGroupKey: string;
}

interface OutputStreamBucket {
  pos: Rat;
  bpm: number | null;
  rawEffectTags: string[]; // non-ALPHAV-injected source effects
  alphaVEntries: Map<string, string>; // target -> value expression (merged into one <ALPHAV*...>)
  fakeTag: string | null;
  noteTokens: string[];
}

function getOrCreateOutBucket(map: Map<string, OutputStreamBucket>, pos: Rat): OutputStreamBucket {
  const key = ratKey(pos);
  let b = map.get(key);
  if (!b) {
    b = {
      pos,
      bpm: null,
      rawEffectTags: [],
      alphaVEntries: new Map<string, string>(),
      fakeTag: null,
      noteTokens: [],
    };
    map.set(key, b);
  }
  return b;
}

const CLEAN_RESTORE_DIVS = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256];

function secToApproxWholeRat(
  targetSec: number,
  bpmSegments: BpmSegment[],
  fallbackBpm: number,
  preferredDiv = 64,
  rounding: 'nearest' | 'floor' | 'ceil' = 'nearest'
): Rat {
  if (targetSec <= 0) return rat(0, 1);
  let seg = bpmSegments[0] ?? { startPos: rat(0, 1), startSec: 0, bpm: fallbackBpm };
  for (let i = 1; i < bpmSegments.length; i++) {
    if (bpmSegments[i].startSec <= targetSec + 1e-6) seg = bpmSegments[i];
    else break;
  }
  const deltaWhole = ((targetSec - seg.startSec) * Math.max(1, seg.bpm)) / 240;
  const approxWhole = ratToNum(seg.startPos) + Math.max(0, deltaWhole);
  // Check exact hit on clean musical divisions first
  for (const d of [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256]) {
    const k = Math.round(approxWhole * d);
    if (Math.abs(k / d - approxWhole) < 1e-4) return rat(k, d);
  }
  const scaled = approxWhole * preferredDiv;
  const k =
    rounding === 'floor'
      ? Math.max(0, Math.floor(scaled))
      : rounding === 'ceil'
      ? Math.ceil(scaled)
      : Math.round(scaled);
  return rat(k, preferredDiv);
}

/**
 * Find the cleanest minimal-subdivision rational timestamp inside `[tExpire, tLimit)`
 * (closest to `tExpire`, prioritizing existing chart slot positions so ZERO extra `{div}` is added!).
 */
function pickOptimalRestorePos(
  tExpire: number,
  tLimit: number,
  existingSlots: Array<{ pos: Rat; timeSec: number }>,
  bpmSegments: BpmSegment[],
  fallbackBpm: number
): { pos: Rat; timeSec: number } {
  // 1. Priority 1: Earliest existing chart slot strictly inside [tExpire, tLimit) -> ZERO extra subdivision!
  for (const sl of existingSlots) {
    if (sl.timeSec >= tExpire - 1e-4 && sl.timeSec < tLimit - 0.002) {
      return { pos: sl.pos, timeSec: sl.timeSec };
    }
  }

  // 2. Priority 2: Coarsest clean musical subdivision with a grid point in [tExpire, tLimit)
  const expPos = secToApproxWholeRat(tExpire, bpmSegments, fallbackBpm, 256);
  const expWhole = ratToNum(expPos);
  for (const d of CLEAN_RESTORE_DIVS) {
    const kStart = Math.max(0, Math.ceil(expWhole * d - 1e-6));
    for (let k = kStart; k <= kStart + 2; k++) {
      const candPos = rat(k, d);
      const candSec = posToSecOnBpmTimeline(candPos, bpmSegments, fallbackBpm);
      if (candSec >= tExpire - 1e-4 && candSec < tLimit - 0.002) {
        return { pos: candPos, timeSec: candSec };
      }
    }
  }

  // 3. Fallback: earliest point right at tExpire (rounded up to 1/256)
  const ceil256 = rat(Math.ceil(expWhole * 256), 256);
  return {
    pos: ceil256,
    timeSec: posToSecOnBpmTimeline(ceil256, bpmSegments, fallbackBpm),
  };
}

function buildRestoreExprForChannel(
  channel: string,
  restoreSec: number,
  bpmAtRestore: number,
  sourceEffects: ParsedEffectRec[]
): string {
  const typed = lookupTypedAlphaVOnly(sourceEffects, restoreSec, channel);
  if (!typed) {
    // No typed ALPHAV override existed in source -> `NULL` cleanly restores default 1 OR any active global ALPHAV/function!
    return 'NULL';
  }
  if (!typed.transition) {
    return formatNumClean(Math.max(0, Math.min(1, typed.numVal)), 3);
  }
  const tr = typed.transition;
  const trEnd = tr.startSec + tr.durSec;
  if (restoreSec >= trEnd - 0.005) {
    return formatNumClean(Math.max(0, Math.min(1, tr.to)), 3);
  }
  const curVal = Math.max(0, Math.min(1, evalTransitionAt(tr, restoreSec)));
  const remSec = Math.max(0.01, trEnd - restoreSec);
  // Express remaining duration cleanly as ratio if close, else `#sec`
  const remWhole = (remSec * Math.max(1, bpmAtRestore)) / 240;
  let durStr = `#${formatNumClean(remSec, 3)}`;
  for (const d of [4, 8, 12, 16, 24, 32, 48, 64]) {
    const k = Math.round(remWhole * d);
    if (k > 0 && Math.abs(k / d - remWhole) < 0.005) {
      const r = rat(k, d);
      durStr = `${r.d}:${r.n}`;
      break;
    }
  }
  const powSuffix = tr.power !== undefined ? `,${formatNumClean(tr.power, 2)}` : '';
  return `(${formatNumClean(curVal, 3)},${formatNumClean(tr.to, 3)},${durStr},${tr.fn}${powSuffix})`;
}

function measureDivsCharCost(divs: number[], startDiv: number | null): number {
  let cost = 0;
  let cur = startDiv;
  let switches = 0;
  for (let i = 0; i < divs.length; i++) {
    const d = divs[i];
    if (d !== cur) {
      cost += String(d).length + 2; // `{d}`
      cur = d;
      switches++;
    }
    cost += 1; // `,`
  }
  return cost * 100 + switches;
}

function greedyDecomposeGap(n: number, d: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [d];
  const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: d }];
  let curD = d;
  let curU = 1;
  while (curD % 2 === 0 && curD > 1) {
    curD /= 2;
    curU *= 2;
    avail.push({ unit: curU, div: curD });
  }
  if (curD % 3 === 0 && curD > 3) {
    avail.push({ unit: curU * 3, div: curD / 3 });
  }
  // Ensure whole-note {1} is always available when gap >= 1 whole note
  if (!avail.some((a) => a.div === 1)) {
    avail.push({ unit: d, div: 1 });
  }
  avail.sort((a, b) => b.unit - a.unit);
  const out: number[] = [];
  let rem = n;
  for (const item of avail) {
    while (rem >= item.unit) {
      out.push(item.div);
      rem -= item.unit;
    }
  }
  while (rem > 0) {
    out.push(d);
    rem--;
  }
  return out;
}

/**
 * Decompose an exact rational gap into the shortest Simai `{div},,,` sequence by exact character cost,
 * merging consecutive empty commas into whole/half/quarter rests or keeping the current `{div}` when shorter.
 */
function decomposeGapToDivs(gap: Rat, preferDiv: number | null): number[] {
  if (gap.n <= 0) return [];
  const { n, d } = gap;
  if (n === 1) return [d];

  const candidates: number[][] = [];
  // 1. Greedy coarse-to-fine decomposition (down to {1})
  candidates.push(greedyDecomposeGap(n, d));

  // 2. Uniform `{d}` commas when compact
  if (n <= 24) {
    candidates.push(Array.from({ length: n }, () => d));
  }

  // 3. Whole-note `{1}` prefix + uniform `{d}` remainder
  if (n >= d && d > 1) {
    const q = Math.floor(n / d);
    const r = n % d;
    if (r === 0) {
      candidates.push(Array.from({ length: q }, () => 1));
    } else if (r <= 16) {
      candidates.push([
        ...Array.from({ length: q }, () => 1),
        ...Array.from({ length: r }, () => d),
      ]);
    } else {
      candidates.push([
        ...Array.from({ length: q }, () => 1),
        ...greedyDecomposeGap(r, d),
      ]);
    }
  }

  // 4. Keep current `preferDiv` prefix if it divides `d` cleanly (avoids switching `{div}` unnecessarily)
  if (preferDiv && preferDiv > 0 && preferDiv < d && d % preferDiv === 0) {
    const step = d / preferDiv;
    const q = Math.floor(n / step);
    const r = n % step;
    if (q > 0 && q <= 20) {
      const tail = r === 0 ? [] : r <= 12 ? Array.from({ length: r }, () => d) : greedyDecomposeGap(r, d);
      candidates.push([...Array.from({ length: q }, () => preferDiv), ...tail]);
    }
  }

  // 5. Coarse `{2}` or `{4}` prefix + uniform remainder
  for (const coarse of [2, 4, 8]) {
    if (coarse < d && d % coarse === 0) {
      const step = d / coarse;
      const q = Math.floor(n / step);
      const r = n % step;
      if (q > 0 && q <= 16 && r > 0 && r <= 12) {
        candidates.push([
          ...Array.from({ length: q }, () => coarse),
          ...Array.from({ length: r }, () => d),
        ]);
      }
    }
  }

  let best = candidates[0];
  let bestCost = measureDivsCharCost(best, preferDiv);
  for (let i = 1; i < candidates.length; i++) {
    const c = measureDivsCharCost(candidates[i], preferDiv);
    if (c < bestCost) {
      bestCost = c;
      best = candidates[i];
    }
  }
  return best;
}

function wrapOutputItems(items: string[], cfg: FakeFixConfig): string {
  if (items.length === 0) return '';
  if (cfg.wrapMode === 'items' && cfg.wrapEvery > 0) {
    const step = Math.max(1, Math.floor(cfg.wrapEvery));
    const lines: string[] = [];
    for (let i = 0; i < items.length; i += step) {
      lines.push(items.slice(i, i + step).join(''));
    }
    return lines.join('\n');
  }
  if (cfg.wrapMode === 'chars' && cfg.wrapChars > 0) {
    const maxC = Math.max(1, Math.floor(cfg.wrapChars));
    if (!cfg.wrapPreserveItems) {
      const flat = items.join('');
      const lines: string[] = [];
      for (let i = 0; i < flat.length; i += maxC) {
        lines.push(flat.slice(i, i + maxC));
      }
      return lines.join('\n');
    }
    const lines: string[] = [];
    let cur = '';
    for (const it of items) {
      if (cur.length > 0 && cur.length + it.length > maxC) {
        lines.push(cur);
        cur = it;
      } else {
        cur += it;
      }
    }
    if (cur.length > 0) lines.push(cur);
    return lines.join('\n');
  }
  return items.join('');
}

function filterConflictingTypedAlphaV(
  rawTags: string[],
  overrideTargets: Map<string, string>
): string[] {
  if (overrideTargets.size === 0 || rawTags.length === 0) return rawTags;
  const out: string[] = [];
  for (const tg of rawTags) {
    const starIdx = tg.indexOf('*');
    if (starIdx <= 1 || tg.slice(1, starIdx).trim().toUpperCase() !== 'ALPHAV') {
      out.push(tg);
      continue;
    }
    const body = tg.slice(starIdx + 1, -1).trim();
    const parts = splitBalancedCommas(body);
    const kept: string[] = [];
    for (const p of parts) {
      const eq = p.indexOf('=');
      if (eq > 0) {
        const tgt = p.slice(0, eq).trim().toLowerCase();
        if (overrideTargets.has(tgt)) continue;
      }
      if (p) kept.push(p);
    }
    if (kept.length > 0) out.push(`<ALPHAV*${kept.join(',')}>`);
  }
  return out;
}

function serializeOutputBuckets(
  buckets: Map<string, OutputStreamBucket>,
  endPos: Rat,
  omitAllBpm: boolean,
  omitInitialBpm: boolean,
  trailingRestoreTags: string,
  cfg: FakeFixConfig
): { text: string; items: string[] } {
  const timeMap = new Map<string, Rat>();
  timeMap.set(ratKey(rat(0, 1)), rat(0, 1));
  timeMap.set(ratKey(endPos), endPos);
  for (const b of buckets.values()) {
    const hasEffectiveBpm = !omitAllBpm && b.bpm !== null && !(omitInitialBpm && b.pos.n === 0);
    const hasContent =
      hasEffectiveBpm ||
      b.rawEffectTags.length > 0 ||
      b.alphaVEntries.size > 0 ||
      b.fakeTag !== null ||
      b.noteTokens.length > 0;
    if (hasContent && b.pos.n >= 0 && ratCmp(b.pos, endPos) < 0) {
      timeMap.set(ratKey(b.pos), b.pos);
    }
  }
  const timeline = Array.from(timeMap.values()).sort(ratCmp);

  const items: string[] = [];
  let lastDiv: number | null = null;

  for (let idx = 0; idx < timeline.length - 1; idx++) {
    const curT = timeline[idx];
    const nextT = timeline[idx + 1];
    const gap = ratSub(nextT, curT);
    if (gap.n <= 0) continue;

    const bucket = buckets.get(ratKey(curT));
    const divs = decomposeGapToDivs(gap, lastDiv);

    for (let p = 0; p < divs.length; p++) {
      const d = divs[p];
      let prefix = '';
      if (p === 0 && !omitAllBpm && bucket?.bpm !== null && bucket?.bpm !== undefined) {
        if (!(omitInitialBpm && curT.n === 0)) {
          prefix += `(${formatNumClean(bucket.bpm, 3)})`;
        }
      }
      if (lastDiv !== d) {
        prefix += `{${d}}`;
        lastDiv = d;
      }
      if (p === 0 && bucket) {
        const cleanRawTags = filterConflictingTypedAlphaV(
          bucket.rawEffectTags,
          bucket.alphaVEntries
        );
        if (cleanRawTags.length > 0) {
          prefix += cleanRawTags.join('');
        }
        if (bucket.alphaVEntries.size > 0) {
          const kv = Array.from(bucket.alphaVEntries.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join(',');
          prefix += `<ALPHAV*${kv}>`;
        }
        if (bucket.fakeTag) {
          prefix += bucket.fakeTag;
        }
        if (bucket.noteTokens.length > 0) {
          prefix += bucket.noteTokens.join('/');
        }
      }
      items.push(`${prefix},`);
    }
  }

  // Handle any tags sitting right at `endPos` (e.g. final restore tags)
  const endBucket = buckets.get(ratKey(endPos));
  let tailStr = '';
  if (endBucket) {
    const cleanEndRawTags = filterConflictingTypedAlphaV(
      endBucket.rawEffectTags,
      endBucket.alphaVEntries
    );
    if (cleanEndRawTags.length > 0) tailStr += cleanEndRawTags.join('');
    if (endBucket.alphaVEntries.size > 0) {
      const kv = Array.from(endBucket.alphaVEntries.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join(',');
      tailStr += `<ALPHAV*${kv}>`;
    }
    if (endBucket.fakeTag) tailStr += endBucket.fakeTag;
  }
  if (trailingRestoreTags) tailStr += trailingRestoreTags;
  if (tailStr) {
    if (items.length > 0) {
      items[items.length - 1] += tailStr;
    } else {
      items.push(tailStr);
    }
  }

  return { text: wrapOutputItems(items, cfg), items };
}

function checkUnitConflictsWithStream(existing: FixNoteUnit[], candidate: FixNoteUnit): boolean {
  for (const ex of existing) {
    // Only notes sharing at least one ALPHAV channel can interfere
    const sharesChannel = ex.channels.some((c) => candidate.channels.includes(c));
    if (!sharesChannel) continue;

    // Simultaneous fake notes with identical hide & expire times share the exact same ALPHAV window!
    if (
      ex.isFake &&
      candidate.isFake &&
      Math.abs(ex.tHide - candidate.tHide) < 1e-4 &&
      Math.abs(ex.tExpire - candidate.tExpire) < 1e-4
    ) {
      continue;
    }

    // Check 1: Does candidate's injected hide window [tHide, tExpire] clip ex's visible window [tAppear, tHide)?
    if (candidate.isFake && candidate.needsAlphaVHide) {
      if (ex.tHide > candidate.tHide + 1e-4 && ex.tAppear < candidate.tExpire + 0.004) {
        return true;
      }
    }
    // Check 2: Does ex's injected hide window [tHide, tExpire] clip candidate's visible window [tAppear, tHide)?
    if (ex.isFake && ex.needsAlphaVHide) {
      if (candidate.tHide > ex.tHide + 1e-4 && candidate.tAppear < ex.tExpire + 0.004) {
        return true;
      }
    }
  }
  return false;
}

const STATIC_NOTE_CMDS = new Set([
  'HS',
  'SPAWN',
  'DESTROY',
  'SPAWNMODE',
  'BOUNCE',
  'COLOR',
  'SIZE',
  'ANGLE',
  'ALPHA',
]);
const LIVE_NOTE_CMDS = new Set(['ALPHAV', 'COLORV', 'SIZEV', 'ANGLEV', 'SV']);

interface GranularEffectEntry {
  cmd: string;
  target: string; // '' = bare/global, else lowercase target name
  valExpr: string;
  pos: Rat;
  timeSec: number;
  endSec: number;
  order: number;
  transition: ParsedTransition | null;
}

function getDefaultExprForCmd(cmd: string, target: string): string {
  if (target) return 'NULL';
  if (cmd === 'SV' || cmd === 'HS' || cmd === 'ALPHA' || cmd === 'ALPHAV' || cmd === 'SIZE' || cmd === 'SIZEV') {
    return '1';
  }
  if (cmd === 'ANGLE' || cmd === 'ANGLEV') return '0';
  if (cmd === 'FAKE') return 'FALSE';
  if (cmd === 'SPAWN') return String(DEFAULT_SPAWN_RADIUS);
  if (cmd === 'DESTROY') return String(DEFAULT_DESTROY_RADIUS);
  if (cmd === 'SPAWNMODE') return 'Rewind';
  if (cmd === 'BOUNCE') return 'False';
  return 'NULL';
}

function normalizeEffectExpr(cmd: string, valExpr: string): string {
  const s = valExpr.trim();
  if (cmd === 'FAKE') {
    return s === '1' || s.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
  }
  if (s === 'NULL') return 'NULL';
  const num = Number(s);
  if (Number.isFinite(num) && !s.startsWith('(')) {
    return formatNumClean(num, 4);
  }
  return s;
}

function formatSingleEffectEntryTag(cmd: string, target: string, valExpr: string): string {
  return target ? `<${cmd}*${target}=${valExpr}>` : `<${cmd}*${valExpr}>`;
}

function pickCoarseAnchorPos(
  loSec: number,
  hiSec: number,
  fallbackPos: Rat,
  existingBuckets: Map<string, OutputStreamBucket>,
  bpmSegments: BpmSegment[],
  fallbackBpm: number
): Rat {
  const safeLo = Math.max(0, loSec);
  const safeHi = Math.max(safeLo, hiSec);

  // 1. Reuse an already-populated bucket inside [safeLo, safeHi] -> ZERO extra gap splits!
  let bestReuse: { pos: Rat; sec: number } | null = null;
  for (const b of existingBuckets.values()) {
    const hasSomething =
      b.noteTokens.length > 0 ||
      b.rawEffectTags.length > 0 ||
      b.alphaVEntries.size > 0 ||
      b.fakeTag !== null;
    if (!hasSomething) continue;
    const sec = posToSecOnBpmTimeline(b.pos, bpmSegments, fallbackBpm);
    if (sec >= safeLo - 1e-4 && sec <= safeHi + 1e-4) {
      if (!bestReuse || sec > bestReuse.sec) {
        bestReuse = { pos: b.pos, sec };
      }
    }
  }
  if (bestReuse) return bestReuse.pos;

  // 2. Pick coarsest clean musical boundary {1}, {2}, {4}, {8} inside [safeLo, safeHi]
  const loRat = secToApproxWholeRat(safeLo, bpmSegments, fallbackBpm, 64);
  const hiRat = secToApproxWholeRat(safeHi, bpmSegments, fallbackBpm, 64);
  const loW = ratToNum(loRat);
  const hiW = ratToNum(hiRat);
  for (const d of [1, 2, 4, 8]) {
    const kHi = Math.floor(hiW * d + 1e-6);
    const kLo = Math.ceil(loW * d - 1e-6);
    if (kHi >= kLo && kHi >= 0) {
      const cand = rat(kHi, d);
      const sec = posToSecOnBpmTimeline(cand, bpmSegments, fallbackBpm);
      if (sec >= safeLo - 1e-4 && sec <= safeHi + 1e-4) {
        return cand;
      }
    }
  }

  return fallbackPos;
}

/**
 * Populate ONLY the source effects that actually affect at least one note in `streamUnits`,
 * pruning dead ALPHAV/SV/COLOR/etc. toggles across empty gaps and omitting screen filters
 * from newly allocated overlay streams.
 */
function populatePrunedEffectsForStream(
  sourceSlots: StreamSlotRaw[],
  streamUnits: FixNoteUnit[],
  buckets: Map<string, OutputStreamBucket>,
  isExtraOverlay: boolean,
  isMainStream: boolean,
  endPos: Rat,
  bpmSegments: BpmSegment[],
  fallbackBpm: number
): string {
  // 1. Build merged alive visual intervals for all notes belonging to this stream
  //    (for fake notes, extend through tExpire + 0.05s so covering <ALPHAV*0> is never pruned prematurely!)
  const rawIvs = streamUnits
    .map((u) => ({
      start: Math.max(0, u.tAppear - 0.04),
      end: Math.max(u.tAppear, (u.isFake ? u.tExpire : u.tHide) + 0.05),
    }))
    .sort((a, b) => a.start - b.start);
  const aliveIntervals: Array<{ start: number; end: number }> = [];
  for (const iv of rawIvs) {
    const last = aliveIntervals[aliveIntervals.length - 1];
    if (last && iv.start <= last.end + 0.02) {
      if (iv.end > last.end) last.end = iv.end;
    } else {
      aliveIntervals.push({ ...iv });
    }
  }

  // 2. Decompose source effect tags into granular per-(cmd, target) entries
  const staticEntries = new Map<string, GranularEffectEntry[]>();
  const liveEntries = new Map<string, GranularEffectEntry[]>();
  let orderSeq = 0;

  for (const sl of sourceSlots) {
    if (ratCmp(sl.pos, endPos) > 0) break;
    for (const rawTag of sl.effectTags) {
      const starIdx = rawTag.indexOf('*');
      if (starIdx <= 1) continue;
      const cmd = rawTag.slice(1, starIdx).trim().toUpperCase();
      const body = rawTag.slice(starIdx + 1, -1).trim();

      // Non-note global effects (FLASH/NEON/GLITCH/ZOOM/SUBTITLE...): keep ONLY on original stream, never duplicate onto extra overlays
      const isStatic = STATIC_NOTE_CMDS.has(cmd) || (!isExtraOverlay && cmd === 'FAKE');
      const isLive = LIVE_NOTE_CMDS.has(cmd);
      if (!isStatic && !isLive) {
        if (!isExtraOverlay && cmd !== 'FAKE') {
          getOrCreateOutBucket(buckets, sl.pos).rawEffectTags.push(rawTag);
        }
        continue;
      }

      const segs = splitBalancedCommas(body);
      for (const seg of segs) {
        if (!seg) continue;
        let target = '';
        let valStr = seg;
        const eqIdx = seg.indexOf('=');
        if (eqIdx > 0) {
          target = seg.slice(0, eqIdx).trim().toLowerCase();
          valStr = seg.slice(eqIdx + 1).trim();
        }
        const tr = parseTransitionTuple(valStr, sl.bpmAtSlot, sl.timeSec);
        const entry: GranularEffectEntry = {
          cmd,
          target,
          valExpr: normalizeEffectExpr(cmd, valStr),
          pos: sl.pos,
          timeSec: sl.timeSec,
          endSec: tr ? sl.timeSec + tr.durSec : sl.timeSec,
          order: orderSeq++,
          transition: tr,
        };
        const key = `${cmd}|${target}`;
        const map = isStatic ? staticEntries : liveEntries;
        let list = map.get(key);
        if (!list) {
          list = [];
          map.set(key, list);
        }
        list.push(entry);
      }
    }
  }

  // 3. Emit ONLY static note effects (including FAKE on origStream) that actually reach a note in `streamUnits`
  const uniqueNotePositions = Array.from(
    new Map(streamUnits.map((u) => [ratKey(u.pos), { pos: u.pos, timeSec: u.judgeSec }])).values()
  ).sort((a, b) => ratCmp(a.pos, b.pos));

  const trailingRestores: string[] = [];

  for (const [, list] of staticEntries.entries()) {
    const { cmd, target } = list[0];
    let curVal = getDefaultExprForCmd(cmd, target);
    let ptr = 0;
    let latestSrcVal = curVal;

    for (const np of uniqueNotePositions) {
      while (ptr < list.length && ratCmp(list[ptr].pos, np.pos) <= 0) {
        latestSrcVal = list[ptr].valExpr;
        ptr++;
      }
      if (latestSrcVal !== curVal) {
        getOrCreateOutBucket(buckets, np.pos).rawEffectTags.push(
          formatSingleEffectEntryTag(cmd, target, latestSrcVal)
        );
        curVal = latestSrcVal;
      }
    }

    // If main stream originally restored FAKE back to FALSE after its last note, ensure we also end restored
    if (isMainStream && cmd === 'FAKE' && !target && curVal === 'TRUE') {
      const finalSrc = list[list.length - 1].valExpr;
      if (finalSrc === 'FALSE') {
        trailingRestores.push('<FAKE*FALSE>');
      }
    }
  }

  // 4. Emit ONLY live note effects (ALPHAV / SV / COLORV / SIZEV / ANGLEV) that actually affect an alive note interval!
  for (const [, list] of liveEntries.entries()) {
    const { cmd, target } = list[0];
    const defVal = getDefaultExprForCmd(cmd, target);
    let curVal = defVal;
    let prevIvEnd = 0;

    for (const iv of aliveIntervals) {
      // Find latest source event at or before iv.start
      let enterEv: GranularEffectEntry | null = null;
      for (let k = 0; k < list.length; k++) {
        if (list[k].timeSec <= iv.start + 1e-5) enterEv = list[k];
        else break;
      }

      if (enterEv) {
        if (enterEv.transition && enterEv.endSec > iv.start + 0.005) {
          // Active transition spans into this alive interval: keep it (or continue from iv.start if earlier)
          if (enterEv.timeSec >= prevIvEnd - 1e-4) {
            getOrCreateOutBucket(buckets, enterEv.pos).rawEffectTags.push(
              formatSingleEffectEntryTag(cmd, target, enterEv.valExpr)
            );
          } else {
            const tr = enterEv.transition;
            const curAtStart = evalTransitionAt(tr, iv.start);
            const remSec = Math.max(0.01, enterEv.endSec - iv.start);
            const powSuffix = tr.power !== undefined ? `,${formatNumClean(tr.power, 2)}` : '';
            const contExpr = `(${formatNumClean(curAtStart, 3)},${formatNumClean(tr.to, 3)},#${formatNumClean(remSec, 3)},${tr.fn}${powSuffix})`;
            const anchor = secToApproxWholeRat(iv.start, bpmSegments, fallbackBpm, 64);
            getOrCreateOutBucket(buckets, anchor).rawEffectTags.push(
              formatSingleEffectEntryTag(cmd, target, contExpr)
            );
          }
          curVal = '__transition__';
        } else {
          const settledVal = enterEv.transition
            ? formatNumClean(enterEv.transition.to, 4)
            : enterEv.valExpr;
          if (settledVal !== curVal) {
            // Never delay an ALPHAV reveal (e.g. <ALPHAV*1>) past its original timestamp via coarse anchoring,
            // so real notes never appear late or invisible if the player uses a slower View speed.
            const preserveExactPos =
              cmd === 'ALPHAV' && settledVal !== '0' && enterEv.timeSec >= prevIvEnd - 1e-4;
            const anchorPos = preserveExactPos
              ? enterEv.pos
              : pickCoarseAnchorPos(
                  Math.max(prevIvEnd, enterEv.timeSec),
                  iv.start,
                  enterEv.pos,
                  buckets,
                  bpmSegments,
                  fallbackBpm
                );
            getOrCreateOutBucket(buckets, anchorPos).rawEffectTags.push(
              formatSingleEffectEntryTag(cmd, target, settledVal)
            );
            curVal = settledVal;
          }
        }
      }

      // Emit every live event strictly inside (iv.start, iv.end]
      for (let k = 0; k < list.length; k++) {
        const ev = list[k];
        if (ev.timeSec <= iv.start + 1e-5) continue;
        if (ev.timeSec > iv.end + 1e-5) break;
        if (!ev.transition && ev.valExpr === curVal) continue;
        getOrCreateOutBucket(buckets, ev.pos).rawEffectTags.push(
          formatSingleEffectEntryTag(cmd, target, ev.valExpr)
        );
        curVal = ev.transition ? '__transition__' : ev.valExpr;
      }

      prevIvEnd = iv.end;
    }

    // Restore global ALPHAV/SV at stream end if left non-default (keeps stream clean & matches source end state)
    if (!target && (cmd === 'ALPHAV' || cmd === 'SV') && curVal !== defVal) {
      const finalSrc = list[list.length - 1];
      const finalSettled = finalSrc.transition
        ? formatNumClean(finalSrc.transition.to, 4)
        : finalSrc.valExpr;
      if (isExtraOverlay || finalSettled === defVal) {
        trailingRestores.push(formatSingleEffectEntryTag(cmd, '', defVal));
      }
    }
  }

  return trailingRestores.join('');
}

export function runFakeOverflowFix(cfg: FakeFixConfig): GenerationResult {
  const sourceMeta = analyzeFakeFixSourceMeta(cfg.sourceChart);
  const effBpm =
    sourceMeta.bpmState.kind === 'single' && sourceMeta.bpmState.numericValue
      ? sourceMeta.bpmState.numericValue
      : Math.max(1, Number(cfg.fallbackBpm) || 120);
  const effDiv =
    sourceMeta.divState.kind === 'single' && sourceMeta.divState.numericValue
      ? sourceMeta.divState.numericValue
      : Math.max(1, Math.round(Number(cfg.fallbackDiv) || 16));
  const viewSpeed = toViewNoteSpeed(Math.max(0.5, Math.min(20, Number(cfg.viewRingSpeed) || 7.5)));

  const makeErr = (msg: string): GenerationResult => ({
    ok: false,
    allValid: false,
    errorMessage: msg,
    formulaErrors: {},
    outputText: '',
    renderedChunks: [],
    samples: [],
    sampleCount: 0,
    precision: 2,
    charCount: 0,
    validations: [{ label: msg, passed: false }],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport: null,
    hoistedBpm: effBpm,
    hoistedDiv: effDiv,
  });

  if (!cfg.sourceChart.trim()) {
    return makeErr('请输入待修复的谱面段落');
  }
  const srcReport = analyzeAlphaOutput(cfg.sourceChart);
  if (srcReport.hasErrors) {
    const firstErr = srcReport.issues.find((x) => x.severity === 'error');
    return makeErr(`输入谱面存在语法错误：${firstErr?.message ?? '请检查格式'}`);
  }

  const { streams, bpmSegments, initialBpm } = parseSourceStreams(cfg.sourceChart, effBpm, effDiv);
  let totalFakeNotesFixed = 0;
  let totalDeadFakesPruned = 0;
  let totalExtraStreamsCreated = 0;
  let totalAlphaVInjections = 0;
  let totalNotesMovedToOverlay = 0;

  interface FinalSerializedStream {
    isMain: boolean;
    text: string;
    items: string[];
  }
  const finalStreams: FinalSerializedStream[] = [];

  for (const st of streams) {
    // 1. Analyze every note atom in this stream
    const allUnits: FixNoteUnit[] = [];
    let unitSeq = 1;
    let prunedInStream = 0;

    const evalFakeMeta = (
      kind: NoteBaseKind,
      prio: string[],
      isMine: boolean,
      tAppear: number,
      tHide: number
    ): { tExpire: number; needsAlphaVHide: boolean } | null => {
      // Prune 100%-invisible dead fake notes that stay ALPHAV=0 across their entire approach [tAppear, tHide)
      if (
        isIntervalFullyHiddenBySourceAlphaV(
          st.effects,
          prio,
          isMine,
          tAppear,
          Math.max(tAppear, tHide - 0.004)
        )
      ) {
        prunedInStream++;
        totalDeadFakesPruned++;
        return null;
      }
      const tExpire = tHide + getFakeOverflowDurationSec(kind);
      // If source stream's own <ALPHAV*0> already covers [tHide, tExpire] continuously, no typed hide is needed!
      const alreadyHiddenPost = isIntervalFullyHiddenBySourceAlphaV(
        st.effects,
        prio,
        isMine,
        Math.max(0, tHide - 0.002),
        tExpire + 0.01
      );
      return { tExpire, needsAlphaVHide: !alreadyHiddenPost };
    };

    st.slots.forEach((sl, slotIdx) => {
      const slotCount = sl.noteTokens.length;
      for (const rawTok of sl.noteTokens) {
        const atom = analyzeSimaiNoteToken(rawTok, sl.bpmAtSlot, slotCount);
        if (!atom) continue;

        if (atom.isCompoundStarSlide) {
          // Evaluate Star Head & Slide Body independently!
          const headPrio = buildTargetPriority('star', atom.isMine, atom.isBreak, atom.isEach);
          const headFakeEv = lookupActiveEffect(st.effects, 'FAKE', sl.timeSec, headPrio, true);
          const headIsFake = Boolean(headFakeEv && headFakeEv.boolVal);

          const slidePrio = buildTargetPriority('slide', false, atom.isBreak, atom.isEach);
          const slideFakeEv = lookupActiveEffect(st.effects, 'FAKE', sl.timeSec, slidePrio, true);
          const slideIsFake = Boolean(slideFakeEv && slideFakeEv.boolVal);

          const headAppear = computeNoteAppearTimeSec(
            'star',
            sl.timeSec,
            sl.bpmAtSlot,
            viewSpeed,
            st.effects,
            headPrio
          );
          const slideAppear = computeNoteAppearTimeSec(
            'slide',
            sl.timeSec,
            sl.bpmAtSlot,
            viewSpeed,
            st.effects,
            slidePrio
          );
          const slideEndSec = sl.timeSec + atom.slideWaitSec + atom.slideDurationSec;
          const slideEndPos = atom.slideEndOffsetWholeRat
            ? ratAdd(sl.pos, atom.slideEndOffsetWholeRat)
            : secToApproxWholeRat(slideEndSec, bpmSegments, initialBpm, 64, 'floor');

          if (headIsFake && !slideIsFake) {
            const headCh = resolveAlphaVChannelsForNote(
              'star',
              atom.isMine,
              atom.isBreak,
              atom.isEach,
              st.effects
            );
            const fMeta = evalFakeMeta('star', headPrio, atom.isMine, headAppear, sl.timeSec);
            if (fMeta) {
              allUnits.push({
                id: unitSeq++,
                slotIdx,
                pos: sl.pos,
                judgeSec: sl.timeSec,
                bpmAtJudge: sl.bpmAtSlot,
                token: atom.starHeadOnlyToken ?? `${rawTok}`,
                baseKind: 'star',
                channels: headCh,
                isFake: true,
                needsAlphaVHide: fMeta.needsAlphaVHide,
                tAppear: headAppear,
                tHide: sl.timeSec,
                tExpire: fMeta.tExpire,
                hidePos: sl.pos,
                simGroupKey: `${ratKey(sl.pos)}|${headCh.join(',')}|${sl.timeSec.toFixed(4)}`,
              });
            }
            allUnits.push({
              id: unitSeq++,
              slotIdx,
              pos: sl.pos,
              judgeSec: sl.timeSec,
              bpmAtJudge: sl.bpmAtSlot,
              token: atom.headlessSlideToken ?? rawTok,
              baseKind: 'slide',
              channels: ['slide', 'slidestar'],
              isFake: false,
              needsAlphaVHide: false,
              tAppear: slideAppear,
              tHide: slideEndSec,
              tExpire: slideEndSec,
              hidePos: slideEndPos,
              simGroupKey: `real_${unitSeq}`,
            });
          } else if (!headIsFake && slideIsFake) {
            allUnits.push({
              id: unitSeq++,
              slotIdx,
              pos: sl.pos,
              judgeSec: sl.timeSec,
              bpmAtJudge: sl.bpmAtSlot,
              token: atom.starHeadOnlyToken ?? rawTok,
              baseKind: 'star',
              channels: resolveAlphaVChannelsForNote(
                'star',
                atom.isMine,
                atom.isBreak,
                atom.isEach,
                st.effects
              ),
              isFake: false,
              needsAlphaVHide: false,
              tAppear: headAppear,
              tHide: sl.timeSec,
              tExpire: sl.timeSec,
              hidePos: sl.pos,
              simGroupKey: `real_${unitSeq}`,
            });
            const fMeta = evalFakeMeta('slide', slidePrio, false, slideAppear, slideEndSec);
            if (fMeta) {
              allUnits.push({
                id: unitSeq++,
                slotIdx,
                pos: sl.pos,
                judgeSec: sl.timeSec,
                bpmAtJudge: sl.bpmAtSlot,
                token: atom.headlessSlideToken ?? rawTok,
                baseKind: 'slide',
                channels: ['slide', 'slidestar'],
                isFake: true,
                needsAlphaVHide: fMeta.needsAlphaVHide,
                tAppear: slideAppear,
                tHide: slideEndSec,
                tExpire: fMeta.tExpire,
                hidePos: slideEndPos,
                simGroupKey: `${ratKey(sl.pos)}|slide,slidestar|${slideEndSec.toFixed(4)}`,
              });
            }
          } else if (headIsFake && slideIsFake) {
            const headCh = resolveAlphaVChannelsForNote(
              'star',
              atom.isMine,
              atom.isBreak,
              atom.isEach,
              st.effects
            );
            const hMeta = evalFakeMeta('star', headPrio, atom.isMine, headAppear, sl.timeSec);
            if (hMeta) {
              allUnits.push({
                id: unitSeq++,
                slotIdx,
                pos: sl.pos,
                judgeSec: sl.timeSec,
                bpmAtJudge: sl.bpmAtSlot,
                token: atom.starHeadOnlyToken ?? rawTok,
                baseKind: 'star',
                channels: headCh,
                isFake: true,
                needsAlphaVHide: hMeta.needsAlphaVHide,
                tAppear: headAppear,
                tHide: sl.timeSec,
                tExpire: hMeta.tExpire,
                hidePos: sl.pos,
                simGroupKey: `${ratKey(sl.pos)}|${headCh.join(',')}|${sl.timeSec.toFixed(4)}`,
              });
            }
            const sMeta = evalFakeMeta('slide', slidePrio, false, slideAppear, slideEndSec);
            if (sMeta) {
              allUnits.push({
                id: unitSeq++,
                slotIdx,
                pos: sl.pos,
                judgeSec: sl.timeSec,
                bpmAtJudge: sl.bpmAtSlot,
                token: atom.headlessSlideToken ?? rawTok,
                baseKind: 'slide',
                channels: ['slide', 'slidestar'],
                isFake: true,
                needsAlphaVHide: sMeta.needsAlphaVHide,
                tAppear: slideAppear,
                tHide: slideEndSec,
                tExpire: sMeta.tExpire,
                hidePos: slideEndPos,
                simGroupKey: `${ratKey(sl.pos)}|slide,slidestar|${slideEndSec.toFixed(4)}`,
              });
            }
          } else {
            // Both real: keep original compound token intact!
            allUnits.push({
              id: unitSeq++,
              slotIdx,
              pos: sl.pos,
              judgeSec: sl.timeSec,
              bpmAtJudge: sl.bpmAtSlot,
              token: rawTok,
              baseKind: 'star',
              channels: [
                ...resolveAlphaVChannelsForNote(
                  'star',
                  atom.isMine,
                  atom.isBreak,
                  atom.isEach,
                  st.effects
                ),
                'slide',
                'slidestar',
              ],
              isFake: false,
              needsAlphaVHide: false,
              tAppear: Math.min(headAppear, slideAppear),
              tHide: slideEndSec,
              tExpire: slideEndSec,
              hidePos: slideEndPos,
              simGroupKey: `real_${unitSeq}`,
            });
          }
          continue;
        }

        // Standard note: Tap / Hold / Standalone Star / Headless Slide / Touch / TouchHold / BlockArea
        const prio = buildTargetPriority(atom.baseKind, atom.isMine, atom.isBreak, atom.isEach);
        const fakeEv =
          atom.baseKind === 'blockarea'
            ? null
            : lookupActiveEffect(st.effects, 'FAKE', sl.timeSec, prio, true);
        const isFake = Boolean(fakeEv && fakeEv.boolVal);
        const channels = resolveAlphaVChannelsForNote(
          atom.baseKind,
          atom.isMine,
          atom.isBreak,
          atom.isEach,
          st.effects
        );
        const tAppear = computeNoteAppearTimeSec(
          atom.baseKind,
          sl.timeSec,
          sl.bpmAtSlot,
          viewSpeed,
          st.effects,
          prio
        );

        let tHide = sl.timeSec;
        let hidePos = sl.pos;
        if (atom.baseKind === 'hold' || atom.baseKind === 'touchhold') {
          tHide = sl.timeSec + atom.holdDurationSec;
          hidePos = atom.holdDurationWholeRat
            ? ratAdd(sl.pos, atom.holdDurationWholeRat)
            : secToApproxWholeRat(tHide, bpmSegments, initialBpm, 64, 'floor');
        } else if (atom.baseKind === 'slide') {
          tHide = sl.timeSec + atom.slideWaitSec + atom.slideDurationSec;
          hidePos = atom.slideEndOffsetWholeRat
            ? ratAdd(sl.pos, atom.slideEndOffsetWholeRat)
            : secToApproxWholeRat(tHide, bpmSegments, initialBpm, 64, 'floor');
        }

        if (isFake) {
          const fMeta = evalFakeMeta(atom.baseKind, prio, atom.isMine, tAppear, tHide);
          if (!fMeta) continue;
          allUnits.push({
            id: unitSeq++,
            slotIdx,
            pos: sl.pos,
            judgeSec: sl.timeSec,
            bpmAtJudge: sl.bpmAtSlot,
            token: rawTok,
            baseKind: atom.baseKind,
            channels,
            isFake: true,
            needsAlphaVHide: fMeta.needsAlphaVHide,
            tAppear,
            tHide,
            tExpire: fMeta.tExpire,
            hidePos,
            simGroupKey: `${ratKey(sl.pos)}|${channels.join(',')}|${tHide.toFixed(4)}`,
          });
        } else {
          allUnits.push({
            id: unitSeq++,
            slotIdx,
            pos: sl.pos,
            judgeSec: sl.timeSec,
            bpmAtJudge: sl.bpmAtSlot,
            token: rawTok,
            baseKind: atom.baseKind,
            channels,
            isFake: false,
            needsAlphaVHide: false,
            tAppear,
            tHide,
            tExpire: tHide,
            hidePos,
            simGroupKey: `real_${unitSeq}`,
          });
        }
      }
    });

    const fakeUnits = allUnits.filter((u) => u.isFake);
    const realUnits = allUnits.filter((u) => !u.isFake);

    // Fast path: if this stream had zero fake notes at all, preserve it untouched
    if (fakeUnits.length === 0 && prunedInStream === 0) {
      const buckets = new Map<string, OutputStreamBucket>();
      for (const sl of st.slots) {
        const b = getOrCreateOutBucket(buckets, sl.pos);
        if (sl.explicitBpm !== null) b.bpm = sl.explicitBpm;
        if (sl.effectTags.length > 0) b.rawEffectTags.push(...sl.effectTags);
        if (sl.noteTokens.length > 0) b.noteTokens.push(...sl.noteTokens);
      }
      const ser = serializeOutputBuckets(
        buckets,
        st.totalPos,
        !st.isMain,
        st.isMain,
        '',
        cfg
      );
      finalStreams.push({ isMain: st.isMain, text: ser.text, items: ser.items });
      continue;
    }

    totalFakeNotesFixed += fakeUnits.length;

    // 2. Group simultaneous same-channel fake notes so Each pairs move together
    const fakeGroupsMap = new Map<string, FixNoteUnit[]>();
    for (const fu of fakeUnits) {
      let arr = fakeGroupsMap.get(fu.simGroupKey);
      if (!arr) {
        arr = [];
        fakeGroupsMap.set(fu.simGroupKey, arr);
      }
      arr.push(fu);
    }
    const fakeGroups = Array.from(fakeGroupsMap.values()).sort(
      (a, b) => a[0].tHide - b[0].tHide
    );

    // 3. Interval-Graph Stream Packing:
    //    Stream 0 = original stream (always holds ALL real notes);
    //    Streams 1..K = newly allocated overlay streams for conflicting fake notes.
    const origAssignedUnits: FixNoteUnit[] = [...realUnits];
    const extraStreamsUnits: FixNoteUnit[][] = [];

    for (const grp of fakeGroups) {
      const fitsInOrig = grp.every((u) => !checkUnitConflictsWithStream(origAssignedUnits, u));
      if (fitsInOrig) {
        origAssignedUnits.push(...grp);
        continue;
      }

      let placed = false;
      for (let k = 0; k < extraStreamsUnits.length; k++) {
        const fits = grp.every((u) => !checkUnitConflictsWithStream(extraStreamsUnits[k], u));
        if (fits) {
          extraStreamsUnits[k].push(...grp);
          totalNotesMovedToOverlay += grp.length;
          placed = true;
          break;
        }
      }
      if (!placed) {
        extraStreamsUnits.push([...grp]);
        totalExtraStreamsCreated++;
        totalNotesMovedToOverlay += grp.length;
      }
    }

    // Helper: Inject optimal minimal-subdivision typed ALPHAV hide & restore tags onto a stream's buckets
    const injectAlphaVFixes = (
      units: FixNoteUnit[],
      buckets: Map<string, OutputStreamBucket>,
      existingSlots: Array<{ pos: Rat; timeSec: number }>,
      streamEndPosRef: { pos: Rat }
    ): void => {
      const streamFakes = units.filter((u) => u.isFake && u.needsAlphaVHide);
      if (streamFakes.length === 0) return;

      // Group fake events per individual ALPHAV channel (deduplicating simultaneous hides)
      const byChannel = new Map<string, FixNoteUnit[]>();
      for (const u of streamFakes) {
        for (const ch of u.channels) {
          let list = byChannel.get(ch);
          if (!list) {
            list = [];
            byChannel.set(ch, list);
          }
          list.push(u);
        }
      }

      for (const [ch, list] of byChannel.entries()) {
        list.sort((a, b) => a.tHide - b.tHide);
        // Merge simultaneous identical tHide events on same channel
        const mergedHides: Array<{ hidePos: Rat; tHide: number; tExpire: number }> = [];
        for (const u of list) {
          const prev = mergedHides[mergedHides.length - 1];
          if (prev && Math.abs(prev.tHide - u.tHide) < 1e-4) {
            if (u.tExpire > prev.tExpire) prev.tExpire = u.tExpire;
          } else {
            mergedHides.push({ hidePos: u.hidePos, tHide: u.tHide, tExpire: u.tExpire });
          }
        }

        const allOnCh = units
          .filter((u) => u.channels.includes(ch))
          .sort((a, b) => a.tHide - b.tHide);

        for (const hd of mergedHides) {
          // 1. Hide immediately at exact tHide
          getOrCreateOutBucket(buckets, hd.hidePos).alphaVEntries.set(ch, '0');
          totalAlphaVInjections++;

          // 2. Find earliest subsequent note on this channel in this stream
          const nextNote = allOnCh.find((u) => u.tHide > hd.tHide + 1e-4);
          const tLimit = nextNote ? nextNote.tAppear : Infinity;

          // 3. Pick optimal restore timestamp in [tExpire, tLimit)
          const rest = pickOptimalRestorePos(
            hd.tExpire,
            tLimit,
            existingSlots,
            bpmSegments,
            initialBpm
          );
          const bpmAtRest = secToBpmAtTime(rest.timeSec, bpmSegments, initialBpm);
          const restoreExpr = buildRestoreExprForChannel(ch, rest.timeSec, bpmAtRest, st.effects);
          getOrCreateOutBucket(buckets, rest.pos).alphaVEntries.set(ch, restoreExpr);
          totalAlphaVInjections++;

          if (ratCmp(rest.pos, streamEndPosRef.pos) > 0) {
            streamEndPosRef.pos = rest.pos;
          }
        }
      }
    };

    // 4. Build extra overlay streams (placed BEFORE main stream so `@* ... *@` starts at t=0 cleanly)
    for (const exUnits of extraStreamsUnits) {
      const exBuckets = new Map<string, OutputStreamBucket>();
      let maxExPos = rat(0, 1);
      for (const u of exUnits) {
        getOrCreateOutBucket(exBuckets, u.pos).noteTokens.push(u.token);
        if (ratCmp(u.hidePos, maxExPos) > 0) maxExPos = u.hidePos;
        if (ratCmp(u.pos, maxExPos) > 0) maxExPos = u.pos;
      }

      // Only use THIS overlay stream's own note slots as preferred anchors (avoids snapping to unrelated {48}/{64} slots!)
      const exOwnSlots = Array.from(
        new Map(exUnits.map((u) => [ratKey(u.pos), { pos: u.pos, timeSec: u.judgeSec }])).values()
      ).sort((a, b) => ratCmp(a.pos, b.pos));

      const endRef = { pos: maxExPos };
      injectAlphaVFixes(exUnits, exBuckets, exOwnSlots, endRef);

      // Copy ONLY source effects that actually affect at least one note in this overlay stream!
      const extraTrailing = populatePrunedEffectsForStream(
        st.slots,
        exUnits,
        exBuckets,
        true,
        false,
        endRef.pos,
        bpmSegments,
        initialBpm
      );

      // Mark overlay stream notes as FAKE=TRUE at earliest note slot, and restore FAKE=FALSE at end
      const firstNotePos = exUnits.reduce(
        (minP, u) => (ratCmp(u.pos, minP) < 0 ? u.pos : minP),
        exUnits[0].pos
      );
      getOrCreateOutBucket(exBuckets, firstNotePos).fakeTag = '<FAKE*TRUE>';

      const serEx = serializeOutputBuckets(
        exBuckets,
        endRef.pos,
        true, // NEVER write BPM inside `@* ... *@`
        true,
        `${extraTrailing}<FAKE*FALSE>`,
        cfg
      );
      finalStreams.push({ isMain: false, text: serEx.text, items: serEx.items });
    }

    // 5. Build original stream (with remaining real + non-conflicting fake notes + pruned effects + ALPHAV fixes)
    // Skip emitting a pre-existing overlay stream if all of its notes were offloaded and it has no notes left
    if (!st.isMain && origAssignedUnits.length === 0) {
      continue;
    }

    const origBuckets = new Map<string, OutputStreamBucket>();
    for (const sl of st.slots) {
      if (st.isMain && sl.explicitBpm !== null) {
        getOrCreateOutBucket(origBuckets, sl.pos).bpm = sl.explicitBpm;
      }
    }
    for (const u of origAssignedUnits) {
      getOrCreateOutBucket(origBuckets, u.pos).noteTokens.push(u.token);
    }

    const origOwnSlots = Array.from(
      new Map(
        origAssignedUnits.map((u) => [ratKey(u.pos), { pos: u.pos, timeSec: u.judgeSec }])
      ).values()
    ).sort((a, b) => ratCmp(a.pos, b.pos));

    const origEndRef = { pos: st.totalPos };
    injectAlphaVFixes(origAssignedUnits, origBuckets, origOwnSlots, origEndRef);

    const origTrailing = populatePrunedEffectsForStream(
      st.slots,
      origAssignedUnits,
      origBuckets,
      false,
      st.isMain,
      origEndRef.pos,
      bpmSegments,
      initialBpm
    );

    const serOrig = serializeOutputBuckets(
      origBuckets,
      origEndRef.pos,
      !st.isMain,
      st.isMain,
      origTrailing,
      cfg
    );
    finalStreams.push({ isMain: st.isMain, text: serOrig.text, items: serOrig.items });
  }

  // Assemble final output with hoisted BPM at top, overlay streams in `@* ... *@`, and main stream at bottom
  const overlayBlocks = finalStreams.filter((s) => !s.isMain);
  const mainBlocks = finalStreams.filter((s) => s.isMain);
  const streamMaxChars = cfg.wrapMode === 'chars' && cfg.wrapChars > 0 ? cfg.wrapChars : 0;
  const outParts: string[] = [`(${formatNumClean(initialBpm, 3)})`];
  for (const ov of overlayBlocks) {
    if (ov.text.trim()) {
      outParts.push(formatNoteStreamBlock(ov.text, streamMaxChars));
    }
  }
  for (const mb of mainBlocks) {
    if (mb.text.trim()) {
      outParts.push(mb.text);
    }
  }

  const outputText = outParts.join('\n');
  const allItems = finalStreams.flatMap((s) => s.items);
  const alphaOutputReport = analyzeAlphaOutput(outputText);

  const validations: Array<{ label: string; passed: boolean }> =
    totalFakeNotesFixed === 0 && totalDeadFakesPruned === 0
      ? [{ label: '未检测到需要修复的 FAKE 音符（已原样保留）', passed: true }]
      : [
          ...(totalFakeNotesFixed > 0
            ? [{ label: `修复 FAKE 音符 ${totalFakeNotesFixed} 处`, passed: true }]
            : []),
          ...(totalDeadFakesPruned > 0
            ? [{ label: `清理不可见 FAKE ${totalDeadFakesPruned} 处`, passed: true }]
            : []),
          ...(totalAlphaVInjections > 0
            ? [{ label: `注入 ALPHAV 控制 ${totalAlphaVInjections} 处`, passed: true }]
            : []),
          ...(totalExtraStreamsCreated > 0
            ? [
                {
                  label: `新增并行音符流 ${totalExtraStreamsCreated} 条（分流 ${totalNotesMovedToOverlay} 音符）`,
                  passed: true,
                },
              ]
            : [{ label: '同流无冲突（无需新增音符流）', passed: true }]),
        ];

  return {
    ok: true,
    allValid: !alphaOutputReport.hasErrors,
    formulaErrors: {},
    outputText,
    renderedChunks: allItems,
    samples: [],
    sampleCount: allItems.length,
    precision: 2,
    charCount: outputText.length,
    validations,
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport,
    hoistedBpm: effBpm,
    hoistedDiv: effDiv,
  };
}
