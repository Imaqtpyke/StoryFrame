import { useState, FormEvent, MouseEvent, useEffect, useRef } from 'react';
import CustomDropdown, { DropdownOption } from './CustomDropdown';
import { useApiKey } from '../context/ApiKeyContext';
import {
  StoryFormat,
  GenerateStoryRequest,
  GenerationMode,
  VideoWorkflowMode,
  CustomSceneDefinition,
  ActivePage,
  AiProvider,
  GeminiModelQuality,
  StoryGenerationResult,
} from '../types';
import { stripInlineBeatMarkers } from '../services/stage0Prepare';
import {
  RefreshCw,
  AlertCircle,
  Eye,
  EyeOff,
  Trash2,
  CheckCircle2,
  Sparkles,
  Zap,
  Film,
  ChevronDown,
  ChevronUp,
  Bookmark,
  X,
  Dices,
} from 'lucide-react';
import { parseManuscriptMarkdown } from '../services/scriptParser';
import {
  StylePreset,
  loadStylePresets,
  saveStylePreset,
  deleteStylePreset,
  applyStylePresetToState,
} from '../services/stylePresetStorage';

interface GeneratorFormProps {
  onSubmit: (data: GenerateStoryRequest) => void;
  isLoading: boolean;
  errorMessage: string | null;
  onNavigate?: (page: ActivePage) => void;
  initialValues?: GenerateStoryRequest | null;
  openModelOptionsTrigger?: number;
  onDirectResult?: (result: StoryGenerationResult, request: GenerateStoryRequest) => void;
  externalCharacterStyle?: { style: string; nonce: number } | null;
}

const RANDOM_STORIES: string[] = [
  "A lonely clockmaker discovers an ancient mechanical pocket watch that ticks backward, rewinding the room around him by thirty seconds whenever he presses the winding crown.",
  "Two deep-sea marine biologists in a research submersible encounter an illuminated underwater metropolis buried inside the Mariana Trench that responds to sonar pulses with musical harmonics.",
  "A ramen chef operates a midnight street stall at a forgotten Tokyo crossroads that only spirits and wandering ghosts can see, serving warm broth that restores mortal memories.",
  "An archivist in a grand subterranean library unearths an unwritten leather tome whose ink forms words only when illuminated by starlight, revealing the secret history of an extinct solar system.",
  "A solo astronaut stranded on a terraformed greenhouse asteroid tends to an alien bioluminescent flora that produces breathable oxygen and whispers echoes of Earth's radio broadcasts.",
  "A young street photographer in 1980s Neo-Seoul develops black-and-white film that unexpectedly captures future headlines ten minutes before they happen.",
  "A silent desert nomad guides a caravan of solar-powered mechanical beasts across an endless dune sea, seeking an oasis made entirely of crystallized mirrors.",
];

const SHORT_PLATFORMS: DropdownOption[] = [
  { value: 'TikTok', label: 'TikTok', sublabel: '9:16 vertical' },
  { value: 'Instagram Reels', label: 'Instagram Reels', sublabel: '9:16 vertical' },
  { value: 'YouTube Shorts', label: 'YouTube Shorts', sublabel: '9:16 vertical' },
  { value: 'Facebook Reels', label: 'Facebook Reels', sublabel: '9:16 vertical' },
  { value: 'General/Any (9:16)', label: 'General / Any', sublabel: '9:16 vertical' },
];

const LONG_PLATFORMS: DropdownOption[] = [
  { value: 'YouTube', label: 'YouTube', sublabel: '16:9 widescreen' },
  { value: 'General/Any (16:9)', label: 'General / Any', sublabel: '16:9 widescreen' },
];

const BEAT_PACING_OPTIONS: DropdownOption[] = [
  { value: 'automatic', label: 'Automatic' },
  { value: 'custom', label: 'Manual' },
];

const ASPECT_RATIO_OPTIONS: DropdownOption[] = [
  { value: 'short', label: '9:16 Short' },
  { value: 'long', label: '16:9 Long' },
];

const VIDEO_DURATIONS: DropdownOption[] = [
  { value: '3', label: '3 seconds', sublabel: 'Google Flow minimum fast cut' },
  { value: '4', label: '4 seconds', sublabel: 'Fast cut / short reaction' },
  { value: '5', label: '5 seconds', sublabel: 'Kling / Runway / Luma standard' },
  { value: '6', label: '6 seconds', sublabel: 'Standard AI clip duration' },
  { value: '7', label: '7 seconds', sublabel: 'Extended shot' },
  { value: '8', label: '8 seconds', sublabel: 'Extended shot' },
  { value: '9', label: '9 seconds', sublabel: 'Extended shot' },
  { value: '10', label: '10 seconds', sublabel: 'Sora / Kling 10s generation' },
  { value: '11', label: '11 seconds', sublabel: 'Long cinematic sequence' },
  { value: '12', label: '12 seconds', sublabel: 'Long cinematic sequence' },
  { value: '13', label: '13 seconds', sublabel: 'Long cinematic sequence' },
  { value: '14', label: '14 seconds', sublabel: 'Long cinematic sequence' },
  { value: '15', label: '15 seconds', sublabel: 'Maximum single-clip generation' },
  { value: 'custom', label: 'Custom seconds', sublabel: 'Specify exact seconds' },
];

const AI_PROVIDER_OPTIONS: DropdownOption[] = [
  {
    value: 'gemini',
    label: 'Google Gemini',
    badge: 'Standard & Pro',
    badgeColor: 'amber',
    description: 'Direct browser execution via Google Generative Language API.',
    icon: <Sparkles size={14} className="text-amber-400 shrink-0" />,
  },
  {
    value: 'groq',
    label: 'Groq Cloud',
    badge: 'Free Tier LPU',
    badgeColor: 'emerald',
    description: 'Ultra-fast inference via console.groq.com/keys with 120B and 27B models.',
    icon: <Zap size={14} className="text-emerald-400 shrink-0" />,
  },
];

const GEMINI_MODEL_OPTIONS: DropdownOption[] = [
  {
    value: 'lite',
    label: 'Gemini 3.1 Flash Lite',
    badge: 'Free Tier Safe',
    badgeColor: 'emerald',
    description: 'Lightweight model with lower token and rate usage to avoid 429 throttling on Free Tier keys.',
  },
  {
    value: 'standard',
    label: 'Gemini 4 Hydrogen',
    badge: 'Standard: Fast',
    badgeColor: 'default',
    description: 'Recommended: High-speed inference and precise narrative scene-to-beat partitioning.',
  },
  {
    value: 'high',
    label: 'Gemini 3.1 Pro Preview',
    badge: 'Pro Tier / Billed',
    badgeColor: 'amber',
    description: 'Deep cinematic reasoning for complex narratives (often requires Cloud Billing / Tier 1).',
  },
];

const GROQ_MODEL_OPTIONS: DropdownOption[] = [
  {
    value: 'openai/gpt-oss-120b',
    label: 'OpenAI GPT-OSS 120B',
    badge: 'Recommended: 120B',
    badgeColor: 'emerald',
    description: 'High-capacity 120B reasoning on Groq LPU hardware for full screenplay breakdowns.',
  },
  {
    value: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B',
    badge: 'Alibaba Cloud',
    badgeColor: 'blue',
    description: 'Versatile 27B reasoning with rapid token generation and structured JSON output.',
  },
  {
    value: 'openai/gpt-oss-20b',
    label: 'OpenAI GPT-OSS 20B',
    badge: 'Ultra Fast',
    badgeColor: 'default',
    description: 'Low-latency 20B model for near-instant scene generation and rapid drafting.',
  },
  {
    value: 'custom',
    label: 'Custom Model ID...',
    badge: 'Custom',
    badgeColor: 'default',
    description: 'Manually specify any model ID from console.groq.com.',
  },
];

export default function GeneratorForm({
  onSubmit,
  isLoading,
  errorMessage,
  onNavigate,
  initialValues,
  openModelOptionsTrigger,
  onDirectResult,
  externalCharacterStyle,
}: GeneratorFormProps) {
  const {
    apiKey,
    hasCustomKey,
    rememberInSession,
    setCustomApiKey,
    clearCustomApiKey,
    modelQuality,
    setModelQuality,
    aiProvider,
    setAiProvider,
    geminiApiKey,
    groqApiKey,
    groqModel,
    setGroqModel,
  } = useApiKey();

  const [generationMode, setGenerationMode] = useState<GenerationMode>(initialValues?.generationMode || 'image');
  const [videoWorkflow, setVideoWorkflow] = useState<VideoWorkflowMode>(initialValues?.videoWorkflow || 'standard');
  const [beatMode, setBeatMode] = useState<'automatic' | 'custom'>(initialValues?.beatMode || 'automatic');
  const [story, setStory] = useState(initialValues?.story || '');
  const [characterStyle, setCharacterStyle] = useState(
    externalCharacterStyle ? externalCharacterStyle.style : (initialValues?.characterStyle || '')
  );
  const appliedExternalStyleNonceRef = useRef<number>(externalCharacterStyle?.nonce || 0);
  const [format, setFormat] = useState<StoryFormat>(initialValues?.format || 'short');
  const [platform, setPlatform] = useState(initialValues?.platform || 'TikTok');
  const initialVideoDurationStr = initialValues?.targetVideoDuration
    ? String(initialValues.targetVideoDuration)
    : '5';
  const initialVideoDurationIsPreset = VIDEO_DURATIONS.some(
    (opt) => opt.value !== 'custom' && opt.value === initialVideoDurationStr
  );
  const [videoDurationValue, setVideoDurationValue] = useState(
    initialVideoDurationIsPreset ? initialVideoDurationStr : 'custom'
  );
  const [customVideoSeconds, setCustomVideoSeconds] = useState(
    initialVideoDurationIsPreset ? '' : initialVideoDurationStr
  );
  const [openingHookPriority, setOpeningHookPriority] = useState<boolean>(Boolean(initialValues?.openingHookPriority));
  const [videoVoiceoverAudio, setVideoVoiceoverAudio] = useState<boolean>(
    initialValues?.videoVoiceoverAudio !== undefined ? Boolean(initialValues.videoVoiceoverAudio) : true
  );
  const [showDirectorControls, setShowDirectorControls] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(!hasCustomKey);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const scheduleTimer = (fn: () => void, delayMs: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, delayMs);
    timersRef.current.add(id);
    return id;
  };

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      activeTimers.forEach((id) => clearTimeout(id));
      activeTimers.clear();
    };
  }, []);

  useEffect(() => {
    if (externalCharacterStyle && externalCharacterStyle.nonce > appliedExternalStyleNonceRef.current) {
      setCharacterStyle(externalCharacterStyle.style);
      appliedExternalStyleNonceRef.current = externalCharacterStyle.nonce;
    }
  }, [externalCharacterStyle]);

  useEffect(() => {
    if (openModelOptionsTrigger && openModelOptionsTrigger > 0) {
      setShowAdvanced(true);
      scheduleTimer(() => {
        const el = document.getElementById('model-options-section');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
    }
  }, [openModelOptionsTrigger]);

  useEffect(() => {
    if (initialValues) {
      setStory(initialValues.story ?? '');
      setCharacterStyle(initialValues.characterStyle ?? '');
      setFormat(initialValues.format ?? 'short');
      setPlatform(initialValues.platform ?? 'TikTok');
      setGenerationMode(initialValues.generationMode ?? 'image');
      setVideoWorkflow(initialValues.videoWorkflow ?? 'standard');
      setBeatMode(initialValues.beatMode ?? 'automatic');
      if (initialValues.targetVideoDuration !== undefined) {
        const strVal = String(initialValues.targetVideoDuration);
        if (VIDEO_DURATIONS.some((opt) => opt.value !== 'custom' && opt.value === strVal)) {
          setVideoDurationValue(strVal);
          setCustomVideoSeconds('');
        } else {
          setVideoDurationValue('custom');
          setCustomVideoSeconds(strVal);
        }
      } else {
        setVideoDurationValue('5');
        setCustomVideoSeconds('');
      }
      setAiProvider(initialValues.aiProvider ?? 'gemini');
      setModelQuality(initialValues.modelQuality ?? 'standard');
      if (initialValues.groqModel !== undefined) setGroqModel(initialValues.groqModel);
      setOpeningHookPriority(Boolean(initialValues.openingHookPriority));
      setVideoVoiceoverAudio(initialValues.videoVoiceoverAudio ?? true);
    }
  }, [initialValues]);

  // Bring Your Own Key (BYOK) State
  const [keyInput, setKeyInput] = useState(apiKey);
  const [showKeyText, setShowKeyText] = useState(false);
  const [rememberOptIn, setRememberOptIn] = useState(rememberInSession);
  const [keyFeedback, setKeyFeedback] = useState<string | null>(null);
  const [formValidationNotice, setFormValidationNotice] = useState<string | null>(null);

  // Channel Style DNA Presets (Extra #2)
  const [stylePresets, setStylePresets] = useState<StylePreset[]>(() => loadStylePresets());
  const [isPresetSaveOpen, setIsPresetSaveOpen] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [presetIncludeFormat, setPresetIncludeFormat] = useState(false);
  const [presetFeedback, setPresetFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Progressive illumination and stage tracking for breakdown generation
  const [progress, setProgress] = useState(0);
  const [progressPhase, setProgressPhase] = useState('');

  useEffect(() => {
    let animationFrameId: number;
    if (isLoading) {
      setProgress(2);
      setProgressPhase('Analyzing screenplay structure...');
      const startTime = performance.now();

      const animate = (currentTime: number) => {
        const elapsed = (currentTime - startTime) / 1000;
        const progressTarget = 96 * (1 - Math.exp(-elapsed / 4.5));
        const p = Math.min(95.8, Math.max(2, progressTarget));

        if (elapsed < 2.8) {
          setProgressPhase('Analyzing screenplay structure...');
        } else if (elapsed < 6.5) {
          setProgressPhase('Extracting character staging and locations...');
        } else if (elapsed < 11.0) {
          setProgressPhase('Directing camera angles and movement...');
        } else if (elapsed < 15.0) {
          setProgressPhase('Synthesizing visual prompts and anchors...');
        } else {
          setProgressPhase('Finalizing production storyboard...');
        }

        setProgress(p);
        animationFrameId = requestAnimationFrame(animate);
      };

      animationFrameId = requestAnimationFrame(animate);
    } else {
      setProgress(0);
      setProgressPhase('');
    }

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, [isLoading]);

  useEffect(() => {
    setKeyInput(aiProvider === 'groq' ? groqApiKey : geminiApiKey);
    setRememberOptIn(rememberInSession);
  }, [aiProvider, geminiApiKey, groqApiKey, rememberInSession]);

  const isKnownGroqModel = GROQ_MODEL_OPTIONS.some((o) => o.value === groqModel && o.value !== 'custom');
  const [customGroqInput, setCustomGroqInput] = useState(
    groqModel === 'custom' || isKnownGroqModel ? '' : groqModel
  );
  const [isCustomGroqMode, setIsCustomGroqMode] = useState(!isKnownGroqModel || groqModel === 'custom');

  useEffect(() => {
    const known = GROQ_MODEL_OPTIONS.some((o) => o.value === groqModel && o.value !== 'custom');
    if (groqModel === 'custom') {
      setIsCustomGroqMode(true);
    } else if (!known && groqModel.trim()) {
      setIsCustomGroqMode(true);
      setCustomGroqInput(groqModel);
    } else if (known) {
      setIsCustomGroqMode(false);
      setCustomGroqInput('');
    }
  }, [groqModel]);

  const handleSelectGroqModel = (val: string) => {
    if (val === 'custom') {
      setIsCustomGroqMode(true);
      setGroqModel(customGroqInput.trim());
    } else {
      setIsCustomGroqMode(false);
      setCustomGroqInput('');
      setGroqModel(val);
    }
  };

  const handleCustomGroqInputChange = (text: string) => {
    setCustomGroqInput(text);
    setIsCustomGroqMode(true);
    setGroqModel(text.trim());
  };

  const handleSwitchProvider = (newProvider: AiProvider) => {
    setAiProvider(newProvider);
    setKeyInput(newProvider === 'groq' ? groqApiKey : geminiApiKey);
    setKeyFeedback(null);
  };

  const handleApplyKey = (e: MouseEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) {
      setKeyFeedback('Please enter an API key before applying.');
      scheduleTimer(() => setKeyFeedback(null), 3000);
      return;
    }
    setCustomApiKey(keyInput.trim(), rememberOptIn, aiProvider);
    setKeyFeedback(
      aiProvider === 'groq'
        ? 'Groq API key applied for this session.'
        : 'Gemini API key applied for this session.'
    );
    setFormValidationNotice(null);
    scheduleTimer(() => setKeyFeedback(null), 4000);
  };

  const handleClearKey = (e: MouseEvent) => {
    e.preventDefault();
    clearCustomApiKey(aiProvider);
    setKeyInput('');
    setRememberOptIn(false);
    setShowKeyText(false);
    setKeyFeedback(aiProvider === 'groq' ? 'Groq key removed from session.' : 'Gemini key removed from session.');
    scheduleTimer(() => setKeyFeedback(null), 3000);
  };

  const handlePickRandomStory = () => {
    const available = RANDOM_STORIES.filter((s) => s !== story);
    const pool = available.length > 0 ? available : RANDOM_STORIES;
    const randomStory = pool[Math.floor(Math.random() * pool.length)];
    if (randomStory) {
      setStory(randomStory);
    }
  };

  const handleFormatChange = (newFormat: StoryFormat) => {
    setFormat(newFormat);
    if (newFormat === 'short') {
      setPlatform('TikTok');
    } else {
      setPlatform('YouTube');
    }
  };

  const handleOpenSavePreset = () => {
    if (!characterStyle.trim()) {
      setPresetFeedback({
        type: 'error',
        message: 'Enter a visual style description first before saving a preset.',
      });
      const inputEl = document.getElementById('character-prompt-input');
      if (inputEl) inputEl.focus();
      return;
    }
    setPresetFeedback(null);
    setIsPresetSaveOpen((prev) => !prev);
  };

  const handleSavePreset = () => {
    if (!characterStyle.trim()) {
      setPresetFeedback({
        type: 'error',
        message: 'Enter a visual style description before saving.',
      });
      return;
    }
    if (!presetNameInput.trim()) {
      setPresetFeedback({
        type: 'error',
        message: 'Enter a preset name before saving.',
      });
      return;
    }

    const parsedVideoDuration =
      videoDurationValue === 'custom'
        ? Math.max(1, Math.min(60, Number(customVideoSeconds) || 5))
        : Number(videoDurationValue) || 5;

    try {
      const { presets, overwritten } = saveStylePreset({
        name: presetNameInput.trim(),
        characterStyle: characterStyle.trim(),
        includeFormatAndDuration: presetIncludeFormat,
        format,
        generationMode,
        videoWorkflow: generationMode === 'video' ? videoWorkflow : undefined,
        targetVideoDuration: generationMode === 'video' ? parsedVideoDuration : undefined,
      });
      setStylePresets(presets);
      setIsPresetSaveOpen(false);
      setPresetNameInput('');
      setPresetIncludeFormat(false);
      setPresetFeedback({
        type: 'success',
        message: overwritten ? 'Style preset updated.' : 'Style preset saved.',
      });
    } catch (err: any) {
      setPresetFeedback({
        type: 'error',
        message: err?.message || 'Unable to save preset. Try again.',
      });
    }
  };

  const handleApplyPreset = (preset: StylePreset) => {
    const applied = applyStylePresetToState(preset);
    setCharacterStyle(applied.characterStyle);
    if (applied.format) {
      handleFormatChange(applied.format);
    }
    if (applied.generationMode) {
      setGenerationMode(applied.generationMode);
    }
    if (applied.videoWorkflow) {
      setVideoWorkflow(applied.videoWorkflow);
    }
    if (typeof applied.targetVideoDuration === 'number' && applied.targetVideoDuration > 0) {
      const strVal = String(applied.targetVideoDuration);
      if (VIDEO_DURATIONS.some((opt) => opt.value === strVal)) {
        setVideoDurationValue(strVal);
        setCustomVideoSeconds('');
      } else {
        setVideoDurationValue('custom');
        setCustomVideoSeconds(strVal);
      }
    }
    setPresetFeedback({
      type: 'success',
      message: applied.format
        ? 'Style preset applied with format and clip duration.'
        : 'Style preset applied.',
    });
  };

  const handleDeletePreset = (preset: StylePreset) => {
    const updated = deleteStylePreset(preset.id);
    setStylePresets(updated);
    setPresetFeedback({
      type: 'success',
      message: 'Style preset deleted.',
    });
  };

  const partitionStoryIntoScenes = (sourceText: string): CustomSceneDefinition[] => {
    const cleaned = sourceText.trim();
    if (!cleaned) return [];

    const rawSentences = cleaned
      .split(/(?<=[.?!])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const sentences = rawSentences.length > 0 ? rawSentences : [cleaned];

    return sentences.map((sentence, sIdx) => {
      const phrases = sentence
        .split(/(?<=[,;:])\s+|\s+(?=and\s+|but\s+|while\s+|as\s+|when\s+|because\s+|even\s+though\s+|so\s+next\s+time\s+|don't\s+just\s+ask\s+|ask\s+what\s+)/i)
        .map((p) => p.trim())
        .filter(Boolean);

      const beatPhrases = phrases.length > 0 ? phrases : [sentence];

      return {
        id: `scene-${Date.now()}-${sIdx}`,
        sceneIndex: sIdx + 1,
        narratorLine: sentence,
        beats: beatPhrases.map((phrase, bIdx) => ({
          id: `beat-${Date.now()}-${sIdx}-${bIdx}`,
          textSpan: phrase,
          userGuidance: '',
          shotType: bIdx === 0 ? 'Wide Shot' : bIdx === 1 ? 'Medium Shot' : 'Close-Up',
        })),
      };
    });
  };

  const handleToggleBeatMode = (mode: 'automatic' | 'custom') => {
    setBeatMode(mode);
  };

  const handleAutoInsertBeatMarkers = () => {
    const clean = story.replace(/\((?:beat\s*)?\d+\)|\[(?:beat\s*)?\d+\]/gi, '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const rawClauses = clean
      .split(/(?<=[.!?;,])\s+/)
      .map((c) => c.trim())
      .filter(Boolean);
    const clauses: string[] = [];
    for (const part of rawClauses) {
      const words = part.split(/\s+/).filter(Boolean);
      if (words.length <= 10) {
        clauses.push(part);
      } else {
        for (let i = 0; i < words.length; i += 6) {
          clauses.push(words.slice(i, i + 6).join(' '));
        }
      }
    }
    const marked = clauses.map((c, idx) => `${c} (beat ${idx + 1})`).join(' ');
    setStory(marked);
  };

  const isManuscriptFormat =
    /^(?:###\s+Clip\s+\d+|Clip\s+\d+\s*[:—–(-])/im.test(story) &&
    /^(?:\*\*)?Voice-?over:(?:\*\*)?/im.test(story) &&
    /^(?:\*\*)?Visual:(?:\*\*)?/im.test(story);
  const detectedClipsCount = isManuscriptFormat
    ? (story.match(/^(?:###\s+Clip\s+\d+|Clip\s+\d+\s*[:—–(-])/gim) || []).length
    : 0;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!story.trim() || isLoading) return;

    if (isManuscriptFormat) {
      try {
        const parsed = parseManuscriptMarkdown(story);
        if (onDirectResult) {
          const resolvedWorkflow: VideoWorkflowMode | undefined =
            parsed.generationMode === 'video' ? videoWorkflow : undefined;
          const resolvedVoiceover = parsed.generationMode === 'video' ? videoVoiceoverAudio : undefined;
          let resolvedPlatform = platform;
          if (parsed.format === 'long' && !LONG_PLATFORMS.some((p) => p.value === platform)) {
            resolvedPlatform = platform === 'General/Any (9:16)' ? 'General/Any (16:9)' : 'YouTube';
          } else if (parsed.format === 'short' && !SHORT_PLATFORMS.some((p) => p.value === platform)) {
            resolvedPlatform =
              platform === 'General/Any (16:9)'
                ? 'General/Any (9:16)'
                : platform === 'YouTube'
                  ? 'YouTube Shorts'
                  : 'TikTok';
          }
          setFormat(parsed.format);
          setPlatform(resolvedPlatform);
          const directRequest: GenerateStoryRequest = {
            story: story.trim(),
            characterStyle: characterStyle.trim() || parsed.storyResult.styleProfile.artStyle,
            format: parsed.format,
            platform: resolvedPlatform,
            durationMode: 'preset',
            durationSeconds: parsed.totalDurationSeconds,
            generationMode: parsed.generationMode,
            videoWorkflow: resolvedWorkflow,
            videoVoiceoverAudio: resolvedVoiceover,
            targetVideoDuration: parsed.clips[0]?.durationSeconds || 4,
            beatMode: 'automatic',
          };
          const resultWithWorkflow: StoryGenerationResult = {
            ...parsed.storyResult,
            videoWorkflow: resolvedWorkflow,
            videoVoiceoverAudio: resolvedVoiceover,
          };
          onDirectResult(resultWithWorkflow, directRequest);
          return;
        }
      } catch (err: any) {
        setFormValidationNotice(err?.message || 'Failed to parse structured manuscript.');
        return;
      }
    }

    if (!apiKey || !apiKey.trim()) {
      setShowAdvanced(true);
      setFormValidationNotice(
        aiProvider === 'groq'
          ? 'Please enter and apply your Groq API key in the Model & API Settings panel before generating.'
          : 'Please enter and apply your Gemini API key in the Model & API Settings panel before generating.'
      );
      scheduleTimer(() => {
        const el = document.getElementById('model-options-section');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
      return;
    }

    setFormValidationNotice(null);

    let durationMode: 'automatic' | 'preset' | 'custom' = 'automatic';
    let durationSeconds: number | undefined;
    let targetVideoDuration: number | undefined;

    if (generationMode === 'video') {
      if (videoDurationValue === 'custom') {
        const num = parseFloat(customVideoSeconds);
        if (videoWorkflow === 'i2v') {
          if (!num || isNaN(num) || num < 3 || num > 15) {
            setFormValidationNotice('Flow I2V clip duration must be between 3 and 15 seconds for Google Flow.');
            return;
          }
        } else if (!num || isNaN(num) || num < 1 || num > 60) {
          setFormValidationNotice('Please enter a custom clip duration between 1 and 60 seconds.');
          return;
        }
        targetVideoDuration = Math.round(num);
      } else {
        targetVideoDuration = parseInt(videoDurationValue, 10) || 5;
      }
      durationMode = 'preset';
      durationSeconds = targetVideoDuration;
    } else {
      durationMode = 'automatic';
      durationSeconds = undefined;
    }

    let parsedCustomScenes: CustomSceneDefinition[] | undefined = undefined;
    const inlineMatches = story.match(/\((?:beat\s*)?\d+\)|\[(?:beat\s*)?\d+\]/gi);

    if (inlineMatches && inlineMatches.length > 0) {
      const tokens = story.split(/(\((?:beat\s*)?\d+\)|\[(?:beat\s*)?\d+\])/gi);
      const parsedBeats: { text: string; beatIndex: number }[] = [];
      let currentText = '';
      let markerCount = 1;

      for (const token of tokens) {
        const match = token.match(/\((?:beat\s*)?(\d+)\)|\[(?:beat\s*)?(\d+)\]/i);
        if (match) {
          const beatNum = parseInt(match[1] || match[2] || String(markerCount), 10);
          const cleanedClause = stripInlineBeatMarkers(currentText, true);
          if (cleanedClause) {
            parsedBeats.push({ text: cleanedClause, beatIndex: beatNum });
            currentText = '';
          }
          markerCount++;
        } else {
          currentText += token;
        }
      }
      const trailingClause = stripInlineBeatMarkers(currentText, true);
      if (trailingClause) {
        parsedBeats.push({ text: trailingClause, beatIndex: markerCount });
      }

      if (parsedBeats.length > 0) {
        const sceneBuckets: Array<Array<{ text: string; beatIndex: number }>> = [];
        let activeBucket: Array<{ text: string; beatIndex: number }> = [];
        for (const pb of parsedBeats) {
          activeBucket.push(pb);
          if (/[.!?]["'”’)\]]*$/.test(pb.text.trim())) {
            sceneBuckets.push(activeBucket);
            activeBucket = [];
          }
        }
        if (activeBucket.length > 0) {
          sceneBuckets.push(activeBucket);
        }

        let globalBeatOffset = 0;
        parsedCustomScenes = sceneBuckets.map((bucket, sIdx) => {
          const narratorLine = bucket.map((b) => b.text).join(' ').replace(/\s+/g, ' ').trim();
          const beats = bucket.map((pb) => {
            const idx = globalBeatOffset++;
            return {
              id: `beat-${idx + 1}`,
              textSpan: pb.text,
              shotType: idx === 0 ? 'Establishing Shot' : idx % 2 === 0 ? 'Close-Up' : 'Medium Shot',
              userGuidance: `Camera shot dedicated exclusively to this clause: "${pb.text}"`,
            };
          });
          return {
            id: `scene-${sIdx + 1}`,
            sceneIndex: sIdx + 1,
            narratorLine,
            beats,
          };
        });
      }
    } else if (beatMode === 'custom') {
      const partitioned = partitionStoryIntoScenes(story);
      if (partitioned.length > 0) {
        parsedCustomScenes = partitioned;
      }
    }

    const effectiveBeatMode = parsedCustomScenes ? 'custom' : 'automatic';

    onSubmit({
      story: story.trim(),
      characterStyle: characterStyle.trim(),
      format,
      platform,
      durationMode,
      durationSeconds,
      aiProvider,
      modelQuality,
      groqModel,
      generationMode,
      videoWorkflow: generationMode === 'video' ? videoWorkflow : undefined,
      videoVoiceoverAudio: generationMode === 'video' ? videoVoiceoverAudio : undefined,
      targetVideoDuration,
      beatMode: effectiveBeatMode,
      customScenes: parsedCustomScenes,
      openingHookPriority: openingHookPriority || undefined,
    });
  };

  const spokenStoryForCount = stripInlineBeatMarkers(story, beatMode === 'custom');
  const wordCount = spokenStoryForCount.split(/\s+/).filter(Boolean).length;
  const resolvedClipSeconds =
    videoDurationValue === 'custom'
      ? Math.max(1, Number(customVideoSeconds) || 5)
      : Number(videoDurationValue) || 5;
  const directorControlsSummary =
    generationMode === 'video'
      ? `${beatMode === 'automatic' ? 'Auto Beats' : 'Manual Beats'} · ${format === 'short' ? '9:16' : '16:9'} · ${resolvedClipSeconds}s ${videoWorkflow === 'i2v' ? 'Flow I2V' : 'Standard'}`
      : `${beatMode === 'automatic' ? 'Auto Beats' : 'Manual Beats'} · ${format === 'short' ? '9:16' : '16:9'} · ${platform}`;
  const activeModelSummary =
    aiProvider === 'groq'
      ? `Groq: ${groqModel}`
      : modelQuality === 'high'
        ? 'Gemini 3.1 Pro Preview'
        : modelQuality === 'lite'
          ? 'Gemini 3.1 Flash Lite'
          : 'Gemini 4 Hydrogen';

  return (
    <div className="w-full space-y-5 lg:space-y-6">
      {/* Compact Editorial Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
        <h1 className="text-xl sm:text-2xl lg:text-3xl font-normal font-display tracking-tight text-white leading-tight">
          {generationMode === 'video'
            ? 'Story to Video Generator'
            : 'Story to Image Generator'}
        </h1>

        {/* Generation Mode Segmented Switcher */}
        <div
          id="mode-toggle-group"
          className="inline-flex p-1 bg-[#121211] border border-white/15 rounded-[4px] w-full sm:w-auto sm:min-w-[260px] shrink-0"
          role="tablist"
          aria-label="Story Generation Mode"
        >
          <button
            type="button"
            id="mode-image-btn"
            role="tab"
            aria-selected={generationMode === 'image'}
            onClick={() => setGenerationMode('image')}
            disabled={isLoading}
            className={`flex-1 px-4 py-1.5 text-xs sm:text-sm transition-colors font-display flex items-center justify-center whitespace-nowrap rounded-[3px] cursor-pointer ${
              generationMode === 'image'
                ? 'bg-white text-black font-semibold'
                : 'text-[#9C9C96] hover:text-white'
            }`}
          >
            Text to Image
          </button>
          <button
            type="button"
            id="mode-video-btn"
            role="tab"
            aria-selected={generationMode === 'video'}
            onClick={() => setGenerationMode('video')}
            disabled={isLoading}
            className={`flex-1 px-4 py-1.5 text-xs sm:text-sm transition-colors font-display flex items-center justify-center whitespace-nowrap rounded-[3px] cursor-pointer ${
              generationMode === 'video'
                ? 'bg-white text-black font-semibold'
                : 'text-[#9C9C96] hover:text-white'
            }`}
          >
            Text to Video
          </button>
        </div>
      </div>

      {formValidationNotice && (
        <div
          id="validation-alert-banner"
          className="p-4 bg-[#18140B] border border-amber-700/70 rounded-[3px] text-amber-200 flex items-start gap-3"
          role="alert"
        >
          <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-semibold mb-0.5 text-white font-display">Attention Required</p>
            <p className="text-amber-200/90 font-narrative">{formValidationNotice}</p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          className="p-4 bg-red-950/30 border border-red-700/60 rounded-[3px] text-red-200 flex items-start gap-3"
          role="alert"
        >
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <p className="font-semibold mb-0.5 text-white font-display">Generation Error</p>
            <p className="text-red-200/90 font-narrative whitespace-pre-line">{errorMessage}</p>
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        id="story-generator-form"
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start font-narrative"
      >
        {/* LEFT COLUMN (7/12): Story Input, Style, Key Status & Primary Generate CTA */}
        <div className="lg:col-span-7 space-y-5">
          {/* Story Textarea */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="story-input-box"
                className="block font-display text-sm font-medium text-white"
              >
                Exact Story or Script
              </label>

              <div className="flex items-center gap-2.5">
                <span className="font-mono tabular-nums text-[11px] text-[#8C8C86]">
                  {wordCount} {wordCount === 1 ? 'word' : 'words'}
                </span>
                {isManuscriptFormat && (
                  <span
                    id="manuscript-detected-badge"
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-amber-300 bg-amber-950/60 border border-amber-700/60 px-2 py-0.5 rounded-[2px]"
                    title="Structured manuscript detected. Clicking Generate will ingest clips directly."
                  >
                    <Film size={11} className="text-amber-400 shrink-0" />
                    <span>Script Detected ({detectedClipsCount})</span>
                  </span>
                )}
                <button
                  type="button"
                  id="random-story-dice-btn"
                  onClick={handlePickRandomStory}
                  disabled={isLoading}
                  title="Insert a sample story idea"
                  aria-label="Insert a sample story idea"
                  className="p-1.5 bg-[#181816] hover:bg-[#242422] text-[#C4C4BE] hover:text-white border border-white/15 rounded-[3px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer flex items-center justify-center shrink-0 disabled:opacity-50"
                >
                  <Dices size={14} />
                </button>
              </div>
            </div>

            <textarea
              id="story-input-box"
              rows={10}
              value={story}
              onChange={(e) => setStory(e.target.value)}
              disabled={isLoading}
              placeholder={
                beatMode === 'custom'
                  ? 'e.g. She fell (beat 1) two miles through open air (beat 2), strapped to three airplane seats, and survived (beat 3).'
                  : 'Paste your story or exact narrator script. StoryFrame preserves every word verbatim without expanding it.'
              }
              className={`w-full p-4 bg-[#121211] hover:bg-[#151513] focus:bg-[#121211] text-[#F5F5F0] placeholder:text-[#666660] border rounded-[3px] transition-colors focus:outline-none text-sm sm:text-base leading-relaxed resize-y story-textarea-scroll ${
                beatMode === 'custom'
                  ? 'border-amber-500/50 focus:border-amber-400'
                  : 'border-white/15 focus:border-white'
              }`}
              required
            />

            {beatMode === 'custom' && (
              <div className="text-xs text-amber-200/90 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#18150D] border border-amber-500/30 rounded-[3px]">
                <span>
                  Manual Beats: place <strong>(beat 1)</strong>, <strong>(beat 2)</strong>, <strong>(beat 3)</strong> after each phrase.
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    id="auto-insert-beat-markers-btn"
                    disabled={isLoading || !story.trim()}
                    onClick={handleAutoInsertBeatMarkers}
                    className="px-2 py-1 bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 border border-amber-400/40 rounded-[2px] text-[11px] font-display transition-colors cursor-pointer disabled:opacity-40"
                  >
                    Auto-Insert Markers
                  </button>
                  <span className="font-mono tabular-nums text-amber-400 font-semibold">
                    {(story.match(/\((?:beat\s*)?\d+\)|\[(?:beat\s*)?\d+\]/gi) || []).length} beats detected
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Character & Visual Style Input + Saveable Channel Style DNA Presets */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="character-prompt-input"
                className="block font-display text-sm font-medium text-white"
              >
                Character &amp; Visual Style
              </label>
              <button
                type="button"
                id="open-save-style-preset-btn"
                onClick={handleOpenSavePreset}
                disabled={isLoading}
                className="px-2.5 py-1 bg-[#181816] hover:bg-[#242422] text-[#C4C4BE] hover:text-white border border-white/15 rounded-[3px] text-xs font-display transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer disabled:opacity-40"
              >
                Save Style
              </button>
            </div>

            <input
              type="text"
              id="character-prompt-input"
              value={characterStyle}
              onChange={(e) => {
                setCharacterStyle(e.target.value);
                if (presetFeedback) setPresetFeedback(null);
              }}
              disabled={isLoading}
              placeholder="e.g. cinematic hyperrealism, 90s anime cel animation, stop-motion felt, textured oil painting..."
              className="w-full px-4 py-2.5 bg-[#121211] hover:bg-[#151513] focus:bg-[#121211] text-[#F5F5F0] placeholder:text-[#666660] border border-white/15 rounded-[3px] transition-colors focus:outline-none focus:border-white text-sm sm:text-base"
            />

            {stylePresets.length > 0 && (
              <div id="saved-style-presets-strip" className="space-y-1.5">
                <span className="block font-editorial-meta text-[10px] text-[#8C8C86]">
                  SAVED STYLE PRESETS
                </span>
                <div className="flex flex-wrap gap-2">
                  {stylePresets.map((preset) => {
                    const isActive = characterStyle.trim() === preset.characterStyle.trim();
                    return (
                      <div
                        key={preset.id}
                        className={`inline-flex items-center border rounded-[3px] transition-colors ${
                          isActive
                            ? 'bg-[#1D1D1A] border-white text-white'
                            : 'bg-[#121211] border-white/15 text-[#D8D8D2] hover:border-white/35'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyPreset(preset)}
                          disabled={isLoading}
                          title={preset.characterStyle}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-display text-left cursor-pointer disabled:opacity-40"
                        >
                          <Bookmark size={11} className={isActive ? 'text-amber-300 shrink-0' : 'text-[#8C8C86] shrink-0'} />
                          <span className="max-w-[180px] truncate">{preset.name}</span>
                          {preset.includeFormatAndDuration && preset.format && (
                            <span className="font-mono text-[10px] text-[#8C8C86]">
                              {preset.format === 'short' ? '9:16' : '16:9'}
                              {preset.generationMode === 'video' && preset.targetVideoDuration
                                ? ` ${preset.targetVideoDuration}s`
                                : ''}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePreset(preset)}
                          disabled={isLoading}
                          aria-label={`Delete preset ${preset.name}`}
                          title="Delete preset"
                          className="px-1.5 py-1.5 text-[#7D7D76] hover:text-red-400 border-l border-white/10 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {isPresetSaveOpen && (
              <div
                id="save-style-preset-panel"
                className="p-3.5 bg-[#121211] border border-white/20 rounded-[3px] space-y-3"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="style-preset-name-input"
                    className="block font-display text-xs font-medium text-white"
                  >
                    Preset Name
                  </label>
                  <input
                    type="text"
                    id="style-preset-name-input"
                    value={presetNameInput}
                    onChange={(e) => setPresetNameInput(e.target.value)}
                    placeholder="e.g. Dark Clay Diorama, Neo-Seoul Noir Ink"
                    className="w-full px-3 py-2 bg-[#0C0C0B] text-[#F5F5F0] placeholder:text-[#666660] border border-white/15 rounded-[3px] text-xs sm:text-sm focus:outline-none focus:border-white"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-[#C4C4BE] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="style-preset-include-format-checkbox"
                    checked={presetIncludeFormat}
                    onChange={(e) => setPresetIncludeFormat(e.target.checked)}
                    className="rounded-[2px] border-white/25 bg-[#0C0C0B] text-white focus:ring-0 focus:ring-offset-0"
                  />
                  <span>Also save format and clip duration</span>
                </label>

                <p className="text-[11px] text-[#8C8C86] leading-relaxed">
                  Tip: Save art medium, palette, and lighting so presets work across any story, or include character wardrobe for a recurring series.
                </p>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPresetSaveOpen(false);
                      setPresetFeedback(null);
                    }}
                    className="px-3 py-1.5 text-xs font-display text-[#C4C4BE] hover:text-white bg-[#181816] hover:bg-[#222220] border border-white/15 rounded-[3px] transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    id="confirm-save-style-preset-btn"
                    onClick={handleSavePreset}
                    className="px-3.5 py-1.5 text-xs font-display font-semibold bg-white text-black hover:bg-[#EAEAE6] rounded-[3px] transition-colors cursor-pointer"
                  >
                    {stylePresets.some(
                      (p) => p.name.trim().toLowerCase() === presetNameInput.trim().toLowerCase() && presetNameInput.trim().length > 0
                    )
                      ? 'Update Preset'
                      : 'Save Preset'}
                  </button>
                </div>
              </div>
            )}

            {presetFeedback && (
              <p
                role="status"
                className={`text-xs font-narrative ${
                  presetFeedback.type === 'error' ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {presetFeedback.message}
              </p>
            )}
          </div>

          {/* Action Row: Compact API Status + Generate CTA */}
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/10">
            <button
              type="button"
              onClick={() => {
                setShowAdvanced(true);
                scheduleTimer(() => {
                  const el = document.getElementById('model-options-section');
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }, 60);
              }}
              className="inline-flex items-center gap-2 text-xs font-mono text-[#9C9C96] hover:text-white transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer py-1"
              title="Review or update your AI provider and API key"
            >
              <span
                className={`w-2 h-2 rounded-[1px] shrink-0 ${
                  hasCustomKey ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="truncate">
                {hasCustomKey ? activeModelSummary : 'API key needed'}
              </span>
            </button>

            <button
              type="submit"
              id="generate-scenes-button"
              disabled={isLoading || !story.trim()}
              className={`relative w-full sm:w-auto min-w-[240px] min-h-[46px] font-display text-sm sm:text-base font-medium rounded-[3px] transition-colors flex items-center justify-center overflow-hidden shadow-lg cursor-pointer ${
                isLoading
                  ? 'p-0 bg-[#141413] border border-white/25 cursor-wait'
                  : 'px-6 py-3 bg-white text-black hover:bg-[#EAEAE6] active:bg-[#D4D4D0] font-semibold disabled:opacity-40 disabled:cursor-not-allowed'
              }`}
            >
              {isLoading ? (
                <>
                  <div className="w-full min-h-[46px] px-6 py-3 flex items-center justify-center gap-2 text-white select-none">
                    <RefreshCw size={15} className="animate-spin text-white/80 shrink-0" />
                    <span className="font-display text-sm font-medium text-white">
                      {`Generating ${generationMode === 'video' ? 'Video' : 'Storyboard'}...`}
                    </span>
                  </div>
                  <div
                    className="absolute inset-0 flex items-center justify-center gap-2 px-6 py-3 select-none pointer-events-none z-10 bg-white text-black"
                    style={{ clipPath: `inset(0 ${Math.max(0, 100 - progress)}% 0 0)` }}
                  >
                    <RefreshCw size={15} className="animate-spin text-black shrink-0" />
                    <span className="font-display text-sm font-bold text-black">
                      {`Generating ${generationMode === 'video' ? 'Video' : 'Storyboard'}...`}
                    </span>
                  </div>
                </>
              ) : (
                <span className="flex items-center gap-2">
                  <span>
                    {generationMode === 'video'
                      ? 'Generate Video Breakdown'
                      : 'Generate Breakdown'}
                  </span>
                </span>
              )}
            </button>
          </div>

          {isLoading && (
            <div className="flex items-center gap-2 text-xs font-mono text-[#A0A09A]">
              <span className="w-2 h-2 rounded-[1px] animate-pulse shrink-0 bg-white" />
              <span>{progressPhase}</span>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (5/12): Collapsible Director Controls Card + Model & API Key Settings */}
        <div className="lg:col-span-5 space-y-4">
          <div
            id="director-controls-section"
            className="bg-[#121211] border border-white/15 rounded-[3px]"
          >
            <button
              type="button"
              id="toggle-director-controls-btn"
              onClick={() => setShowDirectorControls(!showDirectorControls)}
              className={`w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#171715] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer ${
                showDirectorControls ? 'rounded-t-[3px]' : 'rounded-[3px]'
              }`}
              aria-expanded={showDirectorControls}
            >
              <div className="min-w-0 pr-2">
                <div className="text-sm font-display font-medium text-white">
                  Director Controls
                </div>
                <div className="text-xs font-mono text-[#8C8C86] truncate">
                  {directorControlsSummary}
                </div>
              </div>
              {showDirectorControls ? (
                <ChevronUp size={16} className="text-[#9C9C96] shrink-0" />
              ) : (
                <ChevronDown size={16} className="text-[#9C9C96] shrink-0" />
              )}
            </button>

            {showDirectorControls && (
              <div className="px-4 pb-4 pt-3.5 border-t border-white/10 space-y-4">
            {/* Beat Pacing & Aspect Ratio paired cleanly as side-by-side dropdowns */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <CustomDropdown
                id="beat-pacing-select"
                label="Beat Pacing"
                options={BEAT_PACING_OPTIONS}
                selectedValue={beatMode}
                onSelect={(val) => handleToggleBeatMode(val as 'automatic' | 'custom')}
                disabled={isLoading}
              />

              <CustomDropdown
                id="aspect-ratio-select"
                label="Aspect Ratio"
                options={ASPECT_RATIO_OPTIONS}
                selectedValue={format}
                onSelect={(val) => handleFormatChange(val as StoryFormat)}
                disabled={isLoading}
              />
            </div>

            {/* Platform & Video Controls */}
            <div className="space-y-3.5">
              <CustomDropdown
                id="platform-select"
                label="Distribution Platform"
                options={format === 'short' ? SHORT_PLATFORMS : LONG_PLATFORMS}
                selectedValue={platform}
                onSelect={setPlatform}
                disabled={isLoading}
              />

              {generationMode === 'video' ? (
                <div className="space-y-3.5">
                  <div className="space-y-2">
                    <CustomDropdown
                      id="video-duration-select"
                      label="Clip Duration"
                      options={VIDEO_DURATIONS}
                      selectedValue={videoDurationValue}
                      onSelect={setVideoDurationValue}
                      disabled={isLoading}
                    />
                    {videoDurationValue === 'custom' && (
                      <div className="pt-1 space-y-1.5">
                        <label
                          htmlFor="custom-video-numeric-input"
                          className="block font-editorial-meta text-[10px] text-[#9C9C96]"
                        >
                          {videoWorkflow === 'i2v'
                            ? 'CUSTOM CLIP DURATION (3 - 15 SECONDS FOR FLOW I2V)'
                            : 'CUSTOM CLIP DURATION (1 - 60 SECONDS)'}
                        </label>
                        <input
                          type="number"
                          min={videoWorkflow === 'i2v' ? 3 : 1}
                          max={videoWorkflow === 'i2v' ? 15 : 60}
                          id="custom-video-numeric-input"
                          value={customVideoSeconds}
                          onChange={(e) => setCustomVideoSeconds(e.target.value)}
                          disabled={isLoading}
                          placeholder={videoWorkflow === 'i2v' ? 'e.g. 3' : 'e.g. 4'}
                          className="w-full px-3.5 h-[40px] bg-[#0C0C0B] text-[#F5F5F0] placeholder:text-[#666660] border border-white/15 focus:border-white rounded-[3px] focus:outline-none text-xs sm:text-sm font-mono transition-colors"
                          required
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-editorial-meta text-[10px] text-[#9C9C96]">
                      VIDEO WORKFLOW
                    </label>
                    <div
                      id="video-workflow-toggle-group"
                      className="w-full flex p-1 bg-[#0C0C0B] border border-white/15 h-[40px] items-center rounded-[3px]"
                      role="group"
                      aria-label="Video prompt workflow selection"
                    >
                      <button
                        type="button"
                        id="video-workflow-standard-btn"
                        disabled={isLoading}
                        onClick={() => setVideoWorkflow('standard')}
                        title="Standalone single-prompt video beats"
                        className={`flex-1 h-full px-3 text-xs transition-colors font-display text-center whitespace-nowrap flex items-center justify-center rounded-[2px] cursor-pointer ${
                          videoWorkflow === 'standard'
                            ? 'bg-white text-black font-semibold'
                            : 'text-[#9C9C96] hover:text-white'
                        }`}
                      >
                        Standard Video
                      </button>
                      <button
                        type="button"
                        id="video-workflow-i2v-btn"
                        disabled={isLoading}
                        onClick={() => setVideoWorkflow('i2v')}
                        title="Pairs a frozen Start Frame prompt with a Flow Motion prompt"
                        className={`flex-1 h-full px-3 text-xs transition-colors font-display text-center whitespace-nowrap flex items-center justify-center rounded-[2px] cursor-pointer ${
                          videoWorkflow === 'i2v'
                            ? 'bg-amber-400 text-black font-semibold'
                            : 'text-[#9C9C96] hover:text-white'
                        }`}
                      >
                        Flow I2V (Start + Motion)
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Slim Toggle Strip */}
              <div className="pt-2.5 border-t border-white/10 space-y-2">
                <label
                  htmlFor="opening-hook-priority-checkbox"
                  title="Sharpens Scene 1 Beat 1 to Beat 3 framing contrast and focal intrigue for stronger cold opens."
                  className="flex items-center justify-between gap-3 px-3 py-2 bg-[#0C0C0B] hover:bg-[#141412] border border-white/15 rounded-[3px] cursor-pointer select-none transition-colors"
                >
                  <span className="text-xs font-display font-medium text-white">
                    Opening 3s Visual Hook Priority
                  </span>
                  <input
                    type="checkbox"
                    id="opening-hook-priority-checkbox"
                    checked={openingHookPriority}
                    onChange={(e) => setOpeningHookPriority(e.target.checked)}
                    disabled={isLoading}
                    className="rounded-[2px] border-white/25 bg-[#0C0C0B] text-white focus:ring-0 focus:ring-offset-0 shrink-0"
                  />
                </label>

                {generationMode === 'video' && (
                  <label
                    htmlFor="video-voiceover-audio-checkbox"
                    title="Includes each beat's spoken narration inside Motion Audio cues while keeping Start Frames frozen and silent."
                    className="flex items-center justify-between gap-3 px-3 py-2 bg-[#0C0C0B] hover:bg-[#141412] border border-white/15 rounded-[3px] cursor-pointer select-none transition-colors"
                  >
                    <span className="text-xs font-display font-medium text-white">
                      Narrator Voiceover in Audio
                    </span>
                    <input
                      type="checkbox"
                      id="video-voiceover-audio-checkbox"
                      checked={videoVoiceoverAudio}
                      onChange={(e) => setVideoVoiceoverAudio(e.target.checked)}
                      disabled={isLoading}
                      className="rounded-[2px] border-white/25 bg-[#0C0C0B] text-white focus:ring-0 focus:ring-offset-0 shrink-0"
                    />
                  </label>
                )}
              </div>
            </div>
              </div>
            )}
          </div>

          {/* Model & API Settings Collapsible Card */}
          <div
            id="model-options-section"
            className="bg-[#121211] border border-white/15 rounded-[3px] scroll-mt-24 overflow-hidden"
          >
            <button
              type="button"
              id="toggle-advanced-btn"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#171715] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer"
              aria-expanded={showAdvanced}
            >
              <div className="min-w-0">
                <div className="text-sm font-display font-medium text-white">
                  Model &amp; API Settings
                </div>
                <div className="text-xs font-mono text-[#8C8C86] truncate">
                  {activeModelSummary} {hasCustomKey ? '(Connected)' : '(No Key)'}
                </div>
              </div>
              {showAdvanced ? (
                <ChevronUp size={16} className="text-[#9C9C96] shrink-0" />
              ) : (
                <ChevronDown size={16} className="text-[#9C9C96] shrink-0" />
              )}
            </button>

            {showAdvanced && (
              <div className="px-4 sm:px-5 pb-5 pt-4 border-t border-white/10 space-y-4">
                <CustomDropdown
                  id="ai-provider"
                  label="AI Provider"
                  options={AI_PROVIDER_OPTIONS}
                  selectedValue={aiProvider}
                  onSelect={(val) => handleSwitchProvider(val as AiProvider)}
                  headerBadge={aiProvider === 'groq' ? 'LPU ACCELERATED' : 'GOOGLE AI'}
                />

                {aiProvider === 'gemini' ? (
                  <CustomDropdown
                    id="gemini-model"
                    label="Gemini Model"
                    options={GEMINI_MODEL_OPTIONS}
                    selectedValue={modelQuality}
                    onSelect={(val) => setModelQuality(val as GeminiModelQuality)}
                    headerBadge={
                      modelQuality === 'high'
                        ? 'PRO REASONING'
                        : modelQuality === 'lite'
                          ? 'FREE TIER LITE'
                          : 'HIGH SPEED'
                    }
                  />
                ) : (
                  <div className="space-y-2">
                    <CustomDropdown
                      id="groq-model"
                      label="Groq Model"
                      options={GROQ_MODEL_OPTIONS}
                      selectedValue={
                        isCustomGroqMode ||
                        groqModel === 'custom' ||
                        !GROQ_MODEL_OPTIONS.some((o) => o.value === groqModel)
                          ? 'custom'
                          : groqModel
                      }
                      onSelect={handleSelectGroqModel}
                      headerBadge={
                        isCustomGroqMode ||
                        groqModel === 'custom' ||
                        !GROQ_MODEL_OPTIONS.some((o) => o.value === groqModel)
                          ? 'CUSTOM MODEL'
                          : groqModel === 'openai/gpt-oss-120b'
                            ? '120B REASONING'
                            : groqModel === 'qwen/qwen3.8-27b'
                              ? '27B + VISION'
                              : groqModel === 'openai/gpt-oss-20b'
                                ? 'ULTRA FAST 20B'
                                : 'FREE TIER LPU'
                      }
                    />
                    {(isCustomGroqMode ||
                      groqModel === 'custom' ||
                      !GROQ_MODEL_OPTIONS.some((o) => o.value === groqModel)) && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="custom-groq-model-input"
                          className="block font-editorial-meta text-[10px] text-[#9C9C96]"
                        >
                          CUSTOM GROQ MODEL ID
                        </label>
                        <input
                          type="text"
                          id="custom-groq-model-input"
                          value={customGroqInput}
                          onChange={(e) => handleCustomGroqInputChange(e.target.value)}
                          placeholder="e.g. meta-llama/llama-4-scout-17b-16e-instruct"
                          className="w-full px-3 py-2 bg-[#0C0C0B] text-white border border-white/20 rounded-[3px] text-xs font-mono focus:outline-none focus:border-white placeholder:text-[#555550]"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Bring Your Own Key (BYOK) Input */}
                <div className="space-y-3 pt-3 border-t border-white/10">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor={aiProvider === 'groq' ? 'groq-api-key-input' : 'gemini-api-key-input'}
                      className="font-display text-xs font-medium text-white"
                    >
                      {aiProvider === 'groq' ? 'Groq API Key' : 'Gemini API Key'}
                    </label>
                    {hasCustomKey && (
                      <span className="inline-flex items-center text-[11px] text-emerald-400 font-mono">
                        <CheckCircle2 size={12} className="mr-1" />
                        Active
                      </span>
                    )}
                  </div>

                  <div className="relative">
                    <input
                      type={showKeyText ? 'text' : 'password'}
                      id={aiProvider === 'groq' ? 'groq-api-key-input' : 'gemini-api-key-input'}
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                      placeholder={aiProvider === 'groq' ? 'gsk_...' : 'AIzaSy...'}
                      className="w-full pl-3.5 pr-10 py-2.5 bg-[#0C0C0B] text-[#F5F5F0] placeholder:text-[#555550] border border-white/15 rounded-[3px] focus:outline-none focus:border-white text-xs sm:text-sm font-mono"
                    />
                    <button
                      type="button"
                      id="toggle-key-visibility-btn"
                      onClick={() => setShowKeyText(!showKeyText)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#888884] hover:text-white transition-colors cursor-pointer"
                      title={showKeyText ? 'Hide API key' : 'Show API key'}
                      aria-label="Toggle API key visibility"
                    >
                      {showKeyText ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>

                  {((aiProvider === 'gemini' && keyInput.trim().startsWith('gsk_')) ||
                    (aiProvider === 'groq' && keyInput.trim().startsWith('AIza'))) && (
                    <p
                      role="status"
                      className="text-xs text-amber-300 font-narrative"
                    >
                      {aiProvider === 'gemini'
                        ? 'This looks like a Groq API key (gsk_...). Switch AI Provider to Groq Cloud or enter a Gemini key.'
                        : 'This looks like a Google Gemini key (AIza...). Switch AI Provider to Google Gemini or enter a Groq key.'}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <label className="flex items-center gap-2 text-xs text-[#9C9C96] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        id="remember-key-checkbox"
                        checked={rememberOptIn}
                        onChange={(e) => setRememberOptIn(e.target.checked)}
                        className="rounded-[2px] border-white/25 bg-[#0C0C0B] text-white focus:ring-0 focus:ring-offset-0"
                      />
                      <span>Remember for this session</span>
                    </label>

                    <div className="flex items-center gap-2">
                      {hasCustomKey && (
                        <button
                          type="button"
                          id="clear-key-button"
                          onClick={handleClearKey}
                          className="inline-flex items-center font-display text-xs text-red-400 hover:text-red-300 transition-colors py-1.5 px-2.5 rounded-[3px] hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 size={12} className="mr-1" />
                          Remove
                        </button>
                      )}
                      <button
                        type="button"
                        id="apply-key-button"
                        onClick={handleApplyKey}
                        className="inline-flex items-center font-display text-xs px-3.5 py-1.5 bg-white text-black font-semibold hover:bg-[#EAEAE6] transition-colors rounded-[3px] cursor-pointer"
                      >
                        Apply Key
                      </button>
                    </div>
                  </div>

                  {keyFeedback && (
                    <p className="text-xs text-emerald-400 font-narrative">
                      {keyFeedback}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#8C8C86]">
                    <a
                      href={aiProvider === 'groq' ? 'https://console.groq.com/keys' : 'https://aistudio.google.com/app/apikey'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-white hover:underline underline-offset-2 font-display"
                    >
                      {aiProvider === 'groq'
                        ? 'Get a free Groq key ->'
                        : 'Get a free Gemini key ->'}
                    </a>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => {
                          onNavigate('byok-security');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="text-amber-400 hover:text-amber-300 font-display cursor-pointer"
                      >
                        Browser-only key security
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
