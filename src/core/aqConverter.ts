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

import { analyzeAlphaOutput, findKnownAlphaTagEnd } from './alphaSyntax';
import { GenerationResult, formatNumericValue } from './generator';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  toViewNoteSpeed,
} from './noteMonitorSim';
import { QuickNoteTarget } from './quickGen';

export type AqSpacingMode = 'uniform' | 'proportional';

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
  /** Decimal digits for generated SV values */
  precision: number;
  /** Empty = global <SV*...>; non-empty = combined multi-target <SV*tap=...,hold=...> */
  targets: QuickNoteTarget[];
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
    precision: 2,
    targets: [],
    restoreSvAtEnd: false,
    wrapPerNote: false,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
  };
}

export function cloneAqConvertConfig(cfg: AqConvertConfig): AqConvertConfig {
  return {
    ...cfg,
    targets: [...cfg.targets],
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
  hadNewlineBefore: boolean;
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

function parseSourceSlotsForAq(
  source: string,
  fallbackBpm: number,
  fallbackDiv: number,
  stripGlobalSv: boolean
): { slots: ParsedAqSlot[]; firstExplicitBpm: number | null; firstExplicitDiv: number | null } {
  const slots: ParsedAqSlot[] = [];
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
        const cmdName = starIdx > 0 ? inner.slice(0, starIdx).trim() : '';
        if (!(stripGlobalSv && cmdName === 'SV')) {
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

  return { slots, firstExplicitBpm, firstExplicitDiv };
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

function buildSvTag(targets: QuickNoteTarget[], valStr: string): string {
  if (targets.length === 0) return `<SV*${valStr}>`;
  return `<SV*${targets.map((tg) => `${tg}=${valStr}`).join(',')}>`;
}

export function convertChartToAqSv(
  cfg: AqConvertConfig,
  baseRingSpeed = 7.5
): GenerationResult {
  const fallbackBpm = Math.max(1, Number(cfg.fallbackBpm) || 120);
  const fallbackDiv = Math.max(1, Math.round(Number(cfg.fallbackDiv) || 8));
  const maxDiv = Math.max(8, Math.min(8192, Math.round(Number(cfg.maxDiv) || 512)));
  const noteSpacing = Math.max(0.05, Math.min(8, Number(cfg.noteSpacing) || 0.9));
  const precision = Math.max(0, Math.min(6, Math.round(cfg.precision)));
  const vEff = toViewNoteSpeed(baseRingSpeed);

  const makeErr = (msg: string): GenerationResult => ({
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
  });

  if (!cfg.sourceChart.trim()) {
    return makeErr('请输入需要转换的谱面段落（例如 {8}1,2,3,4,）');
  }

  const sourceReport = analyzeAlphaOutput(cfg.sourceChart);
  if (sourceReport.hasErrors) {
    const firstErr = sourceReport.issues.find((it) => it.severity === 'error')?.message;
    return {
      ...makeErr(firstErr ? `待转换谱面存在语法错误：${firstErr}` : '待转换谱面存在语法错误'),
      alphaTemplateReport: sourceReport,
    };
  }

  const { slots, firstExplicitBpm, firstExplicitDiv } = parseSourceSlotsForAq(
    cfg.sourceChart,
    fallbackBpm,
    fallbackDiv,
    cfg.targets.length === 0
  );

  if (slots.length === 0) {
    return makeErr('未识别到带逗号 `,` 的有效谱面拍位，请确认输入段落以逗号分隔');
  }

  const noteCount = slots.filter((s) => s.hasNote).length;
  const lastNoteSlotIdx = (() => {
    for (let i = slots.length - 1; i >= 0; i--) {
      if (slots[i].hasNote) return i;
    }
    return -1;
  })();

  // Pre-compute inter-note pulse gaps & median reference gap so proportional mode
  // preserves exact musical spacing ratios AND produces zero difference when gaps are uniform.
  const pulseGapBySlot = new Map<number, number>();
  const pulseGaps: number[] = [];
  let prevNoteTime = 0;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const nextHasNote = i + 1 < slots.length && slots[i + 1].hasNote;
    const isLastNoteTrailingPulse = i === lastNoteSlotIdx && i === slots.length - 1;
    if (nextHasNote || isLastNoteTrailingPulse) {
      const gapSec = Math.max(1e-6, slot.endTime - prevNoteTime);
      pulseGapBySlot.set(i, gapSec);
      pulseGaps.push(gapSec);
      prevNoteTime = slot.endTime;
    }
  }
  const refGapSec = (() => {
    if (pulseGaps.length === 0) return 0.25;
    const sorted = [...pulseGaps].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  })();

  const svZeroTag = buildSvTag(cfg.targets, '0');
  const slotGroups: Array<{
    leadingBpmLine: string | null;
    breakBefore: boolean;
    items: string[];
  }> = [];
  let svIsZero = false;
  let lastEmittedDiv: number | null = null;
  let lastEmittedFixed: number | null = null;
  let maxUsedPulseDiv = 0;
  let maxSvVal = 0;
  let minSvVal = Infinity;
  let pulseCount = 0;
  let exceededMaxDivWarning = false;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const nextHasNote = i + 1 < slots.length && slots[i + 1].hasNote;
    const isLastNoteTrailingPulse = i === lastNoteSlotIdx && i === slots.length - 1;
    const shouldPulse = nextHasNote || isLastNoteTrailingPulse;

    let leadingBpmLine: string | null = null;
    let inlineBpmPrefix = '';
    if (slot.bpmPrefix.length > 0) {
      if (i === 0) {
        leadingBpmLine = slot.bpmPrefix.join('');
      } else {
        inlineBpmPrefix = slot.bpmPrefix.join('');
      }
    }
    const breakBefore =
      i > 0 && (cfg.wrapPerNote ? slot.hasNote : slot.hadNewlineBefore);
    const items: string[] = [];

    if (!shouldPulse) {
      // Keep frozen without emitting a redundant mid-rest teleport pulse
      let head = inlineBpmPrefix;
      if (slot.fixedSlotSec !== null) {
        if (lastEmittedFixed !== slot.fixedSlotSec) {
          head += `{#${formatCleanNum(slot.fixedSlotSec)}}`;
          lastEmittedFixed = slot.fixedSlotSec;
          lastEmittedDiv = null;
        }
      } else if (lastEmittedDiv !== slot.div || lastEmittedFixed !== null) {
        head += `{${formatCleanNum(slot.div)}}`;
        lastEmittedDiv = slot.div;
        lastEmittedFixed = null;
      }
      if (!svIsZero) {
        head += svZeroTag;
        svIsZero = true;
      }
      items.push(`${head}${slot.bodyContent},`);
      slotGroups.push({ leadingBpmLine, breakBefore, items });
      continue;
    }

    // Per-hit jump distance Δr: uniform AQ spacing or median-normalized musical ratio
    const gapSec = pulseGapBySlot.get(i) ?? slot.slotDurationSec;
    const jumpRadius =
      cfg.spacingMode === 'proportional'
        ? noteSpacing * (gapSec / Math.max(1e-6, refGapSec))
        : noteSpacing;

    if (slot.fixedSlotSec !== null) {
      const targetPulseSec = 240 / (slot.bpm * maxDiv);
      const pulseSec = Math.min(slot.fixedSlotSec * 0.5, targetPulseSec);
      const freezeSec = Math.max(1e-6, slot.fixedSlotSec - pulseSec);
      const rawSv = jumpRadius / Math.max(1e-9, vEff * pulseSec);
      const svStr = formatNumericValue(rawSv, precision);
      const svNum = Number(svStr);
      if (Number.isFinite(svNum)) {
        maxSvVal = Math.max(maxSvVal, svNum);
        minSvVal = Math.min(minSvVal, svNum);
      }
      items.push(
        `${inlineBpmPrefix}{#${formatCleanNum(freezeSec)}}${svIsZero ? '' : svZeroTag}${slot.bodyContent},`
      );
      items.push(`{#${formatCleanNum(pulseSec)}}${buildSvTag(cfg.targets, svStr)},`);
      lastEmittedFixed = pulseSec;
      lastEmittedDiv = null;
      svIsZero = false;
      pulseCount++;
      slotGroups.push({ leadingBpmLine, breakBefore, items });
      continue;
    }

    // Binary subdivision: 1/D = 1/(2D) + 1/(4D) + ... + 1/(2^k·D) + 1/(2^k·D)
    const D = slot.div;
    let steps = 0;
    let pulseDiv = D;
    while (pulseDiv * 2 <= maxDiv && steps < 14) {
      pulseDiv *= 2;
      steps++;
    }
    if (steps === 0) {
      pulseDiv = D * 2;
      steps = 1;
      exceededMaxDivWarning = true;
    }
    maxUsedPulseDiv = Math.max(maxUsedPulseDiv, pulseDiv);

    const pulseDt = 240 / (slot.bpm * pulseDiv);
    const rawSv = jumpRadius / Math.max(1e-9, vEff * pulseDt);
    const svStr = formatNumericValue(rawSv, precision);
    const svNum = Number(svStr);
    if (Number.isFinite(svNum)) {
      maxSvVal = Math.max(maxSvVal, svNum);
      minSvVal = Math.min(minSvVal, svNum);
    }

    // Emit freeze halving sequence `{2D}<SV*0>body,{4D},...,{2^k·D},<SV*V>,`
    let curD = D * 2;
    items.push(
      `${inlineBpmPrefix}{${formatCleanNum(curD)}}${svIsZero ? '' : svZeroTag}${slot.bodyContent},`
    );
    for (let s = 2; s <= steps; s++) {
      curD *= 2;
      items.push(`{${formatCleanNum(curD)}},`);
    }
    items.push(`${buildSvTag(cfg.targets, svStr)},`);

    lastEmittedDiv = pulseDiv;
    lastEmittedFixed = null;
    svIsZero = false;
    pulseCount++;
    slotGroups.push({ leadingBpmLine, breakBefore, items });
  }

  // Replace the final <SV*...> tag with <SV*1> when restoreSvAtEnd is enabled
  if (cfg.restoreSvAtEnd) {
    const restoreTag = buildSvTag(cfg.targets, '1');
    outer: for (let g = slotGroups.length - 1; g >= 0; g--) {
      const arr = slotGroups[g].items;
      for (let k = arr.length - 1; k >= 0; k--) {
        const idx = arr[k].lastIndexOf('<SV*');
        if (idx !== -1) {
          const closeIdx = arr[k].indexOf('>', idx);
          if (closeIdx !== -1) {
            arr[k] = arr[k].slice(0, idx) + restoreTag + arr[k].slice(closeIdx + 1);
            break outer;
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
  if (exceededMaxDivWarning) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: `原始谱面中存在大于最大分音 (${maxDiv}) 一半的分音，已自动倍频以保证瞬移脉冲生效`,
    });
    alphaOutputReport.hasWarnings = true;
  }
  if (noteCount === 0) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: '输入谱面段落中未检测到音符，未插入瞬移脉冲',
    });
    alphaOutputReport.hasWarnings = true;
  }

  const svLabel =
    pulseCount === 0
      ? '无脉冲'
      : Math.abs(maxSvVal - minSvVal) < 1e-3
      ? `SV ${formatNumericValue(maxSvVal, precision)}`
      : `SV ${formatNumericValue(minSvVal, precision)}~${formatNumericValue(maxSvVal, precision)}`;

  return {
    ok: true,
    allValid: true,
    formulaErrors: {},
    outputText,
    renderedChunks: outChunks,
    samples: [],
    sampleCount: slots.length,
    precision,
    charCount: outputText.length,
    validations: [
      { label: `音符: ${noteCount} 个 · 脉冲: ${pulseCount} 次`, passed: true },
      { label: `瞬移: ${svLabel} (≤{${maxUsedPulseDiv || maxDiv}})`, passed: true },
      { label: `间距 ${formatCleanNum(noteSpacing)}`, passed: true },
    ],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: sourceReport,
    alphaOutputReport,
    hoistedBpm: firstExplicitBpm ?? fallbackBpm,
    hoistedDiv: firstExplicitDiv ?? fallbackDiv,
  };
}
