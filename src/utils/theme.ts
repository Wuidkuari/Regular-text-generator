/**
 * Application Theme Registry & Persistence
 *
 * Supports 4 themes across 2 visual languages:
 * 1. Neon Stream (default rounded glass/neon aesthetic):
 *    - `neon-dark`  (Default Dark)
 *    - `neon-light` (Light, keeping identical radii & card hierarchy)
 * 2. MajdataAlpha Edit (faithful recreation of Jian04/MajdataViewAlpha WPF IDE palette & flat 3-4px UI):
 *    - `alpha-dark`  (from MajdataEdit/Themes/dark.json & App.xaml)
 *    - `alpha-light` (from MajdataEdit/Themes/light.json & SimaiColorizer.cs)
 */

export type AppThemeId = 'neon-dark' | 'neon-light' | 'alpha-dark' | 'alpha-light';

export interface AppThemeMeta {
  id: AppThemeId;
  family: 'neon' | 'alpha';
  familyLabel: string;
  brightness: 'dark' | 'light';
  name: string;
  shortName: string;
  description: string;
  swatches: [string, string, string]; // [windowBg, panelBg, accent]
}

export const APP_THEMES: ReadonlyArray<AppThemeMeta> = [
  {
    id: 'neon-dark',
    family: 'neon',
    familyLabel: '默认流光风格',
    brightness: 'dark',
    name: '深色模式',
    shortName: '默认·深色',
    description: '深邃暗夜基底与青粉霓虹光晕（默认）',
    swatches: ['#070a13', '#0e1320', '#38e8ff'],
  },
  {
    id: 'neon-light',
    family: 'neon',
    familyLabel: '默认流光风格',
    brightness: 'light',
    name: '浅色模式',
    shortName: '默认·浅色',
    description: '清透明亮浅色配色，保持原有圆角与流光风格',
    swatches: ['#e8edf5', '#ffffff', '#0284c7'],
  },
  {
    id: 'alpha-dark',
    family: 'alpha',
    familyLabel: 'MajdataAlpha Edit 风格',
    brightness: 'dark',
    name: 'Alpha 深色',
    shortName: 'Alpha·深色',
    description: '复刻 MajdataAlpha Edit 暗色桌面配色与紧凑小圆角界面',
    swatches: ['#1e2127', '#282c34', '#7db4e8'],
  },
  {
    id: 'alpha-light',
    family: 'alpha',
    familyLabel: 'MajdataAlpha Edit 风格',
    brightness: 'light',
    name: 'Alpha 浅色',
    shortName: 'Alpha·浅色',
    description: '复刻 MajdataAlpha Edit 亮色桌面配色与紧凑小圆角界面',
    swatches: ['#e4e7ec', '#f4f5f7', '#2f6496'],
  },
];

const THEME_STORAGE_KEY = 'rtg:app-theme';
const DEV_MODE_STORAGE_KEY = 'rtg:dev-mode-unlocked';
const DEV_UI_SELECT_STORAGE_KEY = 'rtg:dev-ui-text-select';

export function isValidAppThemeId(v: unknown): v is AppThemeId {
  return v === 'neon-dark' || v === 'neon-light' || v === 'alpha-dark' || v === 'alpha-light';
}

export function loadSavedTheme(): AppThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidAppThemeId(raw)) return raw;
  } catch {
    // Ignore storage unavailability in sandboxed/file contexts
  }
  return 'neon-dark';
}

export function applyAppTheme(themeId: AppThemeId): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', themeId);
  const isLight = themeId === 'neon-light' || themeId === 'alpha-light';
  root.classList.toggle('dark', !isLight);
  root.classList.toggle('light', isLight);
  root.style.colorScheme = isLight ? 'light' : 'dark';
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
  } catch {
    // Ignore storage unavailability
  }
}

export function loadSavedDevModeUnlocked(): boolean {
  try {
    return window.localStorage.getItem(DEV_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveDevModeUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) window.localStorage.setItem(DEV_MODE_STORAGE_KEY, '1');
    else window.localStorage.removeItem(DEV_MODE_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

export function loadSavedDevUiTextSelect(): boolean {
  // Always default to OFF on page load; clean up any legacy persisted flag
  try {
    window.localStorage.removeItem(DEV_UI_SELECT_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
  return false;
}

export function applyDevUiTextSelect(enabled: boolean): void {
  if (typeof document !== 'undefined') {
    if (enabled) {
      document.documentElement.setAttribute('data-dev-select', 'true');
    } else {
      document.documentElement.removeAttribute('data-dev-select');
    }
  }
  // Session-only developer toggle: never persist ON across reloads
  try {
    window.localStorage.removeItem(DEV_UI_SELECT_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}
