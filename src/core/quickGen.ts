/**
 * Quick Generate ("便捷生成") — Note Position SV Inverse-Integral Solver.
 *
 * Converts a user-authored radial position curve r(t) into a piecewise-constant
 * MajdataViewAlpha <SV*...> sequence using backward quantization error diffusion,
 * appending valid test note(s) on the final slot so the note track previews the
 * exact realized trajectory immediately.
 */

import {
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
  evaluatePiecewiseBezier,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GenerationResult,
  SamplePoint,
  WrapMode,
  formatNumericValue,
} from './generator';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  toViewNoteSpeed,
} from './noteMonitorSim';
import { analyzeAlphaOutput, findKnownAlphaTagEnd } from './alphaSyntax';
import { compileMathExpression, generateRandomSeed } from './mathExpr';
import {
  SvFuncSegment,
  buildAnglevFlipEventsForSegments,
  computeMinAbsFlippedAngle,
  emitSvFuncSegmentItems,
  fitCurveToAlphaSvFunctions,
} from './quickSvFuncFitter';

export type AppWorkspaceMode = 'template' | 'quick';
export type QuickSubFeature =
  | 'note_position'
  | 'aq_sv'
  | 'arg_sv'
  | 'spacing_sv'
  | 'hold_spectrum'
  | 'chart_organize'
  | 'beat_swap'
  | 'fake_fix';
export type QuickNoteTarget = 'tap' | 'hold' | 'star' | 'slide' | 'break' | 'each' | 'mine';
export type QuickPositionMode = 'tap' | 'hold_tail' | 'slide';

export const QUICK_NOTE_TARGETS: ReadonlyArray<{
  id: QuickNoteTarget;
  label: string;
}> = [
  { id: 'tap', label: 'Tap' },
  { id: 'hold', label: 'Hold' },
  { id: 'star', label: 'Star' },
  { id: 'slide', label: 'Slide' },
  { id: 'break', label: 'Break' },
  { id: 'each', label: 'Each' },
  { id: 'mine', label: 'Mine' },
];

export const QUICK_POS_VAR_ID = 'quick_pos';

export interface QuickPositionConfig {
  /** 'tap' = tap arrival; 'hold_tail' = Hold tail; 'slide' = normalized Slide progress (0~1) */
  positionMode: QuickPositionMode;
  bpm: number;
  div: number;
  /** Mutually exclusive with `div`: fit native MajdataAlpha `<SV*(v0,v1,dur,func)>` up to `maxFuncDiv` */
  useSvFunction: boolean;
  /** Max subdivision allowed when `useSvFunction` is enabled (shortest SV duration = maxFuncDiv:1) */
  maxFuncDiv: number;
  /** Slide mode: emit `<ANGLEV*base>` on positive SV & 180°-flipped min-abs angle on negative SV */
  flipAnglevOnNegSv: boolean;
  /** Slide mode: base angle (deg) used when SV is positive */
  flipAnglevBaseDeg: number;
  /** Slide mode: apply extra effects/notes synchronously when switching to positive SV */
  flipAnglevPosFxEnabled: boolean;
  /** Slide mode: extra single-slot effects/notes emitted on positive SV switch */
  flipAnglevPosFxText: string;
  /** Slide mode: apply extra effects/notes synchronously when switching to negative SV */
  flipAnglevNegFxEnabled: boolean;
  /** Slide mode: extra single-slot effects/notes emitted on negative SV switch */
  flipAnglevNegFxText: string;
  /** Duration expression: beat fraction like "1:1" / "2:1" or positive seconds like "1.5" */
  durationExpr: string;
  spawnRadius: number;
  destroyRadius: number;
  /** Invert CurveCard Y-axis so downward is increasing (matches falling note intuition) */
  invertYAxis: boolean;
  /** Empty array = "不指定" (global SV); non-empty = specific multi-selected note targets */
  targets: QuickNoteTarget[];
  mode: 'curve' | 'formula';
  channel: CurveChannelConfig;
  formula: string;
  /** Shift formula curve by constant C = destroyRadius - f(1) so endpoint aligns to DESTROY */
  alignFormulaEndToDestroy: boolean;
  precision: number;
  wrapMode: WrapMode;
  wrapItemsPerLine: number;
  wrapMaxCharsPerLine: number;
  wrapPreserveItems: boolean;
  randomSeed: number;
}

export interface QuickDurationResolution {
  ok: true;
  /** Number of SV slots generated (each of duration 240 / (bpm * div)) */
  svSlotCount: number;
  /** Exact unrounded slot count requested */
  exactSlots: number;
  /** True when target duration cannot be evenly divided by `div` (rounded up by 1 slot) */
  inexact: boolean;
  /** Target duration in seconds */
  targetDurationSec: number;
  /** Realized duration in seconds (`svSlotCount * slotSec`) */
  actualDurationSec: number;
  /** Realized beat label in `{div}` units, e.g. "7:4" or "16:16" */
  actualBeatLabel: string;
  /** Whether input was beat-fraction (`a:b`) vs plain seconds */
  inputKind: 'beat' | 'seconds';
}

export interface QuickDurationError {
  ok: false;
  error: string;
}

export function resolveQuickDuration(
  rawExpr: string,
  bpmRaw: number,
  divRaw: number,
  maxSlotLimit = 500
): QuickDurationResolution | QuickDurationError {
  const bpm = Math.max(1, Number(bpmRaw) || 120);
  const div = Math.max(1, Math.round(Number(divRaw) || 16));
  const slotSec = 240 / (bpm * div);
  const trimmed = rawExpr.trim().replace(/：/g, ':');
  if (!trimmed) {
    return { ok: false, error: '请输入持续时间（如 1:1、2:1 或秒数 1.5）' };
  }

  let exactSlots = 0;
  let targetDurationSec = 0;
  let inputKind: 'beat' | 'seconds' = 'beat';

  const beatMatch = trimmed.match(/^([0-9]*\.?[0-9]+)\s*:\s*([0-9]*\.?[0-9]+)$/);
  if (beatMatch) {
    const a = Number(beatMatch[1]);
    const b = Number(beatMatch[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
      return { ok: false, error: '拍数格式需为正数比值，例如 1:1、2:1、4:3' };
    }
    const wholeNotes = b / a;
    exactSlots = wholeNotes * div;
    targetDurationSec = (240 / bpm) * wholeNotes;
    inputKind = 'beat';
  } else {
    const secStr = trimmed.replace(/[sS秒]$/, '').trim();
    if (!/^[0-9]*\.?[0-9]+$/.test(secStr)) {
      return { ok: false, error: '时长格式无效，请输入如 1:1、2:1 或秒数（如 1.5）' };
    }
    const sec = Number(secStr);
    if (!Number.isFinite(sec) || sec <= 0) {
      return { ok: false, error: '持续时间必须大于 0' };
    }
    targetDurationSec = sec;
    exactSlots = sec / slotSec;
    inputKind = 'seconds';
  }

  const nearest = Math.round(exactSlots);
  const isExact = Math.abs(exactSlots - nearest) <= 1e-6;
  const rawCount = isExact ? nearest : Math.ceil(exactSlots - 1e-9);
  const clamped = Math.max(1, Math.min(maxSlotLimit, rawCount));
  const inexact = !isExact || rawCount > maxSlotLimit;
  const actualDurationSec = clamped * slotSec;

  // Reduce beat label fraction for clean display (e.g. 64:64 -> 1:1, 512:256 -> 2:1)
  let gx = Math.round(div);
  let gy = Math.round(clamped);
  while (gy !== 0) {
    const t = gx % gy;
    gx = gy;
    gy = t;
  }
  const g = gx || 1;
  const reducedBeatLabel = `${Math.round(div / g)}:${Math.round(clamped / g)}`;

  return {
    ok: true,
    svSlotCount: clamped,
    exactSlots,
    inexact,
    targetDurationSec,
    actualDurationSec,
    actualBeatLabel: reducedBeatLabel,
    inputKind,
  };
}

/** Format half-division beat duration: even div D -> (D/2):1 (e.g. 64 -> 32:1), odd D -> D:2 */
export function formatQuickHalfDivDur(rawDiv: number): string {
  const d = Math.max(2, Math.round(Number(rawDiv) || 64));
  return d % 2 === 0 ? `${d / 2}:1` : `${d}:2`;
}

/** Build the default synchronized flip effect `<ALPHA*(0,1,halfDiv,linear)>` */
export function buildDefaultSlideFlipFxText(rawDiv: number): string {
  return `<ALPHA*(0,1,${formatQuickHalfDivDur(rawDiv)},linear)>`;
}

export interface SlideFlipFxValidation {
  ok: boolean;
  error?: string;
  warning?: string;
}

/**
 * Validate single-slot synchronized effect/note input for Slide positive/negative SV switches.
 * Allows any valid Alpha `<CMD*...>` effects and/or Simai/Alpha notes,
 * but strictly forbids slot commas `,`, newlines, `{div}`, `(bpm)`, `@` stream markers, and `||` comments.
 */
export function validateSlideFlipSyncEffectText(rawText: string): SlideFlipFxValidation {
  const trimmed = rawText.trim();
  if (!trimmed) return { ok: true };
  if (/[\r\n]/.test(rawText)) {
    return { ok: false, error: '不支持换行符，请保持单行输入' };
  }

  // Scan outside `<CMD*...>`, `[...]`, and `|*...*|` to ensure:
  // 1) No slot delimiters (`,`), timing/stream directives (`{...}`, `(...)`, `@`), or `||` comments
  // 2) Notes appear ONLY at the end (no `<CMD*...>` tag may appear after a note token)
  const len = trimmed.length;
  let i = 0;
  let seenNoteContent = false;
  while (i < len) {
    const ch = trimmed[i];
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '|' && trimmed[i + 1] === '*') {
      const end = trimmed.indexOf('*|', i + 2);
      if (end === -1) {
        return { ok: false, error: '块注释 "|*" 未闭合' };
      }
      i = end + 2;
      continue;
    }
    if (ch === '|' && trimmed[i + 1] === '|') {
      return { ok: false, error: '不允许包含行注释 “||”，以免注释掉同槽后续内容' };
    }
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(trimmed, i);
      if (close !== -1) {
        if (seenNoteContent) {
          return {
            ok: false,
            error: '音符必须位于效果指令末尾，不允许在音符后继续写效果指令',
          };
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === '[') {
      let depth = 0;
      let close = -1;
      for (let k = i; k < len; k++) {
        if (trimmed[k] === '[') depth++;
        else if (trimmed[k] === ']') {
          depth--;
          if (depth === 0) {
            close = k;
            break;
          }
        }
      }
      if (close !== -1) {
        seenNoteContent = true;
        i = close + 1;
        continue;
      }
    }
    if (ch === ',') {
      return { ok: false, error: '不允许包含槽位逗号 “,”，请仅填写单槽内的效果指令或音符' };
    }
    if (ch === '{' || ch === '}') {
      return { ok: false, error: '不允许包含分音记号 “{...}”，请仅填写单槽内的效果指令或音符' };
    }
    if (ch === '(' || ch === ')') {
      return { ok: false, error: '不允许包含 BPM 记号 “(...)”，请仅填写单槽内的效果指令或音符' };
    }
    if (ch === '@') {
      return { ok: false, error: '不允许包含音符流或段落标记 “@”' };
    }
    seenNoteContent = true;
    i++;
  }

  const rep = analyzeAlphaOutput(`${trimmed},`);
  const firstErr = rep.issues.find((x) => x.severity === 'error');
  if (firstErr) {
    return { ok: false, error: `语法错误：${firstErr.message}` };
  }
  const firstWarn = rep.issues.find((x) => x.severity === 'warning');
  if (firstWarn) {
    return { ok: true, warning: firstWarn.message };
  }
  return { ok: true };
}

export function createDefaultQuickPositionConfig(): QuickPositionConfig {
  const defaultEasing = EASING_MAP['linear'] ?? EASINGS[0];
  const defaultFlipFx = buildDefaultSlideFlipFxText(512);
  return {
    positionMode: 'tap',
    bpm: 120,
    div: 64,
    useSvFunction: true,
    maxFuncDiv: 512,
    flipAnglevOnNegSv: false,
    flipAnglevBaseDeg: 0,
    flipAnglevPosFxEnabled: false,
    flipAnglevPosFxText: defaultFlipFx,
    flipAnglevNegFxEnabled: false,
    flipAnglevNegFxText: defaultFlipFx,
    durationExpr: '1:1',
    spawnRadius: DEFAULT_SPAWN_RADIUS,
    destroyRadius: DEFAULT_DESTROY_RADIUS,
    invertYAxis: false,
    targets: [],
    mode: 'curve',
    channel: {
      easingId: defaultEasing.id,
      power: 2,
      leftValue: DEFAULT_SPAWN_RADIUS,
      rightValue: DEFAULT_DESTROY_RADIUS,
      useBezierEdit: false,
      bezierAnchors: createAnchorsFromEasing(defaultEasing, 2),
    },
    formula: `${DEFAULT_SPAWN_RADIUS} + (${DEFAULT_DESTROY_RADIUS} - ${DEFAULT_SPAWN_RADIUS}) * t`,
    alignFormulaEndToDestroy: false,
    precision: 3,
    wrapMode: 'items',
    wrapItemsPerLine: 4,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
    randomSeed: generateRandomSeed(),
  };
}

export function areQuickPositionConfigsEqualIgnoringSeed(
  a: QuickPositionConfig,
  b: QuickPositionConfig,
  hsA = 7.5,
  hsB = 7.5
): boolean {
  if (Math.abs(hsA - hsB) > 1e-6) return false;
  const norm = (c: QuickPositionConfig) => ({
    ...c,
    randomSeed: 0,
    durationExpr: c.durationExpr.trim().replace(/：/g, ':'),
  });
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

export function cloneQuickPositionConfig(cfg: QuickPositionConfig): QuickPositionConfig {
  const base = createDefaultQuickPositionConfig();
  const ch = cfg.channel ?? base.channel;
  return {
    ...base,
    ...cfg,
    targets: Array.isArray(cfg.targets) ? [...cfg.targets] : [...base.targets],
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

export function toggleQuickTarget(
  current: QuickNoteTarget[],
  clicked: 'global' | QuickNoteTarget
): QuickNoteTarget[] {
  if (clicked === 'global') return [];
  const next = new Set(current);
  if (next.has(clicked)) {
    next.delete(clicked);
  } else {
    next.add(clicked);
  }
  return QUICK_NOTE_TARGETS.map((t) => t.id).filter((id) => next.has(id));
}

function formatCleanNumber(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Math.round(v * 10000) / 10000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/**
 * Compute the additive constant C = destroyRadius - r(1) needed to shift a
 * formula-mode position curve so its endpoint aligns seamlessly to DESTROY.
 */
export function computeQuickFormulaAlignOffset(
  formula: string,
  destroyRadius: number,
  randomSeed: number
): number | null {
  const compiled = compileMathExpression(formula, { allowedVars: ['t'] });
  if (!compiled.ok) return null;
  try {
    const endVal = compiled.evaluate({ t: 1 }, randomSeed);
    if (!Number.isFinite(endVal)) return null;
    const destroyR = Number.isFinite(destroyRadius)
      ? Math.max(-4.8, Math.min(4.8, destroyRadius))
      : DEFAULT_DESTROY_RADIUS;
    const offset = destroyR - endVal;
    return Number.isFinite(offset) ? offset : null;
  } catch {
    return null;
  }
}

export function formatAlignOffsetGhost(offset: number | null): string | null {
  if (offset === null || !Number.isFinite(offset)) return null;
  const rounded = Math.round(offset * 10000) / 10000;
  const norm = Object.is(rounded, -0) || Math.abs(rounded) < 1e-6 ? 0 : rounded;
  return norm >= 0 ? `+${norm}` : `-${Math.abs(norm)}`;
}

/** Build valid test note(s) for the final slot so every chosen target type activates cleanly */
export function buildQuickTestNotes(targets: QuickNoteTarget[]): string {
  if (targets.length === 0) return '1';
  if (targets.length === 1) {
    switch (targets[0]) {
      case 'tap':
        return '1';
      case 'hold':
        return '1h[8:1]';
      case 'star':
        return '1$';
      case 'slide':
        return '1-5[8:1]';
      case 'break':
        return '1b';
      case 'each':
        return '1/2';
      case 'mine':
        return '1m';
    }
  }
  const tokens: string[] = [];
  let btn = 1;
  const nextBtn = () => {
    const b = ((btn - 1) % 8) + 1;
    btn++;
    return b;
  };
  for (const tg of targets) {
    if (tg === 'tap') tokens.push(`${nextBtn()}`);
    else if (tg === 'hold') tokens.push(`${nextBtn()}h[8:1]`);
    else if (tg === 'star') tokens.push(`${nextBtn()}$`);
    else if (tg === 'slide') {
      const b = nextBtn();
      tokens.push(`${b}-${((b + 3) % 8) + 1}[8:1]`);
    } else if (tg === 'break') tokens.push(`${nextBtn()}b`);
    else if (tg === 'mine') tokens.push(`${nextBtn()}m`);
    else if (tg === 'each') {
      tokens.push(`${nextBtn()}`);
    }
  }
  if (targets.includes('each') && tokens.length < 2) {
    tokens.push(`${nextBtn()}`);
  }
  return tokens.join('/');
}

function wrapSlots(
  items: string[],
  wrapMode: WrapMode,
  itemsPerLine: number,
  maxCharsPerLine: number,
  preserveItems = true
): string {
  if (items.length === 0) return '';
  if (wrapMode === 'items' && itemsPerLine > 0) {
    const lines: string[] = [];
    for (let i = 0; i < items.length; i += itemsPerLine) {
      lines.push(items.slice(i, i + itemsPerLine).join(''));
    }
    return lines.join('\n');
  }
  if (wrapMode === 'chars' && maxCharsPerLine > 0) {
    if (!preserveItems) {
      const joined = items.join('');
      const lines: string[] = [];
      for (let i = 0; i < joined.length; i += maxCharsPerLine) {
        lines.push(joined.slice(i, i + maxCharsPerLine));
      }
      return lines.join('\n');
    }
    const lines: string[] = [];
    let cur = '';
    for (const item of items) {
      if (cur.length > 0 && cur.length + item.length > maxCharsPerLine) {
        lines.push(cur);
        cur = item;
      } else {
        cur += item;
      }
    }
    if (cur.length > 0) lines.push(cur);
    return lines.join('\n');
  }
  return items.join('');
}

/** Format the leading `{4}1-5[...],` test Slide note for Slide position mode. */
export function formatSlideHeaderNote(
  durRes: QuickDurationResolution,
  rawExpr: string,
  bpm: number
): string {
  const cleaned = rawExpr.trim().replace(/：/g, ':');
  if (durRes.inputKind === 'beat') {
    return `{4}1-5[${cleaned}],`;
  }
  // Check if seconds duration matches a clean integer beat ratio den:num at this BPM
  const wholeNotes = durRes.targetDurationSec / (240 / bpm);
  const cleanDens = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
  for (const den of cleanDens) {
    const num = Math.round(wholeNotes * den);
    if (num >= 1 && Math.abs(wholeNotes * den - num) < 1e-5) {
      let a = den;
      let b = num;
      while (b !== 0) {
        const t = a % b;
        a = b;
        b = t;
      }
      return `{4}1-5[${Math.round(den / a)}:${Math.round(num / a)}],`;
    }
  }
  // Inexact seconds -> use `waitSec##durSec` (1 beat = 60/bpm matches the leading `{4},`)
  const waitSec = 60 / bpm;
  return `{4}1-5[${formatCleanNumber(waitSec)}##${formatCleanNumber(durRes.targetDurationSec)}],`;
}

export function generateQuickPositionResult(
  qcfg: QuickPositionConfig,
  baseRingSpeed = 7.5
): GenerationResult {
  const bpm = Math.max(1, Number(qcfg.bpm) || 120);
  const useSvFunc = Boolean(qcfg.useSvFunction);
  const isHoldTail = qcfg.positionMode === 'hold_tail';
  const isSlide = qcfg.positionMode === 'slide';
  const maxFuncDiv = Math.max(4, Math.min(4096, Math.round(Number(qcfg.maxFuncDiv) || 512)));
  const div = useSvFunc ? maxFuncDiv : Math.max(1, Math.round(Number(qcfg.div) || 16));
  const spawnR = Number.isFinite(qcfg.spawnRadius)
    ? Math.max(-4.8, Math.min(4.8, qcfg.spawnRadius))
    : DEFAULT_SPAWN_RADIUS;
  const destroyR = Number.isFinite(qcfg.destroyRadius)
    ? Math.max(-4.8, Math.min(4.8, qcfg.destroyRadius))
    : DEFAULT_DESTROY_RADIUS;
  const precision = Math.max(0, Math.min(6, Math.round(qcfg.precision)));
  const dt = 240 / (bpm * div);
  const vEff = toViewNoteSpeed(baseRingSpeed);
  const dir = Math.abs(destroyR - spawnR) <= 1e-6 ? 1 : Math.sign(destroyR - spawnR);

  const formulaErrors: Record<string, string> = {};
  const makeErrorResult = (msg: string, sampleCount = 16): GenerationResult => ({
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
    alphaTemplateReport: null,
    alphaOutputReport: null,
    hoistedBpm: bpm,
    hoistedDiv: div,
  });

  const durRes = resolveQuickDuration(
    qcfg.durationExpr,
    bpm,
    div,
    useSvFunc ? 65536 : 500
  );
  if (!durRes.ok) {
    return makeErrorResult(durRes.error);
  }
  const K = durRes.svSlotCount;

  let compiledExpr: ReturnType<typeof compileMathExpression> | null = null;
  let formulaAlignOffset = 0;
  if (qcfg.mode === 'formula') {
    compiledExpr = compileMathExpression(qcfg.formula, { allowedVars: ['t'] });
    if (!compiledExpr.ok) {
      formulaErrors[QUICK_POS_VAR_ID] = compiledExpr.error;
      return makeErrorResult(`位置曲线公式有误：${compiledExpr.error}`, Math.min(K + 1, 129));
    }
    if (!isSlide && qcfg.alignFormulaEndToDestroy) {
      try {
        const endVal = compiledExpr.evaluate({ t: 1 }, qcfg.randomSeed);
        if (!Number.isFinite(endVal)) {
          const msg = '计算结果超出数值范围';
          formulaErrors[QUICK_POS_VAR_ID] = msg;
          return makeErrorResult(`位置曲线公式计算失败：${msg}`, Math.min(K + 1, 129));
        }
        formulaAlignOffset = destroyR - endVal;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '公式求值错误';
        formulaErrors[QUICK_POS_VAR_ID] = msg;
        return makeErrorResult(`位置曲线公式计算失败：${msg}`, Math.min(K + 1, 129));
      }
    }
  }

  const easing = EASING_MAP[qcfg.channel.easingId] ?? EASINGS[0];
  const evalRadiusAt = (t: number): { rVal: number; raw: number } => {
    if (!isSlide && t >= 1 - 1e-9) {
      return {
        rVal: destroyR,
        raw: qcfg.mode === 'formula' ? destroyR : 1,
      };
    }
    if (qcfg.mode === 'formula' && compiledExpr && compiledExpr.ok) {
      const evVal = compiledExpr.evaluate({ t }, qcfg.randomSeed);
      if (!Number.isFinite(evVal)) {
        throw new Error('计算结果超出数值范围');
      }
      const rVal = evVal + formulaAlignOffset;
      return { rVal, raw: rVal };
    }
    const raw = qcfg.channel.useBezierEdit
      ? evaluatePiecewiseBezier(qcfg.channel.bezierAnchors, t)
      : easing.fn(t, qcfg.channel.power);
    const endVal = isSlide ? qcfg.channel.rightValue : destroyR;
    return {
      rVal: qcfg.channel.leftValue + (endVal - qcfg.channel.leftValue) * raw,
      raw,
    };
  };

  // Sample points for CurveCard display (capped to 96 points in SV-function mode for crisp performance)
  const sampleSteps = useSvFunc ? Math.min(K, 96) : K;
  const samples: SamplePoint[] = [];
  for (let i = 0; i <= sampleSteps; i++) {
    const t = sampleSteps === 0 ? 1 : i / sampleSteps;
    let res: { rVal: number; raw: number };
    try {
      res = evalRadiusAt(t);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '公式求值错误';
      formulaErrors[QUICK_POS_VAR_ID] = msg;
      return makeErrorResult(`位置曲线公式计算失败：${msg}`, sampleSteps + 1);
    }
    samples.push({
      index: i,
      t,
      rawMap: { [QUICK_POS_VAR_ID]: res.raw },
      valMap: { [QUICK_POS_VAR_ID]: res.rVal },
      rgbMap: {},
    });
  }

  const targets = qcfg.targets;
  const emitCmd = (cmd: string, valStr: string): string => {
    if (targets.length === 0) return `<${cmd}*${valStr}>`;
    return `<${cmd}*${targets.map((tg) => `${tg}=${valStr}`).join(',')}>`;
  };

  let prefixTags = '';
  if (!isSlide) {
    if (Math.abs(spawnR - DEFAULT_SPAWN_RADIUS) > 1e-4) {
      prefixTags += emitCmd('SPAWN', formatCleanNumber(spawnR));
    }
    if (Math.abs(destroyR - DEFAULT_DESTROY_RADIUS) > 1e-4) {
      prefixTags += emitCmd('DESTROY', formatCleanNumber(destroyR));
    }
  }

  const buildHoldTailNote = (): string => {
    const durTag = `[${durRes.actualBeatLabel}]`;
    if (targets.includes('each')) return `1h${durTag}/2h${durTag}`;
    if (targets.includes('break')) return `1bh${durTag}`;
    if (targets.includes('mine')) return `1mh${durTag}`;
    return `1h${durTag}`;
  };

  const holdTailNote = isHoldTail ? buildHoldTailNote() : '';
  let items: string[];
  let svCountLabel: string;
  let outputText: string;

  if (isSlide) {
    const slideHeaderNote = formatSlideHeaderNote(durRes, qcfg.durationExpr, bpm);
    const flipEnabled = Boolean(qcfg.flipAnglevOnNegSv);
    const baseAngleDeg = Number.isFinite(qcfg.flipAnglevBaseDeg) ? qcfg.flipAnglevBaseDeg : 0;
    const posFxEnabled = flipEnabled && Boolean(qcfg.flipAnglevPosFxEnabled);
    const negFxEnabled = flipEnabled && Boolean(qcfg.flipAnglevNegFxEnabled);
    const posFxText = posFxEnabled ? (qcfg.flipAnglevPosFxText ?? '').trim() : '';
    const negFxText = negFxEnabled ? (qcfg.flipAnglevNegFxText ?? '').trim() : '';

    if (posFxEnabled && posFxText) {
      const posCheck = validateSlideFlipSyncEffectText(posFxText);
      if (!posCheck.ok) {
        return makeErrorResult(`切换为正流速同步效果有误：${posCheck.error}`, sampleSteps + 1);
      }
    }
    if (negFxEnabled && negFxText) {
      const negCheck = validateSlideFlipSyncEffectText(negFxText);
      if (!negCheck.ok) {
        return makeErrorResult(`切换为负流速同步效果有误：${negCheck.error}`, sampleSteps + 1);
      }
    }

    if (useSvFunc) {
      const p0 = samples[0]?.valMap[QUICK_POS_VAR_ID] ?? 0;
      const p1 = samples[samples.length - 1]?.valMap[QUICK_POS_VAR_ID] ?? 1;
      const allSegments: SvFuncSegment[] = [];
      const innerStart = Math.abs(p0) > 1e-4 && K >= 3 ? 1 : 0;
      const innerEnd = Math.abs(p1 - 1) > 1e-4 && K - innerStart >= 2 ? K - 1 : K;

      if (innerStart === 1) {
        allSegments.push({
          startTick: 0,
          endTick: 1,
          v0: p0 * K,
          v1: p0 * K,
          funcName: 'const',
          durDen: maxFuncDiv,
          durNum: 1,
        });
      }

      const innerTicks = innerEnd - innerStart;
      if (innerTicks >= 1) {
        let fitted: ReturnType<typeof fitCurveToAlphaSvFunctions>;
        try {
          fitted = fitCurveToAlphaSvFunctions({
            evalR: (uInner) => {
              if (uInner <= 1e-9) return innerStart === 0 ? 0 : p0;
              if (uInner >= 1 - 1e-9) return innerEnd === K ? 1 : p1;
              return evalRadiusAt((innerStart + uInner * innerTicks) / K).rVal;
            },
            totalTicks: innerTicks,
            maxFuncDiv,
            totalDurSec: durRes.actualDurationSec * (innerTicks / K),
            dirVEff: 1 / durRes.actualDurationSec,
            precision,
            tolerance: 0.006,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'SV 函数拟合失败';
          formulaErrors[QUICK_POS_VAR_ID] = msg;
          return makeErrorResult(`位置曲线公式计算失败：${msg}`, sampleSteps + 1);
        }
        for (const seg of fitted.segments) {
          allSegments.push({
            ...seg,
            startTick: seg.startTick + innerStart,
            endTick: seg.endTick + innerStart,
          });
        }
      }

      if (innerEnd === K - 1) {
        allSegments.push({
          startTick: K - 1,
          endTick: K,
          v0: (1 - p1) * K,
          v1: (1 - p1) * K,
          funcName: 'const',
          durDen: maxFuncDiv,
          durNum: 1,
        });
      }

      const extraTagsAtTick = flipEnabled
        ? buildAnglevFlipEventsForSegments(
            allSegments,
            baseAngleDeg,
            precision,
            posFxText,
            negFxText
          )
        : undefined;

      items = emitSvFuncSegmentItems({
        segments: allSegments,
        maxFuncDiv,
        precision,
        emitSvTag: (valExpr) => emitCmd('SV', valExpr),
        leadingPrefix: '',
        extraTagsAtTick,
      });
      svCountLabel = `${allSegments.length}段SV函数 (≤{${maxFuncDiv}})`;

      const body = wrapSlots(
        items,
        qcfg.wrapMode,
        qcfg.wrapItemsPerLine,
        qcfg.wrapMaxCharsPerLine,
        qcfg.wrapPreserveItems
      );
      outputText = `(${formatCleanNumber(bpm)})\n${slideHeaderNote}\n${body}`;
    } else {
      // Discrete normalized Slide SV solver: integral S_total = D so progress(t) = S(t) / S_total = P(t)
      const effSlots =
        durRes.inexact && durRes.exactSlots > 0.5 && durRes.exactSlots < K
          ? durRes.exactSlots
          : K;
      const weights: number[] = new Array(K);
      for (let k = 0; k < K; k++) {
        if (k < K - 1) {
          weights[k] = 1 / effSlots;
        } else {
          weights[k] = Math.max(0.05 / effSlots, (effSlots - (K - 1)) / effSlots);
        }
      }

      const targetP: number[] = new Array(K + 1);
      targetP[0] = 0;
      for (let k = 1; k < K; k++) {
        const t = Math.min(1, k / effSlots);
        try {
          targetP[k] = evalRadiusAt(t).rVal;
        } catch {
          targetP[k] = samples[k]?.valMap[QUICK_POS_VAR_ID] ?? t;
        }
      }
      targetP[K] = 1;

      const svStrs: string[] = new Array(K);
      const svNums: number[] = new Array(K);
      let simP = 0;
      for (let k = 0; k < K; k++) {
        const nextTarget = k === K - 1 ? 1 : targetP[k + 1];
        const rawSv = (nextTarget - simP) / weights[k];
        const svStr = formatNumericValue(rawSv, precision);
        const qSv = Number(svStr);
        const usedSv = Number.isFinite(qSv) ? qSv : rawSv;
        svStrs[k] = svStr;
        svNums[k] = usedSv;
        simP += usedSv * weights[k];
      }

      const posAnglev = `<ANGLEV*${formatCleanNumber(baseAngleDeg)}>`;
      const negAnglev = `<ANGLEV*${formatCleanNumber(computeMinAbsFlippedAngle(baseAngleDeg))}>`;
      let lastSign: -1 | 0 | 1 = 0;

      items = [];
      for (let k = 0; k < K; k++) {
        let flipSuffix = '';
        if (flipEnabled) {
          if (svNums[k] > 1e-7 && lastSign !== 1) {
            flipSuffix = `${posAnglev}${posFxText}`;
            lastSign = 1;
          } else if (svNums[k] < -1e-7 && lastSign !== -1) {
            flipSuffix = `${negAnglev}${negFxText}`;
            lastSign = -1;
          }
        }
        items.push(`${emitCmd('SV', svStrs[k])}${flipSuffix},`);
      }
      svCountLabel = `${K}项SV`;

      const body = wrapSlots(
        items,
        qcfg.wrapMode,
        qcfg.wrapItemsPerLine,
        qcfg.wrapMaxCharsPerLine,
        qcfg.wrapPreserveItems
      );
      outputText = `(${formatCleanNumber(bpm)})\n${slideHeaderNote}\n{${div}}${body}`;
    }
  } else if (useSvFunc) {
    let fitted: ReturnType<typeof fitCurveToAlphaSvFunctions>;
    try {
      fitted = fitCurveToAlphaSvFunctions({
        evalR: (t) => evalRadiusAt(t).rVal,
        totalTicks: K,
        maxFuncDiv,
        totalDurSec: durRes.actualDurationSec,
        dirVEff: dir * vEff,
        precision,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SV 函数拟合失败';
      formulaErrors[QUICK_POS_VAR_ID] = msg;
      return makeErrorResult(`位置曲线公式计算失败：${msg}`, sampleSteps + 1);
    }

    items = emitSvFuncSegmentItems({
      segments: fitted.segments,
      maxFuncDiv,
      precision,
      emitSvTag: (valExpr) => emitCmd('SV', valExpr),
      leadingPrefix: prefixTags,
      leadingNoteOnSlot0: isHoldTail ? holdTailNote : undefined,
    });
    svCountLabel = `${fitted.segments.length}段SV函数 (≤{${maxFuncDiv}})`;

    const body = wrapSlots(
      items,
      qcfg.wrapMode,
      qcfg.wrapItemsPerLine,
      qcfg.wrapMaxCharsPerLine,
      qcfg.wrapPreserveItems
    );
    const needsSepNewline =
      (qcfg.wrapMode === 'items' && qcfg.wrapItemsPerLine > 0) ||
      (qcfg.wrapMode === 'chars' && qcfg.wrapMaxCharsPerLine > 0);
    if (isHoldTail) {
      outputText = `(${formatCleanNumber(bpm)})\n${body}`;
    } else {
      const testNotes = buildQuickTestNotes(targets);
      outputText = `(${formatCleanNumber(bpm)})\n${body}${needsSepNewline ? '\n' : ''}${testNotes},`;
    }
  } else {
    const targetR: number[] = new Array(K + 1);
    for (let i = 0; i <= K; i++) {
      targetR[i] = samples[i]?.valMap[QUICK_POS_VAR_ID] ?? destroyR;
    }
    targetR[K] = destroyR;

    // Backward quantization error diffusion across K SV slots (zero cumulative drift)
    const svValues: string[] = new Array(K);
    const denom = dir * vEff * dt;
    let nextActualR = destroyR;
    for (let k = K - 1; k >= 0; k--) {
      const neededDelta = nextActualR - targetR[k];
      const rawSv = Math.abs(denom) > 1e-9 ? neededDelta / denom : 1;
      const svStr = formatNumericValue(rawSv, precision);
      const quantizedSv = Number(svStr);
      svValues[k] = svStr;
      nextActualR -= denom * (Number.isFinite(quantizedSv) ? quantizedSv : rawSv);
    }

    items = [];
    for (let k = 0; k < K; k++) {
      const svTag = emitCmd('SV', svValues[k]);
      const noteOnZero = k === 0 && isHoldTail ? holdTailNote : '';
      items.push(`${k === 0 ? prefixTags : ''}${svTag}${noteOnZero},`);
    }
    svCountLabel = `${K}项SV`;

    const body = wrapSlots(
      items,
      qcfg.wrapMode,
      qcfg.wrapItemsPerLine,
      qcfg.wrapMaxCharsPerLine,
      qcfg.wrapPreserveItems
    );
    const needsSepNewline =
      (qcfg.wrapMode === 'items' && qcfg.wrapItemsPerLine > 0) ||
      (qcfg.wrapMode === 'chars' && qcfg.wrapMaxCharsPerLine > 0);
    if (isHoldTail) {
      outputText = `(${formatCleanNumber(bpm)})\n{${div}}${body}`;
    } else {
      const testNotes = buildQuickTestNotes(targets);
      outputText = `(${formatCleanNumber(bpm)})\n{${div}}${body}${needsSepNewline ? '\n' : ''}${testNotes},`;
    }
  }

  const alphaOutputReport = analyzeAlphaOutput(outputText);
  if (isSlide && !targets.includes('slide')) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: 'Slide 模式的 SV 必须包含 slide 类型指定才会生效，当前未勾选 Slide',
    });
    alphaOutputReport.hasWarnings = true;
  }
  if (durRes.inexact) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `指定时长 ${qcfg.durationExpr.trim()} 无法被 ${div} 分音整除，已向上取整为 ${durRes.actualBeatLabel}（${durRes.actualDurationSec.toFixed(3)}s），结果可能存在偏差`,
    });
    alphaOutputReport.hasWarnings = true;
  }

  const targetSummary = targets.length === 0 ? '全局' : targets.join('+');
  const curveSummary =
    qcfg.mode === 'formula'
      ? `位置公式`
      : qcfg.channel.useBezierEdit
      ? `自由贝塞尔`
      : `${easing.indexLabel}.${easing.name}`;

  return {
    ok: true,
    allValid: true,
    formulaErrors: {},
    outputText,
    renderedChunks: items,
    samples,
    sampleCount: samples.length,
    precision,
    charCount: outputText.length,
    validations: [
      { label: `${isSlide ? 'Slide' : isHoldTail ? 'Hold尾判' : 'Tap'} · ${durRes.actualBeatLabel} (${durRes.actualDurationSec.toFixed(2)}s)`, passed: true },
      { label: `曲线: ${curveSummary}`, passed: true },
      { label: `对象: ${targetSummary} · ${svCountLabel}`, passed: true },
    ],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport,
    hoistedBpm: bpm,
    hoistedDiv: div,
  };
}
