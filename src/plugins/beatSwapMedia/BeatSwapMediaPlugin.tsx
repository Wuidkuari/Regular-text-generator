import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Music,
  Sliders,
  Square,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { NumericInput } from '../../components/NumericInput';
import { playGenerate, playTap } from '../../utils/sound';
import {
  AudioSwapResult,
  MEDIA_BEAT_PATTERNS,
  MediaAudioOutputFormat,
  MediaBeatSwapPattern,
  MediaVideoOutputFormat,
  VideoSwapProgress,
  VideoSwapResult,
  decodeMediaAudioFile,
  exportSwappedCoverBlob,
  getMediaPatternPerm,
  mixAudioBufferToMonoPcm,
  processAudioBeatSwap,
  processVideoBeatSwap,
  renderSwappedCoverToCanvas,
} from './beatSwapMediaEngine';
import { BeatSwapWaveformCompare } from './BeatSwapWaveformCompare';

export interface BeatSwapMediaPluginProps {
  /** Initial / suggested BPM from the chart section (plugin keeps its own independent state) */
  suggestedBpm: number;
  /** Initial / suggested swap pattern from the chart section */
  suggestedPattern?: MediaBeatSwapPattern;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const BeatSwapMediaPlugin: React.FC<BeatSwapMediaPluginProps> = ({
  suggestedBpm,
  suggestedPattern = 'swap_2_4',
}) => {
  // Fullscreen modal open state (original panel ONLY displays the launch button)
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const backdropDownRef = useRef<boolean>(false);

  // Uploaded media files (strictly isolated inside plugin)
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [decodedAudio, setDecodedAudio] = useState<AudioBuffer | null>(null);
  const [origMonoPcm, setOrigMonoPcm] = useState<Float32Array | null>(null);
  const [audioDecoding, setAudioDecoding] = useState<boolean>(false);

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoMeta, setVideoMeta] = useState<{ duration: number; width: number; height: number } | null>(null);

  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverImageEl, setCoverImageEl] = useState<HTMLImageElement | null>(null);
  const [coverOrigUrl, setCoverOrigUrl] = useState<string | null>(null);
  const [showCoverGuides, setShowCoverGuides] = useState<boolean>(true);

  const [audioDragOver, setAudioDragOver] = useState<boolean>(false);
  const [videoDragOver, setVideoDragOver] = useState<boolean>(false);
  const [coverDragOver, setCoverDragOver] = useState<boolean>(false);

  // Parameters (MP3 default!)
  const [bpm, setBpm] = useState<number>(() => Math.max(1, Number(suggestedBpm) || 140));
  const [offsetSec, setOffsetSec] = useState<number>(0);
  const [pattern, setPattern] = useState<MediaBeatSwapPattern>(suggestedPattern);
  const [audioFormat, setAudioFormat] = useState<MediaAudioOutputFormat>('mp3');
  const [videoFormat, setVideoFormat] = useState<MediaVideoOutputFormat>('mp4');
  const [crossfadeMs, setCrossfadeMs] = useState<number>(4);
  const [clipStartSec, setClipStartSec] = useState<number>(0);
  const [clipEndSec, setClipEndSec] = useState<number>(0);

  // Processing state & outputs
  const [busyStage, setBusyStage] = useState<'idle' | 'audio' | 'video'>('idle');
  const [audioEncodeRatio, setAudioEncodeRatio] = useState<number>(0);
  const [videoProgress, setVideoProgress] = useState<VideoSwapProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [audioResult, setAudioResult] = useState<AudioSwapResult | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null);
  const [videoResult, setVideoResult] = useState<VideoSwapResult | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);

  const audioInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const coverPreviewCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveVideoCanvasRef = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Cleanup blob URLs on change / unmount
  useEffect(() => {
    return () => {
      if (origAudioUrl) URL.revokeObjectURL(origAudioUrl);
    };
  }, [origAudioUrl]);

  useEffect(() => {
    return () => {
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    };
  }, [audioPreviewUrl]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  useEffect(() => {
    return () => {
      if (coverOrigUrl) URL.revokeObjectURL(coverOrigUrl);
    };
  }, [coverOrigUrl]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Esc key closes modal when not actively rendering video
  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyStage !== 'video') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen, busyStage]);

  // Real-time 4-strip vertical swapped cover preview whenever image, pattern, guides, or modalOpen changes
  useEffect(() => {
    if (!modalOpen || !coverImageEl || !coverPreviewCanvasRef.current) return;
    renderSwappedCoverToCanvas(
      coverImageEl,
      pattern,
      coverPreviewCanvasRef.current,
      showCoverGuides
    );
  }, [modalOpen, coverImageEl, pattern, showCoverGuides]);

  const handleLoadAudio = useCallback(async (file: File) => {
    setErrorMsg(null);
    setAudioFile(file);
    setOrigAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setAudioDecoding(true);
    try {
      const buf = await decodeMediaAudioFile(file);
      setDecodedAudio(buf);
      setOrigMonoPcm(mixAudioBufferToMonoPcm(buf));
    } catch {
      setDecodedAudio(null);
      setOrigMonoPcm(null);
      setErrorMsg('音频解码失败，请确认文件为常见音频格式（MP3 / WAV / OGG / FLAC / M4A）');
    } finally {
      setAudioDecoding(false);
    }
  }, []);

  const handleLoadVideo = useCallback((file: File) => {
    setErrorMsg(null);
    setVideoFile(file);
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => {
      setVideoMeta({
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
      });
      URL.revokeObjectURL(url);
    };
    v.onerror = () => {
      setVideoMeta(null);
      setErrorMsg('无法读取视频元数据，请确认视频为浏览器支持的 MP4 / WebM 格式');
      URL.revokeObjectURL(url);
    };
    v.src = url;
  }, []);

  const handleLoadCover = useCallback((file: File) => {
    setErrorMsg(null);
    setCoverFile(file);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setCoverImageEl(img);
      setCoverOrigUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setCoverFile(null);
      setCoverImageEl(null);
      setErrorMsg('无法加载封面图片，请确认文件为常见图片格式（PNG / JPG / WebP）');
    };
    img.src = url;
  }, []);

  const handleCancelRender = useCallback(() => {
    playTap();
    abortRef.current?.abort();
  }, []);

  const handleGenerate = useCallback(
    async (audioOnly = false) => {
      if (busyStage !== 'idle') return;
      if (!audioFile && !videoFile) {
        setErrorMsg('请先上传音频或视频文件');
        return;
      }

      playGenerate();
      setErrorMsg(null);
      setVideoProgress(null);
      setAudioEncodeRatio(0);

      const params = {
        bpm: Math.max(1, bpm || 120),
        offsetSec: Number.isFinite(offsetSec) ? offsetSec : 0,
        pattern,
        crossfadeMs,
        clipStartSec: clipStartSec > 0 ? clipStartSec : null,
        clipEndSec: clipEndSec > 0 ? clipEndSec : null,
      };

      let swappedAudio: AudioSwapResult | null = null;
      try {
        let sourceBuf = decodedAudio;
        if (!sourceBuf && audioFile) {
          setBusyStage('audio');
          sourceBuf = await decodeMediaAudioFile(audioFile);
          setDecodedAudio(sourceBuf);
          setOrigMonoPcm(mixAudioBufferToMonoPcm(sourceBuf));
        } else if (!sourceBuf && videoFile) {
          setBusyStage('audio');
          try {
            sourceBuf = await decodeMediaAudioFile(videoFile);
            setDecodedAudio(sourceBuf);
            setOrigMonoPcm(mixAudioBufferToMonoPcm(sourceBuf));
            setOrigAudioUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return URL.createObjectURL(videoFile);
            });
          } catch {
            sourceBuf = null;
          }
        }

        if (sourceBuf) {
          setBusyStage('audio');
          swappedAudio = await processAudioBeatSwap(sourceBuf, params, {
            format: audioFormat,
            mp3Kbps: 192,
            onEncodeProgress: (r) => setAudioEncodeRatio(r),
          });
          setAudioResult(swappedAudio);
          setAudioPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(swappedAudio!.audioBlob);
          });
        } else if (audioOnly) {
          setErrorMsg('未能从当前文件中解码出音频轨道，请直接上传音频文件');
          setBusyStage('idle');
          return;
        }

        if (videoFile && !audioOnly) {
          setBusyStage('video');
          const ac = new AbortController();
          abortRef.current = ac;
          const vRes = await processVideoBeatSwap(
            videoFile,
            swappedAudio ? swappedAudio.audioBuffer : null,
            params,
            {
              format: videoFormat,
              previewCanvas: liveVideoCanvasRef.current,
              signal: ac.signal,
              onProgress: (p) => setVideoProgress(p),
            }
          );
          setVideoResult(vRes);
          setVideoPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(vRes.videoBlob);
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '音视频生成失败';
        setErrorMsg(msg);
      } finally {
        abortRef.current = null;
        setBusyStage('idle');
      }
    },
    [
      busyStage,
      audioFile,
      videoFile,
      decodedAudio,
      bpm,
      offsetSec,
      pattern,
      audioFormat,
      videoFormat,
      crossfadeMs,
      clipStartSec,
      clipEndSec,
    ]
  );

  const handleDownloadCover = useCallback(
    async (fmt: 'png' | 'jpg') => {
      if (!coverImageEl) return;
      playTap();
      try {
        const mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
        const blob = await exportSwappedCoverBlob(coverImageEl, pattern, mime);
        const patShort =
          pattern === 'swap_1_3' ? 'swap13' : pattern === 'reverse_4' ? 'rev4' : 'swap24';
        const base = stripExt(coverFile?.name ?? 'cover');
        triggerBlobDownload(blob, `${base}_${patShort}.${fmt}`);
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : '封面导出失败');
      }
    },
    [coverImageEl, coverFile, pattern]
  );

  const patShort =
    pattern === 'swap_1_3' ? 'swap13' : pattern === 'reverse_4' ? 'rev4' : 'swap24';
  const baseAudioName = stripExt(audioFile?.name ?? videoFile?.name ?? 'track');
  const baseVideoName = stripExt(videoFile?.name ?? 'pv');
  const permOrder = getMediaPatternPerm(pattern);

  return (
    <>
      {/* Original panel ONLY renders a compact launch button */}
      <button
        type="button"
        className="bsm-launch-btn"
        onClick={() => {
          playTap();
          setModalOpen(true);
        }}
      >
        <span className="bsm-launch-left">
          <Film size={14} className="bsm-plugin-icon" />
          <span className="bsm-launch-text">
            <span className="bsm-plugin-title">音视频 / 封面拍位交换工具</span>
            <span className="bsm-launch-sub">全屏工作台 · 默认 MP3 / MP4 · 波形对比 · 封面 4 切交换</span>
          </span>
        </span>
        <span className="bsm-launch-right">
          <span className="bsm-plugin-badge">独立插件</span>
          <Maximize2 size={13} className="bsm-launch-arrow" />
        </span>
      </button>

      {/* Fullscreen Floating Studio Modal (portaled directly to document.body) */}
      {modalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="bsm-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="音视频与封面拍位交换插件"
            onPointerDown={(e) => {
              backdropDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (
                backdropDownRef.current &&
                e.target === e.currentTarget &&
                busyStage !== 'video'
              ) {
                setModalOpen(false);
              }
              backdropDownRef.current = false;
            }}
          >
            <div className="bsm-modal-shell" onClick={(e) => e.stopPropagation()}>
              {/* Modal Top Bar */}
              <div className="bsm-modal-header">
                <div className="bsm-modal-title-group">
                  <Film size={16} className="bsm-plugin-icon" />
                  <h2 className="bsm-modal-title">音视频 / 封面拍位交换工作台</h2>
                  <span className="bsm-plugin-badge">独立插件</span>
                </div>
                <button
                  type="button"
                  className="curve-node-close-btn"
                  title="关闭工作台 (Esc)"
                  aria-label="关闭工作台"
                  disabled={busyStage === 'video'}
                  onClick={() => {
                    playTap();
                    setModalOpen(false);
                  }}
                >
                  <X size={15} />
                </button>
              </div>

              {/* 2-Column Studio Body */}
              <div className="bsm-modal-body">
                {/* LEFT COLUMN: Uploads & Parameters */}
                <div className="bsm-studio-left">
                  {/* 3 Upload Dropzones: Audio / Optional Video / Optional Cover */}
                  <div className="bsm-drop-stack">
                    {/* Audio Dropzone */}
                    <div
                      className={`bsm-dropzone ${audioDragOver ? 'drag-over' : ''} ${
                        audioFile ? 'has-file' : ''
                      }`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setAudioDragOver(true);
                      }}
                      onDragLeave={() => setAudioDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setAudioDragOver(false);
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleLoadAudio(f);
                      }}
                      onClick={() => {
                        if (!audioFile) audioInputRef.current?.click();
                      }}
                    >
                      <input
                        ref={audioInputRef}
                        type="file"
                        accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a,.aac"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleLoadAudio(f);
                          e.target.value = '';
                        }}
                      />
                      {audioFile ? (
                        <div className="bsm-file-info">
                          <div className="bsm-file-head">
                            <Music size={13} className="bsm-file-ico audio" />
                            <span className="bsm-file-name" title={audioFile.name}>
                              {audioFile.name}
                            </span>
                            <button
                              type="button"
                              className="bsm-file-clear"
                              title="移除音频"
                              aria-label="移除音频"
                              onClick={(e) => {
                                e.stopPropagation();
                                playTap();
                                setAudioFile(null);
                                setDecodedAudio(null);
                                setOrigMonoPcm(null);
                                setOrigAudioUrl(null);
                              }}
                            >
                              <X size={11} />
                            </button>
                          </div>
                          <div className="bsm-file-meta">
                            {audioDecoding
                              ? '正在解码...'
                              : decodedAudio
                              ? `${formatDuration(decodedAudio.duration)} · ${(
                                  decodedAudio.sampleRate / 1000
                                ).toFixed(1)}kHz · ${decodedAudio.numberOfChannels}ch`
                              : '解码异常'}
                          </div>
                        </div>
                      ) : (
                        <div className="bsm-drop-empty">
                          <Upload size={14} />
                          <span>上传音频（支持拖拽）</span>
                          <span className="bsm-drop-sub">MP3 / WAV / OGG / FLAC / M4A</span>
                        </div>
                      )}
                    </div>

                    <div className="bsm-drop-grid">
                      {/* Optional Video Dropzone */}
                      <div
                        className={`bsm-dropzone ${videoDragOver ? 'drag-over' : ''} ${
                          videoFile ? 'has-file' : ''
                        }`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setVideoDragOver(true);
                        }}
                        onDragLeave={() => setVideoDragOver(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setVideoDragOver(false);
                          const f = e.dataTransfer.files?.[0];
                          if (f) handleLoadVideo(f);
                        }}
                        onClick={() => {
                          if (!videoFile) videoInputRef.current?.click();
                        }}
                      >
                        <input
                          ref={videoInputRef}
                          type="file"
                          accept="video/*,.mp4,.webm,.mov,.mkv"
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleLoadVideo(f);
                            e.target.value = '';
                          }}
                        />
                        {videoFile ? (
                          <div className="bsm-file-info">
                            <div className="bsm-file-head">
                              <Film size={12} className="bsm-file-ico video" />
                              <span className="bsm-file-name" title={videoFile.name}>
                                {videoFile.name}
                              </span>
                              <button
                                type="button"
                                className="bsm-file-clear"
                                title="移除视频"
                                aria-label="移除视频"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playTap();
                                  setVideoFile(null);
                                  setVideoMeta(null);
                                }}
                              >
                                <X size={11} />
                              </button>
                            </div>
                            <div className="bsm-file-meta">
                              {videoMeta
                                ? `${formatDuration(videoMeta.duration)} · ${videoMeta.width}×${videoMeta.height}`
                                : '已选择视频'}
                            </div>
                          </div>
                        ) : (
                          <div className="bsm-drop-empty">
                            <Film size={13} />
                            <span>上传视频（可选）</span>
                            <span className="bsm-drop-sub">MP4 / WebM</span>
                          </div>
                        )}
                      </div>

                      {/* Optional Cover Image Dropzone */}
                      <div
                        className={`bsm-dropzone ${coverDragOver ? 'drag-over' : ''} ${
                          coverFile ? 'has-file' : ''
                        }`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setCoverDragOver(true);
                        }}
                        onDragLeave={() => setCoverDragOver(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setCoverDragOver(false);
                          const f = e.dataTransfer.files?.[0];
                          if (f) handleLoadCover(f);
                        }}
                        onClick={() => {
                          if (!coverFile) coverInputRef.current?.click();
                        }}
                      >
                        <input
                          ref={coverInputRef}
                          type="file"
                          accept="image/*,.png,.jpg,.jpeg,.webp"
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleLoadCover(f);
                            e.target.value = '';
                          }}
                        />
                        {coverFile ? (
                          <div className="bsm-file-info">
                            <div className="bsm-file-head">
                              <ImageIcon size={12} className="bsm-file-ico cover" />
                              <span className="bsm-file-name" title={coverFile.name}>
                                {coverFile.name}
                              </span>
                              <button
                                type="button"
                                className="bsm-file-clear"
                                title="移除封面"
                                aria-label="移除封面"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playTap();
                                  setCoverFile(null);
                                  setCoverImageEl(null);
                                  setCoverOrigUrl(null);
                                }}
                              >
                                <X size={11} />
                              </button>
                            </div>
                            <div className="bsm-file-meta">
                              {coverImageEl
                                ? `${coverImageEl.naturalWidth}×${coverImageEl.naturalHeight} · 4条竖切`
                                : '已加载封面'}
                            </div>
                          </div>
                        ) : (
                          <div className="bsm-drop-empty">
                            <ImageIcon size={13} />
                            <span>上传封面（可选）</span>
                            <span className="bsm-drop-sub">PNG / JPG / WebP</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* BPM + Offset */}
                  <div className="two-col">
                    <div className="field-group">
                      <div className="field-label-row">
                        <label className="field-label" htmlFor="input-bsm-bpm">
                          音频 BPM
                        </label>
                        {Math.abs(bpm - suggestedBpm) > 0.01 && (
                          <button
                            type="button"
                            className="bsm-sync-btn"
                            title={`同步上方谱面 BPM (${suggestedBpm})`}
                            onClick={() => {
                              playTap();
                              setBpm(suggestedBpm);
                            }}
                          >
                            同步 {suggestedBpm}
                          </button>
                        )}
                      </div>
                      <NumericInput
                        id="input-bsm-bpm"
                        className="dark-input"
                        value={bpm}
                        mode="decimal"
                        allowNegative={false}
                        min={1}
                        max={9999}
                        fallback={140}
                        onCommit={setBpm}
                      />
                    </div>

                    <div className="field-group">
                      <label
                        className="field-label"
                        htmlFor="input-bsm-offset"
                        title="第 1 拍在音频中的起始偏移时刻（单位：秒，可结合右侧波形节拍线微调）"
                      >
                        偏移 Offset (s)
                      </label>
                      <NumericInput
                        id="input-bsm-offset"
                        className="dark-input"
                        value={offsetSec}
                        mode="decimal"
                        allowNegative
                        min={-60}
                        max={3600}
                        fallback={0}
                        onCommit={setOffsetSec}
                      />
                    </div>
                  </div>

                  {/* Beat Pattern Selector (applies to Audio, Video, AND 4-Strip Cover simultaneously!) */}
                  <div className="field-group">
                    <span className="field-label">拍位 / 封面交换顺序</span>
                    <div className="bsm-pat-row" role="radiogroup" aria-label="拍位交换顺序">
                      {MEDIA_BEAT_PATTERNS.map((p) => {
                        const active = pattern === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`beatswap-pattern-btn ${active ? 'active' : ''}`}
                            onClick={() => {
                              if (!active) playTap();
                              setPattern(p.id);
                            }}
                          >
                            <span className="beatswap-pat-title">{p.label}</span>
                            <span className="beatswap-pat-order">{p.orderHint}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Output Audio & PV Format Toggles (MP3 + MP4 defaults) */}
                  <div className="field-group">
                    <div className="field-label-row">
                      <span className="field-label">音频导出格式</span>
                      <div className="mini-segment" role="group" aria-label="音频导出格式">
                        <button
                          type="button"
                          className={`mini-seg-btn seg-cyan ${
                            audioFormat === 'mp3' ? 'active' : ''
                          }`}
                          onClick={() => {
                            if (audioFormat !== 'mp3') playTap();
                            setAudioFormat('mp3');
                          }}
                        >
                          MP3 (默认)
                        </button>
                        <button
                          type="button"
                          className={`mini-seg-btn seg-cyan ${
                            audioFormat === 'wav' ? 'active' : ''
                          }`}
                          onClick={() => {
                            if (audioFormat !== 'wav') playTap();
                            setAudioFormat('wav');
                          }}
                        >
                          WAV (无损)
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="field-group">
                    <div className="field-label-row">
                      <span className="field-label">PV 导出格式</span>
                      <div className="mini-segment" role="group" aria-label="PV导出格式">
                        <button
                          type="button"
                          className={`mini-seg-btn seg-pink ${
                            videoFormat === 'mp4' ? 'active' : ''
                          }`}
                          onClick={() => {
                            if (videoFormat !== 'mp4') playTap();
                            setVideoFormat('mp4');
                          }}
                        >
                          MP4 (默认)
                        </button>
                        <button
                          type="button"
                          className={`mini-seg-btn seg-pink ${
                            videoFormat === 'webm' ? 'active' : ''
                          }`}
                          onClick={() => {
                            if (videoFormat !== 'webm') playTap();
                            setVideoFormat('webm');
                          }}
                        >
                          WebM
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Collapsible Advanced Options */}
                  <div className="bsm-adv-wrap">
                    <button
                      type="button"
                      className="bsm-adv-toggle"
                      aria-expanded={advancedOpen}
                      onClick={() => {
                        playTap();
                        setAdvancedOpen((v) => !v);
                      }}
                    >
                      <Sliders size={11} />
                      <span>高级参数（防爆音淡化 / 片段截取）</span>
                      <ChevronDown
                        size={11}
                        className={`bsm-plugin-chevron ${advancedOpen ? 'open' : ''}`}
                      />
                    </button>

                    {advancedOpen && (
                      <div className="bsm-adv-body">
                        <div className="field-group">
                          <div className="field-label-row">
                            <label className="field-label" htmlFor="input-bsm-xfade">
                              边界防爆音淡化 (ms)
                            </label>
                            <span className="meta-muted">{crossfadeMs} ms</span>
                          </div>
                          <NumericInput
                            id="input-bsm-xfade"
                            className="dark-input"
                            value={crossfadeMs}
                            mode="decimal"
                            allowNegative={false}
                            min={0}
                            max={20}
                            fallback={4}
                            onCommit={setCrossfadeMs}
                          />
                        </div>

                        <div className="two-col">
                          <div className="field-group">
                            <label className="field-label" htmlFor="input-bsm-clip-start">
                              截取起点 (s)
                            </label>
                            <NumericInput
                              id="input-bsm-clip-start"
                              className="dark-input"
                              value={clipStartSec}
                              mode="decimal"
                              allowNegative={false}
                              emptyAsZero
                              placeholder="0（从头）"
                              onCommit={setClipStartSec}
                            />
                          </div>
                          <div className="field-group">
                            <label className="field-label" htmlFor="input-bsm-clip-end">
                              截取终点 (s)
                            </label>
                            <NumericInput
                              id="input-bsm-clip-end"
                              className="dark-input"
                              value={clipEndSec}
                              mode="decimal"
                              allowNegative={false}
                              emptyAsZero
                              placeholder="—（至末尾）"
                              onCommit={setClipEndSec}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Primary Action Row */}
                  <div className="bsm-action-row">
                    {busyStage === 'video' ? (
                      <button
                        type="button"
                        className="bsm-cancel-btn"
                        onClick={handleCancelRender}
                      >
                        <Square size={12} />
                        <span>取消视频合成</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="bsm-run-btn"
                          disabled={
                            busyStage !== 'idle' || audioDecoding || (!audioFile && !videoFile)
                          }
                          onClick={() => handleGenerate(false)}
                        >
                          {busyStage === 'audio' ? (
                            <Loader2 size={13} className="bsm-spin" />
                          ) : (
                            <Wand2 size={13} />
                          )}
                          <span>
                            {busyStage === 'audio'
                              ? `正在编码 ${audioFormat.toUpperCase()} (${Math.round(
                                  audioEncodeRatio * 100
                                )}%)...`
                              : videoFile
                              ? `一键生成交换音频 (.${audioFormat}) + PV (.${videoFormat})`
                              : `一键生成交换音频 (.${audioFormat})`}
                          </span>
                        </button>
                        {videoFile && (
                          <button
                            type="button"
                            className="bsm-secondary-btn"
                            title="仅快速生成交换音频并对比波形，确认偏移后再合成视频"
                            disabled={busyStage !== 'idle' || audioDecoding}
                            onClick={() => handleGenerate(true)}
                          >
                            <Music size={12} />
                            <span>仅生成音频</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {errorMsg && (
                    <div className="bsm-msg err">
                      <AlertCircle size={12} />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  {/* Generated Audio Output Box */}
                  {audioResult && audioPreviewUrl && (
                    <div className="bsm-result-box">
                      <div className="bsm-result-head">
                        <span className="bsm-result-ok">
                          <CheckCircle2 size={12} />
                          <span>
                            {audioResult.extension.toUpperCase()} 已生成 ·{' '}
                            {formatDuration(audioResult.durationSec)} ·{' '}
                            {audioResult.swappedMeasures} 小节
                          </span>
                        </span>
                        <button
                          type="button"
                          className="bsm-dl-btn"
                          onClick={() => {
                            playTap();
                            triggerBlobDownload(
                              audioResult.audioBlob,
                              `${baseAudioName}_${patShort}_${bpm}bpm.${audioResult.extension}`
                            );
                          }}
                        >
                          <Download size={11} />
                          <span>下载 .{audioResult.extension.toUpperCase()}</span>
                        </button>
                      </div>
                      <audio className="bsm-media-player" controls src={audioPreviewUrl} />
                    </div>
                  )}
                </div>

                {/* RIGHT COLUMN: High-Res Zoomable Waveform + Real-Time Cover & Video Preview */}
                <div className="bsm-studio-right">
                  {/* 1. Zoomable High-Res Dual Waveform Compare */}
                  <BeatSwapWaveformCompare
                    origPcm={origMonoPcm}
                    origSampleRate={decodedAudio?.sampleRate ?? 44100}
                    origDurationSec={decodedAudio?.duration ?? 0}
                    swappedPcm={audioResult?.monoPcm ?? null}
                    swappedSampleRate={audioResult?.sampleRate ?? 44100}
                    swappedDurationSec={audioResult?.durationSec ?? 0}
                    origAudioUrl={origAudioUrl}
                    swappedAudioUrl={audioPreviewUrl}
                    bpm={bpm}
                    offsetSec={offsetSec}
                    pattern={pattern}
                    clipStartSec={clipStartSec}
                    clipEndSec={clipEndSec}
                  />

                  {/* 2. Bottom Visual Stage: Real-Time 4-Strip Cover Preview + Video Preview */}
                  <div className="bsm-visual-grid">
                    {/* Cover 4-Strip Real-Time Preview Card */}
                    <div className="bsm-preview-panel">
                      <div className="bsm-preview-head">
                        <span className="bsm-section-title">
                          <ImageIcon size={12} />
                          <span>
                            封面实时预览（4 等距竖切 · {permOrder.map((i) => i + 1).join(' · ')}）
                          </span>
                        </span>
                        {coverImageEl && (
                          <div className="bsm-cover-actions">
                            <button
                              type="button"
                              className={`bsm-guide-btn ${showCoverGuides ? 'active' : ''}`}
                              onClick={() => {
                                playTap();
                                setShowCoverGuides((v) => !v);
                              }}
                            >
                              切分线
                            </button>
                            <button
                              type="button"
                              className="bsm-dl-btn"
                              onClick={() => handleDownloadCover('png')}
                            >
                              <Download size={11} />
                              <span>PNG</span>
                            </button>
                            <button
                              type="button"
                              className="bsm-dl-btn video"
                              onClick={() => handleDownloadCover('jpg')}
                            >
                              <Download size={11} />
                              <span>JPG</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {coverImageEl && coverOrigUrl ? (
                        <div className="bsm-cover-compare">
                          <div className="bsm-cover-col">
                            <span className="bsm-cover-cap">原封面 (1·2·3·4)</span>
                            <img
                              src={coverOrigUrl}
                              alt="原封面预览"
                              className="bsm-cover-img"
                            />
                          </div>
                          <div className="bsm-cover-col">
                            <span className="bsm-cover-cap swapped">
                              交换后 ({permOrder.map((i) => i + 1).join('·')})
                            </span>
                            <canvas
                              ref={coverPreviewCanvasRef}
                              className="bsm-cover-img"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="bsm-preview-empty">
                          <ImageIcon size={18} />
                          <span>在左侧上传封面图片后，将实时展示 4 等距竖切拼接效果</span>
                        </div>
                      )}
                    </div>

                    {/* Video Live Render / Export Preview Card */}
                    <div className="bsm-preview-panel">
                      <div className="bsm-preview-head">
                        <span className="bsm-section-title">
                          <Film size={12} />
                          <span>
                            PV 视频预览
                            {videoResult
                              ? `（${videoResult.codecLabel ?? videoResult.extension.toUpperCase()} · ${videoResult.width}×${videoResult.height}）`
                              : ''}
                          </span>
                        </span>
                        {videoResult && (
                          <button
                            type="button"
                            className="bsm-dl-btn video"
                            onClick={() => {
                              playTap();
                              triggerBlobDownload(
                                videoResult.videoBlob,
                                `${baseVideoName}_${patShort}_${bpm}bpm.${videoResult.extension}`
                              );
                            }}
                          >
                            <Download size={11} />
                            <span>下载 .{videoResult.extension.toUpperCase()}</span>
                          </button>
                        )}
                      </div>

                      <div
                        className="bsm-video-render-box"
                        style={{ display: busyStage === 'video' ? 'flex' : 'none' }}
                      >
                        <canvas ref={liveVideoCanvasRef} className="bsm-live-canvas" />
                        <div className="bsm-progress-meta">
                          <span>
                            <Loader2 size={11} className="bsm-spin" /> 实时合成中...
                            {videoProgress
                              ? ` ${videoProgress.currentSec.toFixed(1)}s / ${videoProgress.totalSec.toFixed(1)}s`
                              : ''}
                          </span>
                          <span>
                            {videoProgress ? `${Math.round(videoProgress.ratio * 100)}%` : '0%'}
                          </span>
                        </div>
                        <div className="bsm-progress-track">
                          <div
                            className="bsm-progress-fill"
                            style={{ width: `${Math.round((videoProgress?.ratio ?? 0) * 100)}%` }}
                          />
                        </div>
                      </div>

                      {busyStage !== 'video' && videoResult && videoPreviewUrl ? (
                        <video
                          className="bsm-media-player video large"
                          controls
                          playsInline
                          src={videoPreviewUrl}
                        />
                      ) : busyStage !== 'video' ? (
                        <div className="bsm-preview-empty">
                          <Film size={18} />
                          <span>
                            {videoFile
                              ? `已就绪：${videoFile.name}，点击左侧「一键生成」开始合成`
                              : '可选上传 MP4 / WebM 视频，生成同步交换后的视频文件'}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
