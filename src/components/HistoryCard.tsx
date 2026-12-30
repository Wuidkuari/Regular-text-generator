import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Maximize2,
  Minimize2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  GeneratorConfig,
  getAllVariableMetas,
  normalizeTemplate,
} from '../core/generator';
import { computeAlphaCharColors } from '../core/alphaSyntax';
import { EASING_MAP, EASINGS } from '../easings/easings';
import { RGB_GRADIENT_ALGO_MAP } from '../core/colorGradient';
import {
  AppWorkspaceMode,
  QuickPositionConfig,
  QuickSubFeature,
  resolveQuickDuration,
} from '../core/quickGen';
import { AqConvertConfig } from '../core/aqConverter';
import { ArgConvertConfig } from '../core/argConverter';
import { SpacingConvertConfig } from '../core/spacingConverter';
import { BEAT_SWAP_PATTERNS, BEAT_SWAP_SV_PRESETS, BeatSwapConfig } from '../core/beatSwap';
import { FakeFixConfig } from '../core/fakeOverflowFix';
import { ChartOrganizeConfig, describeOrganizeAction } from '../core/chartOrganizer';
import { HoldSpectrumConfig, getEndLaneForStart } from '../core/holdSpectrum';
import { UI_TEXT } from '../config/uiText';
import { playTap } from '../utils/sound';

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
  workspaceMode?: AppWorkspaceMode;
  quickSubFeature?: QuickSubFeature;
  quickConfig?: QuickPositionConfig;
  aqConfig?: AqConvertConfig;
  argConfig?: ArgConvertConfig;
  spacingConfig?: SpacingConvertConfig;
  spectrumConfig?: HoldSpectrumConfig;
  organizeConfig?: ChartOrganizeConfig;
  beatSwapConfig?: BeatSwapConfig;
  fakeFixConfig?: FakeFixConfig;
  baseRingSpeed?: number;
  seedRefreshCount?: number;
}

export interface HistoryRefreshSignal {
  id: string;
  tick: number;
}

interface HistoryCardProps {
  entries: HistoryEntry[];
  activeId: string | null;
  refreshSignal?: HistoryRefreshSignal | null;
  onRestore: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
}

function describeQuickChips(q: QuickPositionConfig): Array<{ label: string; cls: string }> {
  const chips: Array<{ label: string; cls: string }> = [];
  const dur = resolveQuickDuration(
    q.durationExpr,
    q.bpm,
    q.useSvFunction ? q.maxFuncDiv : q.div,
    q.useSvFunction ? 65536 : 500
  );
  if (q.positionMode === 'hold_tail') {
    chips.push({ label: 'Hold 尾判', cls: 'hist-var-rgb' });
  } else if (q.positionMode === 'slide') {
    chips.push({ label: 'Slide 模式', cls: 'hist-var-rgb' });
  }
  chips.push({
    label: q.useSvFunction
      ? `BPM ${q.bpm} · SV函数≤{${q.maxFuncDiv}} · ${dur.ok ? dur.actualBeatLabel : q.durationExpr}`
      : `BPM ${q.bpm} · {${q.div}} · ${dur.ok ? dur.actualBeatLabel : q.durationExpr}`,
    cls: 'hist-var-x',
  });
  if (q.positionMode === 'slide') {
    if (q.flipAnglevOnNegSv) {
      chips.push({ label: `ANGLEV翻转 ${q.flipAnglevBaseDeg}°`, cls: 'hist-var-rgb' });
    }
  } else {
    chips.push({
      label: `SPAWN ${q.spawnRadius} → DEST ${q.destroyRadius}`,
      cls: 'hist-var-x',
    });
  }
  chips.push({
    label: q.targets.length === 0 ? '对象: 全局' : `对象: ${q.targets.join('+')}`,
    cls: 'hist-var-rgb',
  });
  if (q.mode === 'formula') {
    chips.push({
      label: `${q.positionMode === 'slide' ? 'p' : 'r'} = ${q.formula.trim() || '—'}`,
      cls: 'hist-var-x',
    });
  } else {
    const e = EASING_MAP[q.channel.easingId] ?? EASINGS[0];
    const shape = q.channel.useBezierEdit
      ? `贝塞尔(${q.channel.bezierAnchors.length}点)`
      : `${e.indexLabel}.${e.name}`;
    chips.push({ label: `曲线: ${shape}`, cls: 'hist-var-x' });
  }
  return chips;
}

function formatWrapLabel(cfg: GeneratorConfig): string {
  if (cfg.wrapMode === 'items') {
    return cfg.wrapEvery > 0 ? `每 ${cfg.wrapEvery} 项换行` : '不换行';
  }
  if (cfg.wrapChars <= 0) return '不换行';
  return `每 ${cfg.wrapChars} 字换行${cfg.wrapPreserveItems ? '·保项' : ''}`;
}

function describeVariables(cfg: GeneratorConfig): Array<{ label: string; cls: string }> {
  const chips: Array<{ label: string; cls: string }> = [];
  cfg.xVars.forEach((xv) => {
    if (xv.mode === 'formula') {
      chips.push({
        label: `${xv.name} = ${xv.formula.trim() || '—'}`,
        cls: 'hist-var-x',
      });
    } else {
      const e = EASING_MAP[xv.channel.easingId] ?? EASINGS[0];
      const shape = xv.channel.useBezierEdit
        ? `贝塞尔(${xv.channel.bezierAnchors.length}点)`
        : `${e.indexLabel}.${e.name}`;
      chips.push({
        label: `${xv.name}: ${shape} [${xv.channel.leftValue}→${xv.channel.rightValue}]`,
        cls: 'hist-var-x',
      });
    }
  });
  if (cfg.alphaMode) {
    cfg.rgbVars.forEach((rv, idx) => {
      const name = cfg.rgbVars.length === 1 ? 'RGB' : `RGB${idx + 1}`;
      if (rv.rgbMode === 'gradient') {
        const algo = RGB_GRADIENT_ALGO_MAP[rv.gradient.algorithm]?.shortLabel ?? rv.gradient.algorithm;
        const modeTxt =
          rv.gradient.mode === 'formula'
            ? `Progress=${rv.gradient.formula.trim()}`
            : algo;
        chips.push({
          label: `${name}: #${rv.gradient.startHex}→#${rv.gradient.endHex} (${modeTxt})`,
          cls: 'hist-var-rgb',
        });
      } else {
        const parts = (['R', 'G', 'B'] as const).map((ax) =>
          rv[ax].mode === 'formula' ? `${ax}=${rv[ax].formula.trim()}` : `${ax}:曲线`
        );
        chips.push({
          label: `${name}: ${parts.join(' · ')}`,
          cls: 'hist-var-rgb',
        });
      }
    });
  }
  return chips;
}

const renderTemplatePreview = (cfg: GeneratorConfig): React.ReactNode => {
  const metas = new Map(getAllVariableMetas(cfg).map((m) => [m.id, m]));
  const parts = normalizeTemplate(cfg.template);
  if (parts.length === 0) return <span className="dim">（空模板）</span>;
  if (!cfg.alphaMode) {
    return parts.map((p, idx) => {
      if (p.kind === 'text') {
        return <React.Fragment key={idx}>{p.value}</React.Fragment>;
      }
      const meta = metas.get(p.varId);
      if (!meta) return null;
      return (
        <span key={idx} className={`hist-tpl-tok ${meta.colorClass}`}>
          {meta.name}
        </span>
      );
    });
  }

  let flat = '';
  const offsets: number[] = [];
  for (const p of parts) {
    offsets.push(flat.length);
    flat += p.kind === 'text' ? p.value : '\uE002';
  }
  const colors = computeAlphaCharColors(flat);
  return parts.map((p, idx) => {
    if (p.kind === 'token') {
      const meta = metas.get(p.varId);
      if (!meta) return null;
      return (
        <span key={idx} className={`hist-tpl-tok ${meta.colorClass}`}>
          {meta.name}
        </span>
      );
    }
    const base = offsets[idx];
    const txt = p.value;
    const segs: React.ReactNode[] = [];
    let s = 0;
    while (s < txt.length) {
      const k = colors[base + s];
      let e = s + 1;
      while (e < txt.length && colors[base + e] === k) e++;
      const slice = txt.slice(s, e);
      segs.push(
        k === 'plain' ? (
          <React.Fragment key={`${idx}-${s}`}>{slice}</React.Fragment>
        ) : (
          <span key={`${idx}-${s}`} className={`alpha-syn-${k}`}>
            {slice}
          </span>
        )
      );
      s = e;
    }
    return <React.Fragment key={idx}>{segs}</React.Fragment>;
  });
};

const HistoryCardInner: React.FC<HistoryCardProps> = ({
  entries,
  activeId,
  refreshSignal,
  onRestore,
  onDelete,
  onClear,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [pulsingId, setPulsingId] = useState<string | null>(null);
  const [pulseKey, setPulseKey] = useState(0);

  useEffect(() => {
    if (!refreshSignal) return;
    setPulsingId(refreshSignal.id);
    setPulseKey(refreshSignal.tick);
    const timer = setTimeout(() => {
      setPulsingId((cur) => (cur === refreshSignal.id ? null : cur));
    }, 1500);
    return () => clearTimeout(timer);
  }, [refreshSignal]);

  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded]);

  const renderStatusIcon = (item: HistoryEntry) => (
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
  );

  return (
    <>
      <section className="panel-card history-card" aria-label={UI_TEXT.history.title}>
        <div className="panel-header">
          <div>
            <div className="panel-eyebrow">{UI_TEXT.history.eyebrow}</div>
            <h2 className="panel-title">{UI_TEXT.history.title}</h2>
          </div>
          {entries.length > 0 && (
            <div className="history-header-actions">
              <button
                type="button"
                className="ghost-btn compact-btn"
                title="展开历史生成详情"
                onClick={() => {
                  playTap();
                  setIsExpanded(true);
                }}
              >
                <Maximize2 size={12} />
                <span>展开</span>
              </button>
              <button
                type="button"
                className="ghost-btn compact-btn"
                onClick={onClear}
              >
                <Trash2 size={12} />
                <span>{UI_TEXT.history.clearBtn}</span>
              </button>
            </div>
          )}
        </div>

        {entries.length === 0 ? (
          <div className="history-empty">{UI_TEXT.history.emptyText}</div>
        ) : (
          <div className="history-list">
            {entries.map((item) => {
              const isActive = item.id === activeId;
              const isPulsing = item.id === pulsingId;
              return (
                <div
                  key={isPulsing ? `${item.id}-${pulseKey}` : item.id}
                  className={`history-item ${isActive ? 'active' : ''} ${
                    isPulsing ? 'seed-refreshed' : ''
                  }`}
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
                    {isPulsing && (
                      <span
                        className="history-seed-flash-icon"
                        role="status"
                        title="已刷新随机种子"
                        aria-label="已刷新随机种子"
                      >
                        <RefreshCw size={11} />
                      </span>
                    )}
                    {renderStatusIcon(item)}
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

      {/* Centered Multi-Column Expanded History Modal (portaled to document.body) */}
      {isExpanded &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fullscreen-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="历史生成详情"
            onClick={() => setIsExpanded(false)}
          >
          <div
            className="fullscreen-shell history-modal-shell"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="fullscreen-header">
              <div className="fullscreen-title-group">
                <h2 className="panel-title">{UI_TEXT.history.title}</h2>
                <span className="pill pill-neutral">{entries.length} 条记录</span>
              </div>
              <div className="output-actions">
                {entries.length > 0 && (
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => {
                      onClear();
                      setIsExpanded(false);
                    }}
                  >
                    <Trash2 size={13} />
                    <span>{UI_TEXT.history.clearBtn}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    playTap();
                    setIsExpanded(false);
                  }}
                >
                  <Minimize2 size={13} />
                  <span>收起</span>
                </button>
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="history-empty">{UI_TEXT.history.emptyText}</div>
            ) : (
              <div className="history-expanded-grid">
                {entries.map((item) => {
                  const isActive = item.id === activeId;
                  const isPulsing = item.id === pulsingId;
                  const isQuick = item.workspaceMode === 'quick';
                  const isAq = isQuick && item.quickSubFeature === 'aq_sv' && Boolean(item.aqConfig);
                  const isArg = isQuick && item.quickSubFeature === 'arg_sv' && Boolean(item.argConfig);
                  const isSpacing =
                    isQuick && item.quickSubFeature === 'spacing_sv' && Boolean(item.spacingConfig);
                  const isSpectrum =
                    isQuick && item.quickSubFeature === 'hold_spectrum' && Boolean(item.spectrumConfig);
                  const isOrganize =
                    isQuick && item.quickSubFeature === 'chart_organize' && Boolean(item.organizeConfig);
                  const isBeatSwap =
                    isQuick && item.quickSubFeature === 'beat_swap' && Boolean(item.beatSwapConfig);
                  const isFakeFix =
                    isQuick && item.quickSubFeature === 'fake_fix' && Boolean(item.fakeFixConfig);
                  const varChips = isFakeFix && item.fakeFixConfig
                    ? [
                        {
                          label: `View 流速 ${item.fakeFixConfig.viewRingSpeed}`,
                          cls: 'chip-x',
                        },
                      ]
                    : isBeatSwap && item.beatSwapConfig
                    ? [
                        {
                          label:
                            BEAT_SWAP_PATTERNS.find((p) => p.id === item.beatSwapConfig?.pattern)
                              ?.label ?? '2 ↔ 4 拍对换',
                          cls: 'chip-x',
                        },
                        {
                          label: `SV: ${
                            BEAT_SWAP_SV_PRESETS.find((p) => p.id === item.beatSwapConfig?.svStyle)
                              ?.name ?? item.beatSwapConfig.svStyle
                          }${item.beatSwapConfig.svStyle !== 'none' ? ` ${item.beatSwapConfig.svIntensity.toFixed(1)}×` : ''}`,
                          cls: 'chip-rgb',
                        },
                      ]
                    : isOrganize && item.organizeConfig
                    ? [
                        { label: describeOrganizeAction(item.organizeConfig), cls: 'chip-x' },
                        ...(item.organizeConfig.action === 'clear_effects' &&
                        item.organizeConfig.clearEffectScope === 'selected' &&
                        item.organizeConfig.selectedNoteTargets.length > 0
                          ? [
                              {
                                label: `对象: ${item.organizeConfig.selectedNoteTargets.join('+')}`,
                                cls: 'chip-rgb',
                              },
                            ]
                          : []),
                      ]
                    : isSpectrum && item.spectrumConfig
                    ? [
                        {
                          label: item.spectrumConfig.noteMode === 'tap' ? 'Tap 模式' : 'Hold 模式',
                          cls: 'chip-rgb',
                        },
                        {
                          label: `BPM ${item.spectrumConfig.bpm} · {${item.spectrumConfig.div}}`,
                          cls: 'chip-x',
                        },
                        {
                          label: `${item.spectrumConfig.startFreqHz}~${item.spectrumConfig.endFreqHz}Hz${item.spectrumConfig.logFreqMapping ? '·对数' : ''}`,
                          cls: 'chip-y',
                        },
                        {
                          label: `${item.spectrumConfig.startLane}→${getEndLaneForStart(
                            item.spectrumConfig.startLane,
                            item.spectrumConfig.reverseDirection
                          )} · ${item.spectrumConfig.enabledLanes.length}轨${item.spectrumConfig.normalizePerLane ? '·统一高度' : ''}`,
                          cls: 'chip-rgb',
                        },
                      ]
                    : isSpacing && item.spacingConfig
                    ? [
                        {
                          label: `变速 ${item.spacingConfig.leadDurationExpr} · 每${item.spacingConfig.groupSlotCount}槽`,
                          cls: 'chip-x',
                        },
                        {
                          label: item.spacingConfig.syncAfterFirstHit
                            ? '击打后同步结束SV'
                            : '击打后独立调控',
                          cls: 'chip-y',
                        },
                        {
                          label:
                            item.spacingConfig.targets.length === 0
                              ? '对象: 全部'
                              : `对象: ${item.spacingConfig.targets.join('+')}`,
                          cls: 'chip-rgb',
                        },
                      ]
                    : isArg && item.argConfig
                    ? [
                        {
                          label: `提前 ${item.argConfig.leadDurationExpr} · 每${item.argConfig.groupSlotCount}槽`,
                          cls: 'chip-x',
                        },
                        {
                          label:
                            item.argConfig.controlMode === 'note_position'
                              ? '音符位置调控'
                              : '直接调控 SV',
                          cls: 'chip-y',
                        },
                        {
                          label:
                            item.argConfig.targets.length === 0
                              ? '对象: 全部'
                              : `对象: ${item.argConfig.targets.join('+')}`,
                          cls: 'chip-rgb',
                        },
                      ]
                    : isAq && item.aqConfig
                    ? [
                        { label: `最大分音 {${item.aqConfig.maxDiv}}`, cls: 'chip-x' },
                        { label: `间距 ${item.aqConfig.noteSpacing} (${item.aqConfig.spacingMode === 'proportional' ? '比例' : '等距'})`, cls: 'chip-y' },
                        ...(item.aqConfig.useSvFuncTransition
                          ? [{ label: `SV函数 ${item.aqConfig.svFuncRiseEase}→${item.aqConfig.svFuncFallEase}`, cls: 'chip-x' }]
                          : []),
                        ...(Math.abs(item.aqConfig.globalBaseSv || 0) > 1e-6
                          ? [{ label: `全局SV ${item.aqConfig.globalBaseSv > 0 ? '+' : ''}${item.aqConfig.globalBaseSv}`, cls: 'chip-y' }]
                          : []),
                        { label: item.aqConfig.targets.length === 0 ? '对象: 全局' : `对象: ${item.aqConfig.targets.join('+')}`, cls: 'chip-rgb' },
                      ]
                    : isQuick && item.quickConfig
                    ? describeQuickChips(item.quickConfig)
                    : describeVariables(item.config);
                  const seedNum =
                    isSpacing && item.spacingConfig
                      ? item.spacingConfig.randomSeed
                      : isArg && item.argConfig
                      ? item.argConfig.randomSeed
                      : isQuick && item.quickConfig
                      ? item.quickConfig.randomSeed
                      : item.config.randomSeed;
                  return (
                    <article
                      key={item.id}
                      className={`history-detail-card ${isActive ? 'active' : ''} ${
                        isPulsing ? 'seed-refreshed' : ''
                      }`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        onRestore(item);
                        setIsExpanded(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRestore(item);
                          setIsExpanded(false);
                        }
                      }}
                    >
                      <div className="history-detail-head">
                        <div className="history-detail-time-row">
                          <span className="history-time">
                            <Clock size={11} />
                            <span>{item.timestamp}</span>
                          </span>
                          <span
                            className={`history-mode-badge ${
                              isQuick ? 'quick' : item.config.alphaMode ? 'alpha' : 'normal'
                            }`}
                          >
                            {isQuick ? '妙妙工具' : item.config.alphaMode ? 'Alpha' : '普通'}
                          </span>
                          <span className="history-seed-pill" title="随机种子">
                            #{seedNum}
                          </span>
                        </div>
                        <div className="history-detail-actions">
                          {renderStatusIcon(item)}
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
                      </div>

                      {isFakeFix && item.fakeFixConfig ? (
                        <div className="history-detail-stats">
                          <span>fake超界修复</span>
                          <span>流速 {item.fakeFixConfig.viewRingSpeed}</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : isOrganize && item.organizeConfig ? (
                        <div className="history-detail-stats">
                          <span>一键整理谱面</span>
                          <span>{describeOrganizeAction(item.organizeConfig)}</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : isSpectrum && item.spectrumConfig ? (
                        <div className="history-detail-stats">
                          <span>频谱模拟</span>
                          <span>流速 {item.baseRingSpeed ?? 7.5}</span>
                          <span>最大高度 {item.spectrumConfig.maxHeight}</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : isSpacing && item.spacingConfig ? (
                        <div className="history-detail-stats">
                          <span>音符间距变速</span>
                          <span>变速 {item.spacingConfig.leadDurationExpr}</span>
                          <span>每 {item.spacingConfig.groupSlotCount} 槽</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : isArg && item.argConfig ? (
                        <div className="history-detail-stats">
                          <span>一键 arg 变速</span>
                          <span>提前 {item.argConfig.leadDurationExpr}</span>
                          <span>每 {item.argConfig.groupSlotCount} 槽</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : isQuick && item.quickSubFeature === 'aq_sv' && item.aqConfig ? (
                        <div className="history-detail-stats">
                          <span>AQ 变速</span>
                          <span>流速 {item.baseRingSpeed ?? 7.5}</span>
                          <span>≤{'{'}{item.aqConfig.maxDiv}{'}'}</span>
                          <span>间距 {item.aqConfig.noteSpacing}</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : isQuick && item.quickConfig ? (
                        <div className="history-detail-stats">
                          <span>音符位置调控</span>
                          <span>流速 {item.baseRingSpeed ?? 7.5}</span>
                          <span>小数 {item.quickConfig.precision} 位</span>
                          <span>{item.charCount} 字</span>
                        </div>
                      ) : (
                        <>
                          <div className="history-detail-stats">
                            <span>采样 {item.config.sampleCount}</span>
                            <span>小数 {item.config.precision} 位</span>
                            <span>{formatWrapLabel(item.config)}</span>
                            <span>{item.charCount} 字</span>
                          </div>

                          <div className="history-detail-tpl" title="文本模板">
                            {renderTemplatePreview(item.config)}
                          </div>
                        </>
                      )}

                      <div className="history-detail-vars">
                        {varChips.map((vc, i) => (
                          <span key={i} className={`history-var-chip ${vc.cls}`} title={vc.label}>
                            {vc.label}
                          </span>
                        ))}
                      </div>

                      <div className="history-detail-output">{item.outputText}</div>

                      {item.status !== 'ok' && item.statusTitle && (
                        <div className={`history-detail-status status-${item.status}`}>
                          {item.statusTitle}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export const HistoryCard = React.memo(HistoryCardInner);
