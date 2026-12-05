import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Trash2,
  X,
} from 'lucide-react';
import { GeneratorConfig } from '../core/generator';
import { UI_TEXT } from '../config/uiText';

export type HistoryEntryStatus = 'ok' | 'warn' | 'error';

export interface HistoryEntry {
  id: string;
  timestamp: string;
  summary: string;
  charCount: number;
  status: HistoryEntryStatus;
  statusTitle?: string;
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
                  <span className="history-meta" title={item.summary}>
                    {item.summary}
                  </span>
                  <span
                    className={`history-status-icon status-${item.status}`}
                    title={
                      item.statusTitle ??
                      (item.status === 'error'
                        ? '存在报错'
                        : item.status === 'warn'
                        ? '存在警告'
                        : '无报错')
                    }
                    aria-label={
                      item.status === 'error'
                        ? '存在报错'
                        : item.status === 'warn'
                        ? '存在警告'
                        : '正常'
                    }
                  >
                    {item.status === 'error' ? (
                      <AlertCircle size={13} />
                    ) : item.status === 'warn' ? (
                      <AlertTriangle size={13} />
                    ) : (
                      <CheckCircle2 size={13} />
                    )}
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
