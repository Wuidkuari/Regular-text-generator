import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Repeat,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_DESTROY_RADIUS,
  DEFAULT_SPAWN_RADIUS,
  JLINE_RADIUS,
  MonitorFrameState,
  NoteSimulation,
  PLAYFIELD_VISIBLE_RADIUS,
  ParsedMonitorChart,
  ParsedMonitorNote,
  SPAWN_SCALE_DISTANCE,
  findActiveSlotAtTime,
  simulateMonitorNote,
} from '../core/noteMonitorSim';
import { NumericInput } from './NumericInput';
import { playTap, playToggle } from '../utils/sound';

interface NoteTrackCardProps {
  parsedChart: ParsedMonitorChart;
  slotNotes: ParsedMonitorNote[];
  activeSlotNoteIndex: number;
  baseRingSpeed: number;
  playbackRate: number;
  loop: boolean;
  previewModeToggle?: {
    mode: 'single' | 'all_lanes';
    onChange: (next: 'single' | 'all_lanes') => void;
  };
  onBaseRingSpeedChange: (next: number) => void;
  onPlaybackRateChange: (next: number) => void;
  onLoopChange: (next: boolean) => void;
  onSelectSlotNoteIndex: (index: number) => void;
  onActivePlaybackSlotChange: (range: { start: number; end: number } | null) => void;
}

const LOOP_HOLD_SECONDS = 0.16;
const PLAYBACK_RATES = [0.25, 0.5, 1, 1.5, 2] as const;

function formatRadius(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Math.round(v * 1000) / 1000;
  return String(rounded);
}

function getDefaultNoteColor(note: ParsedMonitorNote): string {
  if (note.isMine) return 'var(--note-mine, #94a3b8)';
  if (note.isBreak) return 'var(--note-break, #fb923c)';
  if (note.isEach) return 'var(--note-each, #facc15)';
  if (note.kind === 'star' || note.kind === 'slide') return 'var(--note-star, #38e8ff)';
  if (note.kind === 'touch' || note.kind === 'touchhold') return 'var(--note-touch, #38bdf8)';
  if (note.kind === 'blockarea') return 'var(--note-block, #a78bfa)';
  return 'var(--note-tap, #f472b6)';
}

function buildStarPoints(cx: number, cy: number, outerR: number, innerR: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

/** Authentic maimai elongated hexagon for Hold notes spanning y1..y2 (regular hexagon when y1 === y2) */
function buildHoldHexPoints(
  cx: number,
  y1: number,
  y2: number,
  halfW: number,
  capH: number,
  minHalfSide = 0
): string {
  const topY = Math.min(y1, y2) - minHalfSide;
  const botY = Math.max(y1, y2) + minHalfSide;
  return [
    `${cx.toFixed(2)},${(topY - capH).toFixed(2)}`,
    `${(cx + halfW).toFixed(2)},${topY.toFixed(2)}`,
    `${(cx + halfW).toFixed(2)},${botY.toFixed(2)}`,
    `${cx.toFixed(2)},${(botY + capH).toFixed(2)}`,
    `${(cx - halfW).toFixed(2)},${botY.toFixed(2)}`,
    `${(cx - halfW).toFixed(2)},${topY.toFixed(2)}`,
  ].join(' ');
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Resolve non-overlapping Y label positions for reference markers (APPEAR / SPAWN / DESTROY)
 * when a wide SV range or long blank prefix compresses the reference lines close together.
 */
function resolveMarkerLabelYs(
  items: Array<{ key: string; lineY: number }>,
  minY: number,
  maxY: number,
  minGap = 13
): Record<string, number> {
  const sorted = items
    .map((it) => ({ ...it, labelY: clamp(it.lineY - 4, minY, maxY) }))
    .sort((a, b) => a.lineY - b.lineY);

  // Forward pass: push overlapping labels downward
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].labelY - sorted[i - 1].labelY < minGap) {
      sorted[i].labelY = sorted[i - 1].labelY + minGap;
    }
  }
  // If pushed past maxY, pull everything up from the bottom
  if (sorted.length > 0 && sorted[sorted.length - 1].labelY > maxY) {
    sorted[sorted.length - 1].labelY = maxY;
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (sorted[i + 1].labelY - sorted[i].labelY < minGap) {
        sorted[i].labelY = sorted[i + 1].labelY - minGap;
      }
    }
  }
  const out: Record<string, number> = {};
  for (const it of sorted) {
    out[it.key] = clamp(it.labelY, minY, maxY);
  }
  return out;
}

const NoteTrackCardInner: React.FC<NoteTrackCardProps> = ({
  parsedChart,
  slotNotes,
  activeSlotNoteIndex,
  baseRingSpeed,
  playbackRate,
  loop,
  previewModeToggle,
  onBaseRingSpeedChange,
  onPlaybackRateChange,
  onLoopChange,
  onSelectSlotNoteIndex,
  onActivePlaybackSlotChange,
}) => {
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playTime, setPlayTime] = useState<number>(0);
  const [trackZoom, setTrackZoom] = useState<number>(1);
  const [trackScrollTop, setTrackScrollTop] = useState<number>(0);
  const [showScrollbar, setShowScrollbar] = useState<boolean>(false);
  const scrollbarTimerRef = useRef<number>(0);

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

  const stageRef = useRef<HTMLDivElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 190, h: 480 });
  const zoomStateRef = useRef({ zoom: 1, scrollTop: 0, h: 480, hasNote: false, maxZoom: 24 });
  const userAdjustedViewRef = useRef<boolean>(false);

  const selectedNote: ParsedMonitorNote | null =
    slotNotes.length > 0 && activeSlotNoteIndex >= 0 && activeSlotNoteIndex < slotNotes.length
      ? slotNotes[activeSlotNoteIndex]
      : null;

  const sim: NoteSimulation | null = useMemo(() => {
    if (!selectedNote) return null;
    return simulateMonitorNote(parsedChart, selectedNote, baseRingSpeed);
  }, [parsedChart, selectedNote, baseRingSpeed]);

  const handleCommitRingSpeed = (next: number) => {
    onBaseRingSpeedChange(clamp(next, 0.5, 20));
  };

  /**
   * Compute dynamic zoom bounds:
   * - minZoom = 1 always displays the entire reachable trajectory (at least [-5.4, +5.4]).
   * - maxZoom is anchored to [APPEAR, DESTROY] rather than total reachable range, guaranteeing
   *   users can always zoom in past [APPEAR, DESTROY] filling 100% of the track height.
   */
  const computeDynamicMaxZoom = useCallback(
    (simMinR: number, simMaxR: number, appR: number, spR: number, dsR: number): number => {
      const totalSpan = Math.max(1e-3, simMaxR - simMinR);
      const focusLo = Math.min(appR, spR, dsR);
      const focusHi = Math.max(appR, spR, dsR);
      const focusSpan = Math.max(0.5, focusHi - focusLo);
      const focusFullZoom = totalSpan / focusSpan;
      return Math.max(12, focusFullZoom * 2.5);
    },
    []
  );

  const computeDefaultFocusView = useCallback(
    (
      simMinR: number,
      simMaxR: number,
      appR: number,
      spR: number,
      dsR: number,
      viewH: number,
      isSlide = false
    ) => {
      const pad = 24;
      const baseTrackH = Math.max(120, viewH - pad * 2);
      const totalSpan = Math.max(1e-3, simMaxR - simMinR);
      const focusLo = isSlide ? 0 : Math.min(appR, spR, dsR);
      const focusHi = isSlide ? 1 : Math.max(appR, spR, dsR);
      const focusSpan = Math.max(isSlide ? 1 : 0.5, focusHi - focusLo);
      const margin = isSlide ? 0.14 : Math.max(0.45, focusSpan * 0.12);
      const targetLo = Math.max(simMinR, focusLo - margin);
      const targetHi = Math.min(simMaxR, focusHi + margin);
      const targetSpan = Math.max(1e-3, targetHi - targetLo);
      const maxZoom = computeDynamicMaxZoom(simMinR, simMaxR, appR, spR, dsR);
      const zoom = clamp(totalSpan / targetSpan, 1, maxZoom);
      const effZoom = zoom < 1.03 ? 1 : zoom;
      const maxSc = Math.max(0, baseTrackH * effZoom + pad * 2 - viewH);
      const rawScroll = ((targetLo - simMinR) / totalSpan) * (baseTrackH * effZoom);
      return { zoom: effZoom, scroll: effZoom <= 1 ? 0 : clamp(rawScroll, 0, maxSc) };
    },
    [computeDynamicMaxZoom]
  );

  const dynamicMaxZoom = useMemo(() => {
    if (!sim) return 24;
    return computeDynamicMaxZoom(
      sim.minRadius,
      sim.maxRadius,
      sim.appearRadius,
      sim.spawnRadius,
      sim.destroyRadius
    );
  }, [sim, computeDynamicMaxZoom]);

  // Track previous selected note identity to auto-restart animation & frame [APPEAR, DESTROY] with margin
  const prevNoteKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sim) {
      prevNoteKeyRef.current = null;
      userAdjustedViewRef.current = false;
      setIsPlaying(false);
      setPlayTime(0);
      setTrackZoom(1);
      setTrackScrollTop(0);
      setShowScrollbar(false);
      return;
    }
    const key = `${sim.note.slotIndex}:${sim.note.index}:${sim.note.rawText}:${sim.note.charStart}`;
    if (prevNoteKeyRef.current !== key) {
      prevNoteKeyRef.current = key;
      userAdjustedViewRef.current = false;
      setPlayTime(sim.windowStart);
      setIsPlaying(sim.windowEnd > sim.windowStart + 1e-6);
      const v = computeDefaultFocusView(
        sim.minRadius,
        sim.maxRadius,
        sim.appearRadius,
        sim.spawnRadius,
        sim.destroyRadius,
        stageSize.h,
        sim.note.kind === 'slide'
      );
      setTrackZoom(v.zoom);
      setTrackScrollTop(v.scroll);
      setShowScrollbar(false);
    } else {
      setPlayTime((prev) => clamp(prev, sim.windowStart, sim.windowEnd));
      if (!userAdjustedViewRef.current) {
        const v = computeDefaultFocusView(
          sim.minRadius,
          sim.maxRadius,
          sim.appearRadius,
          sim.spawnRadius,
          sim.destroyRadius,
          stageSize.h,
          sim.note.kind === 'slide'
        );
        setTrackZoom(v.zoom);
        setTrackScrollTop(v.scroll);
      }
    }
  }, [sim, stageSize.h, computeDefaultFocusView]);

  // Ctrl+Wheel vertical-only zoom (anchored at cursor Y) & plain Wheel vertical scroll when zoomed
  zoomStateRef.current = {
    zoom: trackZoom,
    scrollTop: trackScrollTop,
    h: stageSize.h,
    hasNote: Boolean(selectedNote),
    maxZoom: dynamicMaxZoom,
  };

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const { zoom, scrollTop, h, hasNote, maxZoom } = zoomStateRef.current;
      if (!hasNote) return;
      const pad = 24;
      const baseTrackH = Math.max(120, h - pad * 2);

      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const localY = clamp(e.clientY - rect.top, 0, h);
        const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
        let nextZoom = clamp(zoom * factor, 1, maxZoom);
        if (nextZoom < 1.03) nextZoom = 1;
        if (Math.abs(nextZoom - zoom) < 1e-6) return;
        userAdjustedViewRef.current = true;
        const curMaxScroll = Math.max(0, baseTrackH * zoom + pad * 2 - h);
        const clampedCurScroll = clamp(scrollTop, 0, curMaxScroll);
        const anchorBaseY = (clampedCurScroll + localY - pad) / zoom;
        const nextMaxScroll = Math.max(0, baseTrackH * nextZoom + pad * 2 - h);
        const nextScroll =
          nextZoom <= 1
            ? 0
            : clamp(anchorBaseY * nextZoom - (localY - pad), 0, nextMaxScroll);
        setTrackZoom(nextZoom);
        setTrackScrollTop(nextScroll);
        flashScrollbar();
      } else if (zoom > 1.01) {
        e.preventDefault();
        userAdjustedViewRef.current = true;
        const maxScroll = Math.max(0, baseTrackH * zoom + pad * 2 - h);
        const nextScroll = clamp(scrollTop + e.deltaY * 0.85, 0, maxScroll);
        setTrackScrollTop(nextScroll);
        flashScrollbar();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [flashScrollbar]);

  // Responsive SVG dimensions so note glyphs remain perfectly circular
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(140, Math.round(rect.width));
      const h = Math.max(260, Math.round(rect.height));
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Playback RAF loop across full chart observation window [windowStart, windowEnd] scaled by playbackRate
  const holdTimerRef = useRef<number>(0);
  useEffect(() => {
    if (!isPlaying || !sim || sim.windowEnd <= sim.windowStart + 1e-6) return;
    let rafId = 0;
    let lastTs = performance.now();
    holdTimerRef.current = 0;

    const tick = (nowTs: number) => {
      const realDt = Math.min(0.05, Math.max(0, (nowTs - lastTs) / 1000));
      lastTs = nowTs;
      const dt = realDt * playbackRate;

      setPlayTime((prev) => {
        if (prev >= sim.windowEnd - 1e-6) {
          if (!loop) {
            setIsPlaying(false);
            return sim.windowEnd;
          }
          holdTimerRef.current += realDt;
          if (holdTimerRef.current >= LOOP_HOLD_SECONDS) {
            holdTimerRef.current = 0;
            return sim.windowStart;
          }
          return sim.windowEnd;
        }
        const next = prev + dt;
        if (next >= sim.windowEnd) {
          holdTimerRef.current = 0;
          if (!loop) {
            setIsPlaying(false);
          }
          return sim.windowEnd;
        }
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, sim, loop, playbackRate]);

  // Sync active playback slot to OutputCard (deduplicated so it only emits on slot changes)
  const lastEmittedSlotRef = useRef<string>('null');
  const activeSlot = useMemo(() => {
    if (!sim || sim.windowEnd <= sim.windowStart + 1e-6) return null;
    return findActiveSlotAtTime(parsedChart.slots, sim.note.streamIndex, playTime);
  }, [sim, parsedChart.slots, playTime]);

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

  const frame: MonitorFrameState | null = useMemo(() => {
    if (!sim) return null;
    return sim.evaluateAt(playTime);
  }, [sim, playTime]);

  // Compute trailing motion ghosts (5 recent instants before current playTime, while note is alive)
  const motionTrail = useMemo(() => {
    if (!sim || !frame || frame.destroyed) return [];
    const isTouch =
      sim.note.kind === 'touch' ||
      sim.note.kind === 'touchhold' ||
      sim.note.kind === 'blockarea';
    if (isTouch) return [];
    const span = Math.max(0.05, sim.windowEnd - sim.windowStart);
    const step = Math.min(0.022, span / 28);
    const pts: Array<{ radius: number; opacity: number }> = [];
    for (let k = 1; k <= 5; k++) {
      const t = playTime - step * k;
      if (t < sim.windowStart) break;
      const st = sim.evaluateAt(t);
      if (st.destroyed) continue;
      const fade = st.isSpawned ? 1 : 0.28 + 0.72 * st.spawnScale;
      pts.push({
        radius: st.displayRadius,
        opacity: (1 - k / 6) * 0.26 * st.alpha * fade,
      });
    }
    return pts;
  }, [sim, frame, playTime]);

  // Scrubbing handler across full chart duration [windowStart, windowEnd]
  const scrubToClientX = useCallback(
    (clientX: number) => {
      if (!sim || !scrubberRef.current) return;
      const rect = scrubberRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const span = Math.max(0, sim.windowEnd - sim.windowStart);
      setPlayTime(sim.windowStart + ratio * span);
    },
    [sim]
  );

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sim || sim.windowEnd <= sim.windowStart + 1e-6) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsPlaying(false);
    scrubToClientX(e.clientX);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    scrubToClientX(e.clientX);
  };

  const handleTogglePlay = useCallback(() => {
    if (!sim || sim.windowEnd <= sim.windowStart + 1e-6) return;
    playTap();
    if (!isPlaying && playTime >= sim.windowEnd - 1e-4) {
      setPlayTime(sim.windowStart);
    }
    setIsPlaying((p) => !p);
  }, [sim, isPlaying, playTime]);

  useEffect(() => {
    const onSpaceToggle = (ev: Event) => {
      if (ev.defaultPrevented) return;
      if (!sim || sim.windowEnd <= sim.windowStart + 1e-6) return;
      ev.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('rtg:space-toggle-play', onSpaceToggle);
    return () => window.removeEventListener('rtg:space-toggle-play', onSpaceToggle);
  }, [sim, handleTogglePlay]);

  const handleRestart = () => {
    if (!sim) return;
    playTap();
    setPlayTime(sim.windowStart);
    setIsPlaying(sim.windowEnd > sim.windowStart + 1e-6);
  };

  const handleStepSlotNote = (delta: number) => {
    if (slotNotes.length <= 1) return;
    playTap();
    const next = (activeSlotNoteIndex + delta + slotNotes.length) % slotNotes.length;
    onSelectSlotNoteIndex(next);
  };

  // SVG Coordinate System (vertical-only zoom: laneW & note glyph sizes stay constant)
  const svgW = stageSize.w;
  const svgH = stageSize.h;
  const padTop = 24;
  const padBottom = 24;
  const trackH = Math.max(120, svgH - padTop - padBottom);
  const virtualTrackH = trackH * trackZoom;
  const contentH = padTop + virtualTrackH + padBottom;
  const maxScroll = Math.max(0, contentH - svgH);
  const scrollOffset = clamp(trackScrollTop, 0, maxScroll);
  const cx = svgW * 0.5;
  const laneW = Math.min(54, Math.max(38, svgW * 0.3));

  const isTouchNote = Boolean(
    sim &&
      (sim.note.kind === 'touch' ||
        sim.note.kind === 'touchhold' ||
        sim.note.kind === 'blockarea')
  );
  const isSlideNote = Boolean(sim && sim.note.kind === 'slide');

  const defaultAppearR = DEFAULT_SPAWN_RADIUS - SPAWN_SCALE_DISTANCE; // -1.275
  const minR = sim ? sim.minRadius : -PLAYFIELD_VISIBLE_RADIUS - 0.5;
  const maxR = sim ? sim.maxRadius : PLAYFIELD_VISIBLE_RADIUS + 0.5;
  const appearR = sim ? sim.appearRadius : defaultAppearR;
  const spawnR = sim ? sim.spawnRadius : DEFAULT_SPAWN_RADIUS;
  const destroyR = sim ? sim.destroyRadius : DEFAULT_DESTROY_RADIUS;
  const pathDir = Math.abs(destroyR - spawnR) <= 1e-6 ? 1 : Math.sign(destroyR - spawnR);

  const rToY = (r: number): number => {
    const span = Math.max(1e-4, maxR - minR);
    const ratio = (r - minR) / span;
    return padTop + ratio * virtualTrackH - scrollOffset;
  };

  const appearY = rToY(appearR);
  const spawnY = rToY(spawnR);
  const destroyY = rToY(destroyR);
  const jlineNegY = rToY(-JLINE_RADIUS);
  const jlinePosY = rToY(JLINE_RADIUS);
  const destroyOnPosJline = Math.abs(destroyR - JLINE_RADIUS) <= 1e-3;
  const destroyOnNegJline = Math.abs(destroyR + JLINE_RADIUS) <= 1e-3;

  // De-overlap JLINE / APPEAR / SPAWN / DESTROY text labels cleanly when compressed
  const markerLabelInputs: Array<{ key: string; lineY: number }> = [
    { key: 'jlineNeg', lineY: jlineNegY },
    { key: 'appear', lineY: appearY },
    { key: 'spawn', lineY: spawnY },
    { key: 'jlinePos', lineY: jlinePosY },
  ];
  if (!destroyOnPosJline && !destroyOnNegJline) {
    markerLabelInputs.push({ key: 'destroy', lineY: destroyY });
  }
  const labelYs = resolveMarkerLabelYs(markerLabelInputs, 14, svgH - 6, 13);

  // Bright primary playfield region: actual visible screen span [-PLAYFIELD_VISIBLE_RADIUS, +PLAYFIELD_VISIBLE_RADIUS] (-5.4..+5.4)
  const screenZoneTop = Math.min(rToY(-PLAYFIELD_VISIBLE_RADIUS), rToY(PLAYFIELD_VISIBLE_RADIUS));
  const screenZoneBottom = Math.max(rToY(-PLAYFIELD_VISIBLE_RADIUS), rToY(PLAYFIELD_VISIBLE_RADIUS));
  const screenZoneH = Math.max(0, screenZoneBottom - screenZoneTop);
  const fadeZoneTop = Math.min(appearY, spawnY);
  const fadeZoneH = Math.max(0, Math.abs(spawnY - appearY));

  // Solid-rendering clip zone for Hold notes:
  // Rewind (or Once before first SPAWN cross): [SPAWN, DESTROY]
  // Once after first SPAWN cross: [opposite JLINE, DESTROY]
  const solidStartR =
    sim && sim.spawnMode === 'Once' && frame?.hasEverCrossedSpawn
      ? -pathDir * JLINE_RADIUS
      : spawnR;
  const solidZoneTop = Math.min(rToY(solidStartR), destroyY);
  const solidZoneBottom = Math.max(rToY(solidStartR), destroyY);

  // Trajectory span covered by live samples inside the observation window
  const trajBounds = useMemo(() => {
    if (!sim || isTouchNote || sim.samples.length === 0) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of sim.samples) {
      if (s.destroyed) continue;
      if (s.displayRadius < lo) lo = s.displayRadius;
      if (s.displayRadius > hi) hi = s.displayRadius;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    return { lo, hi };
  }, [sim, isTouchNote]);

  // Scrubber progress, alive span, and judge tick ratio across full output chart duration
  const hasDuration = Boolean(sim && sim.windowEnd > sim.windowStart + 1e-6);
  const timeSpan = hasDuration && sim ? sim.windowEnd - sim.windowStart : 1;
  const progressRatio =
    hasDuration && sim ? clamp((playTime - sim.windowStart) / timeSpan, 0, 1) : 0;
  const judgeRatio =
    hasDuration && sim ? clamp((sim.judgeTime - sim.windowStart) / timeSpan, 0, 1) : 0;
  const aliveStartRatio =
    hasDuration && sim ? clamp((sim.appearanceTime - sim.windowStart) / timeSpan, 0, 1) : 0;
  const aliveEndRatio =
    hasDuration && sim ? clamp((sim.destroyTime - sim.windowStart) / timeSpan, 0, 1) : 0;

  // Visual note styling (strict SV/HS motion + dashed->solid fade across [APPEAR, SPAWN])
  const noteColor =
    frame && selectedNote
      ? frame.colorHex ?? getDefaultNoteColor(selectedNote)
      : '#f472b6';

  const noteY = frame && !isTouchNote ? rToY(frame.displayRadius) : cx;
  const isSlideOutOfBounds = Boolean(
    isSlideNote && frame && !frame.destroyed && (frame.displayRadius < -1e-4 || frame.displayRadius > 1 + 1e-4)
  );
  const clampedSlideStarY =
    isSlideNote && frame ? rToY(clamp(frame.displayRadius, 0, 1)) : noteY;
  const tailY =
    frame && !isTouchNote && frame.tailRadius !== null ? rToY(frame.tailRadius) : null;

  const baseNoteR = 12;
  const visualScaleX = frame ? clamp(frame.sizeX, 0.14, 2.8) : 1;
  const visualScaleY = frame ? clamp(frame.sizeY, 0.14, 2.8) : 1;

  // Dashed outside solid zone: fade across [APPEAR, SPAWN] before SPAWN, or faded dashed beyond DESTROY / opposite JLINE
  // (In Slide mode, the slidestar itself clamps to [0, 1] and stays solid once started, while out-of-bounds motion is shown by the virtual light dot)
  const isOutBeyond = Boolean(
    !isSlideNote && frame && (frame.isBeyondDestroy || frame.isBeyondOppositeJline)
  );
  const noteFadeFactor = frame
    ? isSlideNote
      ? frame.hasEverCrossedSpawn
        ? 1
        : 0.32
      : frame.isSpawned
      ? 1
      : isOutBeyond
      ? 0.42
      : 0.26 + 0.74 * frame.spawnScale
    : 1;
  const visualOpacity =
    frame && !frame.destroyed ? clamp(frame.alpha * noteFadeFactor, 0.06, 1) : 0;

  const preSpawnDash =
    frame && !isSlideNote && !frame.isSpawned
      ? isOutBeyond
        ? '3.5 3.5'
        : `${(3.2 + 6.3 * frame.spawnScale).toFixed(1)} ${(4.0 - 3.2 * frame.spawnScale).toFixed(1)}`
      : isSlideNote && frame && !frame.hasEverCrossedSpawn
      ? '3.5 3.5'
      : undefined;

  const ringStrokeDash = selectedNote?.isFake
    ? '4 2.5'
    : preSpawnDash;

  // Head & Hold-tail judgement hit flash halos at DESTROY (0..0.16s after judgeTime / destroyTime)
  const headHitAge = frame && sim ? frame.time - sim.judgeTime : -1;
  const headHitFlash =
    frame && headHitAge >= 0 && headHitAge <= 0.16 ? 1 - headHitAge / 0.16 : 0;
  const hasSeparateTailJudge = Boolean(
    sim && sim.note.kind === 'hold' && sim.destroyTime > sim.judgeTime + 1e-4
  );
  const tailHitAge =
    hasSeparateTailJudge && frame && sim ? frame.time - sim.destroyTime : -1;
  const tailHitFlash =
    hasSeparateTailJudge && frame && tailHitAge >= 0 && tailHitAge <= 0.16
      ? 1 - tailHitAge / 0.16
      : 0;

  // Active effect chips
  const activeEffectChips = useMemo(() => {
    if (!sim || !frame) return [];
    const chips: Array<{ key: string; label: string; color?: string }> = [];
    if (sim.hasCustomEffects.hs) {
      chips.push({ key: 'hs', label: `HS ${formatRadius(sim.hsMultiplier)}×` });
    }
    if (sim.hasCustomEffects.spawn) {
      chips.push({ key: 'spawn', label: `SPAWN ${formatRadius(sim.spawnRadius)}` });
    }
    if (sim.hasCustomEffects.destroy) {
      chips.push({ key: 'destroy', label: `DEST ${formatRadius(sim.destroyRadius)}` });
    }
    if (sim.spawnMode === 'Once') {
      chips.push({ key: 'mode', label: 'Once' });
    }
    if (sim.hasCustomEffects.bounce) {
      chips.push({ key: 'bounce', label: `BOUNCE ${formatRadius(sim.bounceDuration)}s` });
    }
    if (sim.hasCustomEffects.size) {
      const sLabel =
        Math.abs(frame.sizeX - frame.sizeY) < 0.01
          ? `SIZE ${frame.sizeX.toFixed(2)}`
          : `SIZE ${frame.sizeX.toFixed(1)}×${frame.sizeY.toFixed(1)}`;
      chips.push({ key: 'size', label: sLabel });
    }
    if (sim.hasCustomEffects.alpha) {
      chips.push({ key: 'alpha', label: `α ${frame.alpha.toFixed(2)}` });
    }
    if (sim.hasCustomEffects.angle) {
      chips.push({ key: 'angle', label: `∠ ${Math.round(frame.angle)}°` });
    }
    if (sim.hasCustomEffects.color && frame.colorHex) {
      chips.push({ key: 'color', label: frame.colorHex.toUpperCase(), color: frame.colorHex });
    }
    if (sim.note.isFake) {
      chips.push({ key: 'fake', label: 'FAKE' });
    }
    return chips;
  }, [sim, frame]);

  return (
    <aside className="panel-card note-track-card" aria-label="音符流预览">
      {/* Header */}
      <div className="note-track-header">
        <div className="note-track-title-group">
          <div className="panel-eyebrow">MONITOR</div>
          <h2 className="panel-title">音符流预览</h2>
        </div>

        {/* Same-slot multi-note switcher (ONLY shown when current slot has >1 note) */}
        {slotNotes.length > 1 && (
          <div className="note-track-nav" title="切换当前槽位内的音符">
            <button
              type="button"
              className="note-nav-btn"
              title="同槽位上一个音符"
              aria-label="上一个音符"
              onClick={() => handleStepSlotNote(-1)}
            >
              <ChevronLeft size={13} />
            </button>
            <span className="note-nav-counter">
              {activeSlotNoteIndex + 1}/{slotNotes.length}
            </span>
            <button
              type="button"
              className="note-nav-btn"
              title="同槽位下一个音符"
              aria-label="下一个音符"
              onClick={() => handleStepSlotNote(1)}
            >
              <ChevronRight size={13} />
            </button>
          </div>
        )}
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

      {/* Selected Note Pill & Ring Speed Setting */}
      <div className="note-track-meta">
        <span
          className={`note-badge-pill ${selectedNote ? 'active' : ''}`}
          title={selectedNote ? `当前预览音符：${selectedNote.rawText}` : '未选中音符'}
        >
          {selectedNote ? (
            <>
              <span
                className="note-badge-dot"
                style={{ backgroundColor: noteColor }}
              />
              <span className="note-badge-text">{selectedNote.displayLabel}</span>
            </>
          ) : (
            <span className="note-badge-text">未选中</span>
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
            onCommit={handleCommitRingSpeed}
          />
        </div>
      </div>

      {/* Vertical Track Canvas */}
      <div className="note-track-stage" ref={stageRef}>
        <svg
          className="note-track-svg"
          width="100%"
          height="100%"
          viewBox={`0 0 ${svgW} ${svgH}`}
          aria-label="音符纵向轨道"
        >
          <defs>
            <linearGradient id="trackLaneGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--track-lane-stop-a, rgba(11, 17, 32, 0.72))" />
              <stop offset="50%" stopColor="var(--track-lane-stop-b, rgba(13, 20, 36, 0.86))" />
              <stop offset="100%" stopColor="var(--track-lane-stop-a, rgba(11, 17, 32, 0.74))" />
            </linearGradient>
            <linearGradient id="activeZoneGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--track-active-top, rgba(52, 211, 153, 0.24))" />
              <stop offset="48%" stopColor="var(--track-active-mid, rgba(56, 232, 255, 0.19))" />
              <stop offset="100%" stopColor="var(--track-active-bot, rgba(244, 114, 182, 0.25))" />
            </linearGradient>
            <linearGradient id="appearFadeGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(129, 140, 248, 0.035)" />
              <stop offset="100%" stopColor="rgba(52, 211, 153, 0.065)" />
            </linearGradient>
            <clipPath id="clipNoteLaneInner">
              <rect
                x={cx - laneW / 2 + 1}
                y={Math.max(0, padTop - scrollOffset) + 1}
                width={Math.max(0, laneW - 2)}
                height={Math.max(
                  0,
                  Math.min(svgH, padTop + virtualTrackH - scrollOffset) -
                    Math.max(0, padTop - scrollOffset) -
                    2
                )}
                rx={trackZoom > 1.01 ? 0 : 9}
                ry={trackZoom > 1.01 ? 0 : 9}
              />
            </clipPath>
            <clipPath id="clipTrackActiveZone">
              <rect
                x={0}
                y={clamp(solidZoneTop, 0, svgH)}
                width={svgW}
                height={Math.max(
                  0,
                  clamp(solidZoneBottom, 0, svgH) - clamp(solidZoneTop, 0, svgH)
                )}
              />
            </clipPath>
            <clipPath id="clipTrackOutsideZone">
              <rect x={0} y={0} width={svgW} height={clamp(solidZoneTop, 0, svgH)} />
              <rect
                x={0}
                y={clamp(solidZoneBottom, 0, svgH)}
                width={svgW}
                height={Math.max(0, svgH - clamp(solidZoneBottom, 0, svgH))}
              />
            </clipPath>
            <filter id="destroyGlow" x="-30%" y="-60%" width="160%" height="220%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="noteGlow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {!isTouchNote ? (
            <>
              {/* Lane background corridor (extends smoothly across viewport when zoomed) */}
              <rect
                x={cx - laneW / 2}
                y={Math.max(0, padTop - scrollOffset)}
                width={laneW}
                height={Math.max(
                  0,
                  Math.min(svgH, padTop + virtualTrackH - scrollOffset) -
                    Math.max(0, padTop - scrollOffset)
                )}
                rx={trackZoom > 1.01 ? 0 : 10}
                fill="url(#trackLaneGrad)"
                stroke="var(--track-lane-stroke, rgba(148, 163, 184, 0.14))"
                strokeWidth="1"
              />

              {/* 3-Layer Harmonized Region Highlights (clipped strictly inside lane corridor) */}
              <g clipPath="url(#clipNoteLaneInner)">
                {selectedNote && isSlideNote ? (
                  (() => {
                    const y0 = rToY(0);
                    const y1 = rToY(1);
                    const sTop = clamp(Math.min(y0, y1), 0, svgH);
                    const sBot = clamp(Math.max(y0, y1), 0, svgH);
                    const chevrons: Array<{ y: number; passed: boolean }> = [];
                    const stepPx = 20;
                    const firstIdx = Math.max(0, Math.floor((Math.max(y0, 0) - y0) / stepPx));
                    const lastIdx = Math.ceil((Math.min(y1, svgH) - y0) / stepPx);
                    const starBoundaryY = frame && !frame.destroyed ? clampedSlideStarY : y0;
                    for (let idx = firstIdx; idx <= lastIdx; idx++) {
                      const cy = y0 + idx * stepPx + 10;
                      if (cy >= y0 + 6 && cy <= y1 - 6 && cy >= -16 && cy <= svgH + 16) {
                        chevrons.push({
                          y: cy,
                          passed: Boolean(
                            frame && !frame.destroyed && frame.hasEverCrossedSpawn && cy < starBoundaryY - 2
                          ),
                        });
                      }
                    }
                    const halfChev = Math.max(13, laneW * 0.42);
                    const chevThick = 7.4;
                    const tipDrop = 9.2;
                    const slideTrackColor = selectedNote.isBreak
                      ? '#fb923c'
                      : selectedNote.isEach
                      ? '#facc15'
                      : '#38e8ff';
                    const slideStrokeHi = selectedNote.isBreak
                      ? '#fed7aa'
                      : selectedNote.isEach
                      ? '#fef08a'
                      : '#a5f3fc';
                    return sBot > sTop + 0.5 ? (
                      <g>
                        {/* Soft luminous Slide corridor wash */}
                        <rect
                          x={cx - laneW / 2 + 1}
                          y={sTop}
                          width={laneW - 2}
                          height={sBot - sTop}
                          fill={
                            selectedNote.isBreak
                              ? 'rgba(251, 146, 60, 0.09)'
                              : selectedNote.isEach
                              ? 'rgba(250, 204, 21, 0.085)'
                              : 'rgba(56, 232, 255, 0.085)'
                          }
                        />
                        {/* Authentic maimai-style bold filled chevron arrowheads pointing HEAD (0) -> TAIL (1) */}
                        {chevrons.map((ch, idx) => {
                          const topWingY = ch.y - tipDrop * 0.5 - chevThick * 0.5;
                          const topNotchY = ch.y + tipDrop * 0.5 - chevThick * 0.5;
                          const botTipY = ch.y + tipDrop * 0.5 + chevThick * 0.5;
                          const botWingY = ch.y - tipDrop * 0.5 + chevThick * 0.5;
                          const pts = [
                            `${(cx - halfChev).toFixed(1)},${topWingY.toFixed(1)}`,
                            `${cx.toFixed(1)},${topNotchY.toFixed(1)}`,
                            `${(cx + halfChev).toFixed(1)},${topWingY.toFixed(1)}`,
                            `${(cx + halfChev).toFixed(1)},${botWingY.toFixed(1)}`,
                            `${cx.toFixed(1)},${botTipY.toFixed(1)}`,
                            `${(cx - halfChev).toFixed(1)},${botWingY.toFixed(1)}`,
                          ].join(' ');
                          return (
                            <polygon
                              key={`chev-${idx}`}
                              points={pts}
                              fill={slideTrackColor}
                              fillOpacity={ch.passed ? 0.07 : 0.36}
                              stroke={slideStrokeHi}
                              strokeWidth={ch.passed ? '0.8' : '1.3'}
                              strokeOpacity={ch.passed ? 0.14 : 0.78}
                              strokeLinejoin="round"
                            />
                          );
                        })}
                      </g>
                    ) : null;
                  })()
                ) : (
                  <>
                {selectedNote && screenZoneH > 0.5 && (() => {
                  const top = clamp(screenZoneTop, 0, svgH);
                  const bot = clamp(screenZoneBottom, 0, svgH);
                  return bot > top ? (
                    <g>
                      <rect
                        x={cx - laneW / 2 + 1}
                        y={top}
                        width={laneW - 2}
                        height={bot - top}
                        fill="rgba(56, 189, 248, 0.065)"
                      />
                      <line
                        x1={cx - laneW / 2 + 0.5}
                        y1={top}
                        x2={cx - laneW / 2 + 0.5}
                        y2={bot}
                        stroke="rgba(148, 163, 184, 0.25)"
                        strokeWidth="1"
                      />
                      <line
                        x1={cx + laneW / 2 - 0.5}
                        y1={top}
                        x2={cx + laneW / 2 - 0.5}
                        y2={bot}
                        stroke="rgba(148, 163, 184, 0.25)"
                        strokeWidth="1"
                      />
                    </g>
                  ) : null;
                })()}
                {selectedNote && fadeZoneH > 0.5 && (() => {
                  const top = clamp(fadeZoneTop, 0, svgH);
                  const bot = clamp(fadeZoneTop + fadeZoneH, 0, svgH);
                  return bot > top ? (
                    <rect
                      x={cx - laneW / 2 + 1}
                      y={top}
                      width={laneW - 2}
                      height={bot - top}
                      fill="rgba(129, 140, 248, 0.14)"
                    />
                  ) : null;
                })()}
                {selectedNote && (() => {
                  const spTop = clamp(Math.min(spawnY, destroyY), 0, svgH);
                  const spBot = clamp(Math.max(spawnY, destroyY), 0, svgH);
                  return spBot > spTop + 0.5 ? (
                    <g>
                      <rect
                        x={cx - laneW / 2 + 1}
                        y={spTop}
                        width={laneW - 2}
                        height={spBot - spTop}
                        fill="url(#activeZoneGrad)"
                      />
                      <line
                        x1={cx - laneW / 2 + 0.5}
                        y1={spTop}
                        x2={cx - laneW / 2 + 0.5}
                        y2={spBot}
                        stroke="rgba(103, 232, 249, 0.62)"
                        strokeWidth="1.4"
                      />
                      <line
                        x1={cx + laneW / 2 - 0.5}
                        y1={spTop}
                        x2={cx + laneW / 2 - 0.5}
                        y2={spBot}
                        stroke="rgba(103, 232, 249, 0.62)"
                        strokeWidth="1.4"
                      />
                    </g>
                  ) : null;
                })()}
                  </>
                )}
              </g>

              {/* Vertical center axis rail */}
              <line
                x1={cx}
                y1={padTop + 4}
                x2={cx}
                y2={padTop + trackH - 4}
                stroke="rgba(148, 163, 184, 0.2)"
                strokeWidth="1"
                strokeDasharray="3 4"
              />

              {/* Swept trajectory footprint on center rail */}
              {selectedNote && trajBounds && (
                <line
                  x1={cx}
                  y1={rToY(trajBounds.lo)}
                  x2={cx}
                  y2={rToY(trajBounds.hi)}
                  stroke="rgba(56, 232, 255, 0.34)"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              )}

              {/* Reference lines: Slide HEAD (0) & TAIL (1), or radial APPEAR / SPAWN / JLINE / DESTROY */}
              {selectedNote && isSlideNote && (() => {
                const headY = rToY(0);
                const endY = rToY(1);
                const slideLbls = resolveMarkerLabelYs(
                  [
                    { key: 'head', lineY: headY },
                    { key: 'tail', lineY: endY },
                  ],
                  14,
                  svgH - 6,
                  14
                );
                return (
                  <>
                    <g className="track-marker-spawn">
                      <line
                        x1={6}
                        y1={headY}
                        x2={svgW - 6}
                        y2={headY}
                        stroke="#38e8ff"
                        strokeWidth="1.6"
                        strokeDasharray="4 3"
                        opacity="0.92"
                      />
                      <circle cx={cx - laneW / 2} cy={headY} r="2.8" fill="#38e8ff" />
                      <circle cx={cx + laneW / 2} cy={headY} r="2.8" fill="#38e8ff" />
                      <text x={7} y={slideLbls.head} className="track-marker-label spawn">
                        HEAD
                      </text>
                      <text x={svgW - 7} y={slideLbls.head} textAnchor="end" className="track-marker-val spawn">
                        0
                      </text>
                    </g>
                    <g className="track-marker-destroy">
                      <line
                        x1={6}
                        y1={endY}
                        x2={svgW - 6}
                        y2={endY}
                        stroke="#f472b6"
                        strokeWidth="2"
                        filter="url(#destroyGlow)"
                      />
                      <polygon
                        points={`${cx - laneW / 2 - 4},${endY} ${cx - laneW / 2},${endY - 3.5} ${cx - laneW / 2 + 4},${endY} ${cx - laneW / 2},${endY + 3.5}`}
                        fill="#f472b6"
                      />
                      <polygon
                        points={`${cx + laneW / 2 - 4},${endY} ${cx + laneW / 2},${endY - 3.5} ${cx + laneW / 2 + 4},${endY} ${cx + laneW / 2},${endY + 3.5}`}
                        fill="#f472b6"
                      />
                      <text x={7} y={slideLbls.tail} className="track-marker-label destroy">
                        TAIL
                      </text>
                      <text x={svgW - 7} y={slideLbls.tail} textAnchor="end" className="track-marker-val destroy">
                        1
                      </text>
                    </g>
                  </>
                );
              })()}

              {/* APPEAR / SPAWN / DESTROY reference lines (hidden when no note is selected or in Slide mode) */}
              {selectedNote && !isSlideNote && (
                <>
                  {/* APPEAR Reference Line (Start of fade/scale-in before SPAWN) */}
              <g className="track-marker-appear">
                <line
                  x1={6}
                  y1={appearY}
                  x2={svgW - 6}
                  y2={appearY}
                  stroke="#818cf8"
                  strokeWidth="1.2"
                  strokeDasharray="2 3"
                  opacity="0.85"
                />
                <circle cx={cx - laneW / 2} cy={appearY} r="2" fill="#818cf8" />
                <circle cx={cx + laneW / 2} cy={appearY} r="2" fill="#818cf8" />
                <text
                  x={7}
                  y={labelYs.appear}
                  className="track-marker-label appear"
                >
                  APPEAR
                </text>
                <text
                  x={svgW - 7}
                  y={labelYs.appear}
                  textAnchor="end"
                  className="track-marker-val appear"
                >
                  {formatRadius(appearR)}
                </text>
              </g>

              {/* SPAWN Reference Line (Emerald-Cyan: scale-in finishes, solid note starts moving in View) */}
              <g className="track-marker-spawn">
                <line
                  x1={6}
                  y1={spawnY}
                  x2={svgW - 6}
                  y2={spawnY}
                  stroke="#34d399"
                  strokeWidth="1.4"
                  strokeDasharray="4 3"
                  opacity="0.92"
                />
                <circle cx={cx - laneW / 2} cy={spawnY} r="2.6" fill="#34d399" />
                <circle cx={cx + laneW / 2} cy={spawnY} r="2.6" fill="#34d399" />
                <text
                  x={7}
                  y={labelYs.spawn}
                  className="track-marker-label spawn"
                >
                  SPAWN
                </text>
                <text
                  x={svgW - 7}
                  y={labelYs.spawn}
                  textAnchor="end"
                  className="track-marker-val spawn"
                >
                  {formatRadius(spawnR)}
                </text>
              </g>

              {/* JLINE (-4.8 & +4.8) + DESTROY Reference Lines (combined dual-accent line when coinciding) */}
              {([
                { key: 'jlineNeg', y: jlineNegY, rVal: -JLINE_RADIUS, mergedDestroy: destroyOnNegJline },
                { key: 'jlinePos', y: jlinePosY, rVal: JLINE_RADIUS, mergedDestroy: destroyOnPosJline },
              ] as const).map((jl) => (
                <g key={jl.key} className={jl.mergedDestroy ? 'track-marker-destroy' : 'track-marker-jline'}>
                  <line
                    x1={6}
                    y1={jl.y}
                    x2={svgW - 6}
                    y2={jl.y}
                    stroke="#fbbf24"
                    strokeWidth={jl.mergedDestroy ? '2' : '1.35'}
                    strokeDasharray={jl.mergedDestroy ? undefined : '5 3'}
                    opacity={jl.mergedDestroy ? '0.92' : '0.82'}
                  />
                  {jl.mergedDestroy && (
                    <line
                      x1={6}
                      y1={jl.y}
                      x2={svgW - 6}
                      y2={jl.y}
                      stroke="#f472b6"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                      filter="url(#destroyGlow)"
                    />
                  )}
                  {jl.mergedDestroy ? (
                    <>
                      <polygon
                        points={`${cx - laneW / 2 - 4},${jl.y} ${cx - laneW / 2},${jl.y - 3.5} ${cx - laneW / 2 + 4},${jl.y} ${cx - laneW / 2},${jl.y + 3.5}`}
                        fill="#f472b6"
                        stroke="#fbbf24"
                        strokeWidth="0.9"
                      />
                      <polygon
                        points={`${cx + laneW / 2 - 4},${jl.y} ${cx + laneW / 2},${jl.y - 3.5} ${cx + laneW / 2 + 4},${jl.y} ${cx + laneW / 2},${jl.y + 3.5}`}
                        fill="#f472b6"
                        stroke="#fbbf24"
                        strokeWidth="0.9"
                      />
                    </>
                  ) : (
                    <>
                      <rect x={cx - laneW / 2 - 2} y={jl.y - 2} width="4" height="4" fill="#fbbf24" rx="0.8" />
                      <rect x={cx + laneW / 2 - 2} y={jl.y - 2} width="4" height="4" fill="#fbbf24" rx="0.8" />
                    </>
                  )}
                  {jl.mergedDestroy ? (
                    <>
                      <text
                        x={7}
                        y={clamp(jl.y - 4, 12, svgH - 16)}
                        className="track-marker-label jline"
                      >
                        JLINE
                      </text>
                      <text
                        x={7}
                        y={clamp(jl.y + 10.5, 24, svgH - 4)}
                        className="track-marker-label destroy"
                      >
                        DESTROY
                      </text>
                    </>
                  ) : (
                    <text
                      x={7}
                      y={labelYs[jl.key]}
                      className="track-marker-label jline"
                    >
                      JLINE
                    </text>
                  )}
                  <text
                    x={svgW - 7}
                    y={jl.mergedDestroy ? clamp(jl.y - 4, 12, svgH - 16) : labelYs[jl.key]}
                    textAnchor="end"
                    className={`track-marker-val ${jl.mergedDestroy ? 'destroy' : 'jline'}`}
                  >
                    {formatRadius(jl.rVal)}
                  </text>
                </g>
              ))}

              {/* Separate DESTROY line only when DESTROY does not coincide with ±4.8 JLINE */}
              {!destroyOnPosJline && !destroyOnNegJline && (
              <g className="track-marker-destroy">
                <line
                  x1={6}
                  y1={destroyY}
                  x2={svgW - 6}
                  y2={destroyY}
                  stroke="#f472b6"
                  strokeWidth="2"
                  filter="url(#destroyGlow)"
                />
                <polygon
                  points={`${cx - laneW / 2 - 4},${destroyY} ${cx - laneW / 2},${destroyY - 3.5} ${cx - laneW / 2 + 4},${destroyY} ${cx - laneW / 2},${destroyY + 3.5}`}
                  fill="#f472b6"
                />
                <polygon
                  points={`${cx + laneW / 2 - 4},${destroyY} ${cx + laneW / 2},${destroyY - 3.5} ${cx + laneW / 2 + 4},${destroyY} ${cx + laneW / 2},${destroyY + 3.5}`}
                  fill="#f472b6"
                />
                <text
                  x={7}
                  y={labelYs.destroy}
                  className="track-marker-label destroy"
                >
                  DESTROY
                </text>
                <text
                  x={svgW - 7}
                  y={labelYs.destroy}
                  textAnchor="end"
                  className="track-marker-val destroy"
                >
                  {formatRadius(destroyR)}
                </text>
              </g>
              )}
                </>
              )}

              {/* Head & Hold-Tail Judgement Hit Halos at DESTROY (radial notes only; Slides vanish cleanly without a circle) */}
              {!isSlideNote && headHitFlash > 0 && (
                <circle
                  cx={cx}
                  cy={destroyY}
                  r={12 + (1 - headHitFlash) * 20}
                  fill="none"
                  stroke={noteColor}
                  strokeWidth={2.5 * headHitFlash}
                  opacity={headHitFlash * 0.88}
                />
              )}
              {!isSlideNote && tailHitFlash > 0 && (
                <circle
                  cx={cx}
                  cy={destroyY}
                  r={12 + (1 - tailHitFlash) * 20}
                  fill="none"
                  stroke={noteColor}
                  strokeWidth={2.5 * tailHitFlash}
                  opacity={tailHitFlash * 0.88}
                />
              )}

              {/* Motion Ghost Trail (radial notes; for Slide only renders subtle sparks when virtual dot is out of [0, 1]) */}
              {(!isSlideNote || isSlideOutOfBounds) &&
                motionTrail.map((pt, idx) => (
                  <circle
                    key={`trail-${idx}`}
                    cx={cx}
                    cy={rToY(pt.radius)}
                    r={
                      isSlideNote
                        ? Math.max(1.8, 3.6 * (1 - idx * 0.15))
                        : Math.max(3, baseNoteR * 0.52 * (1 - idx * 0.12))
                    }
                    fill={isSlideNote ? '#e0f2fe' : noteColor}
                    opacity={isSlideNote ? pt.opacity * 1.15 : pt.opacity}
                  />
                ))}

              {/* Slide Out-of-Bounds Virtual Path Tether & Glowing Light Dot (while slidestar stays clamped at HEAD 0 / TAIL 1) */}
              {isSlideNote && isSlideOutOfBounds && frame && !frame.destroyed && (
                <g className="slide-virtual-dot-group">
                  <line
                    x1={cx}
                    y1={clampedSlideStarY}
                    x2={cx}
                    y2={noteY}
                    stroke={noteColor}
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                    opacity="0.58"
                  />
                  <circle
                    cx={cx}
                    cy={noteY}
                    r="10"
                    fill={noteColor}
                    opacity="0.22"
                  />
                  <circle
                    cx={cx}
                    cy={noteY}
                    r="5.5"
                    fill={noteColor}
                    opacity="0.65"
                    filter="url(#noteGlow)"
                  />
                  <circle
                    cx={cx}
                    cy={noteY}
                    r="2.6"
                    fill="#ffffff"
                    opacity="0.96"
                  />
                </g>
              )}

              {/* Authentic Hexagonal Hold Note: regular hexagon when zero-duration, solid strictly inside solid zone */}
              {selectedNote &&
                selectedNote.kind === 'hold' &&
                frame &&
                !frame.destroyed && (() => {
                  const baseSide = 11.5;
                  const holdHalfW = clamp(baseSide * (Math.sqrt(3) / 2) * visualScaleX, 4, 24);
                  const holdCapH = clamp(baseSide * 0.5 * visualScaleY, 2.5, 16);
                  const holdMinHalfSide = clamp(baseSide * 0.5 * visualScaleY, 2.5, 16);
                  const innerSide = Math.max(3.2, baseSide - 3.6);
                  const innerHalfW = clamp(innerSide * (Math.sqrt(3) / 2) * visualScaleX, 2, 20);
                  const innerCapH = clamp(innerSide * 0.5 * visualScaleY, 1.5, 13);
                  const innerMinHalfSide = clamp(innerSide * 0.5 * visualScaleY, 1.5, 13);
                  const endY = tailY ?? noteY;
                  const outerPts = buildHoldHexPoints(
                    cx,
                    noteY,
                    endY,
                    holdHalfW,
                    holdCapH,
                    holdMinHalfSide
                  );
                  const innerPts = buildHoldHexPoints(
                    cx,
                    noteY,
                    endY,
                    innerHalfW,
                    innerCapH,
                    innerMinHalfSide
                  );
                  const midY = (noteY + endY) * 0.5;
                  const rotTransform =
                    Math.abs(frame.angle) > 0.05
                      ? `rotate(${frame.angle.toFixed(1)} ${cx.toFixed(2)} ${midY.toFixed(2)})`
                      : undefined;
                  const outsideAlpha = clamp(frame.alpha * 0.42, 0.08, 0.52);
                  const insideAlpha = clamp(frame.alpha, 0.06, 1);
                  return (
                    <g>
                      {/* Portion outside [SPAWN, DESTROY]: dashed & faded */}
                      <g clipPath="url(#clipTrackOutsideZone)" opacity={outsideAlpha}>
                        <g transform={rotTransform}>
                          <polygon
                            points={outerPts}
                            fill="var(--note-core-dim, rgba(11, 17, 32, 0.35))"
                            stroke={noteColor}
                            strokeWidth="2.8"
                            strokeDasharray="3.8 3.6"
                            strokeLinejoin="round"
                          />
                          <polygon
                            points={innerPts}
                            fill="none"
                            stroke="var(--note-inner-ring-dim, rgba(255, 255, 255, 0.65))"
                            strokeWidth="1.2"
                            strokeDasharray="3.2 3.2"
                            strokeLinejoin="round"
                          />
                        </g>
                      </g>
                      {/* Portion inside [SPAWN, DESTROY]: solid & glowing */}
                      <g
                        clipPath="url(#clipTrackActiveZone)"
                        opacity={insideAlpha}
                        filter="url(#noteGlow)"
                      >
                        <g transform={rotTransform}>
                          <polygon
                            points={outerPts}
                            fill="var(--note-core-fill, rgba(11, 17, 32, 0.86))"
                            stroke={noteColor}
                            strokeWidth="3.2"
                            strokeDasharray={selectedNote.isFake ? '4 2.5' : undefined}
                            strokeLinejoin="round"
                          />
                          <polygon
                            points={innerPts}
                            fill="none"
                            stroke="var(--note-inner-ring, rgba(255, 255, 255, 0.88))"
                            strokeWidth="1.35"
                            strokeLinejoin="round"
                          />
                          <circle cx={cx} cy={noteY} r="2.3" fill={noteColor} />
                          {Math.abs(endY - noteY) > 6 && (
                            <circle cx={cx} cy={endY} r="2.0" fill={noteColor} opacity="0.85" />
                          )}
                        </g>
                      </g>
                    </g>
                  );
                })()}

              {/* Animated Ring Note Glyph (Tap / Break / Star / Slide / Mine; Slide star clamps to [0, 1] matching View) */}
              {selectedNote && selectedNote.kind !== 'hold' && frame && !frame.destroyed && (
                <g
                  transform={`translate(${cx.toFixed(2)}, ${(isSlideNote ? clampedSlideStarY : noteY).toFixed(2)}) rotate(${frame.angle.toFixed(1)}) scale(${visualScaleX.toFixed(3)}, ${visualScaleY.toFixed(3)})`}
                  opacity={visualOpacity}
                  filter={frame.isSpawned || (isSlideNote && frame.hasEverCrossedSpawn) ? 'url(#noteGlow)' : undefined}
                >
                  {/* Ex outer aura */}
                  {selectedNote.isEx && (
                    <circle
                      cx={0}
                      cy={0}
                      r={baseNoteR + 4.5}
                      fill="none"
                      stroke="#fef08a"
                      strokeWidth="1.6"
                      strokeDasharray={preSpawnDash}
                      opacity="0.78"
                    />
                  )}

                  {selectedNote.kind === 'star' || selectedNote.kind === 'slide' ? (
                    <>
                      <polygon
                        points={buildStarPoints(0, 0, baseNoteR + 2.5, baseNoteR * 0.48)}
                        fill={
                          frame.isSpawned
                            ? 'var(--note-core-fill, rgba(11, 17, 32, 0.85))'
                            : 'var(--note-core-dim, rgba(11, 17, 32, 0.42))'
                        }
                        stroke={noteColor}
                        strokeWidth="2.4"
                        strokeDasharray={ringStrokeDash}
                        strokeLinejoin="round"
                      />
                      <circle cx={0} cy={0} r="2.6" fill={noteColor} opacity={noteFadeFactor} />
                    </>
                  ) : selectedNote.isMine ? (
                    <>
                      <circle
                        cx={0}
                        cy={0}
                        r={baseNoteR}
                        fill={
                          frame.isSpawned
                            ? 'var(--note-core-fill, rgba(15, 23, 42, 0.92))'
                            : 'var(--note-core-dim, rgba(15, 23, 42, 0.45))'
                        }
                        stroke={noteColor}
                        strokeWidth="2.4"
                        strokeDasharray={preSpawnDash ?? '3 2'}
                      />
                      <line x1={-5} y1={-5} x2={5} y2={5} stroke="#f87171" strokeWidth="2.2" strokeLinecap="round" />
                      <line x1={5} y1={-5} x2={-5} y2={5} stroke="#f87171" strokeWidth="2.2" strokeLinecap="round" />
                    </>
                  ) : (
                    <>
                      <circle
                        cx={0}
                        cy={0}
                        r={baseNoteR}
                        fill={
                          frame.isSpawned
                            ? 'var(--note-core-fill, rgba(11, 17, 32, 0.88))'
                            : 'var(--note-core-dim, rgba(11, 17, 32, 0.35))'
                        }
                        stroke={noteColor}
                        strokeWidth="3.2"
                        strokeDasharray={ringStrokeDash}
                      />
                      <circle
                        cx={0}
                        cy={0}
                        r={baseNoteR * 0.56}
                        fill="none"
                        stroke="var(--note-inner-ring, rgba(255, 255, 255, 0.85))"
                        strokeWidth="1.4"
                        strokeDasharray={preSpawnDash}
                        opacity={frame.isSpawned ? 0.9 : 0.25 + 0.65 * frame.spawnScale}
                      />
                      <circle cx={0} cy={0} r="2.3" fill={noteColor} opacity={noteFadeFactor} />
                    </>
                  )}
                </g>
              )}
            </>
          ) : (
            /* Touch / TouchHold / BlockArea Converging Preview */
            <g>
              <rect
                x={cx - laneW * 0.85}
                y={padTop}
                width={laneW * 1.7}
                height={trackH}
                rx={12}
                fill="url(#trackLaneGrad)"
                stroke="rgba(56, 189, 248, 0.18)"
                strokeWidth="1"
              />
              <text x={8} y={padTop + 12} className="track-marker-label spawn">
                SPAWN
              </text>
              <text x={svgW - 8} y={padTop + 12} textAnchor="end" className="track-marker-val spawn">
                0%
              </text>
              <line
                x1={6}
                y1={padTop + trackH - 32}
                x2={svgW - 6}
                y2={padTop + trackH - 32}
                stroke="#f472b6"
                strokeWidth="1.8"
                filter="url(#destroyGlow)"
              />
              <text x={8} y={padTop + trackH - 38} className="track-marker-label destroy">
                DESTROY
              </text>
              <text x={svgW - 8} y={padTop + trackH - 38} textAnchor="end" className="track-marker-val destroy">
                100%
              </text>

              {frame && !frame.destroyed && (
                <g
                  transform={`translate(${cx.toFixed(2)}, ${(padTop + trackH * 0.48).toFixed(2)}) rotate(${frame.angle.toFixed(1)}) scale(${clamp(frame.sizeX, 0.15, 2.5).toFixed(3)}, ${clamp(frame.sizeY, 0.15, 2.5).toFixed(3)})`}
                  opacity={visualOpacity}
                >
                  {[0, 90, 180, 270].map((deg) => {
                    const offset = (1 - frame.touchProgress) * 26 + 8;
                    return (
                      <g key={deg} transform={`rotate(${deg}) translate(0, ${-offset.toFixed(2)})`}>
                        <polygon
                          points="0,-9 7,3 -7,3"
                          fill="var(--note-core-fill, rgba(11, 17, 32, 0.82))"
                          stroke={noteColor}
                          strokeWidth="2.2"
                          strokeDasharray={preSpawnDash}
                        />
                      </g>
                    );
                  })}
                  <circle cx={0} cy={0} r="4" fill={noteColor} opacity="0.85" />
                </g>
              )}
            </g>
          )}
        </svg>

        {/* Built-in scrollbar appears ONLY during zoom/scroll activity (no zoom multiplier badge) */}
        {selectedNote && showScrollbar && maxScroll > 1 && (() => {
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

        {/* Empty-state overlay card (keeps APPEAR / SPAWN / DESTROY lines visible behind it) */}
        {!selectedNote && (
          <div className="note-track-empty-overlay">
            <div className="note-track-empty-box">
              <div className="note-track-empty-title">选中单个槽位中的音符</div>
              <div className="note-track-empty-sub">
                在左侧生成结果中将光标置于音符所在槽位即可预览轨迹
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Playback Controls, Speed Rate & Scrubber (clamped to selected note hit-complete time) */}
      <div className="note-track-controls">
        <div className="note-track-time-row">
          <span className="note-time-range" title="当前谱面时刻 / 选中音符击打完毕时刻">
            {sim
              ? `${playTime.toFixed(2)}s / ${sim.windowEnd.toFixed(2)}s`
              : `0.00s / ${parsedChart.totalDuration.toFixed(2)}s`}
          </span>
          {sim && (
            <span
              className="note-time-judge"
              title={isSlideNote ? 'Slide 结束时刻' : '选中音符的判定时刻'}
            >
              {isSlideNote ? '结束' : '判定'} {sim.judgeTime.toFixed(2)}s
            </span>
          )}
        </div>

        <div className="note-track-ctrl-row">
          <button
            type="button"
            className={`note-ctrl-play ${isPlaying ? 'playing' : ''}`}
            title={isPlaying ? '暂停预览' : '播放预览'}
            aria-label={isPlaying ? '暂停预览' : '播放预览'}
            disabled={!sim || !hasDuration}
            onClick={handleTogglePlay}
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>

          <button
            type="button"
            className="note-ctrl-icon-btn"
            title="从谱面起点重播"
            aria-label="重播"
            disabled={!sim || !hasDuration}
            onClick={handleRestart}
          >
            <RotateCcw size={12} />
          </button>

          <div
            ref={scrubberRef}
            className={`note-scrubber-track ${hasDuration ? '' : 'disabled'}`}
            role="slider"
            aria-label="音符预览进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressRatio * 100)}
            onPointerDown={handleScrubPointerDown}
            onPointerMove={handleScrubPointerMove}
          >
            <div className="note-scrubber-rail">
              {hasDuration && aliveEndRatio > aliveStartRatio && (
                <div
                  className="note-scrubber-alive-band"
                  style={{
                    left: `${(aliveStartRatio * 100).toFixed(2)}%`,
                    width: `${((aliveEndRatio - aliveStartRatio) * 100).toFixed(2)}%`,
                  }}
                />
              )}
              <div
                className="note-scrubber-fill"
                style={{ width: `${(progressRatio * 100).toFixed(2)}%` }}
              />
              {hasDuration && (
                <div
                  className="note-scrubber-judge-tick"
                  style={{ left: `${(judgeRatio * 100).toFixed(2)}%` }}
                  title="判定时刻 (DESTROY)"
                />
              )}
              <div
                className="note-scrubber-thumb"
                style={{ left: `${(progressRatio * 100).toFixed(2)}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            className={`note-ctrl-icon-btn ${loop ? 'active' : ''}`}
            title={loop ? '循环播放：开启' : '循环播放：关闭'}
            aria-label="切换循环播放"
            onClick={() => {
              playToggle(!loop);
              onLoopChange(!loop);
            }}
          >
            <Repeat size={12} />
          </button>
        </div>

        {/* Preview Playback Speed Rate Selector */}
        <div className="note-rate-row" role="group" aria-label="预览倍速">
          <span className="note-rate-label">倍速</span>
          <div className="note-rate-pills">
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                className={`note-rate-btn ${playbackRate === rate ? 'active' : ''}`}
                aria-pressed={playbackRate === rate}
                onClick={() => {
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

      {/* Live Telemetry Footer */}
      <div className="note-telemetry-grid">
        <div className="note-tele-cell">
          <span className="note-tele-label">{isSlideNote ? '进度 p' : '半径 r'}</span>
          <span className="note-tele-val">
            {!frame || frame.destroyed
              ? '—'
              : isTouchNote
              ? `${Math.round(frame.touchProgress * 100)}%`
              : frame.displayRadius.toFixed(2)}
          </span>
        </div>
        <div className="note-tele-cell">
          <span className="note-tele-label">SV</span>
          <span
            className={`note-tele-val ${
              frame
                ? frame.currentSv < 0
                  ? 'neg'
                  : Math.abs(frame.currentSv - 1) > 1e-3
                  ? 'accent'
                  : ''
                : ''
            }`}
          >
            {frame ? `${frame.currentSv.toFixed(2)}×` : '—'}
          </span>
        </div>
        <div className="note-tele-cell">
          <span className="note-tele-label">Δt</span>
          <span className="note-tele-val">
            {frame
              ? `${frame.timeToJudge >= 0 ? '+' : ''}${frame.timeToJudge.toFixed(2)}s`
              : '—'}
          </span>
        </div>
      </div>

      {/* Active Custom Effect Tags */}
      {activeEffectChips.length > 0 && (
        <div className="note-effects-row" aria-label="生效效果">
          {activeEffectChips.map((chip) => (
            <span key={chip.key} className="note-effect-chip">
              {chip.color && (
                <span
                  className="note-effect-swatch"
                  style={{ backgroundColor: chip.color }}
                />
              )}
              <span>{chip.label}</span>
            </span>
          ))}
        </div>
      )}
    </aside>
  );
};

export const NoteTrackCard = React.memo(NoteTrackCardInner);
