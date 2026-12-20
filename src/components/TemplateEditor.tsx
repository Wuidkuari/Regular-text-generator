import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import {
  TemplatePart,
  VariableMeta,
  normalizeTemplate,
} from '../core/generator';
import {
  AlphaAnalysisReport,
  AlphaCompletionItem,
  AlphaSyntaxHint,
  analyzeAlphaAtCaret,
  computeAlphaCharColors,
} from '../core/alphaSyntax';
import { UI_TEXT } from '../config/uiText';
import { playSoftDelete, playTap, playTokenInsert } from '../utils/sound';

interface TemplateEditorProps {
  value: TemplatePart[];
  /** Active variables shown as toolbar insert buttons */
  variables: VariableMeta[];
  /** All variables including normal-mode atomic RRGGBB tokens for DOM rendering/preservation */
  allVariables?: VariableMeta[];
  alphaMode: boolean;
  alphaReport: AlphaAnalysisReport | null;
  onChange: (next: TemplatePart[]) => void;
}

function serializeKey(parts: TemplatePart[], metaMap: Map<string, VariableMeta>): string {
  return JSON.stringify(
    normalizeTemplate(parts).map((p) => {
      if (p.kind === 'text') return ['t', p.value];
      const meta = metaMap.get(p.varId);
      return ['v', p.varId, meta?.name ?? p.varId, meta?.colorClass ?? ''];
    })
  );
}

function createTokenSpanElement(meta: VariableMeta, animate = false): HTMLSpanElement {
  const span = document.createElement('span');
  span.setAttribute('contenteditable', 'false');
  span.setAttribute('data-var-id', meta.id);
  span.className = animate
    ? `tpl-token ${meta.colorClass} token-pop`
    : `tpl-token ${meta.colorClass}`;
  span.textContent = meta.name;
  return span;
}

function parseDomToTemplate(
  root: HTMLElement,
  validIds: Set<string>
): TemplatePart[] {
  const parts: TemplatePart[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = (node.textContent ?? '')
        .replace(/\u200B/g, '')
        .replace(/\u00A0/g, ' ')
        .replace(/[\r\n]/g, '');
      if (raw.length > 0) {
        parts.push({ kind: 'text', value: raw });
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    const varId = el.getAttribute('data-var-id');
    if (varId && validIds.has(varId)) {
      parts.push({ kind: 'token', varId });
      return;
    }

    if (el.tagName === 'BR') return;

    el.childNodes.forEach((child) => walk(child));
  };

  root.childNodes.forEach((child) => walk(child));
  return normalizeTemplate(parts);
}

function getTextBeforeCaret(root: HTMLElement): string | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;

  const pre = document.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.endContainer, range.endOffset);

  const frag = pre.cloneContents();
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? '').replace(/\u00A0/g, ' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.getAttribute('data-var-id')) {
      out += '1';
      return;
    }
    el.childNodes.forEach((c) => walk(c));
  };
  frag.childNodes.forEach((c) => walk(c));
  return out;
}

function getTextAfterCaretInTag(root: HTMLElement): string {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return '';
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return '';

  const post = document.createRange();
  post.selectNodeContents(root);
  post.setStart(range.endContainer, range.endOffset);

  const frag = post.cloneContents();
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? '').replace(/\u00A0/g, ' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.getAttribute('data-var-id')) {
      out += '1';
      return;
    }
    el.childNodes.forEach((c) => walk(c));
  };
  frag.childNodes.forEach((c) => walk(c));

  // Stop at the start of the next `<` tag or a slot-separating newline
  const nextOpen = out.indexOf('<');
  return nextOpen === -1 ? out : out.slice(0, nextOpen);
}

function getCaretViewportRect(root: HTMLElement): { x: number; y: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;

  const collapsed = range.cloneRange();
  collapsed.collapse(false);

  const rects = collapsed.getClientRects();
  if (rects.length > 0) {
    const r = rects[rects.length - 1];
    if (r.left !== 0 || r.top !== 0) {
      return { x: r.right, y: r.bottom };
    }
  }

  const fallback = collapsed.getBoundingClientRect();
  if (fallback.left !== 0 || fallback.top !== 0) {
    return { x: fallback.right, y: fallback.bottom };
  }

  // Fallback to editor top-left inner padding
  const box = root.getBoundingClientRect();
  return { x: box.left + 16, y: box.top + 28 };
}

export const TemplateEditor: React.FC<TemplateEditorProps> = ({
  value,
  variables,
  allVariables,
  alphaMode,
  alphaReport,
  onChange,
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const lastSyncedKeyRef = useRef<string>('');

  const effectiveAllVars = allVariables ?? variables;
  const metaMap = useMemo(
    () => new Map(effectiveAllVars.map((v) => [v.id, v])),
    [effectiveAllVars]
  );
  const validIds = useMemo(
    () => new Set(effectiveAllVars.map((v) => v.id)),
    [effectiveAllVars]
  );

  const [isFocused, setIsFocused] = useState(false);
  const [completions, setCompletions] = useState<AlphaCompletionItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [activeHint, setActiveHint] = useState<AlphaSyntaxHint | null>(null);
  const [caretPos, setCaretPos] = useState<{ x: number; y: number } | null>(null);

  const closeAssist = () => {
    setCompletions([]);
    setActiveHint(null);
    setSelectedIdx(0);
    setCaretPos(null);
  };

  useEffect(() => {
    if (!alphaMode) {
      closeAssist();
    }
  }, [alphaMode]);

  // Sync DOM only when external template or variable display names change
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const incomingKey = serializeKey(value, metaMap);
    if (incomingKey === lastSyncedKeyRef.current) return;

    el.innerHTML = '';
    for (const part of value) {
      if (part.kind === 'text') {
        el.appendChild(document.createTextNode(part.value));
      } else {
        const meta = metaMap.get(part.varId);
        if (meta) {
          el.appendChild(createTokenSpanElement(meta));
        }
      }
    }
    lastSyncedKeyRef.current = incomingKey;
  }, [value, metaMap]);

  const refreshAlphaAssist = (focusedOverride?: boolean) => {
    const focused = focusedOverride ?? isFocused;
    if (!alphaMode || !focused || !editorRef.current) {
      closeAssist();
      return;
    }
    const before = getTextBeforeCaret(editorRef.current);
    if (before === null) {
      closeAssist();
      return;
    }
    const analysis = analyzeAlphaAtCaret(before);
    if (!analysis.hint && analysis.completions.length === 0) {
      closeAssist();
      return;
    }
    const pos = getCaretViewportRect(editorRef.current);
    setCaretPos(pos);
    setCompletions(analysis.completions);
    setActiveHint(analysis.hint);
    setSelectedIdx(0);
  };

  const syncBackdropScroll = () => {
    if (editorRef.current && backdropRef.current) {
      backdropRef.current.scrollTop = editorRef.current.scrollTop;
      backdropRef.current.scrollLeft = editorRef.current.scrollLeft;
    }
  };

  useLayoutEffect(() => {
    if (alphaMode) syncBackdropScroll();
  }, [value, alphaMode]);

  // MajdataViewAlpha SimaiColorizer mirror backdrop when alphaMode is ON
  const alphaBackdropNodes = useMemo<React.ReactNode>(() => {
    if (!alphaMode) return null;
    const normalized = normalizeTemplate(value);
    if (normalized.length === 0) return null;

    // Build flat text replacing each variable token with a single sentinel char so `<SV*tap=x>` is colored as a whole known command!
    let flat = '';
    const partOffsets: Array<{ start: number; end: number }> = [];
    for (const part of normalized) {
      const start = flat.length;
      if (part.kind === 'text') {
        flat += part.value;
      } else {
        flat += '\uE002';
      }
      partOffsets.push({ start, end: flat.length });
    }

    const colors = computeAlphaCharColors(flat);
    const nodes: React.ReactNode[] = [];

    normalized.forEach((part, pIdx) => {
      if (part.kind === 'token') {
        const meta = metaMap.get(part.varId);
        if (meta) {
          nodes.push(
            <span key={`tok-${pIdx}`} className={`tpl-token ${meta.colorClass}`}>
              {meta.name}
            </span>
          );
        }
        return;
      }

      const { start } = partOffsets[pIdx];
      const txt = part.value;
      let runStart = 0;
      while (runStart < txt.length) {
        const kind = colors[start + runStart];
        let runEnd = runStart + 1;
        while (runEnd < txt.length && colors[start + runEnd] === kind) {
          runEnd++;
        }
        const slice = txt.slice(runStart, runEnd);
        if (kind === 'plain') {
          nodes.push(<React.Fragment key={`t-${pIdx}-${runStart}`}>{slice}</React.Fragment>);
        } else {
          nodes.push(
            <span key={`t-${pIdx}-${runStart}`} className={`alpha-syn-${kind}`}>
              {slice}
            </span>
          );
        }
        runStart = runEnd;
      }
    });

    return nodes;
  }, [alphaMode, value, metaMap]);

  const emitChange = (focusedOverride?: boolean) => {
    const el = editorRef.current;
    if (!el) return;
    const parsed = parseDomToTemplate(el, validIds);
    lastSyncedKeyRef.current = serializeKey(parsed, metaMap);
    onChange(parsed);
    refreshAlphaAssist(focusedOverride);
    syncBackdropScroll();
  };

  const saveSelection = (focusedOverride?: boolean) => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
    refreshAlphaAssist(focusedOverride);
  };

  const insertToken = (meta: VariableMeta) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    setIsFocused(true);

    const sel = window.getSelection();
    if (!sel) return;

    let range: Range;
    if (sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      range = sel.getRangeAt(0);
    } else if (
      savedRangeRef.current &&
      el.contains(savedRangeRef.current.commonAncestorContainer)
    ) {
      range = savedRangeRef.current.cloneRange();
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    range.deleteContents();
    const span = createTokenSpanElement(meta, true);
    range.insertNode(span);
    playTokenInsert();

    const afterRange = document.createRange();
    afterRange.setStartAfter(span);
    afterRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(afterRange);
    savedRangeRef.current = afterRange.cloneRange();

    emitChange(true);
  };

  const applyCompletion = (item: AlphaCompletionItem) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    setIsFocused(true);
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    if (!el.contains(range.endContainer)) return;

    const tagTail = getTextAfterCaretInTag(el);
    const hasClosingAngle = tagTail.includes('>');

    // Compute exact text to insert and caret offset within inserted text,
    // avoiding duplicate `*`, `=`, `)` or `>` when already present after caret.
    let insertStr = item.insertText;
    let caretDeltaFromStart = insertStr.length;
    let consumeAfterCount = 0;

    if (item.kind === 'command') {
      const baseCmd = item.insertText.replace(/\*$/, '');
      const hasImmediateStar = tagTail.startsWith('*');
      if (hasImmediateStar) {
        consumeAfterCount = 1; // absorb existing `*` cleanly
        insertStr = hasClosingAngle ? `${baseCmd}*` : `${baseCmd}*>`;
        caretDeltaFromStart = baseCmd.length + 1;
      } else {
        insertStr = hasClosingAngle ? `${baseCmd}*` : `${baseCmd}*>`;
        caretDeltaFromStart = baseCmd.length + 1;
      }
    } else if (item.kind === 'target') {
      const baseTarget = item.insertText.replace(/=$/, '');
      const hasImmediateEq = tagTail.startsWith('=');
      if (hasImmediateEq) {
        consumeAfterCount = 1;
        insertStr = hasClosingAngle ? `${baseTarget}=` : `${baseTarget}=>`;
        caretDeltaFromStart = baseTarget.length + 1;
      } else {
        insertStr = hasClosingAngle ? `${baseTarget}=` : `${baseTarget}=>`;
        caretDeltaFromStart = baseTarget.length + 1;
      }
    } else if (item.kind === 'keyword') {
      if (item.insertText.startsWith('(')) {
        const hasRParen = tagTail.includes(')');
        if (!hasRParen && !hasClosingAngle) {
          insertStr = `${item.insertText})>`;
          caretDeltaFromStart = item.insertText.length;
        } else if (!hasRParen) {
          insertStr = `${item.insertText})`;
          caretDeltaFromStart = item.insertText.length;
        }
      } else if (!hasClosingAngle) {
        insertStr = `${item.insertText}>`;
        caretDeltaFromStart = item.insertText.length;
      }
    }

    if (range.endContainer.nodeType === Node.TEXT_NODE) {
      const textNode = range.endContainer as Text;
      const endOffset = range.endOffset;
      const startOffset = Math.max(0, endOffset - item.replaceLen);
      const cur = textNode.data;
      const actualConsume = Math.min(consumeAfterCount, cur.length - endOffset);
      textNode.data =
        cur.slice(0, startOffset) + insertStr + cur.slice(endOffset + actualConsume);
      const nextCaret = startOffset + caretDeltaFromStart;
      const newRange = document.createRange();
      newRange.setStart(textNode, nextCaret);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
      savedRangeRef.current = newRange.cloneRange();
    } else {
      range.deleteContents();
      const textNode = document.createTextNode(insertStr);
      range.insertNode(textNode);
      const newRange = document.createRange();
      newRange.setStart(textNode, caretDeltaFromStart);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
      savedRangeRef.current = newRange.cloneRange();
    }

    playTokenInsert();
    emitChange(true);
  };

  const handleClear = () => {
    const el = editorRef.current;
    if (el) {
      el.innerHTML = '';
      el.focus();
    }
    playSoftDelete();
    closeAssist();
    lastSyncedKeyRef.current = serializeKey([], metaMap);
    onChange([]);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const plain = e.clipboardData
      .getData('text/plain')
      .replace(/\u00A0/g, ' ')
      .replace(/[\r\n]+/g, '');
    if (!plain) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(plain);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    emitChange(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      return;
    }

    // Restrict Tab strictly to Alpha completion inside template editor;
    // when nothing can be completed, stay focused and do nothing (never jump to other UI).
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      if (alphaMode && completions.length > 0) {
        const chosen = completions[selectedIdx] ?? completions[0];
        if (chosen) applyCompletion(chosen);
      }
      return;
    }

    if (alphaMode && completions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        playTap();
        setSelectedIdx((i) => (i + 1) % completions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        playTap();
        setSelectedIdx((i) => (i - 1 + completions.length) % completions.length);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = completions[selectedIdx] ?? completions[0];
        if (chosen) applyCompletion(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAssist();
        return;
      }
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      return;
    }
  };

  // Clamp fixed caret-anchored popover within viewport (rendered via Portal to document.body)
  const popoverStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!caretPos) return undefined;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 860;
    const popW = Math.min(316, vw - 24);
    const left = Math.max(12, Math.min(vw - popW - 12, caretPos.x + 6));
    const top = Math.max(12, Math.min(vh - 220, caretPos.y + 6));
    return { left, top, width: popW };
  }, [caretPos]);

  const showPopover =
    alphaMode && isFocused && caretPos && (activeHint !== null || completions.length > 0);

  const primaryError = alphaReport?.issues.find((i) => i.severity === 'error');
  const markerPosWarn = alphaReport?.issues.find((i) => i.code === 'marker_position');
  const nestedFuncWarn = alphaReport?.issues.find((i) => i.code === 'nested_func');
  const overlapWarn = alphaReport?.issues.find((i) => i.code === 'overlap');
  const boundsWarn = alphaReport?.issues.find((i) => i.code === 'bounds');

  return (
    <div className="template-editor-wrap">
      <div className="token-toolbar">
        <div className="token-btn-group">
          {variables.map((meta) => (
            <button
              key={meta.id}
              type="button"
              className={`token-insert-btn ${meta.colorClass}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertToken(meta)}
            >
              <span className="token-insert-key">插入{meta.name}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="token-clear-btn"
          title={UI_TEXT.config.clearTemplateTitle}
          onClick={handleClear}
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div className="template-surface-anchor">
        {alphaMode && (
          <div
            ref={backdropRef}
            className="token-editor-surface token-editor-backdrop alpha-active"
            aria-hidden="true"
          >
            {alphaBackdropNodes}
          </div>
        )}
        <div
          ref={editorRef}
          className={`token-editor-surface ${alphaMode ? 'alpha-active alpha-colored' : ''}`}
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          role="textbox"
          aria-multiline="false"
          aria-label={UI_TEXT.config.templateLabel}
          data-placeholder={UI_TEXT.config.templatePlaceholder}
          onInput={() => emitChange(true)}
          onScroll={syncBackdropScroll}
          onKeyUp={() => saveSelection(true)}
          onMouseUp={() => saveSelection(true)}
          onFocus={() => {
            setIsFocused(true);
            refreshAlphaAssist(true);
          }}
          onBlur={() => {
            setIsFocused(false);
            closeAssist();
          }}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
        />
      </div>

      {/* Caret-anchored floating Alpha hint + autocomplete (portaled to document.body so never offset or clipped) */}
      {showPopover &&
        popoverStyle &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="alpha-caret-popover" style={popoverStyle}>
            {activeHint && (
              <div className="alpha-hint-card" role="status">
                <div className="alpha-hint-sig">
                  <span className="alpha-sig-cmd">&lt;{activeHint.command.name}*</span>
                  {activeHint.command.syntaxKind !== 'note' ? (
                    <>
                      <span className="alpha-sig-paren">(</span>
                      {activeHint.command.displayParams.map((p, idx) => (
                        <React.Fragment key={p}>
                          <span
                            className={
                              activeHint.inTuple && idx === activeHint.activeParamIndex
                                ? 'alpha-param-active'
                                : 'alpha-param'
                            }
                          >
                            {p}
                          </span>
                          {idx < activeHint.command.displayParams.length - 1 && (
                            <span className="alpha-sig-sep">, </span>
                          )}
                        </React.Fragment>
                      ))}
                      <span className="alpha-sig-paren">)&gt;</span>
                    </>
                  ) : (
                    <>
                      <span className="alpha-param-active">
                        {activeHint.command.displayParams[0]}
                      </span>
                      <span className="alpha-sig-paren">&gt;</span>
                    </>
                  )}
                </div>
                <div className="alpha-hint-desc">{activeHint.command.summary}</div>
                {activeHint.command.examples.length > 0 && (
                  <div className="alpha-hint-examples">
                    {activeHint.command.examples.slice(0, 3).map((ex) => (
                      <code key={ex} className="alpha-ex-code">
                        {ex}
                      </code>
                    ))}
                  </div>
                )}
              </div>
            )}

            {completions.length > 0 && (
              <div
                className="alpha-autocomplete-menu"
                role="listbox"
                aria-label="Alpha 语法补全"
              >
                {completions.map((item, idx) => (
                  <button
                    key={`${item.kind}-${item.label}`}
                    type="button"
                    role="option"
                    aria-selected={idx === selectedIdx}
                    className={`alpha-ac-item ${idx === selectedIdx ? 'selected' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyCompletion(item);
                    }}
                    onMouseEnter={() => setSelectedIdx(idx)}
                  >
                    <span
                      className={`alpha-ac-kind kind-${item.kind} ${
                        item.category === '音符'
                          ? 'cat-note'
                          : item.category === '显示'
                          ? 'cat-display'
                          : item.category === '滤镜'
                          ? 'cat-filter'
                          : item.category === '媒体'
                          ? 'cat-media'
                          : ''
                      }`}
                    >
                      {item.kind === 'command'
                        ? item.category ?? 'CMD'
                        : item.kind === 'target'
                        ? '对象'
                        : '关键字'}
                    </span>
                    <span className="alpha-ac-label">{item.label}</span>
                    <span className="alpha-ac-detail">{item.detail}</span>
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Alpha Template Syntax & Overlap Diagnostics (normal multi-line wrapping, no fold button) */}
      {alphaMode && alphaReport && (
        <div className="alpha-diag-stack">
          {primaryError ? (
            <div className="alpha-diag-pill err wrap-normal">
              <span className="alpha-diag-icon" aria-hidden="true">
                <AlertCircle size={12} />
              </span>
              <span className="alpha-diag-wrap-text">{primaryError.message}</span>
            </div>
          ) : alphaReport.foundCommands.length > 0 ? (
            <div className="alpha-diag-pill ok wrap-normal">
              <span className="alpha-diag-icon" aria-hidden="true">
                <CheckCircle2 size={12} />
              </span>
              <span className="alpha-diag-wrap-text">
                Alpha 语法通过 · {alphaReport.foundCommands.join(', ')}
              </span>
            </div>
          ) : null}

          {!primaryError && markerPosWarn && (
            <div className="alpha-diag-pill warn wrap-normal">
              <span className="alpha-diag-icon" aria-hidden="true">
                <AlertTriangle size={12} />
              </span>
              <span className="alpha-diag-wrap-text">{markerPosWarn.message}</span>
            </div>
          )}

          {!primaryError && nestedFuncWarn && (
            <div className="alpha-diag-pill warn wrap-normal">
              <span className="alpha-diag-icon" aria-hidden="true">
                <AlertTriangle size={12} />
              </span>
              <span className="alpha-diag-wrap-text">{nestedFuncWarn.message}</span>
            </div>
          )}

          {overlapWarn && (
            <div className="alpha-diag-pill warn wrap-normal">
              <span className="alpha-diag-icon" aria-hidden="true">
                <AlertTriangle size={12} />
              </span>
              <span className="alpha-diag-wrap-text">{overlapWarn.message}</span>
            </div>
          )}

          {!primaryError && boundsWarn && (
            <div className="alpha-diag-pill warn wrap-normal">
              <span className="alpha-diag-icon" aria-hidden="true">
                <AlertTriangle size={12} />
              </span>
              <span className="alpha-diag-wrap-text">{boundsWarn.message}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
