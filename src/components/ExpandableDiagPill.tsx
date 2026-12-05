import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { AlphaIssue } from '../core/alphaSyntax';

interface ExpandableDiagPillProps {
  variant: 'ok' | 'warn' | 'err';
  icon: React.ReactNode;
  text: string;
  /** Optional list of individual diagnostics to display when expanded (MajdataAlpha-style output report) */
  items?: AlphaIssue[];
}

/**
 * Collapsible diagnostic panel for OutputCard:
 * - Single-line truncated summary when collapsed
 * - Expands to full text (and full per-line/per-slot issue list when `items` has entries)
 */
export const ExpandableDiagPill: React.FC<ExpandableDiagPillProps> = ({
  variant,
  icon,
  text,
  items,
}) => {
  const textRef = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const hasMultiItems = Boolean(items && items.length > 1);
  const hasList = Boolean(items && items.length > 0);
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

  return (
    <div
      className={`alpha-diag-box ${variant} ${expanded ? 'expanded' : ''} ${
        canToggle ? 'expandable' : ''
      }`}
    >
      <div
        className="alpha-diag-head"
        onClick={() => {
          if (canToggle) setExpanded((v) => !v);
        }}
      >
        <span className="alpha-diag-icon" aria-hidden="true">
          {icon}
        </span>
        <span ref={textRef} className="alpha-diag-text">
          {text}
        </span>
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
          {items.map((iss, idx) => (
            <li key={`${iss.line ?? 0}-${iss.slot ?? idx}-${idx}`} className="alpha-diag-list-item">
              <span className="alpha-diag-loc">
                {iss.line && iss.slot
                  ? `行${iss.line}·槽${iss.slot}`
                  : iss.slot
                  ? `槽${iss.slot}`
                  : `#${idx + 1}`}
              </span>
              <span className="alpha-diag-item-msg">{iss.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
