import React, { useEffect, useState } from 'react';

export type NumericInputMode = 'integer' | 'decimal' | 'scientific';

interface NumericInputProps {
  id?: string;
  className?: string;
  value: number;
  mode?: NumericInputMode;
  allowNegative?: boolean;
  /** If true, empty input commits as 0 (used for optional wrap count fields) */
  emptyAsZero?: boolean;
  min?: number;
  max?: number;
  fallback?: number;
  placeholder?: string;
  onCommit: (next: number) => void;
}

function formatInitial(value: number, emptyAsZero: boolean): string {
  if (emptyAsZero && value === 0) return '';
  if (!Number.isFinite(value)) return '';
  return String(value);
}

function isAllowedPartial(
  raw: string,
  mode: NumericInputMode,
  allowNegative: boolean
): boolean {
  if (raw === '') return true;
  if (mode === 'integer') {
    return allowNegative ? /^-?\d*$/.test(raw) : /^\d*$/.test(raw);
  }
  if (mode === 'decimal') {
    return allowNegative ? /^-?\d*\.?\d*$/.test(raw) : /^\d*\.?\d*$/.test(raw);
  }
  // scientific: allows optional sign, digits, decimal point, and e/E exponent with optional sign
  return allowNegative
    ? /^[+-]?\d*\.?\d*(?:[eE][+-]?\d*)?$/.test(raw)
    : /^\+?\d*\.?\d*(?:[eE][+-]?\d*)?$/.test(raw);
}

/**
 * Deferred-validation numeric input:
 * - Rejects non-numeric characters immediately (letters/CJK/etc.)
 * - Lets the user freely clear, type "0", "-", "0.", or "1e-3" without mid-edit overwrites
 * - Validates, clamps, and commits only on blur or Enter
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  id,
  className = 'dark-input',
  value,
  mode = 'decimal',
  allowNegative = false,
  emptyAsZero = false,
  min,
  max,
  fallback,
  placeholder,
  onCommit,
}) => {
  const [draft, setDraft] = useState<string>(() => formatInitial(value, emptyAsZero));
  const [focused, setFocused] = useState(false);

  // Sync external prop changes only when NOT actively editing
  useEffect(() => {
    if (!focused) {
      setDraft(formatInitial(value, emptyAsZero));
    }
  }, [value, emptyAsZero, focused]);

  const commitDraft = (rawStr: string) => {
    const trimmed = rawStr.trim();
    if (trimmed === '') {
      if (emptyAsZero) {
        onCommit(0);
        setDraft('');
        return;
      }
      const next = fallback !== undefined ? fallback : value;
      onCommit(next);
      setDraft(formatInitial(next, emptyAsZero));
      return;
    }

    let parsed = mode === 'integer' ? parseInt(trimmed, 10) : Number(trimmed);
    if (!Number.isFinite(parsed)) {
      const next = fallback !== undefined ? fallback : value;
      onCommit(next);
      setDraft(formatInitial(next, emptyAsZero));
      return;
    }

    if (mode === 'integer') {
      parsed = Math.trunc(parsed);
    }
    if (!allowNegative && parsed < 0) {
      parsed = 0;
    }
    if (min !== undefined && parsed < min) {
      parsed = min;
    }
    if (max !== undefined && parsed > max) {
      parsed = max;
    }

    onCommit(parsed);
    setDraft(formatInitial(parsed, emptyAsZero));
  };

  return (
    <input
      id={id}
      type="text"
      inputMode={mode === 'integer' ? 'numeric' : 'decimal'}
      className={className}
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        if (isAllowedPartial(nextRaw, mode, allowNegative)) {
          setDraft(nextRaw);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commitDraft(draft);
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          commitDraft(draft);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft(draft);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
    />
  );
};
