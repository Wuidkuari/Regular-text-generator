import {
  BezierAnchor,
  DEFAULT_EASING_ID,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
  evaluateEasing,
} from '../easings/easings';
import { compileMathExpression } from './mathExpr';

export type TokenKey = 'x' | 'y';
export type YMode = 'curve' | 'formula';
export type WrapMode = 'items' | 'chars';

export interface TokenDefinition {
  key: TokenKey;
  label: string;
  colorClass: string;
}

export const TOKEN_DEFINITIONS: TokenDefinition[] = [
  { key: 'x', label: 'x', colorClass: 'token-x' },
  { key: 'y', label: 'y', colorClass: 'token-y' },
];

export const TOKEN_DEF_MAP: Record<TokenKey, TokenDefinition> = Object.fromEntries(
  TOKEN_DEFINITIONS.map((d) => [d.key, d])
) as Record<TokenKey, TokenDefinition>;

export type TemplatePart =
  | { kind: 'text'; value: string }
  | { kind: 'token'; key: TokenKey };

export interface CurveChannelConfig {
  easingId: string;
  power: number;
  leftValue: number;
  rightValue: number;
  useBezierEdit: boolean;
  bezierAnchors: BezierAnchor[];
}

export interface GeneratorConfig {
  template: TemplatePart[];
  sampleCount: number;
  precision: number;
  wrapMode: WrapMode;
  /** Insert newline after every N items when wrapMode === 'items' (0 = disabled) */
  wrapEvery: number;
  /** Insert newline every N chars when wrapMode === 'chars' (0 = disabled) */
  wrapChars: number;
  /** When wrapMode === 'chars', keep individual items unbroken (default true) */
  wrapPreserveItems: boolean;
  activeChannel: TokenKey;
  xChannel: CurveChannelConfig;
  yMode: YMode;
  yFormula: string;
  yChannel: CurveChannelConfig;
}

export interface SamplePoint {
  index: number;
  t: number;
  rawX: number;
  valX: number;
  rawY: number;
  valY: number;
  formattedX: string;
  formattedY: string;
}

export interface ValidationItem {
  label: string;
  passed: boolean;
}

export interface GenerationResult {
  ok: boolean;
  errorMessage?: string;
  formulaError?: string;
  outputText: string;
  renderedChunks: string[];
  samples: SamplePoint[];
  sampleCount: number;
  precision: number;
  tokenCount: number;
  usedTokens: TokenKey[];
  charCount: number;
  validations: ValidationItem[];
  allValid: boolean;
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

export function createDefaultConfig(): GeneratorConfig {
  return {
    template: [
      { kind: 'text', value: '<SV*tap=' },
      { kind: 'token', key: 'x' },
      { kind: 'text', value: '>,' },
    ],
    sampleCount: 16,
    precision: 2,
    wrapMode: 'items',
    wrapEvery: 0,
    wrapChars: 0,
    wrapPreserveItems: true,
    activeChannel: 'x',
    xChannel: createChannelConfig('linear', 0, 1, 2, false),
    yMode: 'curve',
    yFormula: '1 - x',
    yChannel: createChannelConfig('linear', 0, 1, 2, false),
  };
}

export function cloneConfig(cfg: GeneratorConfig): GeneratorConfig {
  return {
    ...cfg,
    template: cfg.template.map((p) => ({ ...p })),
    xChannel: {
      ...cfg.xChannel,
      bezierAnchors: cfg.xChannel.bezierAnchors.map((a) => ({
        ...a,
        inHandle: { ...a.inHandle },
        outHandle: { ...a.outHandle },
      })),
    },
    yChannel: {
      ...cfg.yChannel,
      bezierAnchors: cfg.yChannel.bezierAnchors.map((a) => ({
        ...a,
        inHandle: { ...a.inHandle },
        outHandle: { ...a.outHandle },
      })),
    },
  };
}

export function formatNumericValue(val: number, precision = 3): string {
  const digits = Math.max(0, Math.min(6, Math.floor(precision)));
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
      result.push({ kind: 'token', key: part.key });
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
  const easing = EASING_MAP[channel.easingId] ?? EASING_MAP[DEFAULT_EASING_ID] ?? EASINGS[0];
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

function joinWithWrapping(
  chunks: string[],
  wrapMode: WrapMode,
  wrapEvery: number,
  wrapChars: number,
  wrapPreserveItems: boolean
): string {
  if (wrapMode === 'items') {
    if (wrapEvery <= 0) return chunks.join('');
    const lines: string[] = [];
    for (let i = 0; i < chunks.length; i += wrapEvery) {
      lines.push(chunks.slice(i, i + wrapEvery).join(''));
    }
    return lines.join('\n');
  }

  // wrapMode === 'chars'
  if (wrapChars <= 0) return chunks.join('');

  if (wrapPreserveItems) {
    const lines: string[] = [];
    let current = '';
    for (const chunk of chunks) {
      if (current.length === 0) {
        current = chunk;
      } else if (current.length + chunk.length <= wrapChars) {
        current += chunk;
      } else {
        lines.push(current);
        current = chunk;
      }
    }
    if (current.length > 0) {
      lines.push(current);
    }
    return lines.join('\n');
  }

  // Strictly wrap every wrapChars characters ignoring item boundaries
  const flat = chunks.join('');
  const lines: string[] = [];
  for (let i = 0; i < flat.length; i += wrapChars) {
    lines.push(flat.slice(i, i + wrapChars));
  }
  return lines.join('\n');
}

export function generateText(config: GeneratorConfig): GenerationResult {
  const sampleCount = Math.floor(Number(config.sampleCount));
  const precision = Math.max(0, Math.min(6, Math.floor(Number(config.precision) || 0)));
  const wrapEvery = Math.max(0, Math.floor(Number(config.wrapEvery) || 0));
  const wrapChars = Math.max(0, Math.floor(Number(config.wrapChars) || 0));

  if (!Number.isFinite(sampleCount) || sampleCount < 1) {
    return {
      ok: false,
      errorMessage: '采样数必须为正整数',
      outputText: '',
      renderedChunks: [],
      samples: [],
      sampleCount: 0,
      precision,
      tokenCount: 0,
      usedTokens: [],
      charCount: 0,
      validations: [],
      allValid: false,
    };
  }

  const normalized = normalizeTemplate(config.template);
  const tokenParts = normalized.filter(
    (p): p is { kind: 'token'; key: TokenKey } => p.kind === 'token'
  );
  const usedTokens = Array.from(new Set(tokenParts.map((t) => t.key)));

  let compiledFormula: ReturnType<typeof compileMathExpression> | null = null;
  let formulaError: string | undefined;
  if (config.yMode === 'formula') {
    compiledFormula = compileMathExpression(config.yFormula);
    if (!compiledFormula.ok) {
      formulaError = compiledFormula.error;
    }
  }

  const samples: SamplePoint[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = sampleCount <= 1 ? 0 : i / (sampleCount - 1);
    const xEval = evaluateChannelAt(config.xChannel, t);

    let rawY: number;
    let valY: number;
    if (config.yMode === 'formula') {
      if (compiledFormula && compiledFormula.ok) {
        valY = compiledFormula.evaluate({ x: xEval.mapped, t });
        rawY = valY;
      } else {
        valY = 0;
        rawY = 0;
      }
    } else {
      const yEval = evaluateChannelAt(config.yChannel, t);
      rawY = yEval.raw;
      valY = yEval.mapped;
    }

    samples.push({
      index: i,
      t,
      rawX: xEval.raw,
      valX: xEval.mapped,
      rawY,
      valY,
      formattedX: formatNumericValue(xEval.mapped, precision),
      formattedY: formatNumericValue(valY, precision),
    });
  }

  if (formulaError && (usedTokens.includes('y') || config.activeChannel === 'y')) {
    return {
      ok: false,
      errorMessage: `y = f(x) 表达式错误：${formulaError}`,
      formulaError,
      outputText: '',
      renderedChunks: [],
      samples,
      sampleCount,
      precision,
      tokenCount: tokenParts.length,
      usedTokens,
      charCount: 0,
      validations: [{ label: formulaError, passed: false }],
      allValid: false,
    };
  }

  if (templateIsEmpty(normalized)) {
    return {
      ok: false,
      errorMessage: '模板为空',
      formulaError,
      outputText: '',
      renderedChunks: [],
      samples,
      sampleCount,
      precision,
      tokenCount: 0,
      usedTokens: [],
      charCount: 0,
      validations: [{ label: '模板为空', passed: false }],
      allValid: false,
    };
  }

  const renderedChunks = samples.map((sample) =>
    normalized
      .map((part) => {
        if (part.kind === 'text') return part.value;
        return part.key === 'x' ? sample.formattedX : sample.formattedY;
      })
      .join('')
  );

  const outputText = joinWithWrapping(
    renderedChunks,
    config.wrapMode,
    wrapEvery,
    wrapChars,
    config.wrapPreserveItems
  );

  const xEasing = EASING_MAP[config.xChannel.easingId] ?? EASINGS[0];
  const yEasing = EASING_MAP[config.yChannel.easingId] ?? EASINGS[0];

  const validations: ValidationItem[] = [
    {
      label: `x: ${
        config.xChannel.useBezierEdit
          ? `自由编辑(${config.xChannel.bezierAnchors.length}点)`
          : `${xEasing.indexLabel}.${xEasing.name}`
      }`,
      passed: true,
    },
    {
      label:
        config.yMode === 'formula'
          ? `y = ${config.yFormula.trim()}`
          : `y: ${
              config.yChannel.useBezierEdit
                ? `自由编辑(${config.yChannel.bezierAnchors.length}点)`
                : `${yEasing.indexLabel}.${yEasing.name}`
            }`,
      passed: !formulaError,
    },
  ];

  return {
    ok: true,
    formulaError,
    outputText,
    renderedChunks,
    samples,
    sampleCount,
    precision,
    tokenCount: tokenParts.length,
    usedTokens,
    charCount: outputText.length,
    validations,
    allValid: validations.every((v) => v.passed),
  };
}
