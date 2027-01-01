/**
 * 冇明 / Λriake — MajdataViewAlpha High-Fidelity Canvas Renderer
 *
 * Uses official MajdataAlpha SD sprites (including official Wifi 0..10, Hold 9-slice,
 * colorful TouchHold 0..3) and exact MajdataViewAlpha proportions:
 * - Camera ortho = 5.4, JudgeRadius = 4.8 (ringR = 4.8 / 10.8 = 44.44% of canvas)
 * - Hold: official `hold*.webp` 9-slice at exact width 1.22, cap 0.70 (body = |head-tail| + 1.40),
 *   so head/tail hexagon centers align 1:1 with DESTROY/SPAWN and zero-duration Hold forms exact hexagon!
 * - Wifi: official `wifi_0..10` / `wifi_each_0..10` / `wifi_break_0..10` at exact Slide_Wifi.prefab positions!
 * - TouchHold: official colorful `touchhold_0..3` / `touchhold_break_0..3` rotated at 45°/135°/225°/315°!
 * - Guide Star (`slidestar`): 1.5x normal star scale at launch/sliding moments, colored strictly by slide body!
 * - Nearby Notes: renders flying Taps, Stars, Holds, Touches, TouchHolds (with APPEAR->SPAWN scale & NO tapline)!
 */

import ariakeBgUrl from './assets/ariake_bg.webp';
import outlineUrl from './assets/sprites/outline.webp';
import slideUrl from './assets/sprites/slide.webp';
import slideEachUrl from './assets/sprites/slide_each.webp';
import slideBreakUrl from './assets/sprites/slide_break.webp';
import starUrl from './assets/sprites/star.webp';
import starEachUrl from './assets/sprites/star_each.webp';
import starBreakUrl from './assets/sprites/star_break.webp';
import starDoubleUrl from './assets/sprites/star_double.webp';
import starEachDoubleUrl from './assets/sprites/star_each_double.webp';
import starBreakDoubleUrl from './assets/sprites/star_break_double.webp';
import starExUrl from './assets/sprites/star_ex.webp';
import starPinkUrl from './assets/sprites/star_pink.webp';
import tapUrl from './assets/sprites/tap.webp';
import tapEachUrl from './assets/sprites/tap_each.webp';
import tapBreakUrl from './assets/sprites/tap_break.webp';
import tapExUrl from './assets/sprites/tap_ex.webp';
import holdUrl from './assets/sprites/hold.webp';
import holdEachUrl from './assets/sprites/hold_each.webp';
import holdBreakUrl from './assets/sprites/hold_break.webp';
import holdExUrl from './assets/sprites/hold_ex.webp';
import touchUrl from './assets/sprites/touch.webp';
import touchEachUrl from './assets/sprites/touch_each.webp';
import touchBreakUrl from './assets/sprites/touch_break.webp';
import touchPointUrl from './assets/sprites/touch_point.webp';
import touchPointEachUrl from './assets/sprites/touch_point_each.webp';
import touchPointBreakUrl from './assets/sprites/touch_point_break.webp';

// Official colorful TouchHold petals (0..3) + Break TouchHold petals
import touchHold0Url from './assets/sprites/touchhold_0.webp';
import touchHold1Url from './assets/sprites/touchhold_1.webp';
import touchHold2Url from './assets/sprites/touchhold_2.webp';
import touchHold3Url from './assets/sprites/touchhold_3.webp';
import touchHoldBreak0Url from './assets/sprites/touchhold_break_0.webp';
import touchHoldBreak1Url from './assets/sprites/touchhold_break_1.webp';
import touchHoldBreak2Url from './assets/sprites/touchhold_break_2.webp';
import touchHoldBreak3Url from './assets/sprites/touchhold_break_3.webp';

// Official Wifi fan sprites (11 pieces × 3 colors: normal, each, break)
import wifi0Url from './assets/sprites/wifi_0.webp';
import wifi1Url from './assets/sprites/wifi_1.webp';
import wifi2Url from './assets/sprites/wifi_2.webp';
import wifi3Url from './assets/sprites/wifi_3.webp';
import wifi4Url from './assets/sprites/wifi_4.webp';
import wifi5Url from './assets/sprites/wifi_5.webp';
import wifi6Url from './assets/sprites/wifi_6.webp';
import wifi7Url from './assets/sprites/wifi_7.webp';
import wifi8Url from './assets/sprites/wifi_8.webp';
import wifi9Url from './assets/sprites/wifi_9.webp';
import wifi10Url from './assets/sprites/wifi_10.webp';

import wifiEach0Url from './assets/sprites/wifi_each_0.webp';
import wifiEach1Url from './assets/sprites/wifi_each_1.webp';
import wifiEach2Url from './assets/sprites/wifi_each_2.webp';
import wifiEach3Url from './assets/sprites/wifi_each_3.webp';
import wifiEach4Url from './assets/sprites/wifi_each_4.webp';
import wifiEach5Url from './assets/sprites/wifi_each_5.webp';
import wifiEach6Url from './assets/sprites/wifi_each_6.webp';
import wifiEach7Url from './assets/sprites/wifi_each_7.webp';
import wifiEach8Url from './assets/sprites/wifi_each_8.webp';
import wifiEach9Url from './assets/sprites/wifi_each_9.webp';
import wifiEach10Url from './assets/sprites/wifi_each_10.webp';

import wifiBreak0Url from './assets/sprites/wifi_break_0.webp';
import wifiBreak1Url from './assets/sprites/wifi_break_1.webp';
import wifiBreak2Url from './assets/sprites/wifi_break_2.webp';
import wifiBreak3Url from './assets/sprites/wifi_break_3.webp';
import wifiBreak4Url from './assets/sprites/wifi_break_4.webp';
import wifiBreak5Url from './assets/sprites/wifi_break_5.webp';
import wifiBreak6Url from './assets/sprites/wifi_break_6.webp';
import wifiBreak7Url from './assets/sprites/wifi_break_7.webp';
import wifiBreak8Url from './assets/sprites/wifi_break_8.webp';
import wifiBreak9Url from './assets/sprites/wifi_break_9.webp';
import wifiBreak10Url from './assets/sprites/wifi_break_10.webp';

import {
  ARIAKE_CAMERA_ORTHO,
  ARIAKE_JUDGE_RADIUS,
  ARIAKE_SPAWN_RADIUS,
  MAJDATA_CHEVRON_STEP,
  NoteColorKind,
  ParsedAriakeSlot,
  ParsedHoldNote,
  ParsedSlideTrack,
  ParsedTapNote,
  ParsedTouchNote,
  polarToCanvas,
  ringKeyAngleRad,
  samplePointAtProgress,
  samplePolylineUniform,
} from './ariakeGeometry';

/** Exact Slide_Wifi.prefab bar centers (Unity coords for startKey = 1 going toward key 5) */
const WIFI_PREFAB_BARS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 1.578, y: 3.894 },
  { x: 1.389, y: 3.392 },
  { x: 1.156, y: 2.811 },
  { x: 0.911, y: 2.204 },
  { x: 0.641, y: 1.597 },
  { x: 0.329, y: 0.841 },
  { x: 0.017, y: 0.113 },
  { x: -0.28, y: -0.61 },
  { x: -0.577, y: -1.321 },
  { x: -0.864, y: -2.05 },
  { x: -1.225, y: -2.868 },
];

interface AriakeSpriteBank {
  bg: HTMLImageElement;
  outline: HTMLImageElement;
  slide: HTMLImageElement;
  slideEach: HTMLImageElement;
  slideBreak: HTMLImageElement;
  star: HTMLImageElement;
  starEach: HTMLImageElement;
  starBreak: HTMLImageElement;
  starDouble: HTMLImageElement;
  starEachDouble: HTMLImageElement;
  starBreakDouble: HTMLImageElement;
  starEx: HTMLImageElement;
  starPink: HTMLImageElement;
  tap: HTMLImageElement;
  tapEach: HTMLImageElement;
  tapBreak: HTMLImageElement;
  tapEx: HTMLImageElement;
  hold: HTMLImageElement;
  holdEach: HTMLImageElement;
  holdBreak: HTMLImageElement;
  holdEx: HTMLImageElement;
  touch: HTMLImageElement;
  touchEach: HTMLImageElement;
  touchBreak: HTMLImageElement;
  touchPoint: HTMLImageElement;
  touchPointEach: HTMLImageElement;
  touchPointBreak: HTMLImageElement;
  touchHold: HTMLImageElement[];
  touchHoldBreak: HTMLImageElement[];
  wifi: HTMLImageElement[];
  wifiEach: HTMLImageElement[];
  wifiBreak: HTMLImageElement[];
}

let spriteBankPromise: Promise<AriakeSpriteBank> | null = null;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = url;
  });
}

export function loadAriakeSpriteBank(): Promise<AriakeSpriteBank> {
  if (spriteBankPromise) return spriteBankPromise;

  const baseUrls = [
    ariakeBgUrl,
    outlineUrl,
    slideUrl,
    slideEachUrl,
    slideBreakUrl,
    starUrl,
    starEachUrl,
    starBreakUrl,
    starDoubleUrl,
    starEachDoubleUrl,
    starBreakDoubleUrl,
    starExUrl,
    starPinkUrl,
    tapUrl,
    tapEachUrl,
    tapBreakUrl,
    tapExUrl,
    holdUrl,
    holdEachUrl,
    holdBreakUrl,
    holdExUrl,
    touchUrl,
    touchEachUrl,
    touchBreakUrl,
    touchPointUrl,
    touchPointEachUrl,
    touchPointBreakUrl,
  ];
  const touchHoldUrls = [touchHold0Url, touchHold1Url, touchHold2Url, touchHold3Url];
  const touchHoldBreakUrls = [
    touchHoldBreak0Url,
    touchHoldBreak1Url,
    touchHoldBreak2Url,
    touchHoldBreak3Url,
  ];
  const wifiUrls = [
    wifi0Url, wifi1Url, wifi2Url, wifi3Url, wifi4Url, wifi5Url,
    wifi6Url, wifi7Url, wifi8Url, wifi9Url, wifi10Url,
  ];
  const wifiEachUrls = [
    wifiEach0Url, wifiEach1Url, wifiEach2Url, wifiEach3Url, wifiEach4Url, wifiEach5Url,
    wifiEach6Url, wifiEach7Url, wifiEach8Url, wifiEach9Url, wifiEach10Url,
  ];
  const wifiBreakUrls = [
    wifiBreak0Url, wifiBreak1Url, wifiBreak2Url, wifiBreak3Url, wifiBreak4Url, wifiBreak5Url,
    wifiBreak6Url, wifiBreak7Url, wifiBreak8Url, wifiBreak9Url, wifiBreak10Url,
  ];

  spriteBankPromise = Promise.all([
    Promise.all(baseUrls.map(loadImage)),
    Promise.all(touchHoldUrls.map(loadImage)),
    Promise.all(touchHoldBreakUrls.map(loadImage)),
    Promise.all(wifiUrls.map(loadImage)),
    Promise.all(wifiEachUrls.map(loadImage)),
    Promise.all(wifiBreakUrls.map(loadImage)),
  ]).then(([base, touchHold, touchHoldBreak, wifi, wifiEach, wifiBreak]) => ({
    bg: base[0],
    outline: base[1],
    slide: base[2],
    slideEach: base[3],
    slideBreak: base[4],
    star: base[5],
    starEach: base[6],
    starBreak: base[7],
    starDouble: base[8],
    starEachDouble: base[9],
    starBreakDouble: base[10],
    starEx: base[11],
    starPink: base[12],
    tap: base[13],
    tapEach: base[14],
    tapBreak: base[15],
    tapEx: base[16],
    hold: base[17],
    holdEach: base[18],
    holdBreak: base[19],
    holdEx: base[20],
    touch: base[21],
    touchEach: base[22],
    touchBreak: base[23],
    touchPoint: base[24],
    touchPointEach: base[25],
    touchPointBreak: base[26],
    touchHold,
    touchHoldBreak,
    wifi,
    wifiEach,
    wifiBreak,
  }));

  return spriteBankPromise;
}

function drawFireworkBurst(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ringR: number
): void {
  ctx.save();
  ctx.translate(x, y);
  const rayCount = 12;
  const maxR = ringR * 0.92;
  const colors = [
    '#ff5c8a',
    '#ff9f43',
    '#ffe047',
    '#4cd964',
    '#34c8f5',
    '#6c7bff',
    '#c76bff',
  ];
  for (let i = 0; i < rayCount; i++) {
    const a0 = (i / rayCount) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / (rayCount * 1.9);
    const col = colors[i % colors.length];
    const grad = ctx.createRadialGradient(0, 0, ringR * 0.05, 0, 0, maxR);
    grad.addColorStop(0, `${col}55`);
    grad.addColorStop(0.55, `${col}30`);
    grad.addColorStop(1, `${col}00`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, maxR, a0, a1);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Draw Wifi using official MajdataAlpha `wifi_0..10` sprites at exact `Slide_Wifi.prefab` transforms.
 */
function drawWifiTrackOfficial(
  ctx: CanvasRenderingContext2D,
  sprites: AriakeSpriteBank,
  track: ParsedSlideTrack,
  color: NoteColorKind,
  cx: number,
  cy: number,
  ringR: number,
  baseAlpha: number
): void {
  const imgs =
    color === 'break'
      ? sprites.wifiBreak
      : color === 'each'
      ? sprites.wifiEach
      : sprites.wifi;

  // WifiDrop.cs line 206: transform.rotation = Euler(0, 0, -45 * (start - 1)) -> CW rotation in Canvas
  const rotCwRad = ringKeyAngleRad(track.startKey) - (22.5 * Math.PI) / 180;
  const pxPerUnit = ringR / ARIAKE_JUDGE_RADIUS;
  const progress = track.motionProgress;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotCwRad);

  for (let i = 0; i < WIFI_PREFAB_BARS.length; i++) {
    const img = imgs[i];
    if (!img) continue;
    const barFrac = (i + 0.5) / WIFI_PREFAB_BARS.length;
    const isTraversed = progress !== undefined && barFrac < progress;
    ctx.globalAlpha = isTraversed ? baseAlpha * 0.22 : baseAlpha;

    const pos = WIFI_PREFAB_BARS[i];
    const px = pos.x * pxPerUnit;
    const py = -pos.y * pxPerUnit; // Unity +Y up -> Canvas -Y up
    const drawW = (img.width / 100) * pxPerUnit;
    const drawH = (img.height / 100) * pxPerUnit;

    ctx.save();
    ctx.translate(px, py);
    // Exact Slide_Wifi.prefab bar localScale = (-1, 1)
    ctx.scale(-1, 1);
    ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  }

  ctx.restore();
}

function drawSlideTrackChevrons(
  ctx: CanvasRenderingContext2D,
  sprites: AriakeSpriteBank,
  track: ParsedSlideTrack,
  color: NoteColorKind,
  cx: number,
  cy: number,
  ringR: number,
  baseAlpha: number
): void {
  if (track.isWifi) {
    drawWifiTrackOfficial(ctx, sprites, track, color, cx, cy, ringR, baseAlpha);
    return;
  }

  const chevronImg =
    color === 'break'
      ? sprites.slideBreak
      : color === 'each'
      ? sprites.slideEach
      : sprites.slide;

  const { samples, totalLength } = samplePolylineUniform(track.points, MAJDATA_CHEVRON_STEP);
  if (samples.length === 0) return;

  // Exact MajdataViewAlpha sprite scale (slide.webp = 70x94 at 100 PPU, localScale = 1.0)
  const chevronH = ringR * (94 / 100 / ARIAKE_JUDGE_RADIUS);
  const chevronW = chevronH * (chevronImg.width / Math.max(1, chevronImg.height));
  const progress = track.motionProgress;

  ctx.save();
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    const frac = totalLength > 1e-4 ? s.dist / totalLength : 0;
    const isTraversed = progress !== undefined && frac < progress;
    ctx.globalAlpha = isTraversed ? baseAlpha * 0.22 : baseAlpha;

    const px = cx + s.x * ringR;
    const py = cy + s.y * ringR;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(s.angle + Math.PI);
    ctx.drawImage(chevronImg, -chevronW * 0.5, -chevronH * 0.5, chevronW, chevronH);
    ctx.restore();
  }
  ctx.restore();
}

function drawStarSprite(
  ctx: CanvasRenderingContext2D,
  sprites: AriakeSpriteBank,
  x: number,
  y: number,
  size: number,
  color: NoteColorKind,
  isDouble: boolean,
  isEx: boolean,
  isPink: boolean,
  alpha = 1
): void {
  if (alpha <= 0.01 || size <= 1) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);

  if (isEx) {
    const exSize = size * 1.12;
    ctx.drawImage(sprites.starEx, -exSize * 0.5, -exSize * 0.5, exSize, exSize);
  }

  let img: HTMLImageElement;
  if (color === 'break') {
    img = isDouble ? sprites.starBreakDouble : sprites.starBreak;
  } else if (color === 'each') {
    img = isDouble ? sprites.starEachDouble : sprites.starEach;
  } else if (isPink) {
    img = sprites.starPink;
  } else {
    img = isDouble ? sprites.starDouble : sprites.star;
  }

  ctx.drawImage(img, -size * 0.5, -size * 0.5, size, size);
  ctx.restore();
}

/**
 * Exact HoldDrop.cs 9-slice rendering using official `hold*.webp` sprites!
 * - Width = 1.22 Unity units (0.2542 * R)
 * - Body height = |headR - tailR| + 1.40 Unity units, centered at (headR + tailR) / 2
 * - Top & bottom caps = 0.70 Unity units each -> head hexagon center aligns 1:1 with `headR`,
 *   and zero-duration Hold (`headR === tailR`) cleanly draws the official hexagon with zero artifacts!
 */
function drawHoldNote(
  ctx: CanvasRenderingContext2D,
  sprites: AriakeSpriteBank,
  hold: ParsedHoldNote,
  color: NoteColorKind,
  cx: number,
  cy: number,
  ringR: number
): void {
  const pxPerUnit = ringR / ARIAKE_JUDGE_RADIUS;
  const noteScale = hold.scale ?? 1;
  const alpha = hold.alpha ?? 1;
  if (alpha <= 0.01 || noteScale <= 0.01) return;

  const headR = hold.headRadius ?? ARIAKE_JUDGE_RADIUS;
  const tailR =
    hold.tailRadius !== undefined
      ? hold.tailRadius
      : hold.isLongHold
      ? ARIAKE_SPAWN_RADIUS
      : headR;

  const spanUnits = Math.max(0, Math.abs(headR - tailR));
  const centerR = (headR + tailR) * 0.5;

  const img =
    color === 'break'
      ? sprites.holdBreak
      : color === 'each'
      ? sprites.holdEach
      : sprites.hold;

  const w = 1.22 * pxPerUnit * noteScale;
  const capH = 0.7 * pxPerUnit * noteScale;
  const midH = spanUnits * pxPerUnit * noteScale;
  const totalH = capH * 2 + midH;

  // hold.webp (98x160): top pointed cap ~32% (51px), middle straight walls ~36% (58px), bottom cap ~32% (51px)
  const srcW = img.width;
  const srcH = img.height;
  const srcCap = Math.round(srcH * 0.32);
  const srcMid = Math.max(1, srcH - srcCap * 2);

  // Rotate so -Y points radially outward along `hold.angleRad` (y = -centerR * pxPerUnit)
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.rotate(hold.angleRad);
  ctx.translate(0, -centerR * pxPerUnit);

  const yTop = -totalH * 0.5;

  if (hold.isMine) {
    // Purple tint filter for mine holds while keeping official silhouette
    ctx.filter = 'hue-rotate(245deg) saturate(1.4) brightness(0.85)';
  }

  if (hold.isEx) {
    const exImg = sprites.holdEx;
    const exSrcW = exImg.width;
    const exSrcH = exImg.height;
    const exSrcCap = Math.round(exSrcH * 0.32);
    const exSrcMid = Math.max(1, exSrcH - exSrcCap * 2);
    const exW = w * 1.1;
    const exCapH = capH * 1.06;
    const exYTop = -(exCapH * 2 + midH) * 0.5;
    ctx.save();
    ctx.globalAlpha = alpha * 0.78;
    ctx.drawImage(exImg, 0, 0, exSrcW, exSrcCap, -exW * 0.5, exYTop, exW, exCapH);
    if (midH > 0.5) {
      ctx.drawImage(exImg, 0, exSrcCap, exSrcW, exSrcMid, -exW * 0.5, exYTop + exCapH, exW, midH);
    }
    ctx.drawImage(
      exImg,
      0,
      exSrcH - exSrcCap,
      exSrcW,
      exSrcCap,
      -exW * 0.5,
      exYTop + exCapH + midH,
      exW,
      exCapH
    );
    ctx.restore();
  }

  // Exact 3-slice draw (caps never stretch; when midH === 0, top & bottom caps form exact short Hold hexagon!)
  ctx.drawImage(img, 0, 0, srcW, srcCap, -w * 0.5, yTop, w, capH);
  if (midH > 0.5) {
    ctx.drawImage(img, 0, srcCap, srcW, srcMid, -w * 0.5, yTop + capH, w, midH);
  }
  ctx.drawImage(img, 0, srcH - srcCap, srcW, srcCap, -w * 0.5, yTop + capH + midH, w, capH);

  ctx.restore();
}

function drawTapNote(
  ctx: CanvasRenderingContext2D,
  sprites: AriakeSpriteBank,
  tap: ParsedTapNote,
  color: NoteColorKind,
  cx: number,
  cy: number,
  ringR: number
): void {
  const pxPerUnit = ringR / ARIAKE_JUDGE_RADIUS;
  const noteScale = tap.scale ?? 1;
  const alpha = tap.alpha ?? 1;
  if (alpha <= 0.01 || noteScale <= 0.01) return;

  const rNorm = (tap.radius ?? ARIAKE_JUDGE_RADIUS) / ARIAKE_JUDGE_RADIUS;
  const p = polarToCanvas(rNorm, tap.angleRad);
  const x = cx + p.x * ringR;
  const y = cy + p.y * ringR;

  if (tap.isStarTap) {
    const starSize = 1.26 * pxPerUnit * noteScale;
    drawStarSprite(
      ctx,
      sprites,
      x,
      y,
      starSize,
      color,
      tap.isDoubleStar,
      tap.isEx,
      color === 'normal',
      alpha
    );
    return;
  }

  // tap.webp = 122x122 at 100 PPU -> 1.22 Unity units
  const size = 1.22 * pxPerUnit * noteScale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(tap.angleRad);

  if (tap.isMine) {
    const r = size * 0.44;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = '#1b102c';
    ctx.fill();
    ctx.lineWidth = ringR * 0.032;
    ctx.strokeStyle = '#a855f7';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = '#e879f9';
    ctx.fill();
    ctx.restore();
    return;
  }

  if (tap.isEx) {
    const exSize = size * 1.12;
    ctx.drawImage(sprites.tapEx, -exSize * 0.5, -exSize * 0.5, exSize, exSize);
  }
  const img =
    color === 'break'
      ? sprites.tapBreak
      : color === 'each'
      ? sprites.tapEach
      : sprites.tap;
  ctx.drawImage(img, -size * 0.5, -size * 0.5, size, size);
  ctx.restore();
}

/**
 * Draw Touch (0°/90°/180°/270°) or colorful TouchHold (45°/135°/225°/315° using `touchhold_0..3.webp`).
 */
function drawTouchOrTouchHoldNote(
  ctx: CanvasRenderingContext2D,
  sprites: AriakeSpriteBank,
  touch: ParsedTouchNote,
  color: NoteColorKind,
  cx: number,
  cy: number,
  ringR: number
): void {
  const pxPerUnit = ringR / ARIAKE_JUDGE_RADIUS;
  const alpha = touch.alpha ?? 1;
  if (alpha <= 0.01) return;

  const x = cx + touch.point.x * ringR;
  const y = cy + touch.point.y * ringR;

  // TouchDrop.cs & TouchHoldDrop.cs: LeafPosition = (0.226 + distance) * GetAngle(i), open distance = 0.40
  const openDistUnits = 0.226 + (touch.openDistance ?? 0.4);
  const openDistPx = openDistUnits * pxPerUnit;

  const petalW = 1.06 * pxPerUnit;
  const petalH = petalW * (82 / 112);
  const dotSize = 0.32 * pxPerUnit;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);

  if (touch.isMine) {
    ctx.filter = 'hue-rotate(245deg) saturate(1.4) brightness(0.85)';
  }

  const ptImg = touch.isTouchHold
    ? color === 'break'
      ? sprites.touchPointBreak
      : sprites.touchPoint
    : color === 'break'
    ? sprites.touchPointBreak
    : color === 'each'
    ? sprites.touchPointEach
    : sprites.touchPoint;

  ctx.drawImage(ptImg, -dotSize * 0.5, -dotSize * 0.5, dotSize, dotSize);

  if (touch.isTouchHold) {
    // Official colorful 4-petal TouchHold rotated at 45°, 135°, 225°, 315° (`TouchHoldDrop.cs` GetAngle)
    const thImgs = color === 'break' ? sprites.touchHoldBreak : sprites.touchHold;
    const angles = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
    for (let i = 0; i < 4; i++) {
      const pImg = thImgs[i];
      if (!pImg) continue;
      ctx.save();
      ctx.rotate(angles[i]);
      // Petal apex points UP (-Y), so placing at +openDistPx makes the apex point inward toward center!
      ctx.drawImage(pImg, -petalW * 0.5, openDistPx - petalH * 0.5, petalW, petalH);
      ctx.restore();
    }
  } else {
    const petalImg =
      color === 'break'
        ? sprites.touchBreak
        : color === 'each'
        ? sprites.touchEach
        : sprites.touch;
    const angles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
    for (const a of angles) {
      ctx.save();
      ctx.rotate(a);
      ctx.drawImage(petalImg, -petalW * 0.5, openDistPx - petalH * 0.5, petalW, petalH);
      ctx.restore();
    }
  }

  ctx.restore();
}

export interface RenderAriakeOptions {
  slot: ParsedAriakeSlot;
  /** 'launch': showcase slide at launch moment with 1.5x slidestar; 'custom': render authored head/body modifiers */
  renderMode?: 'launch' | 'custom';
  nearbySlides?: ParsedSlideTrack[];
  nearbyTaps?: ParsedTapNote[];
  nearbyHolds?: ParsedHoldNote[];
  nearbyTouches?: ParsedTouchNote[];
  canvasSize?: number;
}

export async function renderAriakeCanvas(
  canvas: HTMLCanvasElement,
  options: RenderAriakeOptions
): Promise<void> {
  const sprites = await loadAriakeSpriteBank();
  const size = options.canvasSize ?? 840;
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cx = size * 0.5;
  const cy = size * 0.5;
  const ringR = size * (ARIAKE_JUDGE_RADIUS / (ARIAKE_CAMERA_ORTHO * 2));
  const pxPerUnit = ringR / ARIAKE_JUDGE_RADIUS;
  const renderMode = options.renderMode ?? 'custom';

  ctx.clearRect(0, 0, size, size);

  // 1. Common Darkened Ariake Background
  ctx.drawImage(sprites.bg, 0, 0, size, size);
  ctx.fillStyle = 'rgba(8, 10, 14, 0.72)';
  ctx.fillRect(0, 0, size, size);

  // 2. Official MajdataAlpha Judgment Ring (`outline.webp`, measured ring ratio = 0.9778)
  const outlineDrawSize = (ringR * 2) / 0.9778;
  ctx.save();
  ctx.globalAlpha = 0.94;
  ctx.drawImage(
    sprites.outline,
    cx - outlineDrawSize * 0.5,
    cy - outlineDrawSize * 0.5,
    outlineDrawSize,
    outlineDrawSize
  );
  ctx.restore();

  const {
    slot,
    nearbySlides = [],
    nearbyTaps = [],
    nearbyHolds = [],
    nearbyTouches = [],
  } = options;

  // 3. Firework radial bursts (behind tracks & notes)
  for (const tc of [...nearbyTouches, ...slot.touches]) {
    if (tc.hasFirework) {
      drawFireworkBurst(ctx, cx + tc.point.x * ringR, cy + tc.point.y * ringR, ringR);
    }
  }

  // 4. Nearby Slides ("显示临近的星星") — drawn underneath main slot tracks
  for (const ns of nearbySlides) {
    const col: NoteColorKind = ns.forceColor ?? (ns.isBreak ? 'break' : ns.isEach ? 'each' : 'normal');
    const baseAlpha = ns.alpha ?? 0.85;
    drawSlideTrackChevrons(ctx, sprites, ns, col, cx, cy, ringR, baseAlpha);
  }

  // 5. Main Slot Slide Tracks
  for (const sl of slot.slides) {
    const col: NoteColorKind = sl.isBreak ? 'break' : sl.isEach ? 'each' : 'normal';
    drawSlideTrackChevrons(ctx, sprites, sl, col, cx, cy, ringR, 1);
  }

  // 6. Nearby Holds + Main Slot Holds (NO tapline!)
  for (const h of nearbyHolds) {
    const col: NoteColorKind = h.isMine
      ? 'mine'
      : h.isBreak
      ? 'break'
      : h.isEach
      ? 'each'
      : 'normal';
    drawHoldNote(ctx, sprites, h, col, cx, cy, ringR);
  }
  for (const h of slot.holds) {
    const col: NoteColorKind = h.isMine
      ? 'mine'
      : h.isBreak
      ? 'break'
      : h.isEach
      ? 'each'
      : 'normal';
    drawHoldNote(ctx, sprites, h, col, cx, cy, ringR);
  }

  // 7. Nearby Taps / Flying Stars + Main Slot Taps
  for (const t of nearbyTaps) {
    const col: NoteColorKind = t.isMine
      ? 'mine'
      : t.isBreak
      ? 'break'
      : t.isEach
      ? 'each'
      : 'normal';
    drawTapNote(ctx, sprites, t, col, cx, cy, ringR);
  }
  for (const t of slot.taps) {
    const col: NoteColorKind = t.isMine
      ? 'mine'
      : t.isBreak
      ? 'break'
      : t.isEach
      ? 'each'
      : 'normal';
    drawTapNote(ctx, sprites, t, col, cx, cy, ringR);
  }

  // 8. Nearby Slide Guide Stars (moving or fading in at start)
  const normalStarPx = 1.26 * pxPerUnit;
  for (const ns of nearbySlides) {
    if (ns.guideStarAlpha === undefined || ns.guideStarAlpha <= 0.01) continue;
    const col: NoteColorKind = ns.forceColor ?? (ns.isBreak ? 'break' : ns.isEach ? 'each' : 'normal');
    const starPx = normalStarPx * (ns.guideStarScale ?? 1.5);

    if (ns.motionProgress !== undefined && ns.motionProgress > 0) {
      if (ns.isWifi && ns.wifiTargets) {
        // WifiDrop.cs: 3 guide stars travel toward left, middle, right targets
        for (const tgt of ns.wifiTargets) {
          const x = cx + (ns.startPoint.x + (tgt.x - ns.startPoint.x) * ns.motionProgress) * ringR;
          const y = cy + (ns.startPoint.y + (tgt.y - ns.startPoint.y) * ns.motionProgress) * ringR;
          drawStarSprite(ctx, sprites, x, y, starPx, col, false, false, false, ns.guideStarAlpha);
        }
      } else {
        const mPos = samplePointAtProgress(ns.points, ns.motionProgress);
        if (mPos) {
          drawStarSprite(
            ctx,
            sprites,
            cx + mPos.x * ringR,
            cy + mPos.y * ringR,
            starPx,
            col,
            false,
            false,
            false,
            ns.guideStarAlpha
          );
        }
      }
    } else {
      drawStarSprite(
        ctx,
        sprites,
        cx + ns.startPoint.x * ringR,
        cy + ns.startPoint.y * ringR,
        starPx,
        col,
        false,
        false,
        false,
        ns.guideStarAlpha
      );
    }
  }

  // 9. Main Slot Slide Guide Stars / Head Stars
  for (const sl of slot.slides) {
    const slideBodyCol: NoteColorKind = sl.isBreak ? 'break' : sl.isEach ? 'each' : 'normal';

    if (renderMode === 'launch' && !sl.isZeroWait) {
      // At slide launch moment (after star head was already hit), draw the 1.5x Slide Guide Star (`slidestar`)
      // colored strictly by the slide body (single/each/break), NEVER EX halo and NEVER hidden by `?`!
      drawStarSprite(
        ctx,
        sprites,
        cx + sl.startPoint.x * ringR,
        cy + sl.startPoint.y * ringR,
        normalStarPx * 1.5,
        slideBodyCol,
        false,
        false,
        false,
        1
      );
    } else {
      // Custom preview OR 0-second launch slide: respect head star modifiers (`?`, `x`, head `b`, `$$`)
      if (sl.isHeadless) continue;
      const headCol: NoteColorKind = sl.isStarHeadBreak
        ? 'break'
        : sl.isEach
        ? 'each'
        : 'normal';
      drawStarSprite(
        ctx,
        sprites,
        cx + sl.startPoint.x * ringR,
        cy + sl.startPoint.y * ringR,
        normalStarPx,
        headCol,
        sl.isDoubleStar,
        sl.isEx,
        false,
        1
      );
    }
  }

  // 10. Nearby Touches/TouchHolds + Main Slot Touches/TouchHolds
  for (const tc of nearbyTouches) {
    const col: NoteColorKind = tc.isMine
      ? 'mine'
      : tc.isBreak
      ? 'break'
      : tc.isEach
      ? 'each'
      : 'normal';
    drawTouchOrTouchHoldNote(ctx, sprites, tc, col, cx, cy, ringR);
  }
  for (const tc of slot.touches) {
    const col: NoteColorKind = tc.isMine
      ? 'mine'
      : tc.isBreak
      ? 'break'
      : tc.isEach
      ? 'each'
      : 'normal';
    drawTouchOrTouchHoldNote(ctx, sprites, tc, col, cx, cy, ringR);
  }
}
