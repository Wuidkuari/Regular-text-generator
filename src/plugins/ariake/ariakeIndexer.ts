/**
 * 冇明 / Λriake — In-Browser Maidata Folder Scanner & Index Generator.
 *
 * Scans local chart folders directly inside the 冇明 modal with configurable depth ('0'|'1'|'2'|'all').
 * - Reads `&inote_1..7=` strictly up to the first standalone uppercase `E`
 * - Preserves ALL empty `,` slots & `&first=` audio offset for 1:1 exact timestamps
 * - Records slide **launch time** (`hitTime + waitSec`) & charter name (`&des_N=` / `&des=`)
 * - Respects backtick `` ` `` pseudo-each grouping
 * - Preserves slide body Break `b` (including `1-5[4:1]b` -> `1-5b`) in matching keys so `1-5` != `1-5b`,
 *   while ignoring star-head-only modifiers (`?`, `!`, `x`, `$`, head `b`) for cross-chart matching
 */

import {
  parseSimaiSlideBranchTiming,
  sliceInoteUntilEndMarker,
  splitTopLevelDelim,
} from './ariakeGeometry';
import type {
  AriakeChartMeta,
  AriakeIndexData,
  AriakePatternEntry,
  AriakePatternOccurrence,
} from './ariakeIndexLoader';

export type AriakeScanDepthMode = '0' | '1' | '2' | 'all';

export interface AriakeDifficultyStyle {
  index: number;
  name: string;
  shortName: string;
  cssClass: string;
}

export const ARIAKE_DIFFICULTY_MAP: Record<number, AriakeDifficultyStyle> = {
  1: { index: 1, name: 'EASY', shortName: 'EASY', cssClass: 'diff-1' },
  2: { index: 2, name: 'BASIC', shortName: 'BASIC', cssClass: 'diff-2' },
  3: { index: 3, name: 'ADVANCED', shortName: 'ADV', cssClass: 'diff-3' },
  4: { index: 4, name: 'EXPERT', shortName: 'EXP', cssClass: 'diff-4' },
  5: { index: 5, name: 'MASTER', shortName: 'MAS', cssClass: 'diff-5' },
  6: { index: 6, name: 'RE:MASTER', shortName: 'Re:MAS', cssClass: 'diff-6' },
  7: { index: 7, name: 'U·TA·GE', shortName: '宴', cssClass: 'diff-7' },
};

export function getAriakeDifficultyMeta(diffIdx: number): AriakeDifficultyStyle {
  return (
    ARIAKE_DIFFICULTY_MAP[diffIdx] ?? {
      index: diffIdx,
      name: `LV${diffIdx}`,
      shortName: `LV${diffIdx}`,
      cssClass: 'diff-5',
    }
  );
}

export interface ScanSourceFile {
  relPathFromRoot: string;
  rootFolderName: string;
  readText: () => Promise<string>;
}

export interface ScanProgressInfo {
  phase: 'filtering' | 'scanning' | 'finalizing';
  processed: number;
  total: number;
  chartsFound: number;
  currentFile?: string;
}

export function filterFilesByScanDepth(
  files: FileList | File[],
  depthMode: AriakeScanDepthMode
): ScanSourceFile[] {
  const arr = Array.from(files);
  const selected: ScanSourceFile[] = [];

  for (const file of arr) {
    const rawRel = (
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    ).replace(/\\/g, '/');
    const parts = rawRel.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    const rootFolderName = parts.length > 1 ? parts[0] : '';
    const subParts = parts.length > 1 ? parts.slice(1) : parts;
    const depth = subParts.length - 1;
    const fileNameLower = subParts[subParts.length - 1].toLowerCase();

    if (depthMode === '0') {
      if (depth !== 0 || !fileNameLower.endsWith('.txt')) continue;
    } else if (depthMode === '1') {
      if (depth !== 1 || fileNameLower !== 'maidata.txt') continue;
    } else if (depthMode === '2') {
      if (depth !== 2 || fileNameLower !== 'maidata.txt') continue;
    } else {
      if (fileNameLower !== 'maidata.txt') continue;
    }

    selected.push({
      relPathFromRoot: subParts.join('/'),
      rootFolderName,
      readText: () => file.text(),
    });
  }

  return selected;
}

// =========================================================================
// Maidata Metadata & Slide Pattern Parsing
// =========================================================================

interface ParsedMaidataFile {
  rawTitle: string;
  artist: string;
  firstOffset: number;
  defaultDesigner: string;
  designers: Record<number, string>;
  levels: Record<number, string>;
  inotes: Record<number, string>;
}

function parseMaidataText(raw: string): ParsedMaidataFile {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n');
  let rawTitle = '';
  let artist = '';
  let firstOffset = 0;
  let defaultDesigner = '';
  const designers: Record<number, string> = {};
  const levels: Record<number, string> = {};
  const inotes: Record<number, string> = {};
  let currentInote: number | null = null;

  for (const line of lines) {
    if (line.startsWith('&')) {
      currentInote = null;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(1, eq).trim().toLowerCase();
      const val = line.slice(eq + 1);
      if (key === 'title') {
        rawTitle = val.trim();
      } else if (key === 'artist') {
        artist = val.trim();
      } else if (key === 'first') {
        const v = Number(val.trim());
        if (Number.isFinite(v)) firstOffset = v;
      } else if (key === 'des') {
        defaultDesigner = val.trim();
      } else if (/^des_[1-7]$/.test(key)) {
        designers[Number(key.slice(4))] = val.trim();
      } else if (/^lv_[1-7]$/.test(key)) {
        levels[Number(key.slice(3))] = val.trim();
      } else if (/^inote_[1-7]$/.test(key)) {
        const idx = Number(key.slice(6));
        currentInote = idx;
        inotes[idx] = val + '\n';
      }
    } else if (currentInote !== null) {
      inotes[currentInote] += line + '\n';
    }
  }

  return { rawTitle, artist, firstOffset, defaultDesigner, designers, levels, inotes };
}

function classifyTitleAndUtage(
  rawTitle: string,
  fallbackName: string,
  diffIdx: number
): {
  displayTitle: string;
  cleanBaseTitle: string;
  chartType: 'ST' | 'DX' | null;
  isUtage: boolean;
} {
  let title = rawTitle.trim() || fallbackName.trim();
  let chartType: 'ST' | 'DX' | null = null;
  let isUtage = diffIdx === 7;

  const checkStDx = (src: string): { ct: 'ST' | 'DX' | null; stripped: string } => {
    const pre = src.match(/^\[(ST|DX)\]\s*(.+)$/i);
    if (pre) return { ct: pre[1].toUpperCase() as 'ST' | 'DX', stripped: pre[2].trim() };
    const suf = src.match(/^(.+?)\s*\[(ST|DX)\]$/i);
    if (suf) return { ct: suf[2].toUpperCase() as 'ST' | 'DX', stripped: suf[1].trim() };
    return { ct: null, stripped: src };
  };

  const fromTitle = checkStDx(title);
  if (fromTitle.ct) {
    chartType = fromTitle.ct;
    title = fromTitle.stripped;
  } else {
    const fromFolder = checkStDx(fallbackName.trim());
    if (fromFolder.ct) chartType = fromFolder.ct;
  }

  const bracketPrefix = title.match(/^\[([^\]]+)\]\s*(\S[\s\S]*)$/);
  if (bracketPrefix) {
    if (!/^(ST|DX)$/i.test(bracketPrefix[1].trim())) isUtage = true;
  } else if (!rawTitle.trim()) {
    const folderBracket = fallbackName.trim().match(/^\[([^\]]+)\]\s*(\S[\s\S]*)$/);
    if (folderBracket && !/^(ST|DX)$/i.test(folderBracket[1].trim())) isUtage = true;
  }

  return {
    displayTitle: title,
    cleanBaseTitle: title,
    chartType,
    isUtage,
  };
}

const SLIDE_OP_GLOBAL_RE = /(?:pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/g;
const SLIDE_HEAD_AND_OP_RE =
  /^(?:[1-8]d?|[ABDE][1-8]|C[12]?)[bxhf$!?@m]*(?:pp|qq|rp|rq|<{2,}|>{2,}|[PQ][0-9]|[-^v<>pqszVw])/i;

interface AnalyzedSlideToken {
  /** Clean display code including body `b` (`1-5[4:1]b` -> `1-5b`), plus head flags ONLY when 0s launch */
  displayToken: string;
  /** Render code (preserves `[0##1:1]` + head flags ONLY when 0s launch, else clean slide body with `b`) */
  renderToken: string;
  /** Canonical matching token: slide path + body `b` ONLY (ignores star-head-only modifiers!) */
  canonicalToken: string;
  branchCount: number;
  hasFesBranch: boolean;
  waitSec: number;
}

function analyzeSlideToken(rawTok: string, curBpm: number): AnalyzedSlideToken | null {
  const noInherit = rawTok.replace(/~\[[^\]]*\]/g, '');
  if (!SLIDE_HEAD_AND_OP_RE.test(noInherit)) return null;

  const headM = noInherit.match(/^([1-8]d?|[ABDE][1-8]|C[12]?)([bxhf$!?@m]*)(.*)$/i);
  if (!headM) return null;
  const headKey = headM[1];
  const headFlags = headM[2];
  const rawBody = headM[3];

  const rawBranches = splitTopLevelDelim(rawBody, '*', false);
  if (rawBranches.length === 0) return null;

  let hasFesBranch = false;
  let firstWaitSec = 60 / Math.max(1, curBpm);
  let hasZeroWait = false;

  const displayBranches: string[] = [];
  const renderBranches: string[] = [];
  const canonicalBranches: string[] = [];

  for (let bi = 0; bi < rawBranches.length; bi++) {
    const brRaw = rawBranches[bi];
    const timing = parseSimaiSlideBranchTiming(brRaw, curBpm);
    if (bi === 0) {
      firstWaitSec = timing.waitSec;
    }
    const isZeroWaitBr = timing.waitSec <= 1e-4;
    if (isZeroWaitBr) hasZeroWait = true;

    // Strip `[...]` durations while catching `b` BOTH before and after `[...]` (`1-5[4:1]b` === `1-5b`)
    const noDurBr = brRaw.replace(/\[[^\]]*\]/g, '');
    const isBodyBreak = noDurBr.includes('b');
    const cleanGeom = noDurBr.replace(/[bxhf$!?@m]/g, '');
    const ops = cleanGeom.match(SLIDE_OP_GLOBAL_RE);
    if (!ops || ops.length === 0) continue;

    if (ops.length >= 2) hasFesBranch = true;

    const bodyWithBreak = isBodyBreak ? `${cleanGeom}b` : cleanGeom;
    displayBranches.push(bodyWithBreak);
    canonicalBranches.push(bodyWithBreak);
    renderBranches.push(isZeroWaitBr ? `${cleanGeom}[0##1:1]${isBodyBreak ? 'b' : ''}` : bodyWithBreak);
  }

  if (displayBranches.length === 0) return null;

  const cleanHeadFlags = headFlags.replace(/[hf@m]/g, '');
  // At slide launch time, star head is already gone UNLESS waitSec === 0!
  const displayHeadPrefix = hasZeroWait ? cleanHeadFlags : '';

  const displayToken = `${headKey}${displayHeadPrefix}${displayBranches.join('*')}`;
  const renderToken = `${headKey}${displayHeadPrefix}${renderBranches.join('*')}`;
  const canonicalToken = `${headKey}${canonicalBranches.slice().sort().join('*')}`;

  return {
    displayToken,
    renderToken,
    canonicalToken,
    branchCount: displayBranches.length,
    hasFesBranch,
    waitSec: firstWaitSec,
  };
}

interface ExtractedSlotSlide {
  slotIndex: number;
  /** Exact slide LAUNCH time in seconds (`firstOffset + hitTime + waitSec`) */
  launchTimeSec: number;
  canonicalKey: string;
  displayCode: string;
  renderCode: string;
  isEach: boolean;
  isFes: boolean;
}

function extractChartSlides(
  rawInote: string,
  firstOffset: number
): {
  chartHasFes: boolean;
  slots: ExtractedSlotSlide[];
} {
  const cleaned = sliceInoteUntilEndMarker(rawInote).replace(/@\*|\*@/g, '');
  // CRITICAL: keep empty comma slots so slotIndex & timestamps match maidata.txt 1:1!
  const rawSlots = splitTopLevelDelim(cleaned, ',', true);

  let curBpm = 120;
  let curDiv = 4;
  let curFixedSec: number | null = null;
  let curTimeSec = firstOffset;
  let chartHasFes = false;
  const slots: ExtractedSlotSlide[] = [];

  for (let idx = 0; idx < rawSlots.length; idx++) {
    let s = rawSlots[idx].replace(/[\r\n\t ]+/g, '');
    s = s.replace(/@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)/g, '');
    if (s.startsWith('@')) s = s.slice(1);

    while (true) {
      const bpmM = s.match(/^\(([0-9]*\.?[0-9]+)\)/);
      if (bpmM) {
        const v = Number(bpmM[1]);
        if (Number.isFinite(v) && v > 0) curBpm = v;
        s = s.slice(bpmM[0].length);
        continue;
      }
      const divM = s.match(/^\{(#?)([0-9]*\.?[0-9]+)\}/);
      if (divM) {
        const v = Number(divM[2]);
        if (Number.isFinite(v) && v > 0) {
          if (divM[1] === '#') curFixedSec = v;
          else {
            curFixedSec = null;
            curDiv = v;
          }
        }
        s = s.slice(divM[0].length);
        continue;
      }
      break;
    }

    s = s.replace(/\([0-9]*\.?[0-9]+\)/g, '').replace(/\{#?[0-9]*\.?[0-9]+\}/g, '');

    if (s && /[-^v<>pqszVwPQ]/.test(s)) {
      // Split by backtick `` ` `` FIRST so Each is evaluated strictly per pseudo-each group!
      const pseudoGroups = splitTopLevelDelim(s, '`', false);
      for (let gIdx = 0; gIdx < pseudoGroups.length; gIdx++) {
        const grp = pseudoGroups[gIdx];
        const groupTimeSec = curTimeSec + gIdx * (1 / 60);
        const toks = splitTopLevelDelim(grp, '/', false);
        const slideToks: AnalyzedSlideToken[] = [];
        let totalBranches = 0;
        let groupHasFes = false;

        for (const tok of toks) {
          const analyzed = analyzeSlideToken(tok, curBpm);
          if (!analyzed) continue;
          slideToks.push(analyzed);
          totalBranches += analyzed.branchCount;
          if (analyzed.hasFesBranch) groupHasFes = true;
        }

        if (groupHasFes) chartHasFes = true;

        if (slideToks.length > 0 && (totalBranches >= 2 || groupHasFes)) {
          const displayCode = slideToks.map((x) => x.displayToken).join('/');
          const renderCode = slideToks.map((x) => x.renderToken).join('/');
          const canonicalKey = slideToks
            .map((x) => x.canonicalToken)
            .sort()
            .join('/');
          const launchSec = groupTimeSec + slideToks[0].waitSec;

          slots.push({
            slotIndex: idx,
            launchTimeSec: Math.round(launchSec * 10) / 10,
            canonicalKey,
            displayCode,
            renderCode,
            isEach: totalBranches >= 2,
            isFes: groupHasFes,
          });
        }
      }
    }

    const stepSec = curFixedSec !== null ? curFixedSec : 240 / (curBpm * curDiv);
    curTimeSec += stepSec;
  }

  return { chartHasFes, slots };
}

export async function buildAriakeIndexFromSources(
  sources: ScanSourceFile[],
  onProgress?: (info: ScanProgressInfo) => void
): Promise<{
  index: AriakeIndexData;
  localChartTexts: Map<string, string>;
}> {
  const charts: AriakeChartMeta[] = [];
  const localChartTexts = new Map<string, string>();
  const patternMap = new Map<
    string,
    {
      k: string;
      d: string;
      r: string;
      e: 0 | 1;
      fes: 0 | 1;
      occ: AriakePatternOccurrence[];
      seenChartIds: Set<number>;
    }
  >();

  const titleChartTypes = new Map<string, Set<'ST' | 'DX'>>();

  const total = sources.length;
  for (let i = 0; i < total; i++) {
    const src = sources[i];
    if (onProgress && (i % 25 === 0 || i === total - 1)) {
      onProgress({
        phase: 'scanning',
        processed: i + 1,
        total,
        chartsFound: charts.length,
        currentFile: src.relPathFromRoot,
      });
      await new Promise((r) => setTimeout(r, 0));
    }

    let rawText: string;
    try {
      rawText = await src.readText();
    } catch {
      continue;
    }

    const parsed = parseMaidataText(rawText);
    const diffIndices = Object.keys(parsed.inotes)
      .map(Number)
      .filter((n) => n >= 1 && n <= 7)
      .sort((a, b) => a - b);

    if (diffIndices.length === 0) continue;

    const relParts = src.relPathFromRoot.split('/').filter(Boolean);
    const fallbackName =
      relParts.length >= 2
        ? relParts[relParts.length - 2]
        : relParts[0].replace(/\.txt$/i, '');

    const storedRelPath = src.relPathFromRoot.startsWith('Maidata/')
      ? src.relPathFromRoot
      : `Maidata/${src.relPathFromRoot}`;

    localChartTexts.set(storedRelPath, rawText);

    for (const di of diffIndices) {
      const inoteText = parsed.inotes[di];
      if (!inoteText || !inoteText.trim()) continue;

      const { chartHasFes, slots } = extractChartSlides(inoteText, parsed.firstOffset);
      const { displayTitle, cleanBaseTitle, chartType, isUtage } = classifyTitleAndUtage(
        parsed.rawTitle,
        fallbackName,
        di
      );

      if (chartType) {
        const keyLower = cleanBaseTitle.toLowerCase();
        let set = titleChartTypes.get(keyLower);
        if (!set) {
          set = new Set();
          titleChartTypes.set(keyLower, set);
        }
        set.add(chartType);
      }

      const diffMeta = getAriakeDifficultyMeta(di);
      const chartId = charts.length;
      const designer = (parsed.designers[di] || parsed.defaultDesigner || '').trim();
      const chartMeta: AriakeChartMeta = {
        id: chartId,
        f: chartHasFes ? 'Fes' : 'Standard',
        t: displayTitle,
        a: parsed.artist,
        de: designer,
        ct: chartType,
        bt: 0,
        d: diffMeta.name,
        di,
        lv: parsed.levels[di] ?? '',
        p: storedRelPath,
        fes: chartHasFes ? 1 : 0,
        u: isUtage ? 1 : 0,
      };
      charts.push(chartMeta);

      for (const sl of slots) {
        let entry = patternMap.get(sl.canonicalKey);
        if (!entry) {
          entry = {
            k: sl.canonicalKey,
            d: sl.displayCode,
            r: sl.renderCode,
            e: sl.isEach ? 1 : 0,
            fes: sl.isFes ? 1 : 0,
            occ: [],
            seenChartIds: new Set<number>(),
          };
          patternMap.set(sl.canonicalKey, entry);
        } else {
          if (sl.isEach) entry.e = 1;
          if (sl.isFes) entry.fes = 1;
        }

        if (!entry.seenChartIds.has(chartId)) {
          entry.seenChartIds.add(chartId);
          entry.occ.push({ c: chartId, s: sl.slotIndex, t: sl.launchTimeSec });
        }
      }
    }
  }

  onProgress?.({
    phase: 'finalizing',
    processed: total,
    total,
    chartsFound: charts.length,
  });

  for (const ch of charts) {
    if (ch.ct) {
      const set = titleChartTypes.get(ch.t.toLowerCase());
      if (set && set.has('ST') && set.has('DX')) {
        ch.bt = 1;
      }
    }
  }

  let standardChartCount = 0;
  let fesChartCount = 0;
  let utageChartCount = 0;
  for (const ch of charts) {
    if (ch.u === 1) utageChartCount++;
    if (ch.fes === 1) fesChartCount++;
    else standardChartCount++;
  }

  let standardEachCount = 0;
  let fesPatternCount = 0;
  const patterns: AriakePatternEntry[] = [];
  for (const entry of patternMap.values()) {
    if (entry.e === 1 && entry.fes === 0) standardEachCount++;
    if (entry.fes === 1) fesPatternCount++;
    patterns.push({
      k: entry.k,
      d: entry.d,
      r: entry.r,
      e: entry.e,
      fes: entry.fes,
      occ: entry.occ,
    });
  }

  const index: AriakeIndexData = {
    v: 3,
    generatedAt: new Date().toISOString(),
    stats: {
      chartCount: charts.length,
      standardChartCount,
      fesChartCount,
      utageChartCount,
      patternCount: patterns.length,
      standardEachCount,
      fesCount: fesPatternCount,
    },
    charts,
    patterns,
  };

  return { index, localChartTexts };
}
