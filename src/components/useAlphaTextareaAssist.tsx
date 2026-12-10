import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlphaCompletionItem,
  AlphaSyntaxHint,
  analyzeAlphaAtCaret,
} from '../core/alphaSyntax';
import { playTap, playTokenInsert } from '../utils/sound';

const MIRROR_STYLE_PROPS = [
  'boxSizing',
  'width',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'fontSize',
  'lineHeight',
  'fontFamily',
  'letterSpacing',
  'wordSpacing',
  'textTransform',
  'textIndent',
  'tabSize',
  'whiteSpace',
  'wordWrap',
  'overflowWrap',
] as const;

function getTextareaCaretViewportPos(ta: HTMLTextAreaElement): { x: number; y: number } {
  const rect = ta.getBoundingClientRect();
  const pos = ta.selectionEnd ?? 0;
  try {
    const cs = window.getComputedStyle(ta);
    const mirror = document.createElement('div');
    mirror.style.position = 'fixed';
    mirror.style.visibility = 'hidden';
    mirror.style.pointerEvents = 'none';
    mirror.style.top = '-9999px';
    mirror.style.left = '-9999px';
    mirror.style.overflow = 'hidden';
    for (const prop of MIRROR_STYLE_PROPS) {
      (mirror.style as unknown as Record<string, string>)[prop] = cs[prop];
    }
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.wordWrap = 'break-word';
    mirror.textContent = ta.value.slice(0, pos);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const mRect = mirror.getBoundingClientRect();
    const sRect = marker.getBoundingClientRect();
    const relX = sRect.left - mRect.left - ta.scrollLeft;
    const relY = sRect.bottom - mRect.top - ta.scrollTop;
    document.body.removeChild(mirror);
    return {
      x: Math.max(rect.left + 8, Math.min(rect.right - 8, rect.left + relX)),
      y: Math.max(rect.top + 16, Math.min(rect.bottom, rect.top + relY)),
    };
  } catch {
    return { x: rect.left + 16, y: rect.top + 28 };
  }
}

export interface UseAlphaTextareaAssistOptions {
  enabled: boolean;
  value: string;
  onChange: (next: string) => void;
}

interface TextSnapshot {
  value: string;
  selStart: number;
  selEnd: number;
}

const MAX_UNDO_STACK = 120;

export function useAlphaTextareaAssist({
  enabled,
  value,
  onChange,
}: UseAlphaTextareaAssistOptions) {
  const activeTaRef = useRef<HTMLTextAreaElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [completions, setCompletions] = useState<AlphaCompletionItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [activeHint, setActiveHint] = useState<AlphaSyntaxHint | null>(null);
  const [caretPos, setCaretPos] = useState<{ x: number; y: number } | null>(null);

  // Explicit Undo/Redo stack so Ctrl+Z works reliably across BOTH manual typing AND Tab completions
  const undoRef = useRef<{
    stack: TextSnapshot[];
    index: number;
    lastEditTs: number;
  }>({
    stack: [{ value, selStart: value.length, selEnd: value.length }],
    index: 0,
    lastEditTs: 0,
  });
  const lastManagedValueRef = useRef<string>(value);

  useEffect(() => {
    if (value !== lastManagedValueRef.current) {
      lastManagedValueRef.current = value;
      undoRef.current = {
        stack: [{ value, selStart: value.length, selEnd: value.length }],
        index: 0,
        lastEditTs: 0,
      };
    }
  }, [value]);

  const pushUndoSnapshot = useCallback((snap: TextSnapshot, forceNewBoundary: boolean) => {
    const u = undoRef.current;
    const now = Date.now();
    const cur = u.stack[u.index];
    if (cur && cur.value === snap.value) {
      cur.selStart = snap.selStart;
      cur.selEnd = snap.selEnd;
      return;
    }
    const lenDiff = cur ? Math.abs(snap.value.length - cur.value.length) : 99;
    const canCoalesce =
      !forceNewBoundary &&
      u.index > 0 &&
      u.index === u.stack.length - 1 &&
      now - u.lastEditTs < 420 &&
      lenDiff <= 1;

    if (canCoalesce) {
      u.stack[u.index] = snap;
      u.lastEditTs = now;
      return;
    }

    const nextStack = u.stack.slice(0, u.index + 1);
    nextStack.push(snap);
    if (nextStack.length > MAX_UNDO_STACK) {
      nextStack.shift();
    }
    u.stack = nextStack;
    u.index = nextStack.length - 1;
    u.lastEditTs = forceNewBoundary ? 0 : now;
  }, []);

  const closeAssist = useCallback(() => {
    setCompletions([]);
    setActiveHint(null);
    setSelectedIdx(0);
    setCaretPos(null);
  }, []);

  useEffect(() => {
    if (!enabled) closeAssist();
  }, [enabled, closeAssist]);

  const refreshAssist = useCallback(
    (ta: HTMLTextAreaElement | null, textOverride?: string) => {
      if (!enabled || !ta) {
        closeAssist();
        return;
      }
      activeTaRef.current = ta;
      const src = textOverride ?? ta.value;
      const pos = ta.selectionEnd ?? 0;
      const before = src.slice(0, pos);
      const afterFull = src.slice(pos);
      const nextNl = afterFull.indexOf('\n');
      const afterLine = nextNl === -1 ? afterFull : afterFull.slice(0, nextNl);
      const nextOpen = afterLine.indexOf('<');
      const afterTag = nextOpen === -1 ? afterLine : afterLine.slice(0, nextOpen);

      const assist = analyzeAlphaAtCaret(before);
      const nextComps = assist.completions;
      const nextHint = assist.hint;
      setCompletions(nextComps);
      setActiveHint(nextHint);
      setSelectedIdx((idx) => (nextComps.length > 0 ? Math.min(idx, nextComps.length - 1) : 0));

      if (nextComps.length > 0 || nextHint !== null || afterTag.includes('>')) {
        if (nextComps.length > 0 || nextHint !== null) {
          setCaretPos(getTextareaCaretViewportPos(ta));
        } else {
          setCaretPos(null);
        }
      } else {
        setCaretPos(null);
      }
    },
    [enabled, closeAssist]
  );

  const applyCompletion = useCallback(
    (item: AlphaCompletionItem) => {
      const ta = activeTaRef.current;
      if (!ta) return;
      const cur = ta.value;
      const endOffset = ta.selectionEnd ?? cur.length;
      const startOffset = Math.max(0, endOffset - item.replaceLen);
      const afterFull = cur.slice(endOffset);
      const nextNl = afterFull.indexOf('\n');
      const afterLine = nextNl === -1 ? afterFull : afterFull.slice(0, nextNl);
      const nextOpen = afterLine.indexOf('<');
      const tagTail = nextOpen === -1 ? afterLine : afterLine.slice(0, nextOpen);
      const hasClosingAngle = tagTail.includes('>');

      let insertStr = item.insertText;
      let caretDeltaFromStart = item.insertText.length;
      let consumeAfterCount = 0;

      if (item.kind === 'command') {
        const baseCmd = item.insertText.replace(/\*$/, '');
        if (tagTail.startsWith('*')) consumeAfterCount = 1;
        insertStr = hasClosingAngle ? `${baseCmd}*` : `${baseCmd}*>`;
        caretDeltaFromStart = baseCmd.length + 1;
      } else if (item.kind === 'target') {
        const baseTarget = item.insertText.replace(/=$/, '');
        if (tagTail.startsWith('=')) consumeAfterCount = 1;
        insertStr = hasClosingAngle ? `${baseTarget}=` : `${baseTarget}=>`;
        caretDeltaFromStart = baseTarget.length + 1;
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

      const actualConsume = Math.min(consumeAfterCount, cur.length - endOffset);
      const nextValue =
        cur.slice(0, startOffset) + insertStr + cur.slice(endOffset + actualConsume);
      const nextCaret = startOffset + caretDeltaFromStart;

      // Record exact pre-completion & post-completion boundaries so Ctrl+Z undoes Tab cleanly
      pushUndoSnapshot(
        { value: cur, selStart: ta.selectionStart ?? endOffset, selEnd: endOffset },
        true
      );
      pushUndoSnapshot({ value: nextValue, selStart: nextCaret, selEnd: nextCaret }, true);
      lastManagedValueRef.current = nextValue;

      playTokenInsert();
      onChange(nextValue);
      requestAnimationFrame(() => {
        if (!activeTaRef.current) return;
        activeTaRef.current.focus();
        activeTaRef.current.setSelectionRange(nextCaret, nextCaret);
        refreshAssist(activeTaRef.current, nextValue);
      });
    },
    [onChange, refreshAssist, pushUndoSnapshot]
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      activeTaRef.current = ta;
      const nextVal = ta.value;
      const selStart = ta.selectionStart ?? nextVal.length;
      const selEnd = ta.selectionEnd ?? nextVal.length;
      pushUndoSnapshot({ value: nextVal, selStart, selEnd }, false);
      lastManagedValueRef.current = nextVal;
      onChange(nextVal);
      refreshAssist(ta, nextVal);
    },
    [onChange, refreshAssist, pushUndoSnapshot]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') return;

      // Reliable Undo (Ctrl+Z) & Redo (Ctrl+Y / Ctrl+Shift+Z) across typing & Tab completions
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' || lower === 'y') {
          const isRedo = lower === 'y' || e.shiftKey;
          const u = undoRef.current;
          e.preventDefault();
          e.stopPropagation();
          const targetIdx = isRedo ? u.index + 1 : u.index - 1;
          if (targetIdx >= 0 && targetIdx < u.stack.length) {
            u.index = targetIdx;
            u.lastEditTs = 0;
            const snap = u.stack[targetIdx];
            lastManagedValueRef.current = snap.value;
            const ta = e.currentTarget;
            activeTaRef.current = ta;
            onChange(snap.value);
            requestAnimationFrame(() => {
              ta.focus();
              const s = Math.max(0, Math.min(snap.value.length, snap.selStart));
              const end = Math.max(s, Math.min(snap.value.length, snap.selEnd));
              ta.setSelectionRange(s, end);
              refreshAssist(ta, snap.value);
            });
          }
          return;
        }
      }

      if (!enabled) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        if (completions.length > 0) {
          const chosen = completions[selectedIdx] ?? completions[0];
          if (chosen) applyCompletion(chosen);
        }
        return;
      }

      if (completions.length > 0) {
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
    },
    [enabled, completions, selectedIdx, applyCompletion, closeAssist]
  );

  const handleFocus = useCallback(
    (e: React.FocusEvent<HTMLTextAreaElement>) => {
      setIsFocused(true);
      refreshAssist(e.currentTarget, value);
    },
    [refreshAssist, value]
  );

  const handleBlur = useCallback(() => {
    setIsFocused(false);
    closeAssist();
  }, [closeAssist]);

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
    enabled && isFocused && caretPos && (activeHint !== null || completions.length > 0);

  const popoverNode =
    showPopover && popoverStyle && typeof document !== 'undefined'
      ? createPortal(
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
                    {item.detail && <span className="alpha-ac-detail">{item.detail}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body
        )
      : null;

  return {
    refreshAssist,
    handleChange,
    handleKeyDown,
    handleFocus,
    handleBlur,
    popoverNode,
  };
}
