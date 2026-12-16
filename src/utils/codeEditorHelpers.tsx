import React from 'react';
import {
  AlphaIssue,
  AlphaSyntaxColorKind,
  computeAlphaCharColors,
} from '../core/alphaSyntax';

export function countTextLines(text: string): number {
  if (!text) return 1;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

export function computeGutterWidthPx(lineCount: number): number {
  const digits = Math.max(2, String(Math.max(1, lineCount)).length);
  return digits * 8 + 16;
}

/**
 * Emit a text segment into `nodes`, inserting a zero-width `<span className="code-ln" data-ln={N} />`
 * marker immediately after every newline so line numbers stay pixel-locked to logical lines even
 * when long lines soft-wrap onto multiple visual rows.
 */
export function pushSegmentWithLineNumbers(
  nodes: React.ReactNode[],
  slice: string,
  lineState: { num: number },
  keyPrefix: string,
  wrapChunk?: (chunk: string, chunkKey: string) => React.ReactNode
): void {
  if (!slice) return;
  let pos = 0;
  while (pos < slice.length) {
    const nl = slice.indexOf('\n', pos);
    if (nl === -1) {
      const part = slice.slice(pos);
      if (part) {
        nodes.push(wrapChunk ? wrapChunk(part, `${keyPrefix}-${pos}`) : part);
      }
      break;
    }
    const before = slice.slice(pos, nl);
    if (before) {
      nodes.push(wrapChunk ? wrapChunk(before, `${keyPrefix}-${pos}`) : before);
    }
    nodes.push('\n');
    lineState.num += 1;
    nodes.push(
      <span
        key={`ln-${lineState.num}`}
        className="code-ln"
        data-ln={lineState.num}
      />
    );
    pos = nl + 1;
  }
}

/**
 * Render MajdataViewAlpha syntax-colored backdrop with zero-width inline line number markers
 * for AQ & Chart Organizer source editors. Uses viewport windowing above 40,000 chars so
 * huge charts stay colored and 60fps smooth.
 */
export function renderAlphaSourceBackdropWithLines(
  text: string,
  windowColors?: { start: number; end: number; colors: AlphaSyntaxColorKind[] } | null
): React.ReactNode {
  const lineState = { num: 1 };
  const nodes: React.ReactNode[] = [
    <span key="ln-1" className="code-ln" data-ln={1} />,
  ];

  if (!text) return nodes;

  const colorsInfo =
    windowColors ??
    (text.length <= 40000
      ? { start: 0, end: text.length, colors: computeAlphaCharColors(text) }
      : null);

  if (!colorsInfo || colorsInfo.end <= colorsInfo.start) {
    pushSegmentWithLineNumbers(nodes, text, lineState, 'src-plain');
    if (text.endsWith('\n')) nodes.push('\n');
    return nodes;
  }

  const wStart = colorsInfo.start;
  const wEnd = Math.min(text.length, colorsInfo.end);
  const wLen = wEnd - wStart;
  const colors = colorsInfo.colors;

  if (wStart > 0) {
    pushSegmentWithLineNumbers(nodes, text.slice(0, wStart), lineState, 'src-pre');
  }

  let i = 0;
  while (i < wLen) {
    const kind = colors[i];
    let end = i + 1;
    while (end < wLen && colors[end] === kind) end++;
    const absStart = wStart + i;
    const slice = text.slice(absStart, wStart + end);
    if (kind === 'plain') {
      pushSegmentWithLineNumbers(nodes, slice, lineState, `sp-${absStart}`);
    } else {
      pushSegmentWithLineNumbers(
        nodes,
        slice,
        lineState,
        `sc-${absStart}`,
        (chunk, k) => (
          <span key={k} className={`alpha-syn-${kind}`}>
            {chunk}
          </span>
        )
      );
    }
    i = end;
  }

  if (wEnd < text.length) {
    pushSegmentWithLineNumbers(nodes, text.slice(wEnd), lineState, 'src-post');
  }

  if (text.endsWith('\n')) {
    nodes.push('\n');
  }

  return nodes;
}

/** Compute 1-based line number for a 0-based character offset in `text`. */
function lineNumberAtOffset(text: string, offset: number): number {
  const lim = Math.max(0, Math.min(text.length, offset));
  let line = 1;
  for (let i = 0; i < lim; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** Find [start, end] character offsets for a 1-based line number in `text`. */
function getLineCharRange(text: string, line1Based: number): { start: number; end: number } {
  const target = Math.max(1, Math.floor(line1Based));
  let curLine = 1;
  let lineStart = 0;
  for (let i = 0; i < text.length; i++) {
    if (curLine === target) {
      const nextNl = text.indexOf('\n', i);
      return { start: lineStart, end: nextNl === -1 ? text.length : nextNl };
    }
    if (text.charCodeAt(i) === 10) {
      curLine++;
      lineStart = i + 1;
    }
  }
  return { start: lineStart, end: text.length };
}

/**
 * Jump a `<textarea>` + synced backdrop directly to an `AlphaIssue` diagnostic:
 * focuses the textarea, selects the offending token/line, and centers it vertically
 * using the exact browser-measured `.code-ln` offsetTop (accurate even with soft wraps).
 */
export function jumpTextareaToIssue(
  textarea: HTMLTextAreaElement | null,
  backdrop: HTMLDivElement | null,
  text: string,
  issue: AlphaIssue,
  onAfterScroll?: (ta: HTMLTextAreaElement) => void
): void {
  if (!textarea) return;
  const len = text.length;
  let start = 0;
  let end = 0;

  if (typeof issue.charStart === 'number' && Number.isFinite(issue.charStart)) {
    start = Math.max(0, Math.min(len, issue.charStart));
    end =
      typeof issue.charEnd === 'number' && Number.isFinite(issue.charEnd)
        ? Math.max(start, Math.min(len, issue.charEnd))
        : start;
  } else if (typeof issue.line === 'number' && issue.line >= 1) {
    const r = getLineCharRange(text, issue.line);
    start = r.start;
    end = r.end;
  }

  const targetLine =
    typeof issue.line === 'number' && issue.line >= 1
      ? issue.line
      : lineNumberAtOffset(text, start);

  try {
    textarea.focus({ preventScroll: true });
  } catch {
    textarea.focus();
  }
  textarea.setSelectionRange(start, end);

  const lnEl = backdrop?.querySelector<HTMLElement>(`.code-ln[data-ln="${targetLine}"]`);
  if (lnEl && backdrop) {
    const desiredTop = Math.max(0, lnEl.offsetTop - textarea.clientHeight * 0.35);
    textarea.scrollTop = desiredTop;
    backdrop.scrollTop = textarea.scrollTop;
    backdrop.scrollLeft = textarea.scrollLeft;
  } else {
    const computed = window.getComputedStyle(textarea);
    const lineH = parseFloat(computed.lineHeight) || 20;
    textarea.scrollTop = Math.max(0, (targetLine - 1) * lineH - textarea.clientHeight * 0.35);
    if (backdrop) {
      backdrop.scrollTop = textarea.scrollTop;
      backdrop.scrollLeft = textarea.scrollLeft;
    }
  }

  onAfterScroll?.(textarea);
}
