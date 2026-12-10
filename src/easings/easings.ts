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
    bezier: [0.25, 0.25, 0.75, 0.75],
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
    bezier: [0.33, 0, 0.67, 1],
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
    bezier: [0.58, 0, 0.42, 1],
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
    bezier: [0.33, 0, 0.67, 0.33],
    fn: (x, p = 2) => Math.pow(x, Math.max(0.01, p)),
  },
  {
    id: 'powerOut',
    name: 'PowerOut',
    group: '幂函数 · 可调幂次',
    family: 'POWER',
    familyLabel: '幂函数',
    direction: 'OUT',
    supportsPower: true,
    bezier: [0.33, 0.67, 0.67, 1],
    fn: (x, p = 2) => 1 - Math.pow(1 - x, Math.max(0.01, p)),
  },
  {
    id: 'powerInOut',
    name: 'PowerInOut',
    group: '幂函数 · 可调幂次',
    family: 'POWER',
    familyLabel: '幂函数',
    direction: 'IN-OUT',
    supportsPower: true,
    bezier: [0.45, 0, 0.55, 1],
    fn: (x, p = 2) => {
      const k = Math.max(0.01, p);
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
    bezier: [0.33, 0, 0.67, 0.33],
    fn: (x) => x * x,
  },
  {
    id: 'quadOut',
    name: 'QuadOut',
    group: '多项式 · 二次至五次',
    family: 'QUAD',
    familyLabel: '二次方',
    direction: 'OUT',
    bezier: [0.33, 0.67, 0.67, 1],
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
    bezier: [0.33, 0, 0.67, 0],
    fn: (x) => x * x * x,
  },
  {
    id: 'cubicOut',
    name: 'CubicOut',
    group: '多项式 · 二次至五次',
    family: 'CUBIC',
    familyLabel: '三次方',
    direction: 'OUT',
    bezier: [0.33, 1, 0.67, 1],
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
    bezier: [0.33, 0, 0.67, 0.48],
    fn: (x) => 1 - Math.cos((x * Math.PI) / 2),
  },
  {
    id: 'sineOut',
    name: 'SineOut',
    group: '三角 · 指数 · 圆弧',
    family: 'SINE',
    familyLabel: '正弦',
    direction: 'OUT',
    bezier: [0.33, 0.52, 0.67, 1],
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
 * Mirror an anchor chain (x -> 1 - x, y -> 1 - y) to turn an In curve into an exact Out mirror.
 */
function mirrorAnchorsInOutFlip(anchors: BezierAnchor[]): BezierAnchor[] {
  const rev = anchors.slice().reverse();
  return rev.map((a, idx) => ({
    id:
      idx === 0
        ? 'anchor_start'
        : idx === rev.length - 1
        ? 'anchor_end'
        : nextAnchorId(),
    x: 1 - a.x,
    y: 1 - a.y,
    inHandle: { dx: -a.outHandle.dx, dy: -a.outHandle.dy },
    outHandle: { dx: -a.inHandle.dx, dy: -a.inHandle.dy },
    handleMode: a.handleMode,
  }));
}

/**
 * Given a half-curve chain from (0,0) to (0.5,0.5), produce a strictly centrally symmetric
 * InOut Bezier chain around (0.5, 0.5) on [0, 1].
 */
function buildCentrallySymmetricInOut(halfAnchors: BezierAnchor[]): BezierAnchor[] {
  const m = halfAnchors.length - 1;
  const result: BezierAnchor[] = [];

  for (let i = 0; i < m; i++) {
    const a = halfAnchors[i];
    result.push({
      id: i === 0 ? 'anchor_start' : nextAnchorId(),
      x: a.x,
      y: a.y,
      inHandle: { ...a.inHandle },
      outHandle: { ...a.outHandle },
      handleMode: a.handleMode,
    });
  }

  // Exact central midpoint (0.5, 0.5) with symmetric aligned handles
  const mid = halfAnchors[m];
  result.push({
    id: nextAnchorId(),
    x: 0.5,
    y: 0.5,
    inHandle: { dx: mid.inHandle.dx, dy: mid.inHandle.dy },
    outHandle: { dx: -mid.inHandle.dx, dy: -mid.inHandle.dy },
    handleMode: 'aligned',
  });

  for (let i = m - 1; i >= 0; i--) {
    const a = halfAnchors[i];
    result.push({
      id: i === 0 ? 'anchor_end' : nextAnchorId(),
      x: 1 - a.x,
      y: 1 - a.y,
      inHandle: { dx: -a.outHandle.dx, dy: -a.outHandle.dy },
      outHandle: { dx: -a.inHandle.dx, dy: -a.inHandle.dy },
      handleMode: a.handleMode,
    });
  }

  return result;
}

/**
 * Fit a single cubic Bezier segment strictly inside its monotonic bounding box [x0, x1] x [y0, y1]
 * using fast deterministic coordinate descent (guaranteed zero overshoot).
 */
function fitBoundedSegmentHandles(
  fn: (x: number) => number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { outHandle: BezierHandle; inHandle: BezierHandle } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (dx <= 1e-9 || Math.abs(dy) <= 1e-9) {
    return {
      outHandle: { dx: dx / 3, dy: dy / 3 },
      inHandle: { dx: -dx / 3, dy: -dy / 3 },
    };
  }

  const N = 24;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < N; i++) {
    const r = i / N;
    const x = x0 + dx * r;
    xs.push(r);
    ys.push((fn(x) - y0) / dy);
  }

  const evalLoss = (a1: number, b1: number, a2: number, b2: number): number => {
    let err = 0;
    for (let i = 0; i < xs.length; i++) {
      const pred = solveSegmentYForX(xs[i], 0, 0, a1, b1, a2, b2, 1, 1);
      const d = pred - ys[i];
      err += d * d;
    }
    return err;
  };

  let bestA1 = 0.33;
  let bestB1 = 0.0;
  let bestA2 = 0.67;
  let bestB2 = 1.0;

  // Smart initial seed comparing concave vs convex shape
  const midY = (fn((x0 + x1) * 0.5) - y0) / dy;
  if (midY > 0.55) {
    bestA1 = 0.0;
    bestB1 = Math.min(1, midY);
    bestA2 = Math.max(0, 1 - midY);
    bestB2 = 1.0;
  } else if (midY < 0.45) {
    bestA1 = Math.min(1, 1 - midY);
    bestB1 = 0.0;
    bestA2 = Math.min(1, 0.5 + (0.5 - midY));
    bestB2 = Math.max(0, midY * 0.5);
  } else {
    bestA1 = 0.33;
    bestB1 = 0.33;
    bestA2 = 0.67;
    bestB2 = 0.67;
  }

  let bestLoss = evalLoss(bestA1, bestB1, bestA2, bestB2);
  const steps = [0.2, 0.1, 0.05, 0.02, 0.008];

  for (const step of steps) {
    let improved = true;
    let iter = 0;
    while (improved && iter < 8) {
      improved = false;
      iter++;
      const params = [bestA1, bestB1, bestA2, bestB2];
      for (let k = 0; k < 4; k++) {
        for (const dir of [-1, 1]) {
          const cand = Math.max(0, Math.min(1, params[k] + dir * step));
          if (Math.abs(cand - params[k]) < 1e-6) continue;
          const next = params.slice();
          next[k] = cand;
          const loss = evalLoss(next[0], next[1], next[2], next[3]);
          if (loss < bestLoss - 1e-9) {
            bestLoss = loss;
            params[k] = cand;
            [bestA1, bestB1, bestA2, bestB2] = params;
            improved = true;
          }
        }
      }
    }
  }

  return {
    outHandle: { dx: bestA1 * dx, dy: bestB1 * dy },
    inHandle: { dx: (bestA2 - 1) * dx, dy: (bestB2 - 1) * dy },
  };
}

/**
 * Build accurate, bounded, overshoot-free Bezier anchors for PowerIn(p) on [0, 1].
 */
function buildPowerInAnchors(power: number): BezierAnchor[] {
  const k = Math.max(0.01, power);
  const fn = (x: number) => Math.pow(Math.max(0, Math.min(1, x)), k);

  if (Math.abs(k - 1) < 1e-4) {
    return [
      { id: 'anchor_start', x: 0, y: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0.3333, dy: 0.3333 }, handleMode: 'aligned' },
      { id: 'anchor_end', x: 1, y: 1, inHandle: { dx: -0.3333, dy: -0.3333 }, outHandle: { dx: 0, dy: 0 }, handleMode: 'aligned' },
    ];
  }

  // For extreme powers (very small like 0.01 or very steep like >6), use 3 bounded anchors
  // so the sharp knee is captured accurately without ever leaving [0, 1] x [0, 1].
  if (k < 0.25 || k > 6) {
    const midX = k < 0.08 ? 0.04 : k < 0.25 ? 0.1 : k > 12 ? 0.92 : 0.85;
    const midY = fn(midX);
    const seg1 = fitBoundedSegmentHandles(fn, 0, 0, midX, midY);
    const seg2 = fitBoundedSegmentHandles(fn, midX, midY, 1, 1);
    return [
      {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: seg1.outHandle,
        handleMode: 'aligned',
      },
      {
        id: nextAnchorId(),
        x: midX,
        y: midY,
        inHandle: seg1.inHandle,
        outHandle: seg2.outHandle,
        handleMode: 'broken',
      },
      {
        id: 'anchor_end',
        x: 1,
        y: 1,
        inHandle: seg2.inHandle,
        outHandle: { dx: 0, dy: 0 },
        handleMode: 'aligned',
      },
    ];
  }

  // Smooth range [0.25, 6]: single bounded 2-anchor cubic Bezier
  const seg = fitBoundedSegmentHandles(fn, 0, 0, 1, 1);
  return [
    {
      id: 'anchor_start',
      x: 0,
      y: 0,
      inHandle: { dx: 0, dy: 0 },
      outHandle: seg.outHandle,
      handleMode: 'aligned',
    },
    {
      id: 'anchor_end',
      x: 1,
      y: 1,
      inHandle: seg.inHandle,
      outHandle: { dx: 0, dy: 0 },
      handleMode: 'aligned',
    },
  ];
}

/**
 * Exact parabolic Bezier representation of BounceOut (5 anchors with broken bounce cusps).
 */
function buildBounceOutAnchors(): BezierAnchor[] {
  const n1 = 7.5625;
  const d1 = 2.75;
  const knots = [0, 1 / d1, 2 / d1, 2.5 / d1, 1];
  // Analytic right/left derivatives on each parabolic arc y = n1*(x - h)^2 + k
  // Arc 0: [0, 1/d1], h = 0 -> y' = 2*n1*x
  // Arc 1: [1/d1, 2/d1], h = 1.5/d1 -> y' = 2*n1*(x - 1.5/d1)
  // Arc 2: [2/d1, 2.5/d1], h = 2.25/d1 -> y' = 2*n1*(x - 2.25/d1)
  // Arc 3: [2.5/d1, 1], h = 2.625/d1 -> y' = 2*n1*(x - 2.625/d1)
  const centers = [0, 1.5 / d1, 2.25 / d1, 2.625 / d1];

  return knots.map((x, i) => {
    const y = i === 0 ? 0 : 1;
    let inHandle: BezierHandle = { dx: 0, dy: 0 };
    let outHandle: BezierHandle = { dx: 0, dy: 0 };

    if (i > 0) {
      const span = x - knots[i - 1];
      const slopeLeft = 2 * n1 * (x - centers[i - 1]);
      inHandle = { dx: -span / 3, dy: (-span / 3) * slopeLeft };
    }
    if (i < knots.length - 1) {
      const span = knots[i + 1] - x;
      const slopeRight = 2 * n1 * (x - centers[i]);
      outHandle = { dx: span / 3, dy: (span / 3) * slopeRight };
    }

    return {
      id:
        i === 0
          ? 'anchor_start'
          : i === knots.length - 1
          ? 'anchor_end'
          : nextAnchorId(),
      x,
      y,
      inHandle,
      outHandle,
      handleMode: i > 0 && i < knots.length - 1 ? 'broken' : 'aligned',
    };
  });
}

/**
 * Clean 6-anchor extrema-based Bezier approximation for ElasticOut (horizontal tangents at peaks/troughs).
 */
function buildElasticOutAnchors(fn: (x: number) => number): BezierAnchor[] {
  // Exact extrema of 2^(-10x) * sin((10x - 0.75) * 2pi/3) + 1
  const theta0 = Math.atan((2 * Math.PI) / (3 * Math.LN2));
  const extremaXs: number[] = [];
  for (let k = 0; k < 4; k++) {
    const x = ((theta0 + k * Math.PI) / c4 + 0.75) / 10;
    if (x > 0.02 && x < 0.85) extremaXs.push(x);
  }
  const knots = [0, ...extremaXs, 1];
  const pts = knots.map((x) => ({ x, y: fn(x) }));

  return pts.map((pt, i) => {
    const prev = i > 0 ? pts[i - 1] : null;
    const next = i < pts.length - 1 ? pts[i + 1] : null;

    if (i === 0 && next) {
      // Smooth rise from (0,0) to first peak with zero overshoot beyond peak
      const dx = next.x;
      return {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: dx * 0.28, dy: next.y * 0.58 },
        handleMode: 'aligned',
      };
    }

    if (i === pts.length - 1 && prev) {
      const span = 1 - prev.x;
      return {
        id: 'anchor_end',
        x: 1,
        y: 1,
        inHandle: { dx: -span * 0.45, dy: 0 },
        outHandle: { dx: 0, dy: 0 },
        handleMode: 'aligned',
      };
    }

    // Interior extremum: horizontal tangent (dy = 0)
    const inDx = prev ? -(pt.x - prev.x) * 0.36 : 0;
    const outDx = next ? (next.x - pt.x) * 0.36 : 0;
    return {
      id: nextAnchorId(),
      x: pt.x,
      y: pt.y,
      inHandle: { dx: inDx, dy: 0 },
      outHandle: { dx: outDx, dy: 0 },
      handleMode: 'aligned',
    };
  });
}

/**
 * Clean 7-anchor strictly centrally symmetric Bezier approximation for ElasticInOut.
 */
function buildElasticInOutAnchors(fn: (x: number) => number): BezierAnchor[] {
  // Exact extrema on (0, 0.5): tan((20x - 11.125)*c5) = 20*c5 / (20*ln2) = c5 / ln2
  const theta0 = Math.atan(c5 / Math.LN2);
  const halfExtrema: number[] = [];
  for (let k = -4; k <= 4; k++) {
    const x = ((theta0 + k * Math.PI) / c5 + 11.125) / 20;
    if (x > 0.16 && x < 0.46) {
      halfExtrema.push(x);
    }
  }
  halfExtrema.sort((a, b) => a - b);
  // Keep the 2 most prominent extrema before x = 0.5 for a clean 7-node symmetric curve
  const selected = halfExtrema.slice(-2);
  const halfXs = [0, ...selected, 0.5];
  const halfPts = halfXs.map((x) => ({ x, y: fn(x) }));

  const halfAnchors: BezierAnchor[] = halfPts.map((pt, i) => {
    const prev = i > 0 ? halfPts[i - 1] : null;
    const next = i < halfPts.length - 1 ? halfPts[i + 1] : null;

    if (i === 0 && next) {
      return {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: next.x * 0.45, dy: 0 },
        handleMode: 'aligned',
      };
    }

    if (i === halfPts.length - 1 && prev) {
      // Midpoint (0.5, 0.5): smooth steep inflection coming up from the main trough
      const span = 0.5 - prev.x;
      return {
        id: nextAnchorId(),
        x: 0.5,
        y: 0.5,
        inHandle: { dx: -span * 0.36, dy: -(0.5 - prev.y) * 0.56 },
        outHandle: { dx: span * 0.36, dy: (0.5 - prev.y) * 0.56 },
        handleMode: 'aligned',
      };
    }

    // Extremum: horizontal tangent
    const inDx = prev ? -(pt.x - prev.x) * 0.36 : 0;
    const outDx = next ? (next.x - pt.x) * 0.36 : 0;
    return {
      id: nextAnchorId(),
      x: pt.x,
      y: pt.y,
      inHandle: { dx: inDx, dy: 0 },
      outHandle: { dx: outDx, dy: 0 },
      handleMode: 'aligned',
    };
  });

  return buildCentrallySymmetricInOut(halfAnchors);
}

/**
 * Create initial piecewise Bezier anchors from an easing preset.
 * Guarantees:
 * - All InOut curves produce strictly centrally symmetric nodes around (0.5, 0.5)
 * - Power curves (including p = 0.01) stay strictly inside [0, 1] x [0, 1] with zero spike
 * - Bounce curves use exact parabolic segments with broken cusps
 * - Elastic curves anchor at exact oscillation extrema
 */
export function createAnchorsFromEasing(
  easing: EasingDefinition,
  power = 2
): BezierAnchor[] {
  // Exact 3-anchor quarter-circle centrally symmetric Bezier for CircInOut
  if (easing.id === 'circInOut') {
    const k = 0.276142; // 0.5 * 4*(sqrt(2)-1)/3
    return [
      {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: k, dy: 0 },
        handleMode: 'aligned',
      },
      {
        id: nextAnchorId(),
        x: 0.5,
        y: 0.5,
        inHandle: { dx: 0, dy: -k },
        outHandle: { dx: 0, dy: k },
        handleMode: 'aligned',
      },
      {
        id: 'anchor_end',
        x: 1,
        y: 1,
        inHandle: { dx: -k, dy: 0 },
        outHandle: { dx: 0, dy: 0 },
        handleMode: 'aligned',
      },
    ];
  }

  // Dynamic Power family
  if (easing.id === 'powerIn') {
    return buildPowerInAnchors(power);
  }
  if (easing.id === 'powerOut') {
    return mirrorAnchorsInOutFlip(buildPowerInAnchors(power));
  }
  if (easing.id === 'powerInOut') {
    const unit = buildPowerInAnchors(power);
    const half: BezierAnchor[] = unit.map((a) => ({
      ...a,
      x: a.x * 0.5,
      y: a.y * 0.5,
      inHandle: { dx: a.inHandle.dx * 0.5, dy: a.inHandle.dy * 0.5 },
      outHandle: { dx: a.outHandle.dx * 0.5, dy: a.outHandle.dy * 0.5 },
    }));
    return buildCentrallySymmetricInOut(half);
  }

  // Bounce family (exact parabolic arcs with broken cusps)
  if (easing.id === 'bounceOut') {
    return buildBounceOutAnchors();
  }
  if (easing.id === 'bounceIn') {
    return mirrorAnchorsInOutFlip(buildBounceOutAnchors());
  }
  if (easing.id === 'bounceInOut') {
    // Take BounceIn scaled to [0, 0.5] dropping only the 0.008 micro-bounce for clean 7-node symmetry
    const bounceInFull = mirrorAnchorsInOutFlip(buildBounceOutAnchors());
    // bounceInFull has 5 anchors: [0, 0.0909, 0.2727, 0.6364, 1].
    // Keep [0, 0.2727, 0.6364, 1] scaled by 0.5 -> [0, 0.1364, 0.3182, 0.5], mirrored to 7 symmetric nodes!
    const a0 = bounceInFull[0];
    const a2 = bounceInFull[2];
    const a3 = bounceInFull[3];
    const a4 = bounceInFull[4];
    const half: BezierAnchor[] = [
      {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: (a2.x * 0.5) * 0.45, dy: 0 },
        handleMode: 'aligned',
      },
      {
        id: nextAnchorId(),
        x: a2.x * 0.5,
        y: a2.y * 0.5,
        inHandle: { dx: -(a2.x * 0.5) * 0.4, dy: 0 },
        outHandle: { dx: a2.outHandle.dx * 0.5, dy: a2.outHandle.dy * 0.5 },
        handleMode: 'broken',
      },
      {
        id: nextAnchorId(),
        x: a3.x * 0.5,
        y: a3.y * 0.5,
        inHandle: { dx: a3.inHandle.dx * 0.5, dy: a3.inHandle.dy * 0.5 },
        outHandle: { dx: a3.outHandle.dx * 0.5, dy: a3.outHandle.dy * 0.5 },
        handleMode: 'broken',
      },
      {
        id: nextAnchorId(),
        x: a4.x * 0.5,
        y: a4.y * 0.5,
        inHandle: { dx: a4.inHandle.dx * 0.5, dy: a4.inHandle.dy * 0.5 },
        outHandle: { dx: -a4.inHandle.dx * 0.5, dy: -a4.inHandle.dy * 0.5 },
        handleMode: 'aligned',
      },
    ];
    void a0;
    return buildCentrallySymmetricInOut(half);
  }

  // Elastic family
  if (easing.id === 'elasticOut') {
    return buildElasticOutAnchors(easing.fn);
  }
  if (easing.id === 'elasticIn') {
    const outDef = EASING_MAP['elasticOut'];
    return mirrorAnchorsInOutFlip(buildElasticOutAnchors(outDef.fn));
  }
  if (easing.id === 'elasticInOut') {
    return buildElasticInOutAnchors(easing.fn);
  }

  // Standard 2-anchor CSS cubic-bezier presets (all InOut presets have x1+x2=1, y1+y2=1)
  if (easing.bezier) {
    const [x1, y1, x2, y2] = easing.bezier;
    const outDx = Math.hypot(x1, y1) < 0.02 ? 0.25 : x1;
    const outDy = Math.hypot(x1, y1) < 0.02 ? 0.25 : y1;
    const inDx = Math.hypot(x2 - 1, y2 - 1) < 0.02 ? -0.25 : x2 - 1;
    const inDy = Math.hypot(x2 - 1, y2 - 1) < 0.02 ? -0.25 : y2 - 1;
    return [
      {
        id: 'anchor_start',
        x: 0,
        y: 0,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: outDx, dy: outDy },
        handleMode: 'aligned',
      },
      {
        id: 'anchor_end',
        x: 1,
        y: 1,
        inHandle: { dx: inDx, dy: inDy },
        outHandle: { dx: 0, dy: 0 },
        handleMode: 'aligned',
      },
    ];
  }

  // Generic bounded fallback
  const seg = fitBoundedSegmentHandles((x) => easing.fn(x, power), 0, 0, 1, 1);
  return [
    {
      id: 'anchor_start',
      x: 0,
      y: 0,
      inHandle: { dx: 0, dy: 0 },
      outHandle: seg.outHandle,
      handleMode: 'aligned',
    },
    {
      id: 'anchor_end',
      x: 1,
      y: 1,
      inHandle: seg.inHandle,
      outHandle: { dx: 0, dy: 0 },
      handleMode: 'aligned',
    },
  ];
}

/**
 * Fit an arbitrary smooth/piecewise curve fn(t) in [0, 1] -> [0, 1] (such as a single R/G/B channel
 * extracted from an RGB gradient transition) into a clean, bounded piecewise cubic Bezier chain.
 *
 * Guarantees:
 * - Every segment's control points stay strictly inside [t0, t1] x [minSegY, maxSegY] (zero spikes / overshoot!)
 * - Detects local extrema & sharp corners automatically, capping total anchors to <= 9 for clean editing
 */
export function fitCurveToBoundedBezierAnchors(
  fn: (t: number) => number,
  maxInteriorKnots = 6
): BezierAnchor[] {
  const N = 200;
  const ts: number[] = [];
  const ys: number[] = [];
  let gMin = Infinity;
  let gMax = -Infinity;

  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = Math.max(0, Math.min(1, fn(t)));
    ts.push(t);
    ys.push(y);
    if (y < gMin) gMin = y;
    if (y > gMax) gMax = y;
  }

  // Constant or nearly constant channel -> clean 2-anchor horizontal line
  if (gMax - gMin < 1e-4) {
    const c = ys[0];
    return [
      {
        id: 'anchor_start',
        x: 0,
        y: c,
        inHandle: { dx: 0, dy: 0 },
        outHandle: { dx: 0.3333, dy: 0 },
        handleMode: 'aligned',
      },
      {
        id: 'anchor_end',
        x: 1,
        y: c,
        inHandle: { dx: -0.3333, dy: 0 },
        outHandle: { dx: 0, dy: 0 },
        handleMode: 'aligned',
      },
    ];
  }

  // Detect candidate interior knots: local extrema + sharp slope corners (e.g. HSL/HSV piecewise kinks)
  const candidates: Array<{ t: number; score: number }> = [];
  const step = 1 / N;
  for (let i = 2; i <= N - 2; i++) {
    const dL = (ys[i] - ys[i - 1]) / step;
    const dR = (ys[i + 1] - ys[i]) / step;
    const isExtremum =
      (dL > 1e-3 && dR < -1e-3) ||
      (dL < -1e-3 && dR > 1e-3) ||
      (Math.abs(dL) > 0.08 && Math.abs(dR) < 1e-3) ||
      (Math.abs(dL) < 1e-3 && Math.abs(dR) > 0.08);
    const cornerStrength = Math.abs(dR - dL);
    if (isExtremum || cornerStrength > 0.45) {
      candidates.push({
        t: ts[i],
        score: (isExtremum ? 10 : 0) + cornerStrength,
      });
    }
  }

  // Non-maximum suppression: keep strongest knots separated by at least 0.06
  candidates.sort((a, b) => b.score - a.score);
  const interior: number[] = [];
  for (const cand of candidates) {
    if (interior.length >= maxInteriorKnots) break;
    if (cand.t < 0.04 || cand.t > 0.96) continue;
    if (interior.every((kt) => Math.abs(kt - cand.t) >= 0.06)) {
      interior.push(cand.t);
    }
  }
  interior.sort((a, b) => a - b);

  const buildFromKnots = (knots: number[]): BezierAnchor[] => {
    const segs: Array<{ outHandle: BezierHandle; inHandle: BezierHandle }> = [];
    for (let s = 0; s < knots.length - 1; s++) {
      const x0 = knots[s];
      const x1 = knots[s + 1];
      const y0 = Math.max(0, Math.min(1, fn(x0)));
      const y1 = Math.max(0, Math.min(1, fn(x1)));
      if (Math.abs(y1 - y0) < 1e-4) {
        // Flat segment (or symmetric bump inside): compute local peak/trough check
        let segMin = Math.min(y0, y1);
        let segMax = Math.max(y0, y1);
        for (let k = 1; k < 12; k++) {
          const v = Math.max(0, Math.min(1, fn(x0 + ((x1 - x0) * k) / 12)));
          if (v < segMin) segMin = v;
          if (v > segMax) segMax = v;
        }
        const dx = x1 - x0;
        const midY = Math.max(0, Math.min(1, fn((x0 + x1) * 0.5)));
        const bulge = (midY - y0) * (4 / 3);
        const clampedY = Math.max(segMin, Math.min(segMax, y0 + bulge));
        segs.push({
          outHandle: { dx: dx / 3, dy: clampedY - y0 },
          inHandle: { dx: -dx / 3, dy: clampedY - y1 },
        });
      } else {
        segs.push(fitBoundedSegmentHandles((x) => Math.max(0, Math.min(1, fn(x))), x0, y0, x1, y1));
      }
    }

    return knots.map((x, idx) => {
      const y = Math.max(0, Math.min(1, fn(x)));
      const inH = idx > 0 ? segs[idx - 1].inHandle : { dx: 0, dy: 0 };
      const outH = idx < knots.length - 1 ? segs[idx].outHandle : { dx: 0, dy: 0 };
      return {
        id:
          idx === 0
            ? 'anchor_start'
            : idx === knots.length - 1
            ? 'anchor_end'
            : nextAnchorId(),
        x,
        y,
        inHandle: inH,
        outHandle: outH,
        handleMode: idx > 0 && idx < knots.length - 1 ? 'broken' : 'aligned',
      };
    });
  };

  // Refine adaptively: if max error > 0.025 and we have knot budget left, insert knot at worst point
  const knots = [0, ...interior, 1];
  let anchors = buildFromKnots(knots);

  while (knots.length - 2 < maxInteriorKnots) {
    let worstErr = 0;
    let worstT = -1;
    for (let i = 1; i < N; i++) {
      const pred = evaluatePiecewiseBezier(anchors, ts[i]);
      const err = Math.abs(pred - ys[i]);
      if (err > worstErr && knots.every((k) => Math.abs(k - ts[i]) >= 0.055)) {
        worstErr = err;
        worstT = ts[i];
      }
    }
    if (worstErr < 0.024 || worstT < 0) break;
    knots.push(worstT);
    knots.sort((a, b) => a - b);
    anchors = buildFromKnots(knots);
  }

  return anchors;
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
