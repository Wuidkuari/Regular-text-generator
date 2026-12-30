import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  AlignLeft,
  Check,
  CheckCircle2,
  Eraser,
  Filter,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { UI_TEXT } from '../config/uiText';
import { loadSavedEditorHeight, saveEditorHeightHabit } from '../utils/storageEngine';
import {
  ALPHA_COMMAND_EXACT_MAP,
  AlphaIssue,
  analyzeAlphaOutput,
} from '../core/alphaSyntax';
import {
  ChartBpmTransformMode,
  ChartOrganizeAction,
  ChartOrganizeConfig,
  InheritanceClearKind,
  ORGANIZE_COMMAND_GROUPS,
  ORGANIZE_INHERITANCE_KIND_OPTIONS,
  ORGANIZE_NOTE_ATTR_OPTIONS,
  ORGANIZE_NOTE_CATEGORY_OPTIONS,
  ORGANIZE_NOTE_TARGET_OPTIONS,
  OrganizeNoteAttr,
  OrganizeNoteCategory,
} from '../core/chartOrganizer';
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

interface ChartOrganizeSectionProps {
  organizeConfig: ChartOrganizeConfig;
  pulseGenerate: boolean;
  onOrganizeChange: (patch: Partial<ChartOrganizeConfig>) => void;
  onGenerate: () => void;
}

const ACTION_OPTIONS: ReadonlyArray<{
  id: ChartOrganizeAction;
  label: string;
  desc: string;
}> = [
  { id: 'clear_all', label: '一键清空谱面', desc: '清空所有音符与特效，保留 BPM / 分音 / 注释 / 标记' },
  { id: 'clear_effects', label: '清空谱面特效', desc: '清除全部或指定 Alpha 效果指令（支持按音符对象部分清除）' },
  { id: 'keep_effects_only', label: '仅保留特效', desc: '清空所有槽位音符，保留全部特效与结构标记' },
  { id: 'format_chart', label: '整理谱面', desc: '规范谱面排版（移动分音符号至段首等）' },
];

const WRAP_PRESETS = [2, 4, 8, 16];
const SV_TOLERANCE_PRESETS = [0, 1, 3, 5, 10, 25];

export const ChartOrganizeSection: React.FC<ChartOrganizeSectionProps> = ({
  organizeConfig,
  pulseGenerate,
  onOrganizeChange,
  onGenerate,
}) => {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [editorHeight, setEditorHeight] = useState<number>(() => loadSavedEditorHeight('organize', 112));
  const [activeCat, setActiveCat] = useState<'音符' | '显示' | '滤镜' | '媒体'>('音符');
  const resizeDragRef = useRef<{ startY: number; startH: number; lastH: number } | null>(null);

  const sourceReport = useMemo(
    () => (organizeConfig.sourceChart.trim() ? analyzeAlphaOutput(organizeConfig.sourceChart) : null),
    [organizeConfig.sourceChart]
  );
  const lineCount = useMemo(
    () => countTextLines(organizeConfig.sourceChart),
    [organizeConfig.sourceChart]
  );
  const gutterWidthPx = useMemo(() => computeGutterWidthPx(lineCount), [lineCount]);
  const backdropNodes = useMemo(
    () => renderAlphaSourceBackdropWithLines(organizeConfig.sourceChart),
    [organizeConfig.sourceChart]
  );

  const alphaAssist = useAlphaTextareaAssist({
    enabled: true,
    value: organizeConfig.sourceChart,
    onChange: (sourceChart) => onOrganizeChange({ sourceChart }),
  });

  const syncScroll = useCallback(() => {
    if (!taRef.current || !backdropRef.current) return;
    backdropRef.current.scrollTop = taRef.current.scrollTop;
    backdropRef.current.scrollLeft = taRef.current.scrollLeft;
  }, []);

  useLayoutEffect(() => {
    syncScroll();
  }, [organizeConfig.sourceChart, editorHeight, gutterWidthPx, syncScroll]);

  const handleJumpToIssue = useCallback(
    (issue: AlphaIssue) => {
      jumpTextareaToIssue(taRef.current, backdropRef.current, organizeConfig.sourceChart, issue);
    },
    [organizeConfig.sourceChart]
  );

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeDragRef.current = { startY: e.clientY, startH: editorHeight, lastH: editorHeight };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeDragRef.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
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
      saveEditorHeightHabit('organize', resizeDragRef.current.lastH);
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

  const selectedCmdSet = useMemo(
    () => new Set(organizeConfig.selectedCommands),
    [organizeConfig.selectedCommands]
  );
  const hasSelectedNoteCmd = useMemo(
    () =>
      organizeConfig.selectedCommands.some(
        (name) => ALPHA_COMMAND_EXACT_MAP.get(name)?.syntaxKind === 'note'
      ),
    [organizeConfig.selectedCommands]
  );

  const activeGroup = useMemo(
    () => ORGANIZE_COMMAND_GROUPS.find((g) => g.category === activeCat) ?? ORGANIZE_COMMAND_GROUPS[0],
    [activeCat]
  );

  const toggleCommand = (cmdName: string) => {
    playTap();
    const next = new Set(organizeConfig.selectedCommands);
    if (next.has(cmdName)) next.delete(cmdName);
    else next.add(cmdName);
    onOrganizeChange({ selectedCommands: Array.from(next) });
  };

  const toggleCategoryAll = (catNames: string[]) => {
    playTap();
    const next = new Set(organizeConfig.selectedCommands);
    const allSelected = catNames.every((n) => next.has(n));
    for (const n of catNames) {
      if (allSelected) next.delete(n);
      else next.add(n);
    }
    onOrganizeChange({ selectedCommands: Array.from(next) });
  };

  const toggleNoteTarget = (id: 'all' | string) => {
    playTap();
    if (id === 'all') {
      onOrganizeChange({ selectedNoteTargets: [] });
      return;
    }
    const next = new Set(organizeConfig.selectedNoteTargets);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onOrganizeChange({
      selectedNoteTargets: ORGANIZE_NOTE_TARGET_OPTIONS.map((o) => o.id).filter((k) => next.has(k)),
    });
  };

  const toggleRemoveNoteCat = (id: OrganizeNoteCategory) => {
    playTap();
    const next = new Set(organizeConfig.removeNoteCategories);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onOrganizeChange({
      removeNoteCategories: ORGANIZE_NOTE_CATEGORY_OPTIONS.map((o) => o.id).filter((k) =>
        next.has(k)
      ),
    });
  };

  const toggleRemoveNoteAttr = (id: OrganizeNoteAttr) => {
    playTap();
    const next = new Set(organizeConfig.removeNoteAttrs);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onOrganizeChange({
      removeNoteAttrs: ORGANIZE_NOTE_ATTR_OPTIONS.map((o) => o.id).filter((k) => next.has(k)),
    });
  };

  const renderActionIcon = (id: ChartOrganizeAction) => {
    switch (id) {
      case 'clear_all':
        return <Trash2 size={12} />;
      case 'clear_effects':
        return <Eraser size={12} />;
      case 'keep_effects_only':
        return <Sparkles size={12} />;
      case 'format_chart':
        return <AlignLeft size={12} />;
    }
  };

  return (
    <>
      {/* Source Chart Editor (Alpha syntax colored + Tab completion + Ctrl+Z + custom resize grip) */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="textarea-organize-source">
            待整理谱面段落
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
            id="textarea-organize-source"
            className="dark-input aq-source-textarea has-highlight-backdrop"
            value={organizeConfig.sourceChart}
            placeholder={'粘贴需要清空、过滤特效或整理排版的谱面段落…'}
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

      {/* Operation Mode Selector (4 modes) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">整理操作</span>
        </div>
        <div className="org-action-grid" role="radiogroup" aria-label="整理操作">
          {ACTION_OPTIONS.map((opt) => {
            const active = organizeConfig.action === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={opt.desc}
                className={`org-action-btn ${active ? 'active' : ''}`}
                onClick={() => {
                  if (!active) playTap();
                  onOrganizeChange({ action: opt.id });
                }}
              >
                {renderActionIcon(opt.id)}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Contextual Options for Clear Effects */}
      {organizeConfig.action === 'clear_effects' && (
        <div className="org-subpanel">
          <div className="field-label-row">
            <span className="field-label">
              <Filter size={12} />
              <span>清除范围</span>
            </span>
            <div className="mini-segment" role="group">
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  organizeConfig.clearEffectScope === 'all' ? 'active' : ''
                }`}
                onClick={() => {
                  if (organizeConfig.clearEffectScope !== 'all') playTap();
                  onOrganizeChange({ clearEffectScope: 'all' });
                }}
              >
                全部特效
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  organizeConfig.clearEffectScope === 'selected' ? 'active' : ''
                }`}
                onClick={() => {
                  if (organizeConfig.clearEffectScope !== 'selected') playTap();
                  onOrganizeChange({ clearEffectScope: 'selected' });
                }}
              >
                指定特效
              </button>
            </div>
          </div>

          {organizeConfig.clearEffectScope === 'selected' && (
            <>
              {/* Category Tabs */}
              <div className="org-cat-tabs" role="tablist">
                {ORGANIZE_COMMAND_GROUPS.map((grp) => {
                  const selCount = grp.commands.filter((c) => selectedCmdSet.has(c.name)).length;
                  const isAct = activeCat === grp.category;
                  return (
                    <button
                      key={grp.category}
                      type="button"
                      role="tab"
                      aria-selected={isAct}
                      className={`org-cat-tab ${isAct ? 'active' : ''}`}
                      onClick={() => {
                        playTap();
                        setActiveCat(grp.category);
                      }}
                    >
                      <span>{grp.category}</span>
                      {selCount > 0 && <span className="org-cat-count">{selCount}</span>}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="org-cat-all-btn"
                  title="全选或取消当前分类下的所有指令"
                  onClick={() => toggleCategoryAll(activeGroup.commands.map((c) => c.name))}
                >
                  {activeGroup.commands.every((c) => selectedCmdSet.has(c.name)) ? '取消本类' : '全选本类'}
                </button>
              </div>

              {/* Command Chips */}
              <div className="org-cmd-grid">
                {activeGroup.commands.map((cmd) => {
                  const active = selectedCmdSet.has(cmd.name);
                  return (
                    <button
                      key={cmd.name}
                      type="button"
                      title={cmd.summary}
                      className={`org-cmd-chip ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => toggleCommand(cmd.name)}
                    >
                      {cmd.name}
                    </button>
                  );
                })}
              </div>

              {/* Per-Note-Target Filter (shown whenever any Note-category command is selected) */}
              {hasSelectedNoteCmd && (
                <div className="field-group org-target-sub">
                  <div className="field-label-row">
                    <span className="field-label">音符类指令对象筛选</span>
                    {organizeConfig.selectedNoteTargets.length > 0 && (
                      <span className="meta-muted">仅移除匹配项，保留同标签其余对象</span>
                    )}
                  </div>
                  <div className="org-target-grid">
                    <button
                      type="button"
                      className={`quick-target-btn global-btn ${
                        organizeConfig.selectedNoteTargets.length === 0 ? 'active' : ''
                      }`}
                      onClick={() => toggleNoteTarget('all')}
                    >
                      全部对象
                    </button>
                    {ORGANIZE_NOTE_TARGET_OPTIONS.map((opt) => {
                      const active = organizeConfig.selectedNoteTargets.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`quick-target-btn ${active ? 'active' : ''}`}
                          aria-pressed={active}
                          onClick={() => toggleNoteTarget(opt.id)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Contextual Options for Keep Effects Only (Selective Note & Attribute Removal) */}
      {organizeConfig.action === 'keep_effects_only' && (
        <div className="org-subpanel">
          <div className="field-label-row">
            <span className="field-label">
              <Filter size={12} />
              <span>清除范围</span>
            </span>
            <div className="mini-segment" role="group">
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  organizeConfig.keepEffectsScope === 'all' ? 'active' : ''
                }`}
                onClick={() => {
                  if (organizeConfig.keepEffectsScope !== 'all') playTap();
                  onOrganizeChange({ keepEffectsScope: 'all' });
                }}
              >
                全部音符
              </button>
              <button
                type="button"
                className={`mini-seg-btn seg-cyan ${
                  organizeConfig.keepEffectsScope === 'selected' ? 'active' : ''
                }`}
                onClick={() => {
                  if (organizeConfig.keepEffectsScope !== 'selected') playTap();
                  onOrganizeChange({ keepEffectsScope: 'selected' });
                }}
              >
                指定清除
              </button>
            </div>
          </div>

          {organizeConfig.keepEffectsScope === 'selected' && (
            <>
              <div className="field-group">
                <div className="field-label-row">
                  <span className="field-label">音符类型</span>
                </div>
                <div className="org-target-grid">
                  {ORGANIZE_NOTE_CATEGORY_OPTIONS.map((opt) => {
                    const active = organizeConfig.removeNoteCategories.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`quick-target-btn ${active ? 'active' : ''}`}
                        aria-pressed={active}
                        title={
                          opt.id === 'star'
                            ? '单选 Star 时将完整星星 1-5[1:1] 转为无头星星 1?-5[1:1]，并清除独立星星头 1$/1$$'
                            : opt.id === 'slide'
                            ? '单选 Slide 时将完整星星 1-5[1:1] 转为旋转星星头 1$$，并直接清除无头星星'
                            : undefined
                        }
                        onClick={() => toggleRemoveNoteCat(opt.id)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field-group org-target-sub">
                <div className="field-label-row">
                  <span className="field-label">属性组合筛选</span>
                </div>
                <div className="org-target-grid">
                  {ORGANIZE_NOTE_ATTR_OPTIONS.map((opt) => {
                    const active = organizeConfig.removeNoteAttrs.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`quick-target-btn ${active ? 'active' : ''}`}
                        aria-pressed={active}
                        onClick={() => toggleRemoveNoteAttr(opt.id)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Contextual Options for Format Chart */}
      {organizeConfig.action === 'format_chart' && (
        <div className="org-subpanel">
          <label
            className="preserve-check"
            title={'将段中出现的 {分音} 换行到新行段首，\n并将非分音开头的续行合并回上一行；\n单行音符流（@开头）需要拆行时自动转为 @* ... *@ 多行流。'}
          >
            <input
              type="checkbox"
              checked={organizeConfig.moveDivToLineStart}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onOrganizeChange({ moveDivToLineStart: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {organizeConfig.moveDivToLineStart && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">移动分音符号至段首</span>
          </label>

          <label
            className="preserve-check"
            title={'清除谱面中的全部单行注释（||...）与块级注释（|*...|*），\n纯注释行将被自动移除，不影响正常音符与特效。'}
          >
            <input
              type="checkbox"
              checked={organizeConfig.stripComments}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onOrganizeChange({ stripComments: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {organizeConfig.stripComments && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">清除注释</span>
          </label>

          {/* Clear Inheritance ("清空继承") */}
          <label
            className="preserve-check"
            title={'清除谱面中的 ~[...] 与简写继承标记；\n勾选后可选择清空全部继承或分别清除贴图、星星轨迹、Touch 偏移等指定类型。'}
          >
            <input
              type="checkbox"
              checked={organizeConfig.clearInheritance}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onOrganizeChange({ clearInheritance: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {organizeConfig.clearInheritance && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">清空继承</span>
          </label>

          {organizeConfig.clearInheritance && (
            <div className="aq-slide-subchecks">
              <div className="quick-target-grid" role="group" aria-label="选择要清空的继承类型">
                <button
                  type="button"
                  className={`quick-target-btn global-btn ${
                    organizeConfig.clearInheritanceTypes.length === 0 ? 'active' : ''
                  }`}
                  aria-pressed={organizeConfig.clearInheritanceTypes.length === 0}
                  onClick={() => {
                    playTap();
                    onOrganizeChange({ clearInheritanceTypes: [] });
                  }}
                >
                  全部继承
                </button>
                {ORGANIZE_INHERITANCE_KIND_OPTIONS.map((opt) => {
                  const active = organizeConfig.clearInheritanceTypes.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`quick-target-btn ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      title={opt.hint}
                      onClick={() => {
                        playTap();
                        const next: InheritanceClearKind[] = active
                          ? organizeConfig.clearInheritanceTypes.filter((k) => k !== opt.id)
                          : [...organizeConfig.clearInheritanceTypes, opt.id];
                        onOrganizeChange({ clearInheritanceTypes: next });
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Simplify / Approximate SV ("整理（近似）SV") */}
          <label
            className="preserve-check"
            title={
              '在音符位置误差不超过容忍度的前提下，以字数最少为目标自动近似 SV：\n• 短时值 SV 过渡函数合并为定值 SV\n• 密集采样 SV 拟合为更短的 Alpha 过渡函数\n• 自动降低冗余小数精度、删除重复 SV 并压缩空槽分音\n• 0% 仅执行无损精简；所有音符击打时机保持不变'
            }
          >
            <input
              type="checkbox"
              checked={organizeConfig.simplifySv}
              onChange={(e) => {
                const next = e.target.checked;
                playToggle(next);
                onOrganizeChange({ simplifySv: next });
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {organizeConfig.simplifySv && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">整理（近似）SV</span>
          </label>

          {organizeConfig.simplifySv && (
            <div className="org-bpm-details org-sv-simplify-box">
              <div className="org-sv-tol-head">
                <label
                  className="field-label org-sv-tol-label"
                  htmlFor="input-org-sv-tol"
                  title="允许音符偏离原位置的最大百分比（以 SPAWN→DESTROY 轨道总长 3.575 为 100% 基准；0% 仅无损整理）"
                >
                  允许误差
                </label>
                <div className="org-sv-tol-input-wrap">
                  <NumericInput
                    id="input-org-sv-tol"
                    className="dark-input org-sv-tol-num"
                    value={organizeConfig.svSimplifyTolerancePct}
                    mode="decimal"
                    allowNegative={false}
                    min={0}
                    max={100}
                    fallback={2}
                    onCommit={(svSimplifyTolerancePct) =>
                      onOrganizeChange({ svSimplifyTolerancePct })
                    }
                  />
                  <span className="wrap-affix">%</span>
                </div>
              </div>
              <input
                type="range"
                className="settings-volume-slider org-sv-tol-slider"
                min={0}
                max={100}
                step={0.5}
                value={Math.max(0, Math.min(100, organizeConfig.svSimplifyTolerancePct))}
                aria-label="允许误差百分比"
                onChange={(e) =>
                  onOrganizeChange({ svSimplifyTolerancePct: Number(e.target.value) })
                }
              />
              <div className="preset-group org-sv-tol-presets" role="group" aria-label="快捷误差档位">
                {SV_TOLERANCE_PRESETS.map((pct) => {
                  const active = Math.abs(organizeConfig.svSimplifyTolerancePct - pct) < 1e-6;
                  return (
                    <button
                      key={pct}
                      type="button"
                      className={`preset-btn preset-btn-sm ${active ? 'active' : ''}`}
                      onClick={() => {
                        playTap();
                        onOrganizeChange({ svSimplifyTolerancePct: pct });
                      }}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* High-Division Approximation */}
          <div
            className="wrap-inline-input org-approx-row"
            title={'寻找谱面中超过所填分音的片段并自动合并或近似至该分音以下，\n尽量保持音符落点并统计最大偏移；留空则不启用。'}
          >
            <span className="wrap-affix">过高分音近似至</span>
            <NumericInput
              id="input-org-approx-div"
              className="dark-input wrap-num-input aq-hold-beat-input"
              value={organizeConfig.maxApproxDiv}
              mode="integer"
              allowNegative={false}
              min={0}
              max={8192}
              emptyAsZero
              placeholder="—"
              onCommit={(maxApproxDiv) => onOrganizeChange({ maxApproxDiv })}
            />
            <span className="wrap-affix">以下</span>
          </div>

          {/* BPM Transform (Double / Half / Arbitrary BPM) */}
          <div className="field-group org-bpm-sub">
            <div className="field-label-row">
              <span
                className="field-label"
                title="在不改变原谱音符实际击打时刻与时值的前提下转换 BPM（受最大分音约束）"
              >
                BPM 转换
              </span>
            </div>
            <div className="org-bpm-mode-grid" role="radiogroup" aria-label="BPM 转换模式">
              {(
                [
                  { id: 'none', label: '不改变' },
                  { id: 'double', label: 'BPM 翻倍' },
                  { id: 'half', label: 'BPM 减半' },
                  { id: 'custom', label: '任意 BPM' },
                ] as ReadonlyArray<{ id: ChartBpmTransformMode; label: string }>
              ).map((m) => {
                const active = organizeConfig.bpmTransformMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`quick-target-btn ${active ? 'active' : ''}`}
                    onClick={() => {
                      if (!active) playTap();
                      onOrganizeChange({ bpmTransformMode: m.id });
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {organizeConfig.bpmTransformMode !== 'none' && (
              <div className="org-bpm-details">
                {organizeConfig.bpmTransformMode === 'custom' && (
                  <div className="field-group">
                    <label className="field-label" htmlFor="input-org-target-bpm">
                      目标 BPM
                    </label>
                    <NumericInput
                      id="input-org-target-bpm"
                      className="dark-input"
                      value={organizeConfig.bpmTargetValue}
                      mode="decimal"
                      allowNegative={false}
                      min={1}
                      max={9999}
                      fallback={120}
                      onCommit={(bpmTargetValue) => onOrganizeChange({ bpmTargetValue })}
                    />
                  </div>
                )}

                <div className="org-bpm-subchecks">
                  <label
                    className="preserve-check"
                    title="开启后按新 BPM 换算 Hold、TouchHold、噪域与 Slide 的时值，使其实际持续时长与原谱一致；关闭时不修改其时值"
                  >
                    <input
                      type="checkbox"
                      checked={organizeConfig.bpmAdjustDurations}
                      onChange={(e) => {
                        playToggle(e.target.checked);
                        onOrganizeChange({ bpmAdjustDurations: e.target.checked });
                      }}
                    />
                    <span className="preserve-check-box" aria-hidden="true">
                      {organizeConfig.bpmAdjustDurations && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="preserve-check-label">同步修改 Hold / TouchHold / Slide 时值</span>
                  </label>

                  <label
                    className="preserve-check"
                    title="开启后保留星星（Slide）原始启动拍等待时间，避免改 BPM 后星星提前或延后出发；关闭时不修改启动拍"
                  >
                    <input
                      type="checkbox"
                      checked={organizeConfig.bpmAdjustSlideWait}
                      onChange={(e) => {
                        playToggle(e.target.checked);
                        onOrganizeChange({ bpmAdjustSlideWait: e.target.checked });
                      }}
                    />
                    <span className="preserve-check-box" aria-hidden="true">
                      {organizeConfig.bpmAdjustSlideWait && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="preserve-check-label">同步修改星星启动拍</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Per-Line Wrap Settings (preserves existing line breaks; applies independently per line) */}
          <div className="field-group org-wrap-sub">
            <div className="field-label-row">
              <span
                className="field-label"
                title="不改变原谱面已有的换行，仅对每一行分别应用按槽位或按字数换行"
              >
                换行
              </span>
              <div className="mini-segment" role="group" aria-label="整理谱面换行方式">
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    organizeConfig.wrapMode === 'items' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (organizeConfig.wrapMode !== 'items') playTap();
                    onOrganizeChange({ wrapMode: 'items' });
                  }}
                >
                  按槽位换行
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    organizeConfig.wrapMode === 'chars' ? 'active' : ''
                  }`}
                  onClick={() => {
                    if (organizeConfig.wrapMode !== 'chars') playTap();
                    onOrganizeChange({ wrapMode: 'chars' });
                  }}
                >
                  按字数换行
                </button>
              </div>
            </div>

            {organizeConfig.wrapMode === 'items' ? (
              <div className="wrap-row">
                <div className="wrap-inline-input">
                  <span className="wrap-affix">每</span>
                  <NumericInput
                    id="input-org-wrap-items"
                    className="dark-input wrap-num-input"
                    value={organizeConfig.wrapEvery}
                    mode="integer"
                    allowNegative={false}
                    emptyAsZero
                    placeholder="—"
                    onCommit={(wrapEvery) => onOrganizeChange({ wrapEvery })}
                  />
                  <span className="wrap-affix">槽换行</span>
                </div>
                <div className="preset-group" role="group">
                  {WRAP_PRESETS.map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={`preset-btn preset-btn-sm ${
                        organizeConfig.wrapEvery === w ? 'active' : ''
                      }`}
                      onClick={() => {
                        playTap();
                        onOrganizeChange({
                          wrapEvery: organizeConfig.wrapEvery === w ? 0 : w,
                        });
                      }}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="wrap-row">
                <div className="wrap-inline-input">
                  <span className="wrap-affix">每</span>
                  <NumericInput
                    id="input-org-wrap-chars"
                    className="dark-input wrap-num-input wrap-chars-input"
                    value={organizeConfig.wrapChars}
                    mode="integer"
                    allowNegative={false}
                    emptyAsZero
                    placeholder="—"
                    onCommit={(wrapChars) => onOrganizeChange({ wrapChars })}
                  />
                  <span className="wrap-affix">字符换行</span>
                </div>
                <label className="preserve-check" title="按字数换行时不截断单个逗号项">
                  <input
                    type="checkbox"
                    checked={organizeConfig.wrapPreserveItems}
                    onChange={(e) => {
                      const next = e.target.checked;
                      playToggle(next);
                      onOrganizeChange({ wrapPreserveItems: next });
                    }}
                  />
                  <span className="preserve-check-box" aria-hidden="true">
                    {organizeConfig.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="preserve-check-label">保留完整项</span>
                </label>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Generate CTA */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={onGenerate}
        >
          <Wand2 size={15} strokeWidth={2.4} />
          <span>执行整理</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>
      {alphaAssist.popoverNode}
    </>
  );
};
