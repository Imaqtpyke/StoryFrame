import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { MotionConfig } from 'motion/react';
import Header from './components/Header';
import Footer from './components/Footer';
import BackgroundEffect from './components/BackgroundEffect';
import LandingPage from './components/LandingPage';
import GeneratorForm from './components/GeneratorForm';
import ResultsSkeleton from './components/ResultsSkeleton';
import ResultsErrorView from './components/ResultsErrorView';
import Forbidden403View from './components/Forbidden403View';
import ScrollToTopButton from './components/ScrollToTopButton';
import Toast, { ToastNotice } from './components/Toast';
import { ApiKeyProvider, useApiKey } from './context/ApiKeyContext';

const ResultsView = lazy(() => import('./components/ResultsView'));
const VideoStudioView = lazy(() => import('./components/videoStudio/VideoStudioView'));
const LegalView = lazy(() => import('./components/LegalViews'));
const AiUsageView = lazy(() => import('./components/AiUsageView'));
const HistoryModal = lazy(() => import('./components/HistoryModal'));
const FeedbackModal = lazy(() => import('./components/FeedbackModal'));
const AssistantChatDrawer = lazy(() => import('./components/AssistantChatDrawer'));
import {
  getGroundedProgressForRequest,
  clearGroundedProgressForRequest,
} from './services/groundedProgress';
import {
  getHistoryItems,
  addHistoryItem,
  deleteHistoryItem,
  clearAllHistory,
  updateHistoryResult,
} from './services/historyStorage';
import { hydrateAllIndexedDbStorage } from './services/workspaceStorage';
import { IDB_HYDRATED_EVENT } from './services/indexedDbStore';
import { normalizeUnicodeAndDashes, sanitizeMotionForStillFrame } from './services/textSanitizers';
import {
  ActivePage,
  Beat,
  GenerateStoryRequest,
  HistoryItem,
  StoryGenerationResult,
} from './types';

const PAGE_TO_PATH: Record<ActivePage, string> = {
  landing: '/',
  generator: '/studio',
  'video-studio': '/video-studio',
  guide: '/guide',
  terms: '/terms',
  privacy: '/privacy',
  'byok-security': '/byok-security',
  'ai-usage': '/ai-usage',
};

function resolvePageFromLocation(): ActivePage {
  if (typeof window === 'undefined') return 'landing';
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const match = (Object.entries(PAGE_TO_PATH) as Array<[ActivePage, string]>).find(
    ([, path]) => path === rawPath
  );
  return match ? match[0] : 'landing';
}

function isForbiddenError(msg: string | null): boolean {
  if (!msg) return false;
  const lower = msg.toLowerCase();
  return (
    /\(\s*403\s*\)|\bhttp\s+403\b|\bstatus\s*[:=]?\s*403\b|\berror\s+403\b/.test(lower) ||
    lower.includes('permission_denied') ||
    lower.includes('caller does not have permission') ||
    (lower.includes('generative language api') && (lower.includes('disabled') || lower.includes('not been used')))
  );
}

function StoryFrameMain() {
  const { apiKey, modelQuality, setModelQuality, quotaSaverMode, setQuotaSaverMode } = useApiKey();
  const [activePage, setActivePage] = useState<ActivePage>(() => resolvePageFromLocation());
  const [docReturnPage, setDocReturnPage] = useState<'landing' | 'generator'>('landing');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<StoryGenerationResult | null>(null);
  const [lastRequest, setLastRequest] = useState<GenerateStoryRequest | null>(null);
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [openModelOptionsTrigger, setOpenModelOptionsTrigger] = useState(0);
  const [videoStudioAgentNonce, setVideoStudioAgentNonce] = useState(0);
  const [generationStatusMessage, setGenerationStatusMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [assistantCharacterStyleOverride, setAssistantCharacterStyleOverride] = useState<{
    style: string;
    nonce: number;
  } | null>(null);
  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const activePageRef = useRef<ActivePage>(activePage);
  const resultRef = useRef<StoryGenerationResult | null>(null);
  const activeHistoryIdRef = useRef<string | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  const showToast = useCallback((message: string, tone: ToastNotice['tone'] = 'success') => {
    setToast({ id: Date.now() + Math.floor(Math.random() * 1000), message, tone });
  }, []);

  const navigateToPage = useCallback((nextPage: ActivePage, options?: { replace?: boolean }) => {
    const prevPage = activePageRef.current;
    if (
      (prevPage === 'landing' || prevPage === 'generator') &&
      nextPage !== 'landing' &&
      nextPage !== 'generator'
    ) {
      setDocReturnPage(prevPage);
    }
    activePageRef.current = nextPage;
    setActivePage(nextPage);
    if (typeof window !== 'undefined') {
      const targetPath = PAGE_TO_PATH[nextPage] || '/';
      if (window.location.pathname !== targetPath) {
        if (options?.replace) {
          window.history.replaceState({ page: nextPage }, '', targetPath);
        } else {
          window.history.pushState({ page: nextPage }, '', targetPath);
        }
      }
    }
  }, []);

  const handleOpenStudio = useCallback(() => {
    navigateToPage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [navigateToPage]);

  const setResultAndSync = (next: StoryGenerationResult | null) => {
    resultRef.current = next;
    setResult(next);
  };

  useEffect(() => {
    const handlePopState = () => {
      setActivePage(resolvePageFromLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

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

    try {
      if (!apiKey || !apiKey.trim()) {
        throw new Error(
          'Gemini API key is required. Please apply your key under Model & API Settings before generating a breakdown.'
        );
      }

      const { executeDirectPipeline } = await import('./services/directPipeline');
      if (controller.signal.aborted || activeAbortControllerRef.current !== controller) {
        return;
      }

      const responseData = await executeDirectPipeline(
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

      const updatedHistory = addHistoryItem(data, responseData);
      activeHistoryIdRef.current = updatedHistory[0]?.id || null;
      setHistoryItems(updatedHistory);
      showToast('Storyboard generated and saved to History.');

      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: unknown) {
      const errName = err instanceof Error ? err.name : '';
      const errMessage = err instanceof Error ? err.message : '';
      if (errName === 'AbortError' || errMessage.includes('cancelled') || controller.signal.aborted) {
        if (activeAbortControllerRef.current === controller) {
          setIsLoading(false);
        }
        return;
      }
      if (activeAbortControllerRef.current !== controller) {
        return;
      }
      const errorMsg =
        errMessage || 'An unexpected failure occurred while connecting to Google Gemini.';
      const safeErrorMsg =
        apiKey && apiKey.length > 6 ? errorMsg.replaceAll(apiKey, '[REDACTED]') : errorMsg;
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
    navigateToPage('generator');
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
    navigateToPage('generator');
    showToast('Story loaded in Generator.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteHistoryItem = (id: string) => {
    const updated = deleteHistoryItem(id);
    if (activeHistoryIdRef.current === id) {
      activeHistoryIdRef.current = null;
    }
    setHistoryItems(updated);
    showToast('Removed from History.', 'info');
  };

  const handleClearAllHistory = () => {
    const updated = clearAllHistory();
    activeHistoryIdRef.current = null;
    setHistoryItems(updated);
    showToast('History cleared.', 'info');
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
    navigateToPage('generator');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLogoClick = () => {
    if (activePage === 'generator' && (result || isLoading || errorMessage)) {
      handleBackToEdit();
      return;
    }
    navigateToPage('landing');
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
    navigateToPage('generator');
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

  const handleUpdateBeatPrompt = (
    sceneIndex: number,
    beatIndex: number,
    newPrompt: string,
    options?: { isUndo?: boolean; previousBeat?: Beat; target?: 'start_frame' | 'motion' }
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
    const arFlag = isLongForm ? '--ar 16:9' : '--ar 9:16';

    const rawTrimmed = normalizeUnicodeAndDashes(newPrompt || '').trim();
    const looksLikeStillFrame =
      isVideoMode &&
      (options?.target === 'start_frame' ||
        (!options?.target &&
          /--ar\s+(?:9:16|16:9)\b/i.test(rawTrimmed) &&
          !/^\(\s*~?\d+s\s+clip\s*\)/i.test(rawTrimmed)));

    let cleanPrompt = rawTrimmed;
    if (isVideoMode && !looksLikeStillFrame) {
      cleanPrompt = cleanPrompt
        .replace(/\s*--ar\s+[0-9:]+/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    } else {
      cleanPrompt = sanitizeMotionForStillFrame(cleanPrompt);
      if (cleanPrompt && !/--ar\s+(?:9:16|16:9)\b/i.test(cleanPrompt)) {
        cleanPrompt = `${cleanPrompt} ${arFlag}`.trim();
      }
    }

    const updatedScenes = current.scenes.map((scene) => {
      if (scene.index !== sceneIndex) return scene;
      const updatedBeats = scene.beats.map((beat) => {
        if (beat.beatIndex !== beatIndex) return beat;
        if (looksLikeStillFrame) {
          return {
            ...beat,
            startFramePrompt: cleanPrompt,
            userRewritten: !options?.isUndo,
            flaggedIssue: undefined,
          };
        }
        return {
          ...beat,
          imagePrompt: cleanPrompt,
          ...(isVideoMode ? { i2vMotionPrompt: cleanPrompt } : {}),
          userRewritten: !options?.isUndo,
          flaggedIssue: undefined,
        };
      });
      const firstStartFrame =
        looksLikeStillFrame ? updatedBeats.find((b) => b.startFramePrompt)?.startFramePrompt : scene.startFramePrompt;
      return {
        ...scene,
        ...(looksLikeStillFrame && firstStartFrame ? { startFramePrompt: firstStartFrame } : {}),
        beats: updatedBeats,
      };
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

  const isForbidden =
    activePage === 'generator' && Boolean(errorMessage && isForbiddenError(errorMessage));

  return (
    <div className="min-h-screen flex flex-col bg-[#0C0C0B] text-[#F5F5F0] selection:bg-white selection:text-black relative font-narrative">
      <BackgroundEffect />

      {activePage !== 'video-studio' && (
        <Header
          activePage={activePage}
          onNavigate={navigateToPage}
          onLogoClick={handleLogoClick}
          onOpenStudio={handleOpenStudio}
          onOpenHistory={() => setIsHistoryOpen(true)}
          onOpenAssistant={() => setIsAssistantOpen(true)}
          historyCount={historyItems.length}
          isHistoryOpen={isHistoryOpen}
          isAssistantOpen={isAssistantOpen}
        />
      )}

      <main className={activePage === 'video-studio' ? 'flex-1 w-full relative z-10' : 'flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10 pb-12 sm:pb-16 relative z-10'}>
        {isForbidden ? (
          <Forbidden403View
            errorMessage={errorMessage || undefined}
            onBackToEdit={handleBackToEdit}
            onOpenModelOptions={() => {
              handleBackToEdit();
              setOpenModelOptionsTrigger((prev) => prev + 1);
            }}
          />
        ) : activePage === 'landing' ? (
          <LandingPage
            onOpenStudio={handleOpenStudio}
            onNavigate={navigateToPage}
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
              onBackToEdit={handleBackToEdit}
              modelQuality={lastRequest.modelQuality || modelQuality}
              quotaSaverMode={Boolean(lastRequest.quotaSaverMode ?? quotaSaverMode)}
              resumeProgress={getGroundedProgressForRequest(lastRequest)}
              onRetry={() => {
                if (lastRequest) handleGenerateStory(lastRequest);
              }}
              onSwitchToFlashLiteRetry={() => {
                setModelQuality('flash35lite');
                if (lastRequest) {
                  handleGenerateStory({ ...lastRequest, modelQuality: 'flash35lite' });
                }
              }}
              onRetryQuotaSaver={() => {
                setQuotaSaverMode(true);
                if (lastRequest) {
                  handleGenerateStory({ ...lastRequest, quotaSaverMode: true });
                }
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
            <Suspense
              fallback={
                <ResultsSkeleton
                  request={lastRequest}
                  onBackToEdit={handleBackToEdit}
                  onCancelRequest={handleCancelRequest}
                  statusMessage={generationStatusMessage}
                />
              }
            >
              <ResultsView
                result={result}
                format={lastRequest.format}
                platform={lastRequest.platform}
                onBackToEdit={handleBackToEdit}
                onReset={handleReset}
                isGeneratingMore={isLoading}
                totalPlannedScenes={result.progress?.totalPlannedScenes}
                generationStatusMessage={generationStatusMessage}
                onCancelGeneration={handleCancelRequest}
                onUpdateBeat={handleUpdateBeat}
                onOpenAssistant={() => setIsAssistantOpen(true)}
                onOpenVideoStudio={() => {
                  setVideoStudioAgentNonce((n) => n + 1);
                  navigateToPage('video-studio');
                }}
              />
            </Suspense>
          ) : (
            <GeneratorForm
              onSubmit={handleGenerateStory}
              isLoading={isLoading}
              errorMessage={errorMessage}
              onNavigate={navigateToPage}
              initialValues={lastRequest}
              openModelOptionsTrigger={openModelOptionsTrigger}
              externalCharacterStyle={assistantCharacterStyleOverride}
            />
          )
        ) : activePage === 'video-studio' ? (
          <Suspense
            fallback={
              <div className="fixed inset-0 z-50 bg-[#0C0C0B] text-[#F5F5F0] flex items-center justify-center font-display text-sm">
                Loading Video Studio...
              </div>
            }
          >
            <VideoStudioView
              sourceResult={result}
              sourceFormat={lastRequest?.format}
              platform={lastRequest?.platform}
              autoOpenAgentNonce={videoStudioAgentNonce}
              onBackToStoryboard={() => navigateToPage('generator')}
              onToast={showToast}
            />
          </Suspense>
        ) : activePage === 'ai-usage' ? (
          <Suspense fallback={null}>
            <AiUsageView
              onBack={() => navigateToPage(docReturnPage)}
              backLabel={docReturnPage === 'landing' ? 'Back to Home' : 'Back to Studio'}
              onOpenModelOptions={() => {
                navigateToPage('generator');
                setOpenModelOptionsTrigger((prev) => prev + 1);
              }}
            />
          </Suspense>
        ) : (
          <Suspense fallback={null}>
            <LegalView
              page={activePage}
              onBack={() => navigateToPage(docReturnPage)}
              backLabel={docReturnPage === 'landing' ? 'Back to Home' : 'Back to Studio'}
              onNavigate={navigateToPage}
              onOpenModelOptions={() => {
                navigateToPage('generator');
                setOpenModelOptionsTrigger((prev) => prev + 1);
              }}
            />
          </Suspense>
        )}
      </main>

      {activePage !== 'video-studio' && (
        <Footer
          activePage={activePage}
          onNavigate={navigateToPage}
          onOpenStudio={handleOpenStudio}
          onOpenFeedback={() => setIsFeedbackOpen(true)}
        />
      )}

      <Suspense fallback={null}>
        <FeedbackModal
          isOpen={isFeedbackOpen}
          onClose={() => setIsFeedbackOpen(false)}
          onSuccess={() => showToast('Feedback sent. Thank you!')}
        />
      </Suspense>

      <Suspense fallback={null}>
        <HistoryModal
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          items={historyItems}
          onSelectStory={handleSelectFromHistory}
          onCloneStory={handleCloneFromHistory}
          onDeleteItem={handleDeleteHistoryItem}
          onClearAll={handleClearAllHistory}
        />
      </Suspense>

      <Suspense fallback={null}>
        <AssistantChatDrawer
          isOpen={isAssistantOpen}
          onClose={() => setIsAssistantOpen(false)}
          currentResult={result}
          format={lastRequest?.format}
          currentCharacterStyle={assistantCharacterStyleOverride?.style ?? lastRequest?.characterStyle ?? ''}
          onApplyCharacterStyle={(style) => {
            setIsAssistantOpen(false);
            const wasAwayFromGeneratorForm = resultRef.current !== null || activePage !== 'generator';
            navigateToPage('generator');
            setResultAndSync(null);
            activeHistoryIdRef.current = null;
            setAssistantCharacterStyleOverride({ style, nonce: Date.now() });
            if (wasAwayFromGeneratorForm) {
              setLastRequest((prev) => (prev ? { ...prev, characterStyle: style } : prev));
            }
            showToast('Character and style applied to Generator.');
            scheduleFocusElement('character-prompt-input');
          }}
          onUpdateBeatPrompt={handleUpdateBeatPrompt}
          onApplyStoryIdea={(idea) => {
            setIsAssistantOpen(false);
            navigateToPage('generator');
            setResultAndSync(null);
            activeHistoryIdRef.current = null;
            setLastRequest((prev) => ({
              ...(prev || {}),
              story: idea,
              characterStyle: assistantCharacterStyleOverride?.style ?? prev?.characterStyle ?? '',
              format: prev?.format || 'short',
              platform: prev?.platform || 'TikTok',
              durationMode: prev?.durationMode || 'automatic',
              modelQuality: prev?.modelQuality || modelQuality,
              generationMode: prev?.generationMode || 'image',
              videoWorkflow: prev?.generationMode === 'video' ? 'i2v' : undefined,
              videoVoiceoverAudio: prev?.generationMode === 'video' ? prev.videoVoiceoverAudio : undefined,
              targetVideoDuration: prev?.generationMode === 'video' ? prev.targetVideoDuration : undefined,
            }));
            showToast('Story idea applied to Generator.');
            scheduleFocusElement('story-input-box');
          }}
          onOpenModelOptions={() => {
            navigateToPage('generator');
            setOpenModelOptionsTrigger((prev) => prev + 1);
          }}
        />
      </Suspense>

      <Toast notice={toast} onDismiss={() => setToast(null)} />
      {activePage !== 'video-studio' && <ScrollToTopButton />}
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ApiKeyProvider>
        <StoryFrameMain />
      </ApiKeyProvider>
    </MotionConfig>
  );
}
