/**
 * MajdataViewAlpha-accurate Note Physics & Effect Simulator for the Vertical Track Visualizer.
 *
 * Formulas directly aligned with Jian04/MajdataViewAlpha:
 * - Assets/MajdataCore/AlphaVisualTiming.cs (ToViewNoteSpeed, BuildScrollCurve, GetVisualRadius, GetSpawnScale)
 * - Assets/Scripts/SvController.cs (typed SV curve resolution, transition baking)
 * - MajdataEdit/NoteMonitor.cs (property priority: mine > break > each > type > global)
 */

import { findKnownAlphaTagEnd } from './alphaSyntax';

export type MonitorNoteKind =
  | 'tap'
  | 'hold'
  | 'star'
  | 'slide'
  | 'touch'
  | 'touchhold'
  | 'blockarea';

export interface ValueTransition {
  from: number;
  to: number;
  fromY?: number;
  toY?: number;
  fromColor?: [number, number, number];
  toColor?: [number, number, number];
  duration: number;
  easing: string;
  power: number;
}

export interface ChartEffectEvent {
  property:
    | 'SV'
    | 'HS'
    | 'SPAWN'
    | 'DESTROY'
    | 'SPAWNMODE'
    | 'BOUNCE'
    | 'SIZE'
    | 'ALPHA'
    | 'ANGLE'
    | 'COLOR'
    | 'FAKE';
  time: number;
  sourcePos: number;
  streamIndex: number;
  noteType: string; // '' = global, else lowercase target name
  live: boolean; // true for SIZEV/ALPHAV/ANGLEV/COLORV
  reset: boolean; // NULL
  x: number;
  y: number;
  colorHex: string;
  transition: ValueTransition | null;
}

export interface ParsedMonitorNote {
  id: string;
  index: number;
  slotIndex: number;
  rawText: string;
  displayLabel: string;
  kind: MonitorNoteKind;
  buttonLabel: string;
  charStart: number;
  charEnd: number;
  slotCharStart: number;
  slotCharEnd: number;
  streamIndex: number;
  judgeTime: number;
  holdDuration: number;
  /** For `kind === 'slide'`: exact timestamp when slidestar begins moving along the track */
  slideStartTime?: number;
  bpmAtJudge: number;
  isBreak: boolean;
  isEach: boolean;
  isEx: boolean;
  isMine: boolean;
  isFake: boolean;
  isDZone?: boolean;
}

export interface ParsedChartSlot {
  slotIndex: number;
  streamIndex: number;
  charStart: number;
  charEnd: number;
  highlightStart: number;
  highlightEnd: number;
  startTime: number;
  endTime: number;
}

export interface ParsedMonitorChart {
  notes: ParsedMonitorNote[];
  slots: ParsedChartSlot[];
  events: ChartEffectEvent[];
  totalDuration: number;
}

export interface SlotNoteSelection {
  slotIndex: number;
  slotNotes: ParsedMonitorNote[];
  activeNote: ParsedMonitorNote;
}

export interface ScrollPoint {
  time: number;
  cumulative: number;
  multiplier: number;
  slope: number;
}

export interface MonitorFrameState {
  time: number;
  timeToJudge: number;
  /** True integrated radius along radial axis (strictly follows SV * HS) */
  integratedRadius: number;
  /** Displayed radius (always equals integratedRadius while alive — never paused at SPAWN) */
  displayRadius: number;
  /** Hold tail radius (unclamped, strictly follows SV * HS; null when destroyed) */
  tailRadius: number | null;
  /** Whether the hold tail has crossed SPAWN */
  tailIsSpawned: boolean;
  /** Touch converge progress 0..1 (for touch/touchhold/blockarea) */
  touchProgress: number;
  /** Spawn fade/scale progress 0..1 across [APPEAR, SPAWN] */
  spawnScale: number;
  /** True when the note is inside its solid zone (Rewind: [SPAWN, DESTROY]; Once after crossing SPAWN: [oppJline, DESTROY]) */
  isSpawned: boolean;
  /** True when the note has crossed SPAWN at least once up to `time` (used for SPAWNMODE=Once) */
  hasEverCrossedSpawn: boolean;
  /** True when the note has gone past DESTROY along the path direction */
  isBeyondDestroy: boolean;
  /** True when a SPAWNMODE=Once note reversed past opposite-side JLINE (-4.8 or +4.8) */
  isBeyondOppositeJline: boolean;
  /** Whether the note is visible in-game at this instant (not destroyed) */
  visible: boolean;
  /** Whether the note has reached or passed judgeTime */
  judged: boolean;
  /** Whether the note has passed its destruction time (judgeTime, or judgeTime + holdDuration for Hold) */
  destroyed: boolean;
  currentSv: number;
  velocity: number;
  sizeX: number;
  sizeY: number;
  alpha: number;
  angle: number;
  colorHex: string | null;
}

export interface NoteSimulation {
  note: ParsedMonitorNote;
  ringSpeed: number;
  viewSpeed: number;
  hsMultiplier: number;
  effectiveSpeed: number;
  /** Radius where note starts fading/scaling in (`spawnRadius - dir * SPAWN_SCALE_DISTANCE`) */
  appearRadius: number;
  spawnRadius: number;
  destroyRadius: number;
  spawnMode: 'Rewind' | 'Once';
  bounceDuration: number;
  appearanceTime: number;
  judgeTime: number;
  /** Exact moment the note is destroyed (judgeTime, or judgeTime + holdDuration for Hold) */
  destroyTime: number;
  /** Observation window start (always 0, start of output chart text) */
  windowStart: number;
  /** Observation window end (matches output chart text totalDuration) */
  windowEnd: number;
  /** Legacy alias kept equal to windowEnd */
  endTime: number;
  minRadius: number;
  maxRadius: number;
  hasCustomEffects: {
    sv: boolean;
    hs: boolean;
    spawn: boolean;
    destroy: boolean;
    size: boolean;
    alpha: boolean;
    angle: boolean;
    color: boolean;
    bounce: boolean;
  };
  samples: MonitorFrameState[];
  evaluateAt: (time: number) => MonitorFrameState;
}

export const DEFAULT_SPAWN_RADIUS = 1.225;
export const DEFAULT_DESTROY_RADIUS = 4.8;
export const JLINE_RADIUS = 4.8;
export const PLAYFIELD_VISIBLE_RADIUS = 5.4;
export const SPAWN_SCALE_DISTANCE = 2.5;
const EPSILON = 1e-6;

/** Exact MajdataViewAlpha formula (`AlphaVisualTiming.ToViewNoteSpeed`) */
export function toViewNoteSpeed(maiSpeed: number): number {
  const clamped = Math.max(0.5, Math.min(20, maiSpeed));
  return 107.25 / (71.4184491 * Math.pow(clamped + 0.9975, -0.985558604));
}

function getPathDirection(spawn: number, destroy: number): number {
  const d = destroy - spawn;
  return Math.abs(d) <= EPSILON ? 1 : Math.sign(d);
}

function getPathLength(spawn: number, destroy: number): number {
  return Math.abs(destroy - spawn);
}

function getPathPosition(radius: number, spawn: number, destroy: number): number {
  return getPathDirection(spawn, destroy) * (radius - spawn);
}

// =========================================================================
// Alpha Built-in NoteValueTransition Easing Evaluator
// =========================================================================

function bounceOutMonitor(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) {
    const t = x - 1.5 / d1;
    return n1 * t * t + 0.75;
  }
  if (x < 2.5 / d1) {
    const t = x - 2.25 / d1;
    return n1 * t * t + 0.9375;
  }
  const t = x - 2.625 / d1;
  return n1 * t * t + 0.984375;
}

function evalAlphaEasing(name: string, uRaw: number, power = 2): number {
  const u = Math.max(0, Math.min(1, uRaw));
  const p = Math.max(0.1, Math.min(100, power || 2));
  const c4 = (2 * Math.PI) / 3;
  const c5 = (2 * Math.PI) / 4.5;
  switch (name.toLowerCase()) {
    case 'linear':
      return u;
    case 'easein':
      return Math.pow(u, p);
    case 'easeout':
      return 1 - Math.pow(1 - u, p);
    case 'easeinout':
      return u < 0.5
        ? Math.pow(2 * u, p) * 0.5
        : 1 - Math.pow(2 * (1 - u), p) * 0.5;
    case 'sinein':
      return 1 - Math.cos((u * Math.PI) / 2);
    case 'sineout':
      return Math.sin((u * Math.PI) / 2);
    case 'sineinout':
      return -(Math.cos(Math.PI * u) - 1) / 2;
    case 'expoin':
      return u === 0 ? 0 : Math.pow(2, 10 * u - 10);
    case 'expoout':
      return u === 1 ? 1 : 1 - Math.pow(2, -10 * u);
    case 'expoinout':
      if (u === 0) return 0;
      if (u === 1) return 1;
      return u < 0.5 ? Math.pow(2, 20 * u - 10) / 2 : (2 - Math.pow(2, -20 * u + 10)) / 2;
    case 'circin':
      return 1 - Math.sqrt(Math.max(0, 1 - u * u));
    case 'circout':
      return Math.sqrt(Math.max(0, 1 - (u - 1) * (u - 1)));
    case 'circinout':
      return u < 0.5
        ? (1 - Math.sqrt(Math.max(0, 1 - 4 * u * u))) / 2
        : (Math.sqrt(Math.max(0, 1 - Math.pow(-2 * u + 2, 2))) + 1) / 2;
    case 'smoothstep':
      return u * u * (3 - 2 * u);
    case 'smootherstep':
      return u * u * u * (u * (u * 6 - 15) + 10);
    case 'backin': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return c3 * u * u * u - c1 * u * u;
    }
    case 'backout': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
    }
    case 'backinout': {
      const c1 = 1.70158;
      const c2 = c1 * 1.525;
      return u < 0.5
        ? (Math.pow(2 * u, 2) * ((c2 + 1) * 2 * u - c2)) / 2
        : (Math.pow(2 * u - 2, 2) * ((c2 + 1) * (u * 2 - 2) + c2) + 2) / 2;
    }
    case 'elasticin':
      return u === 0
        ? 0
        : u === 1
        ? 1
        : -Math.pow(2, 10 * u - 10) * Math.sin((u * 10 - 10.75) * c4);
    case 'elasticout':
      return u === 0
        ? 0
        : u === 1
        ? 1
        : Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * c4) + 1;
    case 'elasticinout':
      return u === 0
        ? 0
        : u === 1
        ? 1
        : u < 0.5
        ? -(Math.pow(2, 20 * u - 10) * Math.sin((20 * u - 11.125) * c5)) / 2
        : (Math.pow(2, -20 * u + 10) * Math.sin((20 * u - 11.125) * c5)) / 2 + 1;
    case 'bouncein':
      return 1 - bounceOutMonitor(1 - u);
    case 'bounceout':
      return bounceOutMonitor(u);
    case 'bounceinout':
      return u < 0.5
        ? (1 - bounceOutMonitor(1 - 2 * u)) / 2
        : (1 + bounceOutMonitor(2 * u - 1)) / 2;
    default:
      return u;
  }
}

function evalTransitionScalar(tr: ValueTransition, elapsed: number, useY = false): number {
  const from = useY && tr.fromY !== undefined ? tr.fromY : tr.from;
  const to = useY && tr.toY !== undefined ? tr.toY : tr.to;
  if (tr.duration <= EPSILON) return elapsed >= 0 ? to : from;
  const u = Math.max(0, Math.min(1, elapsed / tr.duration));
  const k = evalAlphaEasing(tr.easing, u, tr.power);
  return from + (to - from) * k;
}

function evalTransitionColor(tr: ValueTransition, elapsed: number): string {
  const a = tr.fromColor ?? [255, 255, 255];
  const b = tr.toColor ?? [255, 255, 255];
  const u = tr.duration <= EPSILON ? 1 : Math.max(0, Math.min(1, elapsed / tr.duration));
  const k = evalAlphaEasing(tr.easing, u, tr.power);
  const r = Math.max(0, Math.min(255, Math.round(a[0] + (b[0] - a[0]) * k)));
  const g = Math.max(0, Math.min(255, Math.round(a[1] + (b[1] - a[1]) * k)));
  const bl = Math.max(0, Math.min(255, Math.round(a[2] + (b[2] - a[2]) * k)));
  return (
    r.toString(16).toUpperCase().padStart(2, '0') +
    g.toString(16).toUpperCase().padStart(2, '0') +
    bl.toString(16).toUpperCase().padStart(2, '0')
  );
}

// =========================================================================
// Parsing Helpers (Durations, Hex Colors, Alpha KV Command Tags)
// =========================================================================

function parseDurationSeconds(raw: string, bpm: number): number {
  const s = raw.trim();
  if (!s) return 0;
  // Beat fraction `div:count` (e.g. `8:1` -> 1 eighth note = 240/(bpm*8) sec)
  const colonM = s.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (colonM) {
    const div = Number(colonM[1]);
    const cnt = Number(colonM[2]);
    if (div > 0 && bpm > 0) return (240 / (bpm * div)) * cnt;
    return 0;
  }
  // Simai `#seconds`
  if (s.startsWith('#')) {
    const v = Number(s.slice(1));
    return Number.isFinite(v) && v >= 0 ? v : 0;
  }
  // Custom BPM override `150#8:1`
  const bpmHashM = s.match(/^(\d+(?:\.\d+)?)#(.+)$/);
  if (bpmHashM) {
    const customBpm = Number(bpmHashM[1]);
    return parseDurationSeconds(bpmHashM[2], customBpm > 0 ? customBpm : bpm);
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parseSlideTiming(
  bracketContent: string,
  bpm: number
): { waitSec: number; durationSec: number } {
  const safeBpm = Math.max(1, bpm || 120);
  const defaultWait = 60 / safeBpm;
  const s = bracketContent.trim();
  if (!s) return { waitSec: defaultWait, durationSec: defaultWait };

  // `waitSec##durPart` (e.g. `0.5##1.3`, `1##8:1`, `0.5##150#4:1`)
  const dblIdx = s.indexOf('##');
  if (dblIdx >= 0) {
    const waitRaw = s.slice(0, dblIdx).trim();
    const durRaw = s.slice(dblIdx + 2).trim();
    const waitVal = Number(waitRaw);
    const waitSec = Number.isFinite(waitVal) && waitVal >= 0 ? waitVal : defaultWait;
    const durationSec = parseDurationSeconds(durRaw, safeBpm);
    return { waitSec, durationSec };
  }

  // `#durSec` (default 1-beat wait + explicit seconds duration)
  if (s.startsWith('#')) {
    const v = Number(s.slice(1).trim());
    return {
      waitSec: defaultWait,
      durationSec: Number.isFinite(v) && v >= 0 ? v : 0,
    };
  }

  // `customBpm#div:cnt` (custom BPM governs both 1-beat wait and duration)
  const singleIdx = s.indexOf('#');
  if (singleIdx > 0) {
    const customBpm = Number(s.slice(0, singleIdx).trim());
    const rest = s.slice(singleIdx + 1).trim();
    const effBpm = Number.isFinite(customBpm) && customBpm > 0 ? customBpm : safeBpm;
    return {
      waitSec: 60 / effBpm,
      durationSec: parseDurationSeconds(rest, effBpm),
    };
  }

  // Standard `div:cnt` (1-beat wait at chart BPM + beat-fraction duration)
  return {
    waitSec: defaultWait,
    durationSec: parseDurationSeconds(s, safeBpm),
  };
}

function parseHexToRgb(raw: string): [number, number, number] | null {
  const clean = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function splitBalancedCommas(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

function parseValueTransitionTuple(
  valStr: string,
  kind: 'number' | 'scale' | 'color',
  bpm: number
): ValueTransition | null {
  if (!valStr.startsWith('(') || !valStr.endsWith(')')) return null;
  const args = splitBalancedCommas(valStr.slice(1, -1));
  if (args.length < 4 || args.length > 5) return null;
  const dur = parseDurationSeconds(args[2], bpm);
  const easing = args[3].trim().toLowerCase();
  const power = args.length === 5 ? Number(args[4]) || 2 : 2;

  if (kind === 'color') {
    const fromC = args[0] === 'NULL' ? ([255, 255, 255] as [number, number, number]) : parseHexToRgb(args[0]);
    const toC = parseHexToRgb(args[1]);
    if (!fromC || !toC) return null;
    return {
      from: 0,
      to: 1,
      fromColor: fromC,
      toColor: toC,
      duration: dur,
      easing,
      power,
    };
  }

  if (kind === 'scale') {
    const parsePair = (s: string): [number, number] | null => {
      if (s.startsWith('(') && s.endsWith(')')) {
        const p = splitBalancedCommas(s.slice(1, -1));
        if (p.length === 2) {
          const a = Number(p[0]);
          const b = Number(p[1]);
          if (Number.isFinite(a) && Number.isFinite(b)) return [a, b];
        }
        return null;
      }
      const v = Number(s);
      return Number.isFinite(v) ? [v, v] : null;
    };
    const pFrom = parsePair(args[0]);
    const pTo = parsePair(args[1]);
    if (!pFrom || !pTo) return null;
    return {
      from: pFrom[0],
      to: pTo[0],
      fromY: pFrom[1],
      toY: pTo[1],
      duration: dur,
      easing,
      power,
    };
  }

  const f = Number(args[0]);
  const t = Number(args[1]);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return null;
  return { from: f, to: t, duration: dur, easing, power };
}

function parseAlphaCommandTag(
  tagInner: string,
  time: number,
  sourcePos: number,
  streamIndex: number,
  bpm: number,
  events: ChartEffectEvent[]
): void {
  const starIdx = tagInner.indexOf('*');
  if (starIdx <= 0) return;
  const cmdName = tagInner.slice(0, starIdx).trim();
  const body = tagInner.slice(starIdx + 1).trim();
  if (!body) return;

  const mapCmd: Record<
    string,
    {
      prop: ChartEffectEvent['property'];
      live: boolean;
      valKind: 'number' | 'scale' | 'color' | 'spawnmode' | 'duration' | 'bool';
    }
  > = {
    SV: { prop: 'SV', live: false, valKind: 'number' },
    HS: { prop: 'HS', live: false, valKind: 'number' },
    SPAWN: { prop: 'SPAWN', live: false, valKind: 'number' },
    DESTROY: { prop: 'DESTROY', live: false, valKind: 'number' },
    SPAWNMODE: { prop: 'SPAWNMODE', live: false, valKind: 'spawnmode' },
    BOUNCE: { prop: 'BOUNCE', live: false, valKind: 'duration' },
    FAKE: { prop: 'FAKE', live: false, valKind: 'bool' },
    SIZE: { prop: 'SIZE', live: false, valKind: 'scale' },
    SIZEV: { prop: 'SIZE', live: true, valKind: 'scale' },
    ALPHA: { prop: 'ALPHA', live: false, valKind: 'number' },
    ALPHAV: { prop: 'ALPHA', live: true, valKind: 'number' },
    ANGLE: { prop: 'ANGLE', live: false, valKind: 'number' },
    ANGLEV: { prop: 'ANGLE', live: true, valKind: 'number' },
    COLOR: { prop: 'COLOR', live: false, valKind: 'color' },
    COLORV: { prop: 'COLOR', live: true, valKind: 'color' },
  };

  const spec = mapCmd[cmdName];
  if (!spec) return;

  const segments = splitBalancedCommas(body);
  for (const seg of segments) {
    if (!seg) continue;
    let noteType = '';
    let valStr = seg;
    const eqIdx = seg.indexOf('=');
    if (eqIdx > 0) {
      noteType = seg.slice(0, eqIdx).trim().toLowerCase();
      valStr = seg.slice(eqIdx + 1).trim();
    }

    if (valStr === 'NULL' || (spec.prop === 'BOUNCE' && valStr.toLowerCase() === 'false')) {
      events.push({
        property: spec.prop,
        time,
        sourcePos,
        streamIndex,
        noteType,
        live: spec.live,
        reset: true,
        x: 0,
        y: 0,
        colorHex: '',
        transition: null,
      });
      continue;
    }

    if (spec.valKind === 'spawnmode') {
      const modeVal = valStr.toLowerCase() === 'once' ? 1 : 0;
      events.push({
        property: 'SPAWNMODE',
        time,
        sourcePos,
        streamIndex,
        noteType,
        live: false,
        reset: false,
        x: modeVal,
        y: modeVal,
        colorHex: '',
        transition: null,
      });
      continue;
    }

    if (spec.valKind === 'bool') {
      const truthy = valStr === '1' || valStr.toLowerCase() === 'true' ? 1 : 0;
      events.push({
        property: 'FAKE',
        time,
        sourcePos,
        streamIndex,
        noteType,
        live: false,
        reset: truthy === 0,
        x: truthy,
        y: truthy,
        colorHex: '',
        transition: null,
      });
      continue;
    }

    if (spec.valKind === 'duration') {
      const sec = parseDurationSeconds(valStr, bpm);
      events.push({
        property: 'BOUNCE',
        time,
        sourcePos,
        streamIndex,
        noteType,
        live: false,
        reset: sec <= 0,
        x: sec,
        y: sec,
        colorHex: '',
        transition: null,
      });
      continue;
    }

    if (spec.valKind === 'color') {
      const tr = parseValueTransitionTuple(valStr, 'color', bpm);
      if (tr) {
        events.push({
          property: 'COLOR',
          time,
          sourcePos,
          streamIndex,
          noteType,
          live: spec.live,
          reset: false,
          x: 1,
          y: 1,
          colorHex: '',
          transition: tr,
        });
        continue;
      }
      const clean = valStr.replace(/^#/, '').toUpperCase();
      if (/^[0-9A-F]{6}$/.test(clean)) {
        events.push({
          property: 'COLOR',
          time,
          sourcePos,
          streamIndex,
          noteType,
          live: spec.live,
          reset: false,
          x: 1,
          y: 1,
          colorHex: clean,
          transition: null,
        });
      }
      continue;
    }

    if (spec.valKind === 'scale') {
      if (valStr.startsWith('(') && valStr.endsWith(')')) {
        const innerArgs = splitBalancedCommas(valStr.slice(1, -1));
        if (innerArgs.length === 2) {
          const sx = Number(innerArgs[0]);
          const sy = Number(innerArgs[1]);
          if (Number.isFinite(sx) && Number.isFinite(sy) && sx > 0 && sy > 0) {
            events.push({
              property: 'SIZE',
              time,
              sourcePos,
              streamIndex,
              noteType,
              live: spec.live,
              reset: false,
              x: sx,
              y: sy,
              colorHex: '',
              transition: null,
            });
            continue;
          }
        }
        const tr = parseValueTransitionTuple(valStr, 'scale', bpm);
        if (tr) {
          events.push({
            property: 'SIZE',
            time,
            sourcePos,
            streamIndex,
            noteType,
            live: spec.live,
            reset: false,
            x: tr.from,
            y: tr.fromY ?? tr.from,
            colorHex: '',
            transition: tr,
          });
          continue;
        }
      }
      const num = Number(valStr);
      if (Number.isFinite(num) && num > 0) {
        events.push({
          property: 'SIZE',
          time,
          sourcePos,
          streamIndex,
          noteType,
          live: spec.live,
          reset: false,
          x: num,
          y: num,
          colorHex: '',
          transition: null,
        });
      }
      continue;
    }

    // Numeric scalar or transition tuple
    const tr = parseValueTransitionTuple(valStr, 'number', bpm);
    if (tr) {
      events.push({
        property: spec.prop,
        time,
        sourcePos,
        streamIndex,
        noteType,
        live: spec.live,
        reset: false,
        x: tr.from,
        y: tr.from,
        colorHex: '',
        transition: tr,
      });
      continue;
    }
    const cleanScalar =
      valStr.startsWith('(') && valStr.endsWith(')') ? valStr.slice(1, -1).trim() : valStr;
    const num = Number(cleanScalar);
    if (Number.isFinite(num)) {
      events.push({
        property: spec.prop,
        time,
        sourcePos,
        streamIndex,
        noteType,
        live: spec.live,
        reset: false,
        x: num,
        y: num,
        colorHex: '',
        transition: null,
      });
    }
  }
}

// =========================================================================
// Chart Tokenizer & Note Extractor (tracks exact [charStart, charEnd]!)
// =========================================================================

function parseNoteTokenIntoList(
  rawTok: string,
  tokStart: number,
  slotIndex: number,
  slotStart: number,
  slotEnd: number,
  streamIndex: number,
  judgeTime: number,
  bpm: number,
  slotHasMultipleNotes: boolean,
  notes: ParsedMonitorNote[]
): void {
  const trimmed = rawTok.trim();
  if (!trimmed || trimmed === 'E') return;
  const leadSpaces = rawTok.indexOf(trimmed);
  const absStart = tokStart + Math.max(0, leadSpaces);
  const absEnd = absStart + trimmed.length;

  // Strip skin inheritance ~[...] for classification
  const clean = trimmed.replace(/~\[[^\]]*\]/g, '');
  if (!clean) return;

  // Multi-tap shorthand like `12`, `345` -> individual tap notes with isEach = true
  if (/^[1-8]{2,8}$/.test(clean)) {
    for (let k = 0; k < clean.length; k++) {
      const btn = clean[k];
      notes.push({
        id: `note_${notes.length}`,
        index: notes.length,
        slotIndex,
        rawText: btn,
        displayLabel: `Tap · ${btn}`,
        kind: 'tap',
        buttonLabel: btn,
        charStart: absStart + k,
        charEnd: absStart + k + 1,
        slotCharStart: slotStart,
        slotCharEnd: slotEnd,
        streamIndex,
        judgeTime,
        holdDuration: 0,
        bpmAtJudge: bpm,
        isBreak: false,
        isEach: true,
        isEx: false,
        isMine: false,
        isFake: false,
      });
    }
    return;
  }

  // NoiseZone `XA1[8:1]`
  if (/^X(?:[ABDE][1-8]|C[12]?)\[[^\]]+\]$/.test(clean)) {
    const durM = clean.match(/\[([^\]]+)\]/);
    const dur = durM ? parseDurationSeconds(durM[1], bpm) : 0;
    const sensor = clean.slice(1, clean.indexOf('['));
    notes.push({
      id: `note_${notes.length}`,
      index: notes.length,
      slotIndex,
      rawText: trimmed,
      displayLabel: `噪域 · X${sensor}`,
      kind: 'blockarea',
      buttonLabel: `X${sensor}`,
      charStart: absStart,
      charEnd: absEnd,
      slotCharStart: slotStart,
      slotCharEnd: slotEnd,
      streamIndex,
      judgeTime,
      holdDuration: dur,
      bpmAtJudge: bpm,
      isBreak: false,
      isEach: slotHasMultipleNotes,
      isEx: false,
      isMine: false,
      isFake: false,
    });
    return;
  }

  // Touch / TouchHold / TouchMine `A1`, `C1h[8:1]`, `B4f`, `B1m`
  const touchM = clean.match(/^([ABDE][1-8]|C[12]?)(?:[fhm]|\[[^\]]+\])*$/);
  if (touchM) {
    const sensor = touchM[1];
    const isHold = clean.includes('h') && clean.includes('[');
    const isTouchMine = clean.includes('m');
    const durM = clean.match(/\[([^\]]+)\]/);
    const dur = isHold && durM ? parseDurationSeconds(durM[1], bpm) : 0;
    notes.push({
      id: `note_${notes.length}`,
      index: notes.length,
      slotIndex,
      rawText: trimmed,
      displayLabel: isTouchMine
        ? `地雷 · ${sensor}m`
        : `${isHold ? 'TouchHold' : 'Touch'} · ${sensor}`,
      kind: isHold ? 'touchhold' : 'touch',
      buttonLabel: sensor,
      charStart: absStart,
      charEnd: absEnd,
      slotCharStart: slotStart,
      slotCharEnd: slotEnd,
      streamIndex,
      judgeTime,
      holdDuration: dur,
      bpmAtJudge: bpm,
      isBreak: false,
      isEach: slotHasMultipleNotes,
      isEx: false,
      isMine: isTouchMine,
      isFake: false,
    });
    return;
  }

  // Ring Button Note: Tap / Hold / Star (Slide head), including D-zone `1d`..`8d`
  // Modifiers (b/x/h/f/$/!/?/@/m/d) may appear before and/or after [duration] (e.g. 1hb[1:1] or 1h[1:1]b)
  const btnM = clean.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  if (!btnM) return;

  const btn = btnM[1];
  const mods = (btnM[2] ?? '') + (btnM[4] ?? '');
  const firstBracket = btnM[3] ?? '';
  const tail = btnM[5] ?? '';
  const hasSlidePath = /^(?:pp|qq|[-^v<>pqszVw])/.test(tail);
  const isBreak = mods.includes('b');
  const isEx = mods.includes('x');
  const isMine = mods.includes('m');
  const isDZone = mods.includes('d');
  const isHold = mods.includes('h') && !hasSlidePath;
  const isStar = hasSlidePath || mods.includes('$');
  const holdDuration = isHold && firstBracket ? parseDurationSeconds(firstBracket, bpm) : 0;

  if (hasSlidePath) {
    const headPrefixM = trimmed.match(/^([1-8](?:[bxhf$!?@md]|~\[[^\]]*\])*)(.*)$/);
    const headRaw = headPrefixM ? headPrefixM[1] : trimmed.slice(0, 1);
    const slideTailRaw = headPrefixM ? headPrefixM[2] : trimmed.slice(1);
    const pathRelIdx = headRaw.length;
    const isHeadless = mods.includes('?') || mods.includes('!');

    // 1. Star head (clickable separately from the slide body unless headless `?`/`!`)
    if (!isHeadless) {
      notes.push({
        id: `note_${notes.length}`,
        index: notes.length,
        slotIndex,
        rawText: headRaw,
        displayLabel: `${isMine ? 'Mine' : 'Star'} · ${btn}${isDZone ? 'd' : ''}${isBreak ? 'b' : ''}`,
        kind: 'star',
        buttonLabel: isDZone ? `${btn}d` : btn,
        charStart: absStart,
        charEnd: absStart + pathRelIdx,
        slotCharStart: slotStart,
        slotCharEnd: slotEnd,
        streamIndex,
        judgeTime,
        holdDuration: 0,
        bpmAtJudge: bpm,
        isBreak,
        isEach: slotHasMultipleNotes,
        isEx,
        isMine,
        isFake: false,
        isDZone,
      });
    }

    // 2. Slide body branch(es) separated by `*` (e.g. `1-5[1:1]` or `1-5[8:1]*-3[8:1]`)
    const branches: Array<{ text: string; relStart: number; relEnd: number }> = [];
    let bStart = 0;
    let bDepth = 0;
    for (let k = 0; k < slideTailRaw.length; k++) {
      const c = slideTailRaw[k];
      if (c === '[') bDepth++;
      else if (c === ']' && bDepth > 0) bDepth--;
      else if (c === '*' && bDepth === 0) {
        if (k > bStart) {
          branches.push({ text: slideTailRaw.slice(bStart, k), relStart: bStart, relEnd: k });
        }
        bStart = k + 1;
      }
    }
    if (slideTailRaw.length > bStart) {
      branches.push({
        text: slideTailRaw.slice(bStart),
        relStart: bStart,
        relEnd: slideTailRaw.length,
      });
    }

    branches.forEach((br, brIdx) => {
      const cleanBr = br.text.replace(/~\[[^\]]*\]/g, '');
      const bracketMatches = Array.from(cleanBr.matchAll(/\[([^\]]+)\]/g));
      let waitSec = 60 / Math.max(1, bpm || 120);
      let totalSlideDur = 0;
      if (bracketMatches.length > 0) {
        const firstTiming = parseSlideTiming(bracketMatches[0][1], bpm);
        waitSec = firstTiming.waitSec;
        totalSlideDur = firstTiming.durationSec;
        for (let m = 1; m < bracketMatches.length; m++) {
          totalSlideDur += parseSlideTiming(bracketMatches[m][1], bpm).durationSec;
        }
      }
      const pathSummary = cleanBr.replace(/\[[^\]]*\]/g, '').replace(/[bxhf$!?@m]/g, '').slice(0, 8);
      const slideIsBreak = /(?:^|\])b|b(?:\[|$)/.test(cleanBr);
      const charStart =
        isHeadless && brIdx === 0 ? absStart : absStart + pathRelIdx + br.relStart;
      const charEnd = absStart + pathRelIdx + br.relEnd;

      notes.push({
        id: `note_${notes.length}`,
        index: notes.length,
        slotIndex,
        rawText: br.text,
        displayLabel: `Slide · ${btn}${pathSummary || '-'}`,
        kind: 'slide',
        buttonLabel: isDZone ? `${btn}d` : btn,
        charStart,
        charEnd,
        slotCharStart: slotStart,
        slotCharEnd: slotEnd,
        streamIndex,
        judgeTime,
        holdDuration: totalSlideDur,
        slideStartTime: judgeTime + waitSec,
        bpmAtJudge: bpm,
        isBreak: slideIsBreak,
        isEach: slotHasMultipleNotes || branches.length > 1,
        isEx,
        isMine: false,
        isFake: false,
        isDZone,
      });
    });
    return;
  }

  const kind: MonitorNoteKind = isStar ? 'star' : isHold ? 'hold' : 'tap';
  const kindLabel = isMine
    ? 'Mine'
    : isStar
    ? 'Star'
    : isHold
    ? 'Hold'
    : isBreak
    ? 'Break'
    : 'Tap';

  notes.push({
    id: `note_${notes.length}`,
    index: notes.length,
    slotIndex,
    rawText: trimmed,
    displayLabel: `${kindLabel} · ${btn}${isDZone ? 'd' : ''}${isHold ? 'h' : isBreak ? 'b' : ''}`,
    kind,
    buttonLabel: isDZone ? `${btn}d` : btn,
    charStart: absStart,
    charEnd: absEnd,
    slotCharStart: slotStart,
    slotCharEnd: slotEnd,
    streamIndex,
    judgeTime,
    holdDuration,
    bpmAtJudge: bpm,
    isBreak,
    isEach: slotHasMultipleNotes,
    isEx,
    isMine,
    isFake: false,
    isDZone,
  });
}

export function parseChartForMonitor(
  source: string,
  defaultBpm = 120,
  defaultDiv = 16
): ParsedMonitorChart {
  const notes: ParsedMonitorNote[] = [];
  const slots: ParsedChartSlot[] = [];
  const events: ChartEffectEvent[] = [];
  if (!source.trim()) {
    return { notes, slots, events, totalDuration: 0 };
  }

  let bpm = Math.max(1, defaultBpm || 120);
  let div = Math.max(1, defaultDiv || 16);
  let fixedSlotSec: number | null = null;
  let currentTime = 0;
  let maxStreamTime = 0;
  let streamIndex = 0;
  let nextOverlayStreamId = 1;
  let inSingleLineOverlay = false;
  let atLineStart = true;
  let savedMainState: {
    time: number;
    bpm: number;
    div: number;
    fixedSlotSec: number | null;
  } | null = null;

  const closeOverlayStream = (nextIdx: number) => {
    curChunk = '';
    slotNoteBuf = [];
    if (savedMainState) {
      currentTime = savedMainState.time;
      bpm = savedMainState.bpm;
      div = savedMainState.div;
      fixedSlotSec = savedMainState.fixedSlotSec;
      savedMainState = null;
    }
    streamIndex = 0;
    inSingleLineOverlay = false;
    slotStart = nextIdx;
    curChunkStart = nextIdx;
  };

  const len = source.length;
  let i = 0;
  let slotStart = 0;
  let slotNoteBuf: Array<{ text: string; start: number }> = [];
  let curChunk = '';
  let curChunkStart = 0;

  const pushCurrentChunk = () => {
    if (curChunk.trim().length > 0) {
      slotNoteBuf.push({ text: curChunk, start: curChunkStart });
    }
    curChunk = '';
  };

  const flushSlot = (slotEnd: number, advanceTime: boolean) => {
    pushCurrentChunk();
    const thisSlotIndex = slots.length;
    const slotStartTime = currentTime;
    const dt = advanceTime ? (fixedSlotSec !== null ? fixedSlotSec : 240 / (bpm * div)) : 0;
    const slotEndTime = slotStartTime + dt;

    if (slotNoteBuf.length > 0) {
      // Split each chunk by top-level `/` or `` ` `` for Each notes
      const rawNoteTokens: Array<{ text: string; start: number }> = [];
      for (const chObj of slotNoteBuf) {
        const s = chObj.text;
        let bDepth = 0;
        let segStart = 0;
        for (let k = 0; k < s.length; k++) {
          const c = s[k];
          if (c === '[') bDepth++;
          else if (c === ']' && bDepth > 0) bDepth--;
          else if ((c === '/' || c === '`') && bDepth === 0) {
            rawNoteTokens.push({ text: s.slice(segStart, k), start: chObj.start + segStart });
            segStart = k + 1;
          }
        }
        rawNoteTokens.push({ text: s.slice(segStart), start: chObj.start + segStart });
      }
      const nonEmpty = rawNoteTokens.filter((t) => t.text.trim().length > 0);
      const isMulti = nonEmpty.length > 1;
      for (const tok of nonEmpty) {
        parseNoteTokenIntoList(
          tok.text,
          tok.start,
          thisSlotIndex,
          slotStart,
          slotEnd,
          streamIndex,
          slotStartTime,
          bpm,
          isMulti,
          notes
        );
      }
    }
    slotNoteBuf = [];

    // Record slot span for active playback highlighting & slot-based selection
    const rawHighlightEnd = advanceTime ? Math.min(len, slotEnd + 1) : slotEnd;
    if (advanceTime || rawHighlightEnd > slotStart) {
      let hlStart = slotStart;
      let hlEnd = rawHighlightEnd;
      while (hlStart < hlEnd && /\s/.test(source[hlStart])) hlStart++;
      while (hlEnd > hlStart && /\s/.test(source[hlEnd - 1])) hlEnd--;
      if (hlEnd <= hlStart && advanceTime && slotEnd < len) {
        hlStart = slotEnd;
        hlEnd = slotEnd + 1;
      }
      slots.push({
        slotIndex: thisSlotIndex,
        streamIndex,
        charStart: slotStart,
        charEnd: slotEnd,
        highlightStart: hlStart,
        highlightEnd: hlEnd,
        startTime: slotStartTime,
        endTime: slotEndTime,
      });
    }

    if (advanceTime) {
      currentTime = slotEndTime;
      if (currentTime > maxStreamTime) maxStreamTime = currentTime;
    }
    slotStart = slotEnd + 1;
    curChunkStart = slotStart;
  };

  while (i < len) {
    const ch = source[i];

    // Comments
    if (ch === '|' && source[i + 1] === '*') {
      pushCurrentChunk();
      const close = source.indexOf('*|', i + 2);
      i = close < 0 ? len : close + 2;
      curChunkStart = i;
      continue;
    }
    if (ch === '|' && source[i + 1] === '|') {
      pushCurrentChunk();
      const nl = source.indexOf('\n', i + 2);
      if (inSingleLineOverlay) {
        const nextIdx = nl < 0 ? len : nl + 1;
        closeOverlayStream(nextIdx);
        i = nextIdx;
        atLineStart = true;
      } else {
        i = nl < 0 ? len : nl + 1;
        curChunkStart = i;
        if (nl >= 0) atLineStart = true;
      }
      continue;
    }

    // Overlay stream markers `@* ... *@` and single-line `@...` (excluding `@NULL` / `@RRGGBB`)
    if (ch === '@' && source[i + 1] === '*') {
      pushCurrentChunk();
      if (streamIndex === 0) {
        savedMainState = { time: currentTime, bpm, div, fixedSlotSec };
        streamIndex = nextOverlayStreamId++;
        inSingleLineOverlay = false;
      }
      i += 2;
      curChunkStart = i;
      atLineStart = false;
      continue;
    }
    if (atLineStart && ch === '@' && source[i + 1] !== '*') {
      const rest = source.slice(i);
      const secM = rest.match(/^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-zA-Z_])/);
      if (secM) {
        pushCurrentChunk();
        i += secM[0].length;
        curChunkStart = i;
        atLineStart = false;
        continue;
      }
      pushCurrentChunk();
      if (streamIndex === 0) {
        savedMainState = { time: currentTime, bpm, div, fixedSlotSec };
        streamIndex = nextOverlayStreamId++;
        inSingleLineOverlay = true;
      }
      i += 1;
      slotStart = i;
      curChunkStart = i;
      atLineStart = false;
      continue;
    }
    if (ch === '*' && source[i + 1] === '@') {
      closeOverlayStream(i + 2);
      i += 2;
      atLineStart = false;
      continue;
    }

    // Alpha effect command `<CMD*...>` (ignore Simai arc-slide `<` / `>`)
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(source, i);
      if (close !== -1) {
        pushCurrentChunk();
        parseAlphaCommandTag(source.slice(i + 1, close), currentTime, i, streamIndex, bpm, events);
        i = close + 1;
        curChunkStart = i;
        atLineStart = false;
        continue;
      }
    }

    // BPM `(120)`
    if (ch === '(') {
      const close = source.indexOf(')', i + 1);
      if (close !== -1) {
        pushCurrentChunk();
        const v = Number(source.slice(i + 1, close).trim());
        if (Number.isFinite(v) && v > 0) bpm = v;
        i = close + 1;
        curChunkStart = i;
        atLineStart = false;
        continue;
      }
    }

    // Subdivision `{16}` or `{#0.5}`
    if (ch === '{') {
      const close = source.indexOf('}', i + 1);
      if (close !== -1) {
        pushCurrentChunk();
        const inner = source.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) fixedSlotSec = sec;
        } else {
          const d = Number(inner);
          if (Number.isFinite(d) && d > 0) {
            div = d;
            fixedSlotSec = null;
          }
        }
        i = close + 1;
        curChunkStart = i;
        atLineStart = false;
        continue;
      }
    }

    // Slot separator `,`
    if (ch === ',') {
      flushSlot(i, true);
      atLineStart = false;
      i++;
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      if (inSingleLineOverlay) {
        closeOverlayStream(i + 1);
      } else if (curChunk.length === 0) {
        curChunkStart = i + 1;
      } else {
        curChunk += ch;
      }
      atLineStart = true;
      i++;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      if (curChunk.length === 0) {
        curChunkStart = i + 1;
      } else {
        curChunk += ch;
      }
      i++;
      continue;
    }

    atLineStart = false;
    if (curChunk.length === 0) curChunkStart = i;
    curChunk += ch;
    i++;
  }

  // Do NOT flush trailing text lacking a comma `,`: in Simai, items without `,` are not valid slots/notes.

  return {
    notes,
    slots,
    events,
    totalDuration: Math.max(currentTime, maxStreamTime),
  };
}

/**
 * Resolve slot-based note preview selection from textarea `[selStart, selEnd]`:
 * - Collapsed caret (`selStart === selEnd`): previews note(s) in the caret's slot only.
 * - Text selection (`selStart !== selEnd`): previews ONLY if the selected range contains
 *   notes belonging to strictly ONE slot (returns `null` if 0 or >1 slots with notes).
 */
export function findSlotSelection(
  notes: ParsedMonitorNote[],
  selStart: number,
  selEnd: number
): SlotNoteSelection | null {
  if (notes.length === 0) return null;
  const lo = Math.min(selStart, selEnd);
  const hi = Math.max(selStart, selEnd);

  if (lo === hi) {
    // Collapsed caret: strictly notes inside the caret's slot
    const inSlot = notes.filter((n) => lo >= n.slotCharStart && lo <= n.slotCharEnd);
    if (inSlot.length === 0) return null;
    const slotIndex = inSlot[0].slotIndex;
    const slotNotes = notes.filter((n) => n.slotIndex === slotIndex);
    let activeNote = slotNotes[0];
    const direct = slotNotes.find((n) => lo >= n.charStart && lo <= n.charEnd);
    if (direct) {
      activeNote = direct;
    } else {
      let bestDist = Math.abs(lo - (activeNote.charStart + activeNote.charEnd) * 0.5);
      for (const n of slotNotes) {
        const d = Math.abs(lo - (n.charStart + n.charEnd) * 0.5);
        if (d < bestDist) {
          activeNote = n;
          bestDist = d;
        }
      }
    }
    return { slotIndex, slotNotes, activeNote };
  }

  // Range selection: check notes directly overlapped first
  const overlappedNotes = notes.filter((n) => lo < n.charEnd && hi > n.charStart);
  if (overlappedNotes.length > 0) {
    const slotIds = new Set(overlappedNotes.map((n) => n.slotIndex));
    if (slotIds.size !== 1) return null;
    const slotIndex = overlappedNotes[0].slotIndex;
    const slotNotes = notes.filter((n) => n.slotIndex === slotIndex);
    return { slotIndex, slotNotes, activeNote: overlappedNotes[0] };
  }

  // Fallback when selection covers effect tags/whitespace within a single note-bearing slot
  const overlappedSlots = new Set<number>();
  for (const n of notes) {
    if (lo < n.slotCharEnd && hi > n.slotCharStart) {
      overlappedSlots.add(n.slotIndex);
    }
  }
  if (overlappedSlots.size === 1) {
    const slotIndex = Array.from(overlappedSlots)[0];
    const slotNotes = notes.filter((n) => n.slotIndex === slotIndex);
    if (slotNotes.length > 0) {
      return { slotIndex, slotNotes, activeNote: slotNotes[0] };
    }
  }

  return null;
}

/**
 * Find the chart slot corresponding to playback time `time` on the given stream.
 */
export function findActiveSlotAtTime(
  slots: ParsedChartSlot[],
  streamIndex: number,
  time: number
): ParsedChartSlot | null {
  let candidate: ParsedChartSlot | null = null;
  for (const s of slots) {
    if (s.streamIndex !== streamIndex) continue;
    if (s.endTime <= s.startTime) continue;
    if (time >= s.startTime - EPSILON && time < s.endTime - EPSILON) {
      return s;
    }
    if (time >= s.startTime - EPSILON) {
      candidate = s;
    }
  }
  return candidate;
}

// =========================================================================
// SV Curve Builder & Note Physics Simulation
// =========================================================================

function buildScrollCurveForNote(
  svEvents: ChartEffectEvent[],
  streamIndex: number,
  noteTargetKeys: string[]
): { points: ScrollPoint[]; modified: boolean } {
  // Determine highest-priority target key that actually has SV events on this stream
  let activeTyped = '';
  for (const tk of noteTargetKeys) {
    if (
      svEvents.some(
        (e) => e.streamIndex === streamIndex && e.noteType === tk
      )
    ) {
      activeTyped = tk;
      break;
    }
  }

  const relevant = svEvents
    .filter(
      (e) =>
        e.streamIndex === streamIndex &&
        (e.noteType === '' || (activeTyped !== '' && e.noteType === activeTyped))
    )
    .sort((a, b) => (a.time !== b.time ? a.time - b.time : a.sourcePos - b.sourcePos));

  if (relevant.length === 0) {
    return {
      points: [{ time: 0, cumulative: 0, multiplier: 1, slope: 0 }],
      modified: false,
    };
  }

  const timeSet = new Set<number>([0]);
  for (const ev of relevant) {
    if (ev.time > 0) timeSet.add(ev.time);
    if (ev.transition && ev.transition.duration > EPSILON) {
      const d = ev.transition.duration;
      const fn = ev.transition.easing;
      let steps: number;
      if (fn === 'linear') {
        steps = 1;
      } else if (d <= 0.025) {
        steps = 6;
      } else if (d <= 0.1) {
        steps = 12;
      } else if (d <= 0.4) {
        steps = 24;
      } else {
        steps = fn.startsWith('bounce') || fn.startsWith('elastic') ? 64 : 40;
      }
      for (let s = 1; s <= steps; s++) {
        const at = ev.time + (d * s) / steps;
        if (at > 0) timeSet.add(at);
      }
    }
  }
  const times = Array.from(timeSet).sort((a, b) => a - b);

  interface RawSeg {
    time: number;
    multiplier: number;
    slope: number;
  }
  const segs: RawSeg[] = [];
  let globalEv: ChartEffectEvent | null = null;
  let typedEv: ChartEffectEvent | null = null;
  let cursor = 0;

  for (let idx = 0; idx < times.length; idx++) {
    const at = times[idx];
    while (cursor < relevant.length && relevant[cursor].time <= at + EPSILON) {
      const ev = relevant[cursor++];
      if (ev.noteType === '') globalEv = ev.reset ? null : ev;
      else typedEv = ev.reset ? null : ev;
    }
    const src = typedEv ?? globalEv;
    const evalAt = (t: number): number =>
      src?.transition ? evalTransitionScalar(src.transition, t - src.time) : src?.x ?? 1;
    const val = evalAt(at);
    const end = idx + 1 < times.length ? times[idx + 1] : at;
    const slope = end > at + EPSILON ? (evalAt(end) - val) / (end - at) : 0;
    segs.push({ time: at, multiplier: val, slope });
  }

  const points: ScrollPoint[] = [];
  let cum = 0;
  for (let i = 0; i < segs.length; i++) {
    if (i > 0) {
      const prev = segs[i - 1];
      const dt = segs[i].time - prev.time;
      cum += prev.multiplier * dt + 0.5 * prev.slope * dt * dt;
    }
    points.push({
      time: segs[i].time,
      cumulative: cum,
      multiplier: segs[i].multiplier,
      slope: segs[i].slope,
    });
  }

  return { points, modified: true };
}

function queryCumulativeScroll(points: ScrollPoint[], time: number): number {
  if (points.length === 0) return time;
  if (time <= points[0].time) {
    // Before chart start (t < 0): constant SV = 1.0
    return points[0].cumulative + (time - points[0].time);
  }
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].time <= time) lo = mid;
    else hi = mid - 1;
  }
  const pt = points[lo];
  const dt = time - pt.time;
  return pt.cumulative + pt.multiplier * dt + (dt > 0 ? 0.5 * pt.slope * dt * dt : 0);
}

function querySvMultiplier(points: ScrollPoint[], time: number): number {
  if (points.length === 0 || time < points[0].time) return 1;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].time <= time) lo = mid;
    else hi = mid - 1;
  }
  const pt = points[lo];
  const dt = Math.max(0, time - pt.time);
  return pt.multiplier + pt.slope * dt;
}

/** Exact MajdataViewAlpha `SvController.GetLatestNonZeroSV` */
function getLatestNonZeroSv(points: ScrollPoint[], time: number): number {
  const cur = querySvMultiplier(points, time);
  if (Math.abs(cur) > EPSILON) return cur;
  if (points.length === 0) return 1;
  let idx = points.length - 1;
  while (idx > 0 && points[idx].time > time) idx--;
  while (idx >= 0) {
    if (Math.abs(points[idx].multiplier) > EPSILON) return points[idx].multiplier;
    idx--;
  }
  return 1;
}

/** Find earliest time in `[searchStart, endTime]` where cumulative scroll crosses `targetScroll` */
function findFirstScrollCrossing(
  points: ScrollPoint[],
  searchStart: number,
  endTime: number,
  targetScroll: number,
  movingUp: boolean
): number {
  const loBound = Math.min(searchStart, endTime);
  const steps = 320;
  const span = Math.max(0, endTime - loBound);
  if (span <= EPSILON) return endTime;
  for (let k = 0; k <= steps; k++) {
    const t = loBound + (span * k) / steps;
    const sc = queryCumulativeScroll(points, t);
    const crossed = movingUp ? sc >= targetScroll - EPSILON : sc <= targetScroll + EPSILON;
    if (crossed) {
      if (k === 0) return t;
      // Binary refine between previous step and t for smooth exact takeoff
      let a = loBound + (span * (k - 1)) / steps;
      let b = t;
      for (let it = 0; it < 14; it++) {
        const m = 0.5 * (a + b);
        const sm = queryCumulativeScroll(points, m);
        const cm = movingUp ? sm >= targetScroll - EPSILON : sm <= targetScroll + EPSILON;
        if (cm) b = m;
        else a = m;
      }
      return b;
    }
  }
  return endTime;
}

export function simulateMonitorNote(
  chart: ParsedMonitorChart,
  note: ParsedMonitorNote,
  ringSpeed = 7.5
): NoteSimulation {
  const isTouch =
    note.kind === 'touch' || note.kind === 'touchhold' || note.kind === 'blockarea';
  const isSlide = note.kind === 'slide';

  // Priority chain matching NoteMonitor.cs: mine > break > each > type > global
  const targetPriority: string[] = [];
  if (note.isMine) targetPriority.push('mine');
  if (note.isBreak) targetPriority.push('break');
  if (note.isEach) targetPriority.push('each');
  if (isSlide) {
    targetPriority.push('slidestar', 'slide');
  } else {
    targetPriority.push(note.kind);
    if (note.kind === 'star') targetPriority.push('tap');
  }

  const findProperty = (
    prop: ChartEffectEvent['property'],
    now: number,
    allowGlobal = true
  ): ChartEffectEvent | null => {
    const lookup = (type: string, live: boolean): ChartEffectEvent | null => {
      const t = live ? now : note.judgeTime;
      let found: ChartEffectEvent | null = null;
      for (const ev of chart.events) {
        if (
          ev.property === prop &&
          ev.streamIndex === note.streamIndex &&
          ev.noteType === type &&
          ev.live === live &&
          ev.time <= t + EPSILON
        ) {
          if (
            !found ||
            ev.time > found.time ||
            (ev.time === found.time && ev.sourcePos >= found.sourcePos)
          ) {
            found = ev;
          }
        }
      }
      return found && !found.reset ? found : null;
    };

    for (const live of [true, false]) {
      for (const tk of targetPriority) {
        if (note.kind === 'blockarea' && tk !== 'blockarea') continue;
        if (note.isMine && prop === 'COLOR' && tk !== 'mine') continue;
        const hit = lookup(tk, live);
        if (hit) return hit;
      }
    }
    if (allowGlobal && !(note.isMine && prop === 'COLOR')) {
      return lookup('', true) ?? lookup('', false);
    }
    return null;
  };

  const viewSpeed = toViewNoteSpeed(ringSpeed);
  const hsEv = findProperty('HS', note.judgeTime, true);
  const hsMultiplier = hsEv?.transition ? hsEv.transition.from : hsEv?.x ?? 1;
  const effectiveSpeed = viewSpeed * hsMultiplier;

  const spawnEv = findProperty('SPAWN', note.judgeTime, true);
  const destroyEv = findProperty('DESTROY', note.judgeTime, true);
  const spawnRadius = isTouch ? 0 : spawnEv?.x ?? DEFAULT_SPAWN_RADIUS;
  const destroyRadius = isTouch ? 1 : destroyEv?.x ?? DEFAULT_DESTROY_RADIUS;
  const spawnModeEv = findProperty('SPAWNMODE', note.judgeTime, true);
  const spawnMode: 'Rewind' | 'Once' = spawnModeEv && spawnModeEv.x === 1 ? 'Once' : 'Rewind';
  const bounceEv = !isTouch ? findProperty('BOUNCE', note.judgeTime, true) : null;
  const bounceDuration = bounceEv?.x ?? 0;

  const svEvents = chart.events.filter((e) => e.property === 'SV');
  // In MajdataViewAlpha, Slide SV MUST explicitly target `slide` (untyped global `<SV*...>` does not drive Slide)
  const effectiveSvEvents = isSlide
    ? svEvents.filter((e) => e.noteType === 'slide')
    : svEvents;
  const svTargetPriority = isSlide ? ['slide'] : targetPriority;
  const { points: svCurve, modified: svModified } = buildScrollCurveForNote(
    effectiveSvEvents,
    note.streamIndex,
    svTargetPriority
  );

  // Dedicated Slide progress simulator (MajdataViewAlpha normalized SV integral on [tStart, tEnd])
  if (isSlide) {
    const tStart = note.slideStartTime ?? note.judgeTime + 60 / Math.max(1, note.bpmAtJudge || 120);
    const slideDur = Math.max(1e-4, note.holdDuration || 60 / Math.max(1, note.bpmAtJudge || 120));
    const tEnd = tStart + slideDur;
    const scrollStart = queryCumulativeScroll(svCurve, tStart);
    const scrollEnd = queryCumulativeScroll(svCurve, tEnd);
    const totalScroll = scrollEnd - scrollStart;
    const windowStart = 0;
    // Single-note preview strictly ends when this slide finishes
    const windowEnd = Math.max(0, tEnd);

    let hasSizeMod = false;
    let hasAlphaMod = false;
    let hasAngleMod = false;
    let hasColorMod = false;

    const evaluateSlideAt = (rawTime: number): MonitorFrameState => {
      const now = Math.max(windowStart, Math.min(windowEnd, rawTime));
      const destroyed = now > tEnd + EPSILON;
      const currentSv = querySvMultiplier(svCurve, now);

      let progress = 0;
      let isSpawned = false;
      let isBeyondDestroy = false;
      let isBeyondOppositeJline = false;
      let spawnScale = 1;
      let visible = !destroyed;

      if (destroyed) {
        progress = 1;
        spawnScale = 0;
        isSpawned = false;
        visible = false;
      } else if (now < tStart - EPSILON) {
        progress = 0;
        const waitSpan = Math.max(0.04, tStart - note.judgeTime);
        if (now < note.judgeTime - EPSILON) {
          spawnScale = 0;
          isSpawned = false;
        } else {
          spawnScale = Math.max(0.15, Math.min(1, (now - note.judgeTime) / waitSpan));
          isSpawned = true;
        }
        visible = true;
      } else {
        const curScroll = queryCumulativeScroll(svCurve, now);
        progress =
          Math.abs(totalScroll) > 1e-7
            ? (curScroll - scrollStart) / totalScroll
            : (now - tStart) / slideDur;
        isBeyondDestroy = progress > 1 + 1e-4;
        isBeyondOppositeJline = progress < -1e-4;
        isSpawned = !isBeyondDestroy && !isBeyondOppositeJline;
        spawnScale = 1;
        visible = true;
      }

      const propTime = Math.min(now, tEnd);
      const evalPropScalar = (
        ev: ChartEffectEvent | null,
        fallback: number,
        useY = false
      ): number => {
        if (!ev) return fallback;
        if (ev.transition) {
          const origin = ev.live ? ev.time : tStart;
          return evalTransitionScalar(ev.transition, propTime - origin, useY);
        }
        return useY ? ev.y : ev.x;
      };

      const sizeEv = findProperty('SIZE', propTime, true);
      const alphaEv = findProperty('ALPHA', propTime, true);
      const angleEv = findProperty('ANGLE', propTime, true);
      const colorEv = findProperty('COLOR', propTime, true);
      if (sizeEv) hasSizeMod = true;
      if (alphaEv) hasAlphaMod = true;
      if (angleEv) hasAngleMod = true;
      if (colorEv) hasColorMod = true;

      const sizeX = Math.max(0.05, evalPropScalar(sizeEv, 1, false));
      const sizeY = Math.max(0.05, evalPropScalar(sizeEv, 1, true));
      const alpha = Math.max(0, Math.min(1, evalPropScalar(alphaEv, 1, false)));
      const angle = evalPropScalar(angleEv, 0, false);

      let colorHex: string | null = null;
      if (colorEv) {
        if (colorEv.transition) {
          const origin = colorEv.live ? colorEv.time : tStart;
          colorHex = `#${evalTransitionColor(colorEv.transition, propTime - origin)}`;
        } else if (colorEv.colorHex) {
          colorHex = `#${colorEv.colorHex}`;
        }
      }

      return {
        time: now,
        timeToJudge: now - tEnd,
        integratedRadius: progress,
        displayRadius: progress,
        tailRadius: null,
        tailIsSpawned: false,
        touchProgress: progress,
        spawnScale,
        isSpawned,
        hasEverCrossedSpawn: now >= note.judgeTime - EPSILON,
        isBeyondDestroy,
        isBeyondOppositeJline,
        visible,
        judged: now >= tEnd - EPSILON,
        destroyed,
        currentSv,
        velocity:
          destroyed || now < tStart - EPSILON
            ? 0
            : Math.abs(totalScroll) > 1e-7
            ? currentSv / totalScroll
            : 1 / slideDur,
        sizeX,
        sizeY,
        alpha,
        angle,
        colorHex,
      };
    };

    const sampleSteps = 240;
    const samples: MonitorFrameState[] = [];
    let minP = 0;
    let maxP = 1;
    const aliveEnd = Math.min(windowEnd, tEnd);
    const sampleSpan = Math.max(0, aliveEnd - windowStart);
    for (let i = 0; i <= sampleSteps; i++) {
      const t = windowStart + (sampleSpan * i) / sampleSteps;
      const st = evaluateSlideAt(t);
      samples.push(st);
      if (!st.destroyed && Number.isFinite(st.integratedRadius)) {
        if (st.integratedRadius < minP) minP = st.integratedRadius;
        if (st.integratedRadius > maxP) maxP = st.integratedRadius;
      }
    }
    for (let k = 0; k < svCurve.length; k++) {
      const pt = svCurve[k];
      if (pt.time < tStart || pt.time > aliveEnd) continue;
      const p =
        Math.abs(totalScroll) > 1e-7
          ? (pt.cumulative - scrollStart) / totalScroll
          : (pt.time - tStart) / slideDur;
      if (Number.isFinite(p)) {
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
    }

    const minRadius = Math.min(-0.15, minP < -0.05 ? minP - 0.1 : -0.15);
    const maxRadius = Math.max(1.15, maxP > 1.05 ? maxP + 0.1 : 1.15);

    return {
      note,
      ringSpeed,
      viewSpeed,
      hsMultiplier: 1,
      effectiveSpeed: 1,
      appearRadius: 0,
      spawnRadius: 0,
      destroyRadius: 1,
      spawnMode: 'Rewind',
      bounceDuration: 0,
      appearanceTime: tStart,
      judgeTime: tEnd,
      destroyTime: tEnd,
      windowStart,
      windowEnd,
      endTime: windowEnd,
      minRadius,
      maxRadius,
      hasCustomEffects: {
        sv: svModified,
        hs: false,
        spawn: false,
        destroy: false,
        size: hasSizeMod,
        alpha: hasAlphaMod,
        angle: hasAngleMod,
        color: hasColorMod,
        bounce: false,
      },
      samples,
      evaluateAt: evaluateSlideAt,
    };
  }

  const noteScroll = queryCumulativeScroll(svCurve, note.judgeTime);
  const tailScroll =
    note.holdDuration > 0
      ? queryCumulativeScroll(svCurve, note.judgeTime + note.holdDuration)
      : noteScroll;
  const dir = getPathDirection(spawnRadius, destroyRadius);
  const pathLen = getPathLength(spawnRadius, destroyRadius);
  const appearRadius = isTouch ? 0 : spawnRadius - dir * SPAWN_SCALE_DISTANCE;

  // Determine natural appearanceTime (scanning back up to 8s for when pathPos >= -SpawnScaleDistance)
  const absEffSpeed = Math.max(0.05, Math.abs(effectiveSpeed));
  const nominalApproach = isTouch
    ? 0.55
    : (pathLen + SPAWN_SCALE_DISTANCE) / absEffSpeed;

  // Exact MajdataViewAlpha BOUNCE direction & takeoff time (from SvController.cs)
  let bounceDirection = 1;
  let bounceStartTime = note.judgeTime;
  if (!isTouch && bounceDuration > 0 && Math.abs(hsMultiplier) > EPSILON) {
    const latestSv = getLatestNonZeroSv(svCurve, note.judgeTime);
    const signed = Math.sign(hsMultiplier * latestSv);
    bounceDirection = signed === 0 ? 1 : signed;
    const targetScroll = noteScroll - bounceDuration / (hsMultiplier * bounceDirection);
    const curveStart = svCurve.length > 0 ? svCurve[0].time : 0;
    const searchStart = Math.min(curveStart, note.judgeTime - bounceDuration * 4 - 2);
    bounceStartTime = findFirstScrollCrossing(
      svCurve,
      searchStart,
      note.judgeTime,
      targetScroll,
      hsMultiplier * bounceDirection > 0
    );
  }

  let appearanceTime = note.judgeTime - nominalApproach;
  if (bounceDuration > 0) {
    appearanceTime = bounceStartTime;
  } else if (!isTouch && svModified) {
    // Scan backward from judgeTime to locate earliest crossing of spawn-scale zone (clamped to 8s)
    const maxLookback = Math.min(8, Math.max(nominalApproach * 3, 2.5));
    const searchStart = Math.min(0, note.judgeTime - maxLookback);
    const scanSteps = 400;
    let firstVisibleTime: number | null = null;
    for (let k = 0; k <= scanSteps; k++) {
      const t = searchStart + ((note.judgeTime - searchStart) * k) / scanSteps;
      const r =
        destroyRadius -
        dir * effectiveSpeed * (noteScroll - queryCumulativeScroll(svCurve, t));
      const pPos = getPathPosition(r, spawnRadius, destroyRadius);
      if (pPos >= -SPAWN_SCALE_DISTANCE) {
        firstVisibleTime = t;
        break;
      }
    }
    if (firstVisibleTime !== null) {
      appearanceTime = Math.min(firstVisibleTime, note.judgeTime - 0.15);
    }
  }

  const destroyTime = note.judgeTime + Math.max(0, note.holdDuration);
  const windowStart = 0;
  // Single-note preview strictly ends when this note finishes being judged (head judge or hold tail judge)
  const windowEnd = Math.max(0, destroyTime);
  const endTime = windowEnd;

  // For SPAWNMODE=Once: compute earliest time `firstSpawnCrossTime` where head (or tail) crosses SPAWN
  const computeFirstSpawnCrossTime = (targetScroll: number, endT: number): number => {
    if (isTouch || spawnMode !== 'Once') return Infinity;
    if (Math.abs(effectiveSpeed) <= EPSILON) return -Infinity;
    const thresholdScroll = targetScroll - pathLen / effectiveSpeed;
    const movingUp = effectiveSpeed > 0;
    const searchStart = Math.min(0, appearanceTime - 2, svCurve[0]?.time ?? 0);
    // Quick check at start
    const sc0 = queryCumulativeScroll(svCurve, searchStart);
    if (movingUp ? sc0 >= thresholdScroll - EPSILON : sc0 <= thresholdScroll + EPSILON) {
      return searchStart;
    }
    // Check all curve breakpoints & dense grid
    const timesToCheck: number[] = [searchStart];
    for (const pt of svCurve) {
      if (pt.time > searchStart && pt.time < endT) timesToCheck.push(pt.time);
    }
    timesToCheck.push(endT);
    timesToCheck.sort((a, b) => a - b);
    for (let idx = 0; idx < timesToCheck.length - 1; idx++) {
      const a0 = timesToCheck[idx];
      const b0 = timesToCheck[idx + 1];
      const steps = Math.max(2, Math.min(24, Math.ceil((b0 - a0) * 60)));
      for (let s = 1; s <= steps; s++) {
        const t = a0 + ((b0 - a0) * s) / steps;
        const sc = queryCumulativeScroll(svCurve, t);
        if (movingUp ? sc >= thresholdScroll - EPSILON : sc <= thresholdScroll + EPSILON) {
          let lo = a0 + ((b0 - a0) * (s - 1)) / steps;
          let hi = t;
          for (let it = 0; it < 12; it++) {
            const mid = 0.5 * (lo + hi);
            const sm = queryCumulativeScroll(svCurve, mid);
            if (movingUp ? sm >= thresholdScroll - EPSILON : sm <= thresholdScroll + EPSILON) hi = mid;
            else lo = mid;
          }
          return hi;
        }
      }
    }
    return Infinity;
  };

  const firstHeadSpawnCrossTime = computeFirstSpawnCrossTime(noteScroll, note.judgeTime);
  const firstTailSpawnCrossTime =
    note.kind === 'hold' && note.holdDuration > 0
      ? computeFirstSpawnCrossTime(tailScroll, destroyTime)
      : Infinity;

  let hasSizeMod = false;
  let hasAlphaMod = false;
  let hasAngleMod = false;
  let hasColorMod = false;

  const evaluateAt = (rawTime: number): MonitorFrameState => {
    const now = Math.max(windowStart, Math.min(Math.max(windowEnd, destroyTime), rawTime));
    const destroyed = now > destroyTime + EPSILON;
    const headTime = Math.min(now, note.judgeTime);
    const curScroll = queryCumulativeScroll(svCurve, headTime);
    const currentSv = querySvMultiplier(svCurve, now);

    let integratedRadius = destroyRadius;
    let displayRadius = destroyRadius;
    let spawnScale = 1;
    let isSpawned = true;
    let hasEverCrossedSpawn = spawnMode === 'Once' && headTime >= firstHeadSpawnCrossTime - EPSILON;
    let isBeyondDestroy = false;
    let isBeyondOppositeJline = false;
    let visible = !destroyed;
    let touchProgress = 1;

    const evalRadiusSpawnState = (r: number, everCrossed: boolean) => {
      const pathPos = getPathPosition(r, spawnRadius, destroyRadius);
      const beforeSpawn = pathPos < -1e-4;
      const beyondDest = pathPos > pathLen + 1e-4;
      const beyondOppJline = dir > 0 ? r < -JLINE_RADIUS - 1e-4 : r > JLINE_RADIUS + 1e-4;
      if (spawnMode === 'Once' && everCrossed) {
        return {
          isSpawned: !beyondDest && !beyondOppJline,
          isBeyondDestroy: beyondDest,
          isBeyondOppositeJline: beyondOppJline,
          spawnScale: beyondDest || beyondOppJline ? 0 : 1,
        };
      }
      return {
        isSpawned: !beforeSpawn && !beyondDest,
        isBeyondDestroy: beyondDest,
        isBeyondOppositeJline: false,
        spawnScale: beforeSpawn
          ? Math.max(0, Math.min(1, (pathPos + SPAWN_SCALE_DISTANCE) / SPAWN_SCALE_DISTANCE))
          : beyondDest
          ? 0
          : 1,
      };
    };

    if (destroyed) {
      integratedRadius = destroyRadius;
      displayRadius = destroyRadius;
      spawnScale = 0;
      isSpawned = false;
      visible = false;
      touchProgress = 1;
    } else if (isTouch) {
      const dur = Math.max(0.05, note.judgeTime - appearanceTime);
      touchProgress = Math.max(0, Math.min(1, (headTime - appearanceTime) / dur));
      integratedRadius = touchProgress;
      displayRadius = touchProgress;
      spawnScale = touchProgress;
      isSpawned = now >= appearanceTime - EPSILON;
      visible = true;
    } else if (bounceDuration > 0) {
      // Exact MajdataViewAlpha BOUNCE + SV parabola (NoteDrop.cs / SvController.cs)
      if (now >= note.judgeTime - EPSILON) {
        // Hold head remains pinned at DESTROY after head judgement until tail completes
        integratedRadius = destroyRadius;
        displayRadius = destroyRadius;
        isSpawned = true;
        spawnScale = 1;
      } else {
        const progress =
          1 + (bounceDirection * hsMultiplier * (curScroll - noteScroll)) / bounceDuration;
        const bounceActive =
          now >= bounceStartTime - EPSILON &&
          (spawnMode === 'Once' || progress >= -EPSILON);
        if (!bounceActive) {
          integratedRadius = destroyRadius;
          displayRadius = destroyRadius;
          isSpawned = false;
          spawnScale = 0;
        } else {
          const fromApex = progress * 2 - 1;
          const excursion = (destroyRadius - spawnRadius) * (1 - fromApex * fromApex);
          integratedRadius =
            bounceDirection < 0
              ? destroyRadius + excursion
              : destroyRadius - excursion;
          displayRadius = integratedRadius;
          const st = evalRadiusSpawnState(integratedRadius, hasEverCrossedSpawn);
          isSpawned = st.isSpawned;
          isBeyondDestroy = st.isBeyondDestroy;
          isBeyondOppositeJline = st.isBeyondOppositeJline;
          spawnScale = st.spawnScale;
        }
      }
      visible = true;
    } else {
      // Strictly follow SV * HS integral everywhere along the radial track (never clamped to SPAWN)
      integratedRadius =
        destroyRadius - dir * effectiveSpeed * (noteScroll - curScroll);
      displayRadius = integratedRadius;
      const st = evalRadiusSpawnState(integratedRadius, hasEverCrossedSpawn);
      isSpawned = st.isSpawned;
      isBeyondDestroy = st.isBeyondDestroy;
      isBeyondOppositeJline = st.isBeyondOppositeJline;
      spawnScale = st.spawnScale;
      visible = true;
    }

    let tailRadius: number | null = null;
    let tailIsSpawned = true;
    if (!destroyed && note.kind === 'hold' && note.holdDuration > 0) {
      if (bounceDuration > 0) {
        // Exact MajdataViewAlpha HoldDrop.cs BOUNCE tail: coupled body moves with head, retracts after judgeTime
        const tailTravelFrom = Math.max(now, note.judgeTime);
        const remainingBody =
          dir * effectiveSpeed * (tailScroll - queryCumulativeScroll(svCurve, tailTravelFrom));
        const clampedBody = Math.max(-pathLen, Math.min(pathLen, remainingBody));
        tailRadius = displayRadius - clampedBody;
      } else {
        const tailNowScroll = queryCumulativeScroll(svCurve, now);
        tailRadius =
          destroyRadius - dir * effectiveSpeed * (tailScroll - tailNowScroll);
      }
      const tailEverCrossed =
        spawnMode === 'Once' && now >= firstTailSpawnCrossTime - EPSILON;
      tailIsSpawned = evalRadiusSpawnState(tailRadius, tailEverCrossed).isSpawned;
    }

    const evalPropScalar = (
      ev: ChartEffectEvent | null,
      fallback: number,
      useY = false
    ): number => {
      if (!ev) return fallback;
      if (ev.transition) {
        const origin = ev.live ? ev.time : appearanceTime;
        return evalTransitionScalar(ev.transition, now - origin, useY);
      }
      return useY ? ev.y : ev.x;
    };

    const propTime = Math.min(now, destroyTime);
    const sizeEv = findProperty('SIZE', propTime, note.kind !== 'blockarea');
    const alphaEv = findProperty('ALPHA', propTime, note.kind !== 'blockarea');
    const angleEv = findProperty('ANGLE', propTime, note.kind !== 'blockarea');
    const colorEv = findProperty('COLOR', propTime, note.kind !== 'blockarea');

    if (sizeEv) hasSizeMod = true;
    if (alphaEv) hasAlphaMod = true;
    if (angleEv) hasAngleMod = true;
    if (colorEv) hasColorMod = true;

    const sizeX = Math.max(0.05, evalPropScalar(sizeEv, 1, false));
    const sizeY = Math.max(0.05, evalPropScalar(sizeEv, 1, true));
    const alpha = Math.max(0, Math.min(1, evalPropScalar(alphaEv, 1, false)));
    const angle = evalPropScalar(angleEv, 0, false);

    let colorHex: string | null = null;
    if (colorEv) {
      if (colorEv.transition) {
        const origin = colorEv.live ? colorEv.time : appearanceTime;
        colorHex = `#${evalTransitionColor(colorEv.transition, propTime - origin)}`;
      } else if (colorEv.colorHex) {
        colorHex = `#${colorEv.colorHex}`;
      }
    }

    return {
      time: now,
      timeToJudge: now - note.judgeTime,
      integratedRadius,
      displayRadius,
      tailRadius,
      tailIsSpawned,
      touchProgress,
      spawnScale,
      isSpawned,
      hasEverCrossedSpawn,
      isBeyondDestroy,
      isBeyondOppositeJline,
      visible,
      judged: now >= note.judgeTime - EPSILON,
      destroyed,
      currentSv,
      velocity: isTouch || destroyed ? 0 : dir * effectiveSpeed * currentSv,
      sizeX,
      sizeY,
      alpha,
      angle,
      colorHex,
    };
  };

  // Pre-sample across the full alive span inside [windowStart, windowEnd]:
  // - Reachable domain covers the note's actual alive trajectory (head & hold tail)
  // - Always guarantees at least the visible playfield [-5.4, +5.4] when the note's reachable span is small
  // - Never adds giant proportional padding on sides the note never visits
  const sampleSteps = 240;
  const samples: MonitorFrameState[] = [];
  let minR = isTouch
    ? 0
    : Math.min(-PLAYFIELD_VISIBLE_RADIUS, appearRadius, spawnRadius, destroyRadius);
  let maxR = isTouch
    ? 1
    : Math.max(PLAYFIELD_VISIBLE_RADIUS, appearRadius, spawnRadius, destroyRadius);

  const aliveEnd = Math.min(windowEnd, destroyTime);
  const sampleSpan = Math.max(0, aliveEnd - windowStart);
  for (let i = 0; i <= sampleSteps; i++) {
    const t = windowStart + (sampleSpan * i) / sampleSteps;
    const st = evaluateAt(t);
    samples.push(st);
    if (!isTouch && !st.destroyed && Number.isFinite(st.integratedRadius)) {
      minR = Math.min(minR, st.integratedRadius);
      maxR = Math.max(maxR, st.integratedRadius);
    }
    if (!isTouch && !st.destroyed && st.tailRadius !== null && Number.isFinite(st.tailRadius)) {
      minR = Math.min(minR, st.tailRadius);
      maxR = Math.max(maxR, st.tailRadius);
    }
  }

  // Include exact SV curve breakpoints in O(E) (radial-only, avoiding O(E^2) property scans)
  if (!isTouch && svCurve.length > 0) {
    const isHoldWithDur = note.kind === 'hold' && note.holdDuration > 0;
    for (let k = 0; k < svCurve.length; k++) {
      const pt = svCurve[k];
      if (pt.time < windowStart || pt.time > aliveEnd) continue;
      if (bounceDuration > 0) {
        if (pt.time < note.judgeTime && pt.time >= bounceStartTime - EPSILON) {
          const progress =
            1 + (bounceDirection * hsMultiplier * (pt.cumulative - noteScroll)) / bounceDuration;
          if (spawnMode === 'Once' || progress >= -EPSILON) {
            const fromApex = progress * 2 - 1;
            const excursion = (destroyRadius - spawnRadius) * (1 - fromApex * fromApex);
            const r = bounceDirection < 0 ? destroyRadius + excursion : destroyRadius - excursion;
            if (Number.isFinite(r)) {
              if (r < minR) minR = r;
              if (r > maxR) maxR = r;
            }
          }
        }
      } else {
        if (pt.time <= note.judgeTime + EPSILON) {
          const headR = destroyRadius - dir * effectiveSpeed * (noteScroll - pt.cumulative);
          if (Number.isFinite(headR)) {
            if (headR < minR) minR = headR;
            if (headR > maxR) maxR = headR;
          }
        }
        if (isHoldWithDur) {
          const tailR = destroyRadius - dir * effectiveSpeed * (tailScroll - pt.cumulative);
          if (Number.isFinite(tailR)) {
            if (tailR < minR) minR = tailR;
            if (tailR > maxR) maxR = tailR;
          }
        }
      }
    }
  }

  return {
    note,
    ringSpeed,
    viewSpeed,
    hsMultiplier,
    effectiveSpeed,
    appearRadius,
    spawnRadius,
    destroyRadius,
    spawnMode,
    bounceDuration,
    appearanceTime,
    judgeTime: note.judgeTime,
    destroyTime,
    windowStart,
    windowEnd,
    endTime,
    minRadius: isTouch ? -0.1 : minR,
    maxRadius: isTouch ? 1.15 : maxR,
    hasCustomEffects: {
      sv: svModified,
      hs: hsEv !== null,
      spawn: spawnEv !== null,
      destroy: destroyEv !== null,
      size: hasSizeMod,
      alpha: hasAlphaMod,
      angle: hasAngleMod,
      color: hasColorMod,
      bounce: bounceDuration > 0,
    },
    samples,
    evaluateAt,
  };
}

// =========================================================================
// Fast Whole-Chart Visible-Playfield Engine for AQ Full-Track Preview O(E + N)
// =========================================================================

export interface AqVisibleNoteFrame {
  note: ParsedMonitorNote;
  slot16: number;
  isTouch: boolean;
  destroyed: boolean;
  headRadius: number;
  tailRadius: number | null;
  destroyRadius: number;
  isSpawned: boolean;
  isBeyondDestroy: boolean;
  isBeyondOppositeJline: boolean;
  spawnScale: number;
  alpha: number;
  colorHex: string | null;
  hitFlash: number;
}

interface AqPreparedNote {
  note: ParsedMonitorNote;
  slot16: number;
  isTouch: boolean;
  curveIdx: number;
  effectiveSpeed: number;
  spawnRadius: number;
  destroyRadius: number;
  dir: number;
  pathLen: number;
  noteScroll: number;
  tailScroll: number;
  appearanceTime: number;
  destroyTime: number;
  colorHex: string | null;
  alpha: number;
  isFake: boolean;
}

export interface AqPreviewEngine {
  noteCount: number;
  hasDZoneNotes: boolean;
  windowEnd: number;
  appearRadius: number;
  spawnRadius: number;
  destroyRadius: number;
  /** Reachable preview domain bounds (always >= [-5.4, +5.4]; expands when expandReachableBounds is true) */
  domainMinR: number;
  domainMaxR: number;
  /**
   * Evaluate notes currently inside the active preview domain
   * (plus active hit flashes within 0.16s after judgeTime) in O(N) arithmetic ops.
   */
  getVisibleNotesAt: (playTime: number) => AqVisibleNoteFrame[];
}

function resolveSixteenSlotIndexFast(note: ParsedMonitorNote): number {
  const lbl = note.buttonLabel.trim();
  const isD = Boolean(note.isDZone) || /^D[1-8]$/i.test(lbl) || /^[1-8]d$/i.test(lbl);
  const digitM = lbl.match(/([1-8])/);
  const btn = digitM ? Number(digitM[1]) : 4;
  return (btn - 1) * 2 + (isD ? 0 : 1);
}

/**
 * Build a lightweight O(E + N) whole-chart preview engine for AQ Full-Track Preview.
 * Shares SV scroll curves across notes of the same target priority and avoids allocating
 * per-note sample arrays or running O(N * E) breakpoint scans.
 */
export function buildAqPreviewEngine(
  chart: ParsedMonitorChart,
  ringSpeed = 7.5,
  options?: { expandReachableBounds?: boolean }
): AqPreviewEngine {
  const defaultAppear = DEFAULT_SPAWN_RADIUS - SPAWN_SCALE_DISTANCE;
  const laneNotes = chart.notes.filter((n) => n.kind !== 'slide');
  if (laneNotes.length === 0) {
    return {
      noteCount: 0,
      hasDZoneNotes: false,
      windowEnd: 0,
      appearRadius: defaultAppear,
      spawnRadius: DEFAULT_SPAWN_RADIUS,
      destroyRadius: DEFAULT_DESTROY_RADIUS,
      domainMinR: -PLAYFIELD_VISIBLE_RADIUS,
      domainMaxR: PLAYFIELD_VISIBLE_RADIUS,
      getVisibleNotesAt: () => [],
    };
  }

  const viewSpeed = toViewNoteSpeed(ringSpeed);
  const svEvents = chart.events.filter((e) => e.property === 'SV');
  const eventsByProp = new Map<ChartEffectEvent['property'], ChartEffectEvent[]>();
  for (const ev of chart.events) {
    if (ev.property === 'SV') continue;
    let list = eventsByProp.get(ev.property);
    if (!list) {
      list = [];
      eventsByProp.set(ev.property, list);
    }
    list.push(ev);
  }

  // Precompute which explicit noteType SV overrides exist per stream so notes sharing
  // the same resolved SV channel reuse one single ScrollPoint curve (e.g. `slide` SV won't
  // duplicate global curves for `tap`, `hold`, `star`, `each`, `break`!).
  const typedSvTargetsByStream = new Map<number, Set<string>>();
  for (let i = 0; i < svEvents.length; i++) {
    const ev = svEvents[i];
    if (!ev.noteType) continue;
    let set = typedSvTargetsByStream.get(ev.streamIndex);
    if (!set) {
      set = new Set<string>();
      typedSvTargetsByStream.set(ev.streamIndex, set);
    }
    set.add(ev.noteType);
  }
  const curveCache = new Map<string, number>();
  const curves: ScrollPoint[][] = [];

  const getCurveIdx = (streamIndex: number, targetPriority: string[]): number => {
    const streamTargets = typedSvTargetsByStream.get(streamIndex);
    let resolvedTyped = '';
    if (streamTargets && streamTargets.size > 0) {
      for (let k = 0; k < targetPriority.length; k++) {
        if (streamTargets.has(targetPriority[k])) {
          resolvedTyped = targetPriority[k];
          break;
        }
      }
    }
    const key = `${streamIndex}:${resolvedTyped || 'global'}`;
    const cached = curveCache.get(key);
    if (cached !== undefined) return cached;
    const { points } = buildScrollCurveForNote(
      svEvents,
      streamIndex,
      resolvedTyped ? [resolvedTyped] : []
    );
    const idx = curves.length;
    curves.push(points);
    curveCache.set(key, idx);
    return idx;
  };

  const lookupStaticProp = (
    prop: ChartEffectEvent['property'],
    note: ParsedMonitorNote,
    targetPriority: string[],
    allowGlobal: boolean
  ): ChartEffectEvent | null => {
    const list = eventsByProp.get(prop);
    if (!list || list.length === 0) return null;
    const findBest = (type: string, live: boolean): ChartEffectEvent | null => {
      let found: ChartEffectEvent | null = null;
      for (let i = 0; i < list.length; i++) {
        const ev = list[i];
        if (
          ev.streamIndex === note.streamIndex &&
          ev.noteType === type &&
          ev.live === live &&
          ev.time <= note.judgeTime + EPSILON
        ) {
          if (
            !found ||
            ev.time > found.time ||
            (ev.time === found.time && ev.sourcePos >= found.sourcePos)
          ) {
            found = ev;
          }
        }
      }
      return found && !found.reset ? found : null;
    };
    for (const live of [true, false]) {
      for (const tk of targetPriority) {
        if (note.kind === 'blockarea' && tk !== 'blockarea') continue;
        if (note.isMine && prop === 'COLOR' && tk !== 'mine') continue;
        const hit = findBest(tk, live);
        if (hit) return hit;
      }
    }
    if (allowGlobal && !(note.isMine && prop === 'COLOR')) {
      return findBest('', true) ?? findBest('', false);
    }
    return null;
  };

  let hasDZoneNotes = false;
  let windowEnd = chart.totalDuration;
  const prepared: AqPreparedNote[] = new Array(laneNotes.length);

  for (let i = 0; i < laneNotes.length; i++) {
    const note = laneNotes[i];
    const isTouch =
      note.kind === 'touch' || note.kind === 'touchhold' || note.kind === 'blockarea';
    if (
      !hasDZoneNotes &&
      (Boolean(note.isDZone) || /^D[1-8]$/i.test(note.buttonLabel) || /^[1-8]d$/i.test(note.buttonLabel))
    ) {
      hasDZoneNotes = true;
    }

    const targetPriority: string[] = [];
    if (note.isMine) targetPriority.push('mine');
    if (note.isBreak) targetPriority.push('break');
    if (note.isEach) targetPriority.push('each');
    targetPriority.push(note.kind);
    if (note.kind === 'star') targetPriority.push('tap');

    const curveIdx = getCurveIdx(note.streamIndex, targetPriority);
    const svCurve = curves[curveIdx];

    const hsEv = lookupStaticProp('HS', note, targetPriority, true);
    const hsMultiplier = hsEv?.transition ? hsEv.transition.from : hsEv?.x ?? 1;
    const effectiveSpeed = viewSpeed * hsMultiplier;

    const spawnEv = !isTouch ? lookupStaticProp('SPAWN', note, targetPriority, true) : null;
    const destroyEv = !isTouch ? lookupStaticProp('DESTROY', note, targetPriority, true) : null;
    const spawnRadius = isTouch ? 0 : spawnEv?.x ?? DEFAULT_SPAWN_RADIUS;
    const destroyRadius = isTouch ? DEFAULT_DESTROY_RADIUS : destroyEv?.x ?? DEFAULT_DESTROY_RADIUS;
    const dir = getPathDirection(spawnRadius, destroyRadius);
    const pathLen = getPathLength(spawnRadius, destroyRadius);

    const noteScroll = queryCumulativeScroll(svCurve, note.judgeTime);
    const destroyTime = note.judgeTime + Math.max(0, note.holdDuration);
    if (destroyTime > windowEnd) windowEnd = destroyTime;
    const tailScroll =
      note.holdDuration > 0 ? queryCumulativeScroll(svCurve, destroyTime) : noteScroll;

    const colorEv = lookupStaticProp('COLOR', note, targetPriority, note.kind !== 'blockarea');
    const alphaEv = lookupStaticProp('ALPHA', note, targetPriority, note.kind !== 'blockarea');
    const fakeEv = lookupStaticProp('FAKE', note, targetPriority, true);

    prepared[i] = {
      note,
      slot16: resolveSixteenSlotIndexFast(note),
      isTouch,
      curveIdx,
      effectiveSpeed,
      spawnRadius,
      destroyRadius,
      dir,
      pathLen,
      noteScroll,
      tailScroll,
      appearanceTime: isTouch ? note.judgeTime - 0.55 : note.judgeTime - (pathLen + SPAWN_SCALE_DISTANCE) / Math.max(0.05, Math.abs(effectiveSpeed)),
      destroyTime,
      colorHex: colorEv?.colorHex ? `#${colorEv.colorHex}` : null,
      alpha: alphaEv ? Math.max(0, Math.min(1, alphaEv.x)) : 1,
      isFake: Boolean(note.isFake || (fakeEv && fakeEv.x >= 0.5)),
    };
  }

  const ref = prepared[0];
  const refSpawn = ref.isTouch ? DEFAULT_SPAWN_RADIUS : ref.spawnRadius;
  const refDestroy = ref.isTouch ? DEFAULT_DESTROY_RADIUS : ref.destroyRadius;
  const refDir = getPathDirection(refSpawn, refDestroy);
  const refAppear = refSpawn - refDir * SPAWN_SCALE_DISTANCE;

  let domainMinR = -PLAYFIELD_VISIBLE_RADIUS;
  let domainMaxR = PLAYFIELD_VISIBLE_RADIUS;

  // When requested (e.g. Spectrum Simulator), scan every note's SV breakpoints across its lifetime
  // so outer reachable regions beyond [-5.4, +5.4] are opened for manual zoom/scroll (ONLY where notes actually reach).
  if (options?.expandReachableBounds) {
    let reachMin = Infinity;
    let reachMax = -Infinity;
    for (let i = 0; i < prepared.length; i++) {
      const p = prepared[i];
      if (p.isTouch) continue;
      const svCurve = curves[p.curveIdx];
      const checkTime = (t: number) => {
        if (t < -EPSILON || t > p.destroyTime + EPSILON) return;
        const curScroll = queryCumulativeScroll(svCurve, Math.max(0, t));
        const headR =
          t >= p.note.judgeTime - EPSILON
            ? p.destroyRadius
            : p.destroyRadius - p.dir * p.effectiveSpeed * (p.noteScroll - curScroll);
        if (headR < reachMin) reachMin = headR;
        if (headR > reachMax) reachMax = headR;
        if (p.note.kind === 'hold' && p.note.holdDuration > 0) {
          const tailR = p.destroyRadius - p.dir * p.effectiveSpeed * (p.tailScroll - curScroll);
          if (tailR < reachMin) reachMin = tailR;
          if (tailR > reachMax) reachMax = tailR;
        }
      };
      checkTime(0);
      checkTime(p.note.judgeTime);
      checkTime(p.destroyTime);
      for (let k = 0; k < svCurve.length; k++) {
        const ptT = svCurve[k].time;
        if (ptT > 0 && ptT < p.destroyTime) {
          checkTime(ptT);
        }
      }
    }
    if (Number.isFinite(reachMin) && reachMin < -PLAYFIELD_VISIBLE_RADIUS) {
      domainMinR = Math.min(-PLAYFIELD_VISIBLE_RADIUS, reachMin - 0.45);
    }
    if (Number.isFinite(reachMax) && reachMax > PLAYFIELD_VISIBLE_RADIUS) {
      domainMaxR = Math.max(PLAYFIELD_VISIBLE_RADIUS, reachMax + 0.45);
    }
  }

  const VISIBLE_MARGIN = 0.45;
  const visLo = domainMinR - VISIBLE_MARGIN;
  const visHi = domainMaxR + VISIBLE_MARGIN;
  const curveScrolls = new Float64Array(curves.length);

  // Pre-group live ALPHAV events by streamIndex so dual-stream <ALPHAV*0/1> previews accurately in O(log E)
  const liveAlphaByStream = new Map<number, ChartEffectEvent[]>();
  const allAlphaEvs = eventsByProp.get('ALPHA');
  if (allAlphaEvs) {
    for (let i = 0; i < allAlphaEvs.length; i++) {
      const ev = allAlphaEvs[i];
      if (!ev.live || ev.noteType !== '') continue;
      let list = liveAlphaByStream.get(ev.streamIndex);
      if (!list) {
        list = [];
        liveAlphaByStream.set(ev.streamIndex, list);
      }
      list.push(ev);
    }
    for (const list of liveAlphaByStream.values()) {
      list.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.sourcePos - b.sourcePos));
    }
  }

  const evalStreamLiveAlphaAt = (streamIndex: number, t: number): number | null => {
    const list = liveAlphaByStream.get(streamIndex);
    if (!list || list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].time <= t + EPSILON) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best < 0) return null;
    const ev = list[best];
    if (ev.reset) return null;
    if (ev.transition) {
      return Math.max(0, Math.min(1, evalTransitionScalar(ev.transition, t - ev.time, false)));
    }
    return Math.max(0, Math.min(1, ev.x));
  };

  const getVisibleNotesAt = (rawTime: number): AqVisibleNoteFrame[] => {
    const now = Math.max(0, Math.min(windowEnd, rawTime));
    for (let c = 0; c < curves.length; c++) {
      curveScrolls[c] = queryCumulativeScroll(curves[c], now);
    }
    const streamAlphaCache = new Map<number, number | null>();
    if (liveAlphaByStream.size > 0) {
      for (const sIdx of liveAlphaByStream.keys()) {
        streamAlphaCache.set(sIdx, evalStreamLiveAlphaAt(sIdx, now));
      }
    }

    const out: AqVisibleNoteFrame[] = [];
    for (let i = 0; i < prepared.length; i++) {
      const p = prepared[i];
      const liveAlpha =
        p.note.kind !== 'blockarea' ? streamAlphaCache.get(p.note.streamIndex) ?? null : null;
      const effAlpha = liveAlpha !== null ? liveAlpha : p.alpha;
      const hitAge = now - p.note.judgeTime;
      const hitFlash =
        !p.isFake && effAlpha > 0.01 && hitAge >= 0 && hitAge <= 0.16
          ? 1 - hitAge / 0.16
          : 0;

      if (now > p.destroyTime + EPSILON) {
        if (hitFlash > 0) {
          out.push({
            note: p.note,
            slot16: p.slot16,
            isTouch: p.isTouch,
            destroyed: true,
            headRadius: p.destroyRadius,
            tailRadius: null,
            destroyRadius: p.destroyRadius,
            isSpawned: false,
            isBeyondDestroy: false,
            isBeyondOppositeJline: false,
            spawnScale: 0,
            alpha: effAlpha,
            colorHex: p.colorHex,
            hitFlash,
          });
        }
        continue;
      }

      if (effAlpha <= 0.001) continue;

      if (p.isTouch) {
        if (now < p.appearanceTime - EPSILON) continue;
        const dur = Math.max(0.05, p.note.judgeTime - p.appearanceTime);
        const progress = Math.max(0, Math.min(1, (Math.min(now, p.note.judgeTime) - p.appearanceTime) / dur));
        out.push({
          note: p.note,
          slot16: p.slot16,
          isTouch: true,
          destroyed: false,
          headRadius: p.destroyRadius,
          tailRadius: null,
          destroyRadius: p.destroyRadius,
          isSpawned: true,
          isBeyondDestroy: false,
          isBeyondOppositeJline: false,
          spawnScale: progress,
          alpha: effAlpha,
          colorHex: p.colorHex,
          hitFlash,
        });
        continue;
      }

      const curScroll = curveScrolls[p.curveIdx];
      const headRadius =
        now >= p.note.judgeTime - EPSILON
          ? p.destroyRadius
          : p.destroyRadius - p.dir * p.effectiveSpeed * (p.noteScroll - curScroll);

      let tailRadius: number | null = null;
      if (p.note.kind === 'hold' && p.note.holdDuration > 0) {
        tailRadius = p.destroyRadius - p.dir * p.effectiveSpeed * (p.tailScroll - curScroll);
        const loR = Math.min(headRadius, tailRadius);
        const hiR = Math.max(headRadius, tailRadius);
        if (hiR < visLo || loR > visHi) continue;
      } else {
        if (headRadius < visLo || headRadius > visHi) continue;
      }

      const pathPos = getPathPosition(headRadius, p.spawnRadius, p.destroyRadius);
      const beforeSpawn = pathPos < -1e-4;
      const beyondDest = pathPos > p.pathLen + 1e-4;
      const isSpawned = !beforeSpawn && !beyondDest;
      const spawnScale = beforeSpawn
        ? Math.max(0, Math.min(1, (pathPos + SPAWN_SCALE_DISTANCE) / SPAWN_SCALE_DISTANCE))
        : beyondDest
        ? 0
        : 1;

      out.push({
        note: p.note,
        slot16: p.slot16,
        isTouch: false,
        destroyed: false,
        headRadius,
        tailRadius,
        destroyRadius: p.destroyRadius,
        isSpawned,
        isBeyondDestroy: beyondDest,
        isBeyondOppositeJline: false,
        spawnScale,
        alpha: effAlpha,
        colorHex: p.colorHex,
        hitFlash,
      });
    }
    return out;
  };

  return {
    noteCount: prepared.length,
    hasDZoneNotes,
    windowEnd,
    appearRadius: refAppear,
    spawnRadius: refSpawn,
    destroyRadius: refDestroy,
    domainMinR,
    domainMaxR,
    getVisibleNotesAt,
  };
}
