import React, { useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import { BezierAnchor } from '../easings/easings';
import { NumericInput } from './NumericInput';

interface BezierNodeParamDialogProps {
  anchor: BezierAnchor;
  anchorIdx: number;
  totalAnchors: number;
  prevX: number;
  nextX: number;
  leftValue: number;
  rightValue: number;
  valLabel: string;
  lockEndAnchor: boolean;
  onUpdateAnchor: (anchorId: string, nextAnchor: BezierAnchor) => void;
  onSetNodeMode: (anchorId: string, mode: 'aligned' | 'broken' | 'linear') => void;
  onClose: () => void;
}

const EPS = 1e-6;

const BezierNodeParamDialogInner: React.FC<BezierNodeParamDialogProps> = ({
  anchor,
  anchorIdx,
  totalAnchors,
  prevX,
  nextX,
  leftValue,
  rightValue,
  valLabel,
  lockEndAnchor,
  onUpdateAnchor,
  onSetNodeMode,
  onClose,
}) => {
  const isStart = anchorIdx === 0;
  const isEnd = anchorIdx === totalAnchors - 1;
  const isInterior = !isStart && !isEnd;
  const spanVal = rightValue - leftValue;
  const mappedY = leftValue + spanVal * anchor.y;
  const inLen = Math.hypot(anchor.inHandle.dx, anchor.inHandle.dy);
  const inDeg =
    inLen > 1e-6
      ? (Math.atan2(anchor.inHandle.dy, anchor.inHandle.dx) * 180) / Math.PI
      : 0;
  const outLen = Math.hypot(anchor.outHandle.dx, anchor.outHandle.dy);
  const outDeg =
    outLen > 1e-6
      ? (Math.atan2(anchor.outHandle.dy, anchor.outHandle.dx) * 180) / Math.PI
      : 0;

  const commitX = useCallback(
    (x: number) => {
      const clamped = Math.max(prevX + 0.001, Math.min(nextX - 0.001, x));
      if (Math.abs(clamped - anchor.x) < EPS) return;
      onUpdateAnchor(anchor.id, {
        ...anchor,
        x: clamped,
        inHandle: { ...anchor.inHandle },
        outHandle: { ...anchor.outHandle },
      });
    },
    [anchor, prevX, nextX, onUpdateAnchor]
  );

  const commitY = useCallback(
    (y: number) => {
      if (Math.abs(y - anchor.y) < EPS) return;
      onUpdateAnchor(anchor.id, {
        ...anchor,
        y,
        inHandle: { ...anchor.inHandle },
        outHandle: { ...anchor.outHandle },
      });
    },
    [anchor, onUpdateAnchor]
  );

  const commitMappedY = useCallback(
    (mv: number) => {
      if (Math.abs(spanVal) < 1e-9) return;
      const y = (mv - leftValue) / spanVal;
      if (Math.abs(y - anchor.y) < EPS) return;
      onUpdateAnchor(anchor.id, {
        ...anchor,
        y,
        inHandle: { ...anchor.inHandle },
        outHandle: { ...anchor.outHandle },
      });
    },
    [anchor, leftValue, spanVal, onUpdateAnchor]
  );

  const commitInHandle = useCallback(
    (nextDx: number, nextDy: number) => {
      const dx = Math.max(-1.5, Math.min(isEnd ? 0 : 1.5, nextDx));
      const dy = nextDy;
      if (
        Math.abs(dx - anchor.inHandle.dx) < EPS &&
        Math.abs(dy - anchor.inHandle.dy) < EPS
      ) {
        return;
      }
      const out = { ...anchor.outHandle };
      if (isInterior && anchor.handleMode === 'aligned') {
        const lenIn = Math.hypot(dx, dy);
        const lenOut = Math.hypot(out.dx, out.dy);
        if (lenIn > 1e-4 && lenOut > 1e-4) {
          out.dx = (-dx / lenIn) * lenOut;
          out.dy = (-dy / lenIn) * lenOut;
        }
      }
      onUpdateAnchor(anchor.id, {
        ...anchor,
        inHandle: { dx, dy },
        outHandle: out,
      });
    },
    [anchor, isEnd, isInterior, onUpdateAnchor]
  );

  const commitOutHandle = useCallback(
    (nextDx: number, nextDy: number) => {
      const dx = Math.max(isStart ? 0 : -1.5, Math.min(1.5, nextDx));
      const dy = nextDy;
      if (
        Math.abs(dx - anchor.outHandle.dx) < EPS &&
        Math.abs(dy - anchor.outHandle.dy) < EPS
      ) {
        return;
      }
      const inp = { ...anchor.inHandle };
      if (isInterior && anchor.handleMode === 'aligned') {
        const lenOut = Math.hypot(dx, dy);
        const lenIn = Math.hypot(inp.dx, inp.dy);
        if (lenOut > 1e-4 && lenIn > 1e-4) {
          inp.dx = (-dx / lenOut) * lenIn;
          inp.dy = (-dy / lenOut) * lenIn;
        }
      }
      onUpdateAnchor(anchor.id, {
        ...anchor,
        inHandle: inp,
        outHandle: { dx, dy },
      });
    },
    [anchor, isStart, isInterior, onUpdateAnchor]
  );

  const backdropDownRef = useRef(false);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="curve-node-editor-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="编辑贝塞尔节点参数"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropDownRef.current = false;
      }}
    >
      <div
        className="curve-node-editor-dialog"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="curve-node-editor-header">
          <div className="curve-node-editor-title">
            <SlidersHorizontal size={13} />
            <span>
              节点参数 · #{anchorIdx + 1}（{isStart ? '起点' : isEnd ? '终点' : '中间节点'}）
            </span>
          </div>
          <button
            type="button"
            className="curve-node-close-btn"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="curve-node-editor-body">
          <div className="curve-node-editor-section">
            <div className="curve-node-editor-sec-title">节点坐标</div>
            <div className="curve-node-editor-grid-3">
              <div className="field-group">
                <label className="field-label" htmlFor="node-edit-t">
                  时间 t
                </label>
                {isInterior ? (
                  <NumericInput
                    id="node-edit-t"
                    className="dark-input"
                    value={Number(anchor.x.toFixed(4))}
                    mode="decimal"
                    allowNegative={false}
                    min={Number((prevX + 0.001).toFixed(4))}
                    max={Number((nextX - 0.001).toFixed(4))}
                    fallback={anchor.x}
                    onCommit={commitX}
                  />
                ) : (
                  <input
                    id="node-edit-t"
                    type="text"
                    className="dark-input locked-input"
                    value={isStart ? '0' : '1'}
                    disabled
                    readOnly
                  />
                )}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="node-edit-y">
                  归一化 y
                </label>
                {isEnd && lockEndAnchor ? (
                  <input
                    id="node-edit-y"
                    type="text"
                    className="dark-input locked-input"
                    value="1"
                    disabled
                    readOnly
                  />
                ) : (
                  <NumericInput
                    id="node-edit-y"
                    className="dark-input"
                    value={Number(anchor.y.toFixed(4))}
                    mode="decimal"
                    allowNegative
                    fallback={anchor.y}
                    onCommit={commitY}
                  />
                )}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="node-edit-mapped">
                  映射值 ({valLabel})
                </label>
                {(isEnd && lockEndAnchor) || Math.abs(spanVal) < 1e-9 ? (
                  <input
                    id="node-edit-mapped"
                    type="text"
                    className="dark-input locked-input"
                    value={String(Number(mappedY.toFixed(4)))}
                    disabled
                    readOnly
                  />
                ) : (
                  <NumericInput
                    id="node-edit-mapped"
                    className="dark-input"
                    value={Number(mappedY.toFixed(4))}
                    mode="decimal"
                    allowNegative
                    fallback={mappedY}
                    onCommit={commitMappedY}
                  />
                )}
              </div>
            </div>
          </div>

          {isInterior && (
            <div className="curve-node-editor-section">
              <div className="curve-node-editor-sec-title">手柄模式</div>
              <div className="mini-segment curve-node-mode-seg" role="group">
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    anchor.handleMode === 'aligned' && (inLen > 1e-4 || outLen > 1e-4)
                      ? 'active'
                      : ''
                  }`}
                  onClick={() => onSetNodeMode(anchor.id, 'aligned')}
                >
                  连续贝塞尔
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    anchor.handleMode === 'broken' && (inLen > 1e-4 || outLen > 1e-4)
                      ? 'active'
                      : ''
                  }`}
                  onClick={() => onSetNodeMode(anchor.id, 'broken')}
                >
                  断开贝塞尔
                </button>
                <button
                  type="button"
                  className={`mini-seg-btn seg-cyan ${
                    inLen <= 1e-4 && outLen <= 1e-4 ? 'active' : ''
                  }`}
                  onClick={() => onSetNodeMode(anchor.id, 'linear')}
                >
                  线性角点
                </button>
              </div>
            </div>
          )}

          <div className="curve-node-editor-handles">
            {!isStart && (
              <div className="curve-node-editor-section">
                <div className="curve-node-editor-sec-title">
                  <span>左控制杆 (In)</span>
                  <span className="curve-node-handle-meta">
                    L {inLen.toFixed(3)} · {inDeg.toFixed(1)}°
                  </span>
                </div>
                <div className="curve-node-editor-grid-2">
                  <div className="field-group">
                    <label className="field-label" htmlFor="node-edit-indx">
                      Δt (dx)
                    </label>
                    <NumericInput
                      id="node-edit-indx"
                      className="dark-input"
                      value={Number(anchor.inHandle.dx.toFixed(4))}
                      mode="decimal"
                      allowNegative
                      min={-1.5}
                      max={isEnd ? 0 : 1.5}
                      fallback={anchor.inHandle.dx}
                      onCommit={(dx) => commitInHandle(dx, anchor.inHandle.dy)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="node-edit-indy">
                      Δy (dy)
                    </label>
                    <NumericInput
                      id="node-edit-indy"
                      className="dark-input"
                      value={Number(anchor.inHandle.dy.toFixed(4))}
                      mode="decimal"
                      allowNegative
                      fallback={anchor.inHandle.dy}
                      onCommit={(dy) => commitInHandle(anchor.inHandle.dx, dy)}
                    />
                  </div>
                </div>
              </div>
            )}

            {!isEnd && (
              <div className="curve-node-editor-section">
                <div className="curve-node-editor-sec-title">
                  <span>右控制杆 (Out)</span>
                  <span className="curve-node-handle-meta">
                    L {outLen.toFixed(3)} · {outDeg.toFixed(1)}°
                  </span>
                </div>
                <div className="curve-node-editor-grid-2">
                  <div className="field-group">
                    <label className="field-label" htmlFor="node-edit-outdx">
                      Δt (dx)
                    </label>
                    <NumericInput
                      id="node-edit-outdx"
                      className="dark-input"
                      value={Number(anchor.outHandle.dx.toFixed(4))}
                      mode="decimal"
                      allowNegative
                      min={isStart ? 0 : -1.5}
                      max={1.5}
                      fallback={anchor.outHandle.dx}
                      onCommit={(dx) => commitOutHandle(dx, anchor.outHandle.dy)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="node-edit-outdy">
                      Δy (dy)
                    </label>
                    <NumericInput
                      id="node-edit-outdy"
                      className="dark-input"
                      value={Number(anchor.outHandle.dy.toFixed(4))}
                      mode="decimal"
                      allowNegative
                      fallback={anchor.outHandle.dy}
                      onCommit={(dy) => commitOutHandle(anchor.outHandle.dx, dy)}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const BezierNodeParamDialog = React.memo(BezierNodeParamDialogInner);
