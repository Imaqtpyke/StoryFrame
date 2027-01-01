import React, { useState, useEffect, useRef, useMemo } from 'react';
import { StoryGenerationResult, StoryFormat, Beat, Scene } from '../types';
import BeatBottomSheet from './BeatBottomSheet';
import {
  buildCopyAllPromptsText,
  buildCopyCleanPromptsText,
  buildMarkdownExportFilename,
  generateProductionMarkdown,
  getDisplayPromptForBeat,
  resolveBeatClipSeconds,
} from '../services/markdownExport';
import { formatAttachReferencesLine } from '../services/storyReferences';
import {
  getPreviewText,
  normalizeDisplaySheet,
  toRomanNumeral,
} from './results/resultsFormatters';
import {
  calculatePacing,
  evaluateVideoClipVoiceoverPace,
} from '../services/timelineExport';
import {
  Copy,
  Check,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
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
import { polishFlaggedImageStoryboard } from '../services/imageStoryboardPipeline';
import { polishFlaggedVideoStoryboard } from '../services/videoStoryboardPipeline';
import { copyTextToClipboard } from '../utils/clipboard';
import { IDB_HYDRATED_EVENT } from '../services/indexedDbStore';
import { ResultsExportStrip } from './results/ResultsExportStrip';
import { ResultsScriptPanel } from './results/ResultsScriptPanel';
import { ResultsSceneJumpStrip } from './results/ResultsSceneJumpStrip';
import { MasterReferenceSheetsPanel } from './results/MasterReferenceSheetsPanel';

interface ResultsViewProps {
  result: StoryGenerationResult;
  format: StoryFormat;
  platform: string;
  onBackToEdit: () => void;
  onReset: () => void;
  isGeneratingMore?: boolean;
  totalPlannedScenes?: number;
  generationStatusMessage?: string | null;
  onCancelGeneration?: () => void;
  onUpdateBeat?: (sceneIndex: number, beatIndex: number, updatedBeat: Beat) => void;
  onUpdateScenes?: (updatedScenes: Scene[]) => void;
  onOpenAssistant?: () => void;
}

export default function ResultsView({
  result,
  format,
  platform,
  onBackToEdit,
  onReset,
  isGeneratingMore = false,
  totalPlannedScenes,
  generationStatusMessage,
  onCancelGeneration,
  onUpdateBeat,
  onUpdateScenes,
  onOpenAssistant,
}: ResultsViewProps) {
  const { apiKey, modelQuality } = useApiKey();
  const [copiedIndex, setCopiedIndex] = useState<string | null>(null);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const uiTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const scheduleUiTimer = (fn: () => void, delayMs: number) => {
    const id = setTimeout(() => {
      uiTimersRef.current.delete(id);
      fn();
    }, delayMs);
    uiTimersRef.current.add(id);
    return id;
  };

  const storyFingerprint = useMemo(
    () => buildStoryFingerprint(result),
    [result.title, result.scenes, result.generationMode]
  );
  const storyFingerprintRef = useRef(storyFingerprint);
  storyFingerprintRef.current = storyFingerprint;

  const [copiedBeatHashes, setCopiedBeatHashes] = useState<Record<string, string>>(() =>
    loadCopiedBeatsMap(buildStoryFingerprint(result))
  );

  useEffect(() => {
    setCopiedBeatHashes(loadCopiedBeatsMap(storyFingerprint));
  }, [storyFingerprint]);

  useEffect(() => {
    const syncHydratedState = () => {
      setCopiedBeatHashes(loadCopiedBeatsMap(storyFingerprintRef.current));
    };
    window.addEventListener(IDB_HYDRATED_EVENT, syncHydratedState);
    return () => window.removeEventListener(IDB_HYDRATED_EVENT, syncHydratedState);
  }, []);

  // Single-Beat Quick Rewrite & 1-step Undo state
  const [rewritingBeatKey, setRewritingBeatKey] = useState<string | null>(null);
  const [rewriteUndoMap, setRewriteUndoMap] = useState<Record<string, Beat>>({});
  const [rewriteInstruction, setRewriteInstruction] = useState<string>('');
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const [rewriteSuccess, setRewriteSuccess] = useState<{ beatKey: string; message: string } | null>(null);

  // Batch Fix Flagged Beats state
  const [isFixingFlagged, setIsFixingFlagged] = useState(false);
  const [fixFlaggedStatus, setFixFlaggedStatus] = useState<string | null>(null);
  const [fixFlaggedFeedback, setFixFlaggedFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const fixFlaggedAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      fixFlaggedAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    fixFlaggedAbortRef.current?.abort();
    setIsFixingFlagged(false);
    setFixFlaggedStatus(null);
    setFixFlaggedFeedback(null);
  }, [storyFingerprint]);
  const [isDesktopRewriteOpen, setIsDesktopRewriteOpen] = useState<boolean>(false);
  const rewriteAbortRef = useRef<AbortController | null>(null);

  // Beat filter state
  const [beatFilter, setBeatFilter] = useState<'all' | 'uncopied' | 'flagged'>('all');

  // Mobile bottom sheet beat breakdown state (< lg)
  const [mobileActiveBeat, setMobileActiveBeat] = useState<{
    sceneIndex: number;
    sceneRoman: string;
    beat: Beat;
    allBeats: Beat[];
  } | null>(null);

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
    setBeatFilter('all');
  }, [storyFingerprint]);

  useEffect(() => {
    const timers = uiTimersRef.current;
    return () => {
      rewriteAbortRef.current?.abort();
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
    };
  }, []);

  const scenesList = useMemo(() => result.scenes || [], [result.scenes]);

  const [desktopSelection, setDesktopSelection] = useState<{ sceneIndex: number; beatIndex: number }>(() => {
    const firstScene = scenesList[0];
    const firstBeat = firstScene?.beats?.[0];
    return {
      sceneIndex: firstScene?.index ?? 1,
      beatIndex: firstBeat?.beatIndex ?? 1,
    };
  });

  const storySignatureRef = useRef<string>('');
  useEffect(() => {
    const firstScene = scenesList[0];
    const firstBeat = firstScene?.beats?.[0];
    if (!firstScene || !firstBeat) return;

    const currentSignature = `${result.title || ''}::${firstScene.narratorLine || ''}`;
    const hasCurrentSelection = scenesList.some(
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
  }, [result.title, scenesList, desktopSelection.sceneIndex, desktopSelection.beatIndex]);

  const [expandedScenes, setExpandedScenes] = useState<Record<number, boolean>>(() => {
    const initial: Record<number, boolean> = {};
    (result.scenes || []).forEach((s) => {
      initial[s.index] = true;
    });
    return initial;
  });

  const loadedStoryKeyRef = useRef<string>('');
  useEffect(() => {
    const firstNarration = scenesList[0]?.narratorLine || '';
    const nextKey = `${result.title || ''}::${firstNarration.slice(0, 60)}::${result.generationMode || 'image'}::${platform}`;
    if (loadedStoryKeyRef.current !== nextKey) {
      loadedStoryKeyRef.current = nextKey;
      const expanded: Record<number, boolean> = {};
      scenesList.forEach((s) => {
        expanded[s.index] = true;
      });
      setExpandedScenes(expanded);
    }
  }, [result.title, scenesList, result.generationMode, platform]);

  const formatSecondsToMinutes = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const secs = Math.round((seconds % 60) * 10) / 10;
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
    scenesList.forEach((s) => {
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

  const fullScript = scenesList.map((s) => s.narratorLine).join(' ');
  const totalBeatsCount = scenesList.reduce((acc, s) => acc + (s.beats?.length || 0), 0);

  const cleanedCharacterSheet = useMemo<Record<string, string>>(
    () => normalizeDisplaySheet(result.characterSheet),
    [result.characterSheet]
  );

  const characterEntries = Object.entries<string>(cleanedCharacterSheet);
  const isVideoMode = result.generationMode === 'video';
  const isI2VWorkflow = isVideoMode;
  const includeVoiceoverAudio = isVideoMode && Boolean(result.videoVoiceoverAudio);
  const isStoryboardFinished = !isGeneratingMore && scenesList.length > 0;

  const effectiveTotalDuration = useMemo(() => {
    const sum =
      Math.round(
        scenesList.reduce(
          (acc, s) =>
            acc + (isVideoMode ? result.targetVideoDuration || s.estimatedSeconds || 5 : s.estimatedSeconds || 0),
          0
        ) * 10
      ) / 10;
    return sum > 0 ? sum : result.totalDurationSeconds;
  }, [scenesList, result.totalDurationSeconds, isVideoMode, result.targetVideoDuration]);

  let accumulatedSeconds = 0;
  const sceneTimelineRanges = scenesList.map((scene) => {
    const sec = isVideoMode ? result.targetVideoDuration || scene.estimatedSeconds || 5 : scene.estimatedSeconds;
    const startSec = accumulatedSeconds;
    const endSec = Math.round((startSec + sec) * 10) / 10;
    accumulatedSeconds = endSec;
    return {
      sceneIndex: scene.index,
      estimatedSeconds: sec,
      startSec,
      endSec,
    };
  });

  const flatBeatRefs = useMemo(() => {
    const list: { scene: Scene; beat: Beat }[] = [];
    scenesList.forEach((scene) => {
      (scene.beats || []).forEach((beat) => {
        list.push({ scene, beat });
      });
    });
    return list;
  }, [scenesList]);

  const promptByKey = useMemo(() => {
    const map = new Map<string, { primaryPrompt: string; startFramePrompt?: string }>();
    flatBeatRefs.forEach(({ scene, beat }) => {
      map.set(buildBeatCopyKey(scene.index, beat.beatIndex), getDisplayPromptForBeat(beat, result));
    });
    return map;
  }, [flatBeatRefs, result]);

  const copiedBeatsCount = useMemo(() => {
    return countCopiedBeats(
      copiedBeatHashes,
      flatBeatRefs.map(({ scene, beat }) => ({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        promptText: promptByKey.get(buildBeatCopyKey(scene.index, beat.beatIndex))?.primaryPrompt || '',
      }))
    );
  }, [copiedBeatHashes, flatBeatRefs, promptByKey]);



  const uncopiedBeatsCount = Math.max(0, totalBeatsCount - copiedBeatsCount);

  const isBeatFlagged = (scene: Scene, beat: Beat): boolean => {
    if (beat.flaggedIssue && beat.flaggedIssue.trim()) return true;
    if (!includeVoiceoverAudio) return false;
    const clipSec = resolveBeatClipSeconds(beat, scene, result.targetVideoDuration);
    return evaluateVideoClipVoiceoverPace(beat.textSpan || '', clipSec).isTight;
  };

  const flaggedBeatsCount = useMemo(
    () => flatBeatRefs.filter(({ scene, beat }) => isBeatFlagged(scene, beat)).length,
    [flatBeatRefs, includeVoiceoverAudio, result.targetVideoDuration]
  );

  const issueFlaggedBeatsCount = useMemo(
    () => flatBeatRefs.filter(({ beat }) => Boolean(beat.flaggedIssue && beat.flaggedIssue.trim())).length,
    [flatBeatRefs]
  );

  const handleFixFlaggedBeats = async () => {
    if (isFixingFlagged || !onUpdateScenes || !result.storyBible || issueFlaggedBeatsCount === 0) return;
    if (!apiKey || !apiKey.trim()) {
      setFixFlaggedFeedback({
        kind: 'error',
        message: 'Add your Gemini API key in Settings before fixing flagged beats.',
      });
      return;
    }

    fixFlaggedAbortRef.current?.abort();
    const controller = new AbortController();
    fixFlaggedAbortRef.current = controller;
    const requestFingerprint = storyFingerprintRef.current;

    setIsFixingFlagged(true);
    setFixFlaggedFeedback(null);
    setFixFlaggedStatus(`Polishing ${issueFlaggedBeatsCount} flagged ${issueFlaggedBeatsCount === 1 ? 'beat' : 'beats'}...`);

    try {
      const polishResult =
        result.generationMode === 'video'
          ? await polishFlaggedVideoStoryboard({
              result,
              format,
              platform,
              apiKey,
              modelQuality,
              userSignal: controller.signal,
              onStatusMessage: (msg) => setFixFlaggedStatus(msg),
            })
          : await polishFlaggedImageStoryboard({
              result,
              format,
              platform,
              apiKey,
              modelQuality,
              userSignal: controller.signal,
              onStatusMessage: (msg) => setFixFlaggedStatus(msg),
            });

      if (
        controller.signal.aborted ||
        fixFlaggedAbortRef.current !== controller ||
        storyFingerprintRef.current !== requestFingerprint
      ) {
        return;
      }

      onUpdateScenes(polishResult.scenes);

      const resolvedCount = Math.max(0, polishResult.beforeBeatCount - polishResult.afterBeatCount);
      const message =
        polishResult.beforeBeatCount === 0
          ? 'All stale beat notes were cleared.'
          : polishResult.afterBeatCount === 0
            ? `Resolved all ${polishResult.beforeBeatCount} flagged ${polishResult.beforeBeatCount === 1 ? 'beat' : 'beats'}.`
            : resolvedCount > 0
              ? `Fixed ${resolvedCount} of ${polishResult.beforeBeatCount} flagged beats. ${polishResult.afterBeatCount} still need review.`
              : `No flags could be cleared automatically. ${polishResult.afterBeatCount} still need review.`;

      setFixFlaggedFeedback({ kind: 'success', message });
      scheduleUiTimer(() => {
        setFixFlaggedFeedback((curr) => (curr?.kind === 'success' ? null : curr));
      }, 6000);
    } catch (err: unknown) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'AbortError' || controller.signal.aborted) return;
      console.error('Fix Flagged Beats failed:', err);
      const rawMessage = err instanceof Error ? err.message : '';
      const friendly =
        rawMessage && /story bible/i.test(rawMessage)
          ? rawMessage
          : 'Could not fix flagged beats right now. Your existing prompts were kept unchanged.';
      setFixFlaggedFeedback({ kind: 'error', message: friendly });
    } finally {
      if (fixFlaggedAbortRef.current === controller) {
        setIsFixingFlagged(false);
        setFixFlaggedStatus(null);
      }
    }
  };

  const defaultMarkdownFilename = useMemo(
    () =>
      buildMarkdownExportFilename({
        title: result.title,
        fallbackText: scenesList[0]?.narratorLine,
        format,
        platform,
        generationMode: result.generationMode,
      }),
    [result.title, result.generationMode, scenesList, format, platform]
  );

  const [customFilenameDraft, setCustomFilenameDraft] = useState<string>('');
  const exportFilenameInput =
    customFilenameDraft.length > 0
      ? customFilenameDraft
      : defaultMarkdownFilename.replace(/\.md$/i, '');

  useEffect(() => {
    setCustomFilenameDraft('');
  }, [storyFingerprint, defaultMarkdownFilename]);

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
    isMobileSource = false
  ): Promise<boolean> => {
    const uiKey = `prompt-scene-${sceneIdx}-beat-${beatIdx}`;
    const ok = await copyToClipboard(compiledPrompt, uiKey);
    if (!ok) return false;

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
      ? promptByKey.get(buildBeatCopyKey(activeInspectorPair.scene.index, activeInspectorPair.beat.beatIndex))
          ?.primaryPrompt || ''
      : '',
    disabled: Boolean(mobileActiveBeat) || flatBeatRefs.length === 0,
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
      setRewriteError('Add your Gemini API key in Model & API Settings before rewriting a beat.');
      return false;
    }

    const sceneObj = scenesList.find((s) => s.index === sceneIndex);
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
        modelQuality,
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
    } catch (err: unknown) {
      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : '';
      if (
        errName === 'AbortError' ||
        controller.signal.aborted ||
        rewriteAbortRef.current !== controller
      ) {
        return false;
      }
      setRewriteError(errMsg || 'Unable to rewrite this beat right now. Try again.');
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
    void copyToClipboard(buildCopyAllPromptsText(result), 'all-prompts');
  };

  const handleCopyCleanPrompts = () => {
    void copyToClipboard(buildCopyCleanPromptsText(result), 'clean-prompts');
  };

  const handleCopyCleanScript = () => {
    void copyToClipboard(fullScript, 'clean-script');
  };

  const buildMarkdownFilename = (): string => {
    return buildMarkdownExportFilename({
      title: result.title,
      fallbackText: scenesList[0]?.narratorLine,
      format,
      platform,
      generationMode: result.generationMode,
      customName: customFilenameDraft || undefined,
    });
  };

  const downloadMarkdownExport = () => {
    const md = generateProductionMarkdown(result, format, platform);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.href = url;
    downloadAnchor.download = buildMarkdownFilename();
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    scheduleUiTimer(() => URL.revokeObjectURL(url), 1000);
  };

  const allExpanded =
    scenesList.length > 0 &&
    scenesList.every((s) => expandedScenes[s.index] ?? true);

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
            {scenesList.length} {scenesList.length === 1 ? 'Scene' : 'Scenes'} · {totalBeatsCount}{' '}
            {totalBeatsCount === 1 ? 'Beat' : 'Beats'} · ~{formatSecondsToMinutes(effectiveTotalDuration)} · {platform}
            {isVideoMode
              ? isI2VWorkflow
                ? ` · ${result.targetVideoDuration || 5}s Flow I2V`
                : ` · ${result.targetVideoDuration || 5}s Video`
              : ' · Image'}
            {result.resolvedArchetype
              ? ` · ${
                  result.resolvedArchetype === 'what_if_speculative'
                    ? 'What-If'
                    : result.resolvedArchetype === 'science_anatomy_explainer'
                      ? 'Science'
                      : result.resolvedArchetype === 'listicle_fact_shorts'
                        ? 'Faceless Facts'
                        : result.resolvedArchetype === 'historical_documentary'
                          ? 'Historical'
                          : result.resolvedArchetype === 'mystery_thriller'
                            ? 'Mystery'
                            : 'Narrative'
                }`
              : ''}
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

          <button
            type="button"
            id="batch-copy-clean-prompts-btn"
            onClick={handleCopyCleanPrompts}
            title="Copy raw prompt text only (one per line, no headers or metadata)"
            className="flex-1 sm:flex-initial inline-flex items-center justify-center px-2.5 sm:px-3 py-2 bg-[#161614] hover:bg-[#20201e] text-[#D4D4CE] hover:text-white border border-white/15 text-[11px] sm:text-xs font-display transition-colors rounded-[3px] whitespace-nowrap cursor-pointer"
          >
            {copiedIndex === 'clean-prompts' ? (
              <>
                <Check size={12} className="mr-1 sm:mr-1.5 text-emerald-400 shrink-0" />
                <span className="sm:hidden">Copied</span>
                <span className="hidden sm:inline">Copied Clean</span>
              </>
            ) : (
              <>
                <Copy size={12} className="mr-1 sm:mr-1.5 text-[#A0A09A] shrink-0" />
                <span className="sm:hidden">Clean</span>
                <span className="hidden sm:inline">Copy Clean Prompts</span>
              </>
            )}
          </button>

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

      {/* Live Progressive Scene-by-Scene Streaming Banner */}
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
                {scenesList.length > 0
                  ? `Step 3: Writing Scene ${scenesList[scenesList.length - 1].index}${totalPlannedScenes && totalPlannedScenes > 0 ? ` of ${totalPlannedScenes}` : ''} (${totalBeatsCount} ${totalBeatsCount === 1 ? 'Beat' : 'Beats'} Ready)`
                  : 'Step 2: Story Bible Locked - Preparing Scene 1'}
              </div>
              <p className="text-xs text-[#A0A09A] truncate">
                {generationStatusMessage ||
                  result.progress?.stageLabel ||
                  'Completed scenes appear below as each batch finishes.'}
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

      {/* Quiet Scene Jump Strip */}
      <ResultsSceneJumpStrip
        ranges={sceneTimelineRanges}
        toRomanNumeral={toRomanNumeral}
        formatTimecode={formatTimecode}
        onJumpToScene={scrollToScene}
      />

      {/* Main 2-Column Workspace on Desktop: Left Scenes (7/12) + Right Sticky Beat Inspector (5/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          {(isGeneratingMore || scenesList.length === 0) && (result.styleProfile || characterEntries.length > 0) && (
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="space-y-0.5">
                    <span className="text-[#8C8C86] font-display block">
                      Art Style
                    </span>
                    <p className="text-[#E6E6E1] line-clamp-2">{result.styleProfile.artStyle}</p>
                  </div>
                  {result.styleProfile.era && (
                    <div className="space-y-0.5">
                      <span className="text-[#8C8C86] font-display block">
                        Era
                      </span>
                      <p className="text-[#E6E6E1] line-clamp-2">{result.styleProfile.era}</p>
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <span className="text-[#8C8C86] font-display block">
                      Setting
                    </span>
                    <p className="text-[#E6E6E1] line-clamp-2">
                      {result.styleProfile.setting || result.styleProfile.eraAndSetting}
                    </p>
                  </div>
                </div>
              )}

              {characterEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 border-t border-white/[0.07] text-xs font-mono text-[#B8B8B2]">
                  {characterEntries.map(([name], idx) => (
                    <React.Fragment key={name}>
                      {idx > 0 && <span className="text-white/20" aria-hidden="true">·</span>}
                      <span>{name}</span>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          )}

          {scenesList.length === 0 && isGeneratingMore && (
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
                Your Story Bible is locked above. Visual prompts will appear here as each batch completes.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="h-24 bg-[#161614] border border-white/10 rounded-[3px] animate-pulse" />
                <div className="h-24 bg-[#161614] border border-white/10 rounded-[3px] animate-pulse" />
              </div>
            </div>
          )}

          {result.storyBible && (
            <MasterReferenceSheetsPanel
              bible={result.storyBible}
              format={format}
              styleProfile={result.styleProfile}
              copiedIndex={copiedIndex}
              onCopy={copyToClipboard}
            />
          )}

          {flatBeatRefs.length > 0 && (
            <div
              id="beat-progress-filter-bar"
              className="flex items-center justify-between gap-2 flex-wrap px-3.5 py-2.5 bg-[#121211] border border-white/10 rounded-[3px]"
            >
              <div className="flex items-center gap-1.5 flex-wrap">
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
                {flaggedBeatsCount > 0 && (
                  <button
                    type="button"
                    id="beat-filter-flagged-btn"
                    onClick={() => setBeatFilter('flagged')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-display rounded-[3px] transition-colors cursor-pointer ${
                      beatFilter === 'flagged'
                        ? 'bg-amber-400 text-black font-semibold'
                        : 'text-amber-300 hover:text-amber-200 bg-amber-950/30 border border-amber-500/35'
                    }`}
                  >
                    <AlertTriangle size={11} />
                    <span>Flagged ({flaggedBeatsCount})</span>
                  </button>
                )}
              </div>

              {isStoryboardFinished && (
                <div className="flex items-center gap-2 flex-wrap">
                  {issueFlaggedBeatsCount > 0 && Boolean(result.storyBible) && Boolean(onUpdateScenes) && (
                    <button
                      type="button"
                      id="fix-flagged-beats-btn"
                      onClick={() => void handleFixFlaggedBeats()}
                      disabled={isFixingFlagged}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-display font-medium rounded-[3px] text-amber-200 hover:text-black bg-amber-950/40 hover:bg-amber-400 border border-amber-500/45 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                      title="Ask the currently selected Gemini model to rewrite only the beats with flagged continuity notes"
                    >
                      <RefreshCw size={11} className={isFixingFlagged ? 'animate-spin shrink-0' : 'shrink-0'} />
                      <span>
                        {isFixingFlagged
                          ? 'Fixing Flagged Beats...'
                          : `Fix Flagged Beats (${issueFlaggedBeatsCount})`}
                      </span>
                    </button>
                  )}
                  <span
                    id="offline-prompt-health-status"
                    className={`inline-flex items-center gap-1 text-[11px] font-mono ${
                      flaggedBeatsCount > 0 ? 'text-amber-300' : 'text-emerald-400'
                    }`}
                    title="Checked locally with zero Gemini API calls"
                  >
                    {flaggedBeatsCount > 0 ? (
                      <span>{flaggedBeatsCount} {flaggedBeatsCount === 1 ? 'beat' : 'beats'} to review</span>
                    ) : (
                      <>
                        <Check size={11} />
                        <span>All beats ready</span>
                      </>
                    )}
                  </span>
                </div>
              )}
            </div>
          )}

          {isStoryboardFinished && (isFixingFlagged && fixFlaggedStatus || fixFlaggedFeedback) && (
            <div
              id="fix-flagged-feedback"
              role={fixFlaggedFeedback?.kind === 'error' ? 'alert' : 'status'}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[3px] border text-xs font-display ${
                fixFlaggedFeedback?.kind === 'error'
                  ? 'bg-red-950/35 border-red-500/40 text-red-200'
                  : isFixingFlagged
                    ? 'bg-amber-950/25 border-amber-500/35 text-amber-200'
                    : 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
              }`}
            >
              <span>
                {isFixingFlagged
                  ? fixFlaggedStatus || 'Fixing flagged beats...'
                  : fixFlaggedFeedback?.message}
              </span>
              {fixFlaggedFeedback?.kind === 'error' && issueFlaggedBeatsCount > 0 && !isFixingFlagged && (
                <button
                  type="button"
                  onClick={() => void handleFixFlaggedBeats()}
                  className="px-2.5 py-1 text-xs font-display font-medium bg-[#1f1f1d] hover:bg-[#2a2a27] text-white border border-white/20 rounded-[3px] transition-colors shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          <div className="space-y-6" id="scene-cards-container">
            {(() => {
              const sceneBeatFilterMatchCount = scenesList.reduce((acc, scene) => {
                const matching = (scene.beats || []).filter((beat) => {
                  const key = buildBeatCopyKey(scene.index, beat.beatIndex);
                  if (beatFilter === 'uncopied') {
                    const p = promptByKey.get(key)?.primaryPrompt || '';
                    return !isBeatCopiedMatch(copiedBeatHashes, scene.index, beat.beatIndex, p);
                  }
                  if (beatFilter === 'flagged') {
                    return isBeatFlagged(scene, beat);
                  }
                  return true;
                });
                return acc + matching.length;
              }, 0);

              if (beatFilter !== 'all' && flatBeatRefs.length > 0 && sceneBeatFilterMatchCount === 0) {
                return (
                  <div className="bg-[#121211] border border-white/15 rounded-[3px] p-6 text-center space-y-3">
                    <p className="text-sm font-display text-white">
                      {beatFilter === 'flagged'
                        ? 'No flagged beats remain in this storyboard.'
                        : 'All beats in this storyboard have been copied.'}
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

            {scenesList.map((scene) => {
              const isCopiedNarration = copiedIndex === `narration-${scene.index}`;
              const allSceneBeats = scene.beats || [];
              const beats =
                beatFilter === 'all'
                  ? allSceneBeats
                  : beatFilter === 'flagged'
                    ? allSceneBeats.filter((beat) => isBeatFlagged(scene, beat))
                    : allSceneBeats.filter((beat) => {
                        const key = buildBeatCopyKey(scene.index, beat.beatIndex);
                        const p = promptByKey.get(key)?.primaryPrompt || '';
                        return !isBeatCopiedMatch(copiedBeatHashes, scene.index, beat.beatIndex, p);
                      });
              if (beatFilter !== 'all' && beats.length === 0) {
                return null;
              }
              const isExpanded = expandedScenes[scene.index] ?? true;
              const romanScene = toRomanNumeral(scene.index);
              const displaySceneSeconds = isVideoMode
                ? result.targetVideoDuration || scene.estimatedSeconds || 5
                : scene.estimatedSeconds;
              const scenePacing = calculatePacing(scene.narratorLine, displaySceneSeconds);

              return (
                <div
                  key={scene.index}
                  id={`scene-card-${scene.index}`}
                  className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden"
                >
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
                        {beats.length} {beats.length === 1 ? 'Beat' : 'Beats'} · ~{displaySceneSeconds}s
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
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void copyToClipboard(scene.narratorLine, `narration-${scene.index}`);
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

                  {isExpanded && (
                    <div className="p-4 sm:p-5 space-y-5">
                      <div className="space-y-1.5">
                        <span className="font-display text-xs text-[#8C8C86] block">
                          Narration
                        </span>
                        <div className="bg-[#0C0C0B] px-4 py-3 border border-white/[0.08] rounded-[3px]">
                          <p className="text-sm sm:text-base leading-relaxed text-[#F5F5F0] font-narrative selection:bg-white selection:text-black">
                            {scene.narratorLine}
                          </p>
                        </div>
                      </div>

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

                        <div className="flex sm:grid sm:grid-cols-2 gap-3.5 overflow-x-auto sm:overflow-visible pb-2 sm:pb-0 snap-x snap-mandatory sm:snap-none">
                          {beats.map((beat) => {
                            const isSelectedDesktop =
                              activeInspectorPair?.scene.index === scene.index &&
                              activeInspectorPair?.beat.beatIndex === beat.beatIndex;
                            const cardPromptText =
                              promptByKey.get(buildBeatCopyKey(scene.index, beat.beatIndex))?.primaryPrompt || '';
                            const isCardCopied = isBeatCopiedMatch(
                              copiedBeatHashes,
                              scene.index,
                              beat.beatIndex,
                              cardPromptText
                            );
                            const displayClipSec = isVideoMode
                              ? resolveBeatClipSeconds(beat, scene, result.targetVideoDuration)
                              : beat.estimatedSeconds;
                            const cardPaceWarning = includeVoiceoverAudio
                              ? evaluateVideoClipVoiceoverPace(beat.textSpan || '', displayClipSec)
                              : null;
                            const hasIssue = Boolean(beat.flaggedIssue || cardPaceWarning?.isTight);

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
                                    {hasIssue && (
                                      <span
                                        className="inline-flex items-center font-mono text-[10px] text-amber-300"
                                        title={beat.flaggedIssue || cardPaceWarning?.message}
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
                                      ~{displayClipSec}s
                                    </span>
                                  </div>
                                </div>

                                <div className="text-xs font-display text-[#E6E6E1] truncate">
                                  {beat.shotType || 'Medium Shot'}
                                  {isVideoMode && beat.transitionType ? (
                                    <span
                                      className={`ml-1.5 font-mono text-[10px] ${
                                        beat.transitionType === 'Continuous'
                                          ? 'text-emerald-400'
                                          : 'text-[#8C8C86]'
                                      }`}
                                      title={
                                        beat.transitionType === 'Continuous'
                                          ? 'Continuous action: chain the last frame from the previous clip in Google Flow'
                                          : 'Hard cut: start fresh from this beat Start Frame'
                                      }
                                    >
                                      · {beat.transitionType}
                                    </span>
                                  ) : null}
                                  {beat.yearStamp ? (
                                    <span className="ml-1.5 font-mono text-[10px] text-amber-300">
                                      · Year {beat.yearStamp}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-1.5">
                                  <p className="text-xs text-[#D4D4CE] font-narrative truncate">
                                    {getPreviewText(beat.textSpan, 7)}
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

          {/* Complete Narrator Script Panel */}
          {isStoryboardFinished && (
            <ResultsScriptPanel
              fullScript={fullScript}
              effectiveTotalDuration={effectiveTotalDuration}
              isCopied={copiedIndex === 'clean-script'}
              onCopyScript={handleCopyCleanScript}
              formatSecondsToMinutes={formatSecondsToMinutes}
            />
          )}

          {/* Bottom Clean Markdown Export + Assistant Thumbnail/CTA Strip */}
          {isStoryboardFinished && (
            <ResultsExportStrip
              onOpenAssistant={onOpenAssistant}
              onDownloadMarkdown={downloadMarkdownExport}
              exportFilename={exportFilenameInput}
              defaultExportFilename={defaultMarkdownFilename}
              onExportFilenameChange={(next) => setCustomFilenameDraft(next)}
              onResetExportFilename={() => setCustomFilenameDraft('')}
            />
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
              const displayPrompts =
                promptByKey.get(persistentKey) || getDisplayPromptForBeat(inspBeat, result);
              const activePromptText = displayPrompts.primaryPrompt;
              const startFramePrompt = isI2VWorkflow ? displayPrompts.startFramePrompt : undefined;
              const inspClipSec = isVideoMode
                ? resolveBeatClipSeconds(inspBeat, inspScene, result.targetVideoDuration)
                : inspBeat.estimatedSeconds;
              const inspPaceWarning = includeVoiceoverAudio
                ? evaluateVideoClipVoiceoverPace(inspBeat.textSpan || '', inspClipSec)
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
              const attachRefsLine = formatAttachReferencesLine(inspBeat, result.storyBible);

              return (
                <div
                  id="desktop-beat-inspector"
                  className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden shadow-xl"
                >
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

                  <div className="px-5 py-2.5 bg-[#0E0E0D] border-b border-white/10 flex items-center justify-between gap-3 text-xs">
                    <span className="font-narrative text-[#B8B8B2] truncate">
                      {[
                        inspBeat.shotType,
                        inspBeat.cameraAngle,
                        inspBeat.cameraMovement,
                        inspBeat.yearStamp ? `Year Stamp ${inspBeat.yearStamp}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {isVideoMode && inspBeat.transitionType && (
                        <span
                          id="desktop-inspector-transition-badge"
                          className={`font-mono text-[11px] px-1.5 py-0.5 rounded-[2px] border ${
                            inspBeat.transitionType === 'Continuous'
                              ? 'text-emerald-300 bg-emerald-950/35 border-emerald-500/35'
                              : 'text-[#B8B8B2] bg-[#181816] border-white/10'
                          }`}
                          title={
                            inspBeat.transitionType === 'Continuous'
                              ? 'Continuous action: chain the last frame from the previous clip in Google Flow'
                              : 'Hard cut: start fresh from this beat Start Frame'
                          }
                        >
                          {inspBeat.transitionType === 'Continuous' ? 'Continuous · Chain Frame' : 'Cut'}
                        </span>
                      )}
                      <span className="font-mono text-emerald-400/90 tabular-nums">
                        ~{inspClipSec}s
                      </span>
                    </div>
                  </div>
                  {attachRefsLine && (
                    <div className="px-5 py-2 bg-[#0C0C0B] border-b border-white/10 text-xs text-[#9C9C96] flex items-baseline gap-2">
                      <span className="font-display text-[#C4C4BE] font-medium shrink-0">
                        Attach References:
                      </span>
                      <span className="font-narrative text-[#B8B8B2] truncate">
                        {attachRefsLine}
                      </span>
                    </div>
                  )}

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
                      <div className="p-3 bg-[#0C0C0B] border border-white/10 rounded-[3px] text-sm text-[#F5F5F0] leading-relaxed">
                        {inspBeat.textSpan && inspBeat.textSpan.trim().length > 0 ? (
                          <>{inspBeat.textSpan}</>
                        ) : (
                          <span className="font-mono text-xs text-amber-400">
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
                      {inspBeat.flaggedIssue && (
                        <div
                          role="status"
                          className="p-2.5 bg-amber-950/35 border border-amber-700/50 rounded-[3px] text-xs text-amber-200 flex items-start gap-2"
                        >
                          <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                          <span>{`Note: ${inspBeat.flaggedIssue}`}</span>
                        </div>
                      )}
                    </div>

                    {/* Beat Prompt (or Flow I2V Start Frame + Motion Pair) */}
                    <div className="space-y-3.5">
                      {isI2VWorkflow && startFramePrompt ? (
                        <>
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display text-xs font-medium text-white">
                                1. Start Frame
                              </span>
                              <button
                                type="button"
                                id="desktop-copy-start-frame-btn"
                                onClick={() => copyToClipboard(startFramePrompt, `start-frame-${beatKey}`)}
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
                                {startFramePrompt}
                              </div>
                            )}
                          </div>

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

                      {/* Primary Action Bar */}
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
              {isGeneratingMore && scenesList.length === 0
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
          ? promptByKey.get(sheetBeatKey)?.primaryPrompt || ''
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
            videoWorkflow="i2v"
            videoVoiceoverAudio={includeVoiceoverAudio}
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
    </div>
  );
}
