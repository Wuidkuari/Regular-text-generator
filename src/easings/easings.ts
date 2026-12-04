export type EasingDirection = 'NONE' | 'IN' | 'OUT' | 'IN-OUT';

export interface BezierHandle {
  dx: number;
  dy: number;
}

export interface BezierAnchor {
  id: string;
  x: number;
  y: number;
  inHandle: BezierHandle;
  outHandle: BezierHandle;
  handleMode: 'aligned' | 'broken';
}

export interface EasingDefinition {
  /** 1-based display index */
  index: number;
  /** Zero-padded 2-digit index string, e.g. "01" */
  indexLabel: string;
  id: string;
  /** Clean preset name without redundant "Ease" prefix */
  name: string;
  group: string;
  family: string;
  familyLabel: string;
  direction: EasingDirection;
  directionLabel: string;
  subtitle: string;
  selectLabel: string;
  badge: string;
  /** Whether this preset supports an adjustable power exponent p */
  supportsPower?: boolean;
  /** Standard single CSS cubic-bezier control points [x1, y1, x2, y2] if representable */
  bezier: [number, number, number, number] | null;
  cssText: string | null;
  /** Exact mathematical easing function for t in [0, 1] */
  fn: (x: number, power?: number) => number;
}

const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;
const c4 = (2 * Math.PI) / 3;
const c5 = (2 * Math.PI) / 4.5;

function bounceOut(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) {
    return n1 * x * x;
  } else if (x < 2 / d1) {
    const t = x - 1.5 / d1;
    return n1 * t * t + 0.75;
  } else if (x < 2.5 / d1) {
    const t = x - 2.25 / d1;
    return n1 * t * t + 0.9375;
  } else {
    const t = x - 2.625 / d1;
    return n1 * t * t + 0.984375;
  }
}

interface RawEasingSpec {
  id: string;
  name: string;
  group: string;
  family: string;
  familyLabel: string;
  direction: EasingDirection;
  customSubtitle?: string;
  supportsPower?: boolean;
  bezier: [number, number, number, number] | null;
  fn: (x: number, power?: number) => number;
}

const RAW_EASINGS: RawEasingSpec[] = [
  // 基础 · 线性与平滑
  {
    id: 'linear',
    name: 'Linear',
    group: '基础 · 线性与平滑',
    family: 'LINEAR',
    familyLabel: '线性',
    direction: 'NONE',
    customSubtitle: '线性 · 匀速变化',
    bezier: [0, 0, 1, 1],
    fn: (x) => x,
  },
  {
    id: 'smoothStep',
    name: 'SmoothStep',
    group: '基础 · 线性与平滑',
    family: 'SMOOTH',
    familyLabel: '平滑',
    direction: 'IN-OUT',
    customSubtitle: '平滑起停 · 三次 Hermite',
    bezier: [0.45, 0, 0.55, 1],
    fn: (x) => x * x * (3 - 2 * x),
  },
  {
    id: 'smootherStep',
    name: 'SmootherStep',
    group: '基础 · 线性与平滑',
    family: 'SMOOTH',
    familyLabel: '柔和',
    direction: 'IN-OUT',
    customSubtitle: '更柔和的平滑起停 · 五次多项式',
    bezier: [0.65, 0, 0.35, 1],
    fn: (x) => x * x * x * (x * (x * 6 - 15) + 10),
  },

  // 幂函数 · 可调幂次
  {
    id: 'powerIn',
    name: 'PowerIn',
    group: '幂函数 · 可调幂次',
    family: 'POWER',
    familyLabel: '幂函数',
    direction: 'IN',
    supportsPower: true,
    bezier: [0.42, 0, 1, 1],
    fn: (x, p = 2) => Math.pow(x, Math.max(0.1, p)),
  },
  {
    id: 'powerOut',
    name: 'PowerOut',
    group: '幂函数 · 可调幂次',
    family: 'POWER',
    familyLabel: '幂函数',
    direction: 'OUT',
    supportsPower: true,
    bezier: [0, 0, 0.58, 1],
    fn: (x, p = 2) => 1 - Math.pow(1 - x, Math.max(0.1, p)),
  },
  {
    id: 'powerInOut',
    name: 'PowerInOut',
    group: '幂函数 · 可调幂次',
    family: 'POWER',
    familyLabel: '幂函数',
    direction: 'IN-OUT',
    supportsPower: true,
    bezier: [0.42, 0, 0.58, 1],
    fn: (x, p = 2) => {
      const k = Math.max(0.1, p);
      return x < 0.5
        ? Math.pow(2 * x, k) / 2
        : 1 - Math.pow(-2 * x + 2, k) / 2;
    },
  },

  // 多项式 · 二次 / 三次 / 四次 / 五次
  {
    id: 'quadIn',
    name: 'QuadIn',
    group: '多项式 · 二次至五次',
    family: 'QUAD',
    familyLabel: '二次方',
    direction: 'IN',
    bezier: [0.11, 0, 0.5, 0],
    fn: (x) => x * x,
  },
  {
    id: 'quadOut',
    name: 'QuadOut',
    group: '多项式 · 二次至五次',
    family: 'QUAD',
    familyLabel: '二次方',
    direction: 'OUT',
    bezier: [0.5, 1, 0.89, 1],
    fn: (x) => 1 - (1 - x) * (1 - x),
  },
  {
    id: 'quadInOut',
    name: 'QuadInOut',
    group: '多项式 · 二次至五次',
    family: 'QUAD',
    familyLabel: '二次方',
    direction: 'IN-OUT',
    bezier: [0.45, 0, 0.55, 1],
    fn: (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
  },
  {
    id: 'cubicIn',
    name: 'CubicIn',
    group: '多项式 · 二次至五次',
    family: 'CUBIC',
    familyLabel: '三次方',
    direction: 'IN',
    bezier: [0.32, 0, 0.67, 0],
    fn: (x) => x * x * x,
  },
  {
    id: 'cubicOut',
    name: 'CubicOut',
    group: '多项式 · 二次至五次',
    family: 'CUBIC',
    familyLabel: '三次方',
    direction: 'OUT',
    bezier: [0.33, 1, 0.68, 1],
    fn: (x) => 1 - Math.pow(1 - x, 3),
  },
  {
    id: 'cubicInOut',
    name: 'CubicInOut',
    group: '多项式 · 二次至五次',
    family: 'CUBIC',
    familyLabel: '三次方',
    direction: 'IN-OUT',
    bezier: [0.65, 0, 0.35, 1],
    fn: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  },
  {
    id: 'quartIn',
    name: 'QuartIn',
    group: '多项式 · 二次至五次',
    family: 'QUART',
    familyLabel: '四次方',
    direction: 'IN',
    bezier: [0.5, 0, 0.75, 0],
    fn: (x) => x * x * x * x,
  },
  {
    id: 'quartOut',
    name: 'QuartOut',
    group: '多项式 · 二次至五次',
    family: 'QUART',
    familyLabel: '四次方',
    direction: 'OUT',
    bezier: [0.25, 1, 0.5, 1],
    fn: (x) => 1 - Math.pow(1 - x, 4),
  },
  {
    id: 'quartInOut',
    name: 'QuartInOut',
    group: '多项式 · 二次至五次',
    family: 'QUART',
    familyLabel: '四次方',
    direction: 'IN-OUT',
    bezier: [0.76, 0, 0.24, 1],
    fn: (x) => (x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2),
  },
  {
    id: 'quintIn',
    name: 'QuintIn',
    group: '多项式 · 二次至五次',
    family: 'QUINT',
    familyLabel: '五次方',
    direction: 'IN',
    bezier: [0.64, 0, 0.78, 0],
    fn: (x) => x * x * x * x * x,
  },
  {
    id: 'quintOut',
    name: 'QuintOut',
    group: '多项式 · 二次至五次',
    family: 'QUINT',
    familyLabel: '五次方',
    direction: 'OUT',
    bezier: [0.22, 1, 0.36, 1],
    fn: (x) => 1 - Math.pow(1 - x, 5),
  },
  {
    id: 'quintInOut',
    name: 'QuintInOut',
    group: '多项式 · 二次至五次',
    family: 'QUINT',
    familyLabel: '五次方',
    direction: 'IN-OUT',
    bezier: [0.83, 0, 0.17, 1],
    fn: (x) => (x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2),
  },

  // 三角 / 指数 / 圆弧
  {
    id: 'sineIn',
    name: 'SineIn',
    group: '三角 · 指数 · 圆弧',
    family: 'SINE',
    familyLabel: '正弦',
    direction: 'IN',
    bezier: [0.12, 0, 0.39, 0],
    fn: (x) => 1 - Math.cos((x * Math.PI) / 2),
  },
  {
    id: 'sineOut',
    name: 'SineOut',
    group: '三角 · 指数 · 圆弧',
    family: 'SINE',
    familyLabel: '正弦',
    direction: 'OUT',
    bezier: [0.61, 1, 0.88, 1],
    fn: (x) => Math.sin((x * Math.PI) / 2),
  },
  {
    id: 'sineInOut',
    name: 'SineInOut',
    group: '三角 · 指数 · 圆弧',
    family: 'SINE',
    familyLabel: '正弦',
    direction: 'IN-OUT',
    bezier: [0.37, 0, 0.63, 1],
    fn: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
  },
  {
    id: 'expoIn',
    name: 'ExpoIn',
    group: '三角 · 指数 · 圆弧',
    family: 'EXPO',
    familyLabel: '指数',
    direction: 'IN',
    bezier: [0.7, 0, 0.84, 0],
    fn: (x) => (x === 0 ? 0 : Math.pow(2, 10 * x - 10)),
  },
  {
    id: 'expoOut',
    name: 'ExpoOut',
    group: '三角 · 指数 · 圆弧',
    family: 'EXPO',
    familyLabel: '指数',
    direction: 'OUT',
    bezier: [0.16, 1, 0.3, 1],
    fn: (x) => (x === 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  },
  {
    id: 'expoInOut',
    name: 'ExpoInOut',
    group: '三角 · 指数 · 圆弧',
    family: 'EXPO',
    familyLabel: '指数',
    direction: 'IN-OUT',
    bezier: [0.87, 0, 0.13, 1],
    fn: (x) =>
      x === 0
        ? 0
        : x === 1
        ? 1
        : x < 0.5
        ? Math.pow(2, 20 * x - 10) / 2
        : (2 - Math.pow(2, -20 * x + 10)) / 2,
  },
  {
    id: 'circIn',
    name: 'CircIn',
    group: '三角 · 指数 · 圆弧',
    family: 'CIRC',
    familyLabel: '圆弧',
    direction: 'IN',
    bezier: [0.55, 0, 1, 0.45],
    fn: (x) => 1 - Math.sqrt(1 - Math.pow(x, 2)),
  },
  {
    id: 'circOut',
    name: 'CircOut',
    group: '三角 · 指数 · 圆弧',
    family: 'CIRC',
    familyLabel: '圆弧',
    direction: 'OUT',
    bezier: [0, 0.55, 0.45, 1],
    fn: (x) => Math.sqrt(1 - Math.pow(x - 1, 2)),
  },
  {
    id: 'circInOut',
    name: 'CircInOut',
    group: '三角 · 指数 · 圆弧',
    family: 'CIRC',
    familyLabel: '圆弧',
    direction: 'IN-OUT',
    bezier: [0.85, 0, 0.15, 1],
    fn: (x) =>
      x < 0.5
        ? (1 - Math.sqrt(1 - Math.pow(2 * x, 2))) / 2
        : (Math.sqrt(1 - Math.pow(-2 * x + 2, 2)) + 1) / 2,
  },

  // 物理 · 回弹 / 弹性 / 弹跳
  {
    id: 'backIn',
    name: 'BackIn',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'BACK',
    familyLabel: '回弹',
    direction: 'IN',
    customSubtitle: '回弹（有超调）· 缓入',
    bezier: [0.36, 0, 0.66, -0.56],
    fn: (x) => c3 * x * x * x - c1 * x * x,
  },
  {
    id: 'backOut',
    name: 'BackOut',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'BACK',
    familyLabel: '回弹',
    direction: 'OUT',
    customSubtitle: '回弹（有超调）· 缓出',
    bezier: [0.34, 1.56, 0.64, 1],
    fn: (x) => 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2),
  },
  {
    id: 'backInOut',
    name: 'BackInOut',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'BACK',
    familyLabel: '回弹',
    direction: 'IN-OUT',
    customSubtitle: '回弹（有超调）· 缓入缓出',
    bezier: [0.68, -0.6, 0.32, 1.6],
    fn: (x) =>
      x < 0.5
        ? (Math.pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2
        : (Math.pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2,
  },
  {
    id: 'elasticIn',
    name: 'ElasticIn',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'ELASTIC',
    familyLabel: '弹性振荡',
    direction: 'IN',
    customSubtitle: '弹性振荡（有超调）· 缓入',
    bezier: null,
    fn: (x) =>
      x === 0
        ? 0
        : x === 1
        ? 1
        : -Math.pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * c4),
  },
  {
    id: 'elasticOut',
    name: 'ElasticOut',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'ELASTIC',
    familyLabel: '弹性振荡',
    direction: 'OUT',
    customSubtitle: '弹性振荡（有超调）· 缓出',
    bezier: null,
    fn: (x) =>
      x === 0
        ? 0
        : x === 1
        ? 1
        : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1,
  },
  {
    id: 'elasticInOut',
    name: 'ElasticInOut',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'ELASTIC',
    familyLabel: '弹性振荡',
    direction: 'IN-OUT',
    customSubtitle: '弹性振荡（有超调）· 缓入缓出',
    bezier: null,
    fn: (x) =>
      x === 0
        ? 0
        : x === 1
        ? 1
        : x < 0.5
        ? -(Math.pow(2, 20 * x - 10) * Math.sin((20 * x - 11.125) * c5)) / 2
        : (Math.pow(2, -20 * x + 10) * Math.sin((20 * x - 11.125) * c5)) / 2 + 1,
  },
  {
    id: 'bounceIn',
    name: 'BounceIn',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'BOUNCE',
    familyLabel: '弹跳',
    direction: 'IN',
    bezier: null,
    fn: (x) => 1 - bounceOut(1 - x),
  },
  {
    id: 'bounceOut',
    name: 'BounceOut',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'BOUNCE',
    familyLabel: '弹跳',
    direction: 'OUT',
    bezier: null,
    fn: (x) => bounceOut(x),
  },
  {
    id: 'bounceInOut',
    name: 'BounceInOut',
    group: '物理 · 回弹 · 弹性 · 弹跳',
    family: 'BOUNCE',
    familyLabel: '弹跳',
    direction: 'IN-OUT',
    bezier: null,
    fn: (x) => (x < 0.5 ? (1 - bounceOut(1 - 2 * x)) / 2 : (1 + bounceOut(2 * x - 1)) / 2),
  },
];

export const EASINGS: EasingDefinition[] = RAW_EASINGS.map((spec, idx) => {
  const num = idx + 1;
  const indexLabel = String(num).padStart(2, '0');
  const directionLabel =
    spec.direction === 'IN'
      ? '缓入'
      : spec.direction === 'OUT'
      ? '缓出'
      : spec.direction === 'IN-OUT'
      ? '缓入缓出'
      : '匀速';

  const subtitle = spec.customSubtitle ?? `${spec.familyLabel} · ${directionLabel}`;
  const selectLabel =
    spec.direction === 'NONE'
      ? `${indexLabel}. ${spec.name} — ${spec.familyLabel}`
      : `${indexLabel}. ${spec.name} — ${spec.familyLabel} · ${directionLabel}`;

  const badge =
    spec.direction === 'NONE' ? spec.family : `${spec.family} / ${spec.direction}`;

  return {
    index: num,
    indexLabel,
    id: spec.id,
    name: spec.name,
    group: spec.group,
    family: spec.family,
    familyLabel: spec.familyLabel,
    direction: spec.direction,
    directionLabel,
    subtitle,
    selectLabel,
    badge,
    supportsPower: spec.supportsPower,
    bezier: spec.bezier,
    cssText: spec.bezier ? `cubic-bezier(${spec.bezier.join(', ')})` : null,
    fn: spec.fn,
  };
});

export const EASING_GROUPS: Array<{ group: string; items: EasingDefinition[] }> = (() => {
  const map = new Map<string, EasingDefinition[]>();
  for (const item of EASINGS) {
    const list = map.get(item.group) ?? [];
    list.push(item);
    map.set(item.group, list);
  }
  return Array.from(map.entries()).map(([group, items]) => ({ group, items }));
})();

export const EASING_MAP: Record<string, EasingDefinition> = Object.fromEntries(
  EASINGS.map((e) => [e.id, e])
);

export const DEFAULT_EASING_ID = 'backOut';

let anchorIdCounter = 1;
export function nextAnchorId(): string {
  anchorIdCounter += 1;
  return `anchor_${anchorIdCounter}`;
}

/**
 * Create initial piecewise Bezier anchors from an easing preset.
 * - If preset has a single CSS cubic-bezier, uses exact 2-anchor representation.
 * - Otherwise (e.g. Elastic/Bounce or custom power), fits a clean 5-anchor Catmull-Rom -> Bezier spline.
 */
export function createAnchorsFromEasing(
  easing: EasingDefinition,
  power = 2
): BezierAnchor[] {
  if (easing.bezier && !easing.supportsPower) {
    const [x1, y1, x2, y2] = easing.bezier;
    return [
      {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: x1, dy: y1 },
        handleMode: 'aligned',
      },
      {
        id: 'anchor_end',
        x: 1,
        y: 1,
        inHandle: { dx: x2 - 1, dy: y2 - 1 },
        outHandle: { dx: 0, dy: 0 },
        handleMode: 'aligned',
      },
    ];
  }

  // Fit smooth piecewise cubic Bezier anchors via numerical tangents
  const sampleXs =
    easing.family === 'BOUNCE'
      ? [0, 0.3636, 0.7273, 0.9091, 1]
      : easing.family === 'ELASTIC'
      ? [0, 0.2, 0.4, 0.65, 1]
      : [0, 0.5, 1];

  const eps = 1e-4;
  const pts = sampleXs.map((x) => {
    const y = easing.fn(x, power);
    const xL = Math.max(0, x - eps);
    const xR = Math.min(1, x + eps);
    const slope = (easing.fn(xR, power) - easing.fn(xL, power)) / Math.max(eps, xR - xL);
    return { x, y, slope };
  });

  return pts.map((pt, i) => {
    const prev = i > 0 ? pts[i - 1] : null;
    const next = i < pts.length - 1 ? pts[i + 1] : null;
    const inDx = prev ? -(pt.x - prev.x) / 3 : 0;
    const outDx = next ? (next.x - pt.x) / 3 : 0;
    return {
      id: i === 0 ? 'anchor_start' : i === pts.length - 1 ? 'anchor_end' : nextAnchorId(),
      x: pt.x,
      y: pt.y,
      inHandle: { dx: inDx, dy: inDx * pt.slope },
      outHandle: { dx: outDx, dy: outDx * pt.slope },
      handleMode: 'aligned',
    };
  });
}

function cubic1D(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const m = 1 - u;
  return m * m * m * p0 + 3 * m * m * u * p1 + 3 * m * u * u * p2 + u * u * u * p3;
}

function cubic1DDeriv(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const m = 1 - u;
  return 3 * m * m * (p1 - p0) + 6 * m * u * (p2 - p1) + 3 * u * u * (p3 - p2);
}

/**
 * Evaluate a single cubic Bezier segment P0..P3 at target x, guaranteeing monotonic x in [p0x, p3x].
 */
function solveSegmentYForX(
  xTarget: number,
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number
): number {
  if (xTarget <= p0x) return p0y;
  if (xTarget >= p3x) return p3y;

  const span = p3x - p0x;
  if (span <= 1e-9) return p0y;

  const c1x = Math.max(p0x, Math.min(p3x, p1x));
  const c2x = Math.max(p0x, Math.min(p3x, p2x));

  let u = (xTarget - p0x) / span;
  for (let i = 0; i < 8; i++) {
    const err = cubic1D(p0x, c1x, c2x, p3x, u) - xTarget;
    if (Math.abs(err) < 1e-7) break;
    const d = cubic1DDeriv(p0x, c1x, c2x, p3x, u);
    if (Math.abs(d) < 1e-6) break;
    u -= err / d;
  }

  if (u < 0 || u > 1 || Math.abs(cubic1D(p0x, c1x, c2x, p3x, u) - xTarget) > 1e-6) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) * 0.5;
      const val = cubic1D(p0x, c1x, c2x, p3x, mid);
      if (Math.abs(val - xTarget) < 1e-7) {
        u = mid;
        break;
      }
      if (val < xTarget) lo = mid;
      else hi = mid;
      u = mid;
    }
  }

  return cubic1D(p0y, p1y, p2y, p3y, u);
}

/**
 * Evaluate a piecewise cubic Bezier curve defined by sorted anchors at t in [0, 1].
 */
export function evaluatePiecewiseBezier(anchors: BezierAnchor[], t: number): number {
  if (anchors.length < 2) return t;
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= anchors[0].x) return anchors[0].y;
  const last = anchors[anchors.length - 1];
  if (clamped >= last.x) return last.y;

  let segIdx = 0;
  for (let i = 0; i < anchors.length - 1; i++) {
    if (clamped >= anchors[i].x && clamped <= anchors[i + 1].x) {
      segIdx = i;
      break;
    }
  }

  const a = anchors[segIdx];
  const b = anchors[segIdx + 1];
  return solveSegmentYForX(
    clamped,
    a.x,
    a.y,
    a.x + a.outHandle.dx,
    a.y + a.outHandle.dy,
    b.x + b.inHandle.dx,
    b.y + b.inHandle.dy,
    b.x,
    b.y
  );
}

/**
 * Insert a new Bezier anchor on the piecewise curve at the segment + parameter u
 * using exact De Casteljau subdivision so the curve geometry stays completely unchanged.
 */
export function splitPiecewiseBezierAt(
  anchors: BezierAnchor[],
  segIdx: number,
  uRaw: number
): { anchors: BezierAnchor[]; insertedId: string } {
  const u = Math.max(0.05, Math.min(0.95, uRaw));
  const a = anchors[segIdx];
  const b = anchors[segIdx + 1];

  const p0x = a.x;
  const p0y = a.y;
  const p1x = Math.max(a.x, Math.min(b.x, a.x + a.outHandle.dx));
  const p1y = a.y + a.outHandle.dy;
  const p2x = Math.max(a.x, Math.min(b.x, b.x + b.inHandle.dx));
  const p2y = b.y + b.inHandle.dy;
  const p3x = b.x;
  const p3y = b.y;

  // Level 1
  const q0x = p0x + (p1x - p0x) * u;
  const q0y = p0y + (p1y - p0y) * u;
  const q1x = p1x + (p2x - p1x) * u;
  const q1y = p1y + (p2y - p1y) * u;
  const q2x = p2x + (p3x - p2x) * u;
  const q2y = p2y + (p3y - p2y) * u;

  // Level 2
  const r0x = q0x + (q1x - q0x) * u;
  const r0y = q0y + (q1y - q0y) * u;
  const r1x = q1x + (q2x - q1x) * u;
  const r1y = q1y + (q2y - q1y) * u;

  // Split point
  const sx = r0x + (r1x - r0x) * u;
  const sy = r0y + (r1y - r0y) * u;

  const insertedId = nextAnchorId();
  const updatedA: BezierAnchor = {
    ...a,
    outHandle: { dx: q0x - a.x, dy: q0y - a.y },
  };
  const newNode: BezierAnchor = {
    id: insertedId,
    x: sx,
    y: sy,
    inHandle: { dx: r0x - sx, dy: r0y - sy },
    outHandle: { dx: r1x - sx, dy: r1y - sy },
    handleMode: 'aligned',
  };
  const updatedB: BezierAnchor = {
    ...b,
    inHandle: { dx: q2x - b.x, dy: q2y - b.y },
  };

  const next = [
    ...anchors.slice(0, segIdx),
    updatedA,
    newNode,
    updatedB,
    ...anchors.slice(segIdx + 2),
  ];

  return { anchors: next, insertedId };
}

/**
 * Find the closest segment and parameter u for a given normalized curve point (targetX, targetY).
 */
export function findClosestPointOnPiecewiseBezier(
  anchors: BezierAnchor[],
  targetX: number,
  targetY: number
): { segIdx: number; u: number; x: number; y: number; dist: number } {
  let best = { segIdx: 0, u: 0.5, x: 0.5, y: 0.5, dist: Infinity };
  const samplesPerSeg = 48;

  for (let s = 0; s < anchors.length - 1; s++) {
    const a = anchors[s];
    const b = anchors[s + 1];
    const p1x = Math.max(a.x, Math.min(b.x, a.x + a.outHandle.dx));
    const p1y = a.y + a.outHandle.dy;
    const p2x = Math.max(a.x, Math.min(b.x, b.x + b.inHandle.dx));
    const p2y = b.y + b.inHandle.dy;

    for (let i = 1; i < samplesPerSeg; i++) {
      const u = i / samplesPerSeg;
      const x = cubic1D(a.x, p1x, p2x, b.x, u);
      const y = cubic1D(a.y, p1y, p2y, b.y, u);
      const d = Math.hypot(x - targetX, y - targetY);
      if (d < best.dist) {
        best = { segIdx: s, u, x, y, dist: d };
      }
    }
  }
  return best;
}

/**
 * Format CSS cubic-bezier string if the piecewise Bezier currently has exactly 2 standard anchors (0,0)->(1,1).
 */
export function formatPiecewiseBezierCss(anchors: BezierAnchor[]): string | null {
  if (anchors.length !== 2) return null;
  const [a, b] = anchors;
  if (Math.abs(a.x) > 1e-4 || Math.abs(a.y) > 1e-4) return null;
  if (Math.abs(b.x - 1) > 1e-4 || Math.abs(b.y - 1) > 1e-4) return null;
  const x1 = Number(Math.max(0, Math.min(1, a.outHandle.dx)).toFixed(2));
  const y1 = Number(a.outHandle.dy.toFixed(2));
  const x2 = Number(Math.max(0, Math.min(1, 1 + b.inHandle.dx)).toFixed(2));
  const y2 = Number((1 + b.inHandle.dy).toFixed(2));
  return `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`;
}

/**
 * Unified evaluator: uses piecewise Bezier when Bezier mode is active, else exact mathematical function.
 */
export function evaluateEasing(
  easing: EasingDefinition,
  t: number,
  useBezierMode: boolean,
  bezierAnchors?: BezierAnchor[],
  power = 2
): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (useBezierMode && bezierAnchors && bezierAnchors.length >= 2) {
    return evaluatePiecewiseBezier(bezierAnchors, clamped);
  }
  return easing.fn(clamped, power);
}
