import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { MediaBeatSwapPattern, getMediaPatternPerm } from './beatSwapMediaEngine';
import { playTap } from '../../utils/sound';

interface BeatSwapWaveformCompareProps {
  origPcm: Float32Array | null;
  origSampleRate: number;
  origDurationSec: number;
  swappedPcm: Float32Array | null;
  swappedSampleRate: number;
  swappedDurationSec: number;
  origAudioUrl: string | null;
  swappedAudioUrl: string | null;
  bpm: number;
  offsetSec: number;
  pattern: MediaBeatSwapPattern;
  clipStartSec: number;
  clipEndSec: number;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 100;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function formatSecTick(sec: number, showMs: boolean): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  if (showMs) {
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

function drawPcmLane(
  ctx: CanvasRenderingContext2D,
  pcm: Float32Array,
  sampleRate: number,
  viewStartSec: number,
  viewEndSec: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  peakColor: string,
  rmsColor: string,
  centerLineColor: string
): void {
  const midY = y0 + h * 0.5;
  const halfH = h * 0.45;
  const len = pcm.length;
  if (len === 0 || w <= 0) return;

  // Center baseline
  ctx.strokeStyle = centerLineColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, midY + 0.5);
  ctx.lineTo(x0 + w, midY + 0.5);
  ctx.stroke();

  const viewSpan = Math.max(1e-6, viewEndSec - viewStartSec);
  const samplesPerPx = (viewSpan * sampleRate) / w;

  if (samplesPerPx <= 1.8) {
    // Ultra-zoomed raw sample polyline mode
    ctx.strokeStyle = peakColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let started = false;
    const iStart = Math.max(0, Math.floor(viewStartSec * sampleRate));
    const iEnd = Math.min(len - 1, Math.ceil(viewEndSec * sampleRate));
    for (let idx = iStart; idx <= iEnd; idx++) {
      const t = idx / sampleRate;
      const px = x0 + ((t - viewStartSec) / viewSpan) * w;
      const py = midY - clamp(pcm[idx], -1, 1) * halfH;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
    return;
  }

  // High-detail min/max peak + RMS dual-layer envelope
  const peaksMin = new Float32Array(w);
  const peaksMax = new Float32Array(w);
  const rmsArr = new Float32Array(w);

  for (let px = 0; px < w; px++) {
    const t0 = viewStartSec + (px / w) * viewSpan;
    const t1 = viewStartSec + ((px + 1) / w) * viewSpan;
    const s0 = Math.max(0, Math.floor(t0 * sampleRate));
    const s1 = Math.min(len, Math.max(s0 + 1, Math.ceil(t1 * sampleRate)));
    if (s0 >= len || s1 <= 0) continue;

    // Stride if ultra-wide zoom (> 500 samples/px) to stay < 4ms per frame while preserving transients
    const count = s1 - s0;
    const stride = count > 600 ? Math.floor(count / 300) : 1;
    let lo = 1;
    let hi = -1;
    let sumSq = 0;
    let nAcc = 0;
    for (let i = s0; i < s1; i += stride) {
      const v = pcm[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      sumSq += v * v;
      nAcc++;
    }
    if (nAcc > 0) {
      peaksMin[px] = lo;
      peaksMax[px] = hi;
      rmsArr[px] = Math.sqrt(sumSq / nAcc);
    }
  }

  // Outer peak envelope
  ctx.fillStyle = peakColor;
  for (let px = 0; px < w; px++) {
    const yTop = midY - peaksMax[px] * halfH;
    const yBot = midY - peaksMin[px] * halfH;
    const barH = Math.max(1, yBot - yTop);
    ctx.fillRect(x0 + px, yTop, 1, barH);
  }

  // Inner RMS energy core
  ctx.fillStyle = rmsColor;
  for (let px = 0; px < w; px++) {
    const r = rmsArr[px] * halfH;
    if (r < 0.4) continue;
    ctx.fillRect(x0 + px, midY - r, 1, Math.max(1, r * 2));
  }
}

export const BeatSwapWaveformCompare: React.FC<BeatSwapWaveformCompareProps> = ({
  origPcm,
  origSampleRate,
  origDurationSec,
  swappedPcm,
  swappedSampleRate,
  swappedDurationSec,
  origAudioUrl,
  swappedAudioUrl,
  bpm,
  offsetSec,
  pattern,
  clipStartSec,
  clipEndSec,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 680, h: 256 });
  const [zoom, setZoom] = useState<number>(1);
  const [viewStartSec, setViewStartSec] = useState<number>(0);
  const [hoverSec, setHoverSec] = useState<number | null>(null);

  // Synced A/B audio audition player
  const [playingTrack, setPlayingTrack] = useState<'none' | 'orig' | 'swapped'>('none');
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const playingTrackRef = useRef<'none' | 'orig' | 'swapped'>('none');
  playingTrackRef.current = playingTrack;

  const panDragRef = useRef<{
    startX: number;
    startViewStart: number;
    moved: boolean;
  } | null>(null);

  const totalSec = Math.max(origDurationSec || 0, swappedDurationSec || 0, 0.01);
  const viewSpanSec = totalSec / zoom;
  const maxViewStart = Math.max(0, totalSec - viewSpanSec);
  const clampedStart = clamp(viewStartSec, 0, maxViewStart);
  const viewEndSec = clampedStart + viewSpanSec;

  // Reset zoom when new audio is loaded
  useEffect(() => {
    setZoom(1);
    setViewStartSec(0);
    setPlayheadSec(0);
    setPlayingTrack('none');
    if (audioElRef.current) {
      audioElRef.current.pause();
    }
  }, [origAudioUrl]);

  // Stop audition audio on unmount
  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.src = '';
      }
    };
  }, []);

  // ResizeObserver for crisp HiDPI canvas
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      const w = Math.max(280, Math.round(r.width));
      const h = Math.max(210, Math.round(r.height));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // RAF playhead tracker
  useEffect(() => {
    if (playingTrack === 'none') return;
    let rafId = 0;
    const step = () => {
      const el = audioElRef.current;
      if (el && !el.paused) {
        const t = el.currentTime + (playingTrackRef.current === 'swapped' && clipStartSec > 0 ? clipStartSec : 0);
        setPlayheadSec(t);
        rafId = requestAnimationFrame(step);
      } else {
        setPlayingTrack('none');
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [playingTrack, clipStartSec]);

  const startPlayTrack = useCallback(
    (which: 'orig' | 'swapped', seekSec?: number) => {
      const url = which === 'orig' ? origAudioUrl : swappedAudioUrl;
      if (!url) return;
      let el = audioElRef.current;
      if (!el) {
        el = new Audio();
        audioElRef.current = el;
      }
      const targetTime = seekSec !== undefined ? seekSec : playheadSec;
      const localTime =
        which === 'swapped' && clipStartSec > 0
          ? Math.max(0, targetTime - clipStartSec)
          : Math.max(0, targetTime);

      if (el.src !== url) {
        el.src = url;
      }
      el.currentTime = Math.min(Math.max(0, (el.duration || totalSec) - 0.02), localTime);
      el.onended = () => setPlayingTrack('none');
      el.play().catch(() => {});
      setPlayingTrack(which);
      setPlayheadSec(targetTime);
    },
    [origAudioUrl, swappedAudioUrl, playheadSec, clipStartSec, totalSec]
  );

  const togglePlayTrack = useCallback(
    (which: 'orig' | 'swapped') => {
      playTap();
      if (playingTrack === which) {
        audioElRef.current?.pause();
        setPlayingTrack('none');
      } else {
        startPlayTrack(which);
      }
    },
    [playingTrack, startPlayTrack]
  );

  // Zoom anchored at normalized X position [0..1]
  const applyZoomAt = useCallback(
    (nextZoomRaw: number, anchorRatio = 0.5) => {
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
      const anchorTime = clampedStart + anchorRatio * viewSpanSec;
      const nextSpan = totalSec / nextZoom;
      const nextStart = clamp(anchorTime - anchorRatio * nextSpan, 0, Math.max(0, totalSec - nextSpan));
      setZoom(nextZoom);
      setViewStartSec(nextStart);
    },
    [clampedStart, viewSpanSec, totalSec]
  );

  // Wheel zoom (Ctrl+Wheel or plain wheel on waveform) & Shift+Wheel horizontal pan
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!origPcm && !swappedPcm) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);

      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const shiftSec = (delta / Math.max(1, rect.width)) * viewSpanSec * 0.8;
        setViewStartSec((prev) => clamp(prev + shiftSec, 0, Math.max(0, totalSec - viewSpanSec)));
        return;
      }

      const factor = e.deltaY < 0 ? 1.32 : 1 / 1.32;
      applyZoomAt(zoom * factor, ratio);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [origPcm, swappedPcm, zoom, viewSpanSec, totalSec, applyZoomAt]);

  // Draw dual high-res waveforms + exact BPM/Offset beat grid + playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { w, h } = size;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#070c18';
    ctx.fillRect(0, 0, w, h);

    const rulerH = 22;
    const laneGap = 8;
    const laneH = Math.floor((h - rulerH - laneGap - 6) / 2);
    const origY = rulerH + 2;
    const swapY = origY + laneH + laneGap;

    // Lane backgrounds
    ctx.fillStyle = 'rgba(13, 21, 38, 0.85)';
    ctx.fillRect(0, origY, w, laneH);
    ctx.fillRect(0, swapY, w, laneH);

    const safeBpm = Math.max(1, Number(bpm) || 120);
    const beatSec = 60 / safeBpm;
    const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
    const perm = getMediaPatternPerm(pattern);
    const swappedSet = new Set<number>();
    for (let b = 0; b < 4; b++) {
      if (perm[b] !== b) swappedSet.add(b);
    }

    const timeToX = (t: number) => ((t - clampedStart) / Math.max(1e-6, viewSpanSec)) * w;
    const pxPerBeat = (beatSec / Math.max(1e-6, viewSpanSec)) * w;
    const pxPerMeasure = pxPerBeat * 4;

    // Optional clip range dimming
    if (clipStartSec > 0 || (clipEndSec > clipStartSec && clipEndSec < totalSec)) {
      const cEnd = clipEndSec > clipStartSec ? clipEndSec : totalSec;
      ctx.fillStyle = 'rgba(2, 6, 15, 0.56)';
      if (clipStartSec > clampedStart) {
        const cx = clamp(timeToX(clipStartSec), 0, w);
        ctx.fillRect(0, origY, cx, h - origY);
      }
      if (cEnd < viewEndSec) {
        const cx = clamp(timeToX(cEnd), 0, w);
        ctx.fillRect(cx, origY, w - cx, h - origY);
      }
    }

    // Swapped-beat subtle highlight bands & BPM/Offset grid lines
    const firstBeatIdx = Math.floor((clampedStart - safeOffset) / beatSec) - 1;
    const lastBeatIdx = Math.ceil((viewEndSec - safeOffset) / beatSec) + 1;
    const drawBeats = pxPerBeat >= 8;
    const measureStep = pxPerMeasure < 28 ? Math.ceil(28 / Math.max(1, pxPerMeasure)) : 1;

    if (origPcm || swappedPcm) {
      for (let bIdx = firstBeatIdx; bIdx <= lastBeatIdx; bIdx++) {
        if (bIdx < 0) continue;
        const t0 = safeOffset + bIdx * beatSec;
        const t1 = t0 + beatSec;
        const beatInM = ((bIdx % 4) + 4) % 4;
        const measureIdx = Math.floor(bIdx / 4);
        const x0 = timeToX(t0);
        const x1 = timeToX(t1);

        // Highlight swapped beats (e.g. Beat 2 & Beat 4) when zoomed in enough
        if (drawBeats && swappedSet.has(beatInM)) {
          ctx.fillStyle = 'rgba(244, 114, 182, 0.065)';
          ctx.fillRect(x0, origY, Math.max(1, x1 - x0), laneH);
          ctx.fillStyle = 'rgba(244, 114, 182, 0.09)';
          ctx.fillRect(x0, swapY, Math.max(1, x1 - x0), laneH);
        }

        // Measure boundary line
        if (beatInM === 0) {
          if (measureIdx % measureStep === 0 && x0 >= -2 && x0 <= w + 2) {
            ctx.strokeStyle = 'rgba(56, 232, 255, 0.42)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.round(x0) + 0.5, rulerH);
            ctx.lineTo(Math.round(x0) + 0.5, h);
            ctx.stroke();

            if (pxPerMeasure >= 26) {
              ctx.fillStyle = 'rgba(56, 232, 255, 0.85)';
              ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
              ctx.fillText(`M${measureIdx + 1}`, x0 + 3, origY + 11);
            }
          }
        } else if (drawBeats && x0 >= -2 && x0 <= w + 2) {
          // Beat divider line
          ctx.strokeStyle = swappedSet.has(beatInM)
            ? 'rgba(244, 114, 182, 0.28)'
            : 'rgba(148, 163, 184, 0.18)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(x0) + 0.5, origY);
          ctx.lineTo(Math.round(x0) + 0.5, h);
          ctx.stroke();
        }

        // Beat number labels (e.g. 1·2·3·4 vs 1·4·3·2) when nicely zoomed in
        if (pxPerBeat >= 28 && x0 >= -40 && x0 <= w) {
          ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
          ctx.fillText(`${beatInM + 1}`, x0 + 4, origY + laneH - 5);
          ctx.fillStyle = swappedSet.has(beatInM)
            ? 'rgba(249, 168, 212, 0.85)'
            : 'rgba(148, 163, 184, 0.65)';
          ctx.fillText(`${perm[beatInM] + 1}`, x0 + 4, swapY + laneH - 5);
        }
      }
    }

    // Top time ruler
    ctx.fillStyle = '#0b1222';
    ctx.fillRect(0, 0, w, rulerH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.beginPath();
    ctx.moveTo(0, rulerH - 0.5);
    ctx.lineTo(w, rulerH - 0.5);
    ctx.stroke();

    const rawStep = viewSpanSec / Math.max(3, w / 86);
    const niceSteps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60];
    const tickStep = niceSteps.find((s) => s >= rawStep) ?? 60;
    const showMs = tickStep < 0.5;
    const firstTick = Math.ceil(clampedStart / tickStep) * tickStep;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (let t = firstTick; t <= viewEndSec + 1e-6; t += tickStep) {
      const tx = timeToX(t);
      if (tx < 0 || tx > w - 24) continue;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
      ctx.beginPath();
      ctx.moveTo(Math.round(tx) + 0.5, rulerH - 5);
      ctx.lineTo(Math.round(tx) + 0.5, rulerH);
      ctx.stroke();
      ctx.fillText(formatSecTick(t, showMs), tx + 3, 14);
    }

    // Draw Original Waveform (Lane 1)
    if (origPcm) {
      drawPcmLane(
        ctx,
        origPcm,
        origSampleRate,
        clampedStart,
        viewEndSec,
        0,
        origY,
        w,
        laneH,
        'rgba(56, 232, 255, 0.58)',
        'rgba(56, 232, 255, 0.94)',
        'rgba(56, 232, 255, 0.16)'
      );
    }

    // Draw Swapped Waveform (Lane 2)
    if (swappedPcm) {
      const swStart = clampedStart - (clipStartSec > 0 ? clipStartSec : 0);
      const swEnd = viewEndSec - (clipStartSec > 0 ? clipStartSec : 0);
      drawPcmLane(
        ctx,
        swappedPcm,
        swappedSampleRate,
        swStart,
        swEnd,
        0,
        swapY,
        w,
        laneH,
        'rgba(244, 114, 182, 0.58)',
        'rgba(244, 114, 182, 0.95)',
        'rgba(244, 114, 182, 0.16)'
      );
    } else if (origPcm) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.font = '500 11.5px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('点击左侧「一键生成」后在此对比交换后的音频波形', w * 0.5, swapY + laneH * 0.54);
      ctx.textAlign = 'left';
    }

    // Lane badges
    const drawBadge = (label: string, y: number, color: string) => {
      ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(7, 12, 24, 0.82)';
      ctx.fillRect(6, y + 4, tw + 12, 16);
      ctx.fillStyle = color;
      ctx.fillText(label, 12, y + 15);
    };
    drawBadge('原音频', origY, '#38e8ff');
    drawBadge('交换后', swapY, '#f472b6');

    // Hover crosshair
    if (hoverSec !== null && hoverSec >= clampedStart && hoverSec <= viewEndSec) {
      const hx = Math.round(timeToX(hoverSec)) + 0.5;
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.42)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, rulerH);
      ctx.lineTo(hx, h);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Active playhead
    if (playheadSec >= clampedStart && playheadSec <= viewEndSec && (origPcm || swappedPcm)) {
      const px = Math.round(timeToX(playheadSec)) + 0.5;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px, rulerH);
      ctx.lineTo(px, h);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.moveTo(px - 4.5, rulerH);
      ctx.lineTo(px + 4.5, rulerH);
      ctx.lineTo(px, rulerH + 6);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, [
    size,
    origPcm,
    origSampleRate,
    swappedPcm,
    swappedSampleRate,
    clampedStart,
    viewEndSec,
    viewSpanSec,
    totalSec,
    bpm,
    offsetSec,
    pattern,
    clipStartSec,
    clipEndSec,
    hoverSec,
    playheadSec,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!origPcm && !swappedPcm) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    panDragRef.current = {
      startX: e.clientX,
      startViewStart: clampedStart,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    setHoverSec(clampedStart + ratio * viewSpanSec);

    if (panDragRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
      const dx = e.clientX - panDragRef.current.startX;
      if (Math.abs(dx) > 3) panDragRef.current.moved = true;
      if (zoom > 1.01) {
        const dt = -(dx / Math.max(1, rect.width)) * viewSpanSec;
        setViewStartSec(clamp(panDragRef.current.startViewStart + dt, 0, maxViewStart));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = panDragRef.current;
    panDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag || drag.moved) return;

    // Single click: seek playhead (and start/jump audition if already playing or clicked lane)
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const clickedSec = clamp(clampedStart + ratio * viewSpanSec, 0, totalSec);
    setPlayheadSec(clickedSec);

    const localY = e.clientY - rect.top;
    const clickedSwappedLane = localY > rect.height * 0.54;
    if (playingTrack !== 'none') {
      const targetTrack =
        clickedSwappedLane && swappedAudioUrl ? 'swapped' : origAudioUrl ? 'orig' : playingTrack;
      startPlayTrack(targetTrack, clickedSec);
    }
  };

  const safeBpm = Math.max(1, Number(bpm) || 120);
  const beatSec = 60 / safeBpm;
  const readoutSec = hoverSec ?? playheadSec;
  const relBeats = (readoutSec - (Number.isFinite(offsetSec) ? offsetSec : 0)) / beatSec;
  const hoverMeasure = relBeats >= 0 ? Math.floor(relBeats / 4) + 1 : 0;
  const hoverBeat = relBeats >= 0 ? (Math.floor(relBeats) % 4) + 1 : 0;

  return (
    <div className="bsm-wave-card">
      <div className="bsm-wave-toolbar">
        <div className="bsm-wave-title-row">
          <span className="bsm-section-title">音频波形对比（滚轮缩放 · 拖拽平移 · 单击定位）</span>
          <span className="bsm-wave-readout">
            {origPcm || swappedPcm
              ? `${readoutSec.toFixed(3)}s${
                  hoverMeasure > 0 ? ` · M${hoverMeasure} 第${hoverBeat}拍` : ''
                }`
              : '上传音频后显示波形与节拍线'}
          </span>
        </div>

        <div className="bsm-wave-actions">
          <button
            type="button"
            className={`bsm-audition-btn orig ${playingTrack === 'orig' ? 'active' : ''}`}
            disabled={!origAudioUrl}
            onClick={() => togglePlayTrack('orig')}
          >
            {playingTrack === 'orig' ? <Pause size={11} /> : <Play size={11} />}
            <span>试听原曲</span>
          </button>
          <button
            type="button"
            className={`bsm-audition-btn swap ${playingTrack === 'swapped' ? 'active' : ''}`}
            disabled={!swappedAudioUrl}
            onClick={() => togglePlayTrack('swapped')}
          >
            {playingTrack === 'swapped' ? <Pause size={11} /> : <Play size={11} />}
            <span>试听交换后</span>
          </button>

          <div className="bsm-zoom-group">
            <button
              type="button"
              className="bsm-icon-btn"
              title="缩小波形"
              aria-label="缩小波形"
              disabled={!origPcm && !swappedPcm}
              onClick={() => applyZoomAt(zoom / 1.6, 0.5)}
            >
              <ZoomOut size={12} />
            </button>
            <span className="bsm-zoom-val">{zoom.toFixed(zoom < 10 ? 1 : 0)}×</span>
            <button
              type="button"
              className="bsm-icon-btn"
              title="放大波形"
              aria-label="放大波形"
              disabled={!origPcm && !swappedPcm}
              onClick={() => applyZoomAt(zoom * 1.6, 0.5)}
            >
              <ZoomIn size={12} />
            </button>
            <button
              type="button"
              className="bsm-icon-btn"
              title="重置缩放至全曲"
              aria-label="重置缩放"
              disabled={zoom <= 1.01}
              onClick={() => {
                setZoom(1);
                setViewStartSec(0);
              }}
            >
              <RotateCcw size={11} />
            </button>
          </div>
        </div>
      </div>

      <div className="bsm-wave-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="bsm-wave-canvas"
          style={{ width: '100%', height: '100%', cursor: zoom > 1.01 ? 'grab' : 'crosshair' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => setHoverSec(null)}
        />
      </div>

      {/* Horizontal pan bar when zoomed in */}
      {zoom > 1.01 && maxViewStart > 1e-4 && (
        <div className="bsm-wave-scroll-row">
          <input
            type="range"
            className="bsm-wave-slider"
            min={0}
            max={maxViewStart}
            step={Math.max(0.001, maxViewStart / 1000)}
            value={clampedStart}
            aria-label="波形水平滚动"
            onChange={(e) => setViewStartSec(Number(e.target.value))}
          />
        </div>
      )}
    </div>
  );
};
