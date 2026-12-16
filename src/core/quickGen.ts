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
import { analyzeAlphaOutput } from './alphaSyntax';
import { compileMathExpression, generateRandomSeed } from './mathExpr';

export type AppWorkspaceMode = 'template' | 'quick';
export type QuickSubFeature = 'note_position' | 'aq_sv' | 'chart_organize';
export type QuickNoteTarget = 'tap' | 'hold' | 'star' | 'break' | 'each' | 'mine';

export const QUICK_NOTE_TARGETS: ReadonlyArray<{
  id: QuickNoteTarget;
  label: string;
}> = [
  { id: 'tap', label: 'Tap' },
  { id: 'hold', label: 'Hold' },
  { id: 'star', label: 'Star' },
  { id: 'break', label: 'Break' },
  { id: 'each', label: 'Each' },
  { id: 'mine', label: 'Mine' },
];

export const QUICK_POS_VAR_ID = 'quick_pos';

export interface QuickPositionConfig {
  bpm: number;
  div: number;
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
  divRaw: number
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
  const clamped = Math.max(1, Math.min(500, rawCount));
  const inexact = !isExact || rawCount > 500;
  const actualDurationSec = clamped * slotSec;

  return {
    ok: true,
    svSlotCount: clamped,
    exactSlots,
    inexact,
    targetDurationSec,
    actualDurationSec,
    actualBeatLabel: `${div}:${clamped}`,
    inputKind,
  };
}

export function createDefaultQuickPositionConfig(): QuickPositionConfig {
  const defaultEasing = EASING_MAP['linear'] ?? EASINGS[0];
  return {
    bpm: 120,
    div: 64,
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
  return {
    ...cfg,
    targets: [...cfg.targets],
    channel: {
      ...cfg.channel,
      bezierAnchors: cfg.channel.bezierAnchors.map((a) => ({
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
    else if (tg === 'break') tokens.push(`${nextBtn()}b`);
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

export function generateQuickPositionResult(
  qcfg: QuickPositionConfig,
  baseRingSpeed = 7.5
): GenerationResult {
  const bpm = Math.max(1, Number(qcfg.bpm) || 120);
  const div = Math.max(1, Math.round(Number(qcfg.div) || 16));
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

  const durRes = resolveQuickDuration(qcfg.durationExpr, bpm, div);
  if (!durRes.ok) {
    return makeErrorResult(durRes.error);
  }
  const K = durRes.svSlotCount; // K SV slots + 1 final test-note slot at judgeTime = K * dt

  let compiledExpr: ReturnType<typeof compileMathExpression> | null = null;
  let formulaAlignOffset = 0;
  if (qcfg.mode === 'formula') {
    compiledExpr = compileMathExpression(qcfg.formula, { allowedVars: ['t'] });
    if (!compiledExpr.ok) {
      formulaErrors[QUICK_POS_VAR_ID] = compiledExpr.error;
      return makeErrorResult(`位置曲线公式有误：${compiledExpr.error}`, K + 1);
    }
    if (qcfg.alignFormulaEndToDestroy) {
      try {
        const endVal = compiledExpr.evaluate({ t: 1 }, qcfg.randomSeed);
        if (!Number.isFinite(endVal)) {
          const msg = '计算结果超出数值范围';
          formulaErrors[QUICK_POS_VAR_ID] = msg;
          return makeErrorResult(`位置曲线公式计算失败：${msg}`, K + 1);
        }
        formulaAlignOffset = destroyR - endVal;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '公式求值错误';
        formulaErrors[QUICK_POS_VAR_ID] = msg;
        return makeErrorResult(`位置曲线公式计算失败：${msg}`, K + 1);
      }
    }
  }

  const easing = EASING_MAP[qcfg.channel.easingId] ?? EASINGS[0];
  const targetR: number[] = new Array(K + 1);
  const samples: SamplePoint[] = [];

  for (let i = 0; i <= K; i++) {
    const t = K === 0 ? 1 : i / K;
    let rVal = destroyR;
    let raw = t;

    if (qcfg.mode === 'formula' && compiledExpr && compiledExpr.ok) {
      let evVal = NaN;
      try {
        evVal = compiledExpr.evaluate({ t }, qcfg.randomSeed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '公式求值错误';
        formulaErrors[QUICK_POS_VAR_ID] = msg;
        return makeErrorResult(`位置曲线公式计算失败：${msg}`, K + 1);
      }
      if (!Number.isFinite(evVal)) {
        const msg = '计算结果超出数值范围';
        formulaErrors[QUICK_POS_VAR_ID] = msg;
        return makeErrorResult(`位置曲线公式计算失败：${msg}`, K + 1);
      }
      rVal = evVal + formulaAlignOffset;
      raw = rVal;
    } else {
      raw = qcfg.channel.useBezierEdit
        ? evaluatePiecewiseBezier(qcfg.channel.bezierAnchors, t)
        : easing.fn(t, qcfg.channel.power);
      // Endpoint is strictly locked to DESTROY in Note Position Control mode
      rVal = qcfg.channel.leftValue + (destroyR - qcfg.channel.leftValue) * raw;
    }

    targetR[i] = rVal;
    samples.push({
      index: i,
      t,
      rawMap: { [QUICK_POS_VAR_ID]: raw },
      valMap: { [QUICK_POS_VAR_ID]: rVal },
      rgbMap: {},
    });
  }

  // Physical boundary condition: in MajdataViewAlpha, a note ALWAYS arrives at DESTROY at t = judgeTime (i = K).
  // Anchoring the backward solver to `destroyR` (never an arbitrary formula endpoint `targetR[K]`)
  // prevents global radial offset drift for formulas such as `1.225 + (4.8 - 1.225) * RAND()`.
  targetR[K] = destroyR;
  if (samples.length > K) {
    samples[K] = {
      ...samples[K],
      rawMap: {
        [QUICK_POS_VAR_ID]: qcfg.mode === 'formula' ? destroyR : samples[K].rawMap[QUICK_POS_VAR_ID],
      },
      valMap: { [QUICK_POS_VAR_ID]: destroyR },
    };
  }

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

  const targets = qcfg.targets;
  const emitCmd = (cmd: string, valStr: string): string => {
    if (targets.length === 0) return `<${cmd}*${valStr}>`;
    return `<${cmd}*${targets.map((tg) => `${tg}=${valStr}`).join(',')}>`;
  };

  let prefixTags = '';
  if (Math.abs(spawnR - DEFAULT_SPAWN_RADIUS) > 1e-4) {
    prefixTags += emitCmd('SPAWN', formatCleanNumber(spawnR));
  }
  if (Math.abs(destroyR - DEFAULT_DESTROY_RADIUS) > 1e-4) {
    prefixTags += emitCmd('DESTROY', formatCleanNumber(destroyR));
  }

  const items: string[] = [];
  for (let k = 0; k < K; k++) {
    const svTag = emitCmd('SV', svValues[k]);
    items.push(`${k === 0 ? prefixTags : ''}${svTag},`);
  }

  // Append valid test note(s) WITH a trailing comma after the K SV slots
  // so Simai recognizes them as a real slot (judgeTime = K * dt) and keeps the judgement flash animation intact.
  const testNotes = buildQuickTestNotes(targets);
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
  const outputText = `(${formatCleanNumber(bpm)})\n{${div}}${body}${needsSepNewline ? '\n' : ''}${testNotes},`;
  const alphaOutputReport = analyzeAlphaOutput(outputText);
  if (durRes.inexact) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `指定时长 ${qcfg.durationExpr.trim()} 无法被 ${div} 分音整除，已向上取整为 ${durRes.actualBeatLabel}（${durRes.actualDurationSec.toFixed(3)}s），结果可能存在偏差`,
    });
    alphaOutputReport.hasWarnings = true;
  }

  const targetSummary =
    targets.length === 0 ? '全局' : targets.join('+');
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
    sampleCount: K + 1,
    precision,
    charCount: outputText.length,
    validations: [
      { label: `时长: ${durRes.actualBeatLabel} (${durRes.actualDurationSec.toFixed(2)}s)`, passed: true },
      { label: `曲线: ${curveSummary}`, passed: true },
      { label: `对象: ${targetSummary} · ${K}项SV`, passed: true },
    ],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport,
    hoistedBpm: bpm,
    hoistedDiv: div,
  };
}
