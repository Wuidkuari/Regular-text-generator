/**
 * Multi-Layer Local Storage Engine (Regular Text Generator)
 *
 * Solves the 5 MB `localStorage` quota ceiling cleanly across GitHub Pages, local HTTP,
 * and PyWebView desktop EXE:
 * 1. Small instant-boot settings (< 2 KB: theme, sound, username, retention mode, auto-save,
 *    lightweight user habits) live in `localStorage` for synchronous zero-flicker startup.
 * 2. Large payloads (workspace snapshots, personal preset library, generation history) use
 *    **IndexedDB** (`rtg_storage_v1`, supporting hundreds of MB) with transparent native
 *    **gzip compression** (`CompressionStream` / `DecompressionStream`, 80%-95% savings on
 *    Simai/Alpha chart text) and automatic `localStorage` fallback when IndexedDB is unavailable.
 * 3. History entries are capped (max 30) and auto-pruned oldest-first on fallback quota pressure
 *    without ever dropping user presets or profile settings.
 */

import type { AppWorkspaceMode, QuickSubFeature } from '../core/quickGen';
import type { HistoryEntry } from '../components/HistoryCard';

// =========================================================================
// 1. Types & Constants
// =========================================================================

export type StateRetentionMode = 'off' | 'session' | 'persistent';

export interface AutoSaveConfig {
  enabled: boolean;
  /** Interval in seconds (e.g. 30, 60, 180, 300) */
  intervalSec: number;
}

export interface UserHabits {
  baseRingSpeed?: number;
  trackPlaybackRate?: number;
  trackLoop?: boolean;
  curveSnapToGrid?: boolean;
  curveGridCols?: number;
  curveGridRows?: number;
  curveGridNoteDiv?: number;
  editorHeights?: Record<string, number>;
}

export interface UserPreset {
  id: string;
  name: string;
  moduleLabel: string;
  /** Compact V3 `RTG2:...` code */
  code: string;
  createdAt: number;
  updatedAt: number;
}

export interface StorageUsageStats {
  totalBytes: number;
  snapshotBytes: number;
  presetsBytes: number;
  historyBytes: number;
  prefsBytes: number;
  engine: 'IndexedDB' | 'localStorage';
  presetCount: number;
  historyCount: number;
}

const KEY_USERNAME = 'rtg:username';
const KEY_RETENTION = 'rtg:retention-mode';
const KEY_AUTOSAVE = 'rtg:autosave';
const KEY_HABITS = 'rtg:habits';

const SESSION_SNAPSHOT_KEY = 'rtg:session-snapshot';
const LS_FALLBACK_SNAPSHOT = 'rtg:blob:snapshot';
const LS_FALLBACK_PRESETS = 'rtg:blob:presets';
const LS_FALLBACK_HISTORY = 'rtg:blob:history';

const IDB_NAME = 'rtg_storage_v1';
const IDB_STORE = 'kv';
const IDB_KEY_SNAPSHOT = 'workspace_snapshot';
const IDB_KEY_PRESETS = 'user_presets';
const IDB_KEY_HISTORY = 'generation_history';

const MAX_PERSISTED_HISTORY = 30;
const MAX_SINGLE_HISTORY_OUTPUT_CHARS = 120_000;

// =========================================================================
// 2. Synchronous Small Settings (`localStorage`)
// =========================================================================

export function loadUsername(): string {
  try {
    return (window.localStorage.getItem(KEY_USERNAME) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveUsername(raw: string): string {
  const clean = raw.trim().slice(0, 24);
  try {
    if (clean) window.localStorage.setItem(KEY_USERNAME, clean);
    else window.localStorage.removeItem(KEY_USERNAME);
  } catch {
    // Ignore storage unavailability
  }
  return clean;
}

export function loadRetentionMode(): StateRetentionMode {
  try {
    const raw = window.localStorage.getItem(KEY_RETENTION);
    if (raw === 'session' || raw === 'persistent' || raw === 'off') return raw;
  } catch {
    // Ignore
  }
  return 'off';
}

export function saveRetentionMode(mode: StateRetentionMode): void {
  try {
    window.localStorage.setItem(KEY_RETENTION, mode);
  } catch {
    // Ignore
  }
}

export function loadAutoSaveConfig(): AutoSaveConfig {
  try {
    const raw = window.localStorage.getItem(KEY_AUTOSAVE);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AutoSaveConfig>;
      const intervalSec =
        typeof parsed.intervalSec === 'number' && Number.isFinite(parsed.intervalSec)
          ? Math.max(10, Math.min(3600, Math.round(parsed.intervalSec)))
          : 60;
      return {
        enabled: parsed.enabled === true,
        intervalSec,
      };
    }
  } catch {
    // Ignore
  }
  return { enabled: false, intervalSec: 60 };
}

export function saveAutoSaveConfig(cfg: AutoSaveConfig): void {
  const safe: AutoSaveConfig = {
    enabled: Boolean(cfg.enabled),
    intervalSec: Math.max(10, Math.min(3600, Math.round(Number(cfg.intervalSec) || 60))),
  };
  try {
    window.localStorage.setItem(KEY_AUTOSAVE, JSON.stringify(safe));
  } catch {
    // Ignore
  }
}

export function loadUserHabits(): UserHabits {
  try {
    const raw = window.localStorage.getItem(KEY_HABITS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as UserHabits;
  } catch {
    // Ignore
  }
  return {};
}

export function patchUserHabits(patch: Partial<UserHabits>): void {
  try {
    const prev = loadUserHabits();
    const next: UserHabits = {
      ...prev,
      ...patch,
      editorHeights: patch.editorHeights
        ? { ...(prev.editorHeights ?? {}), ...patch.editorHeights }
        : prev.editorHeights,
    };
    window.localStorage.setItem(KEY_HABITS, JSON.stringify(next));
  } catch {
    // Ignore
  }
}

export function loadSavedEditorHeight(editorKey: string, fallback: number): number {
  const h = loadUserHabits().editorHeights?.[editorKey];
  return typeof h === 'number' && Number.isFinite(h) && h >= 64 && h <= 420 ? Math.round(h) : fallback;
}

export function saveEditorHeightHabit(editorKey: string, height: number): void {
  patchUserHabits({ editorHeights: { [editorKey]: Math.round(height) } });
}

// =========================================================================
// 3. Native Gzip Compression + IndexedDB Storage Primitives
// =========================================================================

interface StoredBlobEnvelope {
  gz: boolean;
  data: Uint8Array | string;
  rawBytes: number;
  storedBytes: number;
}

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

async function compressStringToEnvelope(text: string): Promise<StoredBlobEnvelope> {
  const rawBytes = textEncoder ? textEncoder.encode(text).byteLength : text.length * 2;
  if (
    rawBytes >= 1024 &&
    typeof CompressionStream !== 'undefined' &&
    textEncoder
  ) {
    try {
      const cs = new CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      writer.write(textEncoder.encode(text));
      writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      const u8 = new Uint8Array(buf);
      if (u8.byteLength < rawBytes) {
        return { gz: true, data: u8, rawBytes, storedBytes: u8.byteLength };
      }
    } catch {
      // Fall back to plain string transparently
    }
  }
  return { gz: false, data: text, rawBytes, storedBytes: rawBytes };
}

async function decompressEnvelopeToString(env: unknown): Promise<string | null> {
  if (typeof env === 'string') return env;
  if (!env || typeof env !== 'object') return null;
  const e = env as Partial<StoredBlobEnvelope>;
  if (!e.gz && typeof e.data === 'string') return e.data;
  if (e.gz && e.data instanceof Uint8Array && typeof DecompressionStream !== 'undefined' && textDecoder) {
    try {
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(e.data.byteLength);
      copy.set(e.data);
      writer.write(copy);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return textDecoder.decode(buf);
    } catch {
      return null;
    }
  }
  return null;
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function openStorageDb(): Promise<IDBDatabase | null> {
  if (cachedDbPromise) return cachedDbPromise;
  if (typeof indexedDB === 'undefined') {
    cachedDbPromise = Promise.resolve(null);
    return cachedDbPromise;
  }
  cachedDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return cachedDbPromise;
}

async function idbGet(key: string): Promise<unknown> {
  const db = await openStorageDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function idbPut(key: string, val: unknown): Promise<boolean> {
  const db = await openStorageDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openStorageDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearAll(): Promise<void> {
  const db = await openStorageDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function writeLargeString(
  idbKey: string,
  lsFallbackKey: string,
  text: string
): Promise<{ ok: boolean; bytes: number; engine: 'IndexedDB' | 'localStorage'; error?: string }> {
  const env = await compressStringToEnvelope(text);
  const okIdb = await idbPut(idbKey, env);
  if (okIdb) {
    // Clean up any legacy fallback copy so we don't waste localStorage space
    try {
      window.localStorage.removeItem(lsFallbackKey);
    } catch {
      // Ignore
    }
    return { ok: true, bytes: env.storedBytes, engine: 'IndexedDB' };
  }

  // Fallback to localStorage (only if IndexedDB is unavailable)
  try {
    window.localStorage.setItem(lsFallbackKey, text);
    return { ok: true, bytes: text.length * 2, engine: 'localStorage' };
  } catch {
    // QuotaExceededError in fallback mode: prune history first to rescue presets/snapshot
    if (lsFallbackKey !== LS_FALLBACK_HISTORY) {
      try {
        window.localStorage.removeItem(LS_FALLBACK_HISTORY);
        window.localStorage.setItem(lsFallbackKey, text);
        return { ok: true, bytes: text.length * 2, engine: 'localStorage' };
      } catch {
        // Still over quota
      }
    }
    return {
      ok: false,
      bytes: text.length * 2,
      engine: 'localStorage',
      error: '本地存储空间不足，请清理部分历史或预设后重试',
    };
  }
}

async function readLargeString(idbKey: string, lsFallbackKey: string): Promise<string | null> {
  const rawIdb = await idbGet(idbKey);
  if (rawIdb !== undefined) {
    const decoded = await decompressEnvelopeToString(rawIdb);
    if (decoded !== null) return decoded;
  }
  try {
    return window.localStorage.getItem(lsFallbackKey);
  } catch {
    return null;
  }
}

// =========================================================================
// 4. Workspace Snapshots (`sessionStorage` vs `IndexedDB/localStorage`)
// =========================================================================

export function saveSessionSnapshotSync(code: string): boolean {
  try {
    window.sessionStorage.setItem(SESSION_SNAPSHOT_KEY, code);
    return true;
  } catch {
    return false;
  }
}

export function loadSessionSnapshotSync(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_SNAPSHOT_KEY);
  } catch {
    return null;
  }
}

export async function saveWorkspaceSnapshot(
  mode: 'session' | 'persistent',
  code: string
): Promise<{ ok: boolean; bytes: number; engine: string; error?: string }> {
  if (mode === 'session') {
    const ok = saveSessionSnapshotSync(code);
    return {
      ok,
      bytes: code.length * 2,
      engine: 'sessionStorage',
      error: ok ? undefined : '当前谱面体积超过单次刷新缓存上限（sessionStorage）',
    };
  }
  return writeLargeString(IDB_KEY_SNAPSHOT, LS_FALLBACK_SNAPSHOT, code);
}

export async function loadWorkspaceSnapshot(
  mode: 'session' | 'persistent'
): Promise<string | null> {
  if (mode === 'session') {
    return loadSessionSnapshotSync();
  }
  return readLargeString(IDB_KEY_SNAPSHOT, LS_FALLBACK_SNAPSHOT);
}

export async function clearWorkspaceSnapshots(): Promise<void> {
  try {
    window.sessionStorage.removeItem(SESSION_SNAPSHOT_KEY);
  } catch {
    // Ignore
  }
  try {
    window.localStorage.removeItem(LS_FALLBACK_SNAPSHOT);
  } catch {
    // Ignore
  }
  await idbDelete(IDB_KEY_SNAPSHOT);
}

// =========================================================================
// 5. Personal Preset Library (Persistent across reloads until deleted/cleared)
// =========================================================================

export function getDefaultPresetModuleName(
  workspaceMode: AppWorkspaceMode,
  alphaMode: boolean,
  quickSubFeature: QuickSubFeature
): string {
  if (workspaceMode === 'quick' && alphaMode) {
    switch (quickSubFeature) {
      case 'note_position':
        return '音符位置调控';
      case 'aq_sv':
        return '一键转换成aq变速';
      case 'arg_sv':
        return '一键arg变速';
      case 'spacing_sv':
        return '音符间距变速';
      case 'chart_organize':
        return '一键整理谱面';
      case 'hold_spectrum':
        return '频谱模拟';
      case 'beat_swap':
        return '拍位互换';
      case 'fake_fix':
        return 'FAKE超界修复';
    }
  }
  return alphaMode ? 'Alpha 模板' : '模板生成';
}

export function generateUniquePresetName(
  baseName: string,
  existing: ReadonlyArray<UserPreset>
): string {
  const trimmed = baseName.trim() || '自定义预设';
  const used = new Set(existing.map((p) => p.name.trim()));
  if (!used.has(trimmed)) return trimmed;
  let n = 2;
  while (used.has(`${trimmed} ${n}`)) n++;
  return `${trimmed} ${n}`;
}

export async function loadUserPresets(): Promise<UserPreset[]> {
  const raw = await readLargeString(IDB_KEY_PRESETS, LS_FALLBACK_PRESETS);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (p): p is UserPreset =>
        Boolean(p) &&
        typeof p === 'object' &&
        typeof p.id === 'string' &&
        typeof p.name === 'string' &&
        typeof p.code === 'string'
    );
  } catch {
    return [];
  }
}

export async function saveUserPresets(
  presets: UserPreset[]
): Promise<{ ok: boolean; error?: string }> {
  const json = JSON.stringify(presets);
  const res = await writeLargeString(IDB_KEY_PRESETS, LS_FALLBACK_PRESETS, json);
  return { ok: res.ok, error: res.error };
}

// =========================================================================
// 6. Generation History Persistence (Capped + Slimmed + Gzipped in IndexedDB)
// =========================================================================

function slimHistoryEntryForStorage(entry: HistoryEntry): HistoryEntry {
  const out = entry.outputText ?? '';
  if (out.length <= MAX_SINGLE_HISTORY_OUTPUT_CHARS) return entry;
  return {
    ...entry,
    outputText: out.slice(0, MAX_SINGLE_HISTORY_OUTPUT_CHARS),
  };
}

export async function loadPersistedHistory(): Promise<HistoryEntry[]> {
  const raw = await readLargeString(IDB_KEY_HISTORY, LS_FALLBACK_HISTORY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (it): it is HistoryEntry =>
        Boolean(it) &&
        typeof it === 'object' &&
        typeof it.id === 'string' &&
        typeof it.outputText === 'string'
    );
  } catch {
    return [];
  }
}

export async function savePersistedHistory(entries: HistoryEntry[]): Promise<void> {
  const trimmed = entries.slice(0, MAX_PERSISTED_HISTORY).map(slimHistoryEntryForStorage);
  if (trimmed.length === 0) {
    await idbDelete(IDB_KEY_HISTORY);
    try {
      window.localStorage.removeItem(LS_FALLBACK_HISTORY);
    } catch {
      // Ignore
    }
    return;
  }
  const json = JSON.stringify(trimmed);
  await writeLargeString(IDB_KEY_HISTORY, LS_FALLBACK_HISTORY, json);
}

// =========================================================================
// 7. Storage Usage Diagnostics & Full Cache Reset
// =========================================================================

function estimateEnvelopeBytes(raw: unknown): number {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw === 'string') return raw.length * 2;
  if (typeof raw === 'object') {
    const e = raw as Partial<StoredBlobEnvelope>;
    if (typeof e.storedBytes === 'number') return e.storedBytes;
    if (e.data instanceof Uint8Array) return e.data.byteLength;
    if (typeof e.data === 'string') return e.data.length * 2;
  }
  return 0;
}

export async function getStorageUsageStats(): Promise<StorageUsageStats> {
  const db = await openStorageDb();
  const engine: 'IndexedDB' | 'localStorage' = db ? 'IndexedDB' : 'localStorage';

  let snapshotBytes = 0;
  let presetsBytes = 0;
  let historyBytes = 0;
  let prefsBytes = 0;

  if (db) {
    snapshotBytes = estimateEnvelopeBytes(await idbGet(IDB_KEY_SNAPSHOT));
    presetsBytes = estimateEnvelopeBytes(await idbGet(IDB_KEY_PRESETS));
    historyBytes = estimateEnvelopeBytes(await idbGet(IDB_KEY_HISTORY));
  }

  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || (!k.startsWith('rtg:') && !k.startsWith('rtg_'))) continue;
      const val = window.localStorage.getItem(k) ?? '';
      const bytes = (k.length + val.length) * 2;
      if (k === LS_FALLBACK_SNAPSHOT) snapshotBytes += bytes;
      else if (k === LS_FALLBACK_PRESETS) presetsBytes += bytes;
      else if (k === LS_FALLBACK_HISTORY) historyBytes += bytes;
      else prefsBytes += bytes;
    }
  } catch {
    // Ignore
  }

  try {
    const sess = window.sessionStorage.getItem(SESSION_SNAPSHOT_KEY);
    if (sess) snapshotBytes += sess.length * 2;
  } catch {
    // Ignore
  }

  const presets = await loadUserPresets();
  const history = await loadPersistedHistory();

  return {
    totalBytes: snapshotBytes + presetsBytes + historyBytes + prefsBytes,
    snapshotBytes,
    presetsBytes,
    historyBytes,
    prefsBytes,
    engine,
    presetCount: presets.length,
    historyCount: history.length,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function clearAllAppStorage(): Promise<void> {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith('rtg:') || k.startsWith('rtg_'))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore
  }
  try {
    window.sessionStorage.removeItem(SESSION_SNAPSHOT_KEY);
  } catch {
    // Ignore
  }
  await idbClearAll();
}
