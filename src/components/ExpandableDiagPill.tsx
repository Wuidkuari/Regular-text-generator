import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, CornerDownRight } from 'lucide-react';
import { AlphaIssue } from '../core/alphaSyntax';
import { playTap } from '../utils/sound';

interface ExpandableDiagPillProps {
  variant: 'ok' | 'warn' | 'err';
  icon: React.ReactNode;
  text: string;
  /** Optional list of individual diagnostics to display when expanded (MajdataAlpha-style output report) */
  items?: AlphaIssue[];
  /** Optional click-to-jump handler when user clicks a diagnostic row (or single-issue header) */
  onSelectIssue?: (issue: AlphaIssue) => void;
}

/**
 * Collapsible diagnostic panel for OutputCard & source chart editors:
 * - Single-line truncated summary when collapsed
 * - Expands to full text (and full per-line/per-slot issue list when `items` has entries)
 * - Supports click-to-jump to the exact offending line/token in the editor
 */
export const ExpandableDiagPill: React.FC<ExpandableDiagPillProps> = ({
  variant,
  icon,
  text,
  items,
  onSelectIssue,
}) => {
  const textRef = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const hasMultiItems = Boolean(items && items.length > 1);
  const hasList = Boolean(items && items.length > 0);
  const firstJumpable =
    onSelectIssue &&
    items &&
    items.length > 0 &&
    (typeof items[0].charStart === 'number' || typeof items[0].line === 'number')
      ? items[0]
      : null;
  const summaryKey = `${text}|${items?.length ?? 0}`;

  useEffect(() => {
    setExpanded(false);
  }, [summaryKey]);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;

    const measure = () => {
      if (expanded) return;
      setIsOverflowing(el.scrollWidth > el.clientWidth + 1);
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [summaryKey, expanded]);

  const canToggle = hasMultiItems || isOverflowing || expanded;
  const headClickable = canToggle || Boolean(firstJumpable);

  return (
    <div
      className={`alpha-diag-box ${variant} ${expanded ? 'expanded' : ''} ${
        headClickable ? 'expandable' : ''
      }`}
    >
      <div
        className="alpha-diag-head"
        title={
          firstJumpable && !hasMultiItems
            ? '点击跳转至对应位置'
            : canToggle
            ? '点击展开或收起'
            : undefined
        }
        onClick={() => {
          if (!hasMultiItems && firstJumpable) {
            playTap();
            onSelectIssue?.(firstJumpable);
            if (isOverflowing && !expanded) setExpanded(true);
            return;
          }
          if (canToggle) setExpanded((v) => !v);
        }}
      >
        <span className="alpha-diag-icon" aria-hidden="true">
          {icon}
        </span>
        <span ref={textRef} className="alpha-diag-text">
          {text}
        </span>
        {firstJumpable && !hasMultiItems && (
          <button
            type="button"
            className="alpha-diag-jump-btn"
            title="跳转至对应位置"
            onClick={(e) => {
              e.stopPropagation();
              playTap();
              onSelectIssue?.(firstJumpable);
            }}
          >
            <CornerDownRight size={11} />
            <span>跳转</span>
          </button>
        )}
        {canToggle && (
          <button
            type="button"
            className="alpha-diag-toggle"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
          >
            <span>
              {expanded
                ? '收起'
                : hasMultiItems && items
                ? `展开 (${items.length})`
                : '展开'}
            </span>
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
      </div>

      {expanded && hasList && items && items.length > 1 && (
        <ul className="alpha-diag-list" role="list">
          {items.map((iss, idx) => {
            const canJump = Boolean(
              onSelectIssue && (typeof iss.charStart === 'number' || typeof iss.line === 'number')
            );
            return (
              <li
                key={`${iss.line ?? 0}-${iss.slot ?? idx}-${idx}`}
                className={`alpha-diag-list-item ${canJump ? 'jumpable' : ''}`}
                title={canJump ? '点击跳转至该位置' : undefined}
                role={canJump ? 'button' : undefined}
                tabIndex={canJump ? 0 : undefined}
                onClick={
                  canJump
                    ? () => {
                        playTap();
                        onSelectIssue?.(iss);
                      }
                    : undefined
                }
                onKeyDown={
                  canJump
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          playTap();
                          onSelectIssue?.(iss);
                        }
                      }
                    : undefined
                }
              >
                <span className="alpha-diag-loc">
                  {iss.line && iss.slot
                    ? `行${iss.line}·槽${iss.slot}`
                    : iss.line
                    ? `行${iss.line}`
                    : iss.slot
                    ? `槽${iss.slot}`
                    : `#${idx + 1}`}
                </span>
                <span className="alpha-diag-item-msg">{iss.message}</span>
                {canJump && (
                  <CornerDownRight size={11} className="alpha-diag-row-jump" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
