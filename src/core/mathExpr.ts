/**
 * 安全数学表达式解析器与求值器（用于 y = f(x) 模式）
 *
 * 支持：
 * - 四则与幂运算：+  -  *  /  %  ^（右结合，支持隐式或显式正负号）
 * - 括号：(...)
 * - 变量与常量：x、t、pi / PI、e / E
 * - 常用函数：sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh,
 *   abs, sqrt, cbrt, pow, exp, ln, log, log10, log2, floor, ceil, round,
 *   sign, min, max, clamp, lerp, mod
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

export interface CompiledExpression {
  ok: true;
  ast: ExprNode;
  evaluate: (vars: { x: number; t: number }) => number;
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

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number literal (supports decimals & scientific notation like 1e-3)
    if (/[0-9.]/.test(ch)) {
      let start = i;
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

    // Identifier
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < len && /[a-zA-Z0-9_]/.test(input[i])) i++;
      tokens.push({ type: 'ident', value: input.slice(start, i) });
      continue;
    }

    // Support ** as ^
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
  constructor(private readonly tokens: Token[]) {}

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
        // Implicit multiplication, e.g. 2x, 2sin(x), 3(x+1)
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
      // Right-associative exponentiation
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
      const lower = tok.value.toLowerCase();
      const next = this.peek();
      if (next && next.type === 'lparen') {
        if (!(lower in FUNCTIONS)) {
          throw new Error(`未知函数: ${tok.value}`);
        }
        this.consume(); // '('
        const args: ExprNode[] = [];
        if (this.peek()?.type !== 'rparen') {
          args.push(this.parseAddSub());
          while (this.peek()?.type === 'comma') {
            this.consume();
            args.push(this.parseAddSub());
          }
        }
        if (this.peek()?.type !== 'rparen') {
          throw new Error(`函数 ${tok.value} 缺少右括号`);
        }
        this.consume();
        if (args.length === 0) {
          throw new Error(`函数 ${tok.value} 需要至少 1 个参数`);
        }
        return { kind: 'call', name: lower, args };
      }

      if (lower in CONSTANTS) {
        return { kind: 'number', value: CONSTANTS[lower] };
      }
      if (lower === 'x' || lower === 't') {
        return { kind: 'var', name: lower };
      }
      throw new Error(`未知变量: ${tok.value}（可用变量: x, t, pi, e）`);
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

function evalNode(node: ExprNode, vars: { x: number; t: number }): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'var':
      return node.name === 'x' ? vars.x : vars.t;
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

export const MATH_CONSTANTS = Object.keys(CONSTANTS);
export const MATH_FUNCTIONS = Object.keys(FUNCTIONS);

export interface FormulaQuickItem {
  label: string;
  insert: string;
  /** Caret offset back from end of inserted text (e.g. 1 places caret inside "()") */
  cursorBack?: number;
  /** Optional hover syntax doc (omitted for direct expressions like 1-x, x^2) */
  syntax?: string;
  /** Optional hover meaning description */
  desc?: string;
}

export const FORMULA_QUICK_ITEMS: FormulaQuickItem[] = [
  { label: '1-x', insert: '1 - x' },
  { label: 'x^2', insert: 'x^2' },
  { label: 'pi', insert: 'pi', syntax: 'pi', desc: '圆周率 π ≈ 3.14159' },
  { label: 'tau', insert: 'tau', syntax: 'tau', desc: '圆周常数 2π ≈ 6.28319' },
  { label: 'e', insert: 'e', syntax: 'e', desc: '自然常数 e ≈ 2.71828' },
  { label: 'sin()', insert: 'sin()', cursorBack: 1, syntax: 'sin(a)', desc: '正弦函数（弧度）' },
  { label: 'cos()', insert: 'cos()', cursorBack: 1, syntax: 'cos(a)', desc: '余弦函数（弧度）' },
  { label: 'abs()', insert: 'abs()', cursorBack: 1, syntax: 'abs(a)', desc: '绝对值 |a|' },
  { label: 'sqrt()', insert: 'sqrt()', cursorBack: 1, syntax: 'sqrt(a)', desc: '平方根 √a' },
  { label: 'exp()', insert: 'exp()', cursorBack: 1, syntax: 'exp(a)', desc: '自然指数 e^a' },
  { label: 'pow()', insert: 'pow(, 2)', cursorBack: 4, syntax: 'pow(a, b)', desc: '幂运算 a^b' },
];

export const FORMULA_EXTRA_ITEMS: FormulaQuickItem[] = [
  { label: 'clamp()', insert: 'clamp(, 0, 1)', cursorBack: 7, syntax: 'clamp(v, lo, hi)', desc: '将 v 限制在 [lo, hi] 区间' },
  { label: 'tan()', insert: 'tan()', cursorBack: 1, syntax: 'tan(a)', desc: '正切函数（弧度）' },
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

export function compileMathExpression(source: string): CompileResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入关于 x 的数学表达式' };
  }
  try {
    const tokens = tokenize(trimmed);
    const parser = new Parser(tokens);
    const ast = parser.parse();
    return {
      ok: true,
      ast,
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
