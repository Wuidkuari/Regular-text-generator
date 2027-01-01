/**
 * SV Simplification & Approximation Engine ("整理（近似）SV") for "一键整理谱面 -> 整理谱面".
 *
 * Minimizes emitted character count while keeping worst-case note radial position deviation
 * strictly within the user's tolerance (`tolerancePct` in 0..100%, where 100% = full
 * SPAWN -> DESTROY travel span = 3.575 radial units in MajdataViewAlpha).
 *
 * Guarantees:
 * - Zero note timing drift (all notes, non-SV tags, BPM changes, comments & section markers
 *   remain at their exact original timestamps).
 * - Multi-stream safe: main stream and every `@` / `@* ... *@` overlay stream are optimized
 *   independently without breaking `@` framing or moving `@` after `{div}`.
 * - Multi-channel safe: global `<SV*...>` and typed `<SV*tap=...,hold=...,slide=...>` channels
 *   are optimized independently per non-NULL run and re-merged cleanly onto each slot.
 * - Strictly monotonic in length: if a stream cannot be made shorter, its original text is kept.
 * - At `0%` tolerance: performs 100% lossless cleanup (trailing zeros, constant transitions like
 *   `(1,1,4:1,linear)` -> `1`, redundant consecutive duplicate constants, lossless empty-slot
 *   subdivision compaction).
 */

import { findKnownAlphaTagEnd, formatNoteStreamBlock } from './alphaSyntax';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  toViewNoteSpeed,
} from './noteMonitorSim';
import {
  SvChannelValue,
  SvRat,
  SvTransitionSpec,
  evalAlphaBuiltInEasing,
  parseSvCommandTag,
  svRat,
  svRatAdd,
} from './svSuperposition';

export interface ChartSvSimplifyOptions {
  /** Allowed note position error percentage in [0, 100] (0 = lossless only). */
  tolerancePct: number;
  /** View ring speed (default 7.5), used to convert SV-seconds to radial units. */
  baseRingSpeed?: number;
  /** Optional max subdivision cap for newly compacted empty gaps (0 = unlimited). */
  maxDiv?: number;
}

export interface ChartSvSimplifyResult {
  output: string;
  originalChars: number;
  finalChars: number;
  charsSaved: number;
  /** Actual worst-case note radial deviation across all streams (% of SPAWN->DESTROY span). */
  maxPosErrorPct: number;
  /** Actual worst-case note radial deviation in track radial units. */
  maxPosErrorRadius: number;
  /** Whether the chart contained any `<SV*...>` commands at all. */
  hadAnySv: boolean;
  /** Number of streams whose SV/subdivisions were shortened. */
  streamsSimplified: number;
}

const TRACK_TRAVEL_SPAN = DEFAULT_DESTROY_RADIUS - DEFAULT_SPAWN_RADIUS; // 3.575 radial units
const SECTION_MARKER_RE = /^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/;

// =========================================================================
// 1. Precomputed Built-in Easing Antiderivatives for Fast Exact-Endpoint Fits
// =========================================================================

const FIT_GRID_N = 64;

interface FitBasis {
  name: string;
  /** E(k / N) for k = 0..N */
  eTable: Float64Array;
  /** F(k / N) = integral_0^{k/N} E(u) du for k = 0..N */
  fTable: Float64Array;
  /** Mean M = F(1) */
  mean: number;
}

const CANDIDATE_FIT_EASINGS = [
  'linear',
  'easein',
  'easeout',
  'sinein',
  'sineout',
  'expoin',
  'expoout',
  'circin',
  'circout',
  'easeinout',
  'sineinout',
  'expoinout',
  'smoothstep',
] as const;

function buildFitBasis(name: string): FitBasis {
  const eTable = new Float64Array(FIT_GRID_N + 1);
  const fTable = new Float64Array(FIT_GRID_N + 1);
  const sub = 8; // Simpson sub-steps per grid cell -> very high accuracy
  const h = 1 / (FIT_GRID_N * sub);
  eTable[0] = evalAlphaBuiltInEasing(name, 0, 2);
  fTable[0] = 0;
  let acc = 0;
  for (let k = 0; k < FIT_GRID_N; k++) {
    const u0 = k / FIT_GRID_N;
    let cell = 0;
    for (let s = 0; s < sub; s++) {
      const a = u0 + s * h;
      const b = a + h;
      const m = 0.5 * (a + b);
      cell +=
        ((evalAlphaBuiltInEasing(name, a, 2) +
          4 * evalAlphaBuiltInEasing(name, m, 2) +
          evalAlphaBuiltInEasing(name, b, 2)) *
          h) /
        6;
    }
    acc += cell;
    eTable[k + 1] = evalAlphaBuiltInEasing(name, (k + 1) / FIT_GRID_N, 2);
    fTable[k + 1] = acc;
  }
  return { name, eTable, fTable, mean: acc };
}

const FIT_BASES: readonly FitBasis[] = CANDIDATE_FIT_EASINGS.map(buildFitBasis);
const FIT_BASIS_MAP = new Map<string, FitBasis>(FIT_BASES.map((b) => [b.name, b]));

function sampleBasisF(basis: FitBasis, uRaw: number): number {
  const u = Math.max(0, Math.min(1, uRaw));
  const scaled = u * FIT_GRID_N;
  const idx = Math.min(FIT_GRID_N - 1, Math.floor(scaled));
  const frac = scaled - idx;
  return basis.fTable[idx] + (basis.fTable[idx + 1] - basis.fTable[idx]) * frac;
}

/** Definite integral `∫_0^u E(s) ds` for any Alpha easing + power. */
function integrateEasingTo(name: string, uRaw: number, power = 2): number {
  const u = Math.max(0, Math.min(1, uRaw));
  if (u <= 0) return 0;
  const key = name.trim().toLowerCase();
  if (key === 'linear') return 0.5 * u * u;
  if (Math.abs(power - 2) < 1e-6) {
    const cached = FIT_BASIS_MAP.get(key);
    if (cached) return sampleBasisF(cached, u);
  }
  // Composite Simpson's rule (24 steps) for custom powers or bounce/elastic/back
  const steps = 24;
  const h = u / steps;
  let sum = evalAlphaBuiltInEasing(key, 0, power) + evalAlphaBuiltInEasing(key, u, power);
  for (let i = 1; i < steps; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * evalAlphaBuiltInEasing(key, i * h, power);
  }
  return (sum * h) / 3;
}

// =========================================================================
// 2. Formatting & Rational Helpers
// =========================================================================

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

function roundToDecimals(v: number, decimals: number): number {
  if (!Number.isFinite(v)) return 0;
  const factor = Math.pow(10, decimals);
  const r = Math.round(v * factor) / factor;
  return Math.abs(r) < 1e-12 ? 0 : r;
}

function formatCompactNum(v: number, maxDecimals = 4): string {
  if (!Number.isFinite(v)) return '0';
  const r = roundToDecimals(v, maxDecimals);
  if (Math.abs(r) < 1e-12) return '0';
  let s = r.toFixed(maxDecimals);
  if (s.includes('.')) {
    s = s.replace(/\.?0+$/, '');
  }
  return s === '-0' || s === '' ? '0' : s;
}

/**
 * Format duration for `<SV*(v0,v1,dur,func)>` (valid under `isBeatLiteral`: either `den:num`
 * or plain positive seconds like `0.5`, picking the shortest exact representation).
 */
function formatShortestTransitionDuration(
  durRat: SvRat | null,
  durSec: number,
  bpmConst: boolean,
  bpm: number
): string {
  const candidates: string[] = [];
  if (bpmConst && durRat && durRat.n > 0 && durRat.d > 0 && durRat.d <= 8192) {
    candidates.push(`${durRat.d}:${durRat.n}`);
  }
  // Also check if plain seconds is exact (within 1e-6 s) and shorter
  for (const dec of [0, 1, 2, 3, 4]) {
    const s = formatCompactNum(durSec, dec);
    const parsed = Number(s);
    if (parsed > 0 && Math.abs(parsed - durSec) <= 1e-6) {
      candidates.push(s);
      break;
    }
  }
  if (candidates.length === 0) {
    // Fallback: rational from durSec at current bpm or 4-dec seconds
    const fallbackSec = formatCompactNum(Math.max(1e-4, durSec), 4);
    if (bpmConst && bpm > 0) {
      const whole = durSec / (240 / bpm);
      for (const den of [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 1024]) {
        const num = Math.round(whole * den);
        if (num > 0 && Math.abs(num / den - whole) < 1e-6) {
          const g = gcdInt(num, den);
          candidates.push(`${den / g}:${num / g}`);
          break;
        }
      }
    }
    candidates.push(fallbackSec);
  }
  candidates.sort((a, b) => a.length - b.length);
  return candidates[0];
}

function formatSvEntryBody(target: string, val: SvChannelValue, maxDecimals = 4): string {
  const prefix = target ? `${target}=` : '';
  if (val.kind === 'null') return `${prefix}NULL`;
  if (val.kind === 'const') {
    return `${prefix}${formatCompactNum(val.value, maxDecimals)}`;
  }
  const tr = val.trans;
  const s0 = formatCompactNum(tr.v0, maxDecimals);
  const s1 = formatCompactNum(tr.v1, maxDecimals);
  const fn = tr.easing.trim().toLowerCase() || 'linear';
  const needsPower =
    tr.hasExplicitPower &&
    (fn === 'easein' || fn === 'easeout' || fn === 'easeinout') &&
    Math.abs(tr.power - 2) > 1e-4;
  return needsPower
    ? `${prefix}(${s0},${s1},${tr.durRaw},${fn},${formatCompactNum(tr.power, 3)})`
    : `${prefix}(${s0},${s1},${tr.durRaw},${fn})`;
}

// =========================================================================
// 3. Stream Parsing (Preserving Notes, Non-SV Tags, BPM, Comments, Framing)
// =========================================================================

interface ParsedSlot {
  index: number;
  bpm: number;
  div: number;
  fixedSec: number | null;
  durRat: SvRat | null; // exact rational whole-note fraction when div is clean integer/rational
  dtSec: number;
  startSec: number;
  endSec: number;
  bpmPrefix: string[];
  /** Preserved non-SV tokens before the note (non-SV tags, comments, section markers) */
  nonSvTags: string[];
  /** Parsed `<SV*...>` entries on this slot, in source order */
  svEntries: Array<{ target: string; value: SvChannelValue }>;
  noteText: string;
  hasRealNote: boolean;
  /** Trailing inline comments or markers attached before the comma */
  hasCommentOrMarker: boolean;
  hadNewlineBefore: boolean;
  /** Effective HS multiplier active for notes on this slot */
  activeHs: number;
}

function isRealNoteContent(noteText: string): boolean {
  const clean = noteText.replace(/\s+/g, '').trim();
  return Boolean(clean && clean !== 'E');
}

function extractHsNumericFromTag(rawTag: string): number | null {
  const inner = rawTag.slice(1, -1);
  const starIdx = inner.indexOf('*');
  if (starIdx <= 0) return null;
  if (inner.slice(0, starIdx).trim().toUpperCase() !== 'HS') return null;
  const body = inner.slice(starIdx + 1).trim();
  if (!body) return null;
  // Use first global numeric HS if present
  const parts = body.split(',');
  for (const part of parts) {
    const p = part.trim();
    if (!p || p.includes('=')) continue;
    if (p.toUpperCase() === 'NULL') return 1;
    const n = Number(p);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function parseStreamSlots(
  streamText: string,
  initBpm: number,
  initDiv: number
): {
  slots: ParsedSlot[];
  trailingText: string;
  leadingCommentsAndBpm: string;
  endBpm: number;
  endDiv: number;
} {
  const slots: ParsedSlot[] = [];
  let bpm = initBpm;
  let div = initDiv;
  let fixedSec: number | null = null;
  let curSec = 0;
  let activeHs = 1;

  let bpmPrefix: string[] = [];
  let nonSvTags: string[] = [];
  let svEntries: Array<{ target: string; value: SvChannelValue }> = [];
  let noteBuf = '';
  let hasCommentOrMarker = false;
  let sawNl = false;

  const len = streamText.length;
  let i = 0;
  while (i < len) {
    const ch = streamText[i];

    // Block comment `|*...*|`
    if (ch === '|' && streamText[i + 1] === '*') {
      const end = streamText.indexOf('*|', i + 2);
      const stop = end === -1 ? len : end + 2;
      nonSvTags.push(streamText.slice(i, stop));
      hasCommentOrMarker = true;
      i = stop;
      continue;
    }

    // Line comment `||...`
    if (ch === '|' && streamText[i + 1] === '|') {
      const nl = streamText.indexOf('\n', i + 2);
      const stop = nl === -1 ? len : nl;
      nonSvTags.push(streamText.slice(i, stop) + (nl === -1 ? '' : '\n'));
      hasCommentOrMarker = true;
      sawNl = true;
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    // Section color marker `@RRGGBB` / `@NULL`
    if (ch === '@') {
      const sm = streamText.slice(i).match(SECTION_MARKER_RE);
      if (sm) {
        nonSvTags.push(sm[0]);
        hasCommentOrMarker = true;
        i += sm[0].length;
        continue;
      }
    }

    // BPM `(120)`
    if (ch === '(') {
      const close = streamText.indexOf(')', i + 1);
      if (close !== -1) {
        const inner = streamText.slice(i + 1, close).trim();
        const v = Number(inner);
        if (Number.isFinite(v) && v > 0) {
          bpm = v;
          bpmPrefix.push(streamText.slice(i, close + 1));
          i = close + 1;
          continue;
        }
      }
    }

    // Division `{16}` or `{#0.5}`
    if (ch === '{') {
      const close = streamText.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = streamText.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) {
            fixedSec = sec;
            i = close + 1;
            continue;
          }
        } else {
          const d = Number(inner);
          if (Number.isFinite(d) && d > 0) {
            div = d;
            fixedSec = null;
            i = close + 1;
            continue;
          }
        }
      }
    }

    // Alpha effect tag `<CMD*...>`
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(streamText, i);
      if (close !== -1) {
        const rawTag = streamText.slice(i, close + 1);
        const parsedSv = parseSvCommandTag(rawTag, bpm);
        if (parsedSv.length > 0) {
          svEntries.push(...parsedSv);
        } else {
          const hsVal = extractHsNumericFromTag(rawTag);
          if (hsVal !== null) activeHs = hsVal;
          nonSvTags.push(rawTag);
        }
        i = close + 1;
        continue;
      }
    }

    // Slot boundary `,`
    if (ch === ',') {
      const dtSec = fixedSec !== null ? fixedSec : 240 / (bpm * div);
      let durRat: SvRat | null = null;
      if (fixedSec === null) {
        if (Math.abs(div - Math.round(div)) < 1e-6 && div <= 16384) {
          durRat = svRat(1, Math.round(div));
        } else {
          // Handle fractional subdivisions like {1.5} = 2/3 whole notes -> rat(2, 3)
          const scaled = Math.round(div * 100);
          if (Math.abs(div * 100 - scaled) < 1e-4) {
            durRat = svRat(100, scaled);
          }
        }
      }
      const trimmedNote = noteBuf.trim();
      slots.push({
        index: slots.length,
        bpm,
        div,
        fixedSec,
        durRat,
        dtSec,
        startSec: curSec,
        endSec: curSec + dtSec,
        bpmPrefix,
        nonSvTags,
        svEntries,
        noteText: trimmedNote,
        hasRealNote: isRealNoteContent(trimmedNote),
        hasCommentOrMarker,
        hadNewlineBefore: sawNl,
        activeHs,
      });
      curSec += dtSec;
      bpmPrefix = [];
      nonSvTags = [];
      svEntries = [];
      noteBuf = '';
      hasCommentOrMarker = false;
      sawNl = false;
      i++;
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      if (!noteBuf.trim() && svEntries.length === 0 && nonSvTags.length === 0) {
        sawNl = true;
      }
      i++;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }

    noteBuf += ch;
    i++;
  }

  // Reconstruct any trailing tokens after the final comma (e.g. `E` or trailing comment)
  const trailingParts: string[] = [];
  if (bpmPrefix.length > 0) trailingParts.push(bpmPrefix.join(''));
  if (nonSvTags.length > 0) trailingParts.push(nonSvTags.join(''));
  if (svEntries.length > 0) {
    trailingParts.push(`<SV*${svEntries.map((e) => formatSvEntryBody(e.target, e.value, 4)).join(',')}>`);
  }
  if (noteBuf.trim()) trailingParts.push(noteBuf.trim());

  return {
    slots,
    trailingText: trailingParts.join(''),
    leadingCommentsAndBpm: '',
    endBpm: bpm,
    endDiv: div,
  };
}

// =========================================================================
// 4. Exact Channel Integral Trajectory & O(M) Position Error Evaluator
// =========================================================================

interface ChannelSvEvent {
  slotIdx: number;
  timeSec: number;
  value: SvChannelValue;
}

interface RefChannelTrajectory {
  /** Strictly increasing timestamps covering every slot boundary and transition interior */
  ts: Float64Array;
  /** Exact cumulative SV integral `I_orig(t) = ∫_0^t SV_orig(τ) dτ` */
  cumI: Float64Array;
  /** Exact mean original SV on each grid cell `[ts[m], ts[m+1]]` */
  segAvgSv: Float64Array;
  /** 1 if cell `[ts[m], ts[m+1]]` belongs to a contiguous static freeze (`|SV_orig| < 1e-4`, dur >= 25ms) */
  freezeCellMask: Uint8Array;
  /** 1 if cell lies inside a short (< 45ms) original transition (exempt from instantaneous velocity RMS penalty) */
  shortTransCellMask: Uint8Array;
  /** Time-weighted RMS of original SV over the run (floored at 1.0) */
  rmsOrigSv: number;
  /** Reference steady-state SV at stream end `T_end` */
  endSv: number;
  /** Reference maximum |SV| encountered in the original channel */
  maxAbsSv: number;
  /** Checkpoints for notes affected by this channel: `(gridIdx, effectiveSpeed)` */
  noteChecks: Array<{ gridIdx: number; vEff: number }>;
  /** Default vEff (used for pure-SV snippets & ending continuity check) */
  defaultVEff: number;
  /** Reference error scale in radial units (3.575 for ring notes, 1.0 for normalized slides) */
  errorScaleSpan: number;
  /** Whether this channel is `slide` (normalized progress scale) */
  isSlideChannel: boolean;
}

/**
 * Perceptually calibrated radial error budget for `tolerancePct` in `[0, 100]`:
 * - 0%   -> 0.000 r (strictly lossless)
 * - 2%   -> 0.010 r (~0.27% of track, visually imperceptible)
 * - 5%   -> 0.029 r (~0.82% of track, very faithful)
 * - 10%  -> 0.074 r (~2.08% of track)
 * - 25%  -> 0.304 r (~8.50% of track)
 * - 50%  -> 1.001 r (~28.0% of track)
 * - 100% -> 3.575 r (100% of track)
 */
function computePerceptualAllowedRadius(tolerancePct: number, errorScaleSpan: number): number {
  const p = Math.max(0, Math.min(100, tolerancePct)) / 100;
  if (p <= 0) return 0;
  return errorScaleSpan * (0.2 * p + 0.8 * p * p);
}

/**
 * Evaluate integral of a single `SvChannelValue` active from `evStart` over `[a, b]`
 * (where `evStart <= a <= b`).
 */
function integrateChannelValueOver(
  val: SvChannelValue,
  evStart: number,
  a: number,
  b: number
): number {
  const dt = b - a;
  if (dt <= 0) return 0;
  if (val.kind === 'const') return val.value * dt;
  if (val.kind === 'null') return 1 * dt;

  const tr = val.trans;
  if (tr.durSec <= 1e-9) {
    return tr.v1 * dt;
  }
  const evEnd = evStart + tr.durSec;
  let total = 0;

  // Ramp portion: [a, min(b, evEnd)]
  if (a < evEnd) {
    const rEnd = Math.min(b, evEnd);
    const uA = Math.max(0, Math.min(1, (a - evStart) / tr.durSec));
    const uB = Math.max(0, Math.min(1, (rEnd - evStart) / tr.durSec));
    const fDiff = integrateEasingTo(tr.easing, uB, tr.power) - integrateEasingTo(tr.easing, uA, tr.power);
    total += tr.v0 * (rEnd - a) + (tr.v1 - tr.v0) * tr.durSec * fDiff;
  }

  // Post-ramp steady portion: [max(a, evEnd), b]
  if (b > evEnd) {
    const sStart = Math.max(a, evEnd);
    total += tr.v1 * (b - sStart);
  }

  return total;
}

function evalChannelValueAt(val: SvChannelValue, evStart: number, t: number): number {
  if (val.kind === 'const') return val.value;
  if (val.kind === 'null') return 1;
  const tr = val.trans;
  if (tr.durSec <= 1e-9 || t >= evStart + tr.durSec) return tr.v1;
  if (t <= evStart) return tr.v0;
  const u = (t - evStart) / tr.durSec;
  return tr.v0 + (tr.v1 - tr.v0) * evalAlphaBuiltInEasing(tr.easing, u, tr.power);
}

/**
 * Evaluate cumulative integral `I(ts[m])` for a sorted list of non-NULL events on `[0, T_end]`
 * with initial active SV `initVal` (active from `t = 0`).
 */
function evaluateEventListIntegralOnGrid(
  events: ReadonlyArray<ChannelSvEvent>,
  initVal: SvChannelValue,
  ts: Float64Array,
  outCumI: Float64Array
): number {
  let evIdx = 0;
  let activeVal: SvChannelValue = initVal;
  let activeStart = 0;

  // Apply any events right at t = 0
  while (evIdx < events.length && events[evIdx].timeSec <= ts[0] + 1e-9) {
    activeVal = events[evIdx].value;
    activeStart = events[evIdx].timeSec;
    evIdx++;
  }

  outCumI[0] = 0;
  let acc = 0;
  const M = ts.length;

  for (let m = 0; m < M - 1; m++) {
    let curT = ts[m];
    const nextT = ts[m + 1];

    while (evIdx < events.length && events[evIdx].timeSec < nextT - 1e-9) {
      const evT = events[evIdx].timeSec;
      if (evT > curT + 1e-11) {
        acc += integrateChannelValueOver(activeVal, activeStart, curT, evT);
        curT = evT;
      }
      activeVal = events[evIdx].value;
      activeStart = evT;
      evIdx++;
    }

    if (nextT > curT + 1e-11) {
      acc += integrateChannelValueOver(activeVal, activeStart, curT, nextT);
    }

    // Advance events sitting exactly on nextT
    while (evIdx < events.length && events[evIdx].timeSec <= nextT + 1e-9) {
      activeVal = events[evIdx].value;
      activeStart = events[evIdx].timeSec;
      evIdx++;
    }

    outCumI[m + 1] = acc;
  }

  const endT = ts[M - 1];
  return evalChannelValueAt(activeVal, activeStart, endT);
}

/**
 * Build the dense reference trajectory for a contiguous non-NULL run of a channel.
 * Note: `runStartSec` .. `runEndSec` is the time interval covered by this run.
 */
function buildRefTrajectoryForRun(
  slots: ReadonlyArray<ParsedSlot>,
  runEvents: ReadonlyArray<ChannelSvEvent>,
  runStartSec: number,
  runEndSec: number,
  initVal: SvChannelValue,
  target: string,
  viewSpeed: number
): RefChannelTrajectory {
  const timeSet = new Set<number>();
  timeSet.add(runStartSec);
  timeSet.add(runEndSec);

  for (const sl of slots) {
    if (sl.startSec >= runStartSec - 1e-9 && sl.startSec <= runEndSec + 1e-9) {
      timeSet.add(Math.max(runStartSec, Math.min(runEndSec, sl.startSec)));
    }
    if (sl.endSec >= runStartSec - 1e-9 && sl.endSec <= runEndSec + 1e-9) {
      timeSet.add(Math.max(runStartSec, Math.min(runEndSec, sl.endSec)));
    }
  }

  // Add interior sample points across every transition so curved SV ramps are captured accurately
  let maxAbsSv = initVal.kind === 'const' ? Math.abs(initVal.value) : 1;
  for (let i = 0; i < runEvents.length; i++) {
    const ev = runEvents[i];
    const t0 = Math.max(runStartSec, Math.min(runEndSec, ev.timeSec));
    timeSet.add(t0);
    if (ev.value.kind === 'const') {
      maxAbsSv = Math.max(maxAbsSv, Math.abs(ev.value.value));
    } else if (ev.value.kind === 'transition') {
      const tr = ev.value.trans;
      maxAbsSv = Math.max(maxAbsSv, Math.abs(tr.v0), Math.abs(tr.v1));
      const nextEvT = i + 1 < runEvents.length ? runEvents[i + 1].timeSec : runEndSec;
      const tEnd = Math.min(runEndSec, nextEvT, ev.timeSec + tr.durSec);
      if (tEnd > t0 + 1e-7) {
        const subSamples = 8;
        for (let k = 1; k <= subSamples; k++) {
          timeSet.add(t0 + ((tEnd - t0) * k) / subSamples);
        }
      }
    }
  }

  // Sort & deduplicate timestamps within 1e-8 s
  const sortedRaw = Array.from(timeSet).sort((a, b) => a - b);
  const dedup: number[] = [];
  for (const t of sortedRaw) {
    if (dedup.length === 0 || t - dedup[dedup.length - 1] > 1e-8) {
      dedup.push(t);
    }
  }
  if (dedup.length < 2) {
    dedup.push(runStartSec + 1e-6);
  }
  const ts = Float64Array.from(dedup);
  const cumI = new Float64Array(ts.length);
  const endSv = evaluateEventListIntegralOnGrid(runEvents, initVal, ts, cumI);

  // Precompute per-cell average original SV, freeze spans, short-transition spans, and RMS velocity
  const cellCount = Math.max(1, ts.length - 1);
  const segAvgSv = new Float64Array(cellCount);
  const freezeCellMask = new Uint8Array(cellCount);
  const shortTransCellMask = new Uint8Array(cellCount);

  const shortTransSpans: Array<{ a: number; b: number }> = [];
  for (let i = 0; i < runEvents.length; i++) {
    const ev = runEvents[i];
    if (ev.value.kind === 'transition') {
      const nextEvT = i + 1 < runEvents.length ? runEvents[i + 1].timeSec : runEndSec;
      const effDur = Math.min(ev.value.trans.durSec, Math.max(0, nextEvT - ev.timeSec));
      if (effDur > 1e-7 && effDur <= 0.048) {
        shortTransSpans.push({ a: ev.timeSec, b: ev.timeSec + effDur });
      }
    }
  }

  let totalDur = 0;
  let sumSqWeighted = 0;
  let freezeRunStart = -1;
  let freezeRunDur = 0;
  const markFreezeRun = (startIdx: number, endIdx: number, dur: number) => {
    if (startIdx >= 0 && dur >= 0.025) {
      for (let k = startIdx; k < endIdx; k++) freezeCellMask[k] = 1;
    }
  };

  for (let m = 0; m < cellCount; m++) {
    const dt = ts[m + 1] - ts[m];
    const avg = dt > 1e-11 ? (cumI[m + 1] - cumI[m]) / dt : 0;
    segAvgSv[m] = avg;
    if (dt > 0) {
      totalDur += dt;
      sumSqWeighted += avg * avg * dt;
    }
    if (Math.abs(avg) < 1e-4) {
      if (freezeRunStart < 0) {
        freezeRunStart = m;
        freezeRunDur = dt;
      } else {
        freezeRunDur += dt;
      }
    } else {
      markFreezeRun(freezeRunStart, m, freezeRunDur);
      freezeRunStart = -1;
      freezeRunDur = 0;
    }
    if (shortTransSpans.length > 0) {
      const mid = 0.5 * (ts[m] + ts[m + 1]);
      for (let s = 0; s < shortTransSpans.length; s++) {
        if (mid >= shortTransSpans[s].a - 1e-7 && mid <= shortTransSpans[s].b + 1e-7) {
          shortTransCellMask[m] = 1;
          break;
        }
      }
    }
  }
  markFreezeRun(freezeRunStart, cellCount, freezeRunDur);
  const rmsOrigSv = Math.max(1, totalDur > 1e-9 ? Math.sqrt(sumSqWeighted / totalDur) : 1);

  // Locate note checkpoints in this run
  const isSlideChannel = target === 'slide' || target === 'slidestar';
  const noteChecks: Array<{ gridIdx: number; vEff: number }> = [];
  const defaultHs = slots.length > 0 ? slots[0].activeHs : 1;
  const runDur = Math.max(0.1, runEndSec - runStartSec);
  const defaultVEff = isSlideChannel ? 1 / runDur : viewSpeed * defaultHs;

  const findNearestIdx = (t: number): number => {
    let lo = 0;
    let hi = ts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(ts[lo - 1] - t) < Math.abs(ts[lo] - t)) return lo - 1;
    return lo;
  };

  for (const sl of slots) {
    if (!sl.hasRealNote) continue;
    if (sl.startSec < runStartSec - 1e-9 || sl.startSec > runEndSec + 1e-9) continue;
    // Match slide vs ring notes when target is typed
    const hasSlideOp = /[-^v<>pqszVw]/.test(sl.noteText);
    if (isSlideChannel && !hasSlideOp) continue;
    const gIdx = findNearestIdx(sl.startSec);
    const vEff = isSlideChannel ? 1 / runDur : viewSpeed * sl.activeHs;
    noteChecks.push({ gridIdx: gIdx, vEff });
  }

  return {
    ts,
    cumI,
    segAvgSv,
    freezeCellMask,
    shortTransCellMask,
    rmsOrigSv,
    endSv,
    maxAbsSv: Math.max(1, maxAbsSv),
    noteChecks,
    defaultVEff,
    errorScaleSpan: isSlideChannel ? 1.0 : TRACK_TRAVEL_SPAN,
    isSlideChannel,
  };
}

/**
 * Exact O(M) multi-criteria fidelity check for a candidate event list against `ref`:
 * 1) Perceptually calibrated note radial position deviation (`maxErrR <= allowedR`)
 * 2) Ending steady-state SV continuity (`endSvOk`)
 * 3) Static freeze (`SV=0`) & sign-reversal protection at low/medium tolerances
 * 4) Time-weighted velocity shape RMS fidelity (prevents flattening AQ pulses / stutters / Expo ramps)
 */
function evaluateCandidateExactError(
  candEvents: ReadonlyArray<ChannelSvEvent>,
  initVal: SvChannelValue,
  ref: RefChannelTrajectory,
  tolerancePct: number,
  scratchCumI: Float64Array
): { maxErrR: number; maxErrPct: number; endSvOk: boolean; shapeOk: boolean; accepted: boolean } {
  const candEndSv = evaluateEventListIntegralOnGrid(candEvents, initVal, ref.ts, scratchCumI);
  const M = ref.ts.length;
  const p = Math.max(0, Math.min(100, tolerancePct)) / 100;
  const maxAllowedR = computePerceptualAllowedRadius(tolerancePct, ref.errorScaleSpan);

  // 1. Check ending steady-state SV continuity so snippet remains safe when spliced into a chart
  let endSvOk = true;
  if (tolerancePct <= 0) {
    endSvOk = Math.abs(candEndSv - ref.endSv) <= 1e-6;
  } else {
    const endDriftR = Math.abs(candEndSv - ref.endSv) * 0.4 * ref.defaultVEff;
    const endRelDiff = Math.abs(candEndSv - ref.endSv) / Math.max(1, Math.abs(ref.endSv));
    const maxEndRel = 0.45 * p + 1.5 * p * p;
    endSvOk = endDriftR <= maxAllowedR + 1e-9 && endRelDiff <= maxEndRel + 1e-6;
  }

  // 2. Exact O(M) worst-case note radial position deviation
  let maxErrR = 0;

  if (ref.noteChecks.length > 0) {
    let prefMin = Infinity;
    let prefMax = -Infinity;
    let checkPtr = 0;
    for (let m = 0; m < M; m++) {
      const dI = scratchCumI[m] - ref.cumI[m];
      if (dI < prefMin) prefMin = dI;
      if (dI > prefMax) prefMax = dI;
      while (checkPtr < ref.noteChecks.length && ref.noteChecks[checkPtr].gridIdx === m) {
        const chk = ref.noteChecks[checkPtr];
        const swing = Math.max(dI - prefMin, prefMax - dI);
        const errR = chk.vEff * swing;
        if (errR > maxErrR) maxErrR = errR;
        checkPtr++;
      }
    }
    const endDI = scratchCumI[M - 1] - ref.cumI[M - 1];
    const endSwingR = ref.defaultVEff * Math.max(endDI - prefMin, prefMax - endDI);
    if (endSwingR > maxErrR) maxErrR = endSwingR;
  } else {
    let minDI = Infinity;
    let maxDI = -Infinity;
    for (let m = 0; m < M; m++) {
      const dI = scratchCumI[m] - ref.cumI[m];
      if (dI < minDI) minDI = dI;
      if (dI > maxDI) maxDI = dI;
    }
    maxErrR = ref.defaultVEff * (maxDI - minDI);
  }

  // 3. Motion-shape, static-freeze, and sign-reversal fidelity guard
  let shapeOk = true;
  if (tolerancePct > 0 && tolerancePct < 99.5) {
    const protectFreeze = tolerancePct < 40;
    const protectSign = tolerancePct < 35;
    const maxFreezeCreepSv = 0.08 * p;
    const velRmsAllowed = (1.5 * p + 2.0 * p * p) * ref.rmsOrigSv;

    let velErrSqDur = 0;
    let velTotalDur = 0;

    for (let m = 0; m < M - 1; m++) {
      const dt = ref.ts[m + 1] - ref.ts[m];
      if (dt <= 1e-10) continue;
      const svOrig = ref.segAvgSv[m];
      const svCand = (scratchCumI[m + 1] - scratchCumI[m]) / dt;

      if (protectFreeze && ref.freezeCellMask[m] === 1) {
        if (Math.abs(svCand) > maxFreezeCreepSv + 1e-6) {
          shapeOk = false;
          break;
        }
      }

      if (
        protectSign &&
        ref.shortTransCellMask[m] === 0 &&
        dt >= 0.02 &&
        Math.abs(svOrig) >= 0.08 &&
        svOrig * svCand < -1e-4
      ) {
        shapeOk = false;
        break;
      }

      // Accumulate velocity RMS on sustained cells (excluding short <45ms original transitions
      // so short transitions can still collapse to exact-integral constants cleanly)
      if (ref.shortTransCellMask[m] === 0) {
        const diff = svCand - svOrig;
        velErrSqDur += diff * diff * dt;
        velTotalDur += dt;
      }
    }

    if (shapeOk && velTotalDur > 1e-9) {
      const velRms = Math.sqrt(velErrSqDur / velTotalDur);
      if (velRms > velRmsAllowed + 1e-6) {
        shapeOk = false;
      }
    }
  }

  const maxErrPct = (maxErrR / ref.errorScaleSpan) * 100;
  const accepted = endSvOk && shapeOk && maxErrR <= maxAllowedR + 1e-9;
  return { maxErrR, maxErrPct, endSvOk, shapeOk, accepted };
}

// =========================================================================
// 5. Local Segment Fitters (Const + Exact-Endpoint Alpha Transition Fitter)
// =========================================================================

function sampleRefIntegral(ref: RefChannelTrajectory, t: number): number {
  const ts = ref.ts;
  const n = ts.length;
  if (t <= ts[0]) return ref.cumI[0];
  if (t >= ts[n - 1]) return ref.cumI[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (ts[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = ts[hi] - ts[lo];
  const frac = span > 1e-12 ? (t - ts[lo]) / span : 0;
  return ref.cumI[lo] + (ref.cumI[hi] - ref.cumI[lo]) * frac;
}

/**
 * Evaluate peak local integral swing `max_{u} |ΔI_local(u)|` and endpoint residual `|ΔI_local(1)|`
 * for a candidate `SvChannelValue` spanning `[tA, tB]`.
 */
function measureLocalSpanError(
  val: SvChannelValue,
  tA: number,
  tB: number,
  ref: RefChannelTrajectory,
  refIA: number,
  refIB: number,
  tolerancePct: number
): { maxLocalSwingSvSec: number; endResidSvSec: number; localShapeOk: boolean } {
  const dt = tB - tA;
  if (dt <= 1e-9) return { maxLocalSwingSvSec: 0, endResidSvSec: 0, localShapeOk: true };
  const samples = 16;
  const subDt = dt / samples;
  let minD = 0;
  let maxD = 0;
  let endD = 0;
  let prevCandI = 0;
  let prevOrigI = 0;
  let velSqSum = 0;
  let origSqSum = 0;

  const p = Math.max(0, Math.min(100, tolerancePct)) / 100;
  const protectFreeze = tolerancePct > 0 && tolerancePct < 40 && dt >= 0.048;
  const protectSign = tolerancePct > 0 && tolerancePct < 35 && dt >= 0.048;
  const maxFreezeCreepSv = 0.08 * p;
  let localShapeOk = true;

  for (let k = 1; k <= samples; k++) {
    const t = tA + (dt * k) / samples;
    const candI = integrateChannelValueOver(val, tA, tA, t);
    const origI = (k === samples ? refIB : sampleRefIntegral(ref, t)) - refIA;
    const d = candI - origI;
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
    if (k === samples) endD = d;

    const svCand = (candI - prevCandI) / subDt;
    const svOrig = (origI - prevOrigI) / subDt;
    prevCandI = candI;
    prevOrigI = origI;

    // Check whether this sample midpoint sits inside a short (<48ms) original transition
    const sampleMid = t - 0.5 * subDt;
    let inShortTrans = false;
    let lo = 0;
    let hi = ref.ts.length - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sampleMid < ref.ts[mid]) hi = mid - 1;
      else if (sampleMid > ref.ts[mid + 1]) lo = mid + 1;
      else {
        inShortTrans = ref.shortTransCellMask[mid] === 1;
        break;
      }
    }

    if (!inShortTrans) {
      if (protectFreeze && Math.abs(svOrig) < 1e-4 && Math.abs(svCand) > maxFreezeCreepSv + 1e-6) {
        localShapeOk = false;
      }
      if (protectSign && Math.abs(svOrig) >= 0.08 && svOrig * svCand < -1e-4) {
        localShapeOk = false;
      }
      const diff = svCand - svOrig;
      velSqSum += diff * diff;
      origSqSum += svOrig * svOrig;
    }
  }

  // Enforce local velocity RMS on sustained spans (>= 48ms) so DP never merges across sharp
  // AQ pulses / stutters / Expo knees, while still allowing short transitions (< 48ms) to collapse to const
  if (localShapeOk && dt >= 0.048 && tolerancePct > 0 && tolerancePct < 99.5) {
    const localVelRms = Math.sqrt(velSqSum / samples);
    const localRefScale = Math.max(1, ref.rmsOrigSv, Math.sqrt(origSqSum / samples));
    const localVelAllowed = (1.6 * p + 2.2 * p * p) * localRefScale;
    if (localVelRms > localVelAllowed + 1e-6) {
      localShapeOk = false;
    }
  }

  return {
    maxLocalSwingSvSec: maxD - minD,
    endResidSvSec: Math.abs(endD),
    localShapeOk,
  };
}

interface BestSegmentCandidate {
  value: SvChannelValue;
  /** Encoded text length of this SV entry (including target= if typed) */
  charCost: number;
  /** Whether tag is omitted completely (uses active preceding SV) */
  omitted?: boolean;
}

/**
 * Find the shortest valid `SvChannelValue` (constant or Alpha transition) approximating
 * `[tA, tB]` within `localErrBudgetSvSec`.
 */
function fitBestCandidateForSpan(
  tA: number,
  tB: number,
  spanDurRat: SvRat | null,
  bpmConst: boolean,
  bpmAtA: number,
  target: string,
  ref: RefChannelTrajectory,
  localErrBudgetSvSec: number,
  tolerancePct: number,
  prevConstSv: number | null,
  isLastSegment: boolean
): BestSegmentCandidate | null {
  const dt = tB - tA;
  if (dt <= 1e-9) return null;

  const refIA = sampleRefIntegral(ref, tA);
  const refIB = sampleRefIntegral(ref, tB);
  const totalDisp = refIB - refIA;
  const vAvg = totalDisp / dt;

  // Drift budget for rounding: keep endpoint residual tight so drift doesn't snowball across segments
  const maxEndResid = tolerancePct <= 0 ? 1e-9 : localErrBudgetSvSec * 0.25;
  const endSvAllowedDiff =
    tolerancePct <= 0 ? 1e-6 : localErrBudgetSvSec / 0.35;

  let best: BestSegmentCandidate | null = null;
  let bestCharCost = Infinity;
  const consider = (cand: BestSegmentCandidate) => {
    if (cand.charCost < bestCharCost) {
      best = cand;
      bestCharCost = cand.charCost;
    }
  };

  // Option 0: Omit SV tag completely (keep `prevConstSv`)
  if (prevConstSv !== null) {
    const val: SvChannelValue = { kind: 'const', value: prevConstSv };
    const { maxLocalSwingSvSec, endResidSvSec, localShapeOk } = measureLocalSpanError(
      val,
      tA,
      tB,
      ref,
      refIA,
      refIB,
      tolerancePct
    );
    const endOk = !isLastSegment || Math.abs(prevConstSv - ref.endSv) <= endSvAllowedDiff;
    if (
      localShapeOk &&
      endOk &&
      maxLocalSwingSvSec <= localErrBudgetSvSec + 1e-9 &&
      endResidSvSec <= maxEndResid + 1e-9
    ) {
      consider({ value: val, charCost: 0, omitted: true });
      return best; // 0 chars is unbeatable!
    }
  }

  // Option 1: Single Constant `<SV*v>` (try precisions 0..4 for shortest string)
  for (const dec of [0, 1, 2, 3, 4]) {
    const vRounded = roundToDecimals(vAvg, dec);
    const endOk = !isLastSegment || Math.abs(vRounded - ref.endSv) <= endSvAllowedDiff;
    if (!endOk) continue;
    const val: SvChannelValue = { kind: 'const', value: vRounded };
    const { maxLocalSwingSvSec, endResidSvSec, localShapeOk } = measureLocalSpanError(
      val,
      tA,
      tB,
      ref,
      refIA,
      refIB,
      tolerancePct
    );
    if (
      localShapeOk &&
      maxLocalSwingSvSec <= localErrBudgetSvSec + 1e-9 &&
      endResidSvSec <= maxEndResid + 1e-9
    ) {
      const charCost = formatSvEntryBody(target, val, dec).length;
      consider({ value: val, charCost });
      break; // Higher decimals won't be shorter
    }
  }

  // Option 2: Single Alpha Transition `<SV*(v0,v1,dur,func)>` (only helpful if tolerance > 0 and cost can beat best)
  if (tolerancePct > 0 && bestCharCost > 12) {
    const durStr = formatShortestTransitionDuration(spanDurRat, dt, bpmConst, bpmAtA);
    const sampleN = 16;
    const origRelI = new Float64Array(sampleN - 1);
    for (let k = 1; k < sampleN; k++) {
      const t = tA + (dt * k) / sampleN;
      origRelI[k - 1] = sampleRefIntegral(ref, t) - refIA;
    }
    const svClamp = ref.maxAbsSv * 3.5 + 25;

    for (const basis of FIT_BASES) {
      // Closed-form exact-endpoint least squares for v0:
      // I_cand(u) = totalDisp * (F(u) / M) + v0 * dt * (u - F(u) / M)
      let num = 0;
      let den = 0;
      for (let k = 1; k < sampleN; k++) {
        const u = k / sampleN;
        const fNorm = sampleBasisF(basis, u) / basis.mean;
        const g = dt * (u - fNorm);
        const e = origRelI[k - 1] - totalDisp * fNorm;
        num += e * g;
        den += g * g;
      }
      if (den < 1e-12) continue;
      const v0Raw = num / den;
      const v1Raw = (vAvg - v0Raw * (1 - basis.mean)) / basis.mean;
      if (!Number.isFinite(v0Raw) || !Number.isFinite(v1Raw)) continue;
      if (Math.abs(v0Raw) > svClamp || Math.abs(v1Raw) > svClamp) continue;
      if (Math.abs(v1Raw - v0Raw) < 1e-4) continue; // degenerates to const

      // Quick unrounded error screen before decimal search
      const rawTrans: SvTransitionSpec = {
        v0: v0Raw,
        v1: v1Raw,
        durRat: spanDurRat,
        durSec: dt,
        durRaw: durStr,
        easing: basis.name,
        power: 2,
        hasExplicitPower: false,
      };
      const rawCheck = measureLocalSpanError(
        { kind: 'transition', trans: rawTrans },
        tA,
        tB,
        ref,
        refIA,
        refIB,
        tolerancePct
      );
      if (!rawCheck.localShapeOk || rawCheck.maxLocalSwingSvSec > localErrBudgetSvSec * 1.05 + 1e-9) continue;

      // Try decimal precisions 0..3 from shortest to longest
      for (const dec of [0, 1, 2, 3]) {
        const v0 = roundToDecimals(v0Raw, dec);
        const v1 = roundToDecimals(v1Raw, dec);
        if (Math.abs(v1 - v0) < 1e-6) continue;
        if (isLastSegment && Math.abs(v1 - ref.endSv) > endSvAllowedDiff) continue;
        const val: SvChannelValue = {
          kind: 'transition',
          trans: {
            v0,
            v1,
            durRat: spanDurRat,
            durSec: dt,
            durRaw: durStr,
            easing: basis.name,
            power: 2,
            hasExplicitPower: false,
          },
        };
        const charCost = formatSvEntryBody(target, val, dec).length;
        if (charCost >= bestCharCost) break;
        const chk = measureLocalSpanError(val, tA, tB, ref, refIA, refIB, tolerancePct);
        if (
          chk.localShapeOk &&
          chk.maxLocalSwingSvSec <= localErrBudgetSvSec + 1e-9 &&
          chk.endResidSvSec <= maxEndResid + 1e-9
        ) {
          consider({ value: val, charCost });
          break;
        }
      }
    }
  }

  return best;
}

// =========================================================================
// 6. Per-Channel DP + Global Exact-Error Greedy Optimizer
// =========================================================================

function simplifySingleTransitionLossless(val: SvChannelValue): SvChannelValue {
  if (val.kind !== 'transition') return val;
  const tr = val.trans;
  if (tr.durSec <= 1e-9 || Math.abs(tr.v1 - tr.v0) < 1e-8) {
    return { kind: 'const', value: roundToDecimals(tr.v1, 4) };
  }
  return {
    kind: 'transition',
    trans: {
      ...tr,
      v0: roundToDecimals(tr.v0, 4),
      v1: roundToDecimals(tr.v1, 4),
    },
  };
}

function getSlotSpanRatAndBpm(
  slots: ReadonlyArray<ParsedSlot>,
  startSlotIdx: number,
  endSlotIdx: number // exclusive
): { durRat: SvRat | null; bpmConst: boolean; bpmAtStart: number } {
  if (startSlotIdx >= endSlotIdx || startSlotIdx < 0 || endSlotIdx > slots.length) {
    return { durRat: null, bpmConst: true, bpmAtStart: 120 };
  }
  const firstBpm = slots[startSlotIdx].bpm;
  let bpmConst = true;
  let accRat: SvRat | null = { n: 0, d: 1 };
  for (let i = startSlotIdx; i < endSlotIdx; i++) {
    const sl = slots[i];
    if (Math.abs(sl.bpm - firstBpm) > 1e-6) bpmConst = false;
    if (accRat && sl.durRat) {
      accRat = svRatAdd(accRat, sl.durRat);
      if (accRat.d > 32768) accRat = null;
    } else {
      accRat = null;
    }
  }
  return { durRat: bpmConst ? accRat : null, bpmConst, bpmAtStart: firstBpm };
}

/**
 * Optimize a single non-NULL run of SV events on one channel using:
 * 1) Lossless normalization
 * 2) Shortest-character Dynamic Programming segmentation
 * 3) Global exact-error verification + greedy polish (drop / transition->const / decimal precision)
 */
function optimizeChannelRun(
  slots: ReadonlyArray<ParsedSlot>,
  rawEvents: ReadonlyArray<ChannelSvEvent>,
  runStartSec: number,
  runEndSec: number,
  runEndSlotIdx: number,
  initVal: SvChannelValue,
  target: string,
  tolerancePct: number,
  viewSpeed: number
): { events: ChannelSvEvent[]; maxErrR: number; maxErrPct: number } {
  if (rawEvents.length === 0) {
    return { events: [], maxErrR: 0, maxErrPct: 0 };
  }

  const ref = buildRefTrajectoryForRun(
    slots,
    rawEvents,
    runStartSec,
    runEndSec,
    initVal,
    target,
    viewSpeed
  );
  const scratchCumI = new Float64Array(ref.ts.length);

  // Deduplicate multiple SV events on the exact same slot (keep last, matching MajdataViewAlpha)
  const deduped: ChannelSvEvent[] = [];
  for (const ev of rawEvents) {
    const cleanedVal = simplifySingleTransitionLossless(ev.value);
    if (deduped.length > 0 && deduped[deduped.length - 1].slotIdx === ev.slotIdx) {
      deduped[deduped.length - 1] = { ...ev, value: cleanedVal };
    } else {
      deduped.push({ ...ev, value: cleanedVal });
    }
  }

  // Step A: Lossless duplicate-const removal (even at 0% tolerance)
  const losslessEvents: ChannelSvEvent[] = [];
  let runningConst: number | null = initVal.kind === 'const' ? initVal.value : null;
  for (const ev of deduped) {
    if (ev.value.kind === 'const' && runningConst !== null && Math.abs(ev.value.value - runningConst) < 1e-8) {
      continue;
    }
    losslessEvents.push(ev);
    if (ev.value.kind === 'const') runningConst = ev.value.value;
    else runningConst = null;
  }

  const tol = Math.max(0, Math.min(100, tolerancePct));
  if (tol <= 0 || losslessEvents.length === 0) {
    // Still check lossless formatting precision (already cleaned to shortest trailing-zero-free)
    const err = evaluateCandidateExactError(losslessEvents, initVal, ref, 0, scratchCumI);
    return { events: losslessEvents, maxErrR: err.maxErrR, maxErrPct: err.maxErrPct };
  }

  // Local budget per DP segment using perceptually calibrated radial error scale
  const maxAllowedR = computePerceptualAllowedRadius(tol, ref.errorScaleSpan);
  const maxVEff = Math.max(
    ref.defaultVEff,
    ...ref.noteChecks.map((c) => c.vEff)
  );
  const localErrBudgetSvSec = (maxAllowedR * 0.88) / Math.max(1e-6, maxVEff);

  // Step B: Shortest-Path DP over breakpoints `0..K`
  const K = losslessEvents.length;
  const MAX_SPAN = K <= 100 ? 64 : K <= 320 ? 32 : 18;
  const dpCost = new Float64Array(K + 1).fill(Infinity);
  const dpPrev = new Int32Array(K + 1).fill(-1);
  const dpCand: Array<BestSegmentCandidate | null> = new Array(K + 1).fill(null);
  dpCost[0] = 0;

  // Approximate character overhead of emitting a standalone `<SV*...>` tag
  const tagOverhead = target === '' ? 6 : 6; // `<SV*` + `>` (+ comma separator approx)

  for (let a = 0; a < K; a++) {
    if (!Number.isFinite(dpCost[a])) continue;
    const evA = losslessEvents[a];
    const tA = evA.timeSec;

    // Determine steady SV entering `a` (if known constant) for tag-omission test
    let prevConstSv: number | null = null;
    if (a === 0) {
      prevConstSv = initVal.kind === 'const' ? initVal.value : null;
    } else if (dpCand[a]) {
      const prevV = dpCand[a]!.value;
      if (prevV.kind === 'const') {
        prevConstSv = prevV.value;
      } else if (prevV.kind === 'transition') {
        const prevIdx = dpPrev[a];
        const prevStartT = prevIdx >= 0 ? losslessEvents[prevIdx].timeSec : runStartSec;
        if (tA >= prevStartT + prevV.trans.durSec - 1e-6) {
          prevConstSv = prevV.trans.v1;
        }
      }
    }

    const maxB = Math.min(K, a + MAX_SPAN);
    for (let b = a + 1; b <= maxB; b++) {
      const tB = b < K ? losslessEvents[b].timeSec : runEndSec;
      const endSlot = b < K ? losslessEvents[b].slotIdx : runEndSlotIdx;
      const isLastSeg = b === K;

      // Baseline for single step `a -> a+1`: keeping original event `evA` is always feasible
      let bestEdge: BestSegmentCandidate | null = null;
      if (b === a + 1) {
        bestEdge = {
          value: evA.value,
          charCost: formatSvEntryBody(target, evA.value, 4).length,
        };
      }

      const { durRat, bpmConst, bpmAtStart } = getSlotSpanRatAndBpm(slots, evA.slotIdx, endSlot);
      const fitted = fitBestCandidateForSpan(
        tA,
        tB,
        durRat,
        bpmConst,
        bpmAtStart,
        target,
        ref,
        localErrBudgetSvSec,
        tol,
        prevConstSv,
        isLastSeg
      );

      if (fitted && (!bestEdge || fitted.charCost < bestEdge.charCost)) {
        bestEdge = fitted;
      }

      if (!bestEdge) continue;

      // Add tag overhead (unless omitted) + tiny bonus for collapsing intermediate slots
      const edgeCost = bestEdge.omitted ? 0 : bestEdge.charCost + tagOverhead;
      const nextCost = dpCost[a] + edgeCost;
      if (nextCost < dpCost[b]) {
        dpCost[b] = nextCost;
        dpPrev[b] = a;
        dpCand[b] = bestEdge;
      }
    }
  }

  // Reconstruct DP path
  let bestEvents: ChannelSvEvent[] = [];
  if (Number.isFinite(dpCost[K])) {
    const rev: ChannelSvEvent[] = [];
    let cur = K;
    while (cur > 0) {
      const prev = dpPrev[cur];
      const cand = dpCand[cur];
      if (prev < 0 || !cand) break;
      if (!cand.omitted) {
        rev.push({
          slotIdx: losslessEvents[prev].slotIdx,
          timeSec: losslessEvents[prev].timeSec,
          value: cand.value,
        });
      }
      cur = prev;
    }
    bestEvents = rev.reverse();
  } else {
    bestEvents = [...losslessEvents];
  }

  // Safety gate: verify DP result against EXACT global multi-criteria fidelity guard.
  let curEval = evaluateCandidateExactError(bestEvents, initVal, ref, tol, scratchCumI);
  if (!curEval.accepted) {
    bestEvents = [...losslessEvents];
    curEval = evaluateCandidateExactError(bestEvents, initVal, ref, tol, scratchCumI);
  }

  // Step C: Global Exact-Error Greedy Polish (every single accept is strictly verified!)
  // Pass C1: Try dropping any single event (longest tags first)
  if (bestEvents.length > 0) {
    const order = bestEvents
      .map((ev, idx) => ({ idx, len: formatSvEntryBody(target, ev.value, 4).length }))
      .sort((a, b) => b.len - a.len);
    const removed = new Set<number>();
    for (const item of order) {
      const trial = bestEvents.filter((_, i) => i !== item.idx && !removed.has(i));
      const evRes = evaluateCandidateExactError(trial, initVal, ref, tol, scratchCumI);
      if (evRes.accepted) {
        removed.add(item.idx);
        curEval = evRes;
      }
    }
    if (removed.size > 0) {
      bestEvents = bestEvents.filter((_, i) => !removed.has(i));
    }
  }

  // Pass C2: Try converting any remaining transition into a shorter constant `<SV*v_avg>`
  for (let i = 0; i < bestEvents.length; i++) {
    const ev = bestEvents[i];
    if (ev.value.kind !== 'transition') continue;
    const origLen = formatSvEntryBody(target, ev.value, 4).length;
    const tA = ev.timeSec;
    const tB = i + 1 < bestEvents.length ? bestEvents[i + 1].timeSec : runEndSec;
    const dt = Math.max(1e-9, tB - tA);
    const avgSv = integrateChannelValueOver(ev.value, tA, tA, tB) / dt;
    for (const dec of [0, 1, 2, 3]) {
      const candVal: SvChannelValue = { kind: 'const', value: roundToDecimals(avgSv, dec) };
      if (formatSvEntryBody(target, candVal, dec).length >= origLen) continue;
      const trial = bestEvents.slice();
      trial[i] = { ...ev, value: candVal };
      const evRes = evaluateCandidateExactError(trial, initVal, ref, tol, scratchCumI);
      if (evRes.accepted) {
        bestEvents = trial;
        curEval = evRes;
        break;
      }
    }
  }

  // Pass C3: Adjacent-pair merge pass (try merging events `i` and `i+1` into one const or transition)
  let mergedAny = true;
  let mergeGuard = 0;
  while (mergedAny && bestEvents.length >= 2 && mergeGuard < 4) {
    mergedAny = false;
    mergeGuard++;
    for (let i = 0; i < bestEvents.length - 1; i++) {
      const evA = bestEvents[i];
      const evB = bestEvents[i + 1];
      const tA = evA.timeSec;
      const tC = i + 2 < bestEvents.length ? bestEvents[i + 2].timeSec : runEndSec;
      const endSlot = i + 2 < bestEvents.length ? bestEvents[i + 2].slotIdx : runEndSlotIdx;
      const pairCost =
        formatSvEntryBody(target, evA.value, 4).length +
        formatSvEntryBody(target, evB.value, 4).length +
        tagOverhead;
      const { durRat, bpmConst, bpmAtStart } = getSlotSpanRatAndBpm(slots, evA.slotIdx, endSlot);
      const fitted = fitBestCandidateForSpan(
        tA,
        tC,
        durRat,
        bpmConst,
        bpmAtStart,
        target,
        ref,
        maxAllowedR / Math.max(1e-6, maxVEff),
        tol,
        null,
        i + 2 === bestEvents.length
      );
      if (fitted && fitted.charCost < pairCost) {
        const trial = bestEvents.slice();
        trial.splice(i, 2, { ...evA, value: fitted.value });
        const evRes = evaluateCandidateExactError(trial, initVal, ref, tol, scratchCumI);
        if (evRes.accepted) {
          bestEvents = trial;
          curEval = evRes;
          mergedAny = true;
          break;
        }
      }
    }
  }

  // Pass C4: Per-number decimal precision reduction (shortest valid string per numeric field)
  for (let i = 0; i < bestEvents.length; i++) {
    const ev = bestEvents[i];
    if (ev.value.kind === 'const') {
      const origV = ev.value.value;
      const origStr = formatCompactNum(origV, 4);
      for (const dec of [0, 1, 2, 3]) {
        const candV = roundToDecimals(origV, dec);
        const candStr = formatCompactNum(candV, dec);
        if (candStr.length >= origStr.length) continue;
        const trial = bestEvents.slice();
        trial[i] = { ...ev, value: { kind: 'const', value: candV } };
        const evRes = evaluateCandidateExactError(trial, initVal, ref, tol, scratchCumI);
        if (evRes.accepted) {
          bestEvents = trial;
          curEval = evRes;
          break;
        }
      }
    } else if (ev.value.kind === 'transition') {
      const tr = ev.value.trans;
      let curV0 = tr.v0;
      let curV1 = tr.v1;
      // Reduce v0
      const origS0 = formatCompactNum(curV0, 4);
      for (const dec of [0, 1, 2, 3]) {
        const candV0 = roundToDecimals(curV0, dec);
        if (formatCompactNum(candV0, dec).length >= origS0.length) continue;
        const trial = bestEvents.slice();
        trial[i] = {
          ...ev,
          value: { kind: 'transition', trans: { ...tr, v0: candV0, v1: curV1 } },
        };
        const evRes = evaluateCandidateExactError(trial, initVal, ref, tol, scratchCumI);
        if (evRes.accepted) {
          bestEvents = trial;
          curEval = evRes;
          curV0 = candV0;
          break;
        }
      }
      // Reduce v1
      const origS1 = formatCompactNum(curV1, 4);
      for (const dec of [0, 1, 2, 3]) {
        const candV1 = roundToDecimals(curV1, dec);
        if (formatCompactNum(candV1, dec).length >= origS1.length) continue;
        const trial = bestEvents.slice();
        trial[i] = {
          ...ev,
          value: { kind: 'transition', trans: { ...tr, v0: curV0, v1: candV1 } },
        };
        const evRes = evaluateCandidateExactError(trial, initVal, ref, tol, scratchCumI);
        if (evRes.accepted) {
          bestEvents = trial;
          curEval = evRes;
          curV1 = candV1;
          break;
        }
      }
    }
  }

  // Final pass: drop any consecutive identical constants created after rounding
  const finalClean: ChannelSvEvent[] = [];
  let prevC: number | null = initVal.kind === 'const' ? initVal.value : null;
  for (const ev of bestEvents) {
    if (ev.value.kind === 'const' && prevC !== null && Math.abs(ev.value.value - prevC) < 1e-8) {
      continue;
    }
    finalClean.push(ev);
    prevC = ev.value.kind === 'const' ? ev.value.value : ev.value.kind === 'transition' ? null : 1;
  }
  const finalEval = evaluateCandidateExactError(finalClean, initVal, ref, tol, scratchCumI);
  if (finalEval.accepted) {
    return { events: finalClean, maxErrR: finalEval.maxErrR, maxErrPct: finalEval.maxErrPct };
  }
  return { events: bestEvents, maxErrR: curEval.maxErrR, maxErrPct: curEval.maxErrPct };
}

// =========================================================================
// 7. Minimal-Character Subdivision & Empty-Slot Compaction Emitter
// =========================================================================

/**
 * Emit a pure-empty duration `gapRat` (in whole notes, constant BPM) using the fewest
 * characters possible, considering:
 * 1) Staying at `curDiv` (if `gapRat * curDiv` is integer `m` -> just `m` commas!)
 * 2) Switching to reduced denominator `q` (`{q}` + `p` commas)
 * 3) Power-of-2 binary decomposition (`{4},{16},`, etc.)
 */
function emitShortestEmptyGap(
  gapRat: SvRat,
  curDiv: number | null,
  maxDivCap: number
): { text: string; endDiv: number | null } {
  if (gapRat.n <= 0 || gapRat.d <= 0) return { text: '', endDiv: curDiv };
  const cap = maxDivCap > 0 ? maxDivCap : 8192;

  const candidates: Array<{ text: string; endDiv: number | null }> = [];

  // Candidate 1: Keep curDiv (no `{div}` header needed!)
  if (curDiv !== null && curDiv > 0 && Math.abs(curDiv - Math.round(curDiv)) < 1e-6) {
    const exactM = (gapRat.n * Math.round(curDiv)) / gapRat.d;
    if (Math.abs(exactM - Math.round(exactM)) < 1e-7 && exactM >= 1 && exactM <= 64) {
      candidates.push({ text: ','.repeat(Math.round(exactM)), endDiv: curDiv });
    }
  }

  // Candidate 2: Direct reduced denominator `{d}` + `n` commas
  if (gapRat.d <= cap && gapRat.n <= 64) {
    const hdr = curDiv === gapRat.d ? '' : `{${gapRat.d}}`;
    candidates.push({ text: `${hdr}${','.repeat(gapRat.n)}`, endDiv: gapRat.d });
  }

  // Candidate 3: Binary power-of-2 decomposition of `n / d`
  if (gapRat.d <= cap) {
    const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: gapRat.d }];
    let d = gapRat.d;
    let u = 1;
    while (d % 2 === 0 && d > 1) {
      d /= 2;
      u *= 2;
      avail.push({ unit: u, div: d });
    }
    const pieces: number[] = [];
    let rem = gapRat.n;
    for (let k = avail.length - 1; k >= 0 && rem > 0; k--) {
      while (rem >= avail[k].unit) {
        pieces.push(avail[k].div);
        rem -= avail[k].unit;
      }
    }
    if (pieces.length > 0 && rem === 0) {
      let s = '';
      let ld = curDiv;
      for (const dv of pieces) {
        if (ld !== dv) {
          s += `{${dv}}`;
          ld = dv;
        }
        s += ',';
      }
      candidates.push({ text: s, endDiv: ld });
    }
  }

  if (candidates.length === 0) {
    // Fallback: direct reduced even if n > 64
    const hdr = curDiv === gapRat.d ? '' : `{${gapRat.d}}`;
    return { text: `${hdr}${','.repeat(gapRat.n)}`, endDiv: gapRat.d };
  }

  candidates.sort((a, b) => a.text.length - b.text.length);
  return candidates[0];
}

function isSlotEmptyAfterSvRewrite(
  sl: ParsedSlot,
  newSvEntries: ReadonlyArray<{ target: string; value: SvChannelValue }>
): boolean {
  return (
    !sl.hasRealNote &&
    sl.bpmPrefix.length === 0 &&
    sl.nonSvTags.length === 0 &&
    !sl.hasCommentOrMarker &&
    newSvEntries.length === 0
  );
}

/**
 * Re-emit a single stream with its optimized SV entries, coalescing runs of empty slots
 * (same BPM, rational durations) into the shortest valid `{div}` sequence while keeping
 * every note, non-SV tag, BPM change, and comment at its EXACT original timestamp.
 */
function emitOptimizedStream(
  slots: ReadonlyArray<ParsedSlot>,
  svBySlot: Map<number, Array<{ target: string; value: SvChannelValue }>>,
  trailingText: string,
  maxDivCap: number
): string {
  const outLines: string[] = [];
  let curLine = '';
  let curDiv: number | null = null;

  const flushLine = () => {
    if (curLine.length > 0) {
      outLines.push(curLine);
      curLine = '';
    }
  };

  let i = 0;
  while (i < slots.length) {
    const sl = slots[i];
    const svList = svBySlot.get(sl.index) ?? [];

    // Check if we can coalesce a span of consecutive empty slots (starting at `i` or right after `i`)
    if (isSlotEmptyAfterSvRewrite(sl, svList) && sl.durRat !== null) {
      if (sl.hadNewlineBefore && curLine.length > 0) flushLine();
      let j = i;
      let accRat: SvRat = { n: 0, d: 1 };
      const baseBpm = sl.bpm;
      while (j < slots.length) {
        const sj = slots[j];
        const sjSv = svBySlot.get(sj.index) ?? [];
        if (
          !isSlotEmptyAfterSvRewrite(sj, sjSv) ||
          sj.durRat === null ||
          Math.abs(sj.bpm - baseBpm) > 1e-6
        ) {
          break;
        }
        const nextRat = svRatAdd(accRat, sj.durRat);
        if (nextRat.d > 16384) break;
        accRat = nextRat;
        j++;
      }
      if (j > i) {
        const emitted = emitShortestEmptyGap(accRat, curDiv, maxDivCap);
        curLine += emitted.text;
        curDiv = emitted.endDiv;
        i = j;
        continue;
      }
    }

    // Regular anchored or SV-carrying slot
    if (sl.hadNewlineBefore && curLine.length > 0) flushLine();
    const bpmStr = sl.bpmPrefix.join('');
    const nonSvStr = sl.nonSvTags.join('');
    const svStr =
      svList.length > 0
        ? `<SV*${svList.map((e) => formatSvEntryBody(e.target, e.value, 4)).join(',')}>`
        : '';
    const body = `${nonSvStr}${svStr}${sl.noteText}`;

    // Look ahead: if slots `i+1..j-1` are pure empty with same BPM & rational dur,
    // we can even absorb them into `sl` as a single coarser `{div}` if `sl` is rational!
    // Wait: `sl` carries `body` at `sl.startSec`, so its comma spans `[sl.startSec, sl.endSec]`.
    // Absorbing trailing empty slots `[i+1 .. j-1]` into `sl`'s own comma preserves `sl.startSec`
    // AND preserves `slots[j].startSec` with 0 ms timing drift!
    if (sl.durRat !== null) {
      let accRat: SvRat = sl.durRat;
      let j = i + 1;
      const baseBpm = sl.bpm;
      while (j < slots.length) {
        const sj = slots[j];
        const sjSv = svBySlot.get(sj.index) ?? [];
        if (
          !isSlotEmptyAfterSvRewrite(sj, sjSv) ||
          sj.durRat === null ||
          Math.abs(sj.bpm - baseBpm) > 1e-6
        ) {
          break;
        }
        const nextRat = svRatAdd(accRat, sj.durRat);
        if (nextRat.d > 16384) break;
        accRat = nextRat;
        j++;
      }

      if (j > i + 1) {
        // Compare: emitting `sl` + empty gap vs emitting `body` on the first piece of `accRat`
        const cap = maxDivCap > 0 ? maxDivCap : 8192;
        // Option A: Keep `sl` as-is + emitShortestEmptyGap(rest)
        const slDivVal = Math.round(sl.div * 10000) / 10000;
        const optADivHdr = curDiv === slDivVal ? '' : `{${slDivVal}}`;
        let restRat: SvRat = { n: 0, d: 1 };
        for (let k = i + 1; k < j; k++) restRat = svRatAdd(restRat, slots[k].durRat!);
        const optAGap = emitShortestEmptyGap(restRat, slDivVal, maxDivCap);
        const optAText = `${bpmStr}${optADivHdr}${body},${optAGap.text}`;

        // Option B: Absorb empty tail into `accRat` (first comma carries `body`)
        let optBText: string | null = null;
        let optBEndDiv: number | null = null;
        if (accRat.n === 1 && accRat.d <= cap) {
          const hdr = curDiv === accRat.d ? '' : `{${accRat.d}}`;
          optBText = `${bpmStr}${hdr}${body},`;
          optBEndDiv = accRat.d;
        } else if (accRat.d <= cap) {
          // Binary decomposition with `body` on first piece
          const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: accRat.d }];
          let d = accRat.d;
          let u = 1;
          while (d % 2 === 0 && d > 1) {
            d /= 2;
            u *= 2;
            avail.push({ unit: u, div: d });
          }
          const pieces: number[] = [];
          let rem = accRat.n;
          for (let k = avail.length - 1; k >= 0 && rem > 0; k--) {
            while (rem >= avail[k].unit) {
              pieces.push(avail[k].div);
              rem -= avail[k].unit;
            }
          }
          if (pieces.length > 0 && rem === 0) {
            let s = bpmStr;
            let ld = curDiv;
            for (let p = 0; p < pieces.length; p++) {
              const dv = pieces[p];
              if (ld !== dv) {
                s += `{${dv}}`;
                ld = dv;
              }
              s += `${p === 0 ? body : ''},`;
            }
            optBText = s;
            optBEndDiv = ld;
          }
        }

        if (optBText !== null && optBText.length <= optAText.length) {
          curLine += optBText;
          curDiv = optBEndDiv;
        } else {
          curLine += optAText;
          curDiv = optAGap.endDiv;
        }
        i = j;
        continue;
      }
    }

    // Standard single slot emit
    let divStr = '';
    if (sl.fixedSec !== null) {
      divStr = `{#${formatCompactNum(sl.fixedSec, 4)}}`;
      curDiv = null;
    } else {
      const divVal = Math.round(sl.div * 10000) / 10000;
      if (curDiv !== divVal) {
        divStr = `{${divVal}}`;
        curDiv = divVal;
      }
    }
    curLine += `${bpmStr}${divStr}${body},`;
    i++;
  }

  if (trailingText) {
    curLine += trailingText;
  }
  flushLine();
  return outLines.join('\n');
}

// =========================================================================
// 8. Single-Stream Driver + Multi-Stream Top-Level Coordinator
// =========================================================================

function simplifySingleStreamText(
  streamText: string,
  initBpm: number,
  initDiv: number,
  options: Required<ChartSvSimplifyOptions>
): {
  output: string;
  hadAnySv: boolean;
  simplified: boolean;
  maxErrR: number;
  maxErrPct: number;
  endBpm: number;
  endDiv: number;
} {
  const { slots, trailingText, endBpm, endDiv } = parseStreamSlots(streamText, initBpm, initDiv);
  if (slots.length === 0) {
    return {
      output: streamText,
      hadAnySv: false,
      simplified: false,
      maxErrR: 0,
      maxErrPct: 0,
      endBpm,
      endDiv,
    };
  }

  // Group all SV events by target channel (`''`, `'tap'`, `'hold'`, `'slide'`, ...)
  const eventsByTarget = new Map<string, ChannelSvEvent[]>();
  let totalSvCount = 0;
  for (const sl of slots) {
    for (const entry of sl.svEntries) {
      totalSvCount++;
      let arr = eventsByTarget.get(entry.target);
      if (!arr) {
        arr = [];
        eventsByTarget.set(entry.target, arr);
      }
      arr.push({
        slotIdx: sl.index,
        timeSec: sl.startSec,
        value: entry.value,
      });
    }
  }

  if (totalSvCount === 0) {
    return {
      output: streamText,
      hadAnySv: false,
      simplified: false,
      maxErrR: 0,
      maxErrPct: 0,
      endBpm,
      endDiv,
    };
  }

  const viewSpeed = toViewNoteSpeed(options.baseRingSpeed);
  const streamEndSec = slots[slots.length - 1].endSec;
  const svBySlot = new Map<number, Array<{ target: string; value: SvChannelValue }>>();
  let worstErrR = 0;
  let worstErrPct = 0;

  const pushSlotSv = (slotIdx: number, target: string, value: SvChannelValue) => {
    let list = svBySlot.get(slotIdx);
    if (!list) {
      list = [];
      svBySlot.set(slotIdx, list);
    }
    list.push({ target, value });
  };

  for (const [target, allEvents] of eventsByTarget.entries()) {
    // Partition by `NULL` resets so typed overrides and global resets stay exact
    let runStart = 0;
    let runStartSec = 0;
    const initVal: SvChannelValue = { kind: 'const', value: 1 };

    const processRun = (
      runSlice: ChannelSvEvent[],
      rStartSec: number,
      rEndSec: number,
      rEndSlotIdx: number
    ) => {
      if (runSlice.length === 0) return;
      const opt = optimizeChannelRun(
        slots,
        runSlice,
        rStartSec,
        rEndSec,
        rEndSlotIdx,
        initVal,
        target,
        options.tolerancePct,
        viewSpeed
      );
      if (opt.maxErrPct > worstErrPct) {
        worstErrPct = opt.maxErrPct;
        worstErrR = opt.maxErrR;
      }
      for (const ev of opt.events) {
        pushSlotSv(ev.slotIdx, target, ev.value);
      }
    };

    for (let k = 0; k < allEvents.length; k++) {
      if (allEvents[k].value.kind === 'null') {
        const runSlice = allEvents.slice(runStart, k);
        processRun(runSlice, runStartSec, allEvents[k].timeSec, allEvents[k].slotIdx);
        // Preserve the NULL reset event verbatim
        pushSlotSv(allEvents[k].slotIdx, target, { kind: 'null' });
        runStart = k + 1;
        runStartSec = allEvents[k].timeSec;
      }
    }
    if (runStart < allEvents.length) {
      processRun(allEvents.slice(runStart), runStartSec, streamEndSec, slots.length);
    }
  }

  const emitted = emitOptimizedStream(slots, svBySlot, trailingText, options.maxDiv);

  // Strict non-expansion guard: only adopt if actually shorter (or equal with cleaner syntax)
  if (emitted.length >= streamText.length) {
    return {
      output: streamText,
      hadAnySv: true,
      simplified: false,
      maxErrR: 0,
      maxErrPct: 0,
      endBpm,
      endDiv,
    };
  }

  return {
    output: emitted,
    hadAnySv: true,
    simplified: true,
    maxErrR: worstErrR,
    maxErrPct: worstErrPct,
    endBpm,
    endDiv,
  };
}

/**
 * Simplify & approximate `<SV*...>` commands across an entire Simai/Alpha chart
 * (handling main stream + single-line `@` and multi-line `@* ... *@` overlay streams).
 */
export function simplifyChartSv(
  source: string,
  opts: ChartSvSimplifyOptions
): ChartSvSimplifyResult {
  const normalized = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const fullOpts: Required<ChartSvSimplifyOptions> = {
    tolerancePct: Math.max(0, Math.min(100, Number.isFinite(opts.tolerancePct) ? opts.tolerancePct : 0)),
    baseRingSpeed: Number.isFinite(opts.baseRingSpeed) && (opts.baseRingSpeed ?? 0) > 0 ? opts.baseRingSpeed! : 7.5,
    maxDiv: Number.isFinite(opts.maxDiv) && (opts.maxDiv ?? 0) > 0 ? Math.round(opts.maxDiv!) : 0,
  };

  const lines = normalized.split('\n');
  const outLines: string[] = [];

  let mainBuf: string[] = [];
  let inMultiStream = false;
  let multiStreamBuf: string[] = [];
  let inBlockComment = false;

  let curMainBpm = 120;
  let curMainDiv = 4;
  let hadAnySv = false;
  let streamsSimplified = 0;
  let worstErrR = 0;
  let worstErrPct = 0;

  const isSingleLineStream = (tr: string): boolean =>
    tr.startsWith('@') && !tr.startsWith('@*') && !SECTION_MARKER_RE.test(tr);

  const flushMainBuf = () => {
    if (mainBuf.length === 0) return;
    const chunk = mainBuf.join('\n');
    mainBuf = [];
    const res = simplifySingleStreamText(chunk, curMainBpm, curMainDiv, fullOpts);
    curMainBpm = res.endBpm;
    curMainDiv = res.endDiv;
    if (res.hadAnySv) hadAnySv = true;
    if (res.simplified) {
      streamsSimplified++;
      if (res.maxErrPct > worstErrPct) {
        worstErrPct = res.maxErrPct;
        worstErrR = res.maxErrR;
      }
    }
    outLines.push(res.output);
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (inBlockComment) {
      if (inMultiStream) multiStreamBuf.push(rawLine);
      else mainBuf.push(rawLine);
      if (rawLine.includes('*|')) inBlockComment = false;
      continue;
    }

    if (inMultiStream) {
      if (trimmed === '*@') {
        const inner = multiStreamBuf.join('\n');
        multiStreamBuf = [];
        inMultiStream = false;
        const res = simplifySingleStreamText(inner, curMainBpm, curMainDiv, fullOpts);
        if (res.hadAnySv) hadAnySv = true;
        if (res.simplified) {
          streamsSimplified++;
          if (res.maxErrPct > worstErrPct) {
            worstErrPct = res.maxErrPct;
            worstErrR = res.maxErrR;
          }
        }
        outLines.push(formatNoteStreamBlock(res.output));
      } else {
        multiStreamBuf.push(rawLine);
        if (trimmed.startsWith('|*') && !rawLine.includes('*|', rawLine.indexOf('|*') + 2)) {
          inBlockComment = true;
        }
      }
      continue;
    }

    if (trimmed === '@*') {
      flushMainBuf();
      inMultiStream = true;
      multiStreamBuf = [];
      continue;
    }

    if (isSingleLineStream(trimmed)) {
      flushMainBuf();
      const inner = trimmed.slice(1).trimStart();
      const res = simplifySingleStreamText(inner, curMainBpm, curMainDiv, fullOpts);
      if (res.hadAnySv) hadAnySv = true;
      if (res.simplified) {
        streamsSimplified++;
        if (res.maxErrPct > worstErrPct) {
          worstErrPct = res.maxErrPct;
          worstErrR = res.maxErrR;
        }
      }
      outLines.push(formatNoteStreamBlock(res.output));
      continue;
    }

    if (trimmed.startsWith('|*') && !rawLine.includes('*|', rawLine.indexOf('|*') + 2)) {
      inBlockComment = true;
    }
    mainBuf.push(rawLine);
  }

  if (inMultiStream && multiStreamBuf.length > 0) {
    outLines.push('@*');
    outLines.push(...multiStreamBuf);
  }
  flushMainBuf();

  const finalOut = outLines.join('\n');
  const origChars = normalized.length;
  const finalChars = finalOut.length;

  return {
    output: finalOut,
    originalChars: origChars,
    finalChars,
    charsSaved: Math.max(0, origChars - finalChars),
    maxPosErrorPct: worstErrPct,
    maxPosErrorRadius: worstErrR,
    hadAnySv,
    streamsSimplified,
  };
}
