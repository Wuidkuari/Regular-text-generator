/**
 * Standalone Audio & Video Beat-Swap Plugin Engine.
 *
 * Completely decoupled from chart generation & app state so it can be maintained,
 * upgraded, or extracted independently.
 *
 * - Audio processing: Offline sample-accurate Float32 PCM beat-splicing with
 *   raised-cosine micro-crossfade at non-contiguous beat seams -> lossless 16-bit WAV.
 * - Video processing: Dual-`<video>` ping-pong pre-seeking engine synchronized to
 *   the already-swapped WebAudio master clock (`MediaStreamDestination` + `<canvas>`
 *   `captureStream` + `MediaRecorder`), eliminating seek stutter at beat boundaries.
 */

import { Mp3Encoder } from '@breezystack/lamejs';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export type MediaBeatSwapPattern = 'swap_2_4' | 'swap_1_3' | 'reverse_4';
export type MediaAudioOutputFormat = 'mp3' | 'wav';
export type MediaVideoOutputFormat = 'mp4' | 'webm';

export interface MediaBeatSwapParams {
  bpm: number;
  /** First beat-1 timestamp in seconds (matches maimai &first offset; can be >= 0 or small negative) */
  offsetSec: number;
  pattern: MediaBeatSwapPattern;
  /** Anti-click raised-cosine micro-crossfade half-width at spliced beat seams (ms, 0..20, default 4) */
  crossfadeMs: number;
  /** Optional clip range start in seconds (null/undefined = 0) */
  clipStartSec?: number | null;
  /** Optional clip range end in seconds (null/undefined = full duration) */
  clipEndSec?: number | null;
}

export interface MediaBeatSegment {
  /** Destination timeline start (seconds, relative to clip start 0) */
  dstStart: number;
  /** Destination timeline end (seconds, relative to clip start 0) */
  dstEnd: number;
  /** Source media start (seconds, absolute in original file) */
  srcStart: number;
  /** Source media end (seconds, absolute in original file) */
  srcEnd: number;
  /** Measure index (-1 for lead-in / trailing remainder) */
  measureIndex: number;
  /** Whether the start boundary is non-contiguous with the previous segment (needs crossfade / video seek) */
  discontinuousStart: boolean;
}

export interface AudioSwapResult {
  audioBlob: Blob;
  format: MediaAudioOutputFormat;
  mimeType: string;
  extension: 'mp3' | 'wav';
  audioBuffer: AudioBuffer;
  monoPcm: Float32Array;
  durationSec: number;
  sampleRate: number;
  channels: number;
  swappedMeasures: number;
  segments: MediaBeatSegment[];
}

export interface VideoSwapProgress {
  currentSec: number;
  totalSec: number;
  ratio: number;
  currentMeasure: number;
  totalMeasures: number;
}

export interface VideoSwapResult {
  videoBlob: Blob;
  format: MediaVideoOutputFormat;
  mimeType: string;
  extension: 'webm' | 'mp4';
  codecLabel?: string;
  durationSec: number;
  width: number;
  height: number;
}

export const MEDIA_BEAT_PATTERNS: ReadonlyArray<{
  id: MediaBeatSwapPattern;
  label: string;
  orderHint: string;
}> = [
  { id: 'swap_2_4', label: '2 ↔ 4 拍对换', orderHint: '1 · 4 · 3 · 2' },
  { id: 'swap_1_3', label: '1 ↔ 3 拍对换', orderHint: '3 · 2 · 1 · 4' },
  { id: 'reverse_4', label: '整小节倒序', orderHint: '4 · 3 · 2 · 1' },
];

export function getMediaPatternPerm(pattern: MediaBeatSwapPattern): [number, number, number, number] {
  switch (pattern) {
    case 'swap_1_3':
      return [2, 1, 0, 3];
    case 'reverse_4':
      return [3, 2, 1, 0];
    case 'swap_2_4':
    default:
      return [0, 3, 2, 1];
  }
}

/**
 * Build the exact chronological list of source->destination segments for a media track
 * of length `totalDurationSec`, applying beat permutation to every complete 4-beat measure
 * starting from `offsetSec` (clamped cleanly to `[clipStart, clipEnd]`).
 */
export function buildMediaBeatSchedule(
  totalDurationSec: number,
  params: MediaBeatSwapParams
): { segments: MediaBeatSegment[]; swappedMeasures: number; outputDurationSec: number } {
  const bpm = Math.max(1, Math.min(9999, Number(params.bpm) || 120));
  const beatSec = 60 / bpm;
  const measureSec = 4 * beatSec;
  const offsetSec = Number.isFinite(params.offsetSec) ? params.offsetSec : 0;
  const perm = getMediaPatternPerm(params.pattern);

  const safeTotal = Math.max(0, totalDurationSec);
  const clipStart =
    params.clipStartSec != null && Number.isFinite(params.clipStartSec)
      ? Math.max(0, Math.min(safeTotal, params.clipStartSec))
      : 0;
  const clipEnd =
    params.clipEndSec != null && Number.isFinite(params.clipEndSec) && params.clipEndSec > clipStart
      ? Math.min(safeTotal, params.clipEndSec)
      : safeTotal;

  if (clipEnd <= clipStart + 1e-4) {
    return { segments: [], swappedMeasures: 0, outputDurationSec: 0 };
  }

  // First build full-track timeline pieces on [0, safeTotal]
  interface RawPiece {
    tStart: number;
    tEnd: number;
    srcStart: number;
    srcEnd: number;
    measureIndex: number;
  }
  const fullPieces: RawPiece[] = [];
  let swappedMeasures = 0;

  // Find first complete measure with mStart >= 0
  const firstMeasureIdx = offsetSec >= 0 ? 0 : Math.ceil(-offsetSec / measureSec);
  const firstMeasureStart = offsetSec + firstMeasureIdx * measureSec;

  if (firstMeasureStart > 1e-6) {
    const leadEnd = Math.min(safeTotal, firstMeasureStart);
    fullPieces.push({
      tStart: 0,
      tEnd: leadEnd,
      srcStart: 0,
      srcEnd: leadEnd,
      measureIndex: -1,
    });
  }

  let m = firstMeasureIdx;
  while (true) {
    const mStart = offsetSec + m * measureSec;
    const mEnd = mStart + measureSec;
    if (mEnd > safeTotal + 1e-6) break;
    if (mStart >= -1e-6) {
      swappedMeasures++;
      for (let dstBeat = 0; dstBeat < 4; dstBeat++) {
        const srcBeat = perm[dstBeat];
        const dS = mStart + dstBeat * beatSec;
        const dE = mStart + (dstBeat + 1) * beatSec;
        const sS = mStart + srcBeat * beatSec;
        const sE = mStart + (srcBeat + 1) * beatSec;
        fullPieces.push({
          tStart: dS,
          tEnd: dE,
          srcStart: sS,
          srcEnd: sE,
          measureIndex: m - firstMeasureIdx,
        });
      }
    }
    m++;
  }

  const coveredEnd =
    fullPieces.length > 0 ? fullPieces[fullPieces.length - 1].tEnd : 0;
  if (safeTotal - coveredEnd > 1e-6) {
    fullPieces.push({
      tStart: coveredEnd,
      tEnd: safeTotal,
      srcStart: coveredEnd,
      srcEnd: safeTotal,
      measureIndex: -1,
    });
  }

  // Intersect with [clipStart, clipEnd] and merge contiguous source segments cleanly
  const clipped: MediaBeatSegment[] = [];
  let prevSrcEnd: number | null = null;
  let clippedMeasuresSet = new Set<number>();

  for (const p of fullPieces) {
    const s = Math.max(clipStart, p.tStart);
    const e = Math.min(clipEnd, p.tEnd);
    if (e <= s + 1e-6) continue;
    const shift = s - p.tStart;
    const srcS = p.srcStart + shift;
    const srcE = srcS + (e - s);
    const dstS = s - clipStart;
    const dstE = e - clipStart;
    if (p.measureIndex >= 0) clippedMeasuresSet.add(p.measureIndex);

    const isContiguous = prevSrcEnd !== null && Math.abs(srcS - prevSrcEnd) < 1e-4;
    if (isContiguous && clipped.length > 0) {
      const prev = clipped[clipped.length - 1];
      prev.dstEnd = dstE;
      prev.srcEnd = srcE;
    } else {
      clipped.push({
        dstStart: dstS,
        dstEnd: dstE,
        srcStart: srcS,
        srcEnd: srcE,
        measureIndex: p.measureIndex,
        discontinuousStart: prevSrcEnd !== null,
      });
    }
    prevSrcEnd = srcE;
  }

  return {
    segments: clipped,
    swappedMeasures: clippedMeasuresSet.size,
    outputDurationSec: clipEnd - clipStart,
  };
}

// =========================================================================
// Offline Sample-Accurate PCM Audio Beat-Swap + WAV Encoder
// =========================================================================

export async function decodeMediaAudioFile(file: File): Promise<AudioBuffer> {
  const arr = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(arr.slice(0));
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Pure PCM beat-swap processor (works directly on Float32 channel arrays, testable in Node & Browser).
 */
export function renderSwappedPcmChannels(
  srcChannels: Float32Array[],
  sampleRate: number,
  params: MediaBeatSwapParams
): {
  outChannels: Float32Array[];
  segments: MediaBeatSegment[];
  swappedMeasures: number;
  outputDurationSec: number;
} {
  const numCh = srcChannels.length;
  const srcLen = srcChannels[0]?.length ?? 0;
  const totalSec = srcLen / Math.max(1, sampleRate);
  const { segments, swappedMeasures, outputDurationSec } = buildMediaBeatSchedule(totalSec, params);
  const outLen = Math.max(1, Math.round(outputDurationSec * sampleRate));
  const outChannels = Array.from({ length: numCh }, () => new Float32Array(outLen));

  const fadeMs = Math.max(0, Math.min(20, Number(params.crossfadeMs) || 0));
  const halfFade = Math.round((fadeMs * 0.001 * sampleRate) * 0.5);

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const dstStartSample = Math.max(0, Math.min(outLen, Math.round(seg.dstStart * sampleRate)));
    const dstEndSample = Math.max(dstStartSample, Math.min(outLen, Math.round(seg.dstEnd * sampleRate)));
    const srcStartSample = Math.max(0, Math.min(srcLen, Math.round(seg.srcStart * sampleRate)));
    const copyLen = Math.min(dstEndSample - dstStartSample, srcLen - srcStartSample);
    if (copyLen <= 0) continue;

    for (let ch = 0; ch < numCh; ch++) {
      const src = srcChannels[ch];
      const dst = outChannels[ch];
      dst.set(src.subarray(srcStartSample, srcStartSample + copyLen), dstStartSample);
    }

    // Apply raised-cosine micro-crossfade across discontinuous seam with previous segment
    if (seg.discontinuousStart && halfFade > 0 && sIdx > 0) {
      const prevSeg = segments[sIdx - 1];
      const prevSrcEndSample = Math.round(prevSeg.srcEnd * sampleRate);
      const seamDst = dstStartSample;
      const maxLeft = Math.min(halfFade, seamDst, srcStartSample);
      const maxRight = Math.min(halfFade, outLen - seamDst, srcLen - prevSrcEndSample);
      const span = maxLeft + maxRight;
      if (span >= 2) {
        for (let k = -maxLeft; k < maxRight; k++) {
          const outIdx = seamDst + k;
          const prevIdx = prevSrcEndSample + k;
          const curIdx = srcStartSample + k;
          if (outIdx < 0 || outIdx >= outLen) continue;
          if (prevIdx < 0 || prevIdx >= srcLen || curIdx < 0 || curIdx >= srcLen) continue;
          const u = (k + maxLeft + 0.5) / span; // 0 -> 1 smoothly across seam
          const wCur = 0.5 * (1 - Math.cos(Math.PI * u));
          const wPrev = 1 - wCur;
          for (let ch = 0; ch < numCh; ch++) {
            const src = srcChannels[ch];
            outChannels[ch][outIdx] = src[prevIdx] * wPrev + src[curIdx] * wCur;
          }
        }
      }
    }
  }

  return { outChannels, segments, swappedMeasures, outputDurationSec };
}

/**
 * Encode Float32 PCM channels into a standard 16-bit PCM WAV Blob.
 */
export function encodeChannelsToWavBlob(channels: Float32Array[], sampleRate: number): Blob {
  const numCh = channels.length;
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataBytes = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let ptr = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][i] || 0));
      view.setInt16(ptr, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      ptr += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

const VALID_MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

function floatToInt16Chunk(src: Float32Array, start: number, len: number): Int16Array {
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const s = Math.max(-1, Math.min(1, src[start + i] || 0));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Encode Float32 PCM channels into a standard MP3 Blob (`audio/mpeg`) using pure-JS LAME (`@breezystack/lamejs`).
 * Yields periodically so the browser UI stays responsive and reports live progress `0..1`.
 */
export async function encodeChannelsToMp3Blob(
  channels: Float32Array[],
  sampleRate: number,
  kbps = 192,
  onProgress?: (ratio: number) => void
): Promise<Blob> {
  const numCh = channels.length >= 2 ? 2 : 1;
  const left = channels[0] ?? new Float32Array(0);
  const right = numCh === 2 ? channels[1] : undefined;
  const totalFrames = left.length;

  // Snap to nearest valid MPEG sample rate if AudioContext returned an exotic rate
  let encRate = sampleRate;
  if (!VALID_MP3_RATES.includes(encRate)) {
    encRate = VALID_MP3_RATES.reduce((best, r) =>
      Math.abs(r - sampleRate) < Math.abs(best - sampleRate) ? r : best
    );
  }

  const encoder = new Mp3Encoder(numCh, encRate, kbps);
  const blockSize = 1152;
  const mp3Parts: BlobPart[] = [];
  let blocksSinceYield = 0;

  for (let i = 0; i < totalFrames; i += blockSize) {
    const len = Math.min(blockSize, totalFrames - i);
    const lChunk = floatToInt16Chunk(left, i, len);
    const encoded =
      numCh === 2 && right
        ? encoder.encodeBuffer(lChunk, floatToInt16Chunk(right, i, len))
        : encoder.encodeBuffer(lChunk);
    if (encoded.length > 0) {
      mp3Parts.push(new Uint8Array(encoded));
    }
    blocksSinceYield++;
    if (blocksSinceYield >= 80) {
      blocksSinceYield = 0;
      onProgress?.(Math.min(0.98, (i + len) / Math.max(1, totalFrames)));
      if (typeof window !== 'undefined') {
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Parts.push(new Uint8Array(flushed));
  }
  onProgress?.(1);
  return new Blob(mp3Parts, { type: 'audio/mpeg' });
}

export function mixAudioBufferToMonoPcm(audioBuffer: AudioBuffer): Float32Array {
  const len = audioBuffer.length;
  const numCh = audioBuffer.numberOfChannels;
  if (numCh <= 1) return new Float32Array(audioBuffer.getChannelData(0));
  const out = new Float32Array(len);
  const inv = 1 / numCh;
  for (let ch = 0; ch < numCh; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      out[i] += data[i] * inv;
    }
  }
  return out;
}

export async function processAudioBeatSwap(
  sourceAudioBuffer: AudioBuffer,
  params: MediaBeatSwapParams,
  options?: {
    format?: MediaAudioOutputFormat;
    mp3Kbps?: number;
    onEncodeProgress?: (ratio: number) => void;
  }
): Promise<AudioSwapResult> {
  const format: MediaAudioOutputFormat = options?.format ?? 'mp3';
  const numCh = sourceAudioBuffer.numberOfChannels;
  const sampleRate = sourceAudioBuffer.sampleRate;
  const srcChannels: Float32Array[] = [];
  for (let ch = 0; ch < numCh; ch++) {
    srcChannels.push(sourceAudioBuffer.getChannelData(ch));
  }

  const { outChannels, segments, swappedMeasures, outputDurationSec } = renderSwappedPcmChannels(
    srcChannels,
    sampleRate,
    params
  );

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  let outBuffer: AudioBuffer;
  try {
    outBuffer = ctx.createBuffer(numCh, outChannels[0].length, sampleRate);
    for (let ch = 0; ch < numCh; ch++) {
      outBuffer.copyToChannel(new Float32Array(outChannels[ch]), ch);
    }
  } finally {
    ctx.close().catch(() => {});
  }

  const monoPcm = mixAudioBufferToMonoPcm(outBuffer);

  let audioBlob: Blob;
  let mimeType: string;
  let extension: 'mp3' | 'wav';
  if (format === 'wav') {
    audioBlob = encodeChannelsToWavBlob(outChannels, sampleRate);
    mimeType = 'audio/wav';
    extension = 'wav';
    options?.onEncodeProgress?.(1);
  } else {
    audioBlob = await encodeChannelsToMp3Blob(
      outChannels,
      sampleRate,
      options?.mp3Kbps ?? 192,
      options?.onEncodeProgress
    );
    mimeType = 'audio/mpeg';
    extension = 'mp3';
  }

  return {
    audioBlob,
    format,
    mimeType,
    extension,
    audioBuffer: outBuffer,
    monoPcm,
    durationSec: outputDurationSec,
    sampleRate,
    channels: numCh,
    swappedMeasures,
    segments,
  };
}

// =========================================================================
// Cover Image 4-Strip Vertical Beat-Swap Processor
// =========================================================================

/**
 * Vertically slice a cover image into 4 equal-width strips and reassemble them
 * left-to-right in the active beat-swap permutation order (e.g. `1 · 4 · 3 · 2`).
 */
export function renderSwappedCoverToCanvas(
  img: HTMLImageElement,
  pattern: MediaBeatSwapPattern,
  canvas: HTMLCanvasElement,
  showStripGuides = false
): void {
  const w = Math.max(4, img.naturalWidth || img.width);
  const h = Math.max(4, img.naturalHeight || img.height);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);
  const perm = getMediaPatternPerm(pattern);
  const edges = [
    0,
    Math.round(w * 0.25),
    Math.round(w * 0.5),
    Math.round(w * 0.75),
    w,
  ];

  for (let dstIdx = 0; dstIdx < 4; dstIdx++) {
    const srcIdx = perm[dstIdx];
    const sx = edges[srcIdx];
    const sw = Math.max(1, edges[srcIdx + 1] - sx);
    const dx = edges[dstIdx];
    const dw = Math.max(1, edges[dstIdx + 1] - dx);
    ctx.drawImage(img, sx, 0, sw, h, dx, 0, dw, h);
  }

  if (showStripGuides) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.72)';
    ctx.lineWidth = Math.max(1, Math.round(w / 320));
    ctx.setLineDash([Math.max(4, Math.round(h / 40)), Math.max(3, Math.round(h / 55))]);
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath();
      ctx.moveTo(edges[k] + 0.5, 0);
      ctx.lineTo(edges[k] + 0.5, h);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function exportSwappedCoverBlob(
  img: HTMLImageElement,
  pattern: MediaBeatSwapPattern,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png'
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const offscreen = document.createElement('canvas');
    renderSwappedCoverToCanvas(img, pattern, offscreen, false);
    offscreen.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('封面图片导出失败'));
      },
      mimeType,
      mimeType === 'image/jpeg' ? 0.95 : undefined
    );
  });
}

// =========================================================================
// Dual-Video Ping-Pong Pre-Seeking Beat-Swap Video Renderer
// =========================================================================

function pickSupportedVideoMimeType(
  preferred: MediaVideoOutputFormat = 'mp4'
): { mimeType: string; extension: 'webm' | 'mp4' } {
  const mp4Candidates: Array<{ mimeType: string; extension: 'webm' | 'mp4' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.4d002a,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=h264,aac', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
  ];
  const webmCandidates: Array<{ mimeType: string; extension: 'webm' | 'mp4' }> = [
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  const candidates =
    preferred === 'webm'
      ? [...webmCandidates, ...mp4Candidates]
      : [...mp4Candidates, ...webmCandidates];

  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    }
  }
  return preferred === 'webm'
    ? { mimeType: 'video/webm', extension: 'webm' }
    : { mimeType: 'video/mp4', extension: 'mp4' };
}

async function probeWebCodecsAvcConfig(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const codecs = [
    'avc1.4d002a', // Main Profile Level 4.2
    'avc1.640028', // High Profile Level 4.0
    'avc1.420028', // Baseline Level 4.0
    'avc1.42001f', // Baseline Level 3.1
    'avc1.42E01E', // Constrained Baseline Level 3.0
  ];
  for (const codec of codecs) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 5_000_000,
      framerate: fps,
      avc: { format: 'avc' },
    };
    try {
      const res = await VideoEncoder.isConfigSupported(cfg);
      if (res.supported) return res.config ?? cfg;
    } catch {
      // try next profile
    }
  }
  return null;
}

async function resampleAudioBufferForRate(
  src: AudioBuffer,
  targetRate: number,
  targetChannels: number
): Promise<AudioBuffer> {
  if (src.sampleRate === targetRate && src.numberOfChannels === targetChannels) {
    return src;
  }
  const frames = Math.max(1, Math.round(src.duration * targetRate));
  const offline = new OfflineAudioContext(targetChannels, frames, targetRate);
  const node = offline.createBufferSource();
  node.buffer = src;
  node.connect(offline.destination);
  node.start(0);
  return offline.startRendering();
}

async function probeWebCodecsAudioConfig(src: AudioBuffer): Promise<{
  encoderConfig: AudioEncoderConfig;
  muxerCodec: 'aac' | 'opus';
  buffer: AudioBuffer;
} | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return null;
  }
  const ch = Math.max(1, Math.min(2, src.numberOfChannels));
  const attempts: Array<{ codec: string; muxerCodec: 'aac' | 'opus'; sampleRate: number }> = [
    { codec: 'mp4a.40.2', muxerCodec: 'aac', sampleRate: src.sampleRate },
    { codec: 'mp4a.40.2', muxerCodec: 'aac', sampleRate: 48000 },
    { codec: 'mp4a.40.2', muxerCodec: 'aac', sampleRate: 44100 },
    { codec: 'opus', muxerCodec: 'opus', sampleRate: 48000 },
  ];
  const seen = new Set<string>();
  for (const a of attempts) {
    const key = `${a.codec}@${a.sampleRate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cfg: AudioEncoderConfig = {
      codec: a.codec,
      numberOfChannels: ch,
      sampleRate: a.sampleRate,
      bitrate: 192_000,
    };
    try {
      const res = await AudioEncoder.isConfigSupported(cfg);
      if (res.supported) {
        const buffer = await resampleAudioBufferForRate(src, a.sampleRate, ch);
        return { encoderConfig: res.config ?? cfg, muxerCodec: a.muxerCodec, buffer };
      }
    } catch {
      // try next audio codec
    }
  }
  return null;
}

async function encodeAudioBufferToMp4Muxer(
  audioBuf: AudioBuffer,
  encoderConfig: AudioEncoderConfig,
  muxer: Muxer<ArrayBufferTarget>
): Promise<void> {
  let encError: Error | null = null;
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
    },
    error: (err) => {
      encError = err instanceof Error ? err : new Error(String(err));
    },
  });
  audioEncoder.configure(encoderConfig);

  const numCh = encoderConfig.numberOfChannels;
  const sampleRate = audioBuf.sampleRate;
  const totalFrames = audioBuf.length;
  const chunkFrames = 4096;

  try {
    for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
      if (encError) throw encError;
      const frameCount = Math.min(chunkFrames, totalFrames - offset);
      const planar = new Float32Array(frameCount * numCh);
      for (let ch = 0; ch < numCh; ch++) {
        const chData = audioBuf.getChannelData(Math.min(ch, audioBuf.numberOfChannels - 1));
        planar.set(chData.subarray(offset, offset + frameCount), ch * frameCount);
      }
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frameCount,
        numberOfChannels: numCh,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      });
      try {
        audioEncoder.encode(audioData);
      } finally {
        audioData.close();
      }
      if (audioEncoder.encodeQueueSize > 24) {
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }
    await audioEncoder.flush();
    if (encError) throw encError;
  } finally {
    try {
      audioEncoder.close();
    } catch {
      // ignore
    }
  }
}

function loadVideoMetadata(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    const onLoaded = () => {
      v.removeEventListener('loadeddata', onLoaded);
      v.removeEventListener('error', onErr);
      resolve(v);
    };
    const onErr = () => {
      v.removeEventListener('loadeddata', onLoaded);
      v.removeEventListener('error', onErr);
      reject(new Error('无法加载视频文件，请确认格式为浏览器支持的 MP4 / WebM'));
    };
    v.addEventListener('loadeddata', onLoaded);
    v.addEventListener('error', onErr);
    v.src = url;
    v.load();
  });
}

function seekVideoTo(v: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(Math.max(0, (v.duration || 0) - 0.01), targetSec));
    if (Math.abs(v.currentTime - clamped) < 0.015 && v.readyState >= 2) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      v.removeEventListener('seeked', finish);
      resolve();
    };
    v.addEventListener('seeked', finish);
    try {
      v.currentTime = clamped;
    } catch {
      finish();
    }
    // Fallback timeout so recording never hangs on corrupted keyframes
    window.setTimeout(finish, 450);
  });
}

/**
 * Render a beat-swapped video synced to the beat-swapped audio track using
 * dual-`<video>` ping-pong pre-seeking (eliminates seek freezes at beat cuts!).
 */
export async function processVideoBeatSwap(
  videoFile: File,
  swappedAudioBuffer: AudioBuffer | null,
  params: MediaBeatSwapParams,
  options?: {
    format?: MediaVideoOutputFormat;
    previewCanvas?: HTMLCanvasElement | null;
    signal?: AbortSignal;
    onProgress?: (p: VideoSwapProgress) => void;
    fps?: number;
  }
): Promise<VideoSwapResult> {
  const preferredFormat: MediaVideoOutputFormat = options?.format ?? 'mp4';
  const videoUrl = URL.createObjectURL(videoFile);
  let videoA: HTMLVideoElement | null = null;
  let videoB: HTMLVideoElement | null = null;
  let audioCtx: AudioContext | null = null;
  let videoEncoder: VideoEncoder | null = null;
  let rafId = 0;

  try {
    [videoA, videoB] = await Promise.all([
      loadVideoMetadata(videoUrl),
      loadVideoMetadata(videoUrl),
    ]);

    const rawW = Math.max(2, videoA.videoWidth || 1280);
    const rawH = Math.max(2, videoA.videoHeight || 720);
    // Cap longest side at 1280px (even dimensions) for smooth real-time H.264 / WebM encoding
    const scale = Math.min(1, 1280 / Math.max(rawW, rawH));
    const width = Math.max(2, Math.round((rawW * scale) / 2) * 2);
    const height = Math.max(2, Math.round((rawH * scale) / 2) * 2);

    const videoDuration = Number.isFinite(videoA.duration) ? videoA.duration : 0;
    const targetDuration = swappedAudioBuffer
      ? Math.min(
          videoDuration > 0 ? videoDuration : swappedAudioBuffer.duration,
          params.clipEndSec && params.clipEndSec > (params.clipStartSec ?? 0)
            ? params.clipEndSec
            : Math.max(videoDuration, swappedAudioBuffer.duration)
        )
      : videoDuration;

    const schedule = buildMediaBeatSchedule(
      videoDuration > 0 ? videoDuration : targetDuration,
      params
    );
    const segments = schedule.segments;
    const totalSec = swappedAudioBuffer
      ? Math.min(schedule.outputDurationSec, swappedAudioBuffer.duration)
      : schedule.outputDurationSec;

    if (segments.length === 0 || totalSec <= 0.05) {
      throw new Error('有效视频时长不足，请检查偏移或截取范围');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) throw new Error('无法初始化 Canvas 2D 渲染上下文');

    const previewCanvas = options?.previewCanvas ?? null;
    const previewCtx = previewCanvas ? previewCanvas.getContext('2d') : null;
    if (previewCanvas) {
      previewCanvas.width = width;
      previewCanvas.height = height;
    }

    // Pre-seek Video A to segment 0 and Video B to segment 1 before recording starts!
    await seekVideoTo(videoA, segments[0].srcStart);
    if (segments.length > 1) {
      await seekVideoTo(videoB, segments[1].srcStart);
    }

    const fps = options?.fps ?? 30;
    const frameIntervalSec = 1 / fps;
    const frameDurUs = Math.round(1_000_000 / fps);

    // Tier 1 for MP4: WebCodecs (H.264 + AAC/Opus) + mp4-muxer (standard fast-start MP4)
    let webCodecsAvcCfg: VideoEncoderConfig | null = null;
    let webCodecsAudioPlan: Awaited<ReturnType<typeof probeWebCodecsAudioConfig>> = null;
    if (preferredFormat === 'mp4') {
      webCodecsAvcCfg = await probeWebCodecsAvcConfig(width, height, fps);
      if (webCodecsAvcCfg && swappedAudioBuffer) {
        webCodecsAudioPlan = await probeWebCodecsAudioConfig(swappedAudioBuffer);
      }
    }
    const useWebCodecsMp4 =
      preferredFormat === 'mp4' &&
      webCodecsAvcCfg !== null &&
      (!swappedAudioBuffer || webCodecsAudioPlan !== null);

    let mp4Target: ArrayBufferTarget | null = null;
    let mp4Muxer: Muxer<ArrayBufferTarget> | null = null;
    let webCodecsErr: Error | null = null;

    let recorder: MediaRecorder | null = null;
    let recorderMime: { mimeType: string; extension: 'webm' | 'mp4' } | null = null;
    let stoppedPromise: Promise<Blob> | null = null;
    let audioSrcNode: AudioBufferSourceNode | null = null;

    if (useWebCodecsMp4 && webCodecsAvcCfg) {
      mp4Target = new ArrayBufferTarget();
      mp4Muxer = new Muxer({
        target: mp4Target,
        video: { codec: 'avc', width, height, frameRate: fps },
        audio: webCodecsAudioPlan
          ? {
              codec: webCodecsAudioPlan.muxerCodec,
              numberOfChannels: webCodecsAudioPlan.encoderConfig.numberOfChannels,
              sampleRate: webCodecsAudioPlan.buffer.sampleRate,
            }
          : undefined,
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });
      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          mp4Muxer?.addVideoChunk(chunk, meta);
        },
        error: (err) => {
          webCodecsErr = err instanceof Error ? err : new Error(String(err));
        },
      });
      videoEncoder.configure(webCodecsAvcCfg);
    } else {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('当前浏览器不支持 WebCodecs 或 MediaRecorder 视频导出');
      }
      const canvasStream = canvas.captureStream(fps);
      const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

      if (swappedAudioBuffer) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        const dest = audioCtx.createMediaStreamDestination();
        audioSrcNode = audioCtx.createBufferSource();
        audioSrcNode.buffer = swappedAudioBuffer;
        audioSrcNode.connect(dest);
        for (const tr of dest.stream.getAudioTracks()) {
          combinedTracks.push(tr);
        }
      }

      recorderMime = pickSupportedVideoMimeType(preferredFormat);
      const combinedStream = new MediaStream(combinedTracks);
      recorder = new MediaRecorder(combinedStream, {
        mimeType: recorderMime.mimeType,
        videoBitsPerSecond: 4_500_000,
      });

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const mimeStr = recorderMime.mimeType;
      stoppedPromise = new Promise<Blob>((resolve, reject) => {
        recorder!.onstop = () => {
          resolve(new Blob(chunks, { type: mimeStr }));
        };
        recorder!.onerror = () => reject(new Error('视频录制过程中出现错误'));
      });
    }

    let segIdx = 0;
    let activeVideo: HTMLVideoElement = videoA;
    let standbyVideo: HTMLVideoElement = videoB;
    let standbyPreparedForIdx = segments.length > 1 ? 1 : -1;
    let aborted = false;
    let encodedFrameCount = 0;
    let lastEncodedSec = -1;
    let lastTsUs = -1;
    let lastKeySec = -10;

    const handleAbort = () => {
      aborted = true;
    };
    options?.signal?.addEventListener('abort', handleAbort, { once: true });

    // Start master clock + active video (+ MediaRecorder/audio when in MediaRecorder path)
    if (recorder) recorder.start(250);
    const startWall = performance.now();
    const startAudioTime = audioCtx ? audioCtx.currentTime : 0;
    if (audioSrcNode && audioCtx) {
      audioSrcNode.start(startAudioTime);
    }
    activeVideo.play().catch(() => {});

    const totalMeasures = Math.max(1, schedule.swappedMeasures);

    await new Promise<void>((resolve) => {
      const tick = () => {
        if (aborted || webCodecsErr) {
          resolve();
          return;
        }
        const elapsed =
          audioCtx && audioSrcNode
            ? Math.max(0, audioCtx.currentTime - startAudioTime)
            : (performance.now() - startWall) / 1000;

        if (elapsed >= totalSec - 0.01) {
          options?.onProgress?.({
            currentSec: totalSec,
            totalSec,
            ratio: 1,
            currentMeasure: totalMeasures,
            totalMeasures,
          });
          resolve();
          return;
        }

        // Advance segment when crossing beat boundary
        let nextIdx = segIdx;
        while (nextIdx + 1 < segments.length && elapsed >= segments[nextIdx + 1].dstStart - 0.004) {
          nextIdx++;
        }

        const justSwitchedSeg = nextIdx !== segIdx;
        if (justSwitchedSeg) {
          segIdx = nextIdx;
          const curSeg = segments[segIdx];
          const expectedSrcT = curSeg.srcStart + Math.max(0, elapsed - curSeg.dstStart);

          if (standbyPreparedForIdx === segIdx) {
            const oldActive = activeVideo;
            activeVideo = standbyVideo;
            standbyVideo = oldActive;
            if (Math.abs(activeVideo.currentTime - expectedSrcT) > 0.08) {
              try {
                activeVideo.currentTime = expectedSrcT;
              } catch {
                // ignore
              }
            }
            activeVideo.play().catch(() => {});
            standbyVideo.pause();
          } else {
            try {
              activeVideo.currentTime = expectedSrcT;
            } catch {
              // ignore
            }
            if (activeVideo.paused) activeVideo.play().catch(() => {});
          }

          // Immediately pre-seek standby video to the NEXT segment in the background
          if (segIdx + 1 < segments.length) {
            standbyPreparedForIdx = segIdx + 1;
            const upcoming = segments[segIdx + 1];
            standbyVideo.pause();
            try {
              standbyVideo.currentTime = Math.max(
                0,
                Math.min(Math.max(0, (standbyVideo.duration || 0) - 0.01), upcoming.srcStart)
              );
            } catch {
              // ignore
            }
          } else {
            standbyPreparedForIdx = -1;
          }
        } else {
          // Gentle drift guard within the same segment
          const curSeg = segments[segIdx];
          const expectedSrcT = curSeg.srcStart + Math.max(0, elapsed - curSeg.dstStart);
          if (Math.abs(activeVideo.currentTime - expectedSrcT) > 0.14) {
            try {
              activeVideo.currentTime = expectedSrcT;
            } catch {
              // ignore
            }
          }
        }

        if (activeVideo.readyState >= 2) {
          ctx2d.drawImage(activeVideo, 0, 0, width, height);
          if (previewCtx && previewCanvas) {
            previewCtx.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height);
          }

          if (
            videoEncoder &&
            videoEncoder.state === 'configured' &&
            videoEncoder.encodeQueueSize <= 8 &&
            (encodedFrameCount === 0 ||
              justSwitchedSeg ||
              elapsed - lastEncodedSec >= frameIntervalSec * 0.9)
          ) {
            const tsUs =
              encodedFrameCount === 0
                ? 0
                : Math.max(lastTsUs + 1000, Math.round(elapsed * 1_000_000));
            const isKey =
              encodedFrameCount === 0 || justSwitchedSeg || elapsed - lastKeySec >= 2.0;
            const vf = new VideoFrame(canvas, { timestamp: tsUs, duration: frameDurUs });
            try {
              videoEncoder.encode(vf, { keyFrame: isKey });
              encodedFrameCount++;
              lastEncodedSec = elapsed;
              lastTsUs = tsUs;
              if (isKey) lastKeySec = elapsed;
            } finally {
              vf.close();
            }
          }
        }

        const curM = segments[segIdx]?.measureIndex ?? -1;
        options?.onProgress?.({
          currentSec: elapsed,
          totalSec,
          ratio: Math.max(0, Math.min(1, elapsed / totalSec)),
          currentMeasure: curM >= 0 ? curM + 1 : 0,
          totalMeasures,
        });

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    });

    cancelAnimationFrame(rafId);
    videoA.pause();
    videoB.pause();
    if (audioSrcNode) {
      try {
        audioSrcNode.stop();
      } catch {
        // ignore
      }
    }

    if (aborted) {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      throw new Error('已取消视频生成');
    }

    if (useWebCodecsMp4 && videoEncoder && mp4Muxer && mp4Target) {
      if (webCodecsErr) throw webCodecsErr;
      if (encodedFrameCount === 0 && videoEncoder.state === 'configured') {
        const vf = new VideoFrame(canvas, { timestamp: 0, duration: frameDurUs });
        try {
          videoEncoder.encode(vf, { keyFrame: true });
        } finally {
          vf.close();
        }
      }
      await videoEncoder.flush();
      videoEncoder.close();
      videoEncoder = null;
      if (webCodecsErr) throw webCodecsErr;

      if (webCodecsAudioPlan) {
        await encodeAudioBufferToMp4Muxer(
          webCodecsAudioPlan.buffer,
          webCodecsAudioPlan.encoderConfig,
          mp4Muxer
        );
      }

      mp4Muxer.finalize();
      const videoBlob = new Blob([mp4Target.buffer], { type: 'video/mp4' });
      return {
        videoBlob,
        format: 'mp4',
        mimeType: 'video/mp4',
        extension: 'mp4',
        codecLabel: webCodecsAudioPlan
          ? webCodecsAudioPlan.muxerCodec === 'aac'
            ? 'H.264 + AAC'
            : 'H.264 + Opus'
          : 'H.264',
        durationSec: totalSec,
        width,
        height,
      };
    }

    if (!recorder || !stoppedPromise || !recorderMime) {
      throw new Error('视频编码器初始化异常');
    }
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const videoBlob = await stoppedPromise;

    return {
      videoBlob,
      format: recorderMime.extension,
      mimeType: recorderMime.mimeType,
      extension: recorderMime.extension,
      codecLabel: recorderMime.extension === 'mp4' ? 'MP4' : 'WebM',
      durationSec: totalSec,
      width,
      height,
    };
  } finally {
    cancelAnimationFrame(rafId);
    if (videoEncoder) {
      try {
        if (videoEncoder.state !== 'closed') videoEncoder.close();
      } catch {
        // ignore
      }
    }
    if (videoA) {
      videoA.pause();
      videoA.removeAttribute('src');
      videoA.load();
    }
    if (videoB) {
      videoB.pause();
      videoB.removeAttribute('src');
      videoB.load();
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
    URL.revokeObjectURL(videoUrl);
  }
}
