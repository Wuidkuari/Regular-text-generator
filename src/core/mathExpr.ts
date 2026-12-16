/**
 * 安全数学表达式解析器与求值器
 *
 * 支持：
 * - 普通 y = f(x) 模式：支持 x / x1 / x2 ... / t / pi / e / tau 及常用数学函数
 * - RGB 通道模式：支持 R / G / B 通道引用，并支持十进制或十六进制统一解析（hexMode）
 */

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '%' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'lbracket' }
  | { type: 'rbracket' }
  | { type: 'eq' }
  | { type: 'comma' };

export type ExprNode =
  | { kind: 'number'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '%' | '^'; left: ExprNode; right: ExprNode }
  | { kind: 'call'; name: string; args: ExprNode[] }
  | {
      kind: 'rand';
      freq?: ExprNode;
      mode?: ExprNode;
      id?: ExprNode;
      domainStart?: ExprNode;
      domainEnd?: ExprNode;
      valMin?: ExprNode;
      valMax?: ExprNode;
    };

export interface CompileOptions {
  /** Allowed variable names (case-insensitive for y-mode, exact or case-insensitive for RGB) */
  allowedVars?: string[];
  /** When true, numeric literals (including A-F hex digits) are parsed in base 16 */
  hexMode?: boolean;
  /** Case-sensitive variable matching (useful for RGB where R/G/B are uppercase and e is hex/const) */
  caseSensitiveVars?: boolean;
}

export interface CompiledExpression {
  ok: true;
  ast: ExprNode;
  referencedVars: string[];
  usesRandom: boolean;
  evaluate: (vars: Record<string, number>, seed?: number) => number;
}

export interface ExpressionError {
  ok: false;
  error: string;
}

export type CompileResult = CompiledExpression | ExpressionError;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a),
  cos: (a) => Math.cos(a),
  tan: (a) => Math.tan(a),
  asin: (a) => Math.asin(a),
  acos: (a) => Math.acos(a),
  atan: (a) => Math.atan(a),
  atan2: (a, b) => Math.atan2(a, b),
  sinh: (a) => Math.sinh(a),
  cosh: (a) => Math.cosh(a),
  tanh: (a) => Math.tanh(a),
  abs: (a) => Math.abs(a),
  sqrt: (a) => Math.sqrt(a),
  cbrt: (a) => Math.cbrt(a),
  pow: (a, b) => Math.pow(a, b),
  exp: (a) => Math.exp(a),
  ln: (a) => Math.log(a),
  log: (a, base) => (base === undefined ? Math.log(a) : Math.log(a) / Math.log(base)),
  log10: (a) => Math.log10(a),
  log2: (a) => Math.log2(a),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
  round: (a) => Math.round(a),
  sign: (a) => Math.sign(a),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
  lerp: (a, b, k) => a + (b - a) * k,
  mod: (a, b) => ((a % b) + b) % b,
};

export const MATH_CONSTANTS = Object.keys(CONSTANTS);
export const MATH_FUNCTIONS = Object.keys(FUNCTIONS);
export const RANDOM_FUNCTION_NAME = 'RAND';

export type RandParamKey = 'freq' | 'mode' | 'id' | 'domain' | 'range';

export interface RandParamSpec {
  key: RandParamKey;
  label: string;
  hint: string;
  isBracketed?: boolean;
}

export interface RandModeSpec {
  index: number;
  name: string;
  label: string;
}

export const RAND_MODES: RandModeSpec[] = [
  { index: 0, name: 'step', label: '阶梯' },
  { index: 1, name: 'linear', label: '线性' },
  { index: 2, name: 'smooth', label: '平滑' },
  { index: 3, name: 'smoother', label: '超平滑' },
  { index: 4, name: 'cosine', label: '余弦' },
  { index: 5, name: 'spline', label: '样条' },
  { index: 6, name: 'easein', label: '缓入' },
  { index: 7, name: 'easeout', label: '缓出' },
];

export const RAND_MODE_NAMES: string[] = RAND_MODES.map((m) => m.name);
const RAND_MODE_NAME_TO_INDEX = new Map<string, number>(
  RAND_MODES.map((m) => [m.name, m.index])
);
const RAND_MAX_MODE_INDEX = RAND_MODES.length - 1;

export const RAND_PARAM_SPECS: RandParamSpec[] = [
  { key: 'freq', label: 'freq', hint: '采样频率（分段数，<=0 逐点，默认 8）' },
  {
    key: 'mode',
    label: 'mode',
    hint: '过渡方式：0 step / 1 linear / 2 smooth / 3 smoother / 4 cosine / 5 spline / 6 easein / 7 easeout（默认 linear）',
  },
  { key: 'id', label: 'id', hint: '随机编号（同号同参数结果一致，默认 0）' },
  {
    key: 'domain',
    label: 'domain=[a,b]',
    hint: '生效定义域 [起点t, 终点t]（须满足 0 ≤ 起点 < 终点 ≤ 1，默认 [0, 1]）',
    isBracketed: true,
  },
  {
    key: 'range',
    label: 'range=[lo,hi]',
    hint: '输出取值范围 [下限, 上限]（默认 [0, 1]，支持任意实数）',
    isBracketed: true,
  },
];

export const RAND_PARAM_KEYS: RandParamKey[] = RAND_PARAM_SPECS.map((s) => s.key);
const RAND_PARAM_KEY_SET = new Set<string>(RAND_PARAM_KEYS);

const IDENT_START_RE = /^[\p{ID_Start}_]/u;
const IDENT_CONT_RE = /^[\p{ID_Continue}]/u;
const IDENT_GLOBAL_RE = /[\p{ID_Start}_][\p{ID_Continue}]*/gu;

export const PYTHON_KEYWORDS = new Set<string>([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await',
  'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is',
  'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield',
]);

export function isValidPythonIdentifier(name: string): boolean {
  if (!name) return false;
  if (PYTHON_KEYWORDS.has(name)) return false;
  return /^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(name);
}

/**
 * Generate a fresh 32-bit unsigned integer random seed (1 ~ 999999999),
 * avoiding immediate collision with `exclude`.
 */
export function generateRandomSeed(exclude?: number): number {
  let next = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      next = (buf[0] % 999999999) + 1;
    } else {
      next = Math.floor(Math.random() * 999999999) + 1;
    }
    if (next !== exclude) return next;
  }
  return ((exclude ?? 0) % 999999999) + 1;
}

/**
 * Deterministic uniform float in [0, 1) from (seed, channelId, latticeIdx).
 * Uses SplitMix32 avalanche mixing so adjacent seeds/ids/indices are statistically independent.
 */
function hashToUnitFloat(seed: number, channelId: number, latticeIdx: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = (h + Math.imul((channelId | 0) ^ 0x7f4a7c15, 0xc2b2ae35)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = (h + Math.imul((latticeIdx | 0) ^ 0x1b873593, 0x297a2d39)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/**
 * Evaluate `RAND(freq=, mode=, id=, domain=[start, end], range=[lo, hi])`:
 * - freq:   sampling segments across active domain (default 8; <=0 per-point)
 * - mode:   0=step, 1=linear (default), 2=smooth, 3=smoother, 4=cosine, 5=spline, 6=easein, 7=easeout
 * - id:     channel ID (default 0; same id + same params => identical random curve)
 * - domain: [domStart, domEnd] within [0, 1] with domStart < domEnd (default [0, 1]; returns 0 outside)
 * - range:  [valMin, valMax] output value bounds (default [0, 1])
 */
function evaluateRandValues(
  freq: number,
  interp: number,
  channelId: number,
  domStart: number,
  domEnd: number,
  valMin: number,
  valMax: number,
  t: number,
  seed: number
): number {
  if (
    !Number.isFinite(freq) ||
    !Number.isFinite(interp) ||
    !Number.isFinite(domStart) ||
    !Number.isFinite(domEnd) ||
    !Number.isFinite(valMin) ||
    !Number.isFinite(valMax) ||
    !Number.isFinite(channelId)
  ) {
    return 0;
  }

  const mode = Math.round(interp);
  const cid = Math.round(channelId);
  const eps = 1e-9;
  if (t < domStart - eps || t > domEnd + eps) {
    return 0;
  }

  const domSpan = domEnd - domStart;
  const u = domSpan > eps ? Math.max(0, Math.min(1, (t - domStart) / domSpan)) : 0;
  const mapOut = (unit: number): number => valMin + (valMax - valMin) * unit;

  const sampleAtLattice = (k: number): number => hashToUnitFloat(seed, cid, k);

  if (freq <= 0) {
    const key = Math.round(t * 1000000);
    return mapOut(sampleAtLattice(key));
  }

  const clampedFreq = Math.min(10000, freq);
  const pos = u * clampedFreq;
  const i0 = Math.floor(pos);
  const frac = pos - i0;

  if (mode === 0) {
    // 0: step
    const maxStepIdx = Math.max(0, Math.ceil(clampedFreq) - 1);
    return mapOut(sampleAtLattice(Math.min(i0, maxStepIdx)));
  }

  if (mode === 1) {
    // 1: linear
    const v0 = sampleAtLattice(i0);
    const v1 = sampleAtLattice(i0 + 1);
    return mapOut(v0 + (v1 - v0) * frac);
  }

  if (mode === 2) {
    // 2: smooth (SmoothStep)
    const s = frac * frac * (3 - 2 * frac);
    const v0 = sampleAtLattice(i0);
    const v1 = sampleAtLattice(i0 + 1);
    return mapOut(v0 + (v1 - v0) * s);
  }

  if (mode === 3) {
    // 3: smoother (SmootherStep)
    const s = frac * frac * frac * (frac * (frac * 6 - 15) + 10);
    const v0 = sampleAtLattice(i0);
    const v1 = sampleAtLattice(i0 + 1);
    return mapOut(v0 + (v1 - v0) * s);
  }

  if (mode === 4) {
    // 4: cosine
    const s = (1 - Math.cos(Math.PI * frac)) * 0.5;
    const v0 = sampleAtLattice(i0);
    const v1 = sampleAtLattice(i0 + 1);
    return mapOut(v0 + (v1 - v0) * s);
  }

  if (mode === 5) {
    // 5: spline (Catmull-Rom C1 smooth spline, bounded cleanly within [0, 1])
    const p0 = sampleAtLattice(i0 - 1);
    const p1 = sampleAtLattice(i0);
    const p2 = sampleAtLattice(i0 + 1);
    const p3 = sampleAtLattice(i0 + 2);
    const f = frac;
    const f2 = f * f;
    const f3 = f2 * f;
    const val =
      0.5 *
      (2 * p1 +
        (-p0 + p2) * f +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
    return mapOut(Math.max(0, Math.min(1, val)));
  }

  if (mode === 6) {
    // 6: easein (quadratic ease-in)
    const s = frac * frac;
    const v0 = sampleAtLattice(i0);
    const v1 = sampleAtLattice(i0 + 1);
    return mapOut(v0 + (v1 - v0) * s);
  }

  // 7: easeout (quadratic ease-out)
  const inv = 1 - frac;
  const s = 1 - inv * inv;
  const v0 = sampleAtLattice(i0);
  const v1 = sampleAtLattice(i0 + 1);
  return mapOut(v0 + (v1 - v0) * s);
}

export interface FormulaQuickItem {
  label: string;
  insert: string;
  cursorBack?: number;
  syntax?: string;
  desc?: string;
  specialKind?: 'rand';
}

/**
 * Removed `1-x` and `x^2`; promoted `clamp()`, `tan()` and `RAND()` to quick items.
 */
export const FORMULA_QUICK_ITEMS: FormulaQuickItem[] = [
  {
    label: 'RAND()',
    insert: 'RAND()',
    cursorBack: 1,
    syntax: 'RAND(freq=, mode=, id=, domain=[a,b], range=[lo,hi])',
    desc: '输出随机数（默认 0~1），支持留空逗号省略参数、多种过渡模式与自定义值域；括号内按Tab补全关键字',
    specialKind: 'rand',
  },
  { label: 'pi', insert: 'pi', syntax: 'pi', desc: '圆周率 π ≈ 3.14159' },
  { label: 'tau', insert: 'tau', syntax: 'tau', desc: '圆周常数 2π ≈ 6.28319' },
  { label: 'e', insert: 'e', syntax: 'e', desc: '自然常数 e ≈ 2.71828' },
  { label: 'sin()', insert: 'sin()', cursorBack: 1, syntax: 'sin(a)', desc: '正弦函数（弧度）' },
  { label: 'cos()', insert: 'cos()', cursorBack: 1, syntax: 'cos(a)', desc: '余弦函数（弧度）' },
  { label: 'abs()', insert: 'abs()', cursorBack: 1, syntax: 'abs(a)', desc: '绝对值 |a|' },
  { label: 'sqrt()', insert: 'sqrt()', cursorBack: 1, syntax: 'sqrt(a)', desc: '平方根 √a' },
  { label: 'exp()', insert: 'exp()', cursorBack: 1, syntax: 'exp(a)', desc: '自然指数 e^a' },
  { label: 'pow()', insert: 'pow(, 2)', cursorBack: 4, syntax: 'pow(a, b)', desc: '幂运算 a^b' },
  { label: 'clamp()', insert: 'clamp(, 0, 1)', cursorBack: 7, syntax: 'clamp(v, lo, hi)', desc: '将 v 限制在 [lo, hi] 区间' },
  { label: 'tan()', insert: 'tan()', cursorBack: 1, syntax: 'tan(a)', desc: '正切函数（弧度）' },
];

export const FORMULA_EXTRA_ITEMS: FormulaQuickItem[] = [
  { label: 'asin()', insert: 'asin()', cursorBack: 1, syntax: 'asin(a)', desc: '反正弦函数（返回弧度）' },
  { label: 'acos()', insert: 'acos()', cursorBack: 1, syntax: 'acos(a)', desc: '反余弦函数（返回弧度）' },
  { label: 'atan()', insert: 'atan()', cursorBack: 1, syntax: 'atan(a)', desc: '反正切函数（返回弧度）' },
  { label: 'atan2()', insert: 'atan2(, 1)', cursorBack: 4, syntax: 'atan2(y, x)', desc: '双参数反正切（象限精确）' },
  { label: 'sinh()', insert: 'sinh()', cursorBack: 1, syntax: 'sinh(a)', desc: '双曲正弦函数' },
  { label: 'cosh()', insert: 'cosh()', cursorBack: 1, syntax: 'cosh(a)', desc: '双曲余弦函数' },
  { label: 'tanh()', insert: 'tanh()', cursorBack: 1, syntax: 'tanh(a)', desc: '双曲正切函数（S 型平滑）' },
  { label: 'cbrt()', insert: 'cbrt()', cursorBack: 1, syntax: 'cbrt(a)', desc: '立方根 ∛a' },
  { label: 'ln()', insert: 'ln()', cursorBack: 1, syntax: 'ln(a)', desc: '自然对数 logₑ(a)' },
  { label: 'log()', insert: 'log()', cursorBack: 1, syntax: 'log(a[, base])', desc: '对数（默认自然对数，可传底数）' },
  { label: 'log10()', insert: 'log10()', cursorBack: 1, syntax: 'log10(a)', desc: '以 10 为底的对数' },
  { label: 'log2()', insert: 'log2()', cursorBack: 1, syntax: 'log2(a)', desc: '以 2 为底的对数' },
  { label: 'floor()', insert: 'floor()', cursorBack: 1, syntax: 'floor(a)', desc: '向下取整' },
  { label: 'ceil()', insert: 'ceil()', cursorBack: 1, syntax: 'ceil(a)', desc: '向上取整' },
  { label: 'round()', insert: 'round()', cursorBack: 1, syntax: 'round(a)', desc: '四舍五入取整' },
  { label: 'sign()', insert: 'sign()', cursorBack: 1, syntax: 'sign(a)', desc: '符号函数（-1 / 0 / 1）' },
  { label: 'min()', insert: 'min(, 1)', cursorBack: 4, syntax: 'min(a, b, ...)', desc: '取最小值' },
  { label: 'max()', insert: 'max(, 0)', cursorBack: 4, syntax: 'max(a, b, ...)', desc: '取最大值' },
  { label: 'lerp()', insert: 'lerp(0, 1, )', cursorBack: 1, syntax: 'lerp(a, b, k)', desc: '线性插值 a + (b - a) * k' },
  { label: 'mod()', insert: 'mod(, 1)', cursorBack: 4, syntax: 'mod(a, b)', desc: '非负取模运算（周期循环）' },
];

function parseHexFloat(raw: string): number {
  const clean = raw.replace(/^0[xX]/, '');
  const parts = clean.split('.');
  if (parts.length > 2) return NaN;
  const intPart = parts[0] ? parseInt(parts[0], 16) : 0;
  if (Number.isNaN(intPart)) return NaN;
  if (parts.length === 1 || !parts[1]) return intPart;
  let frac = 0;
  let base = 16;
  for (const ch of parts[1]) {
    const d = parseInt(ch, 16);
    if (Number.isNaN(d)) return NaN;
    frac += d / base;
    base *= 16;
  }
  return intPart + frac;
}

function tokenize(input: string, hexMode: boolean): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number literal
    if (/[0-9.]/.test(ch)) {
      const start = i;
      if (hexMode) {
        // Optional 0x prefix
        if (ch === '0' && (input[i + 1] === 'x' || input[i + 1] === 'X')) {
          i += 2;
        }
        let hasDot = ch === '.';
        if (!hasDot && i === start) i++;
        while (i < len && /[0-9a-fA-F.]/.test(input[i])) {
          if (input[i] === '.') {
            if (hasDot) throw new Error(`无效的小数点位置: ${i + 1}`);
            hasDot = true;
          }
          i++;
        }
        const raw = input.slice(start, i);
        const num = parseHexFloat(raw);
        if (Number.isNaN(num)) throw new Error(`无效十六进制数: ${raw}`);
        tokens.push({ type: 'number', value: num });
        continue;
      }

      let hasDot = ch === '.';
      i++;
      while (i < len && /[0-9.]/.test(input[i])) {
        if (input[i] === '.') {
          if (hasDot) throw new Error(`无效的小数点位置: ${i + 1}`);
          hasDot = true;
        }
        i++;
      }
      if (i < len && (input[i] === 'e' || input[i] === 'E')) {
        const expStart = i;
        i++;
        if (i < len && (input[i] === '+' || input[i] === '-')) i++;
        let digits = 0;
        while (i < len && /[0-9]/.test(input[i])) {
          i++;
          digits++;
        }
        if (digits === 0) {
          i = expStart;
        }
      }
      const raw = input.slice(start, i);
      const num = Number(raw);
      if (Number.isNaN(num)) throw new Error(`无效数字: ${raw}`);
      tokens.push({ type: 'number', value: num });
      continue;
    }

    // Identifier (supports ASCII + Unicode Python identifiers, or pure hex literal starting with A-F in hexMode)
    if (IDENT_START_RE.test(ch)) {
      const start = i;
      i++;
      while (i < len && IDENT_CONT_RE.test(input[i])) i++;
      const ident = input.slice(start, i);
      const nextCh = input[i];

      // In hexMode: if identifier is pure hex digits [0-9a-fA-F]+ (and NOT followed by '(' and NOT a known var/const like B/e unless ambiguous)
      // Note: 'B' is reserved for the B channel variable in RGB mode!
      if (
        hexMode &&
        nextCh !== '(' &&
        /^[0-9a-fA-F]+$/.test(ident) &&
        ident !== 'B' &&
        ident !== 'R' &&
        ident !== 'G' &&
        ident !== 'e' &&
        ident !== 'pi' &&
        ident !== 'tau'
      ) {
        tokens.push({ type: 'number', value: parseInt(ident, 16) });
        continue;
      }

      tokens.push({ type: 'ident', value: ident });
      continue;
    }

    if (ch === '*' && input[i + 1] === '*') {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%' || ch === '^') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'lbracket' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'rbracket' });
      i++;
      continue;
    }
    if (ch === '=') {
      tokens.push({ type: 'eq' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }

    throw new Error(`无法识别的字符 "${ch}"`);
  }

  return tokens;
}

class Parser {
  private pos = 0;
  public readonly referencedVars = new Set<string>();
  public usesRandom = false;

  constructor(
    private readonly tokens: Token[],
    private readonly allowedVarSet: Set<string>,
    private readonly caseSensitiveVars: boolean,
    private readonly hexMode: boolean
  ) {}

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  private consume(): Token {
    return this.tokens[this.pos++];
  }

  parse(): ExprNode {
    if (this.tokens.length === 0) {
      throw new Error('表达式不能为空');
    }
    const node = this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new Error('表达式存在多余内容或缺少运算符');
    }
    return node;
  }

  private parseAddSub(): ExprNode {
    let left = this.parseMulDiv();
    while (true) {
      const tok = this.peek();
      if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        this.consume();
        const right = this.parseMulDiv();
        left = { kind: 'binary', op: tok.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMulDiv(): ExprNode {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok && tok.type === 'op' && (tok.value === '*' || tok.value === '/' || tok.value === '%')) {
        this.consume();
        const right = this.parseUnary();
        left = { kind: 'binary', op: tok.value, left, right };
      } else if (
        tok &&
        (tok.type === 'lparen' || tok.type === 'ident') &&
        (left.kind === 'number' || left.kind === 'var')
      ) {
        const right = this.parseUnary();
        left = { kind: 'binary', op: '*', left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const tok = this.peek();
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      this.consume();
      return { kind: 'unary', op: tok.value, arg: this.parseUnary() };
    }
    return this.parsePower();
  }

  private parsePower(): ExprNode {
    const base = this.parsePrimary();
    const tok = this.peek();
    if (tok && tok.type === 'op' && tok.value === '^') {
      this.consume();
      const exponent = this.parseUnary();
      return { kind: 'binary', op: '^', left: base, right: exponent };
    }
    return base;
  }

  private isConstantNode(node: ExprNode): boolean {
    switch (node.kind) {
      case 'number':
        return true;
      case 'var':
      case 'rand':
        return false;
      case 'unary':
        return this.isConstantNode(node.arg);
      case 'binary':
        return this.isConstantNode(node.left) && this.isConstantNode(node.right);
      case 'call':
        return node.args.every((a) => this.isConstantNode(a));
    }
  }

  private parseRandModeArg(): ExprNode {
    const cur = this.peek();
    const nxt = this.peek(1);
    // Support bare named transition modes like `mode=linear` or `RAND(4, smooth)`
    if (
      cur?.type === 'ident' &&
      (nxt === undefined || nxt.type === 'comma' || nxt.type === 'rparen')
    ) {
      const lower = cur.value.toLowerCase();
      const idx = RAND_MODE_NAME_TO_INDEX.get(lower);
      if (idx !== undefined) {
        this.consume();
        return { kind: 'number', value: idx };
      }
      throw new Error(
        `RAND 不支持的过渡模式 “${cur.value}”（可选 0~${RAND_MAX_MODE_INDEX} 或 ${RAND_MODE_NAMES.join(' / ')}）`
      );
    }

    const expr = this.parseAddSub();
    if (!this.isConstantNode(expr)) {
      throw new Error(
        `RAND 的 mode 仅支持 0~${RAND_MAX_MODE_INDEX} 整数编号或模式名称`
      );
    }
    const val = evalNode(expr, {}, 0);
    if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0 || val > RAND_MAX_MODE_INDEX) {
      throw new Error(
        `RAND 的 mode 超出范围（仅支持 0~${RAND_MAX_MODE_INDEX} 整数编号或 ${RAND_MODE_NAMES.join(' / ')}）`
      );
    }
    return { kind: 'number', value: val };
  }

  private parseBracketPair(
    paramName: 'domain' | 'range',
    enforceUnitDomain: boolean
  ): { start: ExprNode; end: ExprNode } {
    if (this.peek()?.type !== 'lbracket') {
      throw new Error(`${paramName} 参数须使用方括号 [${enforceUnitDomain ? '起点, 终点' : '下限, 上限'}]`);
    }
    this.consume();
    if (this.peek()?.type === 'rbracket') {
      throw new Error(`${paramName} 方括号不能为空，请填写 [${enforceUnitDomain ? '起点, 终点' : '下限, 上限'}]`);
    }
    const start = this.parseAddSub();
    if (this.peek()?.type !== 'comma') {
      throw new Error(`${paramName} 参数格式应为 [${enforceUnitDomain ? '起点, 终点' : '下限, 上限'}]`);
    }
    this.consume();
    const end = this.parseAddSub();
    if (this.peek()?.type !== 'rbracket') {
      throw new Error(`${paramName} 缺少右方括号 "]"`);
    }
    this.consume();

    if (enforceUnitDomain) {
      if (!this.isConstantNode(start) || !this.isConstantNode(end)) {
        throw new Error('RAND 的 domain 边界须为 [0, 1] 内的常量数值');
      }
      const sVal = evalNode(start, {}, 0);
      const eVal = evalNode(end, {}, 0);
      if (!Number.isFinite(sVal) || !Number.isFinite(eVal)) {
        throw new Error('RAND 的 domain 边界必须为有效数值');
      }
      if (sVal < 0 || sVal > 1 || eVal < 0 || eVal > 1) {
        throw new Error(`RAND 的 domain 超出范围，最宽为 [0, 1]（当前 [${sVal}, ${eVal}]）`);
      }
      if (sVal >= eVal) {
        throw new Error(`RAND 的 domain 左边界必须小于右边界（当前 [${sVal}, ${eVal}]）`);
      }
      return {
        start: { kind: 'number', value: sVal },
        end: { kind: 'number', value: eVal },
      };
    }

    // Value range=[lo, hi]: allows any real numbers/expressions; check lo <= hi when constant
    if (this.isConstantNode(start) && this.isConstantNode(end)) {
      const loVal = evalNode(start, {}, 0);
      const hiVal = evalNode(end, {}, 0);
      if (!Number.isFinite(loVal) || !Number.isFinite(hiVal)) {
        throw new Error('RAND 的 range 边界必须为有效数值');
      }
      if (loVal > hiVal) {
        throw new Error(`RAND 的 range 下限不能大于上限（当前 [${loVal}, ${hiVal}]）`);
      }
      return {
        start: { kind: 'number', value: loVal },
        end: { kind: 'number', value: hiVal },
      };
    }
    return { start, end };
  }

  private parseRandCall(): ExprNode {
    // '(' already consumed
    const result: Extract<ExprNode, { kind: 'rand' }> = { kind: 'rand' };
    const used = new Set<RandParamKey>();
    let posIdx = 0;
    let seenKeyword = false;

    const assignArg = (key: RandParamKey) => {
      if (used.has(key)) {
        throw new Error(`RAND 参数 "${key}" 重复`);
      }
      used.add(key);
      if (key === 'domain') {
        const pair = this.parseBracketPair('domain', true);
        result.domainStart = pair.start;
        result.domainEnd = pair.end;
      } else if (key === 'range') {
        const pair = this.parseBracketPair('range', false);
        result.valMin = pair.start;
        result.valMax = pair.end;
      } else if (key === 'mode') {
        result.mode = this.parseRandModeArg();
      } else {
        const expr = this.parseAddSub();
        if (key === 'freq') result.freq = expr;
        else if (key === 'id') result.id = expr;
      }
    };

    if (this.peek()?.type !== 'rparen') {
      while (true) {
        const cur = this.peek();
        if (cur?.type === 'rparen') {
          // Allow omitted trailing positional argument (e.g. `RAND(8,)`)
          break;
        }
        // Empty comma omits this positional slot and keeps its default value (e.g. `RAND(,linear)`, `RAND(,,,,[-1,1])`)
        if (cur?.type === 'comma') {
          if (seenKeyword) {
            throw new Error('RAND 关键字参数之间不能留空逗号');
          }
          if (posIdx >= RAND_PARAM_KEYS.length) {
            throw new Error('RAND 最多支持 5 个参数（freq, mode, id, domain, range）');
          }
          posIdx++;
          this.consume(); // ','
          continue;
        }

        const nxt = this.peek(1);
        if (cur?.type === 'ident' && nxt?.type === 'eq') {
          this.consume(); // ident
          this.consume(); // '='
          const keyLower = cur.value.toLowerCase();
          if (!RAND_PARAM_KEY_SET.has(keyLower)) {
            throw new Error(
              `RAND 未知参数 "${cur.value}"（可用: freq / mode / id / domain / range）`
            );
          }
          seenKeyword = true;
          assignArg(keyLower as RandParamKey);
        } else {
          if (seenKeyword) {
            throw new Error('RAND 关键字参数之后请继续使用关键字参数');
          }
          if (posIdx >= RAND_PARAM_KEYS.length) {
            throw new Error('RAND 最多支持 5 个参数（freq, mode, id, domain, range）');
          }
          const slotKey = RAND_PARAM_KEYS[posIdx];
          if ((slotKey === 'domain' || slotKey === 'range') && cur?.type !== 'lbracket') {
            throw new Error(
              `RAND 第 ${posIdx + 1} 个参数 ${slotKey} 须使用方括号 [${slotKey === 'domain' ? '起点, 终点' : '下限, 上限'}]`
            );
          }
          assignArg(slotKey);
          posIdx++;
        }

        if (this.peek()?.type === 'comma') {
          this.consume();
          continue;
        }
        break;
      }
    }

    if (this.peek()?.type !== 'rparen') {
      throw new Error(`函数 ${RANDOM_FUNCTION_NAME} 缺少右括号`);
    }
    this.consume();
    this.usesRandom = true;
    return result;
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (!tok) throw new Error('表达式不完整');

    if (tok.type === 'number') {
      this.consume();
      return { kind: 'number', value: tok.value };
    }

    if (tok.type === 'ident') {
      this.consume();
      const rawName = tok.value;
      const lower = rawName.toLowerCase();
      const next = this.peek();
      if (next && next.type === 'lparen') {
        if (rawName === RANDOM_FUNCTION_NAME) {
          this.consume();
          return this.parseRandCall();
        }
        if (lower === RANDOM_FUNCTION_NAME.toLowerCase()) {
          throw new Error(`随机函数须使用纯大写: ${RANDOM_FUNCTION_NAME}(...)`);
        }
        if (!(lower in FUNCTIONS)) {
          throw new Error(`未知函数: ${rawName}`);
        }
        this.consume();
        const args: ExprNode[] = [];
        if (this.peek()?.type !== 'rparen') {
          args.push(this.parseAddSub());
          while (this.peek()?.type === 'comma') {
            this.consume();
            args.push(this.parseAddSub());
          }
        }
        if (this.peek()?.type !== 'rparen') {
          throw new Error(`函数 ${rawName} 缺少右括号`);
        }
        this.consume();
        if (args.length === 0) {
          throw new Error(`函数 ${rawName} 需要至少 1 个参数`);
        }
        return { kind: 'call', name: lower, args };
      }

      const lookupVar = this.caseSensitiveVars ? rawName : lower;
      if (this.allowedVarSet.has(lookupVar)) {
        this.referencedVars.add(lookupVar);
        return { kind: 'var', name: lookupVar };
      }

      if (lower in CONSTANTS) {
        return { kind: 'number', value: CONSTANTS[lower] };
      }

      // Single-letter hex fallback like 'a'..'f' in hexMode when not a reserved var
      if (this.hexMode && /^[0-9a-fA-F]+$/.test(rawName)) {
        return { kind: 'number', value: parseInt(rawName, 16) };
      }

      const allowedList = Array.from(this.allowedVarSet).join(', ');
      throw new Error(`未知变量: ${rawName}（可用: ${allowedList}）`);
    }

    if (tok.type === 'lparen') {
      this.consume();
      const inner = this.parseAddSub();
      if (this.peek()?.type !== 'rparen') {
        throw new Error('缺少右括号 ")"');
      }
      this.consume();
      return inner;
    }

    throw new Error('表达式语法错误');
  }
}

function evalNode(node: ExprNode, vars: Record<string, number>, seed: number): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'var':
      return vars[node.name] ?? 0;
    case 'unary': {
      const v = evalNode(node.arg, vars, seed);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evalNode(node.left, vars, seed);
      const r = evalNode(node.right, vars, seed);
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return r === 0 ? NaN : l / r;
        case '%':
          return r === 0 ? NaN : l % r;
        case '^':
          return Math.pow(l, r);
      }
    }
    case 'rand': {
      const freq = node.freq ? evalNode(node.freq, vars, seed) : 8;
      const mode = node.mode ? evalNode(node.mode, vars, seed) : 1;
      const id = node.id ? evalNode(node.id, vars, seed) : 0;
      const domStart = node.domainStart ? evalNode(node.domainStart, vars, seed) : 0;
      const domEnd = node.domainEnd ? evalNode(node.domainEnd, vars, seed) : 1;
      const valMin = node.valMin ? evalNode(node.valMin, vars, seed) : 0;
      const valMax = node.valMax ? evalNode(node.valMax, vars, seed) : 1;
      return evaluateRandValues(freq, mode, id, domStart, domEnd, valMin, valMax, vars['t'] ?? 0, seed);
    }
    case 'call': {
      const evaluated = node.args.map((a) => evalNode(a, vars, seed));
      const fn = FUNCTIONS[node.name];
      return fn(...evaluated);
    }
  }
}

export function compileMathExpression(
  source: string,
  options?: CompileOptions
): CompileResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入数学表达式' };
  }
  const hexMode = Boolean(options?.hexMode);
  const caseSensitiveVars = Boolean(options?.caseSensitiveVars);
  const defaultVars = ['x', 't'];
  const allowedList = options?.allowedVars ?? defaultVars;
  const allowedVarSet = new Set(
    caseSensitiveVars ? allowedList : allowedList.map((v) => v.toLowerCase())
  );

  try {
    const tokens = tokenize(trimmed, hexMode);
    const parser = new Parser(tokens, allowedVarSet, caseSensitiveVars, hexMode);
    const ast = parser.parse();
    return {
      ok: true,
      ast,
      referencedVars: Array.from(parser.referencedVars),
      usesRandom: parser.usesRandom,
      evaluate: (vars, seed = 0) => {
        const out = evalNode(ast, vars, seed);
        return Number.isFinite(out) ? out : 0;
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '表达式解析失败',
    };
  }
}

/**
 * Extract all variable identifiers referenced in a formula,
 * ignoring known math function calls, RAND keywords, and built-in constants.
 */
export function extractFormulaIdentifiers(
  source: string,
  caseSensitive = false
): string[] {
  const found = new Set<string>();
  const regex = new RegExp(IDENT_GLOBAL_RE.source, 'gu');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    const ident = match[0];
    const lower = ident.toLowerCase();
    const afterIdx = match.index + ident.length;
    const nextNonSpace = source.slice(afterIdx).match(/^\s*(.)/)?.[1];
    if (
      nextNonSpace === '(' &&
      (ident === RANDOM_FUNCTION_NAME || Object.prototype.hasOwnProperty.call(FUNCTIONS, lower))
    ) {
      continue;
    }
    if (nextNonSpace === '=' && RAND_PARAM_KEY_SET.has(lower)) {
      continue;
    }
    if (RAND_MODE_NAME_TO_INDEX.has(lower)) {
      const beforeText = source.slice(0, match.index);
      if (/mode\s*=\s*$/i.test(beforeText)) {
        continue;
      }
    }
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) {
      continue;
    }
    found.add(caseSensitive ? ident : lower);
  }
  return Array.from(found);
}

/**
 * Single-pass identifier rewriter for formulas.
 * - Maps `oldName -> newName` without cascading collisions.
 * - Maps `oldName -> null` to strip a deleted variable's references.
 */
export function rewriteFormulaIdentifiers(
  source: string,
  renameMap: Record<string, string | null>,
  caseSensitive = false
): string {
  return source.replace(IDENT_GLOBAL_RE, (ident, offset: number, full: string) => {
    const lower = ident.toLowerCase();
    const afterIdx = offset + ident.length;
    const nextNonSpace = full.slice(afterIdx).match(/^\s*(.)/)?.[1];
    if (
      nextNonSpace === '(' &&
      (ident === RANDOM_FUNCTION_NAME || Object.prototype.hasOwnProperty.call(FUNCTIONS, lower))
    ) {
      return ident;
    }
    if (nextNonSpace === '=' && RAND_PARAM_KEY_SET.has(lower)) {
      return ident;
    }
    if (RAND_MODE_NAME_TO_INDEX.has(lower)) {
      const beforeText = full.slice(0, offset);
      if (/mode\s*=\s*$/i.test(beforeText)) {
        return ident;
      }
    }
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) {
      return ident;
    }
    const lookupKey = caseSensitive ? ident : lower;
    if (Object.prototype.hasOwnProperty.call(renameMap, lookupKey)) {
      const target = renameMap[lookupKey];
      return target === null ? '' : target;
    }
    return ident;
  });
}
