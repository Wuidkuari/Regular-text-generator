import {
  BezierAnchor,
  DEFAULT_EASING_ID,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
  evaluateEasing,
  fitCurveToBoundedBezierAnchors,
} from '../easings/easings';
import {
  AlphaAnalysisReport,
  GenericTemplatePart,
  analyzeAlphaOutput,
  analyzeAlphaTemplate,
} from './alphaSyntax';
import {
  RgbGradientAlgorithm,
  interpolateRgbGradient,
  normalizeHex6,
} from './colorGradient';
import { CompiledExpression, compileMathExpression } from './mathExpr';

export type VarCategory = 'x' | 'y' | 'rgb';
export type YMode = 'curve' | 'formula';
export type RgbEditMode = 'channels' | 'gradient';
export type WrapMode = 'items' | 'chars';
export type RgbAxis = 'R' | 'G' | 'B';
export type RgbSubChannel = 'merged' | RgbAxis;

export interface RgbGradientConfig {
  startHex: string;
  endHex: string;
  algorithm: RgbGradientAlgorithm;
  /** 'curve' (easing / Bezier) or 'formula' (Progress = f(t)) */
  mode: YMode;
  /** Math expression for Progress as a function of t in [0, 1] */
  formula: string;
  /** Transition progress curve (values outside [0, 1] cycle back and forth uniformly) */
  channel: CurveChannelConfig;
}

export interface CurveChannelConfig {
  easingId: string;
  power: number;
  leftValue: number;
  rightValue: number;
  useBezierEdit: boolean;
  bezierAnchors: BezierAnchor[];
}

export interface XVariableConfig {
  id: string;
  channel: CurveChannelConfig;
}

export interface YVariableConfig {
  id: string;
  mode: YMode;
  formula: string;
  channel: CurveChannelConfig;
}

export interface RgbAxisConfig {
  mode: YMode;
  formula: string;
  /** True = base-16 hex unified across this formula; False = decimal */
  hexMode: boolean;
  channel: CurveChannelConfig;
}

export interface RgbVariableConfig {
  id: string;
  rgbMode: RgbEditMode;
  activeSub: RgbSubChannel;
  R: RgbAxisConfig;
  G: RgbAxisConfig;
  B: RgbAxisConfig;
  gradient: RgbGradientConfig;
}

export type TemplatePart =
  | { kind: 'text'; value: string }
  | { kind: 'token'; varId: string };

export interface VariableMeta {
  id: string;
  category: VarCategory;
  name: string;
  colorClass: string;
}

export interface GeneratorConfig {
  template: TemplatePart[];
  alphaMode: boolean;
  /** When Alpha mode is active, clamp out-of-bounds values to effect limits (default true) */
  alphaClampBounds: boolean;
  sampleCount: number;
  precision: number;
  wrapMode: WrapMode;
  wrapEvery: number;
  wrapChars: number;
  wrapPreserveItems: boolean;
  /** Currently selected variable id (e.g. 'x_1', 'y_1', 'rgb_1') */
  activeVarId: string;
  xVars: XVariableConfig[];
  yVars: YVariableConfig[];
  rgbVars: RgbVariableConfig[];
}

export interface RgbEvaluatedSample {
  R: number;
  G: number;
  B: number;
  clampedR: number;
  clampedG: number;
  clampedB: number;
  outOfBounds: boolean;
  hexClamped: string;
  hexRaw: string;
}

export interface SamplePoint {
  index: number;
  t: number;
  /** Raw easing value per varId (for curve channels) */
  rawMap: Record<string, number>;
  /** Mapped / computed numeric value per varId (for x & y) */
  valMap: Record<string, number>;
  /** Evaluated RGB sample per rgb varId */
  rgbMap: Record<string, RgbEvaluatedSample>;
}

export interface HighlightSpanRange {
  start: number;
  end: number;
  commandName: string;
  clamped: boolean;
}

export interface ValidationItem {
  label: string;
  passed: boolean;
}

export interface GenerationResult {
  ok: boolean;
  errorMessage?: string;
  /** Per-variable formula errors (keyed by varId or `${rgbVarId}:${axis}`) */
  formulaErrors: Record<string, string>;
  outputText: string;
  renderedChunks: string[];
  samples: SamplePoint[];
  sampleCount: number;
  precision: number;
  charCount: number;
  validations: ValidationItem[];
  allValid: boolean;
  /** Out-of-bounds value character ranges in outputText to highlight in red */
  oobSpans: HighlightSpanRange[];
  hasOutOfBounds: boolean;
  alphaTemplateReport: AlphaAnalysisReport | null;
  alphaOutputReport: AlphaAnalysisReport | null;
}

export function createChannelConfig(
  easingId: string,
  leftValue: number,
  rightValue: number,
  power = 2,
  useBezierEdit = false
): CurveChannelConfig {
  const easing = EASING_MAP[easingId] ?? EASING_MAP[DEFAULT_EASING_ID] ?? EASINGS[0];
  return {
    easingId: easing.id,
    power,
    leftValue,
    rightValue,
    useBezierEdit,
    bezierAnchors: createAnchorsFromEasing(easing, power),
  };
}

export function createRgbAxisConfig(
  leftValue: number,
  rightValue: number,
  easingId = 'linear'
): RgbAxisConfig {
  return {
    mode: 'curve',
    formula: '0',
    hexMode: true,
    channel: createChannelConfig(easingId, leftValue, rightValue, 2, false),
  };
}

export function createRgbGradientConfig(
  startHex = '38E8FF',
  endHex = 'F472B6',
  algorithm: RgbGradientAlgorithm = 'hsl_short'
): RgbGradientConfig {
  return {
    startHex: normalizeHex6(startHex, '38E8FF'),
    endHex: normalizeHex6(endHex, 'F472B6'),
    algorithm,
    mode: 'curve',
    formula: 't',
    channel: createChannelConfig('linear', 0, 1, 2, false),
  };
}

export function createRgbVariable(id: string): RgbVariableConfig {
  return {
    id,
    rgbMode: 'channels',
    activeSub: 'merged',
    R: createRgbAxisConfig(56, 244, 'linear'),
    G: createRgbAxisConfig(232, 114, 'linear'),
    B: createRgbAxisConfig(255, 182, 'linear'),
    gradient: createRgbGradientConfig('38E8FF', 'F472B6', 'hsl_short'),
  };
}

export function createDefaultConfig(): GeneratorConfig {
  return {
    template: [
      { kind: 'text', value: '<SV*tap=' },
      { kind: 'token', varId: 'x_1' },
      { kind: 'text', value: '>,' },
    ],
    alphaMode: false,
    alphaClampBounds: true,
    sampleCount: 16,
    precision: 2,
    wrapMode: 'items',
    wrapEvery: 0,
    wrapChars: 0,
    wrapPreserveItems: true,
    activeVarId: 'x_1',
    xVars: [{ id: 'x_1', channel: createChannelConfig('linear', 0, 1, 2, false) }],
    yVars: [
      {
        id: 'y_1',
        mode: 'curve',
        formula: '1 - x',
        channel: createChannelConfig('linear', 0, 1, 2, false),
      },
    ],
    rgbVars: [createRgbVariable('rgb_1')],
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

function cloneRgbAxis(ax: RgbAxisConfig): RgbAxisConfig {
  return { ...ax, channel: cloneChannel(ax.channel) };
}

export function cloneConfig(cfg: GeneratorConfig): GeneratorConfig {
  return {
    ...cfg,
    template: cfg.template.map((p) => ({ ...p })),
    xVars: cfg.xVars.map((v) => ({ id: v.id, channel: cloneChannel(v.channel) })),
    yVars: cfg.yVars.map((v) => ({
      id: v.id,
      mode: v.mode,
      formula: v.formula,
      channel: cloneChannel(v.channel),
    })),
    rgbVars: cfg.rgbVars.map((v) => ({
      id: v.id,
      rgbMode: v.rgbMode,
      activeSub: v.activeSub,
      R: cloneRgbAxis(v.R),
      G: cloneRgbAxis(v.G),
      B: cloneRgbAxis(v.B),
      gradient: {
        ...v.gradient,
        channel: cloneChannel(v.gradient.channel),
      },
    })),
  };
}

/**
 * Compute all active variables with conditional naming:
 * - Single x -> "x"; multiple x -> "x1", "x2", ...
 * - Single y -> "y"; multiple y -> "y1", "y2", ...
 * - Single RGB -> "RGB"; multiple RGB -> "RGB1", "RGB2", ... (only visible when alphaMode === true)
 */
export function getVariableMetas(config: GeneratorConfig): VariableMeta[] {
  const metas: VariableMeta[] = [];

  config.xVars.forEach((v, idx) => {
    metas.push({
      id: v.id,
      category: 'x',
      name: config.xVars.length === 1 ? 'x' : `x${idx + 1}`,
      colorClass: 'token-x',
    });
  });

  config.yVars.forEach((v, idx) => {
    metas.push({
      id: v.id,
      category: 'y',
      name: config.yVars.length === 1 ? 'y' : `y${idx + 1}`,
      colorClass: 'token-y',
    });
  });

  if (config.alphaMode) {
    config.rgbVars.forEach((v, idx) => {
      metas.push({
        id: v.id,
        category: 'rgb',
        name: config.rgbVars.length === 1 ? 'RGB' : `RGB${idx + 1}`,
        colorClass: 'token-rgb',
      });
    });
  }

  return metas;
}

export function getVariableMetaMap(config: GeneratorConfig): Map<string, VariableMeta> {
  return new Map(getVariableMetas(config).map((m) => [m.id, m]));
}

export function getAllowedXVarNames(config: GeneratorConfig): string[] {
  if (config.xVars.length === 1) return ['x', 't'];
  const names = config.xVars.map((_, idx) => `x${idx + 1}`);
  return [...names, 't'];
}

/**
 * When turning Alpha mode OFF, convert any RGB tokens in the template into literal "RRGGBB".
 */
export function convertRgbTokensToLiteral(
  parts: TemplatePart[],
  rgbIds: Set<string>
): TemplatePart[] {
  const mapped: TemplatePart[] = parts.map((p) => {
    if (p.kind === 'token' && rgbIds.has(p.varId)) {
      return { kind: 'text', value: 'RRGGBB' };
    }
    return p;
  });
  return normalizeTemplate(mapped);
}

export function formatNumericValue(val: number, precision = 2): string {
  const digits = Math.max(0, Math.min(10, Math.floor(precision)));
  if (!Number.isFinite(val)) return (0).toFixed(digits);
  const threshold = Math.pow(10, -(digits + 1)) * 5;
  if (Math.abs(val) < threshold) {
    return (0).toFixed(digits);
  }
  const fixed = val.toFixed(digits);
  if (/^-0(?:\.0+)?$/.test(fixed)) {
    return (0).toFixed(digits);
  }
  return fixed;
}

function toHexByte(n: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(n)));
  return clamped.toString(16).toUpperCase().padStart(2, '0');
}

function toRawHexComponent(n: number): string {
  const r = Math.round(n);
  if (r < 0) return `-${Math.abs(r).toString(16).toUpperCase().padStart(2, '0')}`;
  return r.toString(16).toUpperCase().padStart(2, '0');
}

export function normalizeTemplate(parts: TemplatePart[]): TemplatePart[] {
  const result: TemplatePart[] = [];
  for (const part of parts) {
    if (part.kind === 'text') {
      const clean = part.value.replace(/\u00A0/g, ' ').replace(/[\r\n]/g, '');
      if (!clean) continue;
      const last = result[result.length - 1];
      if (last && last.kind === 'text') {
        last.value += clean;
      } else {
        result.push({ kind: 'text', value: clean });
      }
    } else {
      result.push({ kind: 'token', varId: part.varId });
    }
  }
  return result;
}

export function templateIsEmpty(parts: TemplatePart[]): boolean {
  return parts.every((p) => p.kind === 'text' && p.value.length === 0);
}

export function evaluateChannelAt(
  channel: CurveChannelConfig,
  t: number
): { raw: number; mapped: number } {
  const easing =
    EASING_MAP[channel.easingId] ?? EASING_MAP[DEFAULT_EASING_ID] ?? EASINGS[0];
  const raw = evaluateEasing(
    easing,
    t,
    channel.useBezierEdit,
    channel.bezierAnchors,
    channel.power
  );
  const mapped = channel.leftValue + (channel.rightValue - channel.leftValue) * raw;
  return { raw, mapped };
}

export interface CompiledRgbPlan {
  order: RgbAxis[];
  compiled: Partial<Record<RgbAxis, CompiledExpression>>;
  errors: Partial<Record<RgbAxis, string>>;
  gradientCompiled?: CompiledExpression;
  gradientError?: string;
}

/**
 * Compile and topologically validate R/G/B channel dependencies (pure DAG cycle check;
 * all 3 channels may use formulas as long as there is no circular reference) or gradient Progress = f(t).
 */
export function compileRgbVariablePlan(rgbVar: RgbVariableConfig): CompiledRgbPlan {
  if (rgbVar.rgbMode === 'gradient') {
    if (rgbVar.gradient.mode === 'formula') {
      const res = compileMathExpression(rgbVar.gradient.formula, {
        allowedVars: ['t'],
        hexMode: false,
        caseSensitiveVars: false,
      });
      if (!res.ok) {
        return { order: ['R', 'G', 'B'], compiled: {}, errors: {}, gradientError: res.error };
      }
      return { order: ['R', 'G', 'B'], compiled: {}, errors: {}, gradientCompiled: res };
    }
    return { order: ['R', 'G', 'B'], compiled: {}, errors: {} };
  }

  const axes: RgbAxis[] = ['R', 'G', 'B'];
  const errors: Partial<Record<RgbAxis, string>> = {};
  const compiled: Partial<Record<RgbAxis, CompiledExpression>> = {};
  const deps: Record<RgbAxis, RgbAxis[]> = { R: [], G: [], B: [] };

  for (const ax of axes) {
    const cfg = rgbVar[ax];
    if (cfg.mode !== 'formula') continue;
    const others = axes.filter((o) => o !== ax);
    const res = compileMathExpression(cfg.formula, {
      allowedVars: [...others, 't'],
      hexMode: cfg.hexMode,
      caseSensitiveVars: true,
    });
    if (!res.ok) {
      errors[ax] = res.error;
    } else {
      compiled[ax] = res;
      deps[ax] = res.referencedVars.filter(
        (v): v is RgbAxis => v === 'R' || v === 'G' || v === 'B'
      );
    }
  }

  // Topological sort + pure cycle detection (no arbitrary curve-channel count restriction)
  const state: Record<RgbAxis, 0 | 1 | 2> = { R: 0, G: 0, B: 0 };
  const order: RgbAxis[] = [];

  const visit = (ax: RgbAxis, trail: RgbAxis[]) => {
    if (state[ax] === 2) return;
    if (state[ax] === 1) {
      const cycleStart = trail.indexOf(ax);
      const cycleNodes = cycleStart >= 0 ? trail.slice(cycleStart) : trail;
      const cycleStr = [...cycleNodes, ax].join(' → ');
      for (const node of trail) {
        if (rgbVar[node].mode === 'formula') {
          errors[node] = `检测到循环引用：${cycleStr}`;
        }
      }
      return;
    }
    state[ax] = 1;
    for (const dep of deps[ax]) {
      visit(dep, [...trail, ax]);
    }
    state[ax] = 2;
    order.push(ax);
  };

  for (const ax of axes) {
    if (state[ax] === 0) visit(ax, []);
  }

  return { order, compiled, errors };
}

export function evaluateRgbAt(
  rgbVar: RgbVariableConfig,
  plan: CompiledRgbPlan,
  t: number
): RgbEvaluatedSample {
  if (rgbVar.rgbMode === 'gradient') {
    const progress =
      rgbVar.gradient.mode === 'formula'
        ? plan.gradientCompiled && !plan.gradientError
          ? plan.gradientCompiled.evaluate({ t })
          : 0
        : evaluateChannelAt(rgbVar.gradient.channel, t).mapped;
    const [r, g, b] = interpolateRgbGradient(
      rgbVar.gradient.startHex,
      rgbVar.gradient.endHex,
      rgbVar.gradient.algorithm,
      progress
    );
    const clampedR = Math.max(0, Math.min(255, Math.round(r)));
    const clampedG = Math.max(0, Math.min(255, Math.round(g)));
    const clampedB = Math.max(0, Math.min(255, Math.round(b)));
    const hex = `${toHexByte(clampedR)}${toHexByte(clampedG)}${toHexByte(clampedB)}`;
    return {
      R: r,
      G: g,
      B: b,
      clampedR,
      clampedG,
      clampedB,
      outOfBounds: false,
      hexClamped: hex,
      hexRaw: hex,
    };
  }

  const vals: Record<RgbAxis, number> = { R: 0, G: 0, B: 0 };

  for (const ax of plan.order) {
    const cfg = rgbVar[ax];
    if (cfg.mode === 'curve') {
      vals[ax] = evaluateChannelAt(cfg.channel, t).mapped;
    } else {
      const expr = plan.compiled[ax];
      if (expr && !plan.errors[ax]) {
        vals[ax] = expr.evaluate({ R: vals.R, G: vals.G, B: vals.B, t });
      } else {
        vals[ax] = 0;
      }
    }
  }

  const clampedR = Math.max(0, Math.min(255, Math.round(vals.R)));
  const clampedG = Math.max(0, Math.min(255, Math.round(vals.G)));
  const clampedB = Math.max(0, Math.min(255, Math.round(vals.B)));
  const outOfBounds =
    vals.R < -0.5 ||
    vals.R > 255.5 ||
    vals.G < -0.5 ||
    vals.G > 255.5 ||
    vals.B < -0.5 ||
    vals.B > 255.5;

  return {
    R: vals.R,
    G: vals.G,
    B: vals.B,
    clampedR,
    clampedG,
    clampedB,
    outOfBounds,
    hexClamped: `${toHexByte(clampedR)}${toHexByte(clampedG)}${toHexByte(clampedB)}`,
    hexRaw: `${toRawHexComponent(vals.R)}${toRawHexComponent(vals.G)}${toRawHexComponent(vals.B)}`,
  };
}

/**
 * Convert an RGB variable from gradient transition mode into 3 independent R/G/B channel Bezier curves
 * (0..255 mapped range, strictly bounded with zero overshoot) so the user can fine-tune each channel.
 */
export function convertRgbGradientToChannelBeziers(
  rgbVar: RgbVariableConfig
): RgbVariableConfig {
  const gradPlan = compileRgbVariablePlan(rgbVar);
  const sampleChannelNorm = (channelIdx: 0 | 1 | 2) => (t: number) => {
    const progress =
      rgbVar.gradient.mode === 'formula'
        ? gradPlan.gradientCompiled && !gradPlan.gradientError
          ? gradPlan.gradientCompiled.evaluate({ t })
          : 0
        : evaluateChannelAt(rgbVar.gradient.channel, t).mapped;
    const rgb = interpolateRgbGradient(
      rgbVar.gradient.startHex,
      rgbVar.gradient.endHex,
      rgbVar.gradient.algorithm,
      progress
    );
    return Math.max(0, Math.min(1, rgb[channelIdx] / 255));
  };

  const makeAxis = (channelIdx: 0 | 1 | 2, prev: RgbAxisConfig): RgbAxisConfig => ({
    ...prev,
    mode: 'curve',
    channel: {
      easingId: 'linear',
      power: 2,
      leftValue: 0,
      rightValue: 255,
      useBezierEdit: true,
      bezierAnchors: fitCurveToBoundedBezierAnchors(sampleChannelNorm(channelIdx)),
    },
  });

  return {
    ...rgbVar,
    rgbMode: 'channels',
    activeSub: 'merged',
    R: makeAxis(0, rgbVar.R),
    G: makeAxis(1, rgbVar.G),
    B: makeAxis(2, rgbVar.B),
  };
}

interface ChunkPiece {
  text: string;
  oob?: { commandName: string; clamped: boolean };
}

/**
 * Split a single unit's ChunkPiece[] into comma-delimited sub-items (ignoring commas inside <...>, (...), [...], {...})
 * so per-line wrapping (`按项` / `按字数` + `保留完整项`) preserves exact OOB spans.
 */
function splitChunkPiecesByTopLevelComma(pieces: ChunkPiece[]): ChunkPiece[][] {
  const groups: ChunkPiece[][] = [];
  let cur: ChunkPiece[] = [];
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;

  for (const piece of pieces) {
    let segStart = 0;
    const txt = piece.text;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      if (ch === '<') angle++;
      else if (ch === '>' && angle > 0) angle--;
      else if (ch === '(') paren++;
      else if (ch === ')' && paren > 0) paren--;
      else if (ch === '[') bracket++;
      else if (ch === ']' && bracket > 0) bracket--;
      else if (ch === '{') brace++;
      else if (ch === '}' && brace > 0) brace--;
      else if (ch === ',' && angle === 0 && paren === 0 && bracket === 0 && brace === 0) {
        cur.push({ text: txt.slice(segStart, i + 1), oob: piece.oob });
        groups.push(cur);
        cur = [];
        segStart = i + 1;
      }
    }
    if (segStart < txt.length) {
      cur.push({ text: txt.slice(segStart), oob: piece.oob });
    }
  }
  if (cur.length > 0) {
    groups.push(cur);
  }
  return groups.length > 0 ? groups : [pieces];
}

function assembleWrappedPieces(
  chunkPiecesList: ChunkPiece[][],
  wrapMode: WrapMode,
  wrapEvery: number,
  wrapChars: number,
  wrapPreserveItems: boolean,
  braceUnitNewline = false
): { outputText: string; oobSpans: HighlightSpanRange[]; renderedChunks: string[] } {
  const renderedChunks = chunkPiecesList.map((pieces) =>
    pieces.map((p) => p.text).join('')
  );

  // Build flat char-tagged stream or line-grouped stream to preserve exact highlight offsets
  const oobSpans: HighlightSpanRange[] = [];

  const appendLinesOfPieces = (lines: ChunkPiece[][]): string => {
    let out = '';
    lines.forEach((linePieces, lineIdx) => {
      for (const piece of linePieces) {
        const start = out.length;
        out += piece.text;
        const end = out.length;
        if (piece.oob && end > start) {
          oobSpans.push({
            start,
            end,
            commandName: piece.oob.commandName,
            clamped: piece.oob.clamped,
          });
        }
      }
      if (lineIdx < lines.length - 1) {
        out += '\n';
      }
    });
    return out;
  };

  // When template starts with `{...}` (e.g. `{8}<SV*x>,`), each repeated unit automatically
  // ends on its own line, and the wrap rules below execute independently on each line!
  if (braceUnitNewline) {
    const wrappedLines: ChunkPiece[][] = [];

    for (const unitPieces of chunkPiecesList) {
      if (wrapMode === 'items') {
        if (wrapEvery <= 0) {
          wrappedLines.push(unitPieces);
        } else {
          const subItems = splitChunkPiecesByTopLevelComma(unitPieces);
          for (let i = 0; i < subItems.length; i += wrapEvery) {
            const merged: ChunkPiece[] = [];
            for (let j = i; j < Math.min(subItems.length, i + wrapEvery); j++) {
              merged.push(...subItems[j]);
            }
            wrappedLines.push(merged);
          }
        }
      } else {
        // wrapMode === 'chars'
        if (wrapChars <= 0) {
          wrappedLines.push(unitPieces);
        } else if (wrapPreserveItems) {
          const subItems = splitChunkPiecesByTopLevelComma(unitPieces);
          let curLine: ChunkPiece[] = [];
          let curLen = 0;
          for (const sub of subItems) {
            const subLen = sub.reduce((acc, p) => acc + p.text.length, 0);
            if (curLine.length === 0) {
              curLine = [...sub];
              curLen = subLen;
            } else if (curLen + subLen <= wrapChars) {
              curLine.push(...sub);
              curLen += subLen;
            } else {
              wrappedLines.push(curLine);
              curLine = [...sub];
              curLen = subLen;
            }
          }
          if (curLine.length > 0) wrappedLines.push(curLine);
        } else {
          // Strict per-line character wrap
          const lineChars: Array<{ ch: string; oob?: { commandName: string; clamped: boolean } }> = [];
          for (const piece of unitPieces) {
            for (let k = 0; k < piece.text.length; k++) {
              lineChars.push({ ch: piece.text[k], oob: piece.oob });
            }
          }
          if (lineChars.length === 0) {
            wrappedLines.push([]);
          } else {
            for (let i = 0; i < lineChars.length; i += wrapChars) {
              const slice = lineChars.slice(i, i + wrapChars);
              const piecesOut: ChunkPiece[] = [];
              for (const item of slice) {
                const prev = piecesOut[piecesOut.length - 1];
                if (
                  prev &&
                  prev.oob?.commandName === item.oob?.commandName &&
                  prev.oob?.clamped === item.oob?.clamped &&
                  Boolean(prev.oob) === Boolean(item.oob)
                ) {
                  prev.text += item.ch;
                } else {
                  piecesOut.push({ text: item.ch, oob: item.oob });
                }
              }
              wrappedLines.push(piecesOut);
            }
          }
        }
      }
    }

    const outputText = appendLinesOfPieces(wrappedLines);
    return { outputText, oobSpans, renderedChunks };
  }

  const appendChunksWithSpans = (
    linesOfChunkIndices: number[][]
  ): string => {
    const lines = linesOfChunkIndices.map((indices) =>
      indices.flatMap((cIdx) => chunkPiecesList[cIdx])
    );
    return appendLinesOfPieces(lines);
  };

  if (wrapMode === 'items') {
    if (wrapEvery <= 0) {
      const outputText = appendChunksWithSpans([renderedChunks.map((_, i) => i)]);
      return { outputText, oobSpans, renderedChunks };
    }
    const groups: number[][] = [];
    for (let i = 0; i < renderedChunks.length; i += wrapEvery) {
      const g: number[] = [];
      for (let j = i; j < Math.min(renderedChunks.length, i + wrapEvery); j++) {
        g.push(j);
      }
      groups.push(g);
    }
    const outputText = appendChunksWithSpans(groups);
    return { outputText, oobSpans, renderedChunks };
  }

  // wrapMode === 'chars'
  if (wrapChars <= 0) {
    const outputText = appendChunksWithSpans([renderedChunks.map((_, i) => i)]);
    return { outputText, oobSpans, renderedChunks };
  }

  if (wrapPreserveItems) {
    const groups: number[][] = [];
    let currentGroup: number[] = [];
    let currentLen = 0;
    for (let i = 0; i < renderedChunks.length; i++) {
      const len = renderedChunks[i].length;
      if (currentGroup.length === 0) {
        currentGroup = [i];
        currentLen = len;
      } else if (currentLen + len <= wrapChars) {
        currentGroup.push(i);
        currentLen += len;
      } else {
        groups.push(currentGroup);
        currentGroup = [i];
        currentLen = len;
      }
    }
    if (currentGroup.length > 0) groups.push(currentGroup);
    const outputText = appendChunksWithSpans(groups);
    return { outputText, oobSpans, renderedChunks };
  }

  // Strict char wrap (splitting across items): map per-char OOB flags cleanly
  const flatChars: Array<{ ch: string; oob?: { commandName: string; clamped: boolean } }> =
    [];
  for (const pieces of chunkPiecesList) {
    for (const piece of pieces) {
      for (let k = 0; k < piece.text.length; k++) {
        flatChars.push({ ch: piece.text[k], oob: piece.oob });
      }
    }
  }

  let out = '';
  let activeSpan: HighlightSpanRange | null = null;
  for (let i = 0; i < flatChars.length; i++) {
    if (i > 0 && i % wrapChars === 0) {
      if (activeSpan) {
        oobSpans.push(activeSpan);
        activeSpan = null;
      }
      out += '\n';
    }
    const pos = out.length;
    const item = flatChars[i];
    out += item.ch;
    if (item.oob) {
      if (activeSpan && activeSpan.end === pos) {
        activeSpan.end = pos + 1;
      } else {
        if (activeSpan) oobSpans.push(activeSpan);
        activeSpan = {
          start: pos,
          end: pos + 1,
          commandName: item.oob.commandName,
          clamped: item.oob.clamped,
        };
      }
    } else if (activeSpan) {
      oobSpans.push(activeSpan);
      activeSpan = null;
    }
  }
  if (activeSpan) oobSpans.push(activeSpan);

  return { outputText: out, oobSpans, renderedChunks };
}

export function generateText(config: GeneratorConfig): GenerationResult {
  const sampleCount = Math.floor(Number(config.sampleCount));
  const precision = Math.max(0, Math.min(10, Math.floor(Number(config.precision) || 0)));
  const wrapEvery = Math.max(0, Math.floor(Number(config.wrapEvery) || 0));
  const wrapChars = Math.max(0, Math.floor(Number(config.wrapChars) || 0));

  const formulaErrors: Record<string, string> = {};
  const metaMap = getVariableMetaMap(config);
  const normalized = normalizeTemplate(config.template);

  // Alpha template analysis (runs whenever alphaMode is ON)
  let alphaTemplateReport: AlphaAnalysisReport | null = null;
  if (config.alphaMode) {
    const genericParts: GenericTemplatePart[] = normalized.map((p) => {
      if (p.kind === 'text') return { kind: 'text', value: p.value };
      const meta = metaMap.get(p.varId);
      return {
        kind: 'token',
        tokenId: p.varId,
        tokenCategory: meta?.category ?? 'x',
      };
    });
    alphaTemplateReport = analyzeAlphaTemplate(genericParts);
  }

  if (!Number.isFinite(sampleCount) || sampleCount < 1) {
    return {
      ok: false,
      errorMessage: '采样数必须为正整数',
      formulaErrors,
      outputText: '',
      renderedChunks: [],
      samples: [],
      sampleCount: 0,
      precision,
      charCount: 0,
      validations: [],
      allValid: false,
      oobSpans: [],
      hasOutOfBounds: false,
      alphaTemplateReport,
      alphaOutputReport: null,
    };
  }

  // Compile all y formulas
  const allowedXNames = getAllowedXVarNames(config);
  const compiledY = new Map<string, CompiledExpression>();
  for (const yv of config.yVars) {
    if (yv.mode === 'formula') {
      const res = compileMathExpression(yv.formula, {
        allowedVars: allowedXNames,
        hexMode: false,
        caseSensitiveVars: false,
      });
      if (!res.ok) {
        formulaErrors[yv.id] = res.error;
      } else {
        compiledY.set(yv.id, res);
      }
    }
  }

  // Compile all RGB plans
  const rgbPlans = new Map<string, ReturnType<typeof compileRgbVariablePlan>>();
  if (config.alphaMode) {
    for (const rv of config.rgbVars) {
      const plan = compileRgbVariablePlan(rv);
      rgbPlans.set(rv.id, plan);
      if (plan.gradientError) {
        formulaErrors[`${rv.id}:gradient`] = plan.gradientError;
      }
      (['R', 'G', 'B'] as RgbAxis[]).forEach((ax) => {
        if (plan.errors[ax]) {
          formulaErrors[`${rv.id}:${ax}`] = plan.errors[ax]!;
        }
      });
    }
  }

  // Evaluate samples across all variables
  const samples: SamplePoint[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = sampleCount <= 1 ? 0 : i / (sampleCount - 1);
    const rawMap: Record<string, number> = {};
    const valMap: Record<string, number> = {};
    const rgbMap: Record<string, RgbEvaluatedSample> = {};
    const xLookupForFormula: Record<string, number> = { t };

    config.xVars.forEach((xv, idx) => {
      const ev = evaluateChannelAt(xv.channel, t);
      rawMap[xv.id] = ev.raw;
      valMap[xv.id] = ev.mapped;
      if (config.xVars.length === 1) {
        xLookupForFormula['x'] = ev.mapped;
      } else {
        xLookupForFormula[`x${idx + 1}`] = ev.mapped;
      }
    });

    for (const yv of config.yVars) {
      if (yv.mode === 'formula') {
        const expr = compiledY.get(yv.id);
        const yVal = expr ? expr.evaluate(xLookupForFormula) : 0;
        rawMap[yv.id] = yVal;
        valMap[yv.id] = yVal;
      } else {
        const ev = evaluateChannelAt(yv.channel, t);
        rawMap[yv.id] = ev.raw;
        valMap[yv.id] = ev.mapped;
      }
    }

    if (config.alphaMode) {
      for (const rv of config.rgbVars) {
        const plan = rgbPlans.get(rv.id)!;
        rgbMap[rv.id] = evaluateRgbAt(rv, plan, t);
      }
    }

    samples.push({ index: i, t, rawMap, valMap, rgbMap });
  }

  // Check if any used token has a formula error
  const usedVarIds = new Set(
    normalized
      .filter((p): p is { kind: 'token'; varId: string } => p.kind === 'token')
      .map((p) => p.varId)
  );

  for (const vid of usedVarIds) {
    if (formulaErrors[vid]) {
      const meta = metaMap.get(vid);
      return {
        ok: false,
        errorMessage: `${meta?.name ?? vid} 表达式错误：${formulaErrors[vid]}`,
        formulaErrors,
        outputText: '',
        renderedChunks: [],
        samples,
        sampleCount,
        precision,
        charCount: 0,
        validations: [{ label: formulaErrors[vid], passed: false }],
        allValid: false,
        oobSpans: [],
        hasOutOfBounds: false,
        alphaTemplateReport,
        alphaOutputReport: null,
      };
    }
    if (formulaErrors[`${vid}:gradient`]) {
      const meta = metaMap.get(vid);
      return {
        ok: false,
        errorMessage: `${meta?.name ?? 'RGB'} 渐变公式错误：${formulaErrors[`${vid}:gradient`]}`,
        formulaErrors,
        outputText: '',
        renderedChunks: [],
        samples,
        sampleCount,
        precision,
        charCount: 0,
        validations: [{ label: formulaErrors[`${vid}:gradient`], passed: false }],
        allValid: false,
        oobSpans: [],
        hasOutOfBounds: false,
        alphaTemplateReport,
        alphaOutputReport: null,
      };
    }
    for (const ax of ['R', 'G', 'B'] as RgbAxis[]) {
      const key = `${vid}:${ax}`;
      if (formulaErrors[key]) {
        const meta = metaMap.get(vid);
        return {
          ok: false,
          errorMessage: `${meta?.name ?? 'RGB'}.${ax} 错误：${formulaErrors[key]}`,
          formulaErrors,
          outputText: '',
          renderedChunks: [],
          samples,
          sampleCount,
          precision,
          charCount: 0,
          validations: [{ label: formulaErrors[key], passed: false }],
          allValid: false,
          oobSpans: [],
          hasOutOfBounds: false,
          alphaTemplateReport,
          alphaOutputReport: null,
        };
      }
    }
  }

  if (templateIsEmpty(normalized)) {
    return {
      ok: false,
      errorMessage: '模板为空',
      formulaErrors,
      outputText: '',
      renderedChunks: [],
      samples,
      sampleCount,
      precision,
      charCount: 0,
      validations: [{ label: '模板为空', passed: false }],
      allValid: false,
      oobSpans: [],
      hasOutOfBounds: false,
      alphaTemplateReport,
      alphaOutputReport: null,
    };
  }

  // Render chunks with Alpha out-of-bounds detection & optional clamping
  const tokenConstraints = alphaTemplateReport?.tokenConstraints;
  const chunkPiecesList: ChunkPiece[][] = samples.map((sample) =>
    normalized.map((part, partIdx): ChunkPiece => {
      if (part.kind === 'text') {
        return { text: part.value };
      }

      const meta = metaMap.get(part.varId);
      if (!meta) {
        return { text: '' };
      }

      if (meta.category === 'rgb') {
        const rgbSample = sample.rgbMap[part.varId];
        if (!rgbSample) return { text: '000000' };
        const clamped = config.alphaClampBounds;
        const text = clamped ? rgbSample.hexClamped : rgbSample.hexRaw;
        return {
          text,
          oob: rgbSample.outOfBounds
            ? {
                commandName: tokenConstraints?.get(partIdx)?.commandName ?? meta.name,
                clamped,
              }
            : undefined,
        };
      }

      const rawVal = sample.valMap[part.varId] ?? 0;
      const constraint = config.alphaMode ? tokenConstraints?.get(partIdx) : undefined;
      if (constraint?.bounds) {
        const [lo, hi] = constraint.bounds;
        if (rawVal < lo || rawVal > hi) {
          const finalVal = config.alphaClampBounds
            ? Math.max(lo, Math.min(hi, rawVal))
            : rawVal;
          return {
            text: formatNumericValue(finalVal, precision),
            oob: {
              commandName: constraint.commandName,
              clamped: config.alphaClampBounds,
            },
          };
        }
      }

      return { text: formatNumericValue(rawVal, precision) };
    })
  );

  // Alpha mode ONLY: if template starts with `{...}` (e.g. `{8}<SV*x>,`), each repeated unit ends with a newline
  const rawTemplateHead = normalized
    .map((p) => (p.kind === 'text' ? p.value : '1'))
    .join('');
  const braceUnitNewline = config.alphaMode && /^\s*\{[^}]*\}/.test(rawTemplateHead);

  const { outputText, oobSpans, renderedChunks } = assembleWrappedPieces(
    chunkPiecesList,
    config.wrapMode,
    wrapEvery,
    wrapChars,
    config.wrapPreserveItems,
    braceUnitNewline
  );

  // Run overall Alpha output syntax & overlap check
  const alphaOutputReport = config.alphaMode ? analyzeAlphaOutput(outputText) : null;

  const validations: ValidationItem[] = [];
  for (const xv of config.xVars) {
    const meta = metaMap.get(xv.id);
    const e = EASING_MAP[xv.channel.easingId] ?? EASINGS[0];
    validations.push({
      label: `${meta?.name ?? 'x'}: ${
        xv.channel.useBezierEdit
          ? `自由编辑(${xv.channel.bezierAnchors.length}点)`
          : `${e.indexLabel}.${e.name}`
      }`,
      passed: true,
    });
  }
  for (const yv of config.yVars) {
    const meta = metaMap.get(yv.id);
    const e = EASING_MAP[yv.channel.easingId] ?? EASINGS[0];
    validations.push({
      label:
        yv.mode === 'formula'
          ? `${meta?.name ?? 'y'} = ${yv.formula.trim()}`
          : `${meta?.name ?? 'y'}: ${
              yv.channel.useBezierEdit
                ? `自由编辑(${yv.channel.bezierAnchors.length}点)`
                : `${e.indexLabel}.${e.name}`
            }`,
      passed: !formulaErrors[yv.id],
    });
  }

  return {
    ok: true,
    formulaErrors,
    outputText,
    renderedChunks,
    samples,
    sampleCount,
    precision,
    charCount: outputText.length,
    validations,
    allValid: validations.every((v) => v.passed),
    oobSpans,
    hasOutOfBounds: oobSpans.length > 0,
    alphaTemplateReport,
    alphaOutputReport,
  };
}
