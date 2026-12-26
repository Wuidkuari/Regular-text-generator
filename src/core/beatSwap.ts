/**
 * Beat 2 <-> Beat 4 Swap & Surprise SV Gimmick Generator ("二四拍对换").
 *
 * Uses exact rational whole-note arithmetic so mixed divisions (e.g. {12} triplets
 * alongside {16} sixteenths) swap cleanly between Beat 2 and Beat 4 with zero drift,
 * while preserving BPM changes on the musical timeline and injecting expressive
 * MajdataViewAlpha SV transitions that create a dramatic "sudden chart shift" feel.
 */

import {
  analyzeAlphaOutput,
  findKnownAlphaTagEnd,
  formatNoteStreamBlock,
  isNoteCategoryAlphaTag,
} from './alphaSyntax';
import { GenerationResult, formatNumericValue } from './generator';
import { AqSourceMeta, inspectAqSourceMeta } from './aqConverter';

export type BeatSwapPattern = 'swap_2_4' | 'swap_1_3' | 'reverse_4' | 'none';

export type BeatSwapSvStyle =
  | 'snap_freeze'
  | 'tape_rewind'
  | 'quantum_blink'
  | 'offbeat_surge'
  | 'bait_ambush'
  | 'glitch_stutter'
  | 'alphav_switch'
  | 'none';

export type BeatSwapSvScope = 'every_measure' | 'first_measure' | 'odd_measures';

export type BeatSwapVisualFx = 'none' | 'flash' | 'glitch' | 'neon';

export interface BeatSwapSvPresetMeta {
  id: BeatSwapSvStyle;
  name: string;
  badge: string;
  desc: string;
}

export const BEAT_SWAP_SV_PRESETS: ReadonlyArray<BeatSwapSvPresetMeta> = [
  {
    id: 'snap_freeze',
    name: '刹停突变',
    badge: '冻结+急拉',
    desc: '对换拍前瞬间冻结为 SV=0，随即高倍速将对换音符猛拉至判定线，强烈制造“谱面突然换拍”的错觉',
  },
  {
    id: 'tape_rewind',
    name: '倒带回溯',
    badge: '负流速倒流',
    desc: '对换拍前短暂触发负流速令音符倒退，随后高正流速冲回对换拍，营造“时间倒流改谱”演出感',
  },
  {
    id: 'quantum_blink',
    name: '拍间瞬移',
    badge: '奇滑偶闪',
    desc: '一/三拍保持匀速流动，二/四对换拍采用极短瞬移脉冲 + 悬停定格，奇偶拍质感形成鲜明反差',
  },
  {
    id: 'offbeat_surge',
    name: '反拍心跳',
    badge: '原生SV函数',
    desc: '一/三拍压低流速营造迟缓错觉，二/四对换拍用原生 expoout 函数爆发加速，突出重音切分突变',
  },
  {
    id: 'bait_ambush',
    name: '假减速突脸',
    badge: '诱骗+突袭',
    desc: '进入对换拍前先平滑减速至近乎停滞，临判定前突然高流速突袭，极具“原谱突然变脸”的反差感',
  },
  {
    id: 'glitch_stutter',
    name: '错位撕裂',
    badge: '正负抖动',
    desc: '对换拍前触发四段极速正负折返微脉冲，让音符视觉撕裂抖动后切入对换后的二四拍',
  },
  {
    id: 'alphav_switch',
    name: '交替切换音符流',
    badge: '非SV特效',
    desc: '保留原谱为主音符流，在开头复制并行音符流承载转换谱面，以 <ALPHAV*0/1> 与 <FAKE*TRUE/FALSE> 交替显隐切换，不对换拍位时也会输出双流便于对比/分别加特效',
  },
  {
    id: 'none',
    name: '无预制特效',
    badge: '仅换拍',
    desc: '不注入额外 SV 或双流特效，仅执行上方拍位对换与 Hold 截断设置',
  },
];

export const BEAT_SWAP_PATTERNS: ReadonlyArray<{
  id: BeatSwapPattern;
  label: string;
  orderHint: string;
}> = [
  { id: 'swap_2_4', label: '2 ↔ 4 拍对换', orderHint: '1 · 4 · 3 · 2' },
  { id: 'swap_1_3', label: '1 ↔ 3 拍对换', orderHint: '3 · 2 · 1 · 4' },
  { id: 'reverse_4', label: '整小节倒序', orderHint: '4 · 3 · 2 · 1' },
  { id: 'none', label: '不对换', orderHint: '1 · 2 · 3 · 4' },
];

export interface BeatSwapConfig {
  sourceChart: string;
  fallbackBpm: number;
  fallbackDiv: number;
  pattern: BeatSwapPattern;
  /** Beat offset (0..3) if pasted snippet doesn't start on beat 1 of a measure */
  startBeatOffset: number;
  /** Move non-SV source effect tags together with their swapped beat */
  moveEffectsWithBeat: boolean;
  /** Truncate any Hold / TouchHold whose duration crosses a beat boundary (modifying its [div:cnt]) */
  truncateHoldAtBeat: boolean;
  /** Optional extra indent subtracted from truncated hold durations (ratio e.g. '16:1' or seconds e.g. '0.05'; default '0') */
  truncateHoldIndentExpr: string;
  svStyle: BeatSwapSvStyle;
  /** For `alphav_switch`: switch ALPHAV immediately after the previous beat's last note finishes (default true) */
  earlyStreamSwitch: boolean;
  /** Intensity multiplier (0.5 ~ 3.0) scaling SV contrast / rewind / burst peaks */
  svIntensity: number;
  svScope: BeatSwapSvScope;
  visualFx: BeatSwapVisualFx;
  restoreSvAtEnd: boolean;
  precision: number;
  wrapPerMeasure: boolean;
  wrapMaxCharsPerLine: number;
  wrapPreserveItems: boolean;
}

export function createDefaultBeatSwapConfig(): BeatSwapConfig {
  return {
    sourceChart: '(140)\n{8}1,2,3,4,5,6,7,8,\n1,3,2,4,5,7,6,8,',
    fallbackBpm: 120,
    fallbackDiv: 16,
    pattern: 'swap_2_4',
    startBeatOffset: 0,
    moveEffectsWithBeat: true,
    truncateHoldAtBeat: false,
    truncateHoldIndentExpr: '0',
    svStyle: 'snap_freeze',
    earlyStreamSwitch: true,
    svIntensity: 1.2,
    svScope: 'every_measure',
    visualFx: 'none',
    restoreSvAtEnd: true,
    precision: 2,
    wrapPerMeasure: true,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
  };
}

export function cloneBeatSwapConfig(cfg: BeatSwapConfig): BeatSwapConfig {
  return { ...cfg };
}

export function areBeatSwapConfigsEqual(a: BeatSwapConfig, b: BeatSwapConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function analyzeBeatSwapSourceMeta(source: string): AqSourceMeta {
  return inspectAqSourceMeta(source);
}

// =========================================================================
// Exact Rational Arithmetic (whole-note units: 1 measure = 1/1, 1 beat = 1/4)
// =========================================================================

interface Rat {
  n: number;
  d: number;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function rat(n: number, d = 1): Rat {
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return { n: 0, d: 1 };
  const sign = d < 0 ? -1 : 1;
  const nn = Math.round(n) * sign;
  const dd = Math.round(Math.abs(d));
  if (nn === 0) return { n: 0, d: 1 };
  const g = gcdInt(nn, dd);
  return { n: nn / g, d: dd / g };
}

function ratAdd(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

function ratSub(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d);
}

function ratCmp(a: Rat, b: Rat): number {
  const diff = a.n * b.d - b.n * a.d;
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}

function ratKey(r: Rat): string {
  return `${r.n}/${r.d}`;
}

function formatCleanNum(v: number, precision = 2): string {
  if (!Number.isFinite(v)) return '1';
  const s = formatNumericValue(v, precision);
  return s === '-0' ? '0' : s;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// =========================================================================
// Source Chart Parser into Exact Rational Beat Slots
// =========================================================================

interface RawSlotEvent {
  pos: Rat;
  bpm: number | null;
  activeBpm: number;
  noteParts: string[];
  effectTags: string[];
  svTags: string[];
}

interface ParsedRationalChart {
  events: RawSlotEvent[];
  totalPos: Rat;
  firstBpm: number | null;
  firstDiv: number | null;
  noteSlotCount: number;
}

function parseChartToRationalSlots(
  source: string,
  fallbackBpm: number,
  fallbackDiv: number
): ParsedRationalChart {
  const events: RawSlotEvent[] = [];
  let bpm = Math.max(1, fallbackBpm || 120);
  let div = Math.max(1, Math.round(fallbackDiv) || 16);
  let firstBpm: number | null = null;
  let firstDiv: number | null = null;
  let curPos: Rat = rat(0, 1);
  let noteSlotCount = 0;

  let slotBpm: number | null = null;
  let slotNotes = '';
  let slotEffects: string[] = [];
  let slotSvTags: string[] = [];

  const flushComma = () => {
    const trimmedNotes = slotNotes
      .replace(/\r?\n/g, '')
      .replace(/\s+/g, '')
      .trim();
    const noteParts = trimmedNotes
      ? trimmedNotes.split('/').filter((p) => p.length > 0 && p !== 'E')
      : [];
    if (noteParts.length > 0) noteSlotCount++;
    if (
      slotBpm !== null ||
      noteParts.length > 0 ||
      slotEffects.length > 0 ||
      slotSvTags.length > 0
    ) {
      events.push({
        pos: curPos,
        bpm: slotBpm,
        activeBpm: bpm,
        noteParts,
        effectTags: slotEffects,
        svTags: slotSvTags,
      });
    }
    curPos = ratAdd(curPos, rat(1, div));
    slotBpm = null;
    slotNotes = '';
    slotEffects = [];
    slotSvTags = [];
  };

  const len = source.length;
  let i = 0;
  while (i < len) {
    const ch = source[i];

    // Block comment |** ... |
    if (ch === '|' && source[i + 1] === '*' && source[i + 2] === '*') {
      const end = source.indexOf('|', i + 3);
      i = end === -1 ? len : end + 1;
      continue;
    }
    // Line comment || ...
    if (ch === '|' && source[i + 1] === '|') {
      const nl = source.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    // Skip stream/section directives @...
    if (ch === '@') {
      if (source[i + 1] === '*') {
        i += 2;
        continue;
      }
      if (source[i + 1] === '(') {
        const close = source.indexOf(')', i + 2);
        i = close === -1 ? len : close + 1;
        continue;
      }
      const hexM = source.slice(i + 1).match(/^(?:NULL|[0-9a-fA-F]{6})\b/);
      if (hexM) {
        i += 1 + hexM[0].length;
        continue;
      }
      i++;
      continue;
    }
    if (ch === '*' && source[i + 1] === '@') {
      i += 2;
      continue;
    }
    // BPM marker (140)
    if (ch === '(') {
      const close = source.indexOf(')', i + 1);
      if (close !== -1) {
        const val = Number(source.slice(i + 1, close).trim());
        if (Number.isFinite(val) && val > 0) {
          bpm = val;
          if (firstBpm === null) firstBpm = val;
          slotBpm = val;
          i = close + 1;
          continue;
        }
      }
    }
    // Division marker {16} or {#sec}
    if (ch === '{') {
      const close = source.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = source.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) {
            const approxDiv = Math.max(1, Math.min(256, Math.round(240 / (bpm * sec))));
            div = approxDiv;
            if (firstDiv === null) firstDiv = approxDiv;
          }
        } else {
          const val = Number(inner);
          if (Number.isFinite(val) && val > 0) {
            div = Math.max(1, Math.round(val));
            if (firstDiv === null) firstDiv = div;
          }
        }
        i = close + 1;
        continue;
      }
    }
    // Known Alpha command tag <CMD*...> (never confuses Simai arc slides 1<5)
    if (ch === '<') {
      const tagEnd = findKnownAlphaTagEnd(source, i);
      if (tagEnd !== -1) {
        const rawTag = source.slice(i, tagEnd + 1);
        const cmdName = rawTag.slice(1, rawTag.indexOf('*')).trim().toUpperCase();
        if (cmdName === 'SV') {
          slotSvTags.push(rawTag);
        } else {
          slotEffects.push(rawTag);
        }
        i = tagEnd + 1;
        continue;
      }
    }
    if (ch === ',') {
      flushComma();
      i++;
      continue;
    }
    if (ch === 'E' && (i === len - 1 || /[\s\r\n]/.test(source[i + 1]))) {
      i++;
      continue;
    }
    slotNotes += ch;
    i++;
  }

  return {
    events,
    totalPos: curPos,
    firstBpm,
    firstDiv,
    noteSlotCount,
  };
}

// =========================================================================
// Beat Swap Permutation + SV Gimmick Timeline Injection
// =========================================================================

function getPatternPermutation(pattern: BeatSwapPattern): [number, number, number, number] {
  switch (pattern) {
    case 'swap_1_3':
      return [2, 1, 0, 3];
    case 'reverse_4':
      return [3, 2, 1, 0];
    case 'none':
      return [0, 1, 2, 3];
    case 'swap_2_4':
    default:
      return [0, 3, 2, 1];
  }
}

/** Beat indices (0..3) where SV/filter gimmicks trigger (for `none`, still triggers on backbeats 2 & 4). */
function getSwappedBeatIndices(pattern: BeatSwapPattern): number[] {
  switch (pattern) {
    case 'swap_1_3':
      return [0, 2];
    case 'reverse_4':
      return [0, 1, 2, 3];
    case 'none':
    case 'swap_2_4':
    default:
      return [1, 3];
  }
}

interface TimelineBucket {
  pos: Rat;
  bpm: number | null;
  svTag: string | null;
  alphaVTag?: string | null;
  fakeTag?: string | null;
  fxTags: string[];
  noteParts: string[];
  activeBpm?: number;
}

function getOrCreateBucket(map: Map<string, TimelineBucket>, pos: Rat): TimelineBucket {
  const key = ratKey(pos);
  let b = map.get(key);
  if (!b) {
    b = { pos, bpm: null, svTag: null, fxTags: [], noteParts: [] };
    map.set(key, b);
  }
  return b;
}

function buildVisualFxTag(fx: BeatSwapVisualFx): string | null {
  switch (fx) {
    case 'flash':
      return '<FLASH*(Instant,0.55,8:1)>';
    case 'glitch':
      return '<GLITCH*(Instant,0.75,8:1)>';
    case 'neon':
      return '<NEON*(Instant,0.85,8:1)>';
    default:
      return null;
  }
}

function injectSvPresetForMeasure(
  buckets: Map<string, TimelineBucket>,
  measureStart: Rat,
  pattern: BeatSwapPattern,
  style: BeatSwapSvStyle,
  intensity: number,
  visualFx: BeatSwapVisualFx,
  precision: number
): number {
  if (style === 'none' && visualFx === 'none') return 0;

  const k = clamp(intensity, 0.5, 3.0);
  const swappedBeats = getSwappedBeatIndices(pattern);
  const fxTag = buildVisualFxTag(visualFx);
  let svCount = 0;

  const setSv = (pos: Rat, svExpr: string) => {
    if (pos.n < 0) return;
    getOrCreateBucket(buckets, pos).svTag = `<SV*${svExpr}>`;
    svCount++;
  };

  for (const beatIdx of swappedBeats) {
    const bPos = ratAdd(measureStart, rat(beatIdx, 4));
    if (fxTag) {
      getOrCreateBucket(buckets, bPos).fxTags.push(fxTag);
    }

    if (style === 'snap_freeze') {
      // Freeze for 3/32 whole note, then high-speed burst for 1/32 whole note -> exact 1/8 scroll conservation at k=1
      const freezeStart = ratSub(bPos, rat(1, 8));
      const burstStart = ratSub(bPos, rat(1, 32));
      const peak = formatCleanNum(4 * k, precision);
      if (freezeStart.n >= 0) {
        setSv(freezeStart, '0');
        setSv(burstStart, peak);
        setSv(bPos, '1');
      } else {
        // Beat 0 at chart start: brief snap at entry
        setSv(bPos, peak);
        setSv(ratAdd(bPos, rat(1, 32)), '1');
      }
    } else if (style === 'tape_rewind') {
      // Negative rewind over 1/16, compensating hyper-forward burst over 1/16 (exact avg SV = 1.0!)
      const rewindStart = ratSub(bPos, rat(1, 8));
      const snapStart = ratSub(bPos, rat(1, 16));
      const negVal = -1.8 * k;
      const posVal = 2 + 1.8 * k;
      if (rewindStart.n >= 0) {
        setSv(rewindStart, formatCleanNum(negVal, precision));
        setSv(snapStart, formatCleanNum(posVal, precision));
        setSv(bPos, '1');
      } else {
        setSv(bPos, formatCleanNum(posVal, precision));
        setSv(ratAdd(bPos, rat(1, 16)), '1');
      }
    } else if (style === 'quantum_blink') {
      // Swapped beat teleports in via ultra-short high-SV pulse, stalls during the beat, then snaps back to SV=1
      const pulseIn = ratSub(bPos, rat(1, 32));
      const pulseOut = ratAdd(bPos, rat(7, 32));
      const nextBeat = ratAdd(bPos, rat(1, 4));
      const pulseVal = formatCleanNum(5.5 * k, precision);
      const stallVal = formatCleanNum(clamp(0.12 / k, 0, 0.2), precision);
      if (pulseIn.n >= 0) {
        setSv(pulseIn, pulseVal);
      }
      setSv(bPos, stallVal);
      setSv(pulseOut, pulseVal);
      setSv(nextBeat, '1');
    } else if (style === 'offbeat_surge') {
      // Heavy slow groove on unswapped beats, native Alpha expoout explosion on swapped beats
      const vLo = clamp(0.62 - 0.18 * k, 0.18, 0.72);
      const vPeak = 1.75 + 1.45 * k;
      const prevBeat = ratSub(bPos, rat(1, 4));
      if (prevBeat.n >= 0 && !swappedBeats.includes((beatIdx + 3) % 4)) {
        setSv(prevBeat, formatCleanNum(vLo, precision));
      }
      setSv(
        bPos,
        `(${formatCleanNum(vPeak, precision)},${formatCleanNum(vLo, precision)},4:1,expoout)`
      );
    } else if (style === 'bait_ambush') {
      // Fake slowdown easein across previous beat, sudden violent ambush spike 1/32 before swapped beat
      const baitStart = ratSub(bPos, rat(1, 4));
      const ambushStart = ratSub(bPos, rat(1, 32));
      const vCrawl = clamp(0.18 / k, 0.04, 0.28);
      const vAmbush = 5.2 * k;
      if (baitStart.n >= 0) {
        setSv(baitStart, `(1,${formatCleanNum(vCrawl, precision)},8:1,easein)`);
        setSv(ambushStart, formatCleanNum(vAmbush, precision));
        setSv(bPos, '1');
      } else {
        setSv(bPos, formatCleanNum(vAmbush, precision));
        setSv(ratAdd(bPos, rat(1, 32)), '1');
      }
    } else if (style === 'glitch_stutter') {
      // 4-step alternating +/- micro-stutter over final 1/16 before swapped beat
      const s0 = ratSub(bPos, rat(4, 64));
      const s1 = ratSub(bPos, rat(3, 64));
      const s2 = ratSub(bPos, rat(2, 64));
      const s3 = ratSub(bPos, rat(1, 64));
      if (s0.n >= 0) {
        setSv(s0, formatCleanNum(2.8 * k, precision));
        setSv(s1, formatCleanNum(-2.1 * k, precision));
        setSv(s2, formatCleanNum(3.3 * k, precision));
        setSv(s3, formatCleanNum(-1.4 * k, precision));
        setSv(bPos, '1');
      } else {
        setSv(bPos, formatCleanNum(2.8 * k, precision));
        setSv(ratAdd(bPos, rat(1, 64)), '1');
      }
    }
  }

  return svCount;
}

/**
 * Decompose an exact rational whole-note gap `gap = n/d` into clean Simai `{div}` comma steps.
 * Prefers readable repeated commas at `d` when compact (e.g. `3/16` -> 3 slots of `{16}`),
 * and greedy factor decomposition for large spans (e.g. `7/32` -> `{8},{16},{32}`).
 */
function decomposeGapToDivs(gap: Rat, preferDiv: number | null): number[] {
  if (gap.n <= 0) return [];
  const { n, d } = gap;

  // Single exact slot `{d}`
  if (n === 1) return [d];

  // If `n` is small (<= 4) and `d` matches current div or is clean (<= 32), keep uniform `{d}` commas
  if (n <= 4 && (d === preferDiv || d <= 32)) {
    return Array.from({ length: n }, () => d);
  }

  // Greedy power-of-2 reduction (e.g. 7/32 -> 4/32(8) + 2/32(16) + 1/32(32))
  const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: d }];
  let curD = d;
  let curU = 1;
  while (curD % 2 === 0 && curD > 1) {
    curD /= 2;
    curU *= 2;
    avail.push({ unit: curU, div: curD });
  }
  // Also allow division by 3 if exact (handles {12}/{24} triplets cleanly)
  if (curD % 3 === 0 && curD > 3) {
    avail.push({ unit: curU * 3, div: curD / 3 });
  }
  avail.sort((a, b) => b.unit - a.unit);

  const out: number[] = [];
  let rem = n;
  for (const item of avail) {
    while (rem >= item.unit) {
      out.push(item.div);
      rem -= item.unit;
    }
  }
  while (rem > 0) {
    out.push(d);
    rem--;
  }
  return out;
}

function wrapLineByChars(items: string[], maxChars: number, preserveItems: boolean): string {
  if (maxChars <= 0 || items.length === 0) return items.join('');
  if (!preserveItems) {
    const joined = items.join('');
    const lines: string[] = [];
    for (let i = 0; i < joined.length; i += maxChars) {
      lines.push(joined.slice(i, i + maxChars));
    }
    return lines.join('\n');
  }
  const lines: string[] = [];
  let cur = '';
  for (const it of items) {
    if (cur.length > 0 && cur.length + it.length > maxChars) {
      lines.push(cur);
      cur = it;
    } else {
      cur += it;
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines.join('\n');
}

function parseHoldDurationWholeNotes(durRaw: string, activeBpm: number): number | null {
  const s = durRaw.trim();
  if (!s) return null;
  const wholeSec = 240 / Math.max(1, activeBpm);
  const colonM = s.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (colonM) {
    const d = Number(colonM[1]);
    const c = Number(colonM[2]);
    return d > 0 && Number.isFinite(c) && c >= 0 ? c / d : null;
  }
  if (s.startsWith('#')) {
    const sec = Number(s.slice(1).trim());
    return Number.isFinite(sec) && sec >= 0 ? sec / wholeSec : null;
  }
  const customM = s.match(/^(\d+(?:\.\d+)?)#(.+)$/);
  if (customM) {
    const customBpm = Number(customM[1]);
    if (!(customBpm > 0)) return null;
    const innerWhole = parseHoldDurationWholeNotes(customM[2], customBpm);
    if (innerWhole === null) return null;
    const sec = innerWhole * (240 / customBpm);
    return sec / wholeSec;
  }
  return null;
}

export interface ParsedHoldIndent {
  ok: boolean;
  wholeNum: number;
  exactRat: Rat | null;
  error?: string;
}

/**
 * Parse a Hold truncation indent expression (empty/'0', ratio `den:num`, or seconds `0.05` / `#0.05`).
 */
export function parseHoldIndentExpr(expr: string, activeBpm: number): ParsedHoldIndent {
  const s = (expr ?? '').trim();
  if (!s || s === '0') {
    return { ok: true, wholeNum: 0, exactRat: rat(0, 1) };
  }
  const colonM = s.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (colonM) {
    const den = Number(colonM[1]);
    const num = Number(colonM[2]);
    if (!(den > 0) || !Number.isFinite(num) || num < 0) {
      return { ok: false, wholeNum: 0, exactRat: null, error: '比值格式无效（例如 16:1）' };
    }
    const isInt = Number.isInteger(den) && Number.isInteger(num);
    return {
      ok: true,
      wholeNum: num / den,
      exactRat: isInt ? rat(num, den) : null,
    };
  }
  const secStr = s.startsWith('#') ? s.slice(1).trim() : s;
  const sec = Number(secStr);
  if (Number.isFinite(sec) && sec >= 0) {
    const wholeSec = 240 / Math.max(1, activeBpm);
    return {
      ok: true,
      wholeNum: sec / wholeSec,
      exactRat: sec === 0 ? rat(0, 1) : null,
    };
  }
  return { ok: false, wholeNum: 0, exactRat: null, error: '请输入比值（如 16:1）或非负秒数（如 0.05）' };
}

/**
 * Truncate a Ring Hold (`1h[2:1]`, `1bh[2:1]`, `1h[2:1]b`) or TouchHold (`C1h[2:1]`)
 * at the next quarter-note beat boundary minus optional `indentExpr`.
 * When the remaining duration after indent is <= 0 (including indent >= 1 beat),
 * strips the `[...]` bracket entirely so the note becomes a 0-duration hold (e.g. `1h[4:1]` -> `1h`).
 */
function truncateHoldNoteAtBeatBoundary(
  tok: string,
  pos: Rat,
  startOffset: Rat,
  activeBpm: number,
  indentExpr: string
): { token: string; truncated: boolean } {
  const cleanCheck = tok.replace(/~\[[^\]]*\]/g, '');
  const isTouchHold = /^(?:[ABDE][1-8]|C[12]?)(?:[fhm]|\[[^\]]+\])*$/.test(cleanCheck) && cleanCheck.includes('h');
  const ringM = cleanCheck.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  const isRingHold = Boolean(
    ringM &&
      ((ringM[2] ?? '') + (ringM[4] ?? '')).includes('h') &&
      !/^(?:pp|qq|[-^v<>pqszVw])/.test(ringM[5] ?? '')
  );
  if (!isTouchHold && !isRingHold) return { token: tok, truncated: false };

  // Locate the duration `[...]` bracket (skipping any `~[...]` skin-inheritance bracket)
  let bStart = -1;
  let bEnd = -1;
  for (let i = 0; i < tok.length; i++) {
    if (tok[i] === '[' && tok[i - 1] !== '~') {
      const close = tok.indexOf(']', i + 1);
      if (close !== -1) {
        bStart = i;
        bEnd = close;
        break;
      }
    }
  }
  if (bStart === -1 || bEnd === -1) return { token: tok, truncated: false };

  const durRaw = tok.slice(bStart + 1, bEnd);
  const durWhole = parseHoldDurationWholeNotes(durRaw, activeBpm);
  if (durWhole === null) return { token: tok, truncated: false };

  const rel = ratSub(pos, startOffset);
  const scaled = rel.n * 4;
  const mod = ((scaled % rel.d) + rel.d) % rel.d;
  const remWhole = rat(rel.d - mod, 4 * rel.d);
  const remNum = remWhole.n / remWhole.d;

  const indent = parseHoldIndentExpr(indentExpr, activeBpm);
  const indentWhole = indent.ok ? indent.wholeNum : 0;
  const maxAllowed = Math.max(0, remNum - indentWhole);

  if (durWhole <= maxAllowed + 1e-6) {
    return { token: tok, truncated: false };
  }

  // Remaining duration <= 0 (or user specified indent >= 1 beat): strip `[...]` -> 0-duration hold (e.g. 1h[4:1] -> 1h)
  if (maxAllowed <= 1e-6 || indentWhole > 0.25 - 1e-6) {
    return {
      token: `${tok.slice(0, bStart)}${tok.slice(bEnd + 1)}`,
      truncated: true,
    };
  }

  // Exact rational result when indent is an exact integer ratio
  if (indent.ok && indent.exactRat !== null) {
    const targetRat = ratSub(remWhole, indent.exactRat);
    if (targetRat.n <= 0) {
      return {
        token: `${tok.slice(0, bStart)}${tok.slice(bEnd + 1)}`,
        truncated: true,
      };
    }
    return {
      token: `${tok.slice(0, bStart + 1)}${targetRat.d}:${targetRat.n}${tok.slice(bEnd)}`,
      truncated: true,
    };
  }

  // Seconds / decimal-ratio indent: snap to clean musical ratio if exact within 0.1ms, else `#sec`
  const wholeSec = 240 / Math.max(1, activeBpm);
  const targetSec = maxAllowed * wholeSec;
  for (const d of [4, 8, 12, 16, 24, 32, 48, 64]) {
    const k = Math.round(maxAllowed * d);
    if (k > 0 && Math.abs(k / d - maxAllowed) * wholeSec * 1000 < 0.1) {
      const cleanR = rat(k, d);
      return {
        token: `${tok.slice(0, bStart + 1)}${cleanR.d}:${cleanR.n}${tok.slice(bEnd)}`,
        truncated: true,
      };
    }
  }
  const secClean = String(Math.round(targetSec * 10000) / 10000);
  return {
    token: `${tok.slice(0, bStart + 1)}#${secClean}${tok.slice(bEnd)}`,
    truncated: true,
  };
}

function parseNoteEndOffsetWholeRat(tok: string, activeBpm: number): Rat {
  const cleanCheck = tok.replace(/~\[[^\]]*\]/g, '');
  const isTouchHold =
    /^(?:[ABDE][1-8]|C[12]?)(?:[fhm]|\[[^\]]+\])*$/.test(cleanCheck) && cleanCheck.includes('h');
  const ringM = cleanCheck.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  const isRingHold = Boolean(
    ringM &&
      ((ringM[2] ?? '') + (ringM[4] ?? '')).includes('h') &&
      !/^(?:pp|qq|[-^v<>pqszVw])/.test(ringM[5] ?? '')
  );
  if (!isTouchHold && !isRingHold) return rat(0, 1);

  let bStart = -1;
  let bEnd = -1;
  for (let i = 0; i < tok.length; i++) {
    if (tok[i] === '[' && tok[i - 1] !== '~') {
      const close = tok.indexOf(']', i + 1);
      if (close !== -1) {
        bStart = i;
        bEnd = close;
        break;
      }
    }
  }
  if (bStart === -1 || bEnd === -1) return rat(0, 1);
  const durRaw = tok.slice(bStart + 1, bEnd).trim();
  const colonM = durRaw.match(/^(\d+)\s*:\s*(\d+)$/);
  if (colonM) {
    const d = Number(colonM[1]);
    const c = Number(colonM[2]);
    if (d > 0 && c > 0) return rat(c, d);
    return rat(0, 1);
  }
  const whole = parseHoldDurationWholeNotes(durRaw, activeBpm);
  if (whole === null || whole <= 0) return rat(0, 1);
  return rat(Math.max(1, Math.round(whole * 64)), 64);
}

interface BeatSwapSlideInfo {
  isSlide: boolean;
  isHeadless: boolean;
  starHeadOnlyToken: string | null;
  headlessSlideToken: string;
  endOffsetRat: Rat;
}

function splitOutsideBrackets(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    else if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function extractNoteBracketsForBeatSwap(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '[' && s[i - 1] !== '~') {
      const close = s.indexOf(']', i + 1);
      if (close !== -1) {
        out.push(s.slice(i + 1, close));
        i = close;
      }
    }
  }
  return out;
}

function parseSlideBranchTimingWhole(branchStr: string, activeBpm: number): Rat {
  const safeBpm = Math.max(1, activeBpm || 120);
  const wholeSec = 240 / safeBpm;
  const brackets = extractNoteBracketsForBeatSwap(branchStr);
  if (brackets.length === 0) return rat(1, 2); // fallback 2 beats

  const parseDurWhole = (raw: string, bpm: number): { exact: Rat | null; approx: number } => {
    const s = raw.trim();
    const wSec = 240 / Math.max(1, bpm || 120);
    const cm = s.match(/^(\d+)\s*:\s*(\d+)$/);
    if (cm) {
      const den = Number(cm[1]);
      const num = Number(cm[2]);
      if (den > 0 && num >= 0) {
        const r = rat(num, den);
        return { exact: Math.abs(bpm - safeBpm) < 1e-6 ? r : null, approx: (num / den) * (wSec / wholeSec) };
      }
    }
    const val = parseHoldDurationWholeNotes(s, bpm);
    const approx = val !== null ? (val * wSec) / wholeSec : 0;
    return { exact: null, approx };
  };

  let waitExact: Rat | null = rat(1, 4);
  let waitApprox = 0.25;
  let durExact: Rat | null = rat(0, 1);
  let durApprox = 0;

  for (let i = 0; i < brackets.length; i++) {
    const br = brackets[i].trim();
    if (i === 0) {
      const dblIdx = br.indexOf('##');
      if (dblIdx >= 0) {
        const wSec = Number(br.slice(0, dblIdx).trim());
        waitExact = null;
        waitApprox = Number.isFinite(wSec) && wSec >= 0 ? wSec / wholeSec : 0.25;
        const d = parseDurWhole(br.slice(dblIdx + 2), safeBpm);
        durExact = null;
        durApprox += d.approx;
      } else if (br.startsWith('#')) {
        const d = parseDurWhole(br, safeBpm);
        durExact = null;
        durApprox += d.approx;
      } else {
        const singleIdx = br.indexOf('#');
        if (singleIdx > 0) {
          const cBpm = Number(br.slice(0, singleIdx).trim());
          const effB = Number.isFinite(cBpm) && cBpm > 0 ? cBpm : safeBpm;
          waitExact = Math.abs(effB - safeBpm) < 1e-6 ? rat(1, 4) : null;
          waitApprox = (60 / effB) / wholeSec;
          const d = parseDurWhole(br.slice(singleIdx + 1), effB);
          durExact = waitExact && d.exact ? d.exact : null;
          durApprox += d.approx;
        } else {
          const d = parseDurWhole(br, safeBpm);
          durExact = d.exact;
          durApprox += d.approx;
        }
      }
    } else {
      const d = parseDurWhole(br, safeBpm);
      if (durExact && d.exact) durExact = ratAdd(durExact, d.exact);
      else durExact = null;
      durApprox += d.approx;
    }
  }

  if (waitExact && durExact) return ratAdd(waitExact, durExact);
  return rat(Math.max(1, Math.ceil((waitApprox + durApprox) * 64)), 64);
}

function analyzeSlideTokenForBeatSwap(tok: string, activeBpm: number): BeatSwapSlideInfo | null {
  const trimmed = tok.trim();
  if (!trimmed) return null;
  const clean = trimmed.replace(/~\[[^\]]*\]/g, '');
  if (/^[XABCDE]/.test(clean)) return null;
  const m = clean.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  if (!m) return null;
  const btn = m[1];
  const preMod = m[2] ?? '';
  const postMod = m[4] ?? '';
  const mods = preMod + postMod;
  const tail = m[5] ?? '';
  if (!/^(?:pp|qq|[-^v<>pqszVw])/.test(tail)) return null;

  const isHeadless = mods.includes('?') || mods.includes('!');
  const pathStartIdx = trimmed.search(/(?:pp|qq|[-^v<>pqszVw])/);
  const headRaw = pathStartIdx > 0 ? trimmed.slice(0, pathStartIdx) : `${btn}${preMod}`;
  const tailRaw = pathStartIdx > 0 ? trimmed.slice(pathStartIdx) : tail;

  const branches = splitOutsideBrackets(tailRaw, '*');
  let maxEndOffset = rat(1, 4);
  for (const br of branches) {
    const brEnd = parseSlideBranchTimingWhole(br, activeBpm);
    if (ratCmp(brEnd, maxEndOffset) > 0) maxEndOffset = brEnd;
  }

  if (isHeadless) {
    return {
      isSlide: true,
      isHeadless: true,
      starHeadOnlyToken: null,
      headlessSlideToken: trimmed,
      endOffsetRat: maxEndOffset,
    };
  }

  const starHeadOnlyToken = headRaw.includes('$') ? headRaw : `${headRaw}$`;
  const headlessSlideToken = `${btn}${mods.includes('d') ? 'd' : ''}?${tailRaw}`;
  return {
    isSlide: true,
    isHeadless: false,
    starHeadOnlyToken,
    headlessSlideToken,
    endOffsetRat: maxEndOffset,
  };
}

function clampHoldTokenToLimitPos(
  tok: string,
  pos: Rat,
  limitPos: Rat,
  activeBpm: number
): string {
  const cleanCheck = tok.replace(/~\[[^\]]*\]/g, '');
  const isTouchHold =
    /^(?:[ABDE][1-8]|C[12]?)(?:[fhm]|\[[^\]]+\])*$/.test(cleanCheck) && cleanCheck.includes('h');
  const ringM = cleanCheck.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  const isRingHold = Boolean(
    ringM &&
      ((ringM[2] ?? '') + (ringM[4] ?? '')).includes('h') &&
      !/^(?:pp|qq|[-^v<>pqszVw])/.test(ringM[5] ?? '')
  );
  if (!isTouchHold && !isRingHold) return tok;

  let bStart = -1;
  let bEnd = -1;
  for (let i = 0; i < tok.length; i++) {
    if (tok[i] === '[' && tok[i - 1] !== '~') {
      const close = tok.indexOf(']', i + 1);
      if (close !== -1) {
        bStart = i;
        bEnd = close;
        break;
      }
    }
  }
  if (bStart === -1 || bEnd === -1) return tok;

  const durWhole = parseHoldDurationWholeNotes(tok.slice(bStart + 1, bEnd), activeBpm);
  if (durWhole === null) return tok;
  const maxRem = ratSub(limitPos, pos);
  const maxRemNum = maxRem.n / maxRem.d;
  if (durWhole <= maxRemNum + 1e-6) return tok;
  if (maxRem.n <= 0) {
    return `${tok.slice(0, bStart)}${tok.slice(bEnd + 1)}`;
  }
  return `${tok.slice(0, bStart + 1)}${maxRem.d}:${maxRem.n}${tok.slice(bEnd)}`;
}

function formatBpmClean(v: number): string {
  if (!Number.isFinite(v)) return '120';
  const rounded = Math.round(v * 1000) / 1000;
  return String(rounded);
}

function serializeRationalStream(
  buckets: Map<string, TimelineBucket>,
  maxEndPos: Rat,
  startOffset: Rat,
  measureCount: number,
  effBpm: number,
  hasSourceBpm: boolean,
  cfg: BeatSwapConfig,
  trailingRestoreTags: string,
  bpmOpts?: { suppressAllBpm?: boolean; omitInitialBpm?: boolean }
): { text: string; items: string[] } {
  const timeMap = new Map<string, Rat>();
  timeMap.set(ratKey(rat(0, 1)), rat(0, 1));
  timeMap.set(ratKey(maxEndPos), maxEndPos);
  for (const b of buckets.values()) {
    if (b.pos.n >= 0 && ratCmp(b.pos, maxEndPos) < 0) {
      timeMap.set(ratKey(b.pos), b.pos);
    }
  }
  if (cfg.wrapPerMeasure) {
    for (let m = 1; m < measureCount; m++) {
      const mPos = ratAdd(startOffset, rat(m, 1));
      if (mPos.n > 0 && ratCmp(mPos, maxEndPos) < 0) {
        timeMap.set(ratKey(mPos), mPos);
      }
    }
  }

  const timeline = Array.from(timeMap.values()).sort(ratCmp);
  const measureLineGroups: string[][] = [[]];
  let lastDiv: number | null = null;
  let emittedInitialBpm = false;

  const isMeasureBoundary = (pos: Rat): boolean => {
    if (!cfg.wrapPerMeasure || pos.n <= 0) return false;
    const rel = ratSub(pos, startOffset);
    return rel.n > 0 && rel.d === 1;
  };

  for (let idx = 0; idx < timeline.length - 1; idx++) {
    const curT = timeline[idx];
    const nextT = timeline[idx + 1];
    const gap = ratSub(nextT, curT);
    if (gap.n <= 0) continue;

    if (idx > 0 && isMeasureBoundary(curT)) {
      measureLineGroups.push([]);
    }
    const curGroup = measureLineGroups[measureLineGroups.length - 1];
    const bucket = buckets.get(ratKey(curT));
    const divs = decomposeGapToDivs(gap, lastDiv);

    for (let p = 0; p < divs.length; p++) {
      const d = divs[p];
      let prefix = '';
      if (p === 0 && !bpmOpts?.suppressAllBpm) {
        const skipFirstBpm = Boolean(bpmOpts?.omitInitialBpm && curT.n === 0);
        if (!skipFirstBpm) {
          if (bucket?.bpm !== null && bucket?.bpm !== undefined) {
            prefix += `(${formatBpmClean(bucket.bpm)})`;
            emittedInitialBpm = true;
          } else if (idx === 0 && !emittedInitialBpm && !hasSourceBpm) {
            prefix += `(${formatBpmClean(effBpm)})`;
            emittedInitialBpm = true;
          }
        }
      }
      if (lastDiv !== d) {
        prefix += `{${d}}`;
        lastDiv = d;
      }
      if (p === 0 && bucket) {
        if (bucket.alphaVTag) prefix += bucket.alphaVTag;
        if (bucket.fakeTag) prefix += bucket.fakeTag;
        if (bucket.svTag) prefix += bucket.svTag;
        if (bucket.fxTags.length > 0) prefix += bucket.fxTags.join('');
        if (bucket.noteParts.length > 0) prefix += bucket.noteParts.join('/');
      }
      curGroup.push(`${prefix},`);
    }
  }

  if (trailingRestoreTags) {
    const lastGroup = measureLineGroups[measureLineGroups.length - 1];
    lastGroup.push(trailingRestoreTags);
  }

  const items = measureLineGroups.flat();
  const outputLines = measureLineGroups
    .filter((g) => g.length > 0)
    .map((g) => wrapLineByChars(g, cfg.wrapMaxCharsPerLine, cfg.wrapPreserveItems));
  return { text: outputLines.join('\n'), items };
}

function generateAlphaVSwitchResult(
  cfg: BeatSwapConfig,
  parsed: ParsedRationalChart,
  effBpm: number,
  effDiv: number,
  precision: number
): GenerationResult {
  const perm = getPatternPermutation(cfg.pattern);
  const startOffset = rat(Math.max(0, Math.min(3, Math.round(cfg.startBeatOffset))), 4);
  const mainBuckets = new Map<string, TimelineBucket>();
  const overlayBuckets = new Map<string, TimelineBucket>();
  let maxEndPos: Rat = parsed.totalPos;
  let swappedNoteCount = 0;
  let truncatedHoldCount = 0;

  interface MappedEv {
    ev: RawSlotEvent;
    targetPos: Rat;
    processedNotes: string[];
  }
  const mappedEvents: MappedEv[] = [];
  const sourceSvTags: Array<{ pos: Rat; tags: string[] }> = [];

  for (const ev of parsed.events) {
    if (ev.bpm !== null) {
      getOrCreateBucket(mainBuckets, ev.pos).bpm = ev.bpm;
      getOrCreateBucket(overlayBuckets, ev.pos).bpm = ev.bpm;
    }

    const rel = ratSub(ev.pos, startOffset);
    let targetPos = ev.pos;
    if (rel.n >= 0) {
      const mIdx = Math.floor(rel.n / rel.d);
      const inM = ratSub(rel, rat(mIdx, 1));
      const beatIdx = Math.floor((inM.n * 4) / inM.d);
      const destBeat = perm[beatIdx] ?? beatIdx;
      if (destBeat !== beatIdx) {
        targetPos = ratAdd(ev.pos, rat(destBeat - beatIdx, 4));
        if (ev.noteParts.length > 0) swappedNoteCount += ev.noteParts.length;
      }
      const measureEnd = ratAdd(startOffset, rat(mIdx + 1, 1));
      if (ratCmp(targetPos, maxEndPos) >= 0 && ratCmp(measureEnd, maxEndPos) > 0) {
        maxEndPos = measureEnd;
      }
    }

    const processedNotes: string[] = [];
    if (ev.noteParts.length > 0) {
      if (cfg.truncateHoldAtBeat) {
        for (const np of ev.noteParts) {
          const res = truncateHoldNoteAtBeatBoundary(
            np,
            ev.pos,
            startOffset,
            ev.activeBpm,
            cfg.truncateHoldIndentExpr
          );
          if (res.truncated) truncatedHoldCount++;
          processedNotes.push(res.token);
        }
      } else {
        processedNotes.push(...ev.noteParts);
      }
    }

    mappedEvents.push({ ev, targetPos, processedNotes });

    if (ev.effectTags.length > 0) {
      getOrCreateBucket(mainBuckets, ev.pos).fxTags.push(...ev.effectTags);
      // Only copy note-category (`音符`) effects into overlay streams; global display/filter/media effects stay on main only
      const noteOnlyFx = ev.effectTags.filter(isNoteCategoryAlphaTag);
      if (noteOnlyFx.length > 0) {
        const fxDest = cfg.moveEffectsWithBeat ? targetPos : ev.pos;
        getOrCreateBucket(overlayBuckets, fxDest).fxTags.push(...noteOnlyFx);
      }
    }

    // Preserve source SV identically across all streams so they stay speed-locked
    if (ev.svTags.length > 0) {
      sourceSvTags.push({ pos: ev.pos, tags: ev.svTags });
      getOrCreateBucket(mainBuckets, ev.pos).fxTags.push(...ev.svTags);
      getOrCreateBucket(overlayBuckets, ev.pos).fxTags.push(...ev.svTags);
    }
  }

  const spanFromOffset = ratSub(maxEndPos, startOffset);
  const measureCount =
    spanFromOffset.n > 0 ? Math.max(1, Math.ceil(spanFromOffset.n / spanFromOffset.d)) : 0;

  // 1. Build contiguous active-owner segments across [0, maxEndPos)
  const overlayBeatSet = new Set(getSwappedBeatIndices(cfg.pattern));
  interface OwnerSeg {
    start: Rat;
    end: Rat;
    owner: 'main' | 'overlay';
  }
  const rawSpans: OwnerSeg[] = [];
  if (startOffset.n > 0) {
    rawSpans.push({
      start: rat(0, 1),
      end: ratCmp(startOffset, maxEndPos) < 0 ? startOffset : maxEndPos,
      owner: 'main',
    });
  }
  const totalBeats =
    spanFromOffset.n > 0 ? Math.ceil((spanFromOffset.n * 4) / spanFromOffset.d) : 0;
  for (let b = 0; b < totalBeats; b++) {
    const bStart = ratAdd(startOffset, rat(b, 4));
    if (ratCmp(bStart, maxEndPos) >= 0) break;
    const bEndRaw = ratAdd(startOffset, rat(b + 1, 4));
    const bEnd = ratCmp(bEndRaw, maxEndPos) < 0 ? bEndRaw : maxEndPos;
    const bInM = b % 4;
    const owner: 'main' | 'overlay' = overlayBeatSet.has(bInM) ? 'overlay' : 'main';
    rawSpans.push({ start: bStart, end: bEnd, owner });
  }

  const segs: OwnerSeg[] = [];
  for (const sp of rawSpans) {
    if (segs.length > 0 && segs[segs.length - 1].owner === sp.owner) {
      segs[segs.length - 1].end = sp.end;
    } else {
      segs.push({ ...sp });
    }
  }

  const findSegIndexAt = (pos: Rat): number => {
    for (let s = 0; s < segs.length; s++) {
      if (ratCmp(pos, segs[s].start) >= 0 && ratCmp(pos, segs[s].end) < 0) return s;
    }
    return Math.max(0, segs.length - 1);
  };

  // 2. Precompute switch timestamps (early switch uses in-beat note ends; cross-beat slides & holds
  //    will be routed to dedicated Real-Sustain streams so they never stall beat switching!)
  const segSwitchOn: Rat[] = segs.map((s) => s.start);
  const segSwitchOff: Rat[] = segs.map((s) => s.end);
  if (segs.length > 0) segSwitchOn[0] = rat(0, 1);

  if (cfg.earlyStreamSwitch && segs.length > 1) {
    let prevSwitch = rat(0, 1);
    for (let s = 1; s < segs.length; s++) {
      const prevSeg = segs[s - 1];
      const nextSeg = segs[s];
      let latestEnd: Rat | null = null;

      for (const me of mappedEvents) {
        if (me.processedNotes.length === 0) continue;
        const p = prevSeg.owner === 'main' ? me.ev.pos : me.targetPos;
        if (ratCmp(p, prevSeg.start) < 0 || ratCmp(p, nextSeg.start) >= 0) continue;
        for (const tok of me.processedNotes) {
          const sl = analyzeSlideTokenForBeatSwap(tok, me.ev.activeBpm);
          if (sl) {
            // Slide body lives in Real-Sustain stream; only its star head (if any) ends at `p`
            if (!sl.isHeadless && (!latestEnd || ratCmp(p, latestEnd) > 0)) {
              latestEnd = p;
            }
            continue;
          }
          const holdOff = parseNoteEndOffsetWholeRat(tok, me.ev.activeBpm);
          const rawEnd = ratAdd(p, holdOff);
          // Any real hold reaching/crossing the next beat boundary routes to Real-Sustain stream
          // so it stays visible to its tail without stalling early switch at next beat's head!
          const effEnd = holdOff.n > 0 && ratCmp(rawEnd, nextSeg.start) >= 0 ? p : rawEnd;
          if (!latestEnd || ratCmp(effEnd, latestEnd) > 0) {
            latestEnd = effEnd;
          }
        }
      }

      const chosen = latestEnd
        ? ratCmp(latestEnd, prevSwitch) >= 0
          ? latestEnd
          : prevSwitch
        : ratCmp(prevSeg.start, prevSwitch) >= 0
        ? prevSeg.start
        : prevSwitch;

      segSwitchOff[s - 1] = chosen;
      segSwitchOn[s] = chosen;
      prevSwitch = chosen;
    }
  }

  // 3. Populate Main, Overlay, and Real-Sustain units cleanly:
  //    - REAL cross-beat Slides (headless body) & REAL cross-beat Holds -> Real-Sustain stream(s)
  //      (visible from beat's switch-ON continuously until full completion, never cut off by next beat!)
  //    - FAKE decoy Slides -> Star Head only (`1$`), NEVER a fake sliding trail!
  //    - FAKE decoy Holds -> clamped to end before the stream switches back ON!
  interface RealSustainUnit {
    pos: Rat;
    endPos: Rat;
    visibleFromPos: Rat;
    token: string;
    fxTags: string[];
  }
  const realSustainUnits: RealSustainUnit[] = [];
  let realSustainRoutedCount = 0;
  let fakeSlideStrippedCount = 0;

  const placeNoteIntoRole = (
    role: 'main' | 'overlay',
    pos: Rat,
    tok: string,
    activeBpm: number,
    fxTagsForNote: string[],
    buckets: Map<string, TimelineBucket>
  ) => {
    const segIdx = findSegIndexAt(pos);
    const seg = segs[segIdx];
    const isReal = seg ? seg.owner === role : role === 'main';
    const onPos = segSwitchOn[segIdx] ?? rat(0, 1);
    const offPos = segSwitchOff[segIdx] ?? maxEndPos;
    const nextOnPos = segIdx + 1 < segs.length ? segSwitchOn[segIdx + 1] : maxEndPos;

    const slideInfo = analyzeSlideTokenForBeatSwap(tok, activeBpm);
    if (isReal) {
      if (slideInfo) {
        const slideEndPos = ratAdd(pos, slideInfo.endOffsetRat);
        if (ratCmp(slideEndPos, offPos) > 0) {
          if (slideInfo.starHeadOnlyToken) {
            const b = getOrCreateBucket(buckets, pos);
            b.noteParts.push(slideInfo.starHeadOnlyToken);
            b.activeBpm = activeBpm;
          }
          realSustainUnits.push({
            pos,
            endPos: slideEndPos,
            visibleFromPos: onPos,
            token: slideInfo.headlessSlideToken,
            fxTags: fxTagsForNote,
          });
          realSustainRoutedCount++;
          if (ratCmp(slideEndPos, maxEndPos) > 0) maxEndPos = slideEndPos;
          return;
        }
        const b = getOrCreateBucket(buckets, pos);
        b.noteParts.push(tok);
        b.activeBpm = activeBpm;
        return;
      }

      const holdOff = parseNoteEndOffsetWholeRat(tok, activeBpm);
      if (holdOff.n > 0) {
        const holdEndPos = ratAdd(pos, holdOff);
        if (ratCmp(holdEndPos, offPos) > 0) {
          realSustainUnits.push({
            pos,
            endPos: holdEndPos,
            visibleFromPos: onPos,
            token: tok,
            fxTags: fxTagsForNote,
          });
          realSustainRoutedCount++;
          if (ratCmp(holdEndPos, maxEndPos) > 0) maxEndPos = holdEndPos;
          return;
        }
      }

      const b = getOrCreateBucket(buckets, pos);
      b.noteParts.push(tok);
      b.activeBpm = activeBpm;
      return;
    }

    // FAKE decoy note on a hidden beat:
    // 1. No preceding visible beat before segment 0 -> no decoy needed (avoids t=0 fake flash).
    // 2. If this stream has ALREADY switched back to <ALPHAV*1> at or before `pos`
    //    (e.g. earlyStreamSwitch on an empty/short opposite beat), NEVER emit this fake note —
    //    otherwise it would fall visibly onto the judge line with no judge effect!
    if (segIdx === 0 || ratCmp(pos, nextOnPos) >= 0) {
      return;
    }

    if (slideInfo) {
      fakeSlideStrippedCount++;
      // Keep only the approaching Star Head decoy so ZERO fake slides can ever slide!
      if (slideInfo.starHeadOnlyToken) {
        const b = getOrCreateBucket(buckets, pos);
        b.noteParts.push(slideInfo.starHeadOnlyToken);
        b.activeBpm = activeBpm;
      }
      return;
    }

    // Clamp FAKE decoy holds so their tail never leaks into the next visible beat
    const beatEnd = seg ? seg.end : maxEndPos;
    const clampLimit = ratCmp(nextOnPos, beatEnd) < 0 ? nextOnPos : beatEnd;
    const safeFakeTok = clampHoldTokenToLimitPos(tok, pos, clampLimit, activeBpm);
    const b = getOrCreateBucket(buckets, pos);
    b.noteParts.push(safeFakeTok);
    b.activeBpm = activeBpm;
  };

  for (const me of mappedEvents) {
    if (me.processedNotes.length === 0) continue;
    const noteOnlyFx = me.ev.effectTags.filter(isNoteCategoryAlphaTag);
    for (const np of me.processedNotes) {
      placeNoteIntoRole('main', me.ev.pos, np, me.ev.activeBpm, noteOnlyFx, mainBuckets);
      placeNoteIntoRole(
        'overlay',
        me.targetPos,
        np,
        me.ev.activeBpm,
        cfg.moveEffectsWithBeat ? noteOnlyFx : [],
        overlayBuckets
      );
    }
  }

  // 4. Apply FAKE transitions on Main & Overlay note slots
  const getOwnerAtPos = (pos: Rat): 'main' | 'overlay' => {
    const rel = ratSub(pos, startOffset);
    if (rel.n < 0) return 'main';
    const beatTotal = Math.floor((rel.n * 4) / rel.d);
    const beatInMeasure = ((beatTotal % 4) + 4) % 4;
    return overlayBeatSet.has(beatInMeasure) ? 'overlay' : 'main';
  };

  const applyFakeTagsToStream = (
    buckets: Map<string, TimelineBucket>,
    streamRole: 'main' | 'overlay'
  ): boolean => {
    const sorted = Array.from(buckets.values())
      .filter((b) => b.noteParts.length > 0 && b.pos.n >= 0 && ratCmp(b.pos, maxEndPos) < 0)
      .sort((a, b) => ratCmp(a.pos, b.pos));
    let curFake = false;
    for (const b of sorted) {
      const desiredFake = getOwnerAtPos(b.pos) !== streamRole;
      if (desiredFake !== curFake) {
        b.fakeTag = desiredFake ? '<FAKE*TRUE>' : '<FAKE*FALSE>';
        curFake = desiredFake;
      }
    }
    return curFake;
  };

  const mainEndsFake = applyFakeTagsToStream(mainBuckets, 'main');
  const overlayEndsFake = applyFakeTagsToStream(overlayBuckets, 'overlay');

  // 5. Emit ALPHAV switches on Main & Overlay
  const switchOrder: Array<{ pos: Rat; nextOwner: 'main' | 'overlay' }> = [];
  const initialOwner: 'main' | 'overlay' = segs[0]?.owner ?? 'main';
  switchOrder.push({ pos: rat(0, 1), nextOwner: initialOwner });
  for (let s = 1; s < segs.length; s++) {
    switchOrder.push({ pos: segSwitchOn[s], nextOwner: segs[s].owner });
  }

  const collapsedMap = new Map<string, { pos: Rat; nextOwner: 'main' | 'overlay' }>();
  for (const sw of switchOrder) {
    collapsedMap.set(ratKey(sw.pos), sw);
  }
  const finalSwitches = Array.from(collapsedMap.values()).sort((a, b) => ratCmp(a.pos, b.pos));

  let curMainAlpha: number | null = null;
  let curOverlayAlpha: number | null = null;
  let switchCount = 0;
  const fxTag = buildVisualFxTag(cfg.visualFx);

  for (let i = 0; i < finalSwitches.length; i++) {
    const sw = finalSwitches[i];
    const wantMain = sw.nextOwner === 'main' ? 1 : 0;
    const wantOverlay = sw.nextOwner === 'overlay' ? 1 : 0;
    if (curMainAlpha !== wantMain) {
      getOrCreateBucket(mainBuckets, sw.pos).alphaVTag = `<ALPHAV*${wantMain}>`;
      curMainAlpha = wantMain;
    }
    if (curOverlayAlpha !== wantOverlay) {
      getOrCreateBucket(overlayBuckets, sw.pos).alphaVTag = `<ALPHAV*${wantOverlay}>`;
      curOverlayAlpha = wantOverlay;
    }
    if (i > 0) {
      switchCount++;
      if (fxTag) {
        getOrCreateBucket(mainBuckets, sw.pos).fxTags.push(fxTag);
      }
    }
  }

  // 6. Pack Real-Sustain units (Real Slides & Cross-Beat Real Holds) into minimal parallel `@* ... *@` streams
  interface SustainGroup {
    pos: Rat;
    visibleFromPos: Rat;
    maxEndPos: Rat;
    units: RealSustainUnit[];
  }
  const sustainGroupMap = new Map<string, SustainGroup>();
  for (const u of realSustainUnits) {
    const gk = `${ratKey(u.pos)}|${ratKey(u.visibleFromPos)}`;
    let g = sustainGroupMap.get(gk);
    if (!g) {
      g = { pos: u.pos, visibleFromPos: u.visibleFromPos, maxEndPos: u.endPos, units: [] };
      sustainGroupMap.set(gk, g);
    }
    g.units.push(u);
    if (ratCmp(u.endPos, g.maxEndPos) > 0) g.maxEndPos = u.endPos;
  }
  const sustainGroups = Array.from(sustainGroupMap.values()).sort((a, b) => {
    const c1 = ratCmp(a.visibleFromPos, b.visibleFromPos);
    return c1 !== 0 ? c1 : ratCmp(a.pos, b.pos);
  });

  const sustainStreamGroups: SustainGroup[][] = [];
  for (const g of sustainGroups) {
    let placed = false;
    for (const lane of sustainStreamGroups) {
      const last = lane[lane.length - 1];
      if (
        ratCmp(last.visibleFromPos, g.visibleFromPos) === 0 ||
        ratCmp(last.maxEndPos, g.visibleFromPos) <= 0
      ) {
        lane.push(g);
        placed = true;
        break;
      }
    }
    if (!placed) sustainStreamGroups.push([g]);
  }

  const initialBpm = mainBuckets.get(ratKey(rat(0, 1)))?.bpm ?? parsed.firstBpm ?? effBpm;
  const hasSourceBpm = parsed.firstBpm !== null;
  const sustainSerialized: Array<{ text: string; items: string[] }> = [];

  for (const lane of sustainStreamGroups) {
    const sBuckets = new Map<string, TimelineBucket>();
    let laneEndPos = rat(0, 1);

    for (const sv of sourceSvTags) {
      getOrCreateBucket(sBuckets, sv.pos).fxTags.push(...sv.tags);
    }

    // Merge visible windows `[visibleFromPos, maxEndPos]`
    const rawWins = lane
      .map((g) => ({ start: g.visibleFromPos, end: g.maxEndPos }))
      .sort((a, b) => ratCmp(a.start, b.start));
    const mergedWins: Array<{ start: Rat; end: Rat }> = [];
    for (const w of rawWins) {
      const last = mergedWins[mergedWins.length - 1];
      if (last && ratCmp(w.start, last.end) <= 0) {
        if (ratCmp(w.end, last.end) > 0) last.end = w.end;
      } else {
        mergedWins.push({ ...w });
      }
    }

    for (const g of lane) {
      const b = getOrCreateBucket(sBuckets, g.pos);
      const seenFx = new Set<string>();
      for (const u of g.units) {
        b.noteParts.push(u.token);
        for (const fx of u.fxTags) {
          if (!seenFx.has(fx)) {
            seenFx.add(fx);
            b.fxTags.push(fx);
          }
        }
      }
      if (ratCmp(g.maxEndPos, laneEndPos) > 0) laneEndPos = g.maxEndPos;
    }

    let curAlpha: number | null = null;
    if (mergedWins.length > 0 && mergedWins[0].start.n > 0) {
      getOrCreateBucket(sBuckets, rat(0, 1)).alphaVTag = '<ALPHAV*0>';
      curAlpha = 0;
    }
    for (let wi = 0; wi < mergedWins.length; wi++) {
      const w = mergedWins[wi];
      if (curAlpha !== 1) {
        getOrCreateBucket(sBuckets, w.start).alphaVTag = '<ALPHAV*1>';
        curAlpha = 1;
      }
      if (wi + 1 < mergedWins.length && ratCmp(w.end, mergedWins[wi + 1].start) < 0) {
        getOrCreateBucket(sBuckets, w.end).alphaVTag = '<ALPHAV*0>';
        curAlpha = 0;
      }
    }

    const sRestore = curAlpha !== 1 ? '<ALPHAV*1>' : '';
    const ser = serializeRationalStream(
      sBuckets,
      laneEndPos,
      startOffset,
      measureCount,
      effBpm,
      hasSourceBpm,
      cfg,
      sRestore,
      { suppressAllBpm: true }
    );
    if (ser.text.trim()) sustainSerialized.push(ser);
  }

  // Restore ALPHAV=1 and FAKE=FALSE at the end of BOTH Overlay & Main streams
  const overlayRestore =
    (curOverlayAlpha !== 1 ? '<ALPHAV*1>' : '') + (overlayEndsFake ? '<FAKE*FALSE>' : '');
  const mainRestore =
    (curMainAlpha !== 1 ? '<ALPHAV*1>' : '') + (mainEndsFake ? '<FAKE*FALSE>' : '');

  const overlaySer = serializeRationalStream(
    overlayBuckets,
    maxEndPos,
    startOffset,
    measureCount,
    effBpm,
    hasSourceBpm,
    cfg,
    overlayRestore,
    { suppressAllBpm: true }
  );
  const mainSer = serializeRationalStream(
    mainBuckets,
    maxEndPos,
    startOffset,
    measureCount,
    effBpm,
    hasSourceBpm,
    cfg,
    mainRestore,
    { omitInitialBpm: true }
  );

  const streamMaxChars = cfg.wrapMaxCharsPerLine > 0 ? cfg.wrapMaxCharsPerLine : 0;
  const outputParts: string[] = [`(${formatBpmClean(initialBpm)})`];
  for (const ss of sustainSerialized) {
    outputParts.push(formatNoteStreamBlock(ss.text, streamMaxChars));
  }
  outputParts.push(formatNoteStreamBlock(overlaySer.text, streamMaxChars));
  outputParts.push(mainSer.text);
  const outputText = outputParts.join('\n');

  const alphaOutputReport = analyzeAlphaOutput(outputText);
  const patMeta =
    BEAT_SWAP_PATTERNS.find((p) => p.id === cfg.pattern) ?? BEAT_SWAP_PATTERNS[0];

  const allItems = [
    ...sustainSerialized.flatMap((s) => s.items),
    ...overlaySer.items,
    ...mainSer.items,
  ];

  return {
    ok: true,
    allValid: !alphaOutputReport.hasErrors,
    formulaErrors: {},
    outputText,
    renderedChunks: allItems,
    samples: [],
    sampleCount: allItems.length,
    precision,
    charCount: outputText.length,
    validations: [
      { label: `${patMeta.label} · ${measureCount}小节`, passed: true },
      ...(cfg.pattern !== 'none'
        ? [{ label: `对换音符 ${swappedNoteCount} 处`, passed: true }]
        : []),
      ...(cfg.truncateHoldAtBeat
        ? [{ label: `截断 Hold ${truncatedHoldCount} 处`, passed: true }]
        : []),
      ...(realSustainRoutedCount > 0
        ? [
            {
              label: `跨拍实音符独立流 ${sustainSerialized.length} 条 (${realSustainRoutedCount} 处${
                fakeSlideStrippedCount > 0 ? ` · 去假轨 ${fakeSlideStrippedCount}` : ''
              })`,
              passed: true,
            },
          ]
        : []),
      {
        label: `交替切换音符流 (${switchCount}次${cfg.earlyStreamSwitch ? ' · 提前切换' : ''})`,
        passed: true,
      },
    ],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport,
    hoistedBpm: effBpm,
    hoistedDiv: effDiv,
  };
}

export function generateBeatSwapResult(cfg: BeatSwapConfig): GenerationResult {
  const precision = Math.max(0, Math.min(4, Math.round(cfg.precision)));
  const sourceMeta = analyzeBeatSwapSourceMeta(cfg.sourceChart);
  const effBpm =
    sourceMeta.bpmState.kind === 'single' && sourceMeta.bpmState.numericValue
      ? sourceMeta.bpmState.numericValue
      : Math.max(1, Number(cfg.fallbackBpm) || 120);
  const effDiv =
    sourceMeta.divState.kind === 'single' && sourceMeta.divState.numericValue
      ? sourceMeta.divState.numericValue
      : Math.max(1, Math.round(Number(cfg.fallbackDiv) || 16));

  const makeEmptyOrErr = (msg: string, ok = false): GenerationResult => ({
    ok,
    allValid: ok,
    errorMessage: ok ? undefined : msg,
    formulaErrors: {},
    outputText: '',
    renderedChunks: [],
    samples: [],
    sampleCount: 0,
    precision,
    charCount: 0,
    validations: [{ label: msg, passed: ok }],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport: null,
    hoistedBpm: effBpm,
    hoistedDiv: effDiv,
  });

  if (!cfg.sourceChart.trim()) {
    return makeEmptyOrErr('请输入待对换的谱面段落');
  }

  const srcReport = analyzeAlphaOutput(cfg.sourceChart);
  if (srcReport.hasErrors) {
    const firstErr = srcReport.issues.find((i) => i.severity === 'error');
    return makeEmptyOrErr(`输入谱面存在语法错误：${firstErr?.message ?? '请检查格式'}`);
  }

  const parsed = parseChartToRationalSlots(cfg.sourceChart, effBpm, effDiv);
  if (parsed.totalPos.n <= 0) {
    return makeEmptyOrErr('未检测到有效谱面槽位（请确保每项以英文逗号 , 结尾）');
  }

  // Non-SV Dual-Stream Alternating Switch Preset (also emits 2 streams when pattern === 'none' for contrast)
  if (cfg.svStyle === 'alphav_switch') {
    return generateAlphaVSwitchResult(cfg, parsed, effBpm, effDiv, precision);
  }

  const effectiveSvStyle: BeatSwapSvStyle = cfg.svStyle;

  const perm = getPatternPermutation(cfg.pattern);
  const startOffset = rat(Math.max(0, Math.min(3, Math.round(cfg.startBeatOffset))), 4);
  const buckets = new Map<string, TimelineBucket>();
  let maxEndPos: Rat = parsed.totalPos;
  let swappedNoteCount = 0;
  let truncatedHoldCount = 0;

  for (const ev of parsed.events) {
    // BPM changes always remain anchored to the original musical timeline
    if (ev.bpm !== null) {
      getOrCreateBucket(buckets, ev.pos).bpm = ev.bpm;
    }

    // Compute beat-swapped target position for notes (and optionally non-SV effects)
    const rel = ratSub(ev.pos, startOffset);
    let targetPos = ev.pos;
    if (rel.n >= 0) {
      const mIdx = Math.floor(rel.n / rel.d);
      const inM = ratSub(rel, rat(mIdx, 1));
      const beatIdx = Math.floor((inM.n * 4) / inM.d);
      const destBeat = perm[beatIdx] ?? beatIdx;
      if (destBeat !== beatIdx) {
        targetPos = ratAdd(ev.pos, rat(destBeat - beatIdx, 4));
        if (ev.noteParts.length > 0) swappedNoteCount += ev.noteParts.length;
      }
      // Ensure full measure is covered if a note landed past original end
      const measureEnd = ratAdd(startOffset, rat(mIdx + 1, 1));
      if (ratCmp(targetPos, maxEndPos) >= 0 && ratCmp(measureEnd, maxEndPos) > 0) {
        maxEndPos = measureEnd;
      }
    }

    if (ev.noteParts.length > 0) {
      const destBucket = getOrCreateBucket(buckets, targetPos);
      if (cfg.truncateHoldAtBeat) {
        for (const np of ev.noteParts) {
          const res = truncateHoldNoteAtBeatBoundary(
            np,
            ev.pos,
            startOffset,
            ev.activeBpm,
            cfg.truncateHoldIndentExpr
          );
          if (res.truncated) truncatedHoldCount++;
          destBucket.noteParts.push(res.token);
        }
      } else {
        destBucket.noteParts.push(...ev.noteParts);
      }
    }

    if (ev.effectTags.length > 0) {
      const fxDest = cfg.moveEffectsWithBeat ? targetPos : ev.pos;
      getOrCreateBucket(buckets, fxDest).fxTags.push(...ev.effectTags);
    }

    // Keep source SV tags only when no SV preset is active
    if (effectiveSvStyle === 'none' && ev.svTags.length > 0) {
      getOrCreateBucket(buckets, ev.pos).fxTags.push(...ev.svTags);
    }
  }

  // Compute total measures covered by [startOffset, maxEndPos)
  const spanFromOffset = ratSub(maxEndPos, startOffset);
  const measureCount =
    spanFromOffset.n > 0 ? Math.max(1, Math.ceil(spanFromOffset.n / spanFromOffset.d)) : 0;

  // Inject SV演出 preset + optional visual FX across active measures
  let injectedSvCount = 0;
  for (let m = 0; m < measureCount; m++) {
    const active =
      cfg.svScope === 'every_measure' ||
      (cfg.svScope === 'first_measure' && m === 0) ||
      (cfg.svScope === 'odd_measures' && m % 2 === 0);
    if (!active) continue;
    const mStart = ratAdd(startOffset, rat(m, 1));
    injectedSvCount += injectSvPresetForMeasure(
      buckets,
      mStart,
      cfg.pattern,
      effectiveSvStyle,
      cfg.svIntensity,
      cfg.visualFx,
      precision
    );
  }

  // Filter any bucket placed strictly beyond maxEndPos (except trailing restore SV if needed)
  let needsTrailingRestore = false;
  if (effectiveSvStyle !== 'none' && cfg.restoreSvAtEnd && injectedSvCount > 0) {
    const sortedSv = Array.from(buckets.values())
      .filter((b) => b.svTag !== null && ratCmp(b.pos, maxEndPos) < 0)
      .sort((a, b) => ratCmp(a.pos, b.pos));
    const lastSv = sortedSv[sortedSv.length - 1];
    if (lastSv && lastSv.svTag !== '<SV*1>') {
      needsTrailingRestore = true;
    }
  }

  // Collect all sorted event timestamps in [0, maxEndPos]
  const timeMap = new Map<string, Rat>();
  timeMap.set(ratKey(rat(0, 1)), rat(0, 1));
  timeMap.set(ratKey(maxEndPos), maxEndPos);
  for (const b of buckets.values()) {
    if (b.pos.n >= 0 && ratCmp(b.pos, maxEndPos) < 0) {
      timeMap.set(ratKey(b.pos), b.pos);
    }
  }
  if (cfg.wrapPerMeasure) {
    for (let m = 1; m < measureCount; m++) {
      const mPos = ratAdd(startOffset, rat(m, 1));
      if (mPos.n > 0 && ratCmp(mPos, maxEndPos) < 0) {
        timeMap.set(ratKey(mPos), mPos);
      }
    }
  }

  const timeline = Array.from(timeMap.values()).sort(ratCmp);

  // Serialize rational timeline into clean Simai text
  const measureLineGroups: string[][] = [[]];
  let lastDiv: number | null = null;
  let emittedInitialBpm = false;

  const isMeasureBoundary = (pos: Rat): boolean => {
    if (!cfg.wrapPerMeasure || pos.n <= 0) return false;
    const rel = ratSub(pos, startOffset);
    return rel.n > 0 && rel.d === 1;
  };

  for (let idx = 0; idx < timeline.length - 1; idx++) {
    const curT = timeline[idx];
    const nextT = timeline[idx + 1];
    const gap = ratSub(nextT, curT);
    if (gap.n <= 0) continue;

    if (idx > 0 && isMeasureBoundary(curT)) {
      measureLineGroups.push([]);
    }
    const curGroup = measureLineGroups[measureLineGroups.length - 1];
    const bucket = buckets.get(ratKey(curT));
    const divs = decomposeGapToDivs(gap, lastDiv);

    for (let p = 0; p < divs.length; p++) {
      const d = divs[p];
      let prefix = '';
      if (p === 0) {
        if (bucket?.bpm !== null && bucket?.bpm !== undefined) {
          prefix += `(${formatBpmClean(bucket.bpm)})`;
          emittedInitialBpm = true;
        } else if (idx === 0 && !emittedInitialBpm && parsed.firstBpm === null) {
          prefix += `(${formatBpmClean(effBpm)})`;
          emittedInitialBpm = true;
        }
      }
      if (lastDiv !== d) {
        prefix += `{${d}}`;
        lastDiv = d;
      }
      if (p === 0 && bucket) {
        if (bucket.svTag) prefix += bucket.svTag;
        if (bucket.fxTags.length > 0) prefix += bucket.fxTags.join('');
        if (bucket.noteParts.length > 0) prefix += bucket.noteParts.join('/');
      }
      curGroup.push(`${prefix},`);
    }
  }

  if (needsTrailingRestore) {
    const restoreDiv = lastDiv !== 4 ? '{4}' : '';
    const lastGroup = measureLineGroups[measureLineGroups.length - 1];
    if (cfg.wrapPerMeasure) {
      measureLineGroups.push([`${restoreDiv}<SV*1>,`]);
    } else {
      lastGroup.push(`${restoreDiv}<SV*1>,`);
    }
  }

  const allItems = measureLineGroups.flat();
  const outputLines = measureLineGroups
    .filter((g) => g.length > 0)
    .map((g) =>
      wrapLineByChars(g, cfg.wrapMaxCharsPerLine, cfg.wrapPreserveItems)
    );
  const outputText = outputLines.join('\n');

  const alphaOutputReport = analyzeAlphaOutput(outputText);
  const presetMeta =
    BEAT_SWAP_SV_PRESETS.find((p) => p.id === cfg.svStyle) ?? BEAT_SWAP_SV_PRESETS[0];
  const patMeta =
    BEAT_SWAP_PATTERNS.find((p) => p.id === cfg.pattern) ?? BEAT_SWAP_PATTERNS[0];

  return {
    ok: true,
    allValid: !alphaOutputReport.hasErrors,
    formulaErrors: {},
    outputText,
    renderedChunks: allItems,
    samples: [],
    sampleCount: allItems.length,
    precision,
    charCount: outputText.length,
    validations: [
      { label: `${patMeta.label} · ${measureCount}小节`, passed: true },
      ...(cfg.pattern !== 'none'
        ? [{ label: `对换音符 ${swappedNoteCount} 处`, passed: true }]
        : []),
      ...(cfg.truncateHoldAtBeat
        ? [{ label: `截断 Hold ${truncatedHoldCount} 处`, passed: true }]
        : []),
      {
        label:
          effectiveSvStyle === 'none'
            ? cfg.visualFx !== 'none'
              ? `滤镜: ${cfg.visualFx.toUpperCase()} · 无 SV`
              : 'SV: 关闭'
            : `SV: ${presetMeta.name} (${injectedSvCount}处)`,
        passed: true,
      },
    ],
    hasOutOfBounds: false,
    oobSpans: [],
    alphaTemplateReport: null,
    alphaOutputReport,
    hoistedBpm: effBpm,
    hoistedDiv: effDiv,
  };
}
