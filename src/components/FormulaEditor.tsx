import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  FORMULA_EXTRA_ITEMS,
  FORMULA_QUICK_ITEMS,
  FormulaQuickItem,
  MATH_CONSTANTS,
  MATH_FUNCTIONS,
} from '../core/mathExpr';
import { UI_TEXT } from '../config/uiText';

interface FormulaEditorProps {
  value: string;
  error?: string;
  onChange: (next: string) => void;
}

const FN_SET = new Set(MATH_FUNCTIONS);
const CONST_SET = new Set(MATH_CONSTANTS);

interface HighlightSpan {
  text: string;
  cls: string;
}

/**
 * Tokenize expression for syntax coloring.
 * - `forButton === false` (input box): operators/parens are muted gray (`fn-hl-op`)
 * - `forButton === true` (quick buttons): operators/parens are crisp white (`fn-hl-btn-op`)
 */
function tokenizeForHighlight(src: string, forButton: boolean): HighlightSpan[] {
  if (!src) return [];
  const spans: HighlightSpan[] = [];
  const regex = /([a-zA-Z_][a-zA-Z0-9_]*)|(\d+(?:\.\d+)?)|([+\-*/%^(),])|(\s+)|(.)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(src)) !== null) {
    const [full, ident, num, op] = match;
    if (ident) {
      const lower = ident.toLowerCase();
      if (FN_SET.has(lower)) {
        spans.push({ text: full, cls: 'fn-hl-func' });
      } else if (lower === 'x' || lower === 't') {
        spans.push({ text: full, cls: 'fn-hl-var' });
      } else if (CONST_SET.has(lower)) {
        spans.push({ text: full, cls: 'fn-hl-const' });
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

export const FormulaEditor: React.FC<FormulaEditorProps> = ({
  value,
  error,
  onChange,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [hoveredDoc, setHoveredDoc] = useState<{ syntax: string; desc: string } | null>(
    null
  );

  const spans = useMemo(() => tokenizeForHighlight(value, false), [value]);

  const syncScroll = () => {
    if (inputRef.current && backdropRef.current) {
      backdropRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  const handleQuickInsert = (item: FormulaQuickItem) => {
    const input = inputRef.current;
    if (!input) {
      onChange(value + item.insert);
      return;
    }
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? value.length;
    const nextVal = value.slice(0, start) + item.insert + value.slice(end);
    onChange(nextVal);

    const nextCaret = start + item.insert.length - (item.cursorBack ?? 0);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(nextCaret, nextCaret);
      syncScroll();
    });
  };

  const renderQuickButton = (item: FormulaQuickItem) => {
    const labelSpans = tokenizeForHighlight(item.label, true);
    const hasDoc = Boolean(item.syntax && item.desc);
    return (
      <button
        key={item.label}
        type="button"
        className="formula-quick-btn"
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => {
          if (hasDoc && item.syntax && item.desc) {
            setHoveredDoc({ syntax: item.syntax, desc: item.desc });
          } else {
            setHoveredDoc(null);
          }
        }}
        onMouseLeave={() => setHoveredDoc(null)}
        onClick={() => handleQuickInsert(item)}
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
          <span className="formula-prefix-y">y</span>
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
                {UI_TEXT.config.formulaPlaceholder}
              </span>
            )}
          </div>
          <input
            ref={inputRef}
            id="input-y-formula"
            type="text"
            className="formula-native-input"
            value={value}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
          />
        </div>
      </div>

      {error && <div className="error-hint">{error}</div>}

      {/* Quick Functions & Expandable Full Reference Buttons */}
      <div className="formula-quick-wrap">
        {hoveredDoc && (
          <div className="formula-doc-tooltip" role="tooltip">
            <span className="formula-doc-syntax">{hoveredDoc.syntax}</span>
            <span className="formula-doc-sep">·</span>
            <span className="formula-doc-desc">{hoveredDoc.desc}</span>
          </div>
        )}

        <div className="formula-quick-row">
          {FORMULA_QUICK_ITEMS.map(renderQuickButton)}
          {expanded && FORMULA_EXTRA_ITEMS.map(renderQuickButton)}
          <button
            type="button"
            className={`formula-expand-btn ${expanded ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setHoveredDoc(null)}
            onClick={() => setExpanded((v) => !v)}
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
