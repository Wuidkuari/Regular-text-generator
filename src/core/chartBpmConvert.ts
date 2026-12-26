/**
 * Chart BPM Converter ("BPM 翻倍 / BPM 减半 / 改成任意 BPM") for One-Click Chart Organizer.
 *
 * Converts a Simai/MajdataViewAlpha chart segment to 2× BPM, 0.5× BPM, or an arbitrary target BPM
 * while preserving real-world note hit timestamps and optional Hold/TouchHold/Slide durations &
 * Slide start-wait timing within a user-specified maximum subdivision (`maxDiv`).
 */

import { findKnownAlphaTagEnd } from './alphaSyntax';

export type ChartBpmTransformMode = 'none' | 'double' | 'half' | 'custom';

export interface ChartBpmTransformOptions {
  mode: ChartBpmTransformMode;
  targetBpm: number;
  maxDiv: number;
  adjustHoldSlideDuration: boolean;
  adjustSlideWait: boolean;
}

export interface ChartBpmTransformResult {
  output: string;
  inexact: boolean;
  exceededMaxDiv: boolean;
  maxOffsetMs: number;
  adjustedDurationCount: number;
  adjustedSlideWaitCount: number;
  warningMessage: string | null;
}

interface Rat {
  n: number;
  d: number;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function rat(n: number, d = 1): Rat {
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return { n: 0, d: 1 };
  const sign = d < 0 ? -1 : 1;
  const nn = Math.round(n) * sign;
  const dd = Math.round(Math.abs(d));
  if (nn === 0) return { n: 0, d: 1 };
  const g = gcdInt(nn, dd);
  return { n: nn / g, d: dd / g };
}

function ratAdd(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

function formatNumClean(v: number, maxDecimals = 4): string {
  if (!Number.isFinite(v)) return '0';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(v * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

const CLEAN_MUSICAL_DENS = [
  1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024,
];

function findCleanWholeRatio(
  wholeNotes: number,
  newBpm: number,
  maxDiv: number,
  tolMs = 0.08
): { den: number; num: number } | null {
  if (!(wholeNotes > 0) || !(newBpm > 0)) return null;
  const wholeMs = 240000 / newBpm;
  for (const den of CLEAN_MUSICAL_DENS) {
    if (den > maxDiv) break;
    const num = Math.round(wholeNotes * den);
    if (num >= 1 && Math.abs(num / den - wholeNotes) * wholeMs <= tolMs) {
      const g = gcdInt(den, num);
      return { den: den / g, num: num / g };
    }
  }
  const scanCap = Math.min(maxDiv, 256);
  for (let den = 1; den <= scanCap; den++) {
    const num = Math.round(wholeNotes * den);
    if (num >= 1 && Math.abs(num / den - wholeNotes) * wholeMs <= tolMs) {
      const g = gcdInt(den, num);
      return { den: den / g, num: num / g };
    }
  }
  return null;
}

function parseSimpleDurSec(raw: string, bpm: number): number | null {
  const s = raw.trim();
  if (!s) return null;
  const colonM = s.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (colonM) {
    const d = Number(colonM[1]);
    const c = Number(colonM[2]);
    return d > 0 && Number.isFinite(c) && c >= 0 ? (240 / (bpm * d)) * c : null;
  }
  if (s.startsWith('#')) {
    const sec = Number(s.slice(1).trim());
    return Number.isFinite(sec) && sec >= 0 ? sec : null;
  }
  const bpmHashM = s.match(/^(\d+(?:\.\d+)?)#(.+)$/);
  if (bpmHashM) {
    const cb = Number(bpmHashM[1]);
    return cb > 0 ? parseSimpleDurSec(bpmHashM[2], cb) : null;
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Rewrite Hold / TouchHold / NoiseZone / Slide `[...]` brackets inside a single note token
 * when BPM changes from `oldBpm` to `newBpm`.
 */
function rewriteNoteTokenForBpm(
  tok: string,
  oldBpm: number,
  newBpm: number,
  maxDiv: number,
  mode: ChartBpmTransformMode,
  adjustDuration: boolean,
  adjustSlideWait: boolean,
  counters: { durCount: number; waitCount: number }
): string {
  if ((!adjustDuration && !adjustSlideWait) || Math.abs(newBpm - oldBpm) < 1e-6) {
    return tok;
  }
  const cleanCheck = tok.replace(/~\[[^\]]*\]/g, '');
  if (!cleanCheck || !cleanCheck.includes('[')) return tok;

  // 1. NoiseZone XA1[dur] or TouchHold A1h[dur]/C1h[dur]
  const isNoiseZone = /^X(?:[ABDE][1-8]|C[12]?)\[[^\]]+\]$/.test(cleanCheck);
  const isTouchHold =
    /^(?:[ABDE][1-8]|C[12]?)(?:[fhm]|\[[^\]]+\])*$/.test(cleanCheck) && cleanCheck.includes('h');
  const ringM = cleanCheck.match(/^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/);
  const tail = ringM ? ringM[5] ?? '' : '';
  const hasSlidePath = Boolean(ringM && /^(?:pp|qq|[-^v<>pqszVw])/.test(tail));
  const isRingHold = Boolean(
    ringM && ((ringM[2] ?? '') + (ringM[4] ?? '')).includes('h') && !hasSlidePath
  );

  // Helper to replace non-`~[...]` brackets in `tok`
  const mapDurationBrackets = (fn: (inner: string, bracketIndex: number) => string): string => {
    let out = '';
    let i = 0;
    let bIdx = 0;
    while (i < tok.length) {
      if (tok[i] === '[' && tok[i - 1] !== '~') {
        const close = tok.indexOf(']', i + 1);
        if (close !== -1) {
          const inner = tok.slice(i + 1, close);
          out += `[${fn(inner, bIdx++)}]`;
          i = close + 1;
          continue;
        }
      }
      out += tok[i++];
    }
    return out;
  };

  if (isNoiseZone || isTouchHold || isRingHold) {
    if (!adjustDuration) return tok;
    return mapDurationBrackets((inner) => {
      const s = inner.trim();
      // Already absolute seconds `#sec` or explicit custom `bpm#div:cnt` -> BPM-independent!
      if (s.startsWith('#') || /^\d+(?:\.\d+)?#/.test(s)) return inner;
      const oldDurSec = parseSimpleDurSec(s, oldBpm);
      if (oldDurSec === null || oldDurSec <= 0) return inner;
      const newWhole = oldDurSec * (newBpm / 240);
      const ratio = findCleanWholeRatio(newWhole, newBpm, maxDiv, 0.08);
      counters.durCount++;
      if (ratio) return `${ratio.den}:${ratio.num}`;
      return `#${formatNumClean(oldDurSec, 4)}`;
    });
  }

  if (hasSlidePath) {
    return mapDurationBrackets((inner, bIdx) => {
      const s = inner.trim();
      if (!s) return inner;

      // Split optional `wait##dur`
      const dblIdx = s.indexOf('##');
      const hasExplicitWait = dblIdx >= 0;
      const waitPart = hasExplicitWait ? s.slice(0, dblIdx).trim() : '';
      const durPart = hasExplicitWait ? s.slice(dblIdx + 2).trim() : s;

      // Already custom-BPM `bpm#div:cnt` -> both wait and duration are pinned to that custom BPM!
      const singleHashIdx = !hasExplicitWait ? s.indexOf('#') : -1;
      if (singleHashIdx > 0) {
        // Already explicit `customBpm#...`, unaffected by chart BPM change
        return inner;
      }

      const defaultOldWait = 60 / oldBpm;
      const defaultNewWait = 60 / newBpm;
      const oldWaitSec = hasExplicitWait
        ? Number(waitPart)
        : defaultOldWait;
      const oldDurSec = parseSimpleDurSec(durPart, oldBpm);
      if (oldDurSec === null || oldDurSec <= 0 || !Number.isFinite(oldWaitSec)) {
        return inner;
      }

      const isChainFirst = bIdx === 0;
      const wantWaitAdjust = adjustSlideWait && isChainFirst;
      const wantDurAdjust = adjustDuration;

      if (!wantWaitAdjust && !wantDurAdjust) return inner;

      // Case A: Both wait AND duration adjusted (default)
      if (wantWaitAdjust && wantDurAdjust) {
        // If already `waitSec##durSec` (plain numeric seconds), completely BPM-independent!
        if (hasExplicitWait && /^\d+(?:\.\d+)?$/.test(durPart)) {
          return inner;
        }
        counters.durCount++;
        counters.waitCount++;
        const newWhole = oldDurSec * (newBpm / 240);
        const ratio = findCleanWholeRatio(newWhole, newBpm, maxDiv, 0.08);
        // For BPM x2 / /2: prefer clean `waitSec##den:num` (NO `bpm#ratio`) whenever duration converts cleanly within maxDiv!
        if ((mode === 'double' || mode === 'half') && ratio) {
          const waitStr = hasExplicitWait ? waitPart : formatNumClean(oldWaitSec, 4);
          return `${waitStr}##${ratio.den}:${ratio.num}`;
        }
        // Fallback (`custom` arbitrary BPM or ratio exceeding maxDiv): use `oldBpm#ratio` or `waitSec##durSec`
        if (!hasExplicitWait && /^\d+(?:\.\d+)?\s*:\s*\d+(?:\.\d+)?$/.test(durPart)) {
          return `${formatNumClean(oldBpm, 3)}#${durPart.replace(/\s+/g, '')}`;
        }
        return `${formatNumClean(oldWaitSec, 4)}##${formatNumClean(oldDurSec, 4)}`;
      }

      // Case B: Adjust ONLY Slide start wait (keep duration ratio evaluated at newBpm)
      if (wantWaitAdjust && !wantDurAdjust) {
        if (hasExplicitWait) return inner; // wait is already explicit seconds
        counters.waitCount++;
        return `${formatNumClean(oldWaitSec, 4)}##${durPart.replace(/\s+/g, '')}`;
      }

      // Case C: Adjust ONLY Slide duration (keep newBpm default wait)
      counters.durCount++;
      const newWhole = oldDurSec * (newBpm / 240);
      const ratio = findCleanWholeRatio(newWhole, newBpm, maxDiv, 0.08);
      if (hasExplicitWait) {
        if (ratio) return `${waitPart}##${ratio.den}:${ratio.num}`;
        return `${waitPart}##${formatNumClean(oldDurSec, 4)}`;
      }
      if (ratio) return `${ratio.den}:${ratio.num}`;
      return `${formatNumClean(defaultNewWait, 4)}##${formatNumClean(oldDurSec, 4)}`;
    });
  }

  return tok;
}

/** Rewrite all note tokens inside a slot payload while keeping `<CMD*...>` tags untouched */
function rewriteSlotPayloadForBpm(
  payload: string,
  oldBpm: number,
  newBpm: number,
  maxDiv: number,
  mode: ChartBpmTransformMode,
  adjustDuration: boolean,
  adjustSlideWait: boolean,
  counters: { durCount: number; waitCount: number }
): string {
  if (!payload || (!adjustDuration && !adjustSlideWait)) return payload;

  // Separate Alpha `<CMD*...>` tags from note text cleanly
  let out = '';
  let noteBuf = '';
  const flushNoteBuf = () => {
    if (!noteBuf) return;
    // Split simultaneous notes by `/` outside `[...]`
    const parts: string[] = [];
    let cur = '';
    let depth = 0;
    for (let k = 0; k < noteBuf.length; k++) {
      const c = noteBuf[k];
      if (c === '[') depth++;
      else if (c === ']' && depth > 0) depth--;
      else if (c === '/' && depth === 0) {
        parts.push(cur);
        cur = '';
        continue;
      }
      cur += c;
    }
    parts.push(cur);
    out += parts
      .map((p) => {
        const trimmed = p.trim();
        if (!trimmed) return p;
        const lead = p.slice(0, p.indexOf(trimmed));
        const trail = p.slice(p.indexOf(trimmed) + trimmed.length);
        return (
          lead +
          rewriteNoteTokenForBpm(
            trimmed,
            oldBpm,
            newBpm,
            maxDiv,
            mode,
            adjustDuration,
            adjustSlideWait,
            counters
          ) +
          trail
        );
      })
      .join('/');
    noteBuf = '';
  };

  let i = 0;
  while (i < payload.length) {
    if (payload[i] === '<') {
      const end = findKnownAlphaTagEnd(payload, i);
      if (end !== -1) {
        flushNoteBuf();
        out += payload.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    noteBuf += payload[i++];
  }
  flushNoteBuf();
  return out;
}

interface ParsedBpmSlot {
  startSec: number;
  durSec: number;
  oldBpm: number;
  newBpm: number;
  oldDiv: number;
  hasExplicitBpm: boolean;
  payload: string;
  hadLeadingNewline: boolean;
}

function resolveNewBpm(oldBpm: number, opts: ChartBpmTransformOptions): number {
  if (opts.mode === 'double') return oldBpm * 2;
  if (opts.mode === 'half') return Math.max(1, oldBpm / 2);
  if (opts.mode === 'custom') return Math.max(1, Number(opts.targetBpm) || oldBpm);
  return oldBpm;
}

/** Find best rational step `p / d` (with `1 <= d <= maxDiv`) approximating `deltaW >= 0` */
function quantizeWholeGap(
  deltaW: number,
  newBpm: number,
  maxDiv: number,
  preferDiv: number | null
): { p: number; d: number; errMs: number } {
  if (deltaW <= 1e-9) return { p: 0, d: 1, errMs: 0 };
  const wholeMs = 240000 / Math.max(1, newBpm);

  let bestP = Math.max(1, Math.round(deltaW * Math.min(maxDiv, 64)));
  let bestD = Math.min(maxDiv, 64);
  let bestErr = Infinity;
  let bestScore = Infinity;

  const tryDen = (d: number, bonus: number) => {
    if (d < 1 || d > maxDiv) return;
    const p = Math.round(deltaW * d);
    if (p < 0) return;
    const errMs = Math.abs(p / d - deltaW) * wholeMs;
    const score = errMs + bonus + (d === preferDiv ? -0.002 : 0) + Math.log2(d) * 0.0005;
    if (errMs < bestErr - 0.01 || (Math.abs(errMs - bestErr) <= 0.01 && score < bestScore)) {
      bestErr = errMs;
      bestScore = score;
      bestP = p;
      bestD = d;
    }
  };

  if (preferDiv && preferDiv <= maxDiv) tryDen(preferDiv, -0.005);
  for (const d of CLEAN_MUSICAL_DENS) {
    if (d <= maxDiv) tryDen(d, -0.003);
  }
  if (bestErr > 0.08) {
    for (let d = 1; d <= maxDiv; d++) {
      tryDen(d, 0);
      if (bestErr <= 0.02) break;
    }
  }

  if (bestP === 0) {
    return { p: 0, d: 1, errMs: deltaW * wholeMs };
  }
  const g = gcdInt(bestP, bestD);
  return { p: bestP / g, d: bestD / g, errMs: bestErr };
}

function decomposeGapToDivsBounded(
  p: number,
  d: number,
  maxDiv: number,
  preferDiv: number | null
): number[] {
  if (p <= 0) return [];
  if (p === 1) return [d];
  if (p <= 4 && (d === preferDiv || d <= 32)) {
    return Array.from({ length: p }, () => d);
  }
  const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: d }];
  let curD = d;
  let curU = 1;
  while (curD % 2 === 0 && curD > 1) {
    curD /= 2;
    curU *= 2;
    if (curD <= maxDiv) avail.push({ unit: curU, div: curD });
  }
  if (curD % 3 === 0 && curD > 3 && curD / 3 <= maxDiv) {
    avail.push({ unit: curU * 3, div: curD / 3 });
  }
  avail.sort((a, b) => b.unit - a.unit);

  const out: number[] = [];
  let rem = p;
  for (const item of avail) {
    while (rem >= item.unit) {
      out.push(item.div);
      rem -= item.unit;
    }
  }
  while (rem > 0) {
    out.push(d);
    rem--;
  }
  return out;
}

function convertStreamBodyForBpm(
  source: string,
  opts: ChartBpmTransformOptions,
  counters: { durCount: number; waitCount: number }
): {
  output: string;
  inexact: boolean;
  exceededMaxDiv: boolean;
  maxOffsetMs: number;
} {
  const maxDiv = Math.max(4, Math.min(4096, Math.round(opts.maxDiv) || 256));
  let curBpm = 120;
  let curDiv = 16;
  let fixedSec: number | null = null;
  let curSec = 0;

  const slots: ParsedBpmSlot[] = [];
  let slotHasBpm = false;
  let slotPayload = '';
  let hadNewline = false;
  let sawAnyComma = false;

  const len = source.length;
  let i = 0;
  while (i < len) {
    const ch = source[i];
    if (ch === '|' && source[i + 1] === '*' && source[i + 2] === '*') {
      const end = source.indexOf('|', i + 3);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (ch === '|' && source[i + 1] === '|') {
      const nl = source.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '\n') {
      if (slotPayload.trim() === '' && sawAnyComma) hadNewline = true;
      i++;
      continue;
    }
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '(') {
      const close = source.indexOf(')', i + 1);
      if (close !== -1) {
        const v = Number(source.slice(i + 1, close).trim());
        if (Number.isFinite(v) && v > 0) {
          curBpm = v;
          slotHasBpm = true;
          i = close + 1;
          continue;
        }
      }
    }
    if (ch === '{') {
      const close = source.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = source.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) {
            fixedSec = sec;
          }
        } else {
          const v = Number(inner);
          if (Number.isFinite(v) && v > 0) {
            curDiv = Math.max(1, Math.round(v));
            fixedSec = null;
          }
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === '<') {
      const end = findKnownAlphaTagEnd(source, i);
      if (end !== -1) {
        slotPayload += source.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    if (ch === ',') {
      sawAnyComma = true;
      const newBpm = resolveNewBpm(curBpm, opts);
      const durSec = fixedSec !== null ? fixedSec : 240 / (curBpm * curDiv);
      const trimmedPayload = slotPayload.replace(/\s+/g, '');
      const rewritten = rewriteSlotPayloadForBpm(
        trimmedPayload,
        curBpm,
        newBpm,
        maxDiv,
        opts.mode,
        opts.adjustHoldSlideDuration,
        opts.adjustSlideWait,
        counters
      );
      slots.push({
        startSec: curSec,
        durSec,
        oldBpm: curBpm,
        newBpm,
        oldDiv: fixedSec !== null ? Math.max(1, Math.round(240 / (curBpm * fixedSec))) : curDiv,
        hasExplicitBpm: slotHasBpm,
        payload: rewritten,
        hadLeadingNewline: hadNewline,
      });
      curSec += durSec;
      slotHasBpm = false;
      slotPayload = '';
      hadNewline = false;
      i++;
      continue;
    }
    if (ch === 'E' && (i === len - 1 || /[\s\r\n]/.test(source[i + 1]))) {
      i++;
      continue;
    }
    slotPayload += ch;
    i++;
  }

  if (slots.length === 0) {
    return { output: source, inexact: false, exceededMaxDiv: false, maxOffsetMs: 0 };
  }

  // Check whether clean exact double/half path applies to every slot without exceeding maxDiv
  let canUseExactFastPath = opts.mode === 'double' || opts.mode === 'half';
  let exceededMaxDiv = false;
  if (canUseExactFastPath) {
    for (const sl of slots) {
      if (opts.mode === 'double') {
        const neededDiv = sl.oldDiv % 2 === 0 ? sl.oldDiv / 2 : sl.oldDiv;
        if (neededDiv > maxDiv) {
          canUseExactFastPath = false;
          exceededMaxDiv = true;
          break;
        }
      } else if (opts.mode === 'half') {
        if (sl.oldDiv * 2 > maxDiv) {
          canUseExactFastPath = false;
          exceededMaxDiv = true;
          break;
        }
      }
    }
  }

  if (canUseExactFastPath) {
    let out = '';
    let lastDiv: number | null = null;
    let lastBpm: number | null = null;

    for (let idx = 0; idx < slots.length; idx++) {
      const sl = slots[idx];
      if (idx > 0 && sl.hadLeadingNewline) out += '\n';

      let prefix = '';
      if (sl.hasExplicitBpm || (idx === 0 && lastBpm === null)) {
        if (lastBpm === null || Math.abs(sl.newBpm - lastBpm) > 1e-6) {
          prefix += `(${formatNumClean(sl.newBpm, 3)})`;
          lastBpm = sl.newBpm;
        }
      }

      if (opts.mode === 'double') {
        if (sl.oldDiv % 2 === 0) {
          const nd = Math.max(1, sl.oldDiv / 2);
          if (lastDiv !== nd) {
            prefix += `{${nd}}`;
            lastDiv = nd;
          }
          out += `${prefix}${sl.payload},`;
        } else {
          // Odd division (e.g. {3} -> 2 slots of {3} at 2x BPM = exact same duration!)
          const nd = sl.oldDiv;
          if (lastDiv !== nd) {
            prefix += `{${nd}}`;
            lastDiv = nd;
          }
          out += `${prefix}${sl.payload},,`;
        }
      } else {
        // Half BPM: {D} -> {2D}
        const nd = sl.oldDiv * 2;
        if (lastDiv !== nd) {
          prefix += `{${nd}}`;
          lastDiv = nd;
        }
        out += `${prefix}${sl.payload},`;
      }
    }

    return { output: out, inexact: false, exceededMaxDiv: false, maxOffsetMs: 0 };
  }

  // General bounded-grid resampler (for arbitrary BPM OR double/half capped by maxDiv)
  // Collect all active events (non-empty payload or explicit BPM change) + end boundary
  interface ActiveEv {
    timeSec: number;
    newBpm: number;
    hasBpm: boolean;
    payload: string;
    hadNewline: boolean;
  }

  const activeEvs: ActiveEv[] = [];
  for (let idx = 0; idx < slots.length; idx++) {
    const sl = slots[idx];
    const isImportant = idx === 0 || sl.payload.length > 0 || sl.hasExplicitBpm;
    if (isImportant) {
      activeEvs.push({
        timeSec: sl.startSec,
        newBpm: sl.newBpm,
        hasBpm: idx === 0 || sl.hasExplicitBpm,
        payload: sl.payload,
        hadNewline: sl.hadLeadingNewline,
      });
    }
  }
  const totalSec = curSec;

  // Resample per constant-newBpm span so arbitrary BPM or multi-BPM charts stay drift-free
  let out = '';
  let lastDiv: number | null = null;
  let lastBpm: number | null = null;
  let inexact = false;
  let maxOffsetMs = 0;

  let spanStartSec = 0;
  let spanBpm = activeEvs[0]?.newBpm ?? resolveNewBpm(120, opts);
  let emittedW = rat(0, 1);

  for (let idx = 0; idx < activeEvs.length; idx++) {
    const ev = activeEvs[idx];
    const nextSec = idx + 1 < activeEvs.length ? activeEvs[idx + 1].timeSec : totalSec;

    if (idx > 0 && Math.abs(ev.newBpm - spanBpm) > 1e-6) {
      spanStartSec = ev.timeSec;
      spanBpm = ev.newBpm;
      emittedW = rat(0, 1);
    }

    const targetEndW = ((nextSec - spanStartSec) * spanBpm) / 240;
    const deltaW = Math.max(0, targetEndW - emittedW.n / emittedW.d);
    const q = quantizeWholeGap(deltaW, spanBpm, maxDiv, lastDiv);

    if (q.errMs > 0.15) {
      inexact = true;
      if (q.errMs > maxOffsetMs) maxOffsetMs = q.errMs;
    }

    // If two events quantized onto the exact same tick (p === 0), merge payload cleanly into next slot if possible
    const divs: number[] = q.p > 0 ? decomposeGapToDivsBounded(q.p, q.d, maxDiv, lastDiv) : [];
    emittedW = ratAdd(emittedW, rat(q.p, q.d));

    if (idx > 0 && ev.hadNewline && divs.length > 0) out += '\n';

    const needBpmTag = ev.hasBpm && (lastBpm === null || Math.abs(ev.newBpm - lastBpm) > 1e-6);
    const headPrefix = needBpmTag ? `(${formatNumClean(ev.newBpm, 3)})` : '';

    if (divs.length === 0) {
      // Zero-gap event (coincides on quantized grid with next event): prepend its payload onto next event
      if (idx + 1 < activeEvs.length) {
        const nextEv = activeEvs[idx + 1];
        if (ev.payload) {
          if (!nextEv.payload) {
            nextEv.payload = ev.payload;
          } else if (/^\s*(?:<[^>]*>\s*)+$/.test(ev.payload)) {
            nextEv.payload = `${ev.payload}${nextEv.payload}`;
          } else {
            nextEv.payload = `${ev.payload}/${nextEv.payload}`;
          }
        }
        if (needBpmTag) nextEv.hasBpm = true;
      } else if (ev.payload || headPrefix) {
        if (needBpmTag) lastBpm = ev.newBpm;
        const dFallback: number = lastDiv ?? Math.min(maxDiv, 16);
        const divStr = lastDiv !== dFallback ? `{${dFallback}}` : '';
        lastDiv = dFallback;
        out += `${headPrefix}${divStr}${ev.payload},`;
      }
      continue;
    }

    if (needBpmTag) lastBpm = ev.newBpm;

    for (let k = 0; k < divs.length; k++) {
      const d: number = divs[k];
      const divStr = lastDiv !== d ? `{${d}}` : '';
      lastDiv = d;
      if (k === 0) {
        out += `${headPrefix}${divStr}${ev.payload},`;
      } else {
        out += `${divStr},`;
      }
    }
  }

  return { output: out, inexact, exceededMaxDiv, maxOffsetMs };
}

/**
 * Top-level BPM converter supporting both main streams and `@` / `@* ... *@` overlay streams.
 */
export function transformChartBpm(
  source: string,
  opts: ChartBpmTransformOptions
): ChartBpmTransformResult {
  if (opts.mode === 'none' || !source.trim()) {
    return {
      output: source,
      inexact: false,
      exceededMaxDiv: false,
      maxOffsetMs: 0,
      adjustedDurationCount: 0,
      adjustedSlideWaitCount: 0,
      warningMessage: null,
    };
  }

  const counters = { durCount: 0, waitCount: 0 };
  // Preserve multi-line `@* ... *@` overlay streams independently if present
  const overlayRe = /@\*([\s\S]*?)\*@/g;
  let anyInexact = false;
  let anyExceeded = false;
  let maxOffsetMs = 0;

  if (overlayRe.test(source)) {
    overlayRe.lastIndex = 0;
    const parts: string[] = [];
    let cursor = 0;
    let m: RegExpExecArray | null;
    while ((m = overlayRe.exec(source)) !== null) {
      const before = source.slice(cursor, m.index);
      if (before.trim()) {
        const r = convertStreamBodyForBpm(before, opts, counters);
        parts.push(r.output);
        if (r.inexact) anyInexact = true;
        if (r.exceededMaxDiv) anyExceeded = true;
        maxOffsetMs = Math.max(maxOffsetMs, r.maxOffsetMs);
      } else {
        parts.push(before);
      }
      const innerRes = convertStreamBodyForBpm(m[1], opts, counters);
      parts.push(`@*\n${innerRes.output}\n*@`);
      if (innerRes.inexact) anyInexact = true;
      if (innerRes.exceededMaxDiv) anyExceeded = true;
      maxOffsetMs = Math.max(maxOffsetMs, innerRes.maxOffsetMs);
      cursor = m.index + m[0].length;
    }
    const tail = source.slice(cursor);
    if (tail.trim()) {
      const r = convertStreamBodyForBpm(tail, opts, counters);
      parts.push(r.output);
      if (r.inexact) anyInexact = true;
      if (r.exceededMaxDiv) anyExceeded = true;
      maxOffsetMs = Math.max(maxOffsetMs, r.maxOffsetMs);
    } else {
      parts.push(tail);
    }
    const output = parts.join('\n').replace(/\n{3,}/g, '\n\n');
    const warningMessage = buildBpmWarning(opts, anyInexact, anyExceeded, maxOffsetMs);
    return {
      output,
      inexact: anyInexact,
      exceededMaxDiv: anyExceeded,
      maxOffsetMs,
      adjustedDurationCount: counters.durCount,
      adjustedSlideWaitCount: counters.waitCount,
      warningMessage,
    };
  }

  const res = convertStreamBodyForBpm(source, opts, counters);
  const warningMessage = buildBpmWarning(opts, res.inexact, res.exceededMaxDiv, res.maxOffsetMs);
  return {
    output: res.output,
    inexact: res.inexact,
    exceededMaxDiv: res.exceededMaxDiv,
    maxOffsetMs: res.maxOffsetMs,
    adjustedDurationCount: counters.durCount,
    adjustedSlideWaitCount: counters.waitCount,
    warningMessage,
  };
}

function buildBpmWarning(
  opts: ChartBpmTransformOptions,
  inexact: boolean,
  exceededMaxDiv: boolean,
  maxOffsetMs: number
): string | null {
  const maxD = Math.max(4, Math.min(4096, Math.round(opts.maxDiv) || 256));
  if (exceededMaxDiv) {
    const modeTxt = opts.mode === 'half' ? 'BPM 减半' : 'BPM 翻倍';
    return `${modeTxt}后部分分音超过最大分音 {${maxD}}，已按最大分音近似${
      maxOffsetMs > 0.05 ? `（最大音符偏移 ${maxOffsetMs.toFixed(2)}ms）` : ''
    }`;
  }
  if (inexact) {
    return `目标 BPM ${formatNumClean(opts.targetBpm, 3)} 在最大分音 {${maxD}} 下无法完美整除，已自动近似（最大音符偏移 ${maxOffsetMs.toFixed(
      2
    )}ms）`;
  }
  return null;
}
