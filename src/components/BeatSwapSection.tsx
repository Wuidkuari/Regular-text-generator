import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { AlphaIssue, analyzeAlphaOutput } from '../core/alphaSyntax';
import {
  BEAT_SWAP_PATTERNS,
  BEAT_SWAP_SV_PRESETS,
  BeatSwapConfig,
  BeatSwapSvScope,
  BeatSwapVisualFx,
  analyzeBeatSwapSourceMeta,
  createDefaultBeatSwapConfig,
  parseHoldIndentExpr,
} from '../core/beatSwap';
import { UI_TEXT } from '../config/uiText';
import { loadSavedEditorHeight, saveEditorHeightHabit } from '../utils/storageEngine';
import {
  computeGutterWidthPx,
  countTextLines,
  jumpTextareaToIssue,
  renderAlphaSourceBackdropWithLines,
} from '../utils/codeEditorHelpers';
import { playTap, playToggle } from '../utils/sound';
import { ExpandableDiagPill } from './ExpandableDiagPill';
import { NumericInput } from './NumericInput';
import { useAlphaTextareaAssist } from './useAlphaTextareaAssist';
import { BeatSwapMediaPlugin } from '../plugins/beatSwapMedia/BeatSwapMediaPlugin';

interface BeatSwapSectionProps {
  beatSwapConfig: BeatSwapConfig;
  pulseGenerate: boolean;
  onBeatSwapChange: (patch: Partial<BeatSwapConfig>) => void;
  onGenerate: () => void;
}

const INTENSITY_PRESETS = [0.8, 1.2, 1.8, 2.5];
const HOLD_INDENT_PRESETS = ['0', '32:1', '16:1', '8:1', '4:1'] as const;
const START_OFFSET_OPTS = [
  { val: 0, label: '第 1 拍' },
  { val: 1, label: '第 2 拍' },
  { val: 2, label: '第 3 拍' },
  { val: 3, label: '第 4 拍' },
] as const;

const SV_SCOPE_OPTS: ReadonlyArray<{ id: BeatSwapSvScope; label: string }> = [
  { id: 'every_measure', label: '每小节触发' },
  { id: 'first_measure', label: '仅首小节突变' },
  { id: 'odd_measures', label: '奇偶小节交替' },
];

const VISUAL_FX_OPTS: ReadonlyArray<{ id: BeatSwapVisualFx; label: string }> = [
  { id: 'none', label: '关闭' },
  { id: 'flash', label: '闪白 FLASH' },
  { id: 'glitch', label: '故障 GLITCH' },
  { id: 'neon', label: '霓虹 NEON' },
];

export const BeatSwapSection: React.FC<BeatSwapSectionProps> = ({
  beatSwapConfig,
  pulseGenerate,
  onBeatSwapChange,
  onGenerate,
}) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState<number>(() => loadSavedEditorHeight('beat_swap', 112));
  const resizeDragRef = useRef<{ startY: number; startH: number; lastH: number } | null>(null);

  const sourceMeta = useMemo(
    () => analyzeBeatSwapSourceMeta(beatSwapConfig.sourceChart),
    [beatSwapConfig.sourceChart]
  );

  const sourceReport = useMemo(() => {
    if (!beatSwapConfig.sourceChart.trim()) return null;
    return analyzeAlphaOutput(beatSwapConfig.sourceChart);
  }, [beatSwapConfig.sourceChart]);

  const alphaAssist = useAlphaTextareaAssist({
    enabled: true,
    value: beatSwapConfig.sourceChart,
    onChange: (next) => onBeatSwapChange({ sourceChart: next }),
  });

  const backdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(beatSwapConfig.sourceChart),
    [beatSwapConfig.sourceChart]
  );
  const lineCount = useMemo(
    () => countTextLines(beatSwapConfig.sourceChart),
    [beatSwapConfig.sourceChart]
  );
  const gutterWidthPx = useMemo(
    () => computeGutterWidthPx(lineCount),
    [lineCount]
  );

  const syncScroll = useCallback(() => {
    if (!taRef.current || !backdropRef.current) return;
    backdropRef.current.scrollTop = taRef.current.scrollTop;
    backdropRef.current.scrollLeft = taRef.current.scrollLeft;
  }, []);

  const handleJumpToIssue = useCallback((issue: AlphaIssue) => {
    jumpTextareaToIssue(taRef.current, backdropRef.current, beatSwapConfig.sourceChart, issue);
  }, [beatSwapConfig.sourceChart]);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeDragRef.current = { startY: e.clientY, startH: editorHeight, lastH: editorHeight };
  };
  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeDragRef.current) return;
    const nextH = Math.max(
      76,
      Math.min(360, Math.round(resizeDragRef.current.startH + (e.clientY - resizeDragRef.current.startY)))
    );
    resizeDragRef.current.lastH = nextH;
    setEditorHeight(nextH);
  };
  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (resizeDragRef.current) {
      saveEditorHeightHabit('beat_swap', resizeDragRef.current.lastH);
    }
    resizeDragRef.current = null;
  };

  const sourceErrors = useMemo(
    () => sourceReport?.issues.filter((i) => i.severity === 'error') ?? [],
    [sourceReport]
  );
  const sourceWarnings = useMemo(
    () => sourceReport?.issues.filter((i) => i.severity === 'warning') ?? [],
    [sourceReport]
  );

  const holdIndentCheck = useMemo(() => {
    if (!beatSwapConfig.truncateHoldAtBeat) return { ok: true, error: undefined };
    const bpmForCheck =
      sourceMeta.bpmState.kind === 'single' && sourceMeta.bpmState.numericValue
        ? sourceMeta.bpmState.numericValue
        : beatSwapConfig.fallbackBpm || 120;
    return parseHoldIndentExpr(beatSwapConfig.truncateHoldIndentExpr, bpmForCheck);
  }, [
    beatSwapConfig.truncateHoldAtBeat,
    beatSwapConfig.truncateHoldIndentExpr,
    beatSwapConfig.fallbackBpm,
    sourceMeta.bpmState,
  ]);

  const activePresetMeta =
    BEAT_SWAP_SV_PRESETS.find((p) => p.id === beatSwapConfig.svStyle) ?? BEAT_SWAP_SV_PRESETS[0];
  const isAlphaVSwitch = beatSwapConfig.svStyle === 'alphav_switch';
  const isTrueSvPreset =
    beatSwapConfig.svStyle !== 'none' && beatSwapConfig.svStyle !== 'alphav_switch';

  return (
    <>
      {/* Header banner with reset */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="textarea-beatswap-source">
            待处理谱面段落
          </label>
          <button
            type="button"
            className="ghost-btn compact-btn"
            title="重置拍位互换以及预制SV/特效参数"
            onClick={() => {
              playTap();
              onBeatSwapChange(createDefaultBeatSwapConfig());
            }}
          >
            <RotateCcw size={11} />
            <span>重置</span>
          </button>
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
            id="textarea-beatswap-source"
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={beatSwapConfig.sourceChart}
            placeholder={'例如：\n(140)\n{8}1,2,3,4,5,6,7,8,'}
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
      </div>

      {/* BPM & Division (auto-extracted & locked when present) */}
      <div className="two-col">
        <div className="field-group">
          <label className="field-label" htmlFor="input-beatswap-bpm">
            BPM
          </label>
          {sourceMeta.bpmState.kind === 'none' ? (
            <NumericInput
              id="input-beatswap-bpm"
              className="dark-input"
              value={beatSwapConfig.fallbackBpm}
              mode="decimal"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={120}
              onCommit={(fallbackBpm) => onBeatSwapChange({ fallbackBpm })}
            />
          ) : (
            <input
              id="input-beatswap-bpm"
              type="text"
              className="dark-input locked-input"
              value={
                sourceMeta.bpmState.kind === 'varying'
                  ? '—'
                  : sourceMeta.bpmState.display
              }
              disabled
              readOnly
              title={
                sourceMeta.bpmState.kind === 'varying'
                  ? '源谱面包含多个变化 BPM，保留原谱变速'
                  : `已从源谱面自动提取 BPM = ${sourceMeta.bpmState.display}`
              }
            />
          )}
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="input-beatswap-div">
            分音
          </label>
          {sourceMeta.divState.kind === 'none' ? (
            <NumericInput
              id="input-beatswap-div"
              className="dark-input"
              value={beatSwapConfig.fallbackDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={16}
              onCommit={(fallbackDiv) => onBeatSwapChange({ fallbackDiv })}
            />
          ) : (
            <input
              id="input-beatswap-div"
              type="text"
              className="dark-input locked-input"
              value={
                sourceMeta.divState.kind === 'varying'
                  ? '—'
                  : sourceMeta.divState.display
              }
              disabled
              readOnly
              title={
                sourceMeta.divState.kind === 'varying'
                  ? '源谱面包含多种分音，将按精确有理拍位自动对换'
                  : `已从源谱面自动提取分音 = ${sourceMeta.divState.display}`
              }
            />
          )}
        </div>
      </div>

      {/* Swap Pattern & Start Beat Offset */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">拍位对换方式</span>
        </div>
        <div className="beatswap-pattern-grid" role="radiogroup" aria-label="拍位对换方式">
          {BEAT_SWAP_PATTERNS.map((pat) => {
            const active = beatSwapConfig.pattern === pat.id;
            return (
              <button
                key={pat.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`beatswap-pattern-btn ${active ? 'active' : ''}`}
                onClick={() => {
                  if (!active) playTap();
                  onBeatSwapChange({ pattern: pat.id });
                }}
              >
                <span className="beatswap-pat-title">{pat.label}</span>
                <span className="beatswap-pat-order">{pat.orderHint}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">片段起始拍位置</span>
          <div className="preset-group" role="group" aria-label="起始拍偏移">
            {START_OFFSET_OPTS.map((opt) => (
              <button
                key={opt.val}
                type="button"
                className={`preset-btn preset-btn-sm ${
                  beatSwapConfig.startBeatOffset === opt.val ? 'active' : ''
                }`}
                onClick={() => {
                  playTap();
                  onBeatSwapChange({ startBeatOffset: opt.val });
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Preset SV / Non-SV FX Selector */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">预制 SV / 特效方案</span>
          <span className="pill pill-cyan">{activePresetMeta.badge}</span>
        </div>
        <div className="beatswap-sv-grid" role="radiogroup" aria-label="预制 SV / 特效方案">
          {BEAT_SWAP_SV_PRESETS.map((preset) => {
            const active = beatSwapConfig.svStyle === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`beatswap-sv-card ${active ? 'active' : ''}`}
                title={preset.desc}
                onClick={() => {
                  if (!active) playTap();
                  onBeatSwapChange({ svStyle: preset.id });
                }}
              >
                <span className="beatswap-sv-card-head">
                  <span className="beatswap-sv-name">{preset.name}</span>
                  <span className="beatswap-sv-badge">{preset.badge}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="beatswap-sv-desc">{activePresetMeta.desc}</div>
      </div>

      {/* ALPHAV Dual-Stream Dedicated Option */}
      {isAlphaVSwitch && (
        <div className="beatswap-sv-detail-box">
          <label
            className="preserve-check"
            title="勾选后，在上一拍最后一个音符结束的时刻立即切换 ALPHAV，而非等到下一拍拍头再切换，避免拍头音符瞬间出现在判定线上来不及反应"
          >
            <input
              type="checkbox"
              checked={beatSwapConfig.earlyStreamSwitch}
              onChange={(e) => {
                playToggle(e.target.checked);
                onBeatSwapChange({ earlyStreamSwitch: e.target.checked });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {beatSwapConfig.earlyStreamSwitch && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">提前切换至下一条音符流</span>
          </label>
        </div>
      )}

      {/* SV Fine-Tuning Controls (visible only for SV presets) */}
      {isTrueSvPreset && (
        <div className="beatswap-sv-detail-box">
          <div className="field-group">
            <div className="field-label-row">
              <label className="field-label" htmlFor="input-beatswap-intensity">
                突变强度
              </label>
              <span className="meta-muted">{beatSwapConfig.svIntensity.toFixed(1)}×</span>
            </div>
            <div className="divisions-row">
              <NumericInput
                id="input-beatswap-intensity"
                className="dark-input"
                value={beatSwapConfig.svIntensity}
                mode="decimal"
                allowNegative={false}
                min={0.5}
                max={3}
                fallback={1.2}
                onCommit={(svIntensity) => onBeatSwapChange({ svIntensity })}
              />
              <div className="preset-group" role="group" aria-label="强度快捷值">
                {INTENSITY_PRESETS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`preset-btn preset-btn-sm ${
                      Math.abs(beatSwapConfig.svIntensity - v) < 0.05 ? 'active' : ''
                    }`}
                    onClick={() => {
                      playTap();
                      onBeatSwapChange({ svIntensity: v });
                    }}
                  >
                    {v}×
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">SV 触发节奏</span>
            <div className="mini-segment beatswap-scope-seg" role="group">
              {SV_SCOPE_OPTS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    beatSwapConfig.svScope === opt.id ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onBeatSwapChange({ svScope: opt.id });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Optional Visual Filter FX (available across all presets & even when pattern='none') */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">
            <Sparkles size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
            附加突变滤镜（可选）
          </span>
        </div>
        <div className="beatswap-fx-row" role="group" aria-label="附加突变滤镜">
          {VISUAL_FX_OPTS.map((fx) => (
            <button
              key={fx.id}
              type="button"
              className={`preset-btn preset-btn-sm ${
                beatSwapConfig.visualFx === fx.id ? 'active' : ''
              }`}
              onClick={() => {
                playTap();
                onBeatSwapChange({ visualFx: fx.id });
              }}
            >
              {fx.label}
            </button>
          ))}
        </div>
      </div>

      {/* Toggles: truncate hold, move source effects & restore SV*1 */}
      <div className="field-group beatswap-checks-col">
        <label
          className="preserve-check"
          title="当 Hold / TouchHold 跨过每拍分界线时，自动修改其时值 [分音:拍数] 在拍界处直接截断，防止换拍后长条错位穿插"
        >
          <input
            type="checkbox"
            checked={beatSwapConfig.truncateHoldAtBeat}
            onChange={(e) => {
              playToggle(e.target.checked);
              onBeatSwapChange({ truncateHoldAtBeat: e.target.checked });
            }}
          />
          <span className="preserve-check-box" aria-hidden="true">
            {beatSwapConfig.truncateHoldAtBeat && <Check size={11} strokeWidth={3} />}
          </span>
          <span className="preserve-check-label">截断跨拍 Hold（按拍界自动缩短时值）</span>
        </label>

        {beatSwapConfig.truncateHoldAtBeat && (
          <div className="beatswap-sv-detail-box">
            <div className="field-group">
              <div className="field-label-row">
                <label
                  className="field-label"
                  htmlFor="input-beatswap-hold-indent"
                  title="被截断的 Hold 在拍界基础上再缩进多少时值（默认 0 刚好顶到下一拍）；支持比值（如 16:1、8:1）或秒数（如 0.05）；填写大于等于一拍的时值时直接去掉时值变为 0 时值 Hold（如 1h[4:1] → 1h）"
                >
                  截断缩进时值
                </label>
                <span className="meta-muted">比值或秒数，≥1拍变 0 时值</span>
              </div>
              <div className="divisions-row">
                <input
                  id="input-beatswap-hold-indent"
                  type="text"
                  className="dark-input"
                  value={beatSwapConfig.truncateHoldIndentExpr}
                  placeholder="0（如 16:1 或 0.05）"
                  spellCheck={false}
                  onChange={(e) => onBeatSwapChange({ truncateHoldIndentExpr: e.target.value })}
                />
                <div className="preset-group" role="group" aria-label="截断缩进快捷值">
                  {HOLD_INDENT_PRESETS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`preset-btn preset-btn-sm ${
                        (beatSwapConfig.truncateHoldIndentExpr.trim() || '0') === v ? 'active' : ''
                      }`}
                      onClick={() => {
                        playTap();
                        onBeatSwapChange({ truncateHoldIndentExpr: v });
                      }}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              {!holdIndentCheck.ok && holdIndentCheck.error && (
                <div className="error-hint">{holdIndentCheck.error}</div>
              )}
            </div>
          </div>
        )}

        {beatSwapConfig.pattern !== 'none' && (
          <label
            className="preserve-check"
            title="开启后，原谱中的非 SV 效果标签（如 COLOR/SIZE/ALPHA 等）将跟随所在拍位一并对换"
          >
            <input
              type="checkbox"
              checked={beatSwapConfig.moveEffectsWithBeat}
              onChange={(e) => {
                playToggle(e.target.checked);
                onBeatSwapChange({ moveEffectsWithBeat: e.target.checked });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {beatSwapConfig.moveEffectsWithBeat && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">原谱非 SV 效果随拍位一并对换</span>
          </label>
        )}

        {isTrueSvPreset && (
          <label
            className="preserve-check"
            title="当末尾 SV 不为 1 时，在段落末尾补充 <SV*1> 以便无缝衔接后续正常谱面"
          >
            <input
              type="checkbox"
              checked={beatSwapConfig.restoreSvAtEnd}
              onChange={(e) => {
                playToggle(e.target.checked);
                onBeatSwapChange({ restoreSvAtEnd: e.target.checked });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {beatSwapConfig.restoreSvAtEnd && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">段落末尾自动恢复 SV*1</span>
          </label>
        )}
      </div>

      {/* Wrapping */}
      <div className="field-group">
        <span className="field-label">换行方式</span>
        <div className="beatswap-wrap-col">
          <label className="preserve-check">
            <input
              type="checkbox"
              checked={beatSwapConfig.wrapPerMeasure}
              onChange={(e) => {
                playToggle(e.target.checked);
                onBeatSwapChange({ wrapPerMeasure: e.target.checked });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {beatSwapConfig.wrapPerMeasure && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">按小节换行（每 4 拍一行）</span>
          </label>

          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">每</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={beatSwapConfig.wrapMaxCharsPerLine}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapMaxCharsPerLine) => onBeatSwapChange({ wrapMaxCharsPerLine })}
              />
              <span className="wrap-affix">字符换行</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={beatSwapConfig.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onBeatSwapChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {beatSwapConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">保留完整项</span>
            </label>
          </div>
        </div>
      </div>

      {/* Explicit Generate Action (unified dark-neon .generate-btn CTA) */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={() => {
            playTap();
            onGenerate();
          }}
        >
          <ArrowLeftRight size={15} strokeWidth={2.4} />
          <span>
            {beatSwapConfig.pattern === 'none'
              ? '生成预制特效谱面'
              : '生成互换 / 特效谱面'}
          </span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>

      {/* Standalone Audio / Video 2/4 Beat-Swap Plugin (fully decoupled) */}
      <BeatSwapMediaPlugin
        suggestedBpm={
          sourceMeta.bpmState.kind === 'single' && sourceMeta.bpmState.numericValue
            ? sourceMeta.bpmState.numericValue
            : beatSwapConfig.fallbackBpm
        }
        suggestedPattern={
          beatSwapConfig.pattern === 'none' ? 'swap_2_4' : beatSwapConfig.pattern
        }
      />

      {alphaAssist.popoverNode}
    </>
  );
};
