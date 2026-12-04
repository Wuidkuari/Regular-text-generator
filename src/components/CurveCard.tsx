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
  SamplePoint,
  TokenKey,
  YMode,
  evaluateChannelAt,
  formatNumericValue,
} from '../core/generator';
import { compileMathExpression } from '../core/mathExpr';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard } from '../utils/platform';

interface CurveCardProps {
  activeChannel: TokenKey;
  xChannel: CurveChannelConfig;
  yChannel: CurveChannelConfig;
  yMode: YMode;
  yFormula: string;
  precision: number;
  samples: SamplePoint[];
  onAnchorsChange: (channel: TokenKey, next: BezierAnchor[]) => void;
  onResetAnchors: (channel: TokenKey) => void;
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
  altKey: boolean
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
    const clampedY = Math.max(-5, Math.min(5, dataY));
    updated.y = clampedY;
    if (isInterior) {
      // Allow freely dragging interior anchor across [0.005, 0.995] past neighbor anchors, then re-sort by x
      updated.x = Math.max(0.005, Math.min(0.995, dataX));
      const start = nextAnchors[0];
      const end = nextAnchors[nextAnchors.length - 1];
      const middle = nextAnchors.slice(1, -1).sort((a, b) => a.x - b.x);
      return [start, ...middle, end];
    }
  } else if (target.kind === 'outHandle') {
    if (!hasNext) return anchors;
    // Free dragging without blocking on neighboring anchor x
    const dx = Math.max(-1.5, Math.min(1.5, dataX - anchor.x));
    const dy = Math.max(-5, Math.min(5, dataY - anchor.y));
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
    // Free dragging without blocking on neighboring anchor x
    const dx = Math.max(-1.5, Math.min(1.5, dataX - anchor.x));
    const dy = Math.max(-5, Math.min(5, dataY - anchor.y));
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
  activeChannel,
  xChannel,
  yChannel,
  yMode,
  yFormula,
  precision,
  samples,
  onAnchorsChange,
  onResetAnchors,
}) => {
  const isFormulaView = activeChannel === 'y' && yMode === 'formula';
  const channelCfg = activeChannel === 'x' ? xChannel : yChannel;
  const easing = EASING_MAP[channelCfg.easingId] ?? EASINGS[0];
  const useBezierEdit = !isFormulaView && channelCfg.useBezierEdit;

  // Local high-FPS draft state during active dragging so parent App / textarea aren't re-rendered at 1000Hz
  const [draftAnchors, setDraftAnchors] = useState<BezierAnchor[] | null>(null);
  const bezierAnchors = draftAnchors ?? channelCfg.bezierAnchors;
  const isDragging = draftAnchors !== null;

  const [isPlaying, setIsPlaying] = useState(false);
  const [playT, setPlayT] = useState(0);
  const [copiedCss, setCopiedCss] = useState(false);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const isScrubbingRef = useRef(false);

  // Refs for zero-teardown rAF-batched dragging
  const lockedYRangeRef = useRef<{ yMin: number; yMax: number } | null>(null);
  const dragRectRef = useRef<DOMRect | null>(null);
  const dragTargetRef = useRef<DragTarget | null>(null);
  const dragAnchorsRef = useRef<BezierAnchor[]>(bezierAnchors);
  const pendingPointerRef = useRef<{ clientX: number; clientY: number; altKey: boolean } | null>(
    null
  );
  const dragRafRef = useRef<number>(0);
  const activeChannelRef = useRef<TokenKey>(activeChannel);
  const onAnchorsChangeRef = useRef(onAnchorsChange);

  activeChannelRef.current = activeChannel;
  onAnchorsChangeRef.current = onAnchorsChange;
  if (!isDragging) {
    dragAnchorsRef.current = channelCfg.bezierAnchors;
  }

  const compiledFormula = useMemo(
    () => (isFormulaView ? compileMathExpression(yFormula) : null),
    [isFormulaView, yFormula]
  );

  // Clear draft if channel switches
  useEffect(() => {
    setDraftAnchors(null);
    dragTargetRef.current = null;
    lockedYRangeRef.current = null;
  }, [activeChannel, useBezierEdit]);

  useEffect(() => {
    if (selectedAnchorId && !bezierAnchors.some((a) => a.id === selectedAnchorId)) {
      setSelectedAnchorId(null);
    }
  }, [bezierAnchors, selectedAnchorId]);

  // Linear playback: uniform t from 0 -> 1 and stop cleanly at 1
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTime = performance.now();
    const durationMs = 2400;

    const tick = (now: number) => {
      const dt = now - lastTime;
      lastTime = now;
      if (!isScrubbingRef.current) {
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
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (playT >= 0.999) {
        setPlayT(0);
      }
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
          onAnchorsChange(
            activeChannel,
            bezierAnchors.filter((a) => a.id !== selectedAnchorId)
          );
          setSelectedAnchorId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [useBezierEdit, selectedAnchorId, bezierAnchors, activeChannel, onAnchorsChange]);

  const evalDisplayAt = useCallback(
    (t: number): { raw: number; mapped: number } => {
      if (isFormulaView) {
        const xEval = evaluateChannelAt(xChannel, t);
        const yVal =
          compiledFormula && compiledFormula.ok
            ? compiledFormula.evaluate({ x: xEval.mapped, t })
            : 0;
        return { raw: yVal, mapped: yVal };
      }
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
    },
    [
      isFormulaView,
      xChannel,
      compiledFormula,
      easing,
      useBezierEdit,
      bezierAnchors,
      channelCfg.power,
      channelCfg.leftValue,
      channelCfg.rightValue,
    ]
  );

  // Dense curve points & Y-axis bounds (frozen during drag so cursor never jitters)
  const { densePoints, yMin, yMax, yTicks } = useMemo(() => {
    const steps = isDragging ? 96 : 150;
    const pts: Array<{ t: number; y: number }> = [];
    let minVal = isFormulaView ? Infinity : 0;
    let maxVal = isFormulaView ? -Infinity : 1;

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

    if (isFormulaView) {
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
    if (isFormulaView) {
      ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => paddedMin + (paddedMax - paddedMin) * r);
    } else {
      const set = new Set<number>([0, 0.25, 0.5, 0.75, 1]);
      if (paddedMax > 1.04) set.add(Number(paddedMax.toFixed(1)));
      if (paddedMin < -0.04) set.add(Number(paddedMin.toFixed(1)));
      ticks = Array.from(set).sort((a, b) => a - b);
    }

    return { densePoints: pts, yMin: paddedMin, yMax: paddedMax, yTicks: ticks };
  }, [isDragging, isFormulaView, evalDisplayAt, useBezierEdit, bezierAnchors]);

  const toX = (t: number) => PAD_L + t * PLOT_W;
  const toY = (y: number) => {
    const span = yMax - yMin || 1;
    return PAD_T + PLOT_H - ((y - yMin) / span) * PLOT_H;
  };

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
    const y = range.yMin + ((PAD_T + PLOT_H - svgY) / PLOT_H) * span;
    return { x, y };
  };

  // Cleanup any in-flight drag listeners on unmount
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
    if (!svg) return;

    // Snapshot bounding rect & Y-axis range ONCE at drag start (zero layout reflow mid-drag)
    const rect = svg.getBoundingClientRect();
    const lockedRange = { yMin, yMax };
    dragRectRef.current = rect;
    lockedYRangeRef.current = lockedRange;
    dragTargetRef.current = target;
    dragAnchorsRef.current = channelCfg.bezierAnchors;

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

      const { x, y } = clientToDataWithRect(
        ptr.clientX,
        ptr.clientY,
        activeRect,
        activeRange
      );
      const next = applyDragToAnchors(
        dragAnchorsRef.current,
        activeTarget,
        x,
        y,
        ptr.altKey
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
      onAnchorsChangeRef.current(activeChannelRef.current, committed);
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
    onAnchorsChange(activeChannel, next);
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
    onAnchorsChange(
      activeChannel,
      bezierAnchors.filter((a) => a.id !== selectedAnchorId)
    );
    setSelectedAnchorId(null);
  };

  const handleToggleHandleMode = () => {
    if (!selectedIsInterior || !selectedAnchor) return;
    const nextMode: BezierAnchor['handleMode'] =
      selectedAnchor.handleMode === 'aligned' ? 'broken' : 'aligned';
    const nextAnchors = bezierAnchors.map((a) =>
      a.id === selectedAnchor.id ? { ...a, handleMode: nextMode } : a
    );
    onAnchorsChange(activeChannel, nextAnchors);
  };

  const curvePath = useMemo(() => {
    return densePoints
      .map(
        (pt, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${toX(pt.t).toFixed(2)} ${toY(pt.y).toFixed(2)}`
      )
      .join(' ');
  }, [densePoints, yMin, yMax]);

  // Precompute sample dot positions directly from draftAnchors during drag for 120fps lockstep sync
  const dotCoords = useMemo(() => {
    if (samples.length > 128) return [];
    return samples.map((s) => {
      const rawVal =
        isDragging && useBezierEdit
          ? evaluatePiecewiseBezier(bezierAnchors, s.t)
          : activeChannel === 'x'
          ? s.rawX
          : s.rawY;
      return {
        sample: s,
        cx: toX(s.t),
        cy: toY(rawVal),
        color: sampleCurveGradientColor(s.t),
      };
    });
  }, [samples, isDragging, useBezierEdit, bezierAnchors, activeChannel, yMin, yMax]);

  const currentEval = evalDisplayAt(playT);
  const linearPercent = Math.max(0, Math.min(100, playT * 100));

  const updateScrubFromClientX = (clientX: number) => {
    const el = scrubberRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setPlayT(ratio);
  };

  const liveCssFormula = isFormulaView
    ? null
    : useBezierEdit
    ? formatPiecewiseBezierCss(bezierAnchors)
    : easing.cssText;

  const stripIsChinese = !isFormulaView && !liveCssFormula;

  const handleCopyCss = async () => {
    if (!liveCssFormula) return;
    const ok = await copyTextToClipboard(liveCssFormula);
    if (ok) {
      setCopiedCss(true);
      setTimeout(() => setCopiedCss(false), 1600);
    }
  };

  const xTicks = [0, 0.25, 0.5, 0.75, 1];
  const sampleCount = samples.length;
  const channelBadgeText =
    activeChannel === 'x' ? UI_TEXT.config.channelX : UI_TEXT.config.channelY;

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
            className={`pill ${activeChannel === 'x' ? 'pill-cyan' : 'pill-pink'}`}
          >
            {channelBadgeText}
          </span>
          <span className="pill pill-neutral">
            {sampleCount} {UI_TEXT.curve.sampleCountSuffix}
          </span>
          <span
            className={`pill ${
              isFormulaView
                ? 'pill-pink'
                : useBezierEdit
                ? 'pill-purple'
                : 'pill-cyan'
            }`}
          >
            {isFormulaView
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
          <h3 className="curve-name" title={isFormulaView ? `y = ${yFormula.trim()}` : undefined}>
            {isFormulaView ? (
              <>
                <span className="curve-index">y =</span>
                <span className="curve-formula-text">{yFormula.trim() || '—'}</span>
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
          {!isFormulaView && (
            <div className="curve-subtitle">
              {easing.subtitle}
              {easing.supportsPower && !useBezierEdit ? ` · p = ${channelCfg.power}` : ''}
            </div>
          )}
        </div>
        <span className="pill pill-mono">
          {isFormulaView ? 'Y = F(X)' : easing.badge}
        </span>
      </div>

      {/* Formula / CSS / Free Bezier Info Bar */}
      <div className="css-strip">
        <div className="css-strip-left">
          <span className="css-tag">
            {isFormulaView
              ? UI_TEXT.curve.tagFormula
              : useBezierEdit
              ? UI_TEXT.curve.tagBezier
              : UI_TEXT.curve.tagCss}
          </span>
          <span className={`css-value ${stripIsChinese ? 'sans' : ''}`}>
            {isFormulaView
              ? `y = ${yFormula.trim() || '—'}`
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
      {useBezierEdit && (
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
                setSelectedAnchorId(null);
                onResetAnchors(activeChannel);
              }}
            >
              <RotateCcw size={12} />
              <span>{UI_TEXT.curve.btnReset}</span>
            </button>
          </div>
        </div>
      )}

      {/* High-FPS Interactive SVG Curve Chart (zero Gaussian blur filter overhead) */}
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
            {UI_TEXT.curve.leftAxisName}
          </text>
          <text
            x={VIEW_W - PAD_R + 8}
            y={15}
            textAnchor="start"
            fill={activeChannel === 'x' ? '#38e8ff' : '#f472b6'}
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.06em"
            fontFamily="var(--font-mono)"
          >
            {UI_TEXT.curve.rightAxisName}
          </text>

          {/* Horizontal Grid + Dual Y Ticks */}
          {yTicks.map((tick, tIdx) => {
            const yPos = toY(tick);
            const isPrimary = !isFormulaView && (tick === 0 || tick === 1);
            const mappedTick = isFormulaView
              ? tick
              : channelCfg.leftValue + (channelCfg.rightValue - channelCfg.leftValue) * tick;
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
                  fill={
                    activeChannel === 'x'
                      ? 'rgba(56, 232, 255, 0.78)'
                      : 'rgba(244, 114, 182, 0.82)'
                  }
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {formatAxisTick(mappedTick)}
                </text>
              </g>
            );
          })}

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

          {/* Linear time-playhead vertical guide line */}
          <line
            x1={toX(playT)}
            y1={PAD_T}
            x2={toX(playT)}
            y2={VIEW_H - PAD_B}
            stroke="rgba(56, 232, 255, 0.25)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />

          {/* Zero-filter lightweight layered neon glow */}
          <path
            d={curvePath}
            fill="none"
            stroke="url(#curveStrokeGrad)"
            strokeWidth={8}
            strokeLinecap="round"
            opacity={0.11}
          />
          <path
            d={curvePath}
            fill="none"
            stroke="url(#curveStrokeGrad)"
            strokeWidth={4.4}
            strokeLinecap="round"
            opacity={0.22}
          />

          {/* Crisp main curve */}
          <path
            d={curvePath}
            fill="none"
            stroke="url(#curveStrokeGrad)"
            strokeWidth={2.35}
            strokeLinecap="round"
          />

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

          {/* Smooth gradient sample dots */}
          {dotCoords.map(({ sample: s, cx, cy, color }, idx) => {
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
                    <circle cx={cx} cy={cy} r={5.5} fill={color} opacity={0.24} />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={3.3}
                      fill={idx === 0 ? '#0b1220' : color}
                      stroke={color}
                      strokeWidth={1.75}
                    />
                  </>
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={dotCoords.length > 64 ? 1.85 : useBezierEdit ? 2.0 : 2.6}
                    fill="#0b1020"
                    opacity={useBezierEdit ? 0.55 : 1}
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
            r={5.8}
            fill="rgba(56, 232, 255, 0.24)"
          />
          <circle cx={toX(playT)} cy={toY(currentEval.raw)} r={2.8} fill="#67e8f9" />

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
                        onAnchorsChange(
                          activeChannel,
                          bezierAnchors.filter((a) => a.id !== anchor.id)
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
              left: `${Math.min(72, Math.max(6, (hover.px / VIEW_W) * 100))}%`,
              top: `${Math.max(8, (hover.py / VIEW_H) * 100 - 18)}%`,
            }}
          >
            #{hover.sample.index} · t {hover.sample.t.toFixed(3)} · x{' '}
            {hover.sample.formattedX} · y {hover.sample.formattedY}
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

        <div className="telemetry-readout">
          <span className="dim">t </span>
          {playT.toFixed(3)}
          {!isFormulaView && (
            <>
              <span className="dim"> · raw </span>
              {currentEval.raw.toFixed(3)}
            </>
          )}
          <span className="dim"> · {activeChannel} </span>
          {formatNumericValue(currentEval.mapped, precision)}
        </div>
      </div>
    </section>
  );
};

export const CurveCard = React.memo(CurveCardInner);
