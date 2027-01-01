import {
  BezierAnchor,
  EASINGS,
  createAnchorsFromEasing,
  nextAnchorId,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  RgbAxisConfig,
  RgbSubChannel,
  RgbVariableConfig,
  TemplatePart,
  XVariableConfig,
  createDefaultConfig,
  createRgbAxisConfig,
  createRgbGradientConfig,
  createRgbVariable,
  createXVariable,
  normalizeTemplate,
} from './generator';
import { RGB_GRADIENT_ALGO_MAP, RgbGradientAlgorithm, normalizeHex6 } from './colorGradient';
import {
  AppWorkspaceMode,
  QUICK_NOTE_TARGETS,
  QuickNoteTarget,
  QuickPositionConfig,
  QuickSubFeature,
  buildDefaultSlideFlipFxText,
  createDefaultQuickPositionConfig,
} from './quickGen';
import {
  AqConvertConfig,
  createDefaultAqConvertConfig,
} from './aqConverter';
import {
  ARG_NOTE_TARGETS,
  ArgConvertConfig,
  ArgNoteTarget,
  createDefaultArgConvertConfig,
} from './argConverter';
import {
  SpacingConvertConfig,
  SpacingStageConfig,
  createDefaultSpacingConvertConfig,
} from './spacingConverter';
import {
  BeatSwapConfig,
  BeatSwapPattern,
  BeatSwapSvScope,
  BeatSwapSvStyle,
  BeatSwapVisualFx,
  createDefaultBeatSwapConfig,
} from './beatSwap';
import {
  FakeFixConfig,
  createDefaultFakeFixConfig,
} from './fakeOverflowFix';
import {
  ChartOrganizeAction,
  ChartOrganizeConfig,
  createDefaultChartOrganizeConfig,
} from './chartOrganizer';
import {
  HoldSpectrumConfig,
  SPECTRUM_RING_LANES,
  SpectrumLaneId,
  createDefaultHoldSpectrumConfig,
} from './holdSpectrum';

export interface AppExportState {
  config: GeneratorConfig;
  workspaceMode: AppWorkspaceMode;
  quickSubFeature: QuickSubFeature;
  quickConfig: QuickPositionConfig;
  aqConfig: AqConvertConfig;
  argConfig?: ArgConvertConfig;
  spacingConfig?: SpacingConvertConfig;
  spectrumConfig: HoldSpectrumConfig;
  organizeConfig: ChartOrganizeConfig;
  beatSwapConfig?: BeatSwapConfig;
  fakeFixConfig?: FakeFixConfig;
  playbackBpm: number;
  playbackDiv: number;
  baseRingSpeed: number;
  trackPlaybackRate: number;
  trackLoop: boolean;
}

const PREFIX_V2 = 'RTG2:';
const PREFIX_V1 = 'RTG1:';
const RGB_SUB_LIST: RgbSubChannel[] = ['merged', 'R', 'G', 'B'];

type CompactAnchor = [number, number, number, number, number, number, number];
type CompactChannel =
  | [number, number, number]
  | [number, number, number, number]
  | [number, number, number, number, 1, CompactAnchor[]];

/**
 * Unified V3 x-variable tuple (stored in `xs` alongside backward-compatible legacy `xs`/`ys` decoding):
 * - Curve mode:   ['c', name, userNamed(0|1), CompactChannel]
 * - Formula mode: ['f', name, userNamed(0|1), formula, CompactChannel]
 */
type CompactXVar =
  | ['c', string, 0 | 1, CompactChannel]
  | ['f', string, 0 | 1, string]
  | ['f', string, 0 | 1, string, CompactChannel];

type CompactRgbAxis =
  | [0, CompactChannel]
  | [1, string, 0 | 1, CompactChannel];

type CompactRgbGradient =
  | [string, string, string, CompactChannel]
  | [string, string, string, CompactChannel, 1, string];

type CompactRgbVar =
  | [CompactRgbAxis, CompactRgbAxis, CompactRgbAxis]
  | [CompactRgbAxis, CompactRgbAxis, CompactRgbAxis, 0 | 1, CompactRgbGradient]
  | [CompactRgbAxis, CompactRgbAxis, CompactRgbAxis, 0 | 1, CompactRgbGradient, 1 | 2 | 3];

interface CompactQuickDelta {
  pm?: 1 | 2;
  b?: number;
  d?: number;
  uf?: 0 | 1;
  mfd?: number;
  fa?: 1;
  fad?: number;
  fpe?: 1;
  fpt?: string;
  fne?: 1;
  fnt?: string;
  u?: string;
  sp?: number;
  ds?: number;
  iy?: 1;
  tg?: number;
  m?: 1;
  ch?: CompactChannel;
  f?: string;
  ae?: 1;
  p?: number;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
  s?: number;
}

interface CompactAqDelta {
  src?: string;
  b?: number;
  d?: number;
  md?: number;
  sp?: number;
  sm?: 1;
  nd?: 1 | 2;
  nr?: number;
  ht?: 0;
  hb?: number;
  ss?: 1;
  sb?: number;
  son?: 1;
  snf?: 1;
  sne?: 0;
  ngs?: number;
  nge?: 1;
  fie?: 1;
  fix?: string;
  fis?: 1;
  p?: number;
  gb?: number;
  sft?: 1;
  sfr0?: 0;
  sff0?: 0;
  sfr?: string;
  sff?: string;
  svcm?: 1;
  tg?: number;
  rs?: 1;
  wpn?: 1;
  wc?: number;
  wp?: 0;
}

interface CompactOrganizeDelta {
  src?: string;
  act?: ChartOrganizeAction;
  sc?: 'all' | 'selected';
  cmds?: string[];
  tg?: string[];
  ks?: 'selected';
  rc?: string[];
  ra?: string[];
  md?: 0;
  stc?: 1;
  ci?: 1;
  cit?: string[];
  svs?: 1;
  svt?: number;
  ad?: number;
  bm?: 'double' | 'half' | 'custom';
  bt?: number;
  bmd?: number;
  bd?: 0;
  bw?: 0;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
}

interface CompactSpectrumDelta {
  nm?: 1;
  b?: number;
  d?: number;
  p?: number;
  lm?: number;
  fs?: number;
  fe?: number;
  lg?: 1;
  nl?: 1;
  sl?: string;
  rv?: 1;
  ss?: number;
  se?: number;
  of?: number;
  mh?: number;
  fi?: string;
  fo?: string;
  da?: number;
  fk?: 0;
  fx?: string;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
}

interface CompactBeatSwapDelta {
  src?: string;
  b?: number;
  d?: number;
  pat?: BeatSwapPattern;
  off?: number;
  me?: 0;
  th?: 1;
  thi?: string;
  sv?: BeatSwapSvStyle;
  es?: 0;
  si?: number;
  sc?: BeatSwapSvScope;
  fx?: BeatSwapVisualFx | 'chromatic';
  rs?: 0;
  p?: number;
  wm?: 0;
  wc?: number;
  wp?: 0;
}

interface CompactFakeFixDelta {
  src?: string;
  vs?: number;
  b?: number;
  d?: number;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
}

interface CompactArgPreDelta {
  du?: string;
  cm?: 1;
  sm?: 1;
  sd?: number;
  mfd?: number;
  rn?: number;
  sp?: number;
  ds?: number;
  iy?: 1;
  m?: 1;
  ch?: CompactChannel;
  f?: string;
  ae?: 0;
}

interface CompactSpacingStageDelta {
  spm?: 1;
  spch?: CompactChannel;
  spf?: string;
  ocm?: 0 | 1;
  rn?: number;
  sp?: number;
  ds?: number;
  iy?: 1;
  om?: 1;
  och?: CompactChannel;
  of?: string;
  oae?: 0 | 1;
}

interface CompactSpacingDelta {
  src?: string;
  b?: number;
  d?: number;
  ld?: string;
  gs?: number;
  tg?: number;
  svcm?: 1;
  poe?: 1;
  pom?: 1;
  pos?: string;
  pob?: string;
  sm?: 1;
  sd?: number;
  mfd?: number;
  p?: number;
  s1?: CompactSpacingStageDelta;
  sy?: 0;
  s2lp?: 0;
  s2e?: 1;
  s2?: CompactSpacingStageDelta;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
  s?: number;
}

interface CompactArgDelta {
  src?: string;
  b?: number;
  d?: number;
  ld?: string;
  gs?: number;
  tg?: number;
  svcm?: 1;
  am?: 1;
  pa?: CompactArgPreDelta;
  sy?: 0;
  pp?: number;
  poe?: 1;
  pom?: 1;
  pos?: string;
  pob?: string;
  cm?: 1;
  sm?: 1;
  sd?: number;
  mfd?: number;
  sp?: number;
  ds?: number;
  iy?: 1;
  m?: 1;
  ch?: CompactChannel;
  f?: string;
  ae?: 0;
  phe?: 1;
  phm?: 1;
  phch?: CompactChannel;
  phf?: string;
  p?: number;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
  s?: number;
}

interface CompactPayloadV2 {
  /** Format version 3 = full-app diff-encoded state; omitted = legacy V2 template-only */
  v?: 3;
  /** template: string literal or [catIndex (0=x, 1=legacy-y, 2=rgb), idx] */
  t?: Array<string | [0 | 1 | 2, number]>;
  al?: 1;
  /** Workspace mode: 1 = quick ("写谱妙妙工具") */
  m?: 1;
  /** Quick sub-feature: 1 = aq_sv, 2 = chart_organize, 3 = hold_spectrum, 4 = beat_swap, 5 = fake_fix, 6 = arg_sv, 7 = spacing_sv */
  qs?: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  cl?: 0;
  n?: number;
  p?: number;
  wm?: 1;
  w?: number;
  wc?: number;
  wp?: 0;
  /** Random seed for deterministic RAND(...) reproducibility */
  s?: number;
  av?: [0 | 1 | 2, number];
  xs?: Array<CompactXVar | CompactChannel>;
  ys?: unknown[];
  rgbs?: CompactRgbVar[];
  /** Quick Generate ("音符位置调控") non-default diff */
  q?: CompactQuickDelta;
  /** AQ SV Converter ("一键转换成aq变速") non-default diff */
  aq?: CompactAqDelta;
  /** ARG SV Converter ("一键arg变速") non-default diff */
  arg?: CompactArgDelta;
  /** Note Spacing SV Converter ("音符间距变速") non-default diff */
  spc?: CompactSpacingDelta;
  /** Hold Audio Spectrum ("hold模拟频谱") non-default diff */
  sp?: CompactSpectrumDelta;
  /** Chart Organizer ("一键整理谱面") non-default diff */
  org?: CompactOrganizeDelta;
  /** Beat Swap & Preset SV/FX ("拍位互换以及更多预制SV/特效") non-default diff */
  bs?: CompactBeatSwapDelta;
  /** Fake Overflow Fixer ("fake超界修复") non-default diff */
  ff?: CompactFakeFixDelta;
  /** Scattered page parameters (omitted when default) */
  pb?: number;
  pd?: number;
  rs?: number;
  pr?: number;
  lp?: 0;
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function encodeChannel(ch: CurveChannelConfig): CompactChannel {
  const easingIdx = Math.max(
    0,
    EASINGS.findIndex((e) => e.id === ch.easingId)
  );
  const L = round4(ch.leftValue);
  const R = round4(ch.rightValue);
  const P = round4(ch.power);

  if (ch.useBezierEdit) {
    const anchors: CompactAnchor[] = ch.bezierAnchors.map((a) => [
      round4(a.x),
      round4(a.y),
      round4(a.inHandle.dx),
      round4(a.inHandle.dy),
      round4(a.outHandle.dx),
      round4(a.outHandle.dy),
      a.handleMode === 'broken' ? 1 : 0,
    ]);
    return [easingIdx, L, R, P, 1, anchors];
  }

  if (Math.abs(P - 2) > 1e-6) {
    return [easingIdx, L, R, P];
  }
  return [easingIdx, L, R];
}

function decodeChannel(raw: unknown, fallback: CurveChannelConfig): CurveChannelConfig {
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  const easingIdx = Number(raw[0]);
  const easing = EASINGS[easingIdx] ?? EASINGS[0];
  const leftValue = Number(raw[1]);
  const rightValue = Number(raw[2]);
  const power =
    raw.length >= 4 && Number.isFinite(Number(raw[3]))
      ? Math.max(0.01, Number(raw[3]))
      : 2;
  const useBezierEdit = raw.length >= 6 && raw[4] === 1 && Array.isArray(raw[5]);

  let bezierAnchors: BezierAnchor[];
  if (useBezierEdit) {
    const parsed: BezierAnchor[] = [];
    const list = raw[5] as unknown[];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!Array.isArray(item) || item.length < 6) continue;
      parsed.push({
        id:
          i === 0
            ? 'anchor_start'
            : i === list.length - 1
            ? 'anchor_end'
            : nextAnchorId(),
        x: Number(item[0]) || 0,
        y: Number(item[1]) || 0,
        inHandle: { dx: Number(item[2]) || 0, dy: Number(item[3]) || 0 },
        outHandle: { dx: Number(item[4]) || 0, dy: Number(item[5]) || 0 },
        handleMode: item[6] === 1 ? 'broken' : 'aligned',
      });
    }
    bezierAnchors =
      parsed.length >= 2 ? parsed : createAnchorsFromEasing(easing, power);
  } else {
    bezierAnchors = createAnchorsFromEasing(easing, power);
  }

  return {
    easingId: easing.id,
    power,
    leftValue: Number.isFinite(leftValue) ? leftValue : fallback.leftValue,
    rightValue: Number.isFinite(rightValue) ? rightValue : fallback.rightValue,
    useBezierEdit,
    bezierAnchors,
  };
}

function encodeRgbAxis(ax: RgbAxisConfig): CompactRgbAxis {
  if (ax.mode === 'formula') {
    return [1, ax.formula, ax.hexMode ? 1 : 0, encodeChannel(ax.channel)];
  }
  return [0, encodeChannel(ax.channel)];
}

function decodeRgbAxis(raw: unknown, fallback: RgbAxisConfig): RgbAxisConfig {
  if (!Array.isArray(raw)) return fallback;
  if (raw[0] === 1 && raw.length >= 4) {
    return {
      mode: 'formula',
      formula: typeof raw[1] === 'string' ? raw[1] : fallback.formula,
      hexMode: raw[2] !== 0,
      channel: decodeChannel(raw[3], fallback.channel),
    };
  }
  if (raw[0] === 0 && raw.length >= 2) {
    return {
      mode: 'curve',
      formula: fallback.formula,
      hexMode: true,
      channel: decodeChannel(raw[1], fallback.channel),
    };
  }
  return fallback;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function usesRandInFormula(formula: string): boolean {
  return /\bRAND\s*\(/.test(formula);
}

function usesRandInTemplateConfig(cfg: GeneratorConfig): boolean {
  if (cfg.xVars.some((v) => v.mode === 'formula' && usesRandInFormula(v.formula))) {
    return true;
  }
  return cfg.rgbVars.some(
    (rv) =>
      (rv.rgbMode === 'gradient' &&
        rv.gradient.mode === 'formula' &&
        usesRandInFormula(rv.gradient.formula)) ||
      (rv.rgbMode === 'channels' &&
        ((rv.R.mode === 'formula' && usesRandInFormula(rv.R.formula)) ||
          (rv.G.mode === 'formula' && usesRandInFormula(rv.G.formula)) ||
          (rv.B.mode === 'formula' && usesRandInFormula(rv.B.formula))))
  );
}

function encodeTargetsMask(targets: QuickNoteTarget[]): number {
  let mask = 0;
  QUICK_NOTE_TARGETS.forEach((t, idx) => {
    if (targets.includes(t.id)) mask |= 1 << idx;
  });
  return mask;
}

function decodeTargetsMask(mask: number): QuickNoteTarget[] {
  const out: QuickNoteTarget[] = [];
  QUICK_NOTE_TARGETS.forEach((t, idx) => {
    if ((mask & (1 << idx)) !== 0) out.push(t.id);
  });
  return out;
}

function encodeRgbVar(rv: RgbVariableConfig): CompactRgbVar {
  const grad: CompactRgbGradient =
    rv.gradient.mode === 'formula'
      ? [
          rv.gradient.startHex,
          rv.gradient.endHex,
          rv.gradient.algorithm,
          encodeChannel(rv.gradient.channel),
          1,
          rv.gradient.formula,
        ]
      : [
          rv.gradient.startHex,
          rv.gradient.endHex,
          rv.gradient.algorithm,
          encodeChannel(rv.gradient.channel),
        ];
  const subIdx = RGB_SUB_LIST.indexOf(rv.activeSub);
  if (subIdx > 0) {
    return [
      encodeRgbAxis(rv.R),
      encodeRgbAxis(rv.G),
      encodeRgbAxis(rv.B),
      rv.rgbMode === 'gradient' ? 1 : 0,
      grad,
      subIdx as 1 | 2 | 3,
    ];
  }
  return [
    encodeRgbAxis(rv.R),
    encodeRgbAxis(rv.G),
    encodeRgbAxis(rv.B),
    rv.rgbMode === 'gradient' ? 1 : 0,
    grad,
  ];
}

function encodeQuickDelta(q: QuickPositionConfig): CompactQuickDelta | undefined {
  const def = createDefaultQuickPositionConfig();
  const d: CompactQuickDelta = {};
  if (q.positionMode === 'hold_tail') d.pm = 1;
  else if (q.positionMode === 'slide') d.pm = 2;
  if (Math.abs(q.bpm - def.bpm) > 1e-6) d.b = round4(q.bpm);
  if (Math.round(q.div) !== def.div) d.d = Math.round(q.div);
  if (q.useSvFunction !== def.useSvFunction) d.uf = q.useSvFunction ? 1 : 0;
  if (Math.round(q.maxFuncDiv) !== def.maxFuncDiv) d.mfd = Math.round(q.maxFuncDiv);
  if (q.flipAnglevOnNegSv) d.fa = 1;
  if (q.flipAnglevOnNegSv && Math.abs(q.flipAnglevBaseDeg - def.flipAnglevBaseDeg) > 1e-6) {
    d.fad = round4(q.flipAnglevBaseDeg);
  }
  const effDiv = q.useSvFunction ? q.maxFuncDiv : q.div;
  const defFlipFx = buildDefaultSlideFlipFxText(effDiv);
  if (q.flipAnglevOnNegSv && q.flipAnglevPosFxEnabled) d.fpe = 1;
  if (q.flipAnglevOnNegSv && (q.flipAnglevPosFxText ?? '').trim() !== defFlipFx) {
    d.fpt = q.flipAnglevPosFxText;
  }
  if (q.flipAnglevOnNegSv && q.flipAnglevNegFxEnabled) d.fne = 1;
  if (q.flipAnglevOnNegSv && (q.flipAnglevNegFxText ?? '').trim() !== defFlipFx) {
    d.fnt = q.flipAnglevNegFxText;
  }
  const normDur = q.durationExpr.trim().replace(/：/g, ':');
  if (normDur !== def.durationExpr) d.u = normDur;
  if (Math.abs(q.spawnRadius - def.spawnRadius) > 1e-6) d.sp = round4(q.spawnRadius);
  if (Math.abs(q.destroyRadius - def.destroyRadius) > 1e-6) d.ds = round4(q.destroyRadius);
  if (q.invertYAxis) d.iy = 1;
  const tgMask = encodeTargetsMask(q.targets);
  if (tgMask > 0) d.tg = tgMask;
  if (q.mode === 'formula') d.m = 1;
  const encCh = encodeChannel(q.channel);
  const defCh = encodeChannel(def.channel);
  if (!sameJson(encCh, defCh)) d.ch = encCh;
  if (q.formula !== def.formula) d.f = q.formula;
  if (q.alignFormulaEndToDestroy) d.ae = 1;
  if (q.precision !== def.precision) d.p = q.precision;
  if (q.wrapMode === 'chars') d.wm = 1;
  if (q.wrapItemsPerLine !== def.wrapItemsPerLine) d.w = q.wrapItemsPerLine;
  if (q.wrapMaxCharsPerLine !== def.wrapMaxCharsPerLine) d.wc = q.wrapMaxCharsPerLine;
  if (!q.wrapPreserveItems) d.wp = 0;
  if (q.mode === 'formula' && usesRandInFormula(q.formula) && q.randomSeed > 0) {
    d.s = Math.floor(q.randomSeed);
  }
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeQuickDelta(raw: unknown): QuickPositionConfig {
  const base = createDefaultQuickPositionConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactQuickDelta;
  const bpm = typeof d.b === 'number' && Number.isFinite(d.b) && d.b > 0 ? d.b : base.bpm;
  const div = typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1 ? Math.round(d.d) : base.div;
  const durationExpr = typeof d.u === 'string' ? d.u : base.durationExpr;
  const spawnRadius =
    typeof d.sp === 'number' && Number.isFinite(d.sp)
      ? Math.max(-4.8, Math.min(4.8, d.sp))
      : base.spawnRadius;
  const destroyRadius =
    typeof d.ds === 'number' && Number.isFinite(d.ds)
      ? Math.max(-4.8, Math.min(4.8, d.ds))
      : base.destroyRadius;
  const decodedCh = d.ch ? decodeChannel(d.ch, base.channel) : base.channel;
  const positionMode = d.pm === 2 ? 'slide' : d.pm === 1 ? 'hold_tail' : 'tap';
  const useSvFunction = d.uf === 0 ? false : d.uf === 1 ? true : base.useSvFunction;
  const maxFuncDiv =
    typeof d.mfd === 'number' && Number.isFinite(d.mfd) && d.mfd >= 8
      ? Math.max(8, Math.min(8192, Math.round(d.mfd)))
      : base.maxFuncDiv;
  const defaultFlipFx = buildDefaultSlideFlipFxText(useSvFunction ? maxFuncDiv : div);
  return {
    positionMode,
    bpm,
    div,
    useSvFunction,
    maxFuncDiv,
    flipAnglevOnNegSv: d.fa === 1,
    flipAnglevBaseDeg:
      typeof d.fad === 'number' && Number.isFinite(d.fad) ? d.fad : base.flipAnglevBaseDeg,
    flipAnglevPosFxEnabled: d.fpe === 1,
    flipAnglevPosFxText: typeof d.fpt === 'string' ? d.fpt : defaultFlipFx,
    flipAnglevNegFxEnabled: d.fne === 1,
    flipAnglevNegFxText: typeof d.fnt === 'string' ? d.fnt : defaultFlipFx,
    durationExpr,
    spawnRadius,
    destroyRadius,
    invertYAxis: d.iy === 1,
    targets: typeof d.tg === 'number' ? decodeTargetsMask(d.tg) : [],
    mode: d.m === 1 ? 'formula' : 'curve',
    channel: positionMode === 'slide' ? decodedCh : { ...decodedCh, rightValue: destroyRadius },
    formula: typeof d.f === 'string' ? d.f : base.formula,
    alignFormulaEndToDestroy: d.ae === 1,
    precision:
      typeof d.p === 'number' && Number.isFinite(d.p)
        ? Math.max(0, Math.min(6, Math.round(d.p)))
        : base.precision,
    wrapMode: d.wm === 1 ? 'chars' : 'items',
    wrapItemsPerLine:
      typeof d.w === 'number' && Number.isFinite(d.w)
        ? Math.max(0, Math.round(d.w))
        : base.wrapItemsPerLine,
    wrapMaxCharsPerLine:
      typeof d.wc === 'number' && Number.isFinite(d.wc)
        ? Math.max(0, Math.round(d.wc))
        : base.wrapMaxCharsPerLine,
    wrapPreserveItems: d.wp !== 0,
    randomSeed:
      typeof d.s === 'number' && Number.isFinite(d.s) && d.s > 0
        ? Math.floor(d.s)
        : base.randomSeed,
  };
}

function encodeAqDelta(aq: AqConvertConfig): CompactAqDelta | undefined {
  const def = createDefaultAqConvertConfig();
  const d: CompactAqDelta = {};
  if (aq.sourceChart !== def.sourceChart) d.src = aq.sourceChart;
  if (Math.abs(aq.fallbackBpm - def.fallbackBpm) > 1e-6) d.b = round4(aq.fallbackBpm);
  if (Math.round(aq.fallbackDiv) !== def.fallbackDiv) d.d = Math.round(aq.fallbackDiv);
  if (Math.round(aq.maxDiv) !== def.maxDiv) d.md = Math.round(aq.maxDiv);
  if (Math.abs(aq.noteSpacing - def.noteSpacing) > 1e-6) d.sp = round4(aq.noteSpacing);
  if (aq.spacingMode === 'proportional') d.sm = 1;
  if (aq.nearestDistMode === 'zero') d.nd = 1;
  else if (aq.nearestDistMode === 'custom') d.nd = 2;
  if (aq.nearestDistMode === 'custom' && Math.abs(aq.nearestDistRatio - def.nearestDistRatio) > 1e-6) {
    d.nr = round4(aq.nearestDistRatio);
  }
  if (!aq.applySvAtHoldTail) d.ht = 0;
  if (aq.holdAdvanceBeatsPerMeasure > 0) d.hb = round4(aq.holdAdvanceBeatsPerMeasure);
  if (aq.applySvAtSlideStart) d.ss = 1;
  if (aq.slideAdvanceBeatsPerMeasure > 0) d.sb = round4(aq.slideAdvanceBeatsPerMeasure);
  if (aq.slideAdvanceOnOtherNotes) d.son = 1;
  if (aq.slideAdvanceNoFunc) d.snf = 1;
  if (!aq.slideNoStayAtEnd) d.sne = 0;
  if (Math.round(aq.precision) !== def.precision) d.p = Math.round(aq.precision);
  if (Math.abs(aq.globalBaseSv - def.globalBaseSv) > 1e-6) d.gb = round4(aq.globalBaseSv);
  if (aq.useSvFuncTransition) {
    d.sft = 1;
    if (!aq.svFuncEnableRise) d.sfr0 = 0;
    if (!aq.svFuncEnableFall) d.sff0 = 0;
    if (aq.svFuncRiseEase !== def.svFuncRiseEase) d.sfr = aq.svFuncRiseEase;
    if (aq.svFuncFallEase !== def.svFuncFallEase) d.sff = aq.svFuncFallEase;
  }
  if (aq.sourceSvCombineMode === 'add') d.svcm = 1;
  const tgMask = encodeTargetsMask(aq.targets);
  if (tgMask > 0) d.tg = tgMask;
  if (Math.round(aq.noteGroupSize) !== def.noteGroupSize && aq.noteGroupSize > 1) {
    d.ngs = Math.max(1, Math.min(64, Math.round(aq.noteGroupSize)));
  }
  if (aq.noteGroupIncludeEmptySlots) d.nge = 1;
  if (aq.fixedIntervalEnabled) d.fie = 1;
  if (aq.fixedIntervalExpr !== def.fixedIntervalExpr) d.fix = aq.fixedIntervalExpr;
  if (aq.fixedIntervalApplyToSlide) d.fis = 1;
  if (aq.restoreSvAtEnd) d.rs = 1;
  if (aq.wrapPerNote) d.wpn = 1;
  if (aq.wrapMaxCharsPerLine > 0) d.wc = Math.round(aq.wrapMaxCharsPerLine);
  if (!aq.wrapPreserveItems) d.wp = 0;
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeAqDelta(raw: unknown): AqConvertConfig {
  const base = createDefaultAqConvertConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactAqDelta;
  return {
    sourceChart: typeof d.src === 'string' ? d.src : base.sourceChart,
    fallbackBpm:
      typeof d.b === 'number' && Number.isFinite(d.b) && d.b >= 1 ? d.b : base.fallbackBpm,
    fallbackDiv:
      typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1
        ? Math.round(d.d)
        : base.fallbackDiv,
    maxDiv:
      typeof d.md === 'number' && Number.isFinite(d.md) && d.md >= 8
        ? Math.max(8, Math.min(8192, Math.round(d.md)))
        : base.maxDiv,
    noteSpacing:
      typeof d.sp === 'number' && Number.isFinite(d.sp) && d.sp > 0
        ? Math.max(0.05, Math.min(8, d.sp))
        : base.noteSpacing,
    spacingMode: d.sm === 1 ? 'proportional' : 'uniform',
    nearestDistMode: d.nd === 1 ? 'zero' : d.nd === 2 ? 'custom' : 'unchanged',
    nearestDistRatio:
      typeof d.nr === 'number' && Number.isFinite(d.nr) ? d.nr : base.nearestDistRatio,
    applySvAtHoldTail: d.ht !== 0,
    holdAdvanceBeatsPerMeasure:
      typeof d.hb === 'number' && Number.isFinite(d.hb) && d.hb > 0 ? d.hb : 0,
    applySvAtSlideStart: d.ss === 1,
    slideAdvanceBeatsPerMeasure:
      typeof d.sb === 'number' && Number.isFinite(d.sb) && d.sb > 0 ? d.sb : 0,
    slideAdvanceOnOtherNotes: d.son === 1,
    slideAdvanceNoFunc: d.snf === 1,
    slideNoStayAtEnd: d.sne !== 0,
    precision:
      typeof d.p === 'number' && Number.isFinite(d.p)
        ? Math.max(0, Math.min(6, Math.round(d.p)))
        : base.precision,
    globalBaseSv:
      typeof d.gb === 'number' && Number.isFinite(d.gb)
        ? Math.max(-100, Math.min(100, d.gb))
        : base.globalBaseSv,
    useSvFuncTransition: d.sft === 1,
    svFuncEnableRise: d.sfr0 !== 0 || d.sff0 === 0,
    svFuncEnableFall: d.sff0 !== 0,
    svFuncRiseEase:
      typeof d.sfr === 'string' && d.sfr.trim() ? d.sfr.trim().toLowerCase() : base.svFuncRiseEase,
    svFuncFallEase:
      typeof d.sff === 'string' && d.sff.trim() ? d.sff.trim().toLowerCase() : base.svFuncFallEase,
    sourceSvCombineMode: d.svcm === 1 ? 'add' : 'multiply',
    targets: typeof d.tg === 'number' ? decodeTargetsMask(d.tg) : [],
    noteGroupSize:
      typeof d.ngs === 'number' && Number.isFinite(d.ngs) && d.ngs >= 1
        ? Math.max(1, Math.min(64, Math.round(d.ngs)))
        : base.noteGroupSize,
    noteGroupIncludeEmptySlots: d.nge === 1,
    fixedIntervalEnabled: d.fie === 1,
    fixedIntervalExpr:
      typeof d.fix === 'string' && d.fix.trim() ? d.fix.trim() : base.fixedIntervalExpr,
    fixedIntervalApplyToSlide: d.fis === 1,
    restoreSvAtEnd: d.rs === 1,
    wrapPerNote: d.wpn === 1,
    wrapMaxCharsPerLine:
      typeof d.wc === 'number' && Number.isFinite(d.wc)
        ? Math.max(0, Math.round(d.wc))
        : base.wrapMaxCharsPerLine,
    wrapPreserveItems: d.wp !== 0,
  };
}

function encodeOrganizeDelta(org: ChartOrganizeConfig): CompactOrganizeDelta | undefined {
  const def = createDefaultChartOrganizeConfig();
  const d: CompactOrganizeDelta = {};
  if (org.sourceChart !== def.sourceChart) d.src = org.sourceChart;
  if (org.action !== def.action) d.act = org.action;
  if (org.clearEffectScope !== def.clearEffectScope) d.sc = org.clearEffectScope;
  if (!sameJson(org.selectedCommands, def.selectedCommands)) d.cmds = [...org.selectedCommands];
  if (!sameJson(org.selectedNoteTargets, def.selectedNoteTargets)) {
    d.tg = [...org.selectedNoteTargets];
  }
  if (org.keepEffectsScope === 'selected') d.ks = 'selected';
  if (org.removeNoteCategories.length > 0) d.rc = [...org.removeNoteCategories];
  if (org.removeNoteAttrs.length > 0) d.ra = [...org.removeNoteAttrs];
  if (!org.moveDivToLineStart) d.md = 0;
  if (org.stripComments) d.stc = 1;
  if (org.clearInheritance) d.ci = 1;
  if (org.clearInheritanceTypes.length > 0) d.cit = [...org.clearInheritanceTypes];
  if (org.simplifySv) d.svs = 1;
  if (Math.abs(org.svSimplifyTolerancePct - def.svSimplifyTolerancePct) > 1e-6) {
    d.svt = round4(org.svSimplifyTolerancePct);
  }
  if (org.maxApproxDiv > 0) d.ad = Math.round(org.maxApproxDiv);
  if (org.bpmTransformMode !== 'none') d.bm = org.bpmTransformMode;
  if (org.bpmTransformMode === 'custom' && Math.abs(org.bpmTargetValue - def.bpmTargetValue) > 1e-6) {
    d.bt = round4(org.bpmTargetValue);
  }
  if (Math.round(org.bpmMaxDiv) !== def.bpmMaxDiv) d.bmd = Math.round(org.bpmMaxDiv);
  if (!org.bpmAdjustDurations) d.bd = 0;
  if (!org.bpmAdjustSlideWait) d.bw = 0;
  if (org.wrapMode === 'chars') d.wm = 1;
  if (org.wrapEvery > 0) d.w = Math.round(org.wrapEvery);
  if (org.wrapChars > 0) d.wc = Math.round(org.wrapChars);
  if (!org.wrapPreserveItems) d.wp = 0;
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeOrganizeDelta(raw: unknown): ChartOrganizeConfig {
  const base = createDefaultChartOrganizeConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactOrganizeDelta;
  const validActions: ChartOrganizeAction[] = [
    'clear_all',
    'clear_effects',
    'keep_effects_only',
    'format_chart',
  ];
  return {
    sourceChart: typeof d.src === 'string' ? d.src : base.sourceChart,
    action: d.act && validActions.includes(d.act) ? d.act : base.action,
    clearEffectScope: d.sc === 'selected' ? 'selected' : 'all',
    selectedCommands: Array.isArray(d.cmds)
      ? d.cmds.filter((x): x is string => typeof x === 'string')
      : base.selectedCommands,
    selectedNoteTargets: Array.isArray(d.tg)
      ? d.tg.filter((x): x is string => typeof x === 'string')
      : base.selectedNoteTargets,
    keepEffectsScope: d.ks === 'selected' ? 'selected' : 'all',
    removeNoteCategories: Array.isArray(d.rc)
      ? (d.rc.filter((x): x is string => typeof x === 'string') as ChartOrganizeConfig['removeNoteCategories'])
      : [],
    removeNoteAttrs: Array.isArray(d.ra)
      ? (d.ra.filter((x): x is string => typeof x === 'string') as ChartOrganizeConfig['removeNoteAttrs'])
      : [],
    moveDivToLineStart: d.md !== 0,
    stripComments: d.stc === 1,
    clearInheritance: d.ci === 1,
    clearInheritanceTypes: Array.isArray(d.cit)
      ? (d.cit.filter(
          (x): x is ChartOrganizeConfig['clearInheritanceTypes'][number] =>
            x === 'texture' || x === 'slide_track' || x === 'touch_offset'
        ))
      : [],
    simplifySv: d.svs === 1,
    svSimplifyTolerancePct:
      typeof d.svt === 'number' && Number.isFinite(d.svt)
        ? Math.max(0, Math.min(100, d.svt))
        : base.svSimplifyTolerancePct,
    maxApproxDiv:
      typeof d.ad === 'number' && Number.isFinite(d.ad) ? Math.max(0, Math.round(d.ad)) : 0,
    bpmTransformMode:
      d.bm === 'double' || d.bm === 'half' || d.bm === 'custom' ? d.bm : 'none',
    bpmTargetValue:
      typeof d.bt === 'number' && Number.isFinite(d.bt) && d.bt >= 1
        ? d.bt
        : base.bpmTargetValue,
    bpmMaxDiv:
      typeof d.bmd === 'number' && Number.isFinite(d.bmd) && d.bmd >= 4
        ? Math.max(4, Math.min(4096, Math.round(d.bmd)))
        : base.bpmMaxDiv,
    bpmAdjustDurations: d.bd !== 0,
    bpmAdjustSlideWait: d.bw !== 0,
    wrapMode: d.wm === 1 ? 'chars' : 'items',
    wrapEvery:
      typeof d.w === 'number' && Number.isFinite(d.w) ? Math.max(0, Math.round(d.w)) : 0,
    wrapChars:
      typeof d.wc === 'number' && Number.isFinite(d.wc) ? Math.max(0, Math.round(d.wc)) : 0,
    wrapPreserveItems: d.wp !== 0,
  };
}

function encodeSpectrumLanesMask(lanes: SpectrumLaneId[]): number {
  let mask = 0;
  SPECTRUM_RING_LANES.forEach((lane, idx) => {
    if (lanes.includes(lane)) mask |= 1 << idx;
  });
  return mask;
}

function decodeSpectrumLanesMask(mask: number): SpectrumLaneId[] {
  const out: SpectrumLaneId[] = [];
  SPECTRUM_RING_LANES.forEach((lane, idx) => {
    if ((mask & (1 << idx)) !== 0) out.push(lane);
  });
  return out;
}

function encodeSpectrumDelta(sp: HoldSpectrumConfig): CompactSpectrumDelta | undefined {
  const def = createDefaultHoldSpectrumConfig();
  const d: CompactSpectrumDelta = {};
  if (sp.noteMode === 'tap') d.nm = 1;
  if (Math.abs(sp.bpm - def.bpm) > 1e-6) d.b = round4(sp.bpm);
  if (Math.round(sp.div) !== def.div) d.d = Math.round(sp.div);
  if (Math.round(sp.precision) !== def.precision) d.p = Math.round(sp.precision);
  const mask = encodeSpectrumLanesMask(sp.enabledLanes);
  if (mask !== encodeSpectrumLanesMask(def.enabledLanes)) d.lm = mask;
  if (Math.round(sp.startFreqHz) !== def.startFreqHz) d.fs = Math.round(sp.startFreqHz);
  if (Math.round(sp.endFreqHz) !== def.endFreqHz) d.fe = Math.round(sp.endFreqHz);
  if (sp.logFreqMapping) d.lg = 1;
  if (sp.normalizePerLane) d.nl = 1;
  if (sp.startLane !== def.startLane) d.sl = sp.startLane;
  if (sp.reverseDirection) d.rv = 1;
  if (Math.abs(sp.segmentStartSec - def.segmentStartSec) > 1e-4) d.ss = round4(sp.segmentStartSec);
  if (Math.abs(sp.segmentEndSec - def.segmentEndSec) > 1e-4) d.se = round4(sp.segmentEndSec);
  if (Math.abs(sp.audioOffsetSec - def.audioOffsetSec) > 1e-4) d.of = round4(sp.audioOffsetSec);
  if (Math.abs(sp.maxHeight - def.maxHeight) > 1e-4) d.mh = round4(sp.maxHeight);
  if (sp.fadeInExpr.trim() !== def.fadeInExpr) d.fi = sp.fadeInExpr;
  if (sp.fadeOutExpr.trim() !== def.fadeOutExpr) d.fo = sp.fadeOutExpr;
  if (Math.abs(sp.durationAvgMs - def.durationAvgMs) > 1e-4) d.da = round4(sp.durationAvgMs);
  if (sp.initialEffects !== def.initialEffects) d.fx = sp.initialEffects;
  if (sp.wrapMode === 'chars') d.wm = 1;
  if (sp.wrapItemsPerLine > 0) d.w = Math.round(sp.wrapItemsPerLine);
  if (sp.wrapMaxCharsPerLine > 0) d.wc = Math.round(sp.wrapMaxCharsPerLine);
  if (!sp.wrapPreserveItems) d.wp = 0;
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeSpectrumDelta(raw: unknown): HoldSpectrumConfig {
  const base = createDefaultHoldSpectrumConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactSpectrumDelta;
  const validStart =
    typeof d.sl === 'string' && (SPECTRUM_RING_LANES as readonly string[]).includes(d.sl)
      ? (d.sl as SpectrumLaneId)
      : base.startLane;
  let initialEffects = typeof d.fx === 'string' ? d.fx : base.initialEffects;
  // Backward compatibility with earlier codes that stored fk=0 separately
  if (d.fk === 0 && typeof d.fx !== 'string') {
    initialEffects = '';
  }
  return {
    noteMode: d.nm === 1 ? 'tap' : 'hold',
    bpm: typeof d.b === 'number' && Number.isFinite(d.b) && d.b >= 1 ? d.b : base.bpm,
    div:
      typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1
        ? Math.max(1, Math.min(1024, Math.round(d.d)))
        : base.div,
    precision:
      typeof d.p === 'number' && Number.isFinite(d.p)
        ? Math.max(0, Math.min(6, Math.round(d.p)))
        : base.precision,
    enabledLanes: typeof d.lm === 'number' ? decodeSpectrumLanesMask(d.lm) : base.enabledLanes,
    startFreqHz:
      typeof d.fs === 'number' && Number.isFinite(d.fs)
        ? Math.max(10, Math.min(20000, Math.round(d.fs)))
        : base.startFreqHz,
    endFreqHz:
      typeof d.fe === 'number' && Number.isFinite(d.fe)
        ? Math.max(20, Math.min(22050, Math.round(d.fe)))
        : base.endFreqHz,
    logFreqMapping: d.lg === 1,
    normalizePerLane: d.nl === 1,
    startLane: validStart,
    reverseDirection: d.rv === 1,
    segmentStartSec:
      typeof d.ss === 'number' && Number.isFinite(d.ss) && d.ss >= 0 ? d.ss : base.segmentStartSec,
    segmentEndSec:
      typeof d.se === 'number' && Number.isFinite(d.se) && d.se >= 0 ? d.se : base.segmentEndSec,
    audioOffsetSec:
      typeof d.of === 'number' && Number.isFinite(d.of) ? d.of : base.audioOffsetSec,
    maxHeight: typeof d.mh === 'number' && Number.isFinite(d.mh) ? d.mh : base.maxHeight,
    fadeInExpr: typeof d.fi === 'string' ? d.fi : base.fadeInExpr,
    fadeOutExpr: typeof d.fo === 'string' ? d.fo : base.fadeOutExpr,
    durationAvgMs:
      typeof d.da === 'number' && Number.isFinite(d.da) && d.da >= 0 ? d.da : base.durationAvgMs,
    initialEffects,
    wrapMode: d.wm === 1 ? 'chars' : 'items',
    wrapItemsPerLine:
      typeof d.w === 'number' && Number.isFinite(d.w) ? Math.max(0, Math.round(d.w)) : 0,
    wrapMaxCharsPerLine:
      typeof d.wc === 'number' && Number.isFinite(d.wc) ? Math.max(0, Math.round(d.wc)) : 0,
    wrapPreserveItems: d.wp !== 0,
  };
}

function encodeBeatSwapDelta(bs?: BeatSwapConfig): CompactBeatSwapDelta | undefined {
  if (!bs) return undefined;
  const def = createDefaultBeatSwapConfig();
  const d: CompactBeatSwapDelta = {};
  if (bs.sourceChart !== def.sourceChart) d.src = bs.sourceChart;
  if (Math.abs(bs.fallbackBpm - def.fallbackBpm) > 1e-6) d.b = round4(bs.fallbackBpm);
  if (Math.round(bs.fallbackDiv) !== def.fallbackDiv) d.d = Math.round(bs.fallbackDiv);
  if (bs.pattern !== def.pattern) d.pat = bs.pattern;
  if (Math.round(bs.startBeatOffset) !== def.startBeatOffset) d.off = Math.round(bs.startBeatOffset);
  if (!bs.moveEffectsWithBeat) d.me = 0;
  if (bs.truncateHoldAtBeat) d.th = 1;
  if (bs.truncateHoldIndentExpr !== def.truncateHoldIndentExpr) {
    d.thi = bs.truncateHoldIndentExpr;
  }
  if (bs.svStyle !== def.svStyle) d.sv = bs.svStyle;
  if (!bs.earlyStreamSwitch) d.es = 0;
  if (Math.abs(bs.svIntensity - def.svIntensity) > 1e-6) d.si = round4(bs.svIntensity);
  if (bs.svScope !== def.svScope) d.sc = bs.svScope;
  if (bs.visualFx !== def.visualFx) d.fx = bs.visualFx;
  if (!bs.restoreSvAtEnd) d.rs = 0;
  if (Math.round(bs.precision) !== def.precision) d.p = Math.round(bs.precision);
  if (!bs.wrapPerMeasure) d.wm = 0;
  if (bs.wrapMaxCharsPerLine > 0) d.wc = Math.round(bs.wrapMaxCharsPerLine);
  if (!bs.wrapPreserveItems) d.wp = 0;
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeBeatSwapDelta(raw: unknown): BeatSwapConfig {
  const base = createDefaultBeatSwapConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactBeatSwapDelta;
  return {
    sourceChart: typeof d.src === 'string' ? d.src : base.sourceChart,
    fallbackBpm:
      typeof d.b === 'number' && Number.isFinite(d.b) && d.b >= 1 ? d.b : base.fallbackBpm,
    fallbackDiv:
      typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1
        ? Math.round(d.d)
        : base.fallbackDiv,
    pattern:
      d.pat === 'swap_1_3' ||
      d.pat === 'reverse_4' ||
      d.pat === 'swap_2_4' ||
      d.pat === 'none'
        ? d.pat
        : base.pattern,
    startBeatOffset:
      typeof d.off === 'number' && Number.isFinite(d.off)
        ? Math.max(0, Math.min(3, Math.round(d.off)))
        : base.startBeatOffset,
    moveEffectsWithBeat: d.me !== 0,
    truncateHoldAtBeat: d.th === 1,
    truncateHoldIndentExpr:
      typeof d.thi === 'string' ? d.thi : base.truncateHoldIndentExpr,
    svStyle:
      d.sv === 'none' ||
      d.sv === 'snap_freeze' ||
      d.sv === 'tape_rewind' ||
      d.sv === 'quantum_blink' ||
      d.sv === 'offbeat_surge' ||
      d.sv === 'bait_ambush' ||
      d.sv === 'glitch_stutter' ||
      d.sv === 'alphav_switch'
        ? d.sv
        : base.svStyle,
    earlyStreamSwitch: d.es !== 0,
    svIntensity:
      typeof d.si === 'number' && Number.isFinite(d.si)
        ? Math.max(0.5, Math.min(3, d.si))
        : base.svIntensity,
    svScope:
      d.sc === 'every_measure' || d.sc === 'first_measure' || d.sc === 'odd_measures'
        ? d.sc
        : base.svScope,
    visualFx:
      d.fx === 'none' || d.fx === 'flash' || d.fx === 'glitch' || d.fx === 'neon'
        ? d.fx
        : d.fx === 'chromatic'
        ? 'neon'
        : base.visualFx,
    restoreSvAtEnd: d.rs !== 0,
    precision:
      typeof d.p === 'number' && Number.isFinite(d.p)
        ? Math.max(0, Math.min(4, Math.round(d.p)))
        : base.precision,
    wrapPerMeasure: d.wm !== 0,
    wrapMaxCharsPerLine:
      typeof d.wc === 'number' && Number.isFinite(d.wc)
        ? Math.max(0, Math.round(d.wc))
        : base.wrapMaxCharsPerLine,
    wrapPreserveItems: d.wp !== 0,
  };
}

function encodeFakeFixDelta(ff?: FakeFixConfig): CompactFakeFixDelta | undefined {
  if (!ff) return undefined;
  const def = createDefaultFakeFixConfig();
  const d: CompactFakeFixDelta = {};
  if (ff.sourceChart !== def.sourceChart) d.src = ff.sourceChart;
  if (Math.abs(ff.viewRingSpeed - def.viewRingSpeed) > 1e-4) d.vs = round4(ff.viewRingSpeed);
  if (Math.abs(ff.fallbackBpm - def.fallbackBpm) > 1e-6) d.b = round4(ff.fallbackBpm);
  if (Math.round(ff.fallbackDiv) !== def.fallbackDiv) d.d = Math.round(ff.fallbackDiv);
  if (ff.wrapMode === 'chars') d.wm = 1;
  if (ff.wrapEvery > 0) d.w = Math.round(ff.wrapEvery);
  if (ff.wrapChars > 0) d.wc = Math.round(ff.wrapChars);
  if (!ff.wrapPreserveItems) d.wp = 0;
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeFakeFixDelta(raw: unknown): FakeFixConfig {
  const base = createDefaultFakeFixConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactFakeFixDelta;
  return {
    sourceChart: typeof d.src === 'string' ? d.src : base.sourceChart,
    viewRingSpeed:
      typeof d.vs === 'number' && Number.isFinite(d.vs) && d.vs >= 0.5 && d.vs <= 20
        ? d.vs
        : base.viewRingSpeed,
    fallbackBpm:
      typeof d.b === 'number' && Number.isFinite(d.b) && d.b >= 1 ? d.b : base.fallbackBpm,
    fallbackDiv:
      typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1
        ? Math.round(d.d)
        : base.fallbackDiv,
    wrapMode: d.wm === 1 ? 'chars' : 'items',
    wrapEvery:
      typeof d.w === 'number' && Number.isFinite(d.w) ? Math.max(0, Math.round(d.w)) : 0,
    wrapChars:
      typeof d.wc === 'number' && Number.isFinite(d.wc) ? Math.max(0, Math.round(d.wc)) : 0,
    wrapPreserveItems: d.wp !== 0,
  };
}

function encodeArgTargetsMask(targets: ArgNoteTarget[]): number {
  let mask = 0;
  ARG_NOTE_TARGETS.forEach((tg, idx) => {
    if (targets.includes(tg.id)) mask |= 1 << idx;
  });
  return mask;
}

function decodeArgTargetsMask(mask: number): ArgNoteTarget[] {
  const out: ArgNoteTarget[] = [];
  ARG_NOTE_TARGETS.forEach((tg, idx) => {
    if ((mask & (1 << idx)) !== 0) out.push(tg.id);
  });
  return out;
}

function encodeArgDelta(arg?: ArgConvertConfig): CompactArgDelta | undefined {
  if (!arg) return undefined;
  const def = createDefaultArgConvertConfig();
  const d: CompactArgDelta = {};
  if (arg.sourceChart !== def.sourceChart) d.src = arg.sourceChart;
  if (Math.abs(arg.fallbackBpm - def.fallbackBpm) > 1e-6) d.b = round4(arg.fallbackBpm);
  if (Math.round(arg.fallbackDiv) !== def.fallbackDiv) d.d = Math.round(arg.fallbackDiv);
  if (arg.leadDurationExpr !== def.leadDurationExpr) d.ld = arg.leadDurationExpr;
  if (Math.round(arg.groupSlotCount) !== def.groupSlotCount) {
    d.gs = Math.round(arg.groupSlotCount);
  }
  const tgMask = encodeArgTargetsMask(arg.targets);
  if (tgMask !== 0) d.tg = tgMask;
  const pa = arg.preAdvance;
  const defPa = def.preAdvance;
  const paDelta: CompactArgPreDelta = {};
  if (pa.durationExpr !== defPa.durationExpr) paDelta.du = pa.durationExpr;
  if (pa.controlMode === 'note_position') paDelta.cm = 1;
  if (pa.svSynthesisMode === 'sampled') paDelta.sm = 1;
  if (Math.round(pa.sampleDiv) !== defPa.sampleDiv) paDelta.sd = Math.round(pa.sampleDiv);
  if (Math.round(pa.maxFuncDiv) !== defPa.maxFuncDiv) paDelta.mfd = Math.round(pa.maxFuncDiv);
  if (Math.round(pa.refNoteIndex) !== defPa.refNoteIndex) paDelta.rn = Math.round(pa.refNoteIndex);
  if (Math.abs(pa.spawnRadius - defPa.spawnRadius) > 1e-4) paDelta.sp = round4(pa.spawnRadius);
  if (Math.abs(pa.destroyRadius - defPa.destroyRadius) > 1e-4) paDelta.ds = round4(pa.destroyRadius);
  if (pa.invertYAxis) paDelta.iy = 1;
  if (pa.mode === 'formula') paDelta.m = 1;
  const paChEnc = encodeChannel(pa.channel);
  const defPaChEnc = encodeChannel(defPa.channel);
  if (!sameJson(paChEnc, defPaChEnc)) paDelta.ch = paChEnc;
  if (pa.formula !== defPa.formula) paDelta.f = pa.formula;
  if (!pa.alignFormulaEndToDestroy) paDelta.ae = 0;
  if (Object.keys(paDelta).length > 0) d.pa = paDelta;
  if (!arg.syncPostPreSvWithPreEnd) d.sy = 0;
  if (arg.sourceSvCombineMode === 'add') d.svcm = 1;
  if (Math.abs(arg.postPreSvValue - def.postPreSvValue) > 1e-6) d.pp = round4(arg.postPreSvValue);
  if (arg.preOpEnabled) d.poe = 1;
  if (arg.preOpMode === 'before_stream') d.pom = 1;
  if (arg.preOpStartText !== def.preOpStartText) d.pos = arg.preOpStartText;
  if (arg.preOpBeforeText !== def.preOpBeforeText) d.pob = arg.preOpBeforeText;
  if (arg.controlMode === 'note_position') d.cm = 1;
  if (arg.svSynthesisMode === 'sampled') d.sm = 1;
  if (Math.round(arg.sampleDiv) !== def.sampleDiv) d.sd = Math.round(arg.sampleDiv);
  if (Math.round(arg.maxFuncDiv) !== def.maxFuncDiv) d.mfd = Math.round(arg.maxFuncDiv);
  if (Math.abs(arg.spawnRadius - def.spawnRadius) > 1e-4) d.sp = round4(arg.spawnRadius);
  if (Math.abs(arg.destroyRadius - def.destroyRadius) > 1e-4) d.ds = round4(arg.destroyRadius);
  if (arg.invertYAxis) d.iy = 1;
  if (arg.mode === 'formula') d.m = 1;
  const chEnc = encodeChannel(arg.channel);
  const defChEnc = encodeChannel(def.channel);
  if (!sameJson(chEnc, defChEnc)) d.ch = chEnc;
  if (arg.formula !== def.formula) d.f = arg.formula;
  if (!arg.alignFormulaEndToDestroy) d.ae = 0;
  if (arg.postHitEnabled) d.phe = 1;
  if (arg.postHitMode === 'formula') d.phm = 1;
  const postChEnc = encodeChannel(arg.postHitChannel);
  if (!sameJson(postChEnc, encodeChannel(def.postHitChannel))) d.phch = postChEnc;
  if (arg.postHitFormula !== def.postHitFormula) d.phf = arg.postHitFormula;
  if (Math.round(arg.precision) !== def.precision) d.p = Math.round(arg.precision);
  if (arg.wrapMode === 'chars') d.wm = 1;
  if (arg.wrapItemsPerLine > 0) d.w = Math.round(arg.wrapItemsPerLine);
  if (arg.wrapMaxCharsPerLine > 0) d.wc = Math.round(arg.wrapMaxCharsPerLine);
  if (!arg.wrapPreserveItems) d.wp = 0;
  if (arg.mode === 'formula' && /\bRAND\s*\(/.test(arg.formula) && arg.randomSeed > 0) {
    d.s = Math.floor(arg.randomSeed);
  }
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeArgDelta(raw: unknown): ArgConvertConfig {
  const base = createDefaultArgConvertConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactArgDelta;
  return {
    sourceChart: typeof d.src === 'string' ? d.src : base.sourceChart,
    fallbackBpm:
      typeof d.b === 'number' && Number.isFinite(d.b) && d.b >= 1 ? d.b : base.fallbackBpm,
    fallbackDiv:
      typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1
        ? Math.round(d.d)
        : base.fallbackDiv,
    leadDurationExpr: typeof d.ld === 'string' && d.ld.trim() ? d.ld : base.leadDurationExpr,
    groupSlotCount:
      typeof d.gs === 'number' && Number.isFinite(d.gs) && d.gs >= 1
        ? Math.max(1, Math.min(256, Math.round(d.gs)))
        : base.groupSlotCount,
    targets: typeof d.tg === 'number' ? decodeArgTargetsMask(d.tg) : base.targets,
    sourceSvCombineMode: d.svcm === 1 ? 'add' : 'multiply',
    preAdvance: d.pa
      ? {
          durationExpr:
            typeof d.pa.du === 'string'
              ? d.pa.du
              : d.am === 1
              ? '0'
              : base.preAdvance.durationExpr,
          controlMode: d.pa.cm === 1 ? 'note_position' : 'sv_direct',
          svSynthesisMode: d.pa.sm === 1 ? 'sampled' : 'sv_func',
          sampleDiv:
            typeof d.pa.sd === 'number' && Number.isFinite(d.pa.sd) && d.pa.sd >= 1
              ? Math.max(1, Math.min(4096, Math.round(d.pa.sd)))
              : base.preAdvance.sampleDiv,
          maxFuncDiv:
            typeof d.pa.mfd === 'number' && Number.isFinite(d.pa.mfd) && d.pa.mfd >= 4
              ? Math.max(4, Math.min(4096, Math.round(d.pa.mfd)))
              : base.preAdvance.maxFuncDiv,
          refNoteIndex:
            typeof d.pa.rn === 'number' && Number.isFinite(d.pa.rn) && d.pa.rn >= 0
              ? Math.max(0, Math.round(d.pa.rn))
              : base.preAdvance.refNoteIndex,
          spawnRadius:
            typeof d.pa.sp === 'number' && Number.isFinite(d.pa.sp)
              ? Math.max(-4.8, Math.min(4.8, d.pa.sp))
              : base.preAdvance.spawnRadius,
          destroyRadius:
            typeof d.pa.ds === 'number' && Number.isFinite(d.pa.ds)
              ? Math.max(-4.8, Math.min(4.8, d.pa.ds))
              : base.preAdvance.destroyRadius,
          invertYAxis: d.pa.iy === 1,
          mode: d.pa.m === 1 ? 'formula' : 'curve',
          channel: d.pa.ch ? decodeChannel(d.pa.ch, base.preAdvance.channel) : base.preAdvance.channel,
          formula: typeof d.pa.f === 'string' ? d.pa.f : base.preAdvance.formula,
          alignFormulaEndToDestroy: d.pa.ae !== 0,
        }
      : d.am === 1
      ? { ...base.preAdvance, durationExpr: '0' }
      : base.preAdvance,
    syncPostPreSvWithPreEnd: d.sy !== 0,
    postPreSvValue:
      typeof d.pp === 'number' && Number.isFinite(d.pp) ? d.pp : base.postPreSvValue,
    preOpEnabled: d.poe === 1,
    preOpMode: d.pom === 1 ? 'before_stream' : 'stream_start',
    preOpStartText: typeof d.pos === 'string' ? d.pos : base.preOpStartText,
    preOpBeforeText: typeof d.pob === 'string' ? d.pob : base.preOpBeforeText,
    controlMode: d.cm === 1 ? 'note_position' : 'sv_direct',
    svSynthesisMode: d.sm === 1 ? 'sampled' : 'sv_func',
    sampleDiv:
      typeof d.sd === 'number' && Number.isFinite(d.sd) && d.sd >= 1
        ? Math.max(1, Math.min(4096, Math.round(d.sd)))
        : base.sampleDiv,
    maxFuncDiv:
      typeof d.mfd === 'number' && Number.isFinite(d.mfd) && d.mfd >= 4
        ? Math.max(4, Math.min(4096, Math.round(d.mfd)))
        : base.maxFuncDiv,
    spawnRadius:
      typeof d.sp === 'number' && Number.isFinite(d.sp)
        ? Math.max(-4.8, Math.min(4.8, d.sp))
        : base.spawnRadius,
    destroyRadius:
      typeof d.ds === 'number' && Number.isFinite(d.ds)
        ? Math.max(-4.8, Math.min(4.8, d.ds))
        : base.destroyRadius,
    invertYAxis: d.iy === 1,
    mode: d.m === 1 ? 'formula' : 'curve',
    channel: d.ch ? decodeChannel(d.ch, base.channel) : base.channel,
    formula: typeof d.f === 'string' ? d.f : base.formula,
    alignFormulaEndToDestroy: d.ae !== 0,
    postHitEnabled: d.phe === 1,
    postHitMode: d.phm === 1 ? 'formula' : 'curve',
    postHitChannel: d.phch ? decodeChannel(d.phch, base.postHitChannel) : base.postHitChannel,
    postHitFormula: typeof d.phf === 'string' ? d.phf : base.postHitFormula,
    precision:
      typeof d.p === 'number' && Number.isFinite(d.p)
        ? Math.max(0, Math.min(6, Math.round(d.p)))
        : base.precision,
    wrapMode: d.wm === 1 ? 'chars' : 'items',
    wrapItemsPerLine:
      typeof d.w === 'number' && Number.isFinite(d.w) ? Math.max(0, Math.round(d.w)) : 0,
    wrapMaxCharsPerLine:
      typeof d.wc === 'number' && Number.isFinite(d.wc) ? Math.max(0, Math.round(d.wc)) : 0,
    wrapPreserveItems: d.wp !== 0,
    randomSeed:
      typeof d.s === 'number' && Number.isFinite(d.s) && d.s > 0
        ? Math.floor(d.s)
        : base.randomSeed,
  };
}

function encodeSpacingStageDelta(
  st: SpacingStageConfig,
  def: SpacingStageConfig
): CompactSpacingStageDelta | undefined {
  const d: CompactSpacingStageDelta = {};
  if (st.spacingMode === 'formula') d.spm = 1;
  const spCh = encodeChannel(st.spacingChannel);
  if (!sameJson(spCh, encodeChannel(def.spacingChannel))) d.spch = spCh;
  if (st.spacingFormula !== def.spacingFormula) d.spf = st.spacingFormula;
  if (st.overallControlMode !== def.overallControlMode) {
    d.ocm = st.overallControlMode === 'note_position' ? 1 : 0;
  }
  if (Math.round(st.refNoteIndex) !== def.refNoteIndex) d.rn = Math.round(st.refNoteIndex);
  if (Math.abs(st.spawnRadius - def.spawnRadius) > 1e-4) d.sp = round4(st.spawnRadius);
  if (Math.abs(st.destroyRadius - def.destroyRadius) > 1e-4) d.ds = round4(st.destroyRadius);
  if (st.invertYAxis) d.iy = 1;
  if (st.overallMode === 'formula') d.om = 1;
  const ovCh = encodeChannel(st.overallChannel);
  if (!sameJson(ovCh, encodeChannel(def.overallChannel))) d.och = ovCh;
  if (st.overallFormula !== def.overallFormula) d.of = st.overallFormula;
  if (st.alignOverallFormulaToDestroy !== def.alignOverallFormulaToDestroy) {
    d.oae = st.alignOverallFormulaToDestroy ? 1 : 0;
  }
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeSpacingStageDelta(
  raw: unknown,
  base: SpacingStageConfig
): SpacingStageConfig {
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactSpacingStageDelta;
  return {
    spacingMode: d.spm === 1 ? 'formula' : 'curve',
    spacingChannel: d.spch ? decodeChannel(d.spch, base.spacingChannel) : base.spacingChannel,
    spacingFormula: typeof d.spf === 'string' ? d.spf : base.spacingFormula,
    overallControlMode:
      d.ocm === 1 ? 'note_position' : d.ocm === 0 ? 'sv_direct' : base.overallControlMode,
    refNoteIndex:
      typeof d.rn === 'number' && Number.isFinite(d.rn) && d.rn >= 0
        ? Math.max(0, Math.round(d.rn))
        : base.refNoteIndex,
    spawnRadius:
      typeof d.sp === 'number' && Number.isFinite(d.sp)
        ? Math.max(-4.8, Math.min(4.8, d.sp))
        : base.spawnRadius,
    destroyRadius:
      typeof d.ds === 'number' && Number.isFinite(d.ds)
        ? Math.max(-4.8, Math.min(4.8, d.ds))
        : base.destroyRadius,
    invertYAxis: d.iy === 1,
    overallMode: d.om === 1 ? 'formula' : 'curve',
    overallChannel: d.och ? decodeChannel(d.och, base.overallChannel) : base.overallChannel,
    overallFormula: typeof d.of === 'string' ? d.of : base.overallFormula,
    alignOverallFormulaToDestroy:
      d.oae === 1 ? true : d.oae === 0 ? false : base.alignOverallFormulaToDestroy,
  };
}

function encodeSpacingDelta(spc?: SpacingConvertConfig): CompactSpacingDelta | undefined {
  if (!spc) return undefined;
  const def = createDefaultSpacingConvertConfig();
  const d: CompactSpacingDelta = {};
  if (spc.sourceChart !== def.sourceChart) d.src = spc.sourceChart;
  if (Math.abs(spc.fallbackBpm - def.fallbackBpm) > 1e-6) d.b = round4(spc.fallbackBpm);
  if (Math.round(spc.fallbackDiv) !== def.fallbackDiv) d.d = Math.round(spc.fallbackDiv);
  if (spc.leadDurationExpr !== def.leadDurationExpr) d.ld = spc.leadDurationExpr;
  if (Math.round(spc.groupSlotCount) !== def.groupSlotCount) {
    d.gs = Math.round(spc.groupSlotCount);
  }
  const tgMask = encodeArgTargetsMask(spc.targets);
  if (tgMask !== 0) d.tg = tgMask;
  if (spc.sourceSvCombineMode === 'add') d.svcm = 1;
  if (spc.preOpEnabled) d.poe = 1;
  if (spc.preOpMode === 'before_stream') d.pom = 1;
  if (spc.preOpStartText !== def.preOpStartText) d.pos = spc.preOpStartText;
  if (spc.preOpBeforeText !== def.preOpBeforeText) d.pob = spc.preOpBeforeText;
  if (spc.svSynthesisMode === 'sampled') d.sm = 1;
  if (Math.round(spc.sampleDiv) !== def.sampleDiv) d.sd = Math.round(spc.sampleDiv);
  if (Math.round(spc.maxFuncDiv) !== def.maxFuncDiv) d.mfd = Math.round(spc.maxFuncDiv);
  if (Math.round(spc.precision) !== def.precision) d.p = Math.round(spc.precision);
  const s1Delta = encodeSpacingStageDelta(spc.stage1, def.stage1);
  if (s1Delta) d.s1 = s1Delta;
  if (!spc.syncAfterFirstHit) d.sy = 0;
  if (!spc.stage2LinkPrev) d.s2lp = 0;
  if (spc.stage2UserEdited) d.s2e = 1;
  const s2Delta = encodeSpacingStageDelta(spc.stage2, def.stage2);
  if (s2Delta) d.s2 = s2Delta;
  if (spc.wrapMode === 'chars') d.wm = 1;
  if (spc.wrapItemsPerLine > 0) d.w = Math.round(spc.wrapItemsPerLine);
  if (spc.wrapMaxCharsPerLine > 0) d.wc = Math.round(spc.wrapMaxCharsPerLine);
  if (!spc.wrapPreserveItems) d.wp = 0;
  const usesRand =
    (spc.stage1.spacingMode === 'formula' && /\bRAND\s*\(/.test(spc.stage1.spacingFormula)) ||
    (spc.stage1.overallMode === 'formula' && /\bRAND\s*\(/.test(spc.stage1.overallFormula)) ||
    (!spc.syncAfterFirstHit &&
      ((spc.stage2.spacingMode === 'formula' && /\bRAND\s*\(/.test(spc.stage2.spacingFormula)) ||
        (spc.stage2.overallMode === 'formula' && /\bRAND\s*\(/.test(spc.stage2.overallFormula))));
  if (usesRand && spc.randomSeed > 0) {
    d.s = Math.floor(spc.randomSeed);
  }
  return Object.keys(d).length > 0 ? d : undefined;
}

function decodeSpacingDelta(raw: unknown): SpacingConvertConfig {
  const base = createDefaultSpacingConvertConfig();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as CompactSpacingDelta;
  return {
    sourceChart: typeof d.src === 'string' ? d.src : base.sourceChart,
    fallbackBpm:
      typeof d.b === 'number' && Number.isFinite(d.b) && d.b >= 1 ? d.b : base.fallbackBpm,
    fallbackDiv:
      typeof d.d === 'number' && Number.isFinite(d.d) && d.d >= 1
        ? Math.round(d.d)
        : base.fallbackDiv,
    leadDurationExpr: typeof d.ld === 'string' && d.ld.trim() ? d.ld : base.leadDurationExpr,
    groupSlotCount:
      typeof d.gs === 'number' && Number.isFinite(d.gs) && d.gs >= 1
        ? Math.max(1, Math.min(256, Math.round(d.gs)))
        : base.groupSlotCount,
    targets: typeof d.tg === 'number' ? decodeArgTargetsMask(d.tg) : base.targets,
    sourceSvCombineMode: d.svcm === 1 ? 'add' : 'multiply',
    preOpEnabled: d.poe === 1,
    preOpMode: d.pom === 1 ? 'before_stream' : 'stream_start',
    preOpStartText: typeof d.pos === 'string' ? d.pos : base.preOpStartText,
    preOpBeforeText: typeof d.pob === 'string' ? d.pob : base.preOpBeforeText,
    svSynthesisMode: d.sm === 1 ? 'sampled' : 'sv_func',
    sampleDiv:
      typeof d.sd === 'number' && Number.isFinite(d.sd) && d.sd >= 1
        ? Math.max(1, Math.min(4096, Math.round(d.sd)))
        : base.sampleDiv,
    maxFuncDiv:
      typeof d.mfd === 'number' && Number.isFinite(d.mfd) && d.mfd >= 4
        ? Math.max(4, Math.min(4096, Math.round(d.mfd)))
        : base.maxFuncDiv,
    precision:
      typeof d.p === 'number' && Number.isFinite(d.p)
        ? Math.max(0, Math.min(6, Math.round(d.p)))
        : base.precision,
    stage1: decodeSpacingStageDelta(d.s1, base.stage1),
    syncAfterFirstHit: d.sy !== 0,
    stage2LinkPrev: d.s2lp !== 0,
    stage2UserEdited: d.s2e === 1 || d.s2 !== undefined,
    stage2: { ...decodeSpacingStageDelta(d.s2, base.stage2), overallControlMode: 'sv_direct' },
    wrapMode: d.wm === 1 ? 'chars' : 'items',
    wrapItemsPerLine:
      typeof d.w === 'number' && Number.isFinite(d.w) ? Math.max(0, Math.round(d.w)) : 0,
    wrapMaxCharsPerLine:
      typeof d.wc === 'number' && Number.isFinite(d.wc) ? Math.max(0, Math.round(d.wc)) : 0,
    wrapPreserveItems: d.wp !== 0,
    randomSeed:
      typeof d.s === 'number' && Number.isFinite(d.s) && d.s > 0
        ? Math.floor(d.s)
        : base.randomSeed,
  };
}

export function exportAppStateCode(state: AppExportState): string {
  const { config } = state;
  const defCfg = createDefaultConfig();
  const defXChannel = encodeChannel(defCfg.xVars[0].channel);
  const varIndexLookup = new Map<string, [0 | 2, number]>();
  config.xVars.forEach((v, i) => varIndexLookup.set(v.id, [0, i]));
  config.rgbVars.forEach((v, i) => varIndexLookup.set(v.id, [2, i]));

  const normTpl = normalizeTemplate(config.template);
  const tpl: Array<string | [0 | 2, number]> = normTpl.map((p) => {
    if (p.kind === 'text') return p.value;
    return varIndexLookup.get(p.varId) ?? [0, 0];
  });
  const defTpl: Array<string | [0 | 2, number]> = normalizeTemplate(defCfg.template).map((p) =>
    p.kind === 'text' ? p.value : [0, 0]
  );

  const payload: CompactPayloadV2 = { v: 3 };
  if (!sameJson(tpl, defTpl)) payload.t = tpl;

  const xs: CompactXVar[] = config.xVars.map((v) => {
    const ch = encodeChannel(v.channel);
    if (v.mode === 'formula') {
      return sameJson(ch, defXChannel)
        ? ['f', v.name, v.userNamed ? 1 : 0, v.formula]
        : ['f', v.name, v.userNamed ? 1 : 0, v.formula, ch];
    }
    return ['c', v.name, v.userNamed ? 1 : 0, ch];
  });
  const defXs: CompactXVar[] = [['c', 'x', 0, defXChannel]];
  if (!sameJson(xs, defXs)) payload.xs = xs;

  const encodedRgbs = config.rgbVars.map(encodeRgbVar);
  const defRgbs = [encodeRgbVar(createRgbVariable('rgb_1'))];
  if (!sameJson(encodedRgbs, defRgbs)) payload.rgbs = encodedRgbs;

  if (config.alphaMode) payload.al = 1;
  if (config.alphaMode && state.workspaceMode === 'quick') payload.m = 1;
  if (state.quickSubFeature === 'aq_sv') payload.qs = 1;
  else if (state.quickSubFeature === 'chart_organize') payload.qs = 2;
  else if (state.quickSubFeature === 'hold_spectrum') payload.qs = 3;
  else if (state.quickSubFeature === 'beat_swap') payload.qs = 4;
  else if (state.quickSubFeature === 'fake_fix') payload.qs = 5;
  else if (state.quickSubFeature === 'arg_sv') payload.qs = 6;
  else if (state.quickSubFeature === 'spacing_sv') payload.qs = 7;
  if (!config.alphaClampBounds) payload.cl = 0;
  if (config.sampleCount !== defCfg.sampleCount) payload.n = config.sampleCount;
  if (config.precision !== defCfg.precision) payload.p = config.precision;
  if (config.wrapMode === 'chars') payload.wm = 1;
  if (config.wrapEvery > 0) payload.w = config.wrapEvery;
  if (config.wrapChars > 0) payload.wc = config.wrapChars;
  if (!config.wrapPreserveItems) payload.wp = 0;
  if (usesRandInTemplateConfig(config) && Number.isFinite(config.randomSeed) && config.randomSeed > 0) {
    payload.s = Math.floor(config.randomSeed);
  }

  const activeTuple = varIndexLookup.get(config.activeVarId);
  if (activeTuple && (activeTuple[0] !== 0 || activeTuple[1] !== 0)) {
    payload.av = activeTuple;
  }

  const qDelta = encodeQuickDelta(state.quickConfig);
  if (qDelta) payload.q = qDelta;
  const aqDelta = encodeAqDelta(state.aqConfig);
  if (aqDelta) payload.aq = aqDelta;
  const argDelta = encodeArgDelta(state.argConfig);
  if (argDelta) payload.arg = argDelta;
  const spcDelta = encodeSpacingDelta(state.spacingConfig);
  if (spcDelta) payload.spc = spcDelta;
  const spDelta = encodeSpectrumDelta(state.spectrumConfig);
  if (spDelta) payload.sp = spDelta;
  const orgDelta = encodeOrganizeDelta(state.organizeConfig);
  if (orgDelta) payload.org = orgDelta;
  const bsDelta = encodeBeatSwapDelta(state.beatSwapConfig);
  if (bsDelta) payload.bs = bsDelta;
  const ffDelta = encodeFakeFixDelta(state.fakeFixConfig);
  if (ffDelta) payload.ff = ffDelta;

  if (Math.abs(state.playbackBpm - 120) > 1e-6) payload.pb = round4(state.playbackBpm);
  if (Math.round(state.playbackDiv) !== 16) payload.pd = Math.round(state.playbackDiv);
  if (Math.abs(state.baseRingSpeed - 7.5) > 1e-6) payload.rs = round4(state.baseRingSpeed);
  if (Math.abs(state.trackPlaybackRate - 1) > 1e-6) payload.pr = round4(state.trackPlaybackRate);
  if (!state.trackLoop) payload.lp = 0;

  return toBase64Url(JSON.stringify(payload));
}

export function exportConfigCode(config: GeneratorConfig): string {
  return exportAppStateCode({
    config,
    workspaceMode: 'template',
    quickSubFeature: 'note_position',
    quickConfig: createDefaultQuickPositionConfig(),
    aqConfig: createDefaultAqConvertConfig(),
    spectrumConfig: createDefaultHoldSpectrumConfig(),
    organizeConfig: createDefaultChartOrganizeConfig(),
    playbackBpm: 120,
    playbackDiv: 16,
    baseRingSpeed: 7.5,
    trackPlaybackRate: 1,
    trackLoop: true,
  });
}

export function importAppStateCode(
  rawInput: string
): { ok: true; state: AppExportState } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入参数代码' };
  }

  const wrapDefaultState = (config: GeneratorConfig): AppExportState => ({
    config,
    workspaceMode: 'template',
    quickSubFeature: 'note_position',
    quickConfig: createDefaultQuickPositionConfig(),
    aqConfig: createDefaultAqConvertConfig(),
    spectrumConfig: createDefaultHoldSpectrumConfig(),
    organizeConfig: createDefaultChartOrganizeConfig(),
    playbackBpm: 120,
    playbackDiv: 16,
    baseRingSpeed: 7.5,
    trackPlaybackRate: 1,
    trackLoop: true,
  });

  try {
    const base = createDefaultConfig();

    // Backward-compatible support for legacy RTG1 codes (migrates x + y into unified xVars)
    if (trimmed.startsWith(PREFIX_V1)) {
      const jsonText = fromBase64Url(trimmed.slice(PREFIX_V1.length));
      const d = JSON.parse(jsonText) as Record<string, unknown>;
      if (!d || typeof d !== 'object' || !Array.isArray(d.t)) {
        return { ok: false, error: '参数代码格式无效' };
      }

      const template: TemplatePart[] = [];
      for (const item of d.t) {
        if (item === 0) template.push({ kind: 'token', varId: 'x_1' });
        else if (item === 1) template.push({ kind: 'token', varId: 'x_2' });
        else if (typeof item === 'string') template.push({ kind: 'text', value: item });
      }

      const xVars: XVariableConfig[] = [
        {
          id: 'x_1',
          name: 'x',
          userNamed: false,
          mode: 'curve',
          formula: 't',
          channel: decodeChannel(d.x, base.xVars[0].channel),
        },
        {
          id: 'x_2',
          name: 'y',
          userNamed: true,
          mode: d.m === 1 ? 'formula' : 'curve',
          formula: typeof d.f === 'string' ? d.f : '1 - x',
          channel: decodeChannel(d.y, base.xVars[0].channel),
        },
      ];

      const config: GeneratorConfig = {
        ...base,
        template: normalizeTemplate(template),
        alphaMode: d.al === 1,
        sampleCount:
          typeof d.n === 'number' && Number.isFinite(d.n)
            ? Math.max(1, Math.floor(d.n))
            : 16,
        precision:
          typeof d.p === 'number' && Number.isFinite(d.p)
            ? Math.max(0, Math.min(10, Math.floor(d.p)))
            : 2,
        wrapMode: d.wm === 1 ? 'chars' : 'items',
        wrapEvery:
          typeof d.w === 'number' && Number.isFinite(d.w)
            ? Math.max(0, Math.floor(d.w))
            : 0,
        wrapChars:
          typeof d.wc === 'number' && Number.isFinite(d.wc)
            ? Math.max(0, Math.floor(d.wc))
            : 0,
        wrapPreserveItems: d.wp !== 0,
        activeVarId: d.a === 1 ? 'x_2' : 'x_1',
        xVars,
      };

      return { ok: true, state: wrapDefaultState(config) };
    }

    // Current V3 full-app diff format + legacy V2 / RTG2 (with separate ys array)
    const body = trimmed.startsWith(PREFIX_V2) ? trimmed.slice(PREFIX_V2.length) : trimmed;
    const jsonText = fromBase64Url(body);
    const data = JSON.parse(jsonText) as Partial<CompactPayloadV2>;
    const isV3 = Boolean(data && typeof data === 'object' && data.v === 3);
    if (!data || typeof data !== 'object' || (!isV3 && !Array.isArray(data.t))) {
      return { ok: false, error: '参数代码格式无效' };
    }

    const rawXs = Array.isArray(data.xs) ? data.xs : [];
    const xVars: XVariableConfig[] = [];

    rawXs.forEach((entry, i) => {
      if (Array.isArray(entry) && (entry[0] === 'c' || entry[0] === 'f')) {
        const name = typeof entry[1] === 'string' && entry[1].trim() ? entry[1] : `x${i + 1}`;
        const userNamed = entry[2] === 1;
        if (entry[0] === 'f') {
          xVars.push({
            id: `x_${xVars.length + 1}`,
            name,
            userNamed,
            mode: 'formula',
            formula: typeof entry[3] === 'string' ? entry[3] : 't',
            channel: decodeChannel(entry[4], base.xVars[0].channel),
          });
        } else {
          xVars.push({
            id: `x_${xVars.length + 1}`,
            name,
            userNamed,
            mode: 'curve',
            formula: 't',
            channel: decodeChannel(entry[3], base.xVars[0].channel),
          });
        }
      } else {
        // Legacy compact channel tuple
        const fallbackName = rawXs.length === 1 ? 'x' : `x${i + 1}`;
        xVars.push({
          id: `x_${xVars.length + 1}`,
          name: fallbackName,
          userNamed: false,
          mode: 'curve',
          formula: 't',
          channel: decodeChannel(entry, base.xVars[0].channel),
        });
      }
    });

    // Legacy `ys` migration: append as user-named variables `y` / `y1` / `y2`...
    const legacyYOffset = xVars.length;
    const rawYs = Array.isArray(data.ys) ? data.ys : [];
    rawYs.forEach((entry, i) => {
      const yName = rawYs.length === 1 ? 'y' : `y${i + 1}`;
      if (Array.isArray(entry) && entry[0] === 1) {
        xVars.push({
          id: `x_${xVars.length + 1}`,
          name: yName,
          userNamed: true,
          mode: 'formula',
          formula: typeof entry[1] === 'string' ? entry[1] : '1 - x',
          channel: decodeChannel(entry[2], base.xVars[0].channel),
        });
      } else {
        xVars.push({
          id: `x_${xVars.length + 1}`,
          name: yName,
          userNamed: true,
          mode: 'curve',
          formula: 't',
          channel: decodeChannel(
            Array.isArray(entry) ? entry[1] : entry,
            base.xVars[0].channel
          ),
        });
      }
    });

    if (xVars.length === 0) {
      xVars.push(createXVariable('x_1', 'x', false, 't'));
    }

    const rgbVars: RgbVariableConfig[] =
      Array.isArray(data.rgbs) && data.rgbs.length > 0
        ? data.rgbs.map((entry, i) => {
            const def = createRgbVariable(`rgb_${i + 1}`);
            if (!Array.isArray(entry) || entry.length < 3) return def;
            const rawGrad = entry.length >= 5 && Array.isArray(entry[4]) ? entry[4] : null;
            const algoRaw =
              rawGrad && typeof rawGrad[2] === 'string' && rawGrad[2] in RGB_GRADIENT_ALGO_MAP
                ? (rawGrad[2] as RgbGradientAlgorithm)
                : 'hsl_short';
            const gradient = rawGrad
              ? {
                  startHex: normalizeHex6(String(rawGrad[0] ?? '38E8FF'), '38E8FF'),
                  endHex: normalizeHex6(String(rawGrad[1] ?? 'F472B6'), 'F472B6'),
                  algorithm: algoRaw,
                  mode: rawGrad[4] === 1 ? ('formula' as const) : ('curve' as const),
                  formula: typeof rawGrad[5] === 'string' ? rawGrad[5] : 't',
                  channel: decodeChannel(rawGrad[3], def.gradient.channel),
                }
              : createRgbGradientConfig();
            const subRaw = entry.length >= 6 ? Number(entry[5]) : 0;
            const activeSub: RgbSubChannel =
              subRaw >= 0 && subRaw < RGB_SUB_LIST.length ? RGB_SUB_LIST[subRaw] : 'merged';
            return {
              id: `rgb_${i + 1}`,
              rgbMode: entry[3] === 1 ? ('gradient' as const) : ('channels' as const),
              activeSub,
              R: decodeRgbAxis(entry[0], createRgbAxisConfig(56, 244)),
              G: decodeRgbAxis(entry[1], createRgbAxisConfig(232, 114)),
              B: decodeRgbAxis(entry[2], createRgbAxisConfig(255, 182)),
              gradient,
            };
          })
        : base.rgbVars;

    const resolveId = (cat: number, idx: number): string => {
      if (cat === 0) return xVars[idx]?.id ?? xVars[0].id;
      if (cat === 1) return xVars[legacyYOffset + idx]?.id ?? xVars[0].id;
      return rgbVars[idx]?.id ?? rgbVars[0].id;
    };

    const template: TemplatePart[] = [];
    if (Array.isArray(data.t)) {
      for (const item of data.t) {
        if (typeof item === 'string') {
          template.push({ kind: 'text', value: item });
        } else if (Array.isArray(item) && item.length >= 2) {
          template.push({ kind: 'token', varId: resolveId(item[0], item[1]) });
        }
      }
    } else {
      template.push(...base.template);
    }

    const alphaMode = data.al === 1;
    let activeVarId = xVars[0].id;
    if (Array.isArray(data.av) && data.av.length >= 2) {
      if (data.av[0] === 2 && !alphaMode) {
        activeVarId = xVars[0].id;
      } else {
        activeVarId = resolveId(data.av[0], data.av[1]);
      }
    }

    const config: GeneratorConfig = {
      template: normalizeTemplate(template),
      alphaMode,
      alphaClampBounds: data.cl !== 0,
      sampleCount:
        typeof data.n === 'number' && Number.isFinite(data.n)
          ? Math.max(1, Math.floor(data.n))
          : 16,
      precision:
        typeof data.p === 'number' && Number.isFinite(data.p)
          ? Math.max(0, Math.min(10, Math.floor(data.p)))
          : 2,
      wrapMode: data.wm === 1 ? 'chars' : 'items',
      wrapEvery:
        typeof data.w === 'number' && Number.isFinite(data.w)
          ? Math.max(0, Math.floor(data.w))
          : 0,
      wrapChars:
        typeof data.wc === 'number' && Number.isFinite(data.wc)
          ? Math.max(0, Math.floor(data.wc))
          : 0,
      wrapPreserveItems: data.wp !== 0,
      randomSeed:
        typeof data.s === 'number' && Number.isFinite(data.s) && data.s > 0
          ? Math.floor(data.s)
          : base.randomSeed,
      activeVarId,
      xVars,
      rgbVars,
    };

    const workspaceMode: AppWorkspaceMode =
      isV3 && alphaMode && data.m === 1 ? 'quick' : 'template';
    const quickSubFeature: QuickSubFeature =
      isV3 && data.qs === 7
        ? 'spacing_sv'
        : isV3 && data.qs === 6
        ? 'arg_sv'
        : isV3 && data.qs === 5
        ? 'fake_fix'
        : isV3 && data.qs === 4
        ? 'beat_swap'
        : isV3 && data.qs === 3
        ? 'hold_spectrum'
        : isV3 && data.qs === 2
        ? 'chart_organize'
        : isV3 && data.qs === 1
        ? 'aq_sv'
        : 'note_position';
    const safeDecode = <T,>(
      decoder: (raw: unknown) => T,
      raw: unknown,
      fallback: () => T
    ): T => {
      try {
        return decoder(raw);
      } catch {
        return fallback();
      }
    };

    const quickConfig = isV3
      ? safeDecode(decodeQuickDelta, data.q, createDefaultQuickPositionConfig)
      : createDefaultQuickPositionConfig();
    const aqConfig = isV3
      ? safeDecode(decodeAqDelta, data.aq, createDefaultAqConvertConfig)
      : createDefaultAqConvertConfig();
    const argConfig = isV3
      ? safeDecode(decodeArgDelta, data.arg, createDefaultArgConvertConfig)
      : createDefaultArgConvertConfig();
    const spacingConfig = isV3
      ? safeDecode(decodeSpacingDelta, data.spc, createDefaultSpacingConvertConfig)
      : createDefaultSpacingConvertConfig();
    const spectrumConfig = isV3
      ? safeDecode(decodeSpectrumDelta, data.sp, createDefaultHoldSpectrumConfig)
      : createDefaultHoldSpectrumConfig();
    const organizeConfig = isV3
      ? safeDecode(decodeOrganizeDelta, data.org, createDefaultChartOrganizeConfig)
      : createDefaultChartOrganizeConfig();
    const beatSwapConfig = isV3
      ? safeDecode(decodeBeatSwapDelta, data.bs, createDefaultBeatSwapConfig)
      : createDefaultBeatSwapConfig();
    const fakeFixConfig = isV3
      ? safeDecode(decodeFakeFixDelta, data.ff, createDefaultFakeFixConfig)
      : createDefaultFakeFixConfig();
    const playbackBpm =
      isV3 && typeof data.pb === 'number' && Number.isFinite(data.pb) && data.pb >= 1
        ? data.pb
        : 120;
    const playbackDiv =
      isV3 && typeof data.pd === 'number' && Number.isFinite(data.pd) && data.pd >= 1
        ? Math.round(data.pd)
        : 16;
    const baseRingSpeed =
      isV3 && typeof data.rs === 'number' && Number.isFinite(data.rs)
        ? Math.max(0.5, Math.min(20, data.rs))
        : 7.5;
    const trackPlaybackRate =
      isV3 && typeof data.pr === 'number' && Number.isFinite(data.pr) && data.pr > 0
        ? Math.max(0.25, Math.min(2, data.pr))
        : 1;
    const trackLoop = isV3 ? data.lp !== 0 : true;

    return {
      ok: true,
      state: {
        config,
        workspaceMode,
        quickSubFeature,
        quickConfig,
        aqConfig,
        argConfig,
        spacingConfig,
        spectrumConfig,
        organizeConfig,
        beatSwapConfig,
        fakeFixConfig,
        playbackBpm,
        playbackDiv,
        baseRingSpeed,
        trackPlaybackRate,
        trackLoop,
      },
    };
  } catch {
    return { ok: false, error: '无法解析参数代码，请检查内容是否完整' };
  }
}

export function importConfigCode(
  rawInput: string
): { ok: true; config: GeneratorConfig } | { ok: false; error: string } {
  const res = importAppStateCode(rawInput);
  return res.ok ? { ok: true, config: res.state.config } : res;
}
