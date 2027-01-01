/**
 * 冇明 / Λriake — Exact MajdataViewAlpha Geometry, Simai/Alpha Parser,
 * Custom Syntax Validator, Random Slide Generator ("审丑积累"),
 * and Exact Nearby-Slide & Nearby-Note Scene Extractor.
 *
 * Geometry & visual timing constants ported directly from Jian04/MajdataViewAlpha:
 * - SlideCodePathGeometry.cs (Orbit 0 = cos(67.5°)*R, Orbit 1..8 = cos(22.5°)/2*R, Orbit 9 = R)
 * - TouchDrop.cs & TouchHoldDrop.cs (A/D = 4.1, E = 3.0, B = 2.3, C = 0; TouchHold 45° rotated)
 * - AlphaVisualTiming.cs (ToViewNoteSpeed(7.5) = 12.3776, SpawnScaleDistance = 2.5,
 *   GetTouchMotionDuration(7.5) = 0.4685s)
 * - SlideDrop.cs & WifiDrop.cs (fadeIn = -3.926913/v or -3.0/v, slidestar scale = 1.5)
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface PolylineSample {
  x: number;
  y: number;
  angle: number;
  dist: number;
}

export type NoteColorKind = 'normal' | 'each' | 'break' | 'mine';

export interface ParsedSlideTrack {
  startKey: string;
  isEach: boolean;
  isBreak: boolean;
  isEx: boolean;
  isHeadless: boolean; // `?` or `!`
  isDoubleStar: boolean; // `$$` or multi-branch `*`
  isStarHeadBreak: boolean;
  isWifi: boolean;
  wifiTargets?: [Vec2, Vec2, Vec2];
  startPoint: Vec2;
  /** Polyline points in normalized coordinates (center = (0,0), ring radius R = 1, +x right, +y down) */
  points: Vec2[];
  /** True when wait duration is 0s (e.g. `[0##...]`), so head star is still at start at launch */
  isZeroWait?: boolean;
  /** For nearby slides: track fade-in alpha (0..1) */
  alpha?: number;
  /** For nearby slides: real-time motion progress (0..1, undefined = waiting or fading in) */
  motionProgress?: number;
  /** For nearby slides: guide star visibility (undefined = hidden before head hit, 0..1 = fading in / moving) */
  guideStarAlpha?: number;
  /** Guide star scale multiplier relative to normal star (default 1.5 in MajdataView) */
  guideStarScale?: number;
  /** Override color when rendered as background/nearby slide */
  forceColor?: NoteColorKind;
}

export interface ParsedTapNote {
  key: string;
  point: Vec2;
  angleRad: number;
  isEach: boolean;
  isBreak: boolean;
  isEx: boolean;
  isMine: boolean;
  isStarTap: boolean; // `$` / `$$` or Star head
  isDoubleStar: boolean;
  /** Unity world radius (default 4.8 on DESTROY ring; 1.225..4.8 when flying in) */
  radius?: number;
  /** Visual scale (0..1 during APPEAR->SPAWN, 1.0 when running) */
  scale?: number;
  alpha?: number;
}

export interface ParsedHoldNote {
  key: string;
  point: Vec2;
  angleRad: number;
  isEach: boolean;
  isBreak: boolean;
  isEx: boolean;
  isMine: boolean;
  /** False for `3h` or `3h[8:0]` (short hexagon at headRadius); true for non-zero duration */
  isLongHold: boolean;
  /** Unity world radius of Hold head (default 4.8) */
  headRadius?: number;
  /** Unity world radius of Hold tail (default 1.225 if long, 4.8 if short) */
  tailRadius?: number;
  scale?: number;
  alpha?: number;
}

export interface ParsedTouchNote {
  key: string;
  point: Vec2;
  isEach: boolean;
  isBreak: boolean;
  isMine: boolean;
  hasFirework: boolean;
  isTouchHold: boolean;
  /** Petal open distance in Unity units (0 = closed at hit, 0.4 = fully open; default 0.4) */
  openDistance?: number;
  alpha?: number;
}

export interface ParsedAriakeSlot {
  taps: ParsedTapNote[];
  holds: ParsedHoldNote[];
  touches: ParsedTouchNote[];
  slides: ParsedSlideTrack[];
  error?: string;
}

export interface NearbySceneResult {
  targetHitTimeSec: number;
  targetLaunchTimeSec: number;
  nearbySlides: ParsedSlideTrack[];
  nearbyTaps: ParsedTapNote[];
  nearbyHolds: ParsedHoldNote[];
  nearbyTouches: ParsedTouchNote[];
}

// =========================================================================
// 1. Exact MajdataViewAlpha Geometry & Timing Constants
// =========================================================================

export const ARIAKE_JUDGE_RADIUS = 4.8;
export const ARIAKE_SPAWN_RADIUS = 1.225;
export const ARIAKE_SPAWN_SCALE_DIST = 2.5;
export const ARIAKE_APPEAR_RADIUS = ARIAKE_SPAWN_RADIUS - ARIAKE_SPAWN_SCALE_DIST; // -1.275
export const ARIAKE_CAMERA_ORTHO = 5.4;
export const ARIAKE_SPAWN_RATIO = ARIAKE_SPAWN_RADIUS / ARIAKE_JUDGE_RADIUS; // ~0.255208

/** Exact AlphaVisualTiming.ToViewNoteSpeed(7.5) ≈ 12.3776 Unity units/sec */
export const DEFAULT_VIEW_NOTE_SPEED =
  107.25 / (71.4184491 * Math.pow(7.5 + 0.9975, -0.985558604));
/** Exact AlphaVisualTiming.GetTouchMotionDuration(7.5) ≈ 0.4685s */
export const DEFAULT_VIEW_TOUCH_DURATION =
  3.209385682 * Math.pow(7.5, -0.9549621752);

const COS_22_5 = Math.cos(Math.PI / 8);         // 0.92387953
const COS_67_5 = Math.cos((3 * Math.PI) / 8);   // 0.38268343
const TAN_22_5 = COS_67_5 / COS_22_5;           // 0.41421356

/** Inner circle radius for `p` / `q` / SlideCode Orbit 0 (4.8 * cos(67.5°) = 1.8369) */
export const MAJDATA_INNER_ORBIT_R = COS_67_5;
/** Side circle radius & center distance for `pp` / `qq` / SlideCode Orbit 1..8 (4.8 * cos(22.5°) / 2 = 2.2173) */
export const MAJDATA_SIDE_ORBIT_R = COS_22_5 * 0.5;
/** Exact average chevron spacing across MajdataView SlidePrefabs (0.471 / 4.8) */
export const MAJDATA_CHEVRON_STEP = 0.471 / ARIAKE_JUDGE_RADIUS;

const SAMPLE_SPACING = 0.055 / ARIAKE_JUDGE_RADIUS;
const EPSILON = 0.001 / ARIAKE_JUDGE_RADIUS;

/** Clockwise angle from 12 o'clock (0 = up, π/2 = right, π = down) */
export function ringKeyAngleRad(key: string): number {
  const m = key.match(/^([1-8])(d?)$/i);
  if (!m) return (22.5 * Math.PI) / 180;
  const k = Number(m[1]);
  const isD = m[2].toLowerCase() === 'd';
  const deg = isD ? (k - 1) * 45 : 22.5 + (k - 1) * 45;
  return (deg * Math.PI) / 180;
}

export function polarToCanvas(radius: number, cwFromTopRad: number): Vec2 {
  return {
    x: radius * Math.sin(cwFromTopRad),
    y: -radius * Math.cos(cwFromTopRad),
  };
}

function unityToCanvas(ux: number, uy: number): Vec2 {
  return { x: ux, y: -uy };
}

function canvasToUnity(p: Vec2): Vec2 {
  return { x: p.x, y: -p.y };
}

export function pointToCwAngle(p: Vec2): number {
  let a = Math.atan2(p.x, -p.y);
  if (a < 0) a += Math.PI * 2;
  return a;
}

/** Exact TouchDrop.cs / TouchSlideDrop.cs AreaPosition (normalized to JudgeRadius = 4.8 -> 1.0) */
export function getKeyPosition(rawKey: string, forSlideCodeNode = false): Vec2 {
  const key = rawKey.trim();
  const ringM = key.match(/^([1-8])(d?)$/i);
  if (ringM) {
    return polarToCanvas(1, ringKeyAngleRad(key));
  }
  const cM = key.match(/^C[12]?$/i);
  if (cM) {
    return { x: 0, y: 0 };
  }
  const tM = key.match(/^([ABDE])([1-8])$/i);
  if (tM) {
    const region = tM[1].toUpperCase();
    const k = Number(tM[2]);
    if (region === 'A') {
      return polarToCanvas(4.1 / ARIAKE_JUDGE_RADIUS, ((22.5 + (k - 1) * 45) * Math.PI) / 180);
    }
    if (region === 'B') {
      const r = forSlideCodeNode ? TAN_22_5 : 2.3 / ARIAKE_JUDGE_RADIUS;
      return polarToCanvas(r, ((22.5 + (k - 1) * 45) * Math.PI) / 180);
    }
    if (region === 'D') {
      return polarToCanvas(4.1 / ARIAKE_JUDGE_RADIUS, (((k - 1) * 45) * Math.PI) / 180);
    }
    return polarToCanvas(3.0 / ARIAKE_JUDGE_RADIUS, (((k - 1) * 45) * Math.PI) / 180);
  }
  return polarToCanvas(1, ringKeyAngleRad('1'));
}

function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pushUnique(pts: Vec2[], p: Vec2): void {
  if (pts.length === 0) {
    pts.push(p);
    return;
  }
  const last = pts[pts.length - 1];
  const dx = last.x - p.x;
  const dy = last.y - p.y;
  if (dx * dx + dy * dy > 1e-9) {
    pts.push(p);
  }
}

function appendLine(pts: Vec2[], from: Vec2, to: Vec2, stepSize = SAMPLE_SPACING): void {
  pushUnique(pts, from);
  const len = dist2(from, to);
  const steps = Math.max(1, Math.ceil(len / stepSize));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    pushUnique(pts, {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
    });
  }
}

function repeatTwoPi(val: number): number {
  const twoPi = Math.PI * 2;
  let r = val % twoPi;
  if (r < 0) r += twoPi;
  return r;
}

function appendCanvasArc(
  pts: Vec2[],
  center: Vec2,
  r: number,
  a0: number,
  a1: number,
  dir: 1 | -1,
  fullIfEqual = true,
  minSweepRad = 0
): void {
  const twoPi = Math.PI * 2;
  let delta = dir === 1 ? repeatTwoPi(a1 - a0) : repeatTwoPi(a0 - a1);
  if (delta < 1e-3 && fullIfEqual) delta = twoPi;
  while (delta < minSweepRad - 1e-4) delta += twoPi;
  const steps = Math.max(8, Math.ceil((delta * r) / SAMPLE_SPACING));
  for (let i = 0; i <= steps; i++) {
    const ang = a0 + dir * delta * (i / steps);
    pushUnique(pts, {
      x: center.x + r * Math.sin(ang),
      y: center.y - r * Math.cos(ang),
    });
  }
}

function appendTangentLoop(
  pts: Vec2[],
  from: Vec2,
  to: Vec2,
  center: Vec2,
  r: number,
  dir: 1 | -1,
  minSweepRad = 0
): void {
  const vFrom = { x: from.x - center.x, y: from.y - center.y };
  const vTo = { x: to.x - center.x, y: to.y - center.y };
  const dFrom = Math.hypot(vFrom.x, vFrom.y);
  const dTo = Math.hypot(vTo.x, vTo.y);

  if (dFrom < r - EPSILON || dTo < r - EPSILON) {
    appendLine(pts, from, to);
    return;
  }

  const aFrom = pointToCwAngle(vFrom);
  const aTo = pointToCwAngle(vTo);

  const alphaIn = dFrom > r + EPSILON ? Math.acos(Math.min(1, r / dFrom)) : 0;
  const alphaOut = dTo > r + EPSILON ? Math.acos(Math.min(1, r / dTo)) : 0;

  const tInAng = aFrom + dir * alphaIn;
  const tOutAng = aTo - dir * alphaOut;

  const pIn: Vec2 = {
    x: center.x + r * Math.sin(tInAng),
    y: center.y - r * Math.cos(tInAng),
  };
  const pOut: Vec2 = {
    x: center.x + r * Math.sin(tOutAng),
    y: center.y - r * Math.cos(tOutAng),
  };

  if (dFrom > r + EPSILON) {
    appendLine(pts, from, pIn);
  } else {
    pushUnique(pts, from);
  }
  appendCanvasArc(pts, center, r, tInAng, tOutAng, dir, true, minSweepRad);
  if (dTo > r + EPSILON) {
    appendLine(pts, pOut, to);
  } else {
    pushUnique(pts, to);
  }
}

// =========================================================================
// 1b. Direct 1:1 Port of MajdataViewAlpha SlideCodePathGeometry.cs
// =========================================================================

interface ScCircle {
  index: number;
  cx: number;
  cy: number;
  r: number;
}

function scOrbitAngleUnity(index: number): number {
  return ((135 - index * 45) * Math.PI) / 180;
}

function scOrbit(index: number): ScCircle {
  if (index === 0) return { index: 0, cx: 0, cy: 0, r: MAJDATA_INNER_ORBIT_R };
  if (index === 9) return { index: 9, cx: 0, cy: 0, r: 1 };
  const r = MAJDATA_SIDE_ORBIT_R;
  const ang = scOrbitAngleUnity(index);
  return { index, cx: Math.cos(ang) * r, cy: Math.sin(ang) * r, r };
}

function scCirclePoint(c: ScCircle, angle: number): Vec2 {
  return { x: c.cx + Math.cos(angle) * c.r, y: c.cy + Math.sin(angle) * c.r };
}

function scDirectedSweep(
  startAngle: number,
  endAngle: number,
  direction: 1 | -1,
  forceFullWhenSame: boolean
): number {
  const delta =
    direction > 0
      ? repeatTwoPi(endAngle - startAngle)
      : repeatTwoPi(startAngle - endAngle);
  if (forceFullWhenSame && delta < EPSILON) return Math.PI * 2;
  return delta;
}

function scAppendLineUnity(target: Vec2[], a: Vec2, b: Vec2): void {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const count = Math.max(1, Math.ceil(dist / SAMPLE_SPACING));
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    pushUnique(target, unityToCanvas(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
  }
}

function scAppendArcUnity(
  target: Vec2[],
  c: ScCircle,
  startAngle: number,
  endAngle: number,
  direction: 1 | -1,
  forceFullWhenSame: boolean
): void {
  const sweep = scDirectedSweep(startAngle, endAngle, direction, forceFullWhenSame);
  const count = Math.max(1, Math.ceil((c.r * sweep) / SAMPLE_SPACING));
  const signedSweep = sweep * direction;
  for (let i = 1; i <= count; i++) {
    const pt = scCirclePoint(c, startAngle + signedSweep * (i / count));
    pushUnique(target, unityToCanvas(pt.x, pt.y));
  }
}

function scEnterOrbit(
  target: Vec2[],
  ptUnity: Vec2,
  circle: ScCircle,
  direction: 1 | -1
): { ok: true; angle: number } | { ok: false } {
  const rx = ptUnity.x - circle.cx;
  const ry = ptUnity.y - circle.cy;
  const distance = Math.hypot(rx, ry);
  if (distance < circle.r - EPSILON) return { ok: false };
  const pointAngle = Math.atan2(ry, rx);
  if (Math.abs(distance - circle.r) <= EPSILON) {
    return { ok: true, angle: pointAngle };
  }
  const offset = Math.acos(Math.max(-1, Math.min(1, circle.r / distance)));
  const angle = pointAngle + direction * offset;
  scAppendLineUnity(target, ptUnity, scCirclePoint(circle, angle));
  return { ok: true, angle };
}

function scExitOrbit(
  target: Vec2[],
  circle: ScCircle,
  currentAngle: number,
  direction: 1 | -1,
  ptUnity: Vec2
): { ok: true; angle: number } | { ok: false } {
  const rx = ptUnity.x - circle.cx;
  const ry = ptUnity.y - circle.cy;
  const distance = Math.hypot(rx, ry);
  if (distance < circle.r - EPSILON) return { ok: false };
  const pointAngle = Math.atan2(ry, rx);
  const exitAngle =
    Math.abs(distance - circle.r) <= EPSILON
      ? pointAngle
      : pointAngle - direction * Math.acos(Math.max(-1, Math.min(1, circle.r / distance)));
  scAppendArcUnity(target, circle, currentAngle, exitAngle, direction, false);
  scAppendLineUnity(target, scCirclePoint(circle, exitAngle), ptUnity);
  return { ok: true, angle: exitAngle };
}

function scTransferOuterOrbit(
  target: Vec2[],
  current: ScCircle,
  currentAngle: number,
  next: ScCircle,
  direction: 1 | -1
): { ok: true; angle: number } | { ok: false } {
  const inner = current.index === 9 ? next : current;
  if (inner.index < 1 || inner.index > 8) return { ok: false };

  const b = MAJDATA_SIDE_ORBIT_R;
  const a = 1 - b;
  const gamma = Math.PI / 4;
  const s =
    (a * a + b * b - 2 * a * b * Math.cos(gamma)) /
    (2 * a - 2 * b * Math.cos(gamma));
  const connectorRadius = b + s;
  const connectorCenterDistance = a - s;
  const transferAngle = Math.acos(
    Math.max(-1, Math.min(1, (s * s + b * b - (a - s) * (a - s)) / (2 * b * s)))
  );
  const outwardDirection = current.index === 9 ? -direction : direction;
  const orbAng = scOrbitAngleUnity(inner.index);
  const innerAngle = orbAng - outwardDirection * transferAngle;
  const outerAngle = orbAng + outwardDirection * gamma;
  const connector: ScCircle = {
    index: -1,
    cx: Math.cos(outerAngle) * connectorCenterDistance,
    cy: Math.sin(outerAngle) * connectorCenterDistance,
    r: connectorRadius,
  };

  if (current.index !== 9) {
    scAppendArcUnity(target, current, currentAngle, innerAngle, direction, false);
    scAppendArcUnity(target, connector, innerAngle, outerAngle, direction, false);
    return { ok: true, angle: outerAngle };
  }
  scAppendArcUnity(target, current, currentAngle, outerAngle, direction, true);
  scAppendArcUnity(target, connector, outerAngle, innerAngle, direction, false);
  return { ok: true, angle: innerAngle };
}

function scTransferOrbit(
  target: Vec2[],
  current: ScCircle,
  currentAngle: number,
  next: ScCircle,
  direction: 1 | -1
): { ok: true; angle: number } | { ok: false } {
  if (current.index === next.index) {
    scAppendArcUnity(target, current, currentAngle, currentAngle, direction, true);
    return { ok: true, angle: currentAngle };
  }
  if ((current.index === 0 && next.index === 9) || (current.index === 9 && next.index === 0)) {
    return { ok: false };
  }
  if (current.index === 9 || next.index === 9) {
    return scTransferOuterOrbit(target, current, currentAngle, next, direction);
  }
  const dx = next.cx - current.cx;
  const dy = next.cy - current.cy;
  const distance = Math.hypot(dx, dy);
  if (distance <= EPSILON) return { ok: false };
  const ratio = Math.max(-1, Math.min(1, (current.r - next.r) / distance));
  const tangentAngle = Math.atan2(dy, dx) - direction * Math.acos(ratio);
  scAppendArcUnity(target, current, currentAngle, tangentAngle, direction, false);
  scAppendLineUnity(target, scCirclePoint(current, tangentAngle), scCirclePoint(next, tangentAngle));
  return { ok: true, angle: tangentAngle };
}

type ScInstr =
  | { kind: 'node'; ptUnity: Vec2 }
  | { kind: 'orbit'; dir: 1 | -1; index: number };

function tryBuildSlideCodeBranch(startKey: string, cleanRest: string): Vec2[] | null {
  if (!/[PQ][0-9]/.test(cleanRest)) return null;
  if (/[-<>^vVszwpq]/.test(cleanRest)) return null;

  const instrs: ScInstr[] = [
    { kind: 'node', ptUnity: canvasToUnity(getKeyPosition(startKey, true)) },
  ];
  let i = 0;
  let lastOrbitDir: 1 | -1 = 1;
  while (i < cleanRest.length) {
    const ch = cleanRest[i];
    if (ch === 'P' || ch === 'Q') {
      const dir: 1 | -1 = ch === 'P' ? 1 : -1;
      lastOrbitDir = dir;
      i++;
      while (i < cleanRest.length && /[0-9]/.test(cleanRest[i])) {
        instrs.push({ kind: 'orbit', dir, index: Number(cleanRest[i]) });
        i++;
      }
      continue;
    }
    if (ch === 'K') {
      const nk = readNodeKeyAt(cleanRest, i + 1);
      if (nk) {
        instrs.push({ kind: 'node', ptUnity: canvasToUnity(getKeyPosition(nk.key, true)) });
        i = nk.nextPos;
        continue;
      }
      i++;
      continue;
    }
    const nk = readNodeKeyAt(cleanRest, i);
    if (nk) {
      instrs.push({ kind: 'node', ptUnity: canvasToUnity(getKeyPosition(nk.key, true)) });
      i = nk.nextPos;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      instrs.push({ kind: 'orbit', dir: lastOrbitDir, index: Number(ch) });
    }
    i++;
  }

  if (instrs.length < 2) return null;

  const pts: Vec2[] = [];
  let currentPoint = (instrs[0] as { kind: 'node'; ptUnity: Vec2 }).ptUnity;
  pushUnique(pts, unityToCanvas(currentPoint.x, currentPoint.y));
  let onOrbit = false;
  let currentCircle: ScCircle = scOrbit(0);
  let currentAngle = 0;
  let direction: 1 | -1 = 1;

  for (let idx = 1; idx < instrs.length; idx++) {
    const ins = instrs[idx];
    if (ins.kind === 'node') {
      if (!onOrbit) {
        scAppendLineUnity(pts, currentPoint, ins.ptUnity);
      } else {
        const ex = scExitOrbit(pts, currentCircle, currentAngle, direction, ins.ptUnity);
        if (!ex.ok) {
          scAppendLineUnity(pts, scCirclePoint(currentCircle, currentAngle), ins.ptUnity);
        } else {
          currentAngle = ex.angle;
        }
      }
      currentPoint = ins.ptUnity;
      onOrbit = false;
      continue;
    }

    const nextCircle = scOrbit(ins.index);
    const nextDir = ins.dir;
    if (!onOrbit) {
      const en = scEnterOrbit(pts, currentPoint, nextCircle, nextDir);
      if (!en.ok) return null;
      currentCircle = nextCircle;
      currentAngle = en.angle;
      direction = nextDir;
      onOrbit = true;
      continue;
    }

    if (direction !== nextDir) return null;
    const tr = scTransferOrbit(pts, currentCircle, currentAngle, nextCircle, direction);
    if (!tr.ok) return null;
    currentCircle = nextCircle;
    currentAngle = tr.angle;
  }

  return !onOrbit && pts.length >= 2 ? pts : null;
}

function outerArcDir(startKey: string, op: '<' | '>'): 1 | -1 {
  const m = startKey.match(/^([1-8])(d?)$/i);
  if (m) {
    const k = Number(m[1]);
    const isD = m[2].toLowerCase() === 'd';
    const isTopHalf = isD ? k === 1 || k === 2 || k === 8 : k === 1 || k === 2 || k === 7 || k === 8;
    if (isTopHalf) return op === '<' ? -1 : 1;
    return op === '<' ? 1 : -1;
  }
  const pos = getKeyPosition(startKey);
  const isTopHalf = pos.y <= 1e-6;
  return isTopHalf ? (op === '<' ? -1 : 1) : op === '<' ? 1 : -1;
}

function stepRingKey(key: string, delta: number): string {
  const m = key.match(/^([1-8])(d?)$/i);
  if (!m) return key;
  const k = ((((Number(m[1]) - 1 + delta) % 8) + 8) % 8) + 1;
  return `${k}${m[2]}`;
}

function buildPpQqPoints(startKey: string, endKey: string, isQq: boolean): Vec2[] {
  const from = getKeyPosition(startKey);
  const to = getKeyPosition(endKey);
  const dir: 1 | -1 = isQq ? 1 : -1;
  const startAngle = pointToCwAngle(from);
  const orbitCenterAngle = startAngle + (isQq ? -1 : 1) * ((67.5 * Math.PI) / 180);
  const center = polarToCanvas(MAJDATA_SIDE_ORBIT_R, orbitCenterAngle);
  const segPts: Vec2[] = [];
  appendTangentLoop(segPts, from, to, center, MAJDATA_SIDE_ORBIT_R, dir, Math.PI * 0.5);
  return segPts;
}

function buildSlideSegmentPoints(
  pts: Vec2[],
  startKey: string,
  op: string,
  endKey: string,
  midKey?: string
): void {
  const from = getKeyPosition(startKey);
  const to = getKeyPosition(endKey);

  if (op === '-') {
    appendLine(pts, from, to);
    return;
  }

  if (op === '<' || op === '>') {
    const dir = outerArcDir(startKey, op);
    const rFrom = Math.hypot(from.x, from.y);
    const rTo = Math.hypot(to.x, to.y);
    const isStartC = rFrom < 1e-4;
    const isEndC = rTo < 1e-4;
    if (isStartC || isEndC) {
      const bezDir = op === '<' ? -1 : 1;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const ctrl = {
        x: (from.x + to.x) * 0.5 + dy * 0.35 * bezDir,
        y: (from.y + to.y) * 0.5 - dx * 0.35 * bezDir,
      };
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const inv = 1 - t;
        pushUnique(pts, {
          x: inv * inv * from.x + 2 * inv * t * ctrl.x + t * t * to.x,
          y: inv * inv * from.y + 2 * inv * t * ctrl.y + t * t * to.y,
        });
      }
      return;
    }

    const a0 = pointToCwAngle(from);
    const a1 = pointToCwAngle(to);
    if (Math.abs(rFrom - rTo) < 0.02) {
      appendCanvasArc(pts, { x: 0, y: 0 }, (rFrom + rTo) * 0.5, a0, a1, dir, true);
    } else {
      let delta = dir === 1 ? repeatTwoPi(a1 - a0) : repeatTwoPi(a0 - a1);
      if (delta < 1e-3) delta = Math.PI * 2;
      const steps = Math.max(24, Math.ceil((delta * Math.max(rFrom, rTo)) / SAMPLE_SPACING));
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        pushUnique(pts, polarToCanvas(rFrom + (rTo - rFrom) * u, a0 + dir * delta * u));
      }
    }
    return;
  }

  if (/^(<{2,}|>{2,})$/.test(op)) {
    const loopCount = op.length;
    const baseOp = op[0] as '<' | '>';
    const dir = outerArcDir(startKey, baseOp);
    const rFrom = Math.hypot(from.x, from.y);
    const rTo = Math.hypot(to.x, to.y);
    const a0 = pointToCwAngle(from);
    const a1 = pointToCwAngle(to);
    let delta = dir === 1 ? repeatTwoPi(a1 - a0) : repeatTwoPi(a0 - a1);
    delta += Math.PI * 2 * (loopCount - 1);
    if (delta < 1e-3) delta = Math.PI * 2 * loopCount;
    const steps = Math.max(48 * loopCount, Math.ceil((delta * Math.max(0.5, rFrom, rTo)) / SAMPLE_SPACING));
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      pushUnique(pts, polarToCanvas(rFrom + (rTo - rFrom) * u, a0 + dir * delta * u));
    }
    return;
  }

  if (op === '^') {
    const a0 = pointToCwAngle(from);
    const a1 = pointToCwAngle(to);
    const cwDist = repeatTwoPi(a1 - a0);
    const ccwDist = repeatTwoPi(a0 - a1);
    const dir: 1 | -1 = cwDist <= ccwDist ? 1 : -1;
    const rFrom = Math.hypot(from.x, from.y);
    const rTo = Math.hypot(to.x, to.y);
    if (Math.abs(rFrom - rTo) < 0.02 && rFrom > 0.1) {
      appendCanvasArc(pts, { x: 0, y: 0 }, (rFrom + rTo) * 0.5, a0, a1, dir, false);
    } else {
      const delta = Math.min(cwDist, ccwDist);
      const steps = Math.max(16, Math.ceil((delta * Math.max(0.3, rFrom, rTo)) / SAMPLE_SPACING));
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        pushUnique(pts, polarToCanvas(rFrom + (rTo - rFrom) * u, a0 + dir * delta * u));
      }
    }
    return;
  }

  if (op === 'v') {
    appendLine(pts, from, { x: 0, y: 0 });
    appendLine(pts, { x: 0, y: 0 }, to);
    return;
  }

  if (op === 'V' && midKey) {
    const mid = getKeyPosition(midKey);
    appendLine(pts, from, mid);
    appendLine(pts, mid, to);
    return;
  }

  if (op === 'p' || op === 'q') {
    const dir: 1 | -1 = op === 'q' ? 1 : -1;
    appendTangentLoop(pts, from, to, { x: 0, y: 0 }, MAJDATA_INNER_ORBIT_R, dir, 0);
    return;
  }

  if (op === 'pp' || op === 'qq') {
    const segPts = buildPpQqPoints(startKey, endKey, op === 'qq');
    for (const p of segPts) pushUnique(pts, p);
    return;
  }

  if (op === 'rp' || op === 'rq') {
    const revPts = buildPpQqPoints(endKey, startKey, op === 'rq').reverse();
    for (const p of revPts) pushUnique(pts, p);
    return;
  }

  if (op === 's' || op === 'z') {
    const aStart = pointToCwAngle(from);
    const side = op === 's' ? -1 : 1;
    const c1 = polarToCanvas(TAN_22_5, aStart + side * (Math.PI / 2));
    const c2 = polarToCanvas(TAN_22_5, aStart - side * (Math.PI / 2));
    appendLine(pts, from, c1);
    appendLine(pts, c1, c2);
    appendLine(pts, c2, to);
    return;
  }

  const pqM = op.match(/^([PQ])([0-9])$/);
  if (pqM) {
    const dir: 1 | -1 = pqM[1] === 'Q' ? 1 : -1;
    const cid = Number(pqM[2]);
    if (cid === 0) {
      appendTangentLoop(pts, from, to, { x: 0, y: 0 }, MAJDATA_INNER_ORBIT_R, dir, 0);
    } else if (cid === 9) {
      appendTangentLoop(pts, from, to, { x: 0, y: 0 }, 1.0, dir, 0);
    } else {
      const orb = scOrbit(cid);
      appendTangentLoop(pts, from, to, unityToCanvas(orb.cx, orb.cy), orb.r, dir, 0);
    }
    return;
  }

  appendLine(pts, from, to);
}

export function samplePolylineUniform(
  pts: Vec2[],
  step = MAJDATA_CHEVRON_STEP
): { samples: PolylineSample[]; totalLength: number } {
  if (pts.length < 2) return { samples: [], totalLength: 0 };
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + dist2(pts[i - 1], pts[i]));
  }
  const totalLength = cum[cum.length - 1];
  if (totalLength < 1e-4) return { samples: [], totalLength: 0 };

  const sampleAtDist = (targetD: number): PolylineSample => {
    const d = Math.max(0, Math.min(totalLength, targetD));
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-6, cum[hi] - cum[lo]);
    const t = (d - cum[lo]) / segLen;
    const x = pts[lo].x + (pts[hi].x - pts[lo].x) * t;
    const y = pts[lo].y + (pts[hi].y - pts[lo].y) * t;
    const angle = Math.atan2(pts[hi].y - pts[lo].y, pts[hi].x - pts[lo].x);
    return { x, y, angle, dist: d };
  };

  const count = Math.max(1, Math.round(totalLength / step) - 1);
  const samples: PolylineSample[] = [];
  for (let i = 0; i < count; i++) {
    const d = ((i + 1) / (count + 1)) * totalLength;
    samples.push(sampleAtDist(d));
  }
  return { samples, totalLength };
}

export function samplePointAtProgress(pts: Vec2[], progress: number): PolylineSample | null {
  if (pts.length < 2) return null;
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + dist2(pts[i - 1], pts[i]));
  }
  const total = cum[cum.length - 1];
  if (total < 1e-4) return null;
  const d = Math.max(0, Math.min(1, progress)) * total;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = Math.max(1e-6, cum[hi] - cum[lo]);
  const t = (d - cum[lo]) / segLen;
  return {
    x: pts[lo].x + (pts[hi].x - pts[lo].x) * t,
    y: pts[lo].y + (pts[hi].y - pts[lo].y) * t,
    angle: Math.atan2(pts[hi].y - pts[lo].y, pts[hi].x - pts[lo].x),
    dist: d,
  };
}

// =========================================================================
// 2. Simai / Alpha Slot Parser (with Backtick `` ` `` Pseudo-Each & Syntax Validation)
// =========================================================================

/** Split string by top-level `sep` ignoring `[...]`, KEEPING empty entries when `keepEmpty = true`. */
export function splitTopLevelDelim(str: string, sep: string, keepEmpty = false): string[] {
  const out: string[] = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    if (ch === sep && depth === 0) {
      if (keepEmpty || buf.length > 0) out.push(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (keepEmpty || buf.length > 0) out.push(buf);
  return out;
}

function isZeroDurationBracket(bracketContent: string): boolean {
  const s = bracketContent.trim();
  if (!s) return true;
  const colonM = s.match(/:([0-9]*\.?[0-9]+)$/);
  if (colonM) return Number(colonM[1]) <= 1e-9;
  const hashM = s.match(/##([0-9]*\.?[0-9]+)$/);
  if (hashM) return Number(hashM[1]) <= 1e-9;
  const numM = s.match(/^([0-9]*\.?[0-9]+)$/);
  if (numM) return Number(numM[1]) <= 1e-9;
  return false;
}

function isZeroWaitBracket(bracketContent: string): boolean {
  const s = bracketContent.trim();
  const dblHash = s.indexOf('##');
  if (dblHash === -1) return false;
  const waitVal = Number(s.slice(0, dblHash));
  return Number.isFinite(waitVal) && waitVal <= 1e-6;
}

function readNodeKeyAt(str: string, pos: number): { key: string; nextPos: number } | null {
  const rest = str.slice(pos);
  const touchM = rest.match(/^(?:[ABDE][1-8]|C[12]?)/i);
  if (touchM) {
    return { key: touchM[0].toUpperCase(), nextPos: pos + touchM[0].length };
  }
  const ringM = rest.match(/^([1-8])(d?)/i);
  if (ringM) {
    return {
      key: `${ringM[1]}${ringM[2].toLowerCase()}`,
      nextPos: pos + ringM[0].length,
    };
  }
  return null;
}

function parseSlideBranch(
  startKey: string,
  branchRaw: string
): {
  points: Vec2[];
  isWifi: boolean;
  wifiTargets?: [Vec2, Vec2, Vec2];
  isBreak: boolean;
  isZeroWait: boolean;
} {
  const firstBracket = branchRaw.match(/\[([^\]]+)\]/);
  const isZeroWait = firstBracket ? isZeroWaitBracket(firstBracket[1]) : false;
  // Strip `~[...]` and `[...]` while preserving trailing/interleaved `b` (`1-5[4:1]b` === `1-5b`)
  const stripped = branchRaw.replace(/~\[[^\]]*\]/g, '').replace(/\[[^\]]*\]/g, '');
  const isBreak = stripped.includes('b');
  const clean = stripped.replace(/[bxhf$!?@m]/g, '');

  const scPts = tryBuildSlideCodeBranch(startKey, clean);
  if (scPts && scPts.length >= 2) {
    return { points: scPts, isWifi: false, isBreak, isZeroWait };
  }

  const pts: Vec2[] = [];
  let curKey = startKey;
  let i = 0;

  while (i < clean.length) {
    const rest = clean.slice(i);

    if (rest[0] === 'K') {
      const nk = readNodeKeyAt(clean, i + 1);
      if (nk) {
        buildSlideSegmentPoints(pts, curKey, '-', nk.key);
        curKey = nk.key;
        i = nk.nextPos;
        continue;
      }
      i++;
      continue;
    }

    const opM = rest.match(/^(pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/);
    if (opM) {
      const op = opM[1];
      i += op.length;
      if (op === 'w') {
        const endN = readNodeKeyAt(clean, i);
        if (endN) {
          const leftK = stepRingKey(endN.key, -1);
          const rightK = stepRingKey(endN.key, 1);
          return {
            points: [getKeyPosition(startKey), getKeyPosition(endN.key)],
            isWifi: true,
            wifiTargets: [
              getKeyPosition(leftK),
              getKeyPosition(endN.key),
              getKeyPosition(rightK),
            ],
            isBreak,
            isZeroWait,
          };
        }
        break;
      }
      if (op === 'V') {
        const midN = readNodeKeyAt(clean, i);
        if (!midN) break;
        i = midN.nextPos;
        const endN = readNodeKeyAt(clean, i);
        if (!endN) break;
        i = endN.nextPos;
        buildSlideSegmentPoints(pts, curKey, 'V', endN.key, midN.key);
        curKey = endN.key;
        continue;
      }
      const endN = readNodeKeyAt(clean, i);
      if (!endN) break;
      i = endN.nextPos;
      buildSlideSegmentPoints(pts, curKey, op, endN.key);
      curKey = endN.key;
      continue;
    }

    const nextN = readNodeKeyAt(clean, i);
    if (nextN) {
      buildSlideSegmentPoints(pts, curKey, '-', nextN.key);
      curKey = nextN.key;
      i = nextN.nextPos;
      continue;
    }

    i++;
  }

  return { points: pts, isWifi: false, isBreak, isZeroWait };
}

/**
 * Validate user-entered custom Simai / Alpha slot text (no syntax highlighting, pure diagnostics).
 * Returns an empty array when syntax is valid.
 */
export function validateAriakeCustomInput(rawInput: string): string[] {
  const errors: string[] = [];
  const trimmed = rawInput
    .replace(/^\s*\/slide\s+/i, '')
    .replace(/\|\*[\s\S]*?\*\|/g, '')
    .replace(/\|\|[^\n]*/g, '')
    .replace(/<[A-Z][A-Z0-9_]*\*[^>\n]*>/g, '')
    .replace(/\([0-9]*\.?[0-9]+\)/g, '')
    .replace(/\{#?[0-9]*\.?[0-9]+\}/g, '')
    .replace(/[\r\n\t ]+/g, '')
    .replace(/,+$/g, '')
    .replace(/^,+/g, '');

  if (!trimmed) return [];

  // Check unmatched brackets
  let brD = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '[') brD++;
    else if (trimmed[i] === ']') {
      brD--;
      if (brD < 0) {
        errors.push('存在多余的右括号 ]');
        break;
      }
    }
  }
  if (brD > 0) errors.push('存在未闭合的时值括号 [');

  // Check comma inside single slot
  let topDepth = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '[') topDepth++;
    else if (trimmed[i] === ']' && topDepth > 0) topDepth--;
    else if (trimmed[i] === ',' && topDepth === 0) {
      errors.push('自定义渲染仅接受单个槽位，请勿在中间使用逗号 ,');
      break;
    }
  }

  const pseudoGroups = splitTopLevelDelim(trimmed, '`', false);
  for (const grp of pseudoGroups) {
    const rawTokens = splitTopLevelDelim(grp, '/', false);
    for (const rawTok of rawTokens) {
      const tok = rawTok.replace(/~\[[^\]]*\]/g, '');
      if (!tok) continue;

      // Reject >2 bare digits like `123`
      if (/^[1-8]{3,}$/.test(tok)) {
        errors.push(`非法多押简写「${rawTok}」：省略 / 仅支持双押（如 12）`);
        continue;
      }
      if (/^[1-8]{2}$/.test(tok)) continue;

      const headNode = readNodeKeyAt(tok, 0);
      if (!headNode) {
        errors.push(`无法识别的音符起始键位「${rawTok}」`);
        continue;
      }

      let pos = headNode.nextPos;
      while (pos < tok.length && /[bxhf$!?@m]/.test(tok[pos])) pos++;
      const remainder = tok.slice(pos);

      const startsSlideOp = /^(?:pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/.test(remainder);
      if (startsSlideOp) {
        const branches = splitTopLevelDelim(remainder, '*', false);
        if (branches.length === 0) {
          errors.push(`星星「${rawTok}」缺少路径`);
          continue;
        }
        for (const br of branches) {
          // Validate duration brackets syntax if present
          const brackets = Array.from(br.matchAll(/\[([^\]]*)\]/g));
          for (const bm of brackets) {
            const inner = bm[1].trim();
            if (
              !inner ||
              !/^(?:[0-9]*\.?[0-9]+##)?(?:[0-9]*\.?[0-9]+#)?(?:[0-9]*\.?[0-9]+:[0-9]*\.?[0-9]+|[0-9]*\.?[0-9]+)$/.test(
                inner
              )
            ) {
              errors.push(`星星「${rawTok}」中的时值格式无效：[${inner}]`);
            }
          }

          const stripped = br.replace(/\[[^\]]*\]/g, '');
          const clean = stripped.replace(/[bxhf$!?@m]/g, '');
          if (!clean) {
            errors.push(`星星「${rawTok}」分支路径为空`);
            continue;
          }

          // SlideCode branch validation
          if (/[PQ][0-9]/.test(clean) && !/[-<>^vVszwpq]/.test(clean)) {
            const scPts = tryBuildSlideCodeBranch(headNode.key, clean);
            if (!scPts || scPts.length < 2) {
              errors.push(`SlideCode 路径「${rawTok}」几何无效或缺少终点`);
            }
            continue;
          }

          let curKey = headNode.key;
          let i = 0;
          let segCount = 0;
          while (i < clean.length) {
            const rest = clean.slice(i);
            const opM = rest.match(/^(pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/);
            if (!opM) {
              errors.push(`星星「${rawTok}」中存在无法识别的符号「${rest.slice(0, 6)}」`);
              break;
            }
            const op = opM[1];
            i += op.length;
            segCount++;

            if (op === 'V') {
              const midN = readNodeKeyAt(clean, i);
              if (!midN) {
                errors.push(`大 V 星星「${rawTok}」缺少拐点键位`);
                break;
              }
              i = midN.nextPos;
              const endN = readNodeKeyAt(clean, i);
              if (!endN) {
                errors.push(`大 V 星星「${rawTok}」缺少终点键位`);
                break;
              }
              i = endN.nextPos;
              const sM = curKey.match(/^([1-8])$/);
              const mM = midN.key.match(/^([1-8])$/);
              if (sM && mM) {
                const diff = Math.min(
                  (Number(mM[1]) - Number(sM[1]) + 8) % 8,
                  (Number(sM[1]) - Number(mM[1]) + 8) % 8
                );
                if (diff !== 2) {
                  errors.push(`大 V 星星「${rawTok}」拐点 ${midN.key} 须与起点 ${curKey} 相隔 2 键`);
                }
              }
              if (endN.key === curKey || endN.key === midN.key) {
                errors.push(`大 V 星星「${rawTok}」终点不能与起点或拐点重合`);
              }
              curKey = endN.key;
              continue;
            }

            const endN = readNodeKeyAt(clean, i);
            if (!endN) {
              errors.push(`星星「${rawTok}」运算符「${op}」后缺少终点键位`);
              break;
            }
            i = endN.nextPos;

            // Validate standard ring-to-ring constraints
            const sRing = curKey.match(/^([1-8])$/);
            const eRing = endN.key.match(/^([1-8])$/);
            if (sRing && eRing) {
              const sk = Number(sRing[1]);
              const ek = Number(eRing[1]);
              const diff = Math.min((ek - sk + 8) % 8, (sk - ek + 8) % 8);
              if (op === '-' && diff < 2) {
                errors.push(`直线星星 ${curKey}-${endN.key} 起终点距离过近（须相隔至少 2 键）`);
              } else if (op === '^' && (diff === 0 || diff === 4)) {
                errors.push(`短弧星星 ${curKey}^${endN.key} 不能同键或正对键`);
              } else if (op === 'v' && diff === 0) {
                errors.push(`折线星星 ${curKey}v${endN.key} 不能起终点重合`);
              } else if ((op === 's' || op === 'z' || op === 'w') && diff !== 4) {
                errors.push(
                  `${op === 'w' ? 'Wifi' : '闪电'}星星 ${curKey}${op}${endN.key} 终点须为正对键 ${((sk + 3) % 8) + 1}`
                );
              }
            }
            if (op === 'w' && i < clean.length) {
              errors.push(`Wifi 星星「${rawTok}」不能在 w 之后继续拼接路径`);
              break;
            }
            curKey = endN.key;
          }
          if (segCount === 0) {
            errors.push(`星星「${rawTok}」未包含有效路径`);
          }
        }
        continue;
      }

      // Non-slide note: validate remaining characters are only legal modifiers & optional `[dur]`
      const restAll = tok.slice(headNode.nextPos);
      const restNoDur = restAll.replace(/\[[^\]]*\]/g, '');
      const isTouch = /^(?:[ABDE][1-8]|C[12]?)$/i.test(headNode.key);
      if (isTouch) {
        if (/[^hfbm]/.test(restNoDur)) {
          errors.push(`Touch 音符「${rawTok}」包含非法修饰符`);
        }
      } else {
        if (/[^hbxm$f]/.test(restNoDur)) {
          errors.push(`音符「${rawTok}」包含非法字符「${restNoDur.replace(/[hbxm$f]/g, '')}」`);
        }
      }
    }
  }

  return Array.from(new Set(errors));
}

/**
 * Parse arbitrary Simai/Alpha slot text with full support for:
 * - Backtick `` ` `` pseudo-each rule (`1/2`5` -> 1,2 Each, 5 Single; `1`2/5`6` -> 2,5 Each, 1,6 Single!)
 * - Modifiers before or after `[...]` (`1-5[4:1]b` === `1-5b`, `1h[4:1]b` === `1bh[4:1]`)
 * - Tap, Hold, Touch, TouchHold, Star, Slide, Wifi, SlideCode, D/d-zone
 */
export function parseAriakeSlot(rawInput: string): ParsedAriakeSlot {
  const result: ParsedAriakeSlot = {
    taps: [],
    holds: [],
    touches: [],
    slides: [],
  };

  const text = rawInput
    .replace(/^\s*\/slide\s+/i, '')
    .replace(/\|\*[\s\S]*?\*\|/g, '')
    .replace(/\|\|[^\n]*/g, '')
    .replace(/<[A-Z][A-Z0-9_]*\*[^>\n]*>/g, '')
    .replace(/\([0-9]*\.?[0-9]+\)/g, '')
    .replace(/\{#?[0-9]*\.?[0-9]+\}/g, '')
    .replace(/[\r\n\t ]+/g, '')
    .replace(/,+$/g, '')
    .replace(/^,+/g, '');

  if (!text) return result;

  // Split by backtick `` ` `` FIRST: Each is computed strictly WITHIN each backtick group!
  const pseudoGroups = splitTopLevelDelim(text, '`', false);

  for (const grp of pseudoGroups) {
    const rawTokens = splitTopLevelDelim(grp, '/', false);
    const tokens: string[] = [];
    for (const tok of rawTokens) {
      if (/^[1-8]{2}$/.test(tok)) {
        tokens.push(tok[0], tok[1]);
      } else {
        tokens.push(tok);
      }
    }

    const grpTaps: ParsedTapNote[] = [];
    const grpHolds: ParsedHoldNote[] = [];
    const grpTouches: ParsedTouchNote[] = [];
    const grpSlides: ParsedSlideTrack[] = [];

    for (const rawTok of tokens) {
      const tok = rawTok.replace(/~\[[^\]]*\]/g, '');
      if (!tok) continue;

      const headNode = readNodeKeyAt(tok, 0);
      if (!headNode) continue;

      let posAfterHead = headNode.nextPos;
      let headFlags = '';
      while (posAfterHead < tok.length && /[bxhf$!?@m]/.test(tok[posAfterHead])) {
        headFlags += tok[posAfterHead++];
      }
      const remainder = tok.slice(posAfterHead);
      const startsSlideOp = /^(?:pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/.test(remainder);

      if (startsSlideOp) {
        const isHeadless = headFlags.includes('?') || headFlags.includes('!');
        const isStarHeadBreak = headFlags.includes('b');
        const isEx = headFlags.includes('x');
        const isExplicitDouble = headFlags.includes('$$');

        const branches = splitTopLevelDelim(remainder, '*', false);
        const isMultiBranch = branches.length >= 2;

        for (let bi = 0; bi < branches.length; bi++) {
          const bStr = branches[bi];
          const parsedB = parseSlideBranch(headNode.key, bStr);
          if (parsedB.points.length >= 2 || parsedB.isWifi) {
            grpSlides.push({
              startKey: headNode.key,
              isEach: false, // filled below per group
              isBreak: parsedB.isBreak,
              isEx,
              isHeadless: isHeadless || bi > 0,
              isDoubleStar: isExplicitDouble || isMultiBranch,
              isStarHeadBreak,
              isWifi: parsedB.isWifi,
              wifiTargets: parsedB.wifiTargets,
              startPoint: getKeyPosition(headNode.key),
              points: parsedB.points,
              isZeroWait: parsedB.isZeroWait,
            });
          }
        }
        continue;
      }

      if (/^(?:[ABDE][1-8]|C[12]?)$/i.test(headNode.key)) {
        const restAll = tok.slice(headNode.nextPos);
        const flagsNoDur = restAll.replace(/\[[^\]]*\]/g, '');
        grpTouches.push({
          key: headNode.key,
          point: getKeyPosition(headNode.key),
          isEach: false,
          isBreak: flagsNoDur.includes('b'),
          isMine: flagsNoDur.includes('m'),
          hasFirework: flagsNoDur.includes('f'),
          isTouchHold: flagsNoDur.includes('h'),
        });
        continue;
      }

      const restAll = tok.slice(headNode.nextPos);
      const flagsNoDur = restAll.replace(/\[[^\]]*\]/g, '');
      if (flagsNoDur.includes('h')) {
        const durM = restAll.match(/\[([^\]]+)\]/);
        const isLongHold = Boolean(durM && !isZeroDurationBracket(durM[1]));
        grpHolds.push({
          key: headNode.key,
          point: getKeyPosition(headNode.key),
          angleRad: ringKeyAngleRad(headNode.key),
          isEach: false,
          isBreak: flagsNoDur.includes('b'),
          isEx: flagsNoDur.includes('x'),
          isMine: flagsNoDur.includes('m'),
          isLongHold,
          headRadius: ARIAKE_JUDGE_RADIUS,
          tailRadius: isLongHold ? ARIAKE_SPAWN_RADIUS : ARIAKE_JUDGE_RADIUS,
        });
        continue;
      }

      grpTaps.push({
        key: headNode.key,
        point: getKeyPosition(headNode.key),
        angleRad: ringKeyAngleRad(headNode.key),
        isEach: false,
        isBreak: flagsNoDur.includes('b'),
        isEx: flagsNoDur.includes('x'),
        isMine: flagsNoDur.includes('m'),
        isStarTap: flagsNoDur.includes('$'),
        isDoubleStar: flagsNoDur.includes('$$'),
        radius: ARIAKE_JUDGE_RADIUS,
        scale: 1,
      });
    }

    // Compute Each strictly within THIS backtick sub-group:
    // - Slides: Each when >= 2 slide paths in this sub-group
    // - Non-slide notes (Tap/Hold/Touch/Star heads): Each when total notes in this sub-group >= 2
    const grpIsSlideEach = grpSlides.length >= 2;
    const grpTotalNotes =
      grpTaps.length +
      grpHolds.length +
      grpTouches.length +
      grpSlides.filter((s) => !s.isHeadless).length;
    const grpIsNoteEach = grpTotalNotes >= 2;

    for (const s of grpSlides) {
      s.isEach = grpIsSlideEach;
      result.slides.push(s);
    }
    for (const t of grpTaps) {
      t.isEach = grpIsNoteEach;
      result.taps.push(t);
    }
    for (const h of grpHolds) {
      h.isEach = grpIsNoteEach;
      result.holds.push(h);
    }
    for (const tc of grpTouches) {
      tc.isEach = grpIsNoteEach;
      result.touches.push(tc);
    }
  }

  return result;
}

// =========================================================================
// 3. Random Valid Slide Generator ("审丑积累" / "审丑积累 fes")
// =========================================================================

const BASIC_OPS = ['-', '<', '>', '^', 'v', 'V', 'p', 'q', 'pp', 'qq', 's', 'z', 'w'] as const;

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function generateValidSegment(
  startKey: number,
  allowWifi: boolean
): { segText: string; endKey: number; isWifi: boolean } {
  const pool = allowWifi ? BASIC_OPS : BASIC_OPS.filter((o) => o !== 'w');
  const op = pickRandom(pool);

  if (op === 's' || op === 'z' || op === 'w') {
    const endKey = ((startKey - 1 + 4) % 8) + 1;
    return { segText: `${op}${endKey}`, endKey, isWifi: op === 'w' };
  }
  if (op === 'V') {
    const dir = Math.random() < 0.5 ? 2 : -2;
    const midKey = ((((startKey - 1 + dir) % 8) + 8) % 8) + 1;
    const candidates: number[] = [];
    for (let k = 1; k <= 8; k++) {
      if (k !== startKey && k !== midKey) {
        const diffMid = Math.min((k - midKey + 8) % 8, (midKey - k + 8) % 8);
        if (diffMid >= 2) candidates.push(k);
      }
    }
    const endKey = pickRandom(candidates);
    return { segText: `V${midKey}${endKey}`, endKey, isWifi: false };
  }
  if (op === '-') {
    const candidates: number[] = [];
    for (let k = 1; k <= 8; k++) {
      const diff = Math.min((k - startKey + 8) % 8, (startKey - k + 8) % 8);
      if (diff >= 2) candidates.push(k);
    }
    const endKey = pickRandom(candidates);
    return { segText: `-${endKey}`, endKey, isWifi: false };
  }
  if (op === '^') {
    const candidates: number[] = [];
    for (let k = 1; k <= 8; k++) {
      const diff = Math.min((k - startKey + 8) % 8, (startKey - k + 8) % 8);
      if (diff >= 1 && diff <= 3) candidates.push(k);
    }
    const endKey = pickRandom(candidates);
    return { segText: `^${endKey}`, endKey, isWifi: false };
  }
  if (op === 'v') {
    const candidates: number[] = [];
    for (let k = 1; k <= 8; k++) {
      if (k !== startKey) candidates.push(k);
    }
    const endKey = pickRandom(candidates);
    return { segText: `v${endKey}`, endKey, isWifi: false };
  }
  const endKey = randInt(1, 8);
  return { segText: `${op}${endKey}`, endKey, isWifi: false };
}

/**
 * Canonicalize a slide pattern for cross-chart matching:
 * - Strips head-only modifiers (`?`, `!`, `x`, `$`, head `b`), because matching depends ONLY on
 *   slide path + Single / Each / Break of the slide body itself.
 * - PRESERVES slide body `b` (`1-5b` and `1-5[4:1]b` -> `1-5b`, distinct from `1-5`).
 */
export function canonicalizeSlidePatternKey(code: string): string {
  const noDur = code
    .replace(/~\[[^\]]*\]/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '');
  const tokens = splitTopLevelDelim(noDur, '/', false);
  const normToks: string[] = [];
  for (const tok of tokens) {
    const m = tok.match(/^([1-8]d?|[ABDE][1-8]|C[12]?)([bxhf$!?@m]*)(.*)$/i);
    if (!m) continue;
    const headKey = m[1];
    const body = m[3];
    const branches = splitTopLevelDelim(body, '*', false);
    const normBranches = branches
      .map((br) => {
        const hasBreak = br.includes('b');
        const cleanGeom = br.replace(/[bxhf$!?@m]/g, '');
        return hasBreak ? `${cleanGeom}b` : cleanGeom;
      })
      .filter(Boolean)
      .sort();
    if (normBranches.length > 0) {
      normToks.push(`${headKey}${normBranches.join('*')}`);
    }
  }
  return normToks.sort().join('/');
}

export function generateRandomStandardEachSlide(): { displayCode: string; canonicalKey: string } {
  const k1 = randInt(1, 8);
  const k2 = randInt(1, 8);
  const s1 = generateValidSegment(k1, true);
  let s2 = generateValidSegment(k2, true);
  let guard = 0;
  while (k1 === k2 && s1.segText === s2.segText && guard < 10) {
    s2 = generateValidSegment(k2, true);
    guard++;
  }
  const displayCode =
    k1 === k2 ? `${k1}${s1.segText}*${s2.segText}` : `${k1}${s1.segText}/${k2}${s2.segText}`;
  return {
    displayCode,
    canonicalKey: canonicalizeSlidePatternKey(displayCode),
  };
}

export function generateRandomFesSlide(): { displayCode: string; canonicalKey: string } {
  const startKey = randInt(1, 8);
  const segCount = randInt(2, 10);
  let curKey = startKey;
  let body = `${startKey}`;
  for (let i = 0; i < segCount; i++) {
    const isLast = i === segCount - 1;
    const seg = generateValidSegment(curKey, isLast);
    body += seg.segText;
    curKey = seg.endKey;
    if (seg.isWifi) break;
  }
  return {
    displayCode: body,
    canonicalKey: canonicalizeSlidePatternKey(body),
  };
}

// =========================================================================
// 4. Exact MajdataViewAlpha Nearby Slides & Nearby Notes Scene Extractor
// =========================================================================

export function parseSimaiSingleDuration(expr: string, bpm: number): number {
  const s = expr.trim();
  const colonM = s.match(/^([0-9]*\.?[0-9]+):([0-9]*\.?[0-9]+)$/);
  if (colonM) {
    const den = Number(colonM[1]);
    const num = Number(colonM[2]);
    if (den > 0 && num >= 0) return (240 / Math.max(1, bpm)) * (num / den);
  }
  const num = Number(s);
  return Number.isFinite(num) && num >= 0 ? num : 60 / Math.max(1, bpm);
}

/**
 * Parse a slide's `[...]` timing bracket(s) into exact wait duration (`waitSec`) and total slide
 * travel duration (`durSec`). Supports multi-bracket connected slides (`1-5[8:1]-8[8:1]`).
 */
export function parseSimaiSlideBranchTiming(
  branchRaw: string,
  curBpm: number
): { waitSec: number; durSec: number } {
  const brackets = Array.from(branchRaw.matchAll(/\[([^\]]+)\]/g)).map((m) => m[1].trim());
  const defaultWait = 60 / Math.max(1, curBpm);
  if (brackets.length === 0) {
    return { waitSec: defaultWait, durSec: defaultWait };
  }

  let waitSec = defaultWait;
  let totalDur = 0;

  for (let i = 0; i < brackets.length; i++) {
    const s = brackets[i];
    const dblHash = s.indexOf('##');
    if (dblHash !== -1) {
      const waitVal = Number(s.slice(0, dblHash));
      if (i === 0 && Number.isFinite(waitVal) && waitVal >= 0) {
        waitSec = waitVal;
      }
      const rhs = s.slice(dblHash + 2).trim();
      const rhsHash = rhs.indexOf('#');
      if (rhsHash !== -1) {
        const bVal = Number(rhs.slice(0, rhsHash));
        const effBpm = Number.isFinite(bVal) && bVal > 0 ? bVal : curBpm;
        totalDur += parseSimaiSingleDuration(rhs.slice(rhsHash + 1), effBpm);
      } else {
        totalDur += parseSimaiSingleDuration(rhs, curBpm);
      }
      continue;
    }

    const singleHash = s.indexOf('#');
    if (singleHash !== -1) {
      const bVal = Number(s.slice(0, singleHash));
      const effBpm = Number.isFinite(bVal) && bVal > 0 ? bVal : curBpm;
      if (i === 0) waitSec = 60 / effBpm;
      totalDur += parseSimaiSingleDuration(s.slice(singleHash + 1), effBpm);
      continue;
    }

    totalDur += parseSimaiSingleDuration(s, curBpm);
  }

  return { waitSec, durSec: Math.max(0.01, totalDur) };
}

export function sliceInoteUntilEndMarker(rawInote: string): string {
  const s = rawInote
    .replace(/\|\*[\s\S]*?\*\|/g, '')
    .replace(/\|\|[^\n]*/g, '')
    .replace(/<[A-Z][A-Z0-9_]*\*[^>\n]*>/g, '');

  let brD = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '[') {
      brD++;
      continue;
    }
    if (ch === ']' && brD > 0) {
      brD--;
      continue;
    }
    if (brD === 0 && ch === 'E') {
      const next = s[i + 1] ?? '';
      if (!/[0-9A-Za-z_]/.test(next)) {
        return s.slice(0, i);
      }
    }
  }
  return s;
}

interface TimedSlideEv {
  slotIndex: number;
  hitTimeSec: number;
  startTimeSec: number;
  endTimeSec: number;
  track: ParsedSlideTrack;
}

interface TimedTapEv {
  slotIndex: number;
  hitTimeSec: number;
  note: ParsedTapNote;
}

interface TimedHoldEv {
  slotIndex: number;
  hitTimeSec: number;
  endTimeSec: number;
  note: ParsedHoldNote;
}

interface TimedTouchEv {
  slotIndex: number;
  hitTimeSec: number;
  endTimeSec: number;
  note: ParsedTouchNote;
}

/**
 * Given a raw `maidata.txt`, difficulty index `1..7`, and target slot index:
 * Computes ALL nearby slides AND (when `includeNearbyNotes = true`) ALL visible notes
 * on screen at the target slide's **exact launch moment** (`targetLaunchTimeSec = hitTime + waitSec`)
 * under MajdataViewAlpha default speeds (`noteSpeed = 7.5 -> 12.3776 u/s`, `touchSpeed = 7.5`).
 */
export function extractNearbySceneFromMaidata(
  maidataRaw: string,
  diffIdx: number,
  targetSlotIndex: number,
  includeNearbyNotes = false
): NearbySceneResult {
  const empty: NearbySceneResult = {
    targetHitTimeSec: 0,
    targetLaunchTimeSec: 0,
    nearbySlides: [],
    nearbyTaps: [],
    nearbyHolds: [],
    nearbyTouches: [],
  };

  const text = maidataRaw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n');
  const key = `&inote_${diffIdx}=`;
  let firstOffset = 0;
  let inote = '';
  let collecting = false;
  for (const line of lines) {
    if (line.toLowerCase().startsWith('&first=')) {
      const v = Number(line.slice(7).trim());
      if (Number.isFinite(v)) firstOffset = v;
    }
    if (line.toLowerCase().startsWith(key)) {
      collecting = true;
      inote += line.slice(key.length) + '\n';
    } else if (collecting) {
      if (line.startsWith('&')) break;
      inote += line + '\n';
    }
  }
  if (!inote.trim()) return empty;

  const cleaned = sliceInoteUntilEndMarker(inote).replace(/@\*|\*@/g, '');
  // CRITICAL: keep empty slots so timing & slot indices match maidata.txt 1:1!
  const rawSlots = splitTopLevelDelim(cleaned, ',', true);

  let curBpm = 120;
  let curDiv = 4;
  let curFixedSec: number | null = null;
  let curTimeSec = firstOffset;

  let targetHitTimeSec = firstOffset;
  let targetLaunchTimeSec = firstOffset;
  let foundTargetLaunch = false;

  const slideEvents: TimedSlideEv[] = [];
  const tapEvents: TimedTapEv[] = [];
  const holdEvents: TimedHoldEv[] = [];
  const touchEvents: TimedTouchEv[] = [];

  for (let idx = 0; idx < rawSlots.length; idx++) {
    let s = rawSlots[idx].replace(/[\r\n\t ]+/g, '');
    s = s.replace(/@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)/g, '');
    if (s.startsWith('@')) s = s.slice(1);

    while (true) {
      const bpmM = s.match(/^\(([0-9]*\.?[0-9]+)\)/);
      if (bpmM) {
        const v = Number(bpmM[1]);
        if (Number.isFinite(v) && v > 0) curBpm = v;
        s = s.slice(bpmM[0].length);
        continue;
      }
      const divM = s.match(/^\{(#?)([0-9]*\.?[0-9]+)\}/);
      if (divM) {
        const v = Number(divM[2]);
        if (Number.isFinite(v) && v > 0) {
          if (divM[1] === '#') curFixedSec = v;
          else {
            curFixedSec = null;
            curDiv = v;
          }
        }
        s = s.slice(divM[0].length);
        continue;
      }
      break;
    }
    s = s.replace(/\([0-9]*\.?[0-9]+\)/g, '').replace(/\{#?[0-9]*\.?[0-9]+\}/g, '');

    if (idx === targetSlotIndex) {
      targetHitTimeSec = curTimeSec;
    }

    if (s) {
      const pseudoGroups = splitTopLevelDelim(s, '`', false);
      for (let gIdx = 0; gIdx < pseudoGroups.length; gIdx++) {
        // Simai backtick pseudo-each offset is ~1 frame (1/60s ≈ 0.0167s)
        const groupTime = curTimeSec + gIdx * (1 / 60);
        const grp = pseudoGroups[gIdx];
        const parsedGrp = parseAriakeSlot(grp);

        // Extract per-branch slide timing from raw tokens in this backtick group
        if (parsedGrp.slides.length > 0) {
          const rawToks = splitTopLevelDelim(grp, '/', false);
          const branchTimings: Array<{ waitSec: number; durSec: number }> = [];
          for (const rt of rawToks) {
            const cleanRt = rt.replace(/~\[[^\]]*\]/g, '');
            const hm = cleanRt.match(/^([1-8]d?|[ABDE][1-8]|C[12]?)([bxhf$!?@m]*)(.*)$/i);
            if (!hm) continue;
            const rem = hm[3];
            if (!/^(?:pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/.test(rem)) continue;
            const brs = splitTopLevelDelim(rem, '*', false);
            for (const b of brs) {
              branchTimings.push(parseSimaiSlideBranchTiming(b, curBpm));
            }
          }

          for (let si = 0; si < parsedGrp.slides.length; si++) {
            const sl = parsedGrp.slides[si];
            const tm = branchTimings[si] ?? {
              waitSec: 60 / Math.max(1, curBpm),
              durSec: 60 / Math.max(1, curBpm),
            };
            const launchSec = groupTime + tm.waitSec;

            if (idx === targetSlotIndex) {
              if (!foundTargetLaunch) {
                targetLaunchTimeSec = launchSec;
                foundTargetLaunch = true;
              }
            } else {
              slideEvents.push({
                slotIndex: idx,
                hitTimeSec: groupTime,
                startTimeSec: launchSec,
                endTimeSec: launchSec + tm.durSec,
                track: sl,
              });
            }

            // Star head of any slide (including other slides) is also a flying ring note if not headless
            if (includeNearbyNotes && !sl.isHeadless) {
              tapEvents.push({
                slotIndex: idx,
                hitTimeSec: groupTime,
                note: {
                  key: sl.startKey,
                  point: sl.startPoint,
                  angleRad: ringKeyAngleRad(sl.startKey),
                  isEach: sl.isEach || parsedGrp.taps.length + parsedGrp.holds.length + parsedGrp.touches.length > 0,
                  isBreak: sl.isStarHeadBreak,
                  isEx: sl.isEx,
                  isMine: false,
                  isStarTap: true,
                  isDoubleStar: sl.isDoubleStar,
                },
              });
            }
          }
        }

        if (includeNearbyNotes) {
          for (const t of parsedGrp.taps) {
            tapEvents.push({ slotIndex: idx, hitTimeSec: groupTime, note: t });
          }

          if (parsedGrp.holds.length > 0 || parsedGrp.touches.length > 0) {
            // Match hold / touchHold duration brackets from raw tokens
            const rawToks = splitTopLevelDelim(grp, '/', false);
            let hIdx = 0;
            let tcIdx = 0;
            for (const rt of rawToks) {
              const cleanRt = rt.replace(/~\[[^\]]*\]/g, '');
              if (/^[1-8]{2}$/.test(cleanRt)) continue;
              const hm = cleanRt.match(/^([1-8]d?|[ABDE][1-8]|C[12]?)(.*)$/i);
              if (!hm) continue;
              const k = hm[1];
              const rem = hm[2];
              const remNoDur = rem.replace(/\[[^\]]*\]/g, '');
              const brM = rem.match(/\[([^\]]+)\]/);
              const isSlide = /^[bxhf$!?@m]*(?:pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/.test(rem);
              if (isSlide) continue;

              const durSec = brM ? parseSimaiSingleDuration(brM[1], curBpm) : 0;

              if (/^(?:[ABDE][1-8]|C[12]?)$/i.test(k)) {
                const tc = parsedGrp.touches[tcIdx++];
                if (tc) {
                  touchEvents.push({
                    slotIndex: idx,
                    hitTimeSec: groupTime,
                    endTimeSec: groupTime + (tc.isTouchHold ? durSec : 0),
                    note: tc,
                  });
                }
              } else if (remNoDur.includes('h')) {
                const h = parsedGrp.holds[hIdx++];
                if (h) {
                  holdEvents.push({
                    slotIndex: idx,
                    hitTimeSec: groupTime,
                    endTimeSec: groupTime + durSec,
                    note: h,
                  });
                }
              }
            }
          }
        }
      }
    }

    const stepSec = curFixedSec !== null ? curFixedSec : 240 / (curBpm * curDiv);
    curTimeSec += stepSec;
  }

  if (!foundTargetLaunch) {
    targetLaunchTimeSec = targetHitTimeSec + 60 / Math.max(1, curBpm);
  }

  const refT = targetLaunchTimeSec;
  const nearbySlides: ParsedSlideTrack[] = [];

  for (const ev of slideEvents) {
    const fadeLead = ev.track.isWifi
      ? 3.0 / DEFAULT_VIEW_NOTE_SPEED
      : 3.926913 / DEFAULT_VIEW_NOTE_SPEED;
    const appearTime = ev.hitTimeSec - fadeLead;
    if (refT < appearTime || refT >= ev.endTimeSec - 1e-4) continue;

    const color: NoteColorKind = ev.track.isBreak
      ? 'break'
      : ev.track.isEach
      ? 'each'
      : 'normal';

    if (refT < ev.hitTimeSec) {
      // Exact SlideDrop.cs: track fades in continuously from appearTime to hitTimeSec; NO guide star yet!
      const alpha = Math.max(
        0.08,
        Math.min(1, (refT - appearTime) / Math.max(1e-4, fadeLead))
      );
      nearbySlides.push({
        ...ev.track,
        alpha,
        motionProgress: undefined,
        guideStarAlpha: undefined,
        forceColor: color,
      });
    } else if (refT < ev.startTimeSec) {
      // Exact SlideDrop.cs: track at full alpha 1, guide star fades in at head scaling 0.5 -> 1.5!
      const waitSpan = Math.max(1e-4, ev.startTimeSec - ev.hitTimeSec);
      const starAlpha = Math.max(0, Math.min(1, (refT - ev.hitTimeSec) / waitSpan));
      nearbySlides.push({
        ...ev.track,
        alpha: 0.92,
        motionProgress: 0,
        guideStarAlpha: starAlpha,
        guideStarScale: starAlpha + 0.5,
        forceColor: color,
      });
    } else {
      // Currently sliding! Already-traversed chevrons semi-transparent, guide star at scale 1.5!
      const progress = Math.max(
        0,
        Math.min(1, (refT - ev.startTimeSec) / Math.max(1e-4, ev.endTimeSec - ev.startTimeSec))
      );
      nearbySlides.push({
        ...ev.track,
        alpha: 0.92,
        motionProgress: progress,
        guideStarAlpha: 1,
        guideStarScale: 1.5,
        forceColor: color,
      });
    }
  }

  const nearbyTaps: ParsedTapNote[] = [];
  const nearbyHolds: ParsedHoldNote[] = [];
  const nearbyTouches: ParsedTouchNote[] = [];

  if (includeNearbyNotes) {
    // 1. Ring Taps & Star Heads visible at `refT`
    for (const ev of tapEvents) {
      if (refT > ev.hitTimeSec + 0.002) continue;
      const rRaw = ARIAKE_JUDGE_RADIUS - (ev.hitTimeSec - refT) * DEFAULT_VIEW_NOTE_SPEED;
      if (rRaw < ARIAKE_APPEAR_RADIUS) continue;
      if (rRaw < ARIAKE_SPAWN_RADIUS) {
        const scale = Math.max(0.05, (rRaw - ARIAKE_APPEAR_RADIUS) / ARIAKE_SPAWN_SCALE_DIST);
        nearbyTaps.push({
          ...ev.note,
          radius: ARIAKE_SPAWN_RADIUS,
          scale,
          alpha: 1,
        });
      } else {
        nearbyTaps.push({
          ...ev.note,
          radius: Math.min(ARIAKE_JUDGE_RADIUS, rRaw),
          scale: 1,
          alpha: 1,
        });
      }
    }

    // 2. Ring Holds visible at `refT`
    for (const ev of holdEvents) {
      if (refT > ev.endTimeSec + 0.002) continue;
      const headRaw = ARIAKE_JUDGE_RADIUS - (ev.hitTimeSec - refT) * DEFAULT_VIEW_NOTE_SPEED;
      if (headRaw < ARIAKE_APPEAR_RADIUS) continue;

      if (headRaw < ARIAKE_SPAWN_RADIUS) {
        // Hold head still scaling in at SPAWN
        const scale = Math.max(0.05, (headRaw - ARIAKE_APPEAR_RADIUS) / ARIAKE_SPAWN_SCALE_DIST);
        nearbyHolds.push({
          ...ev.note,
          isLongHold: false,
          headRadius: ARIAKE_SPAWN_RADIUS,
          tailRadius: ARIAKE_SPAWN_RADIUS,
          scale,
          alpha: 1,
        });
      } else {
        const headR = refT >= ev.hitTimeSec ? ARIAKE_JUDGE_RADIUS : Math.min(ARIAKE_JUDGE_RADIUS, headRaw);
        const tailRaw = ARIAKE_JUDGE_RADIUS - (ev.endTimeSec - refT) * DEFAULT_VIEW_NOTE_SPEED;
        const tailR =
          ev.endTimeSec <= ev.hitTimeSec + 1e-4
            ? headR
            : Math.max(ARIAKE_SPAWN_RADIUS, Math.min(headR, tailRaw));
        nearbyHolds.push({
          ...ev.note,
          isLongHold: headR - tailR > 0.02,
          headRadius: headR,
          tailRadius: tailR,
          scale: 1,
          alpha: 1,
        });
      }
    }

    // 3. Touches & TouchHolds visible at `refT` (exact TouchDrop.cs / TouchHoldDrop.cs formula!)
    const wholeDur = DEFAULT_VIEW_TOUCH_DURATION;
    const moveDur = 0.8 * wholeDur;
    const displayDur = 0.2 * wholeDur;

    for (const ev of touchEvents) {
      const expireTime = ev.note.isTouchHold ? ev.endTimeSec + 0.002 : ev.hitTimeSec + 0.002;
      if (refT > expireTime) continue;
      const timing = refT - ev.hitTimeSec; // negative before hit, >=0 during hold
      if (-timing > wholeDur) continue;

      let alpha = 1;
      if (-timing > moveDur) {
        alpha = Math.max(0.05, Math.min(1, (wholeDur + timing) / displayDur));
      }
      const effTiming = Math.min(0, timing);
      const pow = -Math.exp(8 * ((effTiming * 0.4) / moveDur) - 0.85) + 0.42;
      const openDistance = Math.max(0, Math.min(0.4, pow));

      nearbyTouches.push({
        ...ev.note,
        openDistance,
        alpha,
      });
    }
  }

  return {
    targetHitTimeSec,
    targetLaunchTimeSec,
    nearbySlides,
    nearbyTaps,
    nearbyHolds,
    nearbyTouches,
  };
}
