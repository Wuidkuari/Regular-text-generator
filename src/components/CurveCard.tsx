import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Unlink2,
} from 'lucide-react';
import {
  BezierAnchor,
  EASING_MAP,
  EASINGS,
  evaluateEasing,
  evaluatePiecewiseBezier,
  findClosestPointOnPiecewiseBezier,
  formatPiecewiseBezierCss,
  splitPiecewiseBezierAt,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  RgbAxis,
  SamplePoint,
  compileRgbVariablePlan,
  compileXVariablesPlan,
  evaluateRgbAt,
  evaluateXVariablesAt,
  formatNumericValue,
  getVariableMetas,
} from '../core/generator';
import { countTopLevelTemplateCommas } from '../core/alphaSyntax';
import {
  RGB_GRADIENT_ALGO_MAP,
  interpolateRgbGradient,
  rgb255ToHex,
} from '../core/colorGradient';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard } from '../utils/platform';
import {
  playNodeAdd,
  playSoftDelete,
  playSuccess,
  playTap,
  playToggle,
} from '../utils/sound';
import { NumericInput } from './NumericInput';

interface CurveCardProps {
  config: GeneratorConfig;
  samples: SamplePoint[];
  playbackBpm: number;
  playbackDiv: number;
  showPlaybackBpmDiv?: boolean;
  invertYAxis?: boolean;
  showInvertYAxisToggle?: boolean;
  onInvertYAxisChange?: (next: boolean) => void;
  lockEndAnchor?: boolean;
  activeHighlightRange?: {
    spawnVal: number;
    destroyVal: number;
    appearVal?: number;
    jlineNeg?: number;
    jlinePos?: number;
  } | null;
  playbackDurationOverrideSec?: number | null;
  onPlaybackBpmChange: (next: number) => void;
  onPlaybackDivChange: (next: number) => void;
  onAnchorsChange: (
    varId: string,
    next: BezierAnchor[],
    rgbAxis?: RgbAxis
  ) => void;
  onResetAnchors: (varId: string, rgbAxis?: RgbAxis) => void;
}

interface HoverState {
  sample: SamplePoint;
  px: number;
  py: number;
}

type DragTarget =
  | { kind: 'anchor'; anchorId: string }
  | { kind: 'inHandle'; anchorId: string }
  | { kind: 'outHandle'; anchorId: string };

const VIEW_W = 680;
const VIEW_H = 244;
const PAD_L = 48;
const PAD_R = 54;
const PAD_T = 36;
const PAD_B = 28;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;

const CURVE_GRAD_STOPS: Array<{ t: number; rgb: [number, number, number] }> = [
  { t: 0.0, rgb: [56, 232, 255] },
  { t: 0.32, rgb: [99, 102, 241] },
  { t: 0.65, rgb: [236, 72, 153] },
  { t: 1.0, rgb: [244, 114, 182] },
];

const RGB_AXIS_COLORS: Record<RgbAxis, { main: string; soft: string }> = {
  R: { main: '#f87171', soft: 'rgba(248, 113, 113, 0.85)' },
  G: { main: '#4ade80', soft: 'rgba(74, 222, 128, 0.85)' },
  B: { main: '#60a5fa', soft: 'rgba(96, 165, 250, 0.85)' },
};

function sampleCurveGradientColor(tRaw: number): string {
  const t = Math.max(0, Math.min(1, tRaw));
  for (let i = 0; i < CURVE_GRAD_STOPS.length - 1; i++) {
    const a = CURVE_GRAD_STOPS[i];
    const b = CURVE_GRAD_STOPS[i + 1];
    if (t >= a.t && t <= b.t) {
      const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * k);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * k);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * k);
      return `rgb(${r}, ${g}, ${bl})`;
    }
  }
  const last = CURVE_GRAD_STOPS[CURVE_GRAD_STOPS.length - 1].rgb;
  return `rgb(${last[0]}, ${last[1]}, ${last[2]})`;
}

function formatAxisTick(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-7) return '0';
  const rounded = Number(v.toFixed(2));
  return String(rounded);
}

function applyDragToAnchors(
  anchors: BezierAnchor[],
  target: DragTarget,
  dataX: number,
  dataY: number,
  altKey: boolean,
  lockEndAnchor = false
): BezierAnchor[] {
  const idx = anchors.findIndex((a) => a.id === target.anchorId);
  if (idx === -1) return anchors;

  const anchor = anchors[idx];
  const hasPrev = idx > 0;
  const hasNext = idx < anchors.length - 1;
  const isInterior = hasPrev && hasNext;

  const nextAnchors = anchors.slice();
  const updated: BezierAnchor = {
    ...anchor,
    inHandle: { ...anchor.inHandle },
    outHandle: { ...anchor.outHandle },
  };
  nextAnchors[idx] = updated;

  if (target.kind === 'anchor') {
    if (lockEndAnchor && !hasNext) {
      updated.y = 1;
      return nextAnchors;
    }
    updated.y = dataY;
    if (isInterior) {
      updated.x = Math.max(0.005, Math.min(0.995, dataX));
      const start = nextAnchors[0];
      const end = nextAnchors[nextAnchors.length - 1];
      const middle = nextAnchors.slice(1, -1).sort((a, b) => a.x - b.x);
      return [start, ...middle, end];
    }
  } else if (target.kind === 'outHandle') {
    if (!hasNext) return anchors;
    const minDx = !hasPrev ? 0 : -1.5;
    const dx = Math.max(minDx, Math.min(1.5, dataX - anchor.x));
    const dy = dataY - anchor.y;
    updated.outHandle = { dx, dy };

    if (isInterior) {
      if (altKey) {
        updated.handleMode = 'broken';
      } else if (updated.handleMode === 'aligned') {
        const outLen = Math.hypot(dx, dy);
        const inLen = Math.hypot(updated.inHandle.dx, updated.inHandle.dy);
        if (outLen > 1e-4 && inLen > 1e-4) {
          updated.inHandle = {
            dx: (-dx / outLen) * inLen,
            dy: (-dy / outLen) * inLen,
          };
        }
      }
    }
  } else if (target.kind === 'inHandle') {
    if (!hasPrev) return anchors;
    const maxDx = !hasNext ? 0 : 1.5;
    const dx = Math.max(-1.5, Math.min(maxDx, dataX - anchor.x));
    const dy = dataY - anchor.y;
    updated.inHandle = { dx, dy };

    if (isInterior) {
      if (altKey) {
        updated.handleMode = 'broken';
      } else if (updated.handleMode === 'aligned') {
        const inLen = Math.hypot(dx, dy);
        const outLen = Math.hypot(updated.outHandle.dx, updated.outHandle.dy);
        if (inLen > 1e-4 && outLen > 1e-4) {
          updated.outHandle = {
            dx: (-dx / inLen) * outLen,
            dy: (-dy / inLen) * outLen,
          };
        }
      }
    }
  }

  return nextAnchors;
}

const CurveCardInner: React.FC<CurveCardProps> = ({
  config,
  samples,
  playbackBpm,
  playbackDiv,
  showPlaybackBpmDiv,
  invertYAxis = false,
  showInvertYAxisToggle = false,
  onInvertYAxisChange,
  lockEndAnchor = false,
  activeHighlightRange = null,
  playbackDurationOverrideSec = null,
  onPlaybackBpmChange,
  onPlaybackDivChange,
  onAnchorsChange,
  onResetAnchors,
}) => {
  const variables = useMemo(() => getVariableMetas(config), [config]);
  const activeMeta =
    variables.find((v) => v.id === config.activeVarId) ?? variables[0];

  const activeX =
    activeMeta.category === 'x'
      ? config.xVars.find((v) => v.id === activeMeta.id) ?? config.xVars[0]
      : null;
  const activeRgb =
    activeMeta.category === 'rgb'
      ? config.rgbVars.find((v) => v.id === activeMeta.id) ?? config.rgbVars[0]
      : null;

  const isRgbGradient = Boolean(activeRgb && activeRgb.rgbMode === 'gradient');
  const isRgbGradientFormula = Boolean(
    isRgbGradient && activeRgb && activeRgb.gradient.mode === 'formula'
  );
  const isRgbMerged = Boolean(
    activeRgb && activeRgb.rgbMode === 'channels' && activeRgb.activeSub === 'merged'
  );
  const activeRgbAxis: RgbAxis | undefined =
    activeRgb && activeRgb.rgbMode === 'channels' && activeRgb.activeSub !== 'merged'
      ? activeRgb.activeSub
      : undefined;
  const activeRgbAxisCfg = activeRgb && activeRgbAxis ? activeRgb[activeRgbAxis] : null;

  const isFormulaView = Boolean(
    (activeX && activeX.mode === 'formula') ||
      (activeRgbAxisCfg && activeRgbAxisCfg.mode === 'formula') ||
      isRgbGradientFormula
  );

  const channelCfg: CurveChannelConfig | null =
    activeX && activeX.mode === 'curve'
      ? activeX.channel
      : isRgbGradient && !isRgbGradientFormula && activeRgb
      ? activeRgb.gradient.channel
      : activeRgbAxisCfg && activeRgbAxisCfg.mode === 'curve'
      ? activeRgbAxisCfg.channel
      : null;

  const easing = channelCfg
    ? EASING_MAP[channelCfg.easingId] ?? EASINGS[0]
    : EASINGS[0];
  const useBezierEdit = Boolean(channelCfg && channelCfg.useBezierEdit);

  const [draftAnchors, setDraftAnchors] = useState<BezierAnchor[] | null>(null);
  const bezierAnchors = draftAnchors ?? channelCfg?.bezierAnchors ?? [];
  const isDragging = draftAnchors !== null;

  const [isPlaying, setIsPlaying] = useState(false);
  const [playT, setPlayT] = useState(0);
  const [copiedCss, setCopiedCss] = useState(false);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);

  const playbackDurationMs = useMemo(() => {
    if (
      playbackDurationOverrideSec !== null &&
      Number.isFinite(playbackDurationOverrideSec) &&
      playbackDurationOverrideSec > 0
    ) {
      return Math.max(50, playbackDurationOverrideSec * 1000);
    }
    const bpm = Math.max(1, Number(playbackBpm) || 120);
    const div = Math.max(1, Number(playbackDiv) || 16);
    const genericParts = config.template.map((p) =>
      p.kind === 'text'
        ? { kind: 'text' as const, value: p.value }
        : { kind: 'token' as const, tokenId: p.varId }
    );
    const topCommas = config.alphaMode ? countTopLevelTemplateCommas(genericParts) : 0;
    const itemsPerUnit = topCommas > 0 ? topCommas : 1;
    const totalItems = Math.max(1, config.sampleCount) * itemsPerUnit;
    // 1 whole note = 4 beats; 1 item of {div} = (4 / div) beats; 1 beat = (60 / bpm) seconds
    const totalBeats = totalItems * (4 / div);
    const durationSec = (totalBeats * 60) / bpm;
    return Math.max(50, durationSec * 1000);
  }, [
    playbackDurationOverrideSec,
    playbackBpm,
    playbackDiv,
    config.sampleCount,
    config.alphaMode,
    config.template,
  ]);

  const playbackDurationMsRef = useRef(playbackDurationMs);
  playbackDurationMsRef.current = playbackDurationMs;

  const svgRef = useRef<SVGSVGElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const isScrubbingRef = useRef(false);

  const lockedYRangeRef = useRef<{ yMin: number; yMax: number } | null>(null);
  const dragRectRef = useRef<DOMRect | null>(null);
  const dragTargetRef = useRef<DragTarget | null>(null);
  const dragAnchorsRef = useRef<BezierAnchor[]>(bezierAnchors);
  const pendingPointerRef = useRef<{
    clientX: number;
    clientY: number;
    altKey: boolean;
  } | null>(null);
  const dragRafRef = useRef<number>(0);

  const activeVarIdRef = useRef(activeMeta.id);
  const activeRgbAxisRef = useRef(activeRgbAxis);
  const onAnchorsChangeRef = useRef(onAnchorsChange);

  activeVarIdRef.current = activeMeta.id;
  activeRgbAxisRef.current = activeRgbAxis;
  onAnchorsChangeRef.current = onAnchorsChange;

  if (!isDragging && channelCfg) {
    dragAnchorsRef.current = channelCfg.bezierAnchors;
  }

  // Compiled unified x DAG plan (when viewing an x variable in formula mode)
  const xPlan = useMemo(() => {
    if (!activeX || activeX.mode !== 'formula') return null;
    return compileXVariablesPlan(config.xVars);
  }, [activeX, config.xVars]);

  // Compiled RGB plan (when viewing any RGB variable)
  const rgbPlan = useMemo(() => {
    if (!activeRgb) return null;
    return compileRgbVariablePlan(activeRgb);
  }, [activeRgb]);

  useEffect(() => {
    setDraftAnchors(null);
    dragTargetRef.current = null;
    lockedYRangeRef.current = null;
  }, [activeMeta.id, activeRgb?.rgbMode, activeRgbAxis, useBezierEdit]);

  useEffect(() => {
    if (selectedAnchorId && !bezierAnchors.some((a) => a.id === selectedAnchorId)) {
      setSelectedAnchorId(null);
    }
  }, [bezierAnchors, selectedAnchorId]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = now - lastTime;
      lastTime = now;
      if (!isScrubbingRef.current) {
        const durationMs = Math.max(50, playbackDurationMsRef.current);
        setPlayT((prev) => {
          const next = prev + dt / durationMs;
          if (next >= 1) {
            setIsPlaying(false);
            return 1;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handleTogglePlay = () => {
    playTap();
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (playT >= 0.999) setPlayT(0);
      setIsPlaying(true);
    }
  };

  useEffect(() => {
    if (!useBezierEdit || !selectedAnchorId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const idx = bezierAnchors.findIndex((a) => a.id === selectedAnchorId);
        if (idx > 0 && idx < bezierAnchors.length - 1) {
          e.preventDefault();
          playSoftDelete();
          onAnchorsChange(
            activeMeta.id,
            bezierAnchors.filter((a) => a.id !== selectedAnchorId),
            activeRgbAxis
          );
          setSelectedAnchorId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    useBezierEdit,
    selectedAnchorId,
    bezierAnchors,
    activeMeta.id,
    activeRgbAxis,
    onAnchorsChange,
  ]);

  const evalDisplayAt = useCallback(
    (t: number): { raw: number; mapped: number; rgbHex?: string } => {
      const seed = config.randomSeed ?? 1;
      if (activeRgb && isRgbGradient) {
        if (isRgbGradientFormula) {
          const progress =
            rgbPlan?.gradientCompiled && !rgbPlan.gradientError
              ? rgbPlan.gradientCompiled.evaluate({ t }, seed)
              : 0;
          const [r, g, b] = interpolateRgbGradient(
            activeRgb.gradient.startHex,
            activeRgb.gradient.endHex,
            activeRgb.gradient.algorithm,
            progress
          );
          return { raw: progress, mapped: progress, rgbHex: `#${rgb255ToHex(r, g, b)}` };
        }
        if (channelCfg) {
          const raw = evaluateEasing(
            easing,
            t,
            useBezierEdit,
            bezierAnchors,
            channelCfg.power
          );
          const mapped =
            channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * raw;
          const [r, g, b] = interpolateRgbGradient(
            activeRgb.gradient.startHex,
            activeRgb.gradient.endHex,
            activeRgb.gradient.algorithm,
            mapped
          );
          return { raw, mapped, rgbHex: `#${rgb255ToHex(r, g, b)}` };
        }
      }

      if (activeRgb && rgbPlan) {
        if (isRgbMerged) {
          const s = evaluateRgbAt(activeRgb, rgbPlan, t, seed);
          const lum = (0.299 * s.clampedR + 0.587 * s.clampedG + 0.114 * s.clampedB) / 255;
          return { raw: lum, mapped: lum * 255, rgbHex: `#${s.hexClamped}` };
        }
        if (activeRgbAxis && activeRgbAxisCfg) {
          if (activeRgbAxisCfg.mode === 'curve' && channelCfg) {
            const raw = evaluateEasing(
              easing,
              t,
              useBezierEdit,
              bezierAnchors,
              channelCfg.power
            );
            const mapped =
              channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * raw;
            return { raw, mapped };
          }
          const s = evaluateRgbAt(activeRgb, rgbPlan, t, seed);
          const val = s[activeRgbAxis];
          return { raw: val, mapped: val };
        }
      }

      if (activeX && activeX.mode === 'formula' && xPlan) {
        const { valMap } = evaluateXVariablesAt(config.xVars, xPlan, t, seed);
        const xVal = valMap[activeX.id] ?? 0;
        return { raw: xVal, mapped: xVal };
      }

      if (channelCfg) {
        const raw = evaluateEasing(
          easing,
          t,
          useBezierEdit,
          bezierAnchors,
          channelCfg.power
        );
        const mapped =
          channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * raw;
        return { raw, mapped };
      }

      return { raw: t, mapped: t };
    },
    [
      activeRgb,
      isRgbGradient,
      isRgbGradientFormula,
      rgbPlan,
      isRgbMerged,
      activeRgbAxis,
      activeRgbAxisCfg,
      activeX,
      xPlan,
      config.xVars,
      config.randomSeed,
      channelCfg,
      easing,
      useBezierEdit,
      bezierAnchors,
    ]
  );

  // Dense curve points & Y-axis domain
  const { densePoints, yMin, yMax, yTicks } = useMemo(() => {
    const steps = isDragging ? 96 : 150;
    const pts: Array<{ t: number; y: number }> = [];
    const usesDirectValueAxis = isFormulaView;

    let minVal = usesDirectValueAxis ? Infinity : 0;
    let maxVal = usesDirectValueAxis ? -Infinity : 1;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const { raw } = evalDisplayAt(t);
      pts.push({ t, y: raw });
      if (raw < minVal) minVal = raw;
      if (raw > maxVal) maxVal = raw;
    }

    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      minVal = 0;
      maxVal = 1;
    }

    if (useBezierEdit) {
      for (const a of bezierAnchors) {
        minVal = Math.min(minVal, a.y, a.y + a.inHandle.dy, a.y + a.outHandle.dy);
        maxVal = Math.max(maxVal, a.y, a.y + a.inHandle.dy, a.y + a.outHandle.dy);
      }
    }

    let paddedMin: number;
    let paddedMax: number;

    if (usesDirectValueAxis) {
      // For RGB formula axis, keep [0, 255] comfortably visible
      if (activeRgbAxis) {
        minVal = Math.min(minVal, 0);
        maxVal = Math.max(maxVal, 255);
      }
      const span = maxVal - minVal;
      if (span < 1e-4) {
        paddedMin = minVal - 1;
        paddedMax = maxVal + 1;
      } else {
        paddedMin = minVal - span * 0.08;
        paddedMax = maxVal + span * 0.08;
      }
    } else {
      paddedMax = maxVal > 1.005 ? Math.ceil(maxVal * 10) / 10 : 1;
      paddedMin = minVal < -0.005 ? Math.floor(minVal * 10) / 10 : 0;
      if (useBezierEdit) {
        paddedMax = Math.max(1.25, Math.ceil((maxVal + 0.08) * 10) / 10);
        paddedMin = Math.min(-0.2, Math.floor((minVal - 0.08) * 10) / 10);
      }
    }

    if (isDragging && lockedYRangeRef.current) {
      paddedMin = lockedYRangeRef.current.yMin;
      paddedMax = lockedYRangeRef.current.yMax;
    }

    let ticks: number[];
    if (usesDirectValueAxis) {
      ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => paddedMin + (paddedMax - paddedMin) * r);
    } else {
      const set = new Set<number>([0, 0.25, 0.5, 0.75, 1]);
      if (paddedMax > 1.04) set.add(Number(paddedMax.toFixed(1)));
      if (paddedMin < -0.04) set.add(Number(paddedMin.toFixed(1)));
      ticks = Array.from(set).sort((a, b) => a - b);
    }

    return { densePoints: pts, yMin: paddedMin, yMax: paddedMax, yTicks: ticks };
  }, [isDragging, isFormulaView, activeRgbAxis, activeHighlightRange, channelCfg, evalDisplayAt, useBezierEdit, bezierAnchors]);

  const toX = (t: number) => PAD_L + t * PLOT_W;
  const toY = (y: number) => {
    const span = yMax - yMin || 1;
    const norm = (y - yMin) / span;
    return invertYAxis ? PAD_T + norm * PLOT_H : PAD_T + PLOT_H - norm * PLOT_H;
  };

  // Compute SVG clip rectangle for RGB single-channel valid [0, 255] zone (outside becomes ghosted/faded!)
  const rgbValidClip = useMemo(() => {
    if (!activeRgbAxis) return null;
    let rawAt0: number;
    let rawAt255: number;
    if (activeRgbAxisCfg?.mode === 'formula') {
      rawAt0 = 0;
      rawAt255 = 255;
    } else if (channelCfg) {
      const diff = channelCfg.rightValue - channelCfg.leftValue;
      if (Math.abs(diff) < 1e-9) {
        // Constant value: either entirely inside or entirely outside [0, 255]
        const inside = channelCfg.leftValue >= 0 && channelCfg.leftValue <= 255;
        return {
          yTop: inside ? 0 : VIEW_H,
          yBottom: inside ? VIEW_H : VIEW_H,
          rawAt0: null as number | null,
          rawAt255: null as number | null,
        };
      }
      rawAt0 = (0 - channelCfg.leftValue) / diff;
      rawAt255 = (255 - channelCfg.leftValue) / diff;
    } else {
      return null;
    }

    const y0 = toY(rawAt0);
    const y255 = toY(rawAt255);
    return {
      yTop: Math.max(0, Math.min(y0, y255)),
      yBottom: Math.min(VIEW_H, Math.max(y0, y255)),
      rawAt0,
      rawAt255,
    };
  }, [activeRgbAxis, activeRgbAxisCfg?.mode, channelCfg, yMin, yMax, invertYAxis]);

  // Highlight bands & reference lines for JLINE (±4.8), APPEAR, SPAWN, and DESTROY in Note Position mode
  const positionBandClip = useMemo(() => {
    if (!activeHighlightRange) return null;
    const { spawnVal, destroyVal, appearVal, jlineNeg, jlinePos } = activeHighlightRange;
    const loVal = Math.min(spawnVal, destroyVal);
    const hiVal = Math.max(spawnVal, destroyVal);

    const valToY = (v: number): number | null => {
      if (isFormulaView) return toY(v);
      if (!channelCfg) return null;
      const diff = channelCfg.rightValue - channelCfg.leftValue;
      if (Math.abs(diff) < 1e-9) return null;
      return toY((v - channelCfg.leftValue) / diff);
    };

    const ySpawn = valToY(spawnVal);
    const yDestroy = valToY(destroyVal);
    const yAppear = appearVal !== undefined ? valToY(appearVal) : null;
    const yJlineNeg = jlineNeg !== undefined ? valToY(jlineNeg) : null;
    const yJlinePos = jlinePos !== undefined ? valToY(jlinePos) : null;

    if (ySpawn === null || yDestroy === null) {
      if (!isFormulaView && channelCfg) {
        const inside = channelCfg.leftValue >= loVal - 1e-4 && channelCfg.leftValue <= hiVal + 1e-4;
        return {
          yTop: inside ? PAD_T : 0,
          yBottom: inside ? VIEW_H - PAD_B : 0,
          ySpawn: null as number | null,
          yDestroy: null as number | null,
          yAppear: null as number | null,
          yJlineNeg: null as number | null,
          yJlinePos: null as number | null,
          loVal,
          hiVal,
        };
      }
      return null;
    }

    return {
      yTop: Math.max(0, Math.min(ySpawn, yDestroy)),
      yBottom: Math.min(VIEW_H, Math.max(ySpawn, yDestroy)),
      ySpawn,
      yDestroy,
      yAppear,
      yJlineNeg,
      yJlinePos,
      loVal,
      hiVal,
    };
  }, [activeHighlightRange, isFormulaView, channelCfg, yMin, yMax, invertYAxis]);

  const activeValidClip = rgbValidClip ?? positionBandClip;

  // Dynamic real-RGB gradient stops for Merged RGB & RGB Gradient Transition preview
  const mergedRgbStops = useMemo(() => {
    if (!activeRgb) return null;
    const seed = config.randomSeed ?? 1;
    if (isRgbGradient) {
      const count = 32;
      const stops: Array<{ offset: string; color: string }> = [];
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        let progress = 0;
        if (isRgbGradientFormula) {
          progress =
            rgbPlan?.gradientCompiled && !rgbPlan.gradientError
              ? rgbPlan.gradientCompiled.evaluate({ t }, seed)
              : 0;
        } else if (channelCfg) {
          const raw = evaluateEasing(
            easing,
            t,
            useBezierEdit,
            bezierAnchors,
            channelCfg.power
          );
          progress =
            channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * raw;
        }
        const [r, g, b] = interpolateRgbGradient(
          activeRgb.gradient.startHex,
          activeRgb.gradient.endHex,
          activeRgb.gradient.algorithm,
          progress
        );
        stops.push({ offset: `${(t * 100).toFixed(1)}%`, color: `#${rgb255ToHex(r, g, b)}` });
      }
      return stops;
    }
    if (!isRgbMerged || !rgbPlan) return null;
    const count = 20;
    const stops: Array<{ offset: string; color: string }> = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const s = evaluateRgbAt(activeRgb, rgbPlan, t, seed);
      stops.push({ offset: `${(t * 100).toFixed(1)}%`, color: `#${s.hexClamped}` });
    }
    return stops;
  }, [
    isRgbMerged,
    isRgbGradient,
    isRgbGradientFormula,
    activeRgb,
    rgbPlan,
    config.randomSeed,
    channelCfg,
    easing,
    useBezierEdit,
    bezierAnchors,
  ]);

  // Subtle R/G/B reference trace paths for Merged RGB preview
  const mergedSubPaths = useMemo(() => {
    if (!isRgbMerged || !activeRgb || !rgbPlan) return null;
    const seed = config.randomSeed ?? 1;
    const steps = 80;
    const paths: Record<RgbAxis, string> = { R: '', G: '', B: '' };
    for (const ax of ['R', 'G', 'B'] as RgbAxis[]) {
      const segs: string[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const s = evaluateRgbAt(activeRgb, rgbPlan, t, seed);
        const norm = s[ax] / 255;
        segs.push(`${i === 0 ? 'M' : 'L'} ${toX(t).toFixed(1)} ${toY(norm).toFixed(1)}`);
      }
      paths[ax] = segs.join(' ');
    }
    return paths;
  }, [isRgbMerged, activeRgb, rgbPlan, config.randomSeed, yMin, yMax]);

  const clientToDataWithRect = (
    clientX: number,
    clientY: number,
    rect: DOMRect,
    range: { yMin: number; yMax: number }
  ) => {
    const svgX = ((clientX - rect.left) / rect.width) * VIEW_W;
    const svgY = ((clientY - rect.top) / rect.height) * VIEW_H;
    const x = (svgX - PAD_L) / PLOT_W;
    const span = range.yMax - range.yMin || 1;
    const y = invertYAxis
      ? range.yMin + ((svgY - PAD_T) / PLOT_H) * span
      : range.yMin + ((PAD_T + PLOT_H - svgY) / PLOT_H) * span;
    return { x, y };
  };

  const finishDragRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      if (dragRafRef.current) cancelAnimationFrame(dragRafRef.current);
      if (finishDragRef.current) finishDragRef.current();
    };
  }, []);

  const startDrag = (e: React.PointerEvent, target: DragTarget) => {
    e.stopPropagation();
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg || !channelCfg) return;

    const rect = svg.getBoundingClientRect();
    const lockedRange = { yMin, yMax };
    dragRectRef.current = rect;
    lockedYRangeRef.current = lockedRange;
    dragTargetRef.current = target;
    dragAnchorsRef.current = channelCfg.bezierAnchors;

    // Mode-specific attenuation threshold in Raw Y units:
    // - x / y: ±100
    // - RGB single channels (R/G/B): 0~255 in Mapped units
    // - RGB gradient progress: ±10
    const mappedSpan = Math.abs(channelCfg.rightValue - channelCfg.leftValue);
    const dragThresholdSpan = isRgbGradient
      ? 10
      : activeRgbAxis
      ? mappedSpan > 1e-6
        ? 255 / mappedSpan
        : 1
      : 100;

    setHover(null);
    setSelectedAnchorId(target.anchorId);
    setDraftAnchors(channelCfg.bezierAnchors);

    const flushFrame = () => {
      dragRafRef.current = 0;
      const ptr = pendingPointerRef.current;
      const activeTarget = dragTargetRef.current;
      const activeRect = dragRectRef.current;
      const activeRange = lockedYRangeRef.current;
      if (!ptr || !activeTarget || !activeRect || !activeRange) return;

      const mapped = clientToDataWithRect(
        ptr.clientX,
        ptr.clientY,
        activeRect,
        activeRange
      );
      const x = mapped.x;

      // Exact 1:1 visual mouse tracking inside the visible chart [yMin, yMax].
      // Beyond top or bottom edges, cap rate symmetrically using mode-specific thresholdSpan.
      const span = Math.max(1e-6, activeRange.yMax - activeRange.yMin);
      const plotTopPx = activeRect.top + (PAD_T / VIEW_H) * activeRect.height;
      const plotBottomPx = activeRect.top + ((PAD_T + PLOT_H) / VIEW_H) * activeRect.height;
      const plotHeightPx = Math.max(1, plotBottomPx - plotTopPx);
      const edgeRate = Math.min(span / plotHeightPx, dragThresholdSpan / plotHeightPx);

      let y = mapped.y;
      if (ptr.clientY < plotTopPx) {
        y = invertYAxis
          ? activeRange.yMin - (plotTopPx - ptr.clientY) * edgeRate
          : activeRange.yMax + (plotTopPx - ptr.clientY) * edgeRate;
      } else if (ptr.clientY > plotBottomPx) {
        y = invertYAxis
          ? activeRange.yMax + (ptr.clientY - plotBottomPx) * edgeRate
          : activeRange.yMin - (ptr.clientY - plotBottomPx) * edgeRate;
      }

      const next = applyDragToAnchors(
        dragAnchorsRef.current,
        activeTarget,
        x,
        y,
        ptr.altKey,
        lockEndAnchor
      );
      dragAnchorsRef.current = next;
      setDraftAnchors(next);
    };

    const onPointerMove = (ev: PointerEvent) => {
      pendingPointerRef.current = {
        clientX: ev.clientX,
        clientY: ev.clientY,
        altKey: ev.altKey,
      };
      if (!dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(flushFrame);
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      finishDragRef.current = null;
    };

    const onPointerUp = () => {
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        flushFrame();
      }
      cleanup();
      const committed = dragAnchorsRef.current;
      dragTargetRef.current = null;
      dragRectRef.current = null;
      lockedYRangeRef.current = null;
      pendingPointerRef.current = null;
      setDraftAnchors(null);
      onAnchorsChangeRef.current(
        activeVarIdRef.current,
        committed,
        activeRgbAxisRef.current
      );
    };

    finishDragRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleCurveClickToAddNode = (e: React.MouseEvent<SVGPathElement>) => {
    if (!useBezierEdit || isDragging) return;
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    const { x, y } = clientToDataWithRect(
      e.clientX,
      e.clientY,
      svg.getBoundingClientRect(),
      { yMin, yMax }
    );
    const closest = findClosestPointOnPiecewiseBezier(bezierAnchors, x, y);
    const tooClose = bezierAnchors.some((a) => Math.abs(a.x - closest.x) < 0.03);
    if (tooClose) return;

    const { anchors: next, insertedId } = splitPiecewiseBezierAt(
      bezierAnchors,
      closest.segIdx,
      closest.u
    );
    playNodeAdd();
    onAnchorsChange(activeMeta.id, next, activeRgbAxis);
    setSelectedAnchorId(insertedId);
  };

  const selectedAnchorIndex = selectedAnchorId
    ? bezierAnchors.findIndex((a) => a.id === selectedAnchorId)
    : -1;
  const selectedIsInterior =
    selectedAnchorIndex > 0 && selectedAnchorIndex < bezierAnchors.length - 1;
  const selectedAnchor =
    selectedAnchorIndex >= 0 ? bezierAnchors[selectedAnchorIndex] : null;

  const handleDeleteSelectedNode = () => {
    if (!selectedIsInterior || !selectedAnchorId) return;
    playSoftDelete();
    onAnchorsChange(
      activeMeta.id,
      bezierAnchors.filter((a) => a.id !== selectedAnchorId),
      activeRgbAxis
    );
    setSelectedAnchorId(null);
  };

  const handleToggleHandleMode = () => {
    if (!selectedIsInterior || !selectedAnchor) return;
    const nextMode: BezierAnchor['handleMode'] =
      selectedAnchor.handleMode === 'aligned' ? 'broken' : 'aligned';
    playToggle(nextMode === 'aligned');
    const nextAnchors = bezierAnchors.map((a) =>
      a.id === selectedAnchor.id ? { ...a, handleMode: nextMode } : a
    );
    onAnchorsChange(activeMeta.id, nextAnchors, activeRgbAxis);
  };

  const curvePath = useMemo(() => {
    return densePoints
      .map(
        (pt, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${toX(pt.t).toFixed(2)} ${toY(pt.y).toFixed(2)}`
      )
      .join(' ');
  }, [densePoints, yMin, yMax, invertYAxis]);

  const strokePaint = activeRgbAxis
    ? RGB_AXIS_COLORS[activeRgbAxis].main
    : isRgbMerged || isRgbGradient
    ? 'url(#rgbMergedGrad)'
    : 'url(#curveStrokeGrad)';

  const dotCoords = useMemo(() => {
    if (samples.length > 128) return [];
    return samples.map((s) => {
      let rawVal = 0;
      let color = sampleCurveGradientColor(s.t);
      let isOob = false;

      if (activeRgb) {
        const rgbSample = s.rgbMap[activeRgb.id];
        if (isRgbGradient) {
          let progress = 0;
          if (isRgbGradientFormula) {
            progress =
              rgbPlan?.gradientCompiled && !rgbPlan.gradientError
                ? rgbPlan.gradientCompiled.evaluate({ t: s.t }, config.randomSeed ?? 1)
                : 0;
            rawVal = progress;
          } else if (channelCfg) {
            rawVal = evaluateEasing(
              easing,
              s.t,
              useBezierEdit,
              bezierAnchors,
              channelCfg.power
            );
            progress =
              channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * rawVal;
          }
          const [r, g, b] = interpolateRgbGradient(
            activeRgb.gradient.startHex,
            activeRgb.gradient.endHex,
            activeRgb.gradient.algorithm,
            progress
          );
          color = `#${rgb255ToHex(r, g, b)}`;
        } else if (isRgbMerged && rgbSample) {
          rawVal =
            (0.299 * rgbSample.clampedR +
              0.587 * rgbSample.clampedG +
              0.114 * rgbSample.clampedB) /
            255;
          color = `#${rgbSample.hexClamped}`;
        } else if (activeRgbAxis) {
          color = RGB_AXIS_COLORS[activeRgbAxis].main;
          if (isDragging && useBezierEdit && channelCfg) {
            rawVal = evaluatePiecewiseBezier(bezierAnchors, s.t);
            const mapped =
              channelCfg.leftValue +
              (channelCfg.rightValue - channelCfg.leftValue) * rawVal;
            isOob = mapped < 0 || mapped > 255;
          } else if (rgbSample) {
            const val = rgbSample[activeRgbAxis];
            isOob = val < 0 || val > 255;
            if (activeRgbAxisCfg?.mode === 'formula') {
              rawVal = val;
            } else if (channelCfg) {
              const span = channelCfg.rightValue - channelCfg.leftValue;
              rawVal = Math.abs(span) > 1e-9 ? (val - channelCfg.leftValue) / span : 0;
            }
          }
        }
      } else {
        rawVal =
          isDragging && useBezierEdit
            ? evaluatePiecewiseBezier(bezierAnchors, s.t)
            : s.rawMap[activeMeta.id] ?? 0;
        if (positionBandClip) {
          const mappedVal = isFormulaView
            ? rawVal
            : channelCfg
            ? channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * rawVal
            : rawVal;
          isOob =
            mappedVal < positionBandClip.loVal - 1e-4 ||
            mappedVal > positionBandClip.hiVal + 1e-4;
        }
      }

      return { sample: s, cx: toX(s.t), cy: toY(rawVal), color, isOob };
    });
  }, [
    samples,
    activeRgb,
    isRgbGradient,
    isRgbGradientFormula,
    rgbPlan,
    config.randomSeed,
    isRgbMerged,
    activeRgbAxis,
    activeRgbAxisCfg?.mode,
    isDragging,
    useBezierEdit,
    bezierAnchors,
    channelCfg,
    easing,
    activeMeta.id,
    isFormulaView,
    positionBandClip,
    yMin,
    yMax,
    invertYAxis,
  ]);

  const currentEval = evalDisplayAt(playT);
  const linearPercent = Math.max(0, Math.min(100, playT * 100));

  const updateScrubFromClientX = (clientX: number) => {
    const el = scrubberRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setPlayT(ratio);
  };

  const liveCssFormula =
    isFormulaView || isRgbMerged
      ? null
      : useBezierEdit
      ? formatPiecewiseBezierCss(bezierAnchors)
      : easing.cssText;

  const stripIsChinese = !isFormulaView && !isRgbMerged && !liveCssFormula;

  const handleCopyCss = async () => {
    if (!liveCssFormula) return;
    const ok = await copyTextToClipboard(liveCssFormula);
    if (ok) {
      playSuccess();
      setCopiedCss(true);
      setTimeout(() => setCopiedCss(false), 1600);
    }
  };

  const xTicks = [0, 0.25, 0.5, 0.75, 1];
  const sampleCount = samples.length;

  const rightAxisAccent = activeRgbAxis
    ? RGB_AXIS_COLORS[activeRgbAxis].main
    : activeMeta.category === 'x'
    ? '#38e8ff'
    : '#c084fc';

  const heroFormulaText =
    activeX && activeX.mode === 'formula'
      ? activeX.formula.trim()
      : activeRgbAxisCfg && activeRgbAxisCfg.mode === 'formula'
      ? activeRgbAxisCfg.formula.trim()
      : isRgbGradientFormula && activeRgb
      ? activeRgb.gradient.formula.trim()
      : '';

  const heroFormulaPrefix = isRgbGradientFormula
    ? 'Progress ='
    : activeRgbAxis
    ? `${activeRgbAxis} =`
    : `${activeMeta.name} =`;

  return (
    <section className="panel-card curve-card" aria-label={UI_TEXT.curve.title}>
      {/* Header */}
      <div className="panel-header">
        <div>
          <div className="panel-eyebrow">{UI_TEXT.curve.eyebrow}</div>
          <h2 className="panel-title">{UI_TEXT.curve.title}</h2>
        </div>
        <div className="curve-badges">
          <span
            className={`pill ${
              activeMeta.category === 'x' ? 'pill-cyan' : 'pill-purple'
            }`}
          >
            {activeRgbAxis ? `${activeMeta.name}.${activeRgbAxis}` : activeMeta.name}
          </span>
          <span className="pill pill-neutral">
            {sampleCount} {UI_TEXT.curve.sampleCountSuffix}
          </span>
          <span
            className={`pill ${
              isRgbMerged
                ? 'pill-purple'
                : isFormulaView
                ? 'pill-pink'
                : useBezierEdit
                ? 'pill-purple'
                : 'pill-cyan'
            }`}
          >
            {isRgbGradient
              ? '渐变进度'
              : isRgbMerged
              ? 'RGB 合并'
              : isFormulaView
              ? UI_TEXT.curve.modeFormula
              : useBezierEdit
              ? `${UI_TEXT.curve.modeBezier} · ${bezierAnchors.length}`
              : UI_TEXT.curve.modeMath}
          </span>
        </div>
      </div>

      {/* Hero Title */}
      <div className="curve-hero-row">
        <div className="curve-hero-main">
          <h3
            className="curve-name"
            title={isFormulaView ? `${heroFormulaPrefix} ${heroFormulaText}` : undefined}
          >
            {isRgbMerged ? (
              <>
                <span className="curve-index rgb-text-grad">{activeMeta.name}</span>
                <span className="curve-title-text">RGB 色彩渐变</span>
              </>
            ) : isRgbGradient && activeRgb ? (
              <>
                <span className="curve-index rgb-text-grad">{activeMeta.name}</span>
                <span className="curve-title-text">
                  #{activeRgb.gradient.startHex} → #{activeRgb.gradient.endHex}
                </span>
                {useBezierEdit && (
                  <span className="curve-free-tag">
                    {UI_TEXT.curve.freeEditSuffix}
                  </span>
                )}
              </>
            ) : isFormulaView ? (
              <>
                <span className="curve-index">{heroFormulaPrefix}</span>
                <span className="curve-formula-text">{heroFormulaText || '—'}</span>
              </>
            ) : (
              <>
                <span className="curve-index">#{easing.indexLabel}</span>
                <span className="curve-title-text">{easing.name}</span>
                {useBezierEdit && (
                  <span className="curve-free-tag">
                    {UI_TEXT.curve.freeEditSuffix}
                  </span>
                )}
              </>
            )}
          </h3>
          {isRgbGradient && activeRgb ? (
            <div className="curve-subtitle">
              {RGB_GRADIENT_ALGO_MAP[activeRgb.gradient.algorithm]?.shortLabel ?? 'RGB 渐变'} ·{' '}
              {isRgbGradientFormula
                ? `Progress = ${activeRgb.gradient.formula.trim() || '—'}`
                : `${easing.name}${
                    easing.supportsPower && !useBezierEdit ? ` (p = ${channelCfg?.power})` : ''
                  }`}
            </div>
          ) : !isFormulaView && !isRgbMerged && channelCfg ? (
            <div className="curve-subtitle">
              {easing.subtitle}
              {easing.supportsPower && !useBezierEdit ? ` · p = ${channelCfg.power}` : ''}
            </div>
          ) : null}
        </div>
        <span className="pill pill-mono">
          {isRgbGradient
            ? isRgbGradientFormula
              ? 'RGB / F(T)'
              : 'RGB / GRADIENT'
            : isRgbMerged
            ? 'RGB / MERGED'
            : isFormulaView
            ? activeRgbAxis
              ? `${activeRgbAxis} = F(...)`
              : 'F(X)'
            : easing.badge}
        </span>
      </div>

      {/* Formula / CSS / Free Bezier Strip */}
      <div className="css-strip">
        <div className="css-strip-left">
          <span className="css-tag">
            {isRgbMerged
              ? 'RGB'
              : isRgbGradientFormula
              ? 'f(t)'
              : isFormulaView
              ? UI_TEXT.curve.tagFormula
              : useBezierEdit
              ? UI_TEXT.curve.tagBezier
              : UI_TEXT.curve.tagCss}
          </span>
          <span className={`css-value ${stripIsChinese || isRgbMerged ? 'sans' : ''}`}>
            {isRgbMerged
              ? '合并预览RGB色彩渐变'
              : isFormulaView
              ? `${heroFormulaPrefix} ${heroFormulaText || '—'}`
              : liveCssFormula ??
                (useBezierEdit
                  ? UI_TEXT.curve.customPiecewiseText
                  : UI_TEXT.curve.mathFormulaFallback)}
          </span>
        </div>
        {liveCssFormula && (
          <button
            type="button"
            className="css-copy-btn"
            onClick={handleCopyCss}
            title={UI_TEXT.curve.copyCssTitle}
          >
            {copiedCss ? <Check size={13} color="#34d399" /> : <Copy size={13} />}
          </button>
        )}
      </div>

      {/* Compact Bezier Edit Toolbar */}
      {useBezierEdit && channelCfg && (
        <div className="bezier-toolbar">
          <span className="bezier-node-stat">
            {selectedAnchor
              ? `t=${selectedAnchor.x.toFixed(2)}  ${UI_TEXT.curve.leftAxisName}=${selectedAnchor.y.toFixed(2)}  ${UI_TEXT.curve.rightAxisName}=${formatAxisTick(
                  channelCfg.leftValue +
                    (channelCfg.rightValue - channelCfg.leftValue) * selectedAnchor.y
                )}`
              : `${bezierAnchors.length} 节点`}
          </span>
          <div className="bezier-toolbar-actions">
            {selectedIsInterior && selectedAnchor && (
              <>
                <button
                  type="button"
                  className="mini-tool-btn"
                  onClick={handleToggleHandleMode}
                >
                  {selectedAnchor.handleMode === 'aligned' ? (
                    <>
                      <Link2 size={12} />
                      <span>{UI_TEXT.curve.btnAlign}</span>
                    </>
                  ) : (
                    <>
                      <Unlink2 size={12} />
                      <span>{UI_TEXT.curve.btnBreak}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className="mini-tool-btn danger"
                  onClick={handleDeleteSelectedNode}
                >
                  <Trash2 size={12} />
                  <span>{UI_TEXT.curve.btnDeleteNode}</span>
                </button>
              </>
            )}
            <button
              type="button"
              className="mini-tool-btn"
              onClick={() => {
                playTap();
                setSelectedAnchorId(null);
                onResetAnchors(activeMeta.id, activeRgbAxis);
              }}
            >
              <RotateCcw size={12} />
              <span>{UI_TEXT.curve.btnReset}</span>
            </button>
          </div>
        </div>
      )}

      {/* High-FPS Interactive SVG Curve Chart */}
      <div
        className={`chart-stage ${useBezierEdit ? 'edit-mode' : ''}`}
        onMouseLeave={() => setHover(null)}
        onClick={() => {
          if (useBezierEdit && !isDragging) {
            setSelectedAnchorId(null);
          }
        }}
      >
        <svg
          ref={svgRef}
          className="chart-svg"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={UI_TEXT.curve.title}
        >
          <defs>
            <linearGradient
              id="curveStrokeGrad"
              gradientUnits="userSpaceOnUse"
              x1={PAD_L}
              y1={0}
              x2={VIEW_W - PAD_R}
              y2={0}
            >
              <stop offset="0%" stopColor="#38e8ff" />
              <stop offset="32%" stopColor="#6366f1" />
              <stop offset="65%" stopColor="#ec4899" />
              <stop offset="100%" stopColor="#f472b6" />
            </linearGradient>

            {mergedRgbStops && (
              <linearGradient
                id="rgbMergedGrad"
                gradientUnits="userSpaceOnUse"
                x1={PAD_L}
                y1={0}
                x2={VIEW_W - PAD_R}
                y2={0}
              >
                {mergedRgbStops.map((st, i) => (
                  <stop key={i} offset={st.offset} stopColor={st.color} />
                ))}
              </linearGradient>
            )}

            <linearGradient id="curveSpawnBandGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(52, 211, 153, 0.12)" />
              <stop offset="50%" stopColor="rgba(56, 232, 255, 0.09)" />
              <stop offset="100%" stopColor="rgba(244, 114, 182, 0.12)" />
            </linearGradient>

            {/* Clip paths for in-bounds crisp vs out-of-bounds semi-transparent preview (RGB [0,255] or [SPAWN,DESTROY]) */}
            {activeValidClip && (
              <>
                <clipPath id="rgbInBoundsClip">
                  <rect
                    x={0}
                    y={activeValidClip.yTop}
                    width={VIEW_W}
                    height={Math.max(0, activeValidClip.yBottom - activeValidClip.yTop)}
                  />
                </clipPath>
                <clipPath id="rgbOutBoundsClip">
                  <rect x={0} y={0} width={VIEW_W} height={Math.max(0, activeValidClip.yTop)} />
                  <rect
                    x={0}
                    y={activeValidClip.yBottom}
                    width={VIEW_W}
                    height={Math.max(0, VIEW_H - activeValidClip.yBottom)}
                  />
                </clipPath>
              </>
            )}
          </defs>

          {/* English Dual Axis Titles */}
          <text
            x={PAD_L - 8}
            y={15}
            textAnchor="end"
            fill="#94a3b8"
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.06em"
            fontFamily="var(--font-mono)"
          >
            {isRgbMerged ? 'Lum' : UI_TEXT.curve.leftAxisName}
          </text>
          <text
            x={isRgbGradient ? VIEW_W - 4 : VIEW_W - PAD_R + 8}
            y={15}
            textAnchor={isRgbGradient ? 'end' : 'start'}
            fill={rightAxisAccent}
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.06em"
            fontFamily="var(--font-mono)"
          >
            {isRgbGradient ? 'Progress' : activeRgb ? '0-255' : UI_TEXT.curve.rightAxisName}
          </text>

          {/* Layered Region Highlights in Note Position mode: JLINE (±4.8) -> [APPEAR, SPAWN] -> prominent [SPAWN, DESTROY] */}
          {positionBandClip && (() => {
            const clampPlotY = (y: number) => Math.max(PAD_T, Math.min(VIEW_H - PAD_B, y));
            const inPlot = (y: number | null): y is number =>
              y !== null && y >= PAD_T - 2 && y <= VIEW_H - PAD_B + 2;

            const jTop =
              positionBandClip.yJlineNeg !== null && positionBandClip.yJlinePos !== null
                ? clampPlotY(Math.min(positionBandClip.yJlineNeg, positionBandClip.yJlinePos))
                : null;
            const jBot =
              positionBandClip.yJlineNeg !== null && positionBandClip.yJlinePos !== null
                ? clampPlotY(Math.max(positionBandClip.yJlineNeg, positionBandClip.yJlinePos))
                : null;

            const appTop =
              positionBandClip.yAppear !== null && positionBandClip.ySpawn !== null
                ? clampPlotY(Math.min(positionBandClip.yAppear, positionBandClip.ySpawn))
                : null;
            const appBot =
              positionBandClip.yAppear !== null && positionBandClip.ySpawn !== null
                ? clampPlotY(Math.max(positionBandClip.yAppear, positionBandClip.ySpawn))
                : null;

            const bandTop = clampPlotY(positionBandClip.yTop);
            const bandBot = clampPlotY(positionBandClip.yBottom);
            const destroyMatchesPosJl =
              positionBandClip.yDestroy !== null &&
              positionBandClip.yJlinePos !== null &&
              Math.abs(positionBandClip.yDestroy - positionBandClip.yJlinePos) < 2;
            const destroyMatchesNegJl =
              positionBandClip.yDestroy !== null &&
              positionBandClip.yJlineNeg !== null &&
              Math.abs(positionBandClip.yDestroy - positionBandClip.yJlineNeg) < 2;

            return (
              <g className="curve-spawn-destroy-band">
                {/* 1. JLINE [-4.8, +4.8] subtle base zone */}
                {jTop !== null && jBot !== null && jBot > jTop && (
                  <rect
                    x={PAD_L}
                    y={jTop}
                    width={PLOT_W}
                    height={jBot - jTop}
                    fill="rgba(251, 191, 36, 0.045)"
                  />
                )}
                {/* 2. [APPEAR, SPAWN] fade-in zone */}
                {appTop !== null && appBot !== null && appBot > appTop && (
                  <rect
                    x={PAD_L}
                    y={appTop}
                    width={PLOT_W}
                    height={appBot - appTop}
                    fill="rgba(129, 140, 248, 0.11)"
                  />
                )}
                {/* 3. [SPAWN, DESTROY] strongest primary highlight zone */}
                {bandBot > bandTop && (
                  <rect
                    x={PAD_L}
                    y={bandTop}
                    width={PLOT_W}
                    height={bandBot - bandTop}
                    fill="url(#curveSpawnBandGrad)"
                  />
                )}
                {/* JLINE -4.8 & +4.8 lines */}
                {inPlot(positionBandClip.yJlineNeg) && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={positionBandClip.yJlineNeg}
                      x2={VIEW_W - PAD_R}
                      y2={positionBandClip.yJlineNeg}
                      stroke="rgba(251, 191, 36, 0.52)"
                      strokeWidth={1}
                      strokeDasharray="5 3"
                    />
                    <text
                      x={PAD_L + 4}
                      y={positionBandClip.yJlineNeg - 3}
                      fill="rgba(252, 211, 77, 0.82)"
                      fontSize="8.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="600"
                    >
                      {destroyMatchesNegJl ? 'JLINE · DESTROY' : 'JLINE -4.8'}
                    </text>
                  </>
                )}
                {inPlot(positionBandClip.yJlinePos) && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={positionBandClip.yJlinePos}
                      x2={VIEW_W - PAD_R}
                      y2={positionBandClip.yJlinePos}
                      stroke="rgba(251, 191, 36, 0.52)"
                      strokeWidth={1}
                      strokeDasharray="5 3"
                    />
                    {!destroyMatchesPosJl && (
                      <text
                        x={PAD_L + 4}
                        y={positionBandClip.yJlinePos - 3}
                        fill="rgba(252, 211, 77, 0.82)"
                        fontSize="8.5"
                        fontFamily="var(--font-mono)"
                        fontWeight="600"
                      >
                        JLINE 4.8
                      </text>
                    )}
                  </>
                )}
                {/* APPEAR line */}
                {inPlot(positionBandClip.yAppear) && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={positionBandClip.yAppear}
                      x2={VIEW_W - PAD_R}
                      y2={positionBandClip.yAppear}
                      stroke="rgba(129, 140, 248, 0.58)"
                      strokeWidth={1}
                      strokeDasharray="2 3"
                    />
                    <text
                      x={PAD_L + 4}
                      y={positionBandClip.yAppear - 3}
                      fill="rgba(165, 180, 252, 0.88)"
                      fontSize="8.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="600"
                    >
                      APPEAR
                    </text>
                  </>
                )}
                {/* SPAWN line */}
                {inPlot(positionBandClip.ySpawn) && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={positionBandClip.ySpawn}
                      x2={VIEW_W - PAD_R}
                      y2={positionBandClip.ySpawn}
                      stroke="rgba(52, 211, 153, 0.78)"
                      strokeWidth={1.3}
                      strokeDasharray="4 3"
                    />
                    <text
                      x={PAD_L + 4}
                      y={positionBandClip.ySpawn - 3}
                      fill="rgba(110, 231, 183, 0.92)"
                      fontSize="8.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      SPAWN
                    </text>
                  </>
                )}
                {/* DESTROY line */}
                {inPlot(positionBandClip.yDestroy) && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={positionBandClip.yDestroy}
                      x2={VIEW_W - PAD_R}
                      y2={positionBandClip.yDestroy}
                      stroke="rgba(244, 114, 182, 0.82)"
                      strokeWidth={1.4}
                      strokeDasharray="4 3"
                    />
                    <text
                      x={PAD_L + 4}
                      y={
                        destroyMatchesPosJl || destroyMatchesNegJl
                          ? positionBandClip.yDestroy + 10
                          : positionBandClip.yDestroy - 3
                      }
                      fill="rgba(249, 168, 212, 0.94)"
                      fontSize="8.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      {destroyMatchesPosJl ? 'JLINE · DESTROY' : 'DESTROY'}
                    </text>
                  </>
                )}
              </g>
            );
          })()}

          {/* Horizontal Grid + Dual Y Ticks */}
          {yTicks.map((tick, tIdx) => {
            const yPos = toY(tick);
            const isPrimary = !isFormulaView && (tick === 0 || tick === 1);
            const mappedTick = isRgbMerged
              ? tick * 255
              : isFormulaView
              ? tick
              : channelCfg
              ? channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * tick
              : tick;
            return (
              <g key={`y-${tIdx}-${tick}`}>
                <line
                  x1={PAD_L}
                  y1={yPos}
                  x2={VIEW_W - PAD_R}
                  y2={yPos}
                  stroke={
                    isPrimary
                      ? 'rgba(148, 163, 184, 0.17)'
                      : 'rgba(148, 163, 184, 0.08)'
                  }
                  strokeWidth={1}
                />
                <text
                  x={PAD_L - 8}
                  y={yPos + 3.5}
                  textAnchor="end"
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {formatAxisTick(tick)}
                </text>
                <text
                  x={VIEW_W - PAD_R + 8}
                  y={yPos + 3.5}
                  textAnchor="start"
                  fill={rightAxisAccent}
                  opacity={0.82}
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {formatAxisTick(mappedTick)}
                </text>
              </g>
            );
          })}

          {/* RGB [0, 255] dashed limit guide lines */}
          {rgbValidClip &&
            rgbValidClip.rawAt0 !== null &&
            rgbValidClip.rawAt255 !== null && (
              <>
                {[rgbValidClip.rawAt0, rgbValidClip.rawAt255].map((limRaw, idx) => {
                  const ly = toY(limRaw);
                  if (ly < PAD_T - 4 || ly > VIEW_H - PAD_B + 4) return null;
                  return (
                    <line
                      key={`lim-${idx}`}
                      x1={PAD_L}
                      y1={ly}
                      x2={VIEW_W - PAD_R}
                      y2={ly}
                      stroke="rgba(251, 113, 133, 0.35)"
                      strokeWidth={1}
                      strokeDasharray="4 4"
                    />
                  );
                })}
              </>
            )}

          {/* Vertical Grid & X Labels */}
          {xTicks.map((tick) => {
            const xPos = toX(tick);
            return (
              <g key={`x-${tick}`}>
                <line
                  x1={xPos}
                  y1={PAD_T}
                  x2={xPos}
                  y2={VIEW_H - PAD_B}
                  stroke={
                    tick === 0 || tick === 1
                      ? 'rgba(148, 163, 184, 0.14)'
                      : 'rgba(148, 163, 184, 0.07)'
                  }
                  strokeWidth={1}
                />
                <text
                  x={xPos}
                  y={VIEW_H - 9}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Linear playhead guide line */}
          <line
            x1={toX(playT)}
            y1={PAD_T}
            x2={toX(playT)}
            y2={VIEW_H - PAD_B}
            stroke="rgba(56, 232, 255, 0.25)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />

          {/* Subtle R/G/B background traces in Merged RGB mode */}
          {mergedSubPaths && (
            <g opacity={0.28}>
              <path d={mergedSubPaths.R} fill="none" stroke={RGB_AXIS_COLORS.R.main} strokeWidth={1.3} />
              <path d={mergedSubPaths.G} fill="none" stroke={RGB_AXIS_COLORS.G.main} strokeWidth={1.3} />
              <path d={mergedSubPaths.B} fill="none" stroke={RGB_AXIS_COLORS.B.main} strokeWidth={1.3} />
            </g>
          )}

          {/* Main Curve (with out-of-bounds semi-transparent ghosting for RGB [0,255] or [SPAWN,DESTROY]!) */}
          <g className="curve-intro-sweep">
            {activeValidClip ? (
              <>
                {/* Out-of-bounds faded/semi-transparent curve */}
                <g clipPath="url(#rgbOutBoundsClip)">
                  <path
                    d={curvePath}
                    fill="none"
                    stroke={strokePaint}
                    strokeWidth={6}
                    strokeLinecap="round"
                    opacity={0.07}
                  />
                  <path
                    d={curvePath}
                    fill="none"
                    stroke={strokePaint}
                    strokeWidth={2.1}
                    strokeDasharray={rgbValidClip ? '5 4' : undefined}
                    strokeLinecap="round"
                    opacity={0.3}
                  />
                </g>
                {/* In-bounds crisp glowing curve */}
                <g clipPath="url(#rgbInBoundsClip)">
                  <path
                    d={curvePath}
                    fill="none"
                    stroke={strokePaint}
                    strokeWidth={8}
                    strokeLinecap="round"
                    opacity={0.12}
                  />
                  <path
                    d={curvePath}
                    fill="none"
                    stroke={strokePaint}
                    strokeWidth={4.4}
                    strokeLinecap="round"
                    opacity={0.24}
                  />
                  <path
                    d={curvePath}
                    fill="none"
                    stroke={strokePaint}
                    strokeWidth={2.45}
                    strokeLinecap="round"
                  />
                </g>
              </>
            ) : (
              <>
                <path
                  d={curvePath}
                  fill="none"
                  stroke={strokePaint}
                  strokeWidth={isRgbMerged ? 11 : 8}
                  strokeLinecap="round"
                  opacity={isRgbMerged ? 0.2 : 0.11}
                />
                <path
                  d={curvePath}
                  fill="none"
                  stroke={strokePaint}
                  strokeWidth={isRgbMerged ? 6.5 : 4.4}
                  strokeLinecap="round"
                  opacity={isRgbMerged ? 0.36 : 0.22}
                />
                <path
                  d={curvePath}
                  fill="none"
                  stroke={strokePaint}
                  strokeWidth={isRgbMerged ? 3.8 : 2.35}
                  strokeLinecap="round"
                />
              </>
            )}
          </g>

          {/* Clickable hit curve in Bezier Edit mode */}
          {useBezierEdit && (
            <path
              d={curvePath}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              style={{ cursor: 'crosshair' }}
              onClick={handleCurveClickToAddNode}
            />
          )}

          {/* Sample Dots */}
          {dotCoords.map(({ sample: s, cx, cy, color, isOob }, idx) => {
            const isEdge = idx === 0 || idx === dotCoords.length - 1;
            if (useBezierEdit && isEdge) return null;
            return (
              <g
                key={s.index}
                style={{ cursor: useBezierEdit ? 'crosshair' : 'pointer' }}
                onMouseEnter={() => {
                  if (!isDragging) setHover({ sample: s, px: cx, py: cy });
                }}
              >
                {!useBezierEdit && <circle cx={cx} cy={cy} r={7} fill="transparent" />}
                {isEdge ? (
                  <>
                    <circle cx={cx} cy={cy} r={5.5} fill={color} opacity={isOob ? 0.14 : 0.26} />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={3.3}
                      fill={idx === 0 ? '#0b1220' : color}
                      stroke={color}
                      strokeWidth={1.75}
                      opacity={isOob ? 0.42 : 1}
                    />
                  </>
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={dotCoords.length > 64 ? 1.85 : useBezierEdit ? 2.0 : 2.6}
                    fill="#0b1020"
                    opacity={isOob ? 0.35 : useBezierEdit ? 0.55 : 1}
                    stroke={color}
                    strokeWidth={1.35}
                  />
                )}
              </g>
            );
          })}

          {/* Playhead curve marker */}
          <circle
            cx={toX(playT)}
            cy={toY(currentEval.raw)}
            r={6}
            fill={currentEval.rgbHex ?? 'rgba(56, 232, 255, 0.24)'}
            opacity={currentEval.rgbHex ? 0.35 : 1}
          />
          <circle
            cx={toX(playT)}
            cy={toY(currentEval.raw)}
            r={3}
            fill={currentEval.rgbHex ?? '#67e8f9'}
          />

          {/* PR / AE Bezier Handles & Editable Nodes */}
          {useBezierEdit &&
            bezierAnchors.map((anchor, idx) => {
              const ax = toX(anchor.x);
              const ay = toY(anchor.y);
              const hasIn = idx > 0;
              const hasOut = idx < bezierAnchors.length - 1;
              const isInterior = hasIn && hasOut;
              const isSelected = anchor.id === selectedAnchorId;

              const inX = toX(anchor.x + anchor.inHandle.dx);
              const inY = toY(anchor.y + anchor.inHandle.dy);
              const outX = toX(anchor.x + anchor.outHandle.dx);
              const outY = toY(anchor.y + anchor.outHandle.dy);

              return (
                <g key={anchor.id}>
                  {hasIn && (
                    <g>
                      <line
                        x1={ax}
                        y1={ay}
                        x2={inX}
                        y2={inY}
                        stroke={isSelected ? '#38e8ff' : 'rgba(148, 163, 184, 0.65)'}
                        strokeWidth={1.4}
                      />
                      <circle
                        cx={inX}
                        cy={inY}
                        r={11}
                        fill="transparent"
                        style={{ cursor: 'grab' }}
                        onPointerDown={(e) =>
                          startDrag(e, { kind: 'inHandle', anchorId: anchor.id })
                        }
                      />
                      <circle
                        cx={inX}
                        cy={inY}
                        r={4.2}
                        fill={isSelected ? '#38e8ff' : '#e2e8f0'}
                        stroke="#070a13"
                        strokeWidth={1.6}
                        style={{ pointerEvents: 'none' }}
                      />
                    </g>
                  )}

                  {hasOut && (
                    <g>
                      <line
                        x1={ax}
                        y1={ay}
                        x2={outX}
                        y2={outY}
                        stroke={isSelected ? '#f472b6' : 'rgba(148, 163, 184, 0.65)'}
                        strokeWidth={1.4}
                      />
                      <circle
                        cx={outX}
                        cy={outY}
                        r={11}
                        fill="transparent"
                        style={{ cursor: 'grab' }}
                        onPointerDown={(e) =>
                          startDrag(e, { kind: 'outHandle', anchorId: anchor.id })
                        }
                      />
                      <circle
                        cx={outX}
                        cy={outY}
                        r={4.2}
                        fill={isSelected ? '#f472b6' : '#e2e8f0'}
                        stroke="#070a13"
                        strokeWidth={1.6}
                        style={{ pointerEvents: 'none' }}
                      />
                    </g>
                  )}

                  <g
                    style={{ cursor: isInterior ? 'move' : 'ns-resize' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedAnchorId(anchor.id);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (isInterior) {
                        playSoftDelete();
                        onAnchorsChange(
                          activeMeta.id,
                          bezierAnchors.filter((a) => a.id !== anchor.id),
                          activeRgbAxis
                        );
                        setSelectedAnchorId(null);
                      }
                    }}
                    onPointerDown={(e) =>
                      startDrag(e, { kind: 'anchor', anchorId: anchor.id })
                    }
                  >
                    <circle cx={ax} cy={ay} r={11} fill="transparent" />
                    {isInterior ? (
                      <rect
                        x={ax - 5}
                        y={ay - 5}
                        width={10}
                        height={10}
                        rx={1.5}
                        transform={`rotate(45 ${ax} ${ay})`}
                        fill={isSelected ? '#38e8ff' : '#0b1020'}
                        stroke={anchor.handleMode === 'broken' ? '#fbbf24' : '#38e8ff'}
                        strokeWidth={2}
                      />
                    ) : (
                      <circle
                        cx={ax}
                        cy={ay}
                        r={5.2}
                        fill={isSelected ? '#38e8ff' : '#0b1020'}
                        stroke="#67e8f9"
                        strokeWidth={2}
                      />
                    )}
                  </g>
                </g>
              );
            })}
        </svg>

        {hover && !isDragging && (
          <div
            className="chart-tooltip"
            style={{
              left: `${Math.min(70, Math.max(6, (hover.px / VIEW_W) * 100))}%`,
              top: `${Math.max(8, (hover.py / VIEW_H) * 100 - 18)}%`,
            }}
          >
            #{hover.sample.index} · t {hover.sample.t.toFixed(3)} ·{' '}
            {activeRgb && hover.sample.rgbMap[activeRgb.id]
              ? activeRgbAxis
                ? `${activeRgbAxis} ${Math.round(hover.sample.rgbMap[activeRgb.id][activeRgbAxis])}`
                : `#${hover.sample.rgbMap[activeRgb.id].hexClamped}`
              : `${activeMeta.name} ${formatNumericValue(
                  hover.sample.valMap[activeMeta.id] ?? 0,
                  config.precision
                )}`}
          </div>
        )}
      </div>

      {/* Strictly Linear Time Playback Bar */}
      <div className="playback-row">
        <button
          type="button"
          className="play-btn"
          onClick={handleTogglePlay}
          title={isPlaying ? UI_TEXT.curve.pauseTitle : UI_TEXT.curve.playTitle}
          aria-label={isPlaying ? UI_TEXT.curve.pauseTitle : UI_TEXT.curve.playTitle}
        >
          {isPlaying ? <Pause size={14} /> : <Play size={14} style={{ marginLeft: 1 }} />}
        </button>

        <div
          ref={scrubberRef}
          className="scrubber-track"
          onPointerDown={(e) => {
            isScrubbingRef.current = true;
            setIsPlaying(false);
            e.currentTarget.setPointerCapture(e.pointerId);
            updateScrubFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (isScrubbingRef.current) {
              updateScrubFromClientX(e.clientX);
            }
          }}
          onPointerUp={() => {
            isScrubbingRef.current = false;
          }}
          onPointerCancel={() => {
            isScrubbingRef.current = false;
          }}
        >
          <div className="scrubber-rail">
            <div className="scrubber-fill" style={{ width: `${linearPercent}%` }} />
            <div className="scrubber-orb" style={{ left: `${linearPercent}%` }} />
          </div>
        </div>

        <div className="playback-right-cluster">
          {(showPlaybackBpmDiv ?? config.alphaMode) && (
            <div
              className="playback-speed-controls"
              title={`按谱面速度播放：总时长 ${(playbackDurationMs / 1000).toFixed(2)}s`}
            >
              <label className="playback-speed-label" htmlFor="input-playback-bpm">
                BPM
              </label>
              <NumericInput
                id="input-playback-bpm"
                className="playback-speed-input"
                value={playbackBpm}
                mode="decimal"
                allowNegative={false}
                min={1}
                max={9999}
                fallback={120}
                onCommit={onPlaybackBpmChange}
              />
              <label
                className="playback-speed-label playback-div-label"
                htmlFor="input-playback-div"
              >
                分音
              </label>
              <NumericInput
                id="input-playback-div"
                className="playback-speed-input div-input"
                value={playbackDiv}
                mode="integer"
                allowNegative={false}
                min={1}
                max={9999}
                fallback={16}
                onCommit={onPlaybackDivChange}
              />
            </div>
          )}

          {showInvertYAxisToggle && onInvertYAxisChange && (
            <div className="playback-invert-toggle" title="翻转纵轴方向（向下增长，符合音符下落直觉）">
              <span className="playback-speed-label">翻转纵轴</span>
              <label className="mini-switch-btn" aria-label="翻转纵轴">
                <input
                  type="checkbox"
                  checked={invertYAxis}
                  onChange={(e) => {
                    playToggle(e.target.checked);
                    onInvertYAxisChange(e.target.checked);
                  }}
                />
                <span className="mini-switch-track" aria-hidden="true">
                  <span className="mini-switch-thumb" />
                </span>
              </label>
            </div>
          )}

          <div className="telemetry-readout">
            {(isRgbMerged || isRgbGradient) && currentEval.rgbHex ? (
              <>
                <span
                  className="rgb-swatch-dot"
                  style={{ backgroundColor: currentEval.rgbHex }}
                />
                <span>{currentEval.rgbHex}</span>
              </>
            ) : (
              <>
                <span className="dim">{activeRgbAxis ?? activeMeta.name}</span>
                <span className="telemetry-num">
                  {activeRgbAxis
                    ? Math.round(currentEval.mapped)
                    : formatNumericValue(currentEval.mapped, config.precision)}
                </span>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export const CurveCard = React.memo(CurveCardInner);
