import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Sparkles, X } from 'lucide-react';
import {
  BezierAnchor,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
} from './easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  RgbAxis,
  RgbAxisConfig,
  RgbEditMode,
  RgbGradientConfig,
  RgbSubChannel,
  VarCategory,
  XVariableConfig,
  allocateNextAutoXName,
  areGenerationConfigsEqualIgnoringSeed,
  cloneConfig,
  convertRgbGradientToChannelBeziers,
  createDefaultConfig,
  createRgbVariable,
  createXVariable,
  generateText,
  normalizeTemplate,
  reconcileAutoXNames,
  validateXVariableName,
} from './core/generator';
import { analyzeAlphaOutput, countTopLevelTemplateCommas, findKnownAlphaTagEnd } from './core/alphaSyntax';
import {
  extractFormulaIdentifiers,
  generateRandomSeed,
  rewriteFormulaIdentifiers,
} from './core/mathExpr';
import { ConfigPanel } from './components/ConfigPanel';
import { CurveCard } from './components/CurveCard';
import { OutputCard } from './components/OutputCard';
import { NoteTrackCard } from './components/NoteTrackCard';
import { AqStreamLaneCard, ExternalTrackSyncSignal } from './components/AqStreamLaneCard';
import { SpectrumAudioSyncEvent } from './components/HoldSpectrumSection';
import {
  HistoryCard,
  HistoryEntry,
  HistoryEntryStatus,
  HistoryRefreshSignal,
} from './components/HistoryCard';
import {
  findSlotSelection,
  parseChartForMonitor,
} from './core/noteMonitorSim';
import {
  AppWorkspaceMode,
  QUICK_POS_VAR_ID,
  QuickPositionConfig,
  QuickSubFeature,
  areQuickPositionConfigsEqualIgnoringSeed,
  cloneQuickPositionConfig,
  computeQuickFormulaAlignOffset,
  createDefaultQuickPositionConfig,
  generateQuickPositionResult,
  resolveQuickDuration,
} from './core/quickGen';
import {
  AqConvertConfig,
  areAqConvertConfigsEqual,
  cloneAqConvertConfig,
  convertChartToAqSv,
  createDefaultAqConvertConfig,
} from './core/aqConverter';
import {
  ARG_POST_VAR_ID,
  ARG_PRE_VAR_ID,
  ARG_VAR_ID,
  ArgConvertConfig,
  ArgCurveTarget,
  ArgPreAdvanceConfig,
  areArgConvertConfigsEqualIgnoringSeed,
  cloneArgConvertConfig,
  createDefaultArgConvertConfig,
  generateArgConvertResult,
  isZeroDurationExpr,
} from './core/argConverter';
import {
  SPACING_S1_OVERALL_VAR_ID,
  SPACING_S1_RATIO_VAR_ID,
  SPACING_S2_OVERALL_VAR_ID,
  SPACING_S2_RATIO_VAR_ID,
  SpacingConvertConfig,
  SpacingCurveTarget,
  SpacingStageConfig,
  areSpacingConvertConfigsEqualIgnoringSeed,
  cloneSpacingConvertConfig,
  createDefaultSpacingConvertConfig,
  generateSpacingConvertResult,
} from './core/spacingConverter';
import { compileMathExpression } from './core/mathExpr';
import {
  BEAT_SWAP_SV_PRESETS,
  BeatSwapConfig,
  areBeatSwapConfigsEqual,
  cloneBeatSwapConfig,
  createDefaultBeatSwapConfig,
  generateBeatSwapResult,
} from './core/beatSwap';
import {
  FakeFixConfig,
  areFakeFixConfigsEqual,
  cloneFakeFixConfig,
  createDefaultFakeFixConfig,
  runFakeOverflowFix,
} from './core/fakeOverflowFix';
import {
  ChartOrganizeConfig,
  areChartOrganizeConfigsEqual,
  cloneChartOrganizeConfig,
  createDefaultChartOrganizeConfig,
  describeOrganizeAction,
  runChartOrganize,
} from './core/chartOrganizer';
import {
  DecodedAudioState,
  HoldSpectrumConfig,
  areHoldSpectrumConfigsEqual,
  cloneHoldSpectrumConfig,
  createDefaultHoldSpectrumConfig,
  generateHoldSpectrumChart,
} from './core/holdSpectrum';
import {
  AppExportState,
  exportAppStateCode,
  importAppStateCode,
} from './core/configCodec';
import { SettingsMenu } from './components/SettingsMenu';
import { PresetLibraryModal } from './components/PresetLibraryModal';
import { AriakeLauncher } from './plugins/ariake/AriakeLauncher';
import { AppThemeId, applyAppTheme, loadSavedTheme } from './utils/theme';
import {
  playGenerate,
  playRestore,
  playSoftDelete,
  playSuccess,
  playTap,
  setSoundEnabled,
  setSoundVolume,
} from './utils/sound';
import {
  AutoSaveConfig,
  StateRetentionMode,
  UserPreset,
  clearAllAppStorage,
  generateUniquePresetName,
  getDefaultPresetModuleName,
  loadAutoSaveConfig,
  loadPersistedHistory,
  loadRetentionMode,
  loadUserHabits,
  loadUserPresets,
  loadUsername,
  loadWorkspaceSnapshot,
  patchUserHabits,
  saveAutoSaveConfig,
  savePersistedHistory,
  saveRetentionMode,
  saveSessionSnapshotSync,
  saveUserPresets,
  saveWorkspaceSnapshot,
} from './utils/storageEngine';

function formatNowTime(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function scanMaxSubdivisionInChart(text: string): number {
  let maxDiv = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '|' && text[i + 1] === '*') {
      const end = text.indexOf('*|', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (ch === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
    }
    if (ch === '{') {
      const close = text.indexOf('}', i + 1);
      if (close !== -1) {
        const inner = text.slice(i + 1, close).trim();
        if (!inner.startsWith('#')) {
          const val = Number(inner);
          if (Number.isFinite(val) && val > maxDiv) {
            maxDiv = val;
          }
        }
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return maxDiv;
}

function hasMidLineSubdivisionInChart(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let inBlock = false;
  for (const raw of lines) {
    let i = 0;
    let seenNonLead = false;
    while (i < raw.length) {
      if (inBlock) {
        const end = raw.indexOf('*|', i);
        if (end === -1) break;
        inBlock = false;
        i = end + 2;
        continue;
      }
      const ch = raw[i];
      if (ch === ' ' || ch === '\t') {
        i++;
        continue;
      }
      if (ch === '|' && raw[i + 1] === '*') {
        inBlock = true;
        i += 2;
        continue;
      }
      if (ch === '|' && raw[i + 1] === '|') {
        break;
      }
      if (ch === '@' && !seenNonLead) {
        if (raw[i + 1] === '*') {
          i += 2;
          continue;
        }
        i++;
        continue;
      }
      if (ch === '(' && !seenNonLead) {
        const close = raw.indexOf(')', i + 1);
        if (close !== -1) {
          i = close + 1;
          continue;
        }
      }
      if (ch === '{') {
        const close = raw.indexOf('}', i + 1);
        if (close !== -1) {
          if (seenNonLead) return true;
          seenNonLead = true;
          i = close + 1;
          continue;
        }
      }
      if (ch === '<') {
        const close = findKnownAlphaTagEnd(raw, i);
        if (close !== -1) {
          seenNonLead = true;
          i = close + 1;
          continue;
        }
      }
      seenNonLead = true;
      i++;
    }
  }
  return false;
}

let historySeq = 1;
let varIdSeq = 10;

function patchChannelWithReset(
  cur: CurveChannelConfig,
  patch: Partial<CurveChannelConfig>
): CurveChannelConfig {
  const next: CurveChannelConfig = { ...cur, ...patch };
  if (patch.easingId !== undefined || patch.power !== undefined) {
    const nextEasing = EASING_MAP[next.easingId] ?? EASINGS[0];
    next.bezierAnchors = createAnchorsFromEasing(nextEasing, next.power);
  }
  return next;
}

interface PendingDeleteX {
  varId: string;
  varName: string;
  referencingNames: string[];
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<GeneratorConfig>(() => createDefaultConfig());
  const configRef = useRef(config);
  configRef.current = config;

  const [appTheme, setAppTheme] = useState<AppThemeId>(() => loadSavedTheme());
  const handleThemeChange = useCallback((nextTheme: AppThemeId) => {
    setAppTheme(nextTheme);
    applyAppTheme(nextTheme);
  }, []);

  const [pendingDeleteX, setPendingDeleteX] = useState<PendingDeleteX | null>(null);
  const [pulseGenerate, setPulseGenerate] = useState(false);
  const [outputFlash, setOutputFlash] = useState(0);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const historyRef = useRef(history);
  historyRef.current = history;
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [historyRefreshSignal, setHistoryRefreshSignal] =
    useState<HistoryRefreshSignal | null>(null);

  const [workspaceMode, setWorkspaceMode] = useState<AppWorkspaceMode>('template');
  const workspaceModeRef = useRef<AppWorkspaceMode>('template');
  workspaceModeRef.current = workspaceMode;
  const [quickSubFeature, setQuickSubFeature] = useState<QuickSubFeature>('note_position');
  const quickSubFeatureRef = useRef<QuickSubFeature>('note_position');
  quickSubFeatureRef.current = quickSubFeature;
  const [quickConfig, setQuickConfig] = useState<QuickPositionConfig>(() =>
    createDefaultQuickPositionConfig()
  );
  const quickConfigRef = useRef<QuickPositionConfig>(quickConfig);
  quickConfigRef.current = quickConfig;
  const [aqConfig, setAqConfig] = useState<AqConvertConfig>(() =>
    createDefaultAqConvertConfig()
  );
  const aqConfigRef = useRef<AqConvertConfig>(aqConfig);
  aqConfigRef.current = aqConfig;
  const [argConfig, setArgConfig] = useState<ArgConvertConfig>(() =>
    createDefaultArgConvertConfig()
  );
  const argConfigRef = useRef<ArgConvertConfig>(argConfig);
  argConfigRef.current = argConfig;
  const [spacingConfig, setSpacingConfig] = useState<SpacingConvertConfig>(() =>
    createDefaultSpacingConvertConfig()
  );
  const spacingConfigRef = useRef<SpacingConvertConfig>(spacingConfig);
  spacingConfigRef.current = spacingConfig;
  const [spectrumConfig, setSpectrumConfig] = useState<HoldSpectrumConfig>(() =>
    createDefaultHoldSpectrumConfig()
  );
  const spectrumConfigRef = useRef<HoldSpectrumConfig>(spectrumConfig);
  spectrumConfigRef.current = spectrumConfig;
  const [audioData, setAudioData] = useState<DecodedAudioState | null>(null);
  const audioDataRef = useRef<DecodedAudioState | null>(audioData);
  audioDataRef.current = audioData;
  const [organizeConfig, setOrganizeConfig] = useState<ChartOrganizeConfig>(() =>
    createDefaultChartOrganizeConfig()
  );
  const organizeConfigRef = useRef<ChartOrganizeConfig>(organizeConfig);
  organizeConfigRef.current = organizeConfig;
  const [beatSwapConfig, setBeatSwapConfig] = useState<BeatSwapConfig>(() =>
    createDefaultBeatSwapConfig()
  );
  const beatSwapConfigRef = useRef<BeatSwapConfig>(beatSwapConfig);
  beatSwapConfigRef.current = beatSwapConfig;
  const [fakeFixConfig, setFakeFixConfig] = useState<FakeFixConfig>(() =>
    createDefaultFakeFixConfig()
  );
  const fakeFixConfigRef = useRef<FakeFixConfig>(fakeFixConfig);
  fakeFixConfigRef.current = fakeFixConfig;
  const initialHabits = useMemo(() => loadUserHabits(), []);
  const [baseRingSpeed, setBaseRingSpeed] = useState<number>(() =>
    typeof initialHabits.baseRingSpeed === 'number' && Number.isFinite(initialHabits.baseRingSpeed)
      ? Math.max(0.5, Math.min(20, initialHabits.baseRingSpeed))
      : 7.5
  );
  const baseRingSpeedRef = useRef<number>(baseRingSpeed);
  baseRingSpeedRef.current = baseRingSpeed;
  const [trackPlaybackRate, setTrackPlaybackRate] = useState<number>(() =>
    typeof initialHabits.trackPlaybackRate === 'number' &&
    Number.isFinite(initialHabits.trackPlaybackRate)
      ? Math.max(0.1, Math.min(4, initialHabits.trackPlaybackRate))
      : 1
  );
  const trackPlaybackRateRef = useRef<number>(trackPlaybackRate);
  trackPlaybackRateRef.current = trackPlaybackRate;
  const [trackLoop, setTrackLoop] = useState<boolean>(() =>
    typeof initialHabits.trackLoop === 'boolean' ? initialHabits.trackLoop : true
  );
  const trackLoopRef = useRef<boolean>(trackLoop);
  trackLoopRef.current = trackLoop;

  // Local storage: retention mode, timed auto-save, presets, top toast banners & dirty tracking
  const [retentionMode, setRetentionMode] = useState<StateRetentionMode>(() => loadRetentionMode());
  const retentionModeRef = useRef<StateRetentionMode>(retentionMode);
  retentionModeRef.current = retentionMode;
  const [autoSaveConfig, setAutoSaveConfig] = useState<AutoSaveConfig>(() => loadAutoSaveConfig());
  const [presets, setPresets] = useState<UserPreset[]>([]);
  const [presetsOpen, setPresetsOpen] = useState<boolean>(false);
  const [topToast, setTopToast] = useState<{
    id: number;
    text: string;
    tone: 'ok' | 'info' | 'warn';
  } | null>(null);
  const topToastTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const isDirtyRef = useRef<boolean>(false);
  const lastSavedCodeRef = useRef<string>('');

  const showTopToast = useCallback(
    (text: string, tone: 'ok' | 'info' | 'warn' = 'ok', durationMs = 2600) => {
      if (topToastTimerRef.current) {
        window.clearTimeout(topToastTimerRef.current);
      }
      setTopToast({ id: Date.now() + Math.random(), text, tone });
      topToastTimerRef.current = window.setTimeout(() => {
        setTopToast(null);
        topToastTimerRef.current = null;
      }, durationMs);
    },
    []
  );
  const [organizePreviewMode, setOrganizePreviewMode] = useState<'single' | 'all_lanes'>('single');
  const [argCurveTarget, setArgCurveTarget] = useState<ArgCurveTarget>('main');
  const [spacingCurveTarget, setSpacingCurveTarget] =
    useState<SpacingCurveTarget>('s1_overall');

  // Audio playback <-> 8-lane preview sync (locks rate to 1x while playing, restores previous rate on stop)
  const [externalTrackSync, setExternalTrackSync] = useState<ExternalTrackSyncSignal | null>(null);
  const [audioRateLocked, setAudioRateLocked] = useState<boolean>(false);
  const savedRateBeforeAudioRef = useRef<number | null>(null);
  const extSyncSeqRef = useRef<number>(0);

  const handleSpectrumAudioSync = useCallback((ev: SpectrumAudioSyncEvent) => {
    extSyncSeqRef.current += 1;
    const seq = extSyncSeqRef.current;
    if (ev.type === 'start') {
      if (savedRateBeforeAudioRef.current === null) {
        savedRateBeforeAudioRef.current = trackPlaybackRateRef.current;
      }
      setAudioRateLocked(true);
      setTrackPlaybackRate(1);
      setExternalTrackSync({ kind: 'play', timeSec: ev.relativeSec, seq });
    } else if (ev.type === 'seek') {
      setExternalTrackSync({ kind: 'seek', timeSec: ev.relativeSec, seq });
    } else {
      setExternalTrackSync({ kind: 'pause', timeSec: ev.relativeSec, seq });
      setAudioRateLocked(false);
      if (savedRateBeforeAudioRef.current !== null) {
        setTrackPlaybackRate(savedRateBeforeAudioRef.current);
        savedRateBeforeAudioRef.current = null;
      }
    }
  }, []);

  const isQuickActive = workspaceMode === 'quick' && config.alphaMode;
  const isQuickPosActive = isQuickActive && quickSubFeature === 'note_position';
  const isAqActive = isQuickActive && quickSubFeature === 'aq_sv';
  const isArgActive = isQuickActive && quickSubFeature === 'arg_sv';
  const isSpacingActive = isQuickActive && quickSubFeature === 'spacing_sv';
  const isSpectrumActive = isQuickActive && quickSubFeature === 'hold_spectrum';
  const isOrganizeActive = isQuickActive && quickSubFeature === 'chart_organize';
  const isBeatSwapActive = isQuickActive && quickSubFeature === 'beat_swap';
  const isFakeFixActive = isQuickActive && quickSubFeature === 'fake_fix';

  // Debounce heavy live AQ recomputation so slider drags, rapid checkbox toggles & chart typing
  // stay responsive at 60 FPS even on long charts; manual Generate / Ctrl+Enter flushes immediately.
  const [debouncedAqConfig, setDebouncedAqConfig] = useState<AqConvertConfig>(aqConfig);
  const aqDebounceTimerRef = useRef<number>(0);
  useEffect(() => {
    if (!isAqActive) return;
    if (debouncedAqConfig === aqConfig) return;
    if (aqDebounceTimerRef.current) {
      window.clearTimeout(aqDebounceTimerRef.current);
      aqDebounceTimerRef.current = 0;
    }
    const delayMs =
      aqConfig.sourceChart.length > 600
        ? 140
        : aqConfig.sourceChart.length > 200
        ? 85
        : 35;
    aqDebounceTimerRef.current = window.setTimeout(() => {
      aqDebounceTimerRef.current = 0;
      setDebouncedAqConfig(aqConfig);
    }, delayMs);
    return () => {
      if (aqDebounceTimerRef.current) {
        window.clearTimeout(aqDebounceTimerRef.current);
        aqDebounceTimerRef.current = 0;
      }
    };
  }, [isAqActive, aqConfig, debouncedAqConfig]);

  const templateResult = useMemo(() => generateText(config), [config]);
  const quickResult = useMemo(
    () =>
      isQuickPosActive
        ? generateQuickPositionResult(quickConfig, baseRingSpeed)
        : templateResult,
    [isQuickPosActive, quickConfig, baseRingSpeed, templateResult]
  );
  const aqResult = useMemo(
    () =>
      isAqActive
        ? convertChartToAqSv(debouncedAqConfig, baseRingSpeed)
        : templateResult,
    [isAqActive, debouncedAqConfig, baseRingSpeed, templateResult]
  );
  const argResult = useMemo(
    () =>
      isArgActive
        ? generateArgConvertResult(argConfig, baseRingSpeed)
        : templateResult,
    [isArgActive, argConfig, baseRingSpeed, templateResult]
  );
  const spacingResult = useMemo(
    () =>
      isSpacingActive
        ? generateSpacingConvertResult(spacingConfig, baseRingSpeed)
        : templateResult,
    [isSpacingActive, spacingConfig, baseRingSpeed, templateResult]
  );
  const spectrumResult = useMemo(
    () =>
      isSpectrumActive
        ? generateHoldSpectrumChart(spectrumConfig, audioData, baseRingSpeed)
        : templateResult,
    [isSpectrumActive, spectrumConfig, audioData, baseRingSpeed, templateResult]
  );
  const organizeResult = useMemo(
    () =>
      isOrganizeActive
        ? runChartOrganize(organizeConfig, baseRingSpeed)
        : templateResult,
    [isOrganizeActive, organizeConfig, baseRingSpeed, templateResult]
  );
  const beatSwapResult = useMemo(
    () => (isBeatSwapActive ? generateBeatSwapResult(beatSwapConfig) : templateResult),
    [isBeatSwapActive, beatSwapConfig, templateResult]
  );
  const fakeFixResult = useMemo(
    () => (isFakeFixActive ? runFakeOverflowFix(fakeFixConfig) : templateResult),
    [isFakeFixActive, fakeFixConfig, templateResult]
  );
  const quickDurRes = useMemo(
    () =>
      resolveQuickDuration(
        quickConfig.durationExpr,
        quickConfig.bpm,
        quickConfig.useSvFunction ? quickConfig.maxFuncDiv : quickConfig.div,
        quickConfig.useSvFunction ? 65536 : 500
      ),
    [
      quickConfig.durationExpr,
      quickConfig.bpm,
      quickConfig.div,
      quickConfig.useSvFunction,
      quickConfig.maxFuncDiv,
    ]
  );
  const result = isAqActive
    ? aqResult
    : isArgActive
    ? argResult
    : isSpacingActive
    ? spacingResult
    : isSpectrumActive
    ? spectrumResult
    : isOrganizeActive
    ? organizeResult
    : isBeatSwapActive
    ? beatSwapResult
    : isFakeFixActive
    ? fakeFixResult
    : isQuickPosActive
    ? quickResult
    : templateResult;
  const activeAlphaUi = config.alphaMode;

  const [editableOutput, setEditableOutput] = useState<string>(() => result.outputText);
  const [autoRefreshOutput, setAutoRefreshOutput] = useState<boolean>(true);
  const autoRefreshOutputRef = useRef<boolean>(true);
  autoRefreshOutputRef.current = autoRefreshOutput;
  // Derive live output synchronously when autoRefreshOutput is ON so parameter changes never
  // cause a stale-frame double-render or duplicate analyzeAlphaOutput scans.
  const displayedOutput = autoRefreshOutput ? result.outputText : editableOutput;
  const [playbackBpm, setPlaybackBpm] = useState<number>(120);
  const playbackBpmRef = useRef<number>(120);
  playbackBpmRef.current = playbackBpm;
  const [playbackDiv, setPlaybackDiv] = useState<number>(16);
  const playbackDivRef = useRef<number>(16);
  playbackDivRef.current = playbackDiv;
  const skipNextHoistBpmRef = useRef<boolean>(false);
  const skipNextHoistDivRef = useRef<boolean>(false);
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null);
  const [activeSlotNoteIndex, setActiveSlotNoteIndex] = useState<number>(0);
  const [activePlaybackSlotRange, setActivePlaybackSlotRange] = useState<{
    start: number;
    end: number;
  } | null>(null);

  const prevHoistedBpmRef = useRef<number | null>(null);
  const prevHoistedDivRef = useRef<number | null>(null);

  useEffect(() => {
    if (skipNextHoistBpmRef.current) {
      skipNextHoistBpmRef.current = false;
      prevHoistedBpmRef.current = templateResult.hoistedBpm;
      return;
    }
    if (
      workspaceMode === 'template' &&
      templateResult.hoistedBpm !== null &&
      templateResult.hoistedBpm !== prevHoistedBpmRef.current
    ) {
      setPlaybackBpm(templateResult.hoistedBpm);
    }
    prevHoistedBpmRef.current = templateResult.hoistedBpm;
  }, [workspaceMode, templateResult.hoistedBpm]);

  useEffect(() => {
    if (skipNextHoistDivRef.current) {
      skipNextHoistDivRef.current = false;
      prevHoistedDivRef.current = templateResult.hoistedDiv;
      return;
    }
    if (
      workspaceMode === 'template' &&
      templateResult.hoistedDiv !== null &&
      templateResult.hoistedDiv !== prevHoistedDivRef.current
    ) {
      setPlaybackDiv(templateResult.hoistedDiv);
    }
    prevHoistedDivRef.current = templateResult.hoistedDiv;
  }, [workspaceMode, templateResult.hoistedDiv]);

  const handleManualOutputChange = useCallback((next: string) => {
    autoRefreshOutputRef.current = false;
    setAutoRefreshOutput(false);
    setEditableOutput(next);
  }, []);

  const handleToggleAutoRefreshOutput = useCallback(
    (next: boolean) => {
      autoRefreshOutputRef.current = next;
      setAutoRefreshOutput(next);
      if (next) {
        setEditableOutput(result.outputText);
      }
    },
    [result.outputText]
  );

  const effectiveBpm = isAqActive
    ? aqConfig.fallbackBpm
    : isArgActive
    ? argResult.hoistedBpm ?? argConfig.fallbackBpm
    : isSpacingActive
    ? spacingResult.hoistedBpm ?? spacingConfig.fallbackBpm
    : isBeatSwapActive
    ? beatSwapResult.hoistedBpm ?? beatSwapConfig.fallbackBpm
    : isFakeFixActive
    ? fakeFixResult.hoistedBpm ?? fakeFixConfig.fallbackBpm
    : isSpectrumActive
    ? spectrumConfig.bpm
    : isQuickPosActive
    ? quickConfig.bpm
    : playbackBpm;
  const effectiveDiv = isAqActive
    ? aqConfig.fallbackDiv
    : isArgActive
    ? argResult.hoistedDiv ?? argConfig.fallbackDiv
    : isSpacingActive
    ? spacingResult.hoistedDiv ?? spacingConfig.fallbackDiv
    : isBeatSwapActive
    ? beatSwapResult.hoistedDiv ?? beatSwapConfig.fallbackDiv
    : isFakeFixActive
    ? fakeFixResult.hoistedDiv ?? fakeFixConfig.fallbackDiv
    : isSpectrumActive
    ? spectrumConfig.div
    : isQuickPosActive
    ? quickConfig.div
    : playbackDiv;

  const liveOutputReport = useMemo(() => {
    if (!activeAlphaUi || !displayedOutput.trim()) return null;
    if (autoRefreshOutput && result.alphaOutputReport && displayedOutput === result.outputText) {
      return result.alphaOutputReport;
    }
    return analyzeAlphaOutput(displayedOutput);
  }, [activeAlphaUi, autoRefreshOutput, displayedOutput, result.outputText, result.alphaOutputReport]);

  // Live validation checks applied even when the user manually edits the output text
  const liveOutputResult = useMemo(() => {
    if (!activeAlphaUi || !displayedOutput.trim()) return result;
    const edited = displayedOutput !== result.outputText;
    const needMaxDivScan =
      (isOrganizeActive && organizeConfig.action === 'format_chart' && organizeConfig.maxApproxDiv > 0) ||
      (isAqActive && edited) ||
      (isQuickPosActive && quickConfig.useSvFunction && edited);
    const maxFoundDiv = needMaxDivScan ? scanMaxSubdivisionInChart(displayedOutput) : 0;
    let nextVals = [...result.validations];
    let changed = false;

    if (isOrganizeActive && organizeConfig.action === 'format_chart') {
      if (organizeConfig.maxApproxDiv > 0) {
        const limit = Math.round(organizeConfig.maxApproxDiv);
        if (maxFoundDiv > limit + 1e-6) {
          nextVals = nextVals.filter(
            (v) =>
              !v.label.includes('未检测到超限分音') &&
              !v.label.includes('最大音符偏移') &&
              !v.label.includes('分音均')
          );
          nextVals.push({
            label: `存在超限分音 {${maxFoundDiv}} > {${limit}}`,
            passed: false,
          });
          changed = true;
        } else if (edited) {
          nextVals = nextVals.filter(
            (v) =>
              !v.label.includes('未检测到超限分音') &&
              !v.label.includes('最大音符偏移')
          );
          nextVals.push({
            label: maxFoundDiv > 0 ? `分音均 ≤{${limit}}` : '未检测到超限分音',
            passed: true,
          });
          changed = true;
        }
      }
      if (edited && organizeConfig.moveDivToLineStart && hasMidLineSubdivisionInChart(displayedOutput)) {
        nextVals.push({ label: '存在段中分音符号', passed: false });
        changed = true;
      }
    } else if (isAqActive && edited && maxFoundDiv > aqConfig.maxDiv + 1e-6) {
      nextVals.push({
        label: `存在超限分音 {${maxFoundDiv}} > {${aqConfig.maxDiv}}`,
        passed: false,
      });
      changed = true;
    } else if (
      isQuickPosActive &&
      edited &&
      quickConfig.useSvFunction &&
      maxFoundDiv > quickConfig.maxFuncDiv + 1e-6
    ) {
      nextVals.push({
        label: `存在超限分音 {${maxFoundDiv}} > {${quickConfig.maxFuncDiv}}`,
        passed: false,
      });
      changed = true;
    }

    if (!changed && !edited) return result;
    const allValid = nextVals.every((v) => v.passed) && !liveOutputReport?.hasErrors;
    return {
      ...result,
      validations: nextVals,
      allValid,
      alphaOutputReport: liveOutputReport ?? result.alphaOutputReport,
    };
  }, [
    activeAlphaUi,
    displayedOutput,
    result,
    liveOutputReport,
    isOrganizeActive,
    organizeConfig.action,
    organizeConfig.maxApproxDiv,
    organizeConfig.moveDivToLineStart,
    isAqActive,
    aqConfig.maxDiv,
    isQuickPosActive,
    quickConfig.useSvFunction,
    quickConfig.maxFuncDiv,
  ]);

  const hasOutputSyntaxError = Boolean(
    (autoRefreshOutput && !result.ok) || liveOutputReport?.hasErrors
  );

  const parsedMonitorChart = useMemo(() => {
    if (!activeAlphaUi || hasOutputSyntaxError) {
      return { notes: [], slots: [], events: [], totalDuration: 0 };
    }
    return parseChartForMonitor(displayedOutput, effectiveBpm, effectiveDiv);
  }, [activeAlphaUi, hasOutputSyntaxError, displayedOutput, effectiveBpm, effectiveDiv]);

  const selectedSlotNotes = useMemo(() => {
    if (!activeAlphaUi || selectedSlotIndex === null) return [];
    return parsedMonitorChart.notes.filter((n) => n.slotIndex === selectedSlotIndex);
  }, [activeAlphaUi, parsedMonitorChart.notes, selectedSlotIndex]);

  useEffect(() => {
    if (!activeAlphaUi) {
      setSelectedSlotIndex(null);
      setActiveSlotNoteIndex(0);
      setActivePlaybackSlotRange(null);
      return;
    }
    if (selectedSlotNotes.length === 0) {
      if (workspaceMode === 'quick' && parsedMonitorChart.notes.length > 0) {
        const lastNote = parsedMonitorChart.notes[parsedMonitorChart.notes.length - 1];
        const slotList = parsedMonitorChart.notes.filter((n) => n.slotIndex === lastNote.slotIndex);
        const localIdx = slotList.findIndex((n) => n.id === lastNote.id);
        setSelectedSlotIndex(lastNote.slotIndex);
        setActiveSlotNoteIndex(localIdx >= 0 ? localIdx : 0);
      } else {
        if (selectedSlotIndex !== null) setSelectedSlotIndex(null);
        setActiveSlotNoteIndex(0);
        setActivePlaybackSlotRange(null);
      }
    } else if (activeSlotNoteIndex >= selectedSlotNotes.length) {
      setActiveSlotNoteIndex(selectedSlotNotes.length - 1);
    }
  }, [
    activeAlphaUi,
    workspaceMode,
    parsedMonitorChart.notes,
    selectedSlotIndex,
    selectedSlotNotes.length,
    activeSlotNoteIndex,
  ]);

  const selectedNoteRange = useMemo(() => {
    if (!activeAlphaUi || selectedSlotNotes.length === 0) return null;
    const n = selectedSlotNotes[activeSlotNoteIndex] ?? selectedSlotNotes[0];
    return n ? { start: n.charStart, end: n.charEnd } : null;
  }, [activeAlphaUi, selectedSlotNotes, activeSlotNoteIndex]);

  const handleOutputSelectionChange = useCallback(
    (start: number, end: number) => {
      if (workspaceModeRef.current !== 'quick' && !configRef.current.alphaMode) return;
      const matched = findSlotSelection(parsedMonitorChart.notes, start, end);
      if (!matched) {
        setSelectedSlotIndex(null);
        setActiveSlotNoteIndex(0);
        return;
      }
      setSelectedSlotIndex(matched.slotIndex);
      const localIdx = matched.slotNotes.findIndex((n) => n.id === matched.activeNote.id);
      setActiveSlotNoteIndex(localIdx >= 0 ? localIdx : 0);
    },
    [parsedMonitorChart.notes]
  );

  const handleConfigChange = useCallback((patch: Partial<GeneratorConfig>) => {
    setActiveHistoryId(null);
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleAlphaMode = useCallback((nextAlpha: boolean) => {
    setActiveHistoryId(null);
    if (!nextAlpha && workspaceModeRef.current === 'quick') {
      workspaceModeRef.current = 'template';
      setWorkspaceMode('template');
      autoRefreshOutputRef.current = true;
      setAutoRefreshOutput(true);
    }
    setConfig((prev) => {
      if (nextAlpha) {
        return { ...prev, alphaMode: true };
      }
      // Turning Alpha OFF: preserve RGB tokens in template so they render as atomic white RRGGBB/RRGGBB1...
      // and automatically restore back to RGB/RGB1... when Alpha is re-enabled!
      const rgbIds = new Set(prev.rgbVars.map((r) => r.id));
      const nextActiveVarId = rgbIds.has(prev.activeVarId)
        ? prev.xVars[0]?.id ?? 'x_1'
        : prev.activeVarId;
      return {
        ...prev,
        alphaMode: false,
        activeVarId: nextActiveVarId,
      };
    });
  }, []);

  const handleAddVariable = useCallback((category: VarCategory) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      const id = `${category}_${++varIdSeq}`;
      if (category === 'x') {
        const nextName = allocateNextAutoXName(prev.xVars);
        const appended = [...prev.xVars, createXVariable(id, nextName, false, 't')];
        const reconciled = reconcileAutoXNames(appended);
        return {
          ...prev,
          xVars: reconciled,
          activeVarId: id,
        };
      }
      return {
        ...prev,
        rgbVars: [...prev.rgbVars, createRgbVariable(id)],
        activeVarId: id,
      };
    });
  }, []);

  const handleRenameXVariable = useCallback(
    (varId: string, rawNewName: string): { ok: true } | { ok: false; error: string } => {
      const cur = configRef.current;
      const target = cur.xVars.find((v) => v.id === varId);
      if (!target) return { ok: false, error: '变量不存在' };

      const validation = validateXVariableName(rawNewName, varId, cur.xVars);
      if (!validation.ok) return validation;

      const newName = validation.name;
      setActiveHistoryId(null);
      setConfig((prev) => {
        const prevTarget = prev.xVars.find((v) => v.id === varId);
        if (!prevTarget) return prev;
        const oldName = prevTarget.name;
        const renamed = prev.xVars.map((v) => {
          if (v.id === varId) {
            return { ...v, name: newName, userNamed: true };
          }
          if (oldName !== newName) {
            return {
              ...v,
              formula: rewriteFormulaIdentifiers(v.formula, { [oldName]: newName }, true),
            };
          }
          return v;
        });
        const reconciled = reconcileAutoXNames(renamed);
        return { ...prev, xVars: reconciled };
      });
      return { ok: true };
    },
    []
  );

  const commitRemoveVariable = useCallback((varId: string) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      let xVars = prev.xVars;
      let rgbVars = prev.rgbVars;

      const targetX = xVars.find((v) => v.id === varId);
      if (targetX && xVars.length > 1) {
        const deletedName = targetX.name;
        const remaining = xVars
          .filter((v) => v.id !== varId)
          .map((v) => ({
            ...v,
            formula: rewriteFormulaIdentifiers(v.formula, { [deletedName]: null }, true),
          }));
        xVars = reconcileAutoXNames(remaining);
      } else if (rgbVars.some((v) => v.id === varId) && rgbVars.length > 1) {
        rgbVars = rgbVars.filter((v) => v.id !== varId);
      } else {
        return prev;
      }

      const template = normalizeTemplate(
        prev.template.filter((p) => !(p.kind === 'token' && p.varId === varId))
      );
      const activeVarId =
        prev.activeVarId === varId ? xVars[0].id : prev.activeVarId;

      return { ...prev, xVars, rgbVars, template, activeVarId };
    });
  }, []);

  const handleRemoveVariable = useCallback(
    (varId: string) => {
      const cur = configRef.current;
      const targetX = cur.xVars.find((v) => v.id === varId);
      if (targetX && cur.xVars.length > 1) {
        const referencingNames: string[] = [];
        cur.xVars.forEach((other) => {
          if (other.id === varId || other.mode !== 'formula') return;
          const refs = extractFormulaIdentifiers(other.formula, true);
          if (refs.includes(targetX.name)) {
            referencingNames.push(other.name);
          }
        });
        if (referencingNames.length > 0) {
          setPendingDeleteX({ varId, varName: targetX.name, referencingNames });
          return;
        }
      }
      commitRemoveVariable(varId);
    },
    [commitRemoveVariable]
  );

  const handleXVarChange = useCallback(
    (varId: string, patch: Partial<XVariableConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        xVars: prev.xVars.map((v) => (v.id === varId ? { ...v, ...patch } : v)),
      }));
    },
    []
  );

  const handleXChannelChange = useCallback(
    (varId: string, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        xVars: prev.xVars.map((v) =>
          v.id === varId ? { ...v, channel: patchChannelWithReset(v.channel, patch) } : v
        ),
      }));
    },
    []
  );

  const handleRgbSubChange = useCallback((varId: string, sub: RgbSubChannel) => {
    setConfig((prev) => ({
      ...prev,
      rgbVars: prev.rgbVars.map((v) =>
        v.id === varId ? { ...v, activeSub: sub } : v
      ),
    }));
  }, []);

  const handleRgbModeChange = useCallback((varId: string, rgbMode: RgbEditMode) => {
    setActiveHistoryId(null);
    setConfig((prev) => ({
      ...prev,
      rgbVars: prev.rgbVars.map((v) =>
        v.id === varId ? { ...v, rgbMode } : v
      ),
    }));
  }, []);

  const handleRgbGradientChange = useCallback(
    (varId: string, patch: Partial<RgbGradientConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId ? { ...v, gradient: { ...v.gradient, ...patch } } : v
        ),
      }));
    },
    []
  );

  const handleRgbGradientChannelChange = useCallback(
    (varId: string, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId
            ? {
                ...v,
                gradient: {
                  ...v.gradient,
                  channel: patchChannelWithReset(v.gradient.channel, patch),
                },
              }
            : v
        ),
      }));
    },
    []
  );

  const handleConvertRgbGradientToChannels = useCallback((varId: string) => {
    setActiveHistoryId(null);
    setConfig((prev) => ({
      ...prev,
      rgbVars: prev.rgbVars.map((v) =>
        v.id === varId ? convertRgbGradientToChannelBeziers(v, prev.randomSeed) : v
      ),
    }));
  }, []);

  const handleRgbAxisChange = useCallback(
    (varId: string, axis: RgbAxis, patch: Partial<RgbAxisConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId ? { ...v, [axis]: { ...v[axis], ...patch } } : v
        ),
      }));
    },
    []
  );

  const handleRgbAxisChannelChange = useCallback(
    (varId: string, axis: RgbAxis, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId
            ? {
                ...v,
                [axis]: {
                  ...v[axis],
                  channel: patchChannelWithReset(v[axis].channel, patch),
                },
              }
            : v
        ),
      }));
    },
    []
  );

  const handleQuickChange = useCallback((patch: Partial<QuickPositionConfig>) => {
    if (patch.positionMode !== undefined) {
      setSelectedSlotIndex(null);
    }
    setQuickConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleQuickChannelChange = useCallback((patch: Partial<CurveChannelConfig>) => {
    setQuickConfig((prev) => ({
      ...prev,
      channel: patchChannelWithReset(prev.channel, patch),
    }));
  }, []);

  const handleAqChange = useCallback((patch: Partial<AqConvertConfig>) => {
    setAqConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleArgChange = useCallback((patch: Partial<ArgConvertConfig>) => {
    setArgConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleArgChannelChange = useCallback((patch: Partial<CurveChannelConfig>) => {
    setArgConfig((prev) => ({
      ...prev,
      channel: patchChannelWithReset(prev.channel, patch),
    }));
  }, []);

  const handleArgPreChange = useCallback((patch: Partial<ArgPreAdvanceConfig>) => {
    setArgConfig((prev) => ({
      ...prev,
      preAdvance: { ...prev.preAdvance, ...patch },
    }));
  }, []);

  const handleArgPreChannelChange = useCallback((patch: Partial<CurveChannelConfig>) => {
    setArgConfig((prev) => ({
      ...prev,
      preAdvance: {
        ...prev.preAdvance,
        channel: patchChannelWithReset(prev.preAdvance.channel, patch),
      },
    }));
  }, []);

  const handleArgPostChannelChange = useCallback((patch: Partial<CurveChannelConfig>) => {
    setArgConfig((prev) => ({
      ...prev,
      postHitChannel: patchChannelWithReset(prev.postHitChannel, patch),
    }));
  }, []);

  const handleSpacingChange = useCallback((patch: Partial<SpacingConvertConfig>) => {
    setSpacingConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSpacingStageChange = useCallback(
    (stage: 'stage1' | 'stage2', patch: Partial<SpacingStageConfig>) => {
      setSpacingConfig((prev) => ({
        ...prev,
        ...(stage === 'stage2' ? { stage2UserEdited: true } : {}),
        [stage]: { ...prev[stage], ...patch },
      }));
    },
    []
  );

  const handleSpacingStageChannelChange = useCallback(
    (
      stage: 'stage1' | 'stage2',
      which: 'spacingChannel' | 'overallChannel',
      patch: Partial<CurveChannelConfig>
    ) => {
      setSpacingConfig((prev) => ({
        ...prev,
        ...(stage === 'stage2' ? { stage2UserEdited: true } : {}),
        [stage]: {
          ...prev[stage],
          [which]:
            patch.bezierAnchors !== undefined
              ? { ...prev[stage][which], ...patch }
              : patchChannelWithReset(prev[stage][which], patch),
        },
      }));
    },
    []
  );

  const handleSpectrumChange = useCallback((patch: Partial<HoldSpectrumConfig>) => {
    setSpectrumConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleOrganizeChange = useCallback((patch: Partial<ChartOrganizeConfig>) => {
    setOrganizeConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleBeatSwapChange = useCallback((patch: Partial<BeatSwapConfig>) => {
    setBeatSwapConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleFakeFixChange = useCallback((patch: Partial<FakeFixConfig>) => {
    setFakeFixConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleQuickSubFeatureChange = useCallback((next: QuickSubFeature) => {
    quickSubFeatureRef.current = next;
    setQuickSubFeature(next);
    autoRefreshOutputRef.current = true;
    setAutoRefreshOutput(true);
    setSelectedSlotIndex(null);
    setActiveSlotNoteIndex(0);
    setActivePlaybackSlotRange(null);
  }, []);

  const handleWorkspaceModeChange = useCallback((next: AppWorkspaceMode) => {
    if (next === 'quick' && !configRef.current.alphaMode) return;
    workspaceModeRef.current = next;
    setWorkspaceMode(next);
    autoRefreshOutputRef.current = true;
    setAutoRefreshOutput(true);
    setSelectedSlotIndex(null);
    setActiveSlotNoteIndex(0);
    setActivePlaybackSlotRange(null);
  }, []);

  const handleAnchorsChange = useCallback(
    (varId: string, nextAnchors: BezierAnchor[], rgbAxis?: RgbAxis) => {
      if (varId === QUICK_POS_VAR_ID) {
        setQuickConfig((prev) => ({
          ...prev,
          channel: { ...prev.channel, bezierAnchors: nextAnchors },
        }));
        return;
      }
      if (varId === ARG_VAR_ID) {
        setArgConfig((prev) => ({
          ...prev,
          channel: { ...prev.channel, bezierAnchors: nextAnchors },
        }));
        return;
      }
      if (varId === ARG_PRE_VAR_ID) {
        setArgConfig((prev) => ({
          ...prev,
          preAdvance: {
            ...prev.preAdvance,
            channel: { ...prev.preAdvance.channel, bezierAnchors: nextAnchors },
          },
        }));
        return;
      }
      if (varId === ARG_POST_VAR_ID) {
        setArgConfig((prev) => ({
          ...prev,
          postHitChannel: { ...prev.postHitChannel, bezierAnchors: nextAnchors },
        }));
        return;
      }
      if (varId === SPACING_S1_RATIO_VAR_ID) {
        setSpacingConfig((prev) => ({
          ...prev,
          stage1: {
            ...prev.stage1,
            spacingChannel: { ...prev.stage1.spacingChannel, bezierAnchors: nextAnchors },
          },
        }));
        return;
      }
      if (varId === SPACING_S1_OVERALL_VAR_ID) {
        setSpacingConfig((prev) => ({
          ...prev,
          stage1: {
            ...prev.stage1,
            overallChannel: { ...prev.stage1.overallChannel, bezierAnchors: nextAnchors },
          },
        }));
        return;
      }
      if (varId === SPACING_S2_RATIO_VAR_ID) {
        setSpacingConfig((prev) => ({
          ...prev,
          stage2UserEdited: true,
          stage2: {
            ...prev.stage2,
            spacingChannel: { ...prev.stage2.spacingChannel, bezierAnchors: nextAnchors },
          },
        }));
        return;
      }
      if (varId === SPACING_S2_OVERALL_VAR_ID) {
        setSpacingConfig((prev) => ({
          ...prev,
          stage2UserEdited: true,
          stage2: {
            ...prev.stage2,
            overallChannel: { ...prev.stage2.overallChannel, bezierAnchors: nextAnchors },
          },
        }));
        return;
      }
      setActiveHistoryId(null);
      setConfig((prev) => {
        if (rgbAxis) {
          return {
            ...prev,
            rgbVars: prev.rgbVars.map((v) =>
              v.id === varId
                ? {
                    ...v,
                    [rgbAxis]: {
                      ...v[rgbAxis],
                      channel: { ...v[rgbAxis].channel, bezierAnchors: nextAnchors },
                    },
                  }
                : v
            ),
          };
        }
        if (prev.rgbVars.some((v) => v.id === varId)) {
          return {
            ...prev,
            rgbVars: prev.rgbVars.map((v) =>
              v.id === varId
                ? {
                    ...v,
                    gradient: {
                      ...v.gradient,
                      channel: { ...v.gradient.channel, bezierAnchors: nextAnchors },
                    },
                  }
                : v
            ),
          };
        }
        return {
          ...prev,
          xVars: prev.xVars.map((v) =>
            v.id === varId
              ? { ...v, channel: { ...v.channel, bezierAnchors: nextAnchors } }
              : v
          ),
        };
      });
    },
    []
  );

  const handleResetAnchors = useCallback((varId: string, rgbAxis?: RgbAxis) => {
    if (varId === QUICK_POS_VAR_ID) {
      setQuickConfig((prev) => {
        const easing = EASING_MAP[prev.channel.easingId] ?? EASINGS[0];
        return {
          ...prev,
          channel: {
            ...prev.channel,
            bezierAnchors: createAnchorsFromEasing(easing, prev.channel.power),
          },
        };
      });
      return;
    }
    if (varId === ARG_VAR_ID) {
      setArgConfig((prev) => {
        const easing = EASING_MAP[prev.channel.easingId] ?? EASINGS[0];
        return {
          ...prev,
          channel: {
            ...prev.channel,
            bezierAnchors: createAnchorsFromEasing(easing, prev.channel.power),
          },
        };
      });
      return;
    }
    if (varId === ARG_PRE_VAR_ID) {
      setArgConfig((prev) => {
        const easing = EASING_MAP[prev.preAdvance.channel.easingId] ?? EASINGS[0];
        return {
          ...prev,
          preAdvance: {
            ...prev.preAdvance,
            channel: {
              ...prev.preAdvance.channel,
              bezierAnchors: createAnchorsFromEasing(easing, prev.preAdvance.channel.power),
            },
          },
        };
      });
      return;
    }
    if (varId === ARG_POST_VAR_ID) {
      setArgConfig((prev) => {
        const easing = EASING_MAP[prev.postHitChannel.easingId] ?? EASINGS[0];
        return {
          ...prev,
          postHitChannel: {
            ...prev.postHitChannel,
            bezierAnchors: createAnchorsFromEasing(easing, prev.postHitChannel.power),
          },
        };
      });
      return;
    }
    if (
      varId === SPACING_S1_RATIO_VAR_ID ||
      varId === SPACING_S1_OVERALL_VAR_ID ||
      varId === SPACING_S2_RATIO_VAR_ID ||
      varId === SPACING_S2_OVERALL_VAR_ID
    ) {
      const stageKey =
        varId === SPACING_S1_RATIO_VAR_ID || varId === SPACING_S1_OVERALL_VAR_ID
          ? 'stage1'
          : 'stage2';
      const chKey =
        varId === SPACING_S1_RATIO_VAR_ID || varId === SPACING_S2_RATIO_VAR_ID
          ? 'spacingChannel'
          : 'overallChannel';
      setSpacingConfig((prev) => {
        const curCh = prev[stageKey][chKey];
        const easing = EASING_MAP[curCh.easingId] ?? EASINGS[0];
        return {
          ...prev,
          ...(stageKey === 'stage2' ? { stage2UserEdited: true } : {}),
          [stageKey]: {
            ...prev[stageKey],
            [chKey]: {
              ...curCh,
              bezierAnchors: createAnchorsFromEasing(easing, curCh.power),
            },
          },
        };
      });
      return;
    }
    setActiveHistoryId(null);
    setConfig((prev) => {
      const resetCh = (ch: CurveChannelConfig): CurveChannelConfig => {
        const easing = EASING_MAP[ch.easingId] ?? EASINGS[0];
        return { ...ch, bezierAnchors: createAnchorsFromEasing(easing, ch.power) };
      };
      if (rgbAxis) {
        return {
          ...prev,
          rgbVars: prev.rgbVars.map((v) =>
            v.id === varId
              ? {
                  ...v,
                  [rgbAxis]: { ...v[rgbAxis], channel: resetCh(v[rgbAxis].channel) },
                }
              : v
          ),
        };
      }
      if (prev.rgbVars.some((v) => v.id === varId)) {
        return {
          ...prev,
          rgbVars: prev.rgbVars.map((v) =>
            v.id === varId
              ? {
                  ...v,
                  gradient: {
                    ...v.gradient,
                    channel: resetCh(v.gradient.channel),
                  },
                }
              : v
          ),
        };
      }
      return {
        ...prev,
        xVars: prev.xVars.map((v) =>
          v.id === varId ? { ...v, channel: resetCh(v.channel) } : v
        ),
      };
    });
  }, []);

  const handleExportAppStateCode = useCallback((): string => {
    return exportAppStateCode({
      config: configRef.current,
      workspaceMode: workspaceModeRef.current,
      quickSubFeature: quickSubFeatureRef.current,
      quickConfig: quickConfigRef.current,
      aqConfig: aqConfigRef.current,
      argConfig: argConfigRef.current,
      spacingConfig: spacingConfigRef.current,
      spectrumConfig: spectrumConfigRef.current,
      organizeConfig: organizeConfigRef.current,
      beatSwapConfig: beatSwapConfigRef.current,
      fakeFixConfig: fakeFixConfigRef.current,
      playbackBpm: playbackBpmRef.current,
      playbackDiv: playbackDivRef.current,
      baseRingSpeed: baseRingSpeedRef.current,
      trackPlaybackRate: trackPlaybackRateRef.current,
      trackLoop: trackLoopRef.current,
    });
  }, []);

  const handleImportAppState = useCallback(
    (next: AppExportState, opts?: { silent?: boolean }) => {
      const silent = Boolean(opts?.silent);
      setActiveHistoryId(null);
      skipNextHoistBpmRef.current = true;
      skipNextHoistDivRef.current = true;
      workspaceModeRef.current = next.workspaceMode;
      quickSubFeatureRef.current = next.quickSubFeature;
      setWorkspaceMode(next.workspaceMode);
      setQuickSubFeature(next.quickSubFeature);
      setConfig(next.config);
      setQuickConfig(next.quickConfig);
      setAqConfig(next.aqConfig);
      if (next.argConfig) setArgConfig(next.argConfig);
      if (next.spacingConfig) setSpacingConfig(next.spacingConfig);
      setSpectrumConfig(next.spectrumConfig);
      setOrganizeConfig(next.organizeConfig);
      if (next.beatSwapConfig) setBeatSwapConfig(next.beatSwapConfig);
      if (next.fakeFixConfig) setFakeFixConfig(next.fakeFixConfig);
      setPlaybackBpm(next.playbackBpm);
      setPlaybackDiv(next.playbackDiv);
      setBaseRingSpeed(next.baseRingSpeed);
      setTrackPlaybackRate(next.trackPlaybackRate);
      setTrackLoop(next.trackLoop);
      autoRefreshOutputRef.current = true;
      setAutoRefreshOutput(true);
      const importedOutput =
        next.workspaceMode === 'quick' && next.config.alphaMode
          ? next.quickSubFeature === 'aq_sv'
            ? convertChartToAqSv(next.aqConfig, next.baseRingSpeed).outputText
            : next.quickSubFeature === 'arg_sv'
            ? generateArgConvertResult(next.argConfig ?? createDefaultArgConvertConfig(), next.baseRingSpeed).outputText
            : next.quickSubFeature === 'spacing_sv'
            ? generateSpacingConvertResult(next.spacingConfig ?? createDefaultSpacingConvertConfig(next.baseRingSpeed), next.baseRingSpeed).outputText
            : next.quickSubFeature === 'hold_spectrum'
            ? generateHoldSpectrumChart(next.spectrumConfig, audioDataRef.current, next.baseRingSpeed).outputText
            : next.quickSubFeature === 'chart_organize'
            ? runChartOrganize(next.organizeConfig, next.baseRingSpeed).outputText
            : next.quickSubFeature === 'beat_swap'
            ? generateBeatSwapResult(next.beatSwapConfig ?? createDefaultBeatSwapConfig()).outputText
            : next.quickSubFeature === 'fake_fix'
            ? runFakeOverflowFix(next.fakeFixConfig ?? createDefaultFakeFixConfig()).outputText
            : generateQuickPositionResult(next.quickConfig, next.baseRingSpeed).outputText
          : generateText(next.config).outputText;
      setEditableOutput(importedOutput);
      setSelectedSlotIndex(null);
      setActiveSlotNoteIndex(0);
      setActivePlaybackSlotRange(null);
      if (!silent) {
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);
      }
    },
    []
  );

  const handleRetentionModeChange = useCallback((next: StateRetentionMode) => {
    setRetentionMode(next);
    retentionModeRef.current = next;
    saveRetentionMode(next);
  }, []);

  const handleAutoSaveConfigChange = useCallback((next: AutoSaveConfig) => {
    setAutoSaveConfig(next);
    saveAutoSaveConfig(next);
  }, []);

  const handleManualSaveState = useCallback(async () => {
    const mode = retentionModeRef.current;
    if (mode === 'off') {
      showTopToast('当前状态保留已关闭（可在左上角设置中开启）', 'warn', 2600);
      return;
    }
    const code = handleExportAppStateCode();
    const res = await saveWorkspaceSnapshot(mode, code);
    if (res.ok) {
      lastSavedCodeRef.current = code;
      isDirtyRef.current = false;
      playSuccess();
      showTopToast('保存成功！', 'ok', 2200);
    } else {
      showTopToast(res.error ?? '保存失败', 'warn', 3200);
    }
  }, [handleExportAppStateCode, showTopToast]);

  const handleSaveNewPreset = useCallback(
    async (rawName: string) => {
      const moduleLabel = getDefaultPresetModuleName(
        workspaceModeRef.current,
        configRef.current.alphaMode,
        quickSubFeatureRef.current
      );
      const uniqueName = generateUniquePresetName(rawName || moduleLabel, presets);
      const now = Date.now();
      const entry: UserPreset = {
        id: `preset_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name: uniqueName,
        moduleLabel,
        code: handleExportAppStateCode(),
        createdAt: now,
        updatedAt: now,
      };
      const next = [entry, ...presets];
      setPresets(next);
      const res = await saveUserPresets(next);
      if (res.ok) {
        showTopToast(`已收藏预设：${uniqueName}`, 'ok', 2200);
      } else {
        showTopToast(res.error ?? '预设保存失败', 'warn', 3200);
      }
    },
    [presets, handleExportAppStateCode, showTopToast]
  );

  const handleLoadPreset = useCallback(
    (preset: UserPreset) => {
      const decoded = importAppStateCode(preset.code);
      if (!decoded.ok) {
        showTopToast(`预设解析失败：${decoded.error}`, 'warn', 3000);
        return;
      }
      handleImportAppState(decoded.state);
      showTopToast(`已加载预设：${preset.name}`, 'ok', 2200);
    },
    [handleImportAppState, showTopToast]
  );

  const handleOverwritePreset = useCallback(
    async (preset: UserPreset) => {
      const moduleLabel = getDefaultPresetModuleName(
        workspaceModeRef.current,
        configRef.current.alphaMode,
        quickSubFeatureRef.current
      );
      const code = handleExportAppStateCode();
      const next = presets.map((p) =>
        p.id === preset.id ? { ...p, code, moduleLabel, updatedAt: Date.now() } : p
      );
      setPresets(next);
      const res = await saveUserPresets(next);
      if (res.ok) {
        showTopToast(`已更新预设：${preset.name}`, 'ok', 2200);
      } else {
        showTopToast(res.error ?? '预设更新失败', 'warn', 3200);
      }
    },
    [presets, handleExportAppStateCode, showTopToast]
  );

  const handleRenamePreset = useCallback(
    async (presetId: string, nextName: string) => {
      const clean = nextName.trim();
      if (!clean) return;
      const next = presets.map((p) =>
        p.id === presetId ? { ...p, name: clean, updatedAt: Date.now() } : p
      );
      setPresets(next);
      await saveUserPresets(next);
    },
    [presets]
  );

  const handleDeletePreset = useCallback(
    async (presetId: string) => {
      const next = presets.filter((p) => p.id !== presetId);
      setPresets(next);
      await saveUserPresets(next);
    },
    [presets]
  );

  const handleClearAllCache = useCallback(async () => {
    await clearAllAppStorage();
    setPresets([]);
    setHistory([]);
    setActiveHistoryId(null);
    setRetentionMode('off');
    retentionModeRef.current = 'off';
    setAutoSaveConfig({ enabled: false, intervalSec: 60 });
    setAppTheme('neon-dark');
    applyAppTheme('neon-dark');
    setSoundEnabled(true);
    setSoundVolume(1);
    handleImportAppState(
      {
        config: createDefaultConfig(),
        workspaceMode: 'template',
        quickSubFeature: 'note_position',
        quickConfig: createDefaultQuickPositionConfig(),
        aqConfig: createDefaultAqConvertConfig(),
        argConfig: createDefaultArgConvertConfig(),
        spacingConfig: createDefaultSpacingConvertConfig(7.5),
        spectrumConfig: createDefaultHoldSpectrumConfig(),
        organizeConfig: createDefaultChartOrganizeConfig(),
        beatSwapConfig: createDefaultBeatSwapConfig(),
        fakeFixConfig: createDefaultFakeFixConfig(),
        playbackBpm: 120,
        playbackDiv: 16,
        baseRingSpeed: 7.5,
        trackPlaybackRate: 1,
        trackLoop: true,
      },
      { silent: true }
    );
    lastSavedCodeRef.current = '';
    isDirtyRef.current = false;
    showTopToast('已清空本地缓存并恢复默认设置', 'info', 2600);
  }, [handleImportAppState, showTopToast]);

  // Startup hydration: welcome toast, presets, persisted history, and retained workspace state
  useEffect(() => {
    let cancelled = false;
    const savedName = loadUsername();
    if (savedName) {
      showTopToast(`欢迎回来！${savedName}`, 'info', 3000);
    }

    (async () => {
      const [loadedPresets, loadedHistory] = await Promise.all([
        loadUserPresets(),
        loadPersistedHistory(),
      ]);
      if (cancelled) return;
      if (loadedPresets.length > 0) setPresets(loadedPresets);
      if (loadedHistory.length > 0) setHistory(loadedHistory);

      const mode = retentionModeRef.current;
      if (mode === 'session' || mode === 'persistent') {
        const snap = await loadWorkspaceSnapshot(mode);
        if (!cancelled && snap) {
          const decoded = importAppStateCode(snap);
          if (decoded.ok) {
            handleImportAppState(decoded.state, { silent: true });
            lastSavedCodeRef.current = snap;
          }
        }
      }
      if (!cancelled) {
        requestAnimationFrame(() => {
          if (!lastSavedCodeRef.current) {
            lastSavedCodeRef.current = handleExportAppStateCode();
          }
          isDirtyRef.current = false;
          hydratedRef.current = true;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mark workspace dirty after initial hydration whenever any core workspace setting changes
  useEffect(() => {
    if (!hydratedRef.current) return;
    isDirtyRef.current = true;
  }, [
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
  ]);

  // Persist user playback habits cleanly (skip transient audio-locked playbackRate)
  useEffect(() => {
    if (!hydratedRef.current) return;
    patchUserHabits({ baseRingSpeed, trackLoop });
  }, [baseRingSpeed, trackLoop]);

  useEffect(() => {
    if (!hydratedRef.current || audioRateLocked) return;
    patchUserHabits({ trackPlaybackRate });
  }, [trackPlaybackRate, audioRateLocked]);

  // Persist generation history to IndexedDB + gzip (debounced 400ms)
  useEffect(() => {
    if (!hydratedRef.current) return;
    const t = window.setTimeout(() => {
      void savePersistedHistory(history);
    }, 400);
    return () => window.clearTimeout(t);
  }, [history]);

  // Timed auto-save (optional, default OFF)
  useEffect(() => {
    if (!autoSaveConfig.enabled || retentionMode === 'off') return;
    const ms = Math.max(10_000, autoSaveConfig.intervalSec * 1000);
    const id = window.setInterval(async () => {
      if (!isDirtyRef.current) return;
      const code = handleExportAppStateCode();
      if (code === lastSavedCodeRef.current) {
        isDirtyRef.current = false;
        return;
      }
      const res = await saveWorkspaceSnapshot(retentionMode, code);
      if (res.ok) {
        lastSavedCodeRef.current = code;
        isDirtyRef.current = false;
        showTopToast('已自动保存', 'ok', 1800);
      }
    }, ms);
    return () => window.clearInterval(id);
  }, [autoSaveConfig, retentionMode, handleExportAppStateCode, showTopToast]);

  // Unload behavior:
  // - 'session': save once synchronously to sessionStorage on pagehide so F5 refresh preserves state
  // - 'persistent': prompt user if there are unsaved modifications
  useEffect(() => {
    const onPageHide = () => {
      if (retentionModeRef.current === 'session') {
        saveSessionSnapshotSync(handleExportAppStateCode());
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (retentionModeRef.current === 'session') {
        saveSessionSnapshotSync(handleExportAppStateCode());
        return;
      }
      if (retentionModeRef.current === 'persistent' && isDirtyRef.current) {
        const curCode = handleExportAppStateCode();
        if (curCode !== lastSavedCodeRef.current) {
          e.preventDefault();
          e.returnValue = '';
        } else {
          isDirtyRef.current = false;
        }
      }
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [handleExportAppStateCode]);

  const handleExplicitGenerate = useCallback(() => {
    playGenerate();

    if (workspaceModeRef.current === 'quick' && configRef.current.alphaMode) {
      if (quickSubFeatureRef.current === 'fake_fix') {
        const curFf = fakeFixConfigRef.current;
        const nextRes = runFakeOverflowFix(curFf);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '修复失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '修复完成';
        const charCount = nextRes.outputText.length;
        const summary = `fake超界修复 · 流速${curFf.viewRingSpeed} · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'fake_fix' &&
          latest.fakeFixConfig &&
          areFakeFixConfigsEqual(curFf, latest.fakeFixConfig)
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '修复失败',
            fakeFixConfig: cloneFakeFixConfig(curFf),
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '修复失败',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'fake_fix',
          fakeFixConfig: cloneFakeFixConfig(curFf),
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      if (quickSubFeatureRef.current === 'beat_swap') {
        const curBs = beatSwapConfigRef.current;
        const nextRes = generateBeatSwapResult(curBs);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '生成失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '生成完成';
        const presetName =
          BEAT_SWAP_SV_PRESETS.find((p) => p.id === curBs.svStyle)?.name ?? curBs.svStyle;
        const charCount = nextRes.outputText.length;
        const summary = `拍位互换/特效 · ${presetName} · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'beat_swap' &&
          latest.beatSwapConfig &&
          areBeatSwapConfigsEqual(curBs, latest.beatSwapConfig)
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
            beatSwapConfig: cloneBeatSwapConfig(curBs),
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'beat_swap',
          beatSwapConfig: cloneBeatSwapConfig(curBs),
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      if (quickSubFeatureRef.current === 'chart_organize') {
        const curOrg = organizeConfigRef.current;
        const nextRes = runChartOrganize(curOrg, baseRingSpeedRef.current);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '整理失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '整理完成';
        const charCount = nextRes.outputText.length;
        const summary = `整理谱面 · ${describeOrganizeAction(curOrg)} · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'chart_organize' &&
          latest.organizeConfig &&
          areChartOrganizeConfigsEqual(curOrg, latest.organizeConfig)
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '（空结果）',
            organizeConfig: cloneChartOrganizeConfig(curOrg),
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '（空结果）',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'chart_organize',
          organizeConfig: cloneChartOrganizeConfig(curOrg),
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      if (quickSubFeatureRef.current === 'hold_spectrum') {
        const curSp = spectrumConfigRef.current;
        const curHs = baseRingSpeedRef.current;
        const nextRes = generateHoldSpectrumChart(curSp, audioDataRef.current, curHs);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '生成失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '生成正常';
        const charCount = nextRes.outputText.length;
        const modeTag = curSp.noteMode === 'tap' ? 'Tap' : 'Hold';
        const summary = `频谱模拟(${modeTag}) · {${curSp.div}} · ${curSp.enabledLanes.length}轨 · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'hold_spectrum' &&
          latest.spectrumConfig &&
          areHoldSpectrumConfigsEqual(curSp, latest.spectrumConfig, curHs, latest.baseRingSpeed ?? 7.5)
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
            spectrumConfig: cloneHoldSpectrumConfig(curSp),
            baseRingSpeed: curHs,
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'hold_spectrum',
          spectrumConfig: cloneHoldSpectrumConfig(curSp),
          baseRingSpeed: curHs,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      if (quickSubFeatureRef.current === 'spacing_sv') {
        const curSpc = spacingConfigRef.current;
        const curHs = baseRingSpeedRef.current;
        const nextSeed = generateRandomSeed(curSpc.randomSeed);
        const nextSpc: SpacingConvertConfig = { ...curSpc, randomSeed: nextSeed };
        const nextRes = generateSpacingConvertResult(nextSpc, curHs);
        setSpacingConfig(nextSpc);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '生成失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '生成完成';
        const charCount = nextRes.outputText.length;
        const modeTag = nextSpc.syncAfterFirstHit ? '同步结束SV' : '两段独立';
        const summary = `音符间距变速(${modeTag}) · 变速${nextSpc.leadDurationExpr} · ${nextSpc.groupSlotCount}槽/组 · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'spacing_sv' &&
          latest.spacingConfig &&
          areSpacingConvertConfigsEqualIgnoringSeed(nextSpc, latest.spacingConfig) &&
          Math.abs(curHs - (latest.baseRingSpeed ?? 7.5)) < 1e-4
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
            spacingConfig: cloneSpacingConvertConfig(nextSpc),
            baseRingSpeed: curHs,
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'spacing_sv',
          spacingConfig: cloneSpacingConvertConfig(nextSpc),
          baseRingSpeed: curHs,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      if (quickSubFeatureRef.current === 'arg_sv') {
        const curArg = argConfigRef.current;
        const curHs = baseRingSpeedRef.current;
        const nextSeed = generateRandomSeed(curArg.randomSeed);
        const nextArg: ArgConvertConfig = { ...curArg, randomSeed: nextSeed };
        const nextRes = generateArgConvertResult(nextArg, curHs);
        setArgConfig(nextArg);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '生成失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '生成完成';
        const charCount = nextRes.outputText.length;
        const modeTag = nextArg.controlMode === 'note_position' ? '位置调控' : 'SV曲线';
        const summary = `arg变速(${modeTag}) · 提前${nextArg.leadDurationExpr} · ${nextArg.groupSlotCount}槽/组 · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'arg_sv' &&
          latest.argConfig &&
          areArgConvertConfigsEqualIgnoringSeed(nextArg, latest.argConfig) &&
          Math.abs(curHs - (latest.baseRingSpeed ?? 7.5)) < 1e-4
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
            argConfig: cloneArgConvertConfig(nextArg),
            baseRingSpeed: curHs,
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'arg_sv',
          argConfig: cloneArgConvertConfig(nextArg),
          baseRingSpeed: curHs,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      if (quickSubFeatureRef.current === 'aq_sv') {
        const curAq = aqConfigRef.current;
        const curHs = baseRingSpeedRef.current;
        if (aqDebounceTimerRef.current) {
          window.clearTimeout(aqDebounceTimerRef.current);
          aqDebounceTimerRef.current = 0;
        }
        setDebouncedAqConfig(curAq);
        const nextRes = convertChartToAqSv(curAq, curHs);
        autoRefreshOutputRef.current = true;
        setAutoRefreshOutput(true);
        setEditableOutput(nextRes.outputText);
        setSelectedSlotIndex(null);
        setOutputFlash((n) => n + 1);
        setPulseGenerate(true);
        setTimeout(() => setPulseGenerate(false), 260);

        const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
        const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
        const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
        const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
        const statusTitle = hasError
          ? nextRes.errorMessage ?? '转换失败'
          : hasWarn
          ? firstWarn ?? '存在警告'
          : '转换正常';
        const charCount = nextRes.outputText.length;
        const summary = `AQ 变速 · ≤{${curAq.maxDiv}} · 间距${curAq.noteSpacing} · ${charCount}字`;

        const latest = historyRef.current[0];
        if (
          latest &&
          latest.workspaceMode === 'quick' &&
          latest.quickSubFeature === 'aq_sv' &&
          latest.aqConfig &&
          areAqConvertConfigsEqual(curAq, latest.aqConfig, curHs, latest.baseRingSpeed ?? 7.5)
        ) {
          const updatedEntry: HistoryEntry = {
            ...latest,
            timestamp: formatNowTime(),
            summary,
            charCount,
            status,
            statusTitle,
            outputText: nextRes.outputText || nextRes.errorMessage || '转换失败',
            aqConfig: cloneAqConvertConfig(curAq),
            baseRingSpeed: curHs,
            seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
          };
          setHistory((prev) =>
            prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
          );
          setActiveHistoryId(latest.id);
          setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
          return;
        }

        const id = `hist_${Date.now()}_${historySeq++}`;
        const entry: HistoryEntry = {
          id,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '转换失败',
          config: cloneConfig(configRef.current),
          workspaceMode: 'quick',
          quickSubFeature: 'aq_sv',
          aqConfig: cloneAqConvertConfig(curAq),
          baseRingSpeed: curHs,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
        setActiveHistoryId(id);
        return;
      }

      const curQ = quickConfigRef.current;
      const curHs = baseRingSpeedRef.current;
      const nextSeed = generateRandomSeed(curQ.randomSeed);
      const nextQ: QuickPositionConfig = { ...curQ, randomSeed: nextSeed };
      const nextRes = generateQuickPositionResult(nextQ, curHs);
      setQuickConfig(nextQ);
      autoRefreshOutputRef.current = true;
      setAutoRefreshOutput(true);
      setEditableOutput(nextRes.outputText);
      setSelectedSlotIndex(null);
      setOutputFlash((n) => n + 1);
      setPulseGenerate(true);
      setTimeout(() => setPulseGenerate(false), 260);

      const hasError = !nextRes.ok || !nextRes.allValid || Boolean(nextRes.alphaOutputReport?.hasErrors);
      const hasWarn = Boolean(nextRes.alphaOutputReport?.hasWarnings);
      const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
      const firstWarn = nextRes.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
      const statusTitle = hasError
        ? nextRes.errorMessage ?? '生成失败'
        : hasWarn
        ? firstWarn ?? '存在警告'
        : '生成正常';
      const dur = resolveQuickDuration(
        nextQ.durationExpr,
        nextQ.bpm,
        nextQ.useSvFunction ? nextQ.maxFuncDiv : nextQ.div,
        nextQ.useSvFunction ? 65536 : 500
      );
      const durLabel = dur.ok ? `${dur.actualBeatLabel}` : nextQ.durationExpr.trim();
      const modeTag =
        nextQ.positionMode === 'slide'
          ? 'Slide'
          : nextQ.positionMode === 'hold_tail'
          ? 'Hold尾判'
          : 'Tap';
      const fnTag = nextQ.useSvFunction ? ` · SV函数≤{${nextQ.maxFuncDiv}}` : '';
      const targetLabel = nextQ.targets.length === 0 ? '全局' : nextQ.targets.join('+');
      const charCount = nextRes.outputText.length;
      const summary = `音符位置调控(${modeTag}${fnTag}) · ${targetLabel} · ${durLabel} · ${charCount}字`;

      const latest = historyRef.current[0];
      if (
        latest &&
        latest.workspaceMode === 'quick' &&
        latest.quickSubFeature === 'note_position' &&
        latest.quickConfig &&
        areQuickPositionConfigsEqualIgnoringSeed(
          nextQ,
          latest.quickConfig,
          curHs,
          latest.baseRingSpeed ?? 7.5
        )
      ) {
        const updatedEntry: HistoryEntry = {
          ...latest,
          timestamp: formatNowTime(),
          summary,
          charCount,
          status,
          statusTitle,
          outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
          quickConfig: cloneQuickPositionConfig(nextQ),
          baseRingSpeed: curHs,
          seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
        };
        setHistory((prev) =>
          prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
        );
        setActiveHistoryId(latest.id);
        setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
        return;
      }

      const id = `hist_${Date.now()}_${historySeq++}`;
      const entry: HistoryEntry = {
        id,
        timestamp: formatNowTime(),
        summary,
        charCount,
        status,
        statusTitle,
        outputText: nextRes.outputText || nextRes.errorMessage || '生成失败',
        config: cloneConfig(configRef.current),
        workspaceMode: 'quick',
        quickSubFeature: 'note_position',
        quickConfig: cloneQuickPositionConfig(nextQ),
        baseRingSpeed: curHs,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 50));
      setActiveHistoryId(id);
      return;
    }

    const curCfg = configRef.current;
    // Refresh global random seed on every explicit generate action
    const nextSeed = generateRandomSeed(curCfg.randomSeed);
    const nextCfg: GeneratorConfig = { ...curCfg, randomSeed: nextSeed };
    const nextResult = generateText(nextCfg);

    setConfig(nextCfg);
    autoRefreshOutputRef.current = true;
    setAutoRefreshOutput(true);
    setEditableOutput(nextResult.outputText);
    setOutputFlash((n) => n + 1);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 260);

    const hasTemplateContent = nextCfg.template.some((p) =>
      p.kind === 'token' ? true : p.value.length > 0
    );
    if (!hasTemplateContent && !nextResult.outputText) return;

    const alphaSyntaxError = Boolean(
      nextCfg.alphaMode &&
        (nextResult.alphaTemplateReport?.hasErrors || nextResult.alphaOutputReport?.hasErrors)
    );
    const hasError = !nextResult.ok || !nextResult.allValid || alphaSyntaxError;
    const hasWarn = Boolean(
      nextCfg.alphaMode &&
        (nextResult.hasOutOfBounds ||
          nextResult.alphaTemplateReport?.hasWarnings ||
          nextResult.alphaOutputReport?.hasWarnings)
    );
    const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
    const firstWarnMsg =
      nextResult.alphaTemplateReport?.issues.find((i) => i.severity === 'warning')?.message ??
      nextResult.alphaOutputReport?.issues.find((i) => i.severity === 'warning')?.message;
    const statusTitle = hasError
      ? nextResult.errorMessage ??
        nextResult.alphaTemplateReport?.issues.find((i) => i.severity === 'error')?.message ??
        nextResult.alphaOutputReport?.issues.find((i) => i.severity === 'error')?.message ??
        '存在报错'
      : hasWarn
      ? nextResult.hasOutOfBounds
        ? '存在数值超限警告'
        : firstWarnMsg ?? '存在语法警告'
      : '生成正常';

    const charCount = nextResult.outputText.length;
    let summary: string;

    if (nextCfg.alphaMode) {
      const varCount = nextCfg.xVars.length + nextCfg.rgbVars.length;
      if (!hasError) {
        const genericParts = nextCfg.template.map((p) =>
          p.kind === 'text'
            ? { kind: 'text' as const, value: p.value }
            : { kind: 'token' as const, tokenId: p.varId }
        );
        const topCommas = countTopLevelTemplateCommas(genericParts);
        const slotItemCount = topCommas === 0 ? 1 : nextCfg.sampleCount * topCommas;
        summary = `Alpha 模式 · ${varCount}变量 · ${slotItemCount}项 · ${charCount}字`;
      } else {
        summary = `Alpha 模式 · ${varCount}变量 · ${charCount}字`;
      }
    } else {
      const varCount = nextCfg.xVars.length;
      summary = `普通模式 · ${varCount}变量 · ${nextCfg.sampleCount}点 · ${charCount}字`;
    }

    const latest = historyRef.current[0];
    if (
      latest &&
      latest.workspaceMode !== 'quick' &&
      areGenerationConfigsEqualIgnoringSeed(nextCfg, latest.config)
    ) {
      // Settings match the latest history record: overwrite only its seed & output and highlight it!
      const updatedEntry: HistoryEntry = {
        ...latest,
        timestamp: formatNowTime(),
        summary,
        charCount,
        status,
        statusTitle,
        outputText: nextResult.outputText || nextResult.errorMessage || '生成失败',
        config: cloneConfig(nextCfg),
        seedRefreshCount: (latest.seedRefreshCount ?? 0) + 1,
      };
      setHistory((prev) =>
        prev.length > 0 ? [updatedEntry, ...prev.slice(1)] : [updatedEntry]
      );
      setActiveHistoryId(latest.id);
      setHistoryRefreshSignal({ id: latest.id, tick: Date.now() });
      return;
    }

    const id = `hist_${Date.now()}_${historySeq++}`;
    const entry: HistoryEntry = {
      id,
      timestamp: formatNowTime(),
      summary,
      charCount,
      status,
      statusTitle,
      outputText: nextResult.outputText || nextResult.errorMessage || '生成失败',
      config: cloneConfig(nextCfg),
    };
    setHistory((prev) => [entry, ...prev].slice(0, 50));
    setActiveHistoryId(id);
  }, []);

  const handleRestoreHistory = useCallback((entry: HistoryEntry) => {
    playRestore();
    autoRefreshOutputRef.current = true;
    setAutoRefreshOutput(true);
    if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'fake_fix' && entry.fakeFixConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'fake_fix';
      setWorkspaceMode('quick');
      setQuickSubFeature('fake_fix');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setFakeFixConfig(cloneFakeFixConfig(entry.fakeFixConfig));
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'beat_swap' && entry.beatSwapConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'beat_swap';
      setWorkspaceMode('quick');
      setQuickSubFeature('beat_swap');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setBeatSwapConfig(cloneBeatSwapConfig(entry.beatSwapConfig));
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'chart_organize' && entry.organizeConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'chart_organize';
      setWorkspaceMode('quick');
      setQuickSubFeature('chart_organize');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setOrganizeConfig(cloneChartOrganizeConfig(entry.organizeConfig));
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'hold_spectrum' && entry.spectrumConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'hold_spectrum';
      setWorkspaceMode('quick');
      setQuickSubFeature('hold_spectrum');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setSpectrumConfig(cloneHoldSpectrumConfig(entry.spectrumConfig));
      if (entry.baseRingSpeed !== undefined) {
        setBaseRingSpeed(entry.baseRingSpeed);
      }
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'spacing_sv' && entry.spacingConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'spacing_sv';
      setWorkspaceMode('quick');
      setQuickSubFeature('spacing_sv');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setSpacingConfig(cloneSpacingConvertConfig(entry.spacingConfig));
      if (entry.baseRingSpeed !== undefined) {
        setBaseRingSpeed(entry.baseRingSpeed);
      }
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'arg_sv' && entry.argConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'arg_sv';
      setWorkspaceMode('quick');
      setQuickSubFeature('arg_sv');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setArgConfig(cloneArgConvertConfig(entry.argConfig));
      if (entry.baseRingSpeed !== undefined) {
        setBaseRingSpeed(entry.baseRingSpeed);
      }
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickSubFeature === 'aq_sv' && entry.aqConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'aq_sv';
      setWorkspaceMode('quick');
      setQuickSubFeature('aq_sv');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setAqConfig(cloneAqConvertConfig(entry.aqConfig));
      if (entry.baseRingSpeed !== undefined) {
        setBaseRingSpeed(entry.baseRingSpeed);
      }
      setSelectedSlotIndex(null);
    } else if (entry.workspaceMode === 'quick' && entry.quickConfig) {
      workspaceModeRef.current = 'quick';
      quickSubFeatureRef.current = 'note_position';
      setWorkspaceMode('quick');
      setQuickSubFeature('note_position');
      setConfig((prev) => ({ ...prev, alphaMode: true }));
      setQuickConfig(cloneQuickPositionConfig(entry.quickConfig));
      if (entry.baseRingSpeed !== undefined) {
        setBaseRingSpeed(entry.baseRingSpeed);
      }
      setSelectedSlotIndex(null);
    } else {
      workspaceModeRef.current = 'template';
      setWorkspaceMode('template');
      setConfig(cloneConfig(entry.config));
    }
    setEditableOutput(entry.outputText);
    setOutputFlash((n) => n + 1);
    setActiveHistoryId(entry.id);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 200);
  }, []);

  const handleDeleteHistory = useCallback((id: string) => {
    playSoftDelete();
    setHistory((prev) => prev.filter((item) => item.id !== id));
    setActiveHistoryId((cur) => (cur === id ? null : cur));
  }, []);

  const handleClearHistory = useCallback(() => {
    playSoftDelete();
    setHistory([]);
    setActiveHistoryId(null);
  }, []);

  const handleToggleClampBounds = useCallback((next: boolean) => {
    setConfig((prev) => ({ ...prev, alphaClampBounds: next }));
  }, []);

  useEffect(() => {
    const isEditableTarget = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
      if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'textbox') {
        return true;
      }
      if (tag === 'INPUT') {
        const type = (el as HTMLInputElement).type?.toLowerCase() ?? 'text';
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file'].includes(type);
      }
      return false;
    };

    const isSpaceKey = (e: KeyboardEvent) =>
      (e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey;

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        void handleManualSaveState();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleExplicitGenerate();
        return;
      }
      // Spacebar play/pause & prevent accidental page scrolling whenever not editing text inputs
      if (isSpaceKey(e)) {
        const activeEl = document.activeElement as HTMLElement | null;
        const targetEl = e.target as HTMLElement | null;
        if (!isEditableTarget(activeEl) && !isEditableTarget(targetEl)) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            const ev = new CustomEvent('rtg:space-toggle-play', { cancelable: true });
            window.dispatchEvent(ev);
            if (!ev.defaultPrevented) {
              const curveEv = new CustomEvent('rtg:space-toggle-curve', { cancelable: true });
              window.dispatchEvent(curveEv);
            }
          }
        }
      }
    };
    const onKeyPress = (e: KeyboardEvent) => {
      if (isSpaceKey(e)) {
        const activeEl = document.activeElement as HTMLElement | null;
        const targetEl = e.target as HTMLElement | null;
        if (!isEditableTarget(activeEl) && !isEditableTarget(targetEl)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (isSpaceKey(e)) {
        const activeEl = document.activeElement as HTMLElement | null;
        const targetEl = e.target as HTMLElement | null;
        if (!isEditableTarget(activeEl) && !isEditableTarget(targetEl)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    const onGlobalWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keypress', onKeyPress, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('wheel', onGlobalWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keypress', onKeyPress, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('wheel', onGlobalWheel);
    };
  }, [handleExplicitGenerate, handleManualSaveState]);

  const isArgPreCurveActive =
    isArgActive &&
    !isZeroDurationExpr(argConfig.preAdvance.durationExpr) &&
    argCurveTarget === 'pre';

  const isArgPostCurveActive =
    isArgActive &&
    argConfig.postHitEnabled &&
    argCurveTarget === 'post';

  const argDurRes = useMemo(() => {
    const effBpm = argResult.hoistedBpm ?? argConfig.fallbackBpm;
    const gridDiv =
      argConfig.svSynthesisMode === 'sv_func' ? argConfig.maxFuncDiv : argConfig.sampleDiv;
    return resolveQuickDuration(argConfig.leadDurationExpr, effBpm, gridDiv, 2048);
  }, [
    argResult.hoistedBpm,
    argConfig.fallbackBpm,
    argConfig.leadDurationExpr,
    argConfig.svSynthesisMode,
    argConfig.maxFuncDiv,
    argConfig.sampleDiv,
  ]);

  const effectiveCurveConfig: GeneratorConfig = useMemo(() => {
    if (!isQuickActive) return config;
    if (isSpacingActive) {
      const effTarget: SpacingCurveTarget =
        spacingConfig.syncAfterFirstHit &&
        (spacingCurveTarget === 's2_spacing' || spacingCurveTarget === 's2_overall')
          ? 's1_overall'
          : spacingCurveTarget;
      const isS1 = effTarget === 's1_spacing' || effTarget === 's1_overall';
      const isOv = effTarget === 's1_overall' || effTarget === 's2_overall';
      const st = isS1 ? spacingConfig.stage1 : spacingConfig.stage2;

      if (isOv) {
        const varId = isS1 ? SPACING_S1_OVERALL_VAR_ID : SPACING_S2_OVERALL_VAR_ID;
        const isOvPos = isS1 && st.overallControlMode === 'note_position';
        const isS2Linked = !isS1 && Boolean(spacingConfig.stage2LinkPrev);
        const linkedOvStart = Number.isFinite(spacingResult.spacingStage1EndSv)
          ? spacingResult.spacingStage1EndSv!
          : 1;
        const endTargetR = isS1
          ? spacingResult.spacingStage1TargetEndR !== undefined &&
            Number.isFinite(spacingResult.spacingStage1TargetEndR)
            ? spacingResult.spacingStage1TargetEndR
            : st.destroyRadius
          : st.destroyRadius;
        const ovSamples = isS1
          ? spacingResult.spacingOverallSamples
          : spacingResult.spacingStage2OverallSamples;
        const derivedSamples = Math.max(17, Math.min(ovSamples?.length ?? 81, 129));
        let effectiveFormula = st.overallFormula;
        if (isS1 && isOvPos && st.overallMode === 'formula' && st.alignOverallFormulaToDestroy) {
          const alignOffset = computeQuickFormulaAlignOffset(
            st.overallFormula,
            endTargetR,
            spacingConfig.randomSeed
          );
          if (alignOffset !== null && Math.abs(alignOffset) >= 1e-6) {
            const cleanAbs = Number(Math.abs(alignOffset).toFixed(6));
            const signOp = alignOffset >= 0 ? '+' : '-';
            effectiveFormula = `(${st.overallFormula}) ${signOp} ${cleanAbs}`;
          }
        } else if (isS2Linked && st.overallMode === 'formula') {
          const compiled = compileMathExpression(st.overallFormula, { allowedVars: ['t'] });
          if (compiled.ok) {
            try {
              const f0 = compiled.evaluate({ t: 0 }, spacingConfig.randomSeed);
              const alignOffset = Number.isFinite(f0) ? linkedOvStart - f0 : null;
              if (alignOffset !== null && Math.abs(alignOffset) >= 1e-6) {
                const cleanAbs = Number(Math.abs(alignOffset).toFixed(6));
                const signOp = alignOffset >= 0 ? '+' : '-';
                effectiveFormula = `(${st.overallFormula}) ${signOp} ${cleanAbs}`;
              }
            } catch {
              // ignore
            }
          }
        }
        return {
          ...config,
          alphaMode: false,
          xVars: [
            {
              id: varId,
              name: isOvPos ? 'r' : 'sv',
              userNamed: true,
              mode: st.overallMode,
              channel:
                isS1 && isOvPos
                  ? { ...st.overallChannel, rightValue: endTargetR }
                  : isS2Linked
                  ? { ...st.overallChannel, leftValue: linkedOvStart }
                  : st.overallChannel,
              formula: effectiveFormula,
            },
          ],
          activeVarId: varId,
          sampleCount: derivedSamples,
          precision: spacingConfig.precision,
          randomSeed: spacingConfig.randomSeed,
        };
      }

      const varId = isS1 ? SPACING_S1_RATIO_VAR_ID : SPACING_S2_RATIO_VAR_ID;
      const isS2Linked = !isS1 && Boolean(spacingConfig.stage2LinkPrev);
      const linkedSpStart = Number.isFinite(spacingResult.spacingStage1SpacingEnd)
        ? spacingResult.spacingStage1SpacingEnd!
        : spacingConfig.stage1.spacingChannel.rightValue;
      const spSamples = isS1 ? spacingResult.samples : spacingResult.spacingStage2RatioSamples;
      const derivedSamples = Math.max(17, Math.min(spSamples?.length ?? 81, 129));
      let effectiveSpFormula = st.spacingFormula;
      if (isS2Linked && st.spacingMode === 'formula') {
        const compiled = compileMathExpression(st.spacingFormula, { allowedVars: ['t'] });
        if (compiled.ok) {
          try {
            const f0 = compiled.evaluate({ t: 0 }, spacingConfig.randomSeed);
            const alignOffset = Number.isFinite(f0) ? linkedSpStart - f0 : null;
            if (alignOffset !== null && Math.abs(alignOffset) >= 1e-6) {
              const cleanAbs = Number(Math.abs(alignOffset).toFixed(6));
              const signOp = alignOffset >= 0 ? '+' : '-';
              effectiveSpFormula = `(${st.spacingFormula}) ${signOp} ${cleanAbs}`;
            }
          } catch {
            // ignore
          }
        }
      }
      return {
        ...config,
        alphaMode: false,
        xVars: [
          {
            id: varId,
            name: 's',
            userNamed: true,
            mode: st.spacingMode,
            channel: isS2Linked
              ? { ...st.spacingChannel, leftValue: linkedSpStart }
              : st.spacingChannel,
            formula: effectiveSpFormula,
          },
        ],
        activeVarId: varId,
        sampleCount: derivedSamples,
        precision: spacingConfig.precision,
        randomSeed: spacingConfig.randomSeed,
      };
    }
    if (isArgActive) {
      if (isArgPreCurveActive) {
        const pre = argConfig.preAdvance;
        const isPrePos = pre.controlMode === 'note_position';
        const effectivePreEndR =
          argResult.argPreTargetEndR !== undefined && Number.isFinite(argResult.argPreTargetEndR)
            ? argResult.argPreTargetEndR
            : pre.destroyRadius;
        const preSamplesLen = argResult.argPreSamples?.length ?? 65;
        const derivedSamples = Math.max(17, Math.min(preSamplesLen, 129));
        let effectiveFormula = pre.formula;
        if (isPrePos && pre.mode === 'formula' && pre.alignFormulaEndToDestroy) {
          const alignOffset = computeQuickFormulaAlignOffset(
            pre.formula,
            effectivePreEndR,
            argConfig.randomSeed
          );
          if (alignOffset !== null && Math.abs(alignOffset) >= 1e-6) {
            const cleanAbs = Number(Math.abs(alignOffset).toFixed(6));
            const signOp = alignOffset >= 0 ? '+' : '-';
            effectiveFormula = `(${pre.formula}) ${signOp} ${cleanAbs}`;
          }
        }
        return {
          ...config,
          alphaMode: false,
          xVars: [
            {
              id: ARG_PRE_VAR_ID,
              name: isPrePos ? 'pre_r' : 'pre_sv',
              userNamed: true,
              mode: pre.mode,
              channel: isPrePos
                ? { ...pre.channel, rightValue: effectivePreEndR }
                : pre.channel,
              formula: effectiveFormula,
            },
          ],
          activeVarId: ARG_PRE_VAR_ID,
          sampleCount: derivedSamples,
          precision: argConfig.precision,
          randomSeed: argConfig.randomSeed,
        };
      }
      if (isArgPostCurveActive) {
        const postSamplesLen = argResult.argPostHitSamples?.length ?? 65;
        const derivedSamples = Math.max(17, Math.min(postSamplesLen, 129));
        return {
          ...config,
          alphaMode: false,
          xVars: [
            {
              id: ARG_POST_VAR_ID,
              name: 'post_sv',
              userNamed: true,
              mode: argConfig.postHitMode,
              channel: argConfig.postHitChannel,
              formula: argConfig.postHitFormula,
            },
          ],
          activeVarId: ARG_POST_VAR_ID,
          sampleCount: derivedSamples,
          precision: argConfig.precision,
          randomSeed: argConfig.randomSeed,
        };
      }
      const isArgPos = argConfig.controlMode === 'note_position';
      const derivedSamples = Math.max(17, Math.min(argResult.samples.length || 65, 129));
      let effectiveFormula = argConfig.formula;
      if (isArgPos && argConfig.mode === 'formula' && argConfig.alignFormulaEndToDestroy) {
        const alignOffset = computeQuickFormulaAlignOffset(
          argConfig.formula,
          argConfig.destroyRadius,
          argConfig.randomSeed
        );
        if (alignOffset !== null && Math.abs(alignOffset) >= 1e-6) {
          const cleanAbs = Number(Math.abs(alignOffset).toFixed(6));
          const signOp = alignOffset >= 0 ? '+' : '-';
          effectiveFormula = `(${argConfig.formula}) ${signOp} ${cleanAbs}`;
        }
      }
      return {
        ...config,
        alphaMode: false,
        xVars: [
          {
            id: ARG_VAR_ID,
            name: isArgPos ? 'r' : 'sv',
            userNamed: true,
            mode: argConfig.mode,
            channel: isArgPos
              ? { ...argConfig.channel, rightValue: argConfig.destroyRadius }
              : argConfig.channel,
            formula: effectiveFormula,
          },
        ],
        activeVarId: ARG_VAR_ID,
        sampleCount: derivedSamples,
        precision: argConfig.precision,
        randomSeed: argConfig.randomSeed,
      };
    }
    const rawSamples = quickDurRes.ok ? quickDurRes.svSlotCount + 1 : 17;
    const derivedSamples = quickConfig.useSvFunction
      ? Math.max(17, Math.min(rawSamples, 97))
      : rawSamples;
    const isSlidePos = quickConfig.positionMode === 'slide';
    let effectiveFormula = quickConfig.formula;
    if (!isSlidePos && quickConfig.mode === 'formula' && quickConfig.alignFormulaEndToDestroy) {
      const alignOffset = computeQuickFormulaAlignOffset(
        quickConfig.formula,
        quickConfig.destroyRadius,
        quickConfig.randomSeed
      );
      if (alignOffset !== null && Math.abs(alignOffset) >= 1e-6) {
        const cleanAbs = Number(Math.abs(alignOffset).toFixed(6));
        const signOp = alignOffset >= 0 ? '+' : '-';
        effectiveFormula = `(${quickConfig.formula}) ${signOp} ${cleanAbs}`;
      }
    }
    return {
      ...config,
      alphaMode: false,
      xVars: [
        {
          id: QUICK_POS_VAR_ID,
          name: isSlidePos ? 'p' : 'r',
          userNamed: true,
          mode: quickConfig.mode,
          channel: isSlidePos
            ? quickConfig.channel
            : {
                ...quickConfig.channel,
                rightValue: quickConfig.destroyRadius,
              },
          formula: effectiveFormula,
        },
      ],
      activeVarId: QUICK_POS_VAR_ID,
      sampleCount: derivedSamples,
      precision: quickConfig.precision,
      randomSeed: quickConfig.randomSeed,
    };
  }, [
    isQuickActive,
    isArgActive,
    isArgPreCurveActive,
    isArgPostCurveActive,
    isSpacingActive,
    spacingCurveTarget,
    config,
    quickConfig,
    quickDurRes,
    argConfig,
    argResult.samples.length,
    argResult.argPreSamples?.length,
    argResult.argPostHitSamples?.length,
    argResult.argPreTargetEndR,
    spacingConfig,
    spacingResult.spacingStage1EndSv,
    spacingResult.spacingStage1SpacingEnd,
    spacingResult.samples.length,
    spacingResult.spacingOverallSamples?.length,
    spacingResult.spacingStage2RatioSamples?.length,
    spacingResult.spacingStage2OverallSamples?.length,
    spacingResult.spacingStage1TargetEndR,
    spacingResult.spacingRefHitT,
  ]);

  const effectiveSpacingTarget: SpacingCurveTarget =
    spacingConfig.syncAfterFirstHit &&
    (spacingCurveTarget === 's2_spacing' || spacingCurveTarget === 's2_overall')
      ? 's1_overall'
      : spacingCurveTarget;
  const isSpacingS1OverallPos =
    isSpacingActive &&
    effectiveSpacingTarget === 's1_overall' &&
    spacingConfig.stage1.overallControlMode === 'note_position';
  const isSpacingS2OverallPos = false;
  const isSpacingOverallPosActive = isSpacingS1OverallPos || isSpacingS2OverallPos;

  const isAllLanesMonitor =
    isAqActive ||
    isSpectrumActive ||
    isBeatSwapActive ||
    isFakeFixActive ||
    isArgActive ||
    isSpacingActive ||
    (isOrganizeActive && organizePreviewMode === 'all_lanes');

  const currentPresetModuleLabel = useMemo(
    () => getDefaultPresetModuleName(workspaceMode, config.alphaMode, quickSubFeature),
    [workspaceMode, config.alphaMode, quickSubFeature]
  );
  const defaultPresetName = useMemo(
    () => generateUniquePresetName(currentPresetModuleLabel, presets),
    [currentPresetModuleLabel, presets]
  );

  return (
    <>
    {topToast &&
      typeof document !== 'undefined' &&
      createPortal(
        <div
          key={topToast.id}
          className={`app-top-toast tone-${topToast.tone}`}
          role="status"
          aria-live="polite"
        >
          {topToast.tone === 'ok' ? (
            <CheckCircle2 size={14} />
          ) : topToast.tone === 'warn' ? (
            <AlertTriangle size={14} />
          ) : (
            <Sparkles size={14} />
          )}
          <span>{topToast.text}</span>
        </div>,
        document.body
      )}
    <SettingsMenu
      theme={appTheme}
      onThemeChange={handleThemeChange}
      retentionMode={retentionMode}
      onRetentionModeChange={handleRetentionModeChange}
      autoSaveConfig={autoSaveConfig}
      onAutoSaveConfigChange={handleAutoSaveConfigChange}
      onClearAllCache={handleClearAllCache}
    />
    <PresetLibraryModal
      open={presetsOpen}
      presets={presets}
      defaultPresetName={defaultPresetName}
      currentModuleLabel={currentPresetModuleLabel}
      onClose={() => setPresetsOpen(false)}
      onSaveNewPreset={handleSaveNewPreset}
      onLoadPreset={handleLoadPreset}
      onOverwritePreset={handleOverwritePreset}
      onRenamePreset={handleRenamePreset}
      onDeletePreset={handleDeletePreset}
    />
    <main className={activeAlphaUi ? 'app-shell has-monitor' : 'app-shell'}>
      <AriakeLauncher visible={config.alphaMode} />
      <div
        className={
          activeAlphaUi
            ? isAllLanesMonitor
              ? 'app-grid has-monitor aq-lanes'
              : 'app-grid has-monitor'
            : 'app-grid'
        }
      >
        <div className="left-stack">
          <ConfigPanel
            workspaceMode={workspaceMode}
            quickSubFeature={quickSubFeature}
            config={config}
            quickConfig={quickConfig}
            aqConfig={aqConfig}
            argConfig={argConfig}
            argPreEndSv={argResult.argPreEndSv ?? 1}
            argActiveNoteCount={argResult.argActiveNoteCount ?? 0}
            argPreTargetEndR={argResult.argPreTargetEndR}
            argCurveTarget={argCurveTarget}
            spacingConfig={spacingConfig}
            spacingCurveTarget={effectiveSpacingTarget}
            spacingActiveNoteCount={spacingResult.spacingActiveNoteCount ?? 0}
            spacingStage1DurSec={spacingResult.spacingStage1DurSec ?? 1.6}
            spacingStage2DurSec={spacingResult.spacingStage2DurSec ?? 1.6}
            spacingStage1EndSv={spacingResult.spacingStage1EndSv ?? 1}
            spacingStage1SpacingEnd={
              spacingResult.spacingStage1SpacingEnd ?? spacingConfig.stage1.spacingChannel.rightValue
            }
            spacingSyncedPostSv={spacingResult.spacingSyncedPostSv ?? 1}
            spacingStage1TargetEndR={spacingResult.spacingStage1TargetEndR}
            spacingStage2RefHitT={spacingResult.spacingRefHitT ?? 0.5}
            spectrumConfig={spectrumConfig}
            audioData={audioData}
            organizeConfig={organizeConfig}
            beatSwapConfig={beatSwapConfig}
            fakeFixConfig={fakeFixConfig}
            baseRingSpeed={baseRingSpeed}
            formulaErrors={result.formulaErrors}
            alphaTemplateReport={
              workspaceMode === 'template' ? result.alphaTemplateReport : null
            }
            pulseGenerate={pulseGenerate}
            onWorkspaceModeChange={handleWorkspaceModeChange}
            onQuickSubFeatureChange={handleQuickSubFeatureChange}
            onQuickChange={handleQuickChange}
            onQuickChannelChange={handleQuickChannelChange}
            onAqChange={handleAqChange}
            onArgChange={handleArgChange}
            onArgChannelChange={handleArgChannelChange}
            onArgPreChange={handleArgPreChange}
            onArgPreChannelChange={handleArgPreChannelChange}
            onArgPostChannelChange={handleArgPostChannelChange}
            onArgCurveTargetChange={setArgCurveTarget}
            onSpacingChange={handleSpacingChange}
            onSpacingStageChange={handleSpacingStageChange}
            onSpacingStageChannelChange={handleSpacingStageChannelChange}
            onSpacingCurveTargetChange={setSpacingCurveTarget}
            onSpectrumChange={handleSpectrumChange}
            onAudioDataChange={setAudioData}
            onSpectrumAudioSync={handleSpectrumAudioSync}
            onOrganizeChange={handleOrganizeChange}
            onBeatSwapChange={handleBeatSwapChange}
            onFakeFixChange={handleFakeFixChange}
            onChange={handleConfigChange}
            onToggleAlphaMode={handleToggleAlphaMode}
            onAddVariable={handleAddVariable}
            onRemoveVariable={handleRemoveVariable}
            onRenameXVariable={handleRenameXVariable}
            onXVarChange={handleXVarChange}
            onXChannelChange={handleXChannelChange}
            onRgbSubChange={handleRgbSubChange}
            onRgbModeChange={handleRgbModeChange}
            onRgbGradientChange={handleRgbGradientChange}
            onRgbGradientChannelChange={handleRgbGradientChannelChange}
            onConvertRgbGradientToChannels={handleConvertRgbGradientToChannels}
            onRgbAxisChange={handleRgbAxisChange}
            onRgbAxisChannelChange={handleRgbAxisChannelChange}
            onExportAppStateCode={handleExportAppStateCode}
            onImportAppState={handleImportAppState}
            presetCount={presets.length}
            onOpenPresets={() => setPresetsOpen(true)}
            onGenerate={handleExplicitGenerate}
          />

          <HistoryCard
            entries={history}
            activeId={activeHistoryId}
            refreshSignal={historyRefreshSignal}
            onRestore={handleRestoreHistory}
            onDelete={handleDeleteHistory}
            onClear={handleClearHistory}
          />
        </div>

        <div className="right-stack">
          {!isAqActive && !isSpectrumActive && !isOrganizeActive && !isBeatSwapActive && !isFakeFixActive && (
          <CurveCard
            config={effectiveCurveConfig}
            samples={
              isSpacingActive
                ? effectiveSpacingTarget === 's1_overall' && spacingResult.spacingOverallSamples
                  ? spacingResult.spacingOverallSamples
                  : effectiveSpacingTarget === 's2_spacing' &&
                    spacingResult.spacingStage2RatioSamples
                  ? spacingResult.spacingStage2RatioSamples
                  : effectiveSpacingTarget === 's2_overall' &&
                    spacingResult.spacingStage2OverallSamples
                  ? spacingResult.spacingStage2OverallSamples
                  : spacingResult.samples
                : isArgPreCurveActive && argResult.argPreSamples
                ? argResult.argPreSamples
                : isArgPostCurveActive && argResult.argPostHitSamples
                ? argResult.argPostHitSamples
                : result.samples
            }
            playbackBpm={effectiveBpm}
            playbackDiv={effectiveDiv}
            showPlaybackBpmDiv={!isQuickActive && config.alphaMode}
            invertYAxis={
              (isQuickPosActive && quickConfig.invertYAxis) ||
              (isSpacingS1OverallPos && spacingConfig.stage1.invertYAxis) ||
              (isSpacingS2OverallPos && spacingConfig.stage2.invertYAxis) ||
              (isArgPreCurveActive &&
                argConfig.preAdvance.controlMode === 'note_position' &&
                argConfig.preAdvance.invertYAxis) ||
              (isArgActive &&
                !isArgPreCurveActive &&
                !isArgPostCurveActive &&
                argConfig.controlMode === 'note_position' &&
                argConfig.invertYAxis)
            }
            showInvertYAxisToggle={
              isQuickPosActive ||
              isSpacingOverallPosActive ||
              (isArgPreCurveActive && argConfig.preAdvance.controlMode === 'note_position') ||
              (isArgActive &&
                !isArgPreCurveActive &&
                !isArgPostCurveActive &&
                argConfig.controlMode === 'note_position')
            }
            onInvertYAxisChange={(invertYAxis) => {
              if (isSpacingS1OverallPos) handleSpacingStageChange('stage1', { invertYAxis });
              else if (isSpacingS2OverallPos) handleSpacingStageChange('stage2', { invertYAxis });
              else if (isArgPreCurveActive) handleArgPreChange({ invertYAxis });
              else if (isArgActive && !isArgPostCurveActive) handleArgChange({ invertYAxis });
              else handleQuickChange({ invertYAxis });
            }}
            lockEndAnchor={
              (isQuickPosActive && quickConfig.positionMode !== 'slide') ||
              isSpacingS1OverallPos ||
              (isArgPreCurveActive && argConfig.preAdvance.controlMode === 'note_position') ||
              (isArgActive &&
                !isArgPreCurveActive &&
                !isArgPostCurveActive &&
                argConfig.controlMode === 'note_position')
            }
            activeHighlightRange={
              isQuickPosActive
                ? quickConfig.positionMode === 'slide'
                  ? {
                      spawnVal: 0,
                      destroyVal: 1,
                      spawnLabel: 'HEAD 0',
                      destroyLabel: 'TAIL 1',
                      dashedOutside: true,
                    }
                  : {
                      spawnVal: quickConfig.spawnRadius,
                      destroyVal: quickConfig.destroyRadius,
                      appearVal:
                        quickConfig.spawnRadius -
                        (Math.abs(quickConfig.destroyRadius - quickConfig.spawnRadius) <= 1e-6
                          ? 1
                          : Math.sign(quickConfig.destroyRadius - quickConfig.spawnRadius)) *
                          2.5,
                      jlineNeg: -4.8,
                      jlinePos: 4.8,
                    }
                : isSpacingOverallPosActive
                ? (() => {
                    const st = isSpacingS1OverallPos
                      ? spacingConfig.stage1
                      : spacingConfig.stage2;
                    return {
                      spawnVal: st.spawnRadius,
                      destroyVal: st.destroyRadius,
                      appearVal:
                        st.spawnRadius -
                        (Math.abs(st.destroyRadius - st.spawnRadius) <= 1e-6
                          ? 1
                          : Math.sign(st.destroyRadius - st.spawnRadius)) *
                          2.5,
                      jlineNeg: -4.8,
                      jlinePos: 4.8,
                    };
                  })()
                : isArgPreCurveActive && argConfig.preAdvance.controlMode === 'note_position'
                ? {
                    spawnVal: argConfig.preAdvance.spawnRadius,
                    destroyVal: argConfig.preAdvance.destroyRadius,
                    appearVal:
                      argConfig.preAdvance.spawnRadius -
                      (Math.abs(
                        argConfig.preAdvance.destroyRadius - argConfig.preAdvance.spawnRadius
                      ) <= 1e-6
                        ? 1
                        : Math.sign(
                            argConfig.preAdvance.destroyRadius - argConfig.preAdvance.spawnRadius
                          )) *
                        2.5,
                    jlineNeg: -4.8,
                    jlinePos: 4.8,
                  }
                : isArgActive &&
                  !isArgPreCurveActive &&
                  !isArgPostCurveActive &&
                  argConfig.controlMode === 'note_position'
                ? {
                    spawnVal: argConfig.spawnRadius,
                    destroyVal: argConfig.destroyRadius,
                    appearVal:
                      argConfig.spawnRadius -
                      (Math.abs(argConfig.destroyRadius - argConfig.spawnRadius) <= 1e-6
                        ? 1
                        : Math.sign(argConfig.destroyRadius - argConfig.spawnRadius)) *
                        2.5,
                    jlineNeg: -4.8,
                    jlinePos: 4.8,
                  }
                : null
            }
            refHitMarker={
              isSpacingActive &&
              (effectiveSpacingTarget === 's2_spacing' ||
                effectiveSpacingTarget === 's2_overall')
                ? (() => {
                    const maxN = spacingResult.spacingActiveNoteCount ?? 0;
                    const refIdx =
                      maxN <= 0
                        ? 0
                        : Math.max(
                            0,
                            Math.min(maxN, Math.round(spacingConfig.stage2.refNoteIndex ?? 2))
                          );
                    const tHit = spacingResult.spacingRefHitT ?? 0.5;
                    if (isSpacingS2OverallPos) {
                      return {
                        t: tHit,
                        value: spacingConfig.stage2.destroyRadius,
                        label:
                          refIdx === 0
                            ? `段末 (${spacingConfig.stage2.destroyRadius})`
                            : `参照#${refIdx} 判定 (${spacingConfig.stage2.destroyRadius})`,
                      };
                    }
                    return {
                      t: tHit,
                      label: refIdx === 0 ? '段末' : `参照#${refIdx} 判定`,
                    };
                  })()
                : null
            }
            playbackDurationOverrideSec={
              isQuickPosActive && quickDurRes.ok
                ? quickDurRes.actualDurationSec
                : isSpacingActive
                ? effectiveSpacingTarget === 's1_spacing' ||
                  effectiveSpacingTarget === 's1_overall'
                  ? spacingResult.spacingStage1DurSec ?? null
                  : spacingResult.spacingStage2DurSec ?? null
                : isArgPreCurveActive && argResult.argPreDurSec
                ? argResult.argPreDurSec
                : isArgActive && argDurRes.ok
                ? argDurRes.actualDurationSec
                : null
            }
            isNotePositionMode={
              isQuickPosActive ||
              isSpacingActive ||
              (isArgPreCurveActive && argConfig.preAdvance.controlMode === 'note_position') ||
              (isArgActive &&
                !isArgPreCurveActive &&
                !isArgPostCurveActive &&
                argConfig.controlMode === 'note_position')
            }
            notePositionBpm={
              isSpacingActive
                ? spacingResult.hoistedBpm ?? spacingConfig.fallbackBpm
                : isArgActive
                ? argResult.hoistedBpm ?? argConfig.fallbackBpm
                : quickConfig.bpm
            }
            notePositionDurationSec={
              isSpacingActive
                ? effectiveSpacingTarget === 's1_spacing' ||
                  effectiveSpacingTarget === 's1_overall'
                  ? spacingResult.spacingStage1DurSec ?? 0
                  : spacingResult.spacingStage2DurSec ?? 0
                : isArgPreCurveActive
                ? argResult.argPreDurSec ?? 0
                : isArgActive
                ? argDurRes.ok
                  ? argDurRes.actualDurationSec
                  : 0
                : quickDurRes.ok
                ? quickDurRes.actualDurationSec
                : 0
            }
            curveTitleSuffix={
              isSpacingActive
                ? effectiveSpacingTarget === 's1_spacing'
                  ? '击打前间距曲线'
                  : effectiveSpacingTarget === 's1_overall'
                  ? isSpacingS1OverallPos
                    ? '击打前整体位置曲线'
                    : '击打前整体 SV 曲线'
                  : effectiveSpacingTarget === 's2_spacing'
                  ? '击打后间距曲线'
                  : isSpacingS2OverallPos
                  ? '击打后整体位置曲线'
                  : '击打后整体 SV 曲线'
                : isArgActive
                ? isArgPreCurveActive
                  ? argConfig.preAdvance.controlMode === 'note_position'
                    ? '预行进位置曲线'
                    : '预行进 SV 曲线'
                  : isArgPostCurveActive
                  ? '击打后 SV 曲线'
                  : argConfig.controlMode === 'note_position'
                  ? '变速位置曲线'
                  : '变速 SV 曲线'
                : undefined
            }
            onPlaybackBpmChange={setPlaybackBpm}
            onPlaybackDivChange={setPlaybackDiv}
            onAnchorsChange={handleAnchorsChange}
            onResetAnchors={handleResetAnchors}
          />
          )}
          <OutputCard
            result={liveOutputResult}
            outputText={displayedOutput}
            alphaMode={activeAlphaUi}
            alphaClampBounds={config.alphaClampBounds}
            flashTrigger={outputFlash}
            autoRefreshOutput={autoRefreshOutput}
            selectedNoteRange={isAllLanesMonitor ? null : selectedNoteRange}
            activePlaybackSlotRange={activePlaybackSlotRange}
            onToggleAutoRefreshOutput={handleToggleAutoRefreshOutput}
            onToggleClampBounds={handleToggleClampBounds}
            onOutputChange={handleManualOutputChange}
            onTextSelectionChange={
              isAllLanesMonitor ? undefined : handleOutputSelectionChange
            }
          />
        </div>

        {activeAlphaUi &&
          (isAllLanesMonitor ? (
            <AqStreamLaneCard
              parsedChart={parsedMonitorChart}
              baseRingSpeed={isFakeFixActive ? fakeFixConfig.viewRingSpeed : baseRingSpeed}
              playbackRate={trackPlaybackRate}
              loop={trackLoop}
              expandReachableBounds={isSpectrumActive}
              externalSync={isSpectrumActive ? externalTrackSync : null}
              lockPlaybackRate={isSpectrumActive && audioRateLocked}
              previewModeToggle={
                isOrganizeActive
                  ? { mode: organizePreviewMode, onChange: setOrganizePreviewMode }
                  : undefined
              }
              emptySubtitle={
                isSpectrumActive
                  ? '请先在左侧上传音频文件并生成频谱模拟'
                  : isBeatSwapActive
                  ? '请在左侧输入谱面段落并生成拍位互换/特效预览'
                  : isFakeFixActive
                  ? '请在左侧输入包含 FAKE 音符的谱面段落'
                  : isArgActive || isSpacingActive
                  ? '请在左侧输入待转换的谱面段落'
                  : isOrganizeActive
                  ? '请在左侧输入待整理的谱面段落'
                  : undefined
              }
              onBaseRingSpeedChange={(v) => {
                if (isFakeFixActive) {
                  handleFakeFixChange({ viewRingSpeed: v });
                } else {
                  setBaseRingSpeed(v);
                }
              }}
              onPlaybackRateChange={setTrackPlaybackRate}
              onLoopChange={setTrackLoop}
              onActivePlaybackSlotChange={setActivePlaybackSlotRange}
            />
          ) : (
            <NoteTrackCard
              parsedChart={parsedMonitorChart}
              slotNotes={selectedSlotNotes}
              activeSlotNoteIndex={activeSlotNoteIndex}
              baseRingSpeed={baseRingSpeed}
              playbackRate={trackPlaybackRate}
              loop={trackLoop}
              previewModeToggle={
                isOrganizeActive
                  ? { mode: organizePreviewMode, onChange: setOrganizePreviewMode }
                  : undefined
              }
              onBaseRingSpeedChange={setBaseRingSpeed}
              onPlaybackRateChange={setTrackPlaybackRate}
              onLoopChange={setTrackLoop}
              onSelectSlotNoteIndex={setActiveSlotNoteIndex}
              onActivePlaybackSlotChange={setActivePlaybackSlotRange}
            />
          ))}
      </div>
      {/* Confirmation Modal when deleting an x variable referenced by y formula(s) */}
      {pendingDeleteX && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除变量"
          onClick={() => setPendingDeleteX(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title confirm-modal-title">
                <AlertTriangle size={15} />
                <span>确认删除变量 {pendingDeleteX.varName}</span>
              </h3>
              <button
                type="button"
                className="modal-close"
                onClick={() => {
                  playTap();
                  setPendingDeleteX(null);
                }}
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>
            <p className="confirm-modal-desc">
              变量 <strong>{pendingDeleteX.varName}</strong> 当前已被以下变量的函数表达式引用：
              <strong className="confirm-ref-list">
                {pendingDeleteX.referencingNames.join('、')}
              </strong>
              。确定删除吗？
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  playTap();
                  setPendingDeleteX(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="confirm-danger-btn"
                onClick={() => {
                  const targetId = pendingDeleteX.varId;
                  setPendingDeleteX(null);
                  playSoftDelete();
                  commitRemoveVariable(targetId);
                }}
              >
                确定删除
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
    </>
  );
};

export default App;
