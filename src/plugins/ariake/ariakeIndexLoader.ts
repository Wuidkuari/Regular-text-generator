/**
 * 冇明 / Λriake — External Chart Index (`public/ariake-charts/index.json`) & Chart Fetcher.
 *
 * Supports v3 index schema (with charter `de`, exact launch timestamps, break-aware slide keys,
 * highest-difficulty default chart selection, and Utage filter).
 */

import { getAriakeDifficultyMeta } from './ariakeIndexer';

export interface AriakeChartMeta {
  id: number;
  /** 'Standard' | 'Fes' */
  f: string;
  /** Clean display title */
  t: string;
  /** Artist */
  a: string;
  /** Charter / Note Designer (`&des_N=` or `&des=`) */
  de: string;
  /** 'ST' | 'DX' | null */
  ct: 'ST' | 'DX' | null;
  /** 1 if the same song title has BOTH ST and DX charts in the library */
  bt: 0 | 1;
  /** Difficulty label ('EASY' | 'BASIC' | 'ADVANCED' | 'EXPERT' | 'MASTER' | 'RE:MASTER' | 'U·TA·GE') */
  d: string;
  /** Difficulty index (1..7) */
  di: number;
  /** Level string (e.g. '14', '14+', '14.7', '音') */
  lv: string;
  /** Relative path under `ariake-charts/` */
  p: string;
  /** 1 if this chart difficulty contains >= 1 Fes concatenated slide, else 0 */
  fes?: 0 | 1;
  /** 1 if Utage chart, else 0 */
  u?: 0 | 1;
}

export interface AriakePatternOccurrence {
  c: number;
  s: number;
  /** Exact slide launch timestamp in seconds */
  t: number;
}

export interface AriakePatternEntry {
  k: string;
  d: string;
  r: string;
  e: 0 | 1;
  fes: 0 | 1;
  occ: AriakePatternOccurrence[];
}

export interface AriakeIndexData {
  v: number;
  generatedAt: string;
  stats: {
    chartCount: number;
    standardChartCount?: number;
    fesChartCount?: number;
    utageChartCount?: number;
    patternCount: number;
    standardEachCount: number;
    fesCount: number;
  };
  charts: AriakeChartMeta[];
  patterns: AriakePatternEntry[];
}

interface CompactIndexWire {
  v?: number;
  generatedAt?: string;
  stats?: AriakeIndexData['stats'];
  charts: Array<Partial<AriakeChartMeta>>;
  patterns: Array<{
    k: string;
    d: string;
    r?: string;
    e: 0 | 1;
    fes: 0 | 1;
    occ: Array<AriakePatternOccurrence | [number, number, number]>;
  }>;
}

let cachedIndex: AriakeIndexData | null = null;
const chartTextCache = new Map<string, string>();
const localUploadedCharts = new Map<string, string>();

export function isChartFes(chart: AriakeChartMeta): boolean {
  if (chart.fes !== undefined) return chart.fes === 1;
  return chart.f === 'Fes';
}

export function isChartUtage(chart: AriakeChartMeta): boolean {
  if (chart.u !== undefined) return chart.u === 1;
  return chart.di === 7;
}

/**
 * Parse numeric chart difficulty rank according to maimai convention:
 * - Empty, non-numeric, Utage kanji, or contains `?` (e.g. `12+?`, `14?`) -> `0`
 * - Ignores decimal precision except `.6~.9` which counts as `+` (same as explicit `+`)
 * - Same integer with `+` ranks strictly above without `+` (`base * 2 + (hasPlus ? 1 : 0)`)
 */
export function parseChartLevelRank(lv: string | undefined | null): number {
  if (!lv) return 0;
  const s = lv.trim();
  if (!s || s.includes('?')) return 0;
  const m = s.match(/^(\d+)(?:\.(\d+))?(\+)?$/);
  if (!m) return 0;
  const base = Number(m[1]);
  if (!Number.isFinite(base) || base <= 0) return 0;
  const fracFirstDigit = m[2] !== undefined ? Number(m[2][0]) : -1;
  const hasPlus = Boolean(m[3]) || fracFirstDigit >= 6;
  return base * 2 + (hasPlus ? 1 : 0);
}

export function formatAriakeChartTitle(chart: AriakeChartMeta): string {
  const prefix = chart.bt === 1 && chart.ct ? `[${chart.ct}] ` : '';
  return `${prefix}${chart.t}`;
}

export function formatAriakeChartLabel(chart: AriakeChartMeta): string {
  const diffName = getAriakeDifficultyMeta(chart.di).name || chart.d;
  return `${formatAriakeChartTitle(chart)} (${diffName})`;
}

export function serializeAriakeIndexCompact(data: AriakeIndexData): string {
  const compactCharts = data.charts.map((c) => {
    const out: Record<string, unknown> = {
      id: c.id,
      t: c.t,
      di: c.di,
      p: c.p,
    };
    if (c.a) out.a = c.a;
    if (c.de) out.de = c.de;
    if (c.ct) out.ct = c.ct;
    if (c.bt) out.bt = 1;
    if (c.lv) out.lv = c.lv;
    if (c.fes === 1 || c.f === 'Fes') out.fes = 1;
    if (c.u === 1 || c.di === 7) out.u = 1;
    return out;
  });

  const compactPatterns = data.patterns.map((p) => {
    const out: Record<string, unknown> = {
      k: p.k,
      d: p.d,
      e: p.e,
      fes: p.fes,
      occ: p.occ.map((o) => [o.c, o.s, o.t]),
    };
    if (p.r && p.r !== p.d) out.r = p.r;
    return out;
  });

  return JSON.stringify({
    v: 3,
    generatedAt: data.generatedAt,
    stats: data.stats,
    charts: compactCharts,
    patterns: compactPatterns,
  });
}

export function normalizeAriakeIndex(raw: unknown): AriakeIndexData | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as CompactIndexWire;
  if (!Array.isArray(w.charts) || !Array.isArray(w.patterns)) return null;

  const charts: AriakeChartMeta[] = w.charts.map((c, idx) => {
    const di = typeof c.di === 'number' ? c.di : 5;
    const isFes: 0 | 1 = c.fes === 1 || c.f === 'Fes' ? 1 : 0;
    const isUtage: 0 | 1 = c.u === 1 || di === 7 ? 1 : 0;
    const diffMeta = getAriakeDifficultyMeta(di);
    return {
      id: typeof c.id === 'number' ? c.id : idx,
      f: isFes ? 'Fes' : 'Standard',
      t: c.t ?? '',
      a: c.a ?? '',
      de: c.de ?? '',
      ct: c.ct ?? null,
      bt: c.bt === 1 ? 1 : 0,
      d: diffMeta.name,
      di,
      lv: c.lv ?? '',
      p: c.p ?? '',
      fes: isFes,
      u: isUtage,
    };
  });

  const patterns: AriakePatternEntry[] = w.patterns.map((p) => ({
    k: p.k,
    d: p.d,
    r: p.r || p.d,
    e: p.e ? 1 : 0,
    fes: p.fes ? 1 : 0,
    occ: (p.occ ?? []).map((o) =>
      Array.isArray(o)
        ? { c: o[0], s: o[1], t: o[2] }
        : { c: o.c, s: o.s, t: o.t }
    ),
  }));

  let standardChartCount = 0;
  let fesChartCount = 0;
  let utageChartCount = 0;
  for (const ch of charts) {
    if (ch.u === 1) utageChartCount++;
    if (ch.fes === 1) fesChartCount++;
    else standardChartCount++;
  }

  let standardEachCount = 0;
  let fesCount = 0;
  for (const pat of patterns) {
    if (pat.e === 1 && pat.fes === 0) standardEachCount++;
    if (pat.fes === 1) fesCount++;
  }

  return {
    v: w.v ?? 3,
    generatedAt: w.generatedAt ?? '',
    stats: {
      chartCount: charts.length,
      standardChartCount,
      fesChartCount,
      utageChartCount,
      patternCount: patterns.length,
      standardEachCount,
      fesCount,
    },
    charts,
    patterns,
  };
}

export function setManualAriakeIndex(
  data: AriakeIndexData,
  localTexts?: Map<string, string>
): void {
  cachedIndex = data;
  if (localTexts) {
    for (const [k, v] of localTexts.entries()) {
      localUploadedCharts.set(k.replace(/\\/g, '/'), v);
    }
  }
}

export function registerLocalChartFile(relPath: string, content: string): void {
  localUploadedCharts.set(relPath.replace(/\\/g, '/'), content);
}

function resolveChartsUrl(relPath: string): string {
  const cleanRel = relPath
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `./ariake-charts/${cleanRel}`;
}

export async function loadAriakeIndex(forceReload = false): Promise<
  | { ok: true; data: AriakeIndexData }
  | { ok: false; error: string }
> {
  if (cachedIndex && !forceReload) {
    return { ok: true, data: cachedIndex };
  }
  try {
    const res = await fetch(resolveChartsUrl('index.json'), { cache: 'no-cache' });
    if (!res.ok) {
      return {
        ok: false,
        error: `无法加载谱面索引（HTTP ${res.status}），可在「索引工具」中扫描本地谱面文件夹生成`,
      };
    }
    const raw = await res.json();
    const normalized = normalizeAriakeIndex(raw);
    if (!normalized) {
      return { ok: false, error: '谱面索引 index.json 格式无效' };
    }
    cachedIndex = normalized;
    return { ok: true, data: cachedIndex };
  } catch {
    return {
      ok: false,
      error:
        '当前环境无法自动读取外部谱面索引（如直接双击打开本地 HTML），可切换到「索引工具」扫描本地谱面文件夹或导入 index.json',
    };
  }
}

export async function fetchAriakeChartText(relPath: string): Promise<string | null> {
  const norm = relPath.replace(/\\/g, '/');
  if (localUploadedCharts.has(norm)) return localUploadedCharts.get(norm)!;
  if (chartTextCache.has(norm)) return chartTextCache.get(norm)!;
  try {
    const res = await fetch(resolveChartsUrl(norm));
    if (!res.ok) return null;
    const text = await res.text();
    chartTextCache.set(norm, text);
    return text;
  } catch {
    return null;
  }
}

export interface PickedAriakeResult {
  pattern: AriakePatternEntry;
  occurrence: AriakePatternOccurrence;
  chart: AriakeChartMeta;
  allOccurrences: Array<{ occurrence: AriakePatternOccurrence; chart: AriakeChartMeta }>;
  usedFallbackPool?: boolean;
}

function sortOccurrencesByLevelDesc(
  items: Array<{ occurrence: AriakePatternOccurrence; chart: AriakeChartMeta }>
): Array<{ occurrence: AriakePatternOccurrence; chart: AriakeChartMeta }> {
  return items.slice().sort((a, b) => {
    const rankDiff = parseChartLevelRank(b.chart.lv) - parseChartLevelRank(a.chart.lv);
    if (rankDiff !== 0) return rankDiff;
    return b.chart.di - a.chart.di;
  });
}

/**
 * Randomly pick a chart & slide pattern, then among all matching charts (after Utage filter),
 * default-display a random chart tied for the HIGHEST numeric difficulty rank!
 */
export function pickRandomAriakeSlide(
  index: AriakeIndexData,
  mode: 'standard' | 'fes',
  includeUtage = false,
  allowFallbackWhenEmpty = false
): PickedAriakeResult | null {
  const collectCandidates = (strictChartClass: boolean) => {
    const list: Array<{
      pattern: AriakePatternEntry;
      occ: AriakePatternOccurrence;
      chart: AriakeChartMeta;
    }> = [];
    for (const pat of index.patterns) {
      if (mode === 'standard') {
        if (pat.e !== 1 || pat.fes !== 0) continue;
      } else {
        if (pat.fes !== 1) continue;
      }
      for (const occ of pat.occ) {
        const chart = index.charts[occ.c];
        if (!chart) continue;
        if (!includeUtage && isChartUtage(chart)) continue;
        if (strictChartClass) {
          if (mode === 'standard' && isChartFes(chart)) continue;
          if (mode === 'fes' && !isChartFes(chart)) continue;
        }
        list.push({ pattern: pat, occ, chart });
      }
    }
    return list;
  };

  let candidates = collectCandidates(true);
  let usedFallbackPool = false;
  if (candidates.length === 0 && allowFallbackWhenEmpty) {
    candidates = collectCandidates(false);
    usedFallbackPool = candidates.length > 0;
  }
  if (candidates.length === 0) return null;

  // Weight uniformly by chart so every chart has fair representation
  const byChart = new Map<number, typeof candidates>();
  for (const item of candidates) {
    const arr = byChart.get(item.chart.id);
    if (arr) arr.push(item);
    else byChart.set(item.chart.id, [item]);
  }
  const chartGroups = Array.from(byChart.values());
  const chosenGroup = chartGroups[Math.floor(Math.random() * chartGroups.length)];
  const seedPick = chosenGroup[Math.floor(Math.random() * chosenGroup.length)];

  const rawOccurrences = seedPick.pattern.occ
    .map((o) => ({ occurrence: o, chart: index.charts[o.c] }))
    .filter((x): x is { occurrence: AriakePatternOccurrence; chart: AriakeChartMeta } => {
      if (!x.chart) return false;
      if (!includeUtage && isChartUtage(x.chart)) return false;
      return true;
    });

  const allOccurrences = sortOccurrencesByLevelDesc(rawOccurrences);

  // Pick randomly among all matching charts tied for the HIGHEST difficulty rank!
  let chosenDefault = { occurrence: seedPick.occ, chart: seedPick.chart };
  if (allOccurrences.length > 0) {
    const maxRank = parseChartLevelRank(allOccurrences[0].chart.lv);
    const highestTied = allOccurrences.filter(
      (x) => parseChartLevelRank(x.chart.lv) === maxRank
    );
    if (highestTied.length > 0) {
      chosenDefault = highestTied[Math.floor(Math.random() * highestTied.length)];
    }
  }

  return {
    pattern: seedPick.pattern,
    occurrence: chosenDefault.occurrence,
    chart: chosenDefault.chart,
    allOccurrences,
    usedFallbackPool,
  };
}

export function findMatchingChartsByKey(
  index: AriakeIndexData | null,
  canonicalKey: string,
  includeUtage = false
): {
  pattern: AriakePatternEntry;
  matches: Array<{ occurrence: AriakePatternOccurrence; chart: AriakeChartMeta }>;
} | null {
  if (!index || !canonicalKey) return null;
  const pat = index.patterns.find((p) => p.k === canonicalKey);
  if (!pat) return null;
  const rawMatches = pat.occ
    .map((o) => ({ occurrence: o, chart: index.charts[o.c] }))
    .filter((x): x is { occurrence: AriakePatternOccurrence; chart: AriakeChartMeta } => {
      if (!x.chart) return false;
      if (!includeUtage && isChartUtage(x.chart)) return false;
      return true;
    });
  const matches = sortOccurrencesByLevelDesc(rawMatches);
  return matches.length > 0 ? { pattern: pat, matches } : null;
}
