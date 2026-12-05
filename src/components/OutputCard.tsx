import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { analyzeAlphaOutput } from '../core/alphaSyntax';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard, downloadTextFile } from '../utils/platform';
import { playSuccess, playTap, playToggle } from '../utils/sound';
import { ExpandableDiagPill } from './ExpandableDiagPill';

interface OutputCardProps {
  result: GenerationResult;
  outputText: string;
  alphaMode: boolean;
  alphaClampBounds: boolean;
  flashTrigger: number;
  onToggleClampBounds: (next: boolean) => void;
  onOutputChange: (next: string) => void;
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

function renderHighlightedSegments(
  text: string,
  spans: HighlightSpanRange[]
): React.ReactNode {
  if (!spans.length) return text;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    if (sp.start > cursor) {
      nodes.push(text.slice(cursor, sp.start));
    }
    nodes.push(
      <mark key={`oob-${i}`} className="output-oob-mark">
        {text.slice(sp.start, sp.end)}
      </mark>
    );
    cursor = sp.end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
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
  onToggleClampBounds,
  onOutputChange,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [flashing, setFlashing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const fsTextareaRef = useRef<HTMLTextAreaElement>(null);
  const fsBackdropRef = useRef<HTMLDivElement>(null);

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

        {/* Editable Output Textarea with Red OOB Highlight Backdrop + Diagonal Expand Grip */}
        <div className="output-box-wrap">
          {hasRedHighlights && (
            <div
              ref={backdropRef}
              className="output-code-box output-textarea output-highlight-backdrop"
              aria-hidden="true"
            >
              {renderHighlightedSegments(outputText, activeOobSpans)}
            </div>
          )}
          <textarea
            ref={textareaRef}
            className={`output-code-box output-textarea ${flashing ? 'flash' : ''} ${
              hasRedHighlights ? 'has-highlight-backdrop' : ''
            }`}
            aria-label={UI_TEXT.output.title}
            value={outputText}
            placeholder={UI_TEXT.output.emptyText}
            spellCheck={false}
            onChange={(e) => onOutputChange(e.target.value)}
            onScroll={() => syncScroll(textareaRef.current, backdropRef.current)}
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

      {/* Fullscreen Editable Output Modal */}
      {isFullscreen && (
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
              {hasRedHighlights && (
                <div
                  ref={fsBackdropRef}
                  className="output-code-box fullscreen-textarea output-highlight-backdrop"
                  aria-hidden="true"
                >
                  {renderHighlightedSegments(outputText, activeOobSpans)}
                </div>
              )}
              <textarea
                ref={fsTextareaRef}
                className={`output-code-box fullscreen-textarea ${
                  hasRedHighlights ? 'has-highlight-backdrop' : ''
                }`}
                value={outputText}
                placeholder={UI_TEXT.output.emptyText}
                spellCheck={false}
                autoFocus
                onChange={(e) => onOutputChange(e.target.value)}
                onScroll={() => syncScroll(fsTextareaRef.current, fsBackdropRef.current)}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OutputCard = React.memo(OutputCardInner);
