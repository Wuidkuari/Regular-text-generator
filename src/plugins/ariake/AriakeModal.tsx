import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  FolderSearch,
  RefreshCw,
  Shuffle,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import ariakeAvatarUrl from './assets/ariake_avatar.webp';
import {
  NearbySceneResult,
  extractNearbySceneFromMaidata,
  generateRandomFesSlide,
  generateRandomStandardEachSlide,
  parseAriakeSlot,
  validateAriakeCustomInput,
} from './ariakeGeometry';
import {
  AriakeScanDepthMode,
  ScanProgressInfo,
  buildAriakeIndexFromSources,
  filterFilesByScanDepth,
  getAriakeDifficultyMeta,
} from './ariakeIndexer';
import {
  AriakeChartMeta,
  AriakeIndexData,
  AriakePatternOccurrence,
  PickedAriakeResult,
  fetchAriakeChartText,
  findMatchingChartsByKey,
  formatAriakeChartTitle,
  isChartUtage,
  loadAriakeIndex,
  normalizeAriakeIndex,
  pickRandomAriakeSlide,
  serializeAriakeIndexCompact,
  setManualAriakeIndex,
} from './ariakeIndexLoader';
import { renderAriakeCanvas } from './ariakeRenderer';
import { playGenerate, playSuccess, playTap } from '../../utils/sound';

export type AriakeTab = 'aesthetic' | 'ugly' | 'custom' | 'indexer';

interface AriakeModalProps {
  open: boolean;
  onClose: () => void;
}

const CUSTOM_EXAMPLES: ReadonlyArray<{ label: string; code: string }> = [
  { label: '综合例图', code: '1/C/2h[1:1]/3h/E1f/E5b/5b/6>7' },
  { label: '双押 p/q', code: '3>1/4q8' },
  { label: 'Fes s/z', code: '4z8>1s5/5s1<8z4' },
  { label: '大 pp/qq', code: '1pp4/8qq5' },
  { label: 'Wifi + 彩Touch', code: '4w8/Ch[1:1]/1b/7b' },
  { label: '伪双押 (`)', code: '1`2/5`6' },
  { label: 'SlideCode', code: '5Q9A1P98CQ49K5' },
  { label: 'D区混合', code: '1d-5d/3d/D1f/2dh[4:1]/6dh' },
];

const DEPTH_OPTIONS: ReadonlyArray<{
  value: AriakeScanDepthMode;
  label: string;
  desc: string;
}> = [
  {
    value: '0',
    label: '0 级（扁平 .txt）',
    desc: '所选文件夹下直接存放所有不重名的 maidata .txt 文件，仅读取根目录内的全部 .txt。',
  },
  {
    value: '1',
    label: '1 级（歌曲文件夹）',
    desc: '所选文件夹下为各歌曲子文件夹，仅读取每个子文件夹内的 maidata.txt（忽略其他 .txt）。',
  },
  {
    value: '2',
    label: '2 级（分类 → 歌曲）',
    desc: '所选文件夹下为分类文件夹 → 歌曲文件夹（如 public/ariake-charts/Maidata），仅读取第 2 层的 maidata.txt。',
  },
  {
    value: 'all',
    label: '全部搜索（递归）',
    desc: '递归搜索所选文件夹内任意层级的所有 maidata.txt。',
  },
];

const EMPTY_NEARBY: NearbySceneResult = {
  targetHitTimeSec: 0,
  targetLaunchTimeSec: 0,
  nearbySlides: [],
  nearbyTaps: [],
  nearbyHolds: [],
  nearbyTouches: [],
};

const DifficultyBadge: React.FC<{ chart: AriakeChartMeta; compact?: boolean }> = ({
  chart,
  compact = false,
}) => {
  const meta = getAriakeDifficultyMeta(chart.di);
  const label = compact ? meta.shortName : meta.name;
  return (
    <span className={`ariake-diff-badge ${meta.cssClass} ${compact ? 'compact' : ''}`}>
      {label}
      {chart.lv ? ` ${chart.lv}` : ''}
    </span>
  );
};

export const AriakeModal: React.FC<AriakeModalProps> = ({ open, onClose }) => {
  const [activeTab, setActiveTab] = useState<AriakeTab>('aesthetic');
  const [indexData, setIndexData] = useState<AriakeIndexData | null>(null);
  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState<string | null>(null);

  // Shared toggles: "显示临近的星星", "显示临近的 Note" (forces nearby slides ON & disabled), "展示宴谱" (default OFF)
  const [showNearbySlides, setShowNearbySlides] = useState(false);
  const [showNearbyNotes, setShowNearbyNotes] = useState(false);
  const [showUtage, setShowUtage] = useState(false);
  const effectiveShowNearbySlides = showNearbySlides || showNearbyNotes;

  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyScene, setNearbyScene] = useState<NearbySceneResult>(EMPTY_NEARBY);
  const [nearbyHint, setNearbyHint] = useState<string | null>(null);

  // Tab 1: 审美积累 / 审美积累 fes
  const [aestheticPicked, setAestheticPicked] = useState<PickedAriakeResult | null>(null);
  const [aestheticNotice, setAestheticNotice] = useState<string | null>(null);
  const [aestheticOccOpen, setAestheticOccOpen] = useState(false);

  // Tab 2: 审丑积累 / 审丑积累 fes
  const [uglyCode, setUglyCode] = useState<string>('');
  const [uglyKey, setUglyKey] = useState<string>('');
  const [uglyIsFes, setUglyIsFes] = useState(false);
  const [uglyMatchesOpen, setUglyMatchesOpen] = useState(false);
  const [uglySelectedOcc, setUglySelectedOcc] = useState<{
    chart: AriakeChartMeta;
    occurrence: AriakePatternOccurrence;
  } | null>(null);

  // Tab 3: 自定义渲染
  const [customInput, setCustomInput] = useState('1/C/2h[1:1]/3h/E1f/E5b/5b/6>7');

  // Tab 4: 内置谱面索引工具
  const [scanDepthMode, setScanDepthMode] = useState<AriakeScanDepthMode>('2');
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(null);
  const [scanResultMsg, setScanResultMsg] = useState<string | null>(null);
  const [scanErrorMsg, setScanErrorMsg] = useState<string | null>(null);

  // Right-click song title context menu ("复制曲名")
  const [songCtxMenu, setSongCtxMenu] = useState<{
    x: number;
    y: number;
    title: string;
  } | null>(null);

  const [copiedFlag, setCopiedFlag] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const backdropDownRef = useRef(false);

  useEffect(() => {
    const el = folderInputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, [open, activeTab]);

  // Dismiss song right-click context menu on global click / escape / scroll
  useEffect(() => {
    if (!songCtxMenu) return;
    const close = () => setSongCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [songCtxMenu]);

  // Load external index.json once when modal opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setIndexLoading(true);
    loadAriakeIndex().then((res) => {
      if (cancelled) return;
      setIndexLoading(false);
      if (res.ok) {
        setIndexData(res.data);
        setIndexError(null);
      } else {
        setIndexError(res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Escape key closes modal (when context menu isn't open)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !songCtxMenu) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, songCtxMenu]);

  // Auto-generate initial pattern when switching to 审丑积累 for the first time
  useEffect(() => {
    if (!open) return;
    if (activeTab === 'ugly' && !uglyCode) {
      const gen = generateRandomStandardEachSlide();
      setUglyCode(gen.displayCode);
      setUglyKey(gen.canonicalKey);
      setUglyIsFes(false);
      setUglySelectedOcc(null);
    }
  }, [open, activeTab, uglyCode]);

  // Auto-pick initial slide once index loads on Tab 1
  useEffect(() => {
    if (!open || !indexData || aestheticPicked) return;
    const picked =
      pickRandomAriakeSlide(indexData, 'standard', showUtage, false) ??
      pickRandomAriakeSlide(indexData, 'fes', showUtage, true);
    if (picked) {
      setAestheticPicked(picked);
    }
  }, [open, indexData, aestheticPicked, showUtage]);

  // If user unchecks `showUtage` while currently viewing an Utage chart, re-roll cleanly
  useEffect(() => {
    if (!showUtage && aestheticPicked && isChartUtage(aestheticPicked.chart) && indexData) {
      const next =
        pickRandomAriakeSlide(indexData, 'standard', false, false) ??
        pickRandomAriakeSlide(indexData, 'fes', false, true);
      if (next) setAestheticPicked(next);
    }
  }, [showUtage, aestheticPicked, indexData]);

  const uglyMatchResult = useMemo(
    () => (uglyKey ? findMatchingChartsByKey(indexData, uglyKey, showUtage) : null),
    [indexData, uglyKey, showUtage]
  );

  // Active chart reference whose raw maidata supplies nearby slides & nearby notes
  const activeChartRef = useMemo<{
    chart: AriakeChartMeta;
    occurrence: AriakePatternOccurrence;
  } | null>(() => {
    if (activeTab === 'aesthetic' && aestheticPicked) {
      return { chart: aestheticPicked.chart, occurrence: aestheticPicked.occurrence };
    }
    if (activeTab === 'ugly' && uglySelectedOcc) {
      return uglySelectedOcc;
    }
    return null;
  }, [activeTab, aestheticPicked, uglySelectedOcc]);

  // Fetch nearby slides & notes whenever enabled and active chart changes
  useEffect(() => {
    if (!open || !effectiveShowNearbySlides || !activeChartRef) {
      setNearbyScene(EMPTY_NEARBY);
      setNearbyHint(null);
      setNearbyLoading(false);
      return;
    }
    let cancelled = false;
    setNearbyLoading(true);
    setNearbyHint(null);
    fetchAriakeChartText(activeChartRef.chart.p).then((rawText) => {
      if (cancelled) return;
      setNearbyLoading(false);
      if (!rawText) {
        setNearbyScene(EMPTY_NEARBY);
        setNearbyHint(
          '未能读取该谱面原文（请确认谱面存在于 public/ariake-charts/Maidata 或通过索引工具扫描本地文件夹）'
        );
        return;
      }
      const scene = extractNearbySceneFromMaidata(
        rawText,
        activeChartRef.chart.di,
        activeChartRef.occurrence.s,
        showNearbyNotes
      );
      setNearbyScene(scene);
      const noteCount =
        scene.nearbyTaps.length + scene.nearbyHolds.length + scene.nearbyTouches.length;
      if (showNearbyNotes) {
        setNearbyHint(
          `启动时刻 ${scene.targetLaunchTimeSec.toFixed(2)}s · 已叠加 ${scene.nearbySlides.length} 条临近星星、${noteCount} 个可见 Note（流速 7.5）`
        );
      } else {
        setNearbyHint(
          scene.nearbySlides.length > 0
            ? `启动时刻 ${scene.targetLaunchTimeSec.toFixed(2)}s · 已叠加 ${scene.nearbySlides.length} 条临近星星（流速 7.5）`
            : `启动时刻 ${scene.targetLaunchTimeSec.toFixed(2)}s · 该时刻屏幕上无其他可见星星`
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, effectiveShowNearbySlides, showNearbyNotes, activeChartRef]);

  // Custom render syntax validation (no syntax coloring, pure diagnostics)
  const customSyntaxErrors = useMemo(
    () => (activeTab === 'custom' ? validateAriakeCustomInput(customInput) : []),
    [activeTab, customInput]
  );

  // Active Simai code to render on canvas
  const activeRenderCode = useMemo(() => {
    if (activeTab === 'aesthetic') {
      return aestheticPicked ? aestheticPicked.pattern.r || aestheticPicked.pattern.d : '';
    }
    if (activeTab === 'ugly') {
      return uglyCode;
    }
    if (activeTab === 'custom') {
      return customSyntaxErrors.length === 0 ? customInput : '';
    }
    return aestheticPicked?.pattern.r || aestheticPicked?.pattern.d || customInput;
  }, [activeTab, aestheticPicked, uglyCode, customInput, customSyntaxErrors.length]);

  const activeDisplayCode = useMemo(() => {
    if (activeTab === 'aesthetic') return aestheticPicked?.pattern.d ?? '';
    if (activeTab === 'ugly') return uglyCode;
    if (activeTab === 'custom') return customInput.trim();
    return aestheticPicked?.pattern.d || customInput.trim();
  }, [activeTab, aestheticPicked, uglyCode, customInput]);

  const parsedSlot = useMemo(() => parseAriakeSlot(activeRenderCode), [activeRenderCode]);

  // Render high-res Canvas whenever parsedSlot or nearbyScene changes
  useEffect(() => {
    if (!open || !canvasRef.current) return;
    let cancelled = false;
    const targetCanvas = canvasRef.current;
    const showOverlay = activeTab === 'aesthetic' || activeTab === 'ugly';
    renderAriakeCanvas(targetCanvas, {
      slot: parsedSlot,
      renderMode: activeTab === 'custom' ? 'custom' : 'launch',
      nearbySlides: showOverlay ? nearbyScene.nearbySlides : [],
      nearbyTaps: showOverlay && showNearbyNotes ? nearbyScene.nearbyTaps : [],
      nearbyHolds: showOverlay && showNearbyNotes ? nearbyScene.nearbyHolds : [],
      nearbyTouches: showOverlay && showNearbyNotes ? nearbyScene.nearbyTouches : [],
      canvasSize: 840,
    }).catch(() => {
      if (!cancelled) {
        // Ignore transient decode failure
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, parsedSlot, nearbyScene, activeTab, showNearbyNotes]);

  const handleSilentCopyTitle = useCallback((title: string) => {
    if (!title) return;
    navigator.clipboard?.writeText(title).catch(() => {});
  }, []);

  const handleSongContextMenu = useCallback((e: React.MouseEvent, title: string) => {
    e.preventDefault();
    e.stopPropagation();
    playTap();
    setSongCtxMenu({ x: e.clientX, y: e.clientY, title });
  }, []);

  const handleSwitchTab = useCallback((tab: AriakeTab) => {
    playTap();
    setActiveTab(tab);
  }, []);

  const handlePickAesthetic = useCallback(
    (mode: 'standard' | 'fes') => {
      if (!indexData) return;
      playGenerate();
      setAestheticOccOpen(false);
      const picked = pickRandomAriakeSlide(indexData, mode, showUtage, false);
      if (!picked) {
        if (mode === 'standard') {
          setAestheticNotice(
            '当前非 Fes 谱池中暂无符合条件的双押星星（可在「索引工具」中扫描 Maidata 文件夹重建索引）'
          );
        } else {
          setAestheticNotice(
            '当前 Fes 谱池中暂无符合条件的拼接星星（可在「索引工具」中扫描 Maidata 文件夹重建索引）'
          );
        }
        return;
      }
      setAestheticNotice(null);
      setAestheticPicked(picked);
    },
    [indexData, showUtage]
  );

  const handlePickAestheticFallback = useCallback(() => {
    if (!indexData) return;
    playGenerate();
    const picked = pickRandomAriakeSlide(indexData, 'standard', showUtage, true);
    if (picked) {
      setAestheticNotice(
        picked.usedFallbackPool
          ? '非 Fes 谱池暂空，已临时从全部谱库中抽取非 Fes 双押星星供预览'
          : null
      );
      setAestheticPicked(picked);
    }
  }, [indexData, showUtage]);

  const handleGenerateUgly = useCallback((fes: boolean) => {
    playGenerate();
    const gen = fes ? generateRandomFesSlide() : generateRandomStandardEachSlide();
    setUglyCode(gen.displayCode);
    setUglyKey(gen.canonicalKey);
    setUglyIsFes(fes);
    setUglyMatchesOpen(false);
    setUglySelectedOcc(null);
  }, []);

  const handleCopyCode = useCallback(() => {
    if (!activeDisplayCode) return;
    playSuccess();
    navigator.clipboard?.writeText(activeDisplayCode).catch(() => {});
    setCopiedFlag(true);
    setTimeout(() => setCopiedFlag(false), 1400);
  }, [activeDisplayCode]);

  const handleDownloadPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    playSuccess();
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    const safeName = (activeDisplayCode || 'ariake-slide')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .slice(0, 48);
    a.download = `ariake_${safeName}.png`;
    a.click();
  }, [activeDisplayCode]);

  const handleManualIndexUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result));
        const normalized = normalizeAriakeIndex(raw);
        if (!normalized) {
          setIndexError('导入的 JSON 不是有效的冇明谱面索引');
          return;
        }
        playSuccess();
        setManualAriakeIndex(normalized);
        setIndexData(normalized);
        setIndexError(null);
        setScanErrorMsg(null);
        setScanResultMsg(
          `已导入索引：${normalized.stats.chartCount} 张谱面 · ${normalized.stats.patternCount} 种星星`
        );
      } catch {
        setIndexError('无法解析所选 index.json 文件');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }, []);

  const handleFolderSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;

      playTap();
      setScanning(true);
      setScanErrorMsg(null);
      setScanResultMsg(null);
      setScanProgress({
        phase: 'filtering',
        processed: 0,
        total: files.length,
        chartsFound: 0,
      });

      try {
        const matchedSources = filterFilesByScanDepth(files, scanDepthMode);
        if (matchedSources.length === 0) {
          setScanErrorMsg(
            `在当前模式（${DEPTH_OPTIONS.find((o) => o.value === scanDepthMode)?.label}）下未找到符合条件的谱面文件，请检查文件夹层级设置是否正确。`
          );
          setScanning(false);
          e.target.value = '';
          return;
        }

        const { index, localChartTexts } = await buildAriakeIndexFromSources(
          matchedSources,
          (info) => setScanProgress(info)
        );

        playSuccess();
        setManualAriakeIndex(index, localChartTexts);
        setIndexData(index);
        setIndexError(null);
        setAestheticPicked(null);
        setScanResultMsg(
          `扫描完成！共读取 ${matchedSources.length} 个文件，收录 ${index.stats.chartCount} 张谱面（非 Fes ${index.stats.standardChartCount ?? 0} · Fes ${index.stats.fesChartCount ?? 0} · 宴谱 ${index.stats.utageChartCount ?? 0}），提取 ${index.stats.patternCount} 种星星，已立即生效！`
        );
      } catch (err) {
        setScanErrorMsg(
          `扫描过程中出错：${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setScanning(false);
        e.target.value = '';
      }
    },
    [scanDepthMode]
  );

  const handleExportIndexJson = useCallback(() => {
    if (!indexData) return;
    playSuccess();
    const jsonStr = serializeAriakeIndexCompact(indexData);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'index.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [indexData]);

  if (!open || typeof document === 'undefined') return null;

  const renderToggleRow = (mode: 'aesthetic' | 'ugly') => (
    <div className="ariake-toggle-row">
      <label
        className={`preserve-check ${showNearbyNotes ? 'disabled' : ''}`}
        title={
          showNearbyNotes
            ? '已开启「显示临近的 Note」，自动同步显示临近星星'
            : mode === 'aesthetic'
            ? '以当前星星启动时刻为准，按 MajdataView 默认流速 7.5 叠加此刻屏幕上其他可见星星'
            : '当命中谱库并在下方选中某张谱面时，叠加该星星启动时刻的其他可见星星'
        }
      >
        <input
          type="checkbox"
          checked={effectiveShowNearbySlides}
          disabled={showNearbyNotes}
          onChange={(e) => {
            playTap();
            setShowNearbySlides(e.target.checked);
          }}
        />
        <span className="preserve-check-box" aria-hidden="true">
          {effectiveShowNearbySlides && <Check size={11} strokeWidth={3} />}
        </span>
        <span className="preserve-check-label">显示临近的星星</span>
      </label>

      <label
        className="preserve-check"
        title="按当前星星启动时刻模拟屏幕上所有可见 Note（判定线上正被击打的 Note 以及正在飞行的 Tap/Hold/Star/Touch/TouchHold，不绘制引导线）；开启时同步锁定「显示临近的星星」"
      >
        <input
          type="checkbox"
          checked={showNearbyNotes}
          onChange={(e) => {
            playTap();
            setShowNearbyNotes(e.target.checked);
          }}
        />
        <span className="preserve-check-box" aria-hidden="true">
          {showNearbyNotes && <Check size={11} strokeWidth={3} />}
        </span>
        <span className="preserve-check-label">显示临近的 Note</span>
      </label>

      <label
        className="preserve-check"
        title="默认不勾选：随机抽取与谱面命中列表均排除宴谱（U·TA·GE 难度或歌名以非 [ST]/[DX] 方括号开头的谱面）"
      >
        <input
          type="checkbox"
          checked={showUtage}
          onChange={(e) => {
            playTap();
            setShowUtage(e.target.checked);
          }}
        />
        <span className="preserve-check-box" aria-hidden="true">
          {showUtage && <Check size={11} strokeWidth={3} />}
        </span>
        <span className="preserve-check-label">展示宴谱</span>
      </label>
    </div>
  );

  return createPortal(
    <div
      className="ariake-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="冇明 / Λriake 星星预览与审美工具"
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
      <div className="ariake-modal-shell">
        {/* Header */}
        <div className="ariake-modal-header">
          <div className="ariake-brand">
            <img src={ariakeAvatarUrl} alt="冇明/Λriake" className="ariake-header-avatar" />
            <div className="ariake-brand-text">
              <div className="ariake-brand-name">冇明 / Λriake</div>
              <div className="ariake-brand-sub">
                {indexData
                  ? `谱库已加载 · ${indexData.stats.chartCount} 张谱面（非 Fes ${indexData.stats.standardChartCount ?? '—'} · Fes ${indexData.stats.fesChartCount ?? '—'} · 宴 ${indexData.stats.utageChartCount ?? 0}）· ${indexData.stats.patternCount} 种星星`
                  : indexLoading
                  ? '正在加载谱面索引…'
                  : 'MajdataViewAlpha 几何渲染器'}
              </div>
            </div>
          </div>

          <div className="mini-segment ariake-tabs" role="tablist" aria-label="冇明功能切换">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'aesthetic'}
              className={`mini-seg-btn seg-cyan ${activeTab === 'aesthetic' ? 'active' : ''}`}
              onClick={() => handleSwitchTab('aesthetic')}
            >
              <Sparkles size={12} />
              <span>审美积累</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ugly'}
              className={`mini-seg-btn seg-pink ${activeTab === 'ugly' ? 'active' : ''}`}
              onClick={() => handleSwitchTab('ugly')}
            >
              <Shuffle size={12} />
              <span>审丑积累</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'custom'}
              className={`mini-seg-btn seg-purple ${activeTab === 'custom' ? 'active' : ''}`}
              onClick={() => handleSwitchTab('custom')}
            >
              <Wand2 size={12} />
              <span>自定义渲染</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'indexer'}
              className={`mini-seg-btn seg-cyan ${activeTab === 'indexer' ? 'active' : ''}`}
              onClick={() => handleSwitchTab('indexer')}
            >
              <FolderSearch size={12} />
              <span>索引工具</span>
            </button>
          </div>

          <button
            type="button"
            className="ghost-btn compact-btn ariake-close-btn"
            aria-label="关闭冇明浮窗"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={jsonFileInputRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={handleManualIndexUpload}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={handleFolderSelected}
        />

        {/* Main 2-column Body */}
        <div className="ariake-modal-body">
          <div className="ariake-canvas-col">
            <div className="ariake-canvas-frame">
              <canvas ref={canvasRef} width={840} height={840} className="ariake-canvas" />
            </div>

            <div className="ariake-canvas-toolbar">
              <div className="ariake-code-pill" title={activeDisplayCode || '暂无星星代码'}>
                <code>{activeDisplayCode || '—'}</code>
              </div>
              <button
                type="button"
                className="ghost-btn compact-btn"
                disabled={!activeDisplayCode}
                title="复制 Simai 代码"
                onClick={handleCopyCode}
              >
                {copiedFlag ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedFlag ? '已复制' : '复制'}</span>
              </button>
              <button
                type="button"
                className="ghost-btn compact-btn"
                title="下载 PNG 渲染图"
                onClick={handleDownloadPng}
              >
                <Download size={12} />
                <span>保存图</span>
              </button>
            </div>
          </div>

          <div className="ariake-control-col">
            {/* Tab 1: 审美积累 / 审美积累 fes */}
            {activeTab === 'aesthetic' && (
              <div className="ariake-panel-stack">
                <div className="ariake-btn-pair">
                  <button
                    type="button"
                    className="ariake-action-btn primary"
                    disabled={!indexData}
                    onClick={() => handlePickAesthetic('standard')}
                  >
                    <Sparkles size={14} />
                    <span>审美积累</span>
                  </button>
                  <button
                    type="button"
                    className="ariake-action-btn accent"
                    disabled={!indexData}
                    onClick={() => handlePickAesthetic('fes')}
                  >
                    <Sparkles size={14} />
                    <span>审美积累 fes</span>
                  </button>
                </div>

                {renderToggleRow('aesthetic')}

                {indexError && (
                  <div className="ariake-notice warn">
                    <div>{indexError}</div>
                    <div className="ariake-inline-actions">
                      <button
                        type="button"
                        className="ghost-btn compact-btn"
                        onClick={() => handleSwitchTab('indexer')}
                      >
                        <FolderSearch size={12} />
                        <span>打开索引工具</span>
                      </button>
                      <button
                        type="button"
                        className="ghost-btn compact-btn"
                        onClick={() => {
                          playTap();
                          jsonFileInputRef.current?.click();
                        }}
                      >
                        <Upload size={12} />
                        <span>导入 index.json</span>
                      </button>
                    </div>
                  </div>
                )}

                {aestheticNotice && (
                  <div className="ariake-notice info">
                    <div>{aestheticNotice}</div>
                    {indexData && (
                      <button
                        type="button"
                        className="ghost-btn compact-btn"
                        style={{ marginTop: 6 }}
                        onClick={handlePickAestheticFallback}
                      >
                        <RefreshCw size={12} />
                        <span>放宽范围临时抽取</span>
                      </button>
                    )}
                  </div>
                )}

                {aestheticPicked && (
                  <div className="ariake-source-card">
                    <div className="ariake-source-code">{aestheticPicked.pattern.d}</div>
                    <div className="ariake-source-meta">
                      <DifficultyBadge chart={aestheticPicked.chart} />
                      <span
                        className="ariake-source-title ariake-copyable-song"
                        onDoubleClick={() => handleSilentCopyTitle(aestheticPicked.chart.t)}
                        onContextMenu={(e) => handleSongContextMenu(e, aestheticPicked.chart.t)}
                      >
                        {formatAriakeChartTitle(aestheticPicked.chart)}
                      </span>
                      {aestheticPicked.allOccurrences.length > 1 && (
                        <button
                          type="button"
                          className="ariake-expand-btn"
                          onClick={() => {
                            playTap();
                            setAestheticOccOpen((v) => !v);
                          }}
                        >
                          <span>等 {aestheticPicked.allOccurrences.length} 张谱面</span>
                          <ChevronDown
                            size={12}
                            className={`ariake-chev ${aestheticOccOpen ? 'open' : ''}`}
                          />
                        </button>
                      )}
                    </div>
                    <div className="ariake-source-artist">
                      {[
                        aestheticPicked.chart.a,
                        aestheticPicked.chart.de ? `谱师：${aestheticPicked.chart.de}` : '',
                        `${aestheticPicked.occurrence.t.toFixed(1)}s`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>

                    {aestheticOccOpen && aestheticPicked.allOccurrences.length > 1 && (
                      <div className="ariake-occ-list">
                        {aestheticPicked.allOccurrences.map((item) => {
                          const isCur = item.chart.id === aestheticPicked.chart.id;
                          return (
                            <button
                              key={`${item.chart.id}_${item.occurrence.s}`}
                              type="button"
                              className={`ariake-occ-item ${isCur ? 'active' : ''}`}
                              onClick={() => {
                                playTap();
                                setAestheticPicked({
                                  ...aestheticPicked,
                                  chart: item.chart,
                                  occurrence: item.occurrence,
                                });
                              }}
                              onContextMenu={(e) => handleSongContextMenu(e, item.chart.t)}
                            >
                              <span className="ariake-occ-left">
                                <DifficultyBadge chart={item.chart} compact />
                                <span
                                  className="ariake-occ-title"
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    handleSilentCopyTitle(item.chart.t);
                                  }}
                                >
                                  {formatAriakeChartTitle(item.chart)}
                                </span>
                              </span>
                              <span className="ariake-occ-right">
                                {item.chart.de && (
                                  <span className="ariake-occ-charter" title={item.chart.de}>
                                    {item.chart.de}
                                  </span>
                                )}
                                <span className="ariake-occ-time">
                                  {item.occurrence.t.toFixed(1)}s
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {effectiveShowNearbySlides && (
                      <div className="ariake-nearby-status">
                        {nearbyLoading ? '正在读取谱面计算启动时刻场景…' : nearbyHint}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: 审丑积累 / 审丑积累 fes */}
            {activeTab === 'ugly' && (
              <div className="ariake-panel-stack">
                <div className="ariake-btn-pair">
                  <button
                    type="button"
                    className="ariake-action-btn primary"
                    onClick={() => handleGenerateUgly(false)}
                  >
                    <Shuffle size={14} />
                    <span>审丑积累</span>
                  </button>
                  <button
                    type="button"
                    className="ariake-action-btn accent"
                    onClick={() => handleGenerateUgly(true)}
                  >
                    <Shuffle size={14} />
                    <span>审丑积累 fes</span>
                  </button>
                </div>

                {renderToggleRow('ugly')}

                <div className="ariake-source-card">
                  <div className="ariake-source-code">{uglyCode || '—'}</div>
                  <div className="ariake-source-artist">
                    {uglyIsFes
                      ? '随机合法拼接 Fes 星星（2~10 段，不含 SlideCode）'
                      : '随机合法双押非 Fes 星星（同头用 *，异头用 /）'}
                  </div>

                  {uglyMatchResult ? (
                    <div className="ariake-match-box">
                      <button
                        type="button"
                        className="ariake-expand-btn hit"
                        onClick={() => {
                          playTap();
                          setUglyMatchesOpen((v) => !v);
                        }}
                      >
                        <span>有 {uglyMatchResult.matches.length} 张谱面也这么写了</span>
                        <ChevronDown
                          size={12}
                          className={`ariake-chev ${uglyMatchesOpen ? 'open' : ''}`}
                        />
                      </button>

                      {uglyMatchesOpen && (
                        <div className="ariake-occ-list">
                          {uglyMatchResult.matches.map((m) => {
                            const isCur = uglySelectedOcc?.chart.id === m.chart.id;
                            return (
                              <button
                                key={`${m.chart.id}_${m.occurrence.s}`}
                                type="button"
                                className={`ariake-occ-item ${isCur ? 'active' : ''}`}
                                onClick={() => {
                                  playTap();
                                  setUglySelectedOcc(m);
                                }}
                                onContextMenu={(e) => handleSongContextMenu(e, m.chart.t)}
                              >
                                <span className="ariake-occ-left">
                                  <DifficultyBadge chart={m.chart} compact />
                                  <span
                                    className="ariake-occ-title"
                                    onDoubleClick={(e) => {
                                      e.stopPropagation();
                                      handleSilentCopyTitle(m.chart.t);
                                    }}
                                  >
                                    {formatAriakeChartTitle(m.chart)}
                                  </span>
                                </span>
                                <span className="ariake-occ-right">
                                  {m.chart.de && (
                                    <span className="ariake-occ-charter" title={m.chart.de}>
                                      {m.chart.de}
                                    </span>
                                  )}
                                  <span className="ariake-occ-time">
                                    {m.occurrence.t.toFixed(1)}s
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {uglySelectedOcc && (
                        <div className="ariake-nearby-status">
                          已定位：{formatAriakeChartTitle(uglySelectedOcc.chart)}
                          {effectiveShowNearbySlides
                            ? nearbyLoading
                              ? ' · 正在读取启动时刻场景…'
                              : nearbyHint
                              ? ` · ${nearbyHint}`
                              : ''
                            : '（未开启临近预览，保持当前渲染）'}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="ariake-source-artist" style={{ marginTop: 6 }}>
                      {indexData ? '当前谱库中未命中完全相同的写法' : '未加载谱库索引'}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tab 3: 自定义渲染 */}
            {activeTab === 'custom' && (
              <div className="ariake-panel-stack">
                <div className="field-group">
                  <div className="field-label-row">
                    <label className="field-label" htmlFor="input-ariake-custom">
                      Simai / Alpha 槽位代码
                    </label>
                    <span className="meta-muted">无需 /slide，支持 ` 伪双押与时值前后修饰</span>
                  </div>
                  <textarea
                    id="input-ariake-custom"
                    className={`dark-input ariake-custom-textarea ${
                      customSyntaxErrors.length > 0 ? 'has-error' : ''
                    }`}
                    rows={3}
                    value={customInput}
                    placeholder="例如：1/C/2h[1:1]/3h/E1f/E5b/5b/6>7 或 1`2/5`6 或 4w8/Ch[1:1]"
                    spellCheck={false}
                    onChange={(e) => setCustomInput(e.target.value)}
                  />
                </div>

                {customSyntaxErrors.length > 0 && (
                  <div className="ariake-custom-errors" role="alert">
                    <div className="ariake-custom-errors-head">
                      <AlertTriangle size={13} />
                      <span>发现 {customSyntaxErrors.length} 处语法错误</span>
                    </div>
                    <ul>
                      {customSyntaxErrors.map((err, idx) => (
                        <li key={idx}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="ariake-preset-row">
                  {CUSTOM_EXAMPLES.map((ex) => (
                    <button
                      key={ex.label}
                      type="button"
                      className={`preset-btn preset-btn-sm ${
                        customInput.trim() === ex.code ? 'active' : ''
                      }`}
                      onClick={() => {
                        playTap();
                        setCustomInput(ex.code);
                      }}
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>

                <div className="ariake-source-card">
                  <div className="ariake-custom-stats">
                    <span>星星 {parsedSlot.slides.length}</span>
                    <span>Tap {parsedSlot.taps.length}</span>
                    <span>Hold {parsedSlot.holds.length}</span>
                    <span>Touch {parsedSlot.touches.length}</span>
                  </div>
                  <div className="ariake-source-artist" style={{ marginTop: 6, lineHeight: 1.55 }}>
                    • 完整支持 <code>`</code> 伪双押规则（如 <code>1/2`5</code> 中 1/2 双押、5 单独，<code>1`2/5`6</code> 中 2/5 双押）
                    <br />• Wifi 使用官方 11 段扇形贴图；TouchHold 使用官方 45° 彩色四瓣贴图；Hold / 0 时值 Hold 均采用官方贴图九宫格精确对齐判定线
                    <br />• 星星头/星星体修饰（<code>1?-5</code>、<code>1x-5</code>、<code>1-5b</code>、<code>1-5[4:1]b</code>）均完整识别与渲染
                  </div>
                </div>
              </div>
            )}

            {/* Tab 4: 内置谱面索引工具 */}
            {activeTab === 'indexer' && (
              <div className="ariake-panel-stack">
                <div className="ariake-source-card">
                  <div className="ariake-indexer-title">扫描本地谱面文件夹生成 index.json</div>
                  <div className="ariake-source-artist" style={{ lineHeight: 1.55 }}>
                    自动读取每张谱面的 <code>&amp;inote_1~7=</code> 至首个独立大写 <code>E</code> 结束，同步提取谱师与精确启动时刻；
                    含任意 Fes 拼接星星归类为 Fes 谱面，其余为非 Fes；难度 7 或非 <code>[ST]/[DX]</code> 方括号前缀自动标记为宴谱。
                  </div>

                  <div className="ariake-depth-grid" role="radiogroup" aria-label="文件夹搜索层级">
                    {DEPTH_OPTIONS.map((opt) => {
                      const active = scanDepthMode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`ariake-depth-card ${active ? 'active' : ''}`}
                          disabled={scanning}
                          onClick={() => {
                            playTap();
                            setScanDepthMode(opt.value);
                          }}
                        >
                          <div className="ariake-depth-label">{opt.label}</div>
                          <div className="ariake-depth-desc">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="ariake-btn-pair" style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className="ariake-action-btn primary"
                      disabled={scanning}
                      onClick={() => {
                        playTap();
                        folderInputRef.current?.click();
                      }}
                    >
                      <FolderSearch size={14} />
                      <span>{scanning ? '正在扫描…' : '选择文件夹并生成索引'}</span>
                    </button>
                    <button
                      type="button"
                      className="ariake-action-btn"
                      disabled={!indexData || scanning}
                      onClick={handleExportIndexJson}
                    >
                      <Download size={14} />
                      <span>导出 index.json</span>
                    </button>
                  </div>

                  <div className="ariake-inline-actions" style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      className="ghost-btn compact-btn"
                      disabled={scanning}
                      onClick={() => {
                        playTap();
                        jsonFileInputRef.current?.click();
                      }}
                    >
                      <Upload size={12} />
                      <span>导入已有 index.json</span>
                    </button>
                    <span className="meta-muted">
                      导出后放到 <code>public/ariake-charts/index.json</code> 即可随网页自动加载
                    </span>
                  </div>
                </div>

                {scanning && scanProgress && (
                  <div className="ariake-notice info">
                    <div className="ariake-progress-row">
                      <span>
                        {scanProgress.phase === 'filtering'
                          ? '正在筛选目录文件…'
                          : scanProgress.phase === 'finalizing'
                          ? '正在整理双版本与去重索引…'
                          : `正在解析 (${scanProgress.processed} / ${scanProgress.total}) · 已收录 ${scanProgress.chartsFound} 张谱面`}
                      </span>
                      <span className="ariake-occ-time">
                        {scanProgress.total > 0
                          ? `${Math.round((scanProgress.processed / scanProgress.total) * 100)}%`
                          : ''}
                      </span>
                    </div>
                    <div className="ariake-progress-bar">
                      <div
                        className="ariake-progress-fill"
                        style={{
                          width: `${
                            scanProgress.total > 0
                              ? Math.min(100, (scanProgress.processed / scanProgress.total) * 100)
                              : 10
                          }%`,
                        }}
                      />
                    </div>
                    {scanProgress.currentFile && (
                      <div className="ariake-progress-file" title={scanProgress.currentFile}>
                        {scanProgress.currentFile}
                      </div>
                    )}
                  </div>
                )}

                {scanErrorMsg && <div className="ariake-notice warn">{scanErrorMsg}</div>}
                {scanResultMsg && <div className="ariake-notice ok">{scanResultMsg}</div>}

                {indexData && (
                  <div className="ariake-source-card">
                    <div className="ariake-indexer-title">当前生效索引概览</div>
                    <div className="ariake-stat-grid">
                      <div className="ariake-stat-cell">
                        <span className="ariake-stat-val">{indexData.stats.chartCount}</span>
                        <span className="ariake-stat-lbl">总谱面（难度）</span>
                      </div>
                      <div className="ariake-stat-cell">
                        <span className="ariake-stat-val">
                          {indexData.stats.standardChartCount ?? '—'}
                        </span>
                        <span className="ariake-stat-lbl">非 Fes 谱面</span>
                      </div>
                      <div className="ariake-stat-cell">
                        <span className="ariake-stat-val">
                          {indexData.stats.fesChartCount ?? '—'}
                        </span>
                        <span className="ariake-stat-lbl">Fes 谱面</span>
                      </div>
                      <div className="ariake-stat-cell">
                        <span className="ariake-stat-val">
                          {indexData.stats.utageChartCount ?? 0}
                        </span>
                        <span className="ariake-stat-lbl">宴谱</span>
                      </div>
                      <div className="ariake-stat-cell">
                        <span className="ariake-stat-val">{indexData.stats.standardEachCount}</span>
                        <span className="ariake-stat-lbl">非 Fes 双押星星</span>
                      </div>
                      <div className="ariake-stat-cell">
                        <span className="ariake-stat-val">{indexData.stats.fesCount}</span>
                        <span className="ariake-stat-lbl">Fes 拼接星星</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right-click song context menu ("复制曲名") */}
      {songCtxMenu && (
        <div
          className="ariake-ctx-menu"
          style={{
            left: Math.min(songCtxMenu.x, window.innerWidth - 150),
            top: Math.min(songCtxMenu.y, window.innerHeight - 54),
          }}
          role="menu"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="ariake-ctx-item"
            onClick={() => {
              playSuccess();
              handleSilentCopyTitle(songCtxMenu.title);
              setSongCtxMenu(null);
            }}
          >
            <Copy size={12} />
            <span>复制曲名</span>
          </button>
        </div>
      )}
    </div>,
    document.body
  );
};
