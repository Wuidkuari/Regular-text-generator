import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Minimize2,
  XCircle,
} from 'lucide-react';
import { GenerationResult } from '../core/generator';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard, downloadTextFile } from '../utils/platform';

interface OutputCardProps {
  result: GenerationResult;
  outputText: string;
  fileStem: string;
  onOutputChange: (next: string) => void;
}

/** Two parallel diagonal slash lines icon for bottom-right expand affordance */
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

const OutputCardInner: React.FC<OutputCardProps> = ({
  result,
  outputText,
  fileStem,
  onOutputChange,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Allow Esc key to exit fullscreen overlay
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
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = async () => {
    if (!outputText) return;
    const res = await downloadTextFile(outputText, `${fileStem}-output.txt`);
    if (res.saved) {
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 1800);
    }
  };

  const charCount = outputText.length;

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

        {/* Status Banner with inline character count */}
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

        {/* Compact Channel Summary Pills */}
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
          </div>
        )}

        {/* Editable Output Textarea with bottom-right diagonal expand grip */}
        <div className="output-box-wrap">
          <textarea
            className="output-code-box output-textarea"
            aria-label={UI_TEXT.output.title}
            value={outputText}
            placeholder={UI_TEXT.output.emptyText}
            spellCheck={false}
            onChange={(e) => onOutputChange(e.target.value)}
          />
          <button
            type="button"
            className="output-expand-btn"
            title={UI_TEXT.output.expandTitle}
            aria-label={UI_TEXT.output.expandTitle}
            onClick={() => setIsFullscreen(true)}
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
                  onClick={() => setIsFullscreen(false)}
                >
                  <Minimize2 size={13} />
                  <span>{UI_TEXT.output.collapseTitle}</span>
                </button>
              </div>
            </div>

            <textarea
              className="output-code-box fullscreen-textarea"
              value={outputText}
              placeholder={UI_TEXT.output.emptyText}
              spellCheck={false}
              autoFocus
              onChange={(e) => onOutputChange(e.target.value)}
            />
          </div>
        </div>
      )}
    </>
  );
};

export const OutputCard = React.memo(OutputCardInner);
