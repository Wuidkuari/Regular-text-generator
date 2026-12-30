/**
 * One-Click Chart Organizer ("一键整理谱面") — peer tool inside "写谱妙妙工具".
 *
 * Operations:
 * 1. clear_all         — Remove all notes & Alpha effects while preserving BPM, `{div}`, `,`, `\n`,
 *                        note-stream markers (`@`, `@*`, `*@`), section color markers (`@RRGGBB`/`@NULL`),
 *                        and comments (`||...`, `|*...*|`).
 * 2. clear_effects     — Remove all or selected Alpha `<CMD*...>` effects (with optional per-note-target
 *                        partial stripping, e.g. `<SV*tap=0,hold=0>` -> `<SV*hold=0>`).
 * 3. keep_effects_only — Remove all notes while retaining all Alpha effects & structural/comment markers.
 * 4. format_chart      — Chart formatting tools (currently: "移动分音符号至段首", auto-upgrading
 *                        single-line `@` streams to `@* ... *@` when split and preventing cross-stream merges).
 */

import {
  ALPHA_COMMAND_EXACT_MAP,
  ALPHA_COMMANDS,
  analyzeAlphaOutput,
  findKnownAlphaTagEnd,
  formatNoteStreamBlock,
  normalizeNoteStreamBlocksInText,
} from './alphaSyntax';
import { GenerationResult, WrapMode } from './generator';
import {
  ORGANIZE_NOTE_ATTR_OPTIONS,
  ORGANIZE_NOTE_CATEGORY_OPTIONS,
  OrganizeNoteAttr,
  OrganizeNoteCategory,
  filterChartNotesSelective,
} from './chartNoteFilter';
import { approximateHighDivisionsInChart } from './chartDivApprox';
import {
  ChartBpmTransformMode,
  transformChartBpm,
} from './chartBpmConvert';
import {
  ChartSvSimplifyResult,
  simplifyChartSv,
} from './chartSvSimplify';

export {
  ORGANIZE_NOTE_ATTR_OPTIONS,
  ORGANIZE_NOTE_CATEGORY_OPTIONS,
};
export type { OrganizeNoteAttr, OrganizeNoteCategory, ChartBpmTransformMode };

export type ChartOrganizeAction =
  | 'clear_all'
  | 'clear_effects'
  | 'keep_effects_only'
  | 'format_chart';

export type ClearEffectScope = 'all' | 'selected';

export type InheritanceClearKind =
  | 'texture'
  | 'slide_track'
  | 'touch_offset'
  | 'other';

export const ORGANIZE_INHERITANCE_KIND_OPTIONS: ReadonlyArray<{
  id: InheritanceClearKind;
  label: string;
  hint: string;
}> = [
  { id: 'texture', label: '贴图继承', hint: '清除 ~[文件] 形式的自定义贴图继承' },
  { id: 'slide_track', label: '星星轨迹继承', hint: '清除 ~[1-5[4:1]] 等星星路径轨迹继承' },
  { id: 'touch_offset', label: 'Touch 偏移继承', hint: '清除 A1~[0.5] / B2~[-1] 等非 C Touch 位置偏移继承' },
  { id: 'other', label: '其他继承', hint: '清除 ~5d / 其他数值或简写轨道继承' },
];

export const ORGANIZE_NOTE_TARGET_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'global', label: '全局(无对象)' },
  { id: 'tap', label: 'tap' },
  { id: 'hold', label: 'hold' },
  { id: 'star', label: 'star' },
  { id: 'slide', label: 'slide' },
  { id: 'slidestar', label: 'slidestar' },
  { id: 'break', label: 'break' },
  { id: 'each', label: 'each' },
  { id: 'mine', label: 'mine' },
  { id: 'touch', label: 'touch' },
  { id: 'touchhold', label: 'touchhold' },
  { id: 'blockarea', label: 'blockarea' },
  { id: 'tapline', label: 'tapline' },
];

export interface ChartOrganizeConfig {
  sourceChart: string;
  action: ChartOrganizeAction;
  clearEffectScope: ClearEffectScope;
  /** Selected Alpha command names when action === 'clear_effects' && clearEffectScope === 'selected' */
  selectedCommands: string[];
  /** Empty = all targets (including global); non-empty = strip ONLY matching note targets / 'global' */
  selectedNoteTargets: string[];
  /** In 'keep_effects_only' mode: remove ALL notes or selectively remove chosen note categories/attributes */
  keepEffectsScope: 'all' | 'selected';
  /** Selected note categories to remove when keepEffectsScope === 'selected' */
  removeNoteCategories: OrganizeNoteCategory[];
  /** Selected note attributes to match (AND combination) when keepEffectsScope === 'selected' */
  removeNoteAttrs: OrganizeNoteAttr[];
  /** In 'format_chart' mode: move mid-line {div} to line start and merge non-{div} lines */
  moveDivToLineStart: boolean;
  /** In 'format_chart' mode: remove all line (`||...`) and block (`|*...*|`) comments */
  stripComments: boolean;
  /** In 'format_chart' mode: clear `~[...]` / `~...` inheritance markers */
  clearInheritance: boolean;
  /** Empty = all inheritance kinds; non-empty = strip ONLY selected kinds */
  clearInheritanceTypes: InheritanceClearKind[];
  /** In 'format_chart' mode: simplify/approximate SV commands to minimize chars within position tolerance */
  simplifySv: boolean;
  /** Allowed note position deviation percentage in [0, 100] when simplifySv is true */
  svSimplifyTolerancePct: number;
  /** In 'format_chart' mode: approximate subdivisions exceeding this value (0 = disabled) */
  maxApproxDiv: number;
  /** In 'format_chart' mode: BPM transform ('none' | 'double' | 'half' | 'custom') */
  bpmTransformMode: ChartBpmTransformMode;
  /** Target BPM when bpmTransformMode === 'custom' */
  bpmTargetValue: number;
  /** Max subdivision allowed during BPM conversion */
  bpmMaxDiv: number;
  /** Update Hold / TouchHold / Slide durations to keep real duration under new BPM (default true) */
  bpmAdjustDurations: boolean;
  /** Update Slide start wait timing to keep original launch time under new BPM (default true) */
  bpmAdjustSlideWait: boolean;
  /** In 'format_chart' mode: per-line wrap mode ('items' = slots per line, 'chars' = chars per line) */
  wrapMode: WrapMode;
  /** In 'format_chart' mode: slots per line when wrapMode === 'items' (0 = disabled) */
  wrapEvery: number;
  /** In 'format_chart' mode: max chars per line when wrapMode === 'chars' (0 = disabled) */
  wrapChars: number;
  /** In 'format_chart' mode: preserve complete comma-terminated items when wrapping by chars */
  wrapPreserveItems: boolean;
}

export const DEFAULT_ORGANIZE_SOURCE_CHART =
  '(120)\n{4}<SV*tap=0.5,hold=1>1,2,{8}3,4,\n5,6,7,8,';

export function createDefaultChartOrganizeConfig(): ChartOrganizeConfig {
  return {
    sourceChart: DEFAULT_ORGANIZE_SOURCE_CHART,
    action: 'clear_all',
    clearEffectScope: 'all',
    selectedCommands: ['SV'],
    selectedNoteTargets: [],
    keepEffectsScope: 'all',
    removeNoteCategories: [],
    removeNoteAttrs: [],
    moveDivToLineStart: true,
    stripComments: false,
    clearInheritance: false,
    clearInheritanceTypes: [],
    simplifySv: false,
    svSimplifyTolerancePct: 2,
    maxApproxDiv: 0,
    bpmTransformMode: 'none',
    bpmTargetValue: 120,
    bpmMaxDiv: 256,
    bpmAdjustDurations: true,
    bpmAdjustSlideWait: true,
    wrapMode: 'items',
    wrapEvery: 0,
    wrapChars: 0,
    wrapPreserveItems: true,
  };
}

export function cloneChartOrganizeConfig(cfg: ChartOrganizeConfig): ChartOrganizeConfig {
  return {
    ...cfg,
    selectedCommands: [...cfg.selectedCommands],
    selectedNoteTargets: [...cfg.selectedNoteTargets],
    removeNoteCategories: [...cfg.removeNoteCategories],
    removeNoteAttrs: [...cfg.removeNoteAttrs],
    clearInheritanceTypes: [...cfg.clearInheritanceTypes],
  };
}

export function areChartOrganizeConfigsEqual(
  a: ChartOrganizeConfig,
  b: ChartOrganizeConfig
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const SECTION_MARKER_RE = /^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/;

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let pDepth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"' && (i === 0 || body[i - 1] !== '\\')) {
      quoted = !quoted;
    } else if (!quoted) {
      if (ch === '(') pDepth++;
      else if (ch === ')' && pDepth > 0) pDepth--;
      else if (ch === ',' && pDepth === 0) {
        parts.push(body.slice(start, i));
        start = i + 1;
      }
    }
  }
  parts.push(body.slice(start));
  return parts;
}

/**
 * Strip all slot notes (and optionally all Alpha effects) while preserving:
 * BPM `(bpm)`, subdivision `{div}`, commas `,`, newlines `\n`, note-stream markers (`@`, `@*`, `*@`),
 * section color markers (`@RRGGBB` / `@RRGGBBAA` / `@NULL`), and comments (`||...`, `|*...*|`).
 */
function stripNotesAndOptionallyEffects(source: string, keepEffects: boolean): string {
  const text = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const len = text.length;
  let out = '';
  let i = 0;
  let atLineStart = true;

  while (i < len) {
    const ch = text[i];

    // Block comment `|* ... *|`
    if (ch === '|' && text[i + 1] === '*') {
      const endIdx = text.indexOf('*|', i + 2);
      const stop = endIdx === -1 ? len : endIdx + 2;
      const chunk = text.slice(i, stop);
      out += chunk;
      if (chunk.includes('\n')) {
        atLineStart = chunk.slice(chunk.lastIndexOf('\n') + 1).trim().length === 0;
      }
      i = stop;
      continue;
    }

    // Line comment `|| ...`
    if (ch === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      const stop = nl === -1 ? len : nl;
      out += text.slice(i, stop);
      atLineStart = false;
      i = stop;
      continue;
    }

    // Newlines
    if (ch === '\n') {
      out += '\n';
      atLineStart = true;
      i++;
      continue;
    }

    // Multi-line note stream markers `@*` and `*@`
    if (ch === '@' && text[i + 1] === '*') {
      out += '@*';
      atLineStart = false;
      i += 2;
      continue;
    }
    if (ch === '*' && text[i + 1] === '@') {
      out += '*@';
      atLineStart = false;
      i += 2;
      continue;
    }

    // Section color markers `@RRGGBB`, `@RRGGBBAA`, `@NULL`
    if (ch === '@') {
      const rest = text.slice(i);
      const secM = rest.match(SECTION_MARKER_RE);
      if (secM) {
        out += secM[0];
        atLineStart = false;
        i += secM[0].length;
        continue;
      }
      // Single-line note stream marker `@` at start of line
      if (atLineStart) {
        out += '@';
        atLineStart = false;
        i++;
        continue;
      }
    }

    // Known Alpha effect tag `<CMD*...>`
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        if (keepEffects) {
          out += text.slice(i, close + 1);
          atLineStart = false;
        }
        i = close + 1;
        continue;
      }
    }

    // BPM `(120)`
    if (ch === '(') {
      const close = text.indexOf(')', i + 1);
      const nl = text.indexOf('\n', i + 1);
      if (close !== -1 && (nl === -1 || close < nl)) {
        out += text.slice(i, close + 1);
        atLineStart = false;
        i = close + 1;
        continue;
      }
    }

    // Subdivision `{16}` / `{#0.5}`
    if (ch === '{') {
      const close = text.indexOf('}', i + 1);
      const nl = text.indexOf('\n', i + 1);
      if (close !== -1 && (nl === -1 || close < nl)) {
        out += text.slice(i, close + 1);
        atLineStart = false;
        i = close + 1;
        continue;
      }
    }

    // Slot comma delimiter `,`
    if (ch === ',') {
      out += ',';
      atLineStart = false;
      i++;
      continue;
    }

    // Skip duration brackets `[...]` and skin-borrow `~[...]` as part of notes
    if (ch === '[') {
      const close = text.indexOf(']', i + 1);
      const nl = text.indexOf('\n', i + 1);
      if (close !== -1 && (nl === -1 || close < nl)) {
        i = close + 1;
        continue;
      }
    }

    // Preserve indentation whitespace only at line start before `@`/comments/markers? Keep clean minimal output
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }

    // Drop note tokens
    i++;
  }

  return out;
}

/**
 * Clear all or selected Alpha `<CMD*...>` effects while keeping notes, comments, BPM, subdivisions, and unmatched effects intact.
 * Supports partial target stripping on note commands (e.g. `<SV*tap=0,hold=0>` removing `tap` -> `<SV*hold=0>`).
 */
function clearSelectedEffects(
  source: string,
  scope: ClearEffectScope,
  selectedCommands: string[],
  selectedNoteTargets: string[]
): { output: string; removedCount: number } {
  const text = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const cmdSet = new Set(selectedCommands);
  const targetSet = new Set(selectedNoteTargets);
  const filterByTarget = targetSet.size > 0;
  const len = text.length;
  let out = '';
  let i = 0;
  let removedCount = 0;

  while (i < len) {
    const ch = text[i];

    // Preserve block comments `|* ... *|`
    if (ch === '|' && text[i + 1] === '*') {
      const endIdx = text.indexOf('*|', i + 2);
      const stop = endIdx === -1 ? len : endIdx + 2;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }

    // Preserve line comments `|| ...`
    if (ch === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      const stop = nl === -1 ? len : nl;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }

    if (ch === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        const inner = text.slice(i + 1, close);
        const starIdx = inner.indexOf('*');
        const cmdName = starIdx > 0 ? inner.slice(0, starIdx).trim() : '';
        const body = starIdx > 0 ? inner.slice(starIdx + 1) : '';

        if (scope === 'all') {
          removedCount++;
          i = close + 1;
          continue;
        }

        if (cmdSet.has(cmdName)) {
          const spec = ALPHA_COMMAND_EXACT_MAP.get(cmdName);
          if (!spec || spec.syntaxKind !== 'note' || !filterByTarget) {
            removedCount++;
            i = close + 1;
            continue;
          }

          // Partial per-target stripping inside `<CMD*entry1,entry2,...>`
          const entries = splitTopLevelCommas(body);
          const kept: string[] = [];
          let strippedAny = false;
          for (const rawEntry of entries) {
            const trimmed = rawEntry.trim();
            if (!trimmed) continue;
            // Find top-level '=' outside parentheses
            let eqPos = -1;
            let pd = 0;
            for (let k = 0; k < trimmed.length; k++) {
              if (trimmed[k] === '(') pd++;
              else if (trimmed[k] === ')' && pd > 0) pd--;
              else if (trimmed[k] === '=' && pd === 0) {
                eqPos = k;
                break;
              }
            }
            const targetKey = eqPos > 0 ? trimmed.slice(0, eqPos).trim() : 'global';
            if (targetSet.has(targetKey)) {
              strippedAny = true;
            } else {
              kept.push(trimmed);
            }
          }
          if (strippedAny) {
            removedCount++;
            if (kept.length > 0) {
              out += `<${cmdName}*${kept.join(',')}>`;
            }
            i = close + 1;
            continue;
          }
        }

        // Unmatched tag -> preserve verbatim
        out += text.slice(i, close + 1);
        i = close + 1;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return { output: out, removedCount };
}

/**
 * Split any mid-line `{div}` markers onto new lines (keeping an immediately preceding `(BPM)` attached
 * to `{div}` when separated cleanly after a comma), ignoring `{` inside comments, `<CMD*...>`, or `[...]`.
 */
function splitLineAtMidDivisions(line: string): string[] {
  const len = line.length;
  const cuts: number[] = [0];
  let seenContentSinceCut = false;
  let lastBpmRunStart = -1;
  let i = 0;

  while (i < len) {
    const ch = line[i];

    // Stop at `||` line comment
    if (ch === '|' && line[i + 1] === '|') {
      break;
    }
    // Skip inline `|* ... *|` block comment
    if (ch === '|' && line[i + 1] === '*') {
      const endIdx = line.indexOf('*|', i + 2);
      i = endIdx === -1 ? len : endIdx + 2;
      continue;
    }
    // Skip `<CMD*...>`
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(line, i);
      if (close !== -1) {
        seenContentSinceCut = true;
        lastBpmRunStart = -1;
        i = close + 1;
        continue;
      }
    }
    // Skip `[...]`
    if (ch === '[') {
      const close = line.indexOf(']', i + 1);
      if (close !== -1) {
        seenContentSinceCut = true;
        lastBpmRunStart = -1;
        i = close + 1;
        continue;
      }
    }
    // Track `(BPM)` immediately preceding a `{div}`
    if (ch === '(') {
      const close = line.indexOf(')', i + 1);
      if (close !== -1) {
        if (lastBpmRunStart === -1) lastBpmRunStart = i;
        i = close + 1;
        continue;
      }
    }
    // Subdivision `{div}`
    if (ch === '{') {
      const close = line.indexOf('}', i + 1);
      if (close !== -1) {
        if (seenContentSinceCut) {
          const cutAt = lastBpmRunStart !== -1 ? lastBpmRunStart : i;
          if (cutAt > cuts[cuts.length - 1]) {
            cuts.push(cutAt);
          }
        }
        seenContentSinceCut = true;
        lastBpmRunStart = -1;
        i = close + 1;
        continue;
      }
    }

    if (ch !== ' ' && ch !== '\t') {
      seenContentSinceCut = true;
      lastBpmRunStart = -1;
    }
    i++;
  }

  if (cuts.length === 1) return [line];
  const segments: string[] = [];
  for (let k = 0; k < cuts.length; k++) {
    const seg = line.slice(cuts[k], k + 1 < cuts.length ? cuts[k + 1] : len).trim();
    if (seg.length > 0) segments.push(seg);
  }
  return segments.length > 0 ? segments : [line];
}

function lineStartsWithDivision(trimmed: string): boolean {
  // Allow optional leading `(BPM)` before `{div}` at line start
  let rest = trimmed;
  while (rest.startsWith('(')) {
    const close = rest.indexOf(')');
    if (close === -1) break;
    rest = rest.slice(close + 1).trimStart();
  }
  return rest.startsWith('{');
}

function lineHasTrailingLineComment(line: string): boolean {
  let i = 0;
  while (i < line.length) {
    if (line[i] === '|' && line[i + 1] === '*') {
      const end = line.indexOf('*|', i + 2);
      if (end === -1) return false;
      i = end + 2;
      continue;
    }
    if (line[i] === '|' && line[i + 1] === '|') {
      return true;
    }
    i++;
  }
  return false;
}

interface FormattedLineEntry {
  text: string;
  kind: 'barrier' | 'chart';
  streamDepth: number;
  startsWithDiv: boolean;
  endsWithLineComment: boolean;
}

/**
 * Format chart so every `{div}` begins a line and non-`{div}` continuation lines merge into the
 * previous chart line.
 * - Automatically upgrades a single-line `@` stream to multi-line `@* ... *@` when split.
 * - Keeps single-line `@` streams, `@*`/`*@`, `@HEX`/`@NULL`, comments, standalone `(BPM)`, `E`,
 *   and blank lines as merge barriers so following `,`-prefixed lines never merge into a stream!
 */
function formatMoveDivToLineStart(source: string): string {
  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const expanded: FormattedLineEntry[] = [];
  let inBlockComment = false;
  let streamDepth = 0;

  const isSingleLineStream = (tr: string): boolean =>
    tr.startsWith('@') && !tr.startsWith('@*') && !SECTION_MARKER_RE.test(tr);

  const isSectionColorOnly = (tr: string): boolean => {
    const m = tr.match(SECTION_MARKER_RE);
    return Boolean(m && m[0].length === tr.length);
  };

  const isStandaloneBpmOnly = (tr: string): boolean => /^(?:\([^)]+\)\s*)+$/.test(tr);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    // Handle multi-line block comment state
    if (inBlockComment) {
      expanded.push({
        text: rawLine,
        kind: 'barrier',
        streamDepth,
        startsWithDiv: false,
        endsWithLineComment: false,
      });
      if (rawLine.includes('*|')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('|*')) {
      expanded.push({
        text: rawLine,
        kind: 'barrier',
        streamDepth,
        startsWithDiv: false,
        endsWithLineComment: false,
      });
      if (!rawLine.includes('*|', rawLine.indexOf('|*') + 2)) {
        inBlockComment = true;
      }
      continue;
    }

    // Blank line, line comment, section color, standalone BPM, or end marker `E`
    if (
      !trimmed ||
      trimmed.startsWith('||') ||
      isSectionColorOnly(trimmed) ||
      isStandaloneBpmOnly(trimmed) ||
      trimmed === 'E'
    ) {
      expanded.push({
        text: rawLine,
        kind: 'barrier',
        streamDepth,
        startsWithDiv: false,
        endsWithLineComment: false,
      });
      continue;
    }

    // Multi-line note stream delimiters `@*` and `*@`
    if (trimmed === '@*') {
      expanded.push({
        text: '@*',
        kind: 'barrier',
        streamDepth,
        startsWithDiv: false,
        endsWithLineComment: false,
      });
      streamDepth++;
      continue;
    }
    if (trimmed === '*@') {
      streamDepth = Math.max(0, streamDepth - 1);
      expanded.push({
        text: '*@',
        kind: 'barrier',
        streamDepth,
        startsWithDiv: false,
        endsWithLineComment: false,
      });
      continue;
    }

    // Single-line `@` note stream: if it splits across multiple `{div}` segments, auto-upgrade to `@* ... *@`!
    if (isSingleLineStream(trimmed)) {
      const inner = trimmed.slice(1).trimStart();
      const segs = splitLineAtMidDivisions(inner);
      if (segs.length > 1) {
        expanded.push({
          text: '@*',
          kind: 'barrier',
          streamDepth,
          startsWithDiv: false,
          endsWithLineComment: false,
        });
        const innerDepth = streamDepth + 1;
        for (const seg of segs) {
          expanded.push({
            text: seg,
            kind: 'chart',
            streamDepth: innerDepth,
            startsWithDiv: lineStartsWithDivision(seg),
            endsWithLineComment: lineHasTrailingLineComment(seg),
          });
        }
        expanded.push({
          text: '*@',
          kind: 'barrier',
          streamDepth,
          startsWithDiv: false,
          endsWithLineComment: false,
        });
      } else {
        // Keep single-line `@` stream intact as a merge barrier so next line (e.g. `,1,2,`) cannot merge into it!
        expanded.push({
          text: trimmed,
          kind: 'barrier',
          streamDepth,
          startsWithDiv: false,
          endsWithLineComment: false,
        });
      }
      continue;
    }

    // Regular chart line (either top-level or inside `@* ... *@`): split mid-line `{div}`
    const segs = splitLineAtMidDivisions(trimmed);
    for (const seg of segs) {
      expanded.push({
        text: seg,
        kind: 'chart',
        streamDepth,
        startsWithDiv: lineStartsWithDivision(seg),
        endsWithLineComment: lineHasTrailingLineComment(seg),
      });
    }
  }

  // Pass 2: Merge non-`{div}` continuation chart lines into the preceding chart line within the same stream context
  const merged: FormattedLineEntry[] = [];
  for (const item of expanded) {
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    if (
      item.kind === 'chart' &&
      !item.startsWithDiv &&
      prev &&
      prev.kind === 'chart' &&
      !prev.endsWithLineComment &&
      prev.streamDepth === item.streamDepth
    ) {
      prev.text = `${prev.text.trimEnd()}${item.text.trimStart()}`;
      prev.endsWithLineComment = item.endsWithLineComment;
    } else {
      merged.push({ ...item });
    }
  }

  return merged.map((m) => m.text).join('\n');
}

export function runChartOrganize(
  cfg: ChartOrganizeConfig,
  baseRingSpeed = 7.5
): GenerationResult {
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
    validations: [],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport: null,
    hoistedBpm: null,
    hoistedDiv: null,
  });

  if (!cfg.sourceChart.trim()) {
    return makeErr('请输入需要整理的谱面段落');
  }

  const sourceReport = analyzeAlphaOutput(cfg.sourceChart);
  let outputText = cfg.sourceChart;
  const validations: Array<{ label: string; passed: boolean }> = [];

  let bpmWarningMsg: string | null = null;
  if (cfg.action === 'clear_all') {
    outputText = stripNotesAndOptionallyEffects(cfg.sourceChart, false);
    validations.push({ label: '操作: 一键清空谱面', passed: true });
  } else if (cfg.action === 'keep_effects_only') {
    if (cfg.keepEffectsScope === 'all') {
      outputText = stripNotesAndOptionallyEffects(cfg.sourceChart, true);
      validations.push({ label: '操作: 仅保留特效（清除全部音符）', passed: true });
    } else {
      if (cfg.removeNoteCategories.length === 0 && cfg.removeNoteAttrs.length === 0) {
        return {
          ...makeErr('请至少选择一个要清除的音符类型或属性'),
          alphaTemplateReport: sourceReport,
        };
      }
      const { output, affectedCount } = filterChartNotesSelective(
        cfg.sourceChart,
        cfg.removeNoteCategories,
        cfg.removeNoteAttrs
      );
      outputText = output;
      validations.push({ label: '操作: 仅保留特效（指定清除）', passed: true });
      validations.push({ label: `已处理 ${affectedCount} 处音符`, passed: true });
    }
  } else if (cfg.action === 'clear_effects') {
    if (cfg.clearEffectScope === 'selected' && cfg.selectedCommands.length === 0) {
      return {
        ...makeErr('请至少选择一个需要清除的效果指令'),
        alphaTemplateReport: sourceReport,
      };
    }
    const { output, removedCount } = clearSelectedEffects(
      cfg.sourceChart,
      cfg.clearEffectScope,
      cfg.selectedCommands,
      cfg.selectedNoteTargets
    );
    outputText = output;
    const scopeText =
      cfg.clearEffectScope === 'all'
        ? '全部特效'
        : `指定 ${cfg.selectedCommands.length} 类特效`;
    validations.push({ label: `操作: 清空${scopeText}`, passed: true });
    validations.push({ label: `已处理 ${removedCount} 处标签`, passed: true });
  } else {
    let formatted = cfg.sourceChart;
    const parts: string[] = [];
    let approxInfo: { maxNoteOffsetMs: number; runsSimplified: number } | null = null;
    let svSimplifyInfo: ChartSvSimplifyResult | null = null;

    if (cfg.stripComments) {
      formatted = stripChartComments(formatted);
      parts.push('清除注释');
    }

    if (cfg.clearInheritance) {
      const inhRes = stripChartInheritance(formatted, cfg.clearInheritanceTypes);
      formatted = inhRes.output;
      const inhLabel =
        cfg.clearInheritanceTypes.length === 0
          ? '清空全部继承'
          : `清空继承(${cfg.clearInheritanceTypes
              .map(
                (k) =>
                  ORGANIZE_INHERITANCE_KIND_OPTIONS.find((o) => o.id === k)?.label ?? k
              )
              .join('+')})`;
      parts.push(inhRes.removedCount > 0 ? `${inhLabel}·${inhRes.removedCount}处` : inhLabel);
    }

    if (cfg.bpmTransformMode !== 'none') {
      // Reuse the preceding "过高分音近似至 ... 以下" cap directly (no redundant BPM max-div setting)
      const effectiveBpmMaxDiv =
        cfg.maxApproxDiv > 0
          ? Math.max(4, Math.round(cfg.maxApproxDiv))
          : cfg.bpmTransformMode === 'custom'
          ? 256
          : 4096;
      const bpmRes = transformChartBpm(formatted, {
        mode: cfg.bpmTransformMode,
        targetBpm: cfg.bpmTargetValue,
        maxDiv: effectiveBpmMaxDiv,
        adjustHoldSlideDuration: cfg.bpmAdjustDurations,
        adjustSlideWait: cfg.bpmAdjustSlideWait,
      });
      formatted = bpmRes.output;
      bpmWarningMsg = bpmRes.warningMessage;
      parts.push(
        cfg.bpmTransformMode === 'double'
          ? 'BPM×2'
          : cfg.bpmTransformMode === 'half'
          ? 'BPM÷2'
          : `BPM→${cfg.bpmTargetValue}`
      );
      if (bpmRes.inexact || bpmRes.exceededMaxDiv) {
        validations.push({
          label: `BPM近似最大偏移 ${bpmRes.maxOffsetMs.toFixed(2)} ms`,
          passed: true,
        });
      }
    }

    if (cfg.simplifySv) {
      const tolPct = Math.max(
        0,
        Math.min(100, Number.isFinite(cfg.svSimplifyTolerancePct) ? cfg.svSimplifyTolerancePct : 0)
      );
      svSimplifyInfo = simplifyChartSv(formatted, {
        tolerancePct: tolPct,
        baseRingSpeed,
        maxDiv: cfg.maxApproxDiv > 0 ? Math.round(cfg.maxApproxDiv) : 0,
      });
      formatted = svSimplifyInfo.output;
      const tolText = Number.isInteger(tolPct) ? `${tolPct}%` : `${Number(tolPct.toFixed(2))}%`;
      parts.push(`SV近似(${tolText})`);
    }

    if (cfg.maxApproxDiv > 0) {
      const approx = approximateHighDivisionsInChart(formatted, cfg.maxApproxDiv);
      formatted = approx.output;
      approxInfo = {
        maxNoteOffsetMs: approx.maxNoteOffsetMs,
        runsSimplified: approx.runsSimplified,
      };
      parts.push(`分音≤{${Math.round(cfg.maxApproxDiv)}}`);
    }
    if (cfg.moveDivToLineStart) {
      formatted = formatMoveDivToLineStart(formatted);
      parts.push('分音至段首');
    }
    formatted = applyPerLineWrap(formatted, cfg);
    outputText = formatted;
    if (cfg.wrapMode === 'items' && cfg.wrapEvery > 0) parts.push(`每 ${cfg.wrapEvery} 槽换行`);
    else if (cfg.wrapMode === 'chars' && cfg.wrapChars > 0) {
      parts.push(`每 ${cfg.wrapChars} 字换行${cfg.wrapPreserveItems ? '·保项' : ''}`);
    }
    validations.push({
      label: parts.length > 0 ? `整理: ${parts.join(' · ')}` : '整理: 未启用整理项',
      passed: true,
    });
    if (svSimplifyInfo) {
      if (!svSimplifyInfo.hadAnySv) {
        validations.push({ label: '未检测到 SV 指令', passed: true });
      } else if (svSimplifyInfo.charsSaved > 0) {
        const pctSaved =
          svSimplifyInfo.originalChars > 0
            ? (svSimplifyInfo.charsSaved / svSimplifyInfo.originalChars) * 100
            : 0;
        validations.push({
          label: `SV 精简 ${svSimplifyInfo.originalChars}→${svSimplifyInfo.finalChars} 字 (-${pctSaved.toFixed(1)}%)`,
          passed: true,
        });
        validations.push({
          label:
            svSimplifyInfo.maxPosErrorPct < 0.005
              ? '最大音符位置误差 0.00%（无损）'
              : `最大音符位置误差 ${svSimplifyInfo.maxPosErrorPct.toFixed(2)}% (${svSimplifyInfo.maxPosErrorRadius.toFixed(3)} 轨距)`,
          passed: true,
        });
      } else {
        validations.push({ label: 'SV 已是最简（无更短方案）', passed: true });
      }
    }
    if (approxInfo) {
      const offsetLabel =
        approxInfo.runsSimplified === 0
          ? '未检测到超限分音'
          : approxInfo.maxNoteOffsetMs < 0.005
          ? `最大音符偏移 0.00 ms（无损合并）`
          : `最大音符偏移 ${approxInfo.maxNoteOffsetMs.toFixed(2)} ms`;
      validations.push({ label: offsetLabel, passed: true });
    }
  }

  const streamMaxChars =
    cfg.action === 'format_chart' && cfg.wrapMode === 'chars' && cfg.wrapChars > 0
      ? cfg.wrapChars
      : 0;
  outputText = normalizeNoteStreamBlocksInText(outputText, streamMaxChars);

  const alphaOutputReport = analyzeAlphaOutput(outputText);
  if (bpmWarningMsg) {
    alphaOutputReport.issues.unshift({
      severity: 'warning',
      code: 'syntax',
      message: bpmWarningMsg,
    });
    alphaOutputReport.hasWarnings = true;
  }
  return {
    ok: true,
    allValid: true,
    formulaErrors: {},
    outputText,
    renderedChunks: [outputText],
    samples: [],
    sampleCount: 0,
    precision: 2,
    charCount: outputText.length,
    validations,
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: sourceReport,
    alphaOutputReport,
    hoistedBpm: null,
    hoistedDiv: null,
  };
}

export function describeOrganizeAction(cfg: ChartOrganizeConfig): string {
  if (cfg.action === 'clear_all') return '一键清空谱面';
  if (cfg.action === 'keep_effects_only') return '仅保留特效';
  if (cfg.action === 'clear_effects') {
    if (cfg.clearEffectScope === 'all') return '清空全部特效';
    const cmdLabel =
      cfg.selectedCommands.length <= 2
        ? cfg.selectedCommands.join('+') || '未选'
        : `${cfg.selectedCommands.length}类特效`;
    return `清空特效(${cmdLabel})`;
  }
  const parts: string[] = [];
  if (cfg.stripComments) parts.push('清除注释');
  if (cfg.clearInheritance) parts.push('清空继承');
  if (cfg.simplifySv) parts.push(`SV近似(${cfg.svSimplifyTolerancePct}%)`);
  if (cfg.bpmTransformMode === 'double') parts.push('BPM×2');
  else if (cfg.bpmTransformMode === 'half') parts.push('BPM÷2');
  else if (cfg.bpmTransformMode === 'custom') parts.push(`BPM→${cfg.bpmTargetValue}`);
  if (cfg.moveDivToLineStart) parts.push('分音至段首');
  if (cfg.wrapMode === 'items' && cfg.wrapEvery > 0) parts.push(`每${cfg.wrapEvery}槽`);
  else if (cfg.wrapMode === 'chars' && cfg.wrapChars > 0) parts.push(`每${cfg.wrapChars}字`);
  return parts.length > 0 ? `整理(${parts.join('·')})` : '整理谱面';
}

/**
 * Classify a `~[inner]` inheritance block in MajdataViewAlpha:
 * - `slide_track`: Slide trajectory inside brackets (e.g. `~[5d-1d[2:1]]`, `~[1-5[4:1]]`, `~[1^3[8:1]]`).
 * - `touch_offset`: Numeric offset attached to a non-C Touch (`[ABDE][1-8]`, e.g. `A1~[0.5]`, `B2~[-1.2]`).
 * - `texture`: File/skin name inheritance (e.g. `~[my_skin.png]`, `~[custom/tap]`).
 * - `other`: Other numeric or non-touch bracket inheritance.
 */
function classifyBracketInheritance(
  innerRaw: string,
  precedingText: string
): InheritanceClearKind {
  const inner = innerRaw.trim();
  // Slide trajectory inheritance: starts with ring key `[1-8]` (optional `d` and modifiers) + slide operator
  if (/^[1-8]d?(?:[bxhf$!?@m]*)(?:pp|qq|[-^v<>pqszVw])/.test(inner)) {
    return 'slide_track';
  }
  // Plain signed number inside `~[...]`
  if (/^[+-]?\d+(?:\.\d+)?$/.test(inner)) {
    // Check whether the immediately preceding note token is a non-C Touch `[ABDE][1-8]`
    // (stripping any trailing modifiers like `f`, `h`, `m`, `b`, `[dur]`, or earlier `~[...]` on the same note)
    const cleanPre = precedingText.replace(/~\[[^\]]*\]/g, '').trimEnd();
    const lastDelim = Math.max(
      cleanPre.lastIndexOf(','),
      cleanPre.lastIndexOf('/'),
      cleanPre.lastIndexOf('>'),
      cleanPre.lastIndexOf('}'),
      cleanPre.lastIndexOf(')'),
      cleanPre.lastIndexOf('\n'),
      cleanPre.lastIndexOf(' '),
      cleanPre.lastIndexOf('\t')
    );
    const noteHead = cleanPre.slice(lastDelim + 1);
    if (/^[ABDE][1-8](?:[fhmbe]|\[[^\]]*\])*$/.test(noteHead)) {
      return 'touch_offset';
    }
    return 'other';
  }
  // Non-numeric, non-slide-path `~[...]` -> texture / file inheritance (`~[file.png]`, `~[skin]`)
  return 'texture';
}

/**
 * Strip selected `~[...]` and shorthand `~...` inheritance markers from a Simai/Alpha chart,
 * leaving comments (`||...`, `|*...*|`) and `<CMD*...>` Alpha effect tags untouched.
 */
export function stripChartInheritance(
  source: string,
  selectedKinds: InheritanceClearKind[]
): { output: string; removedCount: number } {
  const matchAll = selectedKinds.length === 0;
  const kindSet = new Set<InheritanceClearKind>(selectedKinds);
  const shouldStrip = (k: InheritanceClearKind) => matchAll || kindSet.has(k);

  let out = '';
  let removedCount = 0;
  let i = 0;
  const len = source.length;

  while (i < len) {
    // Skip block comments `|*...*|`
    if (source[i] === '|' && source[i + 1] === '*') {
      const end = source.indexOf('*|', i + 2);
      const stop = end === -1 ? len : end + 2;
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    // Skip line comments `||...`
    if (source[i] === '|' && source[i + 1] === '|') {
      const nl = source.indexOf('\n', i + 2);
      const stop = nl === -1 ? len : nl;
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    // Skip Alpha effect tags `<CMD*...>`
    if (source[i] === '<') {
      const close = findKnownAlphaTagEnd(source, i);
      if (close !== -1) {
        out += source.slice(i, close + 1);
        i = close + 1;
        continue;
      }
    }
    // Check inheritance marker `~`
    if (source[i] === '~') {
      if (i + 1 < len && source[i + 1] === '[') {
        let depth = 0;
        let close = -1;
        for (let k = i + 1; k < len; k++) {
          if (source[k] === '\n') break;
          if (source[k] === '[') depth++;
          else if (source[k] === ']') {
            depth--;
            if (depth === 0) {
              close = k;
              break;
            }
          }
        }
        if (close !== -1) {
          const inner = source.slice(i + 2, close);
          const kind = classifyBracketInheritance(inner, out);
          if (shouldStrip(kind)) {
            removedCount++;
            i = close + 1;
            continue;
          }
          out += source.slice(i, close + 1);
          i = close + 1;
          continue;
        }
      } else {
        const rest = source.slice(i);
        const shortM = rest.match(/^~(?:[ABDE][1-8]|C[12]?|[1-8]d?)(?:\([+-]?\d+(?:\.\d+)?\))?/);
        if (shortM) {
          if (shouldStrip('other')) {
            removedCount++;
            i += shortM[0].length;
            continue;
          }
          out += shortM[0];
          i += shortM[0].length;
          continue;
        }
      }
    }
    out += source[i++];
  }

  return { output: out, removedCount };
}

/**
 * Remove all `||...` line comments and `|*...*|` block comments from a chart.
 * Lines that consisted solely of comments and whitespace are removed cleanly without leaving extra blank lines.
 */
export function stripChartComments(source: string): string {
  const normalized = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const outLines: string[] = [];
  let inBlock = false;

  for (const rawLine of normalized.split('\n')) {
    let cleaned = '';
    let hadCommentOnLine = false;
    let i = 0;
    const len = rawLine.length;

    while (i < len) {
      if (inBlock) {
        hadCommentOnLine = true;
        const end = rawLine.indexOf('*|', i);
        if (end === -1) {
          i = len;
        } else {
          inBlock = false;
          i = end + 2;
        }
        continue;
      }
      if (rawLine[i] === '|' && rawLine[i + 1] === '*') {
        hadCommentOnLine = true;
        const end = rawLine.indexOf('*|', i + 2);
        if (end === -1) {
          inBlock = true;
          i = len;
        } else {
          i = end + 2;
        }
        continue;
      }
      if (rawLine[i] === '|' && rawLine[i + 1] === '|') {
        hadCommentOnLine = true;
        break;
      }
      cleaned += rawLine[i++];
    }

    if (hadCommentOnLine) {
      if (cleaned.trim() === '') {
        // Pure-comment line: drop cleanly
        continue;
      }
      outLines.push(cleaned.replace(/[ \t]+$/, ''));
    } else {
      outLines.push(rawLine);
    }
  }

  return outLines.join('\n');
}

function splitLineIntoChartSlots(line: string): { items: string[]; trailingComment: string } {
  let commentIdx = -1;
  let i = 0;
  while (i < line.length) {
    if (line[i] === '|' && line[i + 1] === '*') {
      const end = line.indexOf('*|', i + 2);
      i = end === -1 ? line.length : end + 2;
      continue;
    }
    if (line[i] === '|' && line[i + 1] === '|') {
      commentIdx = i;
      break;
    }
    i++;
  }
  const codePart = commentIdx === -1 ? line : line.slice(0, commentIdx);
  const trailingComment = commentIdx === -1 ? '' : line.slice(commentIdx);

  const items: string[] = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let p = 0;
  while (p < codePart.length) {
    if (codePart[p] === '|' && codePart[p + 1] === '*') {
      const end = codePart.indexOf('*|', p + 2);
      p = end === -1 ? codePart.length : end + 2;
      continue;
    }
    if (codePart[p] === '<') {
      const close = findKnownAlphaTagEnd(codePart, p);
      if (close !== -1) {
        p = close + 1;
        continue;
      }
    }
    const ch = codePart[p];
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === ',' && paren === 0 && bracket === 0 && brace === 0) {
      items.push(codePart.slice(start, p + 1));
      start = p + 1;
    }
    p++;
  }
  const rem = codePart.slice(start);
  if (rem.length > 0) {
    if (items.length > 0 && !rem.trim()) {
      items[items.length - 1] += rem;
    } else {
      items.push(rem);
    }
  }
  return { items, trailingComment };
}

function wrapSingleChartBody(
  body: string,
  wrapMode: WrapMode,
  wrapEvery: number,
  wrapChars: number,
  wrapPreserveItems: boolean
): string[] {
  const { items, trailingComment } = splitLineIntoChartSlots(body);
  if (items.length === 0) return [body];

  let wrapped: string[] = [];
  if (wrapMode === 'items') {
    const step = Math.max(1, Math.floor(wrapEvery));
    for (let i = 0; i < items.length; i += step) {
      wrapped.push(items.slice(i, i + step).join(''));
    }
  } else {
    const maxC = Math.max(1, Math.floor(wrapChars));
    if (wrapPreserveItems) {
      let cur = '';
      for (const it of items) {
        if (cur.length > 0 && cur.length + it.length > maxC) {
          wrapped.push(cur);
          cur = it;
        } else {
          cur += it;
        }
      }
      if (cur.length > 0) wrapped.push(cur);
    } else {
      const flat = items.join('');
      for (let i = 0; i < flat.length; i += maxC) {
        wrapped.push(flat.slice(i, i + maxC));
      }
    }
  }

  if (wrapped.length === 0) return [body];
  if (trailingComment) {
    wrapped[wrapped.length - 1] += trailingComment;
  }
  return wrapped;
}

/**
 * Apply slot-count or char-count wrapping independently to each line without altering
 * any existing line breaks in the chart. Preserves comments, section markers, and upgrades
 * single-line `@` streams to `@* ... *@` if wrapping splits them across lines.
 */
function applyPerLineWrap(source: string, cfg: ChartOrganizeConfig): string {
  const byItems = cfg.wrapMode === 'items' && cfg.wrapEvery > 0;
  const byChars = cfg.wrapMode === 'chars' && cfg.wrapChars > 0;
  if (!byItems && !byChars) return source;

  const lines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  let inBlockComment = false;

  const isSingleLineStream = (tr: string): boolean =>
    tr.startsWith('@') && !tr.startsWith('@*') && !SECTION_MARKER_RE.test(tr);
  const isSectionColorOnly = (tr: string): boolean => {
    const m = tr.match(SECTION_MARKER_RE);
    return Boolean(m && m[0].length === tr.length);
  };
  const isStandaloneBpmOnly = (tr: string): boolean => /^(?:\([^)]+\)\s*)+$/.test(tr);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (inBlockComment) {
      out.push(rawLine);
      if (rawLine.includes('*|')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('|*')) {
      out.push(rawLine);
      if (!rawLine.includes('*|', rawLine.indexOf('|*') + 2)) {
        inBlockComment = true;
      }
      continue;
    }
    if (
      !trimmed ||
      trimmed.startsWith('||') ||
      trimmed === '@*' ||
      trimmed === '*@' ||
      isSectionColorOnly(trimmed) ||
      isStandaloneBpmOnly(trimmed) ||
      trimmed === 'E'
    ) {
      out.push(rawLine);
      continue;
    }

    if (isSingleLineStream(trimmed)) {
      const inner = trimmed.slice(1).trimStart();
      const wrapped = wrapSingleChartBody(
        inner,
        cfg.wrapMode,
        cfg.wrapEvery,
        cfg.wrapChars,
        cfg.wrapPreserveItems
      );
      const streamMaxChars = byChars ? cfg.wrapChars : 0;
      if (wrapped.length > 1) {
        out.push('@*');
        out.push(...wrapped);
        out.push('*@');
      } else {
        out.push(formatNoteStreamBlock(wrapped[0], streamMaxChars));
      }
      continue;
    }

    const wrapped = wrapSingleChartBody(
      rawLine,
      cfg.wrapMode,
      cfg.wrapEvery,
      cfg.wrapChars,
      cfg.wrapPreserveItems
    );
    out.push(...wrapped);
  }

  return out.join('\n');
}

export const ORGANIZE_COMMAND_GROUPS = (() => {
  const order: Array<'音符' | '显示' | '滤镜' | '媒体'> = ['音符', '显示', '滤镜', '媒体'];
  return order.map((cat) => ({
    category: cat,
    commands: ALPHA_COMMANDS.filter((c) => c.category === cat),
  }));
})();
