import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Repeat, RotateCcw } from 'lucide-react';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  JLINE_RADIUS,
  PLAYFIELD_VISIBLE_RADIUS,
  ParsedMonitorChart,
  ParsedMonitorNote,
  SPAWN_SCALE_DISTANCE,
  buildAqPreviewEngine,
  findActiveSlotAtTime,
} from '../core/noteMonitorSim';
import { NumericInput } from './NumericInput';
import { playTap, playToggle } from '../utils/sound';

export interface ExternalTrackSyncSignal {
  kind: 'play' | 'pause' | 'seek';
  timeSec: number;
  seq: number;
}

interface AqStreamLaneCardProps {
  parsedChart: ParsedMonitorChart;
  baseRingSpeed: number;
  playbackRate: number;
  loop: boolean;
  emptySubtitle?: string;
  expandReachableBounds?: boolean;
  externalSync?: ExternalTrackSyncSignal | null;
  lockPlaybackRate?: boolean;
  previewModeToggle?: {
    mode: 'single' | 'all_lanes';
    onChange: (next: 'single' | 'all_lanes') => void;
  };
  onBaseRingSpeedChange: (next: number) => void;
  onPlaybackRateChange: (next: number) => void;
  onLoopChange: (next: boolean) => void;
  onActivePlaybackSlotChange: (range: { start: number; end: number } | null) => void;
}

const LOOP_HOLD_SECONDS = 0.2;
const PLAYBACK_RATES = [0.25, 0.5, 1, 1.5, 2] as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatRadius(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Math.round(v * 1000) / 1000;
  return String(rounded);
}

function getDefaultNoteColor(note: ParsedMonitorNote): string {
  if (note.isMine) return 'var(--note-mine, #94a3b8)';
  if (note.isBreak) return 'var(--note-break, #fb923c)';
  if (note.isEach) return 'var(--note-each, #facc15)';
  if (note.kind === 'star') return 'var(--note-star, #38e8ff)';
  if (note.kind === 'touch' || note.kind === 'touchhold') return 'var(--note-touch, #38bdf8)';
  if (note.kind === 'blockarea') return 'var(--note-block, #a78bfa)';
  return 'var(--note-tap, #f472b6)';
}

function buildMiniStarPoints(cx: number, cy: number, outerR: number, innerR: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

function buildMiniHexPoints(
  cx: number,
  y1: number,
  y2: number,
  halfW: number,
  capH: number,
  minHalfSide: number
): string {
  const topY = Math.min(y1, y2) - minHalfSide;
  const botY = Math.max(y1, y2) + minHalfSide;
  return [
    `${cx.toFixed(1)},${(topY - capH).toFixed(1)}`,
    `${(cx + halfW).toFixed(1)},${topY.toFixed(1)}`,
    `${(cx + halfW).toFixed(1)},${botY.toFixed(1)}`,
    `${cx.toFixed(1)},${(botY + capH).toFixed(1)}`,
    `${(cx - halfW).toFixed(1)},${botY.toFixed(1)}`,
    `${(cx - halfW).toFixed(1)},${topY.toFixed(1)}`,
  ].join(' ');
}

export const AqStreamLaneCard: React.FC<AqStreamLaneCardProps> = React.memo(({
  parsedChart,
  baseRingSpeed,
  playbackRate,
  loop,
  emptySubtitle,
  expandReachableBounds = false,
  externalSync,
  lockPlaybackRate = false,
  previewModeToggle,
  onBaseRingSpeedChange,
  onPlaybackRateChange,
  onLoopChange,
  onActivePlaybackSlotChange,
}) => {
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playTime, setPlayTime] = useState<number>(0);
  const [trackZoom, setTrackZoom] = useState<number>(1);
  const [trackScrollTop, setTrackScrollTop] = useState<number>(0);
  const [showScrollbar, setShowScrollbar] = useState<boolean>(false);
  const scrollbarTimerRef = useRef<number>(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 260, h: 480 });
  const zoomStateRef = useRef({
    zoom: 1,
    scrollTop: 0,
    h: 480,
    hasContent: false,
    domainMinR: -PLAYFIELD_VISIBLE_RADIUS,
    domainMaxR: PLAYFIELD_VISIBLE_RADIUS,
  });

  const flashScrollbar = useCallback(() => {
    setShowScrollbar(true);
    if (scrollbarTimerRef.current) window.clearTimeout(scrollbarTimerRef.current);
    scrollbarTimerRef.current = window.setTimeout(() => setShowScrollbar(false), 900);
  }, []);

  useEffect(() => {
    return () => {
      if (scrollbarTimerRef.current) window.clearTimeout(scrollbarTimerRef.current);
    };
  }, []);

  const previewEngine = useMemo(
    () => buildAqPreviewEngine(parsedChart, baseRingSpeed, { expandReachableBounds }),
    [parsedChart, baseRingSpeed, expandReachableBounds]
  );

  const hasDZoneNotes = previewEngine.hasDZoneNotes;
  const totalNoteCount = previewEngine.noteCount;
  const domainMinR = previewEngine.domainMinR;
  const domainMaxR = previewEngine.domainMaxR;

  // Keep the default viewport framed on [-5.4, +5.4] without auto-zooming when outer bounds open up
  const prevDomainMinRef = useRef<number>(domainMinR);
  useEffect(() => {
    const prevMin = prevDomainMinRef.current;
    prevDomainMinRef.current = domainMinR;
    const baseSpanLocal = PLAYFIELD_VISIBLE_RADIUS * 2;
    const fullSpanLocal = Math.max(baseSpanLocal, domainMaxR - domainMinR);
    const minZoomLocal = baseSpanLocal / fullSpanLocal;
    const baseTrackH = Math.max(120, stageSize.h - 36);
    setTrackZoom((z) => clamp(z, minZoomLocal, 12));
    if (Math.abs(prevMin - domainMinR) > 1e-4) {
      const pxPerR = (baseTrackH / baseSpanLocal) * zoomStateRef.current.zoom;
      const deltaPx = (prevMin - domainMinR) * pxPerR;
      const maxSc = Math.max(0, fullSpanLocal * pxPerR - baseTrackH);
      setTrackScrollTop((sc) => clamp(sc + deltaPx, 0, maxSc));
    }
  }, [domainMinR, domainMaxR, stageSize.h]);

  const chartBounds = useMemo(() => {
    const defaultAppear = DEFAULT_SPAWN_RADIUS - SPAWN_SCALE_DISTANCE;
    if (previewEngine.noteCount === 0) {
      return {
        windowStart: 0,
        windowEnd: 0,
        appearR: defaultAppear,
        spawnR: DEFAULT_SPAWN_RADIUS,
        destroyR: DEFAULT_DESTROY_RADIUS,
      };
    }
    return {
      windowStart: 0,
      windowEnd: previewEngine.windowEnd,
      appearR: previewEngine.appearRadius,
      spawnR: previewEngine.spawnRadius,
      destroyR: previewEngine.destroyRadius,
    };
  }, [previewEngine]);

  // Fixed [-5.4, +5.4] coordinate domain in AQ mode so adjusting 音符间距 NEVER rescales/resets the track!
  const hadContentRef = useRef<boolean>(false);
  useEffect(() => {
    if (totalNoteCount === 0 || chartBounds.windowEnd <= 1e-6) {
      hadContentRef.current = false;
      setIsPlaying(false);
      setPlayTime(0);
      setShowScrollbar(false);
      return;
    }
    if (!hadContentRef.current) {
      hadContentRef.current = true;
      setPlayTime(0);
      setIsPlaying(true);
    } else {
      setPlayTime((prev) => clamp(prev, 0, chartBounds.windowEnd));
    }
  }, [totalNoteCount, chartBounds.windowEnd]);

  // Synchronize with external audio playback (Hold Spectrum audio preview at fixed 1x speed)
  const lastExtSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!externalSync || externalSync.seq === lastExtSeqRef.current) return;
    lastExtSeqRef.current = externalSync.seq;
    const clampedT = clamp(externalSync.timeSec, 0, Math.max(0, chartBounds.windowEnd));
    if (externalSync.kind === 'play') {
      setPlayTime(clampedT);
      if (chartBounds.windowEnd > 1e-6) {
        setIsPlaying(true);
      }
    } else if (externalSync.kind === 'seek') {
      setIsPlaying(false);
      setPlayTime(clampedT);
    } else if (externalSync.kind === 'pause') {
      setIsPlaying(false);
    }
  }, [externalSync, chartBounds.windowEnd]);

  const visibleNotes = useMemo(
    () => previewEngine.getVisibleNotesAt(playTime),
    [previewEngine, playTime]
  );

  zoomStateRef.current = {
    zoom: trackZoom,
    scrollTop: trackScrollTop,
    h: stageSize.h,
    hasContent: totalNoteCount > 0,
    domainMinR,
    domainMaxR,
  };

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const { zoom, scrollTop, h, hasContent, domainMinR: dMin, domainMaxR: dMax } = zoomStateRef.current;
      if (!hasContent) return;
      const padTop = 26;
      const padBot = 10;
      const baseTrackH = Math.max(120, h - padTop - padBot);
      const baseSpanLocal = PLAYFIELD_VISIBLE_RADIUS * 2;
      const fullSpanLocal = Math.max(baseSpanLocal, dMax - dMin);
      const minZoomLocal = baseSpanLocal / fullSpanLocal;
      const curVirtH = baseTrackH * (fullSpanLocal / baseSpanLocal) * zoom;
      const curMax = Math.max(0, curVirtH - baseTrackH);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const localY = clamp(e.clientY - rect.top, 0, h);
        const factor = e.deltaY < 0 ? 1.24 : 1 / 1.24;
        let nextZoom = clamp(zoom * factor, minZoomLocal, 12);
        if (Math.abs(nextZoom - minZoomLocal) < 0.015) nextZoom = minZoomLocal;
        if (Math.abs(nextZoom - zoom) < 1e-6) return;
        const curClamped = curMax > 0 ? clamp(scrollTop, 0, curMax) : 0;
        const anchorNorm = (localY - padTop + curClamped) / Math.max(1, curVirtH);
        const nextVirtH = baseTrackH * (fullSpanLocal / baseSpanLocal) * nextZoom;
        const nextMax = Math.max(0, nextVirtH - baseTrackH);
        const nextScroll =
          nextMax <= 0
            ? 0
            : clamp(anchorNorm * nextVirtH - (localY - padTop), 0, nextMax);
        setTrackZoom(nextZoom);
        setTrackScrollTop(nextScroll);
        flashScrollbar();
      } else if (curMax > 1) {
        e.preventDefault();
        setTrackScrollTop(clamp(scrollTop + e.deltaY * 0.85, 0, curMax));
        flashScrollbar();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [flashScrollbar]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(180, Math.round(rect.width));
      const h = Math.max(260, Math.round(rect.height));
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const holdTimerRef = useRef<number>(0);
  useEffect(() => {
    if (!isPlaying || chartBounds.windowEnd <= 1e-6) return;
    let rafId = 0;
    let lastTs = performance.now();
    holdTimerRef.current = 0;

    const tick = (nowTs: number) => {
      const realDt = Math.min(0.05, Math.max(0, (nowTs - lastTs) / 1000));
      lastTs = nowTs;
      const dt = realDt * playbackRate;
      setPlayTime((prev) => {
        if (prev >= chartBounds.windowEnd - 1e-6) {
          if (!loop) {
            setIsPlaying(false);
            return chartBounds.windowEnd;
          }
          holdTimerRef.current += realDt;
          if (holdTimerRef.current >= LOOP_HOLD_SECONDS) {
            holdTimerRef.current = 0;
            return 0;
          }
          return chartBounds.windowEnd;
        }
        const next = prev + dt;
        if (next >= chartBounds.windowEnd) {
          holdTimerRef.current = 0;
          if (!loop) setIsPlaying(false);
          return chartBounds.windowEnd;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, chartBounds.windowEnd, loop, playbackRate]);

  // Sync active playback slot to OutputCard
  const lastEmittedSlotRef = useRef<string>('null');
  const activeSlot = useMemo(() => {
    if (chartBounds.windowEnd <= 1e-6) return null;
    return findActiveSlotAtTime(parsedChart.slots, 0, playTime);
  }, [chartBounds.windowEnd, parsedChart.slots, playTime]);

  useEffect(() => {
    const nextRange =
      activeSlot && activeSlot.highlightEnd > activeSlot.highlightStart
        ? { start: activeSlot.highlightStart, end: activeSlot.highlightEnd }
        : null;
    const sig = nextRange ? `${nextRange.start}:${nextRange.end}` : 'null';
    if (sig !== lastEmittedSlotRef.current) {
      lastEmittedSlotRef.current = sig;
      onActivePlaybackSlotChange(nextRange);
    }
  }, [activeSlot, onActivePlaybackSlotChange]);

  useEffect(() => {
    return () => {
      lastEmittedSlotRef.current = 'null';
      onActivePlaybackSlotChange(null);
    };
  }, [onActivePlaybackSlotChange]);

  useEffect(() => {
    if (expandReachableBounds) return;
    const onSpaceToggle = (ev: Event) => {
      if (ev.defaultPrevented) return;
      if (chartBounds.windowEnd <= 1e-6) return;
      ev.preventDefault();
      playTap();
      setIsPlaying((prev) => {
        if (!prev && playTime >= chartBounds.windowEnd - 1e-4) {
          setPlayTime(0);
        }
        return !prev;
      });
    };
    window.addEventListener('rtg:space-toggle-play', onSpaceToggle);
    return () => window.removeEventListener('rtg:space-toggle-play', onSpaceToggle);
  }, [expandReachableBounds, chartBounds.windowEnd, playTime]);

  const scrubToClientX = useCallback(
    (clientX: number) => {
      if (!scrubberRef.current || chartBounds.windowEnd <= 1e-6) return;
      const rect = scrubberRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      setPlayTime(ratio * chartBounds.windowEnd);
    },
    [chartBounds.windowEnd]
  );

  // SVG Layout: symmetric centered corridor + default [-5.4, +5.4] viewport (expands outer reachable area for manual zoom/scroll when enabled)
  const svgW = stageSize.w;
  const svgH = stageSize.h;
  const padTop = 26;
  const padBot = 10;
  const trackH = Math.max(120, svgH - padTop - padBot);
  const baseSpan = PLAYFIELD_VISIBLE_RADIUS * 2; // 10.8 (-5.4 .. +5.4)
  const fullSpan = Math.max(baseSpan, domainMaxR - domainMinR);
  const pixelsPerRadius = (trackH / baseSpan) * trackZoom;
  const virtualTrackH = fullSpan * pixelsPerRadius;
  const contentH = padTop + virtualTrackH + padBot;
  const maxScroll = Math.max(0, virtualTrackH - trackH);
  const scrollOffset = maxScroll > 0 ? clamp(trackScrollTop, 0, maxScroll) : 0;

  const corridorMargin = 42;
  const corridorLeft = corridorMargin;
  const corridorRight = svgW - corridorMargin;
  const corridorW = Math.max(112, corridorRight - corridorLeft);
  const innerPad = 9;
  const innerLeft = corridorLeft + innerPad;
  const innerW = Math.max(94, corridorW - innerPad * 2);

  const slotCenterX = (slot16: number): number => {
    if (!hasDZoneNotes) {
      const btnIdx = Math.floor(slot16 / 2); // 0..7
      return innerLeft + ((btnIdx + 0.5) / 8) * innerW;
    }
    return innerLeft + ((slot16 + 0.5) / 16) * innerW;
  };

  const { appearR, spawnR, destroyR } = chartBounds;
  const rToY = (r: number): number => {
    return padTop + (r - domainMinR) * pixelsPerRadius - scrollOffset;
  };

  const appearY = rToY(appearR);
  const spawnY = rToY(spawnR);
  const destroyY = rToY(destroyR);
  const jlineNegY = rToY(-JLINE_RADIUS);
  const jlinePosY = rToY(JLINE_RADIUS);
  const destroyOnPosJline = Math.abs(destroyR - JLINE_RADIUS) <= 1e-3;
  const destroyOnNegJline = Math.abs(destroyR + JLINE_RADIUS) <= 1e-3;
  const corridorBottom = padTop + trackH;
  const screenTop = clamp(Math.min(rToY(-PLAYFIELD_VISIBLE_RADIUS), rToY(PLAYFIELD_VISIBLE_RADIUS)), padTop, corridorBottom);
  const screenBot = clamp(Math.max(rToY(-PLAYFIELD_VISIBLE_RADIUS), rToY(PLAYFIELD_VISIBLE_RADIUS)), padTop, corridorBottom);
  const fadeTop = clamp(Math.min(appearY, spawnY), padTop, corridorBottom);
  const fadeBot = clamp(Math.max(appearY, spawnY), padTop, corridorBottom);
  const activeTop = clamp(Math.min(spawnY, destroyY), padTop, corridorBottom);
  const activeBot = clamp(Math.max(spawnY, destroyY), padTop, corridorBottom);

  const hasContent = totalNoteCount > 0;
  const hasDuration = chartBounds.windowEnd > 1e-6;
  const progressRatio = hasDuration ? clamp(playTime / chartBounds.windowEnd, 0, 1) : 0;

  return (
    <aside className="panel-card note-track-card aq-multi-lane-card" aria-label="音符流预览">
      {/* Header */}
      <div className="note-track-header">
        <div className="note-track-title-group">
          <div className="panel-eyebrow">MONITOR</div>
          <h2 className="panel-title">音符流预览</h2>
        </div>
      </div>

      {/* Optional Single / All-Lanes Preview Mode Switch (e.g. Chart Organizer) */}
      {previewModeToggle && (
        <div
          className="mini-segment note-track-mode-seg"
          role="tablist"
          aria-label="预览模式切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={previewModeToggle.mode === 'single'}
            className={`mini-seg-btn seg-cyan ${
              previewModeToggle.mode === 'single' ? 'active' : ''
            }`}
            onClick={() => {
              if (previewModeToggle.mode !== 'single') playTap();
              previewModeToggle.onChange('single');
            }}
          >
            单音符
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={previewModeToggle.mode === 'all_lanes'}
            className={`mini-seg-btn seg-pink ${
              previewModeToggle.mode === 'all_lanes' ? 'active' : ''
            }`}
            onClick={() => {
              if (previewModeToggle.mode !== 'all_lanes') playTap();
              previewModeToggle.onChange('all_lanes');
            }}
          >
            全轨道
          </button>
        </div>
      )}

      {/* Meta: Whole-chart pill + View Speed */}
      <div className="note-track-meta">
        <span className={`note-badge-pill ${hasContent ? 'active' : ''}`}>
          {hasContent ? (
            <>
              <span className="note-badge-dot" style={{ backgroundColor: '#fbbf24' }} />
              <span className="note-badge-text">全轨道 · {totalNoteCount}音符</span>
            </>
          ) : (
            <span className="note-badge-empty">无有效音符</span>
          )}
        </span>
        <div
          className="note-speed-field"
          title="View 流速设置（默认 7.5，与 MajdataView 设置一致；谱面 <HS*...> 默认为 1 倍率）"
        >
          <span className="note-speed-label">流速</span>
          <NumericInput
            className="note-speed-input"
            value={baseRingSpeed}
            mode="decimal"
            allowNegative={false}
            min={0.5}
            max={20}
            fallback={7.5}
            onCommit={(v) => onBaseRingSpeedChange(clamp(v, 0.5, 20))}
          />
        </div>
      </div>

      {/* 8-Lane Compact Vertical Stage */}
      <div className="note-track-stage" ref={stageRef}>
        <svg
          className="note-track-svg"
          width="100%"
          height="100%"
          viewBox={`0 0 ${svgW} ${svgH}`}
          aria-label="8 轨道音符流预览"
        >
          <defs>
            <linearGradient id="aqLaneCorridorGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--track-lane-stop-a, rgba(11, 17, 32, 0.78))" />
              <stop offset="50%" stopColor="var(--track-lane-stop-b, rgba(13, 20, 36, 0.9))" />
              <stop offset="100%" stopColor="var(--track-lane-stop-a, rgba(11, 17, 32, 0.8))" />
            </linearGradient>
            <linearGradient id="aqActiveZoneGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--track-active-top, rgba(52, 211, 153, 0.22))" />
              <stop offset="50%" stopColor="var(--track-active-mid, rgba(56, 232, 255, 0.18))" />
              <stop offset="100%" stopColor="var(--track-active-bot, rgba(244, 114, 182, 0.24))" />
            </linearGradient>
            <clipPath id="aqClipCorridor">
              <rect x={0} y={padTop} width={svgW} height={trackH} />
            </clipPath>
            <clipPath id="aqClipCorridorInner">
              <rect
                x={corridorLeft + 1}
                y={padTop + 1}
                width={Math.max(0, corridorW - 2)}
                height={Math.max(0, trackH - 2)}
                rx={5}
                ry={5}
              />
            </clipPath>
            <clipPath id="aqClipActiveZone">
              <rect
                x={corridorLeft + 1}
                y={activeTop}
                width={Math.max(0, corridorW - 2)}
                height={Math.max(0, activeBot - activeTop)}
              />
            </clipPath>
            <clipPath id="aqClipOutsideZone">
              <rect x={corridorLeft + 1} y={padTop} width={Math.max(0, corridorW - 2)} height={Math.max(0, activeTop - padTop)} />
              <rect x={corridorLeft + 1} y={activeBot} width={Math.max(0, corridorW - 2)} height={Math.max(0, corridorBottom - activeBot)} />
            </clipPath>
          </defs>

          {/* Compact 8-Lane Column Headers (1d, 1, 2d, 2 ... 8d, 8) */}
          <g className="aq-lane-headers">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((btn) => (
              <React.Fragment key={`hdr-${btn}`}>
                {hasDZoneNotes && (
                  <text
                    x={slotCenterX((btn - 1) * 2)}
                    y={14}
                    textAnchor="middle"
                    className="aq-lane-hdr-d"
                  >
                    d
                  </text>
                )}
                <text
                  x={slotCenterX((btn - 1) * 2 + 1)}
                  y={16}
                  textAnchor="middle"
                  className="aq-lane-hdr-main"
                >
                  {btn}
                </text>
              </React.Fragment>
            ))}
          </g>

          <g clipPath="url(#aqClipCorridor)">
            {/* Corridor Background (touches top & bottom of bright [-5.4, +5.4] zone at zoom = 1) */}
            <rect
              x={corridorLeft}
              y={padTop}
              width={corridorW}
              height={trackH}
              rx={6}
              fill="url(#aqLaneCorridorGrad)"
              stroke="var(--track-lane-stroke, rgba(148, 163, 184, 0.18))"
              strokeWidth="1"
            />

            {/* 3-Layer Harmonized Region Highlights (strictly clipped to rounded corridor interior) */}
            <g clipPath="url(#aqClipCorridorInner)">
              {hasContent && screenBot > screenTop + 0.5 && (
                <rect
                  x={corridorLeft + 1}
                  y={screenTop}
                  width={corridorW - 2}
                  height={screenBot - screenTop}
                  fill="rgba(56, 189, 248, 0.065)"
                />
              )}
              {hasContent && fadeBot > fadeTop + 0.5 && (
                <rect
                  x={corridorLeft + 1}
                  y={fadeTop}
                  width={corridorW - 2}
                  height={fadeBot - fadeTop}
                  fill="rgba(129, 140, 248, 0.13)"
                />
              )}
              {hasContent && activeBot > activeTop + 0.5 && (
                <rect
                  x={corridorLeft + 1}
                  y={activeTop}
                  width={corridorW - 2}
                  height={activeBot - activeTop}
                  fill="url(#aqActiveZoneGrad)"
                />
              )}
            </g>

            {/* Vertical Lane Guides: strictly 8 main lanes (and 8 D-zone dotted guides ONLY when D notes exist) */}
            {[1, 2, 3, 4, 5, 6, 7, 8].map((btn) => {
              const mainX = slotCenterX((btn - 1) * 2 + 1);
              const dX = slotCenterX((btn - 1) * 2);
              return (
                <g key={`lane-guide-${btn}`}>
                  {hasDZoneNotes && (
                    <line
                      x1={dX}
                      y1={padTop + 2}
                      x2={dX}
                      y2={padTop + trackH - 2}
                      stroke="rgba(129, 140, 248, 0.22)"
                      strokeWidth="0.8"
                      strokeDasharray="2 3.5"
                    />
                  )}
                  <line
                    x1={mainX}
                    y1={padTop + 2}
                    x2={mainX}
                    y2={padTop + trackH - 2}
                    stroke="var(--track-lane-guide, rgba(148, 163, 184, 0.22))"
                    strokeWidth="0.95"
                  />
                </g>
              );
            })}

            {/* Reference Lines: JLINE (±4.8), APPEAR, SPAWN, DESTROY */}
            {hasContent && (
              <>
                <g>
                  <line
                    x1={4}
                    y1={appearY}
                    x2={svgW - 4}
                    y2={appearY}
                    stroke="#818cf8"
                    strokeWidth="1.1"
                    strokeDasharray="2 3"
                    opacity="0.82"
                  />
                  <text x={5} y={appearY - 3} className="track-marker-label appear">
                    APPEAR
                  </text>
                  <text
                    x={svgW - 5}
                    y={appearY - 3}
                    textAnchor="end"
                    className="track-marker-val appear"
                  >
                    {formatRadius(appearR)}
                  </text>
                </g>

                <g>
                  <line
                    x1={4}
                    y1={spawnY}
                    x2={svgW - 4}
                    y2={spawnY}
                    stroke="#34d399"
                    strokeWidth="1.3"
                    strokeDasharray="4 3"
                    opacity="0.9"
                  />
                  <text x={5} y={spawnY - 3} className="track-marker-label spawn">
                    SPAWN
                  </text>
                  <text
                    x={svgW - 5}
                    y={spawnY - 3}
                    textAnchor="end"
                    className="track-marker-val spawn"
                  >
                    {formatRadius(spawnR)}
                  </text>
                </g>

                {([
                  { key: 'jlNeg', y: jlineNegY, val: -JLINE_RADIUS, merged: destroyOnNegJline },
                  { key: 'jlPos', y: jlinePosY, val: JLINE_RADIUS, merged: destroyOnPosJline },
                ] as const).map((jl) => (
                  <g key={jl.key}>
                    <line
                      x1={4}
                      y1={jl.y}
                      x2={svgW - 4}
                      y2={jl.y}
                      stroke="#fbbf24"
                      strokeWidth={jl.merged ? '1.8' : '1.25'}
                      strokeDasharray={jl.merged ? undefined : '5 3'}
                      opacity="0.88"
                    />
                    {jl.merged && (
                      <line
                        x1={4}
                        y1={jl.y}
                        x2={svgW - 4}
                        y2={jl.y}
                        stroke="#f472b6"
                        strokeWidth="1.8"
                        strokeDasharray="6 4"
                      />
                    )}
                    {jl.merged ? (
                      <>
                        <text
                          x={5}
                          y={clamp(jl.y - 4, padTop + 8, svgH - 16)}
                          className="track-marker-label jline"
                        >
                          JLINE
                        </text>
                        <text
                          x={5}
                          y={clamp(jl.y + 10.5, padTop + 18, svgH - 4)}
                          className="track-marker-label destroy"
                        >
                          DESTROY
                        </text>
                      </>
                    ) : (
                      <text x={5} y={jl.y - 3} className="track-marker-label jline">
                        JLINE
                      </text>
                    )}
                    <text
                      x={svgW - 5}
                      y={jl.merged ? clamp(jl.y - 4, padTop + 8, svgH - 16) : jl.y - 3}
                      textAnchor="end"
                      className={`track-marker-val ${jl.merged ? 'destroy' : 'jline'}`}
                    >
                      {formatRadius(jl.val)}
                    </text>
                  </g>
                ))}

                {!destroyOnPosJline && !destroyOnNegJline && (
                  <g>
                    <line
                      x1={4}
                      y1={destroyY}
                      x2={svgW - 4}
                      y2={destroyY}
                      stroke="#f472b6"
                      strokeWidth="1.8"
                    />
                    <text x={5} y={destroyY - 3} className="track-marker-label destroy">
                      DESTROY
                    </text>
                    <text
                      x={svgW - 5}
                      y={destroyY - 3}
                      textAnchor="end"
                      className="track-marker-val destroy"
                    >
                      {formatRadius(destroyR)}
                    </text>
                  </g>
                )}
              </>
            )}

            {/* Visible-Playfield Symbolic Mini Notes [-5.4, +5.4] + Hit Flashes */}
            <g clipPath="url(#aqClipCorridorInner)">
              {visibleNotes.map((f) => {
                const laneX = slotCenterX(f.slot16);
                const col = f.colorHex ?? getDefaultNoteColor(f.note);

                if (f.destroyed) {
                  if (f.hitFlash <= 0) return null;
                  return (
                    <circle
                      key={`fl-${f.note.id}`}
                      cx={laneX}
                      cy={rToY(f.destroyRadius)}
                      r={4.5 + (1 - f.hitFlash) * 8}
                      fill="none"
                      stroke={col}
                      strokeWidth={1.6 * f.hitFlash}
                      opacity={f.hitFlash * 0.85}
                    />
                  );
                }

                const ny = f.isTouch ? rToY(f.destroyRadius) : rToY(f.headRadius);
                const isOut = f.isBeyondDestroy || f.isBeyondOppositeJline;
                const fade = f.isSpawned ? 1 : isOut ? 0.38 : 0.25 + 0.75 * f.spawnScale;
                const op = clamp(f.alpha * fade, 0.06, 1);
                const dash = !f.isSpawned ? '2.2 2.2' : f.note.isFake ? '2.5 1.8' : undefined;

                if (f.note.kind === 'hold' && !f.isTouch) {
                  const ty = f.tailRadius !== null ? rToY(f.tailRadius) : ny;
                  const pts = buildMiniHexPoints(laneX, ny, ty, 3.8, 2.2, 2.2);
                  return (
                    <g key={`n-${f.note.id}`}>
                      <g clipPath="url(#aqClipOutsideZone)" opacity={clamp(f.alpha * 0.4, 0.08, 0.5)}>
                        <polygon
                          points={pts}
                          fill="var(--note-core-dim, rgba(11,17,32,0.45))"
                          stroke={col}
                          strokeWidth="1.5"
                          strokeDasharray="2.2 2.2"
                          strokeLinejoin="round"
                        />
                      </g>
                      <g clipPath="url(#aqClipActiveZone)" opacity={clamp(f.alpha, 0.08, 1)}>
                        <polygon
                          points={pts}
                          fill="var(--note-core-fill, rgba(11,17,32,0.88))"
                          stroke={col}
                          strokeWidth="1.7"
                          strokeLinejoin="round"
                        />
                      </g>
                      {f.hitFlash > 0 && (
                        <circle
                          cx={laneX}
                          cy={rToY(f.destroyRadius)}
                          r={4.5 + (1 - f.hitFlash) * 8}
                          fill="none"
                          stroke={col}
                          strokeWidth={1.6 * f.hitFlash}
                          opacity={f.hitFlash * 0.85}
                        />
                      )}
                    </g>
                  );
                }

                return (
                  <g key={`n-${f.note.id}`}>
                    {f.note.kind === 'star' ? (
                      <polygon
                        points={buildMiniStarPoints(laneX, ny, 4.9, 2.1)}
                        fill={
                          f.isSpawned
                            ? 'var(--note-core-fill, rgba(11,17,32,0.85))'
                            : 'var(--note-core-dim, rgba(11,17,32,0.4))'
                        }
                        stroke={col}
                        strokeWidth="1.4"
                        strokeDasharray={dash}
                        opacity={op}
                      />
                    ) : f.isTouch ? (
                      <polygon
                        points={`${laneX},${ny - 4.2} ${laneX + 4.2},${ny} ${laneX},${ny + 4.2} ${laneX - 4.2},${ny}`}
                        fill="var(--note-core-fill, rgba(11,17,32,0.82))"
                        stroke={col}
                        strokeWidth="1.4"
                        opacity={op}
                      />
                    ) : f.note.isMine ? (
                      <g transform={`translate(${laneX.toFixed(1)}, ${ny.toFixed(1)})`} opacity={op}>
                        <circle cx={0} cy={0} r={4.0} fill="var(--note-core-fill, rgba(15,23,42,0.9))" stroke={col} strokeWidth="1.4" strokeDasharray={dash ?? '2 1.5'} />
                        <line x1={-2.2} y1={-2.2} x2={2.2} y2={2.2} stroke="#f87171" strokeWidth="1.3" />
                        <line x1={2.2} y1={-2.2} x2={-2.2} y2={2.2} stroke="#f87171" strokeWidth="1.3" />
                      </g>
                    ) : (
                      <circle
                        cx={laneX}
                        cy={ny}
                        r={4.2}
                        fill={
                          f.isSpawned
                            ? 'var(--note-core-fill, rgba(11,17,32,0.88))'
                            : 'var(--note-core-dim, rgba(11,17,32,0.35))'
                        }
                        stroke={col}
                        strokeWidth="1.8"
                        strokeDasharray={dash}
                        opacity={op}
                      />
                    )}
                    {f.hitFlash > 0 && (
                      <circle
                        cx={laneX}
                        cy={rToY(f.destroyRadius)}
                        r={4.5 + (1 - f.hitFlash) * 8}
                        fill="none"
                        stroke={col}
                        strokeWidth={1.6 * f.hitFlash}
                        opacity={f.hitFlash * 0.85}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          </g>
        </svg>

        {/* Scrollbar shown ONLY during zoom/scroll */}
        {hasContent && showScrollbar && maxScroll > 1 && (() => {
          const thumbPct = Math.max(10, Math.min(100, (svgH / contentH) * 100));
          const thumbTopPct = (scrollOffset / maxScroll) * (100 - thumbPct);
          return (
            <div className="note-track-scrollbar" aria-hidden="true">
              <div
                className="note-track-scrollbar-thumb"
                style={{
                  height: `${thumbPct.toFixed(1)}%`,
                  top: `${thumbTopPct.toFixed(1)}%`,
                }}
              />
            </div>
          );
        })()}

        {!hasContent && (
          <div className="note-track-empty-overlay">
            <div className="note-track-empty-box">
              <div className="note-track-empty-title">暂无可预览的谱面音符</div>
              <div className="note-track-empty-sub">
                {emptySubtitle ?? '请在左侧输入语法正确的谱面段落并生成 AQ 变速'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Playback Controls & Speed Rate */}
      <div className="note-track-controls">
        <div className="note-track-time-row">
          <span className="note-time-range">
            {hasContent ? `${playTime.toFixed(2)}s / ${chartBounds.windowEnd.toFixed(2)}s` : '0.00s / 0.00s'}
          </span>
          <span className="note-time-judge">
            {hasContent ? `${totalNoteCount} 音符` : '—'}
          </span>
        </div>

        <div className="note-track-ctrl-row">
          <button
            type="button"
            className={`note-ctrl-play ${isPlaying ? 'playing' : ''}`}
            disabled={!hasDuration}
            onClick={() => {
              if (!hasDuration) return;
              playTap();
              if (!isPlaying && playTime >= chartBounds.windowEnd - 1e-4) setPlayTime(0);
              setIsPlaying((p) => !p);
            }}
            aria-label={isPlaying ? '暂停' : '播放'}
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>

          <button
            type="button"
            className="note-ctrl-icon-btn"
            disabled={!hasContent}
            onClick={() => {
              if (!hasContent) return;
              playTap();
              setPlayTime(0);
              setIsPlaying(hasDuration);
            }}
            aria-label="重播"
          >
            <RotateCcw size={12} />
          </button>

          <div
            ref={scrubberRef}
            className={`note-scrubber-track ${hasDuration ? '' : 'disabled'}`}
            role="slider"
            aria-label="音符流预览进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressRatio * 100)}
            onPointerDown={(e) => {
              if (!hasDuration) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setIsPlaying(false);
              scrubToClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              scrubToClientX(e.clientX);
            }}
          >
            <div className="note-scrubber-rail">
              <div
                className="note-scrubber-fill"
                style={{ width: `${(progressRatio * 100).toFixed(2)}%` }}
              />
              <div
                className="note-scrubber-thumb"
                style={{ left: `${(progressRatio * 100).toFixed(2)}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            className={`note-ctrl-icon-btn ${loop ? 'active' : ''}`}
            onClick={() => {
              playToggle(!loop);
              onLoopChange(!loop);
            }}
            aria-label="切换循环播放"
          >
            <Repeat size={12} />
          </button>
        </div>

        <div className="note-rate-row" role="group" aria-label="预览倍速">
          <span className="note-rate-label">倍速</span>
          <div className="note-rate-pills">
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                className={`note-rate-btn ${playbackRate === rate ? 'active' : ''}`}
                disabled={lockPlaybackRate}
                aria-pressed={playbackRate === rate}
                title={lockPlaybackRate ? '音频播放中，倍速已锁定为 1×' : undefined}
                onClick={() => {
                  if (lockPlaybackRate) return;
                  playTap();
                  onPlaybackRateChange(rate);
                }}
              >
                {rate}×
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
});
