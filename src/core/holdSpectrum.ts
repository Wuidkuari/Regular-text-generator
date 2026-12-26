/**
 * Hold Audio Spectrum Generator ("hold模拟频谱")
 *
 * Analyzes an uploaded audio segment with a 2048-point Hann-windowed FFT into
 * 16 uniform frequency bands across [startFreqHz, endFreqHz], maps them around
 * the 16-lane maimai ring (`1d, 1, 2d, 2, ..., 8d, 8`), applies optional
 * temporal averaging (AE "Audio Duration" style) and fade-in/fade-out envelopes,
 * and synthesizes per-lane `@* ... *@` Hold-tail SV charts.
 */

import {
  AlphaAnalysisReport,
  analyzeAlphaOutput,
  formatNoteStreamBlock,
} from './alphaSyntax';
import { GenerationResult, WrapMode } from './generator';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  toViewNoteSpeed,
} from './noteMonitorSim';

/** Clockwise 16-lane ring order starting from 12 o'clock (1d) */
export const SPECTRUM_RING_LANES = [
  '1d',
  '1',
  '2d',
  '2',
  '3d',
  '3',
  '4d',
  '4',
  '5d',
  '5',
  '6d',
  '6',
  '7d',
  '7',
  '8d',
  '8',
] as const;

export type SpectrumLaneId = (typeof SPECTRUM_RING_LANES)[number];

export const SPECTRUM_MAIN_LANES: SpectrumLaneId[] = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
];

export const SPECTRUM_D_LANES: SpectrumLaneId[] = [
  '1d',
  '2d',
  '3d',
  '4d',
  '5d',
  '6d',
  '7d',
  '8d',
];

export interface DecodedAudioState {
  fileName: string;
  durationSec: number;
  sampleRate: number;
  /** Downmixed mono PCM samples in [-1, 1] */
  monoPcm: Float32Array;
  /** Downsampled waveform envelope peaks (e.g. 240 buckets in [0, 1]) for UI rendering */
  waveformPeaks: number[];
}

export type SpectrumNoteMode = 'hold' | 'tap';

export interface HoldSpectrumConfig {
  /** Output note type: 'hold' (Hold at slot 0, control tail) or 'tap' (SV prefix, Tap at stream end) */
  noteMode: SpectrumNoteMode;
  bpm: number;
  div: number;
  precision: number;
  /** Selected output lanes (controls visibility only; does NOT alter band assignments) */
  enabledLanes: SpectrumLaneId[];
  startFreqHz: number;
  endFreqHz: number;
  /** False = uniform linear frequency mapping; True = logarithmic frequency mapping across 16 lanes */
  logFreqMapping: boolean;
  /** True = rescale each lane independently so its reachable peak hits maxHeight exactly */
  normalizePerLane: boolean;
  /** Lane receiving the lowest frequency band (band 0) */
  startLane: SpectrumLaneId;
  /** False = clockwise around ring; True = counter-clockwise */
  reverseDirection: boolean;
  /** Selected segment start & end in seconds */
  segmentStartSec: number;
  segmentEndSec: number;
  /** Audio offset in seconds (shifts sampling window without changing segment width; out-of-range = silence) */
  audioOffsetSec: number;
  /** Peak Hold tail radius in SPAWN/DESTROY coordinates (default = 1.225; > 4.8 goes past JLINE) */
  maxHeight: number;
  /** Fade-in duration (beat fraction `a:b` or plain seconds, default `'0'`) */
  fadeInExpr: string;
  /** Fade-out duration (beat fraction `a:b` or plain seconds, default `'0'`) */
  fadeOutExpr: string;
  /** AE-style temporal averaging duration in ms (0 = instantaneous FFT) */
  durationAvgMs: number;
  /** Custom initial Alpha effect tags inserted right after `{div}` at the start of every lane stream */
  initialEffects: string;
  /** Line wrapping mode for each lane's generated slot sequence */
  wrapMode: WrapMode;
  /** Slots per line when wrapMode === 'items' (0 = no wrap) */
  wrapItemsPerLine: number;
  /** Max chars per line when wrapMode === 'chars' (0 = no wrap) */
  wrapMaxCharsPerLine: number;
  /** Keep complete comma-terminated items intact when wrapMode === 'chars' */
  wrapPreserveItems: boolean;
}

export interface HoldSpectrumMeta {
  slotCount: number;
  actualBeatLabel: string;
  actualDurationSec: number;
  requestedDurationSec: number;
  inexactDuration: boolean;
  enabledLaneCount: number;
}

export type HoldSpectrumGenerationResult = GenerationResult & {
  spectrumMeta?: HoldSpectrumMeta;
};

export function createDefaultHoldSpectrumConfig(): HoldSpectrumConfig {
  return {
    noteMode: 'hold',
    bpm: 120,
    div: 16,
    precision: 2,
    enabledLanes: [...SPECTRUM_MAIN_LANES],
    startFreqHz: 60,
    endFreqHz: 8000,
    logFreqMapping: false,
    normalizePerLane: false,
    startLane: '1d',
    reverseDirection: false,
    segmentStartSec: 0,
    segmentEndSec: 4,
    audioOffsetSec: 0,
    maxHeight: DEFAULT_SPAWN_RADIUS,
    fadeInExpr: '0',
    fadeOutExpr: '0',
    durationAvgMs: 60,
    initialEffects: '<FAKE*True>',
    wrapMode: 'items',
    wrapItemsPerLine: 0,
    wrapMaxCharsPerLine: 0,
    wrapPreserveItems: true,
  };
}

export function cloneHoldSpectrumConfig(cfg: HoldSpectrumConfig): HoldSpectrumConfig {
  return {
    ...cfg,
    enabledLanes: [...cfg.enabledLanes],
  };
}

export function areHoldSpectrumConfigsEqual(
  a: HoldSpectrumConfig,
  b: HoldSpectrumConfig,
  hsA = 7.5,
  hsB = 7.5
): boolean {
  if (Math.abs(hsA - hsB) > 1e-6) return false;
  if (a.noteMode !== b.noteMode) return false;
  if (Math.abs(a.bpm - b.bpm) > 1e-6) return false;
  if (Math.round(a.div) !== Math.round(b.div)) return false;
  if (Math.round(a.precision) !== Math.round(b.precision)) return false;
  if (a.enabledLanes.length !== b.enabledLanes.length) return false;
  for (let i = 0; i < a.enabledLanes.length; i++) {
    if (a.enabledLanes[i] !== b.enabledLanes[i]) return false;
  }
  if (Math.abs(a.startFreqHz - b.startFreqHz) > 1e-4) return false;
  if (Math.abs(a.endFreqHz - b.endFreqHz) > 1e-4) return false;
  if (a.logFreqMapping !== b.logFreqMapping) return false;
  if (a.normalizePerLane !== b.normalizePerLane) return false;
  if (a.startLane !== b.startLane) return false;
  if (a.reverseDirection !== b.reverseDirection) return false;
  if (Math.abs(a.segmentStartSec - b.segmentStartSec) > 1e-4) return false;
  if (Math.abs(a.segmentEndSec - b.segmentEndSec) > 1e-4) return false;
  if (Math.abs(a.audioOffsetSec - b.audioOffsetSec) > 1e-4) return false;
  if (Math.abs(a.maxHeight - b.maxHeight) > 1e-4) return false;
  if (a.fadeInExpr.trim() !== b.fadeInExpr.trim()) return false;
  if (a.fadeOutExpr.trim() !== b.fadeOutExpr.trim()) return false;
  if (Math.abs(a.durationAvgMs - b.durationAvgMs) > 1e-4) return false;
  if (a.initialEffects !== b.initialEffects) return false;
  if (a.wrapMode !== b.wrapMode) return false;
  if (a.wrapItemsPerLine !== b.wrapItemsPerLine) return false;
  if (a.wrapMaxCharsPerLine !== b.wrapMaxCharsPerLine) return false;
  if (a.wrapPreserveItems !== b.wrapPreserveItems) return false;
  return true;
}

/** Map a lane to its fixed 0..15 frequency band index given `startLane` and `reverseDirection`. */
export function getLaneBandIndex(
  lane: SpectrumLaneId,
  startLane: SpectrumLaneId,
  reverseDirection: boolean
): number {
  const laneIdx = SPECTRUM_RING_LANES.indexOf(lane);
  const startIdx = SPECTRUM_RING_LANES.indexOf(startLane);
  if (laneIdx < 0 || startIdx < 0) return 0;
  const cwOffset = (laneIdx - startIdx + 16) % 16;
  return reverseDirection ? (16 - cwOffset) % 16 : cwOffset;
}

/** Return the lane receiving the highest frequency band (band 15). */
export function getEndLaneForStart(
  startLane: SpectrumLaneId,
  reverseDirection: boolean
): SpectrumLaneId {
  const startIdx = SPECTRUM_RING_LANES.indexOf(startLane);
  if (startIdx < 0) return '8';
  const endIdx = reverseDirection ? (startIdx + 1) % 16 : (startIdx + 15) % 16;
  return SPECTRUM_RING_LANES[endIdx];
}

/** Compute downsampled mono waveform peaks for UI preview. */
export function buildWaveformPeaks(monoPcm: Float32Array, buckets = 240): number[] {
  const count = Math.max(16, Math.round(buckets));
  const peaks: number[] = new Array(count).fill(0);
  const len = monoPcm.length;
  if (len === 0) return peaks;
  const step = len / count;
  let maxPeak = 1e-6;
  for (let b = 0; b < count; b++) {
    const s = Math.floor(b * step);
    const e = Math.min(len, Math.max(s + 1, Math.floor((b + 1) * step)));
    let p = 0;
    const stride = Math.max(1, Math.floor((e - s) / 128));
    for (let i = s; i < e; i += stride) {
      const a = Math.abs(monoPcm[i]);
      if (a > p) p = a;
    }
    peaks[b] = p;
    if (p > maxPeak) maxPeak = p;
  }
  for (let b = 0; b < count; b++) {
    peaks[b] = Math.min(1, peaks[b] / maxPeak);
  }
  return peaks;
}

/** Downmix a Web Audio `AudioBuffer` into `DecodedAudioState`. */
export function extractDecodedAudioState(
  audioBuffer: AudioBuffer,
  fileName: string
): DecodedAudioState {
  const len = audioBuffer.length;
  const chCount = Math.max(1, audioBuffer.numberOfChannels);
  const mono = new Float32Array(len);
  const inv = 1 / chCount;
  for (let c = 0; c < chCount; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] * inv;
    }
  }
  return {
    fileName,
    durationSec: audioBuffer.duration,
    sampleRate: audioBuffer.sampleRate,
    monoPcm: mono,
    waveformPeaks: buildWaveformPeaks(mono, 240),
  };
}

/** Parse fade duration expression (`0`, seconds like `0.5`, or beat ratio `4:1`) */
export function parseSpectrumDurationExpr(
  rawExpr: string,
  bpm: number
): { ok: true; seconds: number } | { ok: false; error: string } {
  const expr = rawExpr.trim().replace(/：/g, ':');
  if (!expr) return { ok: true, seconds: 0 };
  const safeBpm = Math.max(1, Number.isFinite(bpm) ? bpm : 120);

  const ratioM = expr.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (ratioM) {
    const den = Number(ratioM[1]);
    const num = Number(ratioM[2]);
    if (!Number.isFinite(den) || !Number.isFinite(num) || den <= 0 || num < 0) {
      return { ok: false, error: '时长格式无效（应为 正数:非负数，如 4:1）' };
    }
    return { ok: true, seconds: (240 / safeBpm) * (num / den) };
  }

  const secM = expr.match(/^(\d+(?:\.\d+)?)\s*s?$/i);
  if (secM) {
    const sec = Number(secM[1]);
    if (!Number.isFinite(sec) || sec < 0) {
      return { ok: false, error: '时长必须为非负数值' };
    }
    return { ok: true, seconds: sec };
  }

  return { ok: false, error: '时长格式无效（支持比值如 4:1 或秒数如 0.5）' };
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

function formatNumberClean(val: number, precision: number): string {
  const p = Math.max(0, Math.min(6, Math.round(precision)));
  if (!Number.isFinite(val)) return '0';
  const rounded = Number(val.toFixed(p));
  if (Object.is(rounded, -0) || Math.abs(rounded) < Math.pow(10, -(p + 1))) {
    return '0';
  }
  return rounded.toFixed(p).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

// =========================================================================
// Pure-TS Radix-2 Cooley-Tukey FFT (2048-point Hann-windowed)
// =========================================================================

const FFT_SIZE = 2048;
const HANN_WINDOW = new Float32Array(FFT_SIZE);
const BIT_REV = new Uint16Array(FFT_SIZE);
const COS_TABLE = new Float32Array(FFT_SIZE >> 1);
const SIN_TABLE = new Float32Array(FFT_SIZE >> 1);
/** Shared scratch buffers for 60fps UI live spectrum visualizer (zero per-frame allocations) */
const LIVE_FFT_RE = new Float32Array(FFT_SIZE);
const LIVE_FFT_IM = new Float32Array(FFT_SIZE);

export const RAW_SPECTRUM_MIN_HZ = 10;
export const RAW_SPECTRUM_BAR_COUNT = 96;

export function getRawSpectrumMaxHz(sampleRate: number): number {
  const nyquist = Math.floor((Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 44100) / 2);
  return Math.max(2000, Math.min(22050, nyquist));
}

export function freqToLogRatio(hz: number, minHz: number, maxHz: number): number {
  const lo = Math.max(1, minHz);
  const hi = Math.max(lo + 1, maxHz);
  const clamped = Math.max(lo, Math.min(hi, hz));
  return Math.log(clamped / lo) / Math.log(hi / lo);
}

export function logRatioToFreq(ratio: number, minHz: number, maxHz: number): number {
  const lo = Math.max(1, minHz);
  const hi = Math.max(lo + 1, maxHz);
  const r = Math.max(0, Math.min(1, ratio));
  return Math.round(lo * Math.pow(hi / lo, r));
}

(() => {
  const logN = Math.round(Math.log2(FFT_SIZE));
  for (let i = 0; i < FFT_SIZE; i++) {
    HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
    let rev = 0;
    let x = i;
    for (let b = 0; b < logN; b++) {
      rev = (rev << 1) | (x & 1);
      x >>= 1;
    }
    BIT_REV[i] = rev;
  }
  for (let k = 0; k < FFT_SIZE >> 1; k++) {
    const ang = (-2 * Math.PI * k) / FFT_SIZE;
    COS_TABLE[k] = Math.cos(ang);
    SIN_TABLE[k] = Math.sin(ang);
  }
})();

function computeFftBandEnergies(
  monoPcm: Float32Array,
  sampleRate: number,
  centerSec: number,
  startFreqHz: number,
  endFreqHz: number,
  logFreqMapping: boolean,
  re: Float32Array,
  im: Float32Array,
  out16: Float32Array
): void {
  const audioDur = monoPcm.length / sampleRate;
  if (centerSec < 0 || centerSec >= audioDur) {
    out16.fill(0);
    return;
  }

  const centerIdx = Math.round(centerSec * sampleRate);
  const startIdx = centerIdx - (FFT_SIZE >> 1);
  const pcmLen = monoPcm.length;

  for (let i = 0; i < FFT_SIZE; i++) {
    const src = startIdx + i;
    const sample = src >= 0 && src < pcmLen ? monoPcm[src] : 0;
    const j = BIT_REV[i];
    re[j] = sample * HANN_WINDOW[i];
    im[j] = 0;
  }

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let i = 0; i < FFT_SIZE; i += size) {
      let tableIdx = 0;
      for (let j = i; j < i + half; j++) {
        const k = j + half;
        const wr = COS_TABLE[tableIdx];
        const wi = SIN_TABLE[tableIdx];
        tableIdx += step;
        const tr = wr * re[k] - wi * im[k];
        const ti = wr * im[k] + wi * re[k];
        re[k] = re[j] - tr;
        im[k] = im[j] - ti;
        re[j] += tr;
        im[j] += ti;
      }
    }
  }

  const binHz = sampleRate / FFT_SIZE;
  const maxBin = (FFT_SIZE >> 1) - 1;
  const safeLoHz = Math.max(1, startFreqHz);
  const safeHiHz = Math.max(safeLoHz + 16, endFreqHz);
  const freqSpan = safeHiHz - safeLoHz;
  const logSpan = Math.log(safeHiHz / safeLoHz);
  const normScale = 2 / FFT_SIZE;

  for (let b = 0; b < 16; b++) {
    const fLo = logFreqMapping
      ? safeLoHz * Math.exp((b / 16) * logSpan)
      : safeLoHz + (b / 16) * freqSpan;
    const fHi = logFreqMapping
      ? safeLoHz * Math.exp(((b + 1) / 16) * logSpan)
      : safeLoHz + ((b + 1) / 16) * freqSpan;
    let binLo = Math.floor(fLo / binHz);
    let binHi = Math.ceil(fHi / binHz);
    binLo = Math.max(1, Math.min(maxBin, binLo));
    binHi = Math.max(binLo, Math.min(maxBin, binHi));

    if (binHi === binLo) {
      const fMid = logFreqMapping ? Math.sqrt(fLo * fHi) : (fLo + fHi) * 0.5;
      const exactBin = Math.max(1, Math.min(maxBin - 1, fMid / binHz));
      const b0 = Math.floor(exactBin);
      const frac = exactBin - b0;
      const m0 = Math.hypot(re[b0] * normScale, im[b0] * normScale);
      const m1 = Math.hypot(re[b0 + 1] * normScale, im[b0 + 1] * normScale);
      out16[b] = m0 + (m1 - m0) * frac;
    } else {
      let sumSq = 0;
      let cnt = 0;
      for (let bin = binLo; bin <= binHi; bin++) {
        const rr = re[bin] * normScale;
        const ii = im[bin] * normScale;
        sumSq += rr * rr + ii * ii;
        cnt++;
      }
      out16[b] = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
    }
  }
}

/**
 * Compute a high-resolution (default 96-bar) log-spaced raw FFT spectrum at `centerSec`
 * for real-time visualization inside the audio file module. Values normalized to [0, 1].
 */
export function computeRawLogSpectrumFrame(
  monoPcm: Float32Array,
  sampleRate: number,
  centerSec: number,
  barCount = RAW_SPECTRUM_BAR_COUNT,
  outBars?: Float32Array
): Float32Array {
  const out = outBars && outBars.length === barCount ? outBars : new Float32Array(barCount);
  const audioDur = monoPcm.length / sampleRate;
  if (centerSec < 0 || centerSec >= audioDur || monoPcm.length === 0) {
    out.fill(0);
    return out;
  }

  const centerIdx = Math.round(centerSec * sampleRate);
  const startIdx = centerIdx - (FFT_SIZE >> 1);
  const pcmLen = monoPcm.length;

  for (let i = 0; i < FFT_SIZE; i++) {
    const src = startIdx + i;
    const sample = src >= 0 && src < pcmLen ? monoPcm[src] : 0;
    const j = BIT_REV[i];
    LIVE_FFT_RE[j] = sample * HANN_WINDOW[i];
    LIVE_FFT_IM[j] = 0;
  }

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let i = 0; i < FFT_SIZE; i += size) {
      let tableIdx = 0;
      for (let j = i; j < i + half; j++) {
        const k = j + half;
        const wr = COS_TABLE[tableIdx];
        const wi = SIN_TABLE[tableIdx];
        tableIdx += step;
        const tr = wr * LIVE_FFT_RE[k] - wi * LIVE_FFT_IM[k];
        const ti = wr * LIVE_FFT_IM[k] + wi * LIVE_FFT_RE[k];
        LIVE_FFT_RE[k] = LIVE_FFT_RE[j] - tr;
        LIVE_FFT_IM[k] = LIVE_FFT_IM[j] - ti;
        LIVE_FFT_RE[j] += tr;
        LIVE_FFT_IM[j] += ti;
      }
    }
  }

  const binHz = sampleRate / FFT_SIZE;
  const maxBin = (FFT_SIZE >> 1) - 1;
  const minHz = RAW_SPECTRUM_MIN_HZ;
  const maxHz = getRawSpectrumMaxHz(sampleRate);
  const logSpan = Math.log(maxHz / minHz);
  const normScale = 2 / FFT_SIZE;

  for (let b = 0; b < barCount; b++) {
    const fLo = minHz * Math.exp((b / barCount) * logSpan);
    const fHi = minHz * Math.exp(((b + 1) / barCount) * logSpan);
    const fMid = Math.sqrt(fLo * fHi);
    let binLo = Math.floor(fLo / binHz);
    let binHi = Math.ceil(fHi / binHz);
    binLo = Math.max(1, Math.min(maxBin, binLo));
    binHi = Math.max(binLo, Math.min(maxBin, binHi));

    let peakMag = 0;
    if (binHi === binLo) {
      // Linear interpolation between adjacent FFT bins for smooth low-frequency bars
      const exactBin = Math.max(1, Math.min(maxBin - 1, fMid / binHz));
      const b0 = Math.floor(exactBin);
      const frac = exactBin - b0;
      const m0 = Math.hypot(LIVE_FFT_RE[b0] * normScale, LIVE_FFT_IM[b0] * normScale);
      const m1 = Math.hypot(LIVE_FFT_RE[b0 + 1] * normScale, LIVE_FFT_IM[b0 + 1] * normScale);
      peakMag = m0 + (m1 - m0) * frac;
    } else {
      for (let bin = binLo; bin <= binHi; bin++) {
        const m = Math.hypot(LIVE_FFT_RE[bin] * normScale, LIVE_FFT_IM[bin] * normScale);
        if (m > peakMag) peakMag = m;
      }
    }

    // Perceptual dB scale (-66 dB floor -> 0 dB ceiling) so subtle high-frequency harmonics stay visible
    if (peakMag <= 1e-6) {
      out[b] = 0;
    } else {
      const db = 20 * Math.log10(peakMag);
      out[b] = Math.max(0, Math.min(1, (db + 66) / 60));
    }
  }

  return out;
}

/**
 * Compute an averaged raw spectrum silhouette across [segStart, segEnd]
 * so the user can inspect frequency distribution even while playback is paused.
 */
export function computeAverageRawLogSpectrum(
  monoPcm: Float32Array,
  sampleRate: number,
  segStart: number,
  segEnd: number,
  barCount = RAW_SPECTRUM_BAR_COUNT
): Float32Array {
  const avg = new Float32Array(barCount);
  const dur = Math.max(0, segEnd - segStart);
  if (dur <= 1e-4 || monoPcm.length === 0) return avg;
  const samplePoints = 24;
  const tmp = new Float32Array(barCount);
  for (let i = 0; i < samplePoints; i++) {
    const t = segStart + ((i + 0.5) / samplePoints) * dur;
    computeRawLogSpectrumFrame(monoPcm, sampleRate, t, barCount, tmp);
    for (let b = 0; b < barCount; b++) {
      avg[b] += tmp[b];
    }
  }
  const inv = 1 / samplePoints;
  for (let b = 0; b < barCount; b++) {
    avg[b] *= inv;
  }
  return avg;
}

/** Find note-stream markers (`@`, `@*`, `*@`) outside comments and Alpha `<...>` tags. */
function findNestedNoteStreamMarker(raw: string): { index: number; token: string } | null {
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i];
    if (ch === '|' && raw[i + 1] === '*') {
      const end = raw.indexOf('*|', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === '|' && raw[i + 1] === '|') {
      const nl = raw.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '<') {
      const close = raw.indexOf('>', i + 1);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
    }
    if (ch === '@' && raw[i + 1] === '*') {
      return { index: i, token: '@*' };
    }
    if (ch === '*' && raw[i + 1] === '@') {
      return { index: i, token: '*@' };
    }
    if (ch === '@') {
      // Allow section color markers `@RRGGBB` / `@NULL`, forbid note-stream `@`
      const rest = raw.slice(i + 1);
      if (/^(?:NULL\b|[0-9a-fA-F]{6}(?![0-9a-fA-F]))/i.test(rest)) {
        i++;
        continue;
      }
      return { index: i, token: '@' };
    }
    i++;
  }
  return null;
}

export function validateSpectrumInitialEffects(raw: string): AlphaAnalysisReport | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const baseReport = analyzeAlphaOutput(`${trimmed}1,`);
  const streamHit = findNestedNoteStreamMarker(raw);
  if (!streamHit) return baseReport;

  const before = raw.slice(0, streamHit.index);
  const line = before.split('\n').length;
  const nestedIssue = {
    code: 'syntax' as const,
    severity: 'error' as const,
    message: `音符流头部初始效果中禁止使用音符流语法 “${streamHit.token}”（会导致音符流嵌套）`,
    line,
    slot: 1,
    charStart: streamHit.index,
    charEnd: streamHit.index + streamHit.token.length,
  };
  return {
    ...baseReport,
    hasErrors: true,
    issues: [nestedIssue, ...baseReport.issues],
  };
}

function wrapSpectrumSlotItems(
  items: string[],
  cfg: HoldSpectrumConfig
): string {
  if (items.length === 0) return '';
  if (cfg.wrapMode === 'items') {
    const perLine = Math.floor(cfg.wrapItemsPerLine);
    if (!Number.isFinite(perLine) || perLine <= 0) return items.join('');
    const lines: string[] = [];
    for (let i = 0; i < items.length; i += perLine) {
      lines.push(items.slice(i, i + perLine).join(''));
    }
    return lines.join('\n');
  }
  const maxChars = Math.floor(cfg.wrapMaxCharsPerLine);
  if (!Number.isFinite(maxChars) || maxChars <= 0) return items.join('');
  if (!cfg.wrapPreserveItems) {
    const joined = items.join('');
    const lines: string[] = [];
    for (let i = 0; i < joined.length; i += maxChars) {
      lines.push(joined.slice(i, i + maxChars));
    }
    return lines.join('\n');
  }
  const lines: string[] = [];
  let cur = '';
  for (const item of items) {
    if (cur.length > 0 && cur.length + item.length > maxChars) {
      lines.push(cur);
      cur = item;
    } else {
      cur += item;
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines.join('\n');
}

export function generateHoldSpectrumChart(
  config: HoldSpectrumConfig,
  audio: DecodedAudioState | null,
  baseRingSpeed: number
): HoldSpectrumGenerationResult {
  const emptyError = (msg: string): HoldSpectrumGenerationResult => ({
    ok: false,
    errorMessage: msg,
    formulaErrors: {},
    outputText: '',
    renderedChunks: [],
    samples: [],
    sampleCount: 0,
    precision: config.precision,
    charCount: 0,
    validations: [],
    allValid: false,
    oobSpans: [],
    hasOutOfBounds: false,
    alphaTemplateReport: null,
    alphaOutputReport: null,
    hoistedBpm: null,
    hoistedDiv: null,
  });

  if (!audio || audio.monoPcm.length === 0 || audio.durationSec <= 0) {
    return emptyError('请先上传音频文件以生成频谱模拟谱面');
  }

  const bpm = Math.max(1, Number.isFinite(config.bpm) ? config.bpm : 120);
  const div = Math.max(1, Math.min(1024, Math.round(Number.isFinite(config.div) ? config.div : 16)));
  const precision = Math.max(0, Math.min(6, Math.round(config.precision)));
  const segStart = Math.max(0, Math.min(audio.durationSec, config.segmentStartSec));
  const segEnd = Math.max(segStart, Math.min(audio.durationSec, config.segmentEndSec));
  const requestedDurationSec = segEnd - segStart;

  if (requestedDurationSec <= 1e-4) {
    return emptyError('选取的音频片段时长必须大于 0');
  }

  const enabledLanes = SPECTRUM_RING_LANES.filter((l) => config.enabledLanes.includes(l));
  if (enabledLanes.length === 0) {
    return emptyError('请至少选择一个应用轨道');
  }

  const startFreqHz = Math.max(10, Math.min(20000, config.startFreqHz));
  const endFreqHz = Math.max(20, Math.min(22050, config.endFreqHz));
  if (endFreqHz <= startFreqHz) {
    return emptyError('结束频率必须大于起始频率');
  }

  const dt = 240 / (bpm * div);
  const rawSlots = requestedDurationSec / dt;
  const roundedSlots = Math.round(rawSlots);
  const inexactDuration = Math.abs(rawSlots - roundedSlots) > 1e-3;
  const slotCount = Math.max(1, Math.min(2000, inexactDuration ? Math.ceil(rawSlots - 1e-6) : Math.max(1, roundedSlots)));
  const actualDurationSec = slotCount * dt;

  // Validate initialEffects syntax if provided
  const initFx = config.initialEffects.trim();
  if (initFx) {
    const fxReport = validateSpectrumInitialEffects(initFx);
    if (fxReport?.hasErrors) {
      const firstErr = fxReport.issues.find((x) => x.severity === 'error')?.message ?? '初始效果存在语法错误';
      return emptyError(`初始效果语法错误：${firstErr}`);
    }
  }

  // Parse & validate fade-in / fade-out durations
  const fadeInRes = parseSpectrumDurationExpr(config.fadeInExpr, bpm);
  if (!fadeInRes.ok) return emptyError(`渐入时长无效：${fadeInRes.error}`);
  const fadeOutRes = parseSpectrumDurationExpr(config.fadeOutExpr, bpm);
  if (!fadeOutRes.ok) return emptyError(`渐出时长无效：${fadeOutRes.error}`);
  if (fadeInRes.seconds > requestedDurationSec + 1e-4) {
    return emptyError(`渐入时长（${fadeInRes.seconds.toFixed(2)}s）不能超过所选音频片段长度（${requestedDurationSec.toFixed(2)}s）`);
  }
  if (fadeOutRes.seconds > requestedDurationSec + 1e-4) {
    return emptyError(`渐出时长（${fadeOutRes.seconds.toFixed(2)}s）不能超过所选音频片段长度（${requestedDurationSec.toFixed(2)}s）`);
  }

  // 1. Compute raw 16-band energies at every slot timestamp (with AE-style temporal averaging)
  const rawBands: Float32Array[] = new Array(slotCount);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const tmp16 = new Float32Array(16);
  const avgSec = Math.max(0, Math.min(2, (config.durationAvgMs || 0) / 1000));
  const subSamples = avgSec > 1e-4 && avgSec < dt * 1.5 ? 3 : 1;

  for (let k = 0; k < slotCount; k++) {
    const acc = new Float32Array(16);
    const tBase = segStart + config.audioOffsetSec + k * dt;
    if (subSamples === 1) {
      computeFftBandEnergies(
        audio.monoPcm,
        audio.sampleRate,
        tBase,
        startFreqHz,
        endFreqHz,
        config.logFreqMapping,
        re,
        im,
        acc
      );
    } else {
      const offsets = [-avgSec * 0.35, 0, avgSec * 0.35];
      const weights = [0.25, 0.5, 0.25];
      for (let s = 0; s < offsets.length; s++) {
        computeFftBandEnergies(
          audio.monoPcm,
          audio.sampleRate,
          tBase + offsets[s],
          startFreqHz,
          endFreqHz,
          config.logFreqMapping,
          re,
          im,
          tmp16
        );
        const w = weights[s];
        for (let b = 0; b < 16; b++) acc[b] += tmp16[b] * w;
      }
    }
    rawBands[k] = acc;
  }

  // 2. Slot-domain temporal smoothing when durationAvgMs spans multiple slots
  const smoothedBands: Float32Array[] = new Array(slotCount);
  const halfWindowSlots = avgSec >= dt * 1.5 ? Math.max(1, Math.round((avgSec * 0.5) / dt)) : 0;
  let globalMax = 1e-9;

  for (let k = 0; k < slotCount; k++) {
    const out = new Float32Array(16);
    if (halfWindowSlots === 0) {
      out.set(rawBands[k]);
    } else {
      const lo = Math.max(0, k - halfWindowSlots);
      const hi = Math.min(slotCount - 1, k + halfWindowSlots);
      let wSum = 0;
      for (let j = lo; j <= hi; j++) {
        const dist = Math.abs(j - k) / (halfWindowSlots + 1);
        const w = 1 - dist; // triangular kernel
        wSum += w;
        const src = rawBands[j];
        for (let b = 0; b < 16; b++) out[b] += src[b] * w;
      }
      if (wSum > 0) {
        const invW = 1 / wSum;
        for (let b = 0; b < 16; b++) out[b] *= invW;
      }
    }
    for (let b = 0; b < 16; b++) {
      if (out[b] > globalMax) globalMax = out[b];
    }
    smoothedBands[k] = out;
  }

  // 3. Normalize + perceptual curve + fade-in / fade-out envelope
  const fadeInSec = fadeInRes.seconds;
  const fadeOutSec = fadeOutRes.seconds;
  const normBands: Float32Array[] = new Array(slotCount);
  const perBandPeak = new Float64Array(16);
  for (let k = 0; k < slotCount; k++) {
    const relT = k * dt;
    const inGain = fadeInSec > 1e-6 ? Math.min(1, relT / fadeInSec) : 1;
    const outGain =
      fadeOutSec > 1e-6 ? Math.min(1, Math.max(0, actualDurationSec - relT) / fadeOutSec) : 1;
    const env = Math.min(inGain, outGain);
    const out = new Float32Array(16);
    const src = smoothedBands[k];
    for (let b = 0; b < 16; b++) {
      const lin = Math.max(0, Math.min(1, src[b] / globalMax));
      const val = lin > 0 ? Math.pow(lin, 0.72) * env : 0;
      out[b] = val;
      if (val > perBandPeak[b]) perBandPeak[b] = val;
    }
    normBands[k] = out;
  }

  // Optional: unify max height across all lanes so every active lane reaches maxHeight exactly
  if (config.normalizePerLane) {
    for (let b = 0; b < 16; b++) {
      const peak = perBandPeak[b];
      if (peak > 1e-6 && peak < 1 - 1e-6) {
        const scale = 1 / peak;
        for (let k = 0; k < slotCount; k++) {
          normBands[k][b] = Math.min(1, normBands[k][b] * scale);
        }
      }
    }
  }

  // 4. Solve SV per enabled lane and format `@* ... *@` note streams (Hold mode vs Tap mode)
  const isTapMode = config.noteMode === 'tap';
  const destroyR = DEFAULT_DESTROY_RADIUS;
  const maxH = Number.isFinite(config.maxHeight) ? config.maxHeight : DEFAULT_SPAWN_RADIUS;
  const vEff = toViewNoteSpeed(baseRingSpeed);
  const g = gcdInt(div, slotCount);
  const actualBeatLabel = `${div / g}:${slotCount / g}`;

  const streamBlocks: string[] = [`(${formatNumberClean(bpm, 3)})`];

  for (const lane of enabledLanes) {
    const bandIdx = getLaneBandIndex(lane, config.startLane, config.reverseDirection);
    const targetR = new Float64Array(slotCount + 1);
    for (let k = 0; k < slotCount; k++) {
      const amp = normBands[k][bandIdx];
      targetR[k] = destroyR + amp * (maxH - destroyR);
    }
    targetR[slotCount] = destroyR;

    // Backward quantization error diffusion so the note (Hold tail or Tap head) hits every target accurately
    const svValues = new Array<string>(slotCount);
    let simNextR = destroyR;
    for (let k = slotCount - 1; k >= 0; k--) {
      const svExact = (simNextR - targetR[k]) / (vEff * dt);
      const svStr = formatNumberClean(svExact, precision);
      const svQuant = Number(svStr);
      svValues[k] = svStr;
      simNextR = simNextR - vEff * svQuant * dt;
    }

    const parts: string[] = [];
    let prevSvStr = '';
    for (let k = 0; k < slotCount; k++) {
      const svStr = svValues[k];
      const svTag = k === 0 || svStr !== prevSvStr ? `<SV*${svStr}>` : '';
      prevSvStr = svStr;
      if (k === 0) {
        // Initial effects are inserted AFTER `{div}` per spec
        if (isTapMode) {
          parts.push(`{${div}}${initFx}${svTag},`);
        } else {
          parts.push(`{${div}}${initFx}${svTag}${lane}h[${actualBeatLabel}],`);
        }
      } else {
        parts.push(`${svTag},`);
      }
    }
    if (isTapMode) {
      // Tap mode: place the Tap note at the very end of the note stream, controlled by preceding SVs
      parts.push(`${lane},`);
    }

    const bodyText = wrapSpectrumSlotItems(parts, config);
    const streamMaxChars =
      config.wrapMode === 'chars' && config.wrapMaxCharsPerLine > 0
        ? config.wrapMaxCharsPerLine
        : 0;
    streamBlocks.push(formatNoteStreamBlock(bodyText, streamMaxChars));
  }

  const outputText = streamBlocks.join('\n');
  const alphaOutputReport = analyzeAlphaOutput(outputText);

  return {
    ok: !alphaOutputReport.hasErrors,
    errorMessage: alphaOutputReport.hasErrors
      ? alphaOutputReport.issues.find((x) => x.severity === 'error')?.message
      : undefined,
    formulaErrors: {},
    outputText,
    renderedChunks: streamBlocks,
    samples: [],
    sampleCount: slotCount,
    precision,
    charCount: outputText.length,
    validations: [
      { label: `${enabledLanes.length} 轨道频谱`, passed: true },
      { label: `时长 ${actualBeatLabel} (${actualDurationSec.toFixed(2)}s)`, passed: !inexactDuration },
      { label: `${slotCount} 槽/轨 · {${div}}`, passed: true },
    ],
    allValid: !alphaOutputReport.hasErrors,
    oobSpans: [],
    hasOutOfBounds: false,
    alphaTemplateReport: null,
    alphaOutputReport,
    hoistedBpm: bpm,
    hoistedDiv: div,
    spectrumMeta: {
      slotCount,
      actualBeatLabel,
      actualDurationSec,
      requestedDurationSec,
      inexactDuration,
      enabledLaneCount: enabledLanes.length,
    },
  };
}
