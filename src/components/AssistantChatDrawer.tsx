import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, 
  Send, 
  Trash2, 
  Sparkles, 
  Check, 
  Copy, 
  Key, 
  MessageSquare,
  ArrowRight,
  Pencil,
  RotateCcw,
  Layers,
  Image as ImageIcon,
  ImagePlus,
  Palette,
  AlertCircle,
  Film
} from 'lucide-react';
import {
  AssistantChatMessage,
  AssistantImageAttachment,
  Beat,
  StoryGenerationResult,
  StoryFormat
} from '../types';
import {
  getStoredChatHistory,
  saveStoredChatHistory,
  clearStoredChatHistory,
  sendChatMessage,
  buildDefaultImagePrompt,
  isGroqVisionModel,
  getMaxImagesForProvider,
  parseMessageSegments,
  buildStoryContextSummary
} from '../services/assistantChatService';
import {
  MAX_ASSISTANT_IMAGES,
  processReferenceImageFile
} from '../utils/imageAttachment';
import {
  formatVideoDurationShort,
  isVideoReferenceFile,
  processReferenceVideoFile
} from '../utils/videoAttachment';
import { useApiKey } from '../context/ApiKeyContext';
import { resolveDefaultGroqModel } from '../services/groqClient';
import { copyTextToClipboard } from '../utils/clipboard';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';

interface AssistantChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyStoryIdea?: (idea: string) => void;
  onApplyCharacterStyle?: (style: string) => void;
  currentCharacterStyle?: string;
  onOpenModelOptions?: () => void;
  currentResult?: StoryGenerationResult | null;
  format?: StoryFormat;
  onUpdateBeatPrompt?: (
    sceneIndex: number,
    beatIndex: number,
    newPrompt: string,
    options?: { isUndo?: boolean; previousBeat?: Beat }
  ) => void;
  onUpdateThumbnailPrompt?: (newPrompt: string) => void;
  onUpdateCtaPrompt?: (newPrompt: string) => void;
}

export default function AssistantChatDrawer({
  isOpen,
  onClose,
  onApplyStoryIdea,
  onApplyCharacterStyle,
  currentCharacterStyle = '',
  onOpenModelOptions,
  currentResult,
  format,
  onUpdateBeatPrompt,
  onUpdateThumbnailPrompt,
  onUpdateCtaPrompt,
}: AssistantChatDrawerProps) {
  const { apiKey, modelQuality, aiProvider, groqModel } = useApiKey();
  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<AssistantImageAttachment[]>([]);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [videoExtractProgress, setVideoExtractProgress] = useState<{
    completed: number;
    total: number;
    fileName: string;
  } | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const [appliedRevisions, setAppliedRevisions] = useState<
    Record<string, { previousPrompt: string; previousBeat?: Beat; label: string }>
  >({});
  const [appliedStyleRevisions, setAppliedStyleRevisions] = useState<Record<string, { previousStyle: string }>>({});

  const prevStorySignatureRef = useRef<string>('');
  useEffect(() => {
    const sig = `${currentResult?.title || ''}::${currentResult?.scenes?.length || 0}::${currentResult?.scenes?.[0]?.narratorLine || ''}`;
    if (prevStorySignatureRef.current !== sig) {
      prevStorySignatureRef.current = sig;
      setAppliedRevisions({});
      setAppliedStyleRevisions({});
    }
  }, [currentResult]);

  const activeGroqModel = resolveDefaultGroqModel(groqModel, modelQuality);
  const providerAttachmentCap = getMaxImagesForProvider(aiProvider, activeGroqModel);
  const isGroqTextOnly = aiProvider === 'groq' && providerAttachmentCap === 0;
  const effectiveAttachmentSlotLimit = providerAttachmentCap > 0 ? providerAttachmentCap : MAX_ASSISTANT_IMAGES;

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const fileProcessAbortRef = useRef<AbortController | null>(null);
  const activeSendNonceRef = useRef(0);
  const clearedNonceRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useDialogAccessibility({
    isOpen,
    containerRef: drawerRef,
    initialFocusRef: textareaRef,
    onClose,
  });

  // Build live context string from currentResult
  const storyContext = useMemo(() => {
    if (!currentResult) return '';
    return buildStoryContextSummary(currentResult, format);
  }, [currentResult, format]);

  // Dynamic starter queries based on whether a story is active
  const starterPrompts = useMemo(() => {
    if (currentResult && currentResult.scenes && currentResult.scenes.length > 0) {
      const firstScene = currentResult.scenes[0];
      const hasTwoBeats = firstScene?.beats && firstScene.beats.length >= 2;
      return [
        {
          label: hasTwoBeats ? 'Deduplicate Scene 1 Beat 2' : 'Revise Scene 1 Beat 1',
          query: hasTwoBeats 
            ? 'In S1 B2 I want to change the visual prompt since it is slightly identical to S1 B1. Keep the exact character style, settings, and camera continuity, but provide a distinct angle and action.'
            : 'In S1 B1 I want to revise the visual prompt with a stronger dynamic pose and dramatic lighting.',
        },
        {
          label: 'Revise Cover Thumbnail',
          query: 'I want to revise the cover thumbnail visual prompt with a high-contrast cinematic hero shot and dramatic facial expression.',
        },
        {
          label: 'Revise CTA Outro Prompt',
          query: 'Please revise the CTA outro prompt to make the closing question visually striking with dramatic lighting.',
        },
        {
          label: 'Explain Story Continuity Rules',
          query: 'Explain how StoryFrame maintains locked character outfits and biomechanical weight across all visual beats.',
        },
      ];
    }
    return [
      { label: 'Zack D. Films story idea', query: 'Give me a captivating, curious story idea inspired by Zack D. Films with the complete story narrative from start to finish.' },
      { label: 'Unique character style', query: 'Suggest 3 unique, cinematic character art styles for my story.' },
      { label: 'How does StoryFrame work?', query: 'Explain how StoryFrame converts stories into scenes and visual beats.' },
    ];
  }, [currentResult]);

  // Load chat history from session on mount
  useEffect(() => {
    const saved = getStoredChatHistory();
    if (saved && saved.length > 0) {
      setMessages(saved);
    }
  }, []);

  // Save history on changes
  useEffect(() => {
    if (messages.length > 0) {
      saveStoredChatHistory(messages);
    }
  }, [messages]);

  // Scroll to bottom when messages update
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const drawerTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const scheduleDrawerTimer = (fn: () => void, delayMs: number) => {
    const id = setTimeout(() => {
      drawerTimersRef.current.delete(id);
      fn();
    }, delayMs);
    drawerTimersRef.current.add(id);
    return id;
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    } else {
      setErrorMessage(null);
    }
  }, [isOpen, messages, isSending]);

  const groupAttachmentsForDisplay = (attachments: AssistantImageAttachment[]) => {
    const groups: Array<{
      key: string;
      name: string;
      dataUrl: string;
      isVideo: boolean;
      durationLabel?: string;
      totalFrames?: number;
      aspectRatioLabel?: string;
      attachmentIds: string[];
    }> = [];
    const videoIndexBySource = new Map<string, number>();

    for (const att of attachments) {
      const sourceId = att.kind === 'video_sheet' ? att.videoMeta?.sourceVideoId : undefined;
      if (sourceId && att.videoMeta) {
        const existingIdx = videoIndexBySource.get(sourceId);
        if (existingIdx !== undefined) {
          const group = groups[existingIdx];
          group.totalFrames = (group.totalFrames || 0) + att.videoMeta.sampledFrameCount;
          group.attachmentIds.push(att.id);
          if (!group.dataUrl && att.dataUrl) {
            group.dataUrl = att.dataUrl;
          }
        } else {
          videoIndexBySource.set(sourceId, groups.length);
          groups.push({
            key: sourceId,
            name: att.name,
            dataUrl: att.dataUrl,
            isVideo: true,
            durationLabel: formatVideoDurationShort(att.videoMeta.durationSeconds),
            totalFrames: att.videoMeta.sampledFrameCount,
            aspectRatioLabel: att.videoMeta.aspectRatioLabel,
            attachmentIds: [att.id],
          });
        }
      } else {
        groups.push({
          key: att.id,
          name: att.name,
          dataUrl: att.dataUrl,
          isVideo: false,
          attachmentIds: [att.id],
        });
      }
    }

    return groups;
  };

  const pendingDisplayGroups = useMemo(
    () => groupAttachmentsForDisplay(pendingAttachments),
    [pendingAttachments]
  );

  const handleAddFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || isSending || isProcessingImage) return;
    setErrorMessage(null);

    if (isGroqTextOnly) {
      setErrorMessage(
        `The active Groq model (${activeGroqModel}) only supports text. Switch to Gemini or select Qwen 3.8 27B (or a custom vision model ID) under Model & API Settings before attaching images or videos.`
      );
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const fileArray = Array.from(files);
    const initialRemaining = effectiveAttachmentSlotLimit - pendingAttachments.length;
    if (initialRemaining <= 0) {
      setErrorMessage(
        `You can attach up to ${effectiveAttachmentSlotLimit} reference image/frame slots per message.`
      );
      return;
    }

    fileProcessAbortRef.current?.abort();
    const controller = new AbortController();
    fileProcessAbortRef.current = controller;

    setIsProcessingImage(true);
    setVideoExtractProgress(null);
    let currentUsedSlots = pendingAttachments.length;
    const processed: AssistantImageAttachment[] = [];
    let skippedNotice: string | null = null;

    try {
      for (const file of fileArray) {
        if (controller.signal.aborted || fileProcessAbortRef.current !== controller) {
          break;
        }
        const remainingSlots = effectiveAttachmentSlotLimit - currentUsedSlots;
        if (remainingSlots <= 0) {
          skippedNotice = `Attachment limit reached (${effectiveAttachmentSlotLimit} slots max for the active model). Extra files were skipped.`;
          break;
        }

        if (isVideoReferenceFile(file)) {
          const sheets = await processReferenceVideoFile(file, {
            maxSheets: Math.min(2, remainingSlots),
            signal: controller.signal,
            onProgress: (completed, total) => {
              if (!controller.signal.aborted && fileProcessAbortRef.current === controller) {
                setVideoExtractProgress({
                  completed,
                  total,
                  fileName: file.name || 'video',
                });
              }
            },
          });
          if (controller.signal.aborted || fileProcessAbortRef.current !== controller) {
            break;
          }
          processed.push(...sheets);
          currentUsedSlots += sheets.length;
        } else {
          const attachment = await processReferenceImageFile(file, 'both');
          if (controller.signal.aborted || fileProcessAbortRef.current !== controller) {
            break;
          }
          processed.push(attachment);
          currentUsedSlots += 1;
        }
      }

      if (controller.signal.aborted || fileProcessAbortRef.current !== controller) {
        return;
      }

      if (processed.length > 0) {
        setPendingAttachments((prev) =>
          [...prev, ...processed].slice(0, effectiveAttachmentSlotLimit)
        );
      }

      if (skippedNotice) {
        setErrorMessage(skippedNotice);
      } else if (aiProvider === 'groq') {
        if (!isGroqVisionModel(activeGroqModel)) {
          setErrorMessage(
            `The active Groq model (${activeGroqModel}) only supports text. Switch to Gemini or select Qwen 3.8 27B (or a custom vision model ID) under Model & API Settings before sending visual references.`
          );
        } else {
          const totalBytes = [...pendingAttachments, ...processed].reduce(
            (sum, att) => sum + (att.dataUrl?.length || att.base64Data?.length || 0),
            0
          );
          if (totalBytes > 3_400_000) {
            const sizeMb = (totalBytes / (1024 * 1024)).toFixed(1);
            setErrorMessage(
              `Attached media (${sizeMb} MB) exceeds Groq's ~4 MB request limit. Remove an attachment or switch to Google Gemini.`
            );
          }
        }
      }
    } catch (err: any) {
      if (
        err?.name === 'AbortError' ||
        controller.signal.aborted ||
        fileProcessAbortRef.current !== controller
      ) {
        return;
      }
      if (processed.length > 0) {
        setPendingAttachments((prev) =>
          [...prev, ...processed].slice(0, effectiveAttachmentSlotLimit)
        );
      }
      setErrorMessage(
        err?.message || 'Could not process the selected image or video. Please try another file.'
      );
    } finally {
      if (fileProcessAbortRef.current === controller) {
        fileProcessAbortRef.current = null;
        setIsProcessingImage(false);
        setVideoExtractProgress(null);
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleRemovePendingGroup = (attachmentIds: string[]) => {
    const idSet = new Set(attachmentIds);
    setPendingAttachments((prev) => prev.filter((att) => !idSet.has(att.id)));
    setErrorMessage(null);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (
        item.kind === 'file' &&
        (item.type.startsWith('image/') || item.type.startsWith('video/'))
      ) {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      handleAddFiles(pastedFiles);
    }
  };

  const handleSend = async (textToSend?: string) => {
    const rawText = (textToSend !== undefined ? textToSend : inputText).trim();
    const attachmentsToSend = textToSend !== undefined ? [] : pendingAttachments;
    const messageContent = rawText || buildDefaultImagePrompt(attachmentsToSend);
    if (!messageContent || isSending || isProcessingImage) return;

    if (!apiKey || !apiKey.trim()) {
      const providerLabel = aiProvider === 'groq' ? 'Groq' : 'Gemini';
      setErrorMessage(`A ${providerLabel} API key is required to talk with the assistant. Please add your key under Model & API Settings in the generator.`);
      return;
    }

    if (aiProvider === 'groq' && attachmentsToSend.length > 0) {
      const currentGroqModel = resolveDefaultGroqModel(groqModel, modelQuality);
      if (!isGroqVisionModel(currentGroqModel)) {
        setErrorMessage(`The active Groq model (${currentGroqModel}) only supports text. Switch to Gemini or select Qwen 3.8 27B (or a custom vision model ID) under Model & API Settings to analyze reference images.`);
        return;
      }
      const maxGroqImages = getMaxImagesForProvider('groq', currentGroqModel);
      if (attachmentsToSend.length > maxGroqImages) {
        setErrorMessage(`The active Groq model (${currentGroqModel}) accepts up to ${maxGroqImages} reference images per message. Remove extra images or switch to Gemini for up to ${MAX_ASSISTANT_IMAGES} images.`);
        return;
      }
    }

    setErrorMessage(null);

    const userMessage: AssistantChatMessage = {
      id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      role: 'user',
      content: messageContent,
      attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
      timestamp: Date.now(),
    };

    const previousMessages = messages;
    const nextHistoryWithUser = [...previousMessages, userMessage];
    setMessages(nextHistoryWithUser);
    if (textToSend === undefined) {
      setInputText('');
      setPendingAttachments([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
    setIsSending(true);

    requestAbortRef.current?.abort();
    const controller = new AbortController();
    requestAbortRef.current = controller;
    const sendId = ++activeSendNonceRef.current;
    const clearNonceAtStart = clearedNonceRef.current;

    try {
      const reply = await sendChatMessage(
        previousMessages,
        messageContent,
        apiKey,
        modelQuality,
        aiProvider,
        groqModel,
        storyContext,
        attachmentsToSend,
        controller.signal
      );
      if (
        controller.signal.aborted ||
        sendId !== activeSendNonceRef.current ||
        clearNonceAtStart !== clearedNonceRef.current
      ) {
        return;
      }
      const assistantMessage: AssistantChatMessage = {
        id: `assistant-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        role: 'assistant',
        content: reply,
        timestamp: Date.now(),
      };
      setMessages([...nextHistoryWithUser, assistantMessage]);
    } catch (err: any) {
      const wasClearedOrSuperseded =
        clearNonceAtStart !== clearedNonceRef.current || sendId !== activeSendNonceRef.current;
      if (!wasClearedOrSuperseded) {
        // Preserve the user's draft and attached images on error or drawer close
        setMessages(previousMessages);
        if (textToSend === undefined) {
          setInputText(rawText);
          setPendingAttachments(attachmentsToSend);
        }
        if (err?.name !== 'AbortError') {
          setErrorMessage(
            err?.message || 'An error occurred while connecting to the assistant. Please try again.'
          );
        }
      }
    } finally {
      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
        setIsSending(false);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) {
      if (requestAbortRef.current) {
        requestAbortRef.current.abort();
        requestAbortRef.current = null;
        setIsSending(false);
      }
      if (fileProcessAbortRef.current) {
        fileProcessAbortRef.current.abort();
        fileProcessAbortRef.current = null;
        setIsProcessingImage(false);
        setVideoExtractProgress(null);
      }
    }
  }, [isOpen]);

  useEffect(() => {
    const timers = drawerTimersRef.current;
    return () => {
      requestAbortRef.current?.abort();
      fileProcessAbortRef.current?.abort();
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
    };
  }, []);

  const handleEditPrompt = (text: string) => {
    if (isSending) return;
    setInputText(text);
    setErrorMessage(null);
    scheduleDrawerTimer(() => {
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(text.length, text.length);
      }
    }, 50);
  };

  const handleClearHistory = () => {
    clearedNonceRef.current += 1;
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;
    clearStoredChatHistory();
    setMessages([]);
    setPendingAttachments([]);
    setAppliedStyleRevisions({});
    setErrorMessage(null);
    setIsSending(false);
  };

  const handleCopyText = async (id: string, text: string) => {
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedId(id);
      scheduleDrawerTimer(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } else {
      setErrorMessage('Unable to copy to clipboard. Check browser permissions and try again.');
    }
  };

  const handleApplyToGenerator = (id: string, text: string) => {
    if (onApplyStoryIdea) {
      onApplyStoryIdea(text);
      setAppliedId(id);
      scheduleDrawerTimer(() => setAppliedId(null), 2500);
      onClose();
    }
  };

  // Revision action handlers
  const handleApplyBeatRevision = (tagId: string, sceneIndex: number, beatIndex: number, newPrompt: string) => {
    if (!currentResult || !onUpdateBeatPrompt) return;
    const targetScene = currentResult.scenes.find((s) => s.index === sceneIndex);
    const targetBeat = targetScene?.beats.find((b) => b.beatIndex === beatIndex);
    const originalPrompt = targetBeat?.imagePrompt || '';

    onUpdateBeatPrompt(sceneIndex, beatIndex, newPrompt);
    setAppliedRevisions((prev) => ({
      ...prev,
      [tagId]: {
        previousPrompt: originalPrompt,
        previousBeat: targetBeat ? { ...targetBeat } : undefined,
        label: `Scene ${sceneIndex} Beat ${beatIndex}`,
      },
    }));
  };

  const handleUndoBeatRevision = (tagId: string, sceneIndex: number, beatIndex: number) => {
    const revision = appliedRevisions[tagId];
    if (!revision || !onUpdateBeatPrompt) return;
    onUpdateBeatPrompt(sceneIndex, beatIndex, revision.previousPrompt, {
      isUndo: true,
      previousBeat: revision.previousBeat,
    });
    setAppliedRevisions((prev) => {
      const next = { ...prev };
      delete next[tagId];
      return next;
    });
  };

  const handleApplyThumbnailRevision = (tagId: string, newPrompt: string) => {
    if (!currentResult || !onUpdateThumbnailPrompt) return;
    const originalPrompt = currentResult.thumbnail?.compiledPrompt || '';
    onUpdateThumbnailPrompt(newPrompt);
    setAppliedRevisions((prev) => ({
      ...prev,
      [tagId]: {
        previousPrompt: originalPrompt,
        label: 'Cover Thumbnail',
      },
    }));
  };

  const handleUndoThumbnailRevision = (tagId: string) => {
    const revision = appliedRevisions[tagId];
    if (!revision || !onUpdateThumbnailPrompt) return;
    onUpdateThumbnailPrompt(revision.previousPrompt);
    setAppliedRevisions((prev) => {
      const next = { ...prev };
      delete next[tagId];
      return next;
    });
  };

  const handleApplyCtaRevision = (tagId: string, newPrompt: string) => {
    if (!currentResult || !onUpdateCtaPrompt) return;
    const originalPrompt = currentResult.ctaPrompt?.compiledPrompt || '';
    onUpdateCtaPrompt(newPrompt);
    setAppliedRevisions((prev) => ({
      ...prev,
      [tagId]: {
        previousPrompt: originalPrompt,
        label: 'CTA Outro',
      },
    }));
  };

  const handleUndoCtaRevision = (tagId: string) => {
    const revision = appliedRevisions[tagId];
    if (!revision || !onUpdateCtaPrompt) return;
    onUpdateCtaPrompt(revision.previousPrompt);
    setAppliedRevisions((prev) => {
      const next = { ...prev };
      delete next[tagId];
      return next;
    });
  };

  const handleApplyCharacterStyleRevision = (tagId: string, newStyle: string) => {
    if (!onApplyCharacterStyle) return;
    const previousStyle = currentCharacterStyle || '';
    onApplyCharacterStyle(newStyle);
    setAppliedStyleRevisions((prev) => ({
      ...prev,
      [tagId]: {
        previousStyle,
      },
    }));
    onClose();
  };

  const handleUndoCharacterStyleRevision = (tagId: string) => {
    const revision = appliedStyleRevisions[tagId];
    if (!revision || !onApplyCharacterStyle) return;
    onApplyCharacterStyle(revision.previousStyle);
    setAppliedStyleRevisions((prev) => {
      const next = { ...prev };
      delete next[tagId];
      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs cursor-pointer"
            aria-hidden="true"
          />

          {/* Drawer panel */}
          <motion.div
            ref={drawerRef}
            tabIndex={-1}
            id="assistant-drawer-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 280 }}
            className="relative w-full sm:w-[480px] md:w-[540px] h-full bg-[#0C0C0B] border-l border-white/10 flex flex-col shadow-2xl z-10 font-narrative focus:outline-none"
            role="dialog"
            aria-modal="true"
            aria-labelledby="assistant-drawer-title"
          >
            {/* Header */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-white/10 bg-[#111110] flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-3 min-w-0">
                <div className="w-8 h-8 border border-white/30 flex items-center justify-center rounded-[2px] bg-[#1A1A18] text-white shrink-0">
                  <Sparkles className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0">
                  <h2 id="assistant-drawer-title" className="text-sm sm:text-base font-display text-white tracking-tight truncate">
                    StoryFrame Assistant
                  </h2>
                  {currentResult && (
                    <div className="flex items-center gap-1.5 mt-0.5 truncate">
                      <span className="inline-block w-1.5 h-1.5 rounded-[1px] bg-emerald-400 shrink-0" />
                      <span className="text-[10px] font-mono text-emerald-400 truncate">
                        {currentResult.title || 'Current Story'} ({currentResult.scenes?.length || 0}S / {currentResult.scenes?.reduce((acc, s) => acc + (s.beats?.length || 0), 0) || 0}B)
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center space-x-1 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="p-2 text-[#8C8C86] hover:text-white hover:bg-white/5 rounded-[2px] transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                    title="Clear Chat History"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="p-2 text-[#8C8C86] hover:text-white hover:bg-white/5 rounded-[2px] transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                  title="Close Assistant"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* API Key Missing Notice */}
            {!apiKey && (
              <div className="mx-4 mt-3 p-3 bg-[#181816] border border-amber-500/30 rounded-[2px] shrink-0 text-xs">
                <div className="flex items-start space-x-2.5">
                  <Key className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="text-[#E6E6DF] leading-relaxed">
                      To talk with the assistant, please configure your {aiProvider === 'groq' ? 'Groq' : 'Gemini'} API key in Model &amp; API Settings.
                    </p>
                    {onOpenModelOptions && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenModelOptions();
                        }}
                        className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-mono text-white underline underline-offset-2 hover:text-[#D4D4D0] cursor-pointer"
                      >
                        <span>Open Model &amp; API Settings</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Messages Body */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
              {messages.length === 0 ? (
                <div className="py-6 flex flex-col items-center text-center space-y-4">
                  <div className="w-12 h-12 border border-white/20 rounded-[2px] bg-[#141412] flex items-center justify-center">
                    <MessageSquare className="w-6 h-6 text-[#A0A09A]" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <h3 className="text-base font-display text-white">
                      StoryFrame Assistant
                    </h3>
                  </div>

                  {/* Starter Chips */}
                  <div className="w-full pt-3 text-left space-y-2">
                    <span className="font-editorial-meta text-[10px] text-[#7A7A74] tracking-widest block uppercase">
                      Suggested Inquiries
                    </span>
                    <div className="flex flex-col gap-2">
                      {starterPrompts.map((starter) => (
                        <button
                          key={starter.label}
                          type="button"
                          onClick={() => handleSend(starter.query)}
                          disabled={isSending || !apiKey}
                          className="w-full text-left p-2.5 text-xs bg-[#121211] border border-white/10 hover:border-white/30 text-[#D4D4CE] hover:text-white rounded-[2px] transition-colors flex items-center justify-between group disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <span className="font-narrative">{starter.label}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-[#6E6E68] group-hover:text-white transition-colors" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const segments = isUser ? [] : parseMessageSegments(msg.content, msg.id);
                  const plainStoryText = isUser
                    ? ''
                    : segments
                        .filter((seg): seg is Extract<typeof seg, { type: 'text' }> => seg.type === 'text')
                        .map((seg) => seg.content.trim())
                        .filter(Boolean)
                        .join('\n\n')
                        .trim();
                  const hasActionTags = segments.some((seg) => seg.type !== 'text');
                  const plainWordCount = plainStoryText ? plainStoryText.split(/\s+/).filter(Boolean).length : 0;
                  const isShortClarifyingQuestion =
                    plainStoryText.length < 140 && /\?\s*$/.test(plainStoryText);
                  const canUseInGenerator =
                    Boolean(onApplyStoryIdea) &&
                    plainStoryText.length >= 45 &&
                    plainWordCount >= 8 &&
                    !isShortClarifyingQuestion &&
                    (!hasActionTags || plainStoryText.length >= 180);

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center space-x-2 mb-1">
                        <span className="font-editorial-meta text-[9px] text-[#7A7A74] tracking-widest">
                          {isUser ? 'YOU' : 'STORYFRAME ASSISTANT'}
                        </span>
                      </div>

                      {isUser ? (
                        <div className="max-w-[92%] p-3.5 rounded-[2px] text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words bg-[#1E1E1C] border border-white/20 text-white space-y-2.5">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {groupAttachmentsForDisplay(msg.attachments).map((item) => (
                                <div
                                  key={item.key}
                                  className="relative group rounded-[4px] border border-white/20 bg-[#121211] overflow-hidden"
                                  title={
                                    item.isVideo
                                      ? `${item.name} (${item.durationLabel}, ${item.totalFrames} frames)`
                                      : item.name
                                  }
                                >
                                  {item.dataUrl ? (
                                    <img
                                      src={item.dataUrl}
                                      alt={item.name}
                                      className={`${item.isVideo ? 'w-20 h-14' : 'w-14 h-14'} object-cover block shrink-0`}
                                    />
                                  ) : (
                                    <div
                                      className={`${item.isVideo ? 'w-20 h-14' : 'w-14 h-14'} flex items-center justify-center bg-[#181816] shrink-0`}
                                    >
                                      {item.isVideo ? (
                                        <Film className="w-4 h-4 text-[#8C8C86]" />
                                      ) : (
                                        <ImageIcon className="w-4 h-4 text-[#8C8C86]" />
                                      )}
                                    </div>
                                  )}
                                  {item.isVideo && item.durationLabel && (
                                    <span className="absolute bottom-1 left-1 px-1 py-0.5 bg-black/85 text-[#F5F5F0] text-[9px] font-mono rounded-[2px] border border-white/15 leading-none">
                                      {item.durationLabel}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <div>{msg.content}</div>
                        </div>
                      ) : (
                        <div className="w-full max-w-[96%] space-y-2.5">
                          {segments.map((seg, sIdx) => {
                            if (seg.type === 'text') {
                              return (
                                <div
                                  key={`text-${sIdx}`}
                                  className="p-3.5 rounded-[2px] text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words bg-[#131312] border border-white/10 text-[#E8E8E2]"
                                >
                                  {seg.content}
                                </div>
                              );
                            }

                            if (seg.type === 'revise_beat') {
                              const isApplied = Boolean(appliedRevisions[seg.tagId]);
                              const isTargetAvailable = Boolean(currentResult?.scenes?.some((s) => s.index === seg.scene));

                              return (
                                <div
                                  key={seg.tagId}
                                  className="p-3.5 bg-[#161614] border border-white/20 rounded-[2px] space-y-2.5 shadow-md"
                                >
                                  <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
                                    <div className="flex items-center gap-1.5">
                                      <Layers size={13} className="text-white shrink-0" />
                                      <span className="font-editorial-meta text-[10px] text-white uppercase tracking-wider font-semibold">
                                        Scene {seg.scene} - Beat {seg.beat} Prompt Revision
                                      </span>
                                    </div>
                                    {isApplied && (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-1.5 py-0.5 rounded-[1px]">
                                        <Check size={10} />
                                        <span>Applied</span>
                                      </span>
                                    )}
                                  </div>

                                  <div className="p-2.5 bg-[#0C0C0B] border border-white/10 rounded-[2px] text-xs font-mono text-[#D4D4CE] leading-relaxed select-all max-h-48 overflow-y-auto">
                                    {seg.prompt}
                                  </div>

                                  <div className="flex items-center flex-wrap gap-2 pt-1">
                                    {isTargetAvailable && (
                                      <>
                                        {!isApplied ? (
                                          <button
                                            type="button"
                                            onClick={() => handleApplyBeatRevision(seg.tagId, seg.scene, seg.beat, seg.prompt)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-black text-xs font-semibold rounded-[2px] hover:bg-[#EAEAE5] transition-colors cursor-pointer"
                                          >
                                            <Check size={12} />
                                            <span>Apply to Storyboard</span>
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => handleUndoBeatRevision(seg.tagId, seg.scene, seg.beat)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#222220] text-[#D4D4CE] border border-white/20 text-xs rounded-[2px] hover:text-white hover:border-white transition-colors cursor-pointer"
                                          >
                                            <RotateCcw size={12} />
                                            <span>Undo Change</span>
                                          </button>
                                        )}
                                      </>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleCopyText(seg.tagId, seg.prompt)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#1C1C1A] text-[#B0B0A8] hover:text-white border border-white/10 text-xs rounded-[2px] transition-colors cursor-pointer"
                                      title="Copy revised prompt"
                                    >
                                      {copiedId === seg.tagId ? (
                                        <>
                                          <Check size={12} className="text-emerald-400" />
                                          <span className="text-emerald-400">Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy size={12} />
                                          <span>Copy Prompt</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            if (seg.type === 'revise_thumbnail') {
                              const isApplied = Boolean(appliedRevisions[seg.tagId]);
                              const isTargetAvailable = Boolean(currentResult?.thumbnail);

                              return (
                                <div
                                  key={seg.tagId}
                                  className="p-3.5 bg-[#161614] border border-white/20 rounded-[2px] space-y-2.5 shadow-md"
                                >
                                  <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
                                    <div className="flex items-center gap-1.5">
                                      <ImageIcon size={13} className="text-white shrink-0" />
                                      <span className="font-editorial-meta text-[10px] text-white uppercase tracking-wider font-semibold">
                                        Cover Thumbnail Revision
                                      </span>
                                    </div>
                                    {isApplied && (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-1.5 py-0.5 rounded-[1px]">
                                        <Check size={10} />
                                        <span>Applied</span>
                                      </span>
                                    )}
                                  </div>

                                  <div className="p-2.5 bg-[#0C0C0B] border border-white/10 rounded-[2px] text-xs font-mono text-[#D4D4CE] leading-relaxed select-all max-h-48 overflow-y-auto">
                                    {seg.prompt}
                                  </div>

                                  <div className="flex items-center flex-wrap gap-2 pt-1">
                                    {isTargetAvailable && (
                                      <>
                                        {!isApplied ? (
                                          <button
                                            type="button"
                                            onClick={() => handleApplyThumbnailRevision(seg.tagId, seg.prompt)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-black text-xs font-semibold rounded-[2px] hover:bg-[#EAEAE5] transition-colors cursor-pointer"
                                          >
                                            <Check size={12} />
                                            <span>Apply to Storyboard</span>
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => handleUndoThumbnailRevision(seg.tagId)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#222220] text-[#D4D4CE] border border-white/20 text-xs rounded-[2px] hover:text-white hover:border-white transition-colors cursor-pointer"
                                          >
                                            <RotateCcw size={12} />
                                            <span>Undo Change</span>
                                          </button>
                                        )}
                                      </>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleCopyText(seg.tagId, seg.prompt)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#1C1C1A] text-[#B0B0A8] hover:text-white border border-white/10 text-xs rounded-[2px] transition-colors cursor-pointer"
                                      title="Copy revised prompt"
                                    >
                                      {copiedId === seg.tagId ? (
                                        <>
                                          <Check size={12} className="text-emerald-400" />
                                          <span className="text-emerald-400">Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy size={12} />
                                          <span>Copy Prompt</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            if (seg.type === 'revise_cta') {
                              const isApplied = Boolean(appliedRevisions[seg.tagId]);
                              const isTargetAvailable = Boolean(currentResult);

                              return (
                                <div
                                  key={seg.tagId}
                                  className="p-3.5 bg-[#161614] border border-white/20 rounded-[2px] space-y-2.5 shadow-md"
                                >
                                  <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
                                    <div className="flex items-center gap-1.5">
                                      <Sparkles size={13} className="text-white shrink-0" />
                                      <span className="font-editorial-meta text-[10px] text-white uppercase tracking-wider font-semibold">
                                        Call-to-Action Outro Revision
                                      </span>
                                    </div>
                                    {isApplied && (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-1.5 py-0.5 rounded-[1px]">
                                        <Check size={10} />
                                        <span>Applied</span>
                                      </span>
                                    )}
                                  </div>

                                  <div className="p-2.5 bg-[#0C0C0B] border border-white/10 rounded-[2px] text-xs font-mono text-[#D4D4CE] leading-relaxed select-all max-h-48 overflow-y-auto">
                                    {seg.prompt}
                                  </div>

                                  <div className="flex items-center flex-wrap gap-2 pt-1">
                                    {isTargetAvailable && (
                                      <>
                                        {!isApplied ? (
                                          <button
                                            type="button"
                                            onClick={() => handleApplyCtaRevision(seg.tagId, seg.prompt)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-black text-xs font-semibold rounded-[2px] hover:bg-[#EAEAE5] transition-colors cursor-pointer"
                                          >
                                            <Check size={12} />
                                            <span>Apply to Storyboard</span>
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => handleUndoCtaRevision(seg.tagId)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#222220] text-[#D4D4CE] border border-white/20 text-xs rounded-[2px] hover:text-white hover:border-white transition-colors cursor-pointer"
                                          >
                                            <RotateCcw size={12} />
                                            <span>Undo Change</span>
                                          </button>
                                        )}
                                      </>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleCopyText(seg.tagId, seg.prompt)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#1C1C1A] text-[#B0B0A8] hover:text-white border border-white/10 text-xs rounded-[2px] transition-colors cursor-pointer"
                                      title="Copy revised prompt"
                                    >
                                      {copiedId === seg.tagId ? (
                                        <>
                                          <Check size={12} className="text-emerald-400" />
                                          <span className="text-emerald-400">Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy size={12} />
                                          <span>Copy Prompt</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            if (seg.type === 'apply_character_style') {
                              const isApplied = Boolean(appliedStyleRevisions[seg.tagId]);

                              return (
                                <div
                                  key={seg.tagId}
                                  className="p-3.5 bg-[#161614] border border-white/20 rounded-[2px] space-y-2.5 shadow-md"
                                >
                                  <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
                                    <div className="flex items-center gap-1.5">
                                      <Palette size={13} className="text-white shrink-0" />
                                      <span className="font-editorial-meta text-[10px] text-white uppercase tracking-wider font-semibold">
                                        Character and Visual Style Lock
                                      </span>
                                    </div>
                                    {isApplied && (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-1.5 py-0.5 rounded-[1px]">
                                        <Check size={10} />
                                        <span>Applied to Generator</span>
                                      </span>
                                    )}
                                  </div>

                                  <div className="p-2.5 bg-[#0C0C0B] border border-white/10 rounded-[2px] text-xs font-mono text-[#D4D4CE] leading-relaxed select-all max-h-48 overflow-y-auto">
                                    {seg.style}
                                  </div>

                                  <div className="flex items-center flex-wrap gap-2 pt-1">
                                    {onApplyCharacterStyle && (
                                      <>
                                        {!isApplied ? (
                                          <button
                                            type="button"
                                            onClick={() => handleApplyCharacterStyleRevision(seg.tagId, seg.style)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-black text-xs font-semibold rounded-[2px] hover:bg-[#EAEAE5] transition-colors cursor-pointer"
                                          >
                                            <Check size={12} />
                                            <span>Use Character &amp; Style</span>
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => handleUndoCharacterStyleRevision(seg.tagId)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#222220] text-[#D4D4CE] border border-white/20 text-xs rounded-[2px] hover:text-white hover:border-white transition-colors cursor-pointer"
                                          >
                                            <RotateCcw size={12} />
                                            <span>Undo Change</span>
                                          </button>
                                        )}
                                      </>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleCopyText(seg.tagId, seg.style)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#1C1C1A] text-[#B0B0A8] hover:text-white border border-white/10 text-xs rounded-[2px] transition-colors cursor-pointer"
                                      title="Copy character and visual style"
                                    >
                                      {copiedId === seg.tagId ? (
                                        <>
                                          <Check size={12} className="text-emerald-400" />
                                          <span className="text-emerald-400">Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy size={12} />
                                          <span>Copy Style</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            return null;
                          })}
                        </div>
                      )}

                      {/* User message edit button */}
                      {isUser && !isSending && (
                        <div className="mt-1 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => handleEditPrompt(msg.content)}
                            className="p-1.5 text-[#8C8C86] hover:text-white hover:bg-white/5 transition-colors rounded-[2px] cursor-pointer"
                            title="Edit Prompt"
                            aria-label="Edit Prompt"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Assistant message action buttons */}
                      {!isUser && (
                        <div className="mt-1 flex items-center space-x-1">
                          <button
                            type="button"
                            onClick={() => handleCopyText(msg.id, msg.content)}
                            className="p-1.5 text-[#8C8C86] hover:text-white hover:bg-white/5 transition-colors rounded-[2px] cursor-pointer"
                            title={copiedId === msg.id ? 'Copied' : 'Copy'}
                            aria-label={copiedId === msg.id ? 'Copied' : 'Copy'}
                          >
                            {copiedId === msg.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {canUseInGenerator && (
                            <button
                              type="button"
                              onClick={() => handleApplyToGenerator(msg.id, plainStoryText)}
                              className="p-1.5 text-[#8C8C86] hover:text-white hover:bg-white/5 transition-colors rounded-[2px] cursor-pointer"
                              title={appliedId === msg.id ? 'Applied' : 'Use in Generator'}
                              aria-label={appliedId === msg.id ? 'Applied' : 'Use in Generator'}
                            >
                              {appliedId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {/* Streaming / Loading Skeleton */}
              {isSending && (
                <div className="flex flex-col items-start space-y-1">
                  <span className="font-editorial-meta text-[9px] text-[#7A7A74] tracking-widest">
                    STORYFRAME ASSISTANT
                  </span>
                  <div className="p-3.5 bg-[#131312] border border-white/10 rounded-[2px] max-w-[85%] space-y-2">
                    <div className="flex items-center space-x-2 text-xs text-[#8C8C86]">
                      <span className="inline-block w-2 h-2 rounded-[1px] bg-white animate-pulse" />
                      <span className="font-mono text-[11px]">
                        Thinking with {aiProvider === 'groq' ? 'Groq' : 'Gemini'}...
                      </span>
                    </div>
                    <div className="space-y-1.5 w-48 sm:w-64 pt-1">
                      <div className="h-2 bg-white/10 rounded-[1px] animate-pulse" />
                      <div className="h-2 bg-white/10 rounded-[1px] animate-pulse w-4/5" />
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Footer Input Composer */}
            <div className="p-3 sm:p-4 border-t border-white/10 bg-[#111110] shrink-0 space-y-2.5">
              {/* Error Banner */}
              {errorMessage && (
                <div
                  role="alert"
                  className="p-2.5 bg-[#1D1414] border border-red-500/40 rounded-[2px] flex items-start justify-between gap-2 text-xs text-red-200"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span className="leading-relaxed break-words">{errorMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorMessage(null)}
                    aria-label="Dismiss Error"
                    className="p-1 text-red-300 hover:text-white rounded-[2px] shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Attached Reference Images / Video Extraction Preview Bar */}
              {(pendingDisplayGroups.length > 0 || isProcessingImage) && (
                <div className="flex flex-wrap items-center gap-2">
                  {pendingDisplayGroups.map((item) => (
                    <div
                      key={item.key}
                      className={`relative group ${
                        item.isVideo ? 'w-20 h-14' : 'w-14 h-14'
                      } bg-[#181816] border border-white/25 rounded-[4px] overflow-hidden shrink-0`}
                      title={
                        item.isVideo
                          ? `${item.name} (${item.durationLabel}, ${item.totalFrames} frames sampled)`
                          : item.name
                      }
                    >
                      <img
                        src={item.dataUrl}
                        alt={item.name}
                        className="w-full h-full object-cover block"
                      />
                      {item.isVideo && item.durationLabel && (
                        <span className="absolute bottom-1 left-1 z-10 inline-flex items-center gap-1 px-1 py-0.5 bg-black/85 text-[#F5F5F0] text-[9px] font-mono rounded-[2px] border border-white/15 leading-none pointer-events-none">
                          <Film className="w-2.5 h-2.5 text-amber-300" />
                          <span>{item.durationLabel}</span>
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemovePendingGroup(item.attachmentIds)}
                        aria-label={`Remove ${item.name}`}
                        title={item.isVideo ? 'Remove video' : 'Remove image'}
                        className="absolute top-1 right-1 z-10 w-5 h-5 flex items-center justify-center bg-black/85 hover:bg-red-600 text-white border border-white/25 rounded-[4px] transition-colors cursor-pointer focus:outline-none focus:ring-1 focus:ring-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {isProcessingImage && (
                    <div className="h-14 px-3 bg-[#181816] border border-white/15 rounded-[4px] flex items-center gap-2">
                      <div className="w-4 h-4 bg-white/15 rounded-[2px] animate-pulse shrink-0" />
                      <span className="text-[11px] font-mono text-[#B8B8B0] whitespace-nowrap">
                        {videoExtractProgress
                          ? `Sampling video frames (${videoExtractProgress.completed}/${videoExtractProgress.total})...`
                          : 'Preparing media...'}
                      </span>
                    </div>
                  )}
                  <span className="text-[10px] font-mono text-[#8C8C86] ml-auto">
                    {pendingAttachments.length}/{effectiveAttachmentSlotLimit} slots
                  </span>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend();
                }}
                className="w-full"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/heic,image/heif,video/mp4,video/webm,video/quicktime,video/x-m4v"
                  multiple
                  className="hidden"
                  onChange={(e) => handleAddFiles(e.target.files)}
                />
                <div className="flex items-center gap-2 p-2 sm:p-2.5 bg-[#181816] border border-white/15 focus-within:border-white/50 rounded-[4px] transition-colors">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={
                      isSending ||
                      isProcessingImage ||
                      !apiKey ||
                      pendingAttachments.length >= effectiveAttachmentSlotLimit
                    }
                    aria-label="Attach Reference Image or Video"
                    title={
                      isGroqTextOnly
                        ? `Current Groq model (${activeGroqModel}) is text-only; switch to Gemini or select Qwen 3.8 27B (or a custom vision model ID)`
                        : pendingAttachments.length >= effectiveAttachmentSlotLimit
                          ? `Maximum ${effectiveAttachmentSlotLimit} reference slots attached`
                          : 'Attach reference image or video (max 1m 30s, 50MB)'
                    }
                    className="shrink-0 w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-[#121211] hover:bg-[#222220] text-[#D4D4CE] hover:text-white rounded-[4px] border border-white/15 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer focus:outline-none focus:ring-1 focus:ring-white"
                  >
                    <ImagePlus className="w-4 h-4" />
                  </button>

                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={inputText}
                    onChange={(e) => {
                      setInputText(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
                    }}
                    onPaste={handlePaste}
                    onKeyDown={handleKeyDown}
                    disabled={isSending || !apiKey}
                    placeholder={
                      !apiKey
                        ? 'Configure API key in generator...'
                        : pendingAttachments.length > 0
                          ? 'Describe how to use this reference, or press Send to analyze...'
                          : currentResult 
                            ? 'e.g. In S1 B2 change prompt, or attach a style image/video...'
                            : 'Ask a question, request a story, or attach a style image or video...'
                    }
                    className="flex-1 min-w-0 bg-transparent border-0 text-white placeholder-[#6E6E68] text-sm sm:text-xs px-1 py-1 focus:outline-none resize-none leading-relaxed font-narrative disabled:opacity-50 disabled:cursor-not-allowed max-h-28 overflow-y-auto"
                  />

                  <button
                    type="submit"
                    disabled={(!inputText.trim() && pendingAttachments.length === 0) || isSending || isProcessingImage || !apiKey}
                    aria-label="Send Message"
                    title="Send message (Enter)"
                    className="shrink-0 w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-white hover:bg-[#EAEAE5] active:bg-[#D4D4CE] text-black rounded-[2px] border border-white transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer focus:outline-none focus:ring-1 focus:ring-white"
                  >
                    <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-black" />
                  </button>
                </div>
              </form>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
