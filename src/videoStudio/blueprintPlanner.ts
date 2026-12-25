import { executeGeminiSchemaCall, sanitizeGeminiErrorMessage } from '../services/geminiApi';
import type { GeminiModelQuality } from '../types';
import {
  buildWordTimingsFromText,
  enforceMotionVariety,
  getDefaultSfxForTemplate,
} from './blueprintUtils';
import {
  buildCustomThemeFromColors,
  compactMarkdownForDirector,
  inferSceneMoodFromText,
} from './markdownParser';
import {
  AlignedTimestampResponseSchema,
  MOTION_TEMPLATE_CATALOG,
  PlannedBlueprintSchema,
  SCENE_MOOD_LAYERS,
  STYLE_PRESETS,
  type GeminiTtsVoice,
  type VideoStudioBeat,
  type VideoStudioProject,
  type WordTimestamp,
} from './types';

// Bundled motion-design rules adapted from Remotion and high-retention short-form pacing standards.
const MOTION_DESIGN_SKILL_RULES = `
You are a senior motion-graphics director planning a structured JSON Video Studio blueprint.
Follow these strict craft rules:
1. Read the full storyboard breakdown carefully (art style, color palette, lighting, era, cast, prop notes, beat narration, shot type, year stamps, sound cues).
2. Choose ONLY from the allowed template IDs. Never invent custom layout names.
3. Never repeat the exact same template 3 times in a row. Alternate pacing between high-energy cards (stripe_revenue, notification_stack, bold_stat_slam) and calmer beats (kinetic_quote, full_bleed_media, checklist_progress).
4. Headline max 8 words, punchy and readable inside vertical safe zones. Subline max 16 words.
5. Keep beat durations between 2.0 and 8.5 seconds so every visual change lands cleanly with narration.
6. Assign 3D backdrops sparingly (neon_grid, floating_panels, orbital_rings) on key hook, data, or vault moments; use none on full_bleed_media or calm quote beats.
7. Pick sceneMood from: ${SCENE_MOOD_LAYERS.join(', ')} to match the atmosphere described in each beat's art style and prompt.
8. Optionally suggest accentHex and bgBaseHex (#RRGGBB) matching the storyboard's declared color palette while keeping high text contrast.
9. Match SFX cleanly: notification for alerts, chime for revenue/unlock, tick for counters/command logs, riser for bold stat slams, whoosh for media/splits, pop for checklists/CTAs.
10. Preserve yearStamp when a beat has a year or date marker.
11. Return clean JSON matching the requested schema. No markdown fences. No emojis. No em dashes.
`.trim();

function buildTemplateCatalogSummary(): string {
  return MOTION_TEMPLATE_CATALOG.map(
    (entry) => `- ${entry.id} (${entry.pack}): ${entry.description}`
  ).join('\n');
}

function buildStyleCatalogSummary(): string {
  return Object.values(STYLE_PRESETS)
    .map((p) => `- ${p.id}: ${p.label}`)
    .join('\n');
}

export async function planVideoBlueprintWithGemini(params: {
  project: VideoStudioProject;
  fullMarkdown?: string;
  apiKey: string;
  modelQuality?: GeminiModelQuality;
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
}): Promise<VideoStudioProject> {
  const {
    project,
    fullMarkdown,
    apiKey,
    modelQuality = 'flash31lite',
    userSignal,
    onStatusMessage,
  } = params;

  const beatSummary = project.beats.map((b, idx) => ({
    index: idx + 1,
    sceneIndex: b.sceneIndex,
    beatIndex: b.beatIndex,
    currentDurationSec: b.durationSec,
    narration: b.narration,
    shotType: b.shotType ?? null,
    yearStamp: b.yearStamp ?? null,
    soundCue: b.soundCue ?? null,
    hasUploadedMedia: Boolean(b.media),
    mediaKind: b.media?.kind ?? null,
    promptHint: (b.promptHint || '').slice(0, 180),
  }));

  const mdSection = fullMarkdown
    ? [
        'Full StoryFrame Markdown Breakdown (read art style, color palette, lighting, cast, props, and mood):',
        compactMarkdownForDirector(fullMarkdown, 14000),
        '',
      ]
    : [];

  const prompt = [
    `Project Title: ${project.title}`,
    `Aspect Ratio: ${project.aspectRatio}`,
    `Total Beats: ${project.beats.length}`,
    '',
    ...mdSection,
    'Available templates:',
    buildTemplateCatalogSummary(),
    '',
    'Available style presets:',
    buildStyleCatalogSummary(),
    '',
    'Beats to direct:',
    JSON.stringify(beatSummary, null, 2),
    '',
    'Return a JSON object with keys: stylePreset, optional accentHex, optional bgBaseHex, and beats (array matching every input beat in order).',
    'If hasUploadedMedia is true on a beat, prefer full_bleed_media or split_before_after.',
    'Each beat object requires: sceneIndex, beatIndex, durationSec, template, headline, subline, cameraMove, transition, sfx. Optional: statValue, statLabel, items (max 4 short strings), backdrop3D, sceneMood, yearStamp.',
  ].join('\n');

  onStatusMessage?.('Reading full storyboard breakdown and directing beats...');

  const planned = await executeGeminiSchemaCall({
    apiKey,
    prompt,
    systemInstruction: MOTION_DESIGN_SKILL_RULES,
    modelQuality,
    zodSchema: PlannedBlueprintSchema,
    temperature: 0.35,
    thinkingLevel: 'minimal',
    errorContext: 'Video Studio blueprint',
    userSignal,
    onStatusMessage,
    maxAttempts: 3,
    timeoutMs: 50000,
  });

  const mergedBeats: VideoStudioBeat[] = project.beats.map((existingBeat, idx) => {
    const plan =
      planned.beats.find(
        (b) => b.sceneIndex === existingBeat.sceneIndex && b.beatIndex === existingBeat.beatIndex
      ) ?? planned.beats[idx];

    if (!plan) return existingBeat;

    // Preserve real generated/uploaded audio or video clip durations when already locked.
    const keepDuration = Boolean(existingBeat.audio || existingBeat.media?.kind === 'video');
    const nextDuration = keepDuration
      ? existingBeat.durationSec
      : Number(Math.max(1.5, Math.min(12, plan.durationSec || existingBeat.durationSec)).toFixed(2));

    return {
      ...existingBeat,
      durationSec: nextDuration,
      template: plan.template,
      headline: plan.headline || existingBeat.headline,
      subline: plan.subline ?? existingBeat.subline,
      statValue: plan.statValue ?? existingBeat.statValue,
      statLabel: plan.statLabel ?? existingBeat.statLabel,
      items: plan.items && plan.items.length > 0 ? plan.items : existingBeat.items,
      cameraMove: plan.cameraMove,
      transition: plan.transition,
      backdrop3D: plan.backdrop3D ?? existingBeat.backdrop3D,
      sceneMood:
        plan.sceneMood ??
        existingBeat.sceneMood ??
        inferSceneMoodFromText(`${existingBeat.narration} ${existingBeat.promptHint || ''}`),
      yearStamp: plan.yearStamp ?? existingBeat.yearStamp,
      sfx: plan.sfx || getDefaultSfxForTemplate(plan.template),
      captionWords:
        existingBeat.captionWords.length > 0 && Math.abs(nextDuration - existingBeat.durationSec) < 0.05
          ? existingBeat.captionWords
          : buildWordTimingsFromText(existingBeat.narration || plan.headline, nextDuration),
    };
  });

  const customTheme =
    planned.accentHex || planned.bgBaseHex
      ? buildCustomThemeFromColors(planned.stylePreset, planned.accentHex, planned.bgBaseHex)
      : project.customTheme;

  return {
    ...project,
    stylePreset: planned.stylePreset,
    customTheme,
    beats: enforceMotionVariety(mergedBeats),
    blueprintSource: 'gemini',
    updatedAt: Date.now(),
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function alignAudioTimestampsWithGemini(params: {
  audioBlob: Blob;
  mimeType: string;
  durationSec: number;
  project: VideoStudioProject;
  apiKey: string;
  modelQuality?: GeminiModelQuality;
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
}): Promise<VideoStudioProject> {
  const {
    audioBlob,
    mimeType,
    durationSec,
    project,
    apiKey,
    modelQuality = 'flash31lite',
    userSignal,
    onStatusMessage,
  } = params;

  if (audioBlob.size > 16 * 1024 * 1024) {
    throw new Error('Audio file is too large for inline timestamp alignment (max 16 MB).');
  }

  onStatusMessage?.('Reading audio and aligning caption timestamps...');
  const base64Audio = arrayBufferToBase64(await audioBlob.arrayBuffer());
  const transcriptGuide = project.beats
    .map((b, i) => `Beat ${i + 1}: ${b.narration}`)
    .join('\n');

  const promptText = [
    `Listen to this ${durationSec.toFixed(2)}s voiceover audio and align exact word-level timestamps in seconds.`,
    'Return JSON with:',
    '- words: array of { word, startSec, endSec } covering spoken words chronologically within 0..' + durationSec.toFixed(2),
    '- beatSplits: optional array of { beatIndex (1-based), startSec, endSec } aligning each script beat below.',
    '',
    'Reference script beats:',
    transcriptGuide,
  ].join('\n');

  const response = await executeGeminiSchemaCall({
    apiKey,
    prompt: promptText,
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: mimeType || audioBlob.type || 'audio/mpeg',
              data: base64Audio,
            },
          },
          { text: promptText },
        ],
      },
    ],
    systemInstruction: 'Return accurate chronological JSON word timestamps only. No markdown fences.',
    modelQuality,
    zodSchema: AlignedTimestampResponseSchema,
    temperature: 0.1,
    thinkingLevel: 'minimal',
    errorContext: 'Audio timestamp alignment',
    userSignal,
    onStatusMessage,
    maxAttempts: 2,
    timeoutMs: 60000,
  });

  const sortedWords: WordTimestamp[] = [...response.words]
    .filter((w) => w.endSec >= w.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  if (sortedWords.length === 0) {
    throw new Error('No spoken word timestamps were detected in the audio file.');
  }

  const beats = [...project.beats];
  if (response.beatSplits && response.beatSplits.length === beats.length) {
    const orderedSplits = [...response.beatSplits].sort((a, b) => a.beatIndex - b.beatIndex);
    const updatedBeats = beats.map((beat, idx) => {
      const split = orderedSplits[idx];
      const startSec = Math.max(0, split.startSec);
      const endSec = Math.max(startSec + 1.0, Math.min(durationSec, split.endSec));
      const localWords = sortedWords
        .filter((w) => w.startSec >= startSec - 0.08 && w.startSec < endSec + 0.05)
        .map((w) => ({
          word: w.word,
          startSec: Number(Math.max(0, w.startSec - startSec).toFixed(3)),
          endSec: Number(Math.max(0.05, Math.min(endSec - startSec, w.endSec - startSec)).toFixed(3)),
        }));
      return {
        ...beat,
        durationSec: Number((endSec - startSec).toFixed(2)),
        captionWords: localWords.length > 0 ? localWords : buildWordTimingsFromText(beat.narration, endSec - startSec),
      };
    });
    return { ...project, beats: updatedBeats, updatedAt: Date.now() };
  }

  let cursorSec = 0;
  const updatedBeats = beats.map((beat, idx) => {
    const startSec = cursorSec;
    const isLast = idx === beats.length - 1;
    const plannedEnd = isLast ? durationSec : Math.min(durationSec, startSec + beat.durationSec);
    const endSec = Math.max(startSec + 0.5, plannedEnd);
    cursorSec = endSec;
    const localWords = sortedWords
      .filter((w) => w.startSec >= startSec - 0.05 && w.startSec < endSec + 0.05)
      .map((w) => ({
        word: w.word,
        startSec: Number(Math.max(0, w.startSec - startSec).toFixed(3)),
        endSec: Number(Math.max(0.05, Math.min(endSec - startSec, w.endSec - startSec)).toFixed(3)),
      }));
    return {
      ...beat,
      durationSec: Number((endSec - startSec).toFixed(2)),
      captionWords: localWords.length > 0 ? localWords : buildWordTimingsFromText(beat.narration, endSec - startSec),
    };
  });

  return { ...project, beats: updatedBeats, updatedAt: Date.now() };
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

interface TtsInteractionOutput {
  output_audio?: { data?: string; mime_type?: string };
  outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
  steps?: Array<{
    type?: string;
    content?: Array<{ type?: string; data?: string; mime_type?: string }>;
  }>;
  error?: { message?: string };
}

/**
 * Generates voiceover audio via Gemini 3.8 Flash Lite TTS on v1beta interactions endpoint.
 * Unary response returns a complete audio/wav RIFF stream (24kHz mono 16-bit PCM).
 */
export async function generateVoiceoverWithGeminiTts(params: {
  text: string;
  voice: GeminiTtsVoice;
  styleHint?: string;
  apiKey: string;
  userSignal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string }> {
  const trimmedKey = (params.apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Gemini API key is required for voiceover generation.');
  }
  const cleanText = params.text.replace(/[\u2013\u2014]/g, ' - ').trim();
  if (!cleanText) {
    throw new Error('Add narration text before generating a voiceover.');
  }

  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': trimmedKey,
    },
    signal: params.userSignal,
    body: JSON.stringify({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style: params.styleHint || 'Clear, engaging short-form narrator at steady pacing',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'en-US',
            voice: params.voice,
          },
        ],
      },
      store: false,
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(
      sanitizeGeminiErrorMessage(
        `Voiceover generation (${resp.status}): ${errBody}`,
        trimmedKey,
        'gemini-3.8-flash-lite-tts'
      )
    );
  }

  const json = (await resp.json()) as TtsInteractionOutput;
  let audioData =
    json.output_audio?.data ||
    json.outputs?.find((item) => item.type === 'audio' && item.data)?.data;
  let mimeType =
    json.output_audio?.mime_type ||
    json.outputs?.find((item) => item.type === 'audio')?.mime_type ||
    'audio/wav';

  if (!audioData && json.steps) {
    for (const step of json.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        const block = step.content.find((c) => c.type === 'audio' && c.data);
        if (block?.data) {
          audioData = block.data;
          mimeType = block.mime_type || mimeType;
          break;
        }
      }
    }
  }

  if (!audioData) {
    throw new Error('Gemini TTS did not return audio data. Try uploading an MP3 or WAV instead.');
  }

  return { blob: base64ToBlob(audioData, mimeType), mimeType };
}
