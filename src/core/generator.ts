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
  TemplateCharSpan,
  analyzeAlphaOutput,
  analyzeAlphaTemplate,
  analyzeAlphaTemplateMarkers,
} from './alphaSyntax';
import {
  RgbGradientAlgorithm,
  interpolateRgbGradient,
  normalizeHex6,
} from './colorGradient';
import {
  CompiledExpression,
  MATH_CONSTANTS,
  MATH_FUNCTIONS,
  RANDOM_FUNCTION_NAME,
  compileMathExpression,
  generateRandomSeed,
  isValidPythonIdentifier,
  rewriteFormulaIdentifiers,
} from './mathExpr';

export type VarCategory = 'x' | 'rgb';
export type YMode = 'curve' | 'formula';
export type WrapMode = 'items' | 'chars';
export type RgbEditMode = 'channels' | 'gradient';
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
  /** Variable identifier name (auto-named x/x1/x2... or custom Python identifier) */
  name: string;
  /** True if user manually renamed this variable (never auto-flipped between x and x1) */
  userNamed: boolean;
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
  /** Global random seed shared by all RAND(...) calls in a generation */
  randomSeed: number;
  /** Currently selected variable id (e.g. 'x_1', 'rgb_1') */
  activeVarId: string;
  xVars: XVariableConfig[];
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
  /** Detected leading single positive integer `(BPM)` in Alpha mode (auto-fills playback BPM) */
  hoistedBpm: number | null;
  /** Detected leading single positive integer `{N}` in Alpha mode (auto-fills playback subdivision) */
  hoistedDiv: number | null;
  /** Optional Arg Pre-Advance SV preview samples (keyed by ARG_PRE_VAR_ID) */
  argPreSamples?: SamplePoint[];
  /** Optional Arg Post-Hit SV preview samples (keyed by ARG_POST_VAR_ID) */
  argPostHitSamples?: SamplePoint[];
  /** Optional Arg Pre-Advance SV computed ending value (for live sync with post-pre constant SV) */
  argPreEndSv?: number;
  /** Optional Arg Pre-Advance actual duration in seconds */
  argPreDurSec?: number;
  /** Optional Arg active migrated note group count (upper bound for pre-advance refNoteIndex) */
  argActiveNoteCount?: number;
  /** Optional Arg Pre-Advance computed target end radius when in `note_position` mode */
  argPreTargetEndR?: number;
  /** Optional Spacing SV Stage-1 overall curve preview samples */
  spacingOverallSamples?: SamplePoint[];
  /** Optional Spacing SV Stage-2 spacing ratio curve preview samples */
  spacingStage2RatioSamples?: SamplePoint[];
  /** Optional Spacing SV Stage-2 overall curve preview samples */
  spacingStage2OverallSamples?: SamplePoint[];
  /** Optional Spacing SV Stage-1 duration in seconds (to 1st note hit) */
  spacingStage1DurSec?: number;
  /** Optional Spacing SV Stage-2 duration in seconds (after 1st note hit) */
  spacingStage2DurSec?: number;
  /** Optional Spacing SV Stage-1 ending SV of the 1st note */
  spacingStage1EndSv?: number;
  /** Optional Spacing SV Stage-1 spacing ratio ending value s1(1) */
  spacingStage1SpacingEnd?: number;
  /** Optional Spacing SV synced Stage-2 constant SV = s1(1) * stage1EndSv */
  spacingSyncedPostSv?: number;
  /** Optional Spacing SV Stage-1 locked target end radius for refNote in note_position mode */
  spacingStage1TargetEndR?: number;
  /** Optional Spacing SV normalized hit time t in [0, 1] of Stage-2 chosen reference note */
  spacingRefHitT?: number;
  /** Optional Spacing SV active migrated note count */
  spacingActiveNoteCount?: number;
  /** Optional Spacing SV total timeline duration in seconds (lead + chart) */
  spacingTotalDurSec?: number;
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

export function createXVariable(
  id: string,
  name: string,
  userNamed = false,
  defaultFormula = 't'
): XVariableConfig {
  return {
    id,
    name,
    userNamed,
    mode: 'curve',
    formula: defaultFormula,
    channel: createChannelConfig('linear', 0, 1, 2, false),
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
    randomSeed: generateRandomSeed(),
    activeVarId: 'x_1',
    xVars: [createXVariable('x_1', 'x', false, 't')],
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
    xVars: cfg.xVars.map((v) => ({
      id: v.id,
      name: v.name,
      userNamed: v.userNamed,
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
 * Compare two GeneratorConfigs for semantic generation equality, ignoring `randomSeed`
 * and pure UI selection fields (`activeVarId`, `rgbVars[*].activeSub`).
 */
export function areGenerationConfigsEqualIgnoringSeed(
  a: GeneratorConfig,
  b: GeneratorConfig
): boolean {
  const canonicalize = (cfg: GeneratorConfig) => ({
    template: normalizeTemplate(cfg.template),
    alphaMode: cfg.alphaMode,
    alphaClampBounds: cfg.alphaClampBounds,
    sampleCount: cfg.sampleCount,
    precision: cfg.precision,
    wrapMode: cfg.wrapMode,
    wrapEvery: cfg.wrapEvery,
    wrapChars: cfg.wrapChars,
    wrapPreserveItems: cfg.wrapPreserveItems,
    xVars: cfg.xVars,
    rgbVars: cfg.rgbVars.map(({ activeSub: _sub, ...rest }) => rest),
  });
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}

const HIGHER_AUTO_X_RE = /^x([2-9]|[1-9]\d+)$/;

/**
 * Pick the earliest unused name from `(x / x1), x2, x3, ...`:
 * - First slot is `x` when no `x2, x3, ...` exists, otherwise `x1`.
 */
export function allocateNextAutoXName(xVars: XVariableConfig[]): string {
  const taken = new Set(xVars.map((v) => v.name));
  const hasHigher = xVars.some((v) => HIGHER_AUTO_X_RE.test(v.name));
  const firstSlot = hasHigher ? 'x1' : 'x';
  if (!taken.has(firstSlot)) {
    return firstSlot;
  }
  for (let n = 2; n < 10000; n++) {
    const candidate = `x${n}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return `x${xVars.length + 1}`;
}

/**
 * Reconcile auto-named slot-1 variable (`userNamed === false`):
 * - When `x2, x3, ...` exists, auto-named `x` becomes `x1`.
 * - When no `x2, x3, ...` exists, auto-named `x1` reverts to `x`.
 * - User-renamed variables (`userNamed === true`) are NEVER altered.
 * Rewrites all formula references cleanly when an auto-rename occurs.
 */
export function reconcileAutoXNames(xVars: XVariableConfig[]): XVariableConfig[] {
  const hasHigher = xVars.some((v) => HIGHER_AUTO_X_RE.test(v.name));
  const taken = new Set(xVars.map((v) => v.name));
  const renameMap: Record<string, string> = {};

  const renamedVars = xVars.map((v) => {
    if (v.userNamed) return v;
    if (hasHigher && v.name === 'x' && !taken.has('x1')) {
      renameMap['x'] = 'x1';
      taken.delete('x');
      taken.add('x1');
      return { ...v, name: 'x1' };
    }
    if (!hasHigher && v.name === 'x1' && !taken.has('x')) {
      renameMap['x1'] = 'x';
      taken.delete('x1');
      taken.add('x');
      return { ...v, name: 'x' };
    }
    return v;
  });

  if (Object.keys(renameMap).length === 0) {
    return renamedVars;
  }

  return renamedVars.map((v) => ({
    ...v,
    formula: rewriteFormulaIdentifiers(v.formula, renameMap, true),
  }));
}

export const MAX_VAR_NAME_LEN = 20;

/**
 * Validate a candidate custom name for an `x` variable:
 * - Non-empty, max 20 chars
 * - Valid Python 3 identifier (not a Python keyword)
 * - Not colliding with RGB/RGB1.../RRGGBB..., built-in `t`/constants/functions, or another x variable
 */
export function validateXVariableName(
  rawName: string,
  currentVarId: string,
  xVars: XVariableConfig[]
): { ok: true; name: string } | { ok: false; error: string } {
  const name = rawName.trim();
  if (!name) {
    return { ok: false, error: '变量名不能为空' };
  }
  if (name.length > MAX_VAR_NAME_LEN) {
    return { ok: false, error: `变量名不能超过 ${MAX_VAR_NAME_LEN} 个字符` };
  }
  if (!isValidPythonIdentifier(name)) {
    return {
      ok: false,
      error: '不符合 Python 变量命名规则（须以字母或下划线开头，且不能为关键字）',
    };
  }
  if (/^RGB\d*$/i.test(name) || /^RRGGBB\d*$/i.test(name)) {
    return { ok: false, error: `名称 “${name}” 已被占用` };
  }
  const lower = name.toLowerCase();
  if (name === 't' || MATH_CONSTANTS.includes(lower)) {
    return { ok: false, error: `名称 “${name}” 已被内置符号占用` };
  }
  if (name === RANDOM_FUNCTION_NAME || MATH_FUNCTIONS.includes(lower)) {
    return { ok: false, error: `名称 “${name}” 已被内置函数占用` };
  }
  if (xVars.some((v) => v.id !== currentVarId && v.name === name)) {
    return { ok: false, error: `名称 “${name}” 已被占用` };
  }
  return { ok: true, name };
}

/**
 * Compute all variables for template token rendering & DOM persistence:
 * - Includes RGB variables even when `alphaMode === false`, rendered as atomic white `RRGGBB` / `RRGGBB1`...
 * - Restores seamlessly to rainbow `RGB` / `RGB1`... when `alphaMode` is turned back ON.
 */
export function getAllVariableMetas(config: GeneratorConfig): VariableMeta[] {
  const metas: VariableMeta[] = [];

  config.xVars.forEach((v) => {
    metas.push({
      id: v.id,
      category: 'x',
      name: v.name,
      colorClass: 'token-x',
    });
  });

  config.rgbVars.forEach((v, idx) => {
    if (config.alphaMode) {
      metas.push({
        id: v.id,
        category: 'rgb',
        name: config.rgbVars.length === 1 ? 'RGB' : `RGB${idx + 1}`,
        colorClass: 'token-rgb',
      });
    } else {
      metas.push({
        id: v.id,
        category: 'rgb',
        name: config.rgbVars.length === 1 ? 'RRGGBB' : `RRGGBB${idx + 1}`,
        colorClass: 'token-rgb-plain',
      });
    }
  });

  return metas;
}

/**
 * Compute active editable variables (RGB tabs & insert buttons are visible only when `alphaMode === true`).
 */
export function getVariableMetas(config: GeneratorConfig): VariableMeta[] {
  return getAllVariableMetas(config).filter(
    (m) => config.alphaMode || m.category !== 'rgb'
  );
}

export function getVariableMetaMap(config: GeneratorConfig): Map<string, VariableMeta> {
  return new Map(getAllVariableMetas(config).map((m) => [m.id, m]));
}

export function getAllowedXVarNames(
  config: GeneratorConfig,
  excludeVarId?: string
): string[] {
  const names = config.xVars
    .filter((v) => v.id !== excludeVarId)
    .map((v) => v.name);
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

export interface CompiledXPlan {
  order: string[];
  compiled: Map<string, CompiledExpression>;
  deps: Map<string, string[]>;
  errors: Record<string, string>;
}

/**
 * Compile all x-variable formulas and validate cross-x references via topological DFS cycle detection.
 * Any x variable may use curve or formula mode and reference other x variables (no cycles allowed).
 */
export function compileXVariablesPlan(xVars: XVariableConfig[]): CompiledXPlan {
  const idByName = new Map<string, string>(xVars.map((v) => [v.name, v.id]));
  const nameById = new Map<string, string>(xVars.map((v) => [v.id, v.name]));
  const varById = new Map<string, XVariableConfig>(xVars.map((v) => [v.id, v]));
  const allAllowedNames = [...xVars.map((v) => v.name), 't'];

  const compiled = new Map<string, CompiledExpression>();
  const errors: Record<string, string> = {};
  const deps = new Map<string, string[]>();

  for (const xv of xVars) {
    deps.set(xv.id, []);
    if (xv.mode !== 'formula') continue;
    const res = compileMathExpression(xv.formula, {
      allowedVars: allAllowedNames,
      hexMode: false,
      caseSensitiveVars: true,
    });
    if (!res.ok) {
      errors[xv.id] = res.error;
    } else {
      compiled.set(xv.id, res);
      const refIds: string[] = [];
      for (const refName of res.referencedVars) {
        const targetId = idByName.get(refName);
        if (targetId) refIds.push(targetId);
      }
      deps.set(xv.id, refIds);
    }
  }

  // 3-color DFS topological sort + cycle detection (catches self-loops and multi-node cycles)
  const state = new Map<string, 0 | 1 | 2>();
  xVars.forEach((v) => state.set(v.id, 0));
  const order: string[] = [];

  const visit = (id: string, trail: string[]) => {
    const st = state.get(id) ?? 0;
    if (st === 2) return;
    if (st === 1) {
      const cycleStart = trail.indexOf(id);
      const cycleIds = cycleStart >= 0 ? trail.slice(cycleStart) : trail;
      const cycleStr = [...cycleIds, id].map((cid) => nameById.get(cid) ?? cid).join(' → ');
      for (const nodeId of trail) {
        if (varById.get(nodeId)?.mode === 'formula') {
          errors[nodeId] = `检测到循环引用：${cycleStr}`;
        }
      }
      if (varById.get(id)?.mode === 'formula') {
        errors[id] = `检测到循环引用：${cycleStr}`;
      }
      return;
    }
    state.set(id, 1);
    for (const depId of deps.get(id) ?? []) {
      visit(depId, [...trail, id]);
    }
    state.set(id, 2);
    order.push(id);
  };

  for (const xv of xVars) {
    if ((state.get(xv.id) ?? 0) === 0) {
      visit(xv.id, []);
    }
  }

  return { order, compiled, deps, errors };
}

export function evaluateXVariablesAt(
  xVars: XVariableConfig[],
  plan: CompiledXPlan,
  t: number,
  seed = 0
): { rawMap: Record<string, number>; valMap: Record<string, number> } {
  const varById = new Map<string, XVariableConfig>(xVars.map((v) => [v.id, v]));
  const rawMap: Record<string, number> = {};
  const valMap: Record<string, number> = {};
  const nameLookup: Record<string, number> = { t };

  for (const id of plan.order) {
    const xv = varById.get(id);
    if (!xv) continue;
    if (xv.mode === 'curve') {
      const ev = evaluateChannelAt(xv.channel, t);
      rawMap[id] = ev.raw;
      valMap[id] = ev.mapped;
      nameLookup[xv.name] = ev.mapped;
    } else {
      const expr = plan.compiled.get(id);
      const val = expr && !plan.errors[id] ? expr.evaluate(nameLookup, seed) : 0;
      rawMap[id] = val;
      valMap[id] = val;
      nameLookup[xv.name] = val;
    }
  }

  return { rawMap, valMap };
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
  t: number,
  seed = 0
): RgbEvaluatedSample {
  if (rgbVar.rgbMode === 'gradient') {
    const progress =
      rgbVar.gradient.mode === 'formula'
        ? plan.gradientCompiled && !plan.gradientError
          ? plan.gradientCompiled.evaluate({ t }, seed)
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
        vals[ax] = expr.evaluate({ R: vals.R, G: vals.G, B: vals.B, t }, seed);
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
  rgbVar: RgbVariableConfig,
  seed = 0
): RgbVariableConfig {
  const gradPlan = compileRgbVariablePlan(rgbVar);
  const sampleChannelNorm = (channelIdx: 0 | 1 | 2) => (t: number) => {
    const progress =
      rgbVar.gradient.mode === 'formula'
        ? gradPlan.gradientCompiled && !gradPlan.gradientError
          ? gradPlan.gradientCompiled.evaluate({ t }, seed)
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

function stripSpansFromText(text: string, spans: TemplateCharSpan[]): string {
  if (spans.length === 0) return text;
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const sp of sorted) {
    if (sp.start > cursor) {
      out += text.slice(cursor, sp.start);
    }
    cursor = Math.max(cursor, sp.end);
  }
  if (cursor < text.length) {
    out += text.slice(cursor);
  }
  return out;
}

export function generateText(config: GeneratorConfig): GenerationResult {
  const sampleCount = Math.floor(Number(config.sampleCount));
  const precision = Math.max(0, Math.min(10, Math.floor(Number(config.precision) || 0)));
  const wrapEvery = Math.max(0, Math.floor(Number(config.wrapEvery) || 0));
  const wrapChars = Math.max(0, Math.floor(Number(config.wrapChars) || 0));
  const seed = config.randomSeed ?? 1;

  const formulaErrors: Record<string, string> = {};
  const metaMap = getVariableMetaMap(config);
  const normalized = normalizeTemplate(config.template);

  // Alpha template analysis + `{N}` / `(BPM)` marker hoist detection (Alpha mode ONLY)
  let alphaTemplateReport: AlphaAnalysisReport | null = null;
  let hoistedBpm: number | null = null;
  let hoistedDiv: number | null = null;
  const stripSpansByPart = new Map<number, TemplateCharSpan[]>();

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
    const markerPlan = analyzeAlphaTemplateMarkers(genericParts);
    hoistedBpm = markerPlan.hoistedBpm;
    hoistedDiv = markerPlan.hoistedDiv;
    for (const sp of [markerPlan.bpmStrip, markerPlan.divStrip]) {
      if (!sp) continue;
      const list = stripSpansByPart.get(sp.partIndex) ?? [];
      list.push(sp);
      stripSpansByPart.set(sp.partIndex, list);
    }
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
      hoistedBpm,
      hoistedDiv,
    };
  }

  // Compile all x variables (DAG topological order + cycle check)
  const xPlan = compileXVariablesPlan(config.xVars);
  Object.assign(formulaErrors, xPlan.errors);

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
    const { rawMap, valMap } = evaluateXVariablesAt(config.xVars, xPlan, t, seed);
    const rgbMap: Record<string, RgbEvaluatedSample> = {};

    if (config.alphaMode) {
      for (const rv of config.rgbVars) {
        const plan = rgbPlans.get(rv.id)!;
        rgbMap[rv.id] = evaluateRgbAt(rv, plan, t, seed);
      }
    }

    samples.push({ index: i, t, rawMap, valMap, rgbMap });
  }

  // Collect directly used template tokens + transitive x-variable dependencies.
  // Variables NOT used by the template (directly or transitively) never fail generation!
  const usedVarIds = new Set(
    normalized
      .filter((p): p is { kind: 'token'; varId: string } => p.kind === 'token')
      .map((p) => p.varId)
  );
  const effectiveUsedVarIds = new Set<string>(usedVarIds);
  const bfsQueue = Array.from(usedVarIds);
  while (bfsQueue.length > 0) {
    const curId = bfsQueue.shift()!;
    for (const depId of xPlan.deps.get(curId) ?? []) {
      if (!effectiveUsedVarIds.has(depId)) {
        effectiveUsedVarIds.add(depId);
        bfsQueue.push(depId);
      }
    }
  }

  for (const vid of effectiveUsedVarIds) {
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
        hoistedBpm,
        hoistedDiv,
      };
    }
    if (usedVarIds.has(vid) && formulaErrors[`${vid}:gradient`]) {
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
        hoistedBpm,
        hoistedDiv,
      };
    }
    if (usedVarIds.has(vid)) {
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
            hoistedBpm,
            hoistedDiv,
          };
        }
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
      hoistedBpm,
      hoistedDiv,
    };
  }

  // Render chunks with Alpha out-of-bounds detection & optional clamping
  // Stripped spans remove hoisted `(BPM)` and/or `{N}` from repeated chunks while keeping `partIdx` exact!
  const tokenConstraints = alphaTemplateReport?.tokenConstraints;
  const chunkPiecesList: ChunkPiece[][] = samples.map((sample) =>
    normalized.map((part, partIdx): ChunkPiece => {
      if (part.kind === 'text') {
        const spans = stripSpansByPart.get(partIdx);
        return { text: spans ? stripSpansFromText(part.value, spans) : part.value };
      }

      const meta = metaMap.get(part.varId);
      if (!meta) {
        return { text: '' };
      }

      if (meta.category === 'rgb') {
        // In normal mode, atomic white RRGGBB tokens output literal "RRGGBB"
        if (!config.alphaMode) {
          return { text: 'RRGGBB' };
        }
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

  // Alpha special `{N}` rule: prepend `{N}` ONLY at the start of the first body line
  if (config.alphaMode && hoistedDiv !== null && chunkPiecesList.length > 0) {
    chunkPiecesList[0] = [{ text: `{${hoistedDiv}}` }, ...chunkPiecesList[0]];
  }

  const assembled = assembleWrappedPieces(
    chunkPiecesList,
    config.wrapMode,
    wrapEvery,
    wrapChars,
    config.wrapPreserveItems,
    false
  );

  // Alpha special `(BPM)` rule: emit `(BPM)` on its own dedicated first line
  let outputText = assembled.outputText;
  let oobSpans = assembled.oobSpans;
  const renderedChunks = assembled.renderedChunks;
  if (config.alphaMode && hoistedBpm !== null) {
    const bpmHeader = outputText.length > 0 ? `(${hoistedBpm})\n` : `(${hoistedBpm})`;
    outputText = bpmHeader + outputText;
    oobSpans = oobSpans.map((sp) => ({
      ...sp,
      start: sp.start + bpmHeader.length,
      end: sp.end + bpmHeader.length,
    }));
  }

  // Run overall Alpha output syntax & overlap check
  const alphaOutputReport = config.alphaMode ? analyzeAlphaOutput(outputText) : null;

  const validations: ValidationItem[] = [];
  for (const xv of config.xVars) {
    // Skip unused variables that have errors so unused broken vars never surface errors in output
    if (!effectiveUsedVarIds.has(xv.id) && formulaErrors[xv.id]) {
      continue;
    }
    const e = EASING_MAP[xv.channel.easingId] ?? EASINGS[0];
    validations.push({
      label:
        xv.mode === 'formula'
          ? `${xv.name} = ${xv.formula.trim()}`
          : `${xv.name}: ${
              xv.channel.useBezierEdit
                ? `自由编辑(${xv.channel.bezierAnchors.length}点)`
                : `${e.indexLabel}.${e.name}`
            }`,
      passed: !formulaErrors[xv.id],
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
    hoistedBpm,
    hoistedDiv,
  };
}
