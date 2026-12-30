import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  AudioWaveform,
  Check,
  CheckCircle2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { UI_TEXT } from '../config/uiText';
import {
  DecodedAudioState,
  HoldSpectrumConfig,
  RAW_SPECTRUM_BAR_COUNT,
  RAW_SPECTRUM_MIN_HZ,
  SPECTRUM_D_LANES,
  SPECTRUM_MAIN_LANES,
  SPECTRUM_RING_LANES,
  SpectrumLaneId,
  computeAverageRawLogSpectrum,
  computeRawLogSpectrumFrame,
  createDefaultHoldSpectrumConfig,
  extractDecodedAudioState,
  freqToLogRatio,
  getEndLaneForStart,
  getLaneBandIndex,
  getRawSpectrumMaxHz,
  logRatioToFreq,
  parseSpectrumDurationExpr,
  validateSpectrumInitialEffects,
} from '../core/holdSpectrum';
import {
  computeGutterWidthPx,
  countTextLines,
  renderAlphaSourceBackdropWithLines,
} from '../utils/codeEditorHelpers';
import { playTap, playToggle } from '../utils/sound';
import { ExpandableDiagPill } from './ExpandableDiagPill';
import { NumericInput } from './NumericInput';
import { useAlphaTextareaAssist } from './useAlphaTextareaAssist';

export interface SpectrumAudioSyncEvent {
  type: 'start' | 'seek' | 'stop';
  relativeSec: number;
}

interface HoldSpectrumSectionProps {
  spectrumConfig: HoldSpectrumConfig;
  audioData: DecodedAudioState | null;
  pulseGenerate: boolean;
  onSpectrumChange: (patch: Partial<HoldSpectrumConfig>) => void;
  onAudioDataChange: (next: DecodedAudioState | null) => void;
  onAudioPlaybackSync?: (event: SpectrumAudioSyncEvent) => void;
  onGenerate: () => void;
}

const DIV_PRESETS = [32, 64, 128, 512, 1024];
const WRAP_PRESETS = [2, 4, 8, 16];
const FREQ_AXIS_TICKS = [20, 100, 500, 2000, 8000, 20000];
const FREQ_AXIS_TICKS_FULL = [20, 40, 60, 100, 200, 400, 600, 1000, 2000, 4000, 6000, 8000, 12000, 16000, 20000];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec)) return '0.00s';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${s.toFixed(2)}s`;
}

function formatHzShort(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(Math.round(hz));
}

/** Build a smooth circular SVG arc path sweeping from startIdx -> endIdx (337.5 deg) */
function buildDialArcPath(
  cx: number,
  cy: number,
  r: number,
  startIdx: number,
  reverse: boolean
): string {
  const startDeg = startIdx * 22.5 - 90;
  const sweepDeg = reverse ? -337.5 : 337.5;
  const endDeg = startDeg + sweepDeg;
  const a0 = (startDeg * Math.PI) / 180;
  const a1 = (endDeg * Math.PI) / 180;
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  const sweepFlag = reverse ? 0 : 1;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 1 ${sweepFlag} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export const HoldSpectrumSection: React.FC<HoldSpectrumSectionProps> = ({
  spectrumConfig,
  audioData,
  pulseGenerate,
  onSpectrumChange,
  onAudioDataChange,
  onAudioPlaybackSync,
  onGenerate,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);
  const [isWaveExpanded, setIsWaveExpanded] = useState(false);

  // Local draft range during waveform handle drag -> 60fps smooth, committed ONLY on pointerup
  const [draftRange, setDraftRange] = useState<{ start: number; end: number } | null>(null);
  const draftRangeRef = useRef<{ start: number; end: number } | null>(null);
  draftRangeRef.current = draftRange;

  // Local draft frequency range during raw-spectrum handle drag -> 60fps smooth, committed on pointerup
  const [draftFreq, setDraftFreq] = useState<{ start: number; end: number } | null>(null);
  const draftFreqRef = useRef<{ start: number; end: number } | null>(null);
  draftFreqRef.current = draftFreq;

  // Local draft startLane during circular dial drag -> smooth with zero FFT lag until pointerup
  const [draftStartLane, setDraftStartLane] = useState<SpectrumLaneId | null>(null);
  const draftStartLaneRef = useRef<SpectrumLaneId | null>(null);
  draftStartLaneRef.current = draftStartLane;

  const dispStartSec = draftRange ? draftRange.start : spectrumConfig.segmentStartSec;
  const dispEndSec = draftRange ? draftRange.end : spectrumConfig.segmentEndSec;
  const dispStartFreqHz = draftFreq ? draftFreq.start : spectrumConfig.startFreqHz;
  const dispEndFreqHz = draftFreq ? draftFreq.end : spectrumConfig.endFreqHz;
  const dispStartLane = draftStartLane ?? spectrumConfig.startLane;

  // Audio playback state (Web Audio API)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const playEndSecRef = useRef<number>(0);
  const playSegStartRef = useRef<number>(0);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioPlayheadSec, setAudioPlayheadSec] = useState<number>(0);
  const audioPlayheadRef = useRef<number>(0);
  audioPlayheadRef.current = audioPlayheadSec;
  const onSyncRef = useRef(onAudioPlaybackSync);
  onSyncRef.current = onAudioPlaybackSync;

  // Waveform handle drag + press-and-drag playhead scrub state
  const inlineWaveRef = useRef<HTMLDivElement>(null);
  const fullWaveRef = useRef<HTMLDivElement>(null);
  const activeWaveElRef = useRef<HTMLDivElement | null>(null);
  const waveDragHandleRef = useRef<'start' | 'end' | null>(null);
  const waveScrubbingRef = useRef<boolean>(false);
  const waveScrubElRef = useRef<HTMLDivElement | null>(null);
  const wasPlayingBeforeScrubRef = useRef<boolean>(false);

  // Raw FFT spectrum canvas & frequency range handle drag state (both inline & fullscreen modal)
  const rawSpecBoxRef = useRef<HTMLDivElement>(null);
  const rawSpecCanvasRef = useRef<HTMLCanvasElement>(null);
  const fullSpecBoxRef = useRef<HTMLDivElement>(null);
  const fullSpecCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeFreqBoxRef = useRef<HTMLDivElement | null>(null);
  const freqDragHandleRef = useRef<'start' | 'end' | null>(null);
  const [fullSpecSize, setFullSpecSize] = useState<{ w: number; h: number }>({ w: 1200, h: 156 });
  const liveBarsBufRef = useRef<Float32Array>(new Float32Array(RAW_SPECTRUM_BAR_COUNT));
  const fullLiveBarsBufRef = useRef<Float32Array>(new Float32Array(192));

  // Circular dial drag state
  const dialSvgRef = useRef<SVGSVGElement>(null);
  const dialDraggingRef = useRef<boolean>(false);

  // Initial effects textarea assist (Alpha syntax check + Tab completion + coloring)
  const initFxTextareaRef = useRef<HTMLTextAreaElement>(null);
  const initFxBackdropRef = useRef<HTMLDivElement>(null);

  const initFxAssist = useAlphaTextareaAssist({
    enabled: true,
    value: spectrumConfig.initialEffects,
    onChange: (next) => onSpectrumChange({ initialEffects: next }),
  });

  const syncInitFxScroll = useCallback(() => {
    if (!initFxTextareaRef.current || !initFxBackdropRef.current) return;
    initFxBackdropRef.current.scrollTop = initFxTextareaRef.current.scrollTop;
    initFxBackdropRef.current.scrollLeft = initFxTextareaRef.current.scrollLeft;
  }, []);

  const getLiveCurrentAudioSec = useCallback((): number => {
    const ctx = audioCtxRef.current;
    if (sourceNodeRef.current && ctx) {
      return clamp(
        playStartOffsetRef.current + (ctx.currentTime - playStartCtxTimeRef.current),
        0,
        audioData?.durationSec ?? 0
      );
    }
    return audioPlayheadRef.current;
  }, [audioData]);

  const stopAudioPlayback = useCallback(
    (notifySync = true) => {
      const wasPlaying = sourceNodeRef.current !== null;
      const curSec = getLiveCurrentAudioSec();
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.onended = null;
          sourceNodeRef.current.stop();
          sourceNodeRef.current.disconnect();
        } catch {
          // ignore already stopped
        }
        sourceNodeRef.current = null;
      }
      setIsPlayingAudio(false);
      if (notifySync && wasPlaying) {
        onSyncRef.current?.({
          type: 'stop',
          relativeSec: Math.max(0, curSec - playSegStartRef.current),
        });
      }
    },
    [getLiveCurrentAudioSec]
  );

  useEffect(() => {
    return () => {
      stopAudioPlayback(true);
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopAudioPlayback]);

  // Stop playback when audio file changes
  useEffect(() => {
    stopAudioPlayback(true);
    setAudioPlayheadSec(0);
    setDraftRange(null);
  }, [audioData, stopAudioPlayback]);

  // Escape closes fullscreen waveform modal; ResizeObserver measures fullscreen spectrum 1:1
  useEffect(() => {
    if (!isWaveExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsWaveExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    const el = fullSpecBoxRef.current;
    let ro: ResizeObserver | null = null;
    if (el) {
      const measure = () => {
        const rect = el.getBoundingClientRect();
        const w = Math.max(300, Math.round(rect.width));
        const h = Math.max(96, Math.round(rect.height));
        setFullSpecSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      };
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(measure);
        ro.observe(el);
      }
    }
    return () => {
      window.removeEventListener('keydown', onKey);
      if (ro) ro.disconnect();
    };
  }, [isWaveExpanded]);

  // Animate yellow playhead while playing
  useEffect(() => {
    if (!isPlayingAudio) return;
    let rafId = 0;
    const tick = () => {
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      const elapsed = ctx.currentTime - playStartCtxTimeRef.current;
      const cur = playStartOffsetRef.current + elapsed;
      if (cur >= playEndSecRef.current - 1e-4) {
        setAudioPlayheadSec(playEndSecRef.current);
        stopAudioPlayback(true);
        return;
      }
      setAudioPlayheadSec(cur);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlayingAudio, stopAudioPlayback]);

  const startAudioFromSec = useCallback(
    async (fromSecRaw: number, overrideStart?: number, overrideEnd?: number) => {
      if (!audioData || audioData.monoPcm.length === 0) return;
      const segStart = clamp(
        overrideStart ?? spectrumConfig.segmentStartSec,
        0,
        audioData.durationSec
      );
      const segEnd = clamp(
        overrideEnd ?? spectrumConfig.segmentEndSec,
        segStart,
        audioData.durationSec
      );
      if (segEnd - segStart <= 0.01) return;

      let fromSec = clamp(fromSecRaw, segStart, segEnd);
      if (fromSec >= segEnd - 0.02) {
        fromSec = segStart;
      }
      const remainingDur = segEnd - fromSec;
      if (remainingDur <= 0.01) return;

      stopAudioPlayback(false);

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }

        const buf = ctx.createBuffer(1, audioData.monoPcm.length, audioData.sampleRate);
        buf.copyToChannel(new Float32Array(audioData.monoPcm), 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.onended = () => {
          if (sourceNodeRef.current === src) {
            sourceNodeRef.current = null;
            setIsPlayingAudio(false);
            onSyncRef.current?.({
              type: 'stop',
              relativeSec: Math.max(0, segEnd - segStart),
            });
          }
        };

        playStartCtxTimeRef.current = ctx.currentTime;
        playStartOffsetRef.current = fromSec;
        playEndSecRef.current = segEnd;
        playSegStartRef.current = segStart;
        setAudioPlayheadSec(fromSec);
        sourceNodeRef.current = src;
        src.start(0, fromSec, remainingDur);
        setIsPlayingAudio(true);

        onSyncRef.current?.({
          type: 'start',
          relativeSec: Math.max(0, fromSec - segStart),
        });
      } catch (err) {
        setDecodeError(err instanceof Error ? `播放失败：${err.message}` : '音频播放失败');
      }
    },
    [audioData, spectrumConfig.segmentStartSec, spectrumConfig.segmentEndSec, stopAudioPlayback]
  );

  const handleTogglePlaySegment = useCallback(() => {
    if (!audioData || audioData.monoPcm.length === 0) return;
    if (isPlayingAudio) {
      stopAudioPlayback(true);
      return;
    }
    void startAudioFromSec(audioPlayheadRef.current);
  }, [audioData, isPlayingAudio, stopAudioPlayback, startAudioFromSec]);

  // Listen for global Spacebar play/pause shortcut dispatched from App (never triggers inside inputs)
  useEffect(() => {
    const onSpaceToggle = (e: Event) => {
      if (!audioData || audioData.monoPcm.length === 0) return;
      e.preventDefault();
      handleTogglePlaySegment();
    };
    window.addEventListener('rtg:space-toggle-play', onSpaceToggle);
    return () => window.removeEventListener('rtg:space-toggle-play', onSpaceToggle);
  }, [audioData, handleTogglePlaySegment]);

  /** Restart playback cleanly from the start of the selected segment (■ button) */
  const handleRestartSegment = useCallback(() => {
    if (!audioData || audioData.monoPcm.length === 0) return;
    playTap();
    const segStart = clamp(dispStartSec, 0, audioData.durationSec);
    const segEnd = clamp(dispEndSec, segStart, audioData.durationSec);
    void startAudioFromSec(segStart, segStart, segEnd);
  }, [audioData, dispStartSec, dispEndSec, startAudioFromSec]);

  /**
   * Commit a completed segment boundary adjustment (on handle pointerup or numeric input commit):
   * - If currently playing:
   *   - Playhead still within [newStart, newEnd] -> continue playing seamlessly with the new bounds!
   *   - Playhead now outside [newStart, newEnd]  -> pause and reset playhead to newStart!
   * - If paused: clamp/reset playhead into [newStart, newEnd].
   */
  const commitSegmentBounds = useCallback(
    (newStartRaw: number, newEndRaw: number) => {
      if (!audioData) {
        onSpectrumChange({ segmentStartSec: newStartRaw, segmentEndSec: newEndRaw });
        return;
      }
      const newStart = Number(clamp(newStartRaw, 0, audioData.durationSec).toFixed(2));
      const newEnd = Number(
        clamp(newEndRaw, Math.min(audioData.durationSec, newStart + 0.05), audioData.durationSec).toFixed(2)
      );
      onSpectrumChange({ segmentStartSec: newStart, segmentEndSec: newEnd });

      if (sourceNodeRef.current !== null) {
        const curSec = getLiveCurrentAudioSec();
        if (curSec < newStart - 1e-4 || curSec > newEnd + 1e-4) {
          stopAudioPlayback(true);
          setAudioPlayheadSec(newStart);
          onSyncRef.current?.({ type: 'seek', relativeSec: 0 });
        } else {
          void startAudioFromSec(curSec, newStart, newEnd);
        }
      } else {
        const curSec = audioPlayheadRef.current;
        if (curSec < newStart - 1e-4 || curSec > newEnd + 1e-4) {
          setAudioPlayheadSec(newStart);
          onSyncRef.current?.({ type: 'seek', relativeSec: 0 });
        }
      }
    },
    [audioData, onSpectrumChange, getLiveCurrentAudioSec, stopAudioPlayback, startAudioFromSec]
  );

  const handleDecodeFile = useCallback(
    async (file: File) => {
      setDecodeError(null);
      setIsDecoding(true);
      stopAudioPlayback(true);
      try {
        const arrayBuf = await file.arrayBuffer();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
          const state = extractDecodedAudioState(decoded, file.name);
          onAudioDataChange(state);
          const defaultEnd = Number(Math.min(state.durationSec, 8).toFixed(2));
          onSpectrumChange({
            segmentStartSec: 0,
            segmentEndSec: defaultEnd > 0 ? defaultEnd : state.durationSec,
          });
          setAudioPlayheadSec(0);
        } finally {
          ctx.close().catch(() => {});
        }
      } catch (err) {
        setDecodeError(
          err instanceof Error
            ? `无法解析音频文件：${err.message}`
            : '无法解析音频文件，请使用 MP3 / WAV / OGG / FLAC / M4A 等常见格式'
        );
      } finally {
        setIsDecoding(false);
      }
    },
    [onAudioDataChange, onSpectrumChange, stopAudioPlayback]
  );

  // Convert clientX on a waveform box into audio seconds
  const clientXToSec = useCallback(
    (clientX: number, waveEl: HTMLDivElement | null): number => {
      if (!waveEl || !audioData || audioData.durationSec <= 0) return 0;
      const rect = waveEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      return Number((ratio * audioData.durationSec).toFixed(2));
    },
    [audioData]
  );

  // Press-and-drag playhead scrubbing inside selected segment (outside segment -> no reaction!)
  const handleWaveBodyPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    waveEl: HTMLDivElement | null
  ) => {
    if (e.button !== 0 || !audioData || audioData.durationSec <= 0 || !waveEl) return;
    if (waveDragHandleRef.current) return;
    const sec = clientXToSec(e.clientX, waveEl);
    if (sec < dispStartSec || sec > dispEndSec) {
      return; // strictly ignore clicks outside selected segment
    }
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    waveScrubbingRef.current = true;
    waveScrubElRef.current = waveEl;
    wasPlayingBeforeScrubRef.current = sourceNodeRef.current !== null;
    if (sourceNodeRef.current !== null) {
      // Quietly pause audio source during scrub so dragging doesn't stutter
      stopAudioPlayback(false);
    }
    setAudioPlayheadSec(sec);
    onSyncRef.current?.({
      type: 'seek',
      relativeSec: Math.max(0, sec - dispStartSec),
    });
  };

  const handleWaveBodyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!waveScrubbingRef.current || !waveScrubElRef.current) return;
    const rawSec = clientXToSec(e.clientX, waveScrubElRef.current);
    const clampedSec = clamp(rawSec, dispStartSec, dispEndSec);
    setAudioPlayheadSec(clampedSec);
    onSyncRef.current?.({
      type: 'seek',
      relativeSec: Math.max(0, clampedSec - dispStartSec),
    });
  };

  const handleWaveBodyPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!waveScrubbingRef.current) return;
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }
    const finalSec = clamp(
      clientXToSec(e.clientX, waveScrubElRef.current),
      dispStartSec,
      dispEndSec
    );
    const shouldResume = wasPlayingBeforeScrubRef.current;
    waveScrubbingRef.current = false;
    waveScrubElRef.current = null;
    wasPlayingBeforeScrubRef.current = false;
    setAudioPlayheadSec(finalSec);
    if (shouldResume) {
      void startAudioFromSec(finalSec, dispStartSec, dispEndSec);
    } else {
      onSyncRef.current?.({
        type: 'seek',
        relativeSec: Math.max(0, finalSec - dispStartSec),
      });
    }
  };

  // Handle-only drag for segment boundaries: does NOT interrupt playback until pointerup!
  const handleWaveHandlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    which: 'start' | 'end',
    waveEl: HTMLDivElement | null
  ) => {
    if (e.button !== 0 || !audioData || audioData.durationSec <= 0 || !waveEl) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    waveDragHandleRef.current = which;
    activeWaveElRef.current = waveEl;
    const initial = { start: dispStartSec, end: dispEndSec };
    draftRangeRef.current = initial;
    setDraftRange(initial);
  };

  const handleWaveHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const which = waveDragHandleRef.current;
    const waveEl = activeWaveElRef.current;
    const cur = draftRangeRef.current;
    if (!which || !waveEl || !cur || !audioData) return;
    const sec = clientXToSec(e.clientX, waveEl);
    const minSpan = 0.05;
    let next: { start: number; end: number };
    if (which === 'start') {
      const nextStart = clamp(sec, 0, Math.max(0, cur.end - minSpan));
      next = { start: Number(nextStart.toFixed(2)), end: cur.end };
    } else {
      const nextEnd = clamp(
        sec,
        Math.min(audioData.durationSec, cur.start + minSpan),
        audioData.durationSec
      );
      next = { start: cur.start, end: Number(nextEnd.toFixed(2)) };
    }
    draftRangeRef.current = next;
    setDraftRange(next);
  };

  const handleWaveHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!waveDragHandleRef.current) return;
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }
    const committed = draftRangeRef.current;
    waveDragHandleRef.current = null;
    activeWaveElRef.current = null;
    setDraftRange(null);
    if (committed) {
      commitSegmentBounds(committed.start, committed.end);
    }
  };

  // Raw FFT spectrum frequency-range handle drag (log frequency scale; supports inline & fullscreen boxes)
  const rawMaxHz = audioData ? getRawSpectrumMaxHz(audioData.sampleRate) : 22050;

  const clientXToFreqHz = useCallback(
    (clientX: number, boxEl: HTMLDivElement | null): number => {
      if (!boxEl) return RAW_SPECTRUM_MIN_HZ;
      const rect = boxEl.getBoundingClientRect();
      if (rect.width <= 0) return RAW_SPECTRUM_MIN_HZ;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      return logRatioToFreq(ratio, RAW_SPECTRUM_MIN_HZ, rawMaxHz);
    },
    [rawMaxHz]
  );

  const handleFreqHandlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    which: 'start' | 'end',
    boxEl: HTMLDivElement | null
  ) => {
    if (e.button !== 0 || !boxEl) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    freqDragHandleRef.current = which;
    activeFreqBoxRef.current = boxEl;
    const init = { start: dispStartFreqHz, end: dispEndFreqHz };
    draftFreqRef.current = init;
    setDraftFreq(init);
  };

  const handleFreqHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const which = freqDragHandleRef.current;
    const cur = draftFreqRef.current;
    const boxEl = activeFreqBoxRef.current;
    if (!which || !cur || !boxEl) return;
    const hz = clientXToFreqHz(e.clientX, boxEl);
    const minGap = 20;
    let next: { start: number; end: number };
    if (which === 'start') {
      next = {
        start: clamp(hz, RAW_SPECTRUM_MIN_HZ, Math.max(RAW_SPECTRUM_MIN_HZ, cur.end - minGap)),
        end: cur.end,
      };
    } else {
      next = {
        start: cur.start,
        end: clamp(hz, Math.min(rawMaxHz, cur.start + minGap), rawMaxHz),
      };
    }
    draftFreqRef.current = next;
    setDraftFreq(next);
  };

  const handleFreqHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!freqDragHandleRef.current) return;
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }
    const committed = draftFreqRef.current;
    freqDragHandleRef.current = null;
    activeFreqBoxRef.current = null;
    setDraftFreq(null);
    if (committed) {
      onSpectrumChange({
        startFreqHz: Math.round(committed.start),
        endFreqHz: Math.round(committed.end),
      });
    }
  };

  // Memoized average raw spectrum silhouettes (96 bars inline, 192 high-res bars in fullscreen!)
  const avgRawSpectrum = useMemo(() => {
    if (!audioData || audioData.monoPcm.length === 0) return null;
    return computeAverageRawLogSpectrum(
      audioData.monoPcm,
      audioData.sampleRate,
      spectrumConfig.segmentStartSec,
      spectrumConfig.segmentEndSec,
      RAW_SPECTRUM_BAR_COUNT
    );
  }, [audioData, spectrumConfig.segmentStartSec, spectrumConfig.segmentEndSec]);

  const avgFullSpectrum = useMemo(() => {
    if (!isWaveExpanded || !audioData || audioData.monoPcm.length === 0) return null;
    return computeAverageRawLogSpectrum(
      audioData.monoPcm,
      audioData.sampleRate,
      spectrumConfig.segmentStartSec,
      spectrumConfig.segmentEndSec,
      192
    );
  }, [isWaveExpanded, audioData, spectrumConfig.segmentStartSec, spectrumConfig.segmentEndSec]);

  // Shared 1:1 true-pixel raw FFT canvas painter (never stretches fonts or bars in fullscreen!)
  const paintRawSpectrumCanvas = useCallback(
    (
      canvas: HTMLCanvasElement | null,
      barCount: number,
      barsBuf: Float32Array,
      avgBars: Float32Array | null,
      ticks: number[],
      fallbackW: number,
      fallbackH: number
    ) => {
      if (!canvas || !audioData || audioData.monoPcm.length === 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(120, Math.round(rect.width || fallbackW));
      const cssH = Math.max(52, Math.round(rect.height || fallbackH));
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      const padBottom = 15;
      const usableH = Math.max(20, cssH - padBottom - 4);

      // Subtle horizontal dB gridlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      for (const r of [0.25, 0.5, 0.75]) {
        const gy = Math.round(4 + usableH * r) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(cssW, gy);
        ctx.stroke();
      }

      const sampleT = audioPlayheadSec + spectrumConfig.audioOffsetSec;
      const liveBars = computeRawLogSpectrumFrame(
        audioData.monoPcm,
        audioData.sampleRate,
        sampleT,
        barCount,
        barsBuf
      );

      const startRatio = freqToLogRatio(dispStartFreqHz, RAW_SPECTRUM_MIN_HZ, rawMaxHz);
      const endRatio = freqToLogRatio(dispEndFreqHz, RAW_SPECTRUM_MIN_HZ, rawMaxHz);
      const stepW = cssW / barCount;
      const barW = Math.max(1, stepW - (barCount > 120 ? 1.2 : 0.7));

      // 1. Background average-spectrum silhouette
      if (avgBars) {
        for (let i = 0; i < barCount; i++) {
          const midR = (i + 0.5) / barCount;
          const inRange = midR >= startRatio && midR <= endRatio;
          const h = Math.max(1, avgBars[i] * usableH);
          const x = i * stepW;
          const y = cssH - padBottom - h;
          ctx.fillStyle = inRange ? 'rgba(56, 232, 255, 0.16)' : 'rgba(148, 163, 184, 0.1)';
          ctx.fillRect(x, y, barW, h);
        }
      }

      // 2. Live real-time FFT spectrum bars at current playhead
      const grad = ctx.createLinearGradient(0, 4, 0, cssH - padBottom);
      grad.addColorStop(0, '#f472b6');
      grad.addColorStop(0.45, '#a855f7');
      grad.addColorStop(1, '#38e8ff');

      for (let i = 0; i < barCount; i++) {
        const midR = (i + 0.5) / barCount;
        const inRange = midR >= startRatio && midR <= endRatio;
        const val = liveBars[i];
        if (val <= 0.005) continue;
        const h = Math.max(1.5, val * usableH);
        const x = i * stepW;
        const y = cssH - padBottom - h;
        ctx.fillStyle = inRange ? grad : 'rgba(148, 163, 184, 0.34)';
        ctx.fillRect(x, y, barW, h);
      }

      // 3. Bottom log-frequency scale ticks (strictly 1:1 unscaled 9.5px crisp text)
      ctx.fillStyle = 'rgba(148, 163, 184, 0.68)';
      ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'bottom';
      let lastLabelRight = -999;
      for (const tickHz of ticks) {
        if (tickHz > rawMaxHz) continue;
        const r = freqToLogRatio(tickHz, RAW_SPECTRUM_MIN_HZ, rawMaxHz);
        const tx = r * cssW;
        if (tx - lastLabelRight < 26) continue;
        ctx.textAlign = r < 0.05 ? 'left' : r > 0.95 ? 'right' : 'center';
        ctx.fillText(formatHzShort(tickHz), tx, cssH - 1);
        lastLabelRight = tx + 10;
      }

      ctx.restore();
    },
    [
      audioData,
      audioPlayheadSec,
      spectrumConfig.audioOffsetSec,
      dispStartFreqHz,
      dispEndFreqHz,
      rawMaxHz,
    ]
  );

  // Paint inline & fullscreen raw FFT canvases
  useEffect(() => {
    paintRawSpectrumCanvas(
      rawSpecCanvasRef.current,
      RAW_SPECTRUM_BAR_COUNT,
      liveBarsBufRef.current,
      avgRawSpectrum,
      FREQ_AXIS_TICKS,
      300,
      76
    );
    if (isWaveExpanded) {
      paintRawSpectrumCanvas(
        fullSpecCanvasRef.current,
        192,
        fullLiveBarsBufRef.current,
        avgFullSpectrum,
        FREQ_AXIS_TICKS_FULL,
        fullSpecSize.w,
        fullSpecSize.h
      );
    }
  }, [paintRawSpectrumCanvas, avgRawSpectrum, isWaveExpanded, avgFullSpectrum, fullSpecSize]);

  // Circular dial pointer interaction: smooth local draft during drag, commit on pointerup!
  const pickLaneFromDialClient = useCallback((clientX: number, clientY: number): SpectrumLaneId | null => {
    const svg = dialSvgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    if (Math.hypot(dx, dy) < 8) return null;
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;
    const idx = Math.round(deg / 22.5) % 16;
    return SPECTRUM_RING_LANES[idx] ?? null;
  }, []);

  // Derived info & validation
  const segDurSec = audioData
    ? Math.max(
        0,
        Math.min(audioData.durationSec, dispEndSec) - Math.max(0, dispStartSec)
      )
    : 0;
  const dt = 240 / (Math.max(1, spectrumConfig.bpm) * Math.max(1, spectrumConfig.div));
  const rawSlots = segDurSec > 0 ? segDurSec / dt : 0;
  const estSlots = segDurSec > 0 ? Math.max(1, Math.min(2000, Math.ceil(rawSlots - 1e-6))) : 0;
  const inexactDur = segDurSec > 0 && Math.abs(rawSlots - Math.round(rawSlots)) > 1e-3;

  const fadeInRes = useMemo(
    () => parseSpectrumDurationExpr(spectrumConfig.fadeInExpr, spectrumConfig.bpm),
    [spectrumConfig.fadeInExpr, spectrumConfig.bpm]
  );
  const fadeOutRes = useMemo(
    () => parseSpectrumDurationExpr(spectrumConfig.fadeOutExpr, spectrumConfig.bpm),
    [spectrumConfig.fadeOutExpr, spectrumConfig.bpm]
  );
  const fadeInOver = Boolean(audioData && fadeInRes.ok && fadeInRes.seconds > segDurSec + 1e-4);
  const fadeOutOver = Boolean(audioData && fadeOutRes.ok && fadeOutRes.seconds > segDurSec + 1e-4);

  const initFxReport = useMemo(
    () => validateSpectrumInitialEffects(spectrumConfig.initialEffects),
    [spectrumConfig.initialEffects]
  );
  const initFxErrors = useMemo(
    () => initFxReport?.issues.filter((i) => i.severity === 'error') ?? [],
    [initFxReport]
  );
  const initFxWarnings = useMemo(
    () => initFxReport?.issues.filter((i) => i.severity === 'warning') ?? [],
    [initFxReport]
  );
  const initFxLineCount = useMemo(
    () => countTextLines(spectrumConfig.initialEffects),
    [spectrumConfig.initialEffects]
  );
  const initFxGutterPx = useMemo(
    () => computeGutterWidthPx(initFxLineCount),
    [initFxLineCount]
  );
  const initFxBackdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(spectrumConfig.initialEffects),
    [spectrumConfig.initialEffects]
  );

  useLayoutEffect(() => {
    syncInitFxScroll();
  }, [spectrumConfig.initialEffects, initFxGutterPx, syncInitFxScroll]);

  const endLane = getEndLaneForStart(dispStartLane, spectrumConfig.reverseDirection);

  const toggleLane = (lane: SpectrumLaneId) => {
    playTap();
    const cur = spectrumConfig.enabledLanes;
    const next = cur.includes(lane)
      ? cur.filter((l) => l !== lane)
      : SPECTRUM_RING_LANES.filter((l) => cur.includes(l) || l === lane);
    onSpectrumChange({ enabledLanes: next });
  };

  /** Reusable exact-aligned SVG waveform box with press-drag playhead & handle-only boundary resize */
  const renderWaveformTrack = (
    refObj: React.RefObject<HTMLDivElement | null>,
    fullscreen: boolean
  ) => {
    if (!audioData || audioData.durationSec <= 0) return null;
    const dur = audioData.durationSec;
    const leftPct = (clamp(dispStartSec, 0, dur) / dur) * 100;
    const rightPct = (clamp(dispEndSec, 0, dur) / dur) * 100;
    const headPct = (clamp(audioPlayheadSec, 0, dur) / dur) * 100;
    const peaks = audioData.waveformPeaks;
    const count = Math.max(1, peaks.length);
    const barSlotW = 1000 / count;
    const barW = Math.max(1.2, barSlotW * 0.72);
    const gradId = fullscreen ? 'specWaveGradFull' : 'specWaveGradInline';

    return (
      <div
        ref={refObj}
        className={`spectrum-wave-box ${fullscreen ? 'fullscreen-wave-box' : ''}`}
        onPointerDown={(e) => handleWaveBodyPointerDown(e, refObj.current)}
        onPointerMove={handleWaveBodyPointerMove}
        onPointerUp={handleWaveBodyPointerUp}
        onPointerCancel={handleWaveBodyPointerUp}
        title="拖动左右两侧端点调整片段范围；在选区内按住拖动可追踪移动黄色播放线"
      >
        <svg
          className="spectrum-wave-svg"
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38e8ff" />
              <stop offset="100%" stopColor="#e879f9" />
            </linearGradient>
          </defs>
          {peaks.map((pk, idx) => {
            const barMidSec = ((idx + 0.5) / count) * dur;
            const inSel = barMidSec >= dispStartSec && barMidSec <= dispEndSec;
            const h = Math.max(8, pk * 88);
            const y = (100 - h) / 2;
            const x = idx * barSlotW + (barSlotW - barW) / 2;
            return (
              <rect
                key={idx}
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={0.8}
                fill={inSel ? `url(#${gradId})` : 'rgba(148, 163, 184, 0.28)'}
              />
            );
          })}
        </svg>

        <div
          className="spectrum-wave-selection"
          style={{
            left: `${leftPct}%`,
            width: `${Math.max(0.2, rightPct - leftPct)}%`,
          }}
        />
        <div
          className="spectrum-wave-handle left"
          style={{ left: `${leftPct}%` }}
          onPointerDown={(e) => handleWaveHandlePointerDown(e, 'start', refObj.current)}
          onPointerMove={handleWaveHandlePointerMove}
          onPointerUp={handleWaveHandlePointerUp}
          onPointerCancel={handleWaveHandlePointerUp}
          title="拖动调整片段起点"
        />
        <div
          className="spectrum-wave-handle right"
          style={{ left: `${rightPct}%` }}
          onPointerDown={(e) => handleWaveHandlePointerDown(e, 'end', refObj.current)}
          onPointerMove={handleWaveHandlePointerMove}
          onPointerUp={handleWaveHandlePointerUp}
          onPointerCancel={handleWaveHandlePointerUp}
          title="拖动调整片段终点"
        />
        <div
          className="spectrum-wave-playhead"
          style={{ left: `${headPct}%` }}
          aria-hidden="true"
        />
      </div>
    );
  };

  const freqLeftPct = freqToLogRatio(dispStartFreqHz, RAW_SPECTRUM_MIN_HZ, rawMaxHz) * 100;
  const freqRightPct = freqToLogRatio(dispEndFreqHz, RAW_SPECTRUM_MIN_HZ, rawMaxHz) * 100;
  const dialStartIdx = SPECTRUM_RING_LANES.indexOf(dispStartLane);
  const dialArcPath = buildDialArcPath(90, 90, 56, dialStartIdx, spectrumConfig.reverseDirection);

  return (
    <div className="spectrum-config-root">
      {/* 0. Note Mode Selector: Hold Mode vs Tap Mode (matches 音符位置调控 style) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">音符模式</span>
          <div className="mini-segment" role="tablist" aria-label="频谱模拟音符模式">
            <button
              type="button"
              role="tab"
              aria-selected={spectrumConfig.noteMode !== 'tap'}
              className={`mini-seg-btn seg-cyan ${spectrumConfig.noteMode !== 'tap' ? 'active' : ''}`}
              onClick={() => {
                if (spectrumConfig.noteMode !== 'hold') playToggle(false);
                onSpectrumChange({ noteMode: 'hold' });
              }}
            >
              Hold 模式
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={spectrumConfig.noteMode === 'tap'}
              className={`mini-seg-btn seg-cyan ${spectrumConfig.noteMode === 'tap' ? 'active' : ''}`}
              onClick={() => {
                if (spectrumConfig.noteMode !== 'tap') playToggle(true);
                onSpectrumChange({ noteMode: 'tap' });
              }}
            >
              Tap 模式
            </button>
          </div>
        </div>
      </div>

      {/* 1. Audio File Module (Waveform + Raw Live Spectrum + Frequency Range Picker) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">音频文件</span>
          <div className="spectrum-header-actions">
            {audioData && (
              <button
                type="button"
                className="ghost-btn compact-btn"
                title="移除当前音频"
                onClick={() => {
                  playTap();
                  stopAudioPlayback(true);
                  onAudioDataChange(null);
                  setDecodeError(null);
                }}
              >
                <X size={11} />
                <span>清除</span>
              </button>
            )}
            <button
              type="button"
              className="ghost-btn compact-btn"
              title="重置频谱参数"
              onClick={() => {
                playTap();
                const def = createDefaultHoldSpectrumConfig();
                if (audioData) {
                  def.segmentStartSec = 0;
                  def.segmentEndSec = Number(Math.min(audioData.durationSec, 8).toFixed(2));
                }
                onSpectrumChange(def);
              }}
            >
              <RotateCcw size={11} />
              <span>重置</span>
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".mp3,.wav,.ogg,.flac,.m4a,.aac,.webm,audio/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleDecodeFile(f);
            e.target.value = '';
          }}
        />

        {!audioData ? (
          <>
            <div
              className={`spectrum-dropzone ${isDragOver ? 'drag-over' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleDecodeFile(f);
              }}
            >
              <Upload size={18} className="spectrum-drop-icon" />
              <div className="spectrum-drop-title">
                {isDecoding ? '正在解码音频…' : '拖入音频文件，或点击选择'}
              </div>
              <div className="spectrum-drop-sub">支持 MP3 / WAV / OGG / FLAC / M4A 等常见格式</div>
            </div>

            <div className="spectrum-grid-2" style={{ marginTop: 6 }}>
              <div className="field-group">
                <label className="field-label" htmlFor="input-spec-fstart">
                  起始频率 (Hz)
                </label>
                <NumericInput
                  id="input-spec-fstart"
                  className="dark-input"
                  value={dispStartFreqHz}
                  mode="integer"
                  allowNegative={false}
                  min={10}
                  max={20000}
                  fallback={60}
                  onCommit={(startFreqHz) => onSpectrumChange({ startFreqHz })}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="input-spec-fend">
                  结束频率 (Hz)
                </label>
                <NumericInput
                  id="input-spec-fend"
                  className="dark-input"
                  value={dispEndFreqHz}
                  mode="integer"
                  allowNegative={false}
                  min={20}
                  max={22050}
                  fallback={8000}
                  onCommit={(endFreqHz) => onSpectrumChange({ endFreqHz })}
                />
              </div>
            </div>
          </>
        ) : (
          <div
            className={`spectrum-audio-card ${isDragOver ? 'drag-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleDecodeFile(f);
            }}
          >
            <div className="spectrum-audio-meta">
              <div className="spectrum-audio-name" title={audioData.fileName}>
                <AudioWaveform size={13} />
                <span>{audioData.fileName}</span>
              </div>
              <div className="spectrum-header-actions">
                <button
                  type="button"
                  className="ghost-btn compact-btn"
                  title="全屏展开波形条以便精细选取片段"
                  onClick={() => {
                    playTap();
                    setIsWaveExpanded(true);
                  }}
                >
                  <Maximize2 size={11} />
                  <span>展开</span>
                </button>
                <button
                  type="button"
                  className="ghost-btn compact-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  更换
                </button>
              </div>
            </div>

            {renderWaveformTrack(inlineWaveRef, false)}

            <div className="spectrum-wave-controls">
              <button
                type="button"
                className={`note-ctrl-play ${isPlayingAudio ? 'playing' : ''}`}
                onClick={handleTogglePlaySegment}
                title={isPlayingAudio ? '暂停试听' : '从黄色进度线位置开始试听（同步 8 轨预览 1× 播放）'}
                aria-label={isPlayingAudio ? '暂停试听' : '播放试听'}
              >
                {isPlayingAudio ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <button
                type="button"
                className="note-ctrl-icon-btn spectrum-restart-btn"
                onClick={handleRestartSegment}
                title="从选取片段头部重新播放"
                aria-label="重播选取片段"
              >
                <Square size={10} fill="currentColor" />
              </button>
              <span className="spectrum-seg-readout">
                {formatSec(dispStartSec)} ~ {formatSec(dispEndSec)}
                <em>（长 {segDurSec.toFixed(2)}s / 总 {formatSec(audioData.durationSec)}）</em>
              </span>
            </div>

            <div className="spectrum-seg-inputs">
              <div className="field-group">
                <label className="field-label" htmlFor="input-spec-start">
                  片段起点 (s)
                </label>
                <NumericInput
                  id="input-spec-start"
                  className="dark-input"
                  value={dispStartSec}
                  mode="decimal"
                  allowNegative={false}
                  min={0}
                  max={Math.max(0, Number((dispEndSec - 0.05).toFixed(2)))}
                  fallback={0}
                  onCommit={(v) => commitSegmentBounds(v, dispEndSec)}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="input-spec-end">
                  片段终点 (s)
                </label>
                <NumericInput
                  id="input-spec-end"
                  className="dark-input"
                  value={dispEndSec}
                  mode="decimal"
                  allowNegative={false}
                  min={Math.min(audioData.durationSec, Number((dispStartSec + 0.05).toFixed(2)))}
                  max={Number(audioData.durationSec.toFixed(2))}
                  fallback={Number(audioData.durationSec.toFixed(2))}
                  onCommit={(v) => commitSegmentBounds(dispStartSec, v)}
                />
              </div>
              <div className="field-group">
                <label
                  className="field-label"
                  htmlFor="input-spec-offset"
                  title="偏移采样音频位置，不改变片段长度；超出音频范围视为无声"
                >
                  音频偏移 (s)
                </label>
                <NumericInput
                  id="input-spec-offset"
                  className="dark-input"
                  value={spectrumConfig.audioOffsetSec}
                  mode="decimal"
                  allowNegative
                  min={-600}
                  max={600}
                  fallback={0}
                  onCommit={(v) => onSpectrumChange({ audioOffsetSec: v })}
                />
              </div>
            </div>

            {/* Live High-Resolution Raw Audio Spectrum & Interactive Frequency Range Selector */}
            <div className="spectrum-raw-section">
              <div className="spectrum-raw-header">
                <span className="field-label">原始频谱</span>
                <span className="spectrum-raw-freq-readout">
                  {dispStartFreqHz} Hz ~ {dispEndFreqHz} Hz
                </span>
              </div>

              <div
                ref={rawSpecBoxRef}
                className="spectrum-raw-freq-box"
                title="拖动左右两端滑柄调节起止频率（对数频率刻度，随播放实时变化）"
              >
                <canvas
                  ref={rawSpecCanvasRef}
                  className="spectrum-raw-freq-canvas"
                  aria-label="实时原始音频频谱图"
                />
                <div
                  className="spectrum-wave-selection"
                  style={{
                    left: `${freqLeftPct}%`,
                    width: `${Math.max(0.4, freqRightPct - freqLeftPct)}%`,
                  }}
                />
                <div
                  className="spectrum-wave-handle left"
                  style={{ left: `${freqLeftPct}%` }}
                  onPointerDown={(e) => handleFreqHandlePointerDown(e, 'start', rawSpecBoxRef.current)}
                  onPointerMove={handleFreqHandlePointerMove}
                  onPointerUp={handleFreqHandlePointerUp}
                  onPointerCancel={handleFreqHandlePointerUp}
                  title="拖动调节起始频率"
                />
                <div
                  className="spectrum-wave-handle right"
                  style={{ left: `${freqRightPct}%` }}
                  onPointerDown={(e) => handleFreqHandlePointerDown(e, 'end', rawSpecBoxRef.current)}
                  onPointerMove={handleFreqHandlePointerMove}
                  onPointerUp={handleFreqHandlePointerUp}
                  onPointerCancel={handleFreqHandlePointerUp}
                  title="拖动调节结束频率"
                />
              </div>

              <div className="spectrum-grid-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="input-spec-fstart">
                    起始频率 (Hz)
                  </label>
                  <NumericInput
                    id="input-spec-fstart"
                    className="dark-input"
                    value={dispStartFreqHz}
                    mode="integer"
                    allowNegative={false}
                    min={10}
                    max={Math.max(10, dispEndFreqHz - 10)}
                    fallback={60}
                    onCommit={(startFreqHz) => onSpectrumChange({ startFreqHz })}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="input-spec-fend">
                    结束频率 (Hz)
                  </label>
                  <NumericInput
                    id="input-spec-fend"
                    className="dark-input"
                    value={dispEndFreqHz}
                    mode="integer"
                    allowNegative={false}
                    min={Math.min(rawMaxHz, dispStartFreqHz + 10)}
                    max={rawMaxHz}
                    fallback={8000}
                    onCommit={(endFreqHz) => onSpectrumChange({ endFreqHz })}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {decodeError && <div className="error-hint">{decodeError}</div>}
      </div>

      {/* 2. BPM, 分音 & Precision */}
      <div className="spectrum-grid-3">
        <div className="field-group">
          <label className="field-label" htmlFor="input-spec-bpm">
            BPM
          </label>
          <NumericInput
            id="input-spec-bpm"
            className="dark-input"
            value={spectrumConfig.bpm}
            mode="decimal"
            allowNegative={false}
            min={1}
            max={9999}
            fallback={120}
            onCommit={(bpm) => onSpectrumChange({ bpm })}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="input-spec-div">
            分音
          </label>
          <NumericInput
            id="input-spec-div"
            className="dark-input"
            value={spectrumConfig.div}
            mode="integer"
            allowNegative={false}
            min={1}
            max={1024}
            fallback={16}
            onCommit={(div) => onSpectrumChange({ div })}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="input-spec-prec">
            小数精度
          </label>
          <NumericInput
            id="input-spec-prec"
            className="dark-input"
            value={spectrumConfig.precision}
            mode="integer"
            allowNegative={false}
            min={0}
            max={6}
            fallback={2}
            onCommit={(precision) => onSpectrumChange({ precision })}
          />
        </div>
      </div>

      <div className="preset-group spectrum-div-presets" role="group" aria-label="分音快捷值">
        {DIV_PRESETS.map((d) => (
          <button
            key={d}
            type="button"
            className={`preset-btn preset-btn-sm ${spectrumConfig.div === d ? 'active' : ''}`}
            onClick={() => {
              playTap();
              onSpectrumChange({ div: d });
            }}
          >
            {`{${d}}`}
          </button>
        ))}
        {audioData && estSlots > 0 && (
          <span className={`spectrum-slot-info ${inexactDur ? 'warn' : ''}`}>
            {inexactDur ? '≈' : ''}
            {estSlots} 槽/轨
          </span>
        )}
      </div>

      {/* 3. Visual Circular Dial: 频谱轨道起点 + 反转 */}
      <div className="field-group spectrum-dial-card">
        <div className="field-label-row">
          <span className="field-label">频谱轨道起点</span>
          <label className="preserve-check">
            <input
              type="checkbox"
              checked={spectrumConfig.reverseDirection}
              onChange={(e) => {
                playToggle(e.target.checked);
                onSpectrumChange({ reverseDirection: e.target.checked });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {spectrumConfig.reverseDirection && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">反转（逆时针）</span>
          </label>
        </div>

        <div className="spectrum-dial-wrap">
          <svg
            ref={dialSvgRef}
            className="spectrum-dial-svg"
            viewBox="0 0 180 180"
            role="slider"
            aria-label="频谱轨道起点圆盘"
            aria-valuetext={`${dispStartLane} 到 ${endLane}`}
            onPointerDown={(e) => {
              e.preventDefault();
              (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
              dialDraggingRef.current = true;
              const picked = pickLaneFromDialClient(e.clientX, e.clientY);
              if (picked) {
                if (picked !== dispStartLane) playTap();
                draftStartLaneRef.current = picked;
                setDraftStartLane(picked);
              }
            }}
            onPointerMove={(e) => {
              if (!dialDraggingRef.current) return;
              const picked = pickLaneFromDialClient(e.clientX, e.clientY);
              if (picked && picked !== draftStartLaneRef.current) {
                playTap();
                draftStartLaneRef.current = picked;
                setDraftStartLane(picked);
              }
            }}
            onPointerUp={(e) => {
              if (!dialDraggingRef.current) return;
              dialDraggingRef.current = false;
              if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
                (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
              }
              const committed = draftStartLaneRef.current;
              setDraftStartLane(null);
              if (committed && committed !== spectrumConfig.startLane) {
                onSpectrumChange({ startLane: committed });
              }
            }}
            onPointerCancel={() => {
              dialDraggingRef.current = false;
              setDraftStartLane(null);
            }}
          >
            <defs>
              <linearGradient id="specDialArcGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38e8ff" />
                <stop offset="52%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#f472b6" />
              </linearGradient>
            </defs>

            <circle
              cx={90}
              cy={90}
              r={68}
              fill="rgba(10, 15, 29, 0.72)"
              stroke="rgba(148, 163, 184, 0.2)"
              strokeWidth="1.2"
            />
            <circle
              cx={90}
              cy={90}
              r={56}
              fill="none"
              stroke="rgba(148, 163, 184, 0.14)"
              strokeWidth="2.4"
            />
            <path
              d={dialArcPath}
              fill="none"
              stroke="url(#specDialArcGrad)"
              strokeWidth="2.8"
              strokeLinecap="round"
              opacity="0.88"
            />
            <circle
              cx={90}
              cy={90}
              r={42}
              fill="none"
              stroke="rgba(56, 232, 255, 0.12)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />

            {SPECTRUM_RING_LANES.map((lane, idx) => {
              const ang = ((idx * 22.5 - 90) * Math.PI) / 180;
              const isD = lane.endsWith('d');
              const nx = 90 + 68 * Math.cos(ang);
              const ny = 90 + 68 * Math.sin(ang);
              const isStart = lane === dispStartLane;
              const isEnd = lane === endLane;
              const isEnabled = spectrumConfig.enabledLanes.includes(lane);
              const bandIdx = getLaneBandIndex(
                lane,
                dispStartLane,
                spectrumConfig.reverseDirection
              );
              const t = bandIdx / 15;
              const rr = Math.round(56 + (244 - 56) * t);
              const gg = Math.round(232 + (114 - 232) * t);
              const bb = Math.round(255 + (182 - 255) * t);
              const col = `rgb(${rr},${gg},${bb})`;
              return (
                <g key={lane} className="spectrum-dial-node">
                  {isStart && (
                    <circle
                      cx={nx}
                      cy={ny}
                      r={9.5}
                      fill="rgba(56, 232, 255, 0.24)"
                      stroke="#38e8ff"
                      strokeWidth="1.4"
                    />
                  )}
                  <circle
                    cx={nx}
                    cy={ny}
                    r={isStart ? 5.2 : isEnd ? 4.8 : isD ? 3.2 : 4.0}
                    fill={isStart ? '#38e8ff' : isEnd ? '#f472b6' : col}
                    opacity={isStart || isEnd ? 1 : isEnabled ? 0.92 : 0.34}
                  />
                </g>
              );
            })}

            <text x={90} y={84} textAnchor="middle" className="spectrum-dial-center-sub">
              {spectrumConfig.reverseDirection ? '↺ 逆时针' : '↻ 顺时针'}
            </text>
            <text x={90} y={100} textAnchor="middle" className="spectrum-dial-center-main">
              {`${dispStartLane} → ${endLane}`}
            </text>
          </svg>
        </div>
      </div>

      {/* 4. Applied Lanes (1-8 & 1d-8d) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">应用轨道</span>
          <div className="preset-group">
            <button
              type="button"
              className="preset-btn preset-btn-sm"
              onClick={() => {
                playTap();
                onSpectrumChange({ enabledLanes: [...SPECTRUM_MAIN_LANES] });
              }}
            >
              1-8
            </button>
            <button
              type="button"
              className="preset-btn preset-btn-sm"
              onClick={() => {
                playTap();
                onSpectrumChange({ enabledLanes: [...SPECTRUM_D_LANES] });
              }}
            >
              1d-8d
            </button>
            <button
              type="button"
              className="preset-btn preset-btn-sm"
              onClick={() => {
                playTap();
                onSpectrumChange({ enabledLanes: [...SPECTRUM_RING_LANES] });
              }}
            >
              全选
            </button>
          </div>
        </div>
        <div className="spectrum-lanes-grid">
          {SPECTRUM_MAIN_LANES.map((lane) => {
            const active = spectrumConfig.enabledLanes.includes(lane);
            return (
              <button
                key={lane}
                type="button"
                className={`quick-target-btn ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => toggleLane(lane)}
              >
                {lane}
              </button>
            );
          })}
          {SPECTRUM_D_LANES.map((lane) => {
            const active = spectrumConfig.enabledLanes.includes(lane);
            return (
              <button
                key={lane}
                type="button"
                className={`quick-target-btn d-lane-btn ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => toggleLane(lane)}
              >
                {lane}
              </button>
            );
          })}
        </div>
      </div>

      {/* 5. Max Height, Duration Averaging, Fade In / Out */}
      <div className="spectrum-grid-2">
        <div className="field-group">
          <label
            className="field-label"
            htmlFor="input-spec-maxh"
            title="与 SPAWN/DESTROY 同坐标系；默认 1.225，大于 4.8 则延伸至判定线反面"
          >
            最大高度
          </label>
          <NumericInput
            id="input-spec-maxh"
            className="dark-input"
            value={spectrumConfig.maxHeight}
            mode="decimal"
            allowNegative
            min={-15}
            max={15}
            fallback={1.225}
            onCommit={(maxHeight) => onSpectrumChange({ maxHeight })}
          />
        </div>
        <div className="field-group">
          <label
            className="field-label"
            htmlFor="input-spec-avg"
            title="类似 AE 持续时间平均化，对相邻时刻频谱做时间窗口平滑（毫秒），0 表示关闭"
          >
            持续时间平均化 (ms)
          </label>
          <NumericInput
            id="input-spec-avg"
            className="dark-input"
            value={spectrumConfig.durationAvgMs}
            mode="decimal"
            allowNegative={false}
            min={0}
            max={2000}
            fallback={60}
            onCommit={(durationAvgMs) => onSpectrumChange({ durationAvgMs })}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="input-spec-fadein">
            渐入时长
          </label>
          <input
            id="input-spec-fadein"
            type="text"
            className={`dark-input ${!fadeInRes.ok || fadeInOver ? 'input-error' : ''}`}
            value={spectrumConfig.fadeInExpr}
            placeholder="0 或 4:1 / 0.5"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onSpectrumChange({ fadeInExpr: e.target.value })}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="input-spec-fadeout">
            渐出时长
          </label>
          <input
            id="input-spec-fadeout"
            type="text"
            className={`dark-input ${!fadeOutRes.ok || fadeOutOver ? 'input-error' : ''}`}
            value={spectrumConfig.fadeOutExpr}
            placeholder="0 或 4:1 / 0.5"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onSpectrumChange({ fadeOutExpr: e.target.value })}
          />
        </div>
      </div>

      {(!fadeInRes.ok || fadeInOver || !fadeOutRes.ok || fadeOutOver) && (
        <div className="error-hint">
          {!fadeInRes.ok
            ? `渐入：${fadeInRes.error}`
            : fadeInOver
            ? `渐入时长不能超过所选音频片段长度（${segDurSec.toFixed(2)}s）`
            : !fadeOutRes.ok
            ? `渐出：${fadeOutRes.error}`
            : `渐出时长不能超过所选音频片段长度（${segDurSec.toFixed(2)}s）`}
        </div>
      )}

      {/* 5b. Frequency Mapping (Linear/Log) & Unified Max Height (between Fade In/Out and Initial Effects) */}
      <div className="field-group spectrum-mapping-group">
        <div className="field-label-row">
          <span className="field-label">轨道频率映射</span>
          <div className="mini-segment" role="group" aria-label="轨道频率映射方式">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${!spectrumConfig.logFreqMapping ? 'active' : ''}`}
              onClick={() => {
                if (spectrumConfig.logFreqMapping) playTap();
                onSpectrumChange({ logFreqMapping: false });
              }}
            >
              线性映射
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${spectrumConfig.logFreqMapping ? 'active' : ''}`}
              title="在所选起止频率区间内按对数均匀划分 16 频段映射到始末轨道，低中频分辨更细"
              onClick={() => {
                if (!spectrumConfig.logFreqMapping) playTap();
                onSpectrumChange({ logFreqMapping: true });
              }}
            >
              对数映射
            </button>
          </div>
        </div>
        <label
          className="preserve-check"
          title="开启后将独立缩放每个有声轨道的幅度，使其运动可达区间刚好触及最大高度（放大原本跳动幅度较小的轨道）"
        >
          <input
            type="checkbox"
            checked={spectrumConfig.normalizePerLane}
            onChange={(e) => {
              playToggle(e.target.checked);
              onSpectrumChange({ normalizePerLane: e.target.checked });
            }}
          />
          <span className="preserve-check-box" aria-hidden="true">
            {spectrumConfig.normalizePerLane && <Check size={11} strokeWidth={3} />}
          </span>
          <span className="preserve-check-label">统一所有轨道最大高度</span>
        </label>
      </div>

      {/* 6. Initial Effects (inserted AFTER div; forbids nested note streams) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">音符流头部初始效果</span>
        </div>

        <div
          className="aq-source-editor-wrap spectrum-initfx-wrap with-line-numbers"
          style={
            {
              height: '62px',
              ['--editor-gutter-w' as string]: `${initFxGutterPx}px`,
            } as React.CSSProperties
          }
        >
          <div
            ref={initFxBackdropRef}
            className="aq-source-textarea aq-source-backdrop"
            aria-hidden="true"
          >
            {initFxBackdropNodes}
          </div>
          <textarea
            ref={initFxTextareaRef}
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={spectrumConfig.initialEffects}
            onChange={(e) => {
              initFxAssist.handleChange(e);
              syncInitFxScroll();
            }}
            onKeyDown={initFxAssist.handleKeyDown}
            onKeyUp={(e) => initFxAssist.refreshAssist(e.currentTarget)}
            onClick={(e) => initFxAssist.refreshAssist(e.currentTarget)}
            onFocus={initFxAssist.handleFocus}
            onBlur={initFxAssist.handleBlur}
            onScroll={() => {
              syncInitFxScroll();
              initFxAssist.refreshAssist(initFxTextareaRef.current);
            }}
            spellCheck={false}
            placeholder="例如：<FAKE*True><COLOR*38E8FF>（插入在分音后，禁止音符流语法）"
          />
        </div>
        {initFxAssist.popoverNode}

        {initFxErrors.length > 0 && (
          <ExpandableDiagPill
            variant="err"
            icon={<AlertCircle size={12} />}
            text={`初始效果语法错误：${initFxErrors[0].message}`}
            items={initFxErrors}
          />
        )}
        {initFxErrors.length === 0 && initFxWarnings.length > 0 && (
          <ExpandableDiagPill
            variant="warn"
            icon={<AlertTriangle size={12} />}
            text={initFxWarnings[0].message}
            items={initFxWarnings}
          />
        )}
        {initFxReport && initFxErrors.length === 0 && initFxWarnings.length === 0 && (
          <ExpandableDiagPill
            variant="ok"
            icon={<CheckCircle2 size={12} />}
            text="初始效果语法通过"
          />
        )}
      </div>

      {/* 7. Wrap Settings (by slots / by chars) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">换行</span>
          <div className="mini-segment" role="group" aria-label="频谱输出换行方式">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                spectrumConfig.wrapMode === 'items' ? 'active' : ''
              }`}
              onClick={() => {
                if (spectrumConfig.wrapMode !== 'items') playTap();
                onSpectrumChange({ wrapMode: 'items' });
              }}
            >
              按槽位换行
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                spectrumConfig.wrapMode === 'chars' ? 'active' : ''
              }`}
              onClick={() => {
                if (spectrumConfig.wrapMode !== 'chars') playTap();
                onSpectrumChange({ wrapMode: 'chars' });
              }}
            >
              按字数换行
            </button>
          </div>
        </div>

        {spectrumConfig.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">每</span>
              <NumericInput
                id="input-spec-wrap-items"
                className="dark-input wrap-num-input"
                value={spectrumConfig.wrapItemsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapItemsPerLine) => onSpectrumChange({ wrapItemsPerLine })}
              />
              <span className="wrap-affix">槽换行</span>
            </div>
            <div className="preset-group" role="group">
              {WRAP_PRESETS.map((w) => (
                <button
                  key={w}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    spectrumConfig.wrapItemsPerLine === w ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onSpectrumChange({
                      wrapItemsPerLine: spectrumConfig.wrapItemsPerLine === w ? 0 : w,
                    });
                  }}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">每</span>
              <NumericInput
                id="input-spec-wrap-chars"
                className="dark-input wrap-num-input"
                value={spectrumConfig.wrapMaxCharsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapMaxCharsPerLine) => onSpectrumChange({ wrapMaxCharsPerLine })}
              />
              <span className="wrap-affix">字符换行</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={spectrumConfig.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onSpectrumChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {spectrumConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">保留完整项</span>
            </label>
          </div>
        )}
      </div>

      {/* 8. Unified Theme Generate CTA (identical kbd-badge style across all modules) */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={onGenerate}
        >
          <Wand2 size={15} strokeWidth={2.4} />
          <span>生成频谱模拟</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>

      {/* Fullscreen Floating Waveform Editor Bar */}
      {isWaveExpanded &&
        audioData &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fullscreen-overlay spectrum-wave-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="全屏音频片段选取"
            onClick={() => setIsWaveExpanded(false)}
          >
            <div
              className="fullscreen-shell spectrum-wave-modal-shell"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="fullscreen-header">
                <div className="fullscreen-title-group">
                  <AudioWaveform size={15} style={{ color: '#e879f9' }} />
                  <h2 className="panel-title">{audioData.fileName}</h2>
                  <span className="pill pill-neutral">
                    {formatSec(dispStartSec)} ~ {formatSec(dispEndSec)}（长 {segDurSec.toFixed(2)}s / 总 {formatSec(audioData.durationSec)}）
                  </span>
                </div>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    playTap();
                    setIsWaveExpanded(false);
                  }}
                >
                  <Minimize2 size={13} />
                  <span>收起</span>
                </button>
              </div>

              {renderWaveformTrack(fullWaveRef, true)}

              <div className="spectrum-wave-modal-footer">
                <button
                  type="button"
                  className={`note-ctrl-play ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={handleTogglePlaySegment}
                  title={isPlayingAudio ? '暂停试听 (Space)' : '从黄色进度线位置开始试听 (Space)'}
                  aria-label={isPlayingAudio ? '暂停试听' : '播放试听'}
                >
                  {isPlayingAudio ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <button
                  type="button"
                  className="note-ctrl-icon-btn spectrum-restart-btn"
                  onClick={handleRestartSegment}
                  title="从选取片段头部重新播放"
                  aria-label="重播选取片段"
                >
                  <Square size={10} fill="currentColor" />
                </button>
                <span className="spectrum-seg-readout">
                  当前进度 {formatSec(audioPlayheadSec)}
                  <em>（空格播放/暂停；拖动两侧滑柄调节区间；选区内按住拖动追踪播放头）</em>
                </span>
                <div className="spectrum-wave-modal-inputs">
                  <span className="wrap-affix">起点</span>
                  <NumericInput
                    className="dark-input wrap-num-input"
                    value={dispStartSec}
                    mode="decimal"
                    allowNegative={false}
                    min={0}
                    max={Math.max(0, Number((dispEndSec - 0.05).toFixed(2)))}
                    fallback={0}
                    onCommit={(v) => commitSegmentBounds(v, dispEndSec)}
                  />
                  <span className="wrap-affix">s · 终点</span>
                  <NumericInput
                    className="dark-input wrap-num-input"
                    value={dispEndSec}
                    mode="decimal"
                    allowNegative={false}
                    min={Math.min(audioData.durationSec, Number((dispStartSec + 0.05).toFixed(2)))}
                    max={Number(audioData.durationSec.toFixed(2))}
                    fallback={Number(audioData.durationSec.toFixed(2))}
                    onCommit={(v) => commitSegmentBounds(dispStartSec, v)}
                  />
                  <span className="wrap-affix">s</span>
                </div>
              </div>

              {/* Fullscreen High-Resolution 192-Band Raw FFT Spectrum & Interactive Frequency Range Selector */}
              <div className="spectrum-raw-section spectrum-raw-full-section">
                <div className="spectrum-raw-header">
                  <span className="field-label">原始频谱（192 频段实时视图）</span>
                  <div className="spectrum-wave-modal-inputs">
                    <span className="wrap-affix">起始频率</span>
                    <NumericInput
                      className="dark-input wrap-num-input"
                      value={dispStartFreqHz}
                      mode="integer"
                      allowNegative={false}
                      min={10}
                      max={Math.max(10, dispEndFreqHz - 10)}
                      fallback={60}
                      onCommit={(startFreqHz) => onSpectrumChange({ startFreqHz })}
                    />
                    <span className="wrap-affix">Hz · 结束频率</span>
                    <NumericInput
                      className="dark-input wrap-num-input"
                      value={dispEndFreqHz}
                      mode="integer"
                      allowNegative={false}
                      min={Math.min(rawMaxHz, dispStartFreqHz + 10)}
                      max={rawMaxHz}
                      fallback={8000}
                      onCommit={(endFreqHz) => onSpectrumChange({ endFreqHz })}
                    />
                    <span className="wrap-affix">Hz</span>
                  </div>
                </div>

                <div
                  ref={fullSpecBoxRef}
                  className="spectrum-raw-freq-box fullscreen-raw-freq-box"
                  title="拖动左右两端滑柄调节起止频率（真分辨率 1:1 重绘）"
                >
                  <canvas
                    ref={fullSpecCanvasRef}
                    className="spectrum-raw-freq-canvas"
                    aria-label="全屏实时原始音频频谱图"
                  />
                  <div
                    className="spectrum-wave-selection"
                    style={{
                      left: `${freqLeftPct}%`,
                      width: `${Math.max(0.3, freqRightPct - freqLeftPct)}%`,
                    }}
                  />
                  <div
                    className="spectrum-wave-handle left"
                    style={{ left: `${freqLeftPct}%` }}
                    onPointerDown={(e) =>
                      handleFreqHandlePointerDown(e, 'start', fullSpecBoxRef.current)
                    }
                    onPointerMove={handleFreqHandlePointerMove}
                    onPointerUp={handleFreqHandlePointerUp}
                    onPointerCancel={handleFreqHandlePointerUp}
                    title="拖动调节起始频率"
                  />
                  <div
                    className="spectrum-wave-handle right"
                    style={{ left: `${freqRightPct}%` }}
                    onPointerDown={(e) =>
                      handleFreqHandlePointerDown(e, 'end', fullSpecBoxRef.current)
                    }
                    onPointerMove={handleFreqHandlePointerMove}
                    onPointerUp={handleFreqHandlePointerUp}
                    onPointerCancel={handleFreqHandlePointerUp}
                    title="拖动调节结束频率"
                  />
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
