import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  AlignLeft,
  ArrowLeftRight,
  AudioWaveform,
  Check,
  CheckCircle2,
  ChevronDown,
  EyeOff,
  GitBranch,
  MoreHorizontal,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  EASING_GROUPS,
  EASING_MAP,
  EASINGS,
  formatPiecewiseBezierCss,
} from '../easings/easings';
import { CurveChannelConfig } from '../core/generator';
import { tokenizeAlphaChart } from '../core/alphaSyntax';
import {
  QUICK_NOTE_TARGETS,
  QUICK_POS_VAR_ID,
  QuickNoteTarget,
  QuickPositionConfig,
  QuickSubFeature,
  buildDefaultSlideFlipFxText,
  computeQuickFormulaAlignOffset,
  createDefaultQuickPositionConfig,
  formatAlignOffsetGhost,
  resolveQuickDuration,
  toggleQuickTarget,
  validateSlideFlipSyncEffectText,
} from '../core/quickGen';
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
import { UI_TEXT } from '../config/uiText';
import { playTap, playToggle } from '../utils/sound';
import { AqConfigSection } from './AqConfigSection';
import { ArgConfigSection } from './ArgConfigSection';
import { SpacingConfigSection } from './SpacingConfigSection';
import { BeatSwapSection } from './BeatSwapSection';
import { ChartOrganizeSection } from './ChartOrganizeSection';
import { FakeFixSection } from './FakeFixSection';
import { HoldSpectrumSection, SpectrumAudioSyncEvent } from './HoldSpectrumSection';
import { ExpandableDiagPill } from './ExpandableDiagPill';
import { FormulaEditor } from './FormulaEditor';
import { NumericInput } from './NumericInput';
import { useAlphaTextareaAssist } from './useAlphaTextareaAssist';

interface QuickConfigSectionProps {
  quickSubFeature: QuickSubFeature;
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
  pulseGenerate: boolean;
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
  onGenerate: () => void;
}

const DURATION_PRESETS = ['4:1', '2:1', '1:1', '1'];
const MAX_FUNC_DIV_PRESETS = [128, 256, 512, 1024];
const WRAP_PRESETS = [2, 4, 8, 16];
const POWER_PRESETS = [1.5, 2, 3, 4, 5];

export const QuickConfigSection: React.FC<QuickConfigSectionProps> = ({
  quickSubFeature,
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
  pulseGenerate,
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
  onGenerate,
}) => {
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [moreMenuPos, setMoreMenuPos] = useState<{ top: number; left: number } | null>(null);
  const moreToolsRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreDropdownRef = useRef<HTMLDivElement>(null);
  const isMoreToolActive =
    quickSubFeature === 'hold_spectrum' ||
    quickSubFeature === 'beat_swap' ||
    quickSubFeature === 'fake_fix';

  const updateMoreMenuPos = () => {
    const btn = moreBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuW = 276;
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.left));
    const top = Math.min(window.innerHeight - 90, rect.bottom + 6);
    setMoreMenuPos({ top, left });
  };

  useEffect(() => {
    if (!moreToolsOpen) return;
    updateMoreMenuPos();
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        moreToolsRef.current?.contains(target) ||
        moreDropdownRef.current?.contains(target)
      ) {
        return;
      }
      setMoreToolsOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreToolsOpen(false);
    };
    const onScrollOrResize = () => updateMoreMenuPos();
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [moreToolsOpen]);
  const ch = quickConfig.channel;
  const isSlide = quickConfig.positionMode === 'slide';
  const effDiv = quickConfig.useSvFunction ? quickConfig.maxFuncDiv : quickConfig.div;
  const defaultFlipFxPlaceholder = useMemo(() => buildDefaultSlideFlipFxText(effDiv), [effDiv]);

  const posFxTaRef = useRef<HTMLTextAreaElement>(null);
  const posFxBackdropRef = useRef<HTMLDivElement>(null);
  const negFxTaRef = useRef<HTMLTextAreaElement>(null);
  const negFxBackdropRef = useRef<HTMLDivElement>(null);

  const posFxText = quickConfig.flipAnglevPosFxText ?? defaultFlipFxPlaceholder;
  const negFxText = quickConfig.flipAnglevNegFxText ?? defaultFlipFxPlaceholder;

  const posFxValidation = useMemo(
    () =>
      isSlide && quickConfig.flipAnglevOnNegSv && quickConfig.flipAnglevPosFxEnabled
        ? validateSlideFlipSyncEffectText(posFxText)
        : { ok: true },
    [isSlide, quickConfig.flipAnglevOnNegSv, quickConfig.flipAnglevPosFxEnabled, posFxText]
  );

  const negFxValidation = useMemo(
    () =>
      isSlide && quickConfig.flipAnglevOnNegSv && quickConfig.flipAnglevNegFxEnabled
        ? validateSlideFlipSyncEffectText(negFxText)
        : { ok: true },
    [isSlide, quickConfig.flipAnglevOnNegSv, quickConfig.flipAnglevNegFxEnabled, negFxText]
  );

  const renderSingleLineAlphaBackdrop = useCallback((raw: string) => {
    if (!raw) return null;
    return tokenizeAlphaChart(raw).map((run, idx) => {
      const slice = raw.slice(run.start, run.end);
      return run.kind === 'plain' ? (
        <React.Fragment key={idx}>{slice}</React.Fragment>
      ) : (
        <span key={idx} className={`alpha-syn-${run.kind}`}>
          {slice}
        </span>
      );
    });
  }, []);

  const posFxBackdropNodes = useMemo(
    () => renderSingleLineAlphaBackdrop(posFxText),
    [renderSingleLineAlphaBackdrop, posFxText]
  );
  const negFxBackdropNodes = useMemo(
    () => renderSingleLineAlphaBackdrop(negFxText),
    [renderSingleLineAlphaBackdrop, negFxText]
  );

  const handlePosFxTextChange = useCallback(
    (nextRaw: string) => {
      onQuickChange({ flipAnglevPosFxText: nextRaw.replace(/[\r\n]+/g, '') });
    },
    [onQuickChange]
  );

  const handleNegFxTextChange = useCallback(
    (nextRaw: string) => {
      onQuickChange({ flipAnglevNegFxText: nextRaw.replace(/[\r\n]+/g, '') });
    },
    [onQuickChange]
  );

  const posFxAssist = useAlphaTextareaAssist({
    enabled: Boolean(
      quickSubFeature === 'note_position' &&
        isSlide &&
        quickConfig.flipAnglevOnNegSv &&
        quickConfig.flipAnglevPosFxEnabled
    ),
    value: posFxText,
    onChange: handlePosFxTextChange,
  });

  const negFxAssist = useAlphaTextareaAssist({
    enabled: Boolean(
      quickSubFeature === 'note_position' &&
        isSlide &&
        quickConfig.flipAnglevOnNegSv &&
        quickConfig.flipAnglevNegFxEnabled
    ),
    value: negFxText,
    onChange: handleNegFxTextChange,
  });

  const syncPosFxScroll = useCallback(() => {
    if (!posFxTaRef.current || !posFxBackdropRef.current) return;
    posFxBackdropRef.current.scrollLeft = posFxTaRef.current.scrollLeft;
    posFxBackdropRef.current.scrollTop = posFxTaRef.current.scrollTop;
  }, []);

  const syncNegFxScroll = useCallback(() => {
    if (!negFxTaRef.current || !negFxBackdropRef.current) return;
    negFxBackdropRef.current.scrollLeft = negFxTaRef.current.scrollLeft;
    negFxBackdropRef.current.scrollTop = negFxTaRef.current.scrollTop;
  }, []);

  const patchQuickWithDivSync = useCallback(
    (patch: Partial<QuickPositionConfig>) => {
      const prevEffDiv = quickConfig.useSvFunction ? quickConfig.maxFuncDiv : quickConfig.div;
      const nextUseSvFunc = patch.useSvFunction ?? quickConfig.useSvFunction;
      const nextEffDiv = nextUseSvFunc
        ? (patch.maxFuncDiv ?? quickConfig.maxFuncDiv)
        : (patch.div ?? quickConfig.div);
      if (nextEffDiv !== prevEffDiv) {
        const prevDefault = buildDefaultSlideFlipFxText(prevEffDiv);
        const nextDefault = buildDefaultSlideFlipFxText(nextEffDiv);
        const enriched: Partial<QuickPositionConfig> = { ...patch };
        if ((quickConfig.flipAnglevPosFxText ?? '').trim() === prevDefault) {
          enriched.flipAnglevPosFxText = nextDefault;
        }
        if ((quickConfig.flipAnglevNegFxText ?? '').trim() === prevDefault) {
          enriched.flipAnglevNegFxText = nextDefault;
        }
        onQuickChange(enriched);
        return;
      }
      onQuickChange(patch);
    },
    [quickConfig, onQuickChange]
  );
  const easing = EASING_MAP[ch.easingId] ?? EASINGS[0];
  const formulaErr = formulaErrors[QUICK_POS_VAR_ID];
  const isGlobalTarget = quickConfig.targets.length === 0;
  const durRes = useMemo(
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

  const alignOffsetGhost = useMemo(() => {
    if (quickConfig.mode !== 'formula' || !quickConfig.alignFormulaEndToDestroy) {
      return null;
    }
    const offset = computeQuickFormulaAlignOffset(
      quickConfig.formula,
      quickConfig.destroyRadius,
      quickConfig.randomSeed
    );
    return formatAlignOffsetGhost(offset);
  }, [
    quickConfig.mode,
    quickConfig.alignFormulaEndToDestroy,
    quickConfig.formula,
    quickConfig.destroyRadius,
    quickConfig.randomSeed,
  ]);

  const handleCommitSpawn = (nextSpawn: number) => {
    const syncLeft = Math.abs(ch.leftValue - quickConfig.spawnRadius) < 1e-4;
    onQuickChange({ spawnRadius: nextSpawn });
    if (syncLeft) {
      onQuickChannelChange({ leftValue: nextSpawn });
    }
  };

  const handleCommitDestroy = (nextDestroy: number) => {
    onQuickChange({ destroyRadius: nextDestroy });
    // Endpoint is strictly locked to DESTROY
    onQuickChannelChange({ rightValue: nextDestroy });
  };

  const handleTargetClick = (clicked: 'global' | QuickNoteTarget) => {
    playTap();
    onQuickChange({ targets: toggleQuickTarget(quickConfig.targets, clicked) });
  };

  const handleSwitchPositionMode = (nextMode: 'tap' | 'hold_tail' | 'slide') => {
    if (quickConfig.positionMode === nextMode) return;
    playToggle(nextMode !== 'tap');
    const wasSlide = quickConfig.positionMode === 'slide';
    const defRadialFormula = `${quickConfig.spawnRadius} + (${quickConfig.destroyRadius} - ${quickConfig.spawnRadius}) * t`;
    if (nextMode === 'slide' && !wasSlide) {
      const nextPatch: Partial<QuickPositionConfig> = {
        positionMode: 'slide',
        targets: ['slide'],
      };
      if (quickConfig.formula.trim() === defRadialFormula || quickConfig.formula.includes('1.225')) {
        nextPatch.formula = 't';
      }
      onQuickChange(nextPatch);
      onQuickChannelChange({ leftValue: 0, rightValue: 1 });
    } else if (nextMode !== 'slide' && wasSlide) {
      const nextPatch: Partial<QuickPositionConfig> = { positionMode: nextMode };
      if (quickConfig.targets.length === 1 && quickConfig.targets[0] === 'slide') {
        nextPatch.targets = [];
      }
      if (quickConfig.formula.trim() === 't') {
        nextPatch.formula = defRadialFormula;
      }
      onQuickChange(nextPatch);
      onQuickChannelChange({
        leftValue: quickConfig.spawnRadius,
        rightValue: quickConfig.destroyRadius,
      });
    } else {
      onQuickChange({ positionMode: nextMode });
    }
  };

  return (
    <>
      {/* Sub-feature Selector Bar: peer tools under 写谱妙妙工具 */}
      <div className="quick-subfeature-bar" role="tablist" aria-label="写谱妙妙工具功能切换">
        <button
          type="button"
          role="tab"
          aria-selected={quickSubFeature === 'note_position'}
          className={`quick-subfeature-pill ${quickSubFeature === 'note_position' ? 'active' : ''}`}
          onClick={() => {
            if (quickSubFeature !== 'note_position') playTap();
            onQuickSubFeatureChange('note_position');
          }}
        >
          <Sparkles size={11} />
          <span>音符位置调控</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={quickSubFeature === 'aq_sv'}
          className={`quick-subfeature-pill aq-pill ${quickSubFeature === 'aq_sv' ? 'active' : ''}`}
          onClick={() => {
            if (quickSubFeature !== 'aq_sv') playTap();
            onQuickSubFeatureChange('aq_sv');
          }}
        >
          <Zap size={11} />
          <span>一键转换成aq变速</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={quickSubFeature === 'arg_sv'}
          className={`quick-subfeature-pill arg-pill ${quickSubFeature === 'arg_sv' ? 'active' : ''}`}
          onClick={() => {
            if (quickSubFeature !== 'arg_sv') playTap();
            setMoreToolsOpen(false);
            onQuickSubFeatureChange('arg_sv');
          }}
        >
          <GitBranch size={11} />
          <span>一键arg变速</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={quickSubFeature === 'spacing_sv'}
          className={`quick-subfeature-pill arg-pill ${quickSubFeature === 'spacing_sv' ? 'active' : ''}`}
          onClick={() => {
            if (quickSubFeature !== 'spacing_sv') playTap();
            setMoreToolsOpen(false);
            onQuickSubFeatureChange('spacing_sv');
          }}
        >
          <SlidersHorizontal size={11} />
          <span>音符间距变速</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={quickSubFeature === 'chart_organize'}
          className={`quick-subfeature-pill org-pill ${quickSubFeature === 'chart_organize' ? 'active' : ''}`}
          onClick={() => {
            if (quickSubFeature !== 'chart_organize') playTap();
            setMoreToolsOpen(false);
            onQuickSubFeatureChange('chart_organize');
          }}
        >
          <AlignLeft size={11} />
          <span>一键整理谱面</span>
        </button>

        {/* Collapsible "更多工具" dropdown (portaled to document.body so it ALWAYS floats on top) */}
        <div className="quick-more-tools-wrap" ref={moreToolsRef}>
          <button
            ref={moreBtnRef}
            type="button"
            className={`quick-subfeature-pill more-pill ${isMoreToolActive ? 'active' : ''} ${
              moreToolsOpen ? 'open' : ''
            }`}
            aria-haspopup="menu"
            aria-expanded={moreToolsOpen}
            title="展开更多小众整活/特化制谱小工具"
            onClick={() => {
              playTap();
              setMoreToolsOpen((v) => !v);
            }}
          >
            <MoreHorizontal size={12} />
            <span>
              {quickSubFeature === 'hold_spectrum'
                ? '更多 · 频谱模拟'
                : quickSubFeature === 'beat_swap'
                ? '更多 · 拍位互换/特效'
                : quickSubFeature === 'fake_fix'
                ? '更多 · fake超界修复'
                : '更多工具'}
            </span>
            <ChevronDown
              size={11}
              className={`quick-more-chevron ${moreToolsOpen ? 'open' : ''}`}
            />
          </button>
          {moreToolsOpen &&
            moreMenuPos &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                ref={moreDropdownRef}
                className="quick-more-dropdown"
                role="menu"
                aria-label="更多妙妙小工具"
                style={{
                  position: 'fixed',
                  top: `${moreMenuPos.top}px`,
                  left: `${moreMenuPos.left}px`,
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className={`quick-more-item ${quickSubFeature === 'hold_spectrum' ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    setMoreToolsOpen(false);
                    onQuickSubFeatureChange('hold_spectrum');
                  }}
                >
                  <span className="quick-more-item-head">
                    <AudioWaveform size={12} />
                    <span>频谱模拟</span>
                  </span>
                  <span className="quick-more-item-sub">音频 FFT 16 频段映射到 8 轨 Hold / Tap 频谱</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={`quick-more-item ${quickSubFeature === 'beat_swap' ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    setMoreToolsOpen(false);
                    onQuickSubFeatureChange('beat_swap');
                  }}
                >
                  <span className="quick-more-item-head">
                    <ArrowLeftRight size={12} />
                    <span>拍位互换以及更多预制SV/特效</span>
                  </span>
                  <span className="quick-more-item-sub">拍位互换 · 突变 SV · 交替切换音符流</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={`quick-more-item ${quickSubFeature === 'fake_fix' ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    setMoreToolsOpen(false);
                    onQuickSubFeatureChange('fake_fix');
                  }}
                >
                  <span className="quick-more-item-head">
                    <EyeOff size={12} />
                    <span>fake超界修复</span>
                  </span>
                  <span className="quick-more-item-sub">自动 ALPHAV 隐藏与并行流分流，消除 FAKE 滞留</span>
                </button>
              </div>,
              document.body
            )}
        </div>
        {quickSubFeature === 'note_position' && (
          <button
            type="button"
            className="ghost-btn compact-btn quick-reset-btn"
            title="重置音符位置调控的所有参数"
            onClick={() => {
              playTap();
              onQuickChange(createDefaultQuickPositionConfig());
            }}
          >
            <RotateCcw size={11} />
            <span>重置</span>
          </button>
        )}
      </div>

      {quickSubFeature === 'aq_sv' ? (
        <AqConfigSection
          aqConfig={aqConfig}
          baseRingSpeed={baseRingSpeed}
          pulseGenerate={pulseGenerate}
          onAqChange={onAqChange}
          onGenerate={onGenerate}
        />
      ) : quickSubFeature === 'arg_sv' ? (
        <ArgConfigSection
          argConfig={argConfig}
          argPreEndSv={argPreEndSv}
          argActiveNoteCount={argActiveNoteCount}
          argPreTargetEndR={argPreTargetEndR}
          activeCurveTarget={argCurveTarget}
          formulaErrors={formulaErrors}
          pulseGenerate={pulseGenerate}
          onArgChange={onArgChange}
          onArgChannelChange={onArgChannelChange}
          onArgPreChange={onArgPreChange}
          onArgPreChannelChange={onArgPreChannelChange}
          onArgPostChannelChange={onArgPostChannelChange}
          onActiveCurveTargetChange={onArgCurveTargetChange}
          onGenerate={onGenerate}
        />
      ) : quickSubFeature === 'spacing_sv' ? (
        <SpacingConfigSection
          spacingConfig={spacingConfig}
          activeCurveTarget={spacingCurveTarget}
          spacingActiveNoteCount={spacingActiveNoteCount}
          spacingStage1DurSec={spacingStage1DurSec}
          spacingStage2DurSec={spacingStage2DurSec}
          spacingStage1EndSv={spacingStage1EndSv}
          spacingStage1SpacingEnd={spacingStage1SpacingEnd}
          spacingSyncedPostSv={spacingSyncedPostSv}
          spacingStage1TargetEndR={spacingStage1TargetEndR}
          spacingStage2RefHitT={spacingStage2RefHitT}
          baseRingSpeed={baseRingSpeed}
          formulaErrors={formulaErrors}
          pulseGenerate={pulseGenerate}
          onSpacingChange={onSpacingChange}
          onStageChange={onSpacingStageChange}
          onStageChannelChange={onSpacingStageChannelChange}
          onActiveCurveTargetChange={onSpacingCurveTargetChange}
          onGenerate={onGenerate}
        />
      ) : quickSubFeature === 'hold_spectrum' ? (
        <HoldSpectrumSection
          spectrumConfig={spectrumConfig}
          audioData={audioData}
          pulseGenerate={pulseGenerate}
          onSpectrumChange={onSpectrumChange}
          onAudioDataChange={onAudioDataChange}
          onAudioPlaybackSync={onSpectrumAudioSync}
          onGenerate={onGenerate}
        />
      ) : quickSubFeature === 'chart_organize' ? (
        <ChartOrganizeSection
          organizeConfig={organizeConfig}
          pulseGenerate={pulseGenerate}
          onOrganizeChange={onOrganizeChange}
          onGenerate={onGenerate}
        />
      ) : quickSubFeature === 'beat_swap' ? (
        <BeatSwapSection
          beatSwapConfig={beatSwapConfig}
          pulseGenerate={pulseGenerate}
          onBeatSwapChange={onBeatSwapChange}
          onGenerate={onGenerate}
        />
      ) : quickSubFeature === 'fake_fix' ? (
        <FakeFixSection
          fakeFixConfig={fakeFixConfig}
          pulseGenerate={pulseGenerate}
          onFakeFixChange={onFakeFixChange}
          onGenerate={onGenerate}
        />
      ) : (
        <>

      {/* Control Mode Selector: Tap vs Hold Tail vs Slide */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">调控模式</span>
          <div className="mini-segment" role="tablist" aria-label="音符位置调控模式">
            <button
              type="button"
              role="tab"
              aria-selected={quickConfig.positionMode === 'tap'}
              className={`mini-seg-btn seg-cyan ${quickConfig.positionMode === 'tap' ? 'active' : ''}`}
              onClick={() => handleSwitchPositionMode('tap')}
            >
              Tap 模式
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={quickConfig.positionMode === 'hold_tail'}
              className={`mini-seg-btn seg-cyan ${quickConfig.positionMode === 'hold_tail' ? 'active' : ''}`}
              onClick={() => handleSwitchPositionMode('hold_tail')}
            >
              Hold 尾判
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSlide}
              className={`mini-seg-btn seg-cyan ${isSlide ? 'active' : ''}`}
              onClick={() => handleSwitchPositionMode('slide')}
            >
              Slide 模式
            </button>
          </div>
        </div>
      </div>

      {/* Essential Chart Parameters: BPM, 分音 (and SPAWN, DESTROY for radial Tap/Hold modes) */}
      <div className="quick-params-grid">
        <div className="field-group">
          <label className="field-label" htmlFor="input-quick-bpm">
            BPM
          </label>
          <NumericInput
            id="input-quick-bpm"
            className="dark-input"
            value={quickConfig.bpm}
            mode="decimal"
            allowNegative={false}
            min={1}
            max={9999}
            fallback={120}
            onCommit={(bpm) => onQuickChange({ bpm })}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="input-quick-div">
            分音
          </label>
          {quickConfig.useSvFunction ? (
            <input
              id="input-quick-div"
              type="text"
              className="dark-input locked-input"
              value={`≤${quickConfig.maxFuncDiv}`}
              disabled
              readOnly
              title="已启用“使用SV函数”，由最高分音自动安排分音"
            />
          ) : (
            <NumericInput
              id="input-quick-div"
              className="dark-input"
              value={quickConfig.div}
              mode="integer"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={64}
              onCommit={(div) => patchQuickWithDivSync({ div })}
            />
          )}
        </div>

        {!isSlide && (
          <>
            <div className="field-group">
              <label className="field-label" htmlFor="input-quick-spawn">
                SPAWN
              </label>
              <NumericInput
                id="input-quick-spawn"
                className="dark-input"
                value={quickConfig.spawnRadius}
                mode="decimal"
                allowNegative
                min={-4.8}
                max={4.8}
                fallback={1.225}
                onCommit={handleCommitSpawn}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="input-quick-destroy">
                DESTROY
              </label>
              <NumericInput
                id="input-quick-destroy"
                className="dark-input"
                value={quickConfig.destroyRadius}
                mode="decimal"
                allowNegative
                min={-4.8}
                max={4.8}
                fallback={4.8}
                onCommit={handleCommitDestroy}
              />
            </div>
          </>
        )}
      </div>

      {/* Duration Parameter (beat fraction like 1:1 / 2:1 or plain seconds) */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-quick-duration">
            持续时间
          </label>
        </div>
        <div className="divisions-row">
          <input
            id="input-quick-duration"
            type="text"
            className={`dark-input ${!durRes.ok ? 'input-error' : ''}`}
            value={quickConfig.durationExpr}
            placeholder="1:1 或 1.5"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onQuickChange({ durationExpr: e.target.value })}
          />
          <div className="preset-group" role="group">
            {DURATION_PRESETS.map((preset) => {
              const label = preset.includes(':') ? preset : `${preset}s`;
              const isAct = quickConfig.durationExpr.trim().replace(/：/g, ':') === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${isAct ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    onQuickChange({ durationExpr: preset });
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        {durRes.ok ? (
          quickConfig.useSvFunction ? (
            <div className={durRes.inexact ? 'quick-duration-warn' : 'quick-duration-ok'}>
              {durRes.inexact && <AlertTriangle size={12} />}
              <span>
                SV 函数拟合 · 目标时长 {durRes.actualBeatLabel}（{durRes.actualDurationSec.toFixed(2)}s · 最高分音 ≤{quickConfig.maxFuncDiv}）
              </span>
            </div>
          ) : durRes.inexact ? (
            <div className="quick-duration-warn" role="status">
              <AlertTriangle size={12} />
              <span>
                实际时长 {durRes.actualBeatLabel}（{durRes.actualDurationSec.toFixed(2)}s · {durRes.svSlotCount} 项 SV），无法整除可能不准确
              </span>
            </div>
          ) : (
            <div className="quick-duration-ok">
              实际时长 {durRes.actualBeatLabel}（{durRes.actualDurationSec.toFixed(2)}s · {durRes.svSlotCount} 项 SV）
            </div>
          )
        ) : (
          <div className="error-hint">{durRes.error}</div>
        )}
      </div>

      {/* Use SV Function Mode (mutually exclusive with fixed 分音) */}
      <div className="field-group">
        <div className="field-label-row">
          <label
            className="preserve-check"
            title="使用尽量少的 MajdataAlpha 原版函数 SV 过渡来近似曲线，启用后左侧分音将自动失效并改为指定最高分音"
          >
            <input
              type="checkbox"
              checked={quickConfig.useSvFunction}
              onChange={(e) => {
                playToggle(e.target.checked);
                patchQuickWithDivSync({ useSvFunction: e.target.checked });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {quickConfig.useSvFunction && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">使用 SV 函数</span>
          </label>
        </div>
        {quickConfig.useSvFunction && (
          <div className="divisions-row">
            <NumericInput
              id="input-quick-maxfuncdiv"
              className="dark-input"
              value={quickConfig.maxFuncDiv}
              mode="integer"
              allowNegative={false}
              min={8}
              max={8192}
              fallback={1024}
              onCommit={(maxFuncDiv) => patchQuickWithDivSync({ maxFuncDiv })}
            />
            <div className="preset-group" role="group" aria-label="最高分音快捷值">
              {MAX_FUNC_DIV_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${quickConfig.maxFuncDiv === preset ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    patchQuickWithDivSync({ maxFuncDiv: preset });
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Slide Mode: Negative-SV 180° ANGLEV Flip Option */}
      {isSlide && (
        <div className="field-group">
          <div className="field-label-row">
            <label
              className="preserve-check"
              title={'解决继承星星轨迹的音符在星星负流速时贴图发生 180° 反转的问题：\n• 正流速（含首个正 SV）自动插入 <ANGLEV*设定角度>\n• 切换至负流速自动插入绝对值最小的 180° 翻转角度\n• 同时支持离散分音与 SV 函数零点精确切分'}
            >
              <input
                type="checkbox"
                checked={quickConfig.flipAnglevOnNegSv}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onQuickChange({ flipAnglevOnNegSv: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {quickConfig.flipAnglevOnNegSv && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">使用在负流速时翻转的ANGLEV指令</span>
            </label>
          </div>
          {quickConfig.flipAnglevOnNegSv && (
            <div className="aq-slide-subchecks">
              <div className="divisions-row">
                <div className="wrap-inline-input">
                  <span className="wrap-affix">正流速角度</span>
                  <NumericInput
                    id="input-quick-anglev"
                    className="dark-input wrap-num-input"
                    value={quickConfig.flipAnglevBaseDeg}
                    mode="decimal"
                    allowNegative
                    min={-360}
                    max={360}
                    fallback={0}
                    onCommit={(flipAnglevBaseDeg) => onQuickChange({ flipAnglevBaseDeg })}
                  />
                  <span className="wrap-affix">°</span>
                </div>
              </div>

              {/* Synchronized effect/note on switching to positive SV */}
              <div className="field-group">
                <div className="field-label-row">
                  <label
                    className="preserve-check"
                    title={'每次切换为正流速（含首个正 SV）时，与 <ANGLEV*...> 在同一槽位同步插入此处填写的指令或音符。\n不允许包含槽位逗号 “,”、分音、BPM 或换行符。'}
                  >
                    <input
                      type="checkbox"
                      checked={quickConfig.flipAnglevPosFxEnabled}
                      onChange={(e) => {
                        const next = e.target.checked;
                        playToggle(next);
                        onQuickChange({
                          flipAnglevPosFxEnabled: next,
                          ...(next && !(quickConfig.flipAnglevPosFxText ?? '').trim()
                            ? { flipAnglevPosFxText: defaultFlipFxPlaceholder }
                            : {}),
                        });
                      }}
                    />
                    <span className="preserve-check-box" aria-hidden="true">
                      {quickConfig.flipAnglevPosFxEnabled && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="preserve-check-label">切换为正流速时同步应用效果</span>
                  </label>
                </div>
                {quickConfig.flipAnglevPosFxEnabled && (
                  <>
                    <div className="aq-source-editor-wrap arg-preop-editor-wrap">
                      <div
                        ref={posFxBackdropRef}
                        className="aq-source-textarea aq-source-backdrop arg-preop-input"
                        aria-hidden="true"
                      >
                        {posFxBackdropNodes}
                      </div>
                      <textarea
                        ref={posFxTaRef}
                        id="input-quick-flip-pos-fx"
                        rows={1}
                        className={`dark-input aq-source-textarea arg-preop-input has-highlight-backdrop ${
                          !posFxValidation.ok ? 'input-error' : ''
                        }`}
                        value={posFxText}
                        placeholder={defaultFlipFxPlaceholder}
                        spellCheck={false}
                        onChange={posFxAssist.handleChange}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                            e.preventDefault();
                            return;
                          }
                          posFxAssist.handleKeyDown(e);
                        }}
                        onFocus={posFxAssist.handleFocus}
                        onBlur={posFxAssist.handleBlur}
                        onClick={(e) => posFxAssist.refreshAssist(e.currentTarget)}
                        onKeyUp={(e) => posFxAssist.refreshAssist(e.currentTarget)}
                        onScroll={() => {
                          syncPosFxScroll();
                          posFxAssist.refreshAssist(posFxTaRef.current);
                        }}
                      />
                    </div>
                    {!posFxValidation.ok && posFxValidation.error ? (
                      <ExpandableDiagPill
                        variant="err"
                        icon={<AlertCircle size={12} />}
                        text={posFxValidation.error}
                      />
                    ) : posFxValidation.warning ? (
                      <ExpandableDiagPill
                        variant="warn"
                        icon={<AlertTriangle size={12} />}
                        text={posFxValidation.warning}
                      />
                    ) : posFxText.trim() ? (
                      <ExpandableDiagPill
                        variant="ok"
                        icon={<CheckCircle2 size={12} />}
                        text="正流速同步效果语法通过"
                      />
                    ) : null}
                  </>
                )}
              </div>

              {/* Synchronized effect/note on switching to negative SV */}
              <div className="field-group">
                <div className="field-label-row">
                  <label
                    className="preserve-check"
                    title={'每次切换为负流速时，与翻转后的 <ANGLEV*...> 在同一槽位同步插入此处填写的指令或音符。\n不允许包含槽位逗号 “,”、分音、BPM 或换行符。'}
                  >
                    <input
                      type="checkbox"
                      checked={quickConfig.flipAnglevNegFxEnabled}
                      onChange={(e) => {
                        const next = e.target.checked;
                        playToggle(next);
                        onQuickChange({
                          flipAnglevNegFxEnabled: next,
                          ...(next && !(quickConfig.flipAnglevNegFxText ?? '').trim()
                            ? { flipAnglevNegFxText: defaultFlipFxPlaceholder }
                            : {}),
                        });
                      }}
                    />
                    <span className="preserve-check-box" aria-hidden="true">
                      {quickConfig.flipAnglevNegFxEnabled && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="preserve-check-label">切换为负流速时同步应用效果</span>
                  </label>
                </div>
                {quickConfig.flipAnglevNegFxEnabled && (
                  <>
                    <div className="aq-source-editor-wrap arg-preop-editor-wrap">
                      <div
                        ref={negFxBackdropRef}
                        className="aq-source-textarea aq-source-backdrop arg-preop-input"
                        aria-hidden="true"
                      >
                        {negFxBackdropNodes}
                      </div>
                      <textarea
                        ref={negFxTaRef}
                        id="input-quick-flip-neg-fx"
                        rows={1}
                        className={`dark-input aq-source-textarea arg-preop-input has-highlight-backdrop ${
                          !negFxValidation.ok ? 'input-error' : ''
                        }`}
                        value={negFxText}
                        placeholder={defaultFlipFxPlaceholder}
                        spellCheck={false}
                        onChange={negFxAssist.handleChange}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                            e.preventDefault();
                            return;
                          }
                          negFxAssist.handleKeyDown(e);
                        }}
                        onFocus={negFxAssist.handleFocus}
                        onBlur={negFxAssist.handleBlur}
                        onClick={(e) => negFxAssist.refreshAssist(e.currentTarget)}
                        onKeyUp={(e) => negFxAssist.refreshAssist(e.currentTarget)}
                        onScroll={() => {
                          syncNegFxScroll();
                          negFxAssist.refreshAssist(negFxTaRef.current);
                        }}
                      />
                    </div>
                    {!negFxValidation.ok && negFxValidation.error ? (
                      <ExpandableDiagPill
                        variant="err"
                        icon={<AlertCircle size={12} />}
                        text={negFxValidation.error}
                      />
                    ) : negFxValidation.warning ? (
                      <ExpandableDiagPill
                        variant="warn"
                        icon={<AlertTriangle size={12} />}
                        text={negFxValidation.warning}
                      />
                    ) : negFxText.trim() ? (
                      <ExpandableDiagPill
                        variant="ok"
                        icon={<CheckCircle2 size={12} />}
                        text="负流速同步效果语法通过"
                      />
                    ) : null}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Note Target Multi-Select (Global mutually exclusive with specific types) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">应用音符类型</span>
        </div>
        <div className="quick-target-grid" role="group" aria-label="应用音符类型">
          <button
            type="button"
            className={`quick-target-btn global-btn ${isGlobalTarget ? 'active' : ''}`}
            aria-pressed={isGlobalTarget}
            onClick={() => handleTargetClick('global')}
          >
            不指定
          </button>
          {QUICK_NOTE_TARGETS.map((tg) => {
            const active = quickConfig.targets.includes(tg.id);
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
        {isSlide && !quickConfig.targets.includes('slide') && (
          <div className="quick-duration-warn" role="alert">
            <AlertTriangle size={12} />
            <span>星星的 SV 必须包含 Slide 类型指定才会生效，当前未选择 Slide</span>
          </div>
        )}
      </div>

      {/* Separated Curve Editing Section (identical curve/formula UX to x variables) */}
      <div className="curve-config-section">
        <div className="field-group">
          <div className="field-label-row">
            <span className="field-label">运动曲线模式</span>
            <div className="mini-segment" role="group">
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  quickConfig.mode === 'curve' ? 'active' : ''
                }`}
                onClick={() => {
                  if (quickConfig.mode !== 'curve') playTap();
                  onQuickChange({ mode: 'curve' });
                }}
              >
                独立曲线
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  quickConfig.mode === 'formula' ? 'active' : ''
                }`}
                onClick={() => {
                  if (quickConfig.mode !== 'formula') playTap();
                  onQuickChange({ mode: 'formula' });
                }}
              >
                函数
              </button>
            </div>
          </div>
        </div>

        {quickConfig.mode === 'curve' ? (
          <>
            <div className="field-group">
              <label className="field-label" htmlFor="select-quick-easing">
                {UI_TEXT.config.easingLabel}
              </label>
              <div className="select-wrap">
                <select
                  id="select-quick-easing"
                  className="dark-select"
                  value={ch.easingId}
                  onChange={(e) => {
                    playTap();
                    onQuickChannelChange({ easingId: e.target.value });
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
                <span className={`pill ${ch.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}>
                  {ch.useBezierEdit
                    ? UI_TEXT.curve.modeBezier
                    : UI_TEXT.curve.modeMath}
                </span>
                <span className="meta-muted" title={easing.cssText ?? easing.subtitle}>
                  {ch.useBezierEdit
                    ? formatPiecewiseBezierCss(ch.bezierAnchors)
                    : easing.cssText ?? UI_TEXT.curve.mathFormulaFallback}
                </span>
              </div>

              {easing.supportsPower && !ch.useBezierEdit && (
                <div className="divisions-row">
                  <NumericInput
                    className="dark-input"
                    value={ch.power}
                    mode="decimal"
                    allowNegative={false}
                    min={0.2}
                    max={20}
                    fallback={2}
                    onCommit={(power) => onQuickChannelChange({ power })}
                  />
                  <div className="preset-group">
                    {POWER_PRESETS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`preset-btn preset-btn-sm ${
                          Math.abs(ch.power - p) < 0.01 ? 'active' : ''
                        }`}
                        onClick={() => {
                          playTap();
                          onQuickChannelChange({ power: p });
                        }}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="three-col">
              <div className="field-group">
                <label className="field-label" htmlFor="input-quick-left">
                  {isSlide ? '起始进度' : '起点位置'}
                </label>
                <NumericInput
                  id="input-quick-left"
                  className="dark-input"
                  value={ch.leftValue}
                  mode="decimal"
                  allowNegative
                  fallback={isSlide ? 0 : quickConfig.spawnRadius}
                  onCommit={(leftValue) => onQuickChannelChange({ leftValue })}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="input-quick-right">
                  {isSlide ? '结束进度' : '终点位置'}
                </label>
                {isSlide ? (
                  <NumericInput
                    id="input-quick-right"
                    className="dark-input"
                    value={ch.rightValue}
                    mode="decimal"
                    allowNegative
                    fallback={1}
                    onCommit={(rightValue) => onQuickChannelChange({ rightValue })}
                  />
                ) : (
                  <input
                    id="input-quick-right"
                    type="text"
                    className="dark-input locked-input"
                    value={String(quickConfig.destroyRadius)}
                    disabled
                    readOnly
                    title="终点位置固定等于 DESTROY，请修改上方 DESTROY"
                  />
                )}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="input-quick-prec">
                  小数位数
                </label>
                <NumericInput
                  id="input-quick-prec"
                  className="dark-input"
                  value={quickConfig.precision}
                  mode="integer"
                  allowNegative={false}
                  min={0}
                  max={6}
                  fallback={3}
                  onCommit={(precision) => onQuickChange({ precision })}
                />
              </div>
            </div>

            <div
              className="toggle-card compact"
              role="switch"
              aria-checked={ch.useBezierEdit}
              tabIndex={0}
              onClick={() => {
                const next = !ch.useBezierEdit;
                playToggle(next);
                onQuickChannelChange({ useBezierEdit: next });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  const next = !ch.useBezierEdit;
                  playToggle(next);
                  onQuickChannelChange({ useBezierEdit: next });
                }
              }}
            >
              <div className={`switch-track ${ch.useBezierEdit ? 'checked' : ''}`}>
                <div className="switch-thumb" />
              </div>
              <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
            </div>
          </>
        ) : (
          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">{isSlide ? '进度函数 p(t)' : '位置函数 r(t)'}</span>
              {!isSlide && (
                <div
                  className="quick-align-toggle"
                  title="开启后自动在公式末尾加上常偏移 C = DESTROY - r(1)，使函数终点严格对齐至 DESTROY"
                >
                  <span className="quick-align-label">终点对齐至DESTROY</span>
                  <label className="mini-switch-btn" aria-label="终点对齐至DESTROY">
                    <input
                      type="checkbox"
                      checked={quickConfig.alignFormulaEndToDestroy}
                      onChange={(e) => {
                        playToggle(e.target.checked);
                        onQuickChange({ alignFormulaEndToDestroy: e.target.checked });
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
              value={quickConfig.formula}
              prefixName={isSlide ? 'p' : 'r'}
              prefixColorClass="var-x"
              availableVars={['t']}
              error={formulaErr}
              suffixGhostText={isSlide ? null : alignOffsetGhost}
              suffixGhostTitle="自动计算的偏移常数，使函数终点对齐至 DESTROY"
              onChange={(formula) => onQuickChange({ formula })}
            />
            <div className="quick-formula-prec-row">
              <label className="field-label" htmlFor="input-quick-prec-f">
                SV 小数位数
              </label>
              <NumericInput
                id="input-quick-prec-f"
                className="dark-input quick-prec-input"
                value={quickConfig.precision}
                mode="integer"
                allowNegative={false}
                min={0}
                max={6}
                fallback={3}
                onCommit={(precision) => onQuickChange({ precision })}
              />
            </div>
          </div>
        )}
      </div>

      {/* Line Wrap */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.wrapLabel}</span>
          <div className="mini-segment" role="group">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                quickConfig.wrapMode === 'items' ? 'active' : ''
              }`}
              onClick={() => {
                if (quickConfig.wrapMode !== 'items') playTap();
                onQuickChange({ wrapMode: 'items' });
              }}
            >
              {UI_TEXT.config.wrapModeItems}
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                quickConfig.wrapMode === 'chars' ? 'active' : ''
              }`}
              onClick={() => {
                if (quickConfig.wrapMode !== 'chars') playTap();
                onQuickChange({ wrapMode: 'chars' });
              }}
            >
              {UI_TEXT.config.wrapModeChars}
            </button>
          </div>
        </div>

        {quickConfig.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={quickConfig.wrapItemsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapItemsPerLine) => onQuickChange({ wrapItemsPerLine })}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapItemsSuffix}</span>
            </div>
            <div className="preset-group" role="group">
              {WRAP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    quickConfig.wrapItemsPerLine === preset ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onQuickChange({
                      wrapItemsPerLine:
                        quickConfig.wrapItemsPerLine === preset ? 0 : preset,
                    });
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
                className="dark-input wrap-num-input wrap-chars-input"
                value={quickConfig.wrapMaxCharsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapMaxCharsPerLine) =>
                  onQuickChange({ wrapMaxCharsPerLine })
                }
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapCharsSuffix}</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={quickConfig.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onQuickChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {quickConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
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
      {posFxAssist.popoverNode}
      {negFxAssist.popoverNode}
        </>
      )}
    </>
  );
};
