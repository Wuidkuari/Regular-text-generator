import React, { useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
  FORMULA_EXTRA_ITEMS,
  FORMULA_QUICK_ITEMS,
  FormulaQuickItem,
  MATH_CONSTANTS,
  MATH_FUNCTIONS,
} from '../core/mathExpr';
import { UI_TEXT } from '../config/uiText';
import { playTap, playToggle } from '../utils/sound';

interface FormulaEditorProps {
  /** Left prefix variable name, e.g. 'y', 'y1', 'R', 'G', 'B' */
  prefixName?: string;
  /** CSS class for prefix color ('formula-prefix-y' | 'formula-prefix-r' | 'formula-prefix-g' | 'formula-prefix-b') */
  prefixColorClass?: string;
  /** Variable names allowed in this expression (e.g. ['x1', 'x2'] or ['G', 'B']) */
  availableVars?: string[];
  /** Optional RGB hex-base toggle */
  showHexToggle?: boolean;
  hexMode?: boolean;
  onHexModeChange?: (next: boolean) => void;
  value: string;
  error?: string;
  placeholder?: string;
  onChange: (next: string) => void;
}

const FN_SET = new Set(MATH_FUNCTIONS);
const CONST_SET = new Set(MATH_CONSTANTS);

interface HighlightSpan {
  text: string;
  cls: string;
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
  const regex = /([a-zA-Z_][a-zA-Z0-9_]*)|(\d+(?:\.\d+)?)|([+\-*/%^(),])|(\s+)|(.)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(src)) !== null) {
    const [full, ident, num, op] = match;
    if (ident) {
      const lower = ident.toLowerCase();
      const lookup = caseSensitiveVars ? ident : lower;
      if (FN_SET.has(lower)) {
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

export const FormulaEditor: React.FC<FormulaEditorProps> = ({
  prefixName = 'y',
  prefixColorClass = 'formula-prefix-y',
  availableVars = ['x'],
  showHexToggle = false,
  hexMode = false,
  onHexModeChange,
  value,
  error,
  placeholder,
  onChange,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [hoveredDoc, setHoveredDoc] = useState<{ syntax: string; desc: string } | null>(
    null
  );

  const isRgbFormula = showHexToggle;
  const varSet = useMemo(() => {
    const list = isRgbFormula
      ? [...availableVars, 't']
      : [...availableVars.map((v) => v.toLowerCase()), 't'];
    return new Set(list);
  }, [availableVars, isRgbFormula]);

  const spans = useMemo(
    () => tokenizeForHighlight(value, false, varSet, isRgbFormula, hexMode),
    [value, varSet, isRgbFormula, hexMode]
  );

  const syncScroll = () => {
    if (inputRef.current && backdropRef.current) {
      backdropRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  const insertRaw = (insert: string, cursorBack = 0) => {
    playTap();
    const input = inputRef.current;
    if (!input) {
      onChange(value + insert);
      return;
    }
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? value.length;
    const nextVal = value.slice(0, start) + insert + value.slice(end);
    onChange(nextVal);

    const nextCaret = start + insert.length - cursorBack;
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(nextCaret, nextCaret);
      syncScroll();
    });
  };

  const renderQuickButton = (item: FormulaQuickItem) => {
    const labelSpans = tokenizeForHighlight(item.label, true, varSet, isRgbFormula, hexMode);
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
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
          />
        </div>

        {/* Optional independent Hexadecimal base checkbox for RGB channel formulas */}
        {showHexToggle && onHexModeChange && (
          <label className="preserve-check compact-hex-check" title="开启后表达式中数字按十六进制解析，关闭则按十进制解析">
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

      {error && <div className="error-hint">{error}</div>}

      {/* Quick Variable Chips (for multi-x or RGB channels) + Math Function Buttons */}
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
