import {
  BezierAnchor,
  EASINGS,
  createAnchorsFromEasing,
  nextAnchorId,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  RgbAxisConfig,
  RgbVariableConfig,
  TemplatePart,
  XVariableConfig,
  YVariableConfig,
  createDefaultConfig,
  createRgbAxisConfig,
  createRgbGradientConfig,
  createRgbVariable,
  normalizeTemplate,
} from './generator';
import { RGB_GRADIENT_ALGO_MAP, RgbGradientAlgorithm, normalizeHex6 } from './colorGradient';

const PREFIX_V2 = 'RTG2:';
const PREFIX_V1 = 'RTG1:';

type CompactAnchor = [number, number, number, number, number, number, number];
type CompactChannel =
  | [number, number, number]
  | [number, number, number, number]
  | [number, number, number, number, 1, CompactAnchor[]];

type CompactYVar =
  | [0, CompactChannel]
  | [1, string, CompactChannel];

type CompactRgbAxis =
  | [0, CompactChannel]
  | [1, string, 0 | 1, CompactChannel];

type CompactRgbGradient =
  | [string, string, string, CompactChannel]
  | [string, string, string, CompactChannel, 1, string];

type CompactRgbVar =
  | [CompactRgbAxis, CompactRgbAxis, CompactRgbAxis]
  | [CompactRgbAxis, CompactRgbAxis, CompactRgbAxis, 0 | 1, CompactRgbGradient];

interface CompactPayloadV2 {
  /** template: string literal or [catIndex (0=x,1=y,2=rgb), idx] */
  t: Array<string | [0 | 1 | 2, number]>;
  al?: 1;
  cl?: 0; // alphaClampBounds === false
  n?: number;
  p?: number;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
  av?: [0 | 1 | 2, number];
  xs: CompactChannel[];
  ys: CompactYVar[];
  rgbs?: CompactRgbVar[];
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function encodeChannel(ch: CurveChannelConfig): CompactChannel {
  const easingIdx = Math.max(
    0,
    EASINGS.findIndex((e) => e.id === ch.easingId)
  );
  const L = round4(ch.leftValue);
  const R = round4(ch.rightValue);
  const P = round4(ch.power);

  if (ch.useBezierEdit) {
    const anchors: CompactAnchor[] = ch.bezierAnchors.map((a) => [
      round4(a.x),
      round4(a.y),
      round4(a.inHandle.dx),
      round4(a.inHandle.dy),
      round4(a.outHandle.dx),
      round4(a.outHandle.dy),
      a.handleMode === 'broken' ? 1 : 0,
    ]);
    return [easingIdx, L, R, P, 1, anchors];
  }

  if (Math.abs(P - 2) > 1e-6) {
    return [easingIdx, L, R, P];
  }
  return [easingIdx, L, R];
}

function decodeChannel(raw: unknown, fallback: CurveChannelConfig): CurveChannelConfig {
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  const easingIdx = Number(raw[0]);
  const easing = EASINGS[easingIdx] ?? EASINGS[0];
  const leftValue = Number(raw[1]);
  const rightValue = Number(raw[2]);
  const power =
    raw.length >= 4 && Number.isFinite(Number(raw[3]))
      ? Math.max(0.01, Number(raw[3]))
      : 2;
  const useBezierEdit = raw.length >= 6 && raw[4] === 1 && Array.isArray(raw[5]);

  let bezierAnchors: BezierAnchor[];
  if (useBezierEdit) {
    const parsed: BezierAnchor[] = [];
    const list = raw[5] as unknown[];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!Array.isArray(item) || item.length < 6) continue;
      parsed.push({
        id:
          i === 0
            ? 'anchor_start'
            : i === list.length - 1
            ? 'anchor_end'
            : nextAnchorId(),
        x: Number(item[0]) || 0,
        y: Number(item[1]) || 0,
        inHandle: { dx: Number(item[2]) || 0, dy: Number(item[3]) || 0 },
        outHandle: { dx: Number(item[4]) || 0, dy: Number(item[5]) || 0 },
        handleMode: item[6] === 1 ? 'broken' : 'aligned',
      });
    }
    bezierAnchors =
      parsed.length >= 2 ? parsed : createAnchorsFromEasing(easing, power);
  } else {
    bezierAnchors = createAnchorsFromEasing(easing, power);
  }

  return {
    easingId: easing.id,
    power,
    leftValue: Number.isFinite(leftValue) ? leftValue : fallback.leftValue,
    rightValue: Number.isFinite(rightValue) ? rightValue : fallback.rightValue,
    useBezierEdit,
    bezierAnchors,
  };
}

function encodeRgbAxis(ax: RgbAxisConfig): CompactRgbAxis {
  if (ax.mode === 'formula') {
    return [1, ax.formula, ax.hexMode ? 1 : 0, encodeChannel(ax.channel)];
  }
  return [0, encodeChannel(ax.channel)];
}

function decodeRgbAxis(raw: unknown, fallback: RgbAxisConfig): RgbAxisConfig {
  if (!Array.isArray(raw)) return fallback;
  if (raw[0] === 1 && raw.length >= 4) {
    return {
      mode: 'formula',
      formula: typeof raw[1] === 'string' ? raw[1] : fallback.formula,
      hexMode: raw[2] !== 0,
      channel: decodeChannel(raw[3], fallback.channel),
    };
  }
  if (raw[0] === 0 && raw.length >= 2) {
    return {
      mode: 'curve',
      formula: fallback.formula,
      hexMode: true,
      channel: decodeChannel(raw[1], fallback.channel),
    };
  }
  return fallback;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function exportConfigCode(config: GeneratorConfig): string {
  const varIndexLookup = new Map<string, [0 | 1 | 2, number]>();
  config.xVars.forEach((v, i) => varIndexLookup.set(v.id, [0, i]));
  config.yVars.forEach((v, i) => varIndexLookup.set(v.id, [1, i]));
  config.rgbVars.forEach((v, i) => varIndexLookup.set(v.id, [2, i]));

  const tpl: Array<string | [0 | 1 | 2, number]> = normalizeTemplate(config.template).map(
    (p) => {
      if (p.kind === 'text') return p.value;
      return varIndexLookup.get(p.varId) ?? [0, 0];
    }
  );

  const payload: CompactPayloadV2 = {
    t: tpl,
    xs: config.xVars.map((v) => encodeChannel(v.channel)),
    ys: config.yVars.map((v) =>
      v.mode === 'formula'
        ? [1, v.formula, encodeChannel(v.channel)]
        : [0, encodeChannel(v.channel)]
    ),
  };

  if (config.alphaMode) {
    payload.al = 1;
    payload.rgbs = config.rgbVars.map((rv) => [
      encodeRgbAxis(rv.R),
      encodeRgbAxis(rv.G),
      encodeRgbAxis(rv.B),
      rv.rgbMode === 'gradient' ? 1 : 0,
      rv.gradient.mode === 'formula'
        ? [
            rv.gradient.startHex,
            rv.gradient.endHex,
            rv.gradient.algorithm,
            encodeChannel(rv.gradient.channel),
            1,
            rv.gradient.formula,
          ]
        : [
            rv.gradient.startHex,
            rv.gradient.endHex,
            rv.gradient.algorithm,
            encodeChannel(rv.gradient.channel),
          ],
    ]);
  }
  if (!config.alphaClampBounds) payload.cl = 0;
  if (config.sampleCount !== 16) payload.n = config.sampleCount;
  if (config.precision !== 2) payload.p = config.precision;
  if (config.wrapMode === 'chars') payload.wm = 1;
  if (config.wrapEvery > 0) payload.w = config.wrapEvery;
  if (config.wrapChars > 0) payload.wc = config.wrapChars;
  if (!config.wrapPreserveItems) payload.wp = 0;

  const activeTuple = varIndexLookup.get(config.activeVarId);
  if (activeTuple && (activeTuple[0] !== 0 || activeTuple[1] !== 0)) {
    payload.av = activeTuple;
  }

  return toBase64Url(JSON.stringify(payload));
}

export function importConfigCode(
  rawInput: string
): { ok: true; config: GeneratorConfig } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入参数代码' };
  }

  try {
    const base = createDefaultConfig();

    // Backward-compatible support for RTG1 codes!
    if (trimmed.startsWith(PREFIX_V1)) {
      const jsonText = fromBase64Url(trimmed.slice(PREFIX_V1.length));
      const d = JSON.parse(jsonText) as Record<string, unknown>;
      if (!d || typeof d !== 'object' || !Array.isArray(d.t)) {
        return { ok: false, error: '参数代码格式无效' };
      }

      const template: TemplatePart[] = [];
      for (const item of d.t) {
        if (item === 0) template.push({ kind: 'token', varId: 'x_1' });
        else if (item === 1) template.push({ kind: 'token', varId: 'y_1' });
        else if (typeof item === 'string') template.push({ kind: 'text', value: item });
      }

      const config: GeneratorConfig = {
        ...base,
        template: normalizeTemplate(template),
        alphaMode: d.al === 1,
        sampleCount:
          typeof d.n === 'number' && Number.isFinite(d.n)
            ? Math.max(1, Math.floor(d.n))
            : 16,
        precision:
          typeof d.p === 'number' && Number.isFinite(d.p)
            ? Math.max(0, Math.min(10, Math.floor(d.p)))
            : 2,
        wrapMode: d.wm === 1 ? 'chars' : 'items',
        wrapEvery:
          typeof d.w === 'number' && Number.isFinite(d.w)
            ? Math.max(0, Math.floor(d.w))
            : 0,
        wrapChars:
          typeof d.wc === 'number' && Number.isFinite(d.wc)
            ? Math.max(0, Math.floor(d.wc))
            : 0,
        wrapPreserveItems: d.wp !== 0,
        activeVarId: d.a === 1 ? 'y_1' : 'x_1',
        xVars: [{ id: 'x_1', channel: decodeChannel(d.x, base.xVars[0].channel) }],
        yVars: [
          {
            id: 'y_1',
            mode: d.m === 1 ? 'formula' : 'curve',
            formula: typeof d.f === 'string' ? d.f : '1 - x',
            channel: decodeChannel(d.y, base.yVars[0].channel),
          },
        ],
      };

      return { ok: true, config };
    }

    // V2 multi-variable & RGB format
    const body = trimmed.startsWith(PREFIX_V2) ? trimmed.slice(PREFIX_V2.length) : trimmed;
    const jsonText = fromBase64Url(body);
    const data = JSON.parse(jsonText) as Partial<CompactPayloadV2>;
    if (!data || typeof data !== 'object' || !Array.isArray(data.t)) {
      return { ok: false, error: '参数代码格式无效' };
    }

    const xVars: XVariableConfig[] =
      Array.isArray(data.xs) && data.xs.length > 0
        ? data.xs.map((ch, i) => ({
            id: `x_${i + 1}`,
            channel: decodeChannel(ch, base.xVars[0].channel),
          }))
        : base.xVars;

    const yVars: YVariableConfig[] =
      Array.isArray(data.ys) && data.ys.length > 0
        ? data.ys.map((entry, i) => {
            if (Array.isArray(entry) && entry[0] === 1) {
              return {
                id: `y_${i + 1}`,
                mode: 'formula' as const,
                formula: typeof entry[1] === 'string' ? entry[1] : '1 - x',
                channel: decodeChannel(entry[2], base.yVars[0].channel),
              };
            }
            return {
              id: `y_${i + 1}`,
              mode: 'curve' as const,
              formula: '1 - x',
              channel: decodeChannel(
                Array.isArray(entry) ? entry[1] : entry,
                base.yVars[0].channel
              ),
            };
          })
        : base.yVars;

    const rgbVars: RgbVariableConfig[] =
      Array.isArray(data.rgbs) && data.rgbs.length > 0
        ? data.rgbs.map((entry, i) => {
            const def = createRgbVariable(`rgb_${i + 1}`);
            if (!Array.isArray(entry) || entry.length < 3) return def;
            const rawGrad = entry.length >= 5 && Array.isArray(entry[4]) ? entry[4] : null;
            const algoRaw =
              rawGrad && typeof rawGrad[2] === 'string' && rawGrad[2] in RGB_GRADIENT_ALGO_MAP
                ? (rawGrad[2] as RgbGradientAlgorithm)
                : 'hsl_short';
            const gradient = rawGrad
              ? {
                  startHex: normalizeHex6(String(rawGrad[0] ?? '38E8FF'), '38E8FF'),
                  endHex: normalizeHex6(String(rawGrad[1] ?? 'F472B6'), 'F472B6'),
                  algorithm: algoRaw,
                  mode: rawGrad[4] === 1 ? ('formula' as const) : ('curve' as const),
                  formula: typeof rawGrad[5] === 'string' ? rawGrad[5] : 't',
                  channel: decodeChannel(rawGrad[3], def.gradient.channel),
                }
              : createRgbGradientConfig();
            return {
              id: `rgb_${i + 1}`,
              rgbMode: entry[3] === 1 ? ('gradient' as const) : ('channels' as const),
              activeSub: 'merged' as const,
              R: decodeRgbAxis(entry[0], createRgbAxisConfig(56, 244)),
              G: decodeRgbAxis(entry[1], createRgbAxisConfig(232, 114)),
              B: decodeRgbAxis(entry[2], createRgbAxisConfig(255, 182)),
              gradient,
            };
          })
        : base.rgbVars;

    const resolveId = (cat: number, idx: number): string => {
      if (cat === 0) return xVars[idx]?.id ?? xVars[0].id;
      if (cat === 1) return yVars[idx]?.id ?? yVars[0].id;
      return rgbVars[idx]?.id ?? rgbVars[0].id;
    };

    const template: TemplatePart[] = [];
    for (const item of data.t) {
      if (typeof item === 'string') {
        template.push({ kind: 'text', value: item });
      } else if (Array.isArray(item) && item.length >= 2) {
        template.push({ kind: 'token', varId: resolveId(item[0], item[1]) });
      }
    }

    const alphaMode = data.al === 1;
    let activeVarId = xVars[0].id;
    if (Array.isArray(data.av) && data.av.length >= 2) {
      if (data.av[0] === 2 && !alphaMode) {
        activeVarId = xVars[0].id;
      } else {
        activeVarId = resolveId(data.av[0], data.av[1]);
      }
    }

    const config: GeneratorConfig = {
      template: normalizeTemplate(template),
      alphaMode,
      alphaClampBounds: data.cl !== 0,
      sampleCount:
        typeof data.n === 'number' && Number.isFinite(data.n)
          ? Math.max(1, Math.floor(data.n))
          : 16,
      precision:
        typeof data.p === 'number' && Number.isFinite(data.p)
          ? Math.max(0, Math.min(10, Math.floor(data.p)))
          : 2,
      wrapMode: data.wm === 1 ? 'chars' : 'items',
      wrapEvery:
        typeof data.w === 'number' && Number.isFinite(data.w)
          ? Math.max(0, Math.floor(data.w))
          : 0,
      wrapChars:
        typeof data.wc === 'number' && Number.isFinite(data.wc)
          ? Math.max(0, Math.floor(data.wc))
          : 0,
      wrapPreserveItems: data.wp !== 0,
      activeVarId,
      xVars,
      yVars,
      rgbVars,
    };

    return { ok: true, config };
  } catch {
    return { ok: false, error: '无法解析参数代码，请检查内容是否完整' };
  }
}
