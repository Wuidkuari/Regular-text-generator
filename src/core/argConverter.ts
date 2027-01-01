/**
 * One-Click Arghena (ARG) Per-Group Note-Stream SV Converter ("一键arg变速").
 *
 * Splits a Simai/MajdataViewAlpha chart segment into per-group independent `@` / `@*...*@`
 * note streams, giving each group its own SV lead-in over a user-specified advance duration `L`:
 * - Fixed slot-count grouping (`groupSlotCount`, default 1): empty & unmatched slots count
 *   toward group boundaries, while completely empty groups are omitted (zero wasted streams).
 * - Optional target note-type filter (`targets`): unmatched notes stay untouched in the
 *   original main stream (splitting compound star-slides `1-5[8:1]` cleanly when needed).
 * - Two SV authoring modes:
 *   1. `sv_direct` (default): author SV directly via 36 easings, Bezier curve, or formula + `RAND()`.
 *   2. `note_position`: author radial note trajectory `r(t)` (SPAWN/DESTROY/invertYAxis), solved
 *      automatically into exact SV via inverse integral or adaptive SV-function fitting.
 * - Both authoring modes support `sv_func` (native `<SV*(v0,v1,dur,fn)>`, single-tag exact match
 *   for built-in easings in `sv_direct`, adaptive fitter otherwise) AND `sampled` (discrete `{div}`).
 * - Only note-category (`音符`) effects are copied into split streams; global display/filter/media
 *   effects stay exclusively in the preserved original main stream.
 * - Preserves the original main stream verbatim (NO division merging), preceded by an unbroken
 *   advance-duration empty-slot separator line with an explanatory comment.
 */

import {
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
  evaluatePiecewiseBezier,
} from '../easings/easings';
import {
  analyzeAlphaOutput,
  findKnownAlphaTagEnd,
  formatNoteStreamBlock,
  isNoteCategoryAlphaTag,
} from './alphaSyntax';
import { AqSourceMeta, inspectAqSourceMeta } from './aqConverter';
import {
  CurveChannelConfig,
  GenerationResult,
  SamplePoint,
  WrapMode,
} from './generator';
import { compileMathExpression, generateRandomSeed } from './mathExpr';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  toViewNoteSpeed,
} from './noteMonitorSim';
import { resolveQuickDuration } from './quickGen';
import {
  SvFuncSegment,
  fitCurveToAlphaSvFunctions,
} from './quickSvFuncFitter';
import {
  SourceSvCombineMode,
  SourceSvTimeline,
  emitComposedStreamSvTags,
  extractSourceSvTimelineFromMainSlots,
} from './svSuperposition';

export const ARG_VAR_ID = 'arg_val';
export const ARG_PRE_VAR_ID = 'arg_pre_val';
export const ARG_POST_VAR_ID = 'arg_post_val';
export type ArgCurveTarget = 'main' | 'pre' | 'post';

export type ArgControlMode = 'sv_direct' | 'note_position';
export type ArgSvSynthesisMode = 'sv_func' | 'sampled';
export type ArgPreOpMode = 'stream_start' | 'before_stream';
export type ArgNoteTarget =
  | 'tap'
  | 'hold'
  | 'star'
  | 'slide'
  | 'touch'
  | 'touchhold'
  | 'break'
  | 'each'
  | 'mine';

export const ARG_NOTE_TARGETS: ReadonlyArray<{
  id: ArgNoteTarget;
  label: string;
}> = [
  { id: 'tap', label: 'Tap' },
  { id: 'hold', label: 'Hold' },
  { id: 'star', label: 'Star' },
  { id: 'slide', label: 'Slide' },
  { id: 'touch', label: 'Touch' },
  { id: 'touchhold', label: 'TouchHold' },
  { id: 'break', label: 'Break' },
  { id: 'each', label: 'Each' },
  { id: 'mine', label: 'Mine' },
];

export const DEFAULT_ARGHENA_CHART = '(185){16}1,2,3,1,2,3,1,2,3,1,2,3,';

/** Independent SV curve/position settings for the pre-advance ("预行进") phase in `unified_pack` mode. */
export interface ArgPreAdvanceConfig {
  /** Pre-advance duration expression (e.g. "1:1", "2:1", "4:1", or seconds "0.8") */
  durationExpr: string;
  controlMode: ArgControlMode;
  svSynthesisMode: ArgSvSynthesisMode;
  sampleDiv: number;
  maxFuncDiv: number;
  /** Reference note index in `note_position` mode: 0 = virtual note at end of pre-advance; 1..N = N-th migrated note group (default 1) */
  refNoteIndex: number;
  spawnRadius: number;
  destroyRadius: number;
  invertYAxis: boolean;
  mode: 'curve' | 'formula';
  channel: CurveChannelConfig;
  formula: string;
  alignFormulaEndToDestroy: boolean;
}

export function isZeroDurationExpr(expr: string): boolean {
  const s = expr.trim().replace(/：/g, ':');
  if (!s) return true;
  if (/^0+(?:\.0+)?$/.test(s)) return true;
  const beatM = s.match(/^([0-9]*\.?[0-9]+)\s*:\s*([0-9]*\.?[0-9]+)$/);
  if (beatM) {
    return Number(beatM[2]) === 0;
  }
  return false;
}

export interface ArgPreOpValidation {
  ok: boolean;
  error?: string;
}

/** Validate the "预行进前操作" input according to its selected mode. */
export function validateArgPreOpText(
  mode: ArgPreOpMode,
  rawText: string
): ArgPreOpValidation {
  const text = rawText.trim();
  if (!text) return { ok: true };
  if (/[\r\n]/.test(rawText)) {
    return { ok: false, error: '不支持换行符，请保持单行输入' };
  }
  if (mode === 'stream_start') {
    // Strictly allow ONLY valid `<CMD*...>` Alpha effect tags + whitespace (no commas, {div}, (bpm), notes)
    let i = 0;
    const len = text.length;
    while (i < len) {
      if (/\s/.test(text[i])) {
        i++;
        continue;
      }
      if (text[i] === '<') {
        const close = findKnownAlphaTagEnd(text, i);
        if (close !== -1) {
          i = close + 1;
          continue;
        }
      }
      return {
        ok: false,
        error: '“音符流开头”仅允许填写效果指令（如 <ALPHA*0><ALPHAV*1>），不允许包含槽位或音符',
      };
    }
    const rep = analyzeAlphaOutput(`${text},`);
    const firstErr = rep.issues.find((x) => x.severity === 'error');
    if (firstErr) {
      return { ok: false, error: `效果指令语法错误：${firstErr.message}` };
    }
    return { ok: true };
  }

  // `before_stream`: arbitrary single-line Simai/Alpha chart segment (no newlines)
  const rep = analyzeAlphaOutput(text);
  const firstErr = rep.issues.find((x) => x.severity === 'error');
  if (firstErr) {
    return { ok: false, error: `谱面段落语法错误：${firstErr.message}` };
  }
  return { ok: true };
}

export function createDefaultArgPreAdvanceConfig(): ArgPreAdvanceConfig {
  const expoOut = EASING_MAP['expoOut'] ?? EASINGS[0];
  return {
    durationExpr: '4:1',
    controlMode: 'sv_direct',
    svSynthesisMode: 'sv_func',
    sampleDiv: 64,
    maxFuncDiv: 64,
    refNoteIndex: 1,
    spawnRadius: DEFAULT_SPAWN_RADIUS,
    destroyRadius: DEFAULT_DESTROY_RADIUS,
    invertYAxis: false,
    mode: 'curve',
    channel: {
      easingId: expoOut.id,
      power: 2,
      leftValue: 5,
      rightValue: 0.05,
      useBezierEdit: false,
      bezierAnchors: createAnchorsFromEasing(expoOut, 2),
    },
    formula: '0.05',
    alignFormulaEndToDestroy: true,
  };
}

export function cloneArgPreAdvanceConfig(pre?: ArgPreAdvanceConfig): ArgPreAdvanceConfig {
  const base = createDefaultArgPreAdvanceConfig();
  if (!pre) return base;
  const ch = pre.channel ?? base.channel;
  return {
    ...base,
    ...pre,
    channel: {
      ...base.channel,
      ...ch,
      bezierAnchors: Array.isArray(ch.bezierAnchors)
        ? ch.bezierAnchors.map((a) => ({
            ...a,
            inHandle: { ...a.inHandle },
            outHandle: { ...a.outHandle },
          }))
        : base.channel.bezierAnchors.map((a) => ({
            ...a,
            inHandle: { ...a.inHandle },
            outHandle: { ...a.outHandle },
          })),
    },
  };
}

export function areChannelsEqual(ca: CurveChannelConfig, cb: CurveChannelConfig): boolean {
  if (
    ca.easingId !== cb.easingId ||
    ca.power !== cb.power ||
    ca.leftValue !== cb.leftValue ||
    ca.rightValue !== cb.rightValue ||
    ca.useBezierEdit !== cb.useBezierEdit ||
    ca.bezierAnchors.length !== cb.bezierAnchors.length
  ) {
    return false;
  }
  for (let i = 0; i < ca.bezierAnchors.length; i++) {
    const x = ca.bezierAnchors[i];
    const y = cb.bezierAnchors[i];
    if (
      x.x !== y.x ||
      x.y !== y.y ||
      x.handleMode !== y.handleMode ||
      x.inHandle.dx !== y.inHandle.dx ||
      x.inHandle.dy !== y.inHandle.dy ||
      x.outHandle.dx !== y.outHandle.dx ||
      x.outHandle.dy !== y.outHandle.dy
    ) {
      return false;
    }
  }
  return true;
}

export interface ArgConvertConfig {
  sourceChart: string;
  fallbackBpm: number;
  fallbackDiv: number;
  /** Advance lead-in duration expression (e.g. "1:1", "2:3", "4:1", or seconds "0.8") */
  leadDurationExpr: string;
  /** Number of consecutive chart slots per note-stream group (>= 1; default 1) */
  groupSlotCount: number;
  /** Empty = all notes; non-empty = migrate only matching note types (others remain in main) */
  targets: ArgNoteTarget[];
  /** How to combine source chart `<SV*...>` tags when present: 'multiply' (default) | 'add' */
  sourceSvCombineMode: SourceSvCombineMode;
  /** Independent Pre-Advance ("预行进") duration & SV curve settings (duration 0 = independent staggered approach) */
  preAdvance: ArgPreAdvanceConfig;
  /** When true, no extra constant SV tag is emitted after pre-advance (holds pre-advance's ending SV automatically) */
  syncPostPreSvWithPreEnd: boolean;
  /** Constant SV applied at the end of pre-advance while waiting for each stream's own Arg SV (only when syncPostPreSvWithPreEnd is false) */
  postPreSvValue: number;
  /** Optional operation before pre-advance on every split note stream */
  preOpEnabled: boolean;
  /** 'stream_start' = inject effect tags after @{div}; 'before_stream' = prepend single-line chart segment after @ */
  preOpMode: ArgPreOpMode;
  /** Effect tags injected at stream start when preOpMode === 'stream_start' */
  preOpStartText: string;
  /** Single-line chart segment prepended before stream when preOpMode === 'before_stream' */
  preOpBeforeText: string;
  /** 'sv_direct' = directly author SV curve/formula; 'note_position' = author radial position r(t) */
  controlMode: ArgControlMode;
  /** 'sv_func' = native MajdataAlpha <SV*(...)> functions; 'sampled' = discrete {sampleDiv} slots */
  svSynthesisMode: ArgSvSynthesisMode;
  /** Discrete sampling subdivision (used when svSynthesisMode === 'sampled') */
  sampleDiv: number;
  /** Max subdivision cap when fitting adaptive SV functions (used when svSynthesisMode === 'sv_func') */
  maxFuncDiv: number;
  /** SPAWN radius (used in 'note_position' mode) */
  spawnRadius: number;
  /** DESTROY radius (used in 'note_position' mode) */
  destroyRadius: number;
  /** Invert CurveCard Y-axis (used in 'note_position' mode) */
  invertYAxis: boolean;
  mode: 'curve' | 'formula';
  channel: CurveChannelConfig;
  formula: string;
  /** In 'note_position' + 'formula' mode, shift by constant C so f(1) == destroyRadius */
  alignFormulaEndToDestroy: boolean;
  /** Optional Post-Hit SV ("击打后 SV", direct SV curve/formula only; spans group's 1st slot -> last note end) */
  postHitEnabled: boolean;
  postHitMode: 'curve' | 'formula';
  postHitChannel: CurveChannelConfig;
  postHitFormula: string;
  precision: number;
  wrapMode: WrapMode;
  wrapItemsPerLine: number;
  wrapMaxCharsPerLine: number;
  wrapPreserveItems: boolean;
  randomSeed: number;
}

export function createDefaultArgPostHitChannel(): CurveChannelConfig {
  const lin = EASING_MAP['linear'] ?? EASINGS[0];
  return {
    easingId: lin.id,
    power: 2,
    leftValue: 1,
    rightValue: 1,
    useBezierEdit: false,
    bezierAnchors: createAnchorsFromEasing(lin, 2),
  };
}

export function createDefaultArgConvertConfig(): ArgConvertConfig {
  const expoIn = EASING_MAP['expoIn'] ?? EASINGS[0];
  return {
    sourceChart: DEFAULT_ARGHENA_CHART,
    fallbackBpm: 185,
    fallbackDiv: 16,
    leadDurationExpr: '4:1',
    groupSlotCount: 1,
    targets: [],
    sourceSvCombineMode: 'multiply',
    preAdvance: createDefaultArgPreAdvanceConfig(),
    syncPostPreSvWithPreEnd: true,
    postPreSvValue: 0.05,
    preOpEnabled: false,
    preOpMode: 'stream_start',
    preOpStartText: '<ALPHA*0><ALPHAV*1>',
    preOpBeforeText: '{1}<SV*9999>,',
    controlMode: 'sv_direct',
    svSynthesisMode: 'sv_func',
    sampleDiv: 64,
    maxFuncDiv: 64,
    spawnRadius: DEFAULT_SPAWN_RADIUS,
    destroyRadius: DEFAULT_DESTROY_RADIUS,
    invertYAxis: false,
    mode: 'curve',
    channel: {
      easingId: expoIn.id,
      power: 2,
      leftValue: 0.05,
      rightValue: 4,
      useBezierEdit: false,
      bezierAnchors: createAnchorsFromEasing(expoIn, 2),
    },
    formula: 't',
    alignFormulaEndToDestroy: true,
    postHitEnabled: false,
    postHitMode: 'curve',
    postHitChannel: createDefaultArgPostHitChannel(),
    postHitFormula: '1',
    precision: 3,
    wrapMode: 'items',
    wrapItemsPerLine: 0,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
    randomSeed: generateRandomSeed(),
  };
}

export function cloneArgConvertConfig(cfg: ArgConvertConfig): ArgConvertConfig {
  const base = createDefaultArgConvertConfig();
  const ch = cfg.channel ?? base.channel;
  const postCh = cfg.postHitChannel ?? base.postHitChannel;
  return {
    ...base,
    ...cfg,
    sourceSvCombineMode: cfg.sourceSvCombineMode === 'add' ? 'add' : 'multiply',
    targets: Array.isArray(cfg.targets) ? [...cfg.targets] : [...base.targets],
    preAdvance: cloneArgPreAdvanceConfig(cfg.preAdvance),
    channel: {
      ...base.channel,
      ...ch,
      bezierAnchors: Array.isArray(ch.bezierAnchors)
        ? ch.bezierAnchors.map((a) => ({
            ...a,
            inHandle: { ...a.inHandle },
            outHandle: { ...a.outHandle },
          }))
        : base.channel.bezierAnchors.map((a) => ({
            ...a,
            inHandle: { ...a.inHandle },
            outHandle: { ...a.outHandle },
          })),
    },
    postHitChannel: {
      ...base.postHitChannel,
      ...postCh,
      bezierAnchors: Array.isArray(postCh.bezierAnchors)
        ? postCh.bezierAnchors.map((a) => ({
            ...a,
            inHandle: { ...a.inHandle },
            outHandle: { ...a.outHandle },
          }))
        : base.postHitChannel.bezierAnchors.map((a) => ({
            ...a,
            inHandle: { ...a.inHandle },
            outHandle: { ...a.outHandle },
          })),
    },
  };
}

export function areArgConvertConfigsEqualIgnoringSeed(
  a: ArgConvertConfig,
  b: ArgConvertConfig
): boolean {
  if (
    a.sourceChart !== b.sourceChart ||
    a.fallbackBpm !== b.fallbackBpm ||
    a.fallbackDiv !== b.fallbackDiv ||
    a.leadDurationExpr !== b.leadDurationExpr ||
    a.groupSlotCount !== b.groupSlotCount ||
    (a.sourceSvCombineMode ?? 'multiply') !== (b.sourceSvCombineMode ?? 'multiply') ||
    a.syncPostPreSvWithPreEnd !== b.syncPostPreSvWithPreEnd ||
    Math.abs(a.postPreSvValue - b.postPreSvValue) > 1e-6 ||
    a.preOpEnabled !== b.preOpEnabled ||
    a.preOpMode !== b.preOpMode ||
    a.preOpStartText !== b.preOpStartText ||
    a.preOpBeforeText !== b.preOpBeforeText ||
    a.controlMode !== b.controlMode ||
    a.svSynthesisMode !== b.svSynthesisMode ||
    a.sampleDiv !== b.sampleDiv ||
    a.maxFuncDiv !== b.maxFuncDiv ||
    a.spawnRadius !== b.spawnRadius ||
    a.destroyRadius !== b.destroyRadius ||
    a.invertYAxis !== b.invertYAxis ||
    a.mode !== b.mode ||
    a.formula !== b.formula ||
    a.alignFormulaEndToDestroy !== b.alignFormulaEndToDestroy ||
    a.precision !== b.precision ||
    a.wrapMode !== b.wrapMode ||
    a.wrapItemsPerLine !== b.wrapItemsPerLine ||
    a.wrapMaxCharsPerLine !== b.wrapMaxCharsPerLine ||
    a.wrapPreserveItems !== b.wrapPreserveItems
  ) {
    return false;
  }
  if (a.targets.length !== b.targets.length) return false;
  for (let i = 0; i < a.targets.length; i++) {
    if (a.targets[i] !== b.targets[i]) return false;
  }
  const pa = a.preAdvance;
  const pb = b.preAdvance;
  if (
    pa.durationExpr !== pb.durationExpr ||
    pa.controlMode !== pb.controlMode ||
    pa.svSynthesisMode !== pb.svSynthesisMode ||
    pa.sampleDiv !== pb.sampleDiv ||
    pa.maxFuncDiv !== pb.maxFuncDiv ||
    pa.refNoteIndex !== pb.refNoteIndex ||
    pa.spawnRadius !== pb.spawnRadius ||
    pa.destroyRadius !== pb.destroyRadius ||
    pa.invertYAxis !== pb.invertYAxis ||
    pa.mode !== pb.mode ||
    pa.formula !== pb.formula ||
    pa.alignFormulaEndToDestroy !== pb.alignFormulaEndToDestroy ||
    !areChannelsEqual(pa.channel, pb.channel)
  ) {
    return false;
  }
  return areChannelsEqual(a.channel, b.channel);
}

export function analyzeArgSourceMeta(sourceChart: string): AqSourceMeta {
  return inspectAqSourceMeta(sourceChart);
}

// =========================================================================
// Exact Rational Whole-Note Arithmetic & Shortest Rest Decomposition
// =========================================================================

export interface Rat {
  n: number;
  d: number;
}

export function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function rat(n: number, d: number): Rat {
  if (d === 0) return { n: 0, d: 1 };
  if (n === 0) return { n: 0, d: 1 };
  const sign = (n < 0 ? -1 : 1) * (d < 0 ? -1 : 1);
  const an = Math.abs(Math.round(n));
  const ad = Math.abs(Math.round(d));
  const g = gcdInt(an, ad);
  return { n: (sign * an) / g, d: ad / g };
}

export function ratAdd(a: Rat, b: Rat): Rat {
  const g = gcdInt(a.d, b.d);
  const num = a.n * (b.d / g) + b.n * (a.d / g);
  const den = (a.d / g) * b.d;
  return rat(num, den);
}

export function ratSub(a: Rat, b: Rat): Rat {
  return ratAdd(a, { n: -b.n, d: b.d });
}

export function ratCmp(a: Rat, b: Rat): number {
  const diff = a.n * b.d - b.n * a.d;
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}

export function ratKey(a: Rat): string {
  return `${a.n}/${a.d}`;
}

export function ratToNum(a: Rat): number {
  return a.d === 0 ? 0 : a.n / a.d;
}

export function decimalToRat(val: number, maxDen = 10000): Rat {
  if (!Number.isFinite(val) || val <= 0) return rat(0, 1);
  // Check exact short decimal representation first (e.g. 1.5 -> 3/2, 0.25 -> 1/4)
  const s = val.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  const dotIdx = s.indexOf('.');
  if (dotIdx !== -1) {
    const fracLen = s.length - dotIdx - 1;
    if (fracLen <= 4) {
      const scale = Math.pow(10, fracLen);
      const r = rat(Math.round(val * scale), scale);
      if (r.d <= maxDen) return r;
    }
  } else {
    return rat(Math.round(val), 1);
  }
  // Continued fraction approximation within maxDen
  let h1 = 1;
  let h2 = 0;
  let k1 = 0;
  let k2 = 1;
  let b = val;
  for (let iter = 0; iter < 16; iter++) {
    const a = Math.floor(b);
    const h = a * h1 + h2;
    const k = a * k1 + k2;
    if (k > maxDen) break;
    h2 = h1;
    h1 = h;
    k2 = k1;
    k1 = k;
    const frac = b - a;
    if (frac < 1e-9) break;
    b = 1 / frac;
  }
  return rat(h1, Math.max(1, k1));
}

export function formatCleanNum(v: number, decimals = 4): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Number(v.toFixed(decimals));
  return String(Object.is(rounded, -0) || Math.abs(rounded) < 1e-9 ? 0 : rounded);
}

interface EncodedRestResult {
  items: string[];
  text: string;
  endDiv: number | null;
}

/**
 * Decompose an exact positive whole-note rational duration `dur` into the shortest possible
 * Simai empty-slot rest string (e.g. `1/1 -> {1},`, `3/2 -> {2},,,`, `17/16 -> {1},{16},`).
 * Returns both comma-slot items and joined text, plus the ending `{div}`.
 */
export function encodeShortestRest(
  dur: Rat,
  currentDiv: number | null = null
): EncodedRestResult {
  if (dur.n <= 0 || dur.d <= 0) {
    return { items: [], text: '', endDiv: currentDiv };
  }

  const buildFromPieces = (
    pieces: Array<{ div: number; count: number }>,
    initDiv: number | null
  ): EncodedRestResult => {
    const items: string[] = [];
    let cur = initDiv;
    for (const p of pieces) {
      if (p.count <= 0) continue;
      for (let i = 0; i < p.count; i++) {
        if (i === 0 && cur !== p.div) {
          items.push(`{${p.div}},`);
          cur = p.div;
        } else {
          items.push(',');
        }
      }
    }
    return { items, text: items.join(''), endDiv: cur };
  };

  let best: EncodedRestResult = buildFromPieces([{ div: dur.d, count: dur.n }], currentDiv);

  const consider = (cand: EncodedRestResult) => {
    if (cand.text.length < best.text.length) {
      best = cand;
    }
  };

  // Candidate 1: reuse currentDiv directly if divisible
  if (currentDiv !== null && currentDiv > 0 && (dur.n * currentDiv) % dur.d === 0) {
    const cnt = (dur.n * currentDiv) / dur.d;
    consider(buildFromPieces([{ div: currentDiv, count: cnt }], currentDiv));
  }

  // Candidate 2: exact DP over divisors of dur.d for fractional remainder (plus whole notes)
  const whole = Math.floor(dur.n / dur.d);
  const rem = dur.n % dur.d;

  const divisors: number[] = [];
  for (let q = 1; q * q <= dur.d; q++) {
    if (dur.d % q === 0) {
      divisors.push(q);
      if (q * q !== dur.d) divisors.push(dur.d / q);
    }
  }
  divisors.sort((a, b) => a - b); // ascending div => descending step size (dur.d / q)

  const decomposeUnits = (
    totalUnits: number,
    initDiv: number | null
  ): Array<{ div: number; count: number }> => {
    if (totalUnits <= 0) return [];
    // If small enough, run shortest-string DP over [0..totalUnits]
    if (totalUnits <= 128 && divisors.length <= 24) {
      const dpLen = new Array<number>(totalUnits + 1).fill(Infinity);
      const dpPrev = new Array<number>(totalUnits + 1).fill(-1);
      const dpDiv = new Array<number>(totalUnits + 1).fill(1);
      const dpCnt = new Array<number>(totalUnits + 1).fill(0);
      dpLen[0] = 0;

      for (let u = 0; u < totalUnits; u++) {
        if (!Number.isFinite(dpLen[u])) continue;
        for (const q of divisors) {
          const step = dur.d / q;
          if (u + step > totalUnits) continue;
          const prefixCost = u === 0 && initDiv === q ? 0 : String(q).length + 2;
          const maxK = Math.min(Math.floor((totalUnits - u) / step), 64);
          for (let k = 1; k <= maxK; k++) {
            const nextU = u + k * step;
            const cost = dpLen[u] + prefixCost + k;
            if (cost < dpLen[nextU]) {
              dpLen[nextU] = cost;
              dpPrev[nextU] = u;
              dpDiv[nextU] = q;
              dpCnt[nextU] = k;
            }
          }
        }
      }

      if (Number.isFinite(dpLen[totalUnits])) {
        const rev: Array<{ div: number; count: number }> = [];
        let curU = totalUnits;
        while (curU > 0) {
          rev.push({ div: dpDiv[curU], count: dpCnt[curU] });
          curU = dpPrev[curU];
        }
        rev.reverse();
        return rev;
      }
    }

    // Greedy fallback for large numerators
    const pieces: Array<{ div: number; count: number }> = [];
    let left = totalUnits;
    for (const q of divisors) {
      const step = dur.d / q;
      const cnt = Math.floor(left / step);
      if (cnt > 0) {
        pieces.push({ div: q, count: cnt });
        left -= cnt * step;
      }
      if (left === 0) break;
    }
    if (left > 0) {
      pieces.push({ div: dur.d, count: left });
    }
    return pieces;
  };

  // Candidate 2a: whole notes `{1},...` + DP on `rem`
  if (whole > 0) {
    const pieces: Array<{ div: number; count: number }> = [{ div: 1, count: whole }];
    if (rem > 0) {
      pieces.push(...decomposeUnits(rem, 1));
    }
    consider(buildFromPieces(pieces, currentDiv));
  }

  // Candidate 2b: full DP on dur.n (catches e.g. 3/2 -> {2},,, vs {1},{2},)
  if (dur.n <= 128) {
    consider(buildFromPieces(decomposeUnits(dur.n, currentDiv), currentDiv));
  }

  return best;
}

// =========================================================================
// Native MajdataViewAlpha Transition Mapping & Direct-SV Function Fitter
// =========================================================================

interface NativeEasingMapping {
  fnName: string;
  power?: number;
}

export function mapEasingToAlphaTransition(
  easingId: string,
  channelPower: number
): NativeEasingMapping | null {
  switch (easingId) {
    case 'linear':
      return { fnName: 'linear' };
    case 'smoothStep':
      return { fnName: 'smoothstep' };
    case 'smootherStep':
      return { fnName: 'smootherstep' };
    case 'powerIn':
      return { fnName: 'easein', power: Math.max(0.1, Math.min(100, channelPower || 2)) };
    case 'powerOut':
      return { fnName: 'easeout', power: Math.max(0.1, Math.min(100, channelPower || 2)) };
    case 'powerInOut':
      return { fnName: 'easeinout', power: Math.max(0.1, Math.min(100, channelPower || 2)) };
    case 'quadIn':
      return { fnName: 'easein', power: 2 };
    case 'quadOut':
      return { fnName: 'easeout', power: 2 };
    case 'quadInOut':
      return { fnName: 'easeinout', power: 2 };
    case 'cubicIn':
      return { fnName: 'easein', power: 3 };
    case 'cubicOut':
      return { fnName: 'easeout', power: 3 };
    case 'cubicInOut':
      return { fnName: 'easeinout', power: 3 };
    case 'quartIn':
      return { fnName: 'easein', power: 4 };
    case 'quartOut':
      return { fnName: 'easeout', power: 4 };
    case 'quartInOut':
      return { fnName: 'easeinout', power: 4 };
    case 'quintIn':
      return { fnName: 'easein', power: 5 };
    case 'quintOut':
      return { fnName: 'easeout', power: 5 };
    case 'quintInOut':
      return { fnName: 'easeinout', power: 5 };
    case 'sineIn':
      return { fnName: 'sinein' };
    case 'sineOut':
      return { fnName: 'sineout' };
    case 'sineInOut':
      return { fnName: 'sineinout' };
    case 'expoIn':
      return { fnName: 'expoin' };
    case 'expoOut':
      return { fnName: 'expoout' };
    case 'expoInOut':
      return { fnName: 'expoinout' };
    case 'circIn':
      return { fnName: 'circin' };
    case 'circOut':
      return { fnName: 'circout' };
    case 'circInOut':
      return { fnName: 'circinout' };
    case 'backIn':
      return { fnName: 'backin' };
    case 'backOut':
      return { fnName: 'backout' };
    case 'backInOut':
      return { fnName: 'backinout' };
    case 'elasticIn':
      return { fnName: 'elasticin' };
    case 'elasticOut':
      return { fnName: 'elasticout' };
    case 'elasticInOut':
      return { fnName: 'elasticinout' };
    case 'bounceIn':
      return { fnName: 'bouncein' };
    case 'bounceOut':
      return { fnName: 'bounceout' };
    case 'bounceInOut':
      return { fnName: 'bounceinout' };
    default:
      return null;
  }
}

const DIRECT_SV_FIT_BASES: ReadonlyArray<{
  name: string;
  f: (u: number) => number;
  bias: number;
}> = [
  { name: 'linear', f: (u) => u, bias: 0 },
  { name: 'sineinout', f: (u) => 0.5 * (1 - Math.cos(Math.PI * u)), bias: 0.002 },
  { name: 'smoothstep', f: (u) => u * u * (3 - 2 * u), bias: 0.0025 },
  { name: 'easein', f: (u) => u * u, bias: 0.003 },
  { name: 'easeout', f: (u) => 1 - (1 - u) * (1 - u), bias: 0.003 },
  { name: 'sinein', f: (u) => 1 - Math.cos((Math.PI * u) / 2), bias: 0.0035 },
  { name: 'sineout', f: (u) => Math.sin((Math.PI * u) / 2), bias: 0.0035 },
  { name: 'expoin', f: (u) => (u === 0 ? 0 : Math.pow(2, 10 * u - 10)), bias: 0.004 },
  { name: 'expoout', f: (u) => (u === 1 ? 1 : 1 - Math.pow(2, -10 * u)), bias: 0.004 },
];

/**
 * Adaptive piecewise fitter for an arbitrary direct SV curve `evalSv(t)` over `[0, 1]`
 * into minimal MajdataAlpha `<SV*(v0,v1,dur,fn)>` segments within `maxFuncDiv`.
 */
export function fitDirectSvToAlphaFunctions(params: {
  evalSv: (t: number) => number;
  totalTicks: number;
  maxFuncDiv: number;
  precision: number;
}): { segments: SvFuncSegment[]; maxError: number } {
  const { evalSv, totalTicks, maxFuncDiv } = params;
  const N = Math.max(1, Math.round(totalTicks));

  let svMin = Infinity;
  let svMax = -Infinity;
  const probeCount = Math.min(256, Math.max(32, N));
  for (let i = 0; i <= probeCount; i++) {
    const v = evalSv(i / probeCount);
    if (v < svMin) svMin = v;
    if (v > svMax) svMax = v;
  }
  const span = Math.max(0.25, svMax - svMin);
  const errTol = Math.max(0.015, span * 0.018);

  const fitSpan = (a: number, b: number): { seg: SvFuncSegment; maxErr: number } => {
    const ticks = Math.max(1, b - a);
    const g = gcdInt(ticks, maxFuncDiv);
    const durDen = maxFuncDiv / g;
    const durNum = ticks / g;

    const tA = a / N;
    const tB = b / N;
    const v0 = evalSv(tA);
    const v1 = evalSv(tB);

    const sampleN = Math.min(32, Math.max(6, ticks * 2));
    const samples: number[] = new Array(sampleN + 1);
    for (let i = 0; i <= sampleN; i++) {
      samples[i] = evalSv(tA + (tB - tA) * (i / sampleN));
    }

    // Try constant first
    let constMean = 0;
    for (let i = 0; i <= sampleN; i++) constMean += samples[i];
    constMean /= sampleN + 1;
    let constErr = 0;
    for (let i = 0; i <= sampleN; i++) {
      constErr = Math.max(constErr, Math.abs(samples[i] - constMean));
    }
    if (constErr <= errTol * 0.5 || ticks === 1) {
      if (ticks === 1 && Math.abs(v1 - v0) > errTol) {
        return {
          seg: { startTick: a, endTick: b, v0, v1, funcName: 'linear', durDen, durNum },
          maxErr: 0,
        };
      }
      return {
        seg: {
          startTick: a,
          endTick: b,
          v0: constMean,
          v1: constMean,
          funcName: 'const',
          durDen,
          durNum,
        },
        maxErr: constErr,
      };
    }

    let bestName = 'linear';
    let bestScore = Infinity;
    let bestErr = Infinity;
    for (const basis of DIRECT_SV_FIT_BASES) {
      let mx = 0;
      for (let i = 0; i <= sampleN; i++) {
        const u = i / sampleN;
        const pred = v0 + (v1 - v0) * basis.f(u);
        const e = Math.abs(samples[i] - pred);
        if (e > mx) mx = e;
      }
      const score = mx + basis.bias * span;
      if (score < bestScore) {
        bestScore = score;
        bestErr = mx;
        bestName = basis.name;
      }
    }

    return {
      seg: {
        startTick: a,
        endTick: b,
        v0,
        v1,
        funcName: bestName,
        durDen,
        durNum,
      },
      maxErr: bestErr,
    };
  };

  interface FitNode {
    a: number;
    b: number;
    seg: SvFuncSegment;
    maxErr: number;
  }

  const root = fitSpan(0, N);
  const nodes: FitNode[] = [{ a: 0, b: N, ...root }];
  const maxSegments = Math.min(32, Math.max(8, N));

  while (nodes.length < maxSegments) {
    let worstIdx = -1;
    let worstErr = errTol;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].b - nodes[i].a >= 2 && nodes[i].maxErr > worstErr) {
        worstErr = nodes[i].maxErr;
        worstIdx = i;
      }
    }
    if (worstIdx === -1) break;

    const nd = nodes[worstIdx];
    const spanTicks = nd.b - nd.a;
    // Choose a clean musical split tick (prefer midpoint or point of max error)
    let splitTick = nd.a + Math.floor(spanTicks / 2);
    if (spanTicks >= 4) {
      let maxLocErr = -1;
      let maxLocTick = splitTick;
      const basis = DIRECT_SV_FIT_BASES.find((b) => b.name === nd.seg.funcName) ?? DIRECT_SV_FIT_BASES[0];
      for (let t = nd.a + 1; t < nd.b; t++) {
        const u = (t - nd.a) / spanTicks;
        const pred = nd.seg.v0 + (nd.seg.v1 - nd.seg.v0) * basis.f(u);
        const e = Math.abs(evalSv(t / N) - pred);
        if (e > maxLocErr) {
          maxLocErr = e;
          maxLocTick = t;
        }
      }
      if (maxLocTick > nd.a && maxLocTick < nd.b) {
        splitTick = maxLocTick;
      }
    }

    const leftFit = fitSpan(nd.a, splitTick);
    const rightFit = fitSpan(splitTick, nd.b);
    nodes.splice(
      worstIdx,
      1,
      { a: nd.a, b: splitTick, ...leftFit },
      { a: splitTick, b: nd.b, ...rightFit }
    );
  }

  const maxError = nodes.reduce((acc, n) => Math.max(acc, n.maxErr), 0);
  return { segments: nodes.map((n) => n.seg), maxError };
}

// =========================================================================
// Note Token Classification & Compound Star-Slide Splitting
// =========================================================================

const SLIDE_OP_RE = /[-^v<>pqszVw]|pp|qq/;

function splitEachPartsOutsideBrackets(noteText: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let sq = 0;
  let par = 0;
  for (let i = 0; i < noteText.length; i++) {
    const ch = noteText[i];
    if (ch === '[') sq++;
    else if (ch === ']' && sq > 0) sq--;
    else if (ch === '(') par++;
    else if (ch === ')' && par > 0) par--;
    else if (ch === '/' && sq === 0 && par === 0) {
      const seg = noteText.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
  }
  const tail = noteText.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function stripSquareBrackets(tok: string): string {
  return tok.replace(/\[[^\]]*\]/g, '');
}

interface ParsedNoteClassification {
  isTouchHold: boolean;
  isTouch: boolean;
  isHold: boolean;
  isStarHead: boolean;
  isSlideBody: boolean;
  isCompoundStarSlide: boolean;
  isHeadlessSlide: boolean;
  isTap: boolean;
  isBreak: boolean;
  isMine: boolean;
  starHeadToken: string;
  headlessSlideToken: string;
}

export function classifySingleNoteToken(rawTok: string): ParsedNoteClassification {
  const tok = rawTok.trim();
  const bare = stripSquareBrackets(tok);
  const isTouchZone = /^[ABCDE]/i.test(bare);
  const isTouchHold = isTouchZone && /h/i.test(bare);
  const isTouch = isTouchZone && !isTouchHold;

  // Check slide operators (outside brackets) on non-touch ring notes `[1-8]...`
  const ringLead = bare.match(/^([1-8]d?)([bxfm@$!?]*)/);
  let hasSlideOp = false;
  let isHeadlessSlide = false;
  let starHeadToken = '';
  let headlessSlideToken = '';

  if (!isTouchZone && ringLead) {
    const afterLead = bare.slice(ringLead[0].length);
    if (SLIDE_OP_RE.test(afterLead)) {
      hasSlideOp = true;
      const headMods = ringLead[2] ?? '';
      if (headMods.includes('?') || headMods.includes('!')) {
        isHeadlessSlide = true;
        headlessSlideToken = tok;
      } else {
        // Compound star + slide (e.g. `1-5[8:1]`, `1b-5[8:1]`, `1x-5[8:1]`)
        const keyPart = ringLead[1];
        const keptHeadMods = headMods.replace(/[$@!?]/g, '');
        starHeadToken = `${keyPart}${keptHeadMods}$`;
        // Insert `?` right after key + head modifiers so slide becomes headless
        const rawLeadM = tok.match(/^([1-8]d?[bxfm@$]*)/);
        const prefixLen = rawLeadM ? rawLeadM[0].length : keyPart.length;
        headlessSlideToken = `${tok.slice(0, prefixLen)}?${tok.slice(prefixLen)}`;
      }
    }
  }

  const isCompoundStarSlide = hasSlideOp && !isHeadlessSlide;
  const isStandaloneStar = !isTouchZone && !hasSlideOp && bare.includes('$');
  const isStarHead = isStandaloneStar || isCompoundStarSlide;
  const isSlideBody = hasSlideOp;
  const isHold = !isTouchZone && !hasSlideOp && /h/i.test(bare);
  const isTap = !isTouchZone && !hasSlideOp && !isStandaloneStar && !isHold && /^[1-8]/.test(bare);
  const isBreak = /b/i.test(bare);
  const isMine = /m/i.test(bare);

  return {
    isTouchHold,
    isTouch,
    isHold,
    isStarHead,
    isSlideBody,
    isCompoundStarSlide,
    isHeadlessSlide,
    isTap,
    isBreak,
    isMine,
    starHeadToken,
    headlessSlideToken,
  };
}

export interface NotePartitionResult {
  migrated: string[];
  remaining: string[];
  hasSlideMigrated: boolean;
  hasNonSlideMigrated: boolean;
}

export function partitionSlotNotesByTargets(
  noteParts: string[],
  targets: ArgNoteTarget[]
): NotePartitionResult {
  if (noteParts.length === 0) {
    return { migrated: [], remaining: [], hasSlideMigrated: false, hasNonSlideMigrated: false };
  }

  const isEach = noteParts.length > 1;
  const targetSet = new Set(targets);
  const matchAll = targetSet.size === 0;

  const migrated: string[] = [];
  const remaining: string[] = [];
  let hasSlideMigrated = false;
  let hasNonSlideMigrated = false;

  for (const part of noteParts) {
    const info = classifySingleNoteToken(part);
    if (matchAll) {
      migrated.push(part);
      if (info.isSlideBody) hasSlideMigrated = true;
      if (!info.isHeadlessSlide) hasNonSlideMigrated = true;
      continue;
    }

    const attrMatch =
      (targetSet.has('each') && isEach) ||
      (targetSet.has('break') && info.isBreak) ||
      (targetSet.has('mine') && info.isMine);

    if (info.isCompoundStarSlide && !attrMatch) {
      const wantStar = targetSet.has('star');
      const wantSlide = targetSet.has('slide');
      if (wantStar && wantSlide) {
        migrated.push(part);
        hasSlideMigrated = true;
        hasNonSlideMigrated = true;
      } else if (wantStar && !wantSlide) {
        migrated.push(info.starHeadToken);
        remaining.push(info.headlessSlideToken);
        hasNonSlideMigrated = true;
      } else if (!wantStar && wantSlide) {
        migrated.push(info.headlessSlideToken);
        remaining.push(info.starHeadToken);
        hasSlideMigrated = true;
      } else {
        remaining.push(part);
      }
      continue;
    }

    const typeMatch =
      (targetSet.has('tap') && info.isTap) ||
      (targetSet.has('hold') && info.isHold) ||
      (targetSet.has('star') && info.isStarHead) ||
      (targetSet.has('slide') && info.isSlideBody) ||
      (targetSet.has('touch') && info.isTouch) ||
      (targetSet.has('touchhold') && info.isTouchHold);

    if (attrMatch || typeMatch) {
      migrated.push(part);
      if (info.isSlideBody) hasSlideMigrated = true;
      if (!info.isHeadlessSlide) hasNonSlideMigrated = true;
    } else {
      remaining.push(part);
    }
  }

  return { migrated, remaining, hasSlideMigrated, hasNonSlideMigrated };
}

// =========================================================================
// Source Chart Parser (Preserving Main Stream Verbatim + Pre-existing Overlays)
// =========================================================================

const SECTION_MARKER_RE = /^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/;

interface TagSpan {
  start: number;
  end: number;
  raw: string;
  cmdName: string;
  isNoteCategory: boolean;
}

interface SpanRange {
  start: number;
  end: number;
  text: string;
}

export interface ParsedMainSlot {
  index: number;
  pos: Rat;
  dur: Rat;
  div: number;
  bpm: number;
  rawText: string;
  noteSpans: SpanRange[];
  noteParts: string[];
  effectTags: TagSpan[];
  bpmSpans: Array<{ start: number; end: number; bpm: number }>;
  divDefinedBeforeComma: boolean;
}

interface ExtractedChartRegions {
  preExistingOverlays: string[];
  mainText: string;
}

export function splitPreExistingOverlays(source: string): ExtractedChartRegions {
  const lines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const overlays: string[] = [];
  const mainLines: string[] = [];
  let inBlockComment = false;
  let inMultiStream = false;
  let multiBuf: string[] = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (inBlockComment) {
      if (inMultiStream) multiBuf.push(raw);
      else mainLines.push(raw);
      if (raw.includes('*|')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('|*')) {
      if (inMultiStream) multiBuf.push(raw);
      else mainLines.push(raw);
      if (!raw.includes('*|', raw.indexOf('|*') + 2)) inBlockComment = true;
      continue;
    }
    if (inMultiStream) {
      if (trimmed === '*@') {
        overlays.push(multiBuf.join('\n'));
        multiBuf = [];
        inMultiStream = false;
        continue;
      }
      multiBuf.push(raw);
      continue;
    }
    if (trimmed === '@*') {
      inMultiStream = true;
      multiBuf = [];
      continue;
    }
    if (trimmed.startsWith('@') && !SECTION_MARKER_RE.test(trimmed)) {
      overlays.push(trimmed.slice(1).trimStart());
      continue;
    }
    mainLines.push(raw);
  }
  if (inMultiStream && multiBuf.length > 0) {
    overlays.push(multiBuf.join('\n'));
  }

  return { preExistingOverlays: overlays, mainText: mainLines.join('\n') };
}

export interface MainStreamParseResult {
  slots: ParsedMainSlot[];
  trailingText: string;
  initialBpm: number;
  hoistedBpmSlotIndex: number;
  hoistedBpmSpanIndex: number;
  mainStartsWithDiv: boolean;
}

export function parseMainStreamWithSpans(
  mainText: string,
  fallbackBpm: number,
  fallbackDiv: number
): MainStreamParseResult {
  const slots: ParsedMainSlot[] = [];
  let curBpm = Math.max(1, Number(fallbackBpm) || 120);
  let curDiv = Math.max(1, Math.round(Number(fallbackDiv) || 16));
  let curFixedSec: number | null = null;
  let curPos = rat(0, 1);

  let initialBpm = curBpm;
  let foundInitialBpm = false;
  let hoistedBpmSlotIndex = -1;
  let hoistedBpmSpanIndex = -1;
  let mainStartsWithDiv = false;

  // Split mainText into comma-terminated slot substrings (respecting comments, tags, brackets)
  const rawSlotChunks: string[] = [];
  let chunkStart = 0;
  let paren = 0;
  let sq = 0;
  let brace = 0;
  let i = 0;
  while (i < mainText.length) {
    if (mainText[i] === '|' && mainText[i + 1] === '*') {
      const end = mainText.indexOf('*|', i + 2);
      i = end === -1 ? mainText.length : end + 2;
      continue;
    }
    if (mainText[i] === '|' && mainText[i + 1] === '|') {
      const nl = mainText.indexOf('\n', i + 2);
      i = nl === -1 ? mainText.length : nl + 1;
      continue;
    }
    if (mainText[i] === '<') {
      const close = findKnownAlphaTagEnd(mainText, i);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
    }
    const ch = mainText[i];
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') sq++;
    else if (ch === ']' && sq > 0) sq--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === ',' && paren === 0 && sq === 0 && brace === 0) {
      rawSlotChunks.push(mainText.slice(chunkStart, i + 1));
      chunkStart = i + 1;
    }
    i++;
  }
  const trailingText = mainText.slice(chunkStart);

  // Inspect each comma-terminated chunk for BPM, `{div}`, Alpha tags, and Note spans
  for (let sIdx = 0; sIdx < rawSlotChunks.length; sIdx++) {
    const raw = rawSlotChunks[sIdx];
    const effectTags: TagSpan[] = [];
    const bpmSpans: Array<{ start: number; end: number; bpm: number }> = [];
    const noteSpans: SpanRange[] = [];
    let divDefinedHere = false;

    const codeEnd = raw.length - 1; // exclude trailing ','
    let p = 0;
    let noteSegStart = -1;

    const flushNoteSeg = (endPos: number) => {
      if (noteSegStart === -1) return;
      const seg = raw.slice(noteSegStart, endPos);
      const trimmed = seg.trim();
      if (trimmed && trimmed !== 'E') {
        const leadWs = seg.length - seg.trimStart().length;
        const trailWs = seg.length - seg.trimEnd().length;
        noteSpans.push({
          start: noteSegStart + leadWs,
          end: endPos - trailWs,
          text: trimmed,
        });
      }
      noteSegStart = -1;
    };

    while (p < codeEnd) {
      // Block comment
      if (raw[p] === '|' && raw[p + 1] === '*') {
        flushNoteSeg(p);
        const end = raw.indexOf('*|', p + 2);
        p = end === -1 ? codeEnd : Math.min(codeEnd, end + 2);
        continue;
      }
      // Line comment
      if (raw[p] === '|' && raw[p + 1] === '|') {
        flushNoteSeg(p);
        const nl = raw.indexOf('\n', p + 2);
        p = nl === -1 ? codeEnd : Math.min(codeEnd, nl + 1);
        continue;
      }
      // Section marker `@RRGGBB` or `@NULL` at line start
      if (raw[p] === '@' && (p === 0 || raw[p - 1] === '\n')) {
        const m = raw.slice(p, codeEnd).match(SECTION_MARKER_RE);
        if (m) {
          flushNoteSeg(p);
          p += m[0].length;
          continue;
        }
      }
      // Whitespace
      if (/\s/.test(raw[p])) {
        if (noteSegStart !== -1) {
          flushNoteSeg(p);
        }
        p++;
        continue;
      }
      // Alpha `<CMD*...>` tag
      if (raw[p] === '<') {
        const close = findKnownAlphaTagEnd(raw, p);
        if (close !== -1 && close < codeEnd) {
          flushNoteSeg(p);
          const tagText = raw.slice(p, close + 1);
          const star = tagText.indexOf('*');
          const cmdName = star > 1 ? tagText.slice(1, star).trim() : '';
          effectTags.push({
            start: p,
            end: close + 1,
            raw: tagText,
            cmdName,
            isNoteCategory: isNoteCategoryAlphaTag(tagText),
          });
          p = close + 1;
          continue;
        }
      }
      // `(BPM)` marker (only outside brackets)
      if (raw[p] === '(' && noteSegStart === -1) {
        const close = raw.indexOf(')', p + 1);
        if (close !== -1 && close < codeEnd) {
          const inner = raw.slice(p + 1, close).trim();
          const num = Number(inner);
          if (Number.isFinite(num) && num > 0) {
            bpmSpans.push({ start: p, end: close + 1, bpm: num });
            curBpm = num;
            if (!foundInitialBpm && sIdx === 0) {
              initialBpm = num;
              foundInitialBpm = true;
              hoistedBpmSlotIndex = sIdx;
              hoistedBpmSpanIndex = bpmSpans.length - 1;
            }
            p = close + 1;
            continue;
          }
        }
      }
      // `{div}` or `{#sec}` marker
      if (raw[p] === '{') {
        const close = raw.indexOf('}', p + 1);
        if (close !== -1 && close < codeEnd) {
          flushNoteSeg(p);
          const inner = raw.slice(p + 1, close).trim();
          if (inner.startsWith('#')) {
            const sec = Number(inner.slice(1));
            if (Number.isFinite(sec) && sec > 0) {
              curFixedSec = sec;
              divDefinedHere = true;
            }
          } else {
            const d = Number(inner);
            if (Number.isFinite(d) && d > 0) {
              curDiv = d;
              curFixedSec = null;
              divDefinedHere = true;
            }
          }
          p = close + 1;
          continue;
        }
      }

      // Note character (handle `[...]` durations so inner chars stay attached)
      if (noteSegStart === -1) noteSegStart = p;
      if (raw[p] === '[') {
        const close = raw.indexOf(']', p + 1);
        p = close === -1 ? codeEnd : Math.min(codeEnd, close + 1);
        continue;
      }
      p++;
    }
    flushNoteSeg(codeEnd);

    if (sIdx === 0 && divDefinedHere) {
      mainStartsWithDiv = true;
    }

    const combinedNoteText = noteSpans.map((sp) => sp.text).join('');
    const noteParts = combinedNoteText ? splitEachPartsOutsideBrackets(combinedNoteText) : [];

    let slotDur: Rat;
    if (curFixedSec !== null) {
      slotDur = decimalToRat(curFixedSec / (240 / curBpm), 4096);
    } else if (Number.isInteger(curDiv)) {
      slotDur = rat(1, curDiv);
    } else {
      slotDur = decimalToRat(1 / curDiv, 4096);
    }

    slots.push({
      index: sIdx,
      pos: curPos,
      dur: slotDur,
      div: curDiv,
      bpm: curBpm,
      rawText: raw,
      noteSpans,
      noteParts,
      effectTags,
      bpmSpans,
      divDefinedBeforeComma: divDefinedHere,
    });

    curPos = ratAdd(curPos, slotDur);
  }

  return {
    slots,
    trailingText,
    initialBpm,
    hoistedBpmSlotIndex,
    hoistedBpmSpanIndex,
    mainStartsWithDiv,
  };
}

// =========================================================================
// Slot Wrapping Helper (for Split Note Streams)
// =========================================================================

export function wrapStreamItems(
  items: string[],
  wrapMode: WrapMode,
  wrapItemsPerLine: number,
  wrapMaxCharsPerLine: number,
  wrapPreserveItems: boolean
): string {
  if (wrapMode === 'items' && wrapItemsPerLine > 0) {
    const step = Math.max(1, Math.floor(wrapItemsPerLine));
    const lines: string[] = [];
    for (let i = 0; i < items.length; i += step) {
      lines.push(items.slice(i, i + step).join(''));
    }
    return lines.join('\n');
  }
  if (wrapMode === 'chars' && wrapMaxCharsPerLine > 0) {
    const maxC = Math.max(1, Math.floor(wrapMaxCharsPerLine));
    if (wrapPreserveItems) {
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
    const flat = items.join('');
    const lines: string[] = [];
    for (let i = 0; i < flat.length; i += maxC) {
      lines.push(flat.slice(i, i + maxC));
    }
    return lines.join('\n');
  }
  return items.join('');
}

// =========================================================================
// Main Generator Entry
// =========================================================================

export const LIVE_V_NOTE_CMDS = new Set(['ALPHAV', 'COLORV', 'SIZEV', 'ANGLEV']);

function parseSimaiBracketDurationRat(rawExpr: string, bpm: number): Rat {
  const s = rawExpr.trim();
  if (!s) return rat(0, 1);
  // Support `wait##dur` (for slides)
  if (s.includes('##')) {
    const [left, right] = s.split('##');
    const waitRat = parseSingleSimaiDurPart(left.trim(), bpm, true);
    const durRat = parseSingleSimaiDurPart(right.trim(), bpm, false);
    return ratAdd(waitRat, durRat);
  }
  return parseSingleSimaiDurPart(s, bpm, false);
}

function parseSingleSimaiDurPart(part: string, bpm: number, isWaitSecIfBare: boolean): Rat {
  if (!part) return rat(0, 1);
  // `#sec`
  if (part.startsWith('#')) {
    const sec = Number(part.slice(1));
    return Number.isFinite(sec) && sec > 0 ? decimalToRat(sec / (240 / bpm), 1024) : rat(0, 1);
  }
  // `customBpm#a:b` or `customBpm#sec`
  const hashIdx = part.indexOf('#');
  if (hashIdx > 0) {
    const customBpm = Number(part.slice(0, hashIdx));
    const rest = part.slice(hashIdx + 1).trim();
    const effBpm = Number.isFinite(customBpm) && customBpm > 0 ? customBpm : bpm;
    const ratioM = rest.match(/^([0-9]*\.?[0-9]+):([0-9]*\.?[0-9]+)$/);
    if (ratioM) {
      const a = Number(ratioM[1]);
      const b = Number(ratioM[2]);
      if (a > 0 && b > 0) {
        const sec = (240 / effBpm) * (b / a);
        return decimalToRat(sec / (240 / bpm), 1024);
      }
    }
    const sec = Number(rest);
    if (Number.isFinite(sec) && sec > 0) {
      return decimalToRat(sec / (240 / bpm), 1024);
    }
    return rat(0, 1);
  }
  // `a:b`
  const ratioM = part.match(/^([0-9]*\.?[0-9]+):([0-9]*\.?[0-9]+)$/);
  if (ratioM) {
    const a = Number(ratioM[1]);
    const b = Number(ratioM[2]);
    if (a > 0 && b > 0) return decimalToRat(b / a, 1024);
  }
  // bare seconds (e.g. `wait##dur`)
  const num = Number(part);
  if (Number.isFinite(num) && num > 0 && isWaitSecIfBare) {
    return decimalToRat(num / (240 / bpm), 1024);
  }
  return rat(0, 1);
}

/** Estimate total active duration (in whole notes) of a migrated note token so live `*V` effects during Holds/Slides are included. */
export function estimateNoteEndOffsetRat(tok: string, bpm: number): Rat {
  const info = classifySingleNoteToken(tok);
  const brackets = Array.from(tok.matchAll(/\[([^\]]+)\]/g)).map((m) => m[1]);
  if (brackets.length === 0) return rat(0, 1);
  if (info.isHold || info.isTouchHold) {
    return parseSimaiBracketDurationRat(brackets[0], bpm);
  }
  if (info.isSlideBody) {
    let total = rat(0, 1);
    const hasExplicitWait = brackets[0].includes('##');
    if (!hasExplicitWait) {
      // Standard Simai slide waits 1 beat (`4:1` = 1/4 whole note) before sliding
      total = rat(1, 4);
    }
    for (const br of brackets) {
      total = ratAdd(total, parseSimaiBracketDurationRat(br, bpm));
    }
    return total;
  }
  return rat(0, 1);
}

/** Extract transition duration (in whole notes) if a live `*V` tag contains a `(v0,v1,dur,fn)` tuple. */
export function extractLiveTransitionDurRat(rawTag: string, bpm: number): Rat | null {
  const star = rawTag.indexOf('*');
  if (star <= 1) return null;
  const body = rawTag.slice(star + 1, -1).trim();
  const parenStart = body.indexOf('(');
  const parenEnd = body.lastIndexOf(')');
  if (parenStart === -1 || parenEnd <= parenStart) return null;
  const inner = body.slice(parenStart + 1, parenEnd);
  const args = inner.split(',').map((s) => s.trim());
  if (args.length < 4) return null;
  const durStr = args[2];
  const r = parseSimaiBracketDurationRat(durStr, bpm);
  return r.n > 0 ? r : null;
}

export function extractTagKeyForState(rawTag: string): string {
  const star = rawTag.indexOf('*');
  if (star <= 1) return rawTag;
  const cmd = rawTag.slice(1, star).trim();
  const body = rawTag.slice(star + 1, -1).trim();
  // Distinguish targeted overrides (e.g. `tap=...`) from untyped scalar tags
  const eq = body.indexOf('=');
  if (eq > 0 && !body.startsWith('(')) {
    const targetPrefix = body.slice(0, eq).trim().toLowerCase();
    return `${cmd}::${targetPrefix}`;
  }
  return `${cmd}::*`;
}

export function insertTagIntoFirstSlotOfRest(restItems: string[], prefixTags: string): string[] {
  if (!prefixTags || restItems.length === 0) return restItems;
  const first = restItems[0];
  const m = first.match(/^(\{[^}]+\})([\s\S]*)$/);
  const updatedFirst = m ? `${m[1]}${prefixTags}${m[2]}` : `${prefixTags}${first}`;
  return [updatedFirst, ...restItems.slice(1)];
}

interface ArgSvStageInput {
  durationExpr: string;
  controlMode: ArgControlMode;
  svSynthesisMode: ArgSvSynthesisMode;
  sampleDiv: number;
  maxFuncDiv: number;
  spawnRadius: number;
  destroyRadius: number;
  mode: 'curve' | 'formula';
  channel: CurveChannelConfig;
  formula: string;
  alignFormulaEndToDestroy: boolean;
}

export interface SynthesizedSvEventSpec {
  offset: Rat;
  svExpr: string;
}

interface SynthesizedArgSvStage {
  ok: true;
  durRat: Rat;
  durSec: number;
  beatLabel: string;
  inexact: boolean;
  gridDiv: number;
  samples: SamplePoint[];
  events: SynthesizedSvEventSpec[];
  endSvValue: number;
  isSingleConstSv: boolean;
  singleConstSvStr: string | null;
  summary: string;
  posBoundsPrefix: string;
}

interface SynthesizedArgSvError {
  ok: false;
  error: string;
  formulaError?: string;
}

function evalAlphaEasingName(fnName: string, uRaw: number, power = 2): number {
  const u = Math.max(0, Math.min(1, uRaw));
  const p = Math.max(0.1, Math.min(100, power || 2));
  const key = fnName.trim().toLowerCase();
  if (key === 'easein') return Math.pow(u, p);
  if (key === 'easeout') return 1 - Math.pow(1 - u, p);
  if (key === 'easeinout') {
    return u < 0.5 ? Math.pow(2 * u, p) * 0.5 : 1 - Math.pow(2 * (1 - u), p) * 0.5;
  }
  const map: Record<string, string> = {
    linear: 'linear',
    smoothstep: 'smoothStep',
    smootherstep: 'smootherStep',
    sinein: 'sineIn',
    sineout: 'sineOut',
    sineinout: 'sineInOut',
    expoin: 'expoIn',
    expoout: 'expoOut',
    expoinout: 'expoInOut',
    circin: 'circIn',
    circout: 'circOut',
    circinout: 'circInOut',
    backin: 'backIn',
    backout: 'backOut',
    backinout: 'backInOut',
    elasticin: 'elasticIn',
    elasticout: 'elasticOut',
    elasticinout: 'elasticInOut',
    bouncein: 'bounceIn',
    bounceout: 'bounceOut',
    bounceinout: 'bounceInOut',
  };
  const def = EASING_MAP[map[key] ?? 'linear'] ?? EASINGS[0];
  return def.fn(u, p);
}

function meanAlphaEasing(fnName: string, power = 2): number {
  // Composite Simpson's rule (64 subintervals) for high-accuracy SV integral
  const N = 64;
  let sum = evalAlphaEasingName(fnName, 0, power) + evalAlphaEasingName(fnName, 1, power);
  for (let i = 1; i < N; i++) {
    const w = i % 2 === 0 ? 2 : 4;
    sum += w * evalAlphaEasingName(fnName, i / N, power);
  }
  return sum / (3 * N);
}

/** Exact integral `∫_0^dur SV(u) du` (in seconds) of a synthesized SV stage's emitted events. */
export function computeSvStageIntegralSec(
  events: SynthesizedSvEventSpec[],
  durRat: Rat,
  bpm: number
): number {
  const wholeSec = 240 / Math.max(1, bpm);
  const totalSec = wholeSec * ratToNum(durRat);
  if (events.length === 0) return totalSec;

  let integral = 0;
  for (let i = 0; i < events.length; i++) {
    const t0 = wholeSec * ratToNum(events[i].offset);
    const t1 = i + 1 < events.length ? wholeSec * ratToNum(events[i + 1].offset) : totalSec;
    const span = Math.max(0, t1 - t0);
    if (span <= 1e-12) continue;

    const expr = events[i].svExpr.trim();
    if (!expr.startsWith('(')) {
      const v = Number(expr);
      integral += (Number.isFinite(v) ? v : 1) * span;
      continue;
    }
    const inner = expr.slice(1, expr.endsWith(')') ? -1 : undefined);
    const parts = inner.split(',').map((s) => s.trim());
    const v0 = Number(parts[0]);
    const v1 = Number(parts[1]);
    const durR = parseSimaiBracketDurationRat(parts[2] ?? '', bpm);
    const transSec = wholeSec * ratToNum(durR);
    const fnName = parts[3] ?? 'linear';
    const power = parts[4] !== undefined ? Number(parts[4]) : 2;
    if (!Number.isFinite(v0) || !Number.isFinite(v1)) {
      integral += span;
      continue;
    }
    if (transSec <= 1e-12) {
      integral += v1 * span;
    } else if (span >= transSec - 1e-9) {
      const mean = meanAlphaEasing(fnName, Number.isFinite(power) ? power : 2);
      integral += transSec * (v0 + (v1 - v0) * mean) + Math.max(0, span - transSec) * v1;
    } else {
      // Truncated transition: integrate over [0, span / transSec] via Simpson's rule
      const frac = span / transSec;
      const N = 32;
      const evalSvAt = (u: number) =>
        v0 + (v1 - v0) * evalAlphaEasingName(fnName, u, Number.isFinite(power) ? power : 2);
      let s = evalSvAt(0) + evalSvAt(frac);
      for (let k = 1; k < N; k++) {
        s += (k % 2 === 0 ? 2 : 4) * evalSvAt((frac * k) / N);
      }
      integral += (span / (3 * N)) * s;
    }
  }
  return integral;
}

function synthesizeArgSvStage(params: {
  stage: ArgSvStageInput;
  bpm: number;
  baseRingSpeed: number;
  precision: number;
  randomSeed: number;
  varId: string;
  stageLabel: string;
  /** Optional target radius at t=1 in `note_position` mode (overrides destroyRadius when referencing a downstream real note) */
  overrideEndR?: number;
}): SynthesizedArgSvStage | SynthesizedArgSvError {
  const { stage, bpm, baseRingSpeed, precision, randomSeed, varId, stageLabel, overrideEndR } = params;
  const isPosMode = stage.controlMode === 'note_position';
  const useSvFunc = stage.svSynthesisMode === 'sv_func';
  const sampleDiv = Math.max(1, Math.min(4096, Math.round(Number(stage.sampleDiv) || 64)));
  const maxFuncDiv = Math.max(4, Math.min(4096, Math.round(Number(stage.maxFuncDiv) || 64)));

  const durTrimmed = stage.durationExpr.trim().replace(/：/g, ':');
  if (!durTrimmed) {
    return {
      ok: false,
      error: `请输入${stageLabel}时长（如 1:1、2:3、4:1 或秒数）`,
    };
  }

  const gridDiv = useSvFunc ? maxFuncDiv : sampleDiv;
  const durRes = resolveQuickDuration(durTrimmed, bpm, gridDiv, 2048);
  if (!durRes.ok) {
    return { ok: false, error: `${stageLabel}：${durRes.error}` };
  }

  const nativeEasing =
    !isPosMode && useSvFunc && stage.mode === 'curve' && !stage.channel.useBezierEdit
      ? mapEasingToAlphaTransition(stage.channel.easingId, stage.channel.power)
      : null;

  let durRat: Rat;
  let inexact = false;
  if (nativeEasing) {
    const beatM = durTrimmed.match(/^([0-9]*\.?[0-9]+)\s*:\s*([0-9]*\.?[0-9]+)$/);
    if (beatM) {
      const a = Number(beatM[1]);
      const b = Number(beatM[2]);
      durRat = decimalToRat(b / a, 4096);
    } else {
      durRat = rat(durRes.svSlotCount, gridDiv);
      inexact = durRes.inexact;
    }
  } else {
    durRat = rat(durRes.svSlotCount, gridDiv);
    inexact = durRes.inexact;
  }

  if (durRat.n <= 0) {
    return { ok: false, error: `${stageLabel}时长必须大于 0` };
  }

  const durSec = (240 / bpm) * ratToNum(durRat);
  const beatLabel = `${durRat.d}:${durRat.n}`;

  const spawnR = Number.isFinite(stage.spawnRadius)
    ? Math.max(-4.8, Math.min(4.8, stage.spawnRadius))
    : DEFAULT_SPAWN_RADIUS;
  const destroyR = Number.isFinite(stage.destroyRadius)
    ? Math.max(-4.8, Math.min(4.8, stage.destroyRadius))
    : DEFAULT_DESTROY_RADIUS;
  const targetEndR =
    overrideEndR !== undefined && Number.isFinite(overrideEndR) ? overrideEndR : destroyR;
  const leftVal = stage.channel.leftValue;
  const rightVal = isPosMode ? targetEndR : stage.channel.rightValue;

  let evalValueRaw: (t: number) => { val: number; raw: number };
  if (stage.mode === 'formula') {
    const compiled = compileMathExpression(stage.formula, { allowedVars: ['t'] });
    if (!compiled.ok) {
      return {
        ok: false,
        error: `${stageLabel}公式语法错误：${compiled.error}`,
        formulaError: compiled.error,
      };
    }
    let endShift = 0;
    if (isPosMode && stage.alignFormulaEndToDestroy) {
      try {
        const fEnd = compiled.evaluate({ t: 1 }, randomSeed);
        if (Number.isFinite(fEnd)) endShift = targetEndR - fEnd;
      } catch {
        endShift = 0;
      }
    }
    evalValueRaw = (t: number) => {
      const y = compiled.evaluate({ t }, randomSeed) + endShift;
      if (!Number.isFinite(y)) {
        throw new Error(`在 t=${t.toFixed(3)} 处计算出无效数值`);
      }
      return { val: y, raw: y };
    };
  } else {
    const ch = stage.channel;
    const easing = EASING_MAP[ch.easingId] ?? EASINGS[0];
    evalValueRaw = (t: number) => {
      const raw = ch.useBezierEdit
        ? evaluatePiecewiseBezier(ch.bezierAnchors, t)
        : easing.fn(t, ch.power);
      const val = leftVal + (rightVal - leftVal) * raw;
      return { val, raw };
    };
  }

  const previewSteps = useSvFunc
    ? Math.min(128, Math.max(48, durRes.svSlotCount))
    : Math.min(256, durRes.svSlotCount);
  const samples: SamplePoint[] = [];
  try {
    for (let i = 0; i <= previewSteps; i++) {
      const t = previewSteps === 0 ? 1 : i / previewSteps;
      const { val, raw } = evalValueRaw(t);
      samples.push({
        index: i,
        t,
        valMap: { [varId]: val },
        rawMap: { [varId]: raw },
        rgbMap: {},
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '曲线计算失败';
    return {
      ok: false,
      error: `${stageLabel}曲线/公式计算失败：${msg}`,
      formulaError: msg,
    };
  }

  const vEff = toViewNoteSpeed(baseRingSpeed);
  const posDir = destroyR >= spawnR ? 1 : -1;

  let events: SynthesizedSvEventSpec[] = [];
  let endSvValue = 1;
  let summary = '';
  let isSingleConstSv = false;
  let singleConstSvStr: string | null = null;

  const segmentsToEvents = (segments: SvFuncSegment[]): SynthesizedSvEventSpec[] => {
    const out: SynthesizedSvEventSpec[] = [];
    for (const seg of segments) {
      if (seg.endTick <= seg.startTick) continue;
      const v0Str = formatCleanNum(seg.v0, precision);
      const v1Str = formatCleanNum(seg.v1, precision);
      const svExpr =
        seg.funcName === 'const' || v0Str === v1Str
          ? v0Str
          : `(${v0Str},${v1Str},${seg.durDen}:${seg.durNum},${seg.funcName})`;
      out.push({ offset: rat(seg.startTick, maxFuncDiv), svExpr });
    }
    return out;
  };

  if (nativeEasing) {
    const v0Str = formatCleanNum(leftVal, precision);
    const v1Str = formatCleanNum(rightVal, precision);
    const isConst = v0Str === v1Str;
    const powerPart =
      nativeEasing.power !== undefined
        ? `,${formatCleanNum(nativeEasing.power, 4)}`
        : '';
    const svExpr = isConst
      ? v0Str
      : `(${v0Str},${v1Str},${beatLabel},${nativeEasing.fnName}${powerPart})`;
    summary = isConst ? `定值 SV=${v0Str}` : `原生 SV 函数 (${nativeEasing.fnName})`;
    events = [{ offset: rat(0, 1), svExpr }];
    endSvValue = Number(v1Str);
    if (isConst) {
      isSingleConstSv = true;
      singleConstSvStr = v0Str;
    }
  } else if (!isPosMode && useSvFunc) {
    let fitted: ReturnType<typeof fitDirectSvToAlphaFunctions>;
    try {
      fitted = fitDirectSvToAlphaFunctions({
        evalSv: (t) => evalValueRaw(t).val,
        totalTicks: durRes.svSlotCount,
        maxFuncDiv,
        precision,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SV 函数拟合失败';
      return { ok: false, error: `${stageLabel}：${msg}`, formulaError: msg };
    }
    summary = `${fitted.segments.length}段SV函数 (≤{${maxFuncDiv}})`;
    const lastSeg = fitted.segments[fitted.segments.length - 1];
    endSvValue = lastSeg ? Number(formatCleanNum(lastSeg.v1, precision)) : 1;
    events = segmentsToEvents(fitted.segments);
    if (events.length === 1 && !events[0].svExpr.startsWith('(')) {
      isSingleConstSv = true;
      singleConstSvStr = events[0].svExpr;
    }
  } else if (!isPosMode && !useSvFunc) {
    const K = durRes.svSlotCount;
    const svStrs: string[] = new Array(K);
    let lastSvNum = 1;
    try {
      for (let k = 0; k < K; k++) {
        const t = K <= 1 ? 0 : k / (K - 1);
        const v = evalValueRaw(t).val;
        svStrs[k] = formatCleanNum(v, precision);
        lastSvNum = Number(svStrs[k]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SV 采样计算失败';
      return { ok: false, error: `${stageLabel}：${msg}`, formulaError: msg };
    }
    summary = `离散 SV 采样 (${K}槽·{${sampleDiv}})`;
    endSvValue = lastSvNum;
    let prevStr = '';
    for (let k = 0; k < K; k++) {
      if (k === 0 || svStrs[k] !== prevStr) {
        events.push({ offset: rat(k, sampleDiv), svExpr: svStrs[k] });
        prevStr = svStrs[k];
      }
    }
    if (events.length === 1) {
      isSingleConstSv = true;
      singleConstSvStr = events[0].svExpr;
    }
  } else if (isPosMode && useSvFunc) {
    let fitted: ReturnType<typeof fitCurveToAlphaSvFunctions>;
    try {
      fitted = fitCurveToAlphaSvFunctions({
        evalR: (t) => evalValueRaw(t).val,
        totalTicks: durRes.svSlotCount,
        maxFuncDiv,
        totalDurSec: durSec,
        dirVEff: posDir * vEff,
        precision,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '位置曲线 SV 函数拟合失败';
      return { ok: false, error: `${stageLabel}：${msg}`, formulaError: msg };
    }
    summary = `位置调控·${fitted.segments.length}段SV函数 (≤{${maxFuncDiv}})`;
    const lastSeg = fitted.segments[fitted.segments.length - 1];
    endSvValue = lastSeg ? Number(formatCleanNum(lastSeg.v1, precision)) : 1;
    events = segmentsToEvents(fitted.segments);
    if (events.length === 1 && !events[0].svExpr.startsWith('(')) {
      isSingleConstSv = true;
      singleConstSvStr = events[0].svExpr;
    }
  } else {
    const K = durRes.svSlotCount;
    const dt = durSec / K;
    const targetR: number[] = new Array(K + 1);
    try {
      for (let k = 0; k < K; k++) {
        targetR[k] = evalValueRaw(k / K).val;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '位置曲线采样失败';
      return { ok: false, error: `${stageLabel}：${msg}`, formulaError: msg };
    }
    targetR[K] = targetEndR;

    const svStrs: string[] = new Array(K);
    const denom = posDir * vEff * dt;
    let nextActualR = targetEndR;
    for (let k = K - 1; k >= 0; k--) {
      const neededDelta = nextActualR - targetR[k];
      const rawSv = Math.abs(denom) > 1e-9 ? neededDelta / denom : 1;
      const svStr = formatCleanNum(rawSv, precision);
      const qSv = Number(svStr);
      svStrs[k] = svStr;
      nextActualR -= denom * (Number.isFinite(qSv) ? qSv : rawSv);
    }
    endSvValue = Number(svStrs[K - 1]);
    summary = `位置调控·离散采样 (${K}槽·{${sampleDiv}})`;
    let prevStr = '';
    for (let k = 0; k < K; k++) {
      if (k === 0 || svStrs[k] !== prevStr) {
        events.push({ offset: rat(k, sampleDiv), svExpr: svStrs[k] });
        prevStr = svStrs[k];
      }
    }
    if (events.length === 1) {
      isSingleConstSv = true;
      singleConstSvStr = events[0].svExpr;
    }
  }

  const posBoundsPrefix = isPosMode
    ? `${
        Math.abs(spawnR - DEFAULT_SPAWN_RADIUS) > 1e-4
          ? `<SPAWN*${formatCleanNum(spawnR, 4)}>`
          : ''
      }${
        Math.abs(destroyR - DEFAULT_DESTROY_RADIUS) > 1e-4
          ? `<DESTROY*${formatCleanNum(destroyR, 4)}>`
          : ''
      }`
    : '';

  return {
    ok: true,
    durRat,
    durSec,
    beatLabel,
    inexact,
    gridDiv,
    samples,
    events,
    endSvValue: Number.isFinite(endSvValue) ? endSvValue : 1,
    isSingleConstSv,
    singleConstSvStr,
    summary,
    posBoundsPrefix,
  };
}

/** Parse exact rational whole-note duration and trailing `{div}` of a single-line chart prefix (for `before_stream`). */
export function parseBeforeStreamPrefix(
  rawText: string,
  bpm: number,
  fallbackDiv: number
): { durRat: Rat; endDiv: number | null; endsWithComma: boolean; text: string } {
  const text = rawText.trim();
  if (!text) return { durRat: rat(0, 1), endDiv: null, endsWithComma: true, text: '' };
  let curDiv = Math.max(1, Math.round(fallbackDiv) || 16);
  let lastExplicitDiv: number | null = null;
  let fixedSec: number | null = null;
  let totalDur = rat(0, 1);
  let lastCommaIdx = -1;

  let i = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i];
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
    }
    if (ch === '{') {
      const close = text.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = text.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) fixedSec = sec;
        } else {
          const v = Number(inner);
          if (Number.isFinite(v) && v > 0) {
            curDiv = Math.max(1, Math.round(v));
            lastExplicitDiv = curDiv;
            fixedSec = null;
          }
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === ',') {
      lastCommaIdx = i;
      const step =
        fixedSec !== null ? decimalToRat((fixedSec * bpm) / 240, 4096) : rat(1, curDiv);
      totalDur = ratAdd(totalDur, step);
    }
    i++;
  }

  const endsWithComma = lastCommaIdx === len - 1;
  return { durRat: totalDur, endDiv: lastExplicitDiv, endsWithComma, text };
}

export function generateArgConvertResult(
  cfg: ArgConvertConfig,
  baseRingSpeed = 7.5
): GenerationResult {
  const precision = Math.max(0, Math.min(6, Math.round(Number(cfg.precision) || 3)));
  const formulaErrors: Record<string, string> = {};

  const makeError = (msg: string, sampleCount = 0): GenerationResult => ({
    ok: false,
    allValid: false,
    errorMessage: msg,
    formulaErrors,
    outputText: '',
    renderedChunks: [],
    samples: [],
    sampleCount,
    precision,
    charCount: 0,
    validations: [],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: cfg.sourceChart.trim() ? analyzeAlphaOutput(cfg.sourceChart) : null,
    alphaOutputReport: null,
    hoistedBpm: null,
    hoistedDiv: null,
  });

  if (!cfg.sourceChart.trim()) {
    return makeError('请输入待处理的谱面段落');
  }

  const sourceReport = analyzeAlphaOutput(cfg.sourceChart);
  const { preExistingOverlays, mainText } = splitPreExistingOverlays(cfg.sourceChart);
  const parsed = parseMainStreamWithSpans(mainText, cfg.fallbackBpm, cfg.fallbackDiv);

  if (parsed.slots.length === 0) {
    return makeError('未在主音符流中解析到任何有效槽位（请确认音符后带有英文逗号 ,）');
  }

  const bpm = Math.max(1, parsed.initialBpm);
  const groupSlotCount = Math.max(1, Math.round(Number(cfg.groupSlotCount) || 1));
  const isPosMode = cfg.controlMode === 'note_position';
  const hasPreAdvance = !isZeroDurationExpr(cfg.preAdvance.durationExpr);

  // 0. Validate optional Pre-Op ("预行进前操作")
  let preOpStartTags = '';
  let preOpBeforePrefix: { durRat: Rat; endDiv: number | null; endsWithComma: boolean; text: string } = {
    durRat: rat(0, 1),
    endDiv: null,
    endsWithComma: true,
    text: '',
  };
  if (cfg.preOpEnabled) {
    const rawPreOp = cfg.preOpMode === 'stream_start' ? cfg.preOpStartText : cfg.preOpBeforeText;
    const preOpCheck = validateArgPreOpText(cfg.preOpMode, rawPreOp);
    if (!preOpCheck.ok) {
      return makeError(`预行进前操作错误：${preOpCheck.error}`);
    }
    if (cfg.preOpMode === 'stream_start') {
      preOpStartTags = rawPreOp.trim().replace(/\s+/g, '');
    } else {
      preOpBeforePrefix = parseBeforeStreamPrefix(
        rawPreOp,
        bpm,
        parsed.slots[0]?.div ?? cfg.fallbackDiv
      );
    }
  }

  // 1. Synthesize Main Arg SV stage
  const mainStage = synthesizeArgSvStage({
    stage: {
      durationExpr: cfg.leadDurationExpr,
      controlMode: cfg.controlMode,
      svSynthesisMode: cfg.svSynthesisMode,
      sampleDiv: cfg.sampleDiv,
      maxFuncDiv: cfg.maxFuncDiv,
      spawnRadius: cfg.spawnRadius,
      destroyRadius: cfg.destroyRadius,
      mode: cfg.mode,
      channel: cfg.channel,
      formula: cfg.formula,
      alignFormulaEndToDestroy: cfg.alignFormulaEndToDestroy,
    },
    bpm,
    baseRingSpeed,
    precision,
    randomSeed: cfg.randomSeed,
    varId: ARG_VAR_ID,
    stageLabel: '变速',
  });
  if (!mainStage.ok) {
    if (mainStage.formulaError) formulaErrors[ARG_VAR_ID] = mainStage.formulaError;
    return makeError(mainStage.error);
  }

  // 2. Partition notes in EVERY source stream (main + any pre-existing `@` / `@*...*@` overlays)
  //    BEFORE Pre-Advance synthesis so Pre-Advance `note_position` can reference any migrated note,
  //    and each source stream maintains its OWN independent SV timeline and static/live effects.
  interface ArgSourceStreamCtx {
    isMain: boolean;
    rawOverlayText: string;
    parsed: MainStreamParseResult;
    slotPartitions: NotePartitionResult[];
    sourceSvTimeline: SourceSvTimeline;
    unmigratedCount: number;
    hasNonNoteEffects: boolean;
  }

  const sourceStreams: ArgSourceStreamCtx[] = [];
  const mainPartitions: NotePartitionResult[] = parsed.slots.map((sl) =>
    partitionSlotNotesByTargets(sl.noteParts, cfg.targets)
  );
  sourceStreams.push({
    isMain: true,
    rawOverlayText: '',
    parsed,
    slotPartitions: mainPartitions,
    sourceSvTimeline: extractSourceSvTimelineFromMainSlots(parsed.slots),
    unmigratedCount: mainPartitions.reduce((acc, p) => acc + p.remaining.length, 0),
    hasNonNoteEffects: parsed.slots.some((sl) => sl.effectTags.some((t) => !t.isNoteCategory)),
  });

  const fallbackDivForOverlays = parsed.slots[0]?.div ?? cfg.fallbackDiv;
  const passthroughEmptyOverlays: string[] = [];
  for (const ov of preExistingOverlays) {
    if (!ov.trim()) continue;
    const ovParsed = parseMainStreamWithSpans(ov, bpm, fallbackDivForOverlays);
    if (ovParsed.slots.length === 0) {
      passthroughEmptyOverlays.push(ov);
      continue;
    }
    const ovParts = ovParsed.slots.map((sl) =>
      partitionSlotNotesByTargets(sl.noteParts, cfg.targets)
    );
    sourceStreams.push({
      isMain: false,
      rawOverlayText: ov,
      parsed: ovParsed,
      slotPartitions: ovParts,
      sourceSvTimeline: extractSourceSvTimelineFromMainSlots(ovParsed.slots),
      unmigratedCount: ovParts.reduce((acc, p) => acc + p.remaining.length, 0),
      hasNonNoteEffects: ovParsed.slots.some((sl) => sl.effectTags.some((t) => !t.isNoteCategory)),
    });
  }

  const totalMigratedNotes = sourceStreams.reduce(
    (sum, st) => sum + st.slotPartitions.reduce((acc, p) => acc + p.migrated.length, 0),
    0
  );
  const totalUnmigratedNotes = sourceStreams[0].unmigratedCount;
  const anySourceHasSv = sourceStreams.some((st) => st.sourceSvTimeline.hasAnySv);

  // Collect metadata for every individual migrated note (used by Pre-Advance reference note index 1..N)
  const migratedNoteRefs: Array<{
    waitSec: number;
    extraAfterMainSec: number;
    extraPostMainSv: number;
  }> = [];
  for (const st of sourceStreams) {
    const slotStartSec: number[] = new Array(st.parsed.slots.length);
    let accSlotSec = 0;
    for (let s = 0; s < st.parsed.slots.length; s++) {
      slotStartSec[s] = accSlotSec;
      accSlotSec +=
        (240 / Math.max(1, st.parsed.slots[s].bpm)) * ratToNum(st.parsed.slots[s].dur);
    }
    const totalGroupsPreview = Math.ceil(st.parsed.slots.length / groupSlotCount);
    for (let g = 0; g < totalGroupsPreview; g++) {
      const startIdx = g * groupSlotCount;
      const endIdx = Math.min(st.parsed.slots.length, startIdx + groupSlotCount);
      let lastMig = -1;
      for (let s = startIdx; s < endIdx; s++) {
        if (st.slotPartitions[s].migrated.length > 0) lastMig = s;
      }
      if (lastMig === -1) continue;
      const hasMulti = lastMig > startIdx;
      const extraPostMainSv =
        isPosMode && hasMulti && Math.abs(mainStage.endSvValue - 1) > 1e-4
          ? 1
          : mainStage.endSvValue;
      for (let s = startIdx; s <= lastMig; s++) {
        const cnt = st.slotPartitions[s].migrated.length;
        for (let k = 0; k < cnt; k++) {
          migratedNoteRefs.push({
            waitSec: slotStartSec[startIdx],
            extraAfterMainSec: Math.max(0, slotStartSec[s] - slotStartSec[startIdx]),
            extraPostMainSv,
          });
        }
      }
    }
  }

  // 3. Synthesize Pre-Advance ("预行进") SV stage when duration > 0
  let preStage: SynthesizedArgSvStage | null = null;
  let preTargetEndR: number | undefined;
  if (hasPreAdvance) {
    const preSpawnR = Number.isFinite(cfg.preAdvance.spawnRadius)
      ? Math.max(-4.8, Math.min(4.8, cfg.preAdvance.spawnRadius))
      : DEFAULT_SPAWN_RADIUS;
    const preDestroyR = Number.isFinite(cfg.preAdvance.destroyRadius)
      ? Math.max(-4.8, Math.min(4.8, cfg.preAdvance.destroyRadius))
      : DEFAULT_DESTROY_RADIUS;
    const mainSpawnR = Number.isFinite(cfg.spawnRadius)
      ? Math.max(-4.8, Math.min(4.8, cfg.spawnRadius))
      : DEFAULT_SPAWN_RADIUS;
    const mainDestroyR = Number.isFinite(cfg.destroyRadius)
      ? Math.max(-4.8, Math.min(4.8, cfg.destroyRadius))
      : DEFAULT_DESTROY_RADIUS;

    // Share the single top-level SV output mode (`svSynthesisMode` / `sampleDiv` / `maxFuncDiv`) across Pre-Advance, Main, and Post-Hit!
    const unifiedPreStageCfg: ArgPreAdvanceConfig = {
      ...cfg.preAdvance,
      svSynthesisMode: cfg.svSynthesisMode,
      sampleDiv: cfg.sampleDiv,
      maxFuncDiv: cfg.maxFuncDiv,
    };

    if (unifiedPreStageCfg.controlMode === 'note_position') {
      const rawRefIdx = Number.isFinite(unifiedPreStageCfg.refNoteIndex)
        ? Math.round(unifiedPreStageCfg.refNoteIndex)
        : 1;
      const effRefIdx =
        migratedNoteRefs.length === 0
          ? 0
          : Math.max(0, Math.min(migratedNoteRefs.length, rawRefIdx));

      if (effRefIdx === 0) {
        preTargetEndR = preDestroyR;
        const res = synthesizeArgSvStage({
          stage: unifiedPreStageCfg,
          bpm,
          baseRingSpeed,
          precision,
          randomSeed: cfg.randomSeed,
          varId: ARG_PRE_VAR_ID,
          stageLabel: '预行进',
          overrideEndR: preTargetEndR,
        });
        if (!res.ok) {
          if (res.formulaError) formulaErrors[ARG_PRE_VAR_ID] = res.formulaError;
          return makeError(res.error);
        }
        preStage = res;
      } else {
        const refNote = migratedNoteRefs[effRefIdx - 1];
        const mainIntegralSec = computeSvStageIntegralSec(
          mainStage.events,
          mainStage.durRat,
          bpm
        );
        const effDestroyR = isPosMode ? mainDestroyR : preDestroyR;
        const effPosDir = isPosMode
          ? mainDestroyR >= mainSpawnR
            ? 1
            : -1
          : preDestroyR >= preSpawnR
          ? 1
          : -1;
        const vEff = toViewNoteSpeed(baseRingSpeed);
        const fixedPostSec = mainIntegralSec + refNote.extraAfterMainSec * refNote.extraPostMainSv;

        if (!cfg.syncPostPreSvWithPreEnd || refNote.waitSec <= 1e-9) {
          const postSv = cfg.syncPostPreSvWithPreEnd
            ? 0
            : Number.isFinite(cfg.postPreSvValue)
            ? cfg.postPreSvValue
            : 1;
          preTargetEndR =
            effDestroyR - effPosDir * vEff * (refNote.waitSec * postSv + fixedPostSec);
          const res = synthesizeArgSvStage({
            stage: unifiedPreStageCfg,
            bpm,
            baseRingSpeed,
            precision,
            randomSeed: cfg.randomSeed,
            varId: ARG_PRE_VAR_ID,
            stageLabel: '预行进',
            overrideEndR: preTargetEndR,
          });
          if (!res.ok) {
            if (res.formulaError) formulaErrors[ARG_PRE_VAR_ID] = res.formulaError;
            return makeError(res.error);
          }
          preStage = res;
        } else {
          // Fixed-point solve because waiting SV after pre-advance equals preStage.endSvValue
          let postSvEst = 1;
          let solved: SynthesizedArgSvStage | null = null;
          for (let iter = 0; iter < 6; iter++) {
            preTargetEndR =
              effDestroyR - effPosDir * vEff * (refNote.waitSec * postSvEst + fixedPostSec);
            const res = synthesizeArgSvStage({
              stage: unifiedPreStageCfg,
              bpm,
              baseRingSpeed,
              precision,
              randomSeed: cfg.randomSeed,
              varId: ARG_PRE_VAR_ID,
              stageLabel: '预行进',
              overrideEndR: preTargetEndR,
            });
            if (!res.ok) {
              if (res.formulaError) formulaErrors[ARG_PRE_VAR_ID] = res.formulaError;
              return makeError(res.error);
            }
            solved = res;
            const nextSv = res.endSvValue;
            if (!Number.isFinite(nextSv) || Math.abs(nextSv - postSvEst) < 1e-3) {
              break;
            }
            postSvEst = iter === 0 ? nextSv : 0.5 * postSvEst + 0.5 * nextSv;
          }
          preStage = solved;
        }
      }
    } else {
      const res = synthesizeArgSvStage({
        stage: unifiedPreStageCfg,
        bpm,
        baseRingSpeed,
        precision,
        randomSeed: cfg.randomSeed,
        varId: ARG_PRE_VAR_ID,
        stageLabel: '预行进',
      });
      if (!res.ok) {
        if (res.formulaError) formulaErrors[ARG_PRE_VAR_ID] = res.formulaError;
        return makeError(res.error);
      }
      preStage = res;
    }
  }

  // 2c. Prepare optional Post-Hit SV ("击打后 SV", direct SV curve/formula only)
  let postHitEval: ((t: number) => { val: number; raw: number }) | null = null;
  let argPostHitSamples: SamplePoint[] | undefined;
  if (cfg.postHitEnabled) {
    if (cfg.postHitMode === 'formula') {
      const compiled = compileMathExpression(cfg.postHitFormula, { allowedVars: ['t'] });
      if (!compiled.ok) {
        formulaErrors[ARG_POST_VAR_ID] = compiled.error;
        return makeError(`击打后 SV 公式语法错误：${compiled.error}`);
      }
      postHitEval = (t: number) => {
        const y = compiled.evaluate({ t }, cfg.randomSeed);
        if (!Number.isFinite(y)) throw new Error(`击打后 SV 公式在 t=${t.toFixed(3)} 处无效`);
        return { val: y, raw: y };
      };
    } else {
      const postCh = cfg.postHitChannel;
      const postEasing = EASING_MAP[postCh.easingId] ?? EASINGS[0];
      postHitEval = (t: number) => {
        const raw = postCh.useBezierEdit
          ? evaluatePiecewiseBezier(postCh.bezierAnchors, t)
          : postEasing.fn(t, postCh.power);
        return { val: postCh.leftValue + (postCh.rightValue - postCh.leftValue) * raw, raw };
      };
    }
    try {
      const postSamples: SamplePoint[] = [];
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const { val, raw } = postHitEval(t);
        postSamples.push({
          index: i,
          t,
          rawMap: { [ARG_POST_VAR_ID]: raw },
          valMap: { [ARG_POST_VAR_ID]: val },
          rgbMap: {},
        });
      }
      argPostHitSamples = postSamples;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '击打后 SV 曲线计算失败';
      formulaErrors[ARG_POST_VAR_ID] = msg;
      return makeError(msg);
    }
  }

  const synthesizePostHitEventsForSpan = (spanRat: Rat): SynthesizedSvEventSpec[] => {
    if (!postHitEval || spanRat.n <= 0) return [];
    const useSvFunc = cfg.svSynthesisMode === 'sv_func';
    const postCh = cfg.postHitMode === 'curve' ? cfg.postHitChannel : null;
    const postEasing = postCh ? (EASING_MAP[postCh.easingId] ?? EASINGS[0]) : null;

    if (useSvFunc) {
      if (postCh && postEasing && !postCh.useBezierEdit) {
        const v0Str = formatCleanNum(postCh.leftValue, precision);
        const v1Str = formatCleanNum(postCh.rightValue, precision);
        if (v0Str === v1Str) {
          return [{ offset: rat(0, 1), svExpr: v0Str }];
        }
        const alphaFunc = mapEasingToAlphaTransition(postEasing.id, postCh.power);
        if (alphaFunc) {
          const pSuffix =
            alphaFunc.power !== undefined ? `,${formatCleanNum(alphaFunc.power, 4)}` : '';
          return [
            {
              offset: rat(0, 1),
              svExpr: `(${v0Str},${v1Str},${spanRat.d}:${spanRat.n},${alphaFunc.fnName}${pSuffix})`,
            },
          ];
        }
      }
      const maxFuncDiv = Math.max(4, Math.min(4096, Math.round(Number(cfg.maxFuncDiv) || 64)));
      const exactAlign = maxFuncDiv % spanRat.d === 0;
      const totalTicks = exactAlign
        ? Math.max(1, Math.round((spanRat.n * maxFuncDiv) / spanRat.d))
        : Math.max(1, Math.round(ratToNum(spanRat) * maxFuncDiv));
      const fitted = fitDirectSvToAlphaFunctions({
        evalSv: (u: number) => postHitEval!(u).val,
        totalTicks,
        maxFuncDiv,
        precision,
      });
      const out: SynthesizedSvEventSpec[] = [];
      for (const seg of fitted.segments) {
        const offset = rat(seg.startTick, maxFuncDiv);
        if (ratCmp(offset, spanRat) >= 0) break;
        const v0Str = formatCleanNum(seg.v0, precision);
        const v1Str = formatCleanNum(seg.v1, precision);
        const svExpr =
          seg.funcName === 'const' || v0Str === v1Str
            ? v0Str
            : `(${v0Str},${v1Str},${seg.durDen}:${seg.durNum},${seg.funcName})`;
        out.push({ offset, svExpr });
      }
      return out;
    }

    // Discrete sampled mode over spanRat using shared cfg.sampleDiv
    const sampleDiv = Math.max(1, Math.min(4096, Math.round(Number(cfg.sampleDiv) || 64)));
    const exactAlign = sampleDiv % spanRat.d === 0;
    const steps = exactAlign
      ? Math.max(1, Math.round((spanRat.n * sampleDiv) / spanRat.d))
      : Math.max(1, Math.ceil(ratToNum(spanRat) * sampleDiv - 1e-9));
    const out: SynthesizedSvEventSpec[] = [];
    let prevStr = '';
    for (let k = 0; k < steps; k++) {
      const offset = rat(k, sampleDiv);
      if (ratCmp(offset, spanRat) >= 0) break;
      const u = steps <= 1 ? 0 : Math.min(1, k / (steps - 1));
      const svStr = formatCleanNum(postHitEval(u).val, precision);
      if (k === 0 || svStr !== prevStr) {
        out.push({ offset, svExpr: svStr });
        prevStr = svStr;
      }
    }
    return out;
  };

  const leadRat = mainStage.durRat;
  const preRat = preStage ? preStage.durRat : rat(0, 1);
  const preOpRat = preOpBeforePrefix.durRat;
  // Relative shift INSIDE the post-preOp body is `preRat + leadRat`;
  // Absolute output shift (for separator & live `*V` sync) is `preOpRat + preRat + leadRat`.
  const bodyShiftRat = ratAdd(preRat, leadRat);
  const totalShiftRat = ratAdd(preOpRat, bodyShiftRat);
  const effectivePostPreSv = preStage
    ? cfg.syncPostPreSvWithPreEnd
      ? preStage.endSvValue
      : Number.isFinite(cfg.postPreSvValue)
      ? cfg.postPreSvValue
      : 1
    : 1;
  const postPreSvStr = formatCleanNum(effectivePostPreSv, precision);

  // 4 & 5. Build independent note streams per source stream (main + overlays),
  //        applying per-stream static/live effects and multiplicative source SV superposition.
  const streamMaxChars =
    cfg.wrapMode === 'chars' && cfg.wrapMaxCharsPerLine > 0 ? cfg.wrapMaxCharsPerLine : 0;
  const generatedStreams: string[] = [];
  let activeGroupCount = 0;

  // Prefer main stage SPAWN/DESTROY if main is in note_position mode, else pre-stage bounds
  const effectivePosBoundsPrefix =
    mainStage.posBoundsPrefix || (preStage ? preStage.posBoundsPrefix : '');

  interface LiveNoteFxEvent {
    bodyPos: Rat; // timestamp relative to end of `preOpBeforePrefix`: `preRat + leadRat + sl.pos`
    raw: string;
    key: string;
    transDur: Rat | null;
  }

  interface StreamBucket {
    pos: Rat;
    tags: string[];
    notes: string[];
  }

  const useSvFuncForSuperposition = cfg.svSynthesisMode === 'sv_func';

  for (const srcStream of sourceStreams) {
    const stParsed = srcStream.parsed;
    const stPartitions = srcStream.slotPartitions;
    const stSvTimeline = srcStream.sourceSvTimeline;

    const inheritedStaticBeforeSlot: Array<Map<string, string>> = [];
    const runningStaticFx = new Map<string, string>();
    const allLiveEvents: LiveNoteFxEvent[] = [];

    for (let i = 0; i < stParsed.slots.length; i++) {
      const sl = stParsed.slots[i];
      inheritedStaticBeforeSlot.push(new Map(runningStaticFx));
      for (const tg of sl.effectTags) {
        if (!tg.isNoteCategory || tg.cmdName === 'SV') continue;
        if (LIVE_V_NOTE_CMDS.has(tg.cmdName)) {
          allLiveEvents.push({
            bodyPos: ratAdd(bodyShiftRat, sl.pos),
            raw: tg.raw,
            key: extractTagKeyForState(tg.raw),
            transDur: extractLiveTransitionDurRat(tg.raw, sl.bpm),
          });
        } else {
          runningStaticFx.set(extractTagKeyForState(tg.raw), tg.raw);
        }
      }
    }

    const totalGroups = Math.ceil(stParsed.slots.length / groupSlotCount);
    for (let g = 0; g < totalGroups; g++) {
      const startIdx = g * groupSlotCount;
      const endIdx = Math.min(stParsed.slots.length, startIdx + groupSlotCount);

      let lastMigratedIdx = -1;
      let groupHasSlide = false;
      let groupHasNonSlide = false;
      let groupHasDurationNote = false;
      let streamEndPos = rat(0, 1);
      const groupNotes: Array<{ rawTok: string; slotHasMultipleNotes: boolean }> = [];

      for (let s = startIdx; s < endIdx; s++) {
        const part = stPartitions[s];
        if (part.migrated.length > 0) {
          lastMigratedIdx = s;
          if (part.hasSlideMigrated) groupHasSlide = true;
          if (part.hasNonSlideMigrated) groupHasNonSlide = true;
          const sl = stParsed.slots[s];
          const baseNotePos = ratAdd(bodyShiftRat, sl.pos);
          const slotMulti = sl.noteParts.length > 1;
          for (const tok of part.migrated) {
            groupNotes.push({ rawTok: tok, slotHasMultipleNotes: slotMulti });
            const info = classifySingleNoteToken(tok);
            if (info.isHold || info.isTouchHold || info.isSlideBody) groupHasDurationNote = true;
            const endP = ratAdd(baseNotePos, estimateNoteEndOffsetRat(tok, sl.bpm));
            if (ratCmp(endP, streamEndPos) > 0) streamEndPos = endP;
          }
        }
      }
      if (lastMigratedIdx === -1) continue; // Skip all-empty / all-unmatched group
      activeGroupCount++;

      const groupStartPos = stParsed.slots[startIdx].pos;
      const argSvStartPos = ratAdd(preRat, groupStartPos);
      const streamOriginPos = preStage ? rat(0, 1) : groupStartPos;

      const emitSvTagForGroup = (valExpr: string): string => {
        if (cfg.targets.length === 0) {
          return groupHasSlide && !groupHasNonSlide
            ? `<SV*slide=${valExpr}>`
            : `<SV*${valExpr}>`;
        }
        if (cfg.targets.includes('slide') && groupHasSlide) {
          if (cfg.targets.length === 1 || !groupHasNonSlide) {
            return `<SV*slide=${valExpr}>`;
          }
          return `<SV*${cfg.targets.map((t) => `${t}=${valExpr}`).join(',')}>`;
        }
        return `<SV*${valExpr}>`;
      };

      const buckets = new Map<string, StreamBucket>();
      const getBucket = (p: Rat): StreamBucket => {
        const k = ratKey(p);
        let b = buckets.get(k);
        if (!b) {
          b = { pos: p, tags: [], notes: [] };
          buckets.set(k, b);
        }
        return b;
      };

      // 5a. Position bounds + inherited static non-SV note effects at stream origin
      const originBucket = getBucket(streamOriginPos);
      if (effectivePosBoundsPrefix) originBucket.tags.push(effectivePosBoundsPrefix);
      for (const staticTag of inheritedStaticBeforeSlot[startIdx].values()) {
        originBucket.tags.push(staticTag);
      }

      // 5b & 5c. Collect preset SV events (Pre-Advance + Post-Pre + Main Arg + post-hit restore)
      const presetSvEvents: Array<{ pos: Rat; svExpr: string }> = [];
      if (preStage) {
        for (const preEv of preStage.events) {
          presetSvEvents.push({ pos: preEv.offset, svExpr: preEv.svExpr });
        }
        if (!cfg.syncPostPreSvWithPreEnd && groupStartPos.n > 0) {
          presetSvEvents.push({ pos: preRat, svExpr: postPreSvStr });
        }
      }
      for (const svEv of mainStage.events) {
        presetSvEvents.push({ pos: ratAdd(argSvStartPos, svEv.offset), svExpr: svEv.svExpr });
      }

      const hasMultipleSlotsInGroup = lastMigratedIdx > startIdx;
      const groupFirstHitPos = ratAdd(bodyShiftRat, stParsed.slots[startIdx].pos);
      const postHitSpanRat = ratSub(streamEndPos, groupFirstHitPos);
      const appliedPostHitSv = cfg.postHitEnabled && postHitSpanRat.n > 0;

      if (appliedPostHitSv) {
        const postEvents = synthesizePostHitEventsForSpan(postHitSpanRat);
        for (const pEv of postEvents) {
          presetSvEvents.push({
            pos: ratAdd(groupFirstHitPos, pEv.offset),
            svExpr: pEv.svExpr,
          });
        }
      } else {
        const needPosPostRestore =
          isPosMode &&
          hasMultipleSlotsInGroup &&
          Math.abs(mainStage.endSvValue - 1) > 1e-4;
        if (needPosPostRestore) {
          presetSvEvents.push({
            pos: groupFirstHitPos,
            svExpr: '1',
          });
        }
      }

      emitComposedStreamSvTags({
        presetEvents: presetSvEvents,
        sourceTimeline: stSvTimeline,
        groupNotes,
        groupHasSlide,
        emitSvTagForGroup,
        bodyShiftRat,
        streamOriginPos,
        streamEndPos,
        includeEndBoundary: hasMultipleSlotsInGroup || groupHasDurationNote,
        bpm,
        precision,
        useSvFunc: useSvFuncForSuperposition,
        maxFuncDiv: cfg.maxFuncDiv,
        sampleDiv: cfg.sampleDiv,
        combineMode: cfg.sourceSvCombineMode === 'add' ? 'add' : 'multiply',
        pushTagAt: (p, tag) => {
          getBucket(p).tags.push(tag);
        },
      });

      // 5d. Synchronize ALL live `*V` events (`ALPHAV`, `COLORV`, `SIZEV`, `ANGLEV`) at exact `bodyPos`
      const preLeadLiveScalar = new Map<string, string>();
      const preLeadLiveTransitionKeys = new Set<string>();
      for (const lv of allLiveEvents) {
        if (ratCmp(lv.bodyPos, streamEndPos) > 0) continue;
        if (ratCmp(lv.bodyPos, streamOriginPos) <= 0) {
          if (lv.transDur && ratCmp(ratAdd(lv.bodyPos, lv.transDur), streamOriginPos) > 0) {
            getBucket(lv.bodyPos).tags.push(lv.raw);
            preLeadLiveTransitionKeys.add(lv.key);
            preLeadLiveScalar.delete(lv.key);
          } else {
            preLeadLiveScalar.set(lv.key, lv.raw);
            preLeadLiveTransitionKeys.delete(lv.key);
          }
        } else {
          getBucket(lv.bodyPos).tags.push(lv.raw);
        }
      }
      for (const [k, rawTag] of preLeadLiveScalar.entries()) {
        if (!preLeadLiveTransitionKeys.has(k)) {
          originBucket.tags.push(rawTag);
        }
      }

      // 5e. Group's own slots (static non-SV effects + migrated notes) at exact `bodyShiftRat + sl.pos`
      for (let s = startIdx; s <= lastMigratedIdx; s++) {
        const sl = stParsed.slots[s];
        const part = stPartitions[s];
        const staticTagsHere = sl.effectTags
          .filter((t) => t.isNoteCategory && t.cmdName !== 'SV' && !LIVE_V_NOTE_CMDS.has(t.cmdName))
          .map((t) => t.raw);
        if (part.migrated.length === 0 && staticTagsHere.length === 0) {
          continue;
        }
        const b = getBucket(ratAdd(bodyShiftRat, sl.pos));
        for (const st of staticTagsHere) b.tags.push(st);
        for (const nt of part.migrated) b.notes.push(nt);
      }

      // 5f. Serialize sorted timeline buckets using shortest exact rest encoding between events
      const sortedBuckets = Array.from(buckets.values()).sort((a, b) => ratCmp(a.pos, b.pos));
      let streamItems: string[] = [];
      let curDiv: number | null = preOpBeforePrefix.text ? preOpBeforePrefix.endDiv : null;

      if (sortedBuckets.length > 0 && sortedBuckets[0].pos.n > 0) {
        const initRest = encodeShortestRest(sortedBuckets[0].pos, curDiv);
        streamItems.push(...initRest.items);
        curDiv = initRest.endDiv;
      }

      for (let bi = 0; bi < sortedBuckets.length; bi++) {
        const bk = sortedBuckets[bi];
        const payload = `${bk.tags.join('')}${bk.notes.join('/')}`;
        if (bi < sortedBuckets.length - 1) {
          const gap = ratSub(sortedBuckets[bi + 1].pos, bk.pos);
          const rest = encodeShortestRest(gap, curDiv);
          streamItems.push(...insertTagIntoFirstSlotOfRest(rest.items, payload));
          curDiv = rest.endDiv;
        } else {
          streamItems.push(`${payload},`);
        }
      }

      // Apply "预行进前操作" onto non-main split stream
      if (preOpStartTags && streamItems.length > 0) {
        streamItems = insertTagIntoFirstSlotOfRest(streamItems, preOpStartTags);
      } else if (preOpBeforePrefix.text) {
        if (preOpBeforePrefix.endsWithComma || streamItems.length === 0) {
          streamItems = [preOpBeforePrefix.text, ...streamItems];
        } else {
          streamItems = [`${preOpBeforePrefix.text}${streamItems[0]}`, ...streamItems.slice(1)];
        }
      }

      const wrappedBody = wrapStreamItems(
        streamItems,
        cfg.wrapMode,
        cfg.wrapItemsPerLine,
        cfg.wrapMaxCharsPerLine,
        cfg.wrapPreserveItems
      );
      generatedStreams.push(formatNoteStreamBlock(wrappedBody, streamMaxChars));
    }
  }

  // 6. Build separator line (exact total lead duration `preOpRat + P + L` + unbroken inline comment)
  const sepRest = encodeShortestRest(totalShiftRat, null);
  const separatorLine = `${sepRest.text} || 请将上方音符流提前放置至原谱对应位置，下方为处理后的原主音符流（已迁移符合条件的音符）`;

  // 7. Surgically reconstruct preserved original main stream (and any preserved unmigrated overlays)
  const reconstructStreamRemainder = (
    stParsed: MainStreamParseResult,
    stPartitions: NotePartitionResult[],
    stripNoteFx: boolean,
    stripAllBpm: boolean
  ): string => {
    const preservedSlots: string[] = [];
    for (let sIdx = 0; sIdx < stParsed.slots.length; sIdx++) {
      const sl = stParsed.slots[sIdx];
      const part = stPartitions[sIdx];
      const edits: Array<{ start: number; end: number; replacement: string }> = [];

      if (stripAllBpm) {
        for (const bsp of sl.bpmSpans) {
          edits.push({ start: bsp.start, end: bsp.end, replacement: '' });
        }
      } else if (sIdx === stParsed.hoistedBpmSlotIndex && stParsed.hoistedBpmSpanIndex >= 0) {
        const bsp = sl.bpmSpans[stParsed.hoistedBpmSpanIndex];
        if (bsp) {
          edits.push({ start: bsp.start, end: bsp.end, replacement: '' });
        }
      }

      if (sl.noteSpans.length > 0) {
        const remStr = part.remaining.join('/');
        edits.push({
          start: sl.noteSpans[0].start,
          end: sl.noteSpans[0].end,
          replacement: remStr,
        });
        for (let k = 1; k < sl.noteSpans.length; k++) {
          edits.push({
            start: sl.noteSpans[k].start,
            end: sl.noteSpans[k].end,
            replacement: '',
          });
        }
      }

      if (stripNoteFx) {
        for (const tg of sl.effectTags) {
          if (tg.isNoteCategory) {
            edits.push({ start: tg.start, end: tg.end, replacement: '' });
          }
        }
      }

      edits.sort((a, b) => b.start - a.start);
      let slotOut = sl.rawText;
      for (const ed of edits) {
        slotOut = slotOut.slice(0, ed.start) + ed.replacement + slotOut.slice(ed.end);
      }
      preservedSlots.push(slotOut);
    }

    let textOut = `${preservedSlots.join('')}${stParsed.trailingText}`;
    textOut = textOut.replace(/^(?:[ \t]*\n)+/, '');
    if (!stParsed.mainStartsWithDiv) {
      const leadWsM = textOut.match(/^(\s*)/);
      const leadWs = leadWsM ? leadWsM[1] : '';
      const firstDiv = stParsed.slots[0]?.div ?? cfg.fallbackDiv;
      textOut = `${leadWs}{${formatCleanNum(firstDiv, 4)}}${textOut.slice(leadWs.length)}`;
    }
    return textOut;
  };

  const stripNoteFxFromMain = totalUnmigratedNotes === 0;
  const preservedMainText = reconstructStreamRemainder(
    parsed,
    mainPartitions,
    stripNoteFxFromMain,
    false
  );

  // Preserve any unmigrated notes / global effects from pre-existing overlays, shifted by `totalShiftRat`
  const preservedOverlayBlocks: string[] = [];
  for (const ov of passthroughEmptyOverlays) {
    if (ov.trim()) {
      preservedOverlayBlocks.push(formatNoteStreamBlock(ov, streamMaxChars));
    }
  }
  for (let si = 1; si < sourceStreams.length; si++) {
    const st = sourceStreams[si];
    if (st.unmigratedCount === 0 && !st.hasNonNoteEffects) continue;
    const remBody = reconstructStreamRemainder(
      st.parsed,
      st.slotPartitions,
      st.unmigratedCount === 0,
      true
    ).trim();
    if (!remBody) continue;
    const shiftedBody = totalShiftRat.n > 0 ? `${sepRest.text}${remBody}` : remBody;
    preservedOverlayBlocks.push(formatNoteStreamBlock(shiftedBody, streamMaxChars));
  }

  // 8. Assemble final output
  const outputLines: string[] = [`(${formatCleanNum(bpm, 4)})`];
  for (const ov of preservedOverlayBlocks) {
    outputLines.push(ov);
  }
  for (const st of generatedStreams) {
    outputLines.push(st);
  }
  outputLines.push(separatorLine);
  if (preservedMainText.trim()) {
    outputLines.push(preservedMainText.trimEnd());
  }

  const outputText = outputLines.join('\n');
  const alphaOutputReport = analyzeAlphaOutput(outputText);
  if (preStage && preStage.inexact) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `预行进时长 ${cfg.preAdvance.durationExpr.trim()} 无法被 {${preStage.gridDiv}} 整除，已近似为 ${preStage.beatLabel}（${preStage.durSec.toFixed(3)}s）`,
    });
    alphaOutputReport.hasWarnings = true;
  }
  if (mainStage.inexact) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `变速时长 ${cfg.leadDurationExpr.trim()} 无法被 {${mainStage.gridDiv}} 整除，已近似为 ${mainStage.beatLabel}（${mainStage.durSec.toFixed(3)}s）`,
    });
    alphaOutputReport.hasWarnings = true;
  }

  const targetSummary = cfg.targets.length === 0 ? '全部音符' : cfg.targets.join('+');
  const preSummary = preStage
    ? cfg.syncPostPreSvWithPreEnd
      ? `预行进 ${preStage.beatLabel}`
      : `预行进 ${preStage.beatLabel} · 结束SV=${postPreSvStr}`
    : '无预行进';
  const validations: Array<{ label: string; passed: boolean }> = [
    {
      label: `拆分 ${activeGroupCount} 条音符流 · 迁移 ${totalMigratedNotes} 音符`,
      passed: activeGroupCount > 0,
    },
    {
      label: `${preSummary} · 变速 ${mainStage.beatLabel} · 每 ${groupSlotCount} 槽`,
      passed: !mainStage.inexact && (!preStage || !preStage.inexact),
    },
    { label: `${mainStage.summary} · ${targetSummary}`, passed: true },
    ...(anySourceHasSv
      ? [
          {
            label: cfg.sourceSvCombineMode === 'add' ? '已加法叠加原谱 SV' : '已乘法叠加原谱 SV',
            passed: true,
          },
        ]
      : []),
  ];

  return {
    ok: true,
    allValid: !alphaOutputReport.hasErrors,
    formulaErrors: {},
    outputText,
    renderedChunks: generatedStreams,
    samples: mainStage.samples,
    sampleCount: mainStage.samples.length,
    precision,
    charCount: outputText.length,
    validations,
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: sourceReport,
    alphaOutputReport,
    hoistedBpm: bpm,
    hoistedDiv: parsed.slots[0]?.div ?? cfg.fallbackDiv,
    argPreSamples: preStage ? preStage.samples : undefined,
    argPostHitSamples,
    argPreEndSv: preStage ? preStage.endSvValue : undefined,
    argPreDurSec: preStage ? preStage.durSec : undefined,
    argActiveNoteCount: totalMigratedNotes,
    argPreTargetEndR: preTargetEndR,
  };
}
