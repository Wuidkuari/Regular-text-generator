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
  formatPiecewiseBezierCss,
} from '../easings/easings';
import { loadSavedEditorHeight, saveEditorHeightHabit } from '../utils/storageEngine';
import {
  ARG_NOTE_TARGETS,
  ARG_POST_VAR_ID,
  ARG_PRE_VAR_ID,
  ARG_VAR_ID,
  ArgControlMode,
  ArgConvertConfig,
  ArgCurveTarget,
  ArgNoteTarget,
  ArgPreAdvanceConfig,
  analyzeArgSourceMeta,
  createDefaultArgConvertConfig,
  isZeroDurationExpr,
  validateArgPreOpText,
} from '../core/argConverter';
import {
  AlphaIssue,
  analyzeAlphaOutput,
  tokenizeAlphaChart,
} from '../core/alphaSyntax';
import { chartHasSourceSvTag } from '../core/svSuperposition';
import { CurveChannelConfig } from '../core/generator';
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

interface ArgConfigSectionProps {
  argConfig: ArgConvertConfig;
  argPreEndSv: number;
  argActiveNoteCount: number;
  argPreTargetEndR?: number;
  activeCurveTarget: ArgCurveTarget;
  formulaErrors: Record<string, string>;
  pulseGenerate: boolean;
  onArgChange: (patch: Partial<ArgConvertConfig>) => void;
  onArgChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onArgPreChange: (patch: Partial<ArgPreAdvanceConfig>) => void;
  onArgPreChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onArgPostChannelChange: (patch: Partial<CurveChannelConfig>) => void;
  onActiveCurveTargetChange: (target: ArgCurveTarget) => void;
  onGenerate: () => void;
}

const LEAD_DURATION_PRESETS = ['4:1', '2:1', '1:1', '2:3'];
const PRE_DURATION_PRESETS = ['0', '4:1', '2:1', '1:1'];
const POST_PRE_SV_PRESETS = [0, 0.05, 0.5, 1];
const GROUP_SLOT_PRESETS = [1, 2, 4, 8];
const SAMPLE_DIV_PRESETS = [16, 32, 64, 128];
const MAX_FUNC_DIV_PRESETS = [32, 64, 128, 256];
const WRAP_PRESETS = [2, 4, 8, 16];
const POWER_PRESETS = [1.5, 2, 3, 4, 5];

export const ArgConfigSection: React.FC<ArgConfigSectionProps> = ({
  argConfig,
  argPreEndSv,
  argActiveNoteCount,
  argPreTargetEndR,
  activeCurveTarget,
  formulaErrors,
  pulseGenerate,
  onArgChange,
  onArgChannelChange,
  onArgPreChange,
  onArgPreChannelChange,
  onArgPostChannelChange,
  onActiveCurveTargetChange,
  onGenerate,
}) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const preOpTaRef = useRef<HTMLTextAreaElement>(null);
  const preOpBackdropRef = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState<number>(() => loadSavedEditorHeight('arg', 88));
  const [preEditorOpen, setPreEditorOpen] = useState<boolean>(false);
  const resizeDragRef = useRef<{ startY: number; startH: number; lastH: number } | null>(null);

  const ch = argConfig.channel;
  const easing = EASING_MAP[ch.easingId] ?? EASINGS[0];
  const isPosMode = argConfig.controlMode === 'note_position';
  const useSvFunc = argConfig.svSynthesisMode === 'sv_func';
  const isDirectNativeEasing = !isPosMode && useSvFunc && argConfig.mode === 'curve' && !ch.useBezierEdit;
  const isGlobalTarget = argConfig.targets.length === 0;
  const formulaErr = formulaErrors[ARG_VAR_ID];

  const pre = argConfig.preAdvance;
  const hasPreAdvance = !isZeroDurationExpr(pre.durationExpr);
  const preCh = pre.channel;
  const preEasing = EASING_MAP[preCh.easingId] ?? EASINGS[0];
  const isPrePosMode = pre.controlMode === 'note_position';
  const preUseSvFunc = useSvFunc;
  const isPreDirectNativeEasing =
    !isPrePosMode && preUseSvFunc && pre.mode === 'curve' && !preCh.useBezierEdit;
  const preFormulaErr = formulaErrors[ARG_PRE_VAR_ID];

  const postCh = argConfig.postHitChannel;
  const postEasing = EASING_MAP[postCh.easingId] ?? EASINGS[0];
  const postFormulaErr = formulaErrors[ARG_POST_VAR_ID];

  const preOpRawText =
    argConfig.preOpMode === 'stream_start'
      ? argConfig.preOpStartText
      : argConfig.preOpBeforeText;

  const preOpValidation = useMemo(
    () =>
      argConfig.preOpEnabled
        ? validateArgPreOpText(argConfig.preOpMode, preOpRawText)
        : { ok: true },
    [argConfig.preOpEnabled, argConfig.preOpMode, preOpRawText]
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
      if (argConfig.preOpMode === 'stream_start') {
        onArgChange({ preOpStartText: singleLine });
      } else {
        onArgChange({ preOpBeforeText: singleLine });
      }
    },
    [argConfig.preOpMode, onArgChange]
  );

  const preOpAssist = useAlphaTextareaAssist({
    enabled: argConfig.preOpEnabled,
    value: preOpRawText,
    onChange: handlePreOpTextChange,
  });

  const syncPreOpScroll = useCallback(() => {
    if (!preOpTaRef.current || !preOpBackdropRef.current) return;
    preOpBackdropRef.current.scrollLeft = preOpTaRef.current.scrollLeft;
    preOpBackdropRef.current.scrollTop = preOpTaRef.current.scrollTop;
  }, []);

  const sourceMeta = useMemo(
    () => analyzeArgSourceMeta(argConfig.sourceChart),
    [argConfig.sourceChart]
  );
  const sourceReport = useMemo(
    () => (argConfig.sourceChart.trim() ? analyzeAlphaOutput(argConfig.sourceChart) : null),
    [argConfig.sourceChart]
  );
  const hasSourceSv = useMemo(
    () => chartHasSourceSvTag(argConfig.sourceChart),
    [argConfig.sourceChart]
  );
  const sourceErrors = useMemo(
    () => sourceReport?.issues.filter((i) => i.severity === 'error') ?? [],
    [sourceReport]
  );
  const sourceWarnings = useMemo(
    () => sourceReport?.issues.filter((i) => i.severity === 'warning') ?? [],
    [sourceReport]
  );

  const lineCount = useMemo(() => countTextLines(argConfig.sourceChart), [argConfig.sourceChart]);
  const gutterWidthPx = useMemo(() => computeGutterWidthPx(lineCount), [lineCount]);
  const backdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(argConfig.sourceChart),
    [argConfig.sourceChart]
  );

  const alphaAssist = useAlphaTextareaAssist({
    enabled: true,
    value: argConfig.sourceChart,
    onChange: (sourceChart) => onArgChange({ sourceChart }),
  });

  const syncScroll = useCallback(() => {
    if (!taRef.current || !backdropRef.current) return;
    backdropRef.current.scrollTop = taRef.current.scrollTop;
    backdropRef.current.scrollLeft = taRef.current.scrollLeft;
  }, []);

  useLayoutEffect(() => {
    syncScroll();
  }, [argConfig.sourceChart, editorHeight, gutterWidthPx, syncScroll]);

  const handleJumpToIssue = useCallback(
    (issue: AlphaIssue) => {
      jumpTextareaToIssue(taRef.current, backdropRef.current, argConfig.sourceChart, issue);
    },
    [argConfig.sourceChart]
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
      Math.min(340, Math.round(resizeDragRef.current.startH + (e.clientY - resizeDragRef.current.startY)))
    );
    resizeDragRef.current.lastH = nextH;
    setEditorHeight(nextH);
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (resizeDragRef.current) {
      saveEditorHeightHabit('arg', resizeDragRef.current.lastH);
    }
    resizeDragRef.current = null;
  };

  const effectiveBpm =
    sourceMeta.bpmState.kind === 'single'
      ? Number(sourceMeta.bpmState.display) || Math.max(1, argConfig.fallbackBpm || 185)
      : Math.max(1, argConfig.fallbackBpm || 185);

  const leadDurRes = useMemo(
    () =>
      resolveQuickDuration(
        argConfig.leadDurationExpr,
        effectiveBpm,
        useSvFunc ? argConfig.maxFuncDiv : argConfig.sampleDiv,
        2048
      ),
    [
      argConfig.leadDurationExpr,
      effectiveBpm,
      useSvFunc,
      argConfig.maxFuncDiv,
      argConfig.sampleDiv,
    ]
  );

  const alignOffsetGhost = useMemo(() => {
    if (!isPosMode || argConfig.mode !== 'formula' || !argConfig.alignFormulaEndToDestroy) {
      return null;
    }
    const offset = computeQuickFormulaAlignOffset(
      argConfig.formula,
      argConfig.destroyRadius,
      argConfig.randomSeed
    );
    return formatAlignOffsetGhost(offset);
  }, [
    isPosMode,
    argConfig.mode,
    argConfig.alignFormulaEndToDestroy,
    argConfig.formula,
    argConfig.destroyRadius,
    argConfig.randomSeed,
  ]);

  const preDurRes = useMemo(
    () =>
      resolveQuickDuration(
        pre.durationExpr,
        effectiveBpm,
        useSvFunc ? argConfig.maxFuncDiv : argConfig.sampleDiv,
        2048
      ),
    [pre.durationExpr, effectiveBpm, useSvFunc, argConfig.maxFuncDiv, argConfig.sampleDiv]
  );

  const clampedPreRefNote =
    argActiveNoteCount <= 0
      ? 0
      : Math.max(0, Math.min(argActiveNoteCount, Math.round(pre.refNoteIndex ?? 1)));
  const effectivePreEndR =
    argPreTargetEndR !== undefined && Number.isFinite(argPreTargetEndR)
      ? argPreTargetEndR
      : pre.destroyRadius;

  const preAlignOffsetGhost = useMemo(() => {
    if (!isPrePosMode || pre.mode !== 'formula' || !pre.alignFormulaEndToDestroy) {
      return null;
    }
    const offset = computeQuickFormulaAlignOffset(
      pre.formula,
      effectivePreEndR,
      argConfig.randomSeed
    );
    return formatAlignOffsetGhost(offset);
  }, [
    isPrePosMode,
    pre.mode,
    pre.alignFormulaEndToDestroy,
    pre.formula,
    effectivePreEndR,
    argConfig.randomSeed,
  ]);

  const handleSwitchPreControlMode = (nextMode: ArgControlMode) => {
    if (pre.controlMode === nextMode) return;
    playToggle(nextMode === 'note_position');
    onActiveCurveTargetChange('pre');
    if (nextMode === 'note_position') {
      const patch: Partial<ArgPreAdvanceConfig> = { controlMode: 'note_position' };
      if (pre.formula.trim() === '1' || pre.formula.trim() === 't') {
        patch.formula = `${pre.spawnRadius} + (${pre.destroyRadius} - ${pre.spawnRadius}) * t`;
      }
      onArgPreChange(patch);
      onArgPreChannelChange({
        leftValue: pre.spawnRadius,
        rightValue: pre.destroyRadius,
      });
    } else {
      const patch: Partial<ArgPreAdvanceConfig> = { controlMode: 'sv_direct' };
      if (pre.formula.includes('1.225') || pre.formula.includes('4.8')) {
        patch.formula = '1';
      }
      onArgPreChange(patch);
      onArgPreChannelChange({
        leftValue: 1,
        rightValue: 1,
      });
    }
  };

  const handleCommitPreSpawn = (nextSpawn: number) => {
    const syncLeft = Math.abs(preCh.leftValue - pre.spawnRadius) < 1e-4;
    onArgPreChange({ spawnRadius: nextSpawn });
    if (isPrePosMode && syncLeft) {
      onArgPreChannelChange({ leftValue: nextSpawn });
    }
  };

  const handleCommitPreDestroy = (nextDestroy: number) => {
    onArgPreChange({ destroyRadius: nextDestroy });
    if (isPrePosMode) {
      onArgPreChannelChange({ rightValue: nextDestroy });
    }
  };

  const handleSwitchControlMode = (nextMode: ArgControlMode) => {
    if (argConfig.controlMode === nextMode) return;
    playToggle(nextMode === 'note_position');
    if (nextMode === 'note_position') {
      const patch: Partial<ArgConvertConfig> = { controlMode: 'note_position' };
      if (argConfig.formula.trim() === 't') {
        patch.formula = `${argConfig.spawnRadius} + (${argConfig.destroyRadius} - ${argConfig.spawnRadius}) * t`;
      }
      onArgChange(patch);
      onArgChannelChange({
        leftValue: argConfig.spawnRadius,
        rightValue: argConfig.destroyRadius,
      });
    } else {
      const patch: Partial<ArgConvertConfig> = { controlMode: 'sv_direct' };
      if (argConfig.formula.includes('1.225') || argConfig.formula.includes('4.8')) {
        patch.formula = 't';
      }
      onArgChange(patch);
      onArgChannelChange({
        leftValue: 0,
        rightValue: 1,
      });
    }
  };

  const handleTargetClick = (clicked: 'global' | ArgNoteTarget) => {
    playTap();
    if (clicked === 'global') {
      onArgChange({ targets: [] });
      return;
    }
    const exists = argConfig.targets.includes(clicked);
    const next = exists
      ? argConfig.targets.filter((t) => t !== clicked)
      : [...argConfig.targets, clicked];
    onArgChange({ targets: next });
  };

  const handleCommitSpawn = (nextSpawn: number) => {
    const syncLeft = Math.abs(ch.leftValue - argConfig.spawnRadius) < 1e-4;
    onArgChange({ spawnRadius: nextSpawn });
    if (isPosMode && syncLeft) {
      onArgChannelChange({ leftValue: nextSpawn });
    }
  };

  const handleCommitDestroy = (nextDestroy: number) => {
    onArgChange({ destroyRadius: nextDestroy });
    if (isPosMode) {
      onArgChannelChange({ rightValue: nextDestroy });
    }
  };

  return (
    <>
      {/* Source Simai Chart Segment Editor */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="textarea-arg-source">
            待转换谱面段落
          </label>
        </div>
        <div
          className="aq-source-editor-wrap with-line-numbers"
          style={
            {
              height: `${editorHeight}px`,
              ['--editor-gutter-w' as string]: `${gutterWidthPx}px`,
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
            id="textarea-arg-source"
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={argConfig.sourceChart}
            placeholder={'例如：\n(185){16}1,2,3,1,2,3,1,2,3,1,2,3,'}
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
            title="拖动调整输入框高度"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <line x1="8.5" y1="2.5" x2="2.5" y2="8.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              <line x1="8.5" y1="6" x2="6" y2="8.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </div>
        </div>
        {sourceErrors.length > 0 && (
          <ExpandableDiagPill
            variant="err"
            icon={<AlertCircle size={12} />}
            text={`谱面语法错误：${sourceErrors[0].message}`}
            items={sourceErrors}
            onSelectIssue={handleJumpToIssue}
          />
        )}
        {sourceWarnings.length > 0 && (
          <ExpandableDiagPill
            variant="warn"
            icon={<AlertTriangle size={12} />}
            text={sourceWarnings[0].message}
            items={sourceWarnings}
            onSelectIssue={handleJumpToIssue}
          />
        )}
        {sourceReport && sourceErrors.length === 0 && sourceWarnings.length === 0 && (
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
                  (argConfig.sourceSvCombineMode ?? 'multiply') === 'multiply' ? 'active' : ''
                }`}
                onClick={() => {
                  if ((argConfig.sourceSvCombineMode ?? 'multiply') !== 'multiply') playTap();
                  onArgChange({ sourceSvCombineMode: 'multiply' });
                }}
              >
                乘法
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-pink ${
                  argConfig.sourceSvCombineMode === 'add' ? 'active' : ''
                }`}
                onClick={() => {
                  if (argConfig.sourceSvCombineMode !== 'add') playTap();
                  onArgChange({ sourceSvCombineMode: 'add' });
                }}
              >
                加法
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Parameter Section Header + Reset Settings Button (preserves user's source chart!) */}
      <div className="field-label-row arg-params-header">
        <span className="field-label">变速参数</span>
        <button
          type="button"
          className="ghost-btn compact-btn quick-reset-btn"
          title="仅重置下方变速参数为 Arghena 预设（保留上方谱面段落）"
          onClick={() => {
            playTap();
            const def = createDefaultArgConvertConfig();
            onArgChange({
              ...def,
              sourceChart: argConfig.sourceChart,
            });
          }}
        >
          <RotateCcw size={11} />
          <span>重置参数</span>
        </button>
      </div>

      {/* Auto-extracted BPM & Division */}
      <div className="two-col">
        <div className="field-group">
          <label className="field-label" htmlFor="input-arg-bpm">
            BPM
          </label>
          {sourceMeta.bpmState.kind === 'none' ? (
            <NumericInput
              id="input-arg-bpm"
              className="dark-input"
              value={argConfig.fallbackBpm}
              mode="decimal"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={185}
              onCommit={(fallbackBpm) => onArgChange({ fallbackBpm })}
            />
          ) : (
            <input
              id="input-arg-bpm"
              type="text"
              className="dark-input locked-input"
              value={sourceMeta.bpmState.kind === 'varying' ? '—' : sourceMeta.bpmState.display}
              disabled
              readOnly
              title="已从谱面段落自动提取"
            />
          )}
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="input-arg-div">
            分音
          </label>
          {sourceMeta.divState.kind === 'none' ? (
            <NumericInput
              id="input-arg-div"
              className="dark-input"
              value={argConfig.fallbackDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={16}
              onCommit={(fallbackDiv) => onArgChange({ fallbackDiv })}
            />
          ) : (
            <input
              id="input-arg-div"
              type="text"
              className="dark-input locked-input"
              value={sourceMeta.divState.kind === 'varying' ? '—' : sourceMeta.divState.display}
              disabled
              readOnly
              title="已从谱面段落自动提取"
            />
          )}
        </div>
      </div>

      {/* Pre-Advance Pre-Op ("预行进前操作") */}
      <div className="field-group">
        <div className="field-label-row">
          <label
            className="preserve-check"
            title="开启后在每条拆分出的音符流（非主音符流）进入预行进之前插入效果指令或前置谱面段落"
          >
            <input
              type="checkbox"
              checked={argConfig.preOpEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onArgChange({ preOpEnabled: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {argConfig.preOpEnabled && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">预行进前操作</span>
          </label>

          {argConfig.preOpEnabled && (
            <div className="mini-segment" role="tablist" aria-label="预行进前操作位置">
              <button
                type="button"
                role="tab"
                aria-selected={argConfig.preOpMode === 'stream_start'}
                className={`mini-seg-btn seg-cyan ${
                  argConfig.preOpMode === 'stream_start' ? 'active' : ''
                }`}
                title="在每条非主音符流的 @{分音} 之后追加效果指令（不允许包含槽位或音符）"
                onClick={() => {
                  if (argConfig.preOpMode !== 'stream_start') {
                    playTap();
                    onArgChange({ preOpMode: 'stream_start' });
                  }
                }}
              >
                音符流开头
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={argConfig.preOpMode === 'before_stream'}
                className={`mini-seg-btn seg-cyan ${
                  argConfig.preOpMode === 'before_stream' ? 'active' : ''
                }`}
                title="在每条非主音符流的 @ 之后直接前置一段不带换行的谱面段落"
                onClick={() => {
                  if (argConfig.preOpMode !== 'before_stream') {
                    playTap();
                    onArgChange({ preOpMode: 'before_stream' });
                  }
                }}
              >
                音符流之前
              </button>
            </div>
          )}
        </div>

        {argConfig.preOpEnabled && (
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
                id="input-arg-preop"
                rows={1}
                className={`dark-input aq-source-textarea arg-preop-input has-highlight-backdrop ${
                  !preOpValidation.ok ? 'input-error' : ''
                }`}
                value={preOpRawText}
                placeholder={
                  argConfig.preOpMode === 'stream_start'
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
                  argConfig.preOpMode === 'stream_start'
                    ? '音符流开头效果指令通过'
                    : '音符流前置段落语法通过'
                }
              />
            ) : null}
          </>
        )}
      </div>

      {/* Group Slot Count (moved up below pre-op, matching Spacing SV layout) */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-arg-group">
            分组槽位数
          </label>
          <span className="meta-muted">空槽计入分组，全空组自动忽略</span>
        </div>
        <div className="divisions-row">
          <NumericInput
            id="input-arg-group"
            className="dark-input"
            value={argConfig.groupSlotCount}
            mode="integer"
            allowNegative={false}
            min={1}
            max={256}
            fallback={1}
            onCommit={(groupSlotCount) => onArgChange({ groupSlotCount })}
          />
          <div className="preset-group" role="group">
            {GROUP_SLOT_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                className={`preset-btn preset-btn-sm ${argConfig.groupSlotCount === n ? 'active' : ''}`}
                onClick={() => {
                  playTap();
                  onArgChange({ groupSlotCount: n });
                }}
              >
                {n}槽
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Target Note Type Filter (moved up below group slots) */}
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
            const active = argConfig.targets.includes(tg.id);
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

      {/* Unified SV Output Mode shared by Pre-Advance, Main Arg, and Post-Hit SV */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">SV 输出方式</span>
          <div className="mini-segment" role="group" aria-label="SV 输出方式">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${useSvFunc ? 'active' : ''}`}
              onClick={() => {
                if (!useSvFunc) playTap();
                onArgChange({ svSynthesisMode: 'sv_func' });
              }}
            >
              SV 函数
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${!useSvFunc ? 'active' : ''}`}
              onClick={() => {
                if (useSvFunc) playTap();
                onArgChange({ svSynthesisMode: 'sampled' });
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
            <label className="field-label" htmlFor="input-arg-maxfuncdiv">
              拟合最高分音
            </label>
          </div>
          <div className="divisions-row">
            <NumericInput
              id="input-arg-maxfuncdiv"
              className="dark-input"
              value={argConfig.maxFuncDiv}
              mode="integer"
              allowNegative={false}
              min={4}
              max={4096}
              fallback={64}
              onCommit={(maxFuncDiv) => onArgChange({ maxFuncDiv })}
            />
            <div className="preset-group" role="group">
              {MAX_FUNC_DIV_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`preset-btn preset-btn-sm ${argConfig.maxFuncDiv === d ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    onArgChange({ maxFuncDiv: d });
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
            <label className="field-label" htmlFor="input-arg-samplediv">
              采样分音
            </label>
          </div>
          <div className="divisions-row">
            <NumericInput
              id="input-arg-samplediv"
              className="dark-input"
              value={argConfig.sampleDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={4096}
              fallback={64}
              onCommit={(sampleDiv) => onArgChange({ sampleDiv })}
            />
            <div className="preset-group" role="group">
              {SAMPLE_DIV_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`preset-btn preset-btn-sm ${argConfig.sampleDiv === d ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    onArgChange({ sampleDiv: d });
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pre-Advance ("预行进") Duration — 0 means pure independent staggered approach */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-arg-pre-dur">
            预行进时长
          </label>
          <span className="meta-muted">填 0 即为各组独立推进</span>
        </div>
        <div className="divisions-row">
          <input
            id="input-arg-pre-dur"
            type="text"
            className={`dark-input ${hasPreAdvance && !preDurRes.ok ? 'input-error' : ''}`}
            value={pre.durationExpr}
            placeholder="0、4:1、2:1 或秒数"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              const nextVal = e.target.value;
              if (isZeroDurationExpr(nextVal) && activeCurveTarget === 'pre') {
                onActiveCurveTargetChange('main');
              }
              onArgPreChange({ durationExpr: nextVal });
            }}
          />
          <div className="preset-group" role="group">
            {PRE_DURATION_PRESETS.map((preset) => {
              const isAct =
                preset === '0'
                  ? !hasPreAdvance
                  : pre.durationExpr.trim().replace(/：/g, ':') === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${isAct ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    if (preset === '0' && activeCurveTarget === 'pre') {
                      onActiveCurveTargetChange('main');
                    }
                    onArgPreChange({ durationExpr: preset });
                  }}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>
        {!hasPreAdvance ? (
          <div className="quick-duration-ok">
            <span>预行进时长为 0 · 各组音符直接进入各自变速段（独立推进）</span>
          </div>
        ) : preDurRes.ok ? (
          <div
            className={
              !isPreDirectNativeEasing && preDurRes.inexact
                ? 'quick-duration-warn'
                : 'quick-duration-ok'
            }
          >
            {!isPreDirectNativeEasing && preDurRes.inexact && <AlertTriangle size={12} />}
            <span>
              {isPreDirectNativeEasing
                ? `预行进 ${pre.durationExpr.trim().replace(/：/g, ':')}（约 ${preDurRes.targetDurationSec.toFixed(2)}s · 结束 SV=${Number(argPreEndSv.toFixed(argConfig.precision))}）`
                : preUseSvFunc
                ? `预行进拟合 ${preDurRes.actualBeatLabel}（${preDurRes.actualDurationSec.toFixed(2)}s · 结束 SV=${Number(argPreEndSv.toFixed(argConfig.precision))}）`
                : `预行进采样 ${preDurRes.actualBeatLabel}（${preDurRes.actualDurationSec.toFixed(2)}s · ${preDurRes.svSlotCount} 槽）`}
            </span>
          </div>
        ) : (
          <div className="error-hint">{preDurRes.error}</div>
        )}
      </div>

      {hasPreAdvance && (
        <>
          {/* Collapsible Independent Pre-Advance SV Curve Editor */}
          <div
            className={`aq-more-settings ${
              activeCurveTarget === 'pre' ? 'arg-curve-active' : ''
            }`}
          >
            <button
              type="button"
              className={`aq-more-toggle ${preEditorOpen ? 'open' : ''}`}
              aria-expanded={preEditorOpen}
              onClick={() => {
                const next = !preEditorOpen;
                playTap();
                setPreEditorOpen(next);
                onActiveCurveTargetChange(next ? 'pre' : 'main');
              }}
            >
              <span>
                编辑预行进SV曲线
                {activeCurveTarget === 'pre' ? '（当前预览）' : ''}
              </span>
              <ChevronDown
                size={13}
                className={`aq-more-chevron ${preEditorOpen ? 'open' : ''}`}
              />
            </button>

            {preEditorOpen && (
              <div
                className="aq-more-body"
                onMouseDown={() => {
                  if (activeCurveTarget !== 'pre') onActiveCurveTargetChange('pre');
                }}
              >
                <div className="field-group">
                  <div className="field-label-row">
                    <span className="field-label">预行进调控方式</span>
                    <div className="mini-segment" role="tablist" aria-label="预行进调控方式">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={!isPrePosMode}
                        className={`mini-seg-btn seg-cyan ${!isPrePosMode ? 'active' : ''}`}
                        onClick={() => handleSwitchPreControlMode('sv_direct')}
                      >
                        直接调控 SV
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isPrePosMode}
                        className={`mini-seg-btn seg-cyan ${isPrePosMode ? 'active' : ''}`}
                        title="假设在预行进段结束时刻存在参考音符，按该参考音符轨迹反推预行进 SV"
                        onClick={() => handleSwitchPreControlMode('note_position')}
                      >
                        音符位置调控
                      </button>
                    </div>
                  </div>
                </div>

                <div className="field-group">
                  <div className="field-label-row">
                    <span className="field-label">
                      {isPrePosMode ? '预行进运动曲线模式' : '预行进 SV 曲线模式'}
                    </span>
                    <div className="mini-segment" role="group">
                      <button
                        type="button"
                        className={`mini-seg-btn seg-cyan ${pre.mode === 'curve' ? 'active' : ''}`}
                        onClick={() => {
                          if (pre.mode !== 'curve') playTap();
                          onActiveCurveTargetChange('pre');
                          onArgPreChange({ mode: 'curve' });
                        }}
                      >
                        独立曲线
                      </button>
                      <button
                        type="button"
                        className={`mini-seg-btn seg-cyan ${pre.mode === 'formula' ? 'active' : ''}`}
                        onClick={() => {
                          if (pre.mode !== 'formula') playTap();
                          onActiveCurveTargetChange('pre');
                          onArgPreChange({ mode: 'formula' });
                        }}
                      >
                        函数
                      </button>
                    </div>
                  </div>
                </div>

                {isPrePosMode && (
                  <>
                    <div className="field-group">
                      <div className="field-label-row">
                        <label className="field-label" htmlFor="input-arg-pre-refnote">
                          参照音符
                        </label>
                        <span className="meta-muted">
                          {argActiveNoteCount > 0
                            ? `0=预行进末 · 1~${argActiveNoteCount}`
                            : '0=预行进末（当前无音符）'}
                        </span>
                      </div>
                      <div
                        className="wrap-row"
                        title="选择预行进位置调控所参照的音符：0 表示以预行进段结束时刻的虚拟音符为参照；1~N 表示以第 N 个参与变速的真实音符为参照"
                      >
                        <div className="wrap-inline-input">
                          <span className="wrap-affix">第</span>
                          <NumericInput
                            id="input-arg-pre-refnote"
                            className="dark-input wrap-num-input"
                            value={clampedPreRefNote}
                            mode="integer"
                            allowNegative={false}
                            min={0}
                            max={Math.max(0, argActiveNoteCount)}
                            fallback={argActiveNoteCount > 0 ? 1 : 0}
                            onCommit={(refNoteIndex) => {
                              onActiveCurveTargetChange('pre');
                              onArgPreChange({ refNoteIndex });
                            }}
                          />
                          <span className="wrap-affix">
                            {clampedPreRefNote === 0 ? '个（预行进末虚拟音符）' : '个音符'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="two-col">
                      <div className="field-group">
                        <label className="field-label" htmlFor="input-arg-pre-spawn">
                          SPAWN
                        </label>
                        <NumericInput
                          id="input-arg-pre-spawn"
                          className="dark-input"
                          value={pre.spawnRadius}
                          mode="decimal"
                          allowNegative
                          min={-4.8}
                          max={4.8}
                          fallback={1.225}
                          onCommit={handleCommitPreSpawn}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="input-arg-pre-destroy">
                          DESTROY
                        </label>
                        <NumericInput
                          id="input-arg-pre-destroy"
                          className="dark-input"
                          value={pre.destroyRadius}
                          mode="decimal"
                          allowNegative
                          min={-4.8}
                          max={4.8}
                          fallback={4.8}
                          onCommit={handleCommitPreDestroy}
                        />
                      </div>
                    </div>
                  </>
                )}

                {pre.mode === 'curve' ? (
                  <>
                    <div className="field-group">
                      <label className="field-label" htmlFor="select-arg-pre-easing">
                        {UI_TEXT.config.easingLabel}
                      </label>
                      <div className="select-wrap">
                        <select
                          id="select-arg-pre-easing"
                          className="dark-select"
                          value={preCh.easingId}
                          onChange={(e) => {
                            playTap();
                            onActiveCurveTargetChange('pre');
                            onArgPreChannelChange({ easingId: e.target.value });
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
                        <span className={`pill ${preCh.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}>
                          {preCh.useBezierEdit ? UI_TEXT.curve.modeBezier : UI_TEXT.curve.modeMath}
                        </span>
                        <span className="meta-muted" title={preEasing.cssText ?? preEasing.subtitle}>
                          {preCh.useBezierEdit
                            ? formatPiecewiseBezierCss(preCh.bezierAnchors)
                            : preEasing.cssText ?? UI_TEXT.curve.mathFormulaFallback}
                        </span>
                      </div>
                      {preEasing.supportsPower && !preCh.useBezierEdit && (
                        <div className="divisions-row">
                          <NumericInput
                            className="dark-input"
                            value={preCh.power}
                            mode="decimal"
                            allowNegative={false}
                            min={0.2}
                            max={20}
                            fallback={2}
                            onCommit={(power) => onArgPreChannelChange({ power })}
                          />
                          <div className="preset-group">
                            {POWER_PRESETS.map((p) => (
                              <button
                                key={p}
                                type="button"
                                className={`preset-btn preset-btn-sm ${
                                  Math.abs(preCh.power - p) < 0.01 ? 'active' : ''
                                }`}
                                onClick={() => {
                                  playTap();
                                  onArgPreChannelChange({ power: p });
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
                        <label className="field-label" htmlFor="input-arg-pre-left">
                          {isPrePosMode ? '起点位置' : '起始 SV'}
                        </label>
                        <NumericInput
                          id="input-arg-pre-left"
                          className="dark-input"
                          value={preCh.leftValue}
                          mode="decimal"
                          allowNegative
                          fallback={isPrePosMode ? pre.spawnRadius : 1}
                          onCommit={(leftValue) => onArgPreChannelChange({ leftValue })}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="input-arg-pre-right">
                          {isPrePosMode ? '终点位置' : '结束 SV'}
                        </label>
                        {isPrePosMode ? (
                          <input
                            id="input-arg-pre-right"
                            type="text"
                            className="dark-input locked-input"
                            value={String(Number(effectivePreEndR.toFixed(3)))}
                            disabled
                            readOnly
                            title={
                              clampedPreRefNote === 0
                                ? '参照预行进段结束虚拟音符：终点位置固定等于 DESTROY'
                                : `参照第 ${clampedPreRefNote} 个真实音符：终点位置由后续等待段与变速段反推锁定，保证最终精准落于 DESTROY`
                            }
                          />
                        ) : (
                          <NumericInput
                            id="input-arg-pre-right"
                            className="dark-input"
                            value={preCh.rightValue}
                            mode="decimal"
                            allowNegative
                            fallback={1}
                            onCommit={(rightValue) => onArgPreChannelChange({ rightValue })}
                          />
                        )}
                      </div>
                    </div>

                    <div
                      className="toggle-card compact"
                      role="switch"
                      aria-checked={preCh.useBezierEdit}
                      tabIndex={0}
                      onClick={() => {
                        const next = !preCh.useBezierEdit;
                        playToggle(next);
                        onActiveCurveTargetChange('pre');
                        onArgPreChannelChange({ useBezierEdit: next });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          const next = !preCh.useBezierEdit;
                          playToggle(next);
                          onActiveCurveTargetChange('pre');
                          onArgPreChannelChange({ useBezierEdit: next });
                        }
                      }}
                    >
                      <div className={`switch-track ${preCh.useBezierEdit ? 'checked' : ''}`}>
                        <div className="switch-thumb" />
                      </div>
                      <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
                    </div>
                  </>
                ) : (
                  <div className="field-group">
                    <div className="field-label-row">
                      <span className="field-label">
                        {isPrePosMode ? '预行进位置函数 r(t)' : '预行进 SV 函数 sv(t)'}
                      </span>
                      {isPrePosMode && (
                        <div
                          className="quick-align-toggle"
                          title={
                            clampedPreRefNote === 0
                              ? '开启后自动在公式末尾加上常偏移 C = DESTROY - r(1)，使函数终点严格对齐至 DESTROY'
                              : `开启后自动在公式末尾加上常偏移 C，使函数终点严格对齐至第 ${clampedPreRefNote} 个音符进入后续变速前的起始位置 (${Number(effectivePreEndR.toFixed(3))})`
                          }
                        >
                          <span className="quick-align-label">
                            {clampedPreRefNote === 0 ? '终点对齐至DESTROY' : '终点对齐至衔接位置'}
                          </span>
                          <label className="mini-switch-btn" aria-label="终点对齐至DESTROY">
                            <input
                              type="checkbox"
                              checked={pre.alignFormulaEndToDestroy}
                              onChange={(e) => {
                                playToggle(e.target.checked);
                                onArgPreChange({ alignFormulaEndToDestroy: e.target.checked });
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
                      value={pre.formula}
                      prefixName={isPrePosMode ? 'r' : 'sv'}
                      prefixColorClass="var-x"
                      availableVars={['t']}
                      error={preFormulaErr}
                      suffixGhostText={isPrePosMode ? preAlignOffsetGhost : null}
                      suffixGhostTitle="自动计算的偏移常数，使函数终点对齐至 DESTROY"
                      onChange={(formula) => {
                        onActiveCurveTargetChange('pre');
                        onArgPreChange({ formula });
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Post-Pre Constant SV ("预行进结束后应用SV") */}
          <div className="field-group">
            <div className="field-label-row">
              <label className="field-label" htmlFor="input-arg-post-pre-sv">
                预行进结束后应用SV
              </label>
            </div>
            <div className="divisions-row">
              {argConfig.syncPostPreSvWithPreEnd ? (
                <input
                  id="input-arg-post-pre-sv"
                  type="text"
                  className="dark-input locked-input"
                  value={String(Number(argPreEndSv.toFixed(argConfig.precision)))}
                  disabled
                  readOnly
                  title="当前与预行进 SV 调控的结束值实时保持一致，取消勾选下方选项后可手动编辑"
                />
              ) : (
                <NumericInput
                  id="input-arg-post-pre-sv"
                  className="dark-input"
                  value={argConfig.postPreSvValue}
                  mode="decimal"
                  allowNegative
                  fallback={1}
                  onCommit={(postPreSvValue) => onArgChange({ postPreSvValue })}
                />
              )}
              {!argConfig.syncPostPreSvWithPreEnd && (
                <div className="preset-group" role="group">
                  {POST_PRE_SV_PRESETS.map((sv) => (
                    <button
                      key={sv}
                      type="button"
                      className={`preset-btn preset-btn-sm ${
                        Math.abs(argConfig.postPreSvValue - sv) < 1e-4 ? 'active' : ''
                      }`}
                      onClick={() => {
                        playTap();
                        onArgChange({ postPreSvValue: sv });
                      }}
                    >
                      {sv}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <label
              className="preserve-check"
              style={{ marginTop: 6 }}
              title="勾选后实时取预行进 SV 曲线的结束值，取消勾选后可自定义预行进结束至各自变速段之间的统一等待 SV"
            >
              <input
                type="checkbox"
                checked={argConfig.syncPostPreSvWithPreEnd}
                onChange={(e) => {
                  const next = e.target.checked;
                  playToggle(next);
                  onArgChange({
                    syncPostPreSvWithPreEnd: next,
                    postPreSvValue: next ? argPreEndSv : argPreEndSv,
                  });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {argConfig.syncPostPreSvWithPreEnd && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">与预行进SV调控的结束值一致</span>
            </label>
          </div>
        </>
      )}

      {/* Main Arg Duration & Group Slot Count */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-arg-lead">
            变速时长
          </label>
        </div>
        <div className="divisions-row">
          <input
            id="input-arg-lead"
            type="text"
            className={`dark-input ${!leadDurRes.ok ? 'input-error' : ''}`}
            value={argConfig.leadDurationExpr}
            placeholder="1:1、2:3 或秒数"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onArgChange({ leadDurationExpr: e.target.value })}
          />
          <div className="preset-group" role="group">
            {LEAD_DURATION_PRESETS.map((preset) => {
              const isAct = argConfig.leadDurationExpr.trim().replace(/：/g, ':') === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${isAct ? 'active' : ''}`}
                  onClick={() => {
                    playTap();
                    onArgChange({ leadDurationExpr: preset });
                  }}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>
        {leadDurRes.ok ? (
          <div className={!isDirectNativeEasing && leadDurRes.inexact ? 'quick-duration-warn' : 'quick-duration-ok'}>
            {!isDirectNativeEasing && leadDurRes.inexact && <AlertTriangle size={12} />}
            <span>
              {isDirectNativeEasing
                ? `原生 SV 函数直出 · 时长 ${argConfig.leadDurationExpr.trim().replace(/：/g, ':')}（约 ${leadDurRes.targetDurationSec.toFixed(2)}s）`
                : useSvFunc
                ? `SV 函数拟合 · 时长 ${leadDurRes.actualBeatLabel}（${leadDurRes.actualDurationSec.toFixed(2)}s · 最高分音 ≤{${argConfig.maxFuncDiv}}）`
                : `离散采样 · 时长 ${leadDurRes.actualBeatLabel}（${leadDurRes.actualDurationSec.toFixed(2)}s · ${leadDurRes.svSlotCount} 槽）`}
            </span>
          </div>
        ) : (
          <div className="error-hint">{leadDurRes.error}</div>
        )}
      </div>

      {/* Main Arg SV Curve Panel (output mode is now unified at top) */}
      <div
        className={`curve-config-section ${
          activeCurveTarget === 'main' ? 'arg-curve-active' : ''
        }`}
        onMouseDown={() => {
          if (activeCurveTarget !== 'main') onActiveCurveTargetChange('main');
        }}
      >
        <div className="field-group">
          <div className="field-label-row">
            <span className="field-label">调控方式</span>
            <div className="mini-segment" role="tablist" aria-label="arg 变速调控方式">
              <button
                type="button"
                role="tab"
                aria-selected={!isPosMode}
                className={`mini-seg-btn seg-cyan ${!isPosMode ? 'active' : ''}`}
                onClick={() => handleSwitchControlMode('sv_direct')}
              >
                直接调控 SV
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isPosMode}
                className={`mini-seg-btn seg-cyan ${isPosMode ? 'active' : ''}`}
                onClick={() => handleSwitchControlMode('note_position')}
              >
                音符位置调控
              </button>
            </div>
          </div>
        </div>

        {/* Curve vs Formula Switch */}
        <div className="field-group">
          <div className="field-label-row">
            <span className="field-label">{isPosMode ? '运动曲线模式' : 'SV 曲线模式'}</span>
            <div className="mini-segment" role="group">
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${argConfig.mode === 'curve' ? 'active' : ''}`}
                onClick={() => {
                  if (argConfig.mode !== 'curve') playTap();
                  onArgChange({ mode: 'curve' });
                }}
              >
                独立曲线
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${argConfig.mode === 'formula' ? 'active' : ''}`}
                onClick={() => {
                  if (argConfig.mode !== 'formula') playTap();
                  onArgChange({ mode: 'formula' });
                }}
              >
                函数
              </button>
            </div>
          </div>
        </div>

        {/* SPAWN & DESTROY when in note_position mode */}
        {isPosMode && (
          <div className="two-col">
            <div className="field-group">
              <label className="field-label" htmlFor="input-arg-spawn">
                SPAWN
              </label>
              <NumericInput
                id="input-arg-spawn"
                className="dark-input"
                value={argConfig.spawnRadius}
                mode="decimal"
                allowNegative
                min={-4.8}
                max={4.8}
                fallback={1.225}
                onCommit={handleCommitSpawn}
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="input-arg-destroy">
                DESTROY
              </label>
              <NumericInput
                id="input-arg-destroy"
                className="dark-input"
                value={argConfig.destroyRadius}
                mode="decimal"
                allowNegative
                min={-4.8}
                max={4.8}
                fallback={4.8}
                onCommit={handleCommitDestroy}
              />
            </div>
          </div>
        )}

        {argConfig.mode === 'curve' ? (
          <>
            <div className="field-group">
              <label className="field-label" htmlFor="select-arg-easing">
                {UI_TEXT.config.easingLabel}
              </label>
              <div className="select-wrap">
                <select
                  id="select-arg-easing"
                  className="dark-select"
                  value={ch.easingId}
                  onChange={(e) => {
                    playTap();
                    onArgChannelChange({ easingId: e.target.value });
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
                  {ch.useBezierEdit ? UI_TEXT.curve.modeBezier : UI_TEXT.curve.modeMath}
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
                    onCommit={(power) => onArgChannelChange({ power })}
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
                          onArgChannelChange({ power: p });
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
                <label className="field-label" htmlFor="input-arg-left">
                  {isPosMode ? '起点位置' : '起始 SV'}
                </label>
                <NumericInput
                  id="input-arg-left"
                  className="dark-input"
                  value={ch.leftValue}
                  mode="decimal"
                  allowNegative
                  fallback={isPosMode ? argConfig.spawnRadius : 0}
                  onCommit={(leftValue) => onArgChannelChange({ leftValue })}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="input-arg-right">
                  {isPosMode ? '终点位置' : '结束 SV'}
                </label>
                {isPosMode ? (
                  <input
                    id="input-arg-right"
                    type="text"
                    className="dark-input locked-input"
                    value={String(argConfig.destroyRadius)}
                    disabled
                    readOnly
                    title="终点位置固定等于 DESTROY，请修改上方 DESTROY"
                  />
                ) : (
                  <NumericInput
                    id="input-arg-right"
                    className="dark-input"
                    value={ch.rightValue}
                    mode="decimal"
                    allowNegative
                    fallback={1}
                    onCommit={(rightValue) => onArgChannelChange({ rightValue })}
                  />
                )}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="input-arg-prec">
                  小数位数
                </label>
                <NumericInput
                  id="input-arg-prec"
                  className="dark-input"
                  value={argConfig.precision}
                  mode="integer"
                  allowNegative={false}
                  min={0}
                  max={6}
                  fallback={3}
                  onCommit={(precision) => onArgChange({ precision })}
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
                onArgChannelChange({ useBezierEdit: next });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  const next = !ch.useBezierEdit;
                  playToggle(next);
                  onArgChannelChange({ useBezierEdit: next });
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
              <span className="field-label">{isPosMode ? '位置函数 r(t)' : 'SV 函数 sv(t)'}</span>
              {isPosMode && (
                <div
                  className="quick-align-toggle"
                  title="开启后自动在公式末尾加上常偏移 C = DESTROY - r(1)，使函数终点严格对齐至 DESTROY"
                >
                  <span className="quick-align-label">终点对齐至DESTROY</span>
                  <label className="mini-switch-btn" aria-label="终点对齐至DESTROY">
                    <input
                      type="checkbox"
                      checked={argConfig.alignFormulaEndToDestroy}
                      onChange={(e) => {
                        playToggle(e.target.checked);
                        onArgChange({ alignFormulaEndToDestroy: e.target.checked });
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
              value={argConfig.formula}
              prefixName={isPosMode ? 'r' : 'sv'}
              prefixColorClass="var-x"
              availableVars={['t']}
              error={formulaErr}
              suffixGhostText={isPosMode ? alignOffsetGhost : null}
              suffixGhostTitle="自动计算的偏移常数，使函数终点对齐至 DESTROY"
              onChange={(formula) => onArgChange({ formula })}
            />
            <div className="quick-formula-prec-row">
              <label className="field-label" htmlFor="input-arg-prec-f">
                SV 小数位数
              </label>
              <NumericInput
                id="input-arg-prec-f"
                className="dark-input quick-prec-input"
                value={argConfig.precision}
                mode="integer"
                allowNegative={false}
                min={0}
                max={6}
                fallback={3}
                onCommit={(precision) => onArgChange({ precision })}
              />
            </div>
          </div>
        )}
      </div>

      {/* Optional Post-Hit SV ("击打后 SV", direct SV curve/formula only) */}
      <div className="field-group">
        <label
          className="preserve-check"
          title={'在每条音符流中，从该组首个槽位（即使首槽为空）被击打的时刻起，至该组最后一个音符持续时间结束之间应用额外的 SV 曲线（仅支持直接调控 SV）'}
        >
          <input
            type="checkbox"
            checked={argConfig.postHitEnabled}
            onChange={(e) => {
              const next = e.target.checked;
              playToggle(next);
              if (!next && activeCurveTarget === 'post') {
                onActiveCurveTargetChange('main');
              } else if (next) {
                onActiveCurveTargetChange('post');
              }
              onArgChange({ postHitEnabled: next });
            }}
          />
          <span className="preserve-check-box" aria-hidden="true">
            {argConfig.postHitEnabled && <Check size={11} strokeWidth={3} />}
          </span>
          <span className="preserve-check-label">启用击打后 SV</span>
        </label>
      </div>

      {argConfig.postHitEnabled && (
        <div
          className={`curve-config-section ${
            activeCurveTarget === 'post' ? 'arg-curve-active' : ''
          }`}
          onMouseDown={() => {
            if (activeCurveTarget !== 'post') onActiveCurveTargetChange('post');
          }}
        >
          <div className="field-group">
            <div className="field-label-row">
              <span className="field-label">
                <span>击打后 SV 曲线</span>
                {activeCurveTarget === 'post' && (
                  <span className="pill pill-cyan">当前预览</span>
                )}
              </span>
              <div className="mini-segment" role="group" aria-label="击打后 SV 曲线模式">
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    argConfig.postHitMode === 'curve' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (argConfig.postHitMode !== 'curve') playTap();
                    onActiveCurveTargetChange('post');
                    onArgChange({ postHitMode: 'curve' });
                  }}
                >
                  独立曲线
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    argConfig.postHitMode === 'formula' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (argConfig.postHitMode !== 'formula') playTap();
                    onActiveCurveTargetChange('post');
                    onArgChange({ postHitMode: 'formula' });
                  }}
                >
                  函数
                </button>
              </div>
            </div>
          </div>

          {argConfig.postHitMode === 'curve' ? (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="select-arg-post-easing">
                  {UI_TEXT.config.easingLabel}
                </label>
                <div className="select-wrap">
                  <select
                    id="select-arg-post-easing"
                    className="dark-select"
                    value={postCh.easingId}
                    onChange={(e) => {
                      playTap();
                      onActiveCurveTargetChange('post');
                      onArgPostChannelChange({ easingId: e.target.value });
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
                  <span className={`pill ${postCh.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}>
                    {postCh.useBezierEdit ? UI_TEXT.curve.modeBezier : UI_TEXT.curve.modeMath}
                  </span>
                  <span className="meta-muted" title={postEasing.cssText ?? postEasing.subtitle}>
                    {postCh.useBezierEdit
                      ? formatPiecewiseBezierCss(postCh.bezierAnchors)
                      : postEasing.cssText ?? UI_TEXT.curve.mathFormulaFallback}
                  </span>
                </div>
                {postEasing.supportsPower && !postCh.useBezierEdit && (
                  <div className="divisions-row">
                    <NumericInput
                      className="dark-input"
                      value={postCh.power}
                      mode="decimal"
                      allowNegative={false}
                      min={0.2}
                      max={20}
                      fallback={2}
                      onCommit={(power) => onArgPostChannelChange({ power })}
                    />
                    <div className="preset-group">
                      {POWER_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`preset-btn preset-btn-sm ${
                            Math.abs(postCh.power - p) < 0.01 ? 'active' : ''
                          }`}
                          onClick={() => {
                            playTap();
                            onArgPostChannelChange({ power: p });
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
                  <label className="field-label" htmlFor="input-arg-post-left">
                    起始 SV
                  </label>
                  <NumericInput
                    id="input-arg-post-left"
                    className="dark-input"
                    value={postCh.leftValue}
                    mode="decimal"
                    allowNegative
                    fallback={1}
                    onCommit={(leftValue) => onArgPostChannelChange({ leftValue })}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="input-arg-post-right">
                    结束 SV
                  </label>
                  <NumericInput
                    id="input-arg-post-right"
                    className="dark-input"
                    value={postCh.rightValue}
                    mode="decimal"
                    allowNegative
                    fallback={1}
                    onCommit={(rightValue) => onArgPostChannelChange({ rightValue })}
                  />
                </div>
              </div>

              <div
                className="toggle-card compact"
                role="switch"
                aria-checked={postCh.useBezierEdit}
                tabIndex={0}
                onClick={() => {
                  const next = !postCh.useBezierEdit;
                  playToggle(next);
                  onActiveCurveTargetChange('post');
                  onArgPostChannelChange({ useBezierEdit: next });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const next = !postCh.useBezierEdit;
                    playToggle(next);
                    onActiveCurveTargetChange('post');
                    onArgPostChannelChange({ useBezierEdit: next });
                  }
                }}
              >
                <div className={`switch-track ${postCh.useBezierEdit ? 'checked' : ''}`}>
                  <div className="switch-thumb" />
                </div>
                <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
              </div>
            </>
          ) : (
            <div className="field-group">
              <div className="field-label-row">
                <span className="field-label">击打后 SV 函数 sv(t)</span>
              </div>
              <FormulaEditor
                value={argConfig.postHitFormula}
                prefixName="sv"
                prefixColorClass="var-x"
                availableVars={['t']}
                error={postFormulaErr}
                onChange={(postHitFormula) => {
                  onActiveCurveTargetChange('post');
                  onArgChange({ postHitFormula });
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Line Wrap (for split note streams; separator comment line is NEVER wrapped) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.wrapLabel}</span>
          <div className="mini-segment" role="group">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${argConfig.wrapMode === 'items' ? 'active' : ''}`}
              onClick={() => {
                if (argConfig.wrapMode !== 'items') playTap();
                onArgChange({ wrapMode: 'items' });
              }}
            >
              {UI_TEXT.config.wrapModeItems}
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${argConfig.wrapMode === 'chars' ? 'active' : ''}`}
              onClick={() => {
                if (argConfig.wrapMode !== 'chars') playTap();
                onArgChange({ wrapMode: 'chars' });
              }}
            >
              {UI_TEXT.config.wrapModeChars}
            </button>
          </div>
        </div>

        {argConfig.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={argConfig.wrapItemsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapItemsPerLine) => onArgChange({ wrapItemsPerLine })}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapItemsSuffix}</span>
            </div>
            <div className="preset-group" role="group">
              {WRAP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    argConfig.wrapItemsPerLine === preset ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onArgChange({
                      wrapItemsPerLine: argConfig.wrapItemsPerLine === preset ? 0 : preset,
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
                value={argConfig.wrapMaxCharsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapMaxCharsPerLine) => onArgChange({ wrapMaxCharsPerLine })}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapCharsSuffix}</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={argConfig.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onArgChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {argConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">{UI_TEXT.config.wrapPreserveItems}</span>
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
          <span>生成 arg 变速</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>
    </>
  );
};
