/**
 * Selective Note & Attribute Filter for "一键整理谱面 -> 仅保留特效" (Item 8).
 *
 * Supports removing all notes OR filtering by combinations of note categories
 * (tap / hold / star / slide / touch / touchhold / blockarea) and attributes
 * (each / break / ex / mine / firework / dzone), including accurate Star <-> Slide
 * splitting (`1-5[1:1]` minus star -> `1?-5[1:1]`, minus slide -> `1$$`).
 */

import { findKnownAlphaTagEnd } from './alphaSyntax';

export type OrganizeNoteCategory =
  | 'tap'
  | 'hold'
  | 'star'
  | 'slide'
  | 'touch'
  | 'touchhold'
  | 'blockarea';

export type OrganizeNoteAttr =
  | 'each'
  | 'break'
  | 'ex'
  | 'mine'
  | 'firework'
  | 'dzone';

export const ORGANIZE_NOTE_CATEGORY_OPTIONS: ReadonlyArray<{
  id: OrganizeNoteCategory;
  label: string;
}> = [
  { id: 'tap', label: 'Tap' },
  { id: 'hold', label: 'Hold' },
  { id: 'star', label: 'Star(星星头)' },
  { id: 'slide', label: 'Slide(星星轨迹)' },
  { id: 'touch', label: 'Touch' },
  { id: 'touchhold', label: 'TouchHold' },
  { id: 'blockarea', label: '噪域' },
];

export const ORGANIZE_NOTE_ATTR_OPTIONS: ReadonlyArray<{
  id: OrganizeNoteAttr;
  label: string;
}> = [
  { id: 'each', label: '双押' },
  { id: 'break', label: '绝赞(b)' },
  { id: 'ex', label: '保护套(x)' },
  { id: 'mine', label: '地雷(m)' },
  { id: 'firework', label: '烟花(f)' },
  { id: 'dzone', label: 'D区(d)' },
];

const SECTION_MARKER_RE = /^@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/;

function stripBalancedBorrowForInspect(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === '~') {
      if (i + 1 < raw.length && raw[i + 1] === '[') {
        let depth = 0;
        let close = -1;
        for (let k = i + 1; k < raw.length; k++) {
          if (raw[k] === '[') depth++;
          else if (raw[k] === ']') {
            depth--;
            if (depth === 0) {
              close = k;
              break;
            }
          }
        }
        if (close !== -1) {
          i = close + 1;
          continue;
        }
      } else {
        const m = raw.slice(i).match(/^~(?:[ABDE][1-8]|C[12]?|[1-8]d?)(?:\([+-]?\d+(?:\.\d+)?\))?/);
        if (m) {
          i += m[0].length;
          continue;
        }
      }
    }
    out += raw[i];
    i++;
  }
  return out;
}

interface ParsedNoteUnit {
  raw: string;
  clean: string;
  kind:
    | 'tap'
    | 'hold'
    | 'star_tap'
    | 'star_slide'
    | 'headless_slide'
    | 'touch'
    | 'touchhold'
    | 'blockarea'
    | 'other';
  /** For star_slide / headless_slide: leading digit + head mods + slide tail */
  headDigit?: string;
  headMods?: string;
  slideTail?: string;
  attrs: Set<OrganizeNoteAttr>;
  /** Slide-specific break (b on slide track after path) vs head break */
  headBreak?: boolean;
  slideBreak?: boolean;
}

function classifySingleNoteToken(raw: string, isEachSlot: boolean): ParsedNoteUnit {
  const trimmed = raw.trim();
  const clean = stripBalancedBorrowForInspect(trimmed);
  const attrs = new Set<OrganizeNoteAttr>();
  if (isEachSlot) attrs.add('each');

  if (!clean || clean === 'E') {
    return { raw: trimmed, clean, kind: 'other', attrs };
  }

  // NoiseZone `XA1[4:1]`
  if (/^X(?:[ABDE][1-8]|C[12]?)\[[^\]]+\]$/.test(clean)) {
    return { raw: trimmed, clean, kind: 'blockarea', attrs };
  }

  // Touch / TouchHold / TouchMine
  const touchM = clean.match(/^([ABDE][1-8]|C[12]?)([fhm\[\]0-9:.#]*)$/);
  if (touchM) {
    const rest = touchM[2];
    const isHold = rest.includes('h');
    if (rest.includes('f')) attrs.add('firework');
    if (rest.includes('m')) attrs.add('mine');
    return {
      raw: trimmed,
      clean,
      kind: isHold ? 'touchhold' : 'touch',
      attrs,
    };
  }

  // Ring Button Note (Tap / Hold / StarTap / Star+Slide / HeadlessSlide)
  // Extract head + optional hold bracket + optional slide tail
  const btnM = clean.match(
    /^([1-8])([bxhf$!?@md]*)(?:\[([^\]]+)\]([bxhf$!?@md]*))?(.*)$/
  );
  if (!btnM) {
    return { raw: trimmed, clean, kind: 'other', attrs };
  }

  const headDigit = btnM[1];
  const headModsPre = btnM[2] ?? '';
  const headBracket = btnM[3] ?? '';
  const headModsPost = btnM[4] ?? '';
  const headMods = headModsPre + headModsPost;
  const tail = btnM[5] ?? '';

  const hasSlidePath = /^(?:pp|qq|[-^v<>pqszVw])/.test(tail);
  const tailWithoutBrackets = tail.replace(/\[[^\]]*\]/g, '');
  const headBreak = headMods.includes('b');
  const slideBreak = hasSlidePath && tailWithoutBrackets.includes('b');

  if (headBreak || slideBreak) attrs.add('break');
  if (headMods.includes('x') || tailWithoutBrackets.includes('x')) attrs.add('ex');
  if (headMods.includes('m') || tailWithoutBrackets.includes('m')) attrs.add('mine');
  if (headMods.includes('f')) attrs.add('firework');
  if (headMods.includes('d') || tailWithoutBrackets.includes('d')) attrs.add('dzone');

  if (hasSlidePath) {
    // Also find exact slideTail inside `trimmed` (preserving any `~[...]` attached to slide)
    const isHeadless = headMods.includes('?') || headMods.includes('!');
    // Re-extract slideTail from original `trimmed` after the head digit + head mods/hold-bracket
    const rawHeadM = trimmed.match(
      /^([1-8])(?:~\[[^\]]*\]|~(?:[ABDE][1-8]|C[12]?|[1-8]d?)(?:\([+-]?\d+(?:\.\d+)?\))?|[bxhf$!?@md])*(?:\[[^\]]+\][bxhf$!?@md]*)?/
    );
    const rawSlideTail = rawHeadM ? trimmed.slice(rawHeadM[0].length) : tail;
    return {
      raw: trimmed,
      clean,
      kind: isHeadless ? 'headless_slide' : 'star_slide',
      headDigit,
      headMods,
      slideTail: rawSlideTail,
      attrs,
      headBreak,
      slideBreak,
    };
  }

  if (headMods.includes('$')) {
    return {
      raw: trimmed,
      clean,
      kind: 'star_tap',
      headDigit,
      headMods,
      attrs,
      headBreak,
    };
  }

  if (headMods.includes('h') || headBracket) {
    return {
      raw: trimmed,
      clean,
      kind: 'hold',
      headDigit,
      headMods,
      attrs,
      headBreak,
    };
  }

  return {
    raw: trimmed,
    clean,
    kind: 'tap',
    headDigit,
    headMods,
    attrs,
    headBreak,
  };
}

/** Expand shorthand multi-tap tokens like `12` or `135` into individual tap tokens `['1','2']` */
function expandEachTokens(rawNotesStr: string): { tokens: string[]; isEach: boolean } {
  const rawParts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawNotesStr.length; i++) {
    const ch = rawNotesStr[i];
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    else if ((ch === '/' || ch === '`') && depth === 0) {
      rawParts.push(rawNotesStr.slice(start, i).trim());
      start = i + 1;
    }
  }
  rawParts.push(rawNotesStr.slice(start).trim());

  const tokens: string[] = [];
  for (const part of rawParts) {
    if (!part) continue;
    if (/^[1-8]{2,8}$/.test(part)) {
      for (const d of part) tokens.push(d);
    } else {
      tokens.push(part);
    }
  }
  return { tokens, isEach: tokens.length >= 2 };
}

function attrsMatch(unitAttrs: Set<OrganizeNoteAttr>, reqAttrs: Set<OrganizeNoteAttr>): boolean {
  for (const a of reqAttrs) {
    if (!unitAttrs.has(a)) return false;
  }
  return true;
}

/**
 * Transform one note token according to selected categories & attributes.
 * Returns `null` if the note should be completely removed, or the transformed token string to keep.
 */
function filterSingleNote(
  unit: ParsedNoteUnit,
  catSet: Set<OrganizeNoteCategory>,
  attrSet: Set<OrganizeNoteAttr>
): string | null {
  if (unit.kind === 'other') return unit.raw;

  const hasCatFilter = catSet.size > 0;
  const hasAttrFilter = attrSet.size > 0;
  if (!hasCatFilter && !hasAttrFilter) return unit.raw;

  // Attribute-only filter (no category chosen -> remove any note possessing ALL selected attributes)
  if (!hasCatFilter) {
    return attrsMatch(unit.attrs, attrSet) ? null : unit.raw;
  }

  // Category filter (+ optional attribute filter)
  const wantStar = catSet.has('star');
  const wantSlide = catSet.has('slide');

  if (unit.kind === 'star_slide') {
    if (wantStar && wantSlide) {
      return attrsMatch(unit.attrs, attrSet) ? null : unit.raw;
    }
    if (wantStar && !wantSlide) {
      // Check attributes against the Star head (e.g. break on head or each)
      const headAttrs = new Set<OrganizeNoteAttr>();
      if (unit.attrs.has('each')) headAttrs.add('each');
      if (unit.headBreak) headAttrs.add('break');
      if (unit.headMods?.includes('x')) headAttrs.add('ex');
      if (unit.headMods?.includes('m')) headAttrs.add('mine');
      if (unit.headMods?.includes('f')) headAttrs.add('firework');
      if (unit.headMods?.includes('d')) headAttrs.add('dzone');
      if (!attrsMatch(headAttrs, attrSet)) return unit.raw;

      // Convert `1-5[1:1]` / `1b-5[1:1]` / `1$-5[1:1]` / `1d-5[1:1]` -> headless `1?-5[1:1]` (or `1d?-5[1:1]`)
      const keepD = unit.headMods?.includes('d') ? 'd' : '';
      return `${unit.headDigit ?? ''}${keepD}?${unit.slideTail ?? ''}`;
    }
    if (wantSlide && !wantStar) {
      // Check attributes against slide (including slideBreak / each / general attrs)
      const slideAttrs = new Set<OrganizeNoteAttr>(unit.attrs);
      if (attrSet.has('break') && !unit.slideBreak && !unit.headBreak) return unit.raw;
      if (!attrsMatch(slideAttrs, attrSet)) return unit.raw;

      // Convert `1-5[1:1]` -> spinning star tap `1$$` (preserving head modifiers except h/?/!/@/$)
      const keptMods = (unit.headMods ?? '').replace(/[h?!@$]/g, '');
      return `${unit.headDigit ?? ''}${keptMods}$$`;
    }
    // Neither star nor slide selected: if user selected 'hold' and head had 'h' (rare hold-star), keep intact
    return unit.raw;
  }

  if (unit.kind === 'headless_slide') {
    if (wantSlide && attrsMatch(unit.attrs, attrSet)) return null;
    return unit.raw;
  }

  if (unit.kind === 'star_tap') {
    if (wantStar && attrsMatch(unit.attrs, attrSet)) return null;
    return unit.raw;
  }

  if (
    (unit.kind === 'tap' && catSet.has('tap')) ||
    (unit.kind === 'hold' && catSet.has('hold')) ||
    (unit.kind === 'touch' && catSet.has('touch')) ||
    (unit.kind === 'touchhold' && catSet.has('touchhold')) ||
    (unit.kind === 'blockarea' && catSet.has('blockarea'))
  ) {
    return attrsMatch(unit.attrs, attrSet) ? null : unit.raw;
  }

  return unit.raw;
}

/**
 * Filter notes selectively across the entire chart while preserving ALL Alpha effects,
 * BPM `(120)`, subdivisions `{8}`, comments (`||`, `|*...*|`), stream markers (`@`, `@*`, `*@`),
 * section color markers (`@HEX`, `@NULL`), commas, and newlines.
 */
export function filterChartNotesSelective(
  source: string,
  selectedCategories: OrganizeNoteCategory[],
  selectedAttrs: OrganizeNoteAttr[]
): { output: string; affectedCount: number } {
  const text = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const catSet = new Set(selectedCategories);
  const attrSet = new Set(selectedAttrs);
  let affectedCount = 0;

  // Process top-level comma-delimited slots while preserving non-note tokens verbatim
  const len = text.length;
  let out = '';
  let slotStart = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let i = 0;

  const processSlotChunk = (chunk: string): string => {
    // Split chunk into ordered structural pieces (comments, tags, markers, newlines) vs note text
    interface SlotPiece {
      kind: 'keep' | 'note_text';
      value: string;
    }
    const pieces: SlotPiece[] = [];
    let p = 0;
    let noteBuf = '';
    const flushNoteBuf = () => {
      if (noteBuf) {
        pieces.push({ kind: 'note_text', value: noteBuf });
        noteBuf = '';
      }
    };

    while (p < chunk.length) {
      const ch = chunk[p];
      if (ch === '|' && chunk[p + 1] === '*') {
        flushNoteBuf();
        const end = chunk.indexOf('*|', p + 2);
        const stop = end === -1 ? chunk.length : end + 2;
        pieces.push({ kind: 'keep', value: chunk.slice(p, stop) });
        p = stop;
        continue;
      }
      if (ch === '|' && chunk[p + 1] === '|') {
        flushNoteBuf();
        const nl = chunk.indexOf('\n', p + 2);
        const stop = nl === -1 ? chunk.length : nl;
        pieces.push({ kind: 'keep', value: chunk.slice(p, stop) });
        p = stop;
        continue;
      }
      if (ch === '\n') {
        flushNoteBuf();
        pieces.push({ kind: 'keep', value: '\n' });
        p++;
        continue;
      }
      if (ch === '@' && chunk[p + 1] === '*') {
        flushNoteBuf();
        pieces.push({ kind: 'keep', value: '@*' });
        p += 2;
        continue;
      }
      if (ch === '*' && chunk[p + 1] === '@') {
        flushNoteBuf();
        pieces.push({ kind: 'keep', value: '*@' });
        p += 2;
        continue;
      }
      if (ch === '@') {
        const secM = chunk.slice(p).match(SECTION_MARKER_RE);
        if (secM) {
          flushNoteBuf();
          pieces.push({ kind: 'keep', value: secM[0] });
          p += secM[0].length;
          continue;
        }
        // Leading stream marker `@` (only at line start / after whitespace, NOT slide modifier `1@-5`)
        const prevCh = p > 0 ? chunk[p - 1] : '\n';
        if (prevCh === '\n' || prevCh === ' ' || prevCh === '\t') {
          flushNoteBuf();
          pieces.push({ kind: 'keep', value: '@' });
          p++;
          continue;
        }
      }
      if (ch === '(') {
        const close = chunk.indexOf(')', p + 1);
        if (close !== -1 && (noteBuf.trim() === '' || !noteBuf.includes('~'))) {
          flushNoteBuf();
          pieces.push({ kind: 'keep', value: chunk.slice(p, close + 1) });
          p = close + 1;
          continue;
        }
      }
      if (ch === '{') {
        const close = chunk.indexOf('}', p + 1);
        if (close !== -1) {
          flushNoteBuf();
          pieces.push({ kind: 'keep', value: chunk.slice(p, close + 1) });
          p = close + 1;
          continue;
        }
      }
      if (ch === '<') {
        const close = findKnownAlphaTagEnd(chunk, p);
        if (close !== -1) {
          flushNoteBuf();
          pieces.push({ kind: 'keep', value: chunk.slice(p, close + 1) });
          p = close + 1;
          continue;
        }
      }
      noteBuf += ch;
      p++;
    }
    flushNoteBuf();

    // Gather all note text pieces in this slot (joined across multiline `/` continuations)
    const notePieceIndices: number[] = [];
    let combinedNoteText = '';
    pieces.forEach((pc, idx) => {
      if (pc.kind === 'note_text' && pc.value.trim()) {
        notePieceIndices.push(idx);
        combinedNoteText += pc.value.trim();
      }
    });

    if (notePieceIndices.length === 0) return chunk;

    const { tokens, isEach } = expandEachTokens(combinedNoteText);
    if (tokens.length === 0) return chunk;

    let changed = false;
    const keptTokens: string[] = [];
    for (const tok of tokens) {
      const unit = classifySingleNoteToken(tok, isEach);
      const nextTok = filterSingleNote(unit, catSet, attrSet);
      if (nextTok !== unit.raw) {
        changed = true;
        affectedCount++;
      }
      if (nextTok !== null) {
        keptTokens.push(nextTok);
      }
    }

    if (!changed) return chunk;

    // Reconstruct slot preserving all keep pieces; place surviving notes at the first note piece
    let placed = false;
    let rebuilt = '';
    for (let idx = 0; idx < pieces.length; idx++) {
      const pc = pieces[idx];
      if (pc.kind === 'keep') {
        rebuilt += pc.value;
      } else if (pc.value.trim()) {
        if (!placed && keptTokens.length > 0) {
          rebuilt += keptTokens.join('/');
          placed = true;
        }
      } else {
        rebuilt += pc.value;
      }
    }
    return rebuilt;
  };

  while (i < len) {
    const ch = text[i];
    if (ch === '|' && text[i + 1] === '*') {
      const end = text.indexOf('*|', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
    }
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === ',' && paren === 0 && bracket === 0 && brace === 0) {
      out += processSlotChunk(text.slice(slotStart, i)) + ',';
      slotStart = i + 1;
    }
    i++;
  }
  if (slotStart < len) {
    out += processSlotChunk(text.slice(slotStart));
  }

  return { output: out, affectedCount };
}
