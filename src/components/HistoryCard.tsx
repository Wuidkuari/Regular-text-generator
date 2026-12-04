import React from 'react';
import { Clock, RotateCcw, Trash2, X } from 'lucide-react';
import { GeneratorConfig } from '../core/generator';
import { UI_TEXT } from '../config/uiText';

export interface HistoryEntry {
  id: string;
  timestamp: string;
  summary: string;
  charCount: number;
  outputText: string;
  config: GeneratorConfig;
}

interface HistoryCardProps {
  entries: HistoryEntry[];
  activeId: string | null;
  onRestore: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
}

const HistoryCardInner: React.FC<HistoryCardProps> = ({
  entries,
  activeId,
  onRestore,
  onDelete,
  onClear,
}) => {
  return (
    <section className="panel-card history-card" aria-label={UI_TEXT.history.title}>
      <div className="panel-header">
        <div>
          <div className="panel-eyebrow">{UI_TEXT.history.eyebrow}</div>
          <h2 className="panel-title">{UI_TEXT.history.title}</h2>
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            className="ghost-btn compact-btn"
            onClick={onClear}
          >
            <Trash2 size={12} />
            <span>{UI_TEXT.history.clearBtn}</span>
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="history-empty">{UI_TEXT.history.emptyText}</div>
      ) : (
        <div className="history-list">
          {entries.map((item) => {
            const isActive = item.id === activeId;
            return (
              <div
                key={item.id}
                className={`history-item ${isActive ? 'active' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => onRestore(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onRestore(item);
                  }
                }}
              >
                <div className="history-item-top">
                  <span className="history-time">
                    <Clock size={11} />
                    <span>{item.timestamp}</span>
                  </span>
                  <span className="history-meta">
                    {item.summary} · {item.charCount}
                  </span>
                  <span className="history-reload-tag" aria-hidden="true">
                    <RotateCcw size={11} />
                  </span>
                  <button
                    type="button"
                    className="history-del-btn"
                    aria-label="删除"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(item.id);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
                <div className="history-preview">{item.outputText}</div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const HistoryCard = React.memo(HistoryCardInner);
