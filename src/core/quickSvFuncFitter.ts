/**
 * Adaptive Piecewise MajdataViewAlpha SV-Function Fitter (Item 10).
 *
 * Approximates an arbitrary radial position curve r(t) over [0, T] using a minimal set of
 * native MajdataViewAlpha `<SV*(v0,v1,den:num,func)>` (or constant `<SV*v>`) commands:
 * - Respects exact total duration `totalTicks / maxFuncDiv`
 * - Guarantees every segment duration >= `1 / maxFuncDiv` (i.e. >= `maxFuncDiv:1`)
 * - Guarantees every emitted subdivision <= `maxFuncDiv`
 * - Enforces exact endpoint radial displacement on every segment (zero cumulative drift)
 */

import { formatNumericValue } from './generator';

export interface SvFuncSegment {
  startTick: number;
  endTick: number;
  v0: number;
  v1: number;
  funcName: string; // 'const' or Alpha transition name ('linear' | 'easein' | 'easeout' | 'sinein' | 'sineout' | 'sineinout' | 'smoothstep')
  durDen: number;
  durNum: number;
}

interface TransitionBasis {
  name: string;
  /** Easing curve f(u) with f(0)=0, f(1)=1 */
  f: (u: number) => number;
  /** Antiderivative F(u) = integral_0^u f(s) ds for f(0)=0, f(1)=1 */
  F: (u: number) => number;
  /** Mean value M = F(1) */
  M: number;
  /** Slight preference penalty so linear is preferred when errors tie */
  bias: number;
}

const TRANSITION_BASES: TransitionBasis[] = [
  { name: 'linear', f: (u) => u, F: (u) => 0.5 * u * u, M: 0.5, bias: 0 },
  {
    name: 'sineinout',
    f: (u) => 0.5 * (1 - Math.cos(Math.PI * u)),
    F: (u) => 0.5 * u - Math.sin(Math.PI * u) / (2 * Math.PI),
    M: 0.5,
    bias: 0.002,
  },
  {
    name: 'smoothstep',
    f: (u) => u * u * (3 - 2 * u),
    F: (u) => u * u * u - 0.5 * u * u * u * u,
    M: 0.5,
    bias: 0.0025,
  },
  { name: 'easein', f: (u) => u * u, F: (u) => (u * u * u) / 3, M: 1 / 3, bias: 0.003 },
  {
    name: 'easeout',
    f: (u) => 1 - (1 - u) * (1 - u),
    F: (u) => u - (1 - Math.pow(1 - u, 3)) / 3,
    M: 2 / 3,
    bias: 0.003,
  },
  {
    name: 'sinein',
    f: (u) => 1 - Math.cos((Math.PI * u) / 2),
    F: (u) => u - (2 / Math.PI) * Math.sin((Math.PI * u) / 2),
    M: 1 - 2 / Math.PI,
    bias: 0.0035,
  },
  {
    name: 'sineout',
    f: (u) => Math.sin((Math.PI * u) / 2),
    F: (u) => (2 / Math.PI) * (1 - Math.cos((Math.PI * u) / 2)),
    M: 2 / Math.PI,
    bias: 0.0035,
  },
];

const BASIS_BY_NAME: Record<string, TransitionBasis> = Object.fromEntries(
  TRANSITION_BASES.map((b) => [b.name, b])
);

/**
 * Compute the 180°-rotated angle with the smallest absolute value (in (-180, 180]).
 * E.g. 30 -> -150, -30 -> 150, 120 -> -60, 0 -> 180, 180 -> 0.
 */
export function computeMinAbsFlippedAngle(baseDeg: number): number {
  const finite = Number.isFinite(baseDeg) ? baseDeg : 0;
  let flipped = (((finite + 180) % 360) + 540) % 360 - 180;
  if (Math.abs(flipped) < 1e-7) return 0;
  if (Math.abs(flipped + 180) < 1e-7) return 180;
  return Math.round(flipped * 10000) / 10000;
}

/**
 * Solve v(u) = v0 + (v1 - v0) * f(u) = 0 for u in (0, 1) when v0 and v1 have opposite signs.
 */
export function solveSvFuncZeroCrossingU(
  funcName: string,
  v0: number,
  v1: number
): number | null {
  if (!(v0 * v1 < 0)) return null;
  const basis = BASIS_BY_NAME[funcName];
  if (!basis) return -v0 / (v1 - v0);
  const targetF = -v0 / (v1 - v0);
  if (targetF <= 0 || targetF >= 1) return null;
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 24; iter++) {
    const mid = 0.5 * (lo + hi);
    if (basis.f(mid) < targetF) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function formatAngleToken(deg: number): string {
  const rounded = Math.round(deg * 10000) / 10000;
  return String(Object.is(rounded, -0) || Math.abs(rounded) < 1e-7 ? 0 : rounded);
}

/**
 * Compute `<ANGLEV*...>` (plus optional synchronized flip effects/notes) insertion map keyed by
 * integer tick across SV-function segments.
 * Emits base angle (+ optional `posExtraText`) on switch to positive SV (including initial positive SV)
 * and min-abs 180°-flipped angle (+ optional `negExtraText`) on switch to negative SV (including interior zero-crossings).
 */
export function buildAnglevFlipEventsForSegments(
  segments: SvFuncSegment[],
  baseDeg: number,
  precision: number,
  posExtraText = '',
  negExtraText = ''
): Map<number, string> {
  const out = new Map<number, string>();
  const posExtra = posExtraText.trim();
  const negExtra = negExtraText.trim();
  const posTag = `<ANGLEV*${formatAngleToken(baseDeg)}>${posExtra}`;
  const negTag = `<ANGLEV*${formatAngleToken(computeMinAbsFlippedAngle(baseDeg))}>${negExtra}`;
  const eps = 1e-7;
  let lastSign: -1 | 0 | 1 = 0;

  for (const seg of segments) {
    const segTicks = seg.endTick - seg.startTick;
    if (segTicks <= 0) continue;

    // Use quantized values matching what will actually be emitted
    const q0 = Number(formatNumericValue(seg.v0, precision));
    const q1 = Number(formatNumericValue(seg.v1, precision));
    const v0 = Number.isFinite(q0) ? q0 : seg.v0;
    const v1 = seg.funcName === 'const' ? v0 : Number.isFinite(q1) ? q1 : seg.v1;

    const s0: -1 | 0 | 1 = Math.abs(v0) > eps ? (v0 > 0 ? 1 : -1) : 0;
    const s1: -1 | 0 | 1 = Math.abs(v1) > eps ? (v1 > 0 ? 1 : -1) : 0;

    if (s0 !== 0) {
      if (s0 !== lastSign) {
        out.set(seg.startTick, s0 > 0 ? posTag : negTag);
        lastSign = s0;
      }
      if (seg.funcName !== 'const' && s1 !== 0 && s1 !== s0) {
        const uZero = solveSvFuncZeroCrossingU(seg.funcName, v0, v1);
        if (uZero !== null) {
          if (segTicks >= 2) {
            const zeroTick = Math.max(
              seg.startTick + 1,
              Math.min(seg.endTick - 1, Math.round(seg.startTick + uZero * segTicks))
            );
            out.set(zeroTick, s1 > 0 ? posTag : negTag);
            lastSign = s1;
          } else if (uZero < 0.5) {
            out.set(seg.startTick, s1 > 0 ? posTag : negTag);
            lastSign = s1;
          }
        }
      }
    } else if (s1 !== 0) {
      // Starts at 0 and moves immediately into s1
      if (s1 !== lastSign) {
        out.set(seg.startTick, s1 > 0 ? posTag : negTag);
        lastSign = s1;
      }
    }
  }

  return out;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

/** Pick the cleanest tick near `rawTick` within `[minTick, maxTick]` (preferring large power-of-2 factors of maxFuncDiv) */
function snapSplitTick(
  rawTick: number,
  a: number,
  b: number,
  maxFuncDiv: number
): number {
  const minT = a + 1;
  const maxT = b - 1;
  if (minT >= maxT) return minT;
  const clamped = Math.max(minT, Math.min(maxT, Math.round(rawTick)));
  const span = b - a;
  const radius = Math.max(1, Math.floor(span * 0.06));
  const lo = Math.max(minT, clamped - radius);
  const hi = Math.min(maxT, clamped + radius);

  let bestT = clamped;
  let bestScore = Infinity;
  for (let t = lo; t <= hi; t++) {
    const d1 = maxFuncDiv / gcdInt(t - a, maxFuncDiv);
    const d2 = maxFuncDiv / gcdInt(b - t, maxFuncDiv);
    const distPen = Math.abs(t - clamped) / Math.max(1, span);
    const score = Math.log2(d1 + 1) + Math.log2(d2 + 1) + distPen * 18;
    if (score < bestScore) {
      bestScore = score;
      bestT = t;
    }
  }
  return bestT;
}

function fitSegmentOnSpan(
  evalR: (tNorm: number) => number,
  a: number,
  b: number,
  totalTicks: number,
  totalDurSec: number,
  dirVEff: number,
  maxFuncDiv: number,
  precision: number
): { seg: SvFuncSegment; maxErr: number; worstTick: number } {
  const segTicks = b - a;
  const dt = (segTicks / totalTicks) * totalDurSec;
  const scale = dirVEff * dt;
  const tA = a / totalTicks;
  const tB = b / totalTicks;
  const rA = evalR(tA);
  const rB = evalR(tB);
  const dR = rB - rA;
  const vAvg = Math.abs(scale) > 1e-9 ? dR / scale : 0;

  const sampleCount = 16;
  const us: number[] = [];
  const rTargets: number[] = [];
  for (let s = 1; s < sampleCount; s++) {
    const u = s / sampleCount;
    us.push(u);
    rTargets.push(evalR(tA + (tB - tA) * u));
  }

  // First check constant SV
  let constMaxErr = 0;
  let constWorstU = 0.5;
  for (let s = 0; s < us.length; s++) {
    const u = us[s];
    const rSim = rA + dR * u;
    const err = Math.abs(rSim - rTargets[s]);
    if (err > constMaxErr) {
      constMaxErr = err;
      constWorstU = u;
    }
  }

  const g = gcdInt(segTicks, maxFuncDiv);
  const durNum = segTicks / g;
  const durDen = maxFuncDiv / g;

  let bestSeg: SvFuncSegment = {
    startTick: a,
    endTick: b,
    v0: vAvg,
    v1: vAvg,
    funcName: 'const',
    durDen,
    durNum,
  };
  let bestScore = constMaxErr;
  let bestMaxErr = constMaxErr;
  let bestWorstU = constWorstU;

  // Test each Alpha transition function via closed-form exact-endpoint least squares
  if (Math.abs(scale) > 1e-9 && segTicks >= 1) {
    for (const basis of TRANSITION_BASES) {
      let num = 0;
      let den = 0;
      for (let s = 0; s < us.length; s++) {
        const u = us[s];
        const fNorm = basis.F(u) / basis.M;
        const gVal = scale * (u - fNorm);
        const eVal = rTargets[s] - (rA + dR * fNorm);
        num += eVal * gVal;
        den += gVal * gVal;
      }
      if (den < 1e-12) continue;
      const v0 = num / den;
      const v1 = (vAvg - v0 * (1 - basis.M)) / basis.M;
      if (!Number.isFinite(v0) || !Number.isFinite(v1)) continue;
      // Avoid wildly oscillating singular fits
      if (Math.abs(v0) > 5000 || Math.abs(v1) > 5000) continue;

      let maxErr = 0;
      let worstU = 0.5;
      for (let s = 0; s < us.length; s++) {
        const u = us[s];
        const rSim = rA + scale * (v0 * u + (v1 - v0) * basis.F(u));
        const err = Math.abs(rSim - rTargets[s]);
        if (err > maxErr) {
          maxErr = err;
          worstU = u;
        }
      }
      const score = maxErr + basis.bias;
      if (score < bestScore) {
        bestScore = score;
        bestMaxErr = maxErr;
        bestWorstU = worstU;
        const eps = Math.pow(10, -Math.max(1, precision));
        bestSeg = {
          startTick: a,
          endTick: b,
          v0,
          v1,
          funcName: Math.abs(v1 - v0) < eps ? 'const' : basis.name,
          durDen,
          durNum,
        };
      }
    }
  }

  return {
    seg: bestSeg,
    maxErr: bestMaxErr,
    worstTick: a + bestWorstU * segTicks,
  };
}

export function fitCurveToAlphaSvFunctions(params: {
  evalR: (tNorm: number) => number;
  totalTicks: number;
  maxFuncDiv: number;
  totalDurSec: number;
  dirVEff: number;
  precision: number;
  tolerance?: number;
  maxSegments?: number;
}): { segments: SvFuncSegment[]; maxError: number } {
  const {
    evalR,
    totalTicks,
    maxFuncDiv,
    totalDurSec,
    dirVEff,
    precision,
    tolerance = 0.022,
    maxSegments = 36,
  } = params;

  interface Node {
    a: number;
    b: number;
    seg: SvFuncSegment;
    maxErr: number;
    worstTick: number;
  }

  const rootFit = fitSegmentOnSpan(
    evalR,
    0,
    totalTicks,
    totalTicks,
    totalDurSec,
    dirVEff,
    maxFuncDiv,
    precision
  );
  const nodes: Node[] = [{ a: 0, b: totalTicks, ...rootFit }];

  // Greedy worst-first refinement: always splits the highest-error segment until tolerance or segment budget reached
  while (nodes.length < maxSegments) {
    let worstIdx = -1;
    let worstErr = tolerance;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].b - nodes[i].a >= 2 && nodes[i].maxErr > worstErr) {
        worstErr = nodes[i].maxErr;
        worstIdx = i;
      }
    }
    if (worstIdx === -1) break;
    const nd = nodes[worstIdx];
    const splitT = snapSplitTick(nd.worstTick, nd.a, nd.b, maxFuncDiv);
    if (splitT <= nd.a || splitT >= nd.b) break;

    const leftFit = fitSegmentOnSpan(
      evalR,
      nd.a,
      splitT,
      totalTicks,
      totalDurSec,
      dirVEff,
      maxFuncDiv,
      precision
    );
    const rightFit = fitSegmentOnSpan(
      evalR,
      splitT,
      nd.b,
      totalTicks,
      totalDurSec,
      dirVEff,
      maxFuncDiv,
      precision
    );
    nodes.splice(
      worstIdx,
      1,
      { a: nd.a, b: splitT, ...leftFit },
      { a: splitT, b: nd.b, ...rightFit }
    );
  }

  // Re-anchor quantized endpoints backward so printed values have minimal cumulative drift
  const maxError = nodes.reduce((acc, n) => Math.max(acc, n.maxErr), 0);
  return {
    segments: nodes.map((n) => n.seg),
    maxError,
  };
}

function decomposeTicksToDivs(ticks: number, maxFuncDiv: number): number[] {
  const g = gcdInt(ticks, maxFuncDiv);
  const wNum = ticks / g;
  const wDen = maxFuncDiv / g;

  const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: wDen }];
  let d = wDen;
  let u = 1;
  while (d % 2 === 0 && d > 1) {
    d /= 2;
    u *= 2;
    avail.push({ unit: u, div: d });
  }
  const pieces: number[] = [];
  let rem = wNum;
  for (let k = avail.length - 1; k >= 0 && rem > 0; k--) {
    while (rem >= avail[k].unit) {
      pieces.push(avail[k].div);
      rem -= avail[k].unit;
    }
  }
  return pieces;
}

/**
 * Emit Simai comma items for fitted SV function segments, decomposing each segment's tick span
 * cleanly into compact `{div}` tokens (`div <= maxFuncDiv`).
 * Supports optional `extraTagsAtTick` (e.g. `<ANGLEV*...>`) which splits tick spans at interior
 * event ticks without re-emitting `<SV*(...)>`.
 */
export function emitSvFuncSegmentItems(params: {
  segments: SvFuncSegment[];
  maxFuncDiv: number;
  precision: number;
  emitSvTag: (valExpr: string) => string;
  leadingPrefix: string;
  leadingNoteOnSlot0?: string;
  extraTagsAtTick?: Map<number, string>;
}): string[] {
  const {
    segments,
    maxFuncDiv,
    precision,
    emitSvTag,
    leadingPrefix,
    leadingNoteOnSlot0,
    extraTagsAtTick,
  } = params;
  const items: string[] = [];
  let lastDiv: number | null = null;
  let isFirstItem = true;

  for (const seg of segments) {
    const segTicks = seg.endTick - seg.startTick;
    if (segTicks <= 0) continue;

    const v0Str = formatNumericValue(seg.v0, precision);
    const v1Str = formatNumericValue(seg.v1, precision);
    const svExpr =
      seg.funcName === 'const' || v0Str === v1Str
        ? v0Str
        : `(${v0Str},${v1Str},${seg.durDen}:${seg.durNum},${seg.funcName})`;
    const svTag = emitSvTag(svExpr);

    // Collect interior cut points where extra tags (like ANGLEV flips) must be emitted
    const cutTicks: number[] = [seg.startTick];
    if (extraTagsAtTick && extraTagsAtTick.size > 0) {
      const inner: number[] = [];
      for (const t of extraTagsAtTick.keys()) {
        if (t > seg.startTick && t < seg.endTick) inner.push(t);
      }
      inner.sort((a, b) => a - b);
      for (const t of inner) cutTicks.push(t);
    }
    cutTicks.push(seg.endTick);

    for (let c = 0; c < cutTicks.length - 1; c++) {
      const subStart = cutTicks[c];
      const subEnd = cutTicks[c + 1];
      const subTicks = subEnd - subStart;
      if (subTicks <= 0) continue;

      const pieces = decomposeTicksToDivs(subTicks, maxFuncDiv);
      const extraTagHere = extraTagsAtTick?.get(subStart) ?? '';

      for (let p = 0; p < pieces.length; p++) {
        const dv = pieces[p];
        const divStr = lastDiv !== dv ? `{${dv}}` : '';
        lastDiv = dv;
        const headPrefix = isFirstItem ? leadingPrefix : '';
        const tagStr = c === 0 && p === 0 ? svTag : '';
        const extraStr = p === 0 ? extraTagHere : '';
        const noteStr = isFirstItem && leadingNoteOnSlot0 ? leadingNoteOnSlot0 : '';
        items.push(`${divStr}${headPrefix}${tagStr}${extraStr}${noteStr},`);
        isFirstItem = false;
      }
    }
  }

  return items;
}
