import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { StoryGenerationResult, StoryFormat, Beat, CtaPlatform, CtaModality, CtaEngagementType, Scene } from '../types';
import BeatBottomSheet from './BeatBottomSheet';
import CharacterReferenceModal from './CharacterReferenceModal';
import StyleAndCharactersSection from './StyleAndCharactersSection';
import SeriesRoadmapModal from './SeriesRoadmapModal';
import { getPreviewText } from '../services/beatSplitting';
import { normalizeStoryboardForDisplay, normalizeContinuitySheetKeys, sanitizePromptGrammarAndTypos } from '../services/beatProgressionEngine';
import { compileBeatPrompt, compileBeatI2VPair, compileThumbnailPrompt, compileCtaPrompt, resolveI2VClipSeconds } from '../services/promptCompiler';
import { generateCMX3600EDL, generateSRTSubtitles, calculatePacing, evaluateVideoClipVoiceoverPace } from '../services/timelineExport';
import {
  Copy,
  Check,
  ArrowLeft,
  Film,
  Layers,
  FileCode,
  FileText,
  X,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Download,
  Clock,
  Table,
  Zap,
  AlertTriangle,
  Square,
  RefreshCw,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { useApiKey } from '../context/ApiKeyContext';
import {
  buildBeatCopyKey,
  buildStoryFingerprint,
  countCopiedBeats,
  isBeatCopiedMatch,
  loadCopiedBeatsMap,
  markBeatCopied,
} from '../services/copiedBeatsStorage';
import { rewriteSingleBeatPrompt } from '../services/beatRewriteService';
import { copyTextToClipboard } from '../utils/clipboard';

import {
  syncStoryResultToContinuity,
  loadSeriesContinuity,
  initializeNextEpisodeDraft,
  hasSavedSeriesContinuity,
} from '../services/seriesContinuityStorage';
import { IDB_HYDRATED_EVENT } from '../services/indexedDbStore';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';

interface ResultsViewProps {
  result: StoryGenerationResult;
  format: StoryFormat;
  platform: string;
  onBackToEdit: () => void;
  onReset: () => void;
  onStartEpisodeDraft?: (payload: {
    story: string;
    characterStyle: string;
    format: 'short' | 'long';
    generationMode: 'video' | 'image';
    targetVideoDuration: number;
    durationSeconds?: number;
    platform: string;
    characterSheet?: Record<string, string>;
  }) => void;
  isGeneratingMore?: boolean;
  totalPlannedScenes?: number;
  generationStatusMessage?: string | null;
  onCancelGeneration?: () => void;
  onUpdateBeat?: (sceneIndex: number, beatIndex: number, updatedBeat: Beat) => void;
}

const toRomanNumeral = (num: number): string => {
  const n = Math.floor(Number(num));
  if (isNaN(n) || n <= 0) return String(num);

  const romanMap: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];

  let remaining = n;
  let res = '';
  for (const [val, letter] of romanMap) {
    while (remaining >= val) {
      res += letter;
      remaining -= val;
    }
  }
  return res || String(num);
};

export default function ResultsView({
  result,
  format,
  platform,
  onBackToEdit,
  onReset,
  onStartEpisodeDraft,
  isGeneratingMore = false,
  totalPlannedScenes,
  generationStatusMessage,
  onCancelGeneration,
  onUpdateBeat,
}: ResultsViewProps) {
  const { apiKey, aiProvider, modelQuality, groqModel } = useApiKey();
  const [copiedIndex, setCopiedIndex] = useState<string | null>(null);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const uiTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const scheduleUiTimer = (fn: () => void, delayMs: number) => {
    const id = setTimeout(() => {
      uiTimersRef.current.delete(id);
      fn();
    }, delayMs);
    uiTimersRef.current.add(id);
    return id;
  };

  // Extra #1: Persisted copied checkmarks keyed by story fingerprint + compiled prompt hash
  const storyFingerprint = useMemo(
    () => buildStoryFingerprint(result),
    [result.title, result.scenes, result.generationMode]
  );
  const [copiedBeatHashes, setCopiedBeatHashes] = useState<Record<string, string>>(() =>
    loadCopiedBeatsMap(buildStoryFingerprint(result))
  );
  useEffect(() => {
    setCopiedBeatHashes(loadCopiedBeatsMap(storyFingerprint));
  }, [storyFingerprint]);

  useEffect(() => {
    const syncHydratedState = () => {
      setCopiedBeatHashes(loadCopiedBeatsMap(storyFingerprintRef.current));
      setIsContinuitySaved(hasSavedSeriesContinuity(result.title || 'Untitled Series'));
    };
    window.addEventListener(IDB_HYDRATED_EVENT, syncHydratedState);
    return () => window.removeEventListener(IDB_HYDRATED_EVENT, syncHydratedState);
  }, [result.title]);

  // Extra #5: Single-Beat Quick Rewrite & 1-step Undo state
  const [rewritingBeatKey, setRewritingBeatKey] = useState<string | null>(null);
  const [rewriteUndoMap, setRewriteUndoMap] = useState<Record<string, Beat>>({});
  const [rewriteInstruction, setRewriteInstruction] = useState<string>('');
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const [rewriteSuccess, setRewriteSuccess] = useState<{ beatKey: string; message: string } | null>(null);
  const [isDesktopRewriteOpen, setIsDesktopRewriteOpen] = useState<boolean>(false);
  const rewriteAbortRef = useRef<AbortController | null>(null);

  const storyFingerprintRef = useRef(storyFingerprint);
  storyFingerprintRef.current = storyFingerprint;

  useEffect(() => {
    rewriteAbortRef.current?.abort();
    rewriteAbortRef.current = null;
    setRewritingBeatKey(null);
    setRewriteUndoMap({});
    setRewriteInstruction('');
    setRewriteError(null);
    setRewriteSuccess(null);
    setIsDesktopRewriteOpen(false);
    setMobileActiveBeat(null);
    setIsRefModalOpen(false);
    setIsStyleModalOpen(false);
    setIsRoadmapModalOpen(false);
    setIsExportMenuOpen(false);
  }, [storyFingerprint]);

  useEffect(() => {
    const timers = uiTimersRef.current;
    return () => {
      rewriteAbortRef.current?.abort();
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
    };
  }, []);

  // Beat filter & Modal states
  const [beatFilter, setBeatFilter] = useState<'all' | 'uncopied' | 'flagged'>('all');
  const [isRefModalOpen, setIsRefModalOpen] = useState<boolean>(false);
  const [refModalSection, setRefModalSection] = useState<'characters' | 'locations'>('characters');
  const [isStyleModalOpen, setIsStyleModalOpen] = useState<boolean>(false);
  const styleModalRef = useRef<HTMLDivElement | null>(null);
  const [isRoadmapModalOpen, setIsRoadmapModalOpen] = useState<boolean>(false);
  const [isContinuitySaved, setIsContinuitySaved] = useState<boolean>(() =>
    hasSavedSeriesContinuity(result.title || 'Untitled Series')
  );

  useDialogAccessibility({
    isOpen: isStyleModalOpen,
    containerRef: styleModalRef,
    onClose: () => setIsStyleModalOpen(false),
  });
  const syncedContinuitySignatureRef = useRef<string>('');

  useEffect(() => {
    if (isGeneratingMore) return;
    if (result.seriesRoadmap && result.seriesRoadmap.length > 0) {
      const signature = `${storyFingerprint}::${result.scenes.length}`;
      if (syncedContinuitySignatureRef.current !== signature) {
        syncedContinuitySignatureRef.current = signature;
        syncStoryResultToContinuity(result, 1, undefined, { format, platform });
        setIsContinuitySaved(true);
      }
    }
  }, [result, isGeneratingMore, storyFingerprint, format, platform]);

  const handleManualSaveContinuity = () => {
    const currentTitle = result.title || 'Untitled Series';
    syncStoryResultToContinuity(result, 1, currentTitle, { format, platform });
    setIsContinuitySaved(true);
  };

  const handleSelectEpisodeForDraft = (ep: { episodeNumber: number; title: string; description: string }) => {
    const currentTitle = result.title || 'Untitled Series';
    const continuity =
      loadSeriesContinuity(currentTitle) ||
      syncStoryResultToContinuity(result, 1, currentTitle, { format, platform });
    const draft = initializeNextEpisodeDraft(continuity, ep.episodeNumber, {
      format,
      platform,
      durationSeconds: result.totalDurationSeconds,
      generationMode: result.generationMode,
      targetVideoDuration: result.targetVideoDuration,
    });
    if (onStartEpisodeDraft) {
      onStartEpisodeDraft({
        story: draft.draftStoryText,
        characterStyle: draft.characterStyle,
        format: draft.format,
        generationMode: draft.generationMode,
        targetVideoDuration: draft.targetVideoDuration,
        durationSeconds: draft.durationSeconds,
        platform: draft.platform,
        characterSheet: draft.inheritedCharacters,
      });
    }
    setIsRoadmapModalOpen(false);
  };

  // Mobile bottom sheet beat breakdown state (< lg)
  const [mobileActiveBeat, setMobileActiveBeat] = useState<{
    sceneIndex: number;
    sceneRoman: string;
    beat: Beat;
    allBeats: Beat[];
  } | null>(null);

  // Normalize scenes for display
  const normalizedScenes = useMemo(() => {
    return normalizeStoryboardForDisplay(result.scenes || [], {
      isVideoMode: result.generationMode === 'video',
      isLongForm: format === 'long',
      targetVideoDuration: result.targetVideoDuration || 5,
      styleProfile: result.styleProfile,
      characterSheet: result.characterSheet,
      locationSheet: result.locationSheet,
    });
  }, [
    result.scenes,
    result.generationMode,
    result.targetVideoDuration,
    result.styleProfile,
    result.characterSheet,
    result.locationSheet,
    format,
  ]);

  // Desktop inline inspector selection
  const [desktopSelection, setDesktopSelection] = useState<{ sceneIndex: number; beatIndex: number }>(() => {
    const firstScene = normalizedScenes[0];
    const firstBeat = firstScene?.beats?.[0];
    return {
      sceneIndex: firstScene?.index ?? 1,
      beatIndex: firstBeat?.beatIndex ?? 1,
    };
  });

  const storySignatureRef = useRef<string>('');
  useEffect(() => {
    const firstScene = normalizedScenes[0];
    const firstBeat = firstScene?.beats?.[0];
    if (!firstScene || !firstBeat) return;

    const currentSignature = `${result.title || ''}::${firstScene.narratorLine || ''}`;
    const hasCurrentSelection = normalizedScenes.some(
      (s) =>
        s.index === desktopSelection.sceneIndex &&
        (s.beats || []).some((b) => b.beatIndex === desktopSelection.beatIndex)
    );

    if (storySignatureRef.current !== currentSignature || !hasCurrentSelection) {
      storySignatureRef.current = currentSignature;
      setDesktopSelection({
        sceneIndex: firstScene.index,
        beatIndex: firstBeat.beatIndex,
      });
    }
  }, [result.title, normalizedScenes, desktopSelection.sceneIndex, desktopSelection.beatIndex]);

  const [expandedScenes, setExpandedScenes] = useState<Record<number, boolean>>(() => {
    const initial: Record<number, boolean> = {};
    result.scenes.forEach((s) => {
      initial[s.index] = true;
    });
    return initial;
  });

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setIsExportMenuOpen(false);
      }
    };
    if (isExportMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isExportMenuOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isExportMenuOpen) {
        setIsExportMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExportMenuOpen]);

  const formatSecondsToMinutes = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  };

  const formatTimecode = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const copyToClipboard = async (text: string, identifier: string): Promise<boolean> => {
    const copied = await copyTextToClipboard(text);

    if (copied) {
      setClipboardError(null);
      setCopiedIndex(identifier);
      scheduleUiTimer(() => {
        setCopiedIndex((current) => (current === identifier ? null : current));
      }, 2000);
      return true;
    }

    setClipboardError('Unable to copy to clipboard. Check browser permissions and try again.');
    return false;
  };

  const toggleSceneExpand = (sceneIndex: number) => {
    setExpandedScenes((prev) => ({
      ...prev,
      [sceneIndex]: !prev[sceneIndex],
    }));
  };

  const setAllScenesExpanded = (expanded: boolean) => {
    const updated: Record<number, boolean> = {};
    normalizedScenes.forEach((s) => {
      updated[s.index] = expanded;
    });
    setExpandedScenes(updated);
  };

  const scrollToScene = (sceneIndex: number) => {
    setExpandedScenes((prev) => ({ ...prev, [sceneIndex]: true }));
    const element = document.getElementById(`scene-card-${sceneIndex}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleBeatClick = (sceneIndex: number, sceneRoman: string, beat: Beat, allBeats: Beat[]) => {
    setDesktopSelection({ sceneIndex, beatIndex: beat.beatIndex });
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileActiveBeat({ sceneIndex, sceneRoman, beat, allBeats });
    }
  };

  const fullScript = normalizedScenes.map((s) => s.narratorLine).join(' ');
  const totalBeatsCount = normalizedScenes.reduce((acc, s) => acc + (s.beats?.length || 0), 0);
  const cleanedCharacterSheet = useMemo<Record<string, string>>(
    () => normalizeContinuitySheetKeys(result.characterSheet || {}),
    [result.characterSheet]
  );
  const cleanedLocationSheet = useMemo<Record<string, string>>(
    () => normalizeContinuitySheetKeys(result.locationSheet || {}),
    [result.locationSheet]
  );
  const characterEntries = Object.entries<string>(cleanedCharacterSheet);
  const locationEntries = Object.entries<string>(cleanedLocationSheet);
  const isVideoMode = result.generationMode === 'video';
  const isI2VWorkflow = isVideoMode && result.videoWorkflow === 'i2v';
  const includeVoiceoverAudio = isVideoMode && Boolean(result.videoVoiceoverAudio);

  // Thumbnail & CTA states
  const [isThumbnailExpanded, setIsThumbnailExpanded] = useState<boolean>(false);
  const [thumbnailPromptMode, setThumbnailPromptMode] = useState<'full' | 'clean'>('full');
  const [isCtaExpanded, setIsCtaExpanded] = useState<boolean>(false);
  const [ctaPlatform, setCtaPlatform] = useState<CtaPlatform>(() => {
    if (platform.toLowerCase().includes('youtube')) return 'youtube_shorts';
    if (platform.toLowerCase().includes('tiktok')) return 'tiktok';
    return 'general';
  });
  const [ctaModality, setCtaModality] = useState<CtaModality>(result.generationMode === 'video' ? 'video' : 'image');
  const [ctaEngagementType, setCtaEngagementType] = useState<CtaEngagementType>('question');
  const [ctaPromptMode, setCtaPromptMode] = useState<'full' | 'clean'>('full');
  const [customCtaQuestion, setCustomCtaQuestion] = useState<string>('');
  const [questionDraft, setQuestionDraft] = useState<string>('');
  const [isEditingQuestion, setIsEditingQuestion] = useState<boolean>(false);
  const [useAssistantCtaOverride, setUseAssistantCtaOverride] = useState<boolean>(
    Boolean(result.ctaPrompt?.isAssistantRevised && result.ctaPrompt?.compiledPrompt)
  );

  // Sync CTA and expanded scenes only when a genuinely different story/mode/platform is loaded (not on streaming scene additions)
  const loadedStoryKeyRef = useRef<string>('');
  useEffect(() => {
    const firstNarration = result.scenes?.[0]?.narratorLine || '';
    const nextKey = `${result.title || ''}::${firstNarration.slice(0, 60)}::${result.generationMode || 'image'}::${platform}`;
    if (loadedStoryKeyRef.current !== nextKey) {
      loadedStoryKeyRef.current = nextKey;
      const expanded: Record<number, boolean> = {};
      (result.scenes || []).forEach((s) => {
        expanded[s.index] = true;
      });
      setExpandedScenes(expanded);
      setCtaPlatform(
        platform.toLowerCase().includes('youtube')
          ? 'youtube_shorts'
          : platform.toLowerCase().includes('tiktok')
            ? 'tiktok'
            : 'general'
      );
      setCtaModality(result.generationMode === 'video' ? 'video' : 'image');
      setCtaEngagementType('question');
      setCustomCtaQuestion('');
      setQuestionDraft('');
      setIsEditingQuestion(false);
      setBeatFilter('all');
      setUseAssistantCtaOverride(
        Boolean(result.ctaPrompt?.isAssistantRevised && result.ctaPrompt?.compiledPrompt)
      );
    }
  }, [result.title, result.scenes, result.generationMode, platform, result.ctaPrompt?.isAssistantRevised, result.ctaPrompt?.compiledPrompt]);

  // Re-activate Assistant CTA override whenever Assistant writes or undoes a CTA revision
  const prevAssistantCtaRef = useRef<string | undefined>(result.ctaPrompt?.compiledPrompt);
  useEffect(() => {
    const nextPrompt = result.ctaPrompt?.compiledPrompt;
    if (nextPrompt !== prevAssistantCtaRef.current) {
      prevAssistantCtaRef.current = nextPrompt;
      setUseAssistantCtaOverride(Boolean(result.ctaPrompt?.isAssistantRevised && nextPrompt));
    }
  }, [result.ctaPrompt?.compiledPrompt, result.ctaPrompt?.isAssistantRevised]);

  const isStoryboardReadyForOutro = !isGeneratingMore && normalizedScenes.length > 0;

  const activeThumbnail = useMemo(() => {
    if (!isStoryboardReadyForOutro) return null;
    if (result.thumbnail) return result.thumbnail;
    return compileThumbnailPrompt({
      rawThumbnail: undefined,
      styleProfile: result.styleProfile,
      characterSheet: cleanedCharacterSheet,
      storyPremise: fullScript || '',
      format,
      platform,
    });
  }, [isStoryboardReadyForOutro, result.thumbnail, result.styleProfile, cleanedCharacterSheet, fullScript, format, platform]);

  const activeCta = useMemo(() => {
    if (!isStoryboardReadyForOutro) return null;
    const base = compileCtaPrompt({
      storyPremise: fullScript || '',
      styleProfile: result.styleProfile,
      characterSheet: cleanedCharacterSheet,
      format,
      platform: ctaPlatform,
      modality: ctaModality,
      questionText: customCtaQuestion,
      engagementType: ctaEngagementType,
    });
    if (
      useAssistantCtaOverride &&
      result.ctaPrompt?.isAssistantRevised &&
      result.ctaPrompt?.compiledPrompt
    ) {
      return {
        ...base,
        compiledPrompt: result.ctaPrompt.compiledPrompt,
        isAssistantRevised: true,
      };
    }
    return base;
  }, [
    isStoryboardReadyForOutro,
    fullScript,
    result.styleProfile,
    cleanedCharacterSheet,
    format,
    ctaPlatform,
    ctaModality,
    customCtaQuestion,
    ctaEngagementType,
    useAssistantCtaOverride,
    result.ctaPrompt?.isAssistantRevised,
    result.ctaPrompt?.compiledPrompt,
  ]);

  const effectiveTotalDuration = useMemo(() => {
    const sum = Math.round(normalizedScenes.reduce((acc, s) => acc + (s.estimatedSeconds || 0), 0) * 10) / 10;
    return sum > 0 ? sum : result.totalDurationSeconds;
  }, [normalizedScenes, result.totalDurationSeconds]);

  let accumulatedSeconds = 0;
  const sceneTimelineRanges = normalizedScenes.map((scene) => {
    const startSec = accumulatedSeconds;
    const endSec = Math.round((startSec + scene.estimatedSeconds) * 10) / 10;
    accumulatedSeconds = endSec;
    return {
      sceneIndex: scene.index,
      estimatedSeconds: scene.estimatedSeconds,
      startSec,
      endSec,
    };
  });

  // Flat list of beats for Prev/Next cross-scene stepping in desktop inspector & bottom sheet
  const flatBeatRefs = useMemo(() => {
    const list: { scene: Scene; beat: Beat }[] = [];
    normalizedScenes.forEach((scene) => {
      (scene.beats || []).forEach((beat) => {
        list.push({ scene, beat });
      });
    });
    return list;
  }, [normalizedScenes]);

  const compiledPromptByKey = useMemo(() => {
    const map = new Map<string, string>();
    flatBeatRefs.forEach(({ scene, beat }) => {
      if (isI2VWorkflow) {
        const pair = compileBeatI2VPair(beat, scene, result.styleProfile, format, {
          includeVoiceoverAudio,
          targetVideoDuration: result.targetVideoDuration,
        });
        map.set(buildBeatCopyKey(scene.index, beat.beatIndex), pair.motionPrompt);
      } else {
        const compiled = compileBeatPrompt(
          beat,
          scene,
          result.styleProfile,
          'universal',
          format,
          result.generationMode,
          { includeVoiceoverAudio }
        );
        map.set(buildBeatCopyKey(scene.index, beat.beatIndex), compiled.promptText);
      }
    });
    return map;
  }, [flatBeatRefs, result.styleProfile, format, result.generationMode, result.targetVideoDuration, isI2VWorkflow, includeVoiceoverAudio]);

  const copiedBeatsCount = useMemo(() => {
    return countCopiedBeats(
      copiedBeatHashes,
      flatBeatRefs.map(({ scene, beat }) => ({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        promptText: compiledPromptByKey.get(buildBeatCopyKey(scene.index, beat.beatIndex)) || '',
      }))
    );
  }, [copiedBeatHashes, flatBeatRefs, compiledPromptByKey]);

  const flaggedBeatKeys = useMemo(() => {
    const flagged = new Set<string>();
    flatBeatRefs.forEach(({ scene, beat }) => {
      const paceWarning = includeVoiceoverAudio
        ? evaluateVideoClipVoiceoverPace(
            beat.textSpan || '',
            isI2VWorkflow
              ? resolveI2VClipSeconds(beat, scene, result.targetVideoDuration)
              : beat.estimatedSeconds || scene.estimatedSeconds || 3
          )
        : null;
      if (beat.flaggedIssue || paceWarning?.isTight) {
        flagged.add(buildBeatCopyKey(scene.index, beat.beatIndex));
      }
    });
    return flagged;
  }, [flatBeatRefs, includeVoiceoverAudio, isI2VWorkflow]);

  const uncopiedBeatsCount = Math.max(0, totalBeatsCount - copiedBeatsCount);

  const currentFlatIndex = flatBeatRefs.findIndex(
    (item) =>
      item.scene.index === desktopSelection.sceneIndex &&
      item.beat.beatIndex === desktopSelection.beatIndex
  );
  const activeInspectorPair =
    currentFlatIndex >= 0 ? flatBeatRefs[currentFlatIndex] : flatBeatRefs[0] || null;
  const prevFlatPair = currentFlatIndex > 0 ? flatBeatRefs[currentFlatIndex - 1] : null;
  const nextFlatPair =
    currentFlatIndex >= 0 && currentFlatIndex < flatBeatRefs.length - 1
      ? flatBeatRefs[currentFlatIndex + 1]
      : null;

  const mobileFlatIndex = mobileActiveBeat
    ? flatBeatRefs.findIndex(
        (item) =>
          item.scene.index === mobileActiveBeat.sceneIndex &&
          item.beat.beatIndex === mobileActiveBeat.beat.beatIndex
      )
    : -1;
  const liveMobilePair = mobileFlatIndex >= 0 ? flatBeatRefs[mobileFlatIndex] : null;
  const mobilePrevPair = mobileFlatIndex > 0 ? flatBeatRefs[mobileFlatIndex - 1] : null;
  const mobileNextPair =
    mobileFlatIndex >= 0 && mobileFlatIndex < flatBeatRefs.length - 1
      ? flatBeatRefs[mobileFlatIndex + 1]
      : null;

  const focusBeatTarget = (target: { scene: Scene; beat: Beat }, openMobile: boolean) => {
    setExpandedScenes((prev) => ({ ...prev, [target.scene.index]: true }));
    setDesktopSelection({
      sceneIndex: target.scene.index,
      beatIndex: target.beat.beatIndex,
    });
    if (openMobile) {
      setMobileActiveBeat({
        sceneIndex: target.scene.index,
        sceneRoman: toRomanNumeral(target.scene.index),
        beat: target.beat,
        allBeats: target.scene.beats || [],
      });
    }
    setRewriteError(null);
  };

  const handleCopyBeatPrompt = async (
    compiledPrompt: string,
    sceneIdx: number,
    beatIdx: number,
    advanceNext: boolean,
    isMobileSource: boolean = false
  ): Promise<boolean> => {
    const uiKey = `prompt-scene-${sceneIdx}-beat-${beatIdx}`;
    const ok = await copyToClipboard(compiledPrompt, uiKey);
    if (!ok) {
      return false;
    }

    const updatedMap = markBeatCopied(storyFingerprint, sceneIdx, beatIdx, compiledPrompt);
    setCopiedBeatHashes(updatedMap);

    if (advanceNext) {
      const idx = flatBeatRefs.findIndex(
        (item) => item.scene.index === sceneIdx && item.beat.beatIndex === beatIdx
      );
      const nextTarget = idx >= 0 && idx < flatBeatRefs.length - 1 ? flatBeatRefs[idx + 1] : null;
      if (nextTarget) {
        focusBeatTarget(nextTarget, isMobileSource);
      }
    }
    return true;
  };

  // Desktop keyboard shortcuts: J / ] = next beat, K / [ = prev beat, C = copy active beat & jump next
  const keyboardNavRef = useRef<{
    active: { scene: Scene; beat: Beat } | null;
    prev: { scene: Scene; beat: Beat } | null;
    next: { scene: Scene; beat: Beat } | null;
    activePrompt: string;
    disabled: boolean;
    focusTarget: (target: { scene: Scene; beat: Beat }) => void;
    copyAndNext: (prompt: string, sceneIndex: number, beatIndex: number) => void;
  }>({
    active: null,
    prev: null,
    next: null,
    activePrompt: '',
    disabled: true,
    focusTarget: () => {},
    copyAndNext: () => {},
  });

  keyboardNavRef.current = {
    active: activeInspectorPair,
    prev: prevFlatPair,
    next: nextFlatPair,
    activePrompt: activeInspectorPair
      ? compiledPromptByKey.get(buildBeatCopyKey(activeInspectorPair.scene.index, activeInspectorPair.beat.beatIndex)) || ''
      : '',
    disabled:
      isRefModalOpen ||
      isStyleModalOpen ||
      isRoadmapModalOpen ||
      Boolean(mobileActiveBeat) ||
      isExportMenuOpen ||
      flatBeatRefs.length === 0,
    focusTarget: (target) => {
      focusBeatTarget(target, false);
      scheduleUiTimer(() => {
        const chip = document.getElementById(`desktop-beat-chip-${target.scene.index}-${target.beat.beatIndex}`);
        chip?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    },
    copyAndNext: (prompt, sceneIndex, beatIndex) => {
      void handleCopyBeatPrompt(prompt, sceneIndex, beatIndex, true, false).then((ok) => {
        if (ok && nextFlatPair) {
          scheduleUiTimer(() => {
            const chip = document.getElementById(
              `desktop-beat-chip-${nextFlatPair.scene.index}-${nextFlatPair.beat.beatIndex}`
            );
            chip?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 40);
        }
      });
    },
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = keyboardNavRef.current;
      if (state.disabled || e.metaKey || e.ctrlKey || e.altKey) return;
      if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'j' || e.key === ']') {
        if (state.next) {
          e.preventDefault();
          state.focusTarget(state.next);
        }
      } else if (key === 'k' || e.key === '[') {
        if (state.prev) {
          e.preventDefault();
          state.focusTarget(state.prev);
        }
      } else if (key === 'c') {
        if (state.active && state.activePrompt) {
          e.preventDefault();
          state.copyAndNext(
            state.activePrompt,
            state.active.scene.index,
            state.active.beat.beatIndex
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleRewriteBeat = async (
    sceneIndex: number,
    beatIndex: number,
    instructionText: string
  ): Promise<boolean> => {
    const bKey = buildBeatCopyKey(sceneIndex, beatIndex);
    if (rewritingBeatKey) {
      return false;
    }

    const trimmed = instructionText.trim();
    if (!trimmed) {
      setRewriteError('Enter an instruction describing what to change in this beat.');
      return false;
    }
    if (!apiKey || !apiKey.trim()) {
      setRewriteError('Add an API key in Model & API Settings before rewriting a beat.');
      return false;
    }

    const sceneObj = normalizedScenes.find((s) => s.index === sceneIndex);
    const beatObj = sceneObj?.beats?.find((b) => b.beatIndex === beatIndex);
    if (!sceneObj || !beatObj) {
      setRewriteError('Could not locate the selected beat to rewrite.');
      return false;
    }

    const beatPos = (sceneObj.beats || []).findIndex((b) => b.beatIndex === beatIndex);
    const prevNeighbor = beatPos > 0 ? sceneObj.beats[beatPos - 1] : null;
    const nextNeighbor =
      beatPos >= 0 && beatPos < sceneObj.beats.length - 1 ? sceneObj.beats[beatPos + 1] : null;

    rewriteAbortRef.current?.abort();
    const controller = new AbortController();
    rewriteAbortRef.current = controller;
    const requestFingerprint = storyFingerprintRef.current;

    setRewritingBeatKey(bKey);
    setRewriteError(null);
    setRewriteSuccess(null);

    try {
      const { beat: rewrittenBeat } = await rewriteSingleBeatPrompt({
        result,
        scene: sceneObj,
        beat: beatObj,
        prevBeat: prevNeighbor,
        nextBeat: nextNeighbor,
        format,
        instruction: trimmed,
        apiKey,
        aiProvider,
        modelQuality,
        groqModel,
        userSignal: controller.signal,
      });

      if (
        controller.signal.aborted ||
        rewriteAbortRef.current !== controller ||
        storyFingerprintRef.current !== requestFingerprint
      ) {
        return false;
      }

      setRewriteUndoMap((prev) => ({
        ...prev,
        [bKey]: beatObj,
      }));

      if (onUpdateBeat) {
        onUpdateBeat(sceneIndex, beatIndex, rewrittenBeat);
      }
      setMobileActiveBeat((prev) =>
        prev && prev.sceneIndex === sceneIndex && prev.beat.beatIndex === beatIndex
          ? { ...prev, beat: rewrittenBeat }
          : prev
      );

      setRewriteInstruction('');
      setRewriteSuccess({ beatKey: bKey, message: 'Beat rewritten.' });
      scheduleUiTimer(() => {
        setRewriteSuccess((curr) => (curr?.beatKey === bKey ? null : curr));
      }, 3500);
      return true;
    } catch (err: any) {
      if (
        err?.name === 'AbortError' ||
        controller.signal.aborted ||
        rewriteAbortRef.current !== controller
      ) {
        return false;
      }
      setRewriteError(
        err?.message || 'Unable to rewrite this beat right now. Try again.'
      );
      return false;
    } finally {
      if (rewriteAbortRef.current === controller) {
        rewriteAbortRef.current = null;
        setRewritingBeatKey(null);
      }
    }
  };

  const handleCancelRewrite = () => {
    rewriteAbortRef.current?.abort();
    rewriteAbortRef.current = null;
    setRewritingBeatKey(null);
    setIsDesktopRewriteOpen(false);
    setRewriteError(null);
  };

  const handleUndoRewrite = (sceneIndex: number, beatIndex: number) => {
    const bKey = buildBeatCopyKey(sceneIndex, beatIndex);
    const previousBeat = rewriteUndoMap[bKey];
    if (!previousBeat) return;

    if (onUpdateBeat) {
      onUpdateBeat(sceneIndex, beatIndex, previousBeat);
    }
    if (mobileActiveBeat && mobileActiveBeat.sceneIndex === sceneIndex && mobileActiveBeat.beat.beatIndex === beatIndex) {
      setMobileActiveBeat({
        ...mobileActiveBeat,
        beat: previousBeat,
      });
    }

    setRewriteUndoMap((prev) => {
      const next = { ...prev };
      delete next[bKey];
      return next;
    });
    setRewriteError(null);
    setRewriteSuccess({ beatKey: bKey, message: 'Rewrite undone.' });
    scheduleUiTimer(() => {
      setRewriteSuccess((curr) => (curr?.beatKey === bKey ? null : curr));
    }, 3000);
  };

  const handleCopyAllPrompts = () => {
    const lines: string[] = [];
    normalizedScenes.forEach((scene) => {
      (scene.beats || []).forEach((b) => {
        const shotTag = b.shotType ? `[${b.shotType}] ` : '';
        if (isI2VWorkflow) {
          const pair = compileBeatI2VPair(b, scene, result.styleProfile, format, {
            includeVoiceoverAudio,
            targetVideoDuration: result.targetVideoDuration,
          });
          lines.push(
            `SCENE ${toRomanNumeral(scene.index)} - BEAT ${b.beatIndex} ${shotTag}:\n[START FRAME]: ${pair.startFramePrompt}\n[FLOW MOTION]: ${pair.motionPrompt}`
          );
        } else {
          const compiled = compileBeatPrompt(
            b,
            scene,
            result.styleProfile,
            'universal',
            format,
            result.generationMode,
            { includeVoiceoverAudio }
          );
          lines.push(`SCENE ${toRomanNumeral(scene.index)} - BEAT ${b.beatIndex} ${shotTag}:\n${compiled.promptText}`);
        }
      });
    });
    copyToClipboard(lines.join('\n\n'), 'all-prompts');
  };

  const handleCopyCleanScript = () => {
    copyToClipboard(fullScript, 'clean-script');
  };

  const downloadTextFile = (filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.href = url;
    downloadAnchor.download = filename;
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    scheduleUiTimer(() => URL.revokeObjectURL(url), 1000);
  };

  const csvCell = (val: unknown): string => {
    let str = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };

  const buildExportFilename = (suffix: string, extension: string): string => {
    const rawTitle = (result.title || normalizedScenes[0]?.narratorLine || 'storyboard').trim();
    const titleSlug = rawTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
      .replace(/-+$/g, '');
    const platformSlug = platform
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const prefix = [titleSlug || 'storyboard', platformSlug || 'storyframe'].join('-');
    return `${prefix}-${suffix}.${extension}`;
  };

  // Export functions
  const downloadEdlExport = () => {
    setIsExportMenuOpen(false);
    const edlContent = generateCMX3600EDL(normalizedScenes, platform, 24, {
      enabled: isI2VWorkflow,
      styleProfile: result.styleProfile,
      format,
      includeVoiceoverAudio,
      targetVideoDuration: result.targetVideoDuration,
    });
    downloadTextFile(
      buildExportFilename('timeline', 'edl'),
      edlContent,
      'text/plain;charset=utf-8'
    );
  };

  const downloadSrtExport = () => {
    setIsExportMenuOpen(false);
    const srtContent = generateSRTSubtitles(normalizedScenes, { isI2V: isI2VWorkflow });
    downloadTextFile(
      buildExportFilename('subtitles', 'srt'),
      srtContent,
      'text/plain;charset=utf-8'
    );
  };

  const downloadJsonExport = () => {
    setIsExportMenuOpen(false);
    const exportPayload = {
      ...result,
      scenes: normalizedScenes,
      thumbnail: activeThumbnail || undefined,
      ctaPrompt: activeCta || undefined,
    };
    downloadTextFile(
      buildExportFilename('production', 'json'),
      JSON.stringify(exportPayload, null, 2),
      'application/json;charset=utf-8'
    );
  };

  const downloadCsvExport = () => {
    setIsExportMenuOpen(false);
    const isVideoExport = result.generationMode === 'video';
    const headers = isI2VWorkflow
      ? [
          'Scene',
          'Roman Scene',
          'Beat',
          'Estimated Seconds',
          'Shot Type',
          'Camera Angle',
          'Camera Movement',
          'Spoken Narration',
          'Start Frame Prompt (Still)',
          'Flow Motion Prompt (I2V)',
        ]
      : [
          'Scene',
          'Roman Scene',
          'Beat',
          'Estimated Seconds',
          'Shot Type',
          'Camera Angle',
          'Camera Movement',
          'Spoken Narration',
          isVideoExport ? 'Visual Video Prompt' : 'Visual Image Prompt',
        ];
    const rows: string[][] = [headers.map(csvCell)];

    normalizedScenes.forEach((scene) => {
      (scene.beats || []).forEach((beat) => {
        if (isI2VWorkflow) {
          const pair = compileBeatI2VPair(beat, scene, result.styleProfile, format, {
            includeVoiceoverAudio,
            targetVideoDuration: result.targetVideoDuration,
          });
          rows.push([
            csvCell(`Scene ${scene.index}`),
            csvCell(`SCENE ${toRomanNumeral(scene.index)}`),
            csvCell(`Beat ${beat.beatIndex}`),
            csvCell(`${beat.estimatedSeconds}s`),
            csvCell(beat.shotType || 'Medium Shot'),
            csvCell(beat.cameraAngle || 'Eye-level'),
            csvCell(beat.cameraMovement || 'Static'),
            csvCell(beat.textSpan || ''),
            csvCell(pair.startFramePrompt),
            csvCell(pair.motionPrompt),
          ]);
        } else {
          const compiledPrompt =
            compiledPromptByKey.get(buildBeatCopyKey(scene.index, beat.beatIndex)) || beat.imagePrompt || '';
          rows.push([
            csvCell(`Scene ${scene.index}`),
            csvCell(`SCENE ${toRomanNumeral(scene.index)}`),
            csvCell(`Beat ${beat.beatIndex}`),
            csvCell(`${beat.estimatedSeconds}s`),
            csvCell(beat.shotType || 'Medium Shot'),
            csvCell(beat.cameraAngle || 'Eye-level'),
            csvCell(beat.cameraMovement || 'Static'),
            csvCell(beat.textSpan || ''),
            csvCell(compiledPrompt),
          ]);
        }
      });
    });

    downloadTextFile(
      buildExportFilename('shotlist', 'csv'),
      rows.map((e) => e.join(',')).join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const downloadMarkdownExport = () => {
    setIsExportMenuOpen(false);
    let md = `# Production Storyboard & Shot List\n\n`;
    md += `**Platform**: ${platform} (${format === 'long' ? '16:9 Widescreen' : '9:16 Vertical'})\n`;
    md += `**Generation Mode**: ${
      result.generationMode === 'video'
        ? isI2VWorkflow
          ? `Text to Video - Flow I2V (Start Frame + Motion, ~${result.targetVideoDuration || 5}s clips)`
          : `Text to Video (~${result.targetVideoDuration || 5}s clips)`
        : 'Text to Image'
    }\n`;
    md += `**Estimated Duration**: ~${formatSecondsToMinutes(effectiveTotalDuration)}\n`;
    md += `**Total Scenes**: ${normalizedScenes.length} | **Total Visual Beats**: ${totalBeatsCount}\n\n`;

    if (result.styleProfile) {
      md += `## Visual Style Profile\n`;
      md += `- **Art Style**: ${result.styleProfile.artStyle}\n`;
      md += `- **Color Palette**: ${result.styleProfile.colorPalette}\n`;
      md += `- **Lighting**: ${result.styleProfile.lighting}\n`;
      md += `- **Era & Setting**: ${result.styleProfile.eraAndSetting}\n`;
      if (result.styleProfile.lensAndFilmStock) {
        md += `- **Lens & Film Stock**: ${result.styleProfile.lensAndFilmStock}\n`;
      }
      md += `\n`;
    }

    if (characterEntries.length > 0) {
      md += `## Character Continuity Sheet\n`;
      characterEntries.forEach(([name, desc]) => {
        md += `- **${name}**: ${sanitizePromptGrammarAndTypos(String(desc))}\n`;
      });
      md += `\n`;
    }

    if (locationEntries.length > 0) {
      md += `## Location Continuity Sheet\n`;
      locationEntries.forEach(([name, desc]) => {
        md += `- **${name}**: ${sanitizePromptGrammarAndTypos(String(desc))}\n`;
      });
      md += `\n`;
    }

    const assumptionsList = result.assumptions || result.storyBible?.assumptions || [];
    if (assumptionsList.length > 0) {
      md += `## Story Bible Assumptions\n`;
      assumptionsList.forEach((assump) => {
        md += `- ${assump}\n`;
      });
      md += `\n`;
    }

    md += `## Complete Narrator Script\n\n> ${fullScript}\n\n`;

    md += `## Director Shot List Breakdown\n\n`;
    normalizedScenes.forEach((scene) => {
      const sceneBeatSum = (scene.beats || []).reduce((acc, b) => acc + (b.estimatedSeconds || 0), 0);
      const effectiveSec = sceneBeatSum > 0 ? Math.round(sceneBeatSum * 10) / 10 : scene.estimatedSeconds;
      const isVideoExport = result.generationMode === 'video';
      md += `### SCENE ${toRomanNumeral(scene.index)} (~${effectiveSec}s)\n`;
      md += `**Narrator Line**:\n"${scene.narratorLine}"\n\n`;

      if (isI2VWorkflow) {
        md += `| Beat | Duration | Shot Size | Angle | Movement | Spoken Words | Start Frame Prompt | Flow Motion Prompt |\n`;
        md += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
        (scene.beats || []).forEach((b) => {
          const pair = compileBeatI2VPair(b, scene, result.styleProfile, format, {
            includeVoiceoverAudio,
            targetVideoDuration: result.targetVideoDuration,
          });
          const cleanStart = pair.startFramePrompt.replace(/\|/g, '-').replace(/\s{2,}/g, ' ').trim();
          const cleanMotion = pair.motionPrompt.replace(/\|/g, '-').replace(/\s{2,}/g, ' ').trim();
          md += `| Beat ${b.beatIndex} | ~${b.estimatedSeconds}s | ${b.shotType || 'Medium Shot'} | ${b.cameraAngle || 'Eye-level'} | ${b.cameraMovement || 'Static'} | "${b.textSpan.replace(/\|/g, '-')}" | ${cleanStart} | ${cleanMotion} |\n`;
        });
      } else {
        md += `| Beat | Duration | Shot Size | Angle | Movement | Spoken Words | ${isVideoExport ? 'Visual Video Prompt' : 'Visual Image Prompt'} |\n`;
        md += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
        (scene.beats || []).forEach((b) => {
          const rawCompiled =
            compiledPromptByKey.get(buildBeatCopyKey(scene.index, b.beatIndex)) || b.imagePrompt || '';
          const cleanPrompt = rawCompiled.replace(/\|/g, '-').replace(/\s{2,}/g, ' ').trim();
          md += `| Beat ${b.beatIndex} | ~${b.estimatedSeconds}s | ${b.shotType || 'Medium Shot'} | ${b.cameraAngle || 'Eye-level'} | ${b.cameraMovement || 'Static'} | "${b.textSpan.replace(/\|/g, '-')}" | ${cleanPrompt} |\n`;
        });
      }
      md += `\n`;
    });

    if (activeThumbnail) {
      md += `## Production Cover & Hero Thumbnail\n\n`;
      md += `- **Aspect Ratio**: ${activeThumbnail.aspectRatio}\n`;
      md += `- **Curiosity Hook**: "${activeThumbnail.hookText}"\n`;
      md += `- **Typography Style**: ${activeThumbnail.fontStyle}\n\n`;
      md += `### Production Thumbnail Prompt (With Typography)\n\`\`\`text\n${activeThumbnail.compiledPrompt}\n\`\`\`\n\n`;
      md += `### Clean Plate Prompt (Background Only)\n\`\`\`text\n${activeThumbnail.cleanPlatePrompt}\n\`\`\`\n\n`;
    }

    if (activeCta) {
      md += `## Story-Adaptive Call-to-Action Outro Prompt\n\n`;
      md += `- **Platform**: ${activeCta.platform}\n`;
      md += `- **Modality**: ${activeCta.modality === 'video' ? 'Text to Video Loop (~3s)' : 'Text to Image Still Frame'}\n`;
      md += `- **Intrigue Question**: "${activeCta.questionText}"\n`;
      md += `- **Engagement Focus**: ${activeCta.engagementType}\n\n`;
      md += `### Production CTA Prompt (With Graphic Callout)\n\`\`\`text\n${activeCta.compiledPrompt}\n\`\`\`\n\n`;
      md += `### Clean Plate CTA Prompt (Background Loop Only)\n\`\`\`text\n${activeCta.cleanPlatePrompt}\n\`\`\`\n\n`;
    }

    downloadTextFile(
      buildExportFilename('storyboard', 'md'),
      md,
      'text/markdown;charset=utf-8'
    );
  };

  const allExpanded =
    normalizedScenes.length > 0 &&
    normalizedScenes.every((s) => expandedScenes[s.index] ?? true);

  return (
    <div className="w-full space-y-6 font-narrative text-[#F5F5F0]">
      {/* Clean Top Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div className="flex items-center gap-3 flex-wrap text-sm">
          <button
            type="button"
            id="back-to-edit-button"
            onClick={onBackToEdit}
            className="inline-flex items-center text-[#A0A09A] hover:text-white transition-colors py-1 font-display whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft size={14} className="mr-1.5 shrink-0" />
            <span>Edit Story</span>
          </button>
          <span className="text-white/20" aria-hidden="true">/</span>
          <button
            type="button"
            id="start-new-button"
            onClick={onReset}
            className="inline-flex items-center text-[#A0A09A] hover:text-white transition-colors py-1 font-display whitespace-nowrap shrink-0 cursor-pointer"
          >
            New Story
          </button>
          <span className="text-white/20 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-xs font-mono text-[#8C8C86] tabular-nums">
            {normalizedScenes.length} {normalizedScenes.length === 1 ? 'Scene' : 'Scenes'} · {totalBeatsCount} {totalBeatsCount === 1 ? 'Beat' : 'Beats'} · ~{formatSecondsToMinutes(effectiveTotalDuration)} · {platform}
            {isVideoMode
              ? isI2VWorkflow
                ? ` · ${result.targetVideoDuration || 5}s Flow I2V`
                : ` · ${result.targetVideoDuration || 5}s Video`
              : ' · Image'}
          </span>
        </div>

        {/* Primary & Secondary Action Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap w-full lg:w-auto">
          <button
            type="button"
            id="batch-copy-prompts-btn"
            onClick={handleCopyAllPrompts}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center px-2.5 sm:px-3.5 py-2 bg-white text-black hover:bg-[#EAEAE5] border border-white text-[11px] sm:text-xs font-display font-semibold transition-colors rounded-[3px] whitespace-nowrap cursor-pointer"
          >
            {copiedIndex === 'all-prompts' ? (
              <>
                <Check size={12} className="mr-1 sm:mr-1.5 text-black shrink-0" />
                <span className="sm:hidden">Copied</span>
                <span className="hidden sm:inline">Copied All Prompts</span>
              </>
            ) : (
              <>
                <Copy size={12} className="mr-1 sm:mr-1.5 text-black shrink-0" />
                <span className="sm:hidden">Copy All</span>
                <span className="hidden sm:inline">Copy All Prompts</span>
              </>
            )}
          </button>

          {(result.styleProfile || characterEntries.length > 0 || locationEntries.length > 0) && (
            <button
              type="button"
              id="open-style-cast-btn"
              onClick={() => setIsStyleModalOpen(true)}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center px-2.5 sm:px-3 py-2 bg-[#161614] hover:bg-[#20201e] text-[#E5E5DF] hover:text-white border border-white/15 text-[11px] sm:text-xs font-display font-medium transition-colors rounded-[3px] whitespace-nowrap cursor-pointer"
            >
              Style &amp; Cast
            </button>
          )}

          {result.seriesRoadmap && result.seriesRoadmap.length > 0 && (
            <button
              type="button"
              id="open-series-roadmap-header-btn"
              onClick={() => setIsRoadmapModalOpen(true)}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center px-2.5 sm:px-3 py-2 bg-[#161614] hover:bg-[#20201e] text-[#D4D4D0] hover:text-white border border-white/15 text-[11px] sm:text-xs font-display transition-colors rounded-[3px] whitespace-nowrap cursor-pointer"
            >
              Series Roadmap ({result.seriesRoadmap.length})
            </button>
          )}

          <button
            type="button"
            id="toggle-all-scenes-btn"
            onClick={() => setAllScenesExpanded(!allExpanded)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center px-2.5 sm:px-3 py-2 bg-[#161614] hover:bg-[#20201e] text-[#A0A09A] hover:text-white border border-white/15 text-[11px] sm:text-xs font-display transition-colors rounded-[3px] whitespace-nowrap cursor-pointer"
          >
            <span className="sm:hidden">{allExpanded ? 'Collapse All' : 'Expand All'}</span>
            <span className="hidden sm:inline">{allExpanded ? 'Collapse Scenes' : 'Expand Scenes'}</span>
          </button>
        </div>
      </div>

      {/* Live Progressive Scene-by-Scene & Beat-by-Beat Streaming Banner */}
      {isGeneratingMore && (
        <div
          id="live-generation-banner"
          role="status"
          aria-live="polite"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#161614] border border-amber-500/40 rounded-[3px]"
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <span className="w-2 h-2 rounded-[1px] bg-amber-400 animate-pulse shrink-0 mt-1.5 sm:mt-0" />
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs sm:text-sm font-display font-medium text-white">
                {result.progress?.stageLabel?.includes('All scenes finished')
                  ? `Step 3: Compiling Cover Thumbnail & CTA Outro (${normalizedScenes.length} ${normalizedScenes.length === 1 ? 'Scene' : 'Scenes'} Ready)`
                  : generationStatusMessage && /^(?:Stage 4|Repairing|Server busy)/i.test(generationStatusMessage)
                    ? `Step 2B: Verifying & Polishing Visual Prompts (${normalizedScenes.length} ${normalizedScenes.length === 1 ? 'Scene' : 'Scenes'}, ${totalBeatsCount} ${totalBeatsCount === 1 ? 'Beat' : 'Beats'})`
                    : normalizedScenes.length > 0
                      ? `Step 2: Streaming Scene ${normalizedScenes[normalizedScenes.length - 1].index}${totalPlannedScenes && totalPlannedScenes > 0 ? ` of ${totalPlannedScenes}` : ''}, Beat ${normalizedScenes[normalizedScenes.length - 1].beats.length} (${totalBeatsCount} ${totalBeatsCount === 1 ? 'Beat' : 'Beats'} Total)`
                      : 'Step 1: Story Bible Locked - Preparing Scene 1, Beat 1'}
              </div>
              <p className="text-xs text-[#A0A09A] truncate">
                {generationStatusMessage ||
                  result.progress?.stageLabel ||
                  'Completed beats appear below live as they finish. Thumbnail and CTA Outro compile after the final scene.'}
              </p>
            </div>
          </div>
          {onCancelGeneration && (
            <button
              type="button"
              id="stop-live-generation-btn"
              onClick={onCancelGeneration}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#1E1E1B] hover:bg-red-950/50 text-[#E6E6E0] hover:text-red-200 border border-white/15 hover:border-red-500/40 text-xs font-display font-medium transition-colors rounded-[3px] shrink-0 whitespace-nowrap cursor-pointer"
            >
              <Square size={11} className="shrink-0" />
              <span>Stop Generation</span>
            </button>
          )}
        </div>
      )}

      {/* Quiet Scene & Section Jump Strip */}
      {(sceneTimelineRanges.length > 0 || isStoryboardReadyForOutro) && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
          {sceneTimelineRanges.map((range) => {
            const roman = toRomanNumeral(range.sceneIndex);
            return (
              <button
                key={range.sceneIndex}
                type="button"
                onClick={() => scrollToScene(range.sceneIndex)}
                className="px-2.5 py-1 bg-transparent hover:bg-[#171715] border border-white/10 hover:border-white/25 rounded-[3px] transition-colors text-xs font-mono text-[#A8A8A2] hover:text-white whitespace-nowrap shrink-0 tabular-nums cursor-pointer"
                title={`Jump to Scene ${roman} (${formatTimecode(range.startSec)} - ${formatTimecode(range.endSec)})`}
              >
                Scene {roman} (~{range.estimatedSeconds}s)
              </button>
            );
          })}
          {isStoryboardReadyForOutro && activeThumbnail && (
            <button
              type="button"
              id="jump-to-thumbnail-btn"
              onClick={() => {
                setIsThumbnailExpanded(true);
                const el = document.getElementById('thumbnail-cover-panel');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="px-2.5 py-1 bg-transparent hover:bg-[#171715] border border-white/10 hover:border-amber-400/40 rounded-[3px] transition-colors text-xs font-display text-[#A8A8A2] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Thumbnail
            </button>
          )}
          {isStoryboardReadyForOutro && activeCta && (
            <button
              type="button"
              id="jump-to-cta-btn"
              onClick={() => {
                setIsCtaExpanded(true);
                const el = document.getElementById('cta-outro-panel');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="px-2.5 py-1 bg-transparent hover:bg-[#171715] border border-white/10 hover:border-amber-400/40 rounded-[3px] transition-colors text-xs font-display text-[#A8A8A2] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              CTA Outro
            </button>
          )}
        </div>
      )}

      {(result.assumptions || []).some((a) => a.startsWith('Script coverage notice:')) && (
        <div
          id="script-coverage-warning"
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 bg-amber-950/40 border border-amber-500/40 rounded-[3px] text-xs text-amber-200"
        >
          <AlertTriangle size={15} className="text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            {(result.assumptions || [])
              .filter((a) => a.startsWith('Script coverage notice:'))
              .map((msg, idx) => (
                <p key={idx}>{msg}</p>
              ))}
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace on Desktop: Left Scenes (7/12) + Right Sticky Beat Inspector (5/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7/12 on lg, full width below lg): Story Bible Lock + Storyboard Scenes + Deferred Thumbnail/CTA/Script */}
        <div className="lg:col-span-7 space-y-6">
          {(isGeneratingMore || normalizedScenes.length === 0) && (result.styleProfile || characterEntries.length > 0) && (
            <div
              id="story-bible-lock-card"
              className="bg-[#121211] border border-white/15 rounded-[3px] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <span className="font-display text-sm font-medium text-white">
                  Story Bible Lock
                </span>
                <span className="text-xs font-mono text-emerald-400">
                  Continuity locked
                </span>
              </div>

              {result.styleProfile && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-0.5">
                    <span className="text-[#8C8C86] font-display block">
                      Art Style
                    </span>
                    <p className="text-[#E6E6E1] line-clamp-2">{result.styleProfile.artStyle}</p>
                  </div>
                  <div className="space-y-0.5">
                    <span className="text-[#8C8C86] font-display block">
                      Era &amp; Setting
                    </span>
                    <p className="text-[#E6E6E1] line-clamp-2">{result.styleProfile.eraAndSetting}</p>
                  </div>
                </div>
              )}

              {characterEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 border-t border-white/[0.07] text-xs font-mono text-[#B8B8B2]">
                  {characterEntries.map(([name], idx) => {
                    const cleanLabel = name.replace(/_/g, ' ').trim();
                    const displayLabel =
                      cleanLabel === cleanLabel.toLowerCase()
                        ? cleanLabel.replace(/\b([a-z])([a-z0-9']*)/g, (_m, f: string, r: string) => f.toUpperCase() + r)
                        : cleanLabel;
                    return (
                      <React.Fragment key={name}>
                        {idx > 0 && <span className="text-white/20" aria-hidden="true">·</span>}
                        <span>{displayLabel}</span>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {normalizedScenes.length === 0 && isGeneratingMore && (
            <div
              id="streaming-first-beat-placeholder"
              className="bg-[#121211] border border-white/15 rounded-[3px] p-5 space-y-3"
            >
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-[1px] bg-amber-400 animate-pulse shrink-0" />
                <span className="font-display text-sm font-medium text-white">
                  Streaming Scene 1, Beat 1...
                </span>
              </div>
              <p className="text-xs text-[#9C9C96] leading-relaxed">
                Your Story Bible is locked above. Visual beats will appear here one by one as they stream in.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="h-24 bg-[#161614] border border-white/10 rounded-[3px] animate-pulse" />
                <div className="h-24 bg-[#161614] border border-white/10 rounded-[3px] animate-pulse" />
              </div>
            </div>
          )}

          {flatBeatRefs.length > 0 && (
            <div
              id="beat-progress-filter-bar"
              className="flex items-center gap-1.5 flex-wrap px-3.5 py-2.5 bg-[#121211] border border-white/10 rounded-[3px]"
            >
              <button
                type="button"
                id="beat-filter-all-btn"
                onClick={() => setBeatFilter('all')}
                className={`px-2.5 py-1 text-xs font-display rounded-[3px] transition-colors cursor-pointer ${
                  beatFilter === 'all'
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#9C9C96] hover:text-white bg-[#171715] border border-white/10'
                }`}
              >
                All ({totalBeatsCount})
              </button>
              <button
                type="button"
                id="beat-filter-uncopied-btn"
                onClick={() => setBeatFilter('uncopied')}
                className={`px-2.5 py-1 text-xs font-display rounded-[3px] transition-colors cursor-pointer ${
                  beatFilter === 'uncopied'
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#9C9C96] hover:text-white bg-[#171715] border border-white/10'
                }`}
              >
                Uncopied ({uncopiedBeatsCount})
              </button>
              {flaggedBeatKeys.size > 0 && (
                <button
                  type="button"
                  id="beat-filter-flagged-btn"
                  onClick={() => setBeatFilter('flagged')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-display rounded-[3px] transition-colors cursor-pointer ${
                    beatFilter === 'flagged'
                      ? 'bg-amber-400 text-black font-semibold'
                      : 'text-amber-300 hover:text-amber-200 bg-[#171715] border border-amber-500/30'
                  }`}
                >
                  <AlertTriangle size={11} />
                  <span>Tight Pace ({flaggedBeatKeys.size})</span>
                </button>
              )}
            </div>
          )}

          <div className="space-y-6" id="scene-cards-container">
            {(() => {
              const sceneBeatFilterMatchCount = normalizedScenes.reduce((acc, scene) => {
                const matching = (scene.beats || []).filter((beat) => {
                  const key = buildBeatCopyKey(scene.index, beat.beatIndex);
                  if (beatFilter === 'flagged') return flaggedBeatKeys.has(key);
                  if (beatFilter === 'uncopied') {
                    const p = compiledPromptByKey.get(key) || '';
                    return !isBeatCopiedMatch(copiedBeatHashes, scene.index, beat.beatIndex, p);
                  }
                  return true;
                });
                return acc + matching.length;
              }, 0);

              if (beatFilter !== 'all' && flatBeatRefs.length > 0 && sceneBeatFilterMatchCount === 0) {
                return (
                  <div className="bg-[#121211] border border-white/15 rounded-[3px] p-6 text-center space-y-3">
                    <p className="text-sm font-display text-white">
                      {beatFilter === 'uncopied'
                        ? 'All beats in this storyboard have been copied.'
                        : 'No tight-pace or flagged beats remaining.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setBeatFilter('all')}
                      className="px-3.5 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold rounded-[3px] transition-colors cursor-pointer"
                    >
                      Show All Beats ({totalBeatsCount})
                    </button>
                  </div>
                );
              }
              return null;
            })()}
            {normalizedScenes.map((scene) => {
              const isCopiedNarration = copiedIndex === `narration-${scene.index}`;
              const allSceneBeats = scene.beats || [];
              const beats = beatFilter === 'all'
                ? allSceneBeats
                : allSceneBeats.filter((beat) => {
                    const key = buildBeatCopyKey(scene.index, beat.beatIndex);
                    if (beatFilter === 'flagged') return flaggedBeatKeys.has(key);
                    const p = compiledPromptByKey.get(key) || '';
                    return !isBeatCopiedMatch(copiedBeatHashes, scene.index, beat.beatIndex, p);
                  });
              if (beatFilter !== 'all' && beats.length === 0) {
                return null;
              }
              const isExpanded = expandedScenes[scene.index] ?? true;
              const romanScene = toRomanNumeral(scene.index);
              const scenePacing = calculatePacing(scene.narratorLine, scene.estimatedSeconds);

              return (
                <div
                  key={scene.index}
                  id={`scene-card-${scene.index}`}
                  className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden"
                >
                  {/* Clean Scene Header (Zero Pill Clutter) */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    onClick={() => toggleSceneExpand(scene.index)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleSceneExpand(scene.index);
                      }
                    }}
                    className="w-full flex items-center justify-between px-4 sm:px-5 py-3.5 bg-[#161614] hover:bg-[#1b1b19] cursor-pointer transition-colors border-b border-white/10 select-none gap-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white"
                  >
                    <div className="flex items-baseline gap-2.5 min-w-0 flex-wrap">
                      <span className="font-display text-sm sm:text-base font-medium text-white whitespace-nowrap">
                        Scene {romanScene}
                      </span>
                      <span className="text-xs font-mono text-[#8C8C86] tabular-nums">
                        {beats.length} {beats.length === 1 ? 'Beat' : 'Beats'} · ~{scene.estimatedSeconds}s
                      </span>
                      <span
                        className={`hidden sm:inline text-xs font-mono tabular-nums ${
                          scenePacing.status === 'rushed'
                            ? 'text-amber-300 font-medium'
                            : 'text-[#7A7A74]'
                        }`}
                        title={`Speaking rate: ~${scenePacing.wordsPerMinute} WPM (ideal is ~140 WPM)`}
                      >
                        · {scenePacing.status === 'rushed'
                          ? `Rushed (~${scenePacing.wordsPerMinute} WPM)`
                          : `~${scenePacing.wordsPerMinute} WPM`}
                      </span>
                      {scene.index === 1 && result.openingHookPriority && (
                        <span
                          className="text-xs font-mono text-amber-300"
                          title="Opening 3-second visual hook priority active on Scene 1"
                        >
                          · 3s Hook
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyToClipboard(scene.narratorLine, `narration-${scene.index}`);
                        }}
                        className="inline-flex items-center font-display text-xs px-2.5 py-1 text-[#D4D4D0] hover:text-white bg-[#1f1f1d] hover:bg-[#2a2a27] border border-white/15 rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        title="Copy full scene narrator line"
                      >
                        {isCopiedNarration ? (
                          <>
                            <Check size={11} className="mr-1 text-emerald-400 shrink-0" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy size={11} className="mr-1 shrink-0" />
                            <span>Copy Line</span>
                          </>
                        )}
                      </button>

                      <div className="p-1 text-[#9C9C96] hover:text-white">
                        {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </div>
                    </div>
                  </div>

                  {/* Scene Content */}
                  {isExpanded && (
                    <div className="p-4 sm:p-5 space-y-5">
                      {/* Scene Narrator Line */}
                      <div className="space-y-1.5">
                        <span className="font-display text-xs text-[#8C8C86] block">
                          Narration
                        </span>
                        <div className="bg-[#0C0C0B] px-4 py-3 border border-white/[0.08] rounded-[3px]">
                          <p className="text-sm sm:text-base leading-relaxed text-[#F5F5F0] font-narrative italic selection:bg-white selection:text-black">
                            &ldquo;{scene.narratorLine}&rdquo;
                          </p>
                        </div>
                      </div>

                      {/* Beats Section */}
                      <div className="space-y-3 pt-1">
                        <div className="flex items-center justify-between border-t border-white/10 pt-3.5 text-xs">
                          <span className={`font-display font-medium ${isVideoMode ? 'text-amber-300' : 'text-[#D4D4D0]'}`}>
                            {isVideoMode ? 'Video Beats' : 'Visual Beats'}
                          </span>
                          <span className="font-mono text-[#8C8C86] tabular-nums">
                            {isVideoMode
                              ? `${beats.length} ${beats.length === 1 ? 'shot' : 'shots'} (~${result.targetVideoDuration || scene.estimatedSeconds || 5}s clip)`
                              : `${beats.length} ${beats.length === 1 ? 'setup' : 'setups'}`}
                          </span>
                        </div>

                        {/* Beat Cards Grid (Touch-friendly filmstrip on xs, spacious 2-col grid on sm+) */}
                        <div className="flex sm:grid sm:grid-cols-2 gap-3.5 overflow-x-auto sm:overflow-visible pb-2 sm:pb-0 snap-x snap-mandatory sm:snap-none">
                          {beats.map((beat) => {
                            const isSelectedDesktop =
                              activeInspectorPair?.scene.index === scene.index &&
                              activeInspectorPair?.beat.beatIndex === beat.beatIndex;
                            const cardPromptText =
                              compiledPromptByKey.get(buildBeatCopyKey(scene.index, beat.beatIndex)) || '';
                            const isCardCopied = isBeatCopiedMatch(
                              copiedBeatHashes,
                              scene.index,
                              beat.beatIndex,
                              cardPromptText
                            );

                            const cardPaceWarning = includeVoiceoverAudio
                              ? evaluateVideoClipVoiceoverPace(
                                  beat.textSpan || '',
                                  isI2VWorkflow
                                    ? resolveI2VClipSeconds(beat, scene)
                                    : beat.estimatedSeconds || scene.estimatedSeconds || 3
                                )
                              : null;

                            return (
                              <div
                                key={beat.beatIndex}
                                id={`desktop-beat-chip-${scene.index}-${beat.beatIndex}`}
                                role="button"
                                tabIndex={0}
                                aria-pressed={isSelectedDesktop}
                                onClick={() => handleBeatClick(scene.index, romanScene, beat, allSceneBeats)}
                                onKeyDown={(e) => {
                                  if (e.target !== e.currentTarget) return;
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleBeatClick(scene.index, romanScene, beat, allSceneBeats);
                                  }
                                }}
                                className={`flex-none w-[210px] sm:w-auto snap-start border p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 min-h-[112px] cursor-pointer transition-colors group select-none rounded-[3px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white ${
                                  isSelectedDesktop
                                    ? isVideoMode
                                      ? 'bg-[#1B1810] border-amber-400 lg:ring-1 lg:ring-amber-400/50'
                                      : 'bg-[#1A1A18] border-white lg:ring-1 lg:ring-white/40'
                                    : isCardCopied
                                      ? 'bg-[#131714] border-emerald-500/35 hover:border-emerald-400/60 hover:bg-[#171B18]'
                                      : 'bg-[#151513] border-white/10 hover:border-white/30 hover:bg-[#191917]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`font-display text-xs font-semibold tracking-tight ${
                                      isVideoMode ? 'text-amber-300' : 'text-white'
                                    }`}
                                  >
                                    Beat {String(beat.beatIndex).padStart(2, '0')}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    {cardPaceWarning?.isTight && (
                                      <span
                                        className="inline-flex items-center font-mono text-[10px] text-amber-300"
                                        title={cardPaceWarning.message}
                                      >
                                        <AlertTriangle size={11} />
                                      </span>
                                    )}
                                    {isCardCopied && (
                                      <span
                                        className="inline-flex items-center gap-0.5 font-mono text-[10px] text-emerald-400"
                                        title="Prompt copied"
                                      >
                                        <Check size={10} />
                                        <span>Copied</span>
                                      </span>
                                    )}
                                    <span className="font-mono text-xs text-emerald-400/90 tabular-nums">
                                      ~{isI2VWorkflow ? resolveI2VClipSeconds(beat, scene) : beat.estimatedSeconds}s
                                    </span>
                                  </div>
                                </div>

                                <div className="text-xs font-display text-[#E6E6E1] truncate">
                                  {beat.shotType || 'Medium Shot'}
                                </div>

                                <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-1.5">
                                  <p className="text-xs text-[#D4D4CE] italic font-narrative truncate">
                                    &ldquo;{getPreviewText(beat.textSpan, 7)}&rdquo;
                                  </p>
                                  <ChevronRight size={13} className="text-[#7D7D76] group-hover:text-white transition-colors shrink-0" />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Production Cover & Thumbnail Blueprint (Deferred until storyboard scenes finish) */}
          {isStoryboardReadyForOutro && activeThumbnail && (
          <div
            id="thumbnail-cover-panel"
            className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden"
          >
            <div
              role="button"
              tabIndex={0}
              aria-expanded={isThumbnailExpanded}
              onClick={() => setIsThumbnailExpanded(!isThumbnailExpanded)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setIsThumbnailExpanded((prev) => !prev);
                }
              }}
              className="w-full flex items-center justify-between p-4 sm:p-5 bg-[#161614] hover:bg-[#1a1a18] cursor-pointer transition-colors border-b border-white/10 select-none flex-wrap gap-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <h3 className="text-base sm:text-lg font-medium font-display text-white">
                    Production Cover &amp; Hero Thumbnail
                  </h3>
                  <span className="font-mono text-xs text-[#8C8C86]">
                    {activeThumbnail.aspectRatio} · {activeThumbnail.targetPlatform}
                  </span>
                </div>
                {!isThumbnailExpanded && (
                  <p className="text-xs font-mono text-amber-300/90 truncate">
                    Hook: &ldquo;{activeThumbnail.hookText}&rdquo;
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  id="copy-thumbnail-prompt-header-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyToClipboard(
                      thumbnailPromptMode === 'full'
                        ? activeThumbnail.compiledPrompt
                        : activeThumbnail.cleanPlatePrompt,
                      `thumbnail-${thumbnailPromptMode}`
                    );
                  }}
                  className="inline-flex items-center justify-center px-3 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedIndex === `thumbnail-${thumbnailPromptMode}` ? (
                    <>
                      <Check size={12} className="mr-1.5 text-black shrink-0" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} className="mr-1.5 text-black shrink-0" />
                      <span>Copy Prompt</span>
                    </>
                  )}
                </button>

                <div className="p-1 text-[#9C9C96] hover:text-white">
                  {isThumbnailExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </div>
              </div>
            </div>

            {isThumbnailExpanded && (
              <div className="p-4 sm:p-5 space-y-4 bg-[#121211]">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-display text-xs text-[#9C9C96]">
                    Thumbnail Rendering Mode
                  </span>
                  <div className="inline-flex p-0.5 bg-[#0C0C0B] border border-white/15 rounded-[3px]">
                    <button
                      type="button"
                      id="thumbnail-with-type-toggle"
                      onClick={() => setThumbnailPromptMode('full')}
                      className={`px-3 py-1 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                        thumbnailPromptMode === 'full'
                          ? 'bg-white text-black font-semibold'
                          : 'text-[#8C8C86] hover:text-white'
                      }`}
                    >
                      With Typography
                    </button>
                    <button
                      type="button"
                      id="thumbnail-clean-plate-toggle"
                      onClick={() => setThumbnailPromptMode('clean')}
                      className={`px-3 py-1 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                        thumbnailPromptMode === 'clean'
                          ? 'bg-white text-black font-semibold'
                          : 'text-[#8C8C86] hover:text-white'
                      }`}
                    >
                      Clean Plate
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="bg-[#0C0C0B] p-3.5 border border-white/10 rounded-[3px] space-y-1">
                    <span className="font-display text-xs text-amber-300 block">
                      Curiosity Hook
                    </span>
                    <div className="text-sm font-display font-bold text-white">
                      &ldquo;{activeThumbnail.hookText}&rdquo;
                    </div>
                  </div>
                  <div className="bg-[#0C0C0B] p-3.5 border border-white/10 rounded-[3px] space-y-1">
                    <span className="font-display text-xs text-[#9C9C96] block">
                      Typography Style
                    </span>
                    <p className="text-xs text-[#E8E8E2] leading-relaxed capitalize">
                      {activeThumbnail.fontStyle}
                    </p>
                  </div>
                  <div className="bg-[#0C0C0B] p-3.5 border border-white/10 rounded-[3px] space-y-1">
                    <span className="font-display text-xs text-emerald-400 block">
                      Safe Zone Clearance
                    </span>
                    <p className="text-xs text-[#A8A8A2] leading-relaxed">
                      {activeThumbnail.aspectRatio === '16:9'
                        ? 'Bottom-right 15% kept clear for duration badge.'
                        : 'Top 12% and bottom 25% kept clear for overlay UI.'}
                    </p>
                  </div>
                </div>

                <div className="bg-[#0C0C0B] p-4 border border-white/10 rounded-[3px] space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono text-[#8C8C86]">
                    <span>
                      {thumbnailPromptMode === 'full'
                        ? 'Production Prompt with Typography'
                        : 'Clean Plate Prompt (Text-Free)'}
                    </span>
                    <span>{activeThumbnail.aspectRatio}</span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#F5F5F0] leading-relaxed font-mono whitespace-pre-wrap selection:bg-white selection:text-black">
                    {thumbnailPromptMode === 'full'
                      ? activeThumbnail.compiledPrompt
                      : activeThumbnail.cleanPlatePrompt}
                  </p>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Story-Adaptive Call-to-Action Outro (Deferred until storyboard scenes finish) */}
          {isStoryboardReadyForOutro && activeCta && (
          <div
            id="cta-outro-panel"
            className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden"
          >
            <div
              role="button"
              tabIndex={0}
              aria-expanded={isCtaExpanded}
              onClick={() => setIsCtaExpanded(!isCtaExpanded)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setIsCtaExpanded((prev) => !prev);
                }
              }}
              className="w-full flex items-center justify-between p-4 sm:p-5 bg-[#161614] hover:bg-[#1a1a18] cursor-pointer transition-colors border-b border-white/10 select-none flex-wrap gap-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <h3 className="text-base sm:text-lg font-medium font-display text-white">
                    Story-Adaptive Call-to-Action Outro
                  </h3>
                  <span className="font-mono text-xs text-[#8C8C86]">
                    {ctaPlatform === 'tiktok'
                      ? format === 'long'
                        ? 'TikTok 16:9'
                        : 'TikTok 9:16'
                      : ctaPlatform === 'youtube_shorts'
                        ? format === 'long'
                          ? 'YouTube 16:9'
                          : 'YouTube Shorts 9:16'
                        : format === 'long'
                          ? 'General 16:9'
                          : 'General 9:16'}{' '}
                    · {ctaModality === 'video' ? 'Video Loop' : 'Still Frame'}
                  </span>
                </div>
                {!isCtaExpanded && (
                  <p className="text-xs font-mono text-emerald-300/90 truncate">
                    &ldquo;{activeCta.questionText}&rdquo;
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  id="copy-cta-prompt-header-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyToClipboard(
                      ctaPromptMode === 'full' ? activeCta.compiledPrompt : activeCta.cleanPlatePrompt,
                      `cta-${ctaPromptMode}`
                    );
                  }}
                  className="inline-flex items-center justify-center px-3 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedIndex === `cta-${ctaPromptMode}` ? (
                    <>
                      <Check size={12} className="mr-1.5 text-black shrink-0" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} className="mr-1.5 text-black shrink-0" />
                      <span>Copy CTA</span>
                    </>
                  )}
                </button>

                <div className="p-1 text-[#9C9C96] hover:text-white">
                  {isCtaExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </div>
              </div>
            </div>

            {isCtaExpanded && (
              <div className="p-4 sm:p-5 space-y-5 bg-[#121211]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-white/10">
                  <div className="space-y-1.5">
                    <label className="font-display text-xs text-[#9C9C96] block">
                      Platform Target
                    </label>
                    <div className="inline-flex w-full p-0.5 bg-[#161614] border border-white/10 rounded-[3px]">
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaPlatform('tiktok');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaPlatform === 'tiktok' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        TikTok
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaPlatform('youtube_shorts');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaPlatform === 'youtube_shorts' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        {format === 'long' ? 'YouTube' : 'Shorts'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaPlatform('general');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaPlatform === 'general' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        General
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-display text-xs text-[#9C9C96] block">
                      Outro Modality
                    </label>
                    <div className="inline-flex w-full p-0.5 bg-[#161614] border border-white/10 rounded-[3px]">
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaModality('video');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaModality === 'video' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        Video Loop
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaModality('image');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaModality === 'image' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        Still Frame
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-display text-xs text-[#9C9C96] block">
                      Action Focus
                    </label>
                    <div className="inline-flex w-full p-0.5 bg-[#161614] border border-white/10 rounded-[3px]">
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaEngagementType('question');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaEngagementType === 'question' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        Question
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaEngagementType('follow_subscribe');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaEngagementType === 'follow_subscribe' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        Follow
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUseAssistantCtaOverride(false);
                          setCtaEngagementType('dilemma');
                        }}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaEngagementType === 'dilemma' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        Dilemma
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-display text-xs text-[#9C9C96] block">
                      Overlay Type
                    </label>
                    <div className="inline-flex w-full p-0.5 bg-[#161614] border border-white/10 rounded-[3px]">
                      <button
                        type="button"
                        onClick={() => setCtaPromptMode('full')}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaPromptMode === 'full' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        With Overlay
                      </button>
                      <button
                        type="button"
                        onClick={() => setCtaPromptMode('clean')}
                        className={`flex-1 py-1.5 text-xs font-display rounded-[2px] transition-colors cursor-pointer ${
                          ctaPromptMode === 'clean' ? 'bg-white text-black font-semibold' : 'text-[#8C8C86] hover:text-white'
                        }`}
                      >
                        Clean Plate
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="bg-[#0C0C0B] p-3.5 border border-white/10 rounded-[3px] space-y-2 md:col-span-2">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-xs text-amber-300">
                        Story-Adapted Question
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isEditingQuestion) {
                            setQuestionDraft(customCtaQuestion || activeCta.questionText);
                            setIsEditingQuestion(true);
                          } else {
                            setIsEditingQuestion(false);
                          }
                        }}
                        className="text-xs font-display text-[#9C9C96] hover:text-white underline cursor-pointer"
                      >
                        {isEditingQuestion ? 'Cancel Edit' : 'Edit Question'}
                      </button>
                    </div>

                    {isEditingQuestion ? (
                      <div className="space-y-2">
                          <input
                            type="text"
                            value={questionDraft}
                            onChange={(e) => setQuestionDraft(e.target.value)}
                            placeholder="Type custom closing question..."
                            className="w-full px-3 py-2 bg-[#161614] border border-white/20 rounded-[3px] text-xs text-white focus:outline-none focus:border-white/50"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setUseAssistantCtaOverride(false);
                                setCustomCtaQuestion(questionDraft.trim());
                                setIsEditingQuestion(false);
                              }}
                              className="px-3 py-1 bg-white text-black text-xs font-display font-medium rounded-[3px] cursor-pointer"
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setUseAssistantCtaOverride(false);
                                setCustomCtaQuestion('');
                                setQuestionDraft('');
                                setIsEditingQuestion(false);
                              }}
                              className="px-3 py-1 bg-[#181816] text-[#A0A09A] hover:text-white text-xs font-display rounded-[3px] border border-white/10 cursor-pointer"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="text-sm font-display font-bold text-white">
                          &ldquo;{activeCta.questionText}&rdquo;
                        </div>
                      )}

                      {activeCta.alternateQuestions && activeCta.alternateQuestions.length > 0 && (
                        <div className="pt-1 flex flex-wrap gap-1.5">
                          {activeCta.alternateQuestions.map((alt, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => {
                                setUseAssistantCtaOverride(false);
                                setCustomCtaQuestion(alt);
                                setIsEditingQuestion(false);
                              }}
                            className={`text-xs font-narrative px-2.5 py-1 border rounded-[3px] transition-colors text-left cursor-pointer ${
                              customCtaQuestion === alt
                                ? 'bg-amber-950/60 border-amber-500/50 text-amber-200'
                                : 'bg-white/5 border-white/10 text-[#C4C4C0] hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            &ldquo;{alt}&rdquo;
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-[#0C0C0B] p-3.5 border border-white/10 rounded-[3px] space-y-1.5">
                    <span className="font-display text-xs text-emerald-400 block">
                      Platform Safe Zone
                    </span>
                    <p className="text-xs text-[#A8A8A2] leading-relaxed">
                      {ctaPlatform === 'tiktok'
                        ? format === 'long'
                          ? '10% border clearance. Lower 15% clear for widescreen player controls.'
                          : 'Right 18% clear for reaction stack. Bottom 22% clear for captions. Center band (35%-65% height) safe.'
                        : ctaPlatform === 'youtube_shorts'
                          ? format === 'long'
                            ? 'Lower 15% clear for scrub bar. Bottom-right corner clear for duration badge. End-screen margins balanced.'
                            : 'Bottom 20% clear for avatar and Subscribe button. Right 15% clear for action rail.'
                          : 'Universal 10% perimeter clearance across all borders for cross-platform players.'}
                    </p>
                  </div>
                </div>

                <div className="bg-[#0C0C0B] p-4 border border-white/10 rounded-[3px] space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono text-[#8C8C86]">
                    <span>
                      {ctaPromptMode === 'full'
                        ? `Production CTA Outro Prompt (${ctaModality === 'video' ? 'T2V 3s Loop' : 'T2I Frame'})`
                        : `Clean Plate Outro Prompt (${ctaModality === 'video' ? 'T2V 3s Loop' : 'T2I Frame'})`}
                    </span>
                    <span>{activeCta.aspectRatio}</span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#F5F5F0] leading-relaxed font-mono whitespace-pre-wrap selection:bg-white selection:text-black">
                    {ctaPromptMode === 'full' ? activeCta.compiledPrompt : activeCta.cleanPlatePrompt}
                  </p>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Complete Narrator Script Panel (Deferred until storyboard scenes finish) */}
          {isStoryboardReadyForOutro && (
          <div
            id="full-script-panel"
            className="bg-[#121211] border border-white/15 rounded-[3px] p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h3 className="text-base sm:text-lg font-medium font-display text-white">
                Complete Narrator Script
              </h3>
              <button
                type="button"
                id="copy-clean-script-btn"
                onClick={handleCopyCleanScript}
                className="inline-flex items-center px-3 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedIndex === 'clean-script' ? (
                  <>
                    <Check size={12} className="mr-1.5 text-black" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} className="mr-1.5 text-black" />
                    <span>Copy Script</span>
                  </>
                )}
              </button>
            </div>

            <div className="bg-[#0C0C0B] p-4 border border-white/10 rounded-[3px]">
              <p className="text-sm sm:text-base text-[#F5F5F0] leading-relaxed font-narrative whitespace-pre-wrap selection:bg-white selection:text-black">
                {fullScript}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[#8C8C86] tabular-nums">
              <span>{fullScript.trim().split(/\s+/).filter(Boolean).length} Words</span>
              <span>Estimated Pacing: ~{formatSecondsToMinutes(effectiveTotalDuration)}</span>
            </div>
          </div>
          )}

          {/* Bottom Export Strip */}
          {isStoryboardReadyForOutro && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 sm:p-5 bg-[#121211] border border-white/15 rounded-[3px]">
            <span className="text-sm font-medium font-display text-white">
              Production Export &amp; Shot Lists
            </span>

            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                id="export-dropdown-btn"
                onClick={() => setIsExportMenuOpen(!isExportMenuOpen)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#1C1C1A] hover:bg-[#262624] text-white border border-white/20 text-xs font-display font-medium transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
                aria-expanded={isExportMenuOpen}
                aria-haspopup="true"
              >
                <Download size={14} className="text-[#9C9C96]" />
                <span>Export Storyboard</span>
                <ChevronDown
                  size={13}
                  className={`text-[#9C9C96] transition-transform duration-150 ${isExportMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {isExportMenuOpen && (
                <div className="absolute right-0 bottom-full mb-2 w-60 bg-[#161614] border border-white/20 rounded-[3px] shadow-2xl py-1.5 z-30 font-narrative">
                  <button
                    type="button"
                    id="export-edl-opt"
                    onClick={downloadEdlExport}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-xs text-[#F5F5F0] hover:bg-[#222220] transition-colors cursor-pointer"
                  >
                    <Film size={14} className="text-[#9C9C96] shrink-0" />
                    <div>
                      <div className="font-medium font-display text-sm">Timeline EDL (.edl)</div>
                      <div className="text-[11px] text-[#8C8C86]">Premiere Pro &amp; DaVinci Resolve</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    id="export-srt-opt"
                    onClick={downloadSrtExport}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-xs text-[#F5F5F0] hover:bg-[#222220] transition-colors cursor-pointer"
                  >
                    <Clock size={14} className="text-[#9C9C96] shrink-0" />
                    <div>
                      <div className="font-medium font-display text-sm">Subtitles (.srt)</div>
                      <div className="text-[11px] text-[#8C8C86]">Timed narrator dialogue</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    id="export-csv-opt"
                    onClick={downloadCsvExport}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-xs text-[#F5F5F0] hover:bg-[#222220] transition-colors cursor-pointer"
                  >
                    <Table size={14} className="text-[#9C9C96] shrink-0" />
                    <div>
                      <div className="font-medium font-display text-sm">Shot List (.csv)</div>
                      <div className="text-[11px] text-[#8C8C86]">Spreadsheet production table</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    id="export-md-opt"
                    onClick={downloadMarkdownExport}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-xs text-[#F5F5F0] hover:bg-[#222220] transition-colors cursor-pointer"
                  >
                    <FileText size={14} className="text-[#9C9C96] shrink-0" />
                    <div>
                      <div className="font-medium font-display text-sm">Production Doc (.md)</div>
                      <div className="text-[11px] text-[#8C8C86]">Formatted Markdown storyboard</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    id="export-json-opt"
                    onClick={downloadJsonExport}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-xs text-[#F5F5F0] hover:bg-[#222220] transition-colors cursor-pointer"
                  >
                    <FileCode size={14} className="text-[#9C9C96] shrink-0" />
                    <div>
                      <div className="font-medium font-display text-sm">Structured Data (.json)</div>
                      <div className="text-[11px] text-[#8C8C86]">Full machine-readable JSON</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
          )}
        </div>

        {/* RIGHT COLUMN (5/12 on lg+): Sticky Beat Inspector Panel */}
        <aside className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20">
          {activeInspectorPair ? (
            (() => {
              const inspScene = activeInspectorPair.scene;
              const inspBeat = activeInspectorPair.beat;
              const inspRoman = toRomanNumeral(inspScene.index);
              const beatKey = `scene-${inspScene.index}-beat-${inspBeat.beatIndex}`;
              const persistentKey = buildBeatCopyKey(inspScene.index, inspBeat.beatIndex);
              const compiled = compileBeatPrompt(
                inspBeat,
                inspScene,
                result.styleProfile,
                'universal',
                format,
                result.generationMode,
                { includeVoiceoverAudio }
              );
              const i2vPair = isI2VWorkflow
                ? compileBeatI2VPair(inspBeat, inspScene, result.styleProfile, format, {
                    includeVoiceoverAudio,
                    targetVideoDuration: result.targetVideoDuration,
                  })
                : null;
              const activePromptText = i2vPair ? i2vPair.motionPrompt : compiled.promptText;
              const inspPaceWarning = includeVoiceoverAudio
                ? evaluateVideoClipVoiceoverPace(
                    inspBeat.textSpan || '',
                    isI2VWorkflow
                      ? resolveI2VClipSeconds(inspBeat, inspScene, result.targetVideoDuration)
                      : inspBeat.estimatedSeconds || inspScene.estimatedSeconds || 3
                  )
                : null;
              const isPersistedInspCopied = isBeatCopiedMatch(
                copiedBeatHashes,
                inspScene.index,
                inspBeat.beatIndex,
                activePromptText
              );
              const isCopiedPrompt = copiedIndex === `prompt-${beatKey}` || isPersistedInspCopied;
              const isCopiedStartFrame = copiedIndex === `start-frame-${beatKey}`;
              const isCopiedText = copiedIndex === `text-${beatKey}`;
              const isRewritingThis = rewritingBeatKey === persistentKey;
              const canUndoThis = Boolean(rewriteUndoMap[persistentKey]);
              const thisRewriteSuccess =
                rewriteSuccess?.beatKey === persistentKey ? rewriteSuccess.message : null;

              return (
                <div
                  id="desktop-beat-inspector"
                  className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden shadow-xl"
                >
                  {/* Clean Inspector Header */}
                  <div className="px-5 py-3.5 bg-[#161614] border-b border-white/10 flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span
                        className={`font-display text-sm font-semibold whitespace-nowrap ${
                          isVideoMode ? 'text-amber-300' : 'text-white'
                        }`}
                      >
                        Beat {String(inspBeat.beatIndex).padStart(2, '0')}
                      </span>
                      <span className="text-white/25" aria-hidden="true">·</span>
                      <span className="font-display text-sm font-medium text-[#E6E6E1] truncate">
                        Scene {inspRoman}
                      </span>
                      <span className="font-mono text-xs text-[#8C8C86] tabular-nums">
                        ({currentFlatIndex + 1}/{flatBeatRefs.length})
                      </span>
                      {copiedBeatsCount > 0 && (
                        <span
                          className="font-mono text-xs text-emerald-400/90 tabular-nums whitespace-nowrap"
                          title="Total beats copied in this storyboard"
                        >
                          · {copiedBeatsCount} copied
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={!prevFlatPair}
                        onClick={() => prevFlatPair && focusBeatTarget(prevFlatPair, false)}
                        className="p-1.5 bg-[#1E1E1C] hover:bg-[#282825] border border-white/15 rounded-[3px] text-[#C4C4BE] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                        title="Previous Beat"
                        aria-label="Previous beat"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={!nextFlatPair}
                        onClick={() => nextFlatPair && focusBeatTarget(nextFlatPair, false)}
                        className="p-1.5 bg-[#1E1E1C] hover:bg-[#282825] border border-white/15 rounded-[3px] text-[#C4C4BE] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                        title="Next Beat"
                        aria-label="Next beat"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Unboxed Camera Metadata Line */}
                  <div className="px-5 py-2.5 bg-[#0E0E0D] border-b border-white/10 flex items-center justify-between gap-3 text-xs">
                    <span className="font-narrative text-[#B8B8B2] truncate">
                      {[inspBeat.shotType, inspBeat.cameraAngle, inspBeat.cameraMovement]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span className="font-mono text-emerald-400/90 tabular-nums shrink-0">
                      ~{isI2VWorkflow ? resolveI2VClipSeconds(inspBeat, inspScene) : inspBeat.estimatedSeconds}s
                    </span>
                  </div>

                  {/* Inspector Body */}
                  <div className="p-5 space-y-5 max-h-[calc(100vh-12rem)] overflow-y-auto">
                    {clipboardError && (
                      <div
                        role="alert"
                        className="p-3 bg-red-950/35 border border-red-700/60 rounded-[3px] text-xs text-red-200 flex items-start gap-2"
                      >
                        <AlertCircle size={14} className="text-red-400 shrink-0 mt-0.5" />
                        <span>{clipboardError}</span>
                      </div>
                    )}

                    {/* Spoken Phrase */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-display text-xs text-[#9C9C96] font-medium">
                          Spoken Phrase
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(inspBeat.textSpan, `text-${beatKey}`)}
                          className="font-display text-xs text-[#9C9C96] hover:text-white inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          {isCopiedText ? (
                            <>
                              <Check size={11} className="text-emerald-400 shrink-0" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={11} className="shrink-0" />
                              <span>Copy Phrase</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="p-3 bg-[#0C0C0B] border border-white/10 rounded-[3px] text-sm text-[#F5F5F0] italic leading-relaxed">
                        {inspBeat.textSpan && inspBeat.textSpan.trim().length > 0 ? (
                          <>&ldquo;{inspBeat.textSpan}&rdquo;</>
                        ) : (
                          <span className="not-italic font-mono text-xs text-amber-400">
                            [Silent Beat]
                          </span>
                        )}
                      </div>
                      {inspPaceWarning?.isTight && (
                        <div
                          id="desktop-voiceover-pace-warning"
                          role="status"
                          className="p-2.5 bg-amber-950/35 border border-amber-700/50 rounded-[3px] text-xs text-amber-200 flex items-start gap-2"
                        >
                          <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                          <span>{inspPaceWarning.message}</span>
                        </div>
                      )}
                    </div>

                    {inspBeat.visualSoundEffect && (
                      <div className="p-3 bg-[#171510] border border-amber-700/40 rounded-[3px] flex items-center gap-2">
                        <Zap size={14} className="text-amber-400 shrink-0" />
                        <div>
                          <span className="font-display text-[11px] text-amber-300 block">
                            Visual Sound Effect
                          </span>
                          <span className="text-xs font-bold text-amber-100">
                            {inspBeat.visualSoundEffect}
                          </span>
                        </div>
                      </div>
                    )}

                    {inspBeat.overlayText && (
                      <div className="p-3 bg-[#15140F] border border-amber-700/40 rounded-[3px] flex items-center justify-between gap-2">
                        <span className="font-display text-xs text-amber-300">
                          Editor Overlay Text
                        </span>
                        <span className="text-xs font-mono text-white">{inspBeat.overlayText}</span>
                      </div>
                    )}

                    {/* Beat Prompt (or Flow I2V Start Frame + Motion Pair) */}
                    <div className="space-y-3.5">
                      {isI2VWorkflow && i2vPair ? (
                        <>
                          {/* 1. Start Frame Prompt */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display text-xs font-medium text-white">
                                1. Start Frame
                              </span>
                              <button
                                type="button"
                                id="desktop-copy-start-frame-btn"
                                onClick={() => copyToClipboard(i2vPair.startFramePrompt, `start-frame-${beatKey}`)}
                                className="font-display text-xs px-2.5 py-1.5 bg-[#1E1E1C] hover:bg-[#282825] text-white border border-white/15 rounded-[3px] transition-colors flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                {isCopiedStartFrame ? (
                                  <>
                                    <Check size={12} className="text-emerald-400 shrink-0" />
                                    <span className="text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} className="shrink-0" />
                                    <span>Copy Start Frame</span>
                                  </>
                                )}
                              </button>
                            </div>
                            {isRewritingThis ? (
                              <div
                                aria-busy="true"
                                aria-label="Rewriting beat prompt"
                                className="p-3.5 bg-[#0C0C0B] border border-white/15 rounded-[3px] space-y-2 animate-pulse"
                              >
                                <div className="h-3 w-5/6 bg-white/10 rounded-[2px]" />
                                <div className="h-3 w-full bg-white/10 rounded-[2px]" />
                              </div>
                            ) : (
                              <div className="text-xs leading-relaxed p-3.5 bg-[#0C0C0B] border border-white/15 text-[#E8E8E2] rounded-[3px] font-mono selection:bg-white selection:text-black">
                                {i2vPair.startFramePrompt}
                              </div>
                            )}
                          </div>

                          {/* 2. Flow I2V Motion Prompt */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display text-xs font-medium text-amber-300">
                                2. Flow Motion
                              </span>
                              <button
                                type="button"
                                id="desktop-copy-prompt-btn"
                                onClick={() =>
                                  handleCopyBeatPrompt(
                                    activePromptText,
                                    inspScene.index,
                                    inspBeat.beatIndex,
                                    false,
                                    false
                                  )
                                }
                                className="font-display text-xs px-2.5 py-1.5 bg-[#1E1E1C] hover:bg-[#282825] text-white border border-amber-700/50 rounded-[3px] transition-colors flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                {isCopiedPrompt ? (
                                  <>
                                    <Check size={12} className="text-emerald-400 shrink-0" />
                                    <span className="text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} className="shrink-0" />
                                    <span>Copy Motion</span>
                                  </>
                                )}
                              </button>
                            </div>
                            {isRewritingThis ? (
                              <div
                                aria-busy="true"
                                aria-label="Rewriting beat prompt"
                                className="p-3.5 bg-[#0C0C0B] border border-amber-700/40 rounded-[3px] space-y-2 animate-pulse"
                              >
                                <div className="h-3 w-5/6 bg-white/10 rounded-[2px]" />
                                <div className="h-3 w-2/3 bg-white/10 rounded-[2px]" />
                              </div>
                            ) : (
                              <div className="text-xs leading-relaxed p-3.5 bg-[#0C0C0B] border border-amber-700/40 text-[#F0EFEA] rounded-[3px] font-mono selection:bg-white selection:text-black">
                                {activePromptText}
                              </div>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-display text-xs font-medium ${isVideoMode ? 'text-amber-300' : 'text-white'}`}>
                              {isVideoMode ? 'Video Beat Prompt' : 'Structured Image Prompt'}
                            </span>
                            <button
                              type="button"
                              id="desktop-copy-prompt-btn"
                              onClick={() =>
                                handleCopyBeatPrompt(
                                  activePromptText,
                                  inspScene.index,
                                  inspBeat.beatIndex,
                                  false,
                                  false
                                )
                              }
                              className="font-display text-xs px-2.5 py-1.5 bg-[#1E1E1C] hover:bg-[#282825] text-white border border-white/15 rounded-[3px] transition-colors flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {isCopiedPrompt ? (
                                <>
                                  <Check size={12} className="text-emerald-400 shrink-0" />
                                  <span className="text-emerald-400">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={12} className="shrink-0" />
                                  <span>{isVideoMode ? 'Copy Video Prompt' : 'Copy Prompt'}</span>
                                </>
                              )}
                            </button>
                          </div>

                          {isRewritingThis ? (
                            <div
                              aria-busy="true"
                              aria-label="Rewriting beat prompt"
                              className="p-3.5 bg-[#0C0C0B] border border-white/15 rounded-[3px] space-y-2 animate-pulse"
                            >
                              <div className="h-3 w-5/6 bg-white/10 rounded-[2px]" />
                              <div className="h-3 w-full bg-white/10 rounded-[2px]" />
                              <div className="h-3 w-4/5 bg-white/10 rounded-[2px]" />
                              <div className="h-3 w-2/3 bg-white/10 rounded-[2px]" />
                            </div>
                          ) : (
                            <div
                              className={`text-xs leading-relaxed p-3.5 border rounded-[3px] font-mono selection:bg-white selection:text-black ${
                                isVideoMode
                                  ? 'bg-[#0C0C0B] border-amber-700/40 text-[#F0EFEA]'
                                  : 'bg-[#0C0C0B] border-white/15 text-[#E8E8E2]'
                              }`}
                            >
                              {activePromptText}
                            </div>
                          )}
                        </>
                      )}

                      {/* Primary Action Bar: Quick Rewrite + Undo + Cross-Scene Copy & Next Beat */}
                      <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            id="desktop-quick-rewrite-toggle-btn"
                            onClick={() => {
                              setIsDesktopRewriteOpen((prev) => !prev);
                              setRewriteError(null);
                            }}
                            disabled={Boolean(rewritingBeatKey)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-display font-medium bg-[#1B1B19] hover:bg-[#252522] text-[#E5E5DF] border border-white/15 rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                          >
                            <RefreshCw size={12} className={isRewritingThis ? 'animate-spin shrink-0' : 'shrink-0'} />
                            <span>Quick Rewrite</span>
                          </button>

                          {canUndoThis && (
                            <button
                              type="button"
                              id="desktop-undo-rewrite-btn"
                              onClick={() => handleUndoRewrite(inspScene.index, inspBeat.beatIndex)}
                              disabled={Boolean(rewritingBeatKey)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-display font-medium text-[#C4C4BE] hover:text-white hover:bg-white/10 border border-white/10 rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                            >
                              <RotateCcw size={12} className="shrink-0" />
                              <span>Undo Rewrite</span>
                            </button>
                          )}
                        </div>

                        {nextFlatPair && (
                          <button
                            type="button"
                            id="desktop-copy-next-beat-btn"
                            onClick={() =>
                              handleCopyBeatPrompt(
                                activePromptText,
                                inspScene.index,
                                inspBeat.beatIndex,
                                true,
                                false
                              )
                            }
                            className={`font-display text-xs px-3 py-1.5 rounded-[3px] transition-colors inline-flex items-center gap-1.5 font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                              isVideoMode
                                ? 'bg-amber-400 text-black hover:bg-amber-300'
                                : 'bg-white text-black hover:bg-[#EAEAE5]'
                            }`}
                          >
                            <Copy size={12} className="text-black shrink-0" />
                            <span>{isI2VWorkflow ? 'Copy Motion & Next' : 'Copy & Next Beat'}</span>
                            <ChevronRight size={13} className="text-black shrink-0" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between text-[11px] font-mono text-[#767670] pt-1 border-t border-white/[0.06]">
                        <span>Shortcuts: J/K step · C copy &amp; next</span>
                        <span>{copiedBeatsCount}/{totalBeatsCount} done</span>
                      </div>

                      {thisRewriteSuccess && (
                        <p className="text-xs text-emerald-400 font-narrative">
                          {thisRewriteSuccess}
                        </p>
                      )}

                      {isDesktopRewriteOpen && (
                        <div
                          id="desktop-quick-rewrite-panel"
                          className="p-3.5 bg-[#0E0E0D] border border-white/15 rounded-[3px] space-y-3"
                        >
                          <div className="space-y-1.5">
                            <label
                              htmlFor="desktop-beat-rewrite-input"
                              className="block font-display text-xs font-medium text-white"
                            >
                              Rewrite Instruction
                            </label>
                            <input
                              type="text"
                              id="desktop-beat-rewrite-input"
                              value={rewriteInstruction}
                              onChange={(e) => setRewriteInstruction(e.target.value)}
                              disabled={isRewritingThis}
                              placeholder="e.g. tighter close-up on hands, warmer lamp glow"
                              className="w-full px-3 py-2 bg-[#141412] text-[#F5F5F0] placeholder:text-[#666660] border border-white/15 rounded-[3px] text-xs focus:outline-none focus:border-white"
                            />
                          </div>

                          {rewriteError && (
                            <div
                              role="alert"
                              className="p-2.5 bg-red-950/35 border border-red-700/60 rounded-[3px] text-xs text-red-200 flex items-center justify-between gap-2"
                            >
                              <span>{rewriteError}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleRewriteBeat(inspScene.index, inspBeat.beatIndex, rewriteInstruction)
                                }
                                disabled={isRewritingThis}
                                className="px-2.5 py-1 bg-white text-black font-display font-semibold rounded-[3px] text-[11px] shrink-0 cursor-pointer"
                              >
                                Retry
                              </button>
                            </div>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={handleCancelRewrite}
                              className="px-3 py-1.5 text-xs font-display text-[#C4C4BE] hover:text-white bg-[#1B1B19] border border-white/15 rounded-[3px] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              id="desktop-submit-rewrite-btn"
                              onClick={async () => {
                                const ok = await handleRewriteBeat(
                                  inspScene.index,
                                  inspBeat.beatIndex,
                                  rewriteInstruction
                                );
                                if (ok) setIsDesktopRewriteOpen(false);
                              }}
                              disabled={Boolean(rewritingBeatKey)}
                              className="px-3.5 py-1.5 text-xs font-display font-semibold bg-white text-black hover:bg-[#EAEAE6] rounded-[3px] cursor-pointer disabled:opacity-40"
                            >
                              {isRewritingThis ? 'Rewriting Beat...' : 'Rewrite Beat'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="bg-[#121211] border border-white/15 rounded-[3px] p-6 text-center text-sm text-[#8C8C86]">
              {isGeneratingMore && normalizedScenes.length === 0
                ? 'Story Bible locked. Streaming Scene 1...'
                : 'Select a beat to inspect.'}
            </div>
          )}
        </aside>
      </div>

      {/* Mobile & Tablet Beat Expansion Bottom Sheet (< lg) */}
      {(() => {
        const activeSheetSceneIndex = liveMobilePair?.scene.index ?? mobileActiveBeat?.sceneIndex ?? 1;
        const activeSheetBeat = liveMobilePair?.beat ?? mobileActiveBeat?.beat ?? null;
        const activeSheetScene = liveMobilePair?.scene;
        const sheetBeatKey = activeSheetBeat
          ? buildBeatCopyKey(activeSheetSceneIndex, activeSheetBeat.beatIndex)
          : '';
        const sheetCompiledPrompt = activeSheetBeat
          ? compiledPromptByKey.get(sheetBeatKey) || ''
          : '';

        return (
          <BeatBottomSheet
            isOpen={Boolean(mobileActiveBeat)}
            onClose={() => setMobileActiveBeat(null)}
            sceneIndex={activeSheetSceneIndex}
            sceneRoman={toRomanNumeral(activeSheetSceneIndex)}
            scene={activeSheetScene}
            beat={activeSheetBeat}
            allBeatsInScene={activeSheetScene?.beats ?? mobileActiveBeat?.allBeats ?? []}
            globalBeatIndex={mobileFlatIndex >= 0 ? mobileFlatIndex : undefined}
            totalGlobalBeats={flatBeatRefs.length}
            hasPrevGlobal={Boolean(mobilePrevPair)}
            hasNextGlobal={Boolean(mobileNextPair)}
            onPrevGlobal={() => mobilePrevPair && focusBeatTarget(mobilePrevPair, true)}
            onNextGlobal={() => mobileNextPair && focusBeatTarget(mobileNextPair, true)}
            copiedIndex={copiedIndex}
            isPersistedCopied={
              Boolean(activeSheetBeat) &&
              isBeatCopiedMatch(
                copiedBeatHashes,
                activeSheetSceneIndex,
                activeSheetBeat!.beatIndex,
                sheetCompiledPrompt
              )
            }
            clipboardError={clipboardError}
            onCopy={copyToClipboard}
            onCopyBeatPrompt={(promptText, sIdx, bIdx, advanceNext) =>
              handleCopyBeatPrompt(promptText, sIdx, bIdx, advanceNext, true)
            }
            generationMode={result.generationMode || 'image'}
            videoWorkflow={result.videoWorkflow || 'standard'}
            videoVoiceoverAudio={includeVoiceoverAudio}
            styleProfile={result.styleProfile}
            format={format}
            targetVideoDuration={result.targetVideoDuration}
            onRewriteBeat={handleRewriteBeat}
            onCancelRewrite={handleCancelRewrite}
            onUndoRewrite={handleUndoRewrite}
            canUndoRewrite={Boolean(sheetBeatKey && rewriteUndoMap[sheetBeatKey])}
            isRewritingAny={Boolean(rewritingBeatKey)}
            isRewritingThisBeat={Boolean(sheetBeatKey && rewritingBeatKey === sheetBeatKey)}
            rewriteInstruction={rewriteInstruction}
            onRewriteInstructionChange={setRewriteInstruction}
            rewriteError={rewriteError}
            rewriteSuccessMessage={
              rewriteSuccess?.beatKey === sheetBeatKey ? rewriteSuccess.message : null
            }
          />
        );
      })()}

      {/* Style & Continuity Modal */}
      {createPortal(
        <AnimatePresence>
          {isStyleModalOpen && (
            <motion.div
              key="style-continuity-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
              onClick={(e) => {
                if (e.target === e.currentTarget) setIsStyleModalOpen(false);
              }}
            >
              <motion.div
                ref={styleModalRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label="Visual Style and Character Continuity"
                initial={{ scale: 0.98, opacity: 0, y: 8 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.98, opacity: 0, y: 8 }}
                transition={{ type: 'spring', damping: 26, stiffness: 300 }}
                className="w-full max-w-3xl max-h-[88vh] bg-[#121210] border border-white/20 rounded-[4px] shadow-2xl flex flex-col overflow-hidden text-[#F5F5F0] focus:outline-none"
              >
                <div className="flex items-center justify-between px-5 py-3.5 bg-[#161614] border-b border-white/10 shrink-0">
                  <div className="flex items-center gap-2.5">
                    <Layers size={16} className="text-white" />
                    <h2 className="font-display text-base font-medium text-white">
                      Style Profile &amp; Continuity Sheets
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsStyleModalOpen(false)}
                    className="p-1.5 text-[#9C9C96] hover:text-white hover:bg-white/10 rounded-[3px] transition-colors cursor-pointer"
                    aria-label="Close style and cast sheets"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="p-5 overflow-y-auto">
                  <StyleAndCharactersSection
                    styleProfile={result.styleProfile}
                    characterSheet={result.characterSheet}
                    locationSheet={result.locationSheet}
                    copiedIndex={copiedIndex}
                    onCopy={copyToClipboard}
                    onOpenReferencePacket={(section = 'characters') => {
                      setIsStyleModalOpen(false);
                      setRefModalSection(section);
                      setIsRefModalOpen(true);
                    }}
                  />
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Multi-Angle Character & Location Master Reference Modal */}
      <CharacterReferenceModal
        isOpen={isRefModalOpen}
        onClose={() => setIsRefModalOpen(false)}
        characterSheet={cleanedCharacterSheet}
        locationSheet={cleanedLocationSheet}
        initialSection={refModalSection}
        styleProfile={result.styleProfile}
        format={format}
      />

      {/* Series Continuity Roadmap Modal */}
      <SeriesRoadmapModal
        isOpen={isRoadmapModalOpen}
        onClose={() => setIsRoadmapModalOpen(false)}
        seriesTitle={result.title || 'Series Roadmap'}
        roadmap={result.seriesRoadmap}
        onSelectEpisodeForGeneration={handleSelectEpisodeForDraft}
        onSaveContinuity={handleManualSaveContinuity}
        isSaved={isContinuitySaved}
      />
    </div>
  );
}
