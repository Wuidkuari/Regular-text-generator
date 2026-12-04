import {
  BezierAnchor,
  EASINGS,
  createAnchorsFromEasing,
  nextAnchorId,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  TemplatePart,
  createDefaultConfig,
  normalizeTemplate,
} from './generator';

const PREFIX = 'RTG1:';

type CompactAnchor = [number, number, number, number, number, number, number];
type CompactChannel =
  | [number, number, number]
  | [number, number, number, number]
  | [number, number, number, number, 1, CompactAnchor[]];

interface CompactPayload {
  t: Array<string | 0 | 1>;
  n?: number;
  p?: number;
  wm?: 0 | 1; // 0 = items, 1 = chars
  w?: number; // wrapEvery
  wc?: number; // wrapChars
  wp?: 0 | 1; // wrapPreserveItems (default 1)
  a?: 0 | 1;
  x?: CompactChannel;
  m?: 0 | 1;
  f?: string;
  y?: CompactChannel;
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
  const tpl: Array<string | 0 | 1> = normalizeTemplate(config.template).map((p) =>
    p.kind === 'text' ? p.value : p.key === 'x' ? 0 : 1
  );

  const payload: CompactPayload = {
    t: tpl,
    x: encodeChannel(config.xChannel),
  };

  if (config.sampleCount !== 16) payload.n = config.sampleCount;
  if (config.precision !== 3) payload.p = config.precision;
  if (config.wrapMode === 'chars') payload.wm = 1;
  if (config.wrapEvery > 0) payload.w = config.wrapEvery;
  if (config.wrapChars > 0) payload.wc = config.wrapChars;
  if (!config.wrapPreserveItems) payload.wp = 0;
  if (config.activeChannel === 'y') payload.a = 1;
  if (config.yMode === 'formula') {
    payload.m = 1;
    payload.f = config.yFormula;
  }
  payload.y = encodeChannel(config.yChannel);

  return PREFIX + toBase64Url(JSON.stringify(payload));
}

export function importConfigCode(
  rawInput: string
): { ok: true; config: GeneratorConfig } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入参数代码' };
  }

  try {
    const body = trimmed.startsWith(PREFIX) ? trimmed.slice(PREFIX.length) : trimmed;
    const jsonText = fromBase64Url(body);
    const data = JSON.parse(jsonText) as Partial<CompactPayload>;

    if (!data || typeof data !== 'object' || !Array.isArray(data.t)) {
      return { ok: false, error: '参数代码格式无效' };
    }

    const base = createDefaultConfig();
    const template: TemplatePart[] = [];
    for (const item of data.t) {
      if (item === 0) template.push({ kind: 'token', key: 'x' });
      else if (item === 1) template.push({ kind: 'token', key: 'y' });
      else if (typeof item === 'string') template.push({ kind: 'text', value: item });
    }

    const config: GeneratorConfig = {
      template: normalizeTemplate(template),
      sampleCount:
        typeof data.n === 'number' && Number.isFinite(data.n)
          ? Math.max(1, Math.floor(data.n))
          : 16,
      precision:
        typeof data.p === 'number' && Number.isFinite(data.p)
          ? Math.max(0, Math.min(6, Math.floor(data.p)))
          : 3,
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
      activeChannel: data.a === 1 ? 'y' : 'x',
      xChannel: decodeChannel(data.x, base.xChannel),
      yMode: data.m === 1 ? 'formula' : 'curve',
      yFormula: typeof data.f === 'string' ? data.f : base.yFormula,
      yChannel: decodeChannel(data.y, base.yChannel),
    };

    return { ok: true, config };
  } catch {
    return { ok: false, error: '无法解析参数代码，请检查内容是否完整' };
  }
}
