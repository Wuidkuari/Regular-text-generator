import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
  FORMULA_EXTRA_ITEMS,
  FORMULA_QUICK_ITEMS,
  FormulaQuickItem,
  MATH_CONSTANTS,
  MATH_FUNCTIONS,
  RANDOM_FUNCTION_NAME,
  RAND_MODE_NAMES,
  RAND_PARAM_KEYS,
  RAND_PARAM_SPECS,
  RandParamKey,
  RandParamSpec,
} from '../core/mathExpr';
import { UI_TEXT } from '../config/uiText';
import { playTap, playToggle, playTokenInsert } from '../utils/sound';

interface FormulaEditorProps {
  /** Left prefix variable name, e.g. 'y', 'y1', 'R', 'G', 'B', 'Progress' */
  prefixName?: string;
  /** CSS class for prefix color */
  prefixColorClass?: string;
  /** Variable names allowed in this expression */
  availableVars?: string[];
  /** Case-sensitive variable highlighting (true for Python-named x vars and RGB channels) */
  caseSensitiveVars?: boolean;
  /** Optional RGB hex-base toggle */
  showHexToggle?: boolean;
  hexMode?: boolean;
  onHexModeChange?: (next: boolean) => void;
  value: string;
  error?: string;
  placeholder?: string;
  /** Optional read-only muted suffix rendered immediately to the right of the input box (e.g. "+1.8") */
  suffixGhostText?: string | null;
  suffixGhostTitle?: string;
  onChange: (next: string) => void;
}

const FN_SET = new Set(MATH_FUNCTIONS);
const CONST_SET = new Set(MATH_CONSTANTS);
const RAND_KW_SET = new Set<string>(RAND_PARAM_KEYS);
const RAND_MODE_SET = new Set<string>(RAND_MODE_NAMES);

interface HighlightSpan {
  text: string;
  cls: string;
}

interface RandCaretContext {
  activeSpec: RandParamSpec;
  activeIndex: number;
  hasEq: boolean;
  inBrackets: boolean;
  prefixLen: number;
  tabTarget: RandParamKey | null;
  tabPreview: string | null;
}

interface UndoSnapshot {
  value: string;
  caret: number;
}

function getVarHighlightClass(name: string): string {
  if (name === 'R') return 'fn-hl-r';
  if (name === 'G') return 'fn-hl-g';
  if (name === 'B') return 'fn-hl-b';
  return 'fn-hl-var';
}

function tokenizeForHighlight(
  src: string,
  forButton: boolean,
  varSet: Set<string>,
  caseSensitiveVars: boolean,
  hexMode: boolean
): HighlightSpan[] {
  if (!src) return [];
  const spans: HighlightSpan[] = [];
  const regex =
    /([\p{ID_Start}_][\p{ID_Continue}]*)|(\d+(?:\.\d+)?)|([+\-*/%^(),[\]=])|(\s+)|(.)/gu;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(src)) !== null) {
    const [full, ident, num, op] = match;
    if (ident) {
      const lower = ident.toLowerCase();
      const lookup = caseSensitiveVars ? ident : lower;
      const afterIdx = match.index + ident.length;
      const nextNonSpace = src.slice(afterIdx).match(/^\s*(.)/)?.[1];

      if (ident === RANDOM_FUNCTION_NAME) {
        spans.push({ text: full, cls: 'fn-hl-rand' });
      } else if (nextNonSpace === '=' && RAND_KW_SET.has(lower)) {
        spans.push({ text: full, cls: 'fn-hl-kw' });
      } else if (
        RAND_MODE_SET.has(lower) &&
        nextNonSpace !== '(' &&
        /RAND\s*\([^)]*$/i.test(src.slice(0, match.index))
      ) {
        spans.push({ text: full, cls: 'fn-hl-mode' });
      } else if (FN_SET.has(lower)) {
        spans.push({ text: full, cls: 'fn-hl-func' });
      } else if (varSet.has(lookup)) {
        spans.push({ text: full, cls: getVarHighlightClass(lookup) });
      } else if (CONST_SET.has(lower)) {
        spans.push({ text: full, cls: 'fn-hl-const' });
      } else if (hexMode && /^[0-9a-fA-F]+$/.test(ident)) {
        spans.push({ text: full, cls: 'fn-hl-num' });
      } else {
        spans.push({ text: full, cls: 'fn-hl-plain' });
      }
    } else if (num) {
      spans.push({ text: full, cls: 'fn-hl-num' });
    } else if (op) {
      spans.push({ text: full, cls: forButton ? 'fn-hl-btn-op' : 'fn-hl-op' });
    } else {
      spans.push({ text: full, cls: 'fn-hl-plain' });
    }
  }
  return spans;
}

/**
 * Analyze whether caret `pos` lies inside a `RAND(...)` call and determine
 * the active parameter slot, concise hint, and Tab completion target.
 */
function analyzeRandAtCaret(src: string, pos: number): RandCaretContext | null {
  const before = src.slice(0, pos);
  // Find innermost unclosed '(' before caret
  const openStack: number[] = [];
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (ch === '(') openStack.push(i);
    else if (ch === ')' && openStack.length > 0) openStack.pop();
  }

  // Walk from innermost open '(' outward to find a `RAND(` call
  let randParenIdx = -1;
  for (let s = openStack.length - 1; s >= 0; s--) {
    const idx = openStack[s];
    const head = before.slice(0, idx).trimEnd();
    if (/(?:^|[^a-zA-Z0-9_])RAND$/.test(head)) {
      randParenIdx = idx;
      break;
    }
  }
  if (randParenIdx === -1) return null;

  const insideBefore = before.slice(randParenIdx + 1);
  // Split arguments at top-level commas (ignoring commas inside (...) or [...])
  const argSlices: string[] = [];
  let pDepth = 0;
  let bDepth = 0;
  let segStart = 0;
  for (let i = 0; i < insideBefore.length; i++) {
    const ch = insideBefore[i];
    if (ch === '(') pDepth++;
    else if (ch === ')' && pDepth > 0) pDepth--;
    else if (ch === '[') bDepth++;
    else if (ch === ']' && bDepth > 0) bDepth--;
    else if (ch === ',' && pDepth === 0 && bDepth === 0) {
      argSlices.push(insideBefore.slice(segStart, i));
      segStart = i + 1;
    }
  }
  const currentArg = insideBefore.slice(segStart);
  const completedArgs = argSlices;
  const inBrackets = bDepth > 0;

  // Determine already-used parameter keys from previous arguments (empty commas skip positional slots without marking them used!)
  const usedKeys = new Set<RandParamKey>();
  let posCursor = 0;
  for (const raw of completedArgs) {
    const t = raw.trim();
    const eqM = t.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=/);
    if (eqM && RAND_KW_SET.has(eqM[1].toLowerCase())) {
      usedKeys.add(eqM[1].toLowerCase() as RandParamKey);
    } else if (posCursor < RAND_PARAM_KEYS.length) {
      if (t !== '') {
        usedKeys.add(RAND_PARAM_KEYS[posCursor]);
      }
      posCursor++;
    }
  }

  const trimmedCur = currentArg.trim();
  const eqMatch = trimmedCur.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=(.*)$/);

  if (eqMatch) {
    const keyLower = eqMatch[1].toLowerCase() as RandParamKey;
    const specIdx = RAND_PARAM_SPECS.findIndex((s) => s.key === keyLower);
    const activeIndex = specIdx >= 0 ? specIdx : Math.min(posCursor, RAND_PARAM_SPECS.length - 1);
    const activeSpec = RAND_PARAM_SPECS[activeIndex];
    const rhsTrim = eqMatch[2].trim();
    // If user typed `domain=` or `range=` with nothing after `=`, Tab completes `[]`!
    const canFillBrackets = Boolean(activeSpec.isBracketed) && !inBrackets && rhsTrim === '';
    return {
      activeSpec,
      activeIndex,
      hasEq: true,
      inBrackets,
      prefixLen: 0,
      tabTarget: canFillBrackets ? activeSpec.key : null,
      tabPreview: canFillBrackets ? '[]' : null,
    };
  }

  // No '=' yet in current argument: check if typing inside positional `[...]` for domain or range
  if (inBrackets) {
    const curPosKey = posCursor < RAND_PARAM_KEYS.length ? RAND_PARAM_KEYS[posCursor] : 'range';
    const bracketKey: RandParamKey = curPosKey === 'domain' || curPosKey === 'range' ? curPosKey : 'domain';
    const bracketIdx = Math.max(
      0,
      RAND_PARAM_SPECS.findIndex((s) => s.key === bracketKey)
    );
    return {
      activeSpec: RAND_PARAM_SPECS[bracketIdx],
      activeIndex: bracketIdx,
      hasEq: false,
      inBrackets: true,
      prefixLen: 0,
      tabTarget: null,
      tabPreview: null,
    };
  }

  // Determine default next parameter key (positional slot if unused, else first unused)
  const defaultKey: RandParamKey | null =
    posCursor < RAND_PARAM_KEYS.length && !usedKeys.has(RAND_PARAM_KEYS[posCursor])
      ? RAND_PARAM_KEYS[posCursor]
      : RAND_PARAM_KEYS.find((k) => !usedKeys.has(k)) ?? null;

  // Check if user has typed an identifier prefix (e.g. `d` -> `domain`, `r` -> `range`, `f` -> `freq`)
  const identOnlyMatch = trimmedCur.match(/^([a-zA-Z_][a-zA-Z0-9_]*)$/);
  let tabTarget: RandParamKey | null = null;
  let prefixLen = 0;

  if (trimmedCur === '') {
    tabTarget = defaultKey;
    prefixLen = 0;
  } else if (identOnlyMatch) {
    const frag = identOnlyMatch[1].toLowerCase();
    const matched =
      RAND_PARAM_KEYS.find((k) => !usedKeys.has(k) && k.startsWith(frag)) ??
      RAND_PARAM_KEYS.find((k) => k.startsWith(frag)) ??
      null;
    if (matched) {
      tabTarget = matched;
      prefixLen = identOnlyMatch[1].length;
    }
  }

  const effectiveKey = tabTarget ?? defaultKey ?? 'range';
  const activeIndex = Math.max(
    0,
    RAND_PARAM_SPECS.findIndex((s) => s.key === effectiveKey)
  );
  const activeSpec = RAND_PARAM_SPECS[activeIndex];
  const targetSpec = tabTarget ? RAND_PARAM_SPECS.find((s) => s.key === tabTarget) : null;
  const tabPreview = tabTarget
    ? targetSpec?.isBracketed
      ? `${tabTarget}=[]`
      : `${tabTarget}=`
    : null;

  return {
    activeSpec,
    activeIndex,
    hasEq: false,
    inBrackets: false,
    prefixLen,
    tabTarget,
    tabPreview,
  };
}

export const FormulaEditor: React.FC<FormulaEditorProps> = ({
  prefixName = 'x',
  prefixColorClass = 'formula-prefix-x',
  availableVars = ['t'],
  caseSensitiveVars,
  showHexToggle = false,
  hexMode = false,
  onHexModeChange,
  value,
  error,
  placeholder,
  suffixGhostText,
  suffixGhostTitle,
  onChange,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState(false);
  const [caretPos, setCaretPos] = useState<number>(value.length);
  const [hoveredDoc, setHoveredDoc] = useState<{ syntax: string; desc: string } | null>(
    null
  );

  // Dedicated undo/redo stack so Ctrl+Z works seamlessly across typing, quick buttons & Tab completion
  const undoStackRef = useRef<UndoSnapshot[]>([]);
  const redoStackRef = useRef<UndoSnapshot[]>([]);
  const lastCommittedValueRef = useRef<string>(value);
  const prevPrefixRef = useRef<string>(prefixName);

  useEffect(() => {
    if (prevPrefixRef.current !== prefixName) {
      prevPrefixRef.current = prefixName;
      undoStackRef.current = [];
      redoStackRef.current = [];
      lastCommittedValueRef.current = value;
      return;
    }
    if (value !== lastCommittedValueRef.current) {
      // External change (e.g. import config / history restore): push previous value so Ctrl+Z still works
      undoStackRef.current = [
        ...undoStackRef.current.slice(-79),
        { value: lastCommittedValueRef.current, caret: lastCommittedValueRef.current.length },
      ];
      redoStackRef.current = [];
      lastCommittedValueRef.current = value;
    }
  }, [value, prefixName]);

  const commitValueWithUndo = (nextVal: string, nextCaret?: number) => {
    if (nextVal === value) return;
    const curCaret = inputRef.current?.selectionStart ?? value.length;
    undoStackRef.current = [
      ...undoStackRef.current.slice(-79),
      { value, caret: curCaret },
    ];
    redoStackRef.current = [];
    lastCommittedValueRef.current = nextVal;
    onChange(nextVal);
    if (nextCaret !== undefined) {
      setCaretPos(nextCaret);
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(nextCaret, nextCaret);
        syncScroll();
      });
    }
  };

  const handleUndo = () => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    undoStackRef.current = stack.slice(0, -1);
    const curCaret = inputRef.current?.selectionStart ?? value.length;
    redoStackRef.current = [...redoStackRef.current.slice(-79), { value, caret: curCaret }];
    lastCommittedValueRef.current = prev.value;
    onChange(prev.value);
    setCaretPos(prev.caret);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const pos = Math.min(prev.caret, prev.value.length);
      input.setSelectionRange(pos, pos);
      syncScroll();
    });
  };

  const handleRedo = () => {
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    redoStackRef.current = stack.slice(0, -1);
    const curCaret = inputRef.current?.selectionStart ?? value.length;
    undoStackRef.current = [...undoStackRef.current.slice(-79), { value, caret: curCaret }];
    lastCommittedValueRef.current = next.value;
    onChange(next.value);
    setCaretPos(next.caret);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const pos = Math.min(next.caret, next.value.length);
      input.setSelectionRange(pos, pos);
      syncScroll();
    });
  };

  const effectiveCaseSensitive = caseSensitiveVars ?? showHexToggle;
  const varSet = useMemo(() => {
    const list = effectiveCaseSensitive
      ? [...availableVars, 't']
      : [...availableVars.map((v) => v.toLowerCase()), 't'];
    return new Set(list);
  }, [availableVars, effectiveCaseSensitive]);

  const spans = useMemo(
    () => tokenizeForHighlight(value, false, varSet, effectiveCaseSensitive, hexMode),
    [value, varSet, effectiveCaseSensitive, hexMode]
  );

  const randContext = useMemo(
    () => (focused ? analyzeRandAtCaret(value, caretPos) : null),
    [focused, value, caretPos]
  );

  const syncScroll = () => {
    if (inputRef.current && backdropRef.current) {
      backdropRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  useLayoutEffect(() => {
    syncScroll();
  }, [value]);

  const syncCaret = () => {
    const input = inputRef.current;
    if (!input) return;
    setCaretPos(input.selectionStart ?? value.length);
    syncScroll();
  };

  const insertRaw = (insert: string, cursorBack = 0) => {
    playTap();
    const input = inputRef.current;
    if (!input) {
      commitValueWithUndo(value + insert, value.length + insert.length - cursorBack);
      return;
    }
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? value.length;
    const nextVal = value.slice(0, start) + insert + value.slice(end);
    const nextCaret = start + insert.length - cursorBack;
    commitValueWithUndo(nextVal, nextCaret);
  };

  const applyRandTabCompletion = (ctx: RandCaretContext) => {
    if (!ctx.tabTarget) return;
    const input = inputRef.current;
    const start = input?.selectionStart ?? caretPos;
    const end = input?.selectionEnd ?? start;
    const replaceStart = Math.max(0, start - ctx.prefixLen);
    const afterText = value.slice(end);

    let insertText = '';
    let caretDelta = 0;
    let consumeAfter = 0;

    const isBracketKey = ctx.tabTarget === 'domain' || ctx.tabTarget === 'range';
    if (ctx.hasEq && isBracketKey) {
      // User already typed `domain=` or `range=` -> complete `[]` and place caret inside
      if (afterText.startsWith('[]')) {
        caretDelta = 1;
        insertText = '';
      } else {
        insertText = '[]';
        caretDelta = 1;
      }
    } else if (isBracketKey) {
      if (afterText.startsWith('=[]')) {
        consumeAfter = 3;
      } else if (afterText.startsWith('=')) {
        consumeAfter = 1;
      }
      insertText = `${ctx.tabTarget}=[]`;
      caretDelta = `${ctx.tabTarget}=[`.length; // caret inside empty brackets: domain=[|] / range=[|]
    } else {
      if (afterText.startsWith('=')) {
        consumeAfter = 1;
      }
      insertText = `${ctx.tabTarget}=`;
      caretDelta = insertText.length;
    }

    const nextVal = value.slice(0, replaceStart) + insertText + value.slice(end + consumeAfter);
    const nextCaret = replaceStart + caretDelta;
    playTokenInsert();
    commitValueWithUndo(nextVal, nextCaret);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Ctrl+Z / Cmd+Z Undo & Ctrl+Y / Ctrl+Shift+Z Redo
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const lowerKey = e.key.toLowerCase();
      if (lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (lowerKey === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
    }

    // Inside RAND(...): restrict Tab to parameter keyword completion (no UI focus jump)
    if (e.key === 'Tab') {
      const livePos = e.currentTarget.selectionStart ?? caretPos;
      const liveCtx = analyzeRandAtCaret(value, livePos);
      if (liveCtx) {
        e.preventDefault();
        e.stopPropagation();
        if (liveCtx.tabTarget) {
          applyRandTabCompletion(liveCtx);
        }
        return;
      }
    }
  };

  const renderQuickButton = (item: FormulaQuickItem) => {
    const labelSpans = tokenizeForHighlight(
      item.label,
      true,
      varSet,
      effectiveCaseSensitive,
      hexMode
    );
    const hasDoc = Boolean(item.syntax && item.desc);
    return (
      <button
        key={item.label}
        type="button"
        className={`formula-quick-btn ${item.specialKind === 'rand' ? 'formula-quick-btn-rand' : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => {
          if (hasDoc && item.syntax && item.desc) {
            setHoveredDoc({ syntax: item.syntax, desc: item.desc });
          } else {
            setHoveredDoc(null);
          }
        }}
        onMouseLeave={() => setHoveredDoc(null)}
        onClick={() => insertRaw(item.insert, item.cursorBack ?? 0)}
      >
        {labelSpans.map((s, idx) => (
          <span key={idx} className={s.cls}>
            {s.text}
          </span>
        ))}
      </button>
    );
  };

  return (
    <div className="formula-editor-block">
      <div className="formula-input-row">
        <span className="formula-prefix">
          <span className={prefixColorClass}>{prefixName}</span>
          <span className="formula-prefix-eq"> =</span>
        </span>
        <div className={`formula-input-shell ${error ? 'input-error' : ''}`}>
          <div ref={backdropRef} className="formula-backdrop" aria-hidden="true">
            {spans.length > 0 ? (
              spans.map((s, idx) => (
                <span key={idx} className={s.cls}>
                  {s.text}
                </span>
              ))
            ) : (
              <span className="formula-placeholder">
                {placeholder ?? UI_TEXT.config.formulaPlaceholder}
              </span>
            )}
          </div>
          <input
            ref={inputRef}
            id={`input-formula-${prefixName}`}
            type="text"
            className="formula-native-input"
            value={value}
            spellCheck={false}
            autoComplete="off"
            onFocus={() => {
              setFocused(true);
              syncCaret();
            }}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              const nextCaret = e.target.selectionStart ?? e.target.value.length;
              commitValueWithUndo(e.target.value);
              setCaretPos(nextCaret);
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={syncCaret}
            onClick={syncCaret}
            onSelect={syncCaret}
            onScroll={syncScroll}
          />
        </div>

        {suffixGhostText && (
          <span
            className="formula-suffix-ghost"
            title={suffixGhostTitle}
            aria-label={`自动偏移常数 ${suffixGhostText}`}
          >
            {suffixGhostText}
          </span>
        )}

        {/* Optional independent Hexadecimal base checkbox for RGB channel formulas */}
        {showHexToggle && onHexModeChange && (
          <label
            className="preserve-check compact-hex-check"
            title="开启后表达式中数字按十六进制解析，关闭则按十进制解析"
          >
            <input
              type="checkbox"
              checked={hexMode}
              onChange={(e) => {
                playToggle(e.target.checked);
                onHexModeChange(e.target.checked);
              }}
            />
            <span className="preserve-check-box" aria-hidden="true">
              {hexMode && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="preserve-check-label">16进制</span>
          </label>
        )}
      </div>

      {/* Concise Caret Parameter Hint when cursor is inside RAND(...) */}
      {randContext && (
        <div className="formula-rand-hint" role="status">
          <div className="formula-rand-sig-row">
            <span className="formula-rand-sig">
              <span className="fn-hl-rand">RAND</span>
              <span className="dim">(</span>
              {RAND_PARAM_SPECS.map((sp, idx) => (
                <React.Fragment key={sp.key}>
                  <span
                    className={
                      idx === randContext.activeIndex
                        ? 'formula-rand-param active'
                        : 'formula-rand-param'
                    }
                  >
                    {sp.label}
                  </span>
                  {idx < RAND_PARAM_SPECS.length - 1 && <span className="dim">, </span>}
                </React.Fragment>
              ))}
              <span className="dim">)</span>
            </span>
          </div>
          <div className="formula-rand-desc">{randContext.activeSpec.hint}</div>
        </div>
      )}

      {error && <div className="error-hint">{error}</div>}

      {/* Quick Variable Chips + Math Function Buttons */}
      <div className="formula-quick-wrap">
        {hoveredDoc && (
          <div className="formula-doc-tooltip" role="tooltip">
            <span className="formula-doc-syntax">{hoveredDoc.syntax}</span>
            <span className="formula-doc-sep">·</span>
            <span className="formula-doc-desc">{hoveredDoc.desc}</span>
          </div>
        )}

        <div className="formula-quick-row">
          {availableVars.map((vName) => (
            <button
              key={`var-${vName}`}
              type="button"
              className="formula-quick-btn"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHoveredDoc(null)}
              onClick={() => insertRaw(vName)}
            >
              <span className={getVarHighlightClass(vName)}>{vName}</span>
            </button>
          ))}
          {FORMULA_QUICK_ITEMS.map(renderQuickButton)}
          {expanded && FORMULA_EXTRA_ITEMS.map(renderQuickButton)}
          <button
            type="button"
            className={`formula-expand-btn ${expanded ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setHoveredDoc(null)}
            onClick={() => {
              const next = !expanded;
              playToggle(next);
              setExpanded(next);
            }}
          >
            <span>
              {expanded ? UI_TEXT.config.formulaCollapse : UI_TEXT.config.formulaExpand}
            </span>
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>
    </div>
  );
};
