import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Minimize2,
  XCircle,
} from 'lucide-react';
import { GenerationResult, HighlightSpanRange } from '../core/generator';
import { AlphaSyntaxColorKind, analyzeAlphaOutput, computeAlphaCharColors } from '../core/alphaSyntax';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard, downloadTextFile } from '../utils/platform';
import { playSuccess, playTap, playToggle } from '../utils/sound';
import { ExpandableDiagPill } from './ExpandableDiagPill';
import { useAlphaTextareaAssist } from './useAlphaTextareaAssist';

interface OutputCardProps {
  result: GenerationResult;
  outputText: string;
  alphaMode: boolean;
  alphaClampBounds: boolean;
  flashTrigger: number;
  autoRefreshOutput: boolean;
  selectedNoteRange?: { start: number; end: number } | null;
  activePlaybackSlotRange?: { start: number; end: number } | null;
  onToggleAutoRefreshOutput: (next: boolean) => void;
  onToggleClampBounds: (next: boolean) => void;
  onOutputChange: (next: string) => void;
  onTextSelectionChange?: (start: number, end: number) => void;
}

const DiagonalExpandIcon: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <line
      x1="12.5"
      y1="2.5"
      x2="2.5"
      y2="12.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <line
      x1="12.5"
      y1="7.5"
      x2="7.5"
      y2="12.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

/** Above this character count, skip per-token syntax <span> flooding to keep 60fps smooth on huge full-song AQ outputs */
const MAX_FULL_COLOR_OUTPUT_LEN = 45000;

function renderHighlightedSegments(
  text: string,
  spans: HighlightSpanRange[],
  alphaMode: boolean,
  colors: AlphaSyntaxColorKind[] | null,
  selectedRange: { start: number; end: number } | null,
  activeSlotRange: { start: number; end: number } | null
): React.ReactNode {
  const hasSel = Boolean(alphaMode && selectedRange && selectedRange.end > selectedRange.start);
  const hasSlot = Boolean(
    alphaMode && activeSlotRange && activeSlotRange.end > activeSlotRange.start
  );
  if (!alphaMode && !spans.length) return text;
  const len = text.length;
  if (len === 0) return null;

  // Ultra-fast O(K) boundary-point slicing when per-char syntax coloring is omitted on huge (>45KB) outputs
  if (!colors) {
    if (!hasSel && !hasSlot && spans.length === 0) {
      return text.endsWith('\n') ? `${text}\n` : text;
    }
    const pts = new Set<number>([0, len]);
    for (const sp of spans) {
      pts.add(Math.max(0, Math.min(len, sp.start)));
      pts.add(Math.max(0, Math.min(len, sp.end)));
    }
    if (hasSel && selectedRange) {
      pts.add(Math.max(0, Math.min(len, selectedRange.start)));
      pts.add(Math.max(0, Math.min(len, selectedRange.end)));
    }
    if (hasSlot && activeSlotRange) {
      pts.add(Math.max(0, Math.min(len, activeSlotRange.start)));
      pts.add(Math.max(0, Math.min(len, activeSlotRange.end)));
    }
    const sorted = Array.from(pts).sort((a, b) => a - b);
    const nodes: React.ReactNode[] = [];
    for (let k = 0; k < sorted.length - 1; k++) {
      const s = sorted[k];
      const e = sorted[k + 1];
      if (e <= s) continue;
      const isOob = spans.some((sp) => s >= sp.start && e <= sp.end);
      const isSel = Boolean(hasSel && selectedRange && s >= selectedRange.start && e <= selectedRange.end);
      const isSlot = Boolean(hasSlot && activeSlotRange && s >= activeSlotRange.start && e <= activeSlotRange.end);
      const slice = text.slice(s, e);
      if (isOob || isSel || isSlot) {
        const cls = [
          isOob ? 'output-oob-mark' : '',
          isSlot ? 'output-active-slot-mark' : '',
          isSel ? 'output-selected-note-mark' : '',
        ]
          .filter(Boolean)
          .join(' ');
        nodes.push(
          <mark key={`fast-${s}`} className={cls}>
            {slice}
          </mark>
        );
      } else {
        nodes.push(slice);
      }
    }
    if (text.endsWith('\n')) nodes.push('\n');
    return nodes;
  }

  const oobFlags = new Uint8Array(len);
  for (const sp of spans) {
    const s = Math.max(0, Math.min(len, sp.start));
    const e = Math.max(s, Math.min(len, sp.end));
    for (let k = s; k < e; k++) oobFlags[k] = 1;
  }

  const selFlags = new Uint8Array(len);
  if (hasSel && selectedRange) {
    const s = Math.max(0, Math.min(len, selectedRange.start));
    const e = Math.max(s, Math.min(len, selectedRange.end));
    for (let k = s; k < e; k++) selFlags[k] = 1;
  }

  const slotFlags = new Uint8Array(len);
  if (hasSlot && activeSlotRange) {
    const s = Math.max(0, Math.min(len, activeSlotRange.start));
    const e = Math.max(s, Math.min(len, activeSlotRange.end));
    for (let k = s; k < e; k++) slotFlags[k] = 1;
  }

  const nodes: React.ReactNode[] = [];
  let i = 0;
  while (i < len) {
    const isOob = oobFlags[i] === 1;
    const isSel = selFlags[i] === 1;
    const isSlot = slotFlags[i] === 1;
    const kind = colors[i];
    let end = i + 1;
    while (
      end < len &&
      (oobFlags[end] === 1) === isOob &&
      (selFlags[end] === 1) === isSel &&
      (slotFlags[end] === 1) === isSlot &&
      (isOob || colors[end] === kind)
    ) {
      end++;
    }
    const slice = text.slice(i, end);
    if (isOob) {
      const cls = [
        'output-oob-mark',
        isSlot ? 'output-active-slot-mark' : '',
        isSel ? 'output-selected-note-mark' : '',
      ]
        .filter(Boolean)
        .join(' ');
      nodes.push(
        <mark key={`oob-${i}`} className={cls}>
          {slice}
        </mark>
      );
    } else if (isSel || isSlot) {
      const cls = [
        isSlot ? 'output-active-slot-mark' : '',
        isSel ? 'output-selected-note-mark' : '',
        kind !== 'plain' ? `alpha-syn-${kind}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      nodes.push(
        <mark key={`hl-${i}`} className={cls}>
          {slice}
        </mark>
      );
    } else if (kind === 'plain') {
      nodes.push(slice);
    } else {
      nodes.push(
        <span key={`syn-${i}`} className={`alpha-syn-${kind}`}>
          {slice}
        </span>
      );
    }
    i = end;
  }

  // Trailing newline ensures backdrop height stays synchronized with textarea scroll
  if (text.endsWith('\n')) {
    nodes.push('\n');
  }
  return nodes;
}

const OutputCardInner: React.FC<OutputCardProps> = ({
  result,
  outputText,
  alphaMode,
  alphaClampBounds,
  flashTrigger,
  autoRefreshOutput,
  selectedNoteRange = null,
  activePlaybackSlotRange = null,
  onToggleAutoRefreshOutput,
  onToggleClampBounds,
  onOutputChange,
  onTextSelectionChange,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [flashing, setFlashing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const fsTextareaRef = useRef<HTMLTextAreaElement>(null);
  const fsBackdropRef = useRef<HTMLDivElement>(null);

  const alphaAssist = useAlphaTextareaAssist({
    enabled: alphaMode,
    value: outputText,
    onChange: onOutputChange,
  });

  useEffect(() => {
    if (flashTrigger === 0) return;
    setFlashing(true);
    const timer = setTimeout(() => setFlashing(false), 350);
    return () => clearTimeout(timer);
  }, [flashTrigger]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const handleCopy = async () => {
    if (!outputText) return;
    const ok = await copyTextToClipboard(outputText);
    if (ok) {
      playSuccess();
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = async () => {
    if (!outputText) return;
    const res = await downloadTextFile(outputText, 'regular text output.txt');
    if (res.saved) {
      playSuccess();
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 1800);
    }
  };

  // Highlight OOB spans only when output matches generated text (before manual edits shift indices)
  const activeOobSpans = useMemo(() => {
    if (!result.hasOutOfBounds || outputText !== result.outputText) return [];
    return result.oobSpans;
  }, [result.hasOutOfBounds, result.outputText, result.oobSpans, outputText]);

  const hasRedHighlights = activeOobSpans.length > 0;
  const showBackdrop = alphaMode || hasRedHighlights;

  const precomputedAlphaColors = useMemo(
    () =>
      alphaMode && outputText.length > 0 && outputText.length <= MAX_FULL_COLOR_OUTPUT_LEN
        ? computeAlphaCharColors(outputText)
        : null,
    [alphaMode, outputText]
  );

  const backdropNodes = useMemo(
    () =>
      showBackdrop
        ? renderHighlightedSegments(
            outputText,
            activeOobSpans,
            alphaMode,
            precomputedAlphaColors,
            selectedNoteRange,
            activePlaybackSlotRange
          )
        : null,
    [
      showBackdrop,
      outputText,
      activeOobSpans,
      alphaMode,
      precomputedAlphaColors,
      selectedNoteRange,
      activePlaybackSlotRange,
    ]
  );

  const emitSelection = (ta: HTMLTextAreaElement | null) => {
    if (!alphaMode || !ta || !onTextSelectionChange) return;
    onTextSelectionChange(ta.selectionStart ?? 0, ta.selectionEnd ?? 0);
  };

  useEffect(() => {
    if (showBackdrop) {
      syncScroll(textareaRef.current, backdropRef.current);
      if (isFullscreen) {
        syncScroll(fsTextareaRef.current, fsBackdropRef.current);
      }
    }
  }, [showBackdrop, isFullscreen]);

  const syncScroll = (
    ta: HTMLTextAreaElement | null,
    bd: HTMLDivElement | null
  ) => {
    if (!ta || !bd) return;
    bd.scrollTop = ta.scrollTop;
    bd.scrollLeft = ta.scrollLeft;
  };

  const charCount = outputText.length;

  // Overall Alpha output chart diagnostics (MajdataViewAlpha-style full chart inspection)
  const effectiveAlphaReport = useMemo(() => {
    if (!alphaMode) return undefined;
    if (outputText === result.outputText) return result.alphaOutputReport;
    return analyzeAlphaOutput(outputText);
  }, [alphaMode, outputText, result.outputText, result.alphaOutputReport]);

  const outputAlphaErrors = useMemo(
    () =>
      alphaMode && effectiveAlphaReport
        ? effectiveAlphaReport.issues.filter((i) => i.severity === 'error')
        : [],
    [alphaMode, effectiveAlphaReport]
  );

  const outputAlphaWarnings = useMemo(() => {
    if (!alphaMode || !effectiveAlphaReport) return [];
    return effectiveAlphaReport.issues.filter((i) => {
      if (i.severity !== 'warning') return false;
      if (i.code === 'overlap') return effectiveAlphaReport.hasRecognizableSlots;
      return true;
    });
  }, [alphaMode, effectiveAlphaReport]);

  const formatLocPrefix = (iss: { line?: number; slot?: number }) => {
    if (iss.line && iss.slot) return `[行${iss.line}·槽${iss.slot}] `;
    if (iss.slot) return `[槽${iss.slot}] `;
    return '';
  };

  const outputAlphaError = outputAlphaErrors[0];

  return (
    <>
      <section className="panel-card output-card" aria-label={UI_TEXT.output.title}>
        {/* Header */}
        <div className="panel-header">
          <div>
            <div className="panel-eyebrow">{UI_TEXT.output.eyebrow}</div>
            <h2 className="panel-title">{UI_TEXT.output.title}</h2>
          </div>
          <div className="output-actions">
            <div
              className="output-auto-refresh-toggle"
              title="开启后修改模板或参数自动刷新结果；手动编辑结果文本后自动关闭，再次点击生成文本后自动恢复"
            >
              <span className="output-auto-refresh-label">自动刷新结果</span>
              <label className="mini-switch-btn" aria-label="自动刷新结果">
                <input
                  type="checkbox"
                  checked={autoRefreshOutput}
                  onChange={(e) => {
                    playToggle(e.target.checked);
                    onToggleAutoRefreshOutput(e.target.checked);
                  }}
                />
                <span className="mini-switch-track" aria-hidden="true">
                  <span className="mini-switch-thumb" />
                </span>
              </label>
            </div>
            <button
              type="button"
              className={`ghost-btn ${copied ? 'success' : ''}`}
              onClick={handleCopy}
              disabled={!outputText}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? UI_TEXT.output.copiedBtn : UI_TEXT.output.copyBtn}</span>
            </button>
            <button
              type="button"
              className={`ghost-btn ${downloaded ? 'success' : ''}`}
              onClick={handleDownload}
              disabled={!outputText}
            >
              {downloaded ? <Check size={13} /> : <Download size={13} />}
              <span>
                {downloaded ? UI_TEXT.output.savedBtn : UI_TEXT.output.downloadBtn}
              </span>
            </button>
          </div>
        </div>

        {/* Status Banner */}
        {result.ok && result.allValid ? (
          <div className="status-banner ok" role="status">
            <span className="status-icon">
              <CheckCircle2 size={18} />
            </span>
            <div className="status-title">
              {UI_TEXT.output.statusOkTitle}（{charCount} {UI_TEXT.output.charUnit}）
            </div>
          </div>
        ) : (
          <div className="status-banner err" role="alert">
            <span className="status-icon">
              <AlertCircle size={18} />
            </span>
            <div>
              <div className="status-title">{UI_TEXT.output.statusErrTitle}</div>
              {result.errorMessage && (
                <div className="status-sub">{result.errorMessage}</div>
              )}
            </div>
          </div>
        )}

        {/* Alpha Out-of-Bounds Clamping Warning + User Toggle */}
        {alphaMode && result.hasOutOfBounds && (
          <div className="status-banner warn-bounds" role="alert">
            <span className="status-icon">
              <AlertTriangle size={16} />
            </span>
            <div className="bounds-banner-body">
              <span className="bounds-banner-text">
                {alphaClampBounds
                  ? '存在超出效果数值限制的值，已强制限制结果数值'
                  : '存在超出效果数值限制的值，已保留原始值输出'}
              </span>
              <label className="preserve-check bounds-toggle">
                <input
                  type="checkbox"
                  checked={alphaClampBounds}
                  onChange={(e) => {
                    playToggle(e.target.checked);
                    onToggleClampBounds(e.target.checked);
                  }}
                />
                <span className="preserve-check-box" aria-hidden="true">
                  {alphaClampBounds && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="preserve-check-label">强制限制</span>
              </label>
            </div>
          </div>
        )}

        {/* Overall Alpha Output Warnings (FIRST, yellow) & Syntax Errors (AFTER warnings, red) */}
        {alphaMode && result.ok && (
          <>
            {outputAlphaWarnings.length > 0 && (
              <ExpandableDiagPill
                variant="warn"
                icon={<AlertTriangle size={13} />}
                text={
                  outputAlphaWarnings.length === 1
                    ? `${formatLocPrefix(outputAlphaWarnings[0])}${outputAlphaWarnings[0].message}`
                    : `存在 ${outputAlphaWarnings.length} 处警告：${outputAlphaWarnings[0].message}`
                }
                items={outputAlphaWarnings}
              />
            )}

            {outputAlphaErrors.length > 0 && (
              <ExpandableDiagPill
                variant="err"
                icon={<AlertCircle size={13} />}
                text={
                  outputAlphaErrors.length === 1
                    ? `存在语法错误：${formatLocPrefix(outputAlphaErrors[0])}${outputAlphaErrors[0].message}`
                    : `存在 ${outputAlphaErrors.length} 处语法错误：${outputAlphaErrors[0].message}`
                }
                items={outputAlphaErrors}
              />
            )}
          </>
        )}

        {/* Channel Summary & Output Alpha Check Pills */}
        {result.validations.length > 0 && (
          <div className="validation-row">
            {result.validations.map((item) => (
              <span key={item.label} className="check-pill">
                {item.passed ? (
                  <Check size={12} className="ok-mark" />
                ) : (
                  <XCircle size={12} className="fail-mark" />
                )}
                <span>{item.label}</span>
              </span>
            ))}
            {alphaMode &&
              result.ok &&
              !outputAlphaError &&
              effectiveAlphaReport &&
              (effectiveAlphaReport.foundCommands.length > 0 || outputText.trim().length > 0) && (
                <span className="check-pill">
                  <Check size={12} className="ok-mark" />
                  <span>输出谱面语法通过</span>
                </span>
              )}
          </div>
        )}

        {/* Editable Output Textarea with MajdataAlpha Syntax + Red OOB Highlight Backdrop */}
        <div className="output-box-wrap">
          {showBackdrop && (
            <div
              ref={backdropRef}
              className="output-code-box output-textarea output-highlight-backdrop"
              aria-hidden="true"
            >
              {backdropNodes}
            </div>
          )}
          <textarea
            ref={textareaRef}
            className={`output-code-box output-textarea ${flashing ? 'flash' : ''} ${
              showBackdrop ? 'has-highlight-backdrop' : ''
            }`}
            aria-label={UI_TEXT.output.title}
            value={outputText}
            placeholder={UI_TEXT.output.emptyText}
            spellCheck={false}
            onChange={alphaAssist.handleChange}
            onKeyDown={alphaAssist.handleKeyDown}
            onFocus={alphaAssist.handleFocus}
            onBlur={alphaAssist.handleBlur}
            onSelect={(e) => {
              emitSelection(e.currentTarget);
              alphaAssist.refreshAssist(e.currentTarget);
            }}
            onClick={(e) => {
              emitSelection(e.currentTarget);
              alphaAssist.refreshAssist(e.currentTarget);
            }}
            onKeyUp={(e) => {
              emitSelection(e.currentTarget);
              alphaAssist.refreshAssist(e.currentTarget);
            }}
            onScroll={() => {
              syncScroll(textareaRef.current, backdropRef.current);
              alphaAssist.refreshAssist(textareaRef.current);
            }}
          />
          <button
            type="button"
            className="output-expand-btn"
            title={UI_TEXT.output.expandTitle}
            aria-label={UI_TEXT.output.expandTitle}
            onClick={() => {
              playTap();
              setIsFullscreen(true);
            }}
          >
            <DiagonalExpandIcon />
          </button>
        </div>
      </section>

      {/* Fullscreen Editable Output Modal (portaled to document.body) */}
      {isFullscreen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fullscreen-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={UI_TEXT.output.title}
          >
          <div className="fullscreen-shell">
            <div className="fullscreen-header">
              <div className="fullscreen-title-group">
                <h2 className="panel-title">{UI_TEXT.output.title}</h2>
                <span className="pill pill-neutral">
                  {charCount} {UI_TEXT.output.charUnit}
                </span>
              </div>
              <div className="output-actions">
                <button
                  type="button"
                  className={`ghost-btn ${copied ? 'success' : ''}`}
                  onClick={handleCopy}
                  disabled={!outputText}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>
                    {copied ? UI_TEXT.output.copiedBtn : UI_TEXT.output.copyBtn}
                  </span>
                </button>
                <button
                  type="button"
                  className={`ghost-btn ${downloaded ? 'success' : ''}`}
                  onClick={handleDownload}
                  disabled={!outputText}
                >
                  {downloaded ? <Check size={13} /> : <Download size={13} />}
                  <span>
                    {downloaded ? UI_TEXT.output.savedBtn : UI_TEXT.output.downloadBtn}
                  </span>
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    playTap();
                    setIsFullscreen(false);
                  }}
                >
                  <Minimize2 size={13} />
                  <span>{UI_TEXT.output.collapseTitle}</span>
                </button>
              </div>
            </div>

            <div className="output-box-wrap fullscreen-box-wrap">
              {showBackdrop && (
                <div
                  ref={fsBackdropRef}
                  className="output-code-box fullscreen-textarea output-highlight-backdrop"
                  aria-hidden="true"
                >
                  {backdropNodes}
                </div>
              )}
              <textarea
                ref={fsTextareaRef}
                className={`output-code-box fullscreen-textarea ${
                  showBackdrop ? 'has-highlight-backdrop' : ''
                }`}
                value={outputText}
                placeholder={UI_TEXT.output.emptyText}
                spellCheck={false}
                autoFocus
                onChange={alphaAssist.handleChange}
                onKeyDown={alphaAssist.handleKeyDown}
                onFocus={alphaAssist.handleFocus}
                onBlur={alphaAssist.handleBlur}
                onSelect={(e) => {
                  emitSelection(e.currentTarget);
                  alphaAssist.refreshAssist(e.currentTarget);
                }}
                onClick={(e) => {
                  emitSelection(e.currentTarget);
                  alphaAssist.refreshAssist(e.currentTarget);
                }}
                onKeyUp={(e) => {
                  emitSelection(e.currentTarget);
                  alphaAssist.refreshAssist(e.currentTarget);
                }}
                onScroll={() => {
                  syncScroll(fsTextareaRef.current, fsBackdropRef.current);
                  alphaAssist.refreshAssist(fsTextareaRef.current);
                }}
              />
            </div>
          </div>
        </div>,
        document.body
      )}
      {alphaAssist.popoverNode}
    </>
  );
};

export const OutputCard = React.memo(OutputCardInner);
