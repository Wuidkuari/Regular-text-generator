import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  RotateCcw,
  Wand2,
} from 'lucide-react';
import {
  EASING_GROUPS,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
  formatPiecewiseBezierCss,
} from '../easings/easings';
import { loadSavedEditorHeight, saveEditorHeightHabit } from '../utils/storageEngine';
import {
  ARG_NOTE_TARGETS,
  ArgControlMode,
  ArgNoteTarget,
  validateArgPreOpText,
} from '../core/argConverter';
import {
  SPACING_S1_OVERALL_VAR_ID,
  SPACING_S1_RATIO_VAR_ID,
  SPACING_S2_OVERALL_VAR_ID,
  SPACING_S2_RATIO_VAR_ID,
  SpacingConvertConfig,
  SpacingCurveTarget,
  SpacingStageConfig,
  analyzeSpacingSourceMeta,
  createDefaultSpacingConvertConfig,
  createDefaultStage1OverallChannel,
} from '../core/spacingConverter';
import {
  AlphaIssue,
  analyzeAlphaOutput,
  tokenizeAlphaChart,
} from '../core/alphaSyntax';
import { chartHasSourceSvTag } from '../core/svSuperposition';
import { CurveChannelConfig } from '../core/generator';
import { compileMathExpression } from '../core/mathExpr';
import {
  computeQuickFormulaAlignOffset,
  formatAlignOffsetGhost,
  resolveQuickDuration,
} from '../core/quickGen';
import { UI_TEXT } from '../config/uiText';
import {
  computeGutterWidthPx,
  countTextLines,
  jumpTextareaToIssue,
  renderAlphaSourceBackdropWithLines,
} from '../utils/codeEditorHelpers';
import { playTap, playToggle } from '../utils/sound';
import { ExpandableDiagPill } from './ExpandableDiagPill';
import { FormulaEditor } from './FormulaEditor';
import { NumericInput } from './NumericInput';
import { useAlphaTextareaAssist } from './useAlphaTextareaAssist';

interface SpacingConfigSectionProps {
  spacingConfig: SpacingConvertConfig;
  activeCurveTarget: SpacingCurveTarget;
  spacingActiveNoteCount: number;
  spacingStage1DurSec: number;
  spacingStage2DurSec: number;
  spacingStage1EndSv: number;
  spacingStage1SpacingEnd: number;
  spacingSyncedPostSv: number;
  spacingStage1TargetEndR?: number;
  spacingStage2RefHitT: number;
  baseRingSpeed: number;
  formulaErrors: Record<string, string>;
  pulseGenerate: boolean;
  onSpacingChange: (patch: Partial<SpacingConvertConfig>) => void;
  onStageChange: (stage: 'stage1' | 'stage2', patch: Partial<SpacingStageConfig>) => void;
  onStageChannelChange: (
    stage: 'stage1' | 'stage2',
    which: 'spacingChannel' | 'overallChannel',
    patch: Partial<CurveChannelConfig>
  ) => void;
  onActiveCurveTargetChange: (target: SpacingCurveTarget) => void;
  onGenerate: () => void;
}

const LEAD_DURATION_PRESETS = ['4:1', '2:1', '1:1', '2:3'];
const GROUP_SLOT_PRESETS = [1, 2, 4, 8];
const SAMPLE_DIV_PRESETS = [16, 32, 64, 128];
const MAX_FUNC_DIV_PRESETS = [32, 64, 128, 256];
const WRAP_PRESETS = [2, 4, 8, 16];
const POWER_PRESETS = [1.5, 2, 3, 4, 5];

export const SpacingConfigSection: React.FC<SpacingConfigSectionProps> = ({
  spacingConfig,
  activeCurveTarget,
  spacingActiveNoteCount,
  spacingStage1DurSec,
  spacingStage2DurSec,
  spacingStage1EndSv,
  spacingStage1SpacingEnd,
  spacingSyncedPostSv,
  spacingStage1TargetEndR,
  spacingStage2RefHitT,
  baseRingSpeed,
  formulaErrors,
  pulseGenerate,
  onSpacingChange,
  onStageChange,
  onStageChannelChange,
  onActiveCurveTargetChange,
  onGenerate,
}) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const preOpTaRef = useRef<HTMLTextAreaElement>(null);
  const preOpBackdropRef = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState<number>(() => loadSavedEditorHeight('spacing', 88));
  const resizeDragRef = useRef<{ startY: number; startH: number; lastH: number } | null>(null);

  const useSvFunc = spacingConfig.svSynthesisMode === 'sv_func';
  const isGlobalTarget = spacingConfig.targets.length === 0;
  const hasSourceSv = useMemo(
    () => chartHasSourceSvTag(spacingConfig.sourceChart),
    [spacingConfig.sourceChart]
  );

  const preOpRawText =
    spacingConfig.preOpMode === 'stream_start'
      ? spacingConfig.preOpStartText
      : spacingConfig.preOpBeforeText;

  const preOpValidation = useMemo(
    () =>
      spacingConfig.preOpEnabled
        ? validateArgPreOpText(spacingConfig.preOpMode, preOpRawText)
        : { ok: true },
    [spacingConfig.preOpEnabled, spacingConfig.preOpMode, preOpRawText]
  );

  const preOpBackdropNodes = useMemo(() => {
    if (!preOpRawText) return null;
    return tokenizeAlphaChart(preOpRawText).map((run, idx) => {
      const slice = preOpRawText.slice(run.start, run.end);
      return run.kind === 'plain' ? (
        <React.Fragment key={idx}>{slice}</React.Fragment>
      ) : (
        <span key={idx} className={`alpha-syn-${run.kind}`}>
          {slice}
        </span>
      );
    });
  }, [preOpRawText]);

  const handlePreOpTextChange = useCallback(
    (nextRaw: string) => {
      const singleLine = nextRaw.replace(/[\r\n]+/g, '');
      if (spacingConfig.preOpMode === 'stream_start') {
        onSpacingChange({ preOpStartText: singleLine });
      } else {
        onSpacingChange({ preOpBeforeText: singleLine });
      }
    },
    [spacingConfig.preOpMode, onSpacingChange]
  );

  const preOpAssist = useAlphaTextareaAssist({
    enabled: spacingConfig.preOpEnabled,
    value: preOpRawText,
    onChange: handlePreOpTextChange,
  });

  const syncPreOpScroll = useCallback(() => {
    if (!preOpTaRef.current || !preOpBackdropRef.current) return;
    preOpBackdropRef.current.scrollLeft = preOpTaRef.current.scrollLeft;
    preOpBackdropRef.current.scrollTop = preOpTaRef.current.scrollTop;
  }, []);

  const sourceMeta = useMemo(
    () => analyzeSpacingSourceMeta(spacingConfig.sourceChart),
    [spacingConfig.sourceChart]
  );
  const sourceReport = useMemo(
    () =>
      spacingConfig.sourceChart.trim()
        ? analyzeAlphaOutput(spacingConfig.sourceChart)
        : null,
    [spacingConfig.sourceChart]
  );
  const sourceErrors = useMemo(
    () => sourceReport?.issues.filter((i) => i.severity === 'error') ?? [],
    [sourceReport]
  );
  const sourceWarnings = useMemo(
    () => sourceReport?.issues.filter((i) => i.severity === 'warning') ?? [],
    [sourceReport]
  );

  const lineCount = useMemo(
    () => countTextLines(spacingConfig.sourceChart),
    [spacingConfig.sourceChart]
  );
  const gutterWidthPx = useMemo(() => computeGutterWidthPx(lineCount), [lineCount]);
  const backdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(spacingConfig.sourceChart),
    [spacingConfig.sourceChart]
  );

  const alphaAssist = useAlphaTextareaAssist({
    enabled: true,
    value: spacingConfig.sourceChart,
    onChange: (sourceChart) => onSpacingChange({ sourceChart }),
  });

  const syncScroll = useCallback(() => {
    if (!taRef.current || !backdropRef.current) return;
    backdropRef.current.scrollTop = taRef.current.scrollTop;
    backdropRef.current.scrollLeft = taRef.current.scrollLeft;
  }, []);

  useLayoutEffect(() => {
    syncScroll();
  }, [spacingConfig.sourceChart, editorHeight, gutterWidthPx, syncScroll]);

  const handleJumpToIssue = useCallback(
    (issue: AlphaIssue) => {
      jumpTextareaToIssue(
        taRef.current,
        backdropRef.current,
        spacingConfig.sourceChart,
        issue
      );
    },
    [spacingConfig.sourceChart]
  );

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeDragRef.current = { startY: e.clientY, startH: editorHeight, lastH: editorHeight };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeDragRef.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const nextH = Math.max(
      72,
      Math.min(
        340,
        Math.round(resizeDragRef.current.startH + (e.clientY - resizeDragRef.current.startY))
      )
    );
    resizeDragRef.current.lastH = nextH;
    setEditorHeight(nextH);
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (resizeDragRef.current) {
      saveEditorHeightHabit('spacing', resizeDragRef.current.lastH);
    }
    resizeDragRef.current = null;
  };

  const effectiveBpm =
    sourceMeta.bpmState.kind === 'single'
      ? Number(sourceMeta.bpmState.display) || Math.max(1, spacingConfig.fallbackBpm || 150)
      : Math.max(1, spacingConfig.fallbackBpm || 150);

  const leadDurRes = useMemo(
    () =>
      resolveQuickDuration(
        spacingConfig.leadDurationExpr,
        effectiveBpm,
        useSvFunc ? spacingConfig.maxFuncDiv : spacingConfig.sampleDiv,
        4096
      ),
    [
      spacingConfig.leadDurationExpr,
      effectiveBpm,
      useSvFunc,
      spacingConfig.maxFuncDiv,
      spacingConfig.sampleDiv,
    ]
  );

  const effectiveS1EndR =
    spacingStage1TargetEndR !== undefined && Number.isFinite(spacingStage1TargetEndR)
      ? spacingStage1TargetEndR
      : spacingConfig.stage1.destroyRadius;

  const s1AlignGhost = useMemo(() => {
    const st = spacingConfig.stage1;
    if (
      st.overallControlMode !== 'note_position' ||
      st.overallMode !== 'formula' ||
      !st.alignOverallFormulaToDestroy
    ) {
      return null;
    }
    const offset = computeQuickFormulaAlignOffset(
      st.overallFormula,
      effectiveS1EndR,
      spacingConfig.randomSeed
    );
    return formatAlignOffsetGhost(offset);
  }, [
    spacingConfig.stage1,
    effectiveS1EndR,
    spacingConfig.randomSeed,
  ]);

  const s2SpacingLinkGhost = useMemo(() => {
    const st = spacingConfig.stage2;
    if (
      spacingConfig.syncAfterFirstHit ||
      !spacingConfig.stage2LinkPrev ||
      st.spacingMode !== 'formula'
    ) {
      return null;
    }
    const compiled = compileMathExpression(st.spacingFormula, { allowedVars: ['t'] });
    if (!compiled.ok) return null;
    try {
      const f0 = compiled.evaluate({ t: 0 }, spacingConfig.randomSeed);
      if (!Number.isFinite(f0)) return null;
      const targetStart = Number.isFinite(spacingStage1SpacingEnd)
        ? spacingStage1SpacingEnd
        : spacingConfig.stage1.spacingChannel.rightValue;
      return formatAlignOffsetGhost(targetStart - f0);
    } catch {
      return null;
    }
  }, [
    spacingConfig.syncAfterFirstHit,
    spacingConfig.stage2LinkPrev,
    spacingConfig.stage2.spacingMode,
    spacingConfig.stage2.spacingFormula,
    spacingConfig.stage1.spacingChannel.rightValue,
    spacingStage1SpacingEnd,
    spacingConfig.randomSeed,
  ]);

  const s2OverallLinkGhost = useMemo(() => {
    const st = spacingConfig.stage2;
    if (
      spacingConfig.syncAfterFirstHit ||
      !spacingConfig.stage2LinkPrev ||
      st.overallMode !== 'formula'
    ) {
      return null;
    }
    const compiled = compileMathExpression(st.overallFormula, { allowedVars: ['t'] });
    if (!compiled.ok) return null;
    try {
      const f0 = compiled.evaluate({ t: 0 }, spacingConfig.randomSeed);
      if (!Number.isFinite(f0)) return null;
      const targetStart = Number.isFinite(spacingStage1EndSv) ? spacingStage1EndSv : 1;
      return formatAlignOffsetGhost(targetStart - f0);
    } catch {
      return null;
    }
  }, [
    spacingConfig.syncAfterFirstHit,
    spacingConfig.stage2LinkPrev,
    spacingConfig.stage2.overallMode,
    spacingConfig.stage2.overallFormula,
    spacingStage1EndSv,
    spacingConfig.randomSeed,
  ]);

  const handleTargetClick = (clicked: 'global' | ArgNoteTarget) => {
    playTap();
    if (clicked === 'global') {
      onSpacingChange({ targets: [] });
      return;
    }
    const has = spacingConfig.targets.includes(clicked);
    const next = has
      ? spacingConfig.targets.filter((t) => t !== clicked)
      : [...spacingConfig.targets, clicked];
    onSpacingChange({ targets: next });
  };

  const handleResetParams = () => {
    playTap();
    const def = createDefaultSpacingConvertConfig(baseRingSpeed);
    onSpacingChange({
      ...def,
      sourceChart: spacingConfig.sourceChart,
    });
    if (activeCurveTarget === 's2_spacing' || activeCurveTarget === 's2_overall') {
      onActiveCurveTargetChange('s1_overall');
    }
  };

  const handleSwitchStageOverallMode = (
    stageKey: 'stage1' | 'stage2',
    nextMode: ArgControlMode
  ) => {
    const st = spacingConfig[stageKey];
    if (st.overallControlMode === nextMode) return;
    playToggle(nextMode === 'note_position');
    onActiveCurveTargetChange(stageKey === 'stage1' ? 's1_overall' : 's2_overall');
    if (nextMode === 'note_position') {
      onStageChange(stageKey, { overallControlMode: 'note_position' });
      if (stageKey === 'stage1') {
        onStageChannelChange('stage1', 'overallChannel', createDefaultStage1OverallChannel(baseRingSpeed));
      } else {
        const lin = EASING_MAP['linear'] ?? EASINGS[0];
        onStageChannelChange('stage2', 'overallChannel', {
          easingId: lin.id,
          power: 2,
          leftValue: st.spawnRadius,
          rightValue: st.destroyRadius,
          useBezierEdit: false,
        });
      }
    } else {
      const lin = EASING_MAP['linear'] ?? EASINGS[0];
      onStageChange(stageKey, { overallControlMode: 'sv_direct' });
      onStageChannelChange(stageKey, 'overallChannel', {
        easingId: lin.id,
        power: 2,
        leftValue: 1,
        rightValue: 1,
        useBezierEdit: false,
      });
    }
  };

  const renderStagePair = (stageKey: 'stage1' | 'stage2') => {
    const isS1 = stageKey === 'stage1';
    const st = spacingConfig[stageKey];
    const stageTag = isS1 ? '击打前' : '击打后';
    const spacingTarget: SpacingCurveTarget = isS1 ? 's1_spacing' : 's2_spacing';
    const overallTarget: SpacingCurveTarget = isS1 ? 's1_overall' : 's2_overall';
    const spVarId = isS1 ? SPACING_S1_RATIO_VAR_ID : SPACING_S2_RATIO_VAR_ID;
    const ovVarId = isS1 ? SPACING_S1_OVERALL_VAR_ID : SPACING_S2_OVERALL_VAR_ID;
    const spCh = st.spacingChannel;
    const spEasing = EASING_MAP[spCh.easingId] ?? EASINGS[0];
    const ovCh = st.overallChannel;
    const ovEasing = EASING_MAP[ovCh.easingId] ?? EASINGS[0];
    const isOvPos = isS1 && st.overallControlMode === 'note_position';
    const isS2Linked = !isS1 && Boolean(spacingConfig.stage2LinkPrev);
    const linkedS2SpStart = Number(
      (Number.isFinite(spacingStage1SpacingEnd)
        ? spacingStage1SpacingEnd
        : spacingConfig.stage1.spacingChannel.rightValue
      ).toFixed(4)
    );
    const linkedS2OvStart = Number(
      (Number.isFinite(spacingStage1EndSv) ? spacingStage1EndSv : 1).toFixed(
        spacingConfig.precision
      )
    );
    const spFormulaErr = formulaErrors[spVarId];
    const ovFormulaErr = formulaErrors[ovVarId];
    const clampedRef =
      spacingActiveNoteCount <= 0
        ? 0
        : Math.max(0, Math.min(spacingActiveNoteCount, Math.round(st.refNoteIndex ?? (isS1 ? 1 : 2))));
    const alignGhost = isS1 ? s1AlignGhost : s2OverallLinkGhost;

    return (
      <>
        {/* Spacing Ratio Curve Panel */}
        <div
          className={`curve-config-section ${
            activeCurveTarget === spacingTarget ? 'arg-curve-active' : ''
          }`}
          onMouseDown={() => {
            if (activeCurveTarget !== spacingTarget) onActiveCurveTargetChange(spacingTarget);
          }}
        >
          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">
                <span>{stageTag} · 音符间距曲线</span>
                {activeCurveTarget === spacingTarget && (
                  <span className="pill pill-cyan">当前预览</span>
                )}
              </span>
              <div className="mini-segment" role="group" aria-label={`${stageTag}间距曲线模式`}>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${st.spacingMode === 'curve' ? 'active' : ''}`}
                  onClick={() => {
                    if (st.spacingMode !== 'curve') playTap();
                    onActiveCurveTargetChange(spacingTarget);
                    onStageChange(stageKey, { spacingMode: 'curve' });
                  }}
                >
                  独立曲线
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    st.spacingMode === 'formula' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (st.spacingMode !== 'formula') playTap();
                    onActiveCurveTargetChange(spacingTarget);
                    onStageChange(stageKey, { spacingMode: 'formula' });
                  }}
                >
                  函数
                </button>
              </div>
            </div>
            {isS1 && (
              <div className="meta-muted" style={{ marginTop: 2 }}>
                1 = 原音符间距 · 0 = 所有音符重合 · 负值 = 音符顺序反向
              </div>
            )}
          </div>

          {st.spacingMode === 'curve' ? (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor={`select-spc-${stageKey}-ratio-easing`}>
                  {UI_TEXT.config.easingLabel}
                </label>
                <div className="select-wrap">
                  <select
                    id={`select-spc-${stageKey}-ratio-easing`}
                    className="dark-select"
                    value={spCh.easingId}
                    onChange={(e) => {
                      playTap();
                      onActiveCurveTargetChange(spacingTarget);
                      onStageChannelChange(stageKey, 'spacingChannel', {
                        easingId: e.target.value,
                      });
                    }}
                  >
                    {EASING_GROUPS.map((group) => (
                      <optgroup
                        key={group.group}
                        label={group.group}
                        style={{ background: 'var(--bg-well)', color: 'var(--text-secondary)' }}
                      >
                        {group.items.map((item) => (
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
                  <span className={`pill ${spCh.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}>
                    {spCh.useBezierEdit ? UI_TEXT.curve.modeBezier : UI_TEXT.curve.modeMath}
                  </span>
                  <span className="meta-muted" title={spEasing.cssText ?? spEasing.subtitle}>
                    {spCh.useBezierEdit
                      ? formatPiecewiseBezierCss(spCh.bezierAnchors)
                      : spEasing.cssText ?? UI_TEXT.curve.mathFormulaFallback}
                  </span>
                </div>
                {spEasing.supportsPower && !spCh.useBezierEdit && (
                  <div className="divisions-row">
                    <NumericInput
                      className="dark-input"
                      value={spCh.power}
                      mode="decimal"
                      allowNegative={false}
                      min={0.2}
                      max={20}
                      fallback={2}
                      onCommit={(power) =>
                        onStageChannelChange(stageKey, 'spacingChannel', { power })
                      }
                    />
                    <div className="preset-group">
                      {POWER_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`preset-btn preset-btn-sm ${
                            Math.abs(spCh.power - p) < 0.01 ? 'active' : ''
                          }`}
                          onClick={() => {
                            playTap();
                            onStageChannelChange(stageKey, 'spacingChannel', { power: p });
                          }}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="two-col">
                <div className="field-group">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-sp-left`}>
                    起始间距比例
                  </label>
                  {isS2Linked ? (
                    <input
                      id={`input-spc-${stageKey}-sp-left`}
                      type="text"
                      className="dark-input locked-input"
                      value={String(linkedS2SpStart)}
                      disabled
                      readOnly
                      title="已勾选“衔接前一段变速”，自动同步为击打前音符间距曲线的结束值"
                    />
                  ) : (
                    <NumericInput
                      id={`input-spc-${stageKey}-sp-left`}
                      className="dark-input"
                      value={spCh.leftValue}
                      mode="decimal"
                      allowNegative
                      fallback={isS1 ? 0 : 1}
                      onCommit={(leftValue) =>
                        onStageChannelChange(stageKey, 'spacingChannel', { leftValue })
                      }
                    />
                  )}
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-sp-right`}>
                    结束间距比例
                  </label>
                  <NumericInput
                    id={`input-spc-${stageKey}-sp-right`}
                    className="dark-input"
                    value={spCh.rightValue}
                    mode="decimal"
                    allowNegative
                    fallback={1}
                    onCommit={(rightValue) =>
                      onStageChannelChange(stageKey, 'spacingChannel', { rightValue })
                    }
                  />
                </div>
              </div>

              <div
                className="toggle-card compact"
                role="switch"
                aria-checked={spCh.useBezierEdit}
                tabIndex={0}
                onClick={() => {
                  const next = !spCh.useBezierEdit;
                  playToggle(next);
                  onActiveCurveTargetChange(spacingTarget);
                  onStageChannelChange(stageKey, 'spacingChannel', { useBezierEdit: next });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const next = !spCh.useBezierEdit;
                    playToggle(next);
                    onActiveCurveTargetChange(spacingTarget);
                    onStageChannelChange(stageKey, 'spacingChannel', { useBezierEdit: next });
                  }
                }}
              >
                <div className={`switch-track ${spCh.useBezierEdit ? 'checked' : ''}`}>
                  <div className="switch-thumb" />
                </div>
                <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
              </div>
            </>
          ) : (
            <div className="field-group">
              <div className="field-label-row">
                <span className="field-label">{stageTag}间距比例函数 s(t)</span>
              </div>
              <FormulaEditor
                value={st.spacingFormula}
                prefixName="s"
                prefixColorClass="var-x"
                availableVars={['t']}
                error={spFormulaErr}
                suffixGhostText={!isS1 ? s2SpacingLinkGhost : null}
                suffixGhostTitle="自动计算的偏移常数，使击打后间距函数起始值衔接前一段"
                onChange={(spacingFormula) => {
                  onActiveCurveTargetChange(spacingTarget);
                  onStageChange(stageKey, { spacingFormula });
                }}
              />
            </div>
          )}
        </div>

        {/* Overall Motion Curve Panel */}
        <div
          className={`curve-config-section ${
            activeCurveTarget === overallTarget ? 'arg-curve-active' : ''
          }`}
          onMouseDown={() => {
            if (activeCurveTarget !== overallTarget) onActiveCurveTargetChange(overallTarget);
          }}
        >
          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">
                <span>{stageTag} · 整体变速</span>
                {activeCurveTarget === overallTarget && (
                  <span className="pill pill-cyan">当前预览</span>
                )}
              </span>
            </div>
          </div>

          {isS1 && (
            <div className="field-group">
              <div className="field-label-row">
                <span className="field-label">调控方式</span>
                <div className="mini-segment" role="tablist" aria-label={`${stageTag}整体调控方式`}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isOvPos}
                    className={`mini-seg-btn seg-cyan ${!isOvPos ? 'active' : ''}`}
                    onClick={() => handleSwitchStageOverallMode(stageKey, 'sv_direct')}
                  >
                    直接调控 SV
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isOvPos}
                    className={`mini-seg-btn seg-cyan ${isOvPos ? 'active' : ''}`}
                    onClick={() => handleSwitchStageOverallMode(stageKey, 'note_position')}
                  >
                    音符位置调控
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">
                {isOvPos ? `${stageTag}位置曲线模式` : `${stageTag} SV 曲线模式`}
              </span>
              <div className="mini-segment" role="group" aria-label={`${stageTag}整体曲线模式`}>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${st.overallMode === 'curve' ? 'active' : ''}`}
                  onClick={() => {
                    if (st.overallMode !== 'curve') playTap();
                    onActiveCurveTargetChange(overallTarget);
                    onStageChange(stageKey, { overallMode: 'curve' });
                  }}
                >
                  独立曲线
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    st.overallMode === 'formula' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (st.overallMode !== 'formula') playTap();
                    onActiveCurveTargetChange(overallTarget);
                    onStageChange(stageKey, { overallMode: 'formula' });
                  }}
                >
                  函数
                </button>
              </div>
            </div>
          </div>

          {isOvPos && (
            <>
              <div className="field-group">
                <div className="field-label-row">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-refnote`}>
                    参照音符
                  </label>
                  <span className="meta-muted">
                    {isS1
                      ? spacingActiveNoteCount > 0
                        ? `0=首音符处 · 1~${spacingActiveNoteCount}`
                        : '0=首音符处'
                      : spacingActiveNoteCount > 1
                      ? `0=段末 · 1~${spacingActiveNoteCount}（判定 t=${spacingStage2RefHitT.toFixed(2)}）`
                      : '0=段末'}
                  </span>
                </div>
                <div
                  className="wrap-row"
                  title={
                    isS1
                      ? '选择击打前位置调控的参照音符：1 为第一个音符（终点即 DESTROY）；2~N 则自动反推衔接位置；0 为首音符处的虚拟音符'
                      : '选择击打后位置调控的参照音符：2~N 表示第 N 个参与变速的音符，0 表示段末虚拟音符'
                  }
                >
                  <div className="wrap-inline-input">
                    <span className="wrap-affix">第</span>
                    <NumericInput
                      id={`input-spc-${stageKey}-refnote`}
                      className="dark-input wrap-num-input"
                      value={clampedRef}
                      mode="integer"
                      allowNegative={false}
                      min={0}
                      max={Math.max(0, spacingActiveNoteCount)}
                      fallback={isS1 ? (spacingActiveNoteCount > 0 ? 1 : 0) : Math.min(2, spacingActiveNoteCount)}
                      onCommit={(refNoteIndex) => {
                        onActiveCurveTargetChange(overallTarget);
                        onStageChange(stageKey, { refNoteIndex });
                      }}
                    />
                    <span className="wrap-affix">
                      {clampedRef === 0
                        ? isS1
                          ? '个（首音符处虚拟音符）'
                          : '个（段末虚拟音符）'
                        : '个音符'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="two-col">
                <div className="field-group">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-spawn`}>
                    SPAWN
                  </label>
                  <NumericInput
                    id={`input-spc-${stageKey}-spawn`}
                    className="dark-input"
                    value={st.spawnRadius}
                    mode="decimal"
                    allowNegative
                    min={-4.8}
                    max={4.8}
                    fallback={1.225}
                    onCommit={(spawnRadius) => onStageChange(stageKey, { spawnRadius })}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-destroy`}>
                    DESTROY
                  </label>
                  <NumericInput
                    id={`input-spc-${stageKey}-destroy`}
                    className="dark-input"
                    value={st.destroyRadius}
                    mode="decimal"
                    allowNegative
                    min={-4.8}
                    max={4.8}
                    fallback={4.8}
                    onCommit={(destroyRadius) => {
                      onStageChange(stageKey, { destroyRadius });
                      if (isS1) {
                        onStageChannelChange('stage1', 'overallChannel', {
                          rightValue: destroyRadius,
                        });
                      }
                    }}
                  />
                </div>
              </div>
            </>
          )}

          {st.overallMode === 'curve' ? (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor={`select-spc-${stageKey}-ov-easing`}>
                  {UI_TEXT.config.easingLabel}
                </label>
                <div className="select-wrap">
                  <select
                    id={`select-spc-${stageKey}-ov-easing`}
                    className="dark-select"
                    value={ovCh.easingId}
                    onChange={(e) => {
                      playTap();
                      onActiveCurveTargetChange(overallTarget);
                      onStageChannelChange(stageKey, 'overallChannel', {
                        easingId: e.target.value,
                      });
                    }}
                  >
                    {EASING_GROUPS.map((group) => (
                      <optgroup
                        key={group.group}
                        label={group.group}
                        style={{ background: 'var(--bg-well)', color: 'var(--text-secondary)' }}
                      >
                        {group.items.map((item) => (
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
                  <span className={`pill ${ovCh.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}>
                    {ovCh.useBezierEdit ? UI_TEXT.curve.modeBezier : UI_TEXT.curve.modeMath}
                  </span>
                  <span className="meta-muted" title={ovEasing.cssText ?? ovEasing.subtitle}>
                    {ovCh.useBezierEdit
                      ? formatPiecewiseBezierCss(ovCh.bezierAnchors)
                      : ovEasing.cssText ?? UI_TEXT.curve.mathFormulaFallback}
                  </span>
                </div>
                {ovEasing.supportsPower && !ovCh.useBezierEdit && (
                  <div className="divisions-row">
                    <NumericInput
                      className="dark-input"
                      value={ovCh.power}
                      mode="decimal"
                      allowNegative={false}
                      min={0.2}
                      max={20}
                      fallback={2}
                      onCommit={(power) =>
                        onStageChannelChange(stageKey, 'overallChannel', { power })
                      }
                    />
                    <div className="preset-group">
                      {POWER_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`preset-btn preset-btn-sm ${
                            Math.abs(ovCh.power - p) < 0.01 ? 'active' : ''
                          }`}
                          onClick={() => {
                            playTap();
                            onStageChannelChange(stageKey, 'overallChannel', { power: p });
                          }}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="two-col">
                <div className="field-group">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-ov-left`}>
                    {isOvPos ? '起点位置' : '起始 SV'}
                  </label>
                  {isS2Linked ? (
                    <input
                      id={`input-spc-${stageKey}-ov-left`}
                      type="text"
                      className="dark-input locked-input"
                      value={String(linkedS2OvStart)}
                      disabled
                      readOnly
                      title="已勾选“衔接前一段变速”，自动同步为击打前整体变速的结束 SV"
                    />
                  ) : (
                    <NumericInput
                      id={`input-spc-${stageKey}-ov-left`}
                      className="dark-input"
                      value={ovCh.leftValue}
                      mode="decimal"
                      allowNegative
                      fallback={isOvPos ? -1.275 : 1}
                      onCommit={(leftValue) =>
                        onStageChannelChange(stageKey, 'overallChannel', { leftValue })
                      }
                    />
                  )}
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor={`input-spc-${stageKey}-ov-right`}>
                    {isOvPos ? '终点位置' : '结束 SV'}
                  </label>
                  {isS1 && isOvPos ? (
                    <input
                      id={`input-spc-${stageKey}-ov-right`}
                      type="text"
                      className="dark-input locked-input"
                      value={String(Number(effectiveS1EndR.toFixed(3)))}
                      disabled
                      readOnly
                      title={
                        clampedRef <= 1
                          ? '终点位置固定等于 DESTROY（第一个音符在击打前末尾到达判定线）'
                          : `参照第 ${clampedRef} 个音符：终点位置由第二段位移反推锁定，保证无缝衔接至 DESTROY`
                      }
                    />
                  ) : (
                    <NumericInput
                      id={`input-spc-${stageKey}-ov-right`}
                      className="dark-input"
                      value={ovCh.rightValue}
                      mode="decimal"
                      allowNegative
                      fallback={isOvPos ? st.destroyRadius : 1}
                      onCommit={(rightValue) =>
                        onStageChannelChange(stageKey, 'overallChannel', { rightValue })
                      }
                    />
                  )}
                </div>
              </div>

              <div
                className="toggle-card compact"
                role="switch"
                aria-checked={ovCh.useBezierEdit}
                tabIndex={0}
                onClick={() => {
                  const next = !ovCh.useBezierEdit;
                  playToggle(next);
                  onActiveCurveTargetChange(overallTarget);
                  onStageChannelChange(stageKey, 'overallChannel', { useBezierEdit: next });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const next = !ovCh.useBezierEdit;
                    playToggle(next);
                    onActiveCurveTargetChange(overallTarget);
                    onStageChannelChange(stageKey, 'overallChannel', { useBezierEdit: next });
                  }
                }}
              >
                <div className={`switch-track ${ovCh.useBezierEdit ? 'checked' : ''}`}>
                  <div className="switch-thumb" />
                </div>
                <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
              </div>
            </>
          ) : (
            <div className="field-group">
              <div className="field-label-row">
                <span className="field-label">
                  {isOvPos ? `${stageTag}位置函数 r(t)` : `${stageTag} SV 函数 sv(t)`}
                </span>
                {isOvPos && (
                  <div
                    className="quick-align-toggle"
                    title={
                      isS1
                        ? '开启后自动加上常偏移使函数终点对齐至参照位置'
                        : '开启后自动加上常偏移使参照音符在判定时刻对齐至 DESTROY'
                    }
                  >
                    <span className="quick-align-label">
                      {isS1 && clampedRef > 1
                        ? '终点对齐至衔接位置'
                        : isS1
                        ? '终点对齐至DESTROY'
                        : '判定时刻对齐DESTROY'}
                    </span>
                    <label className="mini-switch-btn" aria-label="终点对齐">
                      <input
                        type="checkbox"
                        checked={st.alignOverallFormulaToDestroy}
                        onChange={(e) => {
                          playToggle(e.target.checked);
                          onStageChange(stageKey, {
                            alignOverallFormulaToDestroy: e.target.checked,
                          });
                        }}
                      />
                      <span className="mini-switch-track" aria-hidden="true">
                        <span className="mini-switch-thumb" />
                      </span>
                    </label>
                  </div>
                )}
              </div>
              <FormulaEditor
                value={st.overallFormula}
                prefixName={isOvPos ? 'r' : 'sv'}
                prefixColorClass="var-x"
                availableVars={['t']}
                error={ovFormulaErr}
                suffixGhostText={isOvPos || isS2Linked ? alignGhost : null}
                suffixGhostTitle={
                  isS2Linked
                    ? '自动计算的偏移常数，使击打后整体 SV 函数起始值衔接前一段'
                    : '自动计算的偏移常数'
                }
                onChange={(overallFormula) => {
                  onActiveCurveTargetChange(overallTarget);
                  onStageChange(stageKey, { overallFormula });
                }}
              />
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <>
      {/* Source Chart Input */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-spacing-source">
            待转换谱面段落
          </label>
        </div>
        <div
          className="aq-source-editor-wrap with-line-numbers"
          style={
            {
              height: `${editorHeight}px`,
              '--editor-gutter-w': `${gutterWidthPx}px`,
            } as React.CSSProperties
          }
        >
          <div
            ref={backdropRef}
            className="aq-source-textarea aq-source-backdrop"
            aria-hidden="true"
          >
            {backdropNodes}
          </div>
          <textarea
            ref={taRef}
            id="input-spacing-source"
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={spacingConfig.sourceChart}
            placeholder="例如：(150){32}1,2,3,4,5,6,7,8,1,2,3,4,5,6,7,8,"
            spellCheck={false}
            onChange={alphaAssist.handleChange}
            onKeyDown={alphaAssist.handleKeyDown}
            onFocus={alphaAssist.handleFocus}
            onBlur={alphaAssist.handleBlur}
            onClick={(e) => alphaAssist.refreshAssist(e.currentTarget)}
            onKeyUp={(e) => alphaAssist.refreshAssist(e.currentTarget)}
            onScroll={() => {
              syncScroll();
              alphaAssist.refreshAssist(taRef.current);
            }}
          />
          <div
            className="aq-resize-grip"
            title="上下拖拽调整输入框高度"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path
                d="M2 8.5L8.5 2M5.2 8.5L8.5 5.2"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>
        {alphaAssist.popoverNode}

        {sourceErrors.length > 0 && (
          <ExpandableDiagPill
            variant="err"
            icon={<AlertCircle size={12} />}
            text={`输入谱面存在 ${sourceErrors.length} 处语法错误：${sourceErrors[0].message}`}
            items={sourceErrors}
            onSelectIssue={handleJumpToIssue}
          />
        )}
        {sourceWarnings.length > 0 && (
          <ExpandableDiagPill
            variant="warn"
            icon={<AlertTriangle size={12} />}
            text={`输入谱面存在 ${sourceWarnings.length} 条警告：${sourceWarnings[0].message}`}
            items={sourceWarnings}
            onSelectIssue={handleJumpToIssue}
          />
        )}
        {spacingConfig.sourceChart.trim() &&
          sourceErrors.length === 0 &&
          sourceWarnings.length === 0 && (
            <ExpandableDiagPill
              variant="ok"
              icon={<CheckCircle2 size={12} />}
              text="输入谱面语法通过"
            />
          )}
        {hasSourceSv && (
          <div className="field-label-row sv-combine-mode-row">
            <span
              className="field-label"
              title={'检测到输入谱面包含原谱 SV：\n乘法：预制 SV × 原谱 SV（默认）\n加法：预制 SV + 原谱 SV'}
            >
              原谱 SV 复合方式
            </span>
            <div className="mini-segment" role="group" aria-label="原谱 SV 复合方式">
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  (spacingConfig.sourceSvCombineMode ?? 'multiply') === 'multiply' ? 'active' : ''
                }`}
                onClick={() => {
                  if ((spacingConfig.sourceSvCombineMode ?? 'multiply') !== 'multiply') playTap();
                  onSpacingChange({ sourceSvCombineMode: 'multiply' });
                }}
              >
                乘法
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-pink ${
                  spacingConfig.sourceSvCombineMode === 'add' ? 'active' : ''
                }`}
                onClick={() => {
                  if (spacingConfig.sourceSvCombineMode !== 'add') playTap();
                  onSpacingChange({ sourceSvCombineMode: 'add' });
                }}
              >
                加法
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Parameters Header + Reset Button */}
      <div className="field-label-row arg-params-header">
        <span className="field-label">间距变速参数</span>
        <button
          type="button"
          className="ghost-btn compact-btn quick-reset-btn"
          title="重置间距变速参数（保留当前输入的谱面段落）"
          onClick={handleResetParams}
        >
          <RotateCcw size={11} />
          <span>重置参数</span>
        </button>
      </div>

      {/* BPM & Subdivision */}
      <div className="two-col">
        <div className="field-group">
          <label className="field-label" htmlFor="input-spacing-bpm">
            BPM
          </label>
          {sourceMeta.bpmState.kind === 'none' ? (
            <NumericInput
              id="input-spacing-bpm"
              className="dark-input"
              value={spacingConfig.fallbackBpm}
              mode="decimal"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={150}
              onCommit={(fallbackBpm) => onSpacingChange({ fallbackBpm })}
            />
          ) : (
            <input
              id="input-spacing-bpm"
              type="text"
              className="dark-input locked-input"
              value={sourceMeta.bpmState.kind === 'varying' ? '—' : sourceMeta.bpmState.display}
              disabled
              readOnly
              title={
                sourceMeta.bpmState.kind === 'varying'
                  ? '谱面内包含多个 BPM，已自动锁定'
                  : '已从输入谱面自动提取 BPM'
              }
            />
          )}
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="input-spacing-div">
            分音
          </label>
          {sourceMeta.divState.kind === 'none' ? (
            <NumericInput
              id="input-spacing-div"
              className="dark-input"
              value={spacingConfig.fallbackDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={32}
              onCommit={(fallbackDiv) => onSpacingChange({ fallbackDiv })}
            />
          ) : (
            <input
              id="input-spacing-div"
              type="text"
              className="dark-input locked-input"
              value={sourceMeta.divState.kind === 'varying' ? '—' : sourceMeta.divState.display}
              disabled
              readOnly
              title={
                sourceMeta.divState.kind === 'varying'
                  ? '谱面内包含多个分音，已自动锁定'
                  : '已从输入谱面自动提取分音'
              }
            />
          )}
        </div>
      </div>

      {/* Pre-SV Operation ("变速前操作") */}
      <div className="field-group">
        <div className="field-label-row">
          <label
            className="preserve-check"
            title="在每条拆出的非主音符流最开头插入效果指令或前置谱面段落"
          >
            <input
              type="checkbox"
              checked={spacingConfig.preOpEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onSpacingChange({ preOpEnabled: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {spacingConfig.preOpEnabled && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">变速前操作</span>
          </label>
          {spacingConfig.preOpEnabled && (
            <div className="mini-segment" role="tablist" aria-label="变速前操作方式">
              <button
                type="button"
                role="tab"
                aria-selected={spacingConfig.preOpMode === 'stream_start'}
                className={`mini-seg-btn seg-cyan ${
                  spacingConfig.preOpMode === 'stream_start' ? 'active' : ''
                }`}
                onClick={() => {
                  if (spacingConfig.preOpMode !== 'stream_start') {
                    playTap();
                    onSpacingChange({ preOpMode: 'stream_start' });
                  }
                }}
              >
                音符流开头
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={spacingConfig.preOpMode === 'before_stream'}
                className={`mini-seg-btn seg-cyan ${
                  spacingConfig.preOpMode === 'before_stream' ? 'active' : ''
                }`}
                onClick={() => {
                  if (spacingConfig.preOpMode !== 'before_stream') {
                    playTap();
                    onSpacingChange({ preOpMode: 'before_stream' });
                  }
                }}
              >
                音符流之前
              </button>
            </div>
          )}
        </div>

        {spacingConfig.preOpEnabled && (
          <>
            <div className="aq-source-editor-wrap arg-preop-editor-wrap">
              <div
                ref={preOpBackdropRef}
                className="aq-source-textarea aq-source-backdrop arg-preop-input"
                aria-hidden="true"
              >
                {preOpBackdropNodes}
              </div>
              <textarea
                ref={preOpTaRef}
                id="input-spacing-preop"
                rows={1}
                className={`dark-input aq-source-textarea arg-preop-input has-highlight-backdrop ${
                  !preOpValidation.ok ? 'input-error' : ''
                }`}
                value={preOpRawText}
                placeholder={
                  spacingConfig.preOpMode === 'stream_start'
                    ? '例如：<ALPHA*0><ALPHAV*1>'
                    : '例如：{1}<SV*9999>,'
                }
                spellCheck={false}
                onChange={preOpAssist.handleChange}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    return;
                  }
                  preOpAssist.handleKeyDown(e);
                }}
                onFocus={preOpAssist.handleFocus}
                onBlur={preOpAssist.handleBlur}
                onClick={(e) => preOpAssist.refreshAssist(e.currentTarget)}
                onKeyUp={(e) => preOpAssist.refreshAssist(e.currentTarget)}
                onScroll={() => {
                  syncPreOpScroll();
                  preOpAssist.refreshAssist(preOpTaRef.current);
                }}
              />
            </div>
            {preOpAssist.popoverNode}
            {!preOpValidation.ok && preOpValidation.error ? (
              <ExpandableDiagPill
                variant="err"
                icon={<AlertCircle size={12} />}
                text={preOpValidation.error}
              />
            ) : preOpRawText.trim() ? (
              <ExpandableDiagPill
                variant="ok"
                icon={<CheckCircle2 size={12} />}
                text={
                  spacingConfig.preOpMode === 'stream_start'
                    ? '音符流开头效果指令通过'
                    : '音符流前置段落语法通过'
                }
              />
            ) : null}
          </>
        )}
      </div>

      {/* Stage-1 Lead Duration */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-spacing-lead">
            变速时长
          </label>
          <span className="meta-muted">首音符击打前时长</span>
        </div>
        <div className="divisions-row">
          <input
            id="input-spacing-lead"
            type="text"
            className={`dark-input ${!leadDurRes.ok ? 'input-error' : ''}`}
            value={spacingConfig.leadDurationExpr}
            placeholder="1:1、2:1 或秒数"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onSpacingChange({ leadDurationExpr: e.target.value })}
          />
          <div className="preset-group" role="group">
            {LEAD_DURATION_PRESETS.map((preset) => {
              const isAct =
                spacingConfig.leadDurationExpr.trim().replace(/：/g, ':') === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${isAct ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    onSpacingChange({ leadDurationExpr: preset });
                  }}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>
        {leadDurRes.ok ? (
          <div className="quick-duration-ok">
            <span>
              击打前 {spacingStage1DurSec.toFixed(2)}s · 击打后 {spacingStage2DurSec.toFixed(2)}s
            </span>
          </div>
        ) : (
          <div className="error-hint">{leadDurRes.error}</div>
        )}
      </div>

      {/* Group Slot Count */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-spacing-group">
            分组槽位数
          </label>
          <span className="meta-muted">空槽计入分组，全空组自动忽略</span>
        </div>
        <div className="divisions-row">
          <NumericInput
            id="input-spacing-group"
            className="dark-input"
            value={spacingConfig.groupSlotCount}
            mode="integer"
            allowNegative={false}
            min={1}
            max={256}
            fallback={1}
            onCommit={(groupSlotCount) => onSpacingChange({ groupSlotCount })}
          />
          <div className="preset-group" role="group">
            {GROUP_SLOT_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                className={`preset-btn preset-btn-sm ${
                  spacingConfig.groupSlotCount === n ? 'active' : ''
                }`}
                onClick={() => {
                  playTap();
                  onSpacingChange({ groupSlotCount: n });
                }}
              >
                {n}槽
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Target Note Type Filter */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">应用音符类型</span>
          <span className="meta-muted">未选中类型留在原流</span>
        </div>
        <div className="quick-target-grid" role="group" aria-label="应用音符类型">
          <button
            type="button"
            className={`quick-target-btn global-btn ${isGlobalTarget ? 'active' : ''}`}
            aria-pressed={isGlobalTarget}
            onClick={() => handleTargetClick('global')}
          >
            全部
          </button>
          {ARG_NOTE_TARGETS.map((tg) => {
            const active = spacingConfig.targets.includes(tg.id);
            return (
              <button
                key={tg.id}
                type="button"
                className={`quick-target-btn ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => handleTargetClick(tg.id)}
              >
                {tg.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Shared SV Output Mode & Resolution */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">SV 输出方式</span>
          <div className="mini-segment" role="group" aria-label="SV 输出方式">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${useSvFunc ? 'active' : ''}`}
              onClick={() => {
                if (!useSvFunc) playTap();
                onSpacingChange({ svSynthesisMode: 'sv_func' });
              }}
            >
              SV 函数
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${!useSvFunc ? 'active' : ''}`}
              onClick={() => {
                if (useSvFunc) playTap();
                onSpacingChange({ svSynthesisMode: 'sampled' });
              }}
            >
              离散采样
            </button>
          </div>
        </div>
      </div>

      {useSvFunc ? (
        <div className="field-group">
          <div className="field-label-row">
            <label className="field-label" htmlFor="input-spacing-maxfuncdiv">
              拟合最高分音
            </label>
          </div>
          <div className="divisions-row">
            <NumericInput
              id="input-spacing-maxfuncdiv"
              className="dark-input"
              value={spacingConfig.maxFuncDiv}
              mode="integer"
              allowNegative={false}
              min={4}
              max={4096}
              fallback={64}
              onCommit={(maxFuncDiv) => onSpacingChange({ maxFuncDiv })}
            />
            <div className="preset-group" role="group">
              {MAX_FUNC_DIV_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    spacingConfig.maxFuncDiv === d ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onSpacingChange({ maxFuncDiv: d });
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="field-group">
          <div className="field-label-row">
            <label className="field-label" htmlFor="input-spacing-samplediv">
              采样分音
            </label>
          </div>
          <div className="divisions-row">
            <NumericInput
              id="input-spacing-samplediv"
              className="dark-input"
              value={spacingConfig.sampleDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={4096}
              fallback={64}
              onCommit={(sampleDiv) => onSpacingChange({ sampleDiv })}
            />
            <div className="preset-group" role="group">
              {SAMPLE_DIV_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    spacingConfig.sampleDiv === d ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onSpacingChange({ sampleDiv: d });
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Stage 1 (Before 1st Note Hit): Spacing + Overall Curves */}
      {renderStagePair('stage1')}

      {/* Boundary Sync Checkbox ("第一个音符被击打后变速与前一段变速结束时一致") */}
      <div className="field-group">
        <label
          className="preserve-check"
          title="勾选后在第一个音符被击打的槽位，所有音符流同步切换为第一个音符此时的结束 SV（已在同速度的音符流不额外插入 SV 指令）；取消勾选后可分别独立编辑击打后的间距与整体曲线"
        >
          <input
            type="checkbox"
            checked={spacingConfig.syncAfterFirstHit}
            onChange={(e) => {
              const next = e.target.checked;
              playToggle(next);
              if (next) {
                if (activeCurveTarget === 's2_spacing' || activeCurveTarget === 's2_overall') {
                  onActiveCurveTargetChange('s1_overall');
                }
                onSpacingChange({ syncAfterFirstHit: true });
                return;
              }
              // First time unchecking (before user has manually edited Stage 2):
              // seed Stage 2's spacing & overall start/end values from Stage 1's ending values!
              if (!spacingConfig.stage2UserEdited) {
                const lin = EASING_MAP['linear'] ?? EASINGS[0];
                const s1EndSp = Number(
                  (Number.isFinite(spacingStage1SpacingEnd)
                    ? spacingStage1SpacingEnd
                    : spacingConfig.stage1.spacingChannel.rightValue
                  ).toFixed(4)
                );
                const s1EndOv = Number(
                  (Number.isFinite(spacingStage1EndSv)
                    ? spacingStage1EndSv
                    : 1
                  ).toFixed(spacingConfig.precision)
                );
                const seededStage2: SpacingStageConfig = {
                  ...spacingConfig.stage2,
                  spacingMode: 'curve',
                  spacingChannel: {
                    easingId: lin.id,
                    power: 2,
                    leftValue: s1EndSp,
                    rightValue: s1EndSp,
                    useBezierEdit: false,
                    bezierAnchors: createAnchorsFromEasing(lin, 2),
                  },
                  spacingFormula: String(s1EndSp),
                  overallControlMode: 'sv_direct',
                  overallMode: 'curve',
                  overallChannel: {
                    easingId: lin.id,
                    power: 2,
                    leftValue: s1EndOv,
                    rightValue: s1EndOv,
                    useBezierEdit: false,
                    bezierAnchors: createAnchorsFromEasing(lin, 2),
                  },
                  overallFormula: String(s1EndOv),
                };
                onSpacingChange({ syncAfterFirstHit: false, stage2: seededStage2 });
              } else {
                // Restore user's previously edited Stage 2 verbatim!
                onSpacingChange({ syncAfterFirstHit: false });
              }
            }}
          />
          <span className="preserve-check-box" aria-hidden="true">
            {spacingConfig.syncAfterFirstHit && <Check size={11} strokeWidth={3} />}
          </span>
          <span className="preserve-check-label">
            首个音符被击打后变速与前一段变速结束时一致
          </span>
        </label>
        {spacingConfig.syncAfterFirstHit && (
          <div className="quick-duration-ok" style={{ marginTop: 5 }}>
            <span>
              首音符判定后同步切换至定值 SV = {Number(spacingSyncedPostSv.toFixed(spacingConfig.precision))}
              （同速流省略 SV）
            </span>
          </div>
        )}
      </div>

      {/* Stage 2 (After 1st Note Hit): Link-Previous checkbox + curves */}
      {!spacingConfig.syncAfterFirstHit && (
        <>
          <div className="field-group">
            <label
              className="preserve-check"
              title={'勾选后击打后音符间距起始比例与整体 SV 起始值分别自动锁定为击打前两段曲线的结束值（函数模式下自动添加偏移常数使起始值无缝衔接）'}
            >
              <input
                type="checkbox"
                checked={spacingConfig.stage2LinkPrev}
                onChange={(e) => {
                  const next = e.target.checked;
                  playToggle(next);
                  onSpacingChange({ stage2LinkPrev: next });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {spacingConfig.stage2LinkPrev && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">衔接前一段变速</span>
            </label>
          </div>
          {renderStagePair('stage2')}
        </>
      )}

      {/* Precision */}
      <div className="field-group">
        <label className="field-label" htmlFor="input-spacing-precision">
          SV 小数位数
        </label>
        <NumericInput
          id="input-spacing-precision"
          className="dark-input"
          value={spacingConfig.precision}
          mode="integer"
          allowNegative={false}
          min={0}
          max={6}
          fallback={3}
          onCommit={(precision) => onSpacingChange({ precision })}
        />
      </div>

      {/* Line Wrapping */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.wrapLabel}</span>
          <div className="mini-segment" role="group">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                spacingConfig.wrapMode === 'items' ? 'active' : ''
              }`}
              onClick={() => {
                if (spacingConfig.wrapMode !== 'items') playTap();
                onSpacingChange({ wrapMode: 'items' });
              }}
            >
              {UI_TEXT.config.wrapModeItems}
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                spacingConfig.wrapMode === 'chars' ? 'active' : ''
              }`}
              onClick={() => {
                if (spacingConfig.wrapMode !== 'chars') playTap();
                onSpacingChange({ wrapMode: 'chars' });
              }}
            >
              {UI_TEXT.config.wrapModeChars}
            </button>
          </div>
        </div>
        {spacingConfig.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={spacingConfig.wrapItemsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(v) => onSpacingChange({ wrapItemsPerLine: Math.max(0, Math.round(v)) })}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapItemsSuffix}</span>
            </div>
            <div className="preset-group" role="group">
              {WRAP_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    spacingConfig.wrapItemsPerLine === n ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onSpacingChange({
                      wrapItemsPerLine: spacingConfig.wrapItemsPerLine === n ? 0 : n,
                    });
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={spacingConfig.wrapMaxCharsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(v) =>
                  onSpacingChange({ wrapMaxCharsPerLine: Math.max(0, Math.round(v)) })
                }
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapCharsSuffix}</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={spacingConfig.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onSpacingChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {spacingConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">{UI_TEXT.config.wrapPreserveItems}</span>
            </label>
          </div>
        )}
      </div>

      {/* Generate CTA */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={onGenerate}
        >
          <Wand2 size={15} strokeWidth={2.4} />
          <span>生成间距变速</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>
    </>
  );
};
