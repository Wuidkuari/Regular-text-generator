import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  Check,
  ChevronDown,
  Download,
  Pencil,
  Plus,
  Sliders,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  EASING_GROUPS,
  EASING_MAP,
  EASINGS,
  formatPiecewiseBezierCss,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  MAX_VAR_NAME_LEN,
  RgbAxis,
  RgbAxisConfig,
  RgbEditMode,
  RgbGradientConfig,
  RgbSubChannel,
  VarCategory,
  XVariableConfig,
  getAllVariableMetas,
  getAllowedXVarNames,
  getVariableMetas,
  validateXVariableName,
} from '../core/generator';
import {
  RGB_GRADIENT_ALGORITHMS,
  RgbGradientAlgorithm,
  normalizeHex6,
} from '../core/colorGradient';
import { AlphaAnalysisReport } from '../core/alphaSyntax';
import { AppExportState, importAppStateCode } from '../core/configCodec';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard } from '../utils/platform';
import {
  playRainbowToggle,
  playSoftDelete,
  playSuccess,
  playTap,
  playToggle,
} from '../utils/sound';
import { TemplateEditor } from './TemplateEditor';
import { FormulaEditor } from './FormulaEditor';
import { NumericInput } from './NumericInput';
import { QuickConfigSection } from './QuickConfigSection';
import { AppWorkspaceMode, QuickPositionConfig, QuickSubFeature } from '../core/quickGen';
import { AqConvertConfig } from '../core/aqConverter';
import { ArgConvertConfig, ArgCurveTarget, ArgPreAdvanceConfig } from '../core/argConverter';
import {
  SpacingConvertConfig,
  SpacingCurveTarget,
  SpacingStageConfig,
} from '../core/spacingConverter';
import { BeatSwapConfig } from '../core/beatSwap';
import { FakeFixConfig } from '../core/fakeOverflowFix';
import { ChartOrganizeConfig } from '../core/chartOrganizer';
import { DecodedAudioState, HoldSpectrumConfig } from '../core/holdSpectrum';
import { SpectrumAudioSyncEvent } from './HoldSpectrumSection';

interface ConfigPanelProps {
  workspaceMode: AppWorkspaceMode;
  quickSubFeature: QuickSubFeature;
  config: GeneratorConfig;
  quickConfig: QuickPositionConfig;
  aqConfig: AqConvertConfig;
  argConfig: ArgConvertConfig;
  argPreEndSv: number;
  argActiveNoteCount: number;
  argPreTargetEndR?: number;
  argCurveTarget: ArgCurveTarget;
  spacingConfig: SpacingConvertConfig;
  spacingCurveTarget: SpacingCurveTarget;
  spacingActiveNoteCount: number;
  spacingStage1DurSec: number;
  spacingStage2DurSec: number;
  spacingStage1EndSv: number;
  spacingStage1SpacingEnd: number;
  spacingSyncedPostSv: number;
  spacingStage1TargetEndR?: number;
  spacingStage2RefHitT: number;
  spectrumConfig: HoldSpectrumConfig;
  audioData: DecodedAudioState | null;
  organizeConfig: ChartOrganizeConfig;
  beatSwapConfig: BeatSwapConfig;
  fakeFixConfig: FakeFixConfig;
  baseRingSpeed: number;
  formulaErrors: Record<string, string>;
  alphaTemplateReport: AlphaAnalysisReport | null;
  pulseGenerate: boolean;
  onWorkspaceModeChange: (next: AppWorkspaceMode) => void;
  onQuickSubFeatureChange: (next: QuickSubFeature) => void;
  onQuickChange: (patch: Partial<QuickPositionConfig>) => void;
  onQuickChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onAqChange: (patch: Partial<AqConvertConfig>) => void;
  onArgChange: (patch: Partial<ArgConvertConfig>) => void;
  onArgChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onArgPreChange: (patch: Partial<ArgPreAdvanceConfig>) => void;
  onArgPreChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onArgPostChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onArgCurveTargetChange: (target: ArgCurveTarget) => void;
  onSpacingChange: (patch: Partial<SpacingConvertConfig>) => void;
  onSpacingStageChange: (stage: 'stage1' | 'stage2', patch: Partial<SpacingStageConfig>) => void;
  onSpacingStageChannelChange: (
    stage: 'stage1' | 'stage2',
    which: 'spacingChannel' | 'overallChannel',
    patch: Partial<CurveChannelConfig>
  ) => void;
  onSpacingCurveTargetChange: (target: SpacingCurveTarget) => void;
  onSpectrumChange: (patch: Partial<HoldSpectrumConfig>) => void;
  onAudioDataChange: (next: DecodedAudioState | null) => void;
  onSpectrumAudioSync?: (event: SpectrumAudioSyncEvent) => void;
  onOrganizeChange: (patch: Partial<ChartOrganizeConfig>) => void;
  onBeatSwapChange: (patch: Partial<BeatSwapConfig>) => void;
  onFakeFixChange: (patch: Partial<FakeFixConfig>) => void;
  onChange: (patch: Partial<GeneratorConfig>) => void;
  onToggleAlphaMode: (next: boolean) => void;
  onAddVariable: (category: VarCategory) => void;
  onRemoveVariable: (varId: string) => void;
  onRenameXVariable: (
    varId: string,
    nextName: string
  ) => { ok: true } | { ok: false; error: string };
  onXVarChange: (varId: string, patch: Partial<XVariableConfig>) => void;
  onXChannelChange: (varId: string, patch: Partial<CurveChannelConfig>) => void;
  onRgbSubChange: (varId: string, sub: RgbSubChannel) => void;
  onRgbModeChange: (varId: string, mode: RgbEditMode) => void;
  onRgbGradientChange: (varId: string, patch: Partial<RgbGradientConfig>) => void;
  onRgbGradientChannelChange: (varId: string, patch: Partial<CurveChannelConfig>) => void;
  onConvertRgbGradientToChannels: (varId: string) => void;
  onRgbAxisChange: (varId: string, axis: RgbAxis, patch: Partial<RgbAxisConfig>) => void;
  onRgbAxisChannelChange: (
    varId: string,
    axis: RgbAxis,
    patch: Partial<CurveChannelConfig>
  ) => void;
  onExportAppStateCode: () => string;
  onImportAppState: (next: AppExportState) => void;
  presetCount: number;
  onOpenPresets: () => void;
  onGenerate: () => void;
}

const SAMPLE_PRESETS = [16, 32, 64, 128];
const WRAP_PRESETS = [2, 4, 8, 16];
const POWER_PRESETS = [1.5, 2, 3, 4, 5];

/**
 * Deferred 6-digit RRGGBB hex input paired with a live native color swatch picker.
 * - Accepts digits 0-9, a-z, A-Z, and a single leading `#` (ignores other chars or mid-string `#`).
 * - Supports lowercase & mixed case while typing.
 * - On blur/Enter: if valid 6-digit hex, normalizes to uppercase without `#` and commits;
 *   if invalid, keeps user's text intact and shows an inline error (never silently reverts).
 */
const HexColorField: React.FC<{
  id: string;
  label: string;
  value: string;
  onCommit: (hex6: string) => void;
}> = ({ id, label, value, onCommit }) => {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused && !error) {
      setDraft(value);
    }
  }, [value, focused, error]);

  const filterInput = (raw: string): string => {
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '#') {
        if (out.length === 0) out += '#';
      } else if (/^[0-9a-zA-Z]$/.test(ch)) {
        out += ch;
      }
    }
    return out;
  };

  const commit = (raw: string) => {
    const stripped = raw.startsWith('#') ? raw.slice(1) : raw;
    if (/^[0-9a-fA-F]{6}$/.test(stripped)) {
      const normalized = stripped.toUpperCase();
      setError(null);
      setDraft(normalized);
      if (normalized !== value) onCommit(normalized);
    } else {
      setError('请输入 6 位十六进制颜色代码');
    }
  };

  return (
    <div className="field-group hex-field-group">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className={`hex-color-shell ${error ? 'input-error' : ''}`}>
        <label className="hex-swatch-wrap" title="选择颜色">
          <input
            type="color"
            className="hex-native-picker"
            value={`#${normalizeHex6(value, 'FFFFFF')}`}
            onChange={(e) => {
              const hex = normalizeHex6(e.target.value, value);
              setError(null);
              setDraft(hex);
              onCommit(hex);
            }}
          />
          <span
            className="hex-swatch-preview"
            style={{ backgroundColor: `#${normalizeHex6(value, 'FFFFFF')}` }}
          />
        </label>
        <input
          id={id}
          type="text"
          className="hex-text-input"
          value={draft}
          maxLength={12}
          spellCheck={false}
          autoComplete="off"
          placeholder="RRGGBB"
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            const filtered = filterInput(e.target.value);
            setDraft(filtered);
            if (error) {
              const stripped = filtered.startsWith('#') ? filtered.slice(1) : filtered;
              if (/^[0-9a-fA-F]{6}$/.test(stripped)) {
                setError(null);
              }
            }
          }}
          onBlur={() => {
            setFocused(false);
            commit(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
              e.currentTarget.blur();
            }
          }}
        />
      </div>
      {error && <div className="error-hint">{error}</div>}
    </div>
  );
};

const ConfigPanelInner: React.FC<ConfigPanelProps> = ({
  workspaceMode,
  quickSubFeature,
  config,
  quickConfig,
  aqConfig,
  argConfig,
  argPreEndSv,
  argActiveNoteCount,
  argPreTargetEndR,
  argCurveTarget,
  spacingConfig,
  spacingCurveTarget,
  spacingActiveNoteCount,
  spacingStage1DurSec,
  spacingStage2DurSec,
  spacingStage1EndSv,
  spacingStage1SpacingEnd,
  spacingSyncedPostSv,
  spacingStage1TargetEndR,
  spacingStage2RefHitT,
  spectrumConfig,
  audioData,
  organizeConfig,
  beatSwapConfig,
  fakeFixConfig,
  baseRingSpeed,
  formulaErrors,
  alphaTemplateReport,
  pulseGenerate,
  onWorkspaceModeChange,
  onQuickSubFeatureChange,
  onQuickChange,
  onQuickChannelChange,
  onAqChange,
  onArgChange,
  onArgChannelChange,
  onArgPreChange,
  onArgPreChannelChange,
  onArgPostChannelChange,
  onArgCurveTargetChange,
  onSpacingChange,
  onSpacingStageChange,
  onSpacingStageChannelChange,
  onSpacingCurveTargetChange,
  onSpectrumChange,
  onAudioDataChange,
  onSpectrumAudioSync,
  onOrganizeChange,
  onBeatSwapChange,
  onFakeFixChange,
  onChange,
  onToggleAlphaMode,
  onAddVariable,
  onRemoveVariable,
  onRenameXVariable,
  onXVarChange,
  onXChannelChange,
  onRgbSubChange,
  onRgbModeChange,
  onRgbGradientChange,
  onRgbGradientChannelChange,
  onConvertRgbGradientToChannels,
  onRgbAxisChange,
  onRgbAxisChannelChange,
  onExportAppStateCode,
  onImportAppState,
  presetCount,
  onOpenPresets,
  onGenerate,
}) => {
  const [exportToast, setExportToast] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    varId: string;
    x: number;
    y: number;
  } | null>(null);
  const [renameModal, setRenameModal] = useState<{
    varId: string;
    draft: string;
    error: string | null;
  } | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!tabContextMenu) return;
    const close = () => setTabContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabContextMenu]);

  useEffect(() => {
    if (!renameModal) return;
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  }, [renameModal?.varId]);

  const allVariables = useMemo(() => getAllVariableMetas(config), [config]);
  const variables = useMemo(() => getVariableMetas(config), [config]);
  const activeMeta =
    variables.find((v) => v.id === config.activeVarId) ?? variables[0];

  const activeX =
    activeMeta.category === 'x'
      ? config.xVars.find((v) => v.id === activeMeta.id) ?? config.xVars[0]
      : null;
  const activeRgb =
    activeMeta.category === 'rgb'
      ? config.rgbVars.find((v) => v.id === activeMeta.id) ?? config.rgbVars[0]
      : null;

  const allowedXVars = useMemo(() => {
    if (!activeX) return ['t'];
    return getAllowedXVarNames(config, activeX.id);
  }, [config, activeX]);

  const openRenameModal = (varId: string) => {
    const target = config.xVars.find((v) => v.id === varId);
    if (!target) return;
    setTabContextMenu(null);
    setRenameModal({ varId, draft: target.name, error: null });
  };

  const handleConfirmRename = () => {
    if (!renameModal) return;
    const res = onRenameXVariable(renameModal.varId, renameModal.draft);
    if (!res.ok) {
      setRenameModal({ ...renameModal, error: res.error });
      return;
    }
    playSuccess();
    setRenameModal(null);
  };

  const handleExport = async () => {
    const code = onExportAppStateCode();
    const ok = await copyTextToClipboard(code);
    if (ok) {
      playSuccess();
      setExportToast(true);
      setTimeout(() => setExportToast(false), 2200);
    }
  };

  const handleConfirmImport = () => {
    const res = importAppStateCode(importText);
    if (!res.ok) {
      setImportError(res.error);
      return;
    }
    playSuccess();
    onImportAppState(res.state);
    setImportOpen(false);
    setImportText('');
    setImportError(null);
  };

  const renderChannelControls = (
    channel: CurveChannelConfig,
    onPatch: (patch: Partial<CurveChannelConfig>) => void,
    showPrecision: boolean
  ) => {
    const easing = EASING_MAP[channel.easingId] ?? EASINGS[0];
    const liveBezierCss = channel.useBezierEdit
      ? formatPiecewiseBezierCss(channel.bezierAnchors)
      : easing.cssText;

    return (
      <>
        <div className="field-group">
          <div className="field-label-row">
            <label className="field-label" htmlFor="select-easing">
              {UI_TEXT.config.easingLabel}
            </label>
          </div>
          <div className="select-wrap">
            <select
              id="select-easing"
              className="dark-select"
              value={channel.easingId}
              onChange={(e) => {
                playTap();
                onPatch({ easingId: e.target.value });
              }}
            >
              {EASING_GROUPS.map((grp) => (
                <optgroup
                  key={grp.group}
                  label={grp.group}
                  style={{ background: 'var(--bg-well)', color: 'var(--text-secondary)' }}
                >
                  {grp.items.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      style={{ background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                    >
                      {item.selectLabel}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <ChevronDown size={15} className="select-chevron" />
          </div>
          <div className="meta-line">
            <span className={`pill ${channel.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}>
              {channel.useBezierEdit ? UI_TEXT.curve.modeBezier : UI_TEXT.curve.modeMath}
            </span>
            <span className={liveBezierCss ? 'meta-muted' : 'meta-muted-sans'}>
              {liveBezierCss ??
                (channel.useBezierEdit
                  ? UI_TEXT.curve.customPiecewiseText
                  : UI_TEXT.curve.mathFormulaFallback)}
            </span>
          </div>
        </div>

        {/* Power Exponent (unbounded, deferred validation) */}
        {easing.supportsPower && !channel.useBezierEdit && (
          <div className="field-group">
            <div className="field-label-row">
              <label className="field-label" htmlFor="input-power">
                {UI_TEXT.config.powerLabel}
              </label>
            </div>
            <div className="divisions-row">
              <NumericInput
                id="input-power"
                value={channel.power}
                mode="scientific"
                allowNegative={false}
                min={0.01}
                fallback={2}
                onCommit={(power) => onPatch({ power })}
              />
              <div className="preset-group">
                {POWER_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`preset-btn preset-btn-sm ${
                      Math.abs(channel.power - p) < 0.001 ? 'active' : ''
                    }`}
                    onClick={() => {
                      playTap();
                      onPatch({ power: p });
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Start / End / Precision (supports negatives & scientific notation, precision 0..10) */}
        <div className={showPrecision ? 'three-col' : 'two-col'}>
          <div className="field-group">
            <label className="field-label" htmlFor="input-left">
              {UI_TEXT.config.leftValueLabel}
            </label>
            <NumericInput
              id="input-left"
              value={channel.leftValue}
              mode="scientific"
              allowNegative
              fallback={0}
              onCommit={(leftValue) => onPatch({ leftValue })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="input-right">
              {UI_TEXT.config.rightValueLabel}
            </label>
            <NumericInput
              id="input-right"
              value={channel.rightValue}
              mode="scientific"
              allowNegative
              fallback={1}
              onCommit={(rightValue) => onPatch({ rightValue })}
            />
          </div>
          {showPrecision && (
            <div className="field-group">
              <label className="field-label" htmlFor="input-precision">
                {UI_TEXT.config.precisionLabel}
              </label>
              <NumericInput
                id="input-precision"
                value={config.precision}
                mode="integer"
                allowNegative={false}
                min={0}
                max={10}
                fallback={2}
                onCommit={(precision) => onChange({ precision })}
              />
            </div>
          )}
        </div>

        {/* Bezier Free Edit Toggle */}
        <div
          className="toggle-card compact"
          role="switch"
          aria-checked={channel.useBezierEdit}
          tabIndex={0}
          onClick={() => {
            const next = !channel.useBezierEdit;
            playToggle(next);
            onPatch({ useBezierEdit: next });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              const next = !channel.useBezierEdit;
              playToggle(next);
              onPatch({ useBezierEdit: next });
            }
          }}
        >
          <div className={`switch-track ${channel.useBezierEdit ? 'checked' : ''}`}>
            <div className="switch-thumb" />
          </div>
          <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
        </div>
      </>
    );
  };

  const renderRgbPanel = () => {
    if (!activeRgb) return null;
    const sub = activeRgb.activeSub;
    const subAxes: RgbAxis[] = ['R', 'G', 'B'];

    return (
      <div className="rgb-editor-section">
        {/* Conflicting Mode Switch: 分通道编辑 vs 渐变过渡 */}
        <div className="field-label-row">
          <span className="field-label">{activeMeta.name} 模式</span>
          <div className="mini-segment" role="group">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                activeRgb.rgbMode === 'channels' ? 'active' : ''
              }`}
              onClick={() => {
                if (activeRgb.rgbMode !== 'channels') playTap();
                onRgbModeChange(activeRgb.id, 'channels');
              }}
            >
              分通道编辑
            </button>
            <button
              type="button"
              className={`mini-seg-btn ${
                activeRgb.rgbMode === 'gradient' ? 'active' : ''
              }`}
              onClick={() => {
                if (activeRgb.rgbMode !== 'gradient') playTap();
                onRgbModeChange(activeRgb.id, 'gradient');
              }}
            >
              渐变过渡
            </button>
          </div>
        </div>

        {activeRgb.rgbMode === 'gradient' ? (
          <div className="rgb-gradient-panel">
            <div className="two-col">
              <HexColorField
                id="input-rgb-grad-start"
                label="起点颜色 (RRGGBB)"
                value={activeRgb.gradient.startHex}
                onCommit={(startHex) =>
                  onRgbGradientChange(activeRgb.id, { startHex })
                }
              />
              <HexColorField
                id="input-rgb-grad-end"
                label="终点颜色 (RRGGBB)"
                value={activeRgb.gradient.endHex}
                onCommit={(endHex) =>
                  onRgbGradientChange(activeRgb.id, { endHex })
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="select-rgb-grad-algo">
                渐变过渡算法
              </label>
              <div className="select-wrap">
                <select
                  id="select-rgb-grad-algo"
                  className="dark-select"
                  value={activeRgb.gradient.algorithm}
                  onChange={(e) => {
                    playTap();
                    onRgbGradientChange(activeRgb.id, {
                      algorithm: e.target.value as RgbGradientAlgorithm,
                    });
                  }}
                >
                  {RGB_GRADIENT_ALGORITHMS.map((algo) => (
                    <option
                      key={algo.id}
                      value={algo.id}
                      style={{ background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                    >
                      {algo.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} className="select-chevron" />
              </div>
            </div>

            <div className="field-label-row">
              <span className="field-label">进度控制</span>
              <div className="mini-segment" role="group">
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    activeRgb.gradient.mode === 'curve' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (activeRgb.gradient.mode !== 'curve') playTap();
                    onRgbGradientChange(activeRgb.id, { mode: 'curve' });
                  }}
                >
                  {UI_TEXT.config.yModeCurve}
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn ${
                    activeRgb.gradient.mode === 'formula' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (activeRgb.gradient.mode !== 'formula') playTap();
                    onRgbGradientChange(activeRgb.id, { mode: 'formula' });
                  }}
                >
                  函数 f(t)
                </button>
              </div>
            </div>

            {activeRgb.gradient.mode === 'formula' ? (
              <FormulaEditor
                prefixName="Progress"
                prefixColorClass="formula-prefix-progress"
                availableVars={['t']}
                value={activeRgb.gradient.formula}
                error={formulaErrors[`${activeRgb.id}:gradient`]}
                placeholder="t、t * 2、sin(t * pi)"
                onChange={(formula) =>
                  onRgbGradientChange(activeRgb.id, { formula })
                }
              />
            ) : (
              renderChannelControls(
                activeRgb.gradient.channel,
                (patch) => onRgbGradientChannelChange(activeRgb.id, patch),
                false
              )
            )}

            <button
              type="button"
              className="rgb-convert-btn"
              onClick={() => {
                playSuccess();
                onConvertRgbGradientToChannels(activeRgb.id);
              }}
            >
              <Sliders size={13} />
              <span>转换为分通道编辑</span>
            </button>
          </div>
        ) : (
          <>
            <div className="rgb-sub-tabs" role="tablist">
              <button
                type="button"
                className={`rgb-sub-tab sub-merged ${sub === 'merged' ? 'active' : ''}`}
                onClick={() => {
                  if (sub !== 'merged') playTap();
                  onRgbSubChange(activeRgb.id, 'merged');
                }}
              >
                合并
              </button>
              {subAxes.map((ax) => (
                <button
                  key={ax}
                  type="button"
                  className={`rgb-sub-tab sub-${ax.toLowerCase()} ${sub === ax ? 'active' : ''}`}
                  onClick={() => {
                    if (sub !== ax) playTap();
                    onRgbSubChange(activeRgb.id, ax);
                  }}
                >
                  {ax}
                </button>
              ))}
            </div>

            {sub === 'merged' ? (
              <div className="rgb-summary-grid">
                {subAxes.map((ax) => {
                  const cfg = activeRgb[ax];
                  const err = formulaErrors[`${activeRgb.id}:${ax}`];
                  return (
                    <button
                      key={ax}
                      type="button"
                      className={`rgb-summary-chip chip-${ax.toLowerCase()} ${err ? 'has-err' : ''}`}
                      onClick={() => {
                        playTap();
                        onRgbSubChange(activeRgb.id, ax);
                      }}
                    >
                      <span className={`rgb-chip-key fn-hl-${ax.toLowerCase()}`}>{ax}</span>
                      <span className="rgb-chip-val">
                        {cfg.mode === 'formula'
                          ? `= ${cfg.formula}`
                          : cfg.channel.useBezierEdit
                          ? `贝塞尔(${cfg.channel.bezierAnchors.length}点)`
                          : `${cfg.channel.leftValue} → ${cfg.channel.rightValue}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              (() => {
                const axisCfg = activeRgb[sub];
                const otherAxes = subAxes.filter((a) => a !== sub);
                const axisErr = formulaErrors[`${activeRgb.id}:${sub}`];

                return (
                  <>
                    <div className="field-label-row">
                      <span className="field-label">
                        通道 <span className={`fn-hl-${sub.toLowerCase()}`}>{sub}</span>
                      </span>
                      <div className="mini-segment" role="group">
                        <button
                          type="button"
                          className={`mini-seg-btn seg-cyan ${
                            axisCfg.mode === 'curve' ? 'active' : ''
                          }`}
                          onClick={() => {
                            if (axisCfg.mode !== 'curve') playTap();
                            onRgbAxisChange(activeRgb.id, sub, { mode: 'curve' });
                          }}
                        >
                          {UI_TEXT.config.yModeCurve}
                        </button>
                        <button
                          type="button"
                          className={`mini-seg-btn ${
                            axisCfg.mode === 'formula' ? 'active' : ''
                          }`}
                          onClick={() => {
                            if (axisCfg.mode !== 'formula') playTap();
                            onRgbAxisChange(activeRgb.id, sub, { mode: 'formula' });
                          }}
                        >
                          函数
                        </button>
                      </div>
                    </div>

                    {axisCfg.mode === 'formula' ? (
                      <FormulaEditor
                        prefixName={sub}
                        prefixColorClass={`formula-prefix-${sub.toLowerCase()}`}
                        availableVars={[...otherAxes, 't']}
                        showHexToggle
                        hexMode={axisCfg.hexMode}
                        onHexModeChange={(hexMode) =>
                          onRgbAxisChange(activeRgb.id, sub, { hexMode })
                        }
                        value={axisCfg.formula}
                        error={axisErr}
                        placeholder={
                          axisCfg.hexMode
                            ? `${otherAxes[0]} + 20 或 t * FF（16进制）`
                            : `${otherAxes[0]} + 32 或 t * 255（10进制）`
                        }
                        onChange={(formula) =>
                          onRgbAxisChange(activeRgb.id, sub, { formula })
                        }
                      />
                    ) : (
                      renderChannelControls(
                        axisCfg.channel,
                        (patch) => onRgbAxisChannelChange(activeRgb.id, sub, patch),
                        false
                      )
                    )}
                  </>
                );
              })()
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <section className="panel-card config-card" aria-label={UI_TEXT.config.title}>
      {/* Header */}
      <div className="panel-header">
        <div>
          <div className="panel-eyebrow">{UI_TEXT.config.eyebrow}</div>
          <h2 className="panel-title">{UI_TEXT.config.title}</h2>
        </div>
        <div className="header-btn-group">
          <button
            type="button"
            className="ghost-btn compact-btn"
            onClick={() => {
              playTap();
              onOpenPresets();
            }}
            title="个人预设库（收藏、加载、覆盖或管理常用参数预设）"
          >
            <Bookmark size={12} />
            <span>预设{presetCount > 0 ? ` (${presetCount})` : ''}</span>
          </button>
          <button
            type="button"
            className="ghost-btn compact-btn"
            onClick={() => {
              playTap();
              setImportOpen((v) => !v);
              setImportError(null);
            }}
            title={UI_TEXT.config.importBtn}
          >
            <Upload size={12} />
            <span>{UI_TEXT.config.importBtn}</span>
          </button>
          <button
            type="button"
            className={`ghost-btn compact-btn ${exportToast ? 'success' : ''}`}
            onClick={handleExport}
            title={UI_TEXT.config.exportBtn}
          >
            {exportToast ? <Check size={12} /> : <Download size={12} />}
            <span>{UI_TEXT.config.exportBtn}</span>
          </button>
        </div>
      </div>

      {/* Export Success Toast */}
      {exportToast && (
        <div className="inline-toast" role="status">
          <Check size={13} />
          <span>{UI_TEXT.config.exportSuccessToast}</span>
        </div>
      )}

      {/* Inline Import Box */}
      {importOpen && (
        <div className="import-box">
          <div className="import-box-head">
            <span className="field-label">{UI_TEXT.config.importTitle}</span>
            <button
              type="button"
              className="icon-close-btn"
              onClick={() => {
                setImportOpen(false);
                setImportError(null);
              }}
            >
              <X size={13} />
            </button>
          </div>
          <input
            type="text"
            className={`dark-input ${importError ? 'input-error' : ''}`}
            value={importText}
            placeholder={UI_TEXT.config.importPlaceholder}
            spellCheck={false}
            onChange={(e) => {
              setImportText(e.target.value);
              if (importError) setImportError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirmImport();
              }
            }}
          />
          {importError && <div className="error-hint">{importError}</div>}
          <div className="import-box-actions">
            <button
              type="button"
              className="ghost-btn compact-btn"
              onClick={() => {
                setImportOpen(false);
                setImportError(null);
              }}
            >
              {UI_TEXT.config.importCancel}
            </button>
            <button
              type="button"
              className="mini-primary-btn"
              onClick={handleConfirmImport}
            >
              {UI_TEXT.config.importConfirm}
            </button>
          </div>
        </div>
      )}

      {/* Workspace Module Switcher + Alpha Toggle (only shows top switcher row when Alpha mode is ON) */}
      {config.alphaMode && (
        <div className="workspace-top-row">
          <div className="workspace-mode-tabs" role="tablist" aria-label="生成模块切换">
            <button
              type="button"
              role="tab"
              aria-selected={workspaceMode === 'template'}
              className={`workspace-mode-tab ${workspaceMode === 'template' ? 'active' : ''}`}
              onClick={() => {
                if (workspaceMode !== 'template') playTap();
                onWorkspaceModeChange('template');
              }}
            >
              模板生成
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={workspaceMode === 'quick'}
              title="写谱妙妙工具（Alpha 专属）"
              className={`workspace-mode-tab quick-tab ${workspaceMode === 'quick' ? 'active' : ''}`}
              onClick={() => {
                if (workspaceMode !== 'quick') playTap();
                onWorkspaceModeChange('quick');
              }}
            >
              <Sparkles size={11} />
              <span>写谱妙妙工具</span>
            </button>
          </div>

          <button
            type="button"
            className="alpha-rainbow-btn active"
            aria-pressed={true}
            onClick={() => {
              playRainbowToggle(false);
              onToggleAlphaMode(false);
            }}
          >
            <span className="alpha-rainbow-content">
              <Sparkles size={11} />
              <span>{UI_TEXT.config.alphaModeBtn}</span>
            </span>
          </button>
        </div>
      )}

      {workspaceMode === 'quick' && config.alphaMode ? (
        <QuickConfigSection
          quickSubFeature={quickSubFeature}
          quickConfig={quickConfig}
          aqConfig={aqConfig}
          argConfig={argConfig}
          argPreEndSv={argPreEndSv}
          argActiveNoteCount={argActiveNoteCount}
          argPreTargetEndR={argPreTargetEndR}
          argCurveTarget={argCurveTarget}
          spacingConfig={spacingConfig}
          spacingCurveTarget={spacingCurveTarget}
          spacingActiveNoteCount={spacingActiveNoteCount}
          spacingStage1DurSec={spacingStage1DurSec}
          spacingStage2DurSec={spacingStage2DurSec}
          spacingStage1EndSv={spacingStage1EndSv}
          spacingStage1SpacingEnd={spacingStage1SpacingEnd}
          spacingSyncedPostSv={spacingSyncedPostSv}
          spacingStage1TargetEndR={spacingStage1TargetEndR}
          spacingStage2RefHitT={spacingStage2RefHitT}
          spectrumConfig={spectrumConfig}
          audioData={audioData}
          organizeConfig={organizeConfig}
          beatSwapConfig={beatSwapConfig}
          fakeFixConfig={fakeFixConfig}
          baseRingSpeed={baseRingSpeed}
          formulaErrors={formulaErrors}
          pulseGenerate={pulseGenerate}
          onQuickSubFeatureChange={onQuickSubFeatureChange}
          onQuickChange={onQuickChange}
          onQuickChannelChange={onQuickChannelChange}
          onAqChange={onAqChange}
          onArgChange={onArgChange}
          onArgChannelChange={onArgChannelChange}
          onArgPreChange={onArgPreChange}
          onArgPreChannelChange={onArgPreChannelChange}
          onArgPostChannelChange={onArgPostChannelChange}
          onArgCurveTargetChange={onArgCurveTargetChange}
          onSpacingChange={onSpacingChange}
          onSpacingStageChange={onSpacingStageChange}
          onSpacingStageChannelChange={onSpacingStageChannelChange}
          onSpacingCurveTargetChange={onSpacingCurveTargetChange}
          onSpectrumChange={onSpectrumChange}
          onAudioDataChange={onAudioDataChange}
          onSpectrumAudioSync={onSpectrumAudioSync}
          onOrganizeChange={onOrganizeChange}
          onBeatSwapChange={onBeatSwapChange}
          onFakeFixChange={onFakeFixChange}
          onGenerate={onGenerate}
        />
      ) : (
      <>
      {/* Field 1: Generic Repeat Template (when Alpha is OFF, align Alpha toggle right inline with 文本模板) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.templateLabel}</span>
          {!config.alphaMode && (
            <button
              type="button"
              className="alpha-rainbow-btn"
              aria-pressed={false}
              onClick={() => {
                playRainbowToggle(true);
                onToggleAlphaMode(true);
              }}
            >
              <span className="alpha-rainbow-content">
                <Sparkles size={11} />
                <span>{UI_TEXT.config.alphaModeBtn}</span>
              </span>
            </button>
          )}
        </div>
        <TemplateEditor
          value={config.template}
          variables={variables}
          allVariables={allVariables}
          alphaMode={config.alphaMode}
          alphaReport={alphaTemplateReport}
          onChange={(template) => onChange({ template })}
        />
      </div>

      {/* Separated Curve Editing Section (from 曲线应用对象 to before 采样数) */}
      <div className="curve-config-section">
        {/* Field 2: Variable Selector (supports multi-x, multi-y, and Alpha multi-RGB) */}
        <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.activeChannelLabel}</span>
          <div className="var-add-group">
            <button
              type="button"
              className="var-add-btn add-x"
              title="添加新的 x 变量"
              onClick={() => {
                playTap();
                onAddVariable('x');
              }}
            >
              <Plus size={10} />
              <span>x</span>
            </button>
            {config.alphaMode && (
              <button
                type="button"
                className="var-add-btn add-rgb"
                title="添加新的 RGB 变量"
                onClick={() => {
                  playTap();
                  onAddVariable('rgb');
                }}
              >
                <Plus size={10} />
                <span>RGB</span>
              </button>
            )}
          </div>
        </div>

        <div
          className={`channel-tabs ${variables.length > 2 ? 'multi-tabs' : ''}`}
          role="tablist"
        >
          {variables.map((meta) => {
            const isActive = meta.id === activeMeta.id;
            const catCount =
              meta.category === 'x' ? config.xVars.length : config.rgbVars.length;
            const canRemove = catCount > 1;

            return (
              <div
                key={meta.id}
                role="tab"
                tabIndex={0}
                aria-selected={isActive}
                title={meta.category === 'x' ? `${meta.name}（右键重命名）` : meta.name}
                className={`channel-tab tab-${meta.category} ${isActive ? 'active' : ''}`}
                onClick={() => {
                  if (!isActive) playTap();
                  onChange({ activeVarId: meta.id });
                }}
                onContextMenu={(e) => {
                  if (meta.category !== 'x') return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (!isActive) playTap();
                  onChange({ activeVarId: meta.id });
                  setTabContextMenu({
                    varId: meta.id,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!isActive) playTap();
                    onChange({ activeVarId: meta.id });
                  }
                }}
              >
                <span
                  className={`channel-tab-label ${
                    meta.category === 'rgb' ? 'rgb-text-grad' : ''
                  }`}
                >
                  {meta.name}
                </span>
                {canRemove && (
                  <button
                    type="button"
                    className="tab-remove-btn"
                    title={`删除 ${meta.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      playSoftDelete();
                      onRemoveVariable(meta.id);
                    }}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Active Variable Editor Area */}
      {activeX && (
        <>
          <div className="field-label-row">
            <span className="field-label">{activeX.name} 模式</span>
            <div className="mini-segment" role="group">
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  activeX.mode === 'curve' ? 'active' : ''
                }`}
                onClick={() => {
                  if (activeX.mode !== 'curve') playTap();
                  onXVarChange(activeX.id, { mode: 'curve' });
                }}
              >
                {UI_TEXT.config.yModeCurve}
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  activeX.mode === 'formula' ? 'active' : ''
                }`}
                onClick={() => {
                  if (activeX.mode !== 'formula') playTap();
                  onXVarChange(activeX.id, { mode: 'formula' });
                }}
              >
                函数
              </button>
            </div>
          </div>

          {activeX.mode === 'formula' ? (
            <div className="field-group">
              <div className="field-label-row">
                <label className="field-label" htmlFor={`input-formula-${activeX.name}`}>
                  {UI_TEXT.config.formulaLabel}
                </label>
              </div>
              <FormulaEditor
                prefixName={activeX.name}
                prefixColorClass="formula-prefix-x"
                availableVars={allowedXVars}
                caseSensitiveVars
                value={activeX.formula}
                error={formulaErrors[activeX.id]}
                placeholder="t、sin(t * pi)、RAND()"
                onChange={(formula) => onXVarChange(activeX.id, { formula })}
              />
              <div className="field-group" style={{ marginTop: 4 }}>
                <label className="field-label" htmlFor="input-precision">
                  {UI_TEXT.config.precisionLabel}
                </label>
                <NumericInput
                  id="input-precision"
                  value={config.precision}
                  mode="integer"
                  allowNegative={false}
                  min={0}
                  max={10}
                  fallback={2}
                  onCommit={(precision) => onChange({ precision })}
                />
              </div>
            </div>
          ) : (
            renderChannelControls(
              activeX.channel,
              (patch) => onXChannelChange(activeX.id, patch),
              true
            )
          )}
        </>
      )}

      {activeRgb && renderRgbPanel()}

      {/* Right-Click Context Menu for x Variable Tabs */}
      {tabContextMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="var-context-menu"
            role="menu"
            style={{
              left: Math.min(
                tabContextMenu.x,
                (typeof window !== 'undefined' ? window.innerWidth : 1280) - 140
              ),
              top: Math.min(
                tabContextMenu.y,
                (typeof window !== 'undefined' ? window.innerHeight : 860) - 56
              ),
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              className="var-context-menu-item"
              onClick={() => {
                playTap();
                openRenameModal(tabContextMenu.varId);
              }}
            >
              <Pencil size={12} />
              <span>重命名</span>
            </button>
          </div>,
          document.body
        )}

      {/* Rename x Variable Modal */}
      {renameModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="重命名变量"
            onClick={() => setRenameModal(null)}
          >
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3 className="modal-title rename-modal-title">
                  <Pencil size={14} />
                  <span>重命名变量</span>
                </h3>
                <button
                  type="button"
                  className="modal-close"
                  onClick={() => {
                    playTap();
                    setRenameModal(null);
                  }}
                  aria-label="关闭"
                >
                  <X size={15} />
                </button>
              </div>
              <div className="field-group">
                <input
                  ref={renameInputRef}
                  id="input-rename-var"
                  type="text"
                  className={`dark-input ${renameModal.error ? 'input-error' : ''}`}
                  value={renameModal.draft}
                  maxLength={MAX_VAR_NAME_LEN}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="输入符合 Python 命名规则的变量名（最多 20 字符）"
                  onChange={(e) => {
                    const nextDraft = e.target.value;
                    const check = validateXVariableName(
                      nextDraft,
                      renameModal.varId,
                      config.xVars
                    );
                    setRenameModal({
                      ...renameModal,
                      draft: nextDraft,
                      error: nextDraft.trim() ? (check.ok ? null : check.error) : null,
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirmRename();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setRenameModal(null);
                    }
                  }}
                />
                {renameModal.error && (
                  <div className="error-hint">{renameModal.error}</div>
                )}
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    playTap();
                    setRenameModal(null);
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="mini-primary-btn"
                  onClick={handleConfirmRename}
                >
                  确定
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>

      {/* Sample Count */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-sample-count">
            {UI_TEXT.config.sampleCountLabel}
          </label>
        </div>
        <div className="divisions-row">
          <NumericInput
            id="input-sample-count"
            value={config.sampleCount}
            mode="integer"
            allowNegative={false}
            min={1}
            fallback={16}
            onCommit={(sampleCount) => onChange({ sampleCount })}
          />
          <div className="preset-group" role="group">
            {SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`preset-btn preset-btn-wide ${
                  config.sampleCount === preset ? 'active' : ''
                }`}
                onClick={() => {
                  playTap();
                  onChange({ sampleCount: preset });
                }}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dual-Mode Line Wrapping */}
      <div className="field-group">
        <div className="field-label-row">
          <label
            className="field-label"
            htmlFor={
              config.wrapMode === 'items' ? 'input-wrap-every' : 'input-wrap-chars'
            }
          >
            {UI_TEXT.config.wrapLabel}
          </label>
          <div className="mini-segment" role="group">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                config.wrapMode === 'items' ? 'active' : ''
              }`}
              onClick={() => {
                if (config.wrapMode !== 'items') playTap();
                onChange({ wrapMode: 'items' });
              }}
            >
              {UI_TEXT.config.wrapModeItems}
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                config.wrapMode === 'chars' ? 'active' : ''
              }`}
              onClick={() => {
                if (config.wrapMode !== 'chars') playTap();
                onChange({ wrapMode: 'chars' });
              }}
            >
              {UI_TEXT.config.wrapModeChars}
            </button>
          </div>
        </div>

        {config.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <NumericInput
                id="input-wrap-every"
                className="dark-input wrap-num-input"
                value={config.wrapEvery}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapEvery) => onChange({ wrapEvery })}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapItemsSuffix}</span>
            </div>
            <div className="preset-group" role="group">
              {WRAP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    config.wrapEvery === preset ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onChange({ wrapEvery: config.wrapEvery === preset ? 0 : preset });
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <NumericInput
                id="input-wrap-chars"
                className="dark-input wrap-num-input wrap-chars-input"
                value={config.wrapChars}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapChars) => onChange({ wrapChars })}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapCharsSuffix}</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={config.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {config.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">
                {UI_TEXT.config.wrapPreserveItems}
              </span>
            </label>
          </div>
        )}
      </div>

      {/* CTA Button */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={onGenerate}
        >
          <Wand2 size={15} strokeWidth={2.4} />
          <span>{UI_TEXT.config.generateBtn}</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>
      </>
      )}
    </section>
  );
};

export const ConfigPanel = React.memo(ConfigPanelInner);
