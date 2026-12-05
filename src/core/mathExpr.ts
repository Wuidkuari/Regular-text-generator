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
  | { type: 'comma' };

export type ExprNode =
  | { kind: 'number'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '%' | '^'; left: ExprNode; right: ExprNode }
  | { kind: 'call'; name: string; args: ExprNode[] };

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
  evaluate: (vars: Record<string, number>) => number;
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

export interface FormulaQuickItem {
  label: string;
  insert: string;
  cursorBack?: number;
  syntax?: string;
  desc?: string;
}

/**
 * Removed `1-x` and `x^2`; promoted `clamp()` and `tan()` from extra items to keep layout balanced.
 */
export const FORMULA_QUICK_ITEMS: FormulaQuickItem[] = [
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

    // Identifier (or pure hex literal starting with A-F in hexMode)
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < len && /[a-zA-Z0-9_]/.test(input[i])) i++;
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

  constructor(
    private readonly tokens: Token[],
    private readonly allowedVarSet: Set<string>,
    private readonly caseSensitiveVars: boolean,
    private readonly hexMode: boolean
  ) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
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

function evalNode(node: ExprNode, vars: Record<string, number>): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'var':
      return vars[node.name] ?? 0;
    case 'unary': {
      const v = evalNode(node.arg, vars);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evalNode(node.left, vars);
      const r = evalNode(node.right, vars);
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
    case 'call': {
      const fn = FUNCTIONS[node.name];
      const evaluated = node.args.map((a) => evalNode(a, vars));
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
      evaluate: (vars) => {
        const out = evalNode(ast, vars);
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
 * Extract all variable identifiers referenced in a y = f(x) formula (lowercased),
 * ignoring known math function calls and built-in constants.
 */
export function extractFormulaIdentifiers(source: string): string[] {
  const found = new Set<string>();
  const regex = /[a-zA-Z_][a-zA-Z0-9_]*/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    const ident = match[0];
    const lower = ident.toLowerCase();
    const afterIdx = match.index + ident.length;
    const nextNonSpace = source.slice(afterIdx).match(/^\s*(.)/)?.[1];
    if (nextNonSpace === '(' && Object.prototype.hasOwnProperty.call(FUNCTIONS, lower)) {
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) {
      continue;
    }
    found.add(lower);
  }
  return Array.from(found);
}

/**
 * Single-pass identifier rewriter for y = f(x) formulas.
 * - Maps `oldName -> newName` without cascading collisions (e.g. x2->x1 and x3->x2 simultaneously).
 * - Maps `oldName -> null` to strip a deleted variable's references (naturally triggering syntax errors).
 */
export function rewriteFormulaIdentifiers(
  source: string,
  renameMap: Record<string, string | null>
): string {
  return source.replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (ident, offset: number, full: string) => {
    const lower = ident.toLowerCase();
    const afterIdx = offset + ident.length;
    const nextNonSpace = full.slice(afterIdx).match(/^\s*(.)/)?.[1];
    if (nextNonSpace === '(' && Object.prototype.hasOwnProperty.call(FUNCTIONS, lower)) {
      return ident;
    }
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) {
      return ident;
    }
    if (Object.prototype.hasOwnProperty.call(renameMap, lower)) {
      const target = renameMap[lower];
      return target === null ? '' : target;
    }
    return ident;
  });
}
