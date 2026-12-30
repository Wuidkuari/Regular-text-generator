import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  EyeOff,
  RotateCcw,
} from 'lucide-react';
import { AlphaIssue, analyzeAlphaOutput } from '../core/alphaSyntax';
import {
  FakeFixConfig,
  analyzeFakeFixSourceMeta,
  createDefaultFakeFixConfig,
} from '../core/fakeOverflowFix';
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

interface FakeFixSectionProps {
  fakeFixConfig: FakeFixConfig;
  pulseGenerate: boolean;
  onFakeFixChange: (patch: Partial<FakeFixConfig>) => void;
  onGenerate: () => void;
}

const SPEED_PRESETS = [6, 6.5, 7, 7.5, 8, 9];
const WRAP_ITEM_PRESETS = [4, 8, 16];

export const FakeFixSection: React.FC<FakeFixSectionProps> = ({
  fakeFixConfig,
  pulseGenerate,
  onFakeFixChange,
  onGenerate,
}) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState<number>(() => loadSavedEditorHeight('fake_fix', 124));
  const resizeDragRef = useRef<{ startY: number; startH: number; lastH: number } | null>(null);

  const sourceMeta = useMemo(
    () => analyzeFakeFixSourceMeta(fakeFixConfig.sourceChart),
    [fakeFixConfig.sourceChart]
  );

  const sourceReport = useMemo(() => {
    if (!fakeFixConfig.sourceChart.trim()) return null;
    return analyzeAlphaOutput(fakeFixConfig.sourceChart);
  }, [fakeFixConfig.sourceChart]);

  const alphaAssist = useAlphaTextareaAssist({
    enabled: true,
    value: fakeFixConfig.sourceChart,
    onChange: (next) => onFakeFixChange({ sourceChart: next }),
  });

  const backdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(fakeFixConfig.sourceChart),
    [fakeFixConfig.sourceChart]
  );
  const lineCount = useMemo(
    () => countTextLines(fakeFixConfig.sourceChart),
    [fakeFixConfig.sourceChart]
  );
  const gutterWidthPx = useMemo(() => computeGutterWidthPx(lineCount), [lineCount]);

  const syncScroll = useCallback(() => {
    if (!taRef.current || !backdropRef.current) return;
    backdropRef.current.scrollTop = taRef.current.scrollTop;
    backdropRef.current.scrollLeft = taRef.current.scrollLeft;
  }, []);

  const handleJumpToIssue = useCallback(
    (issue: AlphaIssue) => {
      jumpTextareaToIssue(taRef.current, backdropRef.current, fakeFixConfig.sourceChart, issue);
    },
    [fakeFixConfig.sourceChart]
  );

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
      saveEditorHeightHabit('fake_fix', resizeDragRef.current.lastH);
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

  return (
    <>
      {/* Source Chart Input */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="textarea-fakefix-source">
            待修复谱面段落
          </label>
          <button
            type="button"
            className="ghost-btn compact-btn"
            title="重置 fake超界修复参数"
            onClick={() => {
              playTap();
              onFakeFixChange(createDefaultFakeFixConfig());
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
            id="textarea-fakefix-source"
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={fakeFixConfig.sourceChart}
            placeholder={'例如：\n(140)\n{8}<FAKE*TRUE>1,2,<FAKE*FALSE>3,4,5,6,7,8,'}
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

      {/* View Ring Speed Setting (used with chart's own HS/SV to compute exact APPEAR timing) */}
      <div className="field-group">
        <div className="field-label-row">
          <label
            className="field-label"
            htmlFor="input-fakefix-speed"
            title="MajdataView 中的流速设置（默认 7.5）；谱面中的 <HS*...> 与 <SV*...> 会自动从输入谱面实时读取计算"
          >
            View 流速设置
          </label>
          <span className="meta-muted">HS 自动读取（缺省 1）</span>
        </div>
        <div className="divisions-row">
          <NumericInput
            id="input-fakefix-speed"
            className="dark-input"
            value={fakeFixConfig.viewRingSpeed}
            mode="decimal"
            allowNegative={false}
            min={0.5}
            max={20}
            fallback={7.5}
            onCommit={(viewRingSpeed) => onFakeFixChange({ viewRingSpeed })}
          />
          <div className="preset-group" role="group" aria-label="View 流速快捷值">
            {SPEED_PRESETS.map((v) => (
              <button
                key={v}
                type="button"
                className={`preset-btn preset-btn-sm ${
                  Math.abs(fakeFixConfig.viewRingSpeed - v) < 0.05 ? 'active' : ''
                }`}
                onClick={() => {
                  playTap();
                  onFakeFixChange({ viewRingSpeed: v });
                }}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* BPM & Division (auto-extracted & locked when present) */}
      <div className="two-col">
        <div className="field-group">
          <label className="field-label" htmlFor="input-fakefix-bpm">
            BPM
          </label>
          {sourceMeta.bpmState.kind === 'none' ? (
            <NumericInput
              id="input-fakefix-bpm"
              className="dark-input"
              value={fakeFixConfig.fallbackBpm}
              mode="decimal"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={120}
              onCommit={(fallbackBpm) => onFakeFixChange({ fallbackBpm })}
            />
          ) : (
            <input
              id="input-fakefix-bpm"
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
                  ? '源谱面包含变化 BPM，将按原谱时间轴精确计算'
                  : `已从源谱面自动提取 BPM = ${sourceMeta.bpmState.display}`
              }
            />
          )}
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="input-fakefix-div">
            分音
          </label>
          {sourceMeta.divState.kind === 'none' ? (
            <NumericInput
              id="input-fakefix-div"
              className="dark-input"
              value={fakeFixConfig.fallbackDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={16}
              onCommit={(fallbackDiv) => onFakeFixChange({ fallbackDiv })}
            />
          ) : (
            <input
              id="input-fakefix-div"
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
                  ? '源谱面包含多种分音'
                  : `已从源谱面自动提取分音 = ${sourceMeta.divState.display}`
              }
            />
          )}
        </div>
      </div>

      {/* Explanation hint */}
      <div className="beatswap-sv-desc">
        自动识别 FAKE 音符（含指定类型），在判定/尾判/滑行结束瞬间注入指定类型
        {' '}&lt;ALPHAV*类型=0&gt;，待 0.15s 超界销毁后以最少分音注入 &lt;ALPHAV*类型=NULL&gt;
        （或延续原 ALPHA 过渡函数）；若后继音符提前越过 APPEAR 线，自动分流至并行音符流
        @* ... *@ 并复用已就绪音符流。
      </div>

      {/* Wrap Settings */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">换行</span>
          <div className="mini-segment" role="group" aria-label="fake修复换行方式">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                fakeFixConfig.wrapMode === 'items' ? 'active' : ''
              }`}
              onClick={() => {
                if (fakeFixConfig.wrapMode !== 'items') playTap();
                onFakeFixChange({ wrapMode: 'items' });
              }}
            >
              按槽位换行
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                fakeFixConfig.wrapMode === 'chars' ? 'active' : ''
              }`}
              onClick={() => {
                if (fakeFixConfig.wrapMode !== 'chars') playTap();
                onFakeFixChange({ wrapMode: 'chars' });
              }}
            >
              按字数换行
            </button>
          </div>
        </div>

        {fakeFixConfig.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">每</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={fakeFixConfig.wrapEvery}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapEvery) => onFakeFixChange({ wrapEvery })}
              />
              <span className="wrap-affix">槽换行</span>
            </div>
            <div className="preset-group" role="group" aria-label="槽数快捷值">
              {WRAP_ITEM_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    fakeFixConfig.wrapEvery === n ? 'active' : ''
                  }`}
                  onClick={() => {
                    playTap();
                    onFakeFixChange({ wrapEvery: fakeFixConfig.wrapEvery === n ? 0 : n });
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
              <span className="wrap-affix">每</span>
              <NumericInput
                className="dark-input wrap-num-input"
                value={fakeFixConfig.wrapChars}
                mode="integer"
                allowNegative={false}
                emptyAsZero
                placeholder="—"
                onCommit={(wrapChars) => onFakeFixChange({ wrapChars })}
              />
              <span className="wrap-affix">字符换行</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={fakeFixConfig.wrapPreserveItems}
                onChange={(e) => {
                  playToggle(e.target.checked);
                  onFakeFixChange({ wrapPreserveItems: e.target.checked });
                }}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {fakeFixConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">保留完整项</span>
            </label>
          </div>
        )}
      </div>

      {/* Explicit Generate CTA */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={() => {
            playTap();
            onGenerate();
          }}
        >
          <EyeOff size={15} strokeWidth={2.4} />
          <span>执行 FAKE 超界修复</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>

      {alphaAssist.popoverNode}
    </>
  );
};
