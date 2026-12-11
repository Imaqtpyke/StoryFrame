import { useState, useEffect, useRef } from 'react';
import Header from './components/Header';
import Footer from './components/Footer';
import BackgroundEffect from './components/BackgroundEffect';
import GeneratorForm from './components/GeneratorForm';
import ResultsView from './components/ResultsView';
import ResultsSkeleton from './components/ResultsSkeleton';
import ResultsErrorView from './components/ResultsErrorView';
import Forbidden403View from './components/Forbidden403View';
import LegalView from './components/LegalViews';
import AiUsageView from './components/AiUsageView';
import ScrollToTopButton from './components/ScrollToTopButton';
import HistoryModal from './components/HistoryModal';
import AssistantChatDrawer from './components/AssistantChatDrawer';
import { ApiKeyProvider, useApiKey } from './context/ApiKeyContext';
import { assembleCleanPrompt } from './services/geminiClient';
import { executeGroundedPipeline, getGroundedProgressForRequest, clearGroundedProgressForRequest } from './services/groundedPipeline';
import { getHistoryItems, addHistoryItem, deleteHistoryItem, clearAllHistory, updateHistoryResult } from './services/historyStorage';
import { hydrateAllIndexedDbStorage } from './services/workspaceStorage';
import { IDB_HYDRATED_EVENT } from './services/indexedDbStore';
import { formatFinalBeatPrompt, normalizeUnicodeAndDashes, synchronizeBeatMetadataWithPrompt } from './services/beatProgressionEngine';
import { compileCtaPrompt, compileThumbnailPrompt } from './services/promptCompiler';
import { ActivePage, Beat, CtaPlatform, GenerateStoryRequest, HistoryItem, StoryGenerationResult } from './types';

function isForbiddenError(msg: string | null): boolean {
  if (!msg) return false;
  const lower = msg.toLowerCase();
  return (
    /\b403\b/.test(lower) ||
    lower.includes('permission denied') ||
    lower.includes('caller does not have permission') ||
    lower.includes('generative language api') ||
    lower.includes('forbidden')
  );
}

function StoryFrameMain() {
  const { apiKey, aiProvider, modelQuality, groqModel } = useApiKey();
  const [activePage, setActivePage] = useState<ActivePage>('generator');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<StoryGenerationResult | null>(null);
  const [lastRequest, setLastRequest] = useState<GenerateStoryRequest | null>(null);
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [openModelOptionsTrigger, setOpenModelOptionsTrigger] = useState(0);
  const [generationStatusMessage, setGenerationStatusMessage] = useState<string | null>(null);
  const [assistantCharacterStyleOverride, setAssistantCharacterStyleOverride] = useState<{ style: string; nonce: number } | null>(null);
  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const resultRef = useRef<StoryGenerationResult | null>(null);
  const activeHistoryIdRef = useRef<string | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setResultAndSync = (next: StoryGenerationResult | null) => {
    resultRef.current = next;
    setResult(next);
  };

  // Load history on initial mount, hydrate IndexedDB, & clean up pending timers on unmount
  useEffect(() => {
    setHistoryItems(getHistoryItems());
    const handleHydrated = () => {
      setHistoryItems(getHistoryItems());
    };
    window.addEventListener(IDB_HYDRATED_EVENT, handleHydrated);
    void hydrateAllIndexedDbStorage().then(() => {
      setHistoryItems(getHistoryItems());
    });
    return () => {
      window.removeEventListener(IDB_HYDRATED_EVENT, handleHydrated);
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  const scheduleFocusElement = (elementId: string) => {
    if (focusTimerRef.current) {
      clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = setTimeout(() => {
      focusTimerRef.current = null;
      const el = document.getElementById(elementId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        (el as HTMLElement).focus();
      }
    }, 150);
  };

  const handleGenerateStory = async (data: GenerateStoryRequest) => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeAbortControllerRef.current = controller;

    setIsLoading(true);
    setErrorMessage(null);
    setGenerationStatusMessage(null);
    setLastRequest(data);
    setResultAndSync(null);
    activeHistoryIdRef.current = null;
    window.scrollTo({ top: 0, behavior: 'instant' });

    const selectedProvider = data.aiProvider || aiProvider || 'gemini';

    try {
      if (!apiKey || !apiKey.trim()) {
        throw new Error(
          selectedProvider === 'groq'
            ? 'Groq API key is required. Please apply your key under Model & API Settings (console.groq.com/keys) before generating a breakdown.'
            : 'Gemini API key is required. Please apply your key under Model & API Settings before generating a breakdown.'
        );
      }

      // Direct client-side generation using BYOK with user signal support and live Story Bible + beat streaming updates
      const responseData = await executeGroundedPipeline(
        data,
        apiKey.trim(),
        controller.signal,
        (msg) => {
          if (activeAbortControllerRef.current === controller) {
            setGenerationStatusMessage(msg);
          }
        },
        (partialResult) => {
          if (
            !controller.signal.aborted &&
            activeAbortControllerRef.current === controller &&
            partialResult &&
            (partialResult.styleProfile ||
              partialResult.storyBible ||
              (partialResult.scenes && partialResult.scenes.length > 0))
          ) {
            setResultAndSync(partialResult);
          }
        }
      );

      if (controller.signal.aborted || activeAbortControllerRef.current !== controller) {
        return;
      }

      setResultAndSync(responseData);

      // Save to local history
      const updatedHistory = addHistoryItem(data, responseData);
      activeHistoryIdRef.current = updatedHistory[0]?.id || null;
      setHistoryItems(updatedHistory);

      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      if (err?.name === 'AbortError' || err?.message?.includes('cancelled') || controller.signal.aborted) {
        if (activeAbortControllerRef.current === controller) {
          setIsLoading(false);
        }
        return;
      }
      if (activeAbortControllerRef.current !== controller) {
        return;
      }
      const errorMsg =
        err?.message ||
        (selectedProvider === 'groq'
          ? 'An unexpected failure occurred while connecting to Groq Cloud API.'
          : 'An unexpected failure occurred while connecting to Google Gemini.');
      // Ensure API keys are never exposed in error states
      const safeErrorMsg = apiKey && apiKey.length > 6 ? errorMsg.replaceAll(apiKey, '[REDACTED]') : errorMsg;
      setErrorMessage(safeErrorMsg);
    } finally {
      if (activeAbortControllerRef.current === controller) {
        setIsLoading(false);
        activeAbortControllerRef.current = null;
      }
    }
  };

  const handleCancelRequest = () => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setErrorMessage(null);
    const current = resultRef.current;
    if (current && Array.isArray(current.scenes) && current.scenes.length > 0) {
      setResultAndSync({ ...current, progress: undefined });
    } else {
      setResultAndSync(null);
    }
  };

  const handleSelectFromHistory = (item: HistoryItem) => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setLastRequest(item.request);
    setResultAndSync(item.result);
    activeHistoryIdRef.current = item.id;
    setErrorMessage(null);
    setActivePage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCloneFromHistory = (item: HistoryItem) => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setLastRequest(item.request);
    setResultAndSync(null);
    activeHistoryIdRef.current = null;
    setErrorMessage(null);
    setActivePage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteHistoryItem = (id: string) => {
    const updated = deleteHistoryItem(id);
    if (activeHistoryIdRef.current === id) {
      activeHistoryIdRef.current = null;
    }
    setHistoryItems(updated);
  };

  const handleClearAllHistory = () => {
    const updated = clearAllHistory();
    activeHistoryIdRef.current = null;
    setHistoryItems(updated);
  };

  const handleBackToEdit = () => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setResultAndSync(null);
    activeHistoryIdRef.current = null;
    setErrorMessage(null);
    setActivePage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleReset = () => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setResultAndSync(null);
    activeHistoryIdRef.current = null;
    setLastRequest(null);
    setAssistantCharacterStyleOverride(null);
    setErrorMessage(null);
    setActivePage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDirectResult = (resultData: StoryGenerationResult, requestData: GenerateStoryRequest) => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setErrorMessage(null);
    setLastRequest(requestData);
    setResultAndSync(resultData);
    const updatedHistory = addHistoryItem(requestData, resultData);
    activeHistoryIdRef.current = updatedHistory[0]?.id || null;
    setHistoryItems(updatedHistory);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartEpisodeDraft = (draftPayload: {
    story: string;
    characterStyle: string;
    format: 'short' | 'long';
    generationMode: 'video' | 'image';
    targetVideoDuration: number;
    durationSeconds?: number;
    platform: string;
    characterSheet?: Record<string, string>;
  }) => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    const prevWorkflow = resultRef.current?.videoWorkflow;
    const prevVoiceover = resultRef.current?.videoVoiceoverAudio;
    setIsLoading(false);
    setGenerationStatusMessage(null);
    setResultAndSync(null);
    activeHistoryIdRef.current = null;
    setErrorMessage(null);
    setLastRequest({
      story: draftPayload.story,
      characterStyle: draftPayload.characterStyle,
      format: draftPayload.format,
      platform: draftPayload.platform,
      durationMode: 'preset',
      durationSeconds: draftPayload.durationSeconds || 48,
      aiProvider,
      modelQuality,
      groqModel,
      generationMode: draftPayload.generationMode,
      videoWorkflow: draftPayload.generationMode === 'video' ? (prevWorkflow || 'standard') : undefined,
      videoVoiceoverAudio:
        draftPayload.generationMode === 'video'
          ? (prevVoiceover ?? true)
          : undefined,
      targetVideoDuration: draftPayload.targetVideoDuration,
      beatMode: 'automatic',
    });
    setActivePage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const persistUpdatedResult = (updatedResult: StoryGenerationResult, titleHint?: string) => {
    setResultAndSync(updatedResult);
    const updatedHistory = updateHistoryResult(
      updatedResult,
      titleHint,
      activeHistoryIdRef.current || undefined
    );
    setHistoryItems(updatedHistory);
  };

  // Live prompt revision handlers for assistant and storyboard
  const handleUpdateBeatPrompt = (
    sceneIndex: number,
    beatIndex: number,
    newPrompt: string,
    options?: { isUndo?: boolean; previousBeat?: Beat }
  ) => {
    const current = resultRef.current;
    if (!current) return;

    if (options?.isUndo && options.previousBeat) {
      const restored = options.previousBeat;
      const updatedScenes = current.scenes.map((scene) => {
        if (scene.index !== sceneIndex) return scene;
        return {
          ...scene,
          beats: scene.beats.map((b) =>
            b.beatIndex === beatIndex ? { ...restored } : b
          ),
        };
      });
      persistUpdatedResult({ ...current, scenes: updatedScenes }, current.title);
      return;
    }

    const isLongForm = lastRequest?.format === 'long';
    const isVideoMode = current.generationMode === 'video';
    let cleanPrompt = normalizeUnicodeAndDashes(newPrompt || '').trim();
    if (isVideoMode) {
      cleanPrompt = cleanPrompt
        .replace(/\s*--ar\s+[0-9:]+/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }

    const updatedScenes = current.scenes.map((scene) => {
      if (scene.index === sceneIndex) {
        const updatedBeats = scene.beats.map((beat) => {
          if (beat.beatIndex === beatIndex) {
            const candidate: Beat = {
              ...beat,
              imagePrompt: cleanPrompt,
              userRewritten: !options?.isUndo,
              flaggedIssue: undefined,
            };
            const formatted = formatFinalBeatPrompt(candidate, isLongForm, isVideoMode, {
              styleProfile: current.styleProfile,
              characterSheet: current.characterSheet,
              locationSheet: current.locationSheet,
            });
            const assembled = assembleCleanPrompt(formatted.imagePrompt, isLongForm, isVideoMode);
            const synced = synchronizeBeatMetadataWithPrompt({
              ...formatted,
              imagePrompt: isVideoMode ? assembled.replace(/\s*--ar\s+[0-9:]+/gi, '').trim() : assembled,
            });
            return {
              ...synced,
              userRewritten: !options?.isUndo,
              flaggedIssue: undefined,
            };
          }
          return beat;
        });
        return { ...scene, beats: updatedBeats };
      }
      return scene;
    });
    persistUpdatedResult({ ...current, scenes: updatedScenes }, current.title);
  };

  const handleUpdateBeat = (sceneIndex: number, beatIndex: number, updatedBeat: Beat) => {
    const current = resultRef.current;
    if (!current) return;
    const updatedScenes = current.scenes.map((scene) => {
      if (scene.index !== sceneIndex) return scene;
      return {
        ...scene,
        beats: scene.beats.map((b) =>
          b.beatIndex === beatIndex ? { ...b, ...updatedBeat } : b
        ),
      };
    });
    persistUpdatedResult({ ...current, scenes: updatedScenes }, current.title);
  };

  const handleUpdateThumbnailPrompt = (newPrompt: string) => {
    const current = resultRef.current;
    if (!current) return;
    const cleanPrompt = normalizeUnicodeAndDashes(newPrompt || '').trim();
    const baseThumbnail =
      current.thumbnail ||
      compileThumbnailPrompt({
        styleProfile: current.styleProfile,
        characterSheet: current.characterSheet,
        storyPremise: current.scenes.map((s) => s.narratorLine).join(' '),
        format: lastRequest?.format || 'short',
        platform: lastRequest?.platform || 'TikTok',
      });
    persistUpdatedResult(
      {
        ...current,
        thumbnail: {
          ...baseThumbnail,
          compiledPrompt: cleanPrompt,
        },
      },
      current.title
    );
  };

  const handleUpdateCtaPrompt = (newPrompt: string) => {
    const current = resultRef.current;
    if (!current) return;
    const cleanPrompt = normalizeUnicodeAndDashes(newPrompt || '').trim();
    const rawPlatformLower = (lastRequest?.platform || '').toLowerCase();
    const ctaPlatform: CtaPlatform = rawPlatformLower.includes('youtube')
      ? 'youtube_shorts'
      : rawPlatformLower.includes('tiktok')
        ? 'tiktok'
        : 'general';
    const baseCta =
      current.ctaPrompt ||
      compileCtaPrompt({
        storyPremise: current.scenes.map((s) => s.narratorLine).join(' '),
        styleProfile: current.styleProfile,
        characterSheet: current.characterSheet,
        format: lastRequest?.format || 'short',
        platform: ctaPlatform,
        modality: current.generationMode === 'video' ? 'video' : 'image',
      });
    persistUpdatedResult(
      {
        ...current,
        ctaPrompt: {
          ...baseCta,
          compiledPrompt: cleanPrompt,
          isAssistantRevised: Boolean(cleanPrompt),
        },
      },
      current.title
    );
  };

  const isForbidden = activePage === 'error-403' || (activePage === 'generator' && errorMessage && isForbiddenError(errorMessage));

  return (
    <div className="min-h-screen flex flex-col bg-[#0C0C0B] text-[#F5F5F0] selection:bg-white selection:text-black relative font-narrative">
      {/* Subtle monochrome motion background layer */}
      <BackgroundEffect />

      <Header 
        activePage={activePage} 
        onNavigate={setActivePage} 
        onOpenHistory={() => setIsHistoryOpen(true)}
        onOpenAssistant={() => setIsAssistantOpen(true)}
        historyCount={historyItems.length}
        isHistoryOpen={isHistoryOpen}
        isAssistantOpen={isAssistantOpen}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10 pb-12 sm:pb-16 relative z-10">
        {isForbidden ? (
          <Forbidden403View
            errorMessage={errorMessage || undefined}
            aiProvider={lastRequest?.aiProvider || aiProvider}
            onBackToEdit={handleBackToEdit}
            onOpenModelOptions={() => {
              handleBackToEdit();
              setOpenModelOptionsTrigger((prev) => prev + 1);
            }}
          />
        ) : activePage === 'generator' ? (
          isLoading && !result ? (
            <ResultsSkeleton
              request={lastRequest}
              onBackToEdit={handleBackToEdit}
              onCancelRequest={handleCancelRequest}
              statusMessage={generationStatusMessage}
            />
          ) : !isLoading && errorMessage && lastRequest ? (
            <ResultsErrorView
              errorMessage={errorMessage}
              aiProvider={lastRequest?.aiProvider || aiProvider}
              onBackToEdit={handleBackToEdit}
              resumeProgress={getGroundedProgressForRequest(lastRequest)}
              onRetry={() => {
                if (lastRequest) handleGenerateStory(lastRequest);
              }}
              onStartFresh={() => {
                if (lastRequest) {
                  clearGroundedProgressForRequest(lastRequest);
                  handleGenerateStory(lastRequest);
                }
              }}
              onOpenModelOptions={() => {
                handleBackToEdit();
                setOpenModelOptionsTrigger((prev) => prev + 1);
              }}
            />
          ) : result && lastRequest ? (
            <ResultsView
              result={result}
              format={lastRequest.format}
              platform={lastRequest.platform}
              onBackToEdit={handleBackToEdit}
              onReset={handleReset}
              onStartEpisodeDraft={handleStartEpisodeDraft}
              isGeneratingMore={isLoading}
              totalPlannedScenes={result.progress?.totalPlannedScenes}
              generationStatusMessage={generationStatusMessage}
              onCancelGeneration={handleCancelRequest}
              onUpdateBeat={handleUpdateBeat}
            />
          ) : (
            <GeneratorForm
              onSubmit={handleGenerateStory}
              isLoading={isLoading}
              errorMessage={errorMessage}
              onNavigate={setActivePage}
              initialValues={lastRequest}
              openModelOptionsTrigger={openModelOptionsTrigger}
              onDirectResult={handleDirectResult}
              externalCharacterStyle={assistantCharacterStyleOverride}
            />
          )
        ) : activePage === 'ai-usage' ? (
          <AiUsageView
            onBack={() => setActivePage('generator')}
            onOpenModelOptions={() => {
              setActivePage('generator');
              setOpenModelOptionsTrigger((prev) => prev + 1);
            }}
          />
        ) : (
          <LegalView
            page={activePage}
            onBack={() => setActivePage('generator')}
            onNavigate={setActivePage}
            onOpenModelOptions={() => {
              setActivePage('generator');
              setOpenModelOptionsTrigger((prev) => prev + 1);
            }}
          />
        )}
      </main>

      <Footer
        onNavigate={setActivePage}
      />

      {/* Story History Modal (Web) / Drawer (Mobile) */}
      <HistoryModal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        items={historyItems}
        onSelectStory={handleSelectFromHistory}
        onCloneStory={handleCloneFromHistory}
        onDeleteItem={handleDeleteHistoryItem}
        onClearAll={handleClearAllHistory}
      />

      {/* Dedicated Project Assistant Drawer */}
      <AssistantChatDrawer
        isOpen={isAssistantOpen}
        onClose={() => setIsAssistantOpen(false)}
        currentResult={result}
        format={lastRequest?.format}
        currentCharacterStyle={assistantCharacterStyleOverride?.style ?? lastRequest?.characterStyle ?? ''}
        onApplyCharacterStyle={(style) => {
          setIsAssistantOpen(false);
          const wasAwayFromGeneratorForm = resultRef.current !== null || activePage !== 'generator';
          setActivePage('generator');
          setResultAndSync(null);
          activeHistoryIdRef.current = null;
          setAssistantCharacterStyleOverride({ style, nonce: Date.now() });
          if (wasAwayFromGeneratorForm) {
            setLastRequest((prev) => (prev ? { ...prev, characterStyle: style } : prev));
          }
          scheduleFocusElement('character-prompt-input');
        }}
        onUpdateBeatPrompt={handleUpdateBeatPrompt}
        onUpdateThumbnailPrompt={handleUpdateThumbnailPrompt}
        onUpdateCtaPrompt={handleUpdateCtaPrompt}
        onApplyStoryIdea={(idea) => {
          setIsAssistantOpen(false);
          setActivePage('generator');
          setResultAndSync(null);
          activeHistoryIdRef.current = null;
          setLastRequest((prev) => ({
            story: idea,
            characterStyle: assistantCharacterStyleOverride?.style ?? prev?.characterStyle ?? '',
            format: prev?.format || 'short',
            platform: prev?.platform || 'TikTok',
            durationMode: prev?.durationMode || 'automatic',
            aiProvider: prev?.aiProvider || aiProvider,
            modelQuality: prev?.modelQuality || modelQuality,
            groqModel: prev?.groqModel ?? groqModel,
            generationMode: prev?.generationMode || 'image',
            videoWorkflow: prev?.generationMode === 'video' ? prev.videoWorkflow : undefined,
            videoVoiceoverAudio: prev?.generationMode === 'video' ? prev.videoVoiceoverAudio : undefined,
            targetVideoDuration: prev?.generationMode === 'video' ? prev.targetVideoDuration : undefined,
          }));
          scheduleFocusElement('story-input-box');
        }}
        onOpenModelOptions={() => {
          setActivePage('generator');
          setOpenModelOptionsTrigger((prev) => prev + 1);
        }}
      />

      {/* Up button when scrolled down */}
      <ScrollToTopButton />
    </div>
  );
}

export default function App() {
  return (
    <ApiKeyProvider>
      <StoryFrameMain />
    </ApiKeyProvider>
  );
}
