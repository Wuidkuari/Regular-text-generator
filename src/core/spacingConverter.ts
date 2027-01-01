/**
 * Two-Stage Custom Note-Spacing SV Converter ("音符间距变速").
 *
 * Splits the timeline at the **first migrated note's judgement instant** (`T_split`):
 * - **Stage 1 (击打前, `[0, T_split]`)**:
 *   1. `stage1.spacing` — real-time note spacing ratio `s1(t)` (`1` = original chart spacing,
 *      `0` = all notes stacked together, `< 0` = reversed radial order).
 *   2. `stage1.overall` — overall stream motion (`note_position` on reference note `refNoteIndex`,
 *      default 1st note locked to `DESTROY` at `t=1`; or `sv_direct`).
 * - **Stage 2 (击打后, `[T_split, T_end]`)**:
 *   - Default (`syncAfterFirstHit === true`): Stage 2 curves are hidden; at the first note's slot
 *     (`T_split`), every remaining note stream switches to the first note's ending SV (`svAfter`).
 *     Streams that already end Stage 1 at `svAfter` omit the redundant `<SV*...>` tag!
 *   - Custom (`syncAfterFirstHit === false`): Stage 2 exposes its own independent spacing ratio
 *     curve `s2(t)` and overall motion curve (`sv_direct` or `note_position`), allowing up to 4
 *     independent curves with exact backward-integrated handoff at `T_split`.
 */

import {
  BezierAnchor,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
  evaluatePiecewiseBezier,
} from '../easings/easings';
import {
  analyzeAlphaOutput,
  formatNoteStreamBlock,
} from './alphaSyntax';
import { AqSourceMeta, inspectAqSourceMeta } from './aqConverter';
import {
  ArgControlMode,
  ArgNoteTarget,
  ArgPreOpMode,
  ArgSvSynthesisMode,
  LIVE_V_NOTE_CMDS,
  MainStreamParseResult,
  NotePartitionResult,
  Rat,
  SynthesizedSvEventSpec,
  areChannelsEqual,
  classifySingleNoteToken,
  computeSvStageIntegralSec,
  decimalToRat,
  encodeShortestRest,
  estimateNoteEndOffsetRat,
  extractLiveTransitionDurRat,
  extractTagKeyForState,
  fitDirectSvToAlphaFunctions,
  formatCleanNum,
  insertTagIntoFirstSlotOfRest,
  mapEasingToAlphaTransition,
  parseBeforeStreamPrefix,
  parseMainStreamWithSpans,
  partitionSlotNotesByTargets,
  rat,
  ratAdd,
  ratCmp,
  ratKey,
  ratSub,
  ratToNum,
  splitPreExistingOverlays,
  validateArgPreOpText,
  wrapStreamItems,
} from './argConverter';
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

export const SPACING_S1_RATIO_VAR_ID = 'spacing_s1_ratio';
export const SPACING_S1_OVERALL_VAR_ID = 'spacing_s1_overall';
export const SPACING_S2_RATIO_VAR_ID = 'spacing_s2_ratio';
export const SPACING_S2_OVERALL_VAR_ID = 'spacing_s2_overall';

export type SpacingCurveTarget =
  | 's1_spacing'
  | 's1_overall'
  | 's2_spacing'
  | 's2_overall';

export const DEFAULT_SPACING_CHART =
  '(150){32}1,2,3,4,5,6,7,8,1,2,3,4,5,6,7,8,';

export interface SpacingStageConfig {
  /** Spacing ratio curve s(t) */
  spacingMode: 'curve' | 'formula';
  spacingChannel: CurveChannelConfig;
  spacingFormula: string;
  /** Overall motion curve */
  overallControlMode: ArgControlMode;
  /** Reference note index (Stage 1: 1..N default 1, 0=split virtual; Stage 2: 2..N default 2, 0=chart end virtual) */
  refNoteIndex: number;
  spawnRadius: number;
  destroyRadius: number;
  invertYAxis: boolean;
  overallMode: 'curve' | 'formula';
  overallChannel: CurveChannelConfig;
  overallFormula: string;
  alignOverallFormulaToDestroy: boolean;
}

export interface SpacingConvertConfig {
  sourceChart: string;
  fallbackBpm: number;
  fallbackDiv: number;
  /** Stage-1 lead-in duration expression (default "1:1") */
  leadDurationExpr: string;
  /** Number of consecutive chart slots per note-stream group (>= 1; default 1) */
  groupSlotCount: number;
  /** Empty = all notes; non-empty = migrate only matching note types */
  targets: ArgNoteTarget[];
  /** How to combine source chart `<SV*...>` tags when present: 'multiply' (default) | 'add' */
  sourceSvCombineMode: SourceSvCombineMode;
  /** Optional "变速前操作" */
  preOpEnabled: boolean;
  preOpMode: ArgPreOpMode;
  preOpStartText: string;
  preOpBeforeText: string;
  /** SV output mode & subdivision resolution */
  svSynthesisMode: ArgSvSynthesisMode;
  sampleDiv: number;
  maxFuncDiv: number;
  precision: number;
  /** Stage 1 (before 1st migrated note hit): spacing + overall */
  stage1: SpacingStageConfig;
  /** When true (default), Stage 2 is hidden and all streams switch to constant SV = s1(1) at T_split */
  syncAfterFirstHit: boolean;
  /** When syncAfterFirstHit === false and true, lock Stage 2 start values (spacing & overall SV) to Stage 1's ending values */
  stage2LinkPrev: boolean;
  /** Tracks whether the user has manually edited Stage 2 curves (prevents auto-overwrite on uncheck) */
  stage2UserEdited: boolean;
  /** Stage 2 (after 1st migrated note hit, editable when syncAfterFirstHit === false): spacing + overall */
  stage2: SpacingStageConfig;
  wrapMode: WrapMode;
  wrapItemsPerLine: number;
  wrapMaxCharsPerLine: number;
  wrapPreserveItems: boolean;
  randomSeed: number;
}

/**
 * Default Stage-1 Overall Position Bezier preset (`cubic-bezier(0, 1.4, 0.75, 0.6)`):
 * - 2-node Bezier (`t = 0`: `r = -1.275` APPEAR -> `t = 1`: `r = 4.8` DESTROY)
 * - `P1 = (0, 1.4)`, `P2 = (0.75, 0.6)`
 */
export function createDefaultStage1OverallChannel(_baseRingSpeed = 7.5): CurveChannelConfig {
  const rStart = -1.275;
  const rDestroy = DEFAULT_DESTROY_RADIUS; // 4.8

  const anchors: BezierAnchor[] = [
    {
      id: 'spc_s1_ov_0',
      x: 0,
      y: 0,
      handleMode: 'aligned',
      inHandle: { dx: 0, dy: 0 },
      outHandle: { dx: 0, dy: 1.4 },
    },
    {
      id: 'spc_s1_ov_1',
      x: 1,
      y: 1,
      handleMode: 'aligned',
      inHandle: { dx: -0.25, dy: -0.4 },
      outHandle: { dx: 0, dy: 0 },
    },
  ];

  const expoOut = EASING_MAP['expoOut'] ?? EASINGS[0];
  return {
    easingId: expoOut.id,
    power: 2,
    leftValue: rStart,
    rightValue: rDestroy,
    useBezierEdit: true,
    bezierAnchors: anchors,
  };
}

export function createDefaultStage1Config(baseRingSpeed = 7.5): SpacingStageConfig {
  const expoInOut = EASING_MAP['expoInOut'] ?? EASINGS[0];
  return {
    spacingMode: 'curve',
    spacingChannel: {
      easingId: expoInOut.id,
      power: 2,
      leftValue: 0,
      rightValue: 1,
      useBezierEdit: false,
      bezierAnchors: createAnchorsFromEasing(expoInOut, 2),
    },
    spacingFormula: 't',
    overallControlMode: 'note_position',
    refNoteIndex: 1,
    spawnRadius: DEFAULT_SPAWN_RADIUS,
    destroyRadius: DEFAULT_DESTROY_RADIUS,
    invertYAxis: false,
    overallMode: 'curve',
    overallChannel: createDefaultStage1OverallChannel(baseRingSpeed),
    overallFormula: '-1.275 + 6.075 * t',
    alignOverallFormulaToDestroy: true,
  };
}

export function createDefaultStage2Config(): SpacingStageConfig {
  const linear = EASING_MAP['linear'] ?? EASINGS[0];
  return {
    spacingMode: 'curve',
    spacingChannel: {
      easingId: linear.id,
      power: 2,
      leftValue: 1,
      rightValue: 1,
      useBezierEdit: false,
      bezierAnchors: createAnchorsFromEasing(linear, 2),
    },
    spacingFormula: '1',
    overallControlMode: 'sv_direct',
    refNoteIndex: 2,
    spawnRadius: DEFAULT_SPAWN_RADIUS,
    destroyRadius: DEFAULT_DESTROY_RADIUS,
    invertYAxis: false,
    overallMode: 'curve',
    overallChannel: {
      easingId: linear.id,
      power: 2,
      leftValue: 1,
      rightValue: 1,
      useBezierEdit: false,
      bezierAnchors: createAnchorsFromEasing(linear, 2),
    },
    overallFormula: '1',
    alignOverallFormulaToDestroy: false,
  };
}

export function createDefaultSpacingConvertConfig(baseRingSpeed = 7.5): SpacingConvertConfig {
  return {
    sourceChart: DEFAULT_SPACING_CHART,
    fallbackBpm: 150,
    fallbackDiv: 32,
    leadDurationExpr: '1:1',
    groupSlotCount: 1,
    targets: [],
    sourceSvCombineMode: 'multiply',
    preOpEnabled: false,
    preOpMode: 'stream_start',
    preOpStartText: '<ALPHA*0><ALPHAV*1>',
    preOpBeforeText: '{1}<SV*9999>,',
    svSynthesisMode: 'sv_func',
    sampleDiv: 64,
    maxFuncDiv: 64,
    precision: 3,
    stage1: createDefaultStage1Config(baseRingSpeed),
    syncAfterFirstHit: true,
    stage2LinkPrev: true,
    stage2UserEdited: false,
    stage2: createDefaultStage2Config(),
    wrapMode: 'items',
    wrapItemsPerLine: 0,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
    randomSeed: generateRandomSeed(),
  };
}

function cloneChannel(ch: CurveChannelConfig): CurveChannelConfig {
  return {
    ...ch,
    bezierAnchors: ch.bezierAnchors.map((a) => ({
      ...a,
      inHandle: { ...a.inHandle },
      outHandle: { ...a.outHandle },
    })),
  };
}

export function cloneSpacingStageConfig(
  st?: SpacingStageConfig,
  fallbackStage: 1 | 2 = 1
): SpacingStageConfig {
  const base = fallbackStage === 2 ? createDefaultStage2Config() : createDefaultStage1Config();
  if (!st) return base;
  return {
    ...base,
    ...st,
    spacingChannel: st.spacingChannel ? cloneChannel(st.spacingChannel) : base.spacingChannel,
    overallChannel: st.overallChannel ? cloneChannel(st.overallChannel) : base.overallChannel,
  };
}

export function cloneSpacingConvertConfig(cfg: SpacingConvertConfig): SpacingConvertConfig {
  const base = createDefaultSpacingConvertConfig();
  return {
    ...base,
    ...cfg,
    sourceSvCombineMode: cfg.sourceSvCombineMode === 'add' ? 'add' : 'multiply',
    targets: Array.isArray(cfg.targets) ? [...cfg.targets] : [...base.targets],
    stage1: cloneSpacingStageConfig(cfg.stage1, 1),
    stage2: cloneSpacingStageConfig(cfg.stage2, 2),
  };
}

function areStagesEqual(a: SpacingStageConfig, b: SpacingStageConfig): boolean {
  return (
    a.spacingMode === b.spacingMode &&
    a.spacingFormula === b.spacingFormula &&
    a.overallControlMode === b.overallControlMode &&
    a.refNoteIndex === b.refNoteIndex &&
    a.spawnRadius === b.spawnRadius &&
    a.destroyRadius === b.destroyRadius &&
    a.invertYAxis === b.invertYAxis &&
    a.overallMode === b.overallMode &&
    a.overallFormula === b.overallFormula &&
    a.alignOverallFormulaToDestroy === b.alignOverallFormulaToDestroy &&
    areChannelsEqual(a.spacingChannel, b.spacingChannel) &&
    areChannelsEqual(a.overallChannel, b.overallChannel)
  );
}

export function areSpacingConvertConfigsEqualIgnoringSeed(
  a: SpacingConvertConfig,
  b: SpacingConvertConfig
): boolean {
  if (
    a.sourceChart !== b.sourceChart ||
    a.fallbackBpm !== b.fallbackBpm ||
    a.fallbackDiv !== b.fallbackDiv ||
    a.leadDurationExpr !== b.leadDurationExpr ||
    a.groupSlotCount !== b.groupSlotCount ||
    (a.sourceSvCombineMode ?? 'multiply') !== (b.sourceSvCombineMode ?? 'multiply') ||
    a.preOpEnabled !== b.preOpEnabled ||
    a.preOpMode !== b.preOpMode ||
    a.preOpStartText !== b.preOpStartText ||
    a.preOpBeforeText !== b.preOpBeforeText ||
    a.svSynthesisMode !== b.svSynthesisMode ||
    a.sampleDiv !== b.sampleDiv ||
    a.maxFuncDiv !== b.maxFuncDiv ||
    a.precision !== b.precision ||
    a.syncAfterFirstHit !== b.syncAfterFirstHit ||
    a.stage2UserEdited !== b.stage2UserEdited ||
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
  return areStagesEqual(a.stage1, b.stage1) && areStagesEqual(a.stage2, b.stage2);
}

export function analyzeSpacingSourceMeta(sourceChart: string): AqSourceMeta {
  return inspectAqSourceMeta(sourceChart);
}

// =========================================================================
// Synthesis & Curve Evaluation Helpers
// =========================================================================

function segmentsToOffsetEvents(
  segments: SvFuncSegment[],
  gridDiv: number,
  precision: number
): SynthesizedSvEventSpec[] {
  const out: SynthesizedSvEventSpec[] = [];
  for (const seg of segments) {
    if (seg.endTick <= seg.startTick) continue;
    const v0Str = formatCleanNum(seg.v0, precision);
    const v1Str = formatCleanNum(seg.v1, precision);
    const svExpr =
      seg.funcName === 'const' || v0Str === v1Str
        ? v0Str
        : `(${v0Str},${v1Str},${seg.durDen}:${seg.durNum},${seg.funcName})`;
    out.push({ offset: rat(seg.startTick, gridDiv), svExpr });
  }
  return out;
}

/** Extract the final SV numeric value (after the last event finishes) from synthesized SV events. */
function getEndingSvFromEvents(events: SynthesizedSvEventSpec[], precision: number): {
  val: number;
  str: string;
} {
  if (events.length === 0) return { val: 1, str: formatCleanNum(1, precision) };
  const last = events[events.length - 1].svExpr.trim();
  if (!last.startsWith('(')) {
    const n = Number(last);
    const val = Number.isFinite(n) ? n : 1;
    return { val, str: formatCleanNum(val, precision) };
  }
  const inner = last.slice(1, last.endsWith(')') ? -1 : undefined);
  const parts = inner.split(',').map((s) => s.trim());
  const v1 = Number(parts[1]);
  const val = Number.isFinite(v1) ? v1 : 1;
  return { val, str: formatCleanNum(val, precision) };
}

/** Synthesize SV events for an arbitrary radial trajectory `evalR(localSec)` over `[0, spanRat]` ending at exact `targetEndR`. */
function synthesizeRadiusTrackSegment(params: {
  evalR: (localSec: number) => number;
  targetEndR: number;
  spanRat: Rat;
  wholeSec: number;
  useSvFunc: boolean;
  gridDiv: number;
  dirVEff: number;
  precision: number;
}): { events: SynthesizedSvEventSpec[]; endSv: number; endSvStr: string; segCount: number } {
  const { evalR, targetEndR, spanRat, wholeSec, useSvFunc, gridDiv, dirVEff, precision } = params;
  const spanSec = wholeSec * ratToNum(spanRat);
  if (spanRat.n <= 0 || spanSec <= 1e-9) {
    return { events: [], endSv: 1, endSvStr: formatCleanNum(1, precision), segCount: 0 };
  }

  const exactGridAlign = gridDiv % spanRat.d === 0;
  const totalTicks = exactGridAlign
    ? Math.max(1, Math.round((spanRat.n * gridDiv) / spanRat.d))
    : Math.max(1, Math.floor(ratToNum(spanRat) * gridDiv));
  const fitEndRat = rat(totalTicks, gridDiv);
  const remRat = exactGridAlign ? rat(0, 1) : ratSub(spanRat, fitEndRat);
  const fitEndSec = exactGridAlign ? spanSec : wholeSec * ratToNum(fitEndRat);
  const remSec = Math.max(0, spanSec - fitEndSec);

  const svEvents: SynthesizedSvEventSpec[] = [];
  let segCount = 0;

  if (useSvFunc) {
    const endIdealR = evalR(spanSec);
    const endGap = Math.abs(endIdealR - targetEndR);

    if (remRat.n > 0 && remSec > 1e-7) {
      const fitted = fitCurveToAlphaSvFunctions({
        evalR: (u) => evalR(u * fitEndSec),
        totalTicks,
        maxFuncDiv: gridDiv,
        totalDurSec: fitEndSec,
        dirVEff,
        precision,
      });
      svEvents.push(...segmentsToOffsetEvents(fitted.segments, gridDiv, precision));
      segCount += fitted.segments.length;
      const snapSv = (targetEndR - evalR(fitEndSec)) / (dirVEff * remSec);
      svEvents.push({ offset: fitEndRat, svExpr: formatCleanNum(snapSv, precision) });
      segCount += 1;
    } else if (endGap > 0.015 && totalTicks >= 2) {
      const mainTicks = totalTicks - 1;
      const mainDurSec = (mainTicks / totalTicks) * spanSec;
      const dtSnap = spanSec - mainDurSec;
      const fitted = fitCurveToAlphaSvFunctions({
        evalR: (u) => evalR(u * mainDurSec),
        totalTicks: mainTicks,
        maxFuncDiv: gridDiv,
        totalDurSec: mainDurSec,
        dirVEff,
        precision,
      });
      svEvents.push(...segmentsToOffsetEvents(fitted.segments, gridDiv, precision));
      segCount += fitted.segments.length;
      const snapSv = (targetEndR - evalR(mainDurSec)) / (dirVEff * dtSnap);
      svEvents.push({ offset: rat(mainTicks, gridDiv), svExpr: formatCleanNum(snapSv, precision) });
      segCount += 1;
    } else {
      const fitted = fitCurveToAlphaSvFunctions({
        evalR: (u) => (u >= 1 - 1e-9 ? targetEndR : evalR(u * spanSec)),
        totalTicks,
        maxFuncDiv: gridDiv,
        totalDurSec: spanSec,
        dirVEff,
        precision,
      });
      svEvents.push(...segmentsToOffsetEvents(fitted.segments, gridDiv, precision));
      segCount += fitted.segments.length;
    }
  } else {
    // Discrete sampled mode with exact backward error diffusion
    let nextActualR = targetEndR;
    const svTail: SynthesizedSvEventSpec[] = [];
    if (remRat.n > 0 && remSec > 1e-7) {
      const denomRem = dirVEff * remSec;
      const rawSv = Math.abs(denomRem) > 1e-9 ? (nextActualR - evalR(fitEndSec)) / denomRem : 1;
      const svStr = formatCleanNum(rawSv, precision);
      const qSv = Number(svStr);
      nextActualR -= denomRem * (Number.isFinite(qSv) ? qSv : rawSv);
      svTail.push({ offset: fitEndRat, svExpr: svStr });
    }

    const dt = fitEndSec / totalTicks;
    const denom = dirVEff * dt;
    const svStrs: string[] = new Array(totalTicks);
    for (let k = totalTicks - 1; k >= 0; k--) {
      const rTarget = evalR((k / totalTicks) * fitEndSec);
      const rawSv = Math.abs(denom) > 1e-9 ? (nextActualR - rTarget) / denom : 1;
      const svStr = formatCleanNum(rawSv, precision);
      const qSv = Number(svStr);
      svStrs[k] = svStr;
      nextActualR -= denom * (Number.isFinite(qSv) ? qSv : rawSv);
    }

    let prevStr = '';
    for (let k = 0; k < totalTicks; k++) {
      if (k === 0 || svStrs[k] !== prevStr) {
        svEvents.push({ offset: rat(k, gridDiv), svExpr: svStrs[k] });
        prevStr = svStrs[k];
      }
    }
    for (const tailEv of svTail) {
      if (svEvents.length === 0 || svEvents[svEvents.length - 1].svExpr !== tailEv.svExpr) {
        svEvents.push(tailEv);
      }
    }
    segCount = svEvents.length;
  }

  const endInfo = getEndingSvFromEvents(svEvents, precision);
  return { events: svEvents, endSv: endInfo.val, endSvStr: endInfo.str, segCount };
}

/** Synthesize direct SV events for a single stream (used for Note #1 in Stage 1 `sv_direct` mode). */
function synthesizeDirectSvTrackSegment(params: {
  evalSv: (u: number) => number;
  channel: CurveChannelConfig | null;
  spanRat: Rat;
  useSvFunc: boolean;
  gridDiv: number;
  precision: number;
}): { events: SynthesizedSvEventSpec[]; endSv: number; endSvStr: string; segCount: number } {
  const { evalSv, channel, spanRat, useSvFunc, gridDiv, precision } = params;
  if (spanRat.n <= 0) {
    return { events: [], endSv: 1, endSvStr: formatCleanNum(1, precision), segCount: 0 };
  }

  const nativeEasing =
    useSvFunc && channel && !channel.useBezierEdit
      ? mapEasingToAlphaTransition(channel.easingId, channel.power)
      : null;

  if (nativeEasing && channel) {
    const v0Str = formatCleanNum(channel.leftValue, precision);
    const v1Str = formatCleanNum(channel.rightValue, precision);
    const isConst = v0Str === v1Str;
    const beatLabel = `${spanRat.d}:${spanRat.n}`;
    const powerPart =
      nativeEasing.power !== undefined ? `,${formatCleanNum(nativeEasing.power, 4)}` : '';
    const svExpr = isConst
      ? v0Str
      : `(${v0Str},${v1Str},${beatLabel},${nativeEasing.fnName}${powerPart})`;
    const endVal = Number(v1Str);
    return {
      events: [{ offset: rat(0, 1), svExpr }],
      endSv: Number.isFinite(endVal) ? endVal : 1,
      endSvStr: v1Str,
      segCount: 1,
    };
  }

  const totalTicks = Math.max(1, Math.round(ratToNum(spanRat) * gridDiv));
  const svEvents: SynthesizedSvEventSpec[] = [];

  if (useSvFunc) {
    const fitted = fitDirectSvToAlphaFunctions({
      evalSv,
      totalTicks,
      maxFuncDiv: gridDiv,
      precision,
    });
    svEvents.push(...segmentsToOffsetEvents(fitted.segments, gridDiv, precision));
  } else {
    let prevStr = '';
    for (let k = 0; k < totalTicks; k++) {
      const u = totalTicks <= 1 ? 0 : k / (totalTicks - 1);
      const sStr = formatCleanNum(evalSv(u), precision);
      if (k === 0 || sStr !== prevStr) {
        svEvents.push({ offset: rat(k, gridDiv), svExpr: sStr });
        prevStr = sStr;
      }
    }
  }

  const endInfo = getEndingSvFromEvents(svEvents, precision);
  return { events: svEvents, endSv: endInfo.val, endSvStr: endInfo.str, segCount: svEvents.length };
}

function buildCumSvIntegralTable(
  evalSv: (u: number) => number,
  durSec: number
): (aSec: number, bSec: number) => number {
  const N = 512;
  const cum = new Float64Array(N + 1);
  if (durSec <= 1e-9) return () => 0;
  const dt = durSec / N;
  let prev = evalSv(0);
  cum[0] = 0;
  for (let i = 1; i <= N; i++) {
    const mid = evalSv((i - 0.5) / N);
    const end = evalSv(i / N);
    cum[i] = cum[i - 1] + (dt / 6) * (prev + 4 * mid + end);
    prev = end;
  }
  const at = (t: number) => {
    const c = Math.max(0, Math.min(durSec, t));
    const f = (c / durSec) * N;
    const i0 = Math.min(N - 1, Math.floor(f));
    return cum[i0] + (cum[i0 + 1] - cum[i0]) * (f - i0);
  };
  return (a, b) => at(b) - at(a);
}

function compileCurveOrFormula(params: {
  mode: 'curve' | 'formula';
  channel: CurveChannelConfig;
  formula: string;
  overrideLeftValue?: number;
  overrideRightValue?: number;
  alignAtT?: number;
  alignTargetVal?: number;
  randomSeed: number;
  label: string;
}):
  | { ok: true; evalRaw: (t: number) => { val: number; raw: number } }
  | { ok: false; error: string } {
  const {
    mode,
    channel,
    formula,
    overrideLeftValue,
    overrideRightValue,
    alignAtT,
    alignTargetVal,
    randomSeed,
    label,
  } = params;
  if (mode === 'formula') {
    const compiled = compileMathExpression(formula, { allowedVars: ['t'] });
    if (!compiled.ok) {
      return { ok: false, error: `${label}公式语法错误：${compiled.error}` };
    }
    let shift = 0;
    if (alignAtT !== undefined && alignTargetVal !== undefined) {
      try {
        const fAt = compiled.evaluate({ t: alignAtT }, randomSeed);
        if (Number.isFinite(fAt)) shift = alignTargetVal - fAt;
      } catch {
        shift = 0;
      }
    }
    return {
      ok: true,
      evalRaw: (t: number) => {
        const y = compiled.evaluate({ t }, randomSeed) + shift;
        if (!Number.isFinite(y)) throw new Error(`${label}在 t=${t.toFixed(3)} 处无效`);
        return { val: y, raw: y };
      },
    };
  }
  const easing = EASING_MAP[channel.easingId] ?? EASINGS[0];
  const leftVal =
    overrideLeftValue !== undefined && Number.isFinite(overrideLeftValue)
      ? overrideLeftValue
      : channel.leftValue;
  const rightVal =
    overrideRightValue !== undefined && Number.isFinite(overrideRightValue)
      ? overrideRightValue
      : channel.rightValue;
  return {
    ok: true,
    evalRaw: (t: number) => {
      const raw = channel.useBezierEdit
        ? evaluatePiecewiseBezier(channel.bezierAnchors, t)
        : easing.fn(t, channel.power);
      return { val: leftVal + (rightVal - leftVal) * raw, raw };
    },
  };
}

function buildPreviewSamples(
  varId: string,
  evalRaw: (t: number) => { val: number; raw: number },
  steps = 80
): SamplePoint[] {
  const out: SamplePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const { val, raw } = evalRaw(t);
    out.push({
      index: i,
      t,
      valMap: { [varId]: val },
      rawMap: { [varId]: raw },
      rgbMap: {},
    });
  }
  return out;
}

// =========================================================================
// Main Two-Stage Spacing SV Generator
// =========================================================================

export function generateSpacingConvertResult(
  cfg: SpacingConvertConfig,
  baseRingSpeed = 7.5
): GenerationResult {
  const precision = Math.max(0, Math.min(6, Math.round(Number(cfg.precision) || 3)));
  const formulaErrors: Record<string, string> = {};

  const makeError = (msg: string): GenerationResult => ({
    ok: false,
    allValid: false,
    errorMessage: msg,
    formulaErrors,
    outputText: '',
    renderedChunks: [],
    samples: [],
    sampleCount: 0,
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
  const wholeSec = 240 / bpm;
  const groupSlotCount = Math.max(1, Math.round(Number(cfg.groupSlotCount) || 1));
  const useSvFunc = cfg.svSynthesisMode === 'sv_func';
  const sampleDiv = Math.max(1, Math.min(4096, Math.round(Number(cfg.sampleDiv) || 64)));
  const maxFuncDiv = Math.max(4, Math.min(4096, Math.round(Number(cfg.maxFuncDiv) || 64)));
  const gridDiv = useSvFunc ? maxFuncDiv : sampleDiv;

  // 0. Validate optional "变速前操作"
  let preOpStartTags = '';
  let preOpBeforePrefix: {
    durRat: Rat;
    endDiv: number | null;
    endsWithComma: boolean;
    text: string;
  } = {
    durRat: rat(0, 1),
    endDiv: null,
    endsWithComma: true,
    text: '',
  };
  if (cfg.preOpEnabled) {
    const rawPreOp = cfg.preOpMode === 'stream_start' ? cfg.preOpStartText : cfg.preOpBeforeText;
    const preOpCheck = validateArgPreOpText(cfg.preOpMode, rawPreOp);
    if (!preOpCheck.ok) {
      return makeError(`变速前操作错误：${preOpCheck.error}`);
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

  // 1. Resolve Stage-1 lead-in duration `L`
  const leadTrim = cfg.leadDurationExpr.trim().replace(/：/g, ':');
  if (!leadTrim) {
    return makeError('请输入变速时长（如 1:1、2:1、4:1 或秒数）');
  }
  const leadDurRes = resolveQuickDuration(leadTrim, bpm, gridDiv, 4096);
  if (!leadDurRes.ok) {
    return makeError(`变速时长错误：${leadDurRes.error}`);
  }
  const leadBeatM = leadTrim.match(/^([0-9]*\.?[0-9]+)\s*:\s*([0-9]*\.?[0-9]+)$/);
  const leadRat: Rat = leadBeatM
    ? decimalToRat(Number(leadBeatM[2]) / Number(leadBeatM[1]), 4096)
    : rat(leadDurRes.svSlotCount, gridDiv);
  if (leadRat.n <= 0) {
    return makeError('变速时长必须大于 0');
  }
  const leadSec = wholeSec * ratToNum(leadRat);
  const totalShiftRat = ratAdd(preOpBeforePrefix.durRat, leadRat);

  // 2. Parse & partition EVERY source stream (main + any pre-existing `@` / `@*...*@` overlays)
  //    so each stream keeps its OWN independent SV timeline and static/live effects!
  interface SpacingSourceStreamCtx {
    isMain: boolean;
    parsed: MainStreamParseResult;
    slotStartSec: number[];
    slotPartitions: NotePartitionResult[];
    sourceSvTimeline: SourceSvTimeline;
    unmigratedCount: number;
    hasNonNoteEffects: boolean;
  }

  const buildStreamCtx = (isMain: boolean, stParsed: MainStreamParseResult): SpacingSourceStreamCtx => {
    const stStartSec: number[] = new Array(stParsed.slots.length);
    let acc = 0;
    for (let s = 0; s < stParsed.slots.length; s++) {
      stStartSec[s] = acc;
      acc += (240 / Math.max(1, stParsed.slots[s].bpm)) * ratToNum(stParsed.slots[s].dur);
    }
    const stParts = stParsed.slots.map((sl) =>
      partitionSlotNotesByTargets(sl.noteParts, cfg.targets)
    );
    return {
      isMain,
      parsed: stParsed,
      slotStartSec: stStartSec,
      slotPartitions: stParts,
      sourceSvTimeline: extractSourceSvTimelineFromMainSlots(stParsed.slots),
      unmigratedCount: stParts.reduce((sum, p) => sum + p.remaining.length, 0),
      hasNonNoteEffects: stParsed.slots.some((sl) => sl.effectTags.some((t) => !t.isNoteCategory)),
    };
  };

  const sourceStreams: SpacingSourceStreamCtx[] = [buildStreamCtx(true, parsed)];
  const fallbackDivForOverlays = parsed.slots[0]?.div ?? cfg.fallbackDiv;
  const passthroughEmptyOverlays: string[] = [];
  for (const ov of preExistingOverlays) {
    if (!ov.trim()) continue;
    const ovParsed = parseMainStreamWithSpans(ov, bpm, fallbackDivForOverlays);
    if (ovParsed.slots.length === 0) {
      passthroughEmptyOverlays.push(ov);
      continue;
    }
    sourceStreams.push(buildStreamCtx(false, ovParsed));
  }

  let chartDurSec = 0;
  let chartDurRat = rat(0, 1);
  for (const st of sourceStreams) {
    let stDurSec = 0;
    let stDurRat = rat(0, 1);
    for (let s = 0; s < st.parsed.slots.length; s++) {
      stDurSec += (240 / Math.max(1, st.parsed.slots[s].bpm)) * ratToNum(st.parsed.slots[s].dur);
      stDurRat = ratAdd(stDurRat, st.parsed.slots[s].dur);
    }
    if (stDurSec > chartDurSec) chartDurSec = stDurSec;
    if (ratCmp(stDurRat, chartDurRat) > 0) chartDurRat = stDurRat;
  }

  const totalMigratedNotes = sourceStreams.reduce(
    (sum, st) => sum + st.slotPartitions.reduce((acc, p) => acc + p.migrated.length, 0),
    0
  );
  const totalUnmigratedNotes = sourceStreams[0].unmigratedCount;
  const anySourceHasSv = sourceStreams.some((st) => st.sourceSvTimeline.hasAnySv);

  interface ActiveGroupInfo {
    streamIdx: number;
    startIdx: number;
    endIdx: number;
    firstMigratedIdx: number;
    lastMigratedIdx: number;
    anchorPos: Rat;
    hitPos: Rat;
    chartSec: number;
    hitSec: number;
    hasSlide: boolean;
    hasNonSlide: boolean;
    hasDurationNote: boolean;
    streamEndPos: Rat;
    groupNotes: Array<{ rawTok: string; slotHasMultipleNotes: boolean }>;
  }

  const activeGroups: ActiveGroupInfo[] = [];

  for (let streamIdx = 0; streamIdx < sourceStreams.length; streamIdx++) {
    const st = sourceStreams[streamIdx];
    const totalGroups = Math.ceil(st.parsed.slots.length / groupSlotCount);
    for (let g = 0; g < totalGroups; g++) {
      const startIdx = g * groupSlotCount;
      const endIdx = Math.min(st.parsed.slots.length, startIdx + groupSlotCount);
      let firstMig = -1;
      let lastMig = -1;
      let hasSlide = false;
      let hasNonSlide = false;
      let hasDurationNote = false;
      let streamEndPos = rat(0, 1);
      const groupNotes: Array<{ rawTok: string; slotHasMultipleNotes: boolean }> = [];

      for (let s = startIdx; s < endIdx; s++) {
        const part = st.slotPartitions[s];
        if (part.migrated.length > 0) {
          if (firstMig === -1) firstMig = s;
          lastMig = s;
          if (part.hasSlideMigrated) hasSlide = true;
          if (part.hasNonSlideMigrated) hasNonSlide = true;
          const sl = st.parsed.slots[s];
          const baseNotePos = ratAdd(leadRat, sl.pos);
          const slotMulti = sl.noteParts.length > 1;
          for (const tok of part.migrated) {
            groupNotes.push({ rawTok: tok, slotHasMultipleNotes: slotMulti });
            const info = classifySingleNoteToken(tok);
            if (info.isHold || info.isTouchHold || info.isSlideBody) hasDurationNote = true;
            const endP = ratAdd(baseNotePos, estimateNoteEndOffsetRat(tok, sl.bpm));
            if (ratCmp(endP, streamEndPos) > 0) streamEndPos = endP;
          }
        }
      }
      if (lastMig === -1) continue;

      const anchorPos = st.parsed.slots[firstMig].pos;
      const hitPos = ratAdd(leadRat, anchorPos);
      const chartSec = st.slotStartSec[firstMig];
      activeGroups.push({
        streamIdx,
        startIdx,
        endIdx,
        firstMigratedIdx: firstMig,
        lastMigratedIdx: lastMig,
        anchorPos,
        hitPos,
        chartSec,
        hitSec: leadSec + chartSec,
        hasSlide,
        hasNonSlide,
        hasDurationNote,
        streamEndPos,
        groupNotes,
      });
    }
  }

  // Keep chronological order across multi-stream inputs so activeGroups[0] is always global T_split
  if (sourceStreams.length > 1) {
    activeGroups.sort((a, b) =>
      Math.abs(a.chartSec - b.chartSec) > 1e-9
        ? a.chartSec - b.chartSec
        : a.streamIdx !== b.streamIdx
        ? a.streamIdx - b.streamIdx
        : a.startIdx - b.startIdx
    );
  }

  const migratedNoteChartSec: number[] = [];
  const migratedNoteGroupIdx: number[] = [];
  for (let gIdx = 0; gIdx < activeGroups.length; gIdx++) {
    const grp = activeGroups[gIdx];
    const st = sourceStreams[grp.streamIdx];
    for (let s = grp.startIdx; s <= grp.lastMigratedIdx; s++) {
      for (let k = 0; k < st.slotPartitions[s].migrated.length; k++) {
        migratedNoteChartSec.push(st.slotStartSec[s]);
        migratedNoteGroupIdx.push(gIdx);
      }
    }
  }

  // Timeline split at FIRST migrated note's judgement instant (`T_split`)
  const firstChartPos = activeGroups.length > 0 ? activeGroups[0].anchorPos : rat(0, 1);
  const firstChartSec = activeGroups.length > 0 ? activeGroups[0].chartSec : 0;
  const splitPos = ratAdd(leadRat, firstChartPos);
  const stage1DurSec = Math.max(1e-6, leadSec + firstChartSec);
  const stage2DurRat = ratSub(chartDurRat, firstChartPos);
  const stage2DurSec = Math.max(0, chartDurSec - firstChartSec);
  const totalDurSec = stage1DurSec + stage2DurSec;

  const s1Cfg = cfg.stage1;
  const s2Cfg = cfg.stage2;
  const vEff = toViewNoteSpeed(baseRingSpeed);

  const s1SpawnR = Number.isFinite(s1Cfg.spawnRadius)
    ? Math.max(-4.8, Math.min(4.8, s1Cfg.spawnRadius))
    : DEFAULT_SPAWN_RADIUS;
  const s1DestroyR = Number.isFinite(s1Cfg.destroyRadius)
    ? Math.max(-4.8, Math.min(4.8, s1Cfg.destroyRadius))
    : DEFAULT_DESTROY_RADIUS;
  const s1PosDir = s1DestroyR >= s1SpawnR ? 1 : -1;

  // Stage 2 overall is strictly `sv_direct` (note_position removed for Stage 2)
  const useStage1Bounds = s1Cfg.overallControlMode === 'note_position';
  const destroyR = useStage1Bounds ? s1DestroyR : DEFAULT_DESTROY_RADIUS;
  const spawnR = useStage1Bounds ? s1SpawnR : DEFAULT_SPAWN_RADIUS;
  const posDir = useStage1Bounds ? s1PosDir : 1;

  // 3. Compile Stage-1 Spacing Ratio s1(t)
  const s1SpacingCompiled = compileCurveOrFormula({
    mode: s1Cfg.spacingMode,
    channel: s1Cfg.spacingChannel,
    formula: s1Cfg.spacingFormula,
    randomSeed: cfg.randomSeed,
    label: '击打前间距',
  });
  if (!s1SpacingCompiled.ok) {
    formulaErrors[SPACING_S1_RATIO_VAR_ID] = s1SpacingCompiled.error;
    return makeError(s1SpacingCompiled.error);
  }
  let s1RatioSamples: SamplePoint[];
  let s1SpacingEndVal = 1;
  try {
    s1RatioSamples = buildPreviewSamples(SPACING_S1_RATIO_VAR_ID, s1SpacingCompiled.evalRaw);
    s1SpacingEndVal = s1SpacingCompiled.evalRaw(1).val;
  } catch (err) {
    return makeError(err instanceof Error ? err.message : '击打前间距曲线计算失败');
  }

  // Stage-1 reference note setup (needed both for Stage-1 pre-solve and full solve)
  const isS1OverallPos = s1Cfg.overallControlMode === 'note_position';
  const rawRef1 = Number.isFinite(s1Cfg.refNoteIndex) ? Math.round(s1Cfg.refNoteIndex) : 1;
  const effRef1 =
    migratedNoteChartSec.length === 0
      ? 0
      : Math.max(0, Math.min(migratedNoteChartSec.length, rawRef1));
  const ref1GroupIdx = effRef1 === 0 ? 0 : migratedNoteGroupIdx[effRef1 - 1] ?? 0;
  const ref1DeltaAfterSplitSec =
    effRef1 === 0 ? 0 : Math.max(0, migratedNoteChartSec[effRef1 - 1] - firstChartSec);

  const solveStage1GivenRef = (
    targetEndRForRef1: number | undefined,
    ref1BaseDeltaSec: number
  ):
    | {
        ok: true;
        evalS1Overall: (t: number) => { val: number; raw: number };
        note0Events: SynthesizedSvEventSpec[];
        note0EndSv: number;
        note0EndSvStr: string;
        note0Segs: number;
      }
    | { ok: false; error: string } => {
    const ovCompiled = compileCurveOrFormula({
      mode: s1Cfg.overallMode,
      channel: s1Cfg.overallChannel,
      formula: s1Cfg.overallFormula,
      overrideRightValue: isS1OverallPos ? targetEndRForRef1 : undefined,
      alignAtT: isS1OverallPos && s1Cfg.alignOverallFormulaToDestroy ? 1 : undefined,
      alignTargetVal:
        isS1OverallPos && s1Cfg.alignOverallFormulaToDestroy ? targetEndRForRef1 : undefined,
      randomSeed: cfg.randomSeed,
      label: '击打前整体曲线',
    });
    if (!ovCompiled.ok) return ovCompiled;

    if (isS1OverallPos) {
      const evalNote0R = (localSec: number): number => {
        const u1 = Math.max(0, Math.min(1, localSec / stage1DurSec));
        const rRef1 = ovCompiled.evalRaw(u1).val;
        if (Math.abs(ref1BaseDeltaSec) <= 1e-9) return rRef1;
        const s1 = s1SpacingCompiled.evalRaw(u1).val;
        return rRef1 + posDir * vEff * s1 * ref1BaseDeltaSec;
      };
      const synth0 = synthesizeRadiusTrackSegment({
        evalR: evalNote0R,
        targetEndR: destroyR,
        spanRat: splitPos,
        wholeSec,
        useSvFunc,
        gridDiv,
        dirVEff: posDir * vEff,
        precision,
      });
      return {
        ok: true,
        evalS1Overall: ovCompiled.evalRaw,
        note0Events: synth0.events,
        note0EndSv: synth0.endSv,
        note0EndSvStr: synth0.endSvStr,
        note0Segs: synth0.segCount,
      };
    }

    const synth0 = synthesizeDirectSvTrackSegment({
      evalSv: (u) => ovCompiled.evalRaw(u).val,
      channel: s1Cfg.overallMode === 'curve' ? s1Cfg.overallChannel : null,
      spanRat: splitPos,
      useSvFunc,
      gridDiv,
      precision,
    });
    return {
      ok: true,
      evalS1Overall: ovCompiled.evalRaw,
      note0Events: synth0.events,
      note0EndSv: synth0.endSv,
      note0EndSvStr: synth0.endSvStr,
      note0Segs: synth0.segCount,
    };
  };

  // 4. Solve Stage 2 (always `sv_direct` for overall) when `syncAfterFirstHit === false`.
  //    When `stage2LinkPrev === true`, lock Stage 2 spacing start to `s1(1)` and overall SV start to `v1(1)`.
  const stage2EventsByGroup: SynthesizedSvEventSpec[][] = activeGroups.map(() => []);
  const splitEntryRByGroup: number[] = activeGroups.map(() => destroyR);
  const baseDeltaSecByGroup: number[] = activeGroups.map((grp) =>
    Math.max(0, grp.chartSec - firstChartSec)
  );
  let s2RatioSamples: SamplePoint[] | undefined;
  let s2OverallSamples: SamplePoint[] | undefined;
  const s2RefHitT = 0.5;
  let totalSvSegs = 0;

  let stage1EndSv = 1;
  let stage1TargetEndR: number | undefined;
  let s1OverallSamples: SamplePoint[] = [];
  const stage1EventsByGroup: SynthesizedSvEventSpec[][] = activeGroups.map(() => []);
  const stage1EndSvStrByGroup: string[] = activeGroups.map(() => formatCleanNum(1, precision));
  let solvedS1: Extract<ReturnType<typeof solveStage1GivenRef>, { ok: true }> | null = null;

  const linkPrevS2 = !cfg.syncAfterFirstHit && Boolean(cfg.stage2LinkPrev);

  const solveStage2WithLinkedStart = (
    linkedOverallStartSv: number | undefined
  ): { ok: true; segs: number } | { ok: false; error: string } => {
    const s2SpacingCompiled = compileCurveOrFormula({
      mode: s2Cfg.spacingMode,
      channel: s2Cfg.spacingChannel,
      formula: s2Cfg.spacingFormula,
      overrideLeftValue: linkPrevS2 ? s1SpacingEndVal : undefined,
      alignAtT: linkPrevS2 && s2Cfg.spacingMode === 'formula' ? 0 : undefined,
      alignTargetVal: linkPrevS2 && s2Cfg.spacingMode === 'formula' ? s1SpacingEndVal : undefined,
      randomSeed: cfg.randomSeed,
      label: '击打后间距',
    });
    if (!s2SpacingCompiled.ok) {
      formulaErrors[SPACING_S2_RATIO_VAR_ID] = s2SpacingCompiled.error;
      return { ok: false, error: s2SpacingCompiled.error };
    }

    const s2OverallCompiled = compileCurveOrFormula({
      mode: s2Cfg.overallMode,
      channel: s2Cfg.overallChannel,
      formula: s2Cfg.overallFormula,
      overrideLeftValue:
        linkPrevS2 && linkedOverallStartSv !== undefined ? linkedOverallStartSv : undefined,
      alignAtT:
        linkPrevS2 && s2Cfg.overallMode === 'formula' && linkedOverallStartSv !== undefined
          ? 0
          : undefined,
      alignTargetVal:
        linkPrevS2 && s2Cfg.overallMode === 'formula' && linkedOverallStartSv !== undefined
          ? linkedOverallStartSv
          : undefined,
      randomSeed: cfg.randomSeed,
      label: '击打后整体曲线',
    });
    if (!s2OverallCompiled.ok) {
      formulaErrors[SPACING_S2_OVERALL_VAR_ID] = s2OverallCompiled.error;
      return { ok: false, error: s2OverallCompiled.error };
    }

    try {
      s2RatioSamples = buildPreviewSamples(SPACING_S2_RATIO_VAR_ID, s2SpacingCompiled.evalRaw);
      s2OverallSamples = buildPreviewSamples(SPACING_S2_OVERALL_VAR_ID, s2OverallCompiled.evalRaw);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '击打后曲线计算失败' };
    }

    const integS2Sv = buildCumSvIntegralTable((u) => s2OverallCompiled.evalRaw(u).val, stage2DurSec);
    let segsHere = 0;

    for (let g = 0; g < activeGroups.length; g++) {
      const grp = activeGroups[g];
      const postSpanRat = ratSub(grp.hitPos, splitPos);
      const postSpanSec = grp.hitSec - stage1DurSec;
      if (postSpanRat.n <= 0 || postSpanSec <= 1e-9) {
        stage2EventsByGroup[g] = [];
        splitEntryRByGroup[g] = destroyR;
        baseDeltaSecByGroup[g] = 0;
        continue;
      }

      baseDeltaSecByGroup[g] = integS2Sv(0, postSpanSec);

      const evalS2Radius = (localSec: number): number => {
        const u2 = stage2DurSec > 1e-9 ? Math.max(0, Math.min(1, localSec / stage2DurSec)) : 1;
        const s2 = s2SpacingCompiled.evalRaw(u2).val;
        return destroyR - posDir * vEff * s2 * integS2Sv(localSec, postSpanSec);
      };

      const synth2 = synthesizeRadiusTrackSegment({
        evalR: evalS2Radius,
        targetEndR: destroyR,
        spanRat: postSpanRat,
        wholeSec,
        useSvFunc,
        gridDiv,
        dirVEff: posDir * vEff,
        precision,
      });
      stage2EventsByGroup[g] = synth2.events;
      segsHere += synth2.segCount;

      const s2IntSec = computeSvStageIntegralSec(synth2.events, postSpanRat, bpm);
      splitEntryRByGroup[g] = destroyR - posDir * vEff * s2IntSec;
    }

    return { ok: true, segs: segsHere };
  };

  if (!cfg.syncAfterFirstHit) {
    if (linkPrevS2) {
      if (!isS1OverallPos || ref1DeltaAfterSplitSec <= 1e-9) {
        // Stage 1 end SV is independent of Stage 2 -> solve Note 0 first, then Stage 2 seamlessly!
        stage1TargetEndR = isS1OverallPos ? destroyR : undefined;
        const preAttempt = solveStage1GivenRef(stage1TargetEndR, 0);
        if (!preAttempt.ok) {
          formulaErrors[SPACING_S1_OVERALL_VAR_ID] = preAttempt.error;
          return makeError(preAttempt.error);
        }
        solvedS1 = preAttempt;
        const s2Res = solveStage2WithLinkedStart(preAttempt.note0EndSv);
        if (!s2Res.ok) return makeError(s2Res.error);
        totalSvSegs += s2Res.segs;
      } else {
        // Rare case: Stage 1 ref note is note #2..N + Stage 2 linked -> 3-pass fixed point
        let svStartEst = 1;
        let lastSegs = 0;
        for (let iter = 0; iter < 4; iter++) {
          const s2Res = solveStage2WithLinkedStart(svStartEst);
          if (!s2Res.ok) return makeError(s2Res.error);
          lastSegs = s2Res.segs;
          const refBaseD = baseDeltaSecByGroup[ref1GroupIdx] ?? 0;
          stage1TargetEndR = splitEntryRByGroup[ref1GroupIdx] ?? destroyR;
          const attempt = solveStage1GivenRef(stage1TargetEndR, refBaseD);
          if (!attempt.ok) {
            formulaErrors[SPACING_S1_OVERALL_VAR_ID] = attempt.error;
            return makeError(attempt.error);
          }
          solvedS1 = attempt;
          if (Math.abs(attempt.note0EndSv - svStartEst) < 1e-3) break;
          svStartEst = iter === 0 ? attempt.note0EndSv : 0.5 * svStartEst + 0.5 * attempt.note0EndSv;
        }
        totalSvSegs += lastSegs;
      }
    } else {
      const s2Res = solveStage2WithLinkedStart(undefined);
      if (!s2Res.ok) return makeError(s2Res.error);
      totalSvSegs += s2Res.segs;
    }
  }

  // 5. Solve Stage 1 (`[0, T_split]`) if not already solved above
  if (!solvedS1) {
    if (cfg.syncAfterFirstHit && isS1OverallPos && ref1DeltaAfterSplitSec > 1e-9) {
      let svOvEst = 1;
      let lastSolved: Extract<ReturnType<typeof solveStage1GivenRef>, { ok: true }> | null = null;
      for (let iter = 0; iter < 6; iter++) {
        const refBaseD = svOvEst * ref1DeltaAfterSplitSec;
        stage1TargetEndR = destroyR - posDir * vEff * s1SpacingEndVal * refBaseD;
        const attempt = solveStage1GivenRef(stage1TargetEndR, refBaseD);
        if (!attempt.ok) {
          formulaErrors[SPACING_S1_OVERALL_VAR_ID] = attempt.error;
          return makeError(attempt.error);
        }
        lastSolved = attempt;
        if (Math.abs(attempt.note0EndSv - svOvEst) < 1e-3) break;
        svOvEst = iter === 0 ? attempt.note0EndSv : 0.5 * svOvEst + 0.5 * attempt.note0EndSv;
      }
      solvedS1 = lastSolved!;
    } else {
      const refBaseD = cfg.syncAfterFirstHit ? 0 : baseDeltaSecByGroup[ref1GroupIdx] ?? 0;
      stage1TargetEndR = isS1OverallPos
        ? cfg.syncAfterFirstHit
          ? destroyR
          : splitEntryRByGroup[ref1GroupIdx] ?? destroyR
        : undefined;
      const attempt = solveStage1GivenRef(stage1TargetEndR, refBaseD);
      if (!attempt.ok) {
        formulaErrors[SPACING_S1_OVERALL_VAR_ID] = attempt.error;
        return makeError(attempt.error);
      }
      solvedS1 = attempt;
    }
  }

  stage1EndSv = solvedS1.note0EndSv;

  // True superimposed Stage-2 constant SV when synced: `s1(1) * stage1EndSv`!
  // Base separation of a single stream at `SV = stage1EndSv` is `stage1EndSv * (t_k - t_0)`,
  // scaled by `s1(tau)` in Stage 1 -> ends at `s1(1) * stage1EndSv * (t_k - t_0)` at T_split ->
  // continues at constant `SV = s1(1) * stage1EndSv` in Stage 2 with ZERO jump & 100% parity
  // with first-uncheck Stage 2 (`s2 = s1(1)`, `SV_ov2 = stage1EndSv`)!
  const syncedPostSvRaw = s1SpacingEndVal * stage1EndSv;
  const syncedPostSvStr = formatCleanNum(syncedPostSvRaw, precision);
  const syncedPostSvVal = Number(syncedPostSvStr);

  if (cfg.syncAfterFirstHit) {
    for (let g = 0; g < activeGroups.length; g++) {
      const postSpanSec = Math.max(0, activeGroups[g].hitSec - stage1DurSec);
      baseDeltaSecByGroup[g] = stage1EndSv * postSpanSec;
      splitEntryRByGroup[g] = destroyR - posDir * vEff * syncedPostSvVal * postSpanSec;
    }
  }

  try {
    s1OverallSamples = buildPreviewSamples(SPACING_S1_OVERALL_VAR_ID, solvedS1.evalS1Overall);
  } catch (err) {
    return makeError(err instanceof Error ? err.message : '击打前整体曲线计算失败');
  }

  // Synthesize Stage-1 SV for every active group `g`
  const integS1Sv = !isS1OverallPos
    ? buildCumSvIntegralTable((u) => solvedS1.evalS1Overall(u).val, stage1DurSec)
    : null;
  const ref1BaseDeltaFinal = baseDeltaSecByGroup[ref1GroupIdx] ?? 0;

  for (let g = 0; g < activeGroups.length; g++) {
    if (g === 0) {
      stage1EventsByGroup[0] = solvedS1.note0Events;
      stage1EndSvStrByGroup[0] = solvedS1.note0EndSvStr;
      totalSvSegs += solvedS1.note0Segs;
      continue;
    }

    const groupBaseDelta = baseDeltaSecByGroup[g];
    const targetSplitR = splitEntryRByGroup[g];

    const evalGroupS1R = (localSec: number): number => {
      const u1 = Math.max(0, Math.min(1, localSec / stage1DurSec));
      const s1 = s1SpacingCompiled.evalRaw(u1).val;
      if (isS1OverallPos) {
        const rRef1 = solvedS1.evalS1Overall(u1).val;
        return rRef1 - posDir * vEff * s1 * (groupBaseDelta - ref1BaseDeltaFinal);
      }
      return (
        destroyR -
        posDir * vEff * (integS1Sv!(localSec, stage1DurSec) + s1 * groupBaseDelta)
      );
    };

    const synth1 = synthesizeRadiusTrackSegment({
      evalR: evalGroupS1R,
      targetEndR: targetSplitR,
      spanRat: splitPos,
      wholeSec,
      useSvFunc,
      gridDiv,
      dirVEff: posDir * vEff,
      precision,
    });
    stage1EventsByGroup[g] = synth1.events;
    stage1EndSvStrByGroup[g] = synth1.endSvStr;
    totalSvSegs += synth1.segCount;
  }

  // 6. Separate static vs live `*V` note-category effects PER source stream (synced at `leadRat + sl.pos`)
  interface LiveNoteFxEvent {
    bodyPos: Rat;
    raw: string;
    key: string;
    transDur: Rat | null;
  }
  const streamFxTables = sourceStreams.map((st) => {
    const inheritedStaticBeforeSlot: Array<Map<string, string>> = [];
    const runningStaticFx = new Map<string, string>();
    const allLiveEvents: LiveNoteFxEvent[] = [];
    for (let i = 0; i < st.parsed.slots.length; i++) {
      const sl = st.parsed.slots[i];
      inheritedStaticBeforeSlot.push(new Map(runningStaticFx));
      for (const tg of sl.effectTags) {
        if (!tg.isNoteCategory || tg.cmdName === 'SV') continue;
        if (LIVE_V_NOTE_CMDS.has(tg.cmdName)) {
          allLiveEvents.push({
            bodyPos: ratAdd(leadRat, sl.pos),
            raw: tg.raw,
            key: extractTagKeyForState(tg.raw),
            transDur: extractLiveTransitionDurRat(tg.raw, sl.bpm),
          });
        } else {
          runningStaticFx.set(extractTagKeyForState(tg.raw), tg.raw);
        }
      }
    }
    return { inheritedStaticBeforeSlot, allLiveEvents };
  });

  // 7. Serialize every active group into its independent `@` / `@*...*@` note stream
  const streamMaxChars =
    cfg.wrapMode === 'chars' && cfg.wrapMaxCharsPerLine > 0 ? cfg.wrapMaxCharsPerLine : 0;
  const generatedStreams: string[] = [];

  const posBoundsPrefix = useStage1Bounds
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

  interface StreamBucket {
    pos: Rat;
    tags: string[];
    notes: string[];
  }

  for (let g = 0; g < activeGroups.length; g++) {
    const grp = activeGroups[g];
    const srcStream = sourceStreams[grp.streamIdx];
    const fxTbl = streamFxTables[grp.streamIdx];

    const emitSvTagForGroup = (valExpr: string): string => {
      if (cfg.targets.length === 0) {
        return grp.hasSlide && !grp.hasNonSlide
          ? `<SV*slide=${valExpr}>`
          : `<SV*${valExpr}>`;
      }
      if (cfg.targets.includes('slide') && grp.hasSlide) {
        if (cfg.targets.length === 1 || !grp.hasNonSlide) {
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

    const originBucket = getBucket(rat(0, 1));
    if (posBoundsPrefix) originBucket.tags.push(posBoundsPrefix);
    for (const staticTag of fxTbl.inheritedStaticBeforeSlot[grp.startIdx].values()) {
      originBucket.tags.push(staticTag);
    }

    // Collect Stage 1 + Stage 2 + optional post-hit restore preset SV events
    const presetSvEvents: Array<{ pos: Rat; svExpr: string }> = [];
    for (const ev of stage1EventsByGroup[g]) {
      presetSvEvents.push({ pos: ev.offset, svExpr: ev.svExpr });
    }

    let finalSvAtHitStr = stage1EndSvStrByGroup[g];
    if (ratCmp(grp.hitPos, splitPos) > 0) {
      if (cfg.syncAfterFirstHit) {
        if (stage1EndSvStrByGroup[g] !== syncedPostSvStr) {
          presetSvEvents.push({ pos: splitPos, svExpr: syncedPostSvStr });
        }
        finalSvAtHitStr = syncedPostSvStr;
      } else {
        const s2Evs = stage2EventsByGroup[g];
        for (let i = 0; i < s2Evs.length; i++) {
          const ev = s2Evs[i];
          if (
            i === 0 &&
            ev.offset.n === 0 &&
            !ev.svExpr.startsWith('(') &&
            ev.svExpr === stage1EndSvStrByGroup[g]
          ) {
            continue;
          }
          presetSvEvents.push({ pos: ratAdd(splitPos, ev.offset), svExpr: ev.svExpr });
        }
        if (s2Evs.length > 0) {
          finalSvAtHitStr = getEndingSvFromEvents(s2Evs, precision).str;
        }
      }
    }

    const restoreTargetStr = cfg.syncAfterFirstHit ? syncedPostSvStr : formatCleanNum(1, precision);
    const needPostRestore =
      (grp.lastMigratedIdx > grp.firstMigratedIdx || grp.hasDurationNote) &&
      finalSvAtHitStr !== restoreTargetStr;
    if (needPostRestore) {
      presetSvEvents.push({
        pos: ratAdd(leadRat, srcStream.parsed.slots[grp.firstMigratedIdx].pos),
        svExpr: restoreTargetStr,
      });
    }

    // Fast-path when source stream has no SV; exact multiplicative superposition when it does
    emitComposedStreamSvTags({
      presetEvents: presetSvEvents,
      sourceTimeline: srcStream.sourceSvTimeline,
      groupNotes: grp.groupNotes,
      groupHasSlide: grp.hasSlide,
      emitSvTagForGroup,
      bodyShiftRat: leadRat,
      streamOriginPos: rat(0, 1),
      streamEndPos: grp.streamEndPos,
      includeEndBoundary: grp.lastMigratedIdx > grp.firstMigratedIdx || grp.hasDurationNote,
      bpm,
      precision,
      useSvFunc,
      maxFuncDiv,
      sampleDiv,
      combineMode: cfg.sourceSvCombineMode === 'add' ? 'add' : 'multiply',
      pushTagAt: (p, tag) => {
        getBucket(p).tags.push(tag);
      },
    });

    // Synchronize ALL live `*V` note-category effects at exact `leadRat + sl.pos`
    for (const lv of fxTbl.allLiveEvents) {
      if (ratCmp(lv.bodyPos, grp.streamEndPos) > 0) continue;
      getBucket(lv.bodyPos).tags.push(lv.raw);
    }

    // Place migrated notes & static non-SV effects at exact `leadRat + sl.pos`
    for (let s = grp.startIdx; s <= grp.lastMigratedIdx; s++) {
      const sl = srcStream.parsed.slots[s];
      const part = srcStream.slotPartitions[s];
      const staticTagsHere = sl.effectTags
        .filter((t) => t.isNoteCategory && t.cmdName !== 'SV' && !LIVE_V_NOTE_CMDS.has(t.cmdName))
        .map((t) => t.raw);
      if (part.migrated.length === 0 && staticTagsHere.length === 0) {
        continue;
      }
      const b = getBucket(ratAdd(leadRat, sl.pos));
      for (const st of staticTagsHere) b.tags.push(st);
      for (const nt of part.migrated) b.notes.push(nt);
    }

    // Serialize sorted timeline buckets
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

    // Apply "变速前操作"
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

  // 8. Separator line + verbatim preserved main stream (and any preserved unmigrated overlays)
  const sepRest = encodeShortestRest(totalShiftRat, null);
  const separatorLine = `${sepRest.text} || 请将上方音符流提前放置至原谱对应位置，下方为处理后的原主音符流（已迁移符合条件的音符）`;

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
        if (bsp) edits.push({ start: bsp.start, end: bsp.end, replacement: '' });
      }
      if (sl.noteSpans.length > 0) {
        edits.push({
          start: sl.noteSpans[0].start,
          end: sl.noteSpans[0].end,
          replacement: part.remaining.join('/'),
        });
        for (let k = 1; k < sl.noteSpans.length; k++) {
          edits.push({ start: sl.noteSpans[k].start, end: sl.noteSpans[k].end, replacement: '' });
        }
      }
      if (stripNoteFx) {
        for (const tg of sl.effectTags) {
          if (tg.isNoteCategory) edits.push({ start: tg.start, end: tg.end, replacement: '' });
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
    sourceStreams[0].slotPartitions,
    stripNoteFxFromMain,
    false
  );

  const preservedOverlayBlocks: string[] = [];
  for (const ov of passthroughEmptyOverlays) {
    if (ov.trim()) preservedOverlayBlocks.push(formatNoteStreamBlock(ov, streamMaxChars));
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

  // 9. Assemble final output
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
  if (leadDurRes.inexact && !leadBeatM) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `变速时长 ${cfg.leadDurationExpr.trim()} 无法被 {${gridDiv}} 整除，已近似为 ${leadRat.d}:${leadRat.n}（${leadSec.toFixed(3)}s）`,
    });
    alphaOutputReport.hasWarnings = true;
  }

  const targetSummary = cfg.targets.length === 0 ? '全部音符' : cfg.targets.join('+');
  const stage1BeatLabel = `${splitPos.d}:${splitPos.n}`;
  const stage2BeatLabel = `${stage2DurRat.d}:${stage2DurRat.n}`;
  const postSummary = cfg.syncAfterFirstHit
    ? `击打后同步 SV=${syncedPostSvStr}`
    : `击打后独立调控 (${stage2BeatLabel})`;
  const synthSummary = useSvFunc
    ? `SV函数拟合 (≤{${maxFuncDiv}}·共${totalSvSegs}段)`
    : `离散采样 ({${sampleDiv}})`;

  const validations: Array<{ label: string; passed: boolean }> = [
    {
      label: `拆分 ${activeGroups.length} 条音符流 · 迁移 ${totalMigratedNotes} 音符`,
      passed: activeGroups.length > 0,
    },
    {
      label: `击打前 ${stage1BeatLabel} (${stage1DurSec.toFixed(2)}s) · ${postSummary}`,
      passed: true,
    },
    {
      label: `${synthSummary} · ${targetSummary}`,
      passed: true,
    },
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
    samples: s1RatioSamples,
    sampleCount: s1RatioSamples.length,
    precision,
    charCount: outputText.length,
    validations,
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: sourceReport,
    alphaOutputReport,
    hoistedBpm: bpm,
    hoistedDiv: parsed.slots[0]?.div ?? cfg.fallbackDiv,
    spacingOverallSamples: s1OverallSamples,
    spacingStage2RatioSamples: s2RatioSamples,
    spacingStage2OverallSamples: s2OverallSamples,
    spacingStage1DurSec: stage1DurSec,
    spacingStage2DurSec: stage2DurSec,
    spacingStage1EndSv: stage1EndSv,
    spacingStage1SpacingEnd: s1SpacingEndVal,
    spacingSyncedPostSv: syncedPostSvVal,
    spacingStage1TargetEndR: stage1TargetEndR,
    spacingRefHitT: s2RefHitT,
    spacingActiveNoteCount: totalMigratedNotes,
    spacingTotalDurSec: totalDurSec,
  };
}
