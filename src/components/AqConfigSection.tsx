import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Wand2,
} from 'lucide-react';
import {
  AqConvertConfig,
  AqNearestDistMode,
  inspectAqSourceMeta,
} from '../core/aqConverter';
import {
  AlphaIssue,
  analyzeAlphaOutput,
} from '../core/alphaSyntax';
import {
  QUICK_NOTE_TARGETS,
  QuickNoteTarget,
  toggleQuickTarget,
} from '../core/quickGen';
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

interface AqConfigSectionProps {
  aqConfig: AqConvertConfig;
  baseRingSpeed: number;
  pulseGenerate: boolean;
  onAqChange: (patch: Partial<AqConvertConfig>) => void;
  onGenerate: () => void;
}

const MAX_DIV_PRESETS = [128, 256, 512, 1024, 2048];
const SPACING_PRESETS = [0.5, 1, 1.5, 2];

const PROPORTIONAL_TOOLTIP =
  '默认采用 aq 变速模式，\n强行将所有音符拉到等距；\n勾选此项后将保持音符正常排列时\n音符间距的比例（与 aq 有所不同）；\n音符时值间隔固定时，此选项对结果无影响。';

export const AqConfigSection: React.FC<AqConfigSectionProps> = ({
  aqConfig,
  pulseGenerate,
  onAqChange,
  onGenerate,
}) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState<number>(96);
  const [moreOpen, setMoreOpen] = useState<boolean>(false);
  const resizeDragRef = useRef<{ startY: number; startH: number } | null>(null);

  const isGlobalTarget = aqConfig.targets.length === 0;
  const slideAdvanceEnabled =
    aqConfig.slideAdvanceBeatsPerMeasure > 0 || aqConfig.slideAdvanceOnOtherNotes;
  const activeMoreCount = useMemo(() => {
    let n = 0;
    if (aqConfig.nearestDistMode !== 'unchanged') n++;
    if (!aqConfig.applySvAtHoldTail) n++;
    if (aqConfig.holdAdvanceBeatsPerMeasure > 0) n++;
    if (aqConfig.applySvAtSlideStart) n++;
    if (aqConfig.slideAdvanceBeatsPerMeasure > 0) n++;
    if (aqConfig.slideAdvanceOnOtherNotes) n++;
    if (aqConfig.targets.length > 0) n++;
    return n;
  }, [
    aqConfig.nearestDistMode,
    aqConfig.applySvAtHoldTail,
    aqConfig.holdAdvanceBeatsPerMeasure,
    aqConfig.applySvAtSlideStart,
    aqConfig.slideAdvanceBeatsPerMeasure,
    aqConfig.slideAdvanceOnOtherNotes,
    aqConfig.targets.length,
  ]);
  const sourceMeta = useMemo(
    () => inspectAqSourceMeta(aqConfig.sourceChart),
    [aqConfig.sourceChart]
  );
  const sourceReport = useMemo(
    () => (aqConfig.sourceChart.trim() ? analyzeAlphaOutput(aqConfig.sourceChart) : null),
    [aqConfig.sourceChart]
  );
  const lineCount = useMemo(() => countTextLines(aqConfig.sourceChart), [aqConfig.sourceChart]);
  const gutterWidthPx = useMemo(() => computeGutterWidthPx(lineCount), [lineCount]);
  const backdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(aqConfig.sourceChart),
    [aqConfig.sourceChart]
  );

  const alphaAssist = useAlphaTextareaAssist({
    enabled: true,
    value: aqConfig.sourceChart,
    onChange: (sourceChart) => onAqChange({ sourceChart }),
  });

  const syncScroll = useCallback(() => {
    if (!taRef.current || !backdropRef.current) return;
    backdropRef.current.scrollTop = taRef.current.scrollTop;
    backdropRef.current.scrollLeft = taRef.current.scrollLeft;
  }, []);

  useLayoutEffect(() => {
    syncScroll();
  }, [aqConfig.sourceChart, editorHeight, gutterWidthPx, syncScroll]);

  const handleJumpToIssue = useCallback(
    (issue: AlphaIssue) => {
      jumpTextareaToIssue(taRef.current, backdropRef.current, aqConfig.sourceChart, issue);
    },
    [aqConfig.sourceChart]
  );

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeDragRef.current = { startY: e.clientY, startH: editorHeight };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeDragRef.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const nextH = Math.max(
      72,
      Math.min(340, Math.round(resizeDragRef.current.startH + (e.clientY - resizeDragRef.current.startY)))
    );
    setEditorHeight(nextH);
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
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

  const handleTargetClick = (clicked: 'global' | QuickNoteTarget) => {
    playTap();
    onAqChange({ targets: toggleQuickTarget(aqConfig.targets, clicked) });
  };

  const isProportional = aqConfig.spacingMode === 'proportional';

  return (
    <>
      {/* Source Simai Chart Segment Editor (Alpha syntax colored + Tab completion + Ctrl+Z + custom resize handle) */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="textarea-aq-source">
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
            id="textarea-aq-source"
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={aqConfig.sourceChart}
            placeholder={'例如：\n(120)\n{8}1,2,3,4,5,6,7,8,'}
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

      {/* BPM & Division (auto-extracted & locked when present; em-dash "—" when varying) */}
      <div className="two-col">
        <div className="field-group">
          <label className="field-label" htmlFor="input-aq-bpm">
            BPM
          </label>
          {sourceMeta.bpmState.kind === 'none' ? (
            <NumericInput
              id="input-aq-bpm"
              className="dark-input"
              value={aqConfig.fallbackBpm}
              mode="decimal"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={120}
              onCommit={(fallbackBpm) => onAqChange({ fallbackBpm })}
            />
          ) : (
            <input
              id="input-aq-bpm"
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
          <label className="field-label" htmlFor="input-aq-div">
            分音
          </label>
          {sourceMeta.divState.kind === 'none' ? (
            <NumericInput
              id="input-aq-div"
              className="dark-input"
              value={aqConfig.fallbackDiv}
              mode="integer"
              allowNegative={false}
              min={1}
              max={9999}
              fallback={8}
              onCommit={(fallbackDiv) => onAqChange({ fallbackDiv })}
            />
          ) : (
            <input
              id="input-aq-div"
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

      {/* Max Pulse Division */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-aq-maxdiv">
            最大分音
          </label>
        </div>
        <div className="divisions-row">
          <NumericInput
            id="input-aq-maxdiv"
            className="dark-input"
            value={aqConfig.maxDiv}
            mode="integer"
            allowNegative={false}
            min={16}
            max={8192}
            fallback={512}
            onCommit={(maxDiv) => onAqChange({ maxDiv })}
          />
          <div className="preset-group" role="group">
            {MAX_DIV_PRESETS.map((d) => (
              <button
                key={d}
                type="button"
                className={`preset-btn preset-btn-sm ${aqConfig.maxDiv === d ? 'active' : ''}`}
                onClick={() => {
                  playTap();
                  onAqChange({ maxDiv: d });
                }}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Desired Note Spacing (presets 0.5 / 1 / 1.5 / 2 + restore spacing proportion checkbox) */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-aq-spacing">
            音符间距
          </label>
          <label className="preserve-check" title={PROPORTIONAL_TOOLTIP}>
            <input
              type="checkbox"
              checked={isProportional}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onAqChange({ spacingMode: next ? 'proportional' : 'uniform' });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {isProportional && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">保持音符间距比例</span>
          </label>
        </div>
        <div className="divisions-row">
          <NumericInput
            id="input-aq-spacing"
            className="dark-input"
            value={aqConfig.noteSpacing}
            mode="decimal"
            allowNegative={false}
            min={0.1}
            max={5}
            fallback={1}
            onCommit={(noteSpacing) => onAqChange({ noteSpacing })}
          />
          <div className="preset-group" role="group">
            {SPACING_PRESETS.map((sp) => (
              <button
                key={sp}
                type="button"
                className={`preset-btn preset-btn-sm ${
                  Math.abs(aqConfig.noteSpacing - sp) < 1e-4 ? 'active' : ''
                }`}
                onClick={() => {
                  playTap();
                  onAqChange({ noteSpacing: sp });
                }}
              >
                {sp}
              </button>
            ))}
          </div>
        </div>
        <input
          type="range"
          className="aq-spacing-slider"
          min={0.2}
          max={3.0}
          step={0.05}
          value={Math.max(0.2, Math.min(3.0, aqConfig.noteSpacing))}
          aria-label="调节音符间距"
          onChange={(e) => onAqChange({ noteSpacing: Number(e.target.value) })}
        />
      </div>

      {/* Collapsible More Settings: Nearest Note Distance, Hold Tail SV, Hold Per-Measure Advance, Note Targets */}
      <div className={`aq-more-settings ${moreOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="aq-more-toggle"
          aria-expanded={moreOpen}
          onClick={() => {
            playTap();
            setMoreOpen((v) => !v);
          }}
        >
          <span className="aq-more-toggle-left">
            <SlidersHorizontal size={12} />
            <span>更多设置</span>
            {activeMoreCount > 0 && (
              <span className="aq-more-badge" title="已调整的进阶设置数量">
                {activeMoreCount}
              </span>
            )}
          </span>
          {moreOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        {moreOpen && (
          <div className="aq-more-body">
            {/* 1. Nearest Pending Note Distance to JLINE */}
            <div className="field-group">
              <div className="field-label-row">
                <span className="field-label">最近待击打音符与判定线距离</span>
              </div>
              <div className="aq-dist-mode-row">
                <div className="mini-segment" role="group" aria-label="最近待击打音符与判定线距离模式">
                  {([
                    { id: 'unchanged', label: '不改变' },
                    { id: 'zero', label: '0' },
                    { id: 'custom', label: '自定义' },
                  ] as ReadonlyArray<{ id: AqNearestDistMode; label: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`mini-seg-btn seg-cyan ${
                        aqConfig.nearestDistMode === opt.id ? 'active' : ''
                      }`}
                      onClick={() => {
                        if (aqConfig.nearestDistMode !== opt.id) playTap();
                        onAqChange({ nearestDistMode: opt.id });
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {aqConfig.nearestDistMode === 'custom' && (
                  <div
                    className="aq-dist-custom-inline"
                    title="以“不改变”时默认间距为 1；0 表示紧贴判定线；负值可使音符越过判定线超界"
                  >
                    <NumericInput
                      id="input-aq-nearest-dist"
                      className="dark-input aq-compact-num-input"
                      value={aqConfig.nearestDistRatio}
                      mode="decimal"
                      allowNegative
                      min={-10}
                      max={10}
                      fallback={1}
                      onCommit={(nearestDistRatio) => onAqChange({ nearestDistRatio })}
                    />
                    <span className="wrap-affix">倍</span>
                  </div>
                )}
              </div>
            </div>

            {/* 2. Hold Tail SV + Slide Start SV + 3. Hold Beat Advance per Measure (Independent!) */}
            <div className="field-group">
              <div className="field-label-row">
                <span className="field-label">长条与星星变速规则</span>
              </div>
              <div className="aq-check-stack">
                <label
                  className="preserve-check"
                  title={'开启后将 Hold 尾判时刻也视为变速点，\n保持长条在静止画面中的视觉长度；\n若与其它音符或星星启动拍重合则自动合并，不重复变速。'}
                >
                  <input
                    type="checkbox"
                    checked={aqConfig.applySvAtHoldTail}
                    onChange={(e) => {
                      const next = e.target.checked;
                      playToggle(next);
                      onAqChange({ applySvAtHoldTail: next });
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {aqConfig.applySvAtHoldTail && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">在长条尾判应用变速</span>
                </label>

                <label
                  className="preserve-check"
                  title={'开启后将星星（Slide）的启动拍也视为变速点；\n若与其它音符、长条尾判或另一条星星启动拍重合则只保留一次变速；\n无法整除时向下近似至启动前最近拍位，不改变任何音符时机。'}
                >
                  <input
                    type="checkbox"
                    checked={aqConfig.applySvAtSlideStart}
                    onChange={(e) => {
                      const next = e.target.checked;
                      playToggle(next);
                      onAqChange({ applySvAtSlideStart: next });
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {aqConfig.applySvAtSlideStart && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">在星星启动拍应用变速</span>
                </label>
              </div>
              <div
                className="wrap-inline-input aq-hold-beat-row"
                title={'输入正数 N 表示一小节为 N 拍，\n从 Hold 头判起每经过 1 拍（1/N 小节）插入一次突进变速\n（超出长条本身时长部分无效，与“在长条尾判应用变速”独立生效）。'}
              >
                <span className="wrap-affix">Hold 按每小节</span>
                <NumericInput
                  id="input-aq-hold-beats"
                  className="dark-input wrap-num-input aq-hold-beat-input"
                  value={aqConfig.holdAdvanceBeatsPerMeasure}
                  mode="decimal"
                  allowNegative={false}
                  min={0}
                  max={512}
                  emptyAsZero
                  placeholder="—"
                  onCommit={(holdAdvanceBeatsPerMeasure) =>
                    onAqChange({ holdAdvanceBeatsPerMeasure })
                  }
                />
                <span className="wrap-affix">拍突进</span>
              </div>

              <div
                className="wrap-inline-input aq-hold-beat-row"
                title={'输入正数 N 表示一小节为 N 拍，\n从 Slide 启动时机起在持续时间内每经过 1 拍插入一次 <SV*slide=...> 突进变速\n（刚好落在 Slide 结束时机时不插入）。'}
              >
                <span className="wrap-affix">Slide 按每小节</span>
                <NumericInput
                  id="input-aq-slide-beats"
                  className="dark-input wrap-num-input aq-hold-beat-input"
                  value={aqConfig.slideAdvanceBeatsPerMeasure}
                  mode="decimal"
                  allowNegative={false}
                  min={0}
                  max={512}
                  emptyAsZero
                  placeholder="—"
                  onCommit={(slideAdvanceBeatsPerMeasure) =>
                    onAqChange({ slideAdvanceBeatsPerMeasure })
                  }
                />
                <span className="wrap-affix">拍突进</span>
              </div>

              <div className="aq-slide-subchecks">
                <label
                  className="preserve-check"
                  title={'开启后在 Slide 持续期间，每当有其它音符被击打的时刻\n也插入一次 <SV*slide=...> 突进变速；\n同槽位多条星星自动合并去重，不重复写入同名 SV。'}
                >
                  <input
                    type="checkbox"
                    checked={aqConfig.slideAdvanceOnOtherNotes}
                    onChange={(e) => {
                      const next = e.target.checked;
                      playToggle(next);
                      onAqChange({ slideAdvanceOnOtherNotes: next });
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {aqConfig.slideAdvanceOnOtherNotes && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">星星在其他note击打时突进</span>
                </label>

                <label
                  className={`preserve-check ${slideAdvanceEnabled ? '' : 'disabled'}`}
                  title={'仅在启用了 Slide 突进（每小节拍数或在其他note击打时突进）时可用；\n勾选后不插入 <SV*slide=(1,0,...,linear)> 函数，\n改用最大分音的定值脉冲 {maxDiv}<SV*slide=1>,<SV*slide=0>, 实现突进。'}
                >
                  <input
                    type="checkbox"
                    checked={aqConfig.slideAdvanceNoFunc}
                    disabled={!slideAdvanceEnabled}
                    onChange={(e) => {
                      if (!slideAdvanceEnabled) return;
                      const next = e.target.checked;
                      playToggle(next);
                      onAqChange({ slideAdvanceNoFunc: next });
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {aqConfig.slideAdvanceNoFunc && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">不使用SV函数</span>
                </label>

                <label
                  className={`preserve-check ${slideAdvanceEnabled ? '' : 'disabled'}`}
                  title={'默认启用（未填写 Slide 每小节拍数时置灰）；\n额外在星星结束前约最大分音一半处追加一次同样的 Slide 突进变速，\n避免星星在完成前停留在终点。'}
                >
                  <input
                    type="checkbox"
                    checked={aqConfig.slideNoStayAtEnd}
                    disabled={!slideAdvanceEnabled}
                    onChange={(e) => {
                      if (!slideAdvanceEnabled) return;
                      const next = e.target.checked;
                      playToggle(next);
                      onAqChange({ slideNoStayAtEnd: next });
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {aqConfig.slideNoStayAtEnd && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">星星不停留在终点</span>
                </label>
              </div>
            </div>

            {/* 4. Note Target Multi-Select */}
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
                  const active = aqConfig.targets.includes(tg.id);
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
          </div>
        )}
      </div>

      {/* AQ Line Wrapping: Per-Note Newline + Optional Max Chars Per Line (can be combined!) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">换行</span>
          <label className="preserve-check" title="按原谱面中的每个音符新起一行">
            <input
              type="checkbox"
              checked={aqConfig.wrapPerNote}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onAqChange({ wrapPerNote: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {aqConfig.wrapPerNote && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">每个音符换行</span>
          </label>
        </div>
        <div className="wrap-row">
          <div className="wrap-inline-input">
            <span className="wrap-affix">每</span>
            <NumericInput
              id="input-aq-wrap-chars"
              className="dark-input wrap-num-input wrap-chars-input"
              value={aqConfig.wrapMaxCharsPerLine}
              mode="integer"
              allowNegative={false}
              emptyAsZero
              placeholder="—"
              onCommit={(wrapMaxCharsPerLine) => onAqChange({ wrapMaxCharsPerLine })}
            />
            <span className="wrap-affix">字符换行</span>
          </div>
          <label className="preserve-check" title="按字数换行时不截断单个逗号项">
            <input
              type="checkbox"
              checked={aqConfig.wrapPreserveItems}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onAqChange({ wrapPreserveItems: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {aqConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">保留完整项</span>
          </label>
        </div>
      </div>

      {/* Precision & Restore SV Toggle */}
      <div className="aq-bottom-opts-row">
        <div className="quick-formula-prec-row">
          <label className="field-label" htmlFor="input-aq-prec">
            SV 小数位数
          </label>
          <NumericInput
            id="input-aq-prec"
            className="dark-input quick-prec-input"
            value={aqConfig.precision}
            mode="integer"
            allowNegative={false}
            min={0}
            max={6}
            fallback={2}
            onCommit={(precision) => onAqChange({ precision })}
          />
        </div>
        <div className="aq-restore-toggle">
          <span className="field-label">末尾恢复 SV*1</span>
          <label className="mini-switch-btn" title="将最后一个 SV 替换为 <SV*1>">
            <input
              type="checkbox"
              checked={aqConfig.restoreSvAtEnd}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onAqChange({ restoreSvAtEnd: next });
              }}
            />
            <span className={`mini-switch-track ${aqConfig.restoreSvAtEnd ? 'checked' : ''}`}>
              <span className="mini-switch-thumb" />
            </span>
          </label>
        </div>
      </div>

      {/* Generate CTA */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={onGenerate}
        >
          <Wand2 size={15} strokeWidth={2.4} />
          <span>生成文本</span>
          <span className="kbd-badge">Ctrl+Enter</span>
        </button>
      </div>
      {alphaAssist.popoverNode}
    </>
  );
};
