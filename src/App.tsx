import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BezierAnchor,
  EASING_MAP,
  EASINGS,
  createAnchorsFromEasing,
} from './easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  TokenKey,
  cloneConfig,
  createDefaultConfig,
  generateText,
} from './core/generator';
import { ConfigPanel } from './components/ConfigPanel';
import { CurveCard } from './components/CurveCard';
import { OutputCard } from './components/OutputCard';
import { HistoryCard, HistoryEntry } from './components/HistoryCard';

function formatNowTime(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

let historySeq = 1;

export const App: React.FC = () => {
  const [config, setConfig] = useState<GeneratorConfig>(() => createDefaultConfig());
  const [pulseGenerate, setPulseGenerate] = useState(false);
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

  const handleChannelChange = useCallback(
    (channel: TokenKey, patch: Partial<CurveChannelConfig>) => {
      setActiveHistoryId(null);
      setConfig((prev) => {
        const key = channel === 'x' ? 'xChannel' : 'yChannel';
        const cur = prev[key];
        const next: CurveChannelConfig = { ...cur, ...patch };
        if (patch.easingId !== undefined || patch.power !== undefined) {
          const nextEasing = EASING_MAP[next.easingId] ?? EASINGS[0];
          next.bezierAnchors = createAnchorsFromEasing(nextEasing, next.power);
        }
        return { ...prev, [key]: next };
      });
    },
    []
  );

  const handleAnchorsChange = useCallback(
    (channel: TokenKey, nextAnchors: BezierAnchor[]) => {
      setActiveHistoryId(null);
      setConfig((prev) => {
        const key = channel === 'x' ? 'xChannel' : 'yChannel';
        return {
          ...prev,
          [key]: { ...prev[key], bezierAnchors: nextAnchors },
        };
      });
    },
    []
  );

  const handleResetAnchors = useCallback((channel: TokenKey) => {
    setActiveHistoryId(null);
    setConfig((prev) => {
      const key = channel === 'x' ? 'xChannel' : 'yChannel';
      const cur = prev[key];
      const easing = EASING_MAP[cur.easingId] ?? EASINGS[0];
      return {
        ...prev,
        [key]: {
          ...cur,
          bezierAnchors: createAnchorsFromEasing(easing, cur.power),
        },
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
    setEditableOutput(result.outputText);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 260);

    if (result.ok && result.outputText) {
      const chCfg =
        config.activeChannel === 'x' ? config.xChannel : config.yChannel;
      const easing = EASING_MAP[chCfg.easingId] ?? EASINGS[0];
      const summary =
        config.activeChannel === 'y' && config.yMode === 'formula'
          ? `y=${config.yFormula.trim()} · ${config.sampleCount}点`
          : `${easing.name} · ${config.sampleCount}点`;

      const id = `hist_${Date.now()}_${historySeq++}`;
      const entry: HistoryEntry = {
        id,
        timestamp: formatNowTime(),
        summary,
        charCount: result.outputText.length,
        outputText: result.outputText,
        config: cloneConfig(config),
      };
      setHistory((prev) => [entry, ...prev].slice(0, 50));
      setActiveHistoryId(id);
    }
  }, [config, result]);

  const handleRestoreHistory = useCallback((entry: HistoryEntry) => {
    setConfig(cloneConfig(entry.config));
    setEditableOutput(entry.outputText);
    setActiveHistoryId(entry.id);
    setPulseGenerate(true);
    setTimeout(() => setPulseGenerate(false), 200);
  }, []);

  const handleDeleteHistory = useCallback((id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    setActiveHistoryId((cur) => (cur === id ? null : cur));
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    setActiveHistoryId(null);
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

  const activeChannelCfg =
    config.activeChannel === 'x' ? config.xChannel : config.yChannel;
  const activeEasing = EASING_MAP[activeChannelCfg.easingId] ?? EASINGS[0];
  const fileStem =
    config.activeChannel === 'y' && config.yMode === 'formula'
      ? 'y-formula'
      : `${config.activeChannel}-${activeEasing.name}`;

  return (
    <main className="app-shell">
      <div className="app-grid">
        <div className="left-stack">
          <ConfigPanel
            config={config}
            formulaError={result.formulaError}
            pulseGenerate={pulseGenerate}
            onChange={handleConfigChange}
            onChannelChange={handleChannelChange}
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
            activeChannel={config.activeChannel}
            xChannel={config.xChannel}
            yChannel={config.yChannel}
            yMode={config.yMode}
            yFormula={config.yFormula}
            precision={config.precision}
            samples={result.samples}
            onAnchorsChange={handleAnchorsChange}
            onResetAnchors={handleResetAnchors}
          />
          <OutputCard
            result={result}
            outputText={editableOutput}
            fileStem={fileStem}
            onOutputChange={setEditableOutput}
          />
        </div>
      </div>
    </main>
  );
};

export default App;
