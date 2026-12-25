import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Download,
  Sparkles,
  PanelLeft,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useApiKey } from '../../context/ApiKeyContext';
import { generateProductionMarkdown } from '../../services/markdownExport';
import type { StoryFormat, StoryGenerationResult } from '../../types';
import {
  generateSingleBeatAudio,
  runAutonomousVideoAgent,
  type AgentProgressEvent,
} from '../../videoStudio/autonomousAgent';
import { StudioBackdrop3DRenderer } from '../../videoStudio/backdrop3d';
import {
  alignAudioTimestampsWithGemini,
  generateVoiceoverWithGeminiTts,
  planVideoBlueprintWithGemini,
} from '../../videoStudio/blueprintPlanner';
import {
  buildInitialProjectFromStoryboard,
  buildWordTimingsFromText,
  createDemoStoryboardResult,
  enforceMotionVariety,
  getActiveBeatAtTime,
  getBeatStartTime,
  getTotalDuration,
  inferStoryboardId,
  syncTextFromStoryboardPreservingMedia,
} from '../../videoStudio/blueprintUtils';
import type { RenderMediaSource } from '../../videoStudio/canvasRenderer';
import { loadImageFromBlob, probeMediaDimensions } from '../../videoStudio/clipDecoder';
import {
  exportProjectToVideoFile,
  probeExportCapabilities,
} from '../../videoStudio/mp4Exporter';
import { createRemotionProjectZip } from '../../videoStudio/remotionExport';
import {
  clearProjectStudioData,
  deleteStudioMediaBlob,
  getStudioStorageStats,
  loadStudioMediaBlob,
  loadStudioProject,
  saveStudioMediaBlob,
  saveStudioProject,
} from '../../videoStudio/studioStorage';
import { parseStoryFrameMarkdown } from '../../videoStudio/markdownParser';
import type {
  AgentRunConfig,
  ExportCapabilities,
  ExportProgress,
  ExportResolutionPreset,
  VideoStudioBeat,
  VideoStudioProject,
} from '../../videoStudio/types';
import { StudioAgentPanel } from './StudioAgentPanel';
import { StudioBeatRail } from './StudioBeatRail';
import { StudioInspector } from './StudioInspector';
import { StudioPreviewStage } from './StudioPreviewStage';
import { StudioTimeline } from './StudioTimeline';

interface VideoStudioViewProps {
  sourceResult: StoryGenerationResult | null;
  sourceFormat?: StoryFormat;
  platform?: string;
  autoOpenAgentNonce?: number;
  onBackToStoryboard: () => void;
  onToast?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function VideoStudioView({
  sourceResult,
  sourceFormat,
  platform,
  autoOpenAgentNonce = 0,
  onBackToStoryboard,
  onToast,
}: VideoStudioViewProps) {
  const { apiKey, modelQuality } = useApiKey();
  const [importedMarkdownSource, setImportedMarkdownSource] = useState<{
    result: StoryGenerationResult;
    markdown: string;
  } | null>(null);

  const effectiveStoryboard = useMemo(
    () => importedMarkdownSource?.result ?? sourceResult ?? createDemoStoryboardResult(),
    [importedMarkdownSource, sourceResult]
  );
  const fullMarkdown = useMemo(() => {
    if (importedMarkdownSource?.markdown) return importedMarkdownSource.markdown;
    if (sourceResult) {
      try {
        return generateProductionMarkdown(
          sourceResult,
          sourceFormat || 'short',
          platform || 'TikTok'
        );
      } catch (err) {
        console.warn('Could not build production Markdown for Video Agent:', err);
      }
    }
    return undefined;
  }, [importedMarkdownSource, sourceResult, sourceFormat, platform]);

  const storyboardId = useMemo(
    () => inferStoryboardId(effectiveStoryboard),
    [effectiveStoryboard]
  );

  const [project, setProject] = useState<VideoStudioProject>(() =>
    buildInitialProjectFromStoryboard(effectiveStoryboard, {
      platform,
      storyboardId,
      sourceMarkdown: fullMarkdown,
    })
  );
  const [selectedBeatIndex, setSelectedBeatIndex] = useState(0);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<0.5 | 1>(1);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [isDirecting, setIsDirecting] = useState(false);
  const [isBusyTts, setIsBusyTts] = useState(false);
  const [isBusyAlign, setIsBusyAlign] = useState(false);
  const [retryingBeatIndex, setRetryingBeatIndex] = useState<number | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [storageStats, setStorageStats] = useState<{ mediaCount: number; totalBytes: number }>({
    mediaCount: 0,
    totalBytes: 0,
  });

  // Autonomous Video Agent state
  const [isAgentOpen, setIsAgentOpen] = useState(false);
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [agentProgress, setAgentProgress] = useState<AgentProgressEvent | null>(null);
  const [agentConfig, setAgentConfig] = useState<AgentRunConfig>({
    generateAudio: Boolean(apiKey.trim()),
    generateSubtitles: true,
    captionStyle: 'karaoke_pop',
    ttsVoice: 'Charon',
    ambientMusicPreset: 'documentary_pulse',
    sfxEnabled: true,
    autoExport: false,
    paceDelayMs: 900,
  });
  const agentAbortRef = useRef<AbortController | null>(null);
  const lastSeenAgentNonceRef = useRef(0);

  // Export modal state
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [exportPreset, setExportPreset] = useState<ExportResolutionPreset>('720p');
  const [exportCaps, setExportCaps] = useState<ExportCapabilities | null>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Loaded media elements mapped by mediaId
  const [mediaMap, setMediaMap] = useState<Map<string, RenderMediaSource>>(() => new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const audioUrlsRef = useRef<Map<string, string>>(new Map());
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activePreviewAudioIdRef = useRef<string | null>(null);
  const backdrop3DRef = useRef<StudioBackdrop3DRenderer | null>(null);
  const [backdrop3DInstance, setBackdrop3DInstance] = useState<StudioBackdrop3DRenderer | null>(null);

  const totalDurationSec = useMemo(() => getTotalDuration(project), [project]);
  const safeSelectedIndex = Math.min(selectedBeatIndex, Math.max(0, project.beats.length - 1));
  const selectedBeat = project.beats[safeSelectedIndex];

  const notify = useCallback(
    (msg: string, tone: 'success' | 'error' | 'info' = 'success') => {
      if (onToast) onToast(msg, tone);
    },
    [onToast]
  );

  // Auto-open Video Agent panel when user enters via "Generate Video in Video Studio"
  useEffect(() => {
    if (autoOpenAgentNonce > 0 && autoOpenAgentNonce !== lastSeenAgentNonceRef.current) {
      lastSeenAgentNonceRef.current = autoOpenAgentNonce;
      setIsAgentOpen(true);
    }
  }, [autoOpenAgentNonce]);

  // Load saved IndexedDB draft for this storyboard ID on mount / switch
  useEffect(() => {
    if (importedMarkdownSource) return;
    let cancelled = false;
    void (async () => {
      const saved = await loadStudioProject(storyboardId);
      if (!cancelled && saved) {
        setProject({
          ...saved,
          sourceMarkdown: saved.sourceMarkdown ?? fullMarkdown,
        });
        if (saved.agentConfig) {
          setAgentConfig(saved.agentConfig);
        } else {
          setAgentConfig((prev) => ({
            ...prev,
            ttsVoice: saved.ttsVoice,
            captionStyle: saved.captionStyle === 'off' ? 'karaoke_pop' : saved.captionStyle,
            ambientMusicPreset: saved.ambientMusicPreset ?? prev.ambientMusicPreset,
            sfxEnabled: saved.sfxEnabled,
          }));
        }
      } else if (!cancelled) {
        const fresh = buildInitialProjectFromStoryboard(effectiveStoryboard, {
          platform,
          storyboardId,
          sourceMarkdown: fullMarkdown,
        });
        setProject(fresh);
        setAgentConfig((prev) => ({
          ...prev,
          ttsVoice: fresh.ttsVoice,
          captionStyle: fresh.captionStyle === 'off' ? 'karaoke_pop' : fresh.captionStyle,
          ambientMusicPreset: fresh.ambientMusicPreset ?? 'documentary_pulse',
          sfxEnabled: fresh.sfxEnabled,
        }));
      }
      if (!cancelled) {
        setSelectedBeatIndex(0);
        setCurrentTimeSec(0);
        setIsPlaying(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storyboardId, effectiveStoryboard, platform, fullMarkdown, importedMarkdownSource]);

  // Persist draft changes cleanly with short debounce
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void saveStudioProject(project);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [project]);

  // Refresh storage stats
  const refreshStorageStats = useCallback(async () => {
    const stats = await getStudioStorageStats(project.id);
    setStorageStats({ mediaCount: stats.mediaCount, totalBytes: stats.totalBytes });
  }, [project.id]);

  useEffect(() => {
    void refreshStorageStats();
  }, [refreshStorageStats]);

  // Initialize lazy Three.js backdrop renderer when any beat enables 3D
  const needs3DBackdrop = useMemo(
    () => project.beats.some((b) => b.backdrop3D !== 'none'),
    [project.beats]
  );

  useEffect(() => {
    if (needs3DBackdrop && !backdrop3DRef.current) {
      const renderer = new StudioBackdrop3DRenderer(480, 720);
      backdrop3DRef.current = renderer;
      setBackdrop3DInstance(renderer);
    }
  }, [needs3DBackdrop]);

  useEffect(() => {
    return () => {
      backdrop3DRef.current?.dispose();
      backdrop3DRef.current = null;
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      objectUrlsRef.current.clear();
      audioUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      audioUrlsRef.current.clear();
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
        previewAudioRef.current = null;
      }
      exportAbortRef.current?.abort();
      agentAbortRef.current?.abort();
    };
  }, []);

  // Hydrate preview media objects for any beat referencing stored mediaId
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const beat of project.beats) {
        const ref = beat.media;
        if (!ref || mediaMap.has(ref.mediaId)) continue;
        const blob = await loadStudioMediaBlob(ref.mediaId);
        if (!blob || cancelled) continue;
        try {
          if (ref.kind === 'image') {
            const loaded = await loadImageFromBlob(blob);
            if (cancelled) {
              URL.revokeObjectURL(loaded.objectUrl);
              return;
            }
            objectUrlsRef.current.set(ref.mediaId, loaded.objectUrl);
            setMediaMap((prev) => {
              const next = new Map(prev);
              next.set(ref.mediaId, loaded.image);
              return next;
            });
          } else {
            const url = URL.createObjectURL(blob);
            const video = document.createElement('video');
            video.muted = true;
            video.playsInline = true;
            video.preload = 'auto';
            video.src = url;
            await new Promise<void>((resolve) => {
              video.onloadeddata = () => resolve();
              video.onerror = () => resolve();
            });
            if (cancelled) {
              URL.revokeObjectURL(url);
              return;
            }
            objectUrlsRef.current.set(ref.mediaId, url);
            setMediaMap((prev) => {
              const next = new Map(prev);
              next.set(ref.mediaId, video);
              return next;
            });
          }
        } catch (err) {
          console.warn('Could not hydrate preview media:', err);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project.beats, mediaMap]);

  // Keep preview HTMLVideoElement synced when scrubbing/playing
  useEffect(() => {
    const active = getActiveBeatAtTime(project.beats, currentTimeSec);
    const ref = active.beat.media;
    if (ref?.kind === 'video') {
      const el = mediaMap.get(ref.mediaId);
      if (el instanceof HTMLVideoElement && el.readyState >= 2) {
        const target = Math.max(0, (ref.trimStartSec ?? 0) + active.localTimeSec);
        if (Math.abs(el.currentTime - target) > 0.12) {
          el.currentTime = Math.min(Math.max(0, (el.duration || 10) - 0.05), target);
        }
      }
    }
  }, [project.beats, currentTimeSec, mediaMap]);

  // Sync live per-beat voiceover audio during preview playback
  useEffect(() => {
    if (!previewAudioRef.current) {
      const audio = new Audio();
      audio.preload = 'auto';
      previewAudioRef.current = audio;
    }
    const audioEl = previewAudioRef.current;

    if (!isPlaying) {
      if (!audioEl.paused) audioEl.pause();
      return;
    }

    const active = getActiveBeatAtTime(project.beats, currentTimeSec);
    const audioRef = active.beat.audio;
    if (!audioRef) {
      if (!audioEl.paused) audioEl.pause();
      activePreviewAudioIdRef.current = null;
      return;
    }

    const targetTime = Math.max(0, Math.min(audioRef.durationSec, active.localTimeSec));
    audioEl.playbackRate = playbackRate;

    if (activePreviewAudioIdRef.current === audioRef.mediaId) {
      if (Math.abs(audioEl.currentTime - targetTime) > 0.35) {
        audioEl.currentTime = targetTime;
      }
      if (audioEl.paused && targetTime < audioRef.durationSec - 0.05) {
        void audioEl.play().catch(() => undefined);
      }
      return;
    }

    activePreviewAudioIdRef.current = audioRef.mediaId;
    let cancelled = false;

    void (async () => {
      let url = audioUrlsRef.current.get(audioRef.mediaId);
      if (!url) {
        const blob = await loadStudioMediaBlob(audioRef.mediaId);
        if (!blob || cancelled || activePreviewAudioIdRef.current !== audioRef.mediaId) return;
        url = URL.createObjectURL(blob);
        audioUrlsRef.current.set(audioRef.mediaId, url);
      }
      if (cancelled || activePreviewAudioIdRef.current !== audioRef.mediaId) return;
      audioEl.src = url;
      audioEl.currentTime = targetTime;
      if (targetTime < audioRef.durationSec - 0.05) {
        void audioEl.play().catch(() => undefined);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isPlaying, currentTimeSec, project.beats, playbackRate]);

  // Smooth rAF playback loop
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000) * playbackRate;
      lastTs = now;
      setCurrentTimeSec((prev) => {
        const next = prev + dt;
        if (next >= totalDurationSec) {
          setIsPlaying(false);
          return 0;
        }
        const active = getActiveBeatAtTime(project.beats, next);
        setSelectedBeatIndex(active.index);
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackRate, totalDurationSec, project.beats]);

  const handleUpdateProject = useCallback((patch: Partial<VideoStudioProject>) => {
    setProject((prev) => ({ ...prev, ...patch, updatedAt: Date.now() }));
  }, []);

  const handleUpdateBeat = useCallback((index: number, patch: Partial<VideoStudioBeat>) => {
    setProject((prev) => {
      const beats = prev.beats.map((b, i) => {
        if (i !== index) return b;
        const merged: VideoStudioBeat = { ...b, ...patch };
        if (
          patch.narration !== undefined ||
          (patch.durationSec !== undefined && patch.durationSec !== b.durationSec)
        ) {
          merged.captionWords = buildWordTimingsFromText(
            merged.narration || merged.headline,
            merged.durationSec
          );
        }
        return merged;
      });
      return { ...prev, beats, updatedAt: Date.now() };
    });
  }, []);

  const handleSelectBeatAndSeek = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(project.beats.length - 1, index));
      setSelectedBeatIndex(clamped);
      setCurrentTimeSec(getBeatStartTime(project.beats, clamped));
      setLeftDrawerOpen(false);
    },
    [project.beats]
  );

  const handleStepBeat = useCallback(
    (direction: -1 | 1) => {
      handleSelectBeatAndSeek(safeSelectedIndex + direction);
    },
    [handleSelectBeatAndSeek, safeSelectedIndex]
  );

  const handleUploadMediaForBeat = useCallback(
    async (beatIndex: number, file: File) => {
      setInlineError(null);
      const isVideo = file.type.startsWith('video/');
      const isImage = file.type.startsWith('image/');
      if (!isVideo && !isImage) {
        setInlineError('Upload an image or video file (PNG, JPG, WebP, MP4, MOV).');
        return;
      }
      const kind: 'image' | 'video' = isVideo ? 'video' : 'image';
      try {
        const meta = await probeMediaDimensions(file, kind);
        const mediaId = `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await saveStudioMediaBlob({
          id: mediaId,
          projectId: project.id,
          name: file.name,
          mimeType: file.type,
          blob: file,
        });
        handleUpdateBeat(beatIndex, {
          template: 'full_bleed_media',
          media: {
            mediaId,
            kind,
            name: file.name,
            mimeType: file.type,
            width: meta.width,
            height: meta.height,
            durationSec: meta.durationSec,
            trimStartSec: 0,
            fit: 'cover',
          },
        });
        await refreshStorageStats();
        notify(`Attached ${file.name} to Beat ${beatIndex + 1}.`);
      } catch (err) {
        console.error(err);
        setInlineError('Could not read that media file. Try another image or MP4 clip.');
      }
    },
    [project.id, handleUpdateBeat, refreshStorageStats, notify]
  );

  const handleDropBatchFiles = useCallback(
    async (files: FileList) => {
      const supported = Array.from(files).filter(
        (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
      );
      if (supported.length === 0) {
        setInlineError('Drop image or video files to populate beats.');
        return;
      }
      const limit = Math.min(supported.length, project.beats.length);
      for (let i = 0; i < limit; i += 1) {
        await handleUploadMediaForBeat(i, supported[i]);
      }
      notify(`Filled ${limit} beat${limit === 1 ? '' : 's'} with dropped media.`);
    },
    [project.beats.length, handleUploadMediaForBeat, notify]
  );

  const handleClearMediaForBeat = useCallback(
    async (beatIndex: number) => {
      const existing = project.beats[beatIndex]?.media;
      if (existing) {
        await deleteStudioMediaBlob(existing.mediaId);
        const url = objectUrlsRef.current.get(existing.mediaId);
        if (url) {
          URL.revokeObjectURL(url);
          objectUrlsRef.current.delete(existing.mediaId);
        }
        setMediaMap((prev) => {
          const next = new Map(prev);
          next.delete(existing.mediaId);
          return next;
        });
      }
      handleUpdateBeat(beatIndex, { media: undefined });
      await refreshStorageStats();
      notify(`Removed media from Beat ${beatIndex + 1}.`, 'info');
    },
    [project.beats, handleUpdateBeat, refreshStorageStats, notify]
  );

  const handleAutoDirect = useCallback(async () => {
    setInlineError(null);
    if (!apiKey.trim()) {
      // Deterministic variety repair works offline even before an API key is added.
      setProject((prev) => ({
        ...prev,
        beats: enforceMotionVariety(prev.beats),
        updatedAt: Date.now(),
      }));
      notify('Applied built-in pacing rules. Add a Gemini key in Settings for AI direction.', 'info');
      return;
    }
    setIsDirecting(true);
    try {
      const directed = await planVideoBlueprintWithGemini({
        project,
        fullMarkdown: project.sourceMarkdown ?? fullMarkdown,
        apiKey,
        modelQuality: modelQuality || 'flash31lite',
      });
      setProject(directed);
      notify('Blueprint directed with fresh pacing and motion cards.');
    } catch (err) {
      console.error(err);
      setInlineError(
        err instanceof Error ? err.message : 'Could not direct blueprint right now.'
      );
    } finally {
      setIsDirecting(false);
    }
  }, [apiKey, modelQuality, project, fullMarkdown, notify]);

  const probeAudioDuration = async (blob: Blob): Promise<number> => {
    try {
      const url = URL.createObjectURL(blob);
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      audio.src = url;
      const dur = await new Promise<number>((resolve) => {
        audio.onloadedmetadata = () => resolve(Number.isFinite(audio.duration) ? audio.duration : 10);
        audio.onerror = () => resolve(10);
      });
      URL.revokeObjectURL(url);
      return Number(dur.toFixed(2));
    } catch {
      return 10;
    }
  };

  const handleUploadVoiceover = useCallback(
    async (file: File) => {
      setInlineError(null);
      try {
        const durationSec = await probeAudioDuration(file);
        const mediaId = `vo-${Date.now()}`;
        await saveStudioMediaBlob({
          id: mediaId,
          projectId: project.id,
          name: file.name,
          mimeType: file.type || 'audio/mpeg',
          blob: file,
        });
        handleUpdateProject({
          voiceover: {
            mediaId,
            name: file.name,
            mimeType: file.type || 'audio/mpeg',
            durationSec,
            volume: 1,
            muted: false,
          },
        });
        await refreshStorageStats();
        notify(`Voiceover loaded (${durationSec.toFixed(1)}s).`);
      } catch (err) {
        console.error(err);
        setInlineError('Could not load that audio file. Use MP3 or WAV.');
      }
    },
    [project.id, handleUpdateProject, refreshStorageStats, notify]
  );

  const handleGenerateTts = useCallback(async () => {
    setInlineError(null);
    if (!apiKey.trim()) {
      setInlineError('Add your Gemini API key under Model & API Settings to generate voiceover.');
      return;
    }
    const scriptText = project.beats.map((b) => b.narration).filter(Boolean).join(' ');
    setIsBusyTts(true);
    try {
      const { blob, mimeType } = await generateVoiceoverWithGeminiTts({
        text: scriptText,
        voice: project.ttsVoice,
        apiKey,
      });
      const durationSec = await probeAudioDuration(blob);
      const mediaId = `tts-${Date.now()}`;
      const filename = `voiceover-${project.ttsVoice.toLowerCase()}.wav`;
      await saveStudioMediaBlob({
        id: mediaId,
        projectId: project.id,
        name: filename,
        mimeType,
        blob,
      });
      handleUpdateProject({
        voiceover: {
          mediaId,
          name: filename,
          mimeType,
          durationSec,
          volume: 1,
          muted: false,
        },
      });
      await refreshStorageStats();
      notify(`Generated ${project.ttsVoice} voiceover (${durationSec.toFixed(1)}s).`);
    } catch (err) {
      console.error(err);
      setInlineError(
        err instanceof Error ? err.message : 'Voiceover generation failed. You can upload an MP3/WAV instead.'
      );
    } finally {
      setIsBusyTts(false);
    }
  }, [apiKey, project.beats, project.id, project.ttsVoice, handleUpdateProject, refreshStorageStats, notify]);

  const handleAlignTimestamps = useCallback(async () => {
    setInlineError(null);
    if (!project.voiceover) return;
    if (!apiKey.trim()) {
      setInlineError('Add your Gemini API key under Model & API Settings to sync beats to audio.');
      return;
    }
    setIsBusyAlign(true);
    try {
      const blob = await loadStudioMediaBlob(project.voiceover.mediaId);
      if (!blob) throw new Error('Stored voiceover file was not found. Re-upload it.');
      const aligned = await alignAudioTimestampsWithGemini({
        audioBlob: blob,
        mimeType: project.voiceover.mimeType,
        durationSec: project.voiceover.durationSec,
        project,
        apiKey,
        modelQuality: modelQuality || 'flash31lite',
      });
      setProject(aligned);
      notify('Captions and beat lengths synced to voiceover.');
    } catch (err) {
      console.error(err);
      setInlineError(
        err instanceof Error ? err.message : 'Could not sync timestamps from that audio file.'
      );
    } finally {
      setIsBusyAlign(false);
    }
  }, [apiKey, modelQuality, project, notify]);

  const handleUploadMusic = useCallback(
    async (file: File) => {
      setInlineError(null);
      try {
        const durationSec = await probeAudioDuration(file);
        const mediaId = `music-${Date.now()}`;
        await saveStudioMediaBlob({
          id: mediaId,
          projectId: project.id,
          name: file.name,
          mimeType: file.type || 'audio/mpeg',
          blob: file,
        });
        handleUpdateProject({
          music: {
            mediaId,
            name: file.name,
            mimeType: file.type || 'audio/mpeg',
            durationSec,
            volume: 0.45,
            muted: false,
          },
        });
        await refreshStorageStats();
        notify(`Music track loaded (${durationSec.toFixed(1)}s).`);
      } catch (err) {
        console.error(err);
        setInlineError('Could not load background music file.');
      }
    },
    [project.id, handleUpdateProject, refreshStorageStats, notify]
  );

  const handleOpenExport = useCallback(async () => {
    setInlineError(null);
    setExportProgress(null);
    setIsExportOpen(true);
    const caps = await probeExportCapabilities();
    setExportCaps(caps);
  }, []);

  const runExportForProject = useCallback(
    async (targetProject: VideoStudioProject) => {
      setIsPlaying(false);
      const controller = new AbortController();
      exportAbortRef.current = controller;
      try {
        const result = await exportProjectToVideoFile({
          project: targetProject,
          preset: exportPreset,
          signal: controller.signal,
          onProgress: (p) => setExportProgress(p),
        });
        triggerDownloadBlob(result.blob, result.filename);
        notify(`Exported ${result.filename}`);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setExportProgress({
            phase: 'cancelled',
            currentFrame: 0,
            totalFrames: 0,
            percent: 0,
            etaSec: null,
            message: 'Export cancelled.',
          });
          return;
        }
        console.error(err);
        setExportProgress({
          phase: 'error',
          currentFrame: 0,
          totalFrames: 0,
          percent: 0,
          etaSec: null,
          message: err instanceof Error ? err.message : 'Export failed in this browser.',
        });
      } finally {
        exportAbortRef.current = null;
      }
    },
    [exportPreset, notify]
  );

  const handleStartExport = useCallback(async () => {
    await runExportForProject(project);
  }, [runExportForProject, project]);

  const handleUpdateAgentConfig = useCallback((patch: Partial<AgentRunConfig>) => {
    setAgentConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleImportMarkdownFile = useCallback(
    async (file: File) => {
      setInlineError(null);
      try {
        const text = await file.text();
        const parsed = parseStoryFrameMarkdown(text);
        const importedId = inferStoryboardId(parsed);
        const fresh = buildInitialProjectFromStoryboard(parsed, {
          platform,
          aspectRatio: project.aspectRatio,
          storyboardId: importedId,
          sourceMarkdown: text,
        });
        setImportedMarkdownSource({ result: parsed, markdown: text });
        setProject(fresh);
        setAgentProgress(null);
        setSelectedBeatIndex(0);
        setCurrentTimeSec(0);
        setIsPlaying(false);
        await saveStudioProject(fresh);
        notify(`Imported ${parsed.scenes.reduce((n, s) => n + s.beats.length, 0)} beats from ${file.name}.`);
      } catch (err) {
        console.error(err);
        setInlineError(
          err instanceof Error ? err.message : 'Could not read that Markdown storyboard file.'
        );
      }
    },
    [platform, project.aspectRatio, notify]
  );

  const handleStartAgent = useCallback(
    async (resumeOnlyIncomplete: boolean) => {
      setInlineError(null);
      setIsPlaying(false);
      const controller = new AbortController();
      agentAbortRef.current = controller;
      setIsAgentRunning(true);

      try {
        const { project: finalProject, status } = await runAutonomousVideoAgent({
          initialProject: project,
          config: agentConfig,
          fullMarkdown: project.sourceMarkdown ?? fullMarkdown,
          apiKey,
          modelQuality: modelQuality || 'flash31lite',
          resumeOnlyIncomplete,
          signal: controller.signal,
          onProjectUpdate: (updated) => setProject(updated),
          onProgress: (event) => setAgentProgress(event),
        });

        await refreshStorageStats();
        if (status === 'done') {
          notify('Video Agent finished preparing all beats.');
          if (agentConfig.autoExport) {
            setIsAgentOpen(false);
            setExportProgress(null);
            setIsExportOpen(true);
            const caps = await probeExportCapabilities();
            setExportCaps(caps);
            if (caps.recommendedFormat !== 'unsupported') {
              await runExportForProject(finalProject);
            }
          }
        }
      } catch (err) {
        console.error(err);
        setAgentProgress({
          stage: 'error',
          activeBeatIndex: 0,
          completedBeats: 0,
          totalBeats: project.beats.length,
          message: err instanceof Error ? err.message : 'Video Agent stopped unexpectedly.',
        });
      } finally {
        setIsAgentRunning(false);
        agentAbortRef.current = null;
      }
    },
    [project, agentConfig, fullMarkdown, apiKey, modelQuality, refreshStorageStats, notify, runExportForProject]
  );

  const handleStopAgent = useCallback(() => {
    agentAbortRef.current?.abort();
  }, []);

  const handleRetryBeatAudio = useCallback(
    async (beatIndex: number) => {
      setInlineError(null);
      if (!apiKey.trim()) {
        setInlineError('Add your free Gemini API key in Settings to generate beat audio.');
        return;
      }
      setRetryingBeatIndex(beatIndex);
      try {
        const nextProject = await generateSingleBeatAudio({
          project,
          beatIndex,
          voice: agentConfig.ttsVoice || project.ttsVoice,
          apiKey,
        });
        const oldMediaId = project.beats[beatIndex]?.audio?.mediaId;
        if (oldMediaId) {
          const oldUrl = audioUrlsRef.current.get(oldMediaId);
          if (oldUrl) {
            URL.revokeObjectURL(oldUrl);
            audioUrlsRef.current.delete(oldMediaId);
          }
          if (activePreviewAudioIdRef.current === oldMediaId) {
            activePreviewAudioIdRef.current = null;
          }
        }
        setProject(nextProject);
        await refreshStorageStats();
        notify(`Generated audio for Beat ${beatIndex + 1}.`);
      } catch (err) {
        console.error(err);
        const msg = err instanceof Error ? err.message : 'Could not generate audio for that beat.';
        setInlineError(msg);
        setProject((prev) => ({
          ...prev,
          beats: prev.beats.map((b, idx) =>
            idx === beatIndex ? { ...b, agentStatus: 'failed', agentError: msg } : b
          ),
        }));
      } finally {
        setRetryingBeatIndex(null);
      }
    },
    [apiKey, project, agentConfig.ttsVoice, refreshStorageStats, notify]
  );

  const handleClearBeatAudio = useCallback(
    async (beatIndex: number) => {
      const existing = project.beats[beatIndex]?.audio;
      if (existing) {
        await deleteStudioMediaBlob(existing.mediaId);
        const url = audioUrlsRef.current.get(existing.mediaId);
        if (url) {
          URL.revokeObjectURL(url);
          audioUrlsRef.current.delete(existing.mediaId);
        }
        if (activePreviewAudioIdRef.current === existing.mediaId) {
          activePreviewAudioIdRef.current = null;
          previewAudioRef.current?.pause();
        }
      }
      handleUpdateBeat(beatIndex, { audio: undefined, agentStatus: 'idle', agentError: undefined });
      await refreshStorageStats();
      notify(`Removed audio from Beat ${beatIndex + 1}.`, 'info');
    },
    [project.beats, handleUpdateBeat, refreshStorageStats, notify]
  );

  const handleDownloadRemotionBundle = useCallback(() => {
    try {
      const zipBytes = createRemotionProjectZip(project);
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      const blob = new Blob([copy.buffer], { type: 'application/zip' });
      const slug =
        (project.title || 'storyframe')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 36) || 'storyframe';
      triggerDownloadBlob(blob, `${slug}-remotion-project.zip`);
      notify('Downloaded Remotion project bundle (.zip).');
    } catch (err) {
      console.error(err);
      setInlineError('Could not build Remotion project archive.');
    }
  }, [project, notify]);

  const handleSyncTextFromStoryboard = useCallback(() => {
    if (!sourceResult) return;
    setProject((prev) => syncTextFromStoryboardPreservingMedia(prev, sourceResult));
    notify('Synced latest storyboard text while keeping your media clips.');
  }, [sourceResult, notify]);

  const handleClearStudioStorage = useCallback(async () => {
    await clearProjectStudioData(project.id, project.storyboardId);
    objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrlsRef.current.clear();
    audioUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    audioUrlsRef.current.clear();
    activePreviewAudioIdRef.current = null;
    previewAudioRef.current?.pause();
    setMediaMap(new Map());
    const reset = buildInitialProjectFromStoryboard(effectiveStoryboard, {
      platform,
      aspectRatio: project.aspectRatio,
      storyboardId,
      sourceMarkdown: fullMarkdown,
    });
    setProject(reset);
    await refreshStorageStats();
    notify('Cleared local Video Studio media files.', 'info');
  }, [project.id, project.storyboardId, project.aspectRatio, effectiveStoryboard, platform, storyboardId, fullMarkdown, refreshStorageStats, notify]);

  const isExportRunning =
    exportProgress !== null &&
    ['preparing', 'audio', 'rendering', 'finalizing'].includes(exportProgress.phase);

  return (
    <div
      data-testid="video-studio-root"
      className="fixed inset-0 z-[60] flex flex-col bg-[#0C0C0B] text-[#F5F5F0] overflow-hidden"
    >
      {/* 56px Top Bar */}
      <header className="h-14 shrink-0 px-3 sm:px-4 border-b border-white/10 bg-[#10100F] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="studio-back-btn"
            onClick={onBackToStoryboard}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-display text-[#C4C4BE] hover:text-white border border-white/12 hover:border-white/30 rounded-[4px] shrink-0 cursor-pointer"
          >
            <ArrowLeft size={13} />
            <span className="hidden sm:inline">Back to Storyboard</span>
          </button>

          <button
            type="button"
            onClick={() => setLeftDrawerOpen(true)}
            aria-label="Open beats list"
            className="lg:hidden p-1.5 text-[#C4C4BE] hover:text-white border border-white/12 rounded-[4px] cursor-pointer"
          >
            <PanelLeft size={15} />
          </button>

          <div className="min-w-0 pl-1">
            <h1 className="font-display text-sm font-semibold text-white truncate">
              Video Studio
            </h1>
            <p className="text-[11px] text-[#9C9C96] truncate hidden md:block">
              {project.title}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden sm:flex items-center border border-white/12 rounded-[4px] overflow-hidden">
            {(['9:16', '16:9'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => handleUpdateProject({ aspectRatio: ratio })}
                className={`px-2 py-1 text-[11px] tabular-nums cursor-pointer ${
                  project.aspectRatio === ratio
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#9C9C96] hover:text-white'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="studio-agent-btn"
            onClick={() => setIsAgentOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-[#1D1A15] hover:bg-[#29241C] border border-amber-400/35 text-xs font-display font-medium text-[#F8EFE2] rounded-[4px] cursor-pointer whitespace-nowrap"
          >
            <Bot size={13} className="text-[#E09F5A]" />
            <span className="hidden sm:inline">{isAgentRunning ? 'Agent Running...' : 'Video Agent'}</span>
          </button>

          <button
            type="button"
            disabled={isDirecting}
            onClick={handleAutoDirect}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-[#181816] hover:bg-[#242420] disabled:opacity-50 border border-white/18 text-xs font-display font-medium text-[#F5F5F0] rounded-[4px] cursor-pointer whitespace-nowrap"
          >
            <Sparkles size={13} />
            <span className="hidden sm:inline">{isDirecting ? 'Directing...' : 'Auto-Direct'}</span>
          </button>

          <button
            type="button"
            data-testid="studio-export-btn"
            onClick={handleOpenExport}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold rounded-[4px] cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            <span className="hidden sm:inline">Export MP4</span>
            <span className="sm:hidden">Export</span>
          </button>

          <button
            type="button"
            onClick={() => setRightDrawerOpen(true)}
            aria-label="Open inspector"
            className="lg:hidden p-1.5 text-[#C4C4BE] hover:text-white border border-white/12 rounded-[4px] cursor-pointer"
          >
            <SlidersHorizontal size={15} />
          </button>
        </div>
      </header>

      {inlineError && (
        <div
          role="alert"
          className="shrink-0 px-4 py-2 bg-red-950/60 border-b border-red-500/35 text-xs text-red-100 flex items-center justify-between gap-2"
        >
          <span>{inlineError}</span>
          <button
            type="button"
            onClick={() => setInlineError(null)}
            className="text-red-200 hover:text-white cursor-pointer"
            aria-label="Dismiss error"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Main 3-column workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <aside className="hidden lg:block w-[260px] shrink-0 min-h-0">
          <StudioBeatRail
            beats={project.beats}
            selectedBeatIndex={safeSelectedIndex}
            onSelectBeat={handleSelectBeatAndSeek}
            onUploadMediaForBeat={handleUploadMediaForBeat}
            onClearMediaForBeat={handleClearMediaForBeat}
          />
        </aside>

        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          <StudioPreviewStage
            project={project}
            currentTimeSec={currentTimeSec}
            totalDurationSec={totalDurationSec}
            isPlaying={isPlaying}
            playbackRate={playbackRate}
            mediaMap={mediaMap}
            backdrop3D={backdrop3DInstance}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            onSeek={(t) => {
              setIsPlaying(false);
              setCurrentTimeSec(t);
              const active = getActiveBeatAtTime(project.beats, t);
              setSelectedBeatIndex(active.index);
            }}
            onToggleSpeed={() => setPlaybackRate((r) => (r === 1 ? 0.5 : 1))}
            onToggleSafeZone={() => handleUpdateProject({ showSafeZone: !project.showSafeZone })}
            onStepBeat={handleStepBeat}
            onDropBatchFiles={handleDropBatchFiles}
          />
        </main>

        <aside className="hidden lg:block w-[320px] shrink-0 min-h-0">
          <StudioInspector
            project={project}
            beat={selectedBeat}
            beatIndex={safeSelectedIndex}
            storageBytes={storageStats.totalBytes}
            storageMediaCount={storageStats.mediaCount}
            hasStoryboardSource={Boolean(sourceResult)}
            isBusyTts={isBusyTts}
            isBusyAlign={isBusyAlign}
            isBusyBeatAudio={retryingBeatIndex === safeSelectedIndex}
            onUpdateProject={handleUpdateProject}
            onUpdateBeat={handleUpdateBeat}
            onUploadBeatMedia={handleUploadMediaForBeat}
            onClearBeatMedia={handleClearMediaForBeat}
            onRegenerateBeatAudio={handleRetryBeatAudio}
            onClearBeatAudio={handleClearBeatAudio}
            onUploadVoiceover={handleUploadVoiceover}
            onClearVoiceover={() => handleUpdateProject({ voiceover: undefined })}
            onGenerateTts={handleGenerateTts}
            onAlignTimestamps={handleAlignTimestamps}
            onUploadMusic={handleUploadMusic}
            onClearMusic={() => handleUpdateProject({ music: undefined })}
            onSyncTextFromStoryboard={handleSyncTextFromStoryboard}
            onDownloadRemotionBundle={handleDownloadRemotionBundle}
            onClearStudioStorage={handleClearStudioStorage}
          />
        </aside>
      </div>

      {/* Collapsible bottom timeline */}
      <StudioTimeline
        beats={project.beats}
        selectedBeatIndex={safeSelectedIndex}
        currentTimeSec={currentTimeSec}
        collapsed={timelineCollapsed}
        onToggleCollapse={() => setTimelineCollapsed((c) => !c)}
        onSelectBeatAndSeek={handleSelectBeatAndSeek}
        onChangeDuration={(idx, dur) => handleUpdateBeat(idx, { durationSec: dur })}
      />

      {/* Mobile/Tablet Left Drawer */}
      {leftDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[280px] max-w-[82vw] h-full shadow-2xl">
            <StudioBeatRail
              beats={project.beats}
              selectedBeatIndex={safeSelectedIndex}
              onSelectBeat={handleSelectBeatAndSeek}
              onUploadMediaForBeat={handleUploadMediaForBeat}
              onClearMediaForBeat={handleClearMediaForBeat}
              onCloseDrawer={() => setLeftDrawerOpen(false)}
            />
          </div>
          <button
            type="button"
            aria-label="Close overlay"
            className="flex-1 bg-black/60 cursor-pointer"
            onClick={() => setLeftDrawerOpen(false)}
          />
        </div>
      )}

      {/* Mobile/Tablet Right Drawer */}
      {rightDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-end">
          <button
            type="button"
            aria-label="Close overlay"
            className="flex-1 bg-black/60 cursor-pointer"
            onClick={() => setRightDrawerOpen(false)}
          />
          <div className="w-[320px] max-w-[88vw] h-full shadow-2xl">
            <StudioInspector
              project={project}
              beat={selectedBeat}
              beatIndex={safeSelectedIndex}
              storageBytes={storageStats.totalBytes}
              storageMediaCount={storageStats.mediaCount}
              hasStoryboardSource={Boolean(sourceResult)}
              isBusyTts={isBusyTts}
              isBusyAlign={isBusyAlign}
              isBusyBeatAudio={retryingBeatIndex === safeSelectedIndex}
              onUpdateProject={handleUpdateProject}
              onUpdateBeat={handleUpdateBeat}
              onUploadBeatMedia={handleUploadMediaForBeat}
              onClearBeatMedia={handleClearMediaForBeat}
              onRegenerateBeatAudio={handleRetryBeatAudio}
              onClearBeatAudio={handleClearBeatAudio}
              onUploadVoiceover={handleUploadVoiceover}
              onClearVoiceover={() => handleUpdateProject({ voiceover: undefined })}
              onGenerateTts={handleGenerateTts}
              onAlignTimestamps={handleAlignTimestamps}
              onUploadMusic={handleUploadMusic}
              onClearMusic={() => handleUpdateProject({ music: undefined })}
              onSyncTextFromStoryboard={handleSyncTextFromStoryboard}
              onDownloadRemotionBundle={handleDownloadRemotionBundle}
              onClearStudioStorage={handleClearStudioStorage}
              onCloseDrawer={() => setRightDrawerOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Export Dialog */}
      {isExportOpen && (
        <div className="fixed inset-0 z-[80] bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121211] border border-white/18 rounded-[6px] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Export Video</h2>
              <button
                type="button"
                disabled={isExportRunning}
                onClick={() => setIsExportOpen(false)}
                className="p-1 text-[#9C9C96] hover:text-white disabled:opacity-40 cursor-pointer"
                aria-label="Close export dialog"
              >
                <X size={16} />
              </button>
            </div>

            {exportCaps && (
              <p className="text-xs text-[#C4C4BE] leading-relaxed">{exportCaps.message}</p>
            )}

            <div className="grid grid-cols-2 gap-2">
              {(['720p', '1080p'] as ExportResolutionPreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={isExportRunning}
                  onClick={() => setExportPreset(preset)}
                  className={`p-3 text-left border rounded-[4px] cursor-pointer disabled:opacity-50 ${
                    exportPreset === preset
                      ? 'bg-[#1D1D1A] border-white text-white'
                      : 'bg-[#0C0C0B] border-white/12 text-[#B8B8B2] hover:border-white/30'
                  }`}
                >
                  <div className="font-display text-sm font-semibold">
                    {preset === '720p' ? '720p Draft' : '1080p Final'}
                  </div>
                  <div className="text-[11px] text-[#9C9C96] mt-0.5">
                    {preset === '720p' ? 'Faster render, smaller file' : 'Crisp full HD at 30fps'}
                  </div>
                </button>
              ))}
            </div>

            <p className="text-[11px] text-[#8C8C86]">
              Keep this tab open during rendering. Export runs entirely inside your browser.
            </p>

            {exportProgress && (
              <div className="space-y-2 pt-1">
                <div className="w-full h-2 bg-white/10 rounded-[2px] overflow-hidden">
                  <div
                    className="h-full bg-white transition-all duration-150"
                    style={{ width: `${Math.max(0, Math.min(100, exportProgress.percent))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#C4C4BE] tabular-nums">
                  <span>{exportProgress.message}</span>
                  <span>{exportProgress.percent}%</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              {isExportRunning ? (
                <button
                  type="button"
                  onClick={() => exportAbortRef.current?.abort()}
                  className="px-3.5 py-2 bg-red-950/70 hover:bg-red-900/70 border border-red-500/40 text-xs text-red-100 rounded-[4px] cursor-pointer"
                >
                  Cancel Export
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setIsExportOpen(false)}
                    className="px-3.5 py-2 bg-transparent hover:bg-white/5 border border-white/15 text-xs text-[#C4C4BE] rounded-[4px] cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={exportCaps?.recommendedFormat === 'unsupported'}
                    onClick={handleStartExport}
                    className="px-4 py-2 bg-white text-black hover:bg-[#EAEAE5] disabled:opacity-45 text-xs font-display font-semibold rounded-[4px] cursor-pointer"
                  >
                    Start Export
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <StudioAgentPanel
        isOpen={isAgentOpen}
        project={project}
        config={agentConfig}
        hasApiKey={Boolean(apiKey.trim())}
        hasFullMarkdown={Boolean(project.sourceMarkdown ?? fullMarkdown)}
        isRunning={isAgentRunning}
        progress={agentProgress}
        retryingBeatIndex={retryingBeatIndex}
        onUpdateConfig={handleUpdateAgentConfig}
        onStartRun={handleStartAgent}
        onStopRun={handleStopAgent}
        onRetryBeatAudio={handleRetryBeatAudio}
        onImportMarkdownFile={handleImportMarkdownFile}
        onClose={() => setIsAgentOpen(false)}
      />
    </div>
  );
}
