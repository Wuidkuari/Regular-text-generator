import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  BezierAnchor,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
} from './easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  RgbAxis,
  RgbAxisConfig,
  RgbEditMode,
  RgbGradientConfig,
  RgbSubChannel,
  VarCategory,
  YVariableConfig,
  cloneConfig,
  convertRgbGradientToChannelBeziers,
  convertRgbTokensToLiteral,
  createChannelConfig,
  createDefaultConfig,
  createRgbVariable,
  generateText,
  normalizeTemplate,
} from './core/generator';
import { countTopLevelTemplateCommas } from './core/alphaSyntax';
import {
  extractFormulaIdentifiers,
  rewriteFormulaIdentifiers,
} from './core/mathExpr';
import { ConfigPanel } from './components/ConfigPanel';
import { CurveCard } from './components/CurveCard';
import { OutputCard } from './components/OutputCard';
import {
  HistoryCard,
  HistoryEntry,
  HistoryEntryStatus,
} from './components/HistoryCard';
import { playGenerate, playRestore, playSoftDelete, playTap } from './utils/sound';

function formatNowTime(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

let historySeq = 1;
let varIdSeq = 10;

function patchChannelWithReset(
  cur: CurveChannelConfig,
  patch: Partial<CurveChannelConfig>
): CurveChannelConfig {
  const next: CurveChannelConfig = { ...cur, ...patch };
  if (patch.easingId !== undefined || patch.power !== undefined) {
    const nextEasing = EASING_MAP[next.easingId] ?? EASINGS[0];
    next.bezierAnchors = createAnchorsFromEasing(nextEasing, next.power);
  }
  return next;
}

interface PendingDeleteX {
  varId: string;
  varName: string;
  referencingYNames: string[];
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<GeneratorConfig>(() => createDefaultConfig());
  const configRef = useRef(config);
  configRef.current = config;

  const [pendingDeleteX, setPendingDeleteX] = useState<PendingDeleteX | null>(null);
  const [pulseGenerate, setPulseGenerate] = useState(false);
  const [outputFlash, setOutputFlash] = useState(0);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);

  const result = useMemo(() => generateText(config), [config]);

  const [editableOutput, setEditableOutput] = useState<string>(() => result.outputText);

  useEffect(() => {
    setEditableOutput(result.outputText);
  }, [result.outputText]);

  const handleConfigChange = useCallback((patch: Partial<GeneratorConfig>) => {
    setActiveHistoryId(null);
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleAlphaMode = useCallback((nextAlpha: boolean) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      if (nextAlpha) {
        return { ...prev, alphaMode: true };
      }
      // Turning Alpha OFF: convert any RGB tokens in template into literal "RRGGBB"
      const rgbIds = new Set(prev.rgbVars.map((r) => r.id));
      const nextTemplate = convertRgbTokensToLiteral(prev.template, rgbIds);
      const nextActiveVarId = rgbIds.has(prev.activeVarId)
        ? prev.xVars[0]?.id ?? 'x_1'
        : prev.activeVarId;
      return {
        ...prev,
        alphaMode: false,
        template: nextTemplate,
        activeVarId: nextActiveVarId,
      };
    });
  }, []);

  const handleAddVariable = useCallback((category: VarCategory) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      const id = `${category}_${++varIdSeq}`;
      if (category === 'x') {
        const nextXVars = [
          ...prev.xVars,
          { id, channel: createChannelConfig('linear', 0, 1, 2, false) },
        ];
        // When growing from 1 -> 2 x-variables, `x` becomes `x1`: rewrite all y formulas to keep binding!
        const nextYVars =
          prev.xVars.length === 1
            ? prev.yVars.map((yv) => ({
                ...yv,
                formula: rewriteFormulaIdentifiers(yv.formula, { x: 'x1' }),
              }))
            : prev.yVars;
        return {
          ...prev,
          xVars: nextXVars,
          yVars: nextYVars,
          activeVarId: id,
        };
      }
      if (category === 'y') {
        return {
          ...prev,
          yVars: [
            ...prev.yVars,
            {
              id,
              mode: 'curve',
              formula: prev.xVars.length === 1 ? '1 - x' : '1 - x1',
              channel: createChannelConfig('linear', 0, 1, 2, false),
            },
          ],
          activeVarId: id,
        };
      }
      return {
        ...prev,
        rgbVars: [...prev.rgbVars, createRgbVariable(id)],
        activeVarId: id,
      };
    });
  }, []);

  const commitRemoveVariable = useCallback((varId: string) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      let xVars = prev.xVars;
      let yVars = prev.yVars;
      let rgbVars = prev.rgbVars;

      const xIdx = xVars.findIndex((v) => v.id === varId);
      if (xIdx !== -1 && xVars.length > 1) {
        const oldNameById = new Map<string, string>();
        xVars.forEach((xv, i) => {
          oldNameById.set(xv.id, xVars.length === 1 ? 'x' : `x${i + 1}`);
        });
        const deletedName = oldNameById.get(varId)!;
        const nextXVars = xVars.filter((v) => v.id !== varId);

        const renameMap: Record<string, string | null> = {
          [deletedName.toLowerCase()]: null,
        };
        nextXVars.forEach((xv, newIdx) => {
          const oldName = oldNameById.get(xv.id)!;
          const newName = nextXVars.length === 1 ? 'x' : `x${newIdx + 1}`;
          renameMap[oldName.toLowerCase()] = newName;
        });

        xVars = nextXVars;
        yVars = prev.yVars.map((yv) => ({
          ...yv,
          formula: rewriteFormulaIdentifiers(yv.formula, renameMap),
        }));
      } else if (yVars.some((v) => v.id === varId) && yVars.length > 1) {
        yVars = yVars.filter((v) => v.id !== varId);
      } else if (rgbVars.some((v) => v.id === varId) && rgbVars.length > 1) {
        rgbVars = rgbVars.filter((v) => v.id !== varId);
      } else {
        return prev;
      }

      const template = normalizeTemplate(
        prev.template.filter((p) => !(p.kind === 'token' && p.varId === varId))
      );
      const activeVarId =
        prev.activeVarId === varId ? xVars[0].id : prev.activeVarId;

      return { ...prev, xVars, yVars, rgbVars, template, activeVarId };
    });
  }, []);

  const handleRemoveVariable = useCallback(
    (varId: string) => {
      const cur = configRef.current;
      const xIdx = cur.xVars.findIndex((v) => v.id === varId);
      if (xIdx !== -1 && cur.xVars.length > 1) {
        const xName = `x${xIdx + 1}`;
        const referencingYNames: string[] = [];
        cur.yVars.forEach((yv, yIdx) => {
          if (yv.mode !== 'formula') return;
          const refs = extractFormulaIdentifiers(yv.formula);
          if (refs.includes(xName.toLowerCase())) {
            referencingYNames.push(cur.yVars.length === 1 ? 'y' : `y${yIdx + 1}`);
          }
        });
        if (referencingYNames.length > 0) {
          setPendingDeleteX({ varId, varName: xName, referencingYNames });
          return;
        }
      }
      commitRemoveVariable(varId);
    },
    [commitRemoveVariable]
  );

  const handleXChannelChange = useCallback(
    (varId: string, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        xVars: prev.xVars.map((v) =>
          v.id === varId ? { ...v, channel: patchChannelWithReset(v.channel, patch) } : v
        ),
      }));
    },
    []
  );

  const handleYVarChange = useCallback(
    (varId: string, patch: Partial<YVariableConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        yVars: prev.yVars.map((v) => (v.id === varId ? { ...v, ...patch } : v)),
      }));
    },
    []
  );

  const handleYChannelChange = useCallback(
    (varId: string, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        yVars: prev.yVars.map((v) =>
          v.id === varId ? { ...v, channel: patchChannelWithReset(v.channel, patch) } : v
        ),
      }));
    },
    []
  );

  const handleRgbSubChange = useCallback((varId: string, sub: RgbSubChannel) => {
    setConfig((prev) => ({
      ...prev,
      rgbVars: prev.rgbVars.map((v) =>
        v.id === varId ? { ...v, activeSub: sub } : v
      ),
    }));
  }, []);

  const handleRgbModeChange = useCallback((varId: string, rgbMode: RgbEditMode) => {
    setActiveHistoryId(null);
    setConfig((prev) => ({
      ...prev,
      rgbVars: prev.rgbVars.map((v) =>
        v.id === varId ? { ...v, rgbMode } : v
      ),
    }));
  }, []);

  const handleRgbGradientChange = useCallback(
    (varId: string, patch: Partial<RgbGradientConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId ? { ...v, gradient: { ...v.gradient, ...patch } } : v
        ),
      }));
    },
    []
  );

  const handleRgbGradientChannelChange = useCallback(
    (varId: string, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId
            ? {
                ...v,
                gradient: {
                  ...v.gradient,
                  channel: patchChannelWithReset(v.gradient.channel, patch),
                },
              }
            : v
        ),
      }));
    },
    []
  );

  const handleConvertRgbGradientToChannels = useCallback((varId: string) => {
    setActiveHistoryId(null);
    setConfig((prev) => ({
      ...prev,
      rgbVars: prev.rgbVars.map((v) =>
        v.id === varId ? convertRgbGradientToChannelBeziers(v) : v
      ),
    }));
  }, []);

  const handleRgbAxisChange = useCallback(
    (varId: string, axis: RgbAxis, patch: Partial<RgbAxisConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId ? { ...v, [axis]: { ...v[axis], ...patch } } : v
        ),
      }));
    },
    []
  );

  const handleRgbAxisChannelChange = useCallback(
    (varId: string, axis: RgbAxis, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => ({
        ...prev,
        rgbVars: prev.rgbVars.map((v) =>
          v.id === varId
            ? {
                ...v,
                [axis]: {
                  ...v[axis],
                  channel: patchChannelWithReset(v[axis].channel, patch),
                },
              }
            : v
        ),
      }));
    },
    []
  );

  const handleAnchorsChange = useCallback(
    (varId: string, nextAnchors: BezierAnchor[], rgbAxis?: RgbAxis) => {
      setActiveHistoryId(null);
      setConfig((prev) => {
        if (rgbAxis) {
          return {
            ...prev,
            rgbVars: prev.rgbVars.map((v) =>
              v.id === varId
                ? {
                    ...v,
                    [rgbAxis]: {
                      ...v[rgbAxis],
                      channel: { ...v[rgbAxis].channel, bezierAnchors: nextAnchors },
                    },
                  }
                : v
            ),
          };
        }
        if (prev.rgbVars.some((v) => v.id === varId)) {
          return {
            ...prev,
            rgbVars: prev.rgbVars.map((v) =>
              v.id === varId
                ? {
                    ...v,
                    gradient: {
                      ...v.gradient,
                      channel: { ...v.gradient.channel, bezierAnchors: nextAnchors },
                    },
                  }
                : v
            ),
          };
        }
        if (prev.xVars.some((v) => v.id === varId)) {
          return {
            ...prev,
            xVars: prev.xVars.map((v) =>
              v.id === varId
                ? { ...v, channel: { ...v.channel, bezierAnchors: nextAnchors } }
                : v
            ),
          };
        }
        return {
          ...prev,
          yVars: prev.yVars.map((v) =>
            v.id === varId
              ? { ...v, channel: { ...v.channel, bezierAnchors: nextAnchors } }
              : v
          ),
        };
      });
    },
    []
  );

  const handleResetAnchors = useCallback((varId: string, rgbAxis?: RgbAxis) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      const resetCh = (ch: CurveChannelConfig): CurveChannelConfig => {
        const easing = EASING_MAP[ch.easingId] ?? EASINGS[0];
        return { ...ch, bezierAnchors: createAnchorsFromEasing(easing, ch.power) };
      };
      if (rgbAxis) {
        return {
          ...prev,
          rgbVars: prev.rgbVars.map((v) =>
            v.id === varId
              ? {
                  ...v,
                  [rgbAxis]: { ...v[rgbAxis], channel: resetCh(v[rgbAxis].channel) },
                }
              : v
          ),
        };
      }
      if (prev.rgbVars.some((v) => v.id === varId)) {
        return {
          ...prev,
          rgbVars: prev.rgbVars.map((v) =>
            v.id === varId
              ? {
                  ...v,
                  gradient: {
                    ...v.gradient,
                    channel: resetCh(v.gradient.channel),
                  },
                }
              : v
          ),
        };
      }
      if (prev.xVars.some((v) => v.id === varId)) {
        return {
          ...prev,
          xVars: prev.xVars.map((v) =>
            v.id === varId ? { ...v, channel: resetCh(v.channel) } : v
          ),
        };
      }
      return {
        ...prev,
        yVars: prev.yVars.map((v) =>
          v.id === varId ? { ...v, channel: resetCh(v.channel) } : v
        ),
      };
    });
  }, []);

  const handleImportConfig = useCallback((nextCfg: GeneratorConfig) => {
    setActiveHistoryId(null);
    setConfig(nextCfg);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 260);
  }, []);

  const handleExplicitGenerate = useCallback(() => {
    playGenerate();
    setEditableOutput(result.outputText);
    setOutputFlash((n) => n + 1);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 260);

    const hasTemplateContent = config.template.some((p) =>
      p.kind === 'token' ? true : p.value.length > 0
    );
    if (!hasTemplateContent && !result.outputText) return;

    const alphaSyntaxError = Boolean(
      config.alphaMode &&
        (result.alphaTemplateReport?.hasErrors || result.alphaOutputReport?.hasErrors)
    );
    const hasError = !result.ok || !result.allValid || alphaSyntaxError;
    const hasWarn = Boolean(
      config.alphaMode &&
        (result.hasOutOfBounds ||
          result.alphaTemplateReport?.hasOverlapWarnings ||
          result.alphaOutputReport?.hasOverlapWarnings)
    );
    const status: HistoryEntryStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';
    const statusTitle = hasError
      ? result.errorMessage ??
        result.alphaTemplateReport?.issues.find((i) => i.severity === 'error')?.message ??
        result.alphaOutputReport?.issues.find((i) => i.severity === 'error')?.message ??
        '存在报错'
      : hasWarn
      ? result.hasOutOfBounds
        ? '存在数值超限警告'
        : '存在同槽位效果重叠警告'
      : '生成正常';

    const charCount = result.outputText.length;
    let summary: string;

    if (config.alphaMode) {
      const varCount = config.xVars.length + config.yVars.length + config.rgbVars.length;
      if (!hasError) {
        // Count slot-separating top-level commas outside <...>, (...), [...], {...}
        const genericParts = config.template.map((p) =>
          p.kind === 'text'
            ? { kind: 'text' as const, value: p.value }
            : { kind: 'token' as const, tokenId: p.varId }
        );
        const topCommas = countTopLevelTemplateCommas(genericParts);
        const slotItemCount = topCommas === 0 ? 1 : config.sampleCount * topCommas;
        summary = `Alpha 模式 · ${varCount}变量 · ${slotItemCount}项 · ${charCount}字`;
      } else {
        summary = `Alpha 模式 · ${varCount}变量 · ${charCount}字`;
      }
    } else {
      const varCount = config.xVars.length + config.yVars.length;
      summary = `普通模式 · ${varCount}变量 · ${config.sampleCount}点 · ${charCount}字`;
    }

    const id = `hist_${Date.now()}_${historySeq++}`;
    const entry: HistoryEntry = {
      id,
      timestamp: formatNowTime(),
      summary,
      charCount,
      status,
      statusTitle,
      outputText: result.outputText || result.errorMessage || '生成失败',
      config: cloneConfig(config),
    };
    setHistory((prev) => [entry, ...prev].slice(0, 50));
    setActiveHistoryId(id);
  }, [config, result]);

  const handleRestoreHistory = useCallback((entry: HistoryEntry) => {
    playRestore();
    setConfig(cloneConfig(entry.config));
    setEditableOutput(entry.outputText);
    setOutputFlash((n) => n + 1);
    setActiveHistoryId(entry.id);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 200);
  }, []);

  const handleDeleteHistory = useCallback((id: string) => {
    playSoftDelete();
    setHistory((prev) => prev.filter((item) => item.id !== id));
    setActiveHistoryId((cur) => (cur === id ? null : cur));
  }, []);

  const handleClearHistory = useCallback(() => {
    playSoftDelete();
    setHistory([]);
    setActiveHistoryId(null);
  }, []);

  const handleToggleClampBounds = useCallback((next: boolean) => {
    setConfig((prev) => ({ ...prev, alphaClampBounds: next }));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleExplicitGenerate();
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, [handleExplicitGenerate]);

  return (
    <main className="app-shell">
      <div className="app-grid">
        <div className="left-stack">
          <ConfigPanel
            config={config}
            formulaErrors={result.formulaErrors}
            alphaTemplateReport={result.alphaTemplateReport}
            pulseGenerate={pulseGenerate}
            onChange={handleConfigChange}
            onToggleAlphaMode={handleToggleAlphaMode}
            onAddVariable={handleAddVariable}
            onRemoveVariable={handleRemoveVariable}
            onXChannelChange={handleXChannelChange}
            onYVarChange={handleYVarChange}
            onYChannelChange={handleYChannelChange}
            onRgbSubChange={handleRgbSubChange}
            onRgbModeChange={handleRgbModeChange}
            onRgbGradientChange={handleRgbGradientChange}
            onRgbGradientChannelChange={handleRgbGradientChannelChange}
            onConvertRgbGradientToChannels={handleConvertRgbGradientToChannels}
            onRgbAxisChange={handleRgbAxisChange}
            onRgbAxisChannelChange={handleRgbAxisChannelChange}
            onImportConfig={handleImportConfig}
            onGenerate={handleExplicitGenerate}
          />

          <HistoryCard
            entries={history}
            activeId={activeHistoryId}
            onRestore={handleRestoreHistory}
            onDelete={handleDeleteHistory}
            onClear={handleClearHistory}
          />
        </div>

        <div className="right-stack">
          <CurveCard
            config={config}
            samples={result.samples}
            onAnchorsChange={handleAnchorsChange}
            onResetAnchors={handleResetAnchors}
          />
          <OutputCard
            result={result}
            outputText={editableOutput}
            alphaMode={config.alphaMode}
            alphaClampBounds={config.alphaClampBounds}
            flashTrigger={outputFlash}
            onToggleClampBounds={handleToggleClampBounds}
            onOutputChange={setEditableOutput}
          />
        </div>
      </div>
      {/* Confirmation Modal when deleting an x variable referenced by y formula(s) */}
      {pendingDeleteX && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除变量"
          onClick={() => setPendingDeleteX(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title confirm-modal-title">
                <AlertTriangle size={15} />
                <span>确认删除变量 {pendingDeleteX.varName}</span>
              </h3>
              <button
                type="button"
                className="modal-close"
                onClick={() => {
                  playTap();
                  setPendingDeleteX(null);
                }}
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>
            <p className="confirm-modal-desc">
              变量 <strong>{pendingDeleteX.varName}</strong> 当前已被以下变量的函数表达式引用：
              <strong className="confirm-ref-list">
                {pendingDeleteX.referencingYNames.join('、')}
              </strong>
              。确定删除吗？
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  playTap();
                  setPendingDeleteX(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="confirm-danger-btn"
                onClick={() => {
                  const targetId = pendingDeleteX.varId;
                  setPendingDeleteX(null);
                  playSoftDelete();
                  commitRemoveVariable(targetId);
                }}
              >
                确定删除
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

export default App;
