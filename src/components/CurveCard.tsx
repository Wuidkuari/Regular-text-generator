import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ClipboardPaste,
  Copy,
  Grid,
  Link2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Slash,
  SlidersHorizontal,
  Trash2,
  Undo2,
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
  nextAnchorId,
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
import { loadUserHabits, patchUserHabits } from '../utils/storageEngine';
import { NumericInput } from './NumericInput';
import { BezierNodeParamDialog } from './BezierNodeParamDialog';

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
    spawnLabel?: string;
    destroyLabel?: string;
    dashedOutside?: boolean;
  } | null;
  playbackDurationOverrideSec?: number | null;
  /** True when editing Note Position Control curve (enables beat-division X grid in fullscreen) */
  isNotePositionMode?: boolean;
  /** BPM used by fullscreen beat-division X grid in Note Position mode */
  notePositionBpm?: number;
  /** Realized duration (seconds) used by fullscreen beat-division X grid in Note Position mode */
  notePositionDurationSec?: number;
  /** Optional context label appended to the CurveCard header title (e.g., "预行进曲线" / "变速曲线") */
  curveTitleSuffix?: string;
  /** Optional vertical reference-note judgement marker (e.g. for Spacing SV overall curve) */
  refHitMarker?: {
    t: number;
    value?: number;
    label: string;
  } | null;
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

interface MarqueeBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface CurveNodeContextMenu {
  x: number;
  y: number;
  targetIds: string[];
}

/** Shared clipboard so users can copy control nodes across different curves/channels */
let sharedCopiedAnchors: BezierAnchor[] = [];

function cloneAnchorsList(list: BezierAnchor[]): BezierAnchor[] {
  return list.map((a) => ({
    ...a,
    inHandle: { ...a.inHandle },
    outHandle: { ...a.outHandle },
  }));
}

function alignAnchorHandlesSmooth(anchor: BezierAnchor): BezierAnchor {
  const inLen = Math.hypot(anchor.inHandle.dx, anchor.inHandle.dy);
  const outLen = Math.hypot(anchor.outHandle.dx, anchor.outHandle.dy);
  // Compute average tangent direction pointing left->right
  let tx = anchor.outHandle.dx - anchor.inHandle.dx;
  let ty = anchor.outHandle.dy - anchor.inHandle.dy;
  const tLen = Math.hypot(tx, ty);
  if (tLen < 1e-4) {
    tx = 1;
    ty = 0;
  } else {
    tx /= tLen;
    ty /= tLen;
  }
  const effIn = inLen > 1e-4 ? inLen : 0.08;
  const effOut = outLen > 1e-4 ? outLen : 0.08;
  return {
    ...anchor,
    handleMode: 'aligned',
    inHandle: { dx: -tx * effIn, dy: -ty * effIn },
    outHandle: { dx: tx * effOut, dy: ty * effOut },
  };
}

const VIEW_W = 680;
const VIEW_H = 244;
const PAD_L = 48;
const PAD_R = 54;
const PAD_T = 36;
const PAD_B = 28;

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
  const rounded = Number(v.toFixed(3));
  return String(rounded);
}

/** Pick a clean human-readable axis grid step (1, 2, 2.5, 5 × 10^k) so labels never crowd. */
function computeNiceStep(span: number, maxTicks: number): number {
  const safeSpan = Math.max(1e-6, Math.abs(span));
  const target = Math.max(2, maxTicks);
  const rawStep = safeSpan / target;
  const exp = Math.floor(Math.log10(rawStep));
  const pow = Math.pow(10, exp);
  const frac = rawStep / pow;
  let niceFrac = 1;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 2.5) niceFrac = 2.5;
  else if (frac <= 5) niceFrac = 5;
  else niceFrac = 10;
  return niceFrac * pow;
}

function buildNiceTicks(minVal: number, maxVal: number, maxTicks: number): { ticks: number[]; step: number } {
  const step = computeNiceStep(maxVal - minVal, maxTicks);
  const first = Math.ceil((minVal - 1e-9) / step) * step;
  const ticks: number[] = [];
  for (let v = first; v <= maxVal + step * 1e-4 && ticks.length < 80; v += step) {
    ticks.push(Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(6)));
  }
  return { ticks, step };
}

/**
 * Filter out any interior anchors temporarily dragged outside [0, 1] so curve preview
 * accurately reflects deletion-on-release while keeping the dragged node interactive.
 */
function getEvaluatableAnchors(anchors: BezierAnchor[]): BezierAnchor[] {
  if (anchors.length <= 2) return anchors;
  const start = anchors[0];
  const end = anchors[anchors.length - 1];
  const middle = anchors
    .slice(1, -1)
    .filter((a) => a.x >= 0 && a.x <= 1)
    .sort((a, b) => a.x - b.x);
  return [start, ...middle, end];
}

interface SnapGridSpec {
  xStep: number;
  xOrigin: number;
  yStep: number;
  yOrigin: number;
}

function snapCoordToGrid(v: number, step: number, origin: number): number {
  if (!(step > 0)) return v;
  return origin + Math.round((v - origin) / step) * step;
}

function applyDragToAnchors(
  anchors: BezierAnchor[],
  target: DragTarget,
  dataX: number,
  dataY: number,
  altKey: boolean,
  lockEndAnchor = false,
  snapGrid?: SnapGridSpec | null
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

  const snapX = (v: number) =>
    snapGrid && snapGrid.xStep > 0 && v >= 0 && v <= 1
      ? Math.max(0, Math.min(1, snapCoordToGrid(v, snapGrid.xStep, snapGrid.xOrigin)))
      : v;
  const snapY = (v: number) =>
    snapGrid && snapGrid.yStep > 0
      ? snapCoordToGrid(v, snapGrid.yStep, snapGrid.yOrigin)
      : v;

  if (target.kind === 'anchor') {
    if (lockEndAnchor && !hasNext) {
      updated.y = 1;
      return nextAnchors;
    }
    updated.y = snapY(dataY);
    if (isInterior) {
      // Allow crossing past left (x < 0) or right (x > 1) boundary; deleted only on pointerup!
      const rawX = Math.max(-0.4, Math.min(1.4, dataX));
      updated.x = rawX >= 0 && rawX <= 1 ? snapX(rawX) : rawX;
      const start = nextAnchors[0];
      const end = nextAnchors[nextAnchors.length - 1];
      const middle = nextAnchors.slice(1, -1).sort((a, b) => a.x - b.x);
      return [start, ...middle, end];
    }
  } else if (target.kind === 'outHandle') {
    if (!hasNext) return anchors;
    const minDx = !hasPrev ? 0 : -1.5;
    const targetX =
      snapGrid && snapGrid.xStep > 0
        ? snapCoordToGrid(dataX, snapGrid.xStep, snapGrid.xOrigin)
        : dataX;
    const targetY = snapY(dataY);
    const dx = Math.max(minDx, Math.min(1.5, targetX - anchor.x));
    const dy = targetY - anchor.y;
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
    const targetX =
      snapGrid && snapGrid.xStep > 0
        ? snapCoordToGrid(dataX, snapGrid.xStep, snapGrid.xOrigin)
        : dataX;
    const targetY = snapY(dataY);
    const dx = Math.max(-1.5, Math.min(maxDx, targetX - anchor.x));
    const dy = targetY - anchor.y;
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
  isNotePositionMode = false,
  notePositionBpm = 120,
  notePositionDurationSec = 0,
  curveTitleSuffix,
  refHitMarker = null,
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
  const [selectedAnchorIds, setSelectedAnchorIds] = useState<string[]>([]);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [nodeCtxMenu, setNodeCtxMenu] = useState<CurveNodeContextMenu | null>(null);
  const [editingAnchorId, setEditingAnchorId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(() => Boolean(loadUserHabits().curveSnapToGrid));
  const [fsGridCols, setFsGridCols] = useState<number>(() => loadUserHabits().curveGridCols ?? 0); // 0 = auto
  const [fsGridRows, setFsGridRows] = useState<number>(() => loadUserHabits().curveGridRows ?? 0); // 0 = auto
  const [fsGridNoteDiv, setFsGridNoteDiv] = useState<number>(() => loadUserHabits().curveGridNoteDiv ?? 0); // >0 = beat-division X grid (Note Position mode)
  const [fsGridOffsetX, setFsGridOffsetX] = useState<number>(0); // 0..1 cell fraction
  const [fsGridOffsetY, setFsGridOffsetY] = useState<number>(0); // 0..1 cell fraction
  const [fsStageSize, setFsStageSize] = useState<{ w: number; h: number }>({ w: 1080, h: 500 });
  const [clipboardTick, setClipboardTick] = useState(0);
  const gridHabitsMountedRef = useRef(false);

  useEffect(() => {
    if (!gridHabitsMountedRef.current) {
      gridHabitsMountedRef.current = true;
      return;
    }
    patchUserHabits({
      curveSnapToGrid: snapToGrid,
      curveGridCols: fsGridCols,
      curveGridRows: fsGridRows,
      curveGridNoteDiv: fsGridNoteDiv,
    });
  }, [snapToGrid, fsGridCols, fsGridRows, fsGridNoteDiv]);

  const stageRef = useRef<HTMLDivElement>(null);
  const fsStageRef = useRef<HTMLDivElement>(null);
  const fsShellRef = useRef<HTMLDivElement>(null);
  const undoMapRef = useRef<Map<string, BezierAnchor[][]>>(new Map());
  const redoMapRef = useRef<Map<string, BezierAnchor[][]>>(new Map());
  const suppressNextStageClickRef = useRef(false);
  const lastAddedNodeRef = useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const lastDragMovedRef = useRef<boolean>(false);
  const channelHistoryKey = `${activeMeta.id}:${activeRgbAxis ?? ''}:${isRgbGradient ? 'g' : 'c'}`;

  const evalBezierAnchors = useMemo(
    () => getEvaluatableAnchors(bezierAnchors),
    [bezierAnchors]
  );

  // Auto-close fullscreen if user disables free bezier edit mode
  useEffect(() => {
    if (!useBezierEdit && isFullscreen) {
      setIsFullscreen(false);
    }
  }, [useBezierEdit, isFullscreen]);

  // Measure true CSS pixel dimensions of fullscreen curve stage so SVG renders 1:1 without stretching!
  useEffect(() => {
    if (!isFullscreen) return;
    const el = fsStageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(520, Math.round(rect.width));
      const h = Math.max(300, Math.round(rect.height));
      setFsStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullscreen]);

  const selectedAnchorId = selectedAnchorIds.length === 1 ? selectedAnchorIds[0] : null;
  const selectedIdSet = useMemo(() => new Set(selectedAnchorIds), [selectedAnchorIds]);

  const commitAnchorsWithUndo = useCallback(
    (nextAnchors: BezierAnchor[], baseBeforeChange?: BezierAnchor[]) => {
      const prevSnapshot = baseBeforeChange ?? channelCfg?.bezierAnchors ?? [];
      const uStack = undoMapRef.current.get(channelHistoryKey) ?? [];
      undoMapRef.current.set(channelHistoryKey, [
        ...uStack.slice(-59),
        cloneAnchorsList(prevSnapshot),
      ]);
      redoMapRef.current.set(channelHistoryKey, []);
      onAnchorsChangeRef.current(
        activeVarIdRef.current,
        nextAnchors,
        activeRgbAxisRef.current
      );
    },
    [channelCfg?.bezierAnchors, channelHistoryKey]
  );

  const handleCurveUndo = useCallback(() => {
    if (!useBezierEdit || !channelCfg) return;
    const uStack = undoMapRef.current.get(channelHistoryKey) ?? [];
    if (uStack.length === 0) return;
    const prev = uStack[uStack.length - 1];
    undoMapRef.current.set(channelHistoryKey, uStack.slice(0, -1));
    const rStack = redoMapRef.current.get(channelHistoryKey) ?? [];
    redoMapRef.current.set(channelHistoryKey, [
      ...rStack.slice(-59),
      cloneAnchorsList(channelCfg.bezierAnchors),
    ]);
    playTap();
    onAnchorsChangeRef.current(activeVarIdRef.current, prev, activeRgbAxisRef.current);
  }, [useBezierEdit, channelCfg, channelHistoryKey]);

  const handleCurveRedo = useCallback(() => {
    if (!useBezierEdit || !channelCfg) return;
    const rStack = redoMapRef.current.get(channelHistoryKey) ?? [];
    if (rStack.length === 0) return;
    const next = rStack[rStack.length - 1];
    redoMapRef.current.set(channelHistoryKey, rStack.slice(0, -1));
    const uStack = undoMapRef.current.get(channelHistoryKey) ?? [];
    undoMapRef.current.set(channelHistoryKey, [
      ...uStack.slice(-59),
      cloneAnchorsList(channelCfg.bezierAnchors),
    ]);
    playTap();
    onAnchorsChangeRef.current(activeVarIdRef.current, next, activeRgbAxisRef.current);
  }, [useBezierEdit, channelCfg, channelHistoryKey]);

  const handleCopyNodes = useCallback(
    (overrideIds?: string[]) => {
      const ids = overrideIds ?? selectedAnchorIds;
      if (ids.length === 0) return;
      const picked: BezierAnchor[] = [];
      const lastIdx = bezierAnchors.length - 1;
      bezierAnchors.forEach((a, idx) => {
        if (!ids.includes(a.id)) return;
        const copy: BezierAnchor = {
          ...a,
          inHandle: { ...a.inHandle },
          outHandle: { ...a.outHandle },
        };
        // Copying start or end endpoint treats it as an ordinary continuous Bezier node
        // by symmetrically mirroring its active handle across the anchor center.
        if (idx === 0) {
          const hasOut = Math.hypot(copy.outHandle.dx, copy.outHandle.dy) > 1e-4;
          const outH = hasOut ? copy.outHandle : { dx: 0.08, dy: 0 };
          copy.outHandle = { ...outH };
          copy.inHandle = { dx: -outH.dx, dy: -outH.dy };
          copy.handleMode = 'aligned';
        } else if (idx === lastIdx) {
          const hasIn = Math.hypot(copy.inHandle.dx, copy.inHandle.dy) > 1e-4;
          const inH = hasIn ? copy.inHandle : { dx: -0.08, dy: 0 };
          copy.inHandle = { ...inH };
          copy.outHandle = { dx: -inH.dx, dy: -inH.dy };
          copy.handleMode = 'aligned';
        }
        picked.push(copy);
      });
      if (picked.length === 0) return;
      sharedCopiedAnchors = picked;
      setClipboardTick((t) => t + 1);
      playSuccess();
    },
    [selectedAnchorIds, bezierAnchors]
  );

  const handlePasteNodes = useCallback(() => {
    if (!useBezierEdit || sharedCopiedAnchors.length === 0 || bezierAnchors.length < 2) return;
    const cloned = cloneAnchorsList(bezierAnchors);
    const start = cloned[0];
    const end = cloned[cloned.length - 1];
    const middle = cloned.slice(1, -1);
    const newlySelected: string[] = [];

    // Compute a clean shift so pasted nodes always land strictly inside (0.02, 0.98)
    // and never overwrite or get pinned to the start/end boundary endpoints.
    const srcXs = sharedCopiedAnchors.map((s) => s.x);
    const minSrcX = Math.min(...srcXs);
    const maxSrcX = Math.max(...srcXs);
    const spanX = maxSrcX - minSrcX;
    const existingXs = new Set(middle.map((a) => Math.round(a.x * 1000)));

    let shiftX = 0.03;
    if (sharedCopiedAnchors.length === 1) {
      const sx = sharedCopiedAnchors[0].x;
      if (sx <= 0.02) shiftX = 0.15 - sx;
      else if (sx >= 0.98) shiftX = 0.85 - sx;
      else if (sx + shiftX > 0.96) shiftX = -0.03;
    } else if (spanX >= 0.92) {
      // Compress slightly if copying full-width [0..1] span so endpoints become interior nodes
      shiftX = 0;
    } else {
      if (minSrcX + shiftX < 0.03) shiftX = 0.04 - minSrcX;
      if (maxSrcX + shiftX > 0.97) shiftX = 0.96 - maxSrcX;
    }

    for (let i = 0; i < sharedCopiedAnchors.length; i++) {
      const src = sharedCopiedAnchors[i];
      let targetX: number;
      if (sharedCopiedAnchors.length > 1 && spanX >= 0.92) {
        const u = (src.x - minSrcX) / Math.max(1e-6, spanX);
        targetX = 0.06 + u * 0.88;
      } else {
        targetX = Math.max(0.025, Math.min(0.975, src.x + shiftX));
      }
      // Avoid exact overlap with existing interior nodes
      let attempts = 0;
      while (
        (existingXs.has(Math.round(targetX * 1000)) ||
          middle.some((a) => Math.abs(a.x - targetX) < 0.008)) &&
        attempts < 16
      ) {
        targetX = targetX + 0.016 <= 0.975 ? targetX + 0.016 : Math.max(0.025, targetX - 0.016);
        attempts++;
      }
      existingXs.add(Math.round(targetX * 1000));
      const id = nextAnchorId();
      middle.push({
        id,
        x: targetX,
        y: src.y,
        inHandle: { ...src.inHandle },
        outHandle: { ...src.outHandle },
        handleMode: src.handleMode,
      });
      newlySelected.push(id);
    }

    middle.sort((a, b) => a.x - b.x);
    const next = [start, ...middle, end];
    playNodeAdd();
    commitAnchorsWithUndo(next);
    setSelectedAnchorIds(newlySelected);
  }, [useBezierEdit, bezierAnchors, commitAnchorsWithUndo]);

  const handleBatchSetNodeMode = useCallback(
    (mode: 'aligned' | 'broken' | 'linear', overrideIds?: string[]) => {
      const ids = new Set(overrideIds ?? selectedAnchorIds);
      if (ids.size === 0 || bezierAnchors.length < 2) return;
      const next = bezierAnchors.map((a, idx) => {
        if (!ids.has(a.id)) return a;
        const isInterior = idx > 0 && idx < bezierAnchors.length - 1;
        if (mode === 'linear') {
          return {
            ...a,
            handleMode: 'broken' as const,
            inHandle: idx > 0 ? { dx: 0, dy: 0 } : a.inHandle,
            outHandle: idx < bezierAnchors.length - 1 ? { dx: 0, dy: 0 } : a.outHandle,
          };
        }
        if (!isInterior) return a;
        if (mode === 'aligned') {
          return alignAnchorHandlesSmooth(a);
        }
        return { ...a, handleMode: 'broken' as const };
      });
      playToggle(mode === 'aligned');
      commitAnchorsWithUndo(next);
    },
    [selectedAnchorIds, bezierAnchors, commitAnchorsWithUndo]
  );

  const handleDeleteNodes = useCallback(
    (overrideIds?: string[]) => {
      const ids = new Set(overrideIds ?? selectedAnchorIds);
      if (ids.size === 0 || bezierAnchors.length <= 2) return;
      const deletable = new Set<string>();
      bezierAnchors.forEach((a, idx) => {
        if (idx > 0 && idx < bezierAnchors.length - 1 && ids.has(a.id)) {
          deletable.add(a.id);
        }
      });
      if (deletable.size === 0) return;
      playSoftDelete();
      commitAnchorsWithUndo(bezierAnchors.filter((a) => !deletable.has(a.id)));
      setSelectedAnchorIds((prev) => prev.filter((id) => !deletable.has(id)));
    },
    [selectedAnchorIds, bezierAnchors, commitAnchorsWithUndo]
  );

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
    setSelectedAnchorIds((prev) => {
      const valid = prev.filter((id) => bezierAnchors.some((a) => a.id === id));
      return valid.length === prev.length ? prev : valid;
    });
  }, [bezierAnchors]);

  useEffect(() => {
    if (!nodeCtxMenu) return;
    const close = () => setNodeCtxMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [nodeCtxMenu]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isFullscreen]);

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

  const handleTogglePlay = useCallback(() => {
    playTap();
    setIsPlaying((prev) => {
      if (prev) return false;
      setPlayT((cur) => (cur >= 0.999 ? 0 : cur));
      return true;
    });
  }, []);

  useEffect(() => {
    const onSpaceToggle = (ev: Event) => {
      if (ev.defaultPrevented) return;
      ev.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('rtg:space-toggle-curve', onSpaceToggle);
    return () => window.removeEventListener('rtg:space-toggle-curve', onSpaceToggle);
  }, [handleTogglePlay]);

  /** Focus-scoped keyboard shortcuts (ONLY active when focus is inside the curve editor / fullscreen modal) */
  const handleCurveKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (!useBezierEdit) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) handleCurveRedo();
      else handleCurveUndo();
      return;
    }
    if (mod && key === 'y') {
      e.preventDefault();
      e.stopPropagation();
      handleCurveRedo();
      return;
    }
    if (mod && key === 'c' && selectedAnchorIds.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      handleCopyNodes();
      return;
    }
    if (mod && key === 'v' && sharedCopiedAnchors.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      handlePasteNodes();
      return;
    }
    if (mod && key === 'a') {
      e.preventDefault();
      e.stopPropagation();
      setSelectedAnchorIds(bezierAnchors.map((a) => a.id));
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnchorIds.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      handleDeleteNodes();
    }
  };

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
            evalBezierAnchors,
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
              evalBezierAnchors,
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
          evalBezierAnchors,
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
      evalBezierAnchors,
    ]
  );

  // Active SVG canvas pixel dimensions: 1:1 true CSS pixels in fullscreen so strokes, nodes & fonts never stretch!
  const svgW = isFullscreen ? fsStageSize.w : VIEW_W;
  const svgH = isFullscreen ? fsStageSize.h : VIEW_H;
  const padL = isFullscreen ? 58 : PAD_L;
  const padR = isFullscreen ? 64 : PAD_R;
  const padT = isFullscreen ? 34 : PAD_T;
  const padB = isFullscreen ? 32 : PAD_B;
  const plotW = Math.max(120, svgW - padL - padR);
  const plotH = Math.max(100, svgH - padT - padB);

  // Dense curve points & Y-axis domain + dynamic fine grid ticks (never crowds even when Y range is large)
  const {
    densePoints,
    yMin,
    yMax,
    yTicks,
    yGridStep,
    yGridOrigin,
    yLabelStride,
    xTicks,
    xGridStep,
    xGridOrigin,
    xLabelStride,
  } = useMemo(() => {
    const steps = isDragging ? 96 : isFullscreen ? 240 : 150;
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
      for (const a of evalBezierAnchors) {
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
    let yStep = 0.25;
    let yOrigin = 0;
    let yStride = 1;
    const clampedOffY = Math.max(0, Math.min(1, fsGridOffsetY));
    if (isFullscreen) {
      if (fsGridRows > 0) {
        const rows = Math.max(1, Math.min(128, Math.round(fsGridRows)));
        yStep = Math.max(1e-6, (paddedMax - paddedMin) / rows);
        yOrigin = paddedMin + clampedOffY * yStep;
        ticks = [];
        const startK = Math.floor((paddedMin - yOrigin) / yStep) - 1;
        const endK = Math.ceil((paddedMax - yOrigin) / yStep) + 1;
        for (let k = startK; k <= endK; k++) {
          const v = Number((yOrigin + k * yStep).toFixed(6));
          if (v >= paddedMin - 1e-6 && v <= paddedMax + 1e-6) ticks.push(v);
        }
      } else {
        // Dynamic fine Y grid: maintain at least ~34px spacing between labels so ticks never overlap
        const maxYTicks = Math.max(4, Math.min(28, Math.floor(plotH / 34)));
        const nice = buildNiceTicks(paddedMin, paddedMax, maxYTicks);
        yStep = nice.step;
        const baseTick = Math.floor(paddedMin / yStep) * yStep;
        yOrigin = baseTick + clampedOffY * yStep;
        ticks = [];
        const startK = Math.floor((paddedMin - yOrigin) / yStep) - 1;
        const endK = Math.ceil((paddedMax - yOrigin) / yStep) + 1;
        for (let k = startK; k <= endK; k++) {
          const v = Number((yOrigin + k * yStep).toFixed(6));
          if (v >= paddedMin - 1e-6 && v <= paddedMax + 1e-6) ticks.push(v);
        }
      }
      const pxPerYCell = (plotH * yStep) / Math.max(1e-6, paddedMax - paddedMin);
      yStride = pxPerYCell < 20 ? Math.ceil(20 / Math.max(1, pxPerYCell)) : 1;
    } else if (usesDirectValueAxis) {
      ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => paddedMin + (paddedMax - paddedMin) * r);
      yStep = (paddedMax - paddedMin) / 4;
      yOrigin = paddedMin;
    } else {
      const set = new Set<number>([0, 0.25, 0.5, 0.75, 1]);
      if (paddedMax > 1.04) set.add(Number(paddedMax.toFixed(1)));
      if (paddedMin < -0.04) set.add(Number(paddedMin.toFixed(1)));
      ticks = Array.from(set).sort((a, b) => a - b);
      yStep = 0.25;
      yOrigin = 0;
    }

    // Dynamic / Custom / Beat-Division X grid ticks (with independent 0..1 cell offset in fullscreen)
    let xTickList: number[];
    let xStep = 0.25;
    let xOrigin = 0;
    let xStride = 1;
    const clampedOffX = Math.max(0, Math.min(1, fsGridOffsetX));
    if (isFullscreen) {
      if (
        isNotePositionMode &&
        fsGridNoteDiv > 0 &&
        notePositionBpm > 0 &&
        notePositionDurationSec > 1e-6
      ) {
        const slotSec = 240 / (notePositionBpm * Math.max(1, Math.round(fsGridNoteDiv)));
        xStep = Math.max(1 / 256, Math.min(1, slotSec / notePositionDurationSec));
      } else if (fsGridCols > 0) {
        const cols = Math.max(1, Math.min(128, Math.round(fsGridCols)));
        xStep = 1 / cols;
      } else {
        const xCandidates = [0.025, 0.05, 0.1, 0.125, 0.2, 0.25];
        xStep = xCandidates.find((s) => plotW * s >= 44) ?? 0.25;
      }
      xOrigin = clampedOffX * xStep;
      xTickList = [];
      const startK = Math.floor(-xOrigin / xStep) - 1;
      const endK = Math.ceil((1 - xOrigin) / xStep) + 1;
      for (let k = startK; k <= endK; k++) {
        const tVal = Number((xOrigin + k * xStep).toFixed(6));
        if (tVal >= -1e-6 && tVal <= 1 + 1e-6) {
          xTickList.push(Math.max(0, Math.min(1, tVal)));
        }
      }
      const pxPerXCell = plotW * xStep;
      xStride = pxPerXCell < 38 ? Math.ceil(38 / Math.max(1, pxPerXCell)) : 1;
    } else {
      xTickList = [0, 0.25, 0.5, 0.75, 1];
      xStep = 0.05;
      xOrigin = 0;
    }

    return {
      densePoints: pts,
      yMin: paddedMin,
      yMax: paddedMax,
      yTicks: ticks,
      yGridStep: yStep,
      yGridOrigin: yOrigin,
      yLabelStride: yStride,
      xTicks: xTickList,
      xGridStep: xStep,
      xGridOrigin: xOrigin,
      xLabelStride: xStride,
    };
  }, [
    isDragging,
    isFullscreen,
    fsGridCols,
    fsGridRows,
    fsGridNoteDiv,
    fsGridOffsetX,
    fsGridOffsetY,
    isNotePositionMode,
    notePositionBpm,
    notePositionDurationSec,
    plotW,
    plotH,
    isFormulaView,
    activeRgbAxis,
    activeHighlightRange,
    channelCfg,
    evalDisplayAt,
    useBezierEdit,
    evalBezierAnchors,
  ]);

  const toX = (t: number) => padL + t * plotW;
  const toY = (y: number) => {
    const span = yMax - yMin || 1;
    const norm = (y - yMin) / span;
    return invertYAxis ? padT + norm * plotH : padT + plotH - norm * plotH;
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
          yTop: inside ? 0 : svgH,
          yBottom: inside ? svgH : svgH,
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
      yBottom: Math.min(svgH, Math.max(y0, y255)),
      rawAt0,
      rawAt255,
    };
  }, [activeRgbAxis, activeRgbAxisCfg?.mode, channelCfg, yMin, yMax, invertYAxis, svgH, padT, plotH]);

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
          yTop: inside ? padT : 0,
          yBottom: inside ? svgH - padB : 0,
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
      yBottom: Math.min(svgH, Math.max(ySpawn, yDestroy)),
      ySpawn,
      yDestroy,
      yAppear,
      yJlineNeg,
      yJlinePos,
      loVal,
      hiVal,
    };
  }, [activeHighlightRange, isFormulaView, channelCfg, yMin, yMax, invertYAxis, svgH, padT, padB, plotH]);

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
            evalBezierAnchors,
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
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * svgW;
    const svgY = ((clientY - rect.top) / Math.max(1, rect.height)) * svgH;
    const x = (svgX - padL) / plotW;
    const span = range.yMax - range.yMin || 1;
    const y = invertYAxis
      ? range.yMin + ((svgY - padT) / plotH) * span
      : range.yMin + ((padT + plotH - svgY) / plotH) * span;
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
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg || !channelCfg) return;
    try {
      (isFullscreen ? fsShellRef.current : stageRef.current)?.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
    setNodeCtxMenu(null);

    if (target.kind === 'anchor' && e.shiftKey) {
      setSelectedAnchorIds((prev) =>
        prev.includes(target.anchorId)
          ? prev.filter((id) => id !== target.anchorId)
          : [...prev, target.anchorId]
      );
      return;
    }

    const rect = svg.getBoundingClientRect();
    const lockedRange = { yMin, yMax };
    const initialAnchors = cloneAnchorsList(channelCfg.bezierAnchors);
    const isMultiDrag =
      target.kind === 'anchor' &&
      selectedIdSet.has(target.anchorId) &&
      selectedAnchorIds.length > 1;
    const multiIds = isMultiDrag ? new Set(selectedAnchorIds) : null;
    const startPointerData = clientToDataWithRect(e.clientX, e.clientY, rect, lockedRange);
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const snapGrid: SnapGridSpec | null = snapToGrid
      ? {
          xStep: xGridStep,
          xOrigin: xGridOrigin,
          yStep: yGridStep,
          yOrigin: yGridOrigin,
        }
      : null;
    let movedAny = false;
    lastDragMovedRef.current = false;

    dragRectRef.current = rect;
    lockedYRangeRef.current = lockedRange;
    dragTargetRef.current = target;
    dragAnchorsRef.current = initialAnchors;

    const mappedSpan = Math.abs(channelCfg.rightValue - channelCfg.leftValue);
    const dragThresholdSpan = isRgbGradient
      ? 10
      : activeRgbAxis
      ? mappedSpan > 1e-6
        ? 255 / mappedSpan
        : 1
      : 100;

    setHover(null);
    if (!isMultiDrag) {
      setSelectedAnchorIds([target.anchorId]);
    }
    setDraftAnchors(initialAnchors);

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

      const span = Math.max(1e-6, activeRange.yMax - activeRange.yMin);
      const plotTopPx = activeRect.top + (padT / svgH) * activeRect.height;
      const plotBottomPx = activeRect.top + ((padT + plotH) / svgH) * activeRect.height;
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

      if (Math.hypot(ptr.clientX - startClientX, ptr.clientY - startClientY) > 3) {
        lastDragMovedRef.current = true;
      }
      movedAny = true;
      let next: BezierAnchor[];
      if (multiIds) {
        const deltaX = x - startPointerData.x;
        const deltaY = y - startPointerData.y;
        const shifted = initialAnchors.map((a, idx) => {
          if (!multiIds.has(a.id)) return a;
          const isStart = idx === 0;
          const isEnd = idx === initialAnchors.length - 1;
          if (isEnd && lockEndAnchor) return a;
          const rawNextX = isStart ? 0 : isEnd ? 1 : Math.max(-0.4, Math.min(1.4, a.x + deltaX));
          const snappedX =
            !isStart && !isEnd && snapGrid && rawNextX >= 0 && rawNextX <= 1
              ? Math.max(0, Math.min(1, snapCoordToGrid(rawNextX, snapGrid.xStep, snapGrid.xOrigin)))
              : rawNextX;
          const rawNextY = a.y + deltaY;
          const snappedY = snapGrid
            ? snapCoordToGrid(rawNextY, snapGrid.yStep, snapGrid.yOrigin)
            : rawNextY;
          return {
            ...a,
            x: snappedX,
            y: snappedY,
          };
        });
        const start = shifted[0];
        const end = shifted[shifted.length - 1];
        const middle = shifted.slice(1, -1).sort((a, b) => a.x - b.x);
        next = [start, ...middle, end];
      } else {
        next = applyDragToAnchors(
          dragAnchorsRef.current,
          activeTarget,
          x,
          y,
          ptr.altKey,
          lockEndAnchor,
          snapGrid
        );
      }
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
      const rawCommitted = dragAnchorsRef.current;
      dragTargetRef.current = null;
      dragRectRef.current = null;
      lockedYRangeRef.current = null;
      pendingPointerRef.current = null;
      setDraftAnchors(null);
      if (movedAny) {
        // Delete any interior anchors dropped outside the left/right boundaries (x < 0 or x > 1)
        const start = rawCommitted[0];
        const end = rawCommitted[rawCommitted.length - 1];
        const rawMiddle = rawCommitted.slice(1, -1);
        const keptMiddle = rawMiddle
          .filter((a) => a.x >= 0 && a.x <= 1)
          .map((a) => ({ ...a, x: Math.max(0.002, Math.min(0.998, a.x)) }));
        const removedCount = rawMiddle.length - keptMiddle.length;
        const finalAnchors = [start, ...keptMiddle.sort((a, b) => a.x - b.x), end];
        if (removedCount > 0) {
          playSoftDelete();
          const keptIds = new Set(finalAnchors.map((a) => a.id));
          setSelectedAnchorIds((prev) => prev.filter((id) => keptIds.has(id)));
        }
        suppressNextStageClickRef.current = true;
        commitAnchorsWithUndo(finalAnchors, initialAnchors);
      }
    };

    finishDragRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const startMarquee = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!useBezierEdit || e.button !== 0) return;
    // Focus curve editor so Ctrl+Z/C/V/Del scope cleanly to it
    try {
      (isFullscreen ? fsShellRef.current : stageRef.current)?.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
    setNodeCtxMenu(null);
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const toSvg = (cx: number, cy: number) => ({
      sx: ((cx - rect.left) / Math.max(1, rect.width)) * svgW,
      sy: ((cy - rect.top) / Math.max(1, rect.height)) * svgH,
    });
    const startPt = toSvg(e.clientX, e.clientY);
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const baseSelection = e.shiftKey ? new Set(selectedAnchorIds) : new Set<string>();
    let activeBox = false;

    const onMove = (ev: PointerEvent) => {
      if (!activeBox && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 4) {
        return;
      }
      activeBox = true;
      const cur = toSvg(ev.clientX, ev.clientY);
      const box: MarqueeBox = {
        x1: Math.min(startPt.sx, cur.sx),
        y1: Math.min(startPt.sy, cur.sy),
        x2: Math.max(startPt.sx, cur.sx),
        y2: Math.max(startPt.sy, cur.sy),
      };
      setMarquee(box);
      const hits = new Set(baseSelection);
      for (const a of bezierAnchors) {
        const ax = toX(a.x);
        const ay = toY(a.y);
        if (ax >= box.x1 && ax <= box.x2 && ay >= box.y1 && ay <= box.y2) {
          hits.add(a.id);
        }
      }
      setSelectedAnchorIds(Array.from(hits));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setMarquee(null);
      if (activeBox) {
        suppressNextStageClickRef.current = true;
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleCurveClickToAddNode = (e: React.MouseEvent<SVGPathElement>) => {
    if (!useBezierEdit || isDragging) return;
    if (suppressNextStageClickRef.current) {
      suppressNextStageClickRef.current = false;
      return;
    }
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

    const { anchors: splitRes, insertedId } = splitPiecewiseBezierAt(
      bezierAnchors,
      closest.segIdx,
      closest.u
    );
    const next = snapToGrid
      ? splitRes.map((a) =>
          a.id === insertedId
            ? {
                ...a,
                x: Math.max(
                  0.005,
                  Math.min(0.995, snapCoordToGrid(a.x, xGridStep, xGridOrigin))
                ),
                y: snapCoordToGrid(a.y, yGridStep, yGridOrigin),
              }
            : a
        )
      : splitRes;
    lastAddedNodeRef.current = { id: insertedId, at: performance.now() };
    playNodeAdd();
    commitAnchorsWithUndo(next);
    setSelectedAnchorIds([insertedId]);
  };

  const selectedAnchorIndex = selectedAnchorId
    ? bezierAnchors.findIndex((a) => a.id === selectedAnchorId)
    : -1;
  const selectedIsInterior =
    selectedAnchorIndex > 0 && selectedAnchorIndex < bezierAnchors.length - 1;
  const selectedAnchor =
    selectedAnchorIndex >= 0 ? bezierAnchors[selectedAnchorIndex] : null;
  const selectedInteriorCount = bezierAnchors.filter(
    (a, idx) => idx > 0 && idx < bezierAnchors.length - 1 && selectedIdSet.has(a.id)
  ).length;
  const canUndoCurve = (undoMapRef.current.get(channelHistoryKey)?.length ?? 0) > 0;
  const hasCopiedNodes = clipboardTick >= 0 && sharedCopiedAnchors.length > 0;

  const handleDeleteSelectedNode = () => {
    handleDeleteNodes();
  };

  const handleToggleHandleMode = () => {
    if (!selectedIsInterior || !selectedAnchor) return;
    const nextMode: BezierAnchor['handleMode'] =
      selectedAnchor.handleMode === 'aligned' ? 'broken' : 'aligned';
    handleBatchSetNodeMode(nextMode, [selectedAnchor.id]);
  };

  const curvePath = useMemo(() => {
    return densePoints
      .map(
        (pt, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${toX(pt.t).toFixed(2)} ${toY(pt.y).toFixed(2)}`
      )
      .join(' ');
  }, [densePoints, yMin, yMax, invertYAxis, padL, padT, plotW, plotH]);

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
            rawVal = evaluatePiecewiseBezier(evalBezierAnchors, s.t);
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
            ? evaluatePiecewiseBezier(evalBezierAnchors, s.t)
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
    evalBezierAnchors,
    channelCfg,
    easing,
    activeMeta.id,
    isFormulaView,
    positionBandClip,
    yMin,
    yMax,
    invertYAxis,
    padL,
    padT,
    plotW,
    plotH,
  ]);

  const handleSvgPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (isDragging || marquee || dotCoords.length === 0) {
        if (hover !== null) setHover(null);
        return;
      }
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
      const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * svgH;
      const hitRadius = 12;
      let best: { sample: SamplePoint; px: number; py: number; dist: number } | null = null;
      for (let idx = 0; idx < dotCoords.length; idx++) {
        if (useBezierEdit && (idx === 0 || idx === dotCoords.length - 1)) continue;
        const d = dotCoords[idx];
        const dist = Math.hypot(sx - d.cx, sy - d.cy);
        if (dist <= hitRadius && (!best || dist < best.dist)) {
          best = { sample: d.sample, px: d.cx, py: d.cy, dist };
        }
      }
      if (best) {
        setHover((prev) =>
          prev && prev.sample.index === best!.sample.index
            ? prev
            : { sample: best!.sample, px: best!.px, py: best!.py }
        );
      } else if (hover !== null) {
        setHover(null);
      }
    },
    [isDragging, marquee, dotCoords, svgW, svgH, useBezierEdit, hover]
  );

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

  const sampleCount = samples.length;

  const rightAxisAccent = activeRgbAxis
    ? RGB_AXIS_COLORS[activeRgbAxis].main
    : activeMeta.category === 'x'
    ? 'var(--cyan)'
    : 'var(--purple)';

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

  const headerBlock = (
    <>
      {/* Header */}
      <div className="panel-header">
        <div>
          <div className="panel-eyebrow">{UI_TEXT.curve.eyebrow}</div>
          <h2 className="panel-title">
            {UI_TEXT.curve.title}
            {curveTitleSuffix ? (
              <span className="curve-title-context"> · {curveTitleSuffix}</span>
            ) : null}
          </h2>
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
    </>
  );

  const ctxHasInterior = Boolean(
    nodeCtxMenu &&
      bezierAnchors.some(
        (a, idx) => idx > 0 && idx < bezierAnchors.length - 1 && nodeCtxMenu.targetIds.includes(a.id)
      )
  );
  const ctxCount = nodeCtxMenu?.targetIds.length ?? 0;

  const renderCurveCore = (fullscreenView: boolean) => (
    <>
      {useBezierEdit && channelCfg && (
        <div className="bezier-toolbar">
          <span className="bezier-node-stat">
            {selectedAnchorIds.length > 1
              ? `已框选 ${selectedAnchorIds.length} 个节点（可拖动 / 右键 / Ctrl+C）`
              : selectedAnchor
              ? `t=${selectedAnchor.x.toFixed(2)}  ${UI_TEXT.curve.leftAxisName}=${selectedAnchor.y.toFixed(2)}  ${UI_TEXT.curve.rightAxisName}=${formatAxisTick(
                  channelCfg.leftValue +
                    (channelCfg.rightValue - channelCfg.leftValue) * selectedAnchor.y
                )}`
              : `${bezierAnchors.length} 节点 · 空白拖拽框选 · 右键节点配置`}
          </span>
          <div className="bezier-toolbar-actions">
            {canUndoCurve && (
              <button
                type="button"
                className="mini-tool-btn"
                title="撤回上一步曲线修改 (聚焦曲线区按 Ctrl+Z)"
                onClick={handleCurveUndo}
              >
                <Undo2 size={12} />
                <span>撤回</span>
              </button>
            )}
            {selectedAnchorIds.length > 0 && (
              <button
                type="button"
                className="mini-tool-btn"
                title="复制所选节点 (Ctrl+C)"
                onClick={() => handleCopyNodes()}
              >
                <Copy size={12} />
                <span>复制</span>
              </button>
            )}
            {hasCopiedNodes && (
              <button
                type="button"
                className="mini-tool-btn"
                title="粘贴已复制的节点 (Ctrl+V)"
                onClick={handlePasteNodes}
              >
                <ClipboardPaste size={12} />
                <span>粘贴</span>
              </button>
            )}
            {selectedIsInterior && selectedAnchor && (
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
            )}
            {selectedInteriorCount > 0 && (
              <button
                type="button"
                className="mini-tool-btn danger"
                onClick={handleDeleteSelectedNode}
              >
                <Trash2 size={12} />
                <span>
                  {selectedInteriorCount > 1
                    ? `删除(${selectedInteriorCount})`
                    : UI_TEXT.curve.btnDeleteNode}
                </span>
              </button>
            )}
            {fullscreenView && (
              <>
                <button
                  type="button"
                  className={`mini-tool-btn ${snapToGrid ? 'active' : ''}`}
                  title="开启后拖动、添加节点将自动吸附到网格交点"
                  onClick={() => {
                    const next = !snapToGrid;
                    playToggle(next);
                    setSnapToGrid(next);
                  }}
                >
                  <Grid size={12} />
                  <span>{snapToGrid ? '网格吸附：开' : '吸附网格'}</span>
                </button>
                <div className="curve-fs-grid-controls" role="group" aria-label="全屏网格划分设置">
                  <label className="curve-grid-field" title="横向网格分格数（留空为自动，不改变坐标或节点）">
                    <span>横格</span>
                    {isNotePositionMode && fsGridNoteDiv > 0 ? (
                      <input
                        id="input-fs-grid-cols"
                        type="text"
                        className="dark-input curve-grid-num-input locked-input"
                        value={`{${fsGridNoteDiv}}`}
                        disabled
                        readOnly
                        title="当前按分音网格划分横轴，清空右侧“分音”即可恢复自定义横格数"
                      />
                    ) : (
                      <NumericInput
                        id="input-fs-grid-cols"
                        className="dark-input curve-grid-num-input"
                        value={fsGridCols}
                        mode="integer"
                        allowNegative={false}
                        emptyAsZero
                        min={0}
                        max={128}
                        placeholder="自动"
                        onCommit={(v) => setFsGridCols(Math.max(0, Math.min(128, Math.round(v))))}
                      />
                    )}
                  </label>
                  <label className="curve-grid-field" title="纵向网格分格数（留空为自动，不改变坐标或节点）">
                    <span>纵格</span>
                    <NumericInput
                      id="input-fs-grid-rows"
                      className="dark-input curve-grid-num-input"
                      value={fsGridRows}
                      mode="integer"
                      allowNegative={false}
                      emptyAsZero
                      min={0}
                      max={128}
                      placeholder="自动"
                      onCommit={(v) => setFsGridRows(Math.max(0, Math.min(128, Math.round(v))))}
                    />
                  </label>
                  {isNotePositionMode && (
                    <label
                      className="curve-grid-field note-div-field"
                      title="按谱面分音划分横轴网格（例如 16 表示十六分音，优先级高于横格数）"
                    >
                      <span>分音</span>
                      <NumericInput
                        id="input-fs-grid-notediv"
                        className="dark-input curve-grid-num-input"
                        value={fsGridNoteDiv}
                        mode="integer"
                        allowNegative={false}
                        emptyAsZero
                        min={0}
                        max={256}
                        placeholder="—"
                        onCommit={(v) => setFsGridNoteDiv(Math.max(0, Math.min(256, Math.round(v))))}
                      />
                    </label>
                  )}
                  {(fsGridCols > 0 ||
                    fsGridRows > 0 ||
                    fsGridNoteDiv > 0 ||
                    fsGridOffsetX > 1e-4 ||
                    fsGridOffsetY > 1e-4) && (
                    <button
                      type="button"
                      className="mini-tool-btn"
                      title="重置网格分格与偏移"
                      onClick={() => {
                        playTap();
                        setFsGridCols(0);
                        setFsGridRows(0);
                        setFsGridNoteDiv(0);
                        setFsGridOffsetX(0);
                        setFsGridOffsetY(0);
                      }}
                    >
                      <RotateCcw size={11} />
                      <span>网格重置</span>
                    </button>
                  )}
                </div>
              </>
            )}
            <button
              type="button"
              className="mini-tool-btn"
              onClick={() => {
                playTap();
                const prev = cloneAnchorsList(bezierAnchors);
                const uStack = undoMapRef.current.get(channelHistoryKey) ?? [];
                undoMapRef.current.set(channelHistoryKey, [...uStack.slice(-59), prev]);
                redoMapRef.current.set(channelHistoryKey, []);
                setSelectedAnchorIds([]);
                onResetAnchors(activeMeta.id, activeRgbAxis);
              }}
            >
              <RotateCcw size={12} />
              <span>{UI_TEXT.curve.btnReset}</span>
            </button>
          </div>
        </div>
      )}

      <div className={fullscreenView ? 'curve-fs-stage-grid' : undefined}>
      <div
        ref={fullscreenView ? fsStageRef : stageRef}
        tabIndex={0}
        className={`chart-stage ${useBezierEdit ? 'edit-mode' : ''} ${
          fullscreenView ? 'fullscreen-chart-stage' : ''
        }`}
        onKeyDown={handleCurveKeyDown}
        onMouseLeave={() => setHover(null)}
        onClick={() => {
          if (suppressNextStageClickRef.current) {
            suppressNextStageClickRef.current = false;
            return;
          }
          if (useBezierEdit && !isDragging) {
            setSelectedAnchorIds([]);
          }
        }}
        onContextMenu={(e) => {
          if (!useBezierEdit) return;
          e.preventDefault();
          e.stopPropagation();
          if (sharedCopiedAnchors.length > 0 || selectedAnchorIds.length > 0) {
            setNodeCtxMenu({
              x: e.clientX,
              y: e.clientY,
              targetIds: selectedAnchorIds,
            });
          }
        }}
      >
        <svg
          ref={svgRef}
          className={`chart-svg ${fullscreenView ? 'fullscreen-chart-svg' : ''}`}
          viewBox={`0 0 ${svgW} ${svgH}`}
          preserveAspectRatio={fullscreenView ? 'xMidYMid meet' : 'none'}
          role="img"
          aria-label={UI_TEXT.curve.title}
          onPointerDown={startMarquee}
          onPointerMove={handleSvgPointerMove}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient
              id="curveStrokeGrad"
              gradientUnits="userSpaceOnUse"
              x1={padL}
              y1={0}
              x2={svgW - padR}
              y2={0}
            >
              <stop offset="0%" stopColor="var(--curve-grad-0, #38e8ff)" />
              <stop offset="32%" stopColor="var(--curve-grad-1, #6366f1)" />
              <stop offset="65%" stopColor="var(--curve-grad-2, #ec4899)" />
              <stop offset="100%" stopColor="var(--curve-grad-3, #f472b6)" />
            </linearGradient>

            {mergedRgbStops && (
              <linearGradient
                id="rgbMergedGrad"
                gradientUnits="userSpaceOnUse"
                x1={padL}
                y1={0}
                x2={svgW - padR}
                y2={0}
              >
                {mergedRgbStops.map((st, i) => (
                  <stop key={i} offset={st.offset} stopColor={st.color} />
                ))}
              </linearGradient>
            )}

            <linearGradient id="curveSpawnBandGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--track-active-top, rgba(52, 211, 153, 0.12))" />
              <stop offset="50%" stopColor="var(--track-active-mid, rgba(56, 232, 255, 0.09))" />
              <stop offset="100%" stopColor="var(--track-active-bot, rgba(244, 114, 182, 0.12))" />
            </linearGradient>

            {/* Clip paths for in-bounds crisp vs out-of-bounds semi-transparent preview (RGB [0,255] or [SPAWN,DESTROY]) */}
            {activeValidClip && (
              <>
                <clipPath id="rgbInBoundsClip">
                  <rect
                    x={0}
                    y={activeValidClip.yTop}
                    width={svgW}
                    height={Math.max(0, activeValidClip.yBottom - activeValidClip.yTop)}
                  />
                </clipPath>
                <clipPath id="rgbOutBoundsClip">
                  <rect x={0} y={0} width={svgW} height={Math.max(0, activeValidClip.yTop)} />
                  <rect
                    x={0}
                    y={activeValidClip.yBottom}
                    width={svgW}
                    height={Math.max(0, svgH - activeValidClip.yBottom)}
                  />
                </clipPath>
              </>
            )}
          </defs>

          {/* English Dual Axis Titles */}
          <text
            x={padL - 8}
            y={15}
            textAnchor="end"
            fill="var(--text-secondary)"
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.06em"
            fontFamily="var(--font-mono)"
          >
            {isRgbMerged ? 'Lum' : UI_TEXT.curve.leftAxisName}
          </text>
          <text
            x={isRgbGradient ? svgW - 4 : svgW - padR + 8}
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
            const clampPlotY = (y: number) => Math.max(padT, Math.min(svgH - padB, y));
            const inPlot = (y: number | null): y is number =>
              y !== null && y >= padT - 2 && y <= svgH - padB + 2;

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
                    x={padL}
                    y={jTop}
                    width={plotW}
                    height={jBot - jTop}
                    fill="rgba(251, 191, 36, 0.045)"
                  />
                )}
                {/* 2. [APPEAR, SPAWN] fade-in zone */}
                {appTop !== null && appBot !== null && appBot > appTop && (
                  <rect
                    x={padL}
                    y={appTop}
                    width={plotW}
                    height={appBot - appTop}
                    fill="rgba(129, 140, 248, 0.11)"
                  />
                )}
                {/* 3. [SPAWN, DESTROY] strongest primary highlight zone */}
                {bandBot > bandTop && (
                  <rect
                    x={padL}
                    y={bandTop}
                    width={plotW}
                    height={bandBot - bandTop}
                    fill="url(#curveSpawnBandGrad)"
                  />
                )}
                {/* JLINE -4.8 & +4.8 lines */}
                {inPlot(positionBandClip.yJlineNeg) && (
                  <>
                    <line
                      x1={padL}
                      y1={positionBandClip.yJlineNeg}
                      x2={svgW - padR}
                      y2={positionBandClip.yJlineNeg}
                      stroke="rgba(251, 191, 36, 0.52)"
                      strokeWidth={1}
                      strokeDasharray="5 3"
                    />
                    <text
                      x={padL + 4}
                      y={positionBandClip.yJlineNeg - 3}
                      fill="var(--marker-jline, rgba(252, 211, 77, 0.82))"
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
                      x1={padL}
                      y1={positionBandClip.yJlinePos}
                      x2={svgW - padR}
                      y2={positionBandClip.yJlinePos}
                      stroke="rgba(251, 191, 36, 0.52)"
                      strokeWidth={1}
                      strokeDasharray="5 3"
                    />
                    {!destroyMatchesPosJl && (
                      <text
                        x={padL + 4}
                        y={positionBandClip.yJlinePos - 3}
                        fill="var(--marker-jline, rgba(252, 211, 77, 0.82))"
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
                      x1={padL}
                      y1={positionBandClip.yAppear}
                      x2={svgW - padR}
                      y2={positionBandClip.yAppear}
                      stroke="rgba(129, 140, 248, 0.58)"
                      strokeWidth={1}
                      strokeDasharray="2 3"
                    />
                    <text
                      x={
                        inPlot(positionBandClip.ySpawn) &&
                        Math.abs(positionBandClip.yAppear - positionBandClip.ySpawn) < 12
                          ? padL + 46
                          : padL + 4
                      }
                      y={positionBandClip.yAppear - 3}
                      fill="var(--marker-appear, rgba(165, 180, 252, 0.88))"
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
                      x1={padL}
                      y1={positionBandClip.ySpawn}
                      x2={svgW - padR}
                      y2={positionBandClip.ySpawn}
                      stroke="rgba(52, 211, 153, 0.78)"
                      strokeWidth={1.3}
                      strokeDasharray="4 3"
                    />
                    <text
                      x={
                        inPlot(positionBandClip.yDestroy) &&
                        Math.abs(positionBandClip.yDestroy - positionBandClip.ySpawn) < 14
                          ? padL + 84
                          : padL + 4
                      }
                      y={positionBandClip.ySpawn - 3}
                      fill="var(--marker-spawn, rgba(110, 231, 183, 0.92))"
                      fontSize="8.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      {activeHighlightRange?.spawnLabel ?? 'SPAWN'}
                    </text>
                  </>
                )}
                {/* DESTROY line */}
                {inPlot(positionBandClip.yDestroy) && (
                  <>
                    <line
                      x1={padL}
                      y1={positionBandClip.yDestroy}
                      x2={svgW - padR}
                      y2={positionBandClip.yDestroy}
                      stroke="rgba(244, 114, 182, 0.82)"
                      strokeWidth={1.4}
                      strokeDasharray="4 3"
                    />
                    <text
                      x={padL + 4}
                      y={
                        destroyMatchesPosJl || destroyMatchesNegJl
                          ? positionBandClip.yDestroy - 3
                          : positionBandClip.yDestroy - 3
                      }
                      fill="var(--marker-destroy, rgba(249, 168, 212, 0.94))"
                      fontSize="8.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      {destroyMatchesPosJl
                        ? 'JLINE · DESTROY'
                        : activeHighlightRange?.destroyLabel ?? 'DESTROY'}
                    </text>
                  </>
                )}
              </g>
            );
          })()}

          {/* Horizontal Grid + Dual Y Ticks */}
          {yTicks.map((tick, tIdx) => {
            const yPos = toY(tick);
            const isPrimary = !isFormulaView && (Math.abs(tick) < 1e-6 || Math.abs(tick - 1) < 1e-6);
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
                  x1={padL}
                  y1={yPos}
                  x2={svgW - padR}
                  y2={yPos}
                  stroke={
                    isPrimary
                      ? 'var(--curve-grid-major, rgba(148, 163, 184, 0.22))'
                      : snapToGrid && fullscreenView
                      ? 'var(--curve-grid-snap, rgba(56, 232, 255, 0.13))'
                      : 'var(--curve-grid-minor, rgba(148, 163, 184, 0.09))'
                  }
                  strokeWidth={1}
                />
                {tIdx % yLabelStride === 0 && (
                  <>
                    <text
                      x={padL - 8}
                      y={yPos + 3.5}
                      textAnchor="end"
                      fill="var(--text-muted)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {formatAxisTick(tick)}
                    </text>
                    <text
                      x={svgW - padR + 8}
                      y={yPos + 3.5}
                      textAnchor="start"
                      fill={rightAxisAccent}
                      opacity={0.92}
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {formatAxisTick(mappedTick)}
                    </text>
                  </>
                )}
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
                  if (ly < padT - 4 || ly > svgH - padB + 4) return null;
                  return (
                    <line
                      key={`lim-${idx}`}
                      x1={padL}
                      y1={ly}
                      x2={svgW - padR}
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
          {xTicks.map((tick, xIdx) => {
            const xPos = toX(tick);
            const isEdge = Math.abs(tick) < 1e-6 || Math.abs(tick - 1) < 1e-6;
            return (
              <g key={`x-${xIdx}-${tick}`}>
                <line
                  x1={xPos}
                  y1={padT}
                  x2={xPos}
                  y2={svgH - padB}
                  stroke={
                    isEdge
                      ? 'var(--curve-grid-major, rgba(148, 163, 184, 0.2))'
                      : snapToGrid && fullscreenView
                      ? 'var(--curve-grid-snap, rgba(56, 232, 255, 0.12))'
                      : 'var(--curve-grid-minor, rgba(148, 163, 184, 0.08))'
                  }
                  strokeWidth={1}
                />
                {xIdx % xLabelStride === 0 && (
                  <text
                    x={xPos}
                    y={svgH - 10}
                    textAnchor="middle"
                    fill="var(--text-muted)"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                  >
                    {formatAxisTick(tick)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Reference-note judgement time vertical marker (Spacing SV) */}
          {refHitMarker &&
            refHitMarker.t >= 0 &&
            refHitMarker.t <= 1 &&
            (() => {
              const rx = toX(refHitMarker.t);
              let dotY: number | null = null;
              if (refHitMarker.value !== undefined && Number.isFinite(refHitMarker.value)) {
                if (isFormulaView) {
                  dotY = toY(refHitMarker.value);
                } else if (channelCfg) {
                  const span = channelCfg.rightValue - channelCfg.leftValue;
                  if (Math.abs(span) > 1e-9) {
                    dotY = toY((refHitMarker.value - channelCfg.leftValue) / span);
                  }
                }
              }
              const placeLeft = refHitMarker.t > 0.72;
              return (
                <g pointerEvents="none">
                  <line
                    x1={rx}
                    y1={padT}
                    x2={rx}
                    y2={svgH - padB}
                    stroke="rgba(244, 114, 182, 0.65)"
                    strokeWidth={1.25}
                    strokeDasharray="4 3"
                  />
                  <text
                    x={placeLeft ? rx - 5 : rx + 5}
                    y={padT + 11}
                    textAnchor={placeLeft ? 'end' : 'start'}
                    fill="var(--marker-destroy, rgba(249, 168, 212, 0.94))"
                    fontSize="8.5"
                    fontFamily="var(--font-mono)"
                    fontWeight="700"
                  >
                    {refHitMarker.label}
                  </text>
                  {dotY !== null && dotY >= padT - 2 && dotY <= svgH - padB + 2 && (
                    <circle
                      cx={rx}
                      cy={dotY}
                      r={4}
                      fill="rgba(244, 114, 182, 0.95)"
                      stroke="var(--bg-card, #0f172a)"
                      strokeWidth={1.5}
                    />
                  )}
                </g>
              );
            })()}

          {/* Linear playhead guide line */}
          <line
            x1={toX(playT)}
            y1={padT}
            x2={toX(playT)}
            y2={svgH - padB}
            stroke="var(--cyan-border)"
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
                    strokeDasharray={
                      rgbValidClip || activeHighlightRange?.dashedOutside ? '5 4' : undefined
                    }
                    strokeLinecap="round"
                    opacity={activeHighlightRange?.dashedOutside ? 0.42 : 0.3}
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

          {/* Sample Dots (hover driven strictly by SVG proximity hit-test so tooltip clears immediately on leave) */}
          {dotCoords.map(({ sample: s, cx, cy, color, isOob }, idx) => {
            const isEdge = idx === 0 || idx === dotCoords.length - 1;
            if (useBezierEdit && isEdge) return null;
            const dotStroke = activeRgb ? color : 'url(#curveStrokeGrad)';
            return (
              <g
                key={s.index}
                style={{ pointerEvents: 'none' }}
              >
                {isEdge ? (
                  <>
                    <circle cx={cx} cy={cy} r={5.5} fill={dotStroke} opacity={isOob ? 0.14 : 0.24} />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={3.3}
                      fill={idx === 0 ? 'var(--svg-dot-core, #0b1220)' : dotStroke}
                      stroke={dotStroke}
                      strokeWidth={1.75}
                      opacity={isOob ? 0.42 : 1}
                    />
                  </>
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={dotCoords.length > 64 ? 1.85 : useBezierEdit ? 2.0 : 2.6}
                    fill="var(--svg-dot-core, #0b1020)"
                    opacity={isOob ? 0.35 : useBezierEdit ? 0.55 : 1}
                    stroke={dotStroke}
                    strokeWidth={1.45}
                  />
                )}
              </g>
            );
          })}

          {/* Playhead curve marker */}
          <circle
            cx={toX(playT)}
            cy={toY(currentEval.raw)}
            r={6.5}
            fill={currentEval.rgbHex ?? 'var(--cyan-soft)'}
            opacity={currentEval.rgbHex ? 0.35 : 1}
          />
          <circle
            cx={toX(playT)}
            cy={toY(currentEval.raw)}
            r={3.2}
            fill={currentEval.rgbHex ?? 'var(--cyan)'}
          />

          {/* PR / AE Bezier Handles & Editable Nodes */}
          {useBezierEdit &&
            bezierAnchors.map((anchor, idx) => {
              const ax = toX(anchor.x);
              const ay = toY(anchor.y);
              const hasIn = idx > 0;
              const hasOut = idx < bezierAnchors.length - 1;
              const isInterior = hasIn && hasOut;
              const isSelected = selectedIdSet.has(anchor.id);
              const isOutOfBoundsDrag = isInterior && (anchor.x < 0 || anchor.x > 1);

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
                        stroke={isSelected ? 'var(--cyan)' : 'var(--svg-handle-line, rgba(148, 163, 184, 0.65))'}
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
                        fill={isSelected ? 'var(--cyan)' : 'var(--svg-handle-fill, #e2e8f0)'}
                        stroke="var(--svg-handle-stroke, #070a13)"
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
                        stroke={isSelected ? 'var(--pink)' : 'var(--svg-handle-line, rgba(148, 163, 184, 0.65))'}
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
                        fill={isSelected ? 'var(--pink)' : 'var(--svg-handle-fill, #e2e8f0)'}
                        stroke="var(--svg-handle-stroke, #070a13)"
                        strokeWidth={1.6}
                        style={{ pointerEvents: 'none' }}
                      />
                    </g>
                  )}

                  <g
                    style={{ cursor: isInterior ? 'move' : 'ns-resize' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!e.shiftKey) {
                        setSelectedAnchorIds([anchor.id]);
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      // Prevent fast click-then-drag immediately after creating a node from triggering delete
                      const justAdded = performance.now() - lastAddedNodeRef.current.at < 750;
                      if (justAdded || lastDragMovedRef.current) return;
                      if (isInterior) {
                        handleDeleteNodes([anchor.id]);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const nextTargets = selectedIdSet.has(anchor.id)
                        ? selectedAnchorIds
                        : [anchor.id];
                      if (!selectedIdSet.has(anchor.id)) {
                        setSelectedAnchorIds([anchor.id]);
                      }
                      setNodeCtxMenu({ x: e.clientX, y: e.clientY, targetIds: nextTargets });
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
                        fill={
                          isOutOfBoundsDrag
                            ? 'rgba(248, 113, 113, 0.25)'
                            : isSelected
                            ? 'var(--cyan)'
                            : 'var(--svg-dot-core, #0b1020)'
                        }
                        stroke={
                          isOutOfBoundsDrag
                            ? '#f87171'
                            : anchor.handleMode === 'broken'
                            ? 'var(--amber)'
                            : 'var(--cyan)'
                        }
                        strokeDasharray={isOutOfBoundsDrag ? '2 2' : undefined}
                        strokeWidth={2}
                      />
                    ) : (
                      <circle
                        cx={ax}
                        cy={ay}
                        r={5.2}
                        fill={isSelected ? 'var(--cyan)' : 'var(--svg-dot-core, #0b1020)'}
                        stroke="var(--cyan)"
                        strokeWidth={2}
                      />
                    )}
                  </g>
                </g>
              );
            })}

          {/* PR-style Marquee Selection Rectangle */}
          {useBezierEdit && marquee && (
            <rect
              className="curve-marquee-rect"
              x={marquee.x1}
              y={marquee.y1}
              width={Math.max(1, marquee.x2 - marquee.x1)}
              height={Math.max(1, marquee.y2 - marquee.y1)}
              fill="var(--cyan-soft)"
              stroke="var(--cyan)"
              strokeWidth={1.2}
              strokeDasharray="4 3"
              pointerEvents="none"
            />
          )}
        </svg>

        {!fullscreenView && useBezierEdit && channelCfg && (
          <button
            type="button"
            className="curve-expand-btn"
            title="全屏编辑曲线"
            aria-label="全屏编辑曲线"
            onClick={(e) => {
              e.stopPropagation();
              playTap();
              setIsFullscreen(true);
            }}
          >
            <Maximize2 size={12} />
          </button>
        )}

        {hover && !isDragging && (
          <div
            className="chart-tooltip"
            style={{
              left: `${Math.min(70, Math.max(6, (hover.px / svgW) * 100))}%`,
              top: `${Math.max(8, (hover.py / svgH) * 100 - 18)}%`,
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

        {fullscreenView && (
          <div
            className="curve-grid-offset-y"
            role="slider"
            aria-label="纵向网格偏移"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fsGridOffsetY * 100)}
            title={`纵向网格偏移：${(fsGridOffsetY * 100).toFixed(0)}%（拖动在 0~1 个纵格范围内平滑偏移网格，双击归零）`}
            onDoubleClick={() => {
              playTap();
              setFsGridOffsetY(0);
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              const el = e.currentTarget;
              el.setPointerCapture(e.pointerId);
              const rail = el.querySelector('.curve-grid-offset-rail-y') as HTMLElement | null;
              const r = (rail ?? el).getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
              setFsGridOffsetY(Number((invertYAxis ? ratio : 1 - ratio).toFixed(3)));
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const rail = e.currentTarget.querySelector('.curve-grid-offset-rail-y') as HTMLElement | null;
              const r = (rail ?? e.currentTarget).getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
              setFsGridOffsetY(Number((invertYAxis ? ratio : 1 - ratio).toFixed(3)));
            }}
          >
            <div className="curve-grid-offset-rail-y">
              <div
                className="curve-grid-offset-thumb-y"
                style={{
                  top: `${((invertYAxis ? fsGridOffsetY : 1 - fsGridOffsetY) * 100).toFixed(1)}%`,
                }}
              />
            </div>
            <span className="curve-grid-offset-val">
              Y {fsGridOffsetY.toFixed(2)}
            </span>
          </div>
        )}

        {fullscreenView && (
          <div
            className="curve-grid-offset-x"
            role="slider"
            aria-label="横向网格偏移"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fsGridOffsetX * 100)}
            title={`横向网格偏移：${(fsGridOffsetX * 100).toFixed(0)}%（拖动在 0~1 个横格范围内平滑偏移网格，双击归零）`}
            onDoubleClick={() => {
              playTap();
              setFsGridOffsetX(0);
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              const el = e.currentTarget;
              el.setPointerCapture(e.pointerId);
              const rail = el.querySelector('.curve-grid-offset-rail-x') as HTMLElement | null;
              const r = (rail ?? el).getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
              setFsGridOffsetX(Number(ratio.toFixed(3)));
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const rail = e.currentTarget.querySelector('.curve-grid-offset-rail-x') as HTMLElement | null;
              const r = (rail ?? e.currentTarget).getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
              setFsGridOffsetX(Number(ratio.toFixed(3)));
            }}
          >
            <span className="curve-grid-offset-val">X {fsGridOffsetX.toFixed(2)}</span>
            <div className="curve-grid-offset-rail-x">
              <div
                className="curve-grid-offset-thumb-x"
                style={{ left: `${(fsGridOffsetX * 100).toFixed(1)}%` }}
              />
            </div>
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
    </>
  );

  const fsOverlayBackdropDownRef = useRef(false);

  const handleUpdateEditedAnchor = useCallback(
    (anchorId: string, nextAnchor: BezierAnchor) => {
      const nextList = bezierAnchors.map((a) => (a.id === anchorId ? nextAnchor : a));
      React.startTransition(() => {
        commitAnchorsWithUndo(nextList);
      });
    },
    [bezierAnchors, commitAnchorsWithUndo]
  );

  const handleSetEditedNodeMode = useCallback(
    (anchorId: string, mode: 'aligned' | 'broken' | 'linear') => {
      playTap();
      handleBatchSetNodeMode(mode, [anchorId]);
    },
    [handleBatchSetNodeMode]
  );

  const handleCloseNodeEditor = useCallback(() => {
    setEditingAnchorId(null);
  }, []);

  const editingAnchorIdx = editingAnchorId
    ? bezierAnchors.findIndex((a) => a.id === editingAnchorId)
    : -1;

  return (
    <>
      <section
        className="panel-card curve-card"
        aria-label={UI_TEXT.curve.title}
        onKeyDown={handleCurveKeyDown}
      >
        {headerBlock}
        {!isFullscreen ? (
          renderCurveCore(false)
        ) : (
          <div className="curve-fs-placeholder">
            <span>曲线编辑器已在全屏窗口中打开</span>
            <button
              type="button"
              className="ghost-btn compact-btn"
              onClick={() => {
                playTap();
                setIsFullscreen(false);
              }}
            >
              <Minimize2 size={12} />
              <span>返回窗口</span>
            </button>
          </div>
        )}
      </section>

      {/* Fullscreen Curve Editor Modal (portaled to document.body; closes ONLY on explicit backdrop click, never on drag-release outside!) */}
      {isFullscreen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fullscreen-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="全屏曲线编辑器"
            onPointerDown={(e) => {
              fsOverlayBackdropDownRef.current = e.target === e.currentTarget && !isDragging;
            }}
            onClick={(e) => {
              if (
                fsOverlayBackdropDownRef.current &&
                e.target === e.currentTarget &&
                !isDragging
              ) {
                setIsFullscreen(false);
              }
              fsOverlayBackdropDownRef.current = false;
            }}
          >
            <div
              ref={fsShellRef}
              tabIndex={0}
              className="fullscreen-shell curve-fullscreen-shell"
              onKeyDown={handleCurveKeyDown}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="fullscreen-header">
                <div className="fullscreen-title-group">
                  <h2 className="panel-title">
                    {UI_TEXT.curve.title}
                    {curveTitleSuffix ? ` · ${curveTitleSuffix}` : ''} ·{' '}
                    {activeRgbAxis ? `${activeMeta.name}.${activeRgbAxis}` : activeMeta.name}
                  </h2>
                  <span className="pill pill-neutral">
                    {useBezierEdit ? `自由贝塞尔 · ${bezierAnchors.length} 节点` : easing.name}
                  </span>
                </div>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    playTap();
                    setIsFullscreen(false);
                  }}
                >
                  <Minimize2 size={13} />
                  <span>退出全屏</span>
                </button>
              </div>
              {renderCurveCore(true)}
            </div>
          </div>,
          document.body
        )}

      {/* Right-Click Context Menu for Single / Batch Selected Bezier Nodes */}
      {nodeCtxMenu &&
        useBezierEdit &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="var-context-menu curve-node-ctx-menu"
            role="menu"
            style={{
              left: `${Math.min(window.innerWidth - 190, Math.max(8, nodeCtxMenu.x))}px`,
              top: `${Math.min(window.innerHeight - 210, Math.max(8, nodeCtxMenu.y))}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {ctxCount > 0 && (
              <div className="curve-ctx-title">
                {ctxCount > 1 ? `已选 ${ctxCount} 个节点` : '节点设置'}
              </div>
            )}
            {ctxCount === 1 && (
              <button
                type="button"
                role="menuitem"
                className="var-context-menu-item"
                onClick={() => {
                  const targetId = nodeCtxMenu.targetIds[0];
                  setNodeCtxMenu(null);
                  playTap();
                  setEditingAnchorId(targetId);
                }}
              >
                <SlidersHorizontal size={12} />
                <span>编辑节点参数...</span>
              </button>
            )}
            {ctxHasInterior && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="var-context-menu-item"
                  onClick={() => {
                    const targets = nodeCtxMenu.targetIds;
                    setNodeCtxMenu(null);
                    handleBatchSetNodeMode('aligned', targets);
                  }}
                >
                  <Link2 size={12} />
                  <span>连续贝塞尔（平滑）</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="var-context-menu-item"
                  onClick={() => {
                    const targets = nodeCtxMenu.targetIds;
                    setNodeCtxMenu(null);
                    handleBatchSetNodeMode('broken', targets);
                  }}
                >
                  <Unlink2 size={12} />
                  <span>断开贝塞尔（独立手柄）</span>
                </button>
              </>
            )}
            {ctxCount > 0 && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="var-context-menu-item"
                  onClick={() => {
                    const targets = nodeCtxMenu.targetIds;
                    setNodeCtxMenu(null);
                    handleBatchSetNodeMode('linear', targets);
                  }}
                >
                  <Slash size={12} />
                  <span>设为线性角点（折线）</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="var-context-menu-item"
                  onClick={() => {
                    const targets = nodeCtxMenu.targetIds;
                    setNodeCtxMenu(null);
                    handleCopyNodes(targets);
                  }}
                >
                  <Copy size={12} />
                  <span>复制节点 (Ctrl+C)</span>
                </button>
              </>
            )}
            {hasCopiedNodes && (
              <button
                type="button"
                role="menuitem"
                className="var-context-menu-item"
                onClick={() => {
                  setNodeCtxMenu(null);
                  handlePasteNodes();
                }}
              >
                <ClipboardPaste size={12} />
                <span>粘贴节点 (Ctrl+V)</span>
              </button>
            )}
            {ctxHasInterior && (
              <button
                type="button"
                role="menuitem"
                className="var-context-menu-item danger"
                onClick={() => {
                  const targets = nodeCtxMenu.targetIds;
                  setNodeCtxMenu(null);
                  handleDeleteNodes(targets);
                }}
              >
                <Trash2 size={12} />
                <span>删除节点 (Del)</span>
              </button>
            )}
          </div>,
          document.body
        )}

      {/* Single Bezier Node Precision Parameter Editor Modal (memoized, zero backdrop-blur GPU tax) */}
      {editingAnchorIdx >= 0 && useBezierEdit && channelCfg && (
        <BezierNodeParamDialog
          anchor={bezierAnchors[editingAnchorIdx]}
          anchorIdx={editingAnchorIdx}
          totalAnchors={bezierAnchors.length}
          prevX={editingAnchorIdx > 0 ? bezierAnchors[editingAnchorIdx - 1].x : 0}
          nextX={
            editingAnchorIdx < bezierAnchors.length - 1
              ? bezierAnchors[editingAnchorIdx + 1].x
              : 1
          }
          leftValue={channelCfg.leftValue}
          rightValue={channelCfg.rightValue}
          valLabel={activeRgbAxis ?? activeMeta.name}
          lockEndAnchor={lockEndAnchor}
          onUpdateAnchor={handleUpdateEditedAnchor}
          onSetNodeMode={handleSetEditedNodeMode}
          onClose={handleCloseNodeEditor}
        />
      )}
    </>
  );
};

export const CurveCard = React.memo(CurveCardInner);
