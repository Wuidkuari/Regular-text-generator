/**
 * High-Division Approximation Engine for "一键整理谱面 -> 整理谱面" (Item 12).
 *
 * Detects segments whose subdivision exceeds `maxApproxDiv` (e.g. `{128},{256},{512},{1024},,`),
 * merges lossless chains (like `1/128 + 1/256 + 1/512 + 2/1024 = 1/64 -> {64},`), or approximates
 * note/effect placements onto the best grid `D <= maxApproxDiv` while preserving downstream timing
 * and reporting the maximum note timing offset in milliseconds.
 */

import { findKnownAlphaTagEnd } from './alphaSyntax';

export interface HighDivApproxResult {
  output: string;
  /** Maximum timing offset among all notes across the chart (ms) */
  maxNoteOffsetMs: number;
  /** Number of high-division runs simplified/approximated */
  runsSimplified: number;
}

const SECTION_MARKER_RE = /^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/;

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

interface ParsedApproxSlot {
  bpm: number;
  div: number;
  fixedSec: number | null;
  wholeFrac: number; // duration in whole notes of current BPM
  startSec: number;
  endSec: number;
  bpmPrefix: string[];
  tags: string[];
  noteText: string;
  hadNewlineBefore: boolean;
  isHighDiv: boolean;
}

function slotHasRealNote(noteText: string): boolean {
  const c = noteText.replace(/\s+/g, '').trim();
  return Boolean(c && c !== 'E');
}

function parseStreamForApprox(
  streamText: string,
  initBpm: number,
  initDiv: number,
  maxDiv: number
): { slots: ParsedApproxSlot[]; endBpm: number; endDiv: number } {
  const slots: ParsedApproxSlot[] = [];
  let bpm = initBpm;
  let div = initDiv;
  let fixedSec: number | null = null;
  let curSec = 0;
  let bpmPrefix: string[] = [];
  let tags: string[] = [];
  let noteBuf = '';
  let sawNl = false;

  const len = streamText.length;
  let i = 0;
  while (i < len) {
    const ch = streamText[i];
    if (ch === '|' && streamText[i + 1] === '*') {
      const end = streamText.indexOf('*|', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === '|' && streamText[i + 1] === '|') {
      const nl = streamText.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      sawNl = true;
      continue;
    }
    if (ch === '(') {
      const close = streamText.indexOf(')', i + 1);
      if (close !== -1) {
        const v = Number(streamText.slice(i + 1, close).trim());
        if (Number.isFinite(v) && v > 0) {
          bpm = v;
          bpmPrefix.push(streamText.slice(i, close + 1));
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === '{') {
      const close = streamText.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = streamText.slice(i + 1, close).trim();
        if (inner.startsWith('#')) {
          const sec = Number(inner.slice(1).trim());
          if (Number.isFinite(sec) && sec > 0) fixedSec = sec;
        } else {
          const d = Number(inner);
          if (Number.isFinite(d) && d > 0) {
            div = d;
            fixedSec = null;
          }
        }
        i = close + 1;
        continue;
      }
    }
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(streamText, i);
      if (close !== -1) {
        tags.push(streamText.slice(i, close + 1));
        i = close + 1;
        continue;
      }
    }
    if (ch === ',') {
      const wholeFrac = fixedSec !== null ? fixedSec / (240 / bpm) : 1 / div;
      const dtSec = fixedSec !== null ? fixedSec : 240 / (bpm * div);
      const isHighDiv = fixedSec !== null || div > maxDiv + 1e-6;
      slots.push({
        bpm,
        div,
        fixedSec,
        wholeFrac,
        startSec: curSec,
        endSec: curSec + dtSec,
        bpmPrefix,
        tags,
        noteText: noteBuf.trim(),
        hadNewlineBefore: sawNl,
        isHighDiv,
      });
      curSec += dtSec;
      bpmPrefix = [];
      tags = [];
      noteBuf = '';
      sawNl = false;
      i++;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (!noteBuf.trim() && tags.length === 0) sawNl = true;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }
    noteBuf += ch;
    i++;
  }

  return { slots, endBpm: bpm, endDiv: div };
}

/**
 * Decompose `ticks / gridDen` into compact Simai `{div}` pieces (all `div <= maxDiv`)
 * carrying optional leading `prefixContent` on the first comma.
 */
function emitTicksCompact(
  ticks: number,
  gridDen: number,
  prefixContent: string,
  state: { lastDiv: number | null }
): string {
  if (ticks <= 0) return '';
  const g = gcdInt(ticks, gridDen);
  const wNum = ticks / g;
  const wDen = gridDen / g;

  // Collect power-of-2 divisors of wDen for clean Simai decomposition
  const avail: Array<{ unit: number; div: number }> = [{ unit: 1, div: wDen }];
  let d = wDen;
  let u = 1;
  while (d % 2 === 0 && d > 1) {
    d /= 2;
    u *= 2;
    avail.push({ unit: u, div: d });
  }
  const pieces: number[] = [];
  let rem = wNum;
  for (let k = avail.length - 1; k >= 0 && rem > 0; k--) {
    while (rem >= avail[k].unit) {
      pieces.push(avail[k].div);
      rem -= avail[k].unit;
    }
  }

  let out = '';
  for (let k = 0; k < pieces.length; k++) {
    const dv = pieces[k];
    const divStr = state.lastDiv !== dv ? `{${dv}}` : '';
    state.lastDiv = dv;
    out += `${divStr}${k === 0 ? prefixContent : ''},`;
  }
  return out;
}

/**
 * Pick the best grid denominator `D <= maxDiv` for a contiguous high-div run spanning `totalWhole`
 * whole notes with internal events at relative offsets `evWholes`.
 */
function chooseBestApproxGrid(
  totalWhole: number,
  evWholes: number[],
  maxDiv: number
): { gridDen: number; totalTicks: number } {
  const candidates = new Set<number>();
  candidates.add(maxDiv);
  // Add all power-of-2 and 3*power-of-2 and 5*power-of-2 divisors up to maxDiv
  for (const mult of [1, 3, 5, 7, 9, 12]) {
    let d = mult;
    while (d <= maxDiv) {
      candidates.add(d);
      d *= 2;
    }
  }
  // Also test exact small denominators matching totalWhole
  for (let d = 1; d <= Math.min(maxDiv, 128); d++) {
    if (Math.abs(totalWhole * d - Math.round(totalWhole * d)) < 1e-4) {
      candidates.add(d);
    }
  }

  let bestD = maxDiv;
  let bestTicks = Math.max(0, Math.round(totalWhole * maxDiv));
  let bestScore = Infinity;

  for (const D of candidates) {
    if (D < 1 || D > maxDiv) continue;
    const totalTicks = Math.round(totalWhole * D);
    const durErr = Math.abs(totalWhole - totalTicks / D);
    let maxEvErr = 0;
    for (const ew of evWholes) {
      const q = Math.min(Math.max(0, Math.round(ew * D)), Math.max(0, totalTicks));
      const err = Math.abs(ew - q / D);
      if (err > maxEvErr) maxEvErr = err;
    }
    // Strongly prioritize exact total duration (zero downstream drift), then minimal event error, then simpler denominator
    const score = durErr * 100 + maxEvErr * 10 + D * 1e-7;
    if (score < bestScore) {
      bestScore = score;
      bestD = D;
      bestTicks = totalTicks;
    }
  }

  return { gridDen: bestD, totalTicks: bestTicks };
}

function approximateSingleStream(
  streamText: string,
  initBpm: number,
  initDiv: number,
  maxDiv: number
): { output: string; maxOffsetMs: number; runsSimplified: number; endBpm: number; endDiv: number } {
  const { slots, endBpm, endDiv } = parseStreamForApprox(streamText, initBpm, initDiv, maxDiv);
  if (slots.length === 0) {
    return { output: streamText, maxOffsetMs: 0, runsSimplified: 0, endBpm, endDiv };
  }
  if (!slots.some((s) => s.isHighDiv)) {
    return { output: streamText, maxOffsetMs: 0, runsSimplified: 0, endBpm, endDiv };
  }

  const outLines: string[] = [];
  let curLine = '';
  const emitState = { lastDiv: null as number | null };
  let maxOffsetMs = 0;
  let runsSimplified = 0;
  let cumDriftSec = 0;

  const flushLine = () => {
    if (curLine.length > 0) {
      outLines.push(curLine);
      curLine = '';
    }
  };

  let i = 0;
  while (i < slots.length) {
    const sl = slots[i];
    if (!sl.isHighDiv) {
      if (sl.hadNewlineBefore && curLine.length > 0) flushLine();
      const bpmStr = sl.bpmPrefix.join('');
      const divVal = Math.round(sl.div * 10000) / 10000;
      const divStr = emitState.lastDiv !== divVal ? `{${divVal}}` : '';
      emitState.lastDiv = divVal;
      const body = `${sl.tags.join('')}${sl.noteText}`;
      if (slotHasRealNote(sl.noteText)) {
        maxOffsetMs = Math.max(maxOffsetMs, Math.abs(cumDriftSec) * 1000);
      }
      curLine += `${bpmStr}${divStr}${body},`;
      i++;
      continue;
    }

    // Collect contiguous high-div run (same BPM)
    let j = i;
    const runBpm = sl.bpm;
    while (j < slots.length && slots[j].isHighDiv && Math.abs(slots[j].bpm - runBpm) < 1e-6) {
      j++;
    }
    runsSimplified++;
    if (sl.hadNewlineBefore && curLine.length > 0) flushLine();

    const runSlots = slots.slice(i, j);
    const wholeNoteSec = 240 / runBpm;
    const totalWhole = runSlots.reduce((acc, s) => acc + s.wholeFrac, 0);

    // Collect events inside the run
    interface RunEvent {
      relWhole: number;
      origSec: number;
      bpmPrefix: string[];
      tags: string[];
      noteText: string;
      hasNote: boolean;
    }
    const events: RunEvent[] = [];
    let relW = 0;
    for (const rs of runSlots) {
      const hasContent = rs.bpmPrefix.length > 0 || rs.tags.length > 0 || rs.noteText.length > 0;
      if (hasContent) {
        events.push({
          relWhole: relW,
          origSec: rs.startSec,
          bpmPrefix: rs.bpmPrefix,
          tags: rs.tags,
          noteText: rs.noteText,
          hasNote: slotHasRealNote(rs.noteText),
        });
      }
      relW += rs.wholeFrac;
    }

    const { gridDen, totalTicks } = chooseBestApproxGrid(
      totalWhole,
      events.map((e) => e.relWhole),
      maxDiv
    );

    const runStartOutSec = runSlots[0].startSec + cumDriftSec;

    if (totalTicks === 0) {
      // Micro-run deleted/absorbed into surrounding rhythm (no ticks emitted, attach any tags/notes to next slot if needed)
      for (const ev of events) {
        if (ev.hasNote) {
          maxOffsetMs = Math.max(maxOffsetMs, Math.abs(runStartOutSec - ev.origSec) * 1000);
        }
        curLine += `${ev.bpmPrefix.join('')}${ev.tags.join('')}${ev.noteText}`;
      }
      cumDriftSec -= totalWhole * wholeNoteSec;
      i = j;
      continue;
    }

    // Bucket events by quantized tick in [0, totalTicks - 1]
    const tickBuckets = new Map<number, { bpms: string[]; tags: string[]; notes: string[] }>();
    for (const ev of events) {
      let tick = Math.round(ev.relWhole * gridDen);
      if (tick >= totalTicks) tick = totalTicks - 1;
      if (tick < 0) tick = 0;
      const newSec = runStartOutSec + (tick / gridDen) * wholeNoteSec;
      if (ev.hasNote) {
        maxOffsetMs = Math.max(maxOffsetMs, Math.abs(newSec - ev.origSec) * 1000);
      }
      let b = tickBuckets.get(tick);
      if (!b) {
        b = { bpms: [], tags: [], notes: [] };
        tickBuckets.set(tick, b);
      }
      b.bpms.push(...ev.bpmPrefix);
      b.tags.push(...ev.tags);
      if (ev.noteText) b.notes.push(ev.noteText);
    }

    const sortedTicks = Array.from(tickBuckets.keys()).sort((a, b) => a - b);
    let cursor = 0;
    if (sortedTicks.length === 0) {
      // Pure empty high-div run -> lossless or closest compact merge!
      curLine += emitTicksCompact(totalTicks, gridDen, '', emitState);
    } else {
      if (sortedTicks[0] > 0) {
        curLine += emitTicksCompact(sortedTicks[0], gridDen, '', emitState);
        cursor = sortedTicks[0];
      }
      for (let k = 0; k < sortedTicks.length; k++) {
        const tk = sortedTicks[k];
        const nextTk = k + 1 < sortedTicks.length ? sortedTicks[k + 1] : totalTicks;
        const b = tickBuckets.get(tk)!;
        const payload = `${b.bpms.join('')}${b.tags.join('')}${b.notes.join('/')}`;
        curLine += emitTicksCompact(nextTk - cursor, gridDen, payload, emitState);
        cursor = nextTk;
      }
    }

    const actualWhole = totalTicks / gridDen;
    cumDriftSec += (actualWhole - totalWhole) * wholeNoteSec;
    i = j;
  }

  flushLine();
  return {
    output: outLines.join('\n'),
    maxOffsetMs,
    runsSimplified,
    endBpm,
    endDiv,
  };
}

/**
 * Approximate all subdivisions exceeding `maxApproxDiv` across the chart (respecting
 * `@` / `@*...*@` note streams, `@HEX`/`@NULL` section markers, and comments).
 */
export function approximateHighDivisionsInChart(
  source: string,
  maxApproxDiv: number
): HighDivApproxResult {
  const maxDiv = Math.max(1, Math.round(maxApproxDiv));
  const normalized = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let curBpm = 120;
  let curDiv = 4;
  let maxNoteOffsetMs = 0;
  let runsSimplified = 0;

  const outBlocks: string[] = [];
  let mainBuf: string[] = [];
  let inMultiStream = false;
  let multiBuf: string[] = [];
  let inBlockComment = false;

  const flushMain = () => {
    if (mainBuf.length === 0) return;
    const joined = mainBuf.join('\n');
    mainBuf = [];
    if (!joined.trim()) {
      outBlocks.push(joined);
      return;
    }
    const res = approximateSingleStream(joined, curBpm, curDiv, maxDiv);
    curBpm = res.endBpm;
    curDiv = res.endDiv;
    maxNoteOffsetMs = Math.max(maxNoteOffsetMs, res.maxOffsetMs);
    runsSimplified += res.runsSimplified;
    outBlocks.push(res.output);
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (inBlockComment) {
      if (inMultiStream) multiBuf.push(rawLine);
      else outBlocks.push(rawLine);
      if (rawLine.includes('*|')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('|*')) {
      if (!inMultiStream) flushMain();
      if (inMultiStream) multiBuf.push(rawLine);
      else outBlocks.push(rawLine);
      if (!rawLine.includes('*|', rawLine.indexOf('|*') + 2)) inBlockComment = true;
      continue;
    }
    if (inMultiStream) {
      if (trimmed === '*@') {
        const res = approximateSingleStream(multiBuf.join('\n'), curBpm, curDiv, maxDiv);
        maxNoteOffsetMs = Math.max(maxNoteOffsetMs, res.maxOffsetMs);
        runsSimplified += res.runsSimplified;
        outBlocks.push(`@*\n${res.output}\n*@`);
        multiBuf = [];
        inMultiStream = false;
        continue;
      }
      multiBuf.push(rawLine);
      continue;
    }
    if (trimmed === '@*') {
      flushMain();
      inMultiStream = true;
      multiBuf = [];
      continue;
    }
    if (!trimmed || trimmed.startsWith('||') || SECTION_MARKER_RE.test(trimmed)) {
      flushMain();
      outBlocks.push(rawLine);
      continue;
    }
    if (trimmed.startsWith('@')) {
      flushMain();
      const inner = trimmed.slice(1).trimStart();
      const res = approximateSingleStream(inner, curBpm, curDiv, maxDiv);
      maxNoteOffsetMs = Math.max(maxNoteOffsetMs, res.maxOffsetMs);
      runsSimplified += res.runsSimplified;
      if (res.output.includes('\n')) {
        outBlocks.push(`@*\n${res.output}\n*@`);
      } else {
        outBlocks.push(`@${res.output}`);
      }
      continue;
    }
    mainBuf.push(rawLine);
  }

  if (inMultiStream && multiBuf.length > 0) {
    const res = approximateSingleStream(multiBuf.join('\n'), curBpm, curDiv, maxDiv);
    maxNoteOffsetMs = Math.max(maxNoteOffsetMs, res.maxOffsetMs);
    runsSimplified += res.runsSimplified;
    outBlocks.push(`@*\n${res.output}\n*@`);
  }
  flushMain();

  return {
    output: outBlocks.join('\n'),
    maxNoteOffsetMs,
    runsSimplified,
  };
}
