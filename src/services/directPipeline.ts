import {
  Beat,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryBible,
  StoryGenerationResult,
  StyleProfile,
  VisualStyleFamily,
} from '../types';
import { executeGeminiSchemaCall, paceGeminiStep } from './geminiApi';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  GroundedCheckpointProgress,
  PlannedClipScene,
  saveGroundedCheckpoint,
  summarizeGroundedCheckpoint,
} from './groundedCheckpoint';
import { stage0PrepareNarration } from './stage0Prepare';
import {
  classifyVisualStyleFamily,
  formatEntityDisplayName,
  getStyleNativeRenderCue,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from './textSanitizers';

const STORY_BIBLE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    cast: {
      type: 'ARRAY',
      description: 'Named or primary characters grounded in the story text using plain-English names (never snake_case).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Short identifier.' },
          name: { type: 'STRING', description: 'Plain readable display name, e.g. Leo or Biologist One.' },
          role: { type: 'STRING', description: 'Role in the story.' },
          visualLock: {
            type: 'STRING',
            description: 'Complete physical and outfit description strictly matching the requested visual style (30 to 55 words, complete sentences, zero trailing commas).',
          },
          firstSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this character first appears.',
          },
        },
        required: ['id', 'name', 'role', 'visualLock'],
      },
    },
    threat: {
      type: 'STRING',
      description: 'Optional antagonist or hazard visual look if applicable, otherwise empty string.',
    },
    locations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING', description: 'Plain readable place name.' },
          visualLock: {
            type: 'STRING',
            description: 'Complete environment description matching the requested visual style (25 to 50 words).',
          },
        },
        required: ['id', 'name', 'visualLock'],
      },
    },
    events: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Ordered chronological plot beats from opening to ending.',
    },
    withheld: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Hidden plot secrets or late twists that must NOT be shown before their reveal.',
    },
    forbidden: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Out-of-place objects, anachronisms, or style conflicts to avoid.',
    },
    worldStyle: {
      type: 'STRING',
      description: 'Single cohesive visual style description faithfully matching user input (under 35 words).',
    },
    colorPalette: {
      type: 'STRING',
      description: 'Cohesive color palette derived from the story tone and requested visual style.',
    },
    lighting: {
      type: 'STRING',
      description: 'Natural lighting direction derived from the story without Kelvin numbers or audio words.',
    },
    styleFamily: {
      type: 'STRING',
      enum: ['photoreal', 'stylized_3d', 'stop_motion', 'illustration_2d', 'minimalist_flat'],
    },
    assumptions: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['cast', 'locations', 'events', 'withheld', 'forbidden', 'worldStyle', 'colorPalette', 'lighting', 'styleFamily'],
};

const SCENE_BATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          timeOfDay: { type: 'STRING' },
          lightingState: { type: 'STRING' },
          beats: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                beatIndex: { type: 'INTEGER' },
                shotType: { type: 'STRING', description: 'e.g. Wide Establishing, Medium Shot, Close-Up, Over-the-Shoulder' },
                cameraAngle: { type: 'STRING', description: 'e.g. eye-level, low-angle, high-angle' },
                cameraMovement: { type: 'STRING', description: 'Static Crisp Frame for still images, or smooth camera move for video' },
                imagePrompt: {
                  type: 'STRING',
                  description: 'Complete self-contained visual prompt (or video prompt in Standard Video mode).',
                },
                startFramePrompt: {
                  type: 'STRING',
                  description: 'For Video I2V mode: frozen opening still image prompt with zero camera motion or audio words.',
                },
                i2vMotionPrompt: {
                  type: 'STRING',
                  description: 'For Video I2V mode: continuous motion + camera move + audio prompt without --ar flag.',
                },
                soundCue: { type: 'STRING', description: 'Concrete ambient sound or brief audio note with zero square brackets.' },
              },
              required: ['beatIndex', 'shotType', 'cameraAngle', 'cameraMovement', 'imagePrompt'],
            },
          },
        },
        required: ['sceneIndex', 'beats'],
      },
    },
  },
  required: ['scenes'],
};

function resolveTargetVideoDuration(req: GenerateStoryRequest): number | undefined {
  if (req.generationMode !== 'video') return undefined;
  return req.targetVideoDuration || (typeof req.durationSeconds === 'number' && req.durationSeconds <= 15 ? req.durationSeconds : 5);
}

/**
 * Step 1: Deterministic narration split calibrated to clip duration or image beat cadence.
 * Preserves every single spoken word cleanly with zero mid-word cuts.
 */
export function planNarrationClips(req: GenerateStoryRequest): {
  cleanNarration: string;
  authorNotes?: string;
  totalWords: number;
  timingSource: 'actual' | 'estimated';
  plannedScenes: PlannedClipScene[];
} {
  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });
  const isVideo = req.generationMode === 'video';
  const targetClipSec = resolveTargetVideoDuration(req) || 5;

  if (req.beatMode === 'custom' && Array.isArray(req.customScenes) && req.customScenes.length > 0) {
    const plannedScenes: PlannedClipScene[] = req.customScenes.map((cs, sIdx) => {
      const beats = (cs.beats || []).map((cb, bIdx) => {
        const wCount = cb.textSpan.split(/\s+/).filter(Boolean).length;
        const est = isVideo ? targetClipSec : Math.max(2, Math.round((wCount / 2.33) * 10) / 10);
        return {
          beatIndex: bIdx + 1,
          textSpan: cb.textSpan.trim(),
          estimatedSeconds: est,
          userGuidance: cb.userGuidance,
          shotType: cb.shotType,
        };
      });
      const sceneSec = isVideo
        ? targetClipSec
        : Math.max(2, Math.round(beats.reduce((sum, b) => sum + b.estimatedSeconds, 0) * 10) / 10);
      return {
        index: cs.sceneIndex || sIdx + 1,
        narratorLine: cs.narratorLine.trim(),
        estimatedSeconds: sceneSec,
        beats,
      };
    });
    return {
      cleanNarration: prepared.cleanNarration,
      authorNotes: prepared.authorNotes,
      totalWords: prepared.words.length,
      timingSource: prepared.timingSource,
      plannedScenes,
    };
  }

  // Split text into natural sentences while preserving trailing punctuation
  const sentences = prepared.cleanNarration
    .split(/(?<=[.!?]["'”’)\]]*)\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length === 0 && prepared.cleanNarration.trim()) {
    sentences.push(prepared.cleanNarration.trim());
  }

  const splitClauseByWordBudget = (text: string, maxWords: number): string[] => {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return [text];

    // Prefer splitting cleanly at commas / semicolons / colons first
    const clauseParts = text
      .split(/(?<=[,;:])\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const chunks: string[] = [];
    let current = '';
    for (const part of clauseParts) {
      const partWords = part.split(/\s+/).filter(Boolean);
      const currWords = current ? current.split(/\s+/).filter(Boolean) : [];
      if (currWords.length > 0 && currWords.length + partWords.length <= maxWords) {
        current = `${current} ${part}`.trim();
      } else {
        if (current) chunks.push(current);
        if (partWords.length <= maxWords) {
          current = part;
        } else {
          // Balanced split on word count if a single clause is still too long
          const numChunks = Math.ceil(partWords.length / maxWords);
          const perChunk = Math.ceil(partWords.length / numChunks);
          for (let i = 0; i < partWords.length; i += perChunk) {
            chunks.push(partWords.slice(i, i + perChunk).join(' '));
          }
          current = '';
        }
      }
    }
    if (current) chunks.push(current);
    return chunks.length > 0 ? chunks : [text];
  };

  const plannedScenes: PlannedClipScene[] = [];

  if (isVideo) {
    // For video clips (especially 3s Google Flow cuts), cap spoken words per clip so TTS fits comfortably
    const maxWordsPerClip =
      targetClipSec <= 3
        ? 8
        : targetClipSec === 4
          ? 11
          : targetClipSec === 5
            ? 14
            : Math.max(8, Math.round(targetClipSec * 2.5));

    const clipTexts: string[] = [];
    for (const sentence of sentences) {
      clipTexts.push(...splitClauseByWordBudget(sentence, maxWordsPerClip));
    }

    // Merge tiny trailing fragments (< 3 words) into the previous clip if it still fits gently
    const balancedClips: string[] = [];
    for (const clip of clipTexts) {
      const cw = clip.split(/\s+/).filter(Boolean).length;
      if (balancedClips.length > 0 && cw <= 2) {
        const prev = balancedClips[balancedClips.length - 1];
        const pw = prev.split(/\s+/).filter(Boolean).length;
        if (pw + cw <= maxWordsPerClip + 2) {
          balancedClips[balancedClips.length - 1] = `${prev} ${clip}`.trim();
          continue;
        }
      }
      balancedClips.push(clip);
    }

    balancedClips.forEach((line, idx) => {
      plannedScenes.push({
        index: idx + 1,
        narratorLine: line,
        estimatedSeconds: targetClipSec,
        beats: [
          {
            beatIndex: 1,
            textSpan: line,
            estimatedSeconds: targetClipSec,
          },
        ],
      });
    });
  } else {
    // Text to Image: each sentence is 1 scene with 1 to 2 distinct visual beats
    sentences.forEach((sentence, idx) => {
      const words = sentence.split(/\s+/).filter(Boolean);
      const beatChunks =
        words.length > 13
          ? splitClauseByWordBudget(sentence, Math.max(8, Math.ceil(words.length / 2)))
          : [sentence];
      const beats = beatChunks.map((chunk, bIdx) => {
        const w = chunk.split(/\s+/).filter(Boolean).length;
        return {
          beatIndex: bIdx + 1,
          textSpan: chunk,
          estimatedSeconds: Math.max(1.5, Math.round((w / 2.33) * 10) / 10),
        };
      });
      const sceneSec = Math.max(2, Math.round(beats.reduce((s, b) => s + b.estimatedSeconds, 0) * 10) / 10);
      plannedScenes.push({
        index: idx + 1,
        narratorLine: sentence,
        estimatedSeconds: sceneSec,
        beats,
      });
    });
  }

  return {
    cleanNarration: prepared.cleanNarration,
    authorNotes: prepared.authorNotes,
    totalWords: prepared.words.length,
    timingSource: prepared.timingSource,
    plannedScenes,
  };
}

/**
 * Step 2: Single Gemini call to lock cast, locations, plot order, secrets, and visual style.
 */
async function generateStoryBible(
  req: GenerateStoryRequest,
  plannedScenes: PlannedClipScene[],
  authorNotes: string | undefined,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void
): Promise<StoryBible> {
  const requestedStyle = (req.characterStyle || '').trim() || 'Cinematic visual storytelling';
  const sceneOutline = plannedScenes
    .map((s) => `Scene ${s.index}: "${s.narratorLine}"`)
    .join('\n');

  const prompt = `You are a film director building a strict Story Bible so every generated prompt stays visually consistent and faithful to the user's style.

REQUESTED VISUAL STYLE:
"${requestedStyle}"

STYLE CLASSIFICATION HINT:
Detected style family: ${classifyVisualStyleFamily(requestedStyle)}.
CRITICAL STYLE RULE: Honor the requested style 100%.
- If the user asked for stickman / line art / 2D cartoon / anime / clay / low-poly, describe characters and worlds purely in that medium.
- NEVER force photoreal camera lenses (like 85mm, shallow depth of field, bokeh, skin pores) onto minimalist stickman or 2D drawn styles.
- Use PLAIN READABLE CHARACTER AND LOCATION NAMES (for example: "Leo", "Researcher Maya", "Old Watch Shop"), NEVER snake_case codes like "biologist_one".
- Complete every visual description cleanly as full sentences. Never end a description mid-phrase or with a dangling comma.

${authorNotes ? `AUTHOR NOTES:\n${authorNotes}\n` : ''}STORY NARRATION SCENES:
${sceneOutline}

Produce the JSON Story Bible.`;

  const raw = await executeGeminiSchemaCall<any>({
    apiKey,
    prompt,
    modelQuality: req.modelQuality || 'standard',
    responseSchema: STORY_BIBLE_SCHEMA,
    temperature: 0.2,
    thinkingLevel: 'low',
    errorContext: 'Story Bible generation',
    userSignal,
    onStatusMessage,
  });

  const detectedFamily = classifyVisualStyleFamily(requestedStyle);
  const styleFamily: VisualStyleFamily =
    detectedFamily !== 'photoreal'
      ? detectedFamily
      : (raw?.styleFamily as VisualStyleFamily) || 'photoreal';

  const cast = Array.isArray(raw?.cast)
    ? raw.cast
        .filter((c: any) => c && (c.name || c.id) && c.visualLock)
        .map((c: any, idx: number) => ({
          id: String(c.id || `char_${idx + 1}`),
          name: formatEntityDisplayName(String(c.name || c.id || `Character ${idx + 1}`)),
          role: normalizeUnicodeAndDashes(String(c.role || 'Character')),
          visualLock: normalizeUnicodeAndDashes(String(c.visualLock)).replace(/,+\s*$/, '.'),
          firstSceneIndex:
            typeof c.firstSceneIndex === 'number' && c.firstSceneIndex >= 1
              ? Math.floor(c.firstSceneIndex)
              : 1,
        }))
    : [];

  const locations = Array.isArray(raw?.locations)
    ? raw.locations
        .filter((l: any) => l && (l.name || l.id) && l.visualLock)
        .map((l: any, idx: number) => ({
          id: String(l.id || `loc_${idx + 1}`),
          name: formatEntityDisplayName(String(l.name || l.id || `Location ${idx + 1}`)),
          visualLock: normalizeUnicodeAndDashes(String(l.visualLock)).replace(/,+\s*$/, '.'),
        }))
    : [];

  return {
    cast,
    threat: raw?.threat ? normalizeUnicodeAndDashes(String(raw.threat)) : '',
    locations,
    events: Array.isArray(raw?.events) ? raw.events.map((e: any) => normalizeUnicodeAndDashes(String(e))) : [],
    withheld: Array.isArray(raw?.withheld) ? raw.withheld.map((w: any) => normalizeUnicodeAndDashes(String(w))) : [],
    forbidden: Array.isArray(raw?.forbidden) ? raw.forbidden.map((f: any) => normalizeUnicodeAndDashes(String(f))) : [],
    worldStyle: normalizeUnicodeAndDashes(String(raw?.worldStyle || requestedStyle)),
    colorPalette: normalizeUnicodeAndDashes(String(raw?.colorPalette || 'Natural cohesive tones matching story mood')),
    lighting: sanitizeMotionForStillFrame(String(raw?.lighting || 'Directional natural lighting matching story atmosphere')),
    styleFamily,
    assumptions: Array.isArray(raw?.assumptions) ? raw.assumptions.map((a: any) => normalizeUnicodeAndDashes(String(a))) : [],
  };
}

/**
 * Lightweight 5-rule structural cleanup & issue flagger (never mangles prose mid-word).
 */
export function validateAndSanitizeBeat(
  rawBeat: Partial<Beat>,
  plannedBeat: { beatIndex: number; textSpan: string; estimatedSeconds: number },
  bible: StoryBible,
  options: {
    format: 'short' | 'long';
    generationMode: 'image' | 'video';
    isI2V: boolean;
    targetVideoDuration?: number;
  }
): Beat {
  const arFlag = options.format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const durationSec = options.targetVideoDuration || plannedBeat.estimatedSeconds || 5;

  const replaceSnakeIds = (txt: string): string => {
    let out = txt;
    for (const c of bible.cast) {
      if (c.id && c.id.includes('_')) {
        const rx = new RegExp(`\\b${c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
        out = out.replace(rx, c.name);
      }
    }
    for (const l of bible.locations) {
      if (l.id && l.id.includes('_')) {
        const rx = new RegExp(`\\b${l.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
        out = out.replace(rx, l.name);
      }
    }
    // Strip any leftover unfilled square-bracket SFX/placeholder templates
    out = out.replace(/\[[a-z0-9 _-]{3,40}\]/gi, '').replace(/\s{2,}/g, ' ').trim();
    return normalizeUnicodeAndDashes(out);
  };

  let imagePrompt = replaceSnakeIds(String(rawBeat.imagePrompt || ''));
  let startFramePrompt = rawBeat.startFramePrompt ? replaceSnakeIds(String(rawBeat.startFramePrompt)) : undefined;
  let i2vMotionPrompt = rawBeat.i2vMotionPrompt ? replaceSnakeIds(String(rawBeat.i2vMotionPrompt)) : undefined;
  const soundCue = rawBeat.soundCue ? replaceSnakeIds(String(rawBeat.soundCue)) : undefined;

  const issues: string[] = [];

  if (options.generationMode === 'image') {
    imagePrompt = sanitizeMotionForStillFrame(imagePrompt);
    if (imagePrompt && !/--ar\s+(?:9:16|16:9)\b/i.test(imagePrompt)) {
      imagePrompt = `${imagePrompt} ${arFlag}`.trim();
    }
    if (!imagePrompt) {
      issues.push('Visual prompt is empty');
    }
  } else if (options.isI2V) {
    // Start Frame must be frozen still image with --ar
    const rawStart = startFramePrompt || imagePrompt;
    let cleanStart = sanitizeMotionForStillFrame(rawStart).replace(/\s*--ar\s+[0-9:]+/gi, '').trim();
    if (cleanStart) {
      cleanStart = `${cleanStart} ${arFlag}`.trim();
    } else {
      issues.push('Start Frame prompt is empty');
    }
    startFramePrompt = cleanStart;

    // Motion Prompt must carry exact clip duration and NEVER contain --ar
    let cleanMotion = (i2vMotionPrompt || imagePrompt).replace(/\s*--ar\s+[0-9:]+/gi, '').trim();
    if (cleanMotion) {
      cleanMotion = cleanMotion.replace(/\(\s*~?\d+s\s+clip\s*\)/gi, `(~${durationSec}s clip)`);
      if (!/\(\s*~?\d+s\s+clip\s*\)/i.test(cleanMotion)) {
        cleanMotion = `(~${durationSec}s clip) ${cleanMotion}`;
      }
    } else {
      issues.push('Flow Motion prompt is empty');
    }
    i2vMotionPrompt = cleanMotion;
    imagePrompt = cleanMotion;
  } else {
    // Standard single video prompt: exact clip header, no --ar
    imagePrompt = imagePrompt.replace(/\s*--ar\s+[0-9:]+/gi, '').trim();
    if (imagePrompt) {
      imagePrompt = imagePrompt.replace(/\(\s*~?\d+s\s+clip\s*\)/gi, `(~${durationSec}s clip)`);
      if (!/\(\s*~?\d+s\s+clip\s*\)/i.test(imagePrompt)) {
        imagePrompt = `(~${durationSec}s clip) ${imagePrompt}`;
      }
    } else {
      issues.push('Video prompt is empty');
    }
  }

  // Shot contradiction sanity check: Close-Up should not ask for multiple full bodies across wide terrain
  const shotType = normalizeUnicodeAndDashes(String(rawBeat.shotType || 'Medium Shot'));
  const checkText = options.isI2V ? startFramePrompt || '' : imagePrompt;
  if (
    /\bclose[-\s]?up\b/i.test(shotType) &&
    /\b(?:wide\s+landscape|horizon|across\s+the\s+ridge|full[-\s]body\s+group|both\s+figures\s+standing\s+apart)\b/i.test(
      checkText
    )
  ) {
    issues.push('Close-Up label conflicts with wide scene description');
  }

  // Flag any leftover snake_case token
  if (/\b[a-z]{3,}_[a-z0-9_]{2,}\b/.test(`${checkText} ${i2vMotionPrompt || ''}`)) {
    issues.push('Contains internal snake_case token');
  }

  return {
    beatIndex: plannedBeat.beatIndex,
    textSpan: plannedBeat.textSpan,
    imagePrompt,
    estimatedSeconds: options.generationMode === 'video' ? durationSec : plannedBeat.estimatedSeconds,
    shotType,
    cameraAngle: normalizeUnicodeAndDashes(String(rawBeat.cameraAngle || 'eye-level')),
    cameraMovement:
      options.generationMode === 'image'
        ? 'Static Crisp Frame'
        : normalizeUnicodeAndDashes(String(rawBeat.cameraMovement || 'Smooth Push-In')),
    soundCue,
    ...(startFramePrompt ? { startFramePrompt } : {}),
    ...(i2vMotionPrompt ? { i2vMotionPrompt } : {}),
    ...(issues.length > 0 ? { flaggedIssue: issues.join('; ') } : {}),
  };
}

/**
 * Step 3: Direct Batched Shot & Prompt Writer
 */
async function generateSceneBatch(
  batchScenes: PlannedClipScene[],
  bible: StoryBible,
  previousBeatSummaries: string[],
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void
): Promise<Scene[]> {
  const format = req.format || 'short';
  const arFlag = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const generationMode = req.generationMode || 'image';
  const isVideo = generationMode === 'video';
  const isI2V = isVideo && req.videoWorkflow === 'i2v';
  const targetClipSec = resolveTargetVideoDuration(req) || 5;
  const includeVoiceover = isVideo && Boolean(req.videoVoiceoverAudio);
  const craftCue = getStyleNativeRenderCue(bible.styleFamily, bible.worldStyle);

  const castSummary =
    bible.cast.length > 0
      ? bible.cast
          .map(
            (c) =>
              `- ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}): ${c.visualLock}`
          )
          .join('\n')
      : 'No named characters; focus on setting, objects, and atmosphere.';

  const locationSummary =
    bible.locations.length > 0
      ? bible.locations.map((l) => `- ${l.name}: ${l.visualLock}`).join('\n')
      : 'Ground environment naturally in the story.';

  const scenesRequestBlock = batchScenes
    .map((sc) => {
      const beatLines = sc.beats
        .map(
          (b) =>
            `  Beat ${b.beatIndex} (${isVideo ? `${targetClipSec}s` : `${b.estimatedSeconds}s`}): "${b.textSpan}"${b.shotType ? ` [Requested shot: ${b.shotType}]` : ''}`
        )
        .join('\n');
      return `Scene ${sc.index} Narration: "${sc.narratorLine}"\n${beatLines}`;
    })
    .join('\n\n');

  const modeInstructions = isI2V
    ? `MODE: Google Flow Image-to-Video (Start Frame + Motion Prompt), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill BOTH startFramePrompt and i2vMotionPrompt:
- startFramePrompt: ONE 100% frozen still opening keyframe ready for image generation. Include shot framing, angle, plain-English character/location details from the Story Bible, lighting, and style ("${bible.worldStyle}"), ending with ${arFlag}. ZERO camera movement words (no pan, zoom, push-in, tilt, blur, cut to) and ZERO audio/SFX words.
- i2vMotionPrompt: Start with "(~${targetClipSec}s clip) " and describe continuous physical action, facial expression shifts, smooth camera move fitting ${targetClipSec} seconds, and lighting consistency. NEVER include ${arFlag}. End with "Audio: ..." (${includeVoiceover ? `spoken voiceover line + concrete ambient sound` : `concrete ambient sound effects only, no spoken dialogue`}). NEVER use square brackets like [static sound].
- Set imagePrompt equal to i2vMotionPrompt.`
    : isVideo
      ? `MODE: Text to Video (Standard Clip), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat write imagePrompt starting with "(~${targetClipSec}s clip) " describing subject, continuous physical action, camera motion, lighting, and style ("${bible.worldStyle}"), ending with "Audio: ..." (${includeVoiceover ? `spoken voiceover + concrete ambient SFX` : `concrete ambient SFX only, no dialogue`}). NEVER include ${arFlag} and NEVER use square brackets like [static].`
      : `MODE: Text to Image (Still Frames), ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat write imagePrompt as ONE frozen visual still frame (zero camera pan/zoom/motion blur or audio cues). Include shot framing, angle, plain-English character/location details matching the Story Bible, lighting, and style ("${bible.worldStyle}"), ending with ${arFlag}.`;

  const prompt = `Write complete, copy-paste-ready visual prompts for these scenes while preserving strict continuity and natural flow from shot to shot.

WORLD STYLE & CRAFT RULES:
- Style Family: ${bible.styleFamily}
- Art Style: ${bible.worldStyle}
- Craft: ${craftCue}
- Color Palette: ${bible.colorPalette}
- Base Lighting: ${bible.lighting}
${bible.styleFamily === 'minimalist_flat' || bible.styleFamily === 'illustration_2d' ? '- IMPORTANT: Never inject photoreal camera jargon (no 24mm, 85mm, bokeh, shallow depth of field, skin pores, or Kelvin numbers).' : ''}
${req.openingHookPriority ? '- OPENING HOOK PRIORITY: Scene 1 Beat 1 must deliver the boldest, highest-curiosity visual frame of the entire batch.' : ''}

CAST (ONLY show a character in their firstSceneIndex or later, unless spoken earlier):
${castSummary}
${bible.threat ? `Threat/Hazard: ${bible.threat}\n` : ''}
LOCATIONS:
${locationSummary}

CHRONOLOGICAL EVENTS:
${bible.events.map((e, i) => `${i + 1}. ${e}`).join('\n') || 'Follow narration order.'}

WITHHELD SECRETS (NEVER spoil prematurely before their scene):
${bible.withheld.join('; ') || 'None'}

FORBIDDEN ELEMENTS:
${bible.forbidden.join('; ') || 'None'}

PREVIOUS SHOTS (Do NOT repeat these exact compositions; vary shot size, angle, and action smoothly):
${previousBeatSummaries.length > 0 ? previousBeatSummaries.join('\n') : 'None (this is the opening batch).'}

${modeInstructions}

RULES FOR SHOT COHERENCE & CLEAN OUTPUT:
- Write full natural sentences, never clipped fragments.
- If shotType is Close-Up, focus strictly on the face, hands, or small object - never put wide landscape blocking in a Close-Up.
- Never leak internal IDs with underscores (always write plain English names).
- Match every sceneIndex and beatIndex below exactly.

SCENES TO WRITE:
${scenesRequestBlock}`;

  const raw = await executeGeminiSchemaCall<{ scenes?: any[] }>({
    apiKey,
    prompt,
    modelQuality: req.modelQuality || 'standard',
    responseSchema: SCENE_BATCH_SCHEMA,
    temperature: 0.35,
    thinkingLevel: 'low',
    errorContext: `Scene prompt writing (${batchScenes[0]?.index}-${batchScenes[batchScenes.length - 1]?.index})`,
    userSignal,
    onStatusMessage,
    timeoutMs: 65000,
  });

  const returnedScenes = Array.isArray(raw?.scenes) ? raw.scenes : [];

  return batchScenes.map((planned) => {
    const matched = returnedScenes.find((rs: any) => Number(rs?.sceneIndex) === planned.index);
    const rawBeats = Array.isArray(matched?.beats) ? matched.beats : [];

    const beats: Beat[] = planned.beats.map((pb, idx) => {
      const rb =
        rawBeats.find((item: any) => Number(item?.beatIndex) === pb.beatIndex) ||
        rawBeats[idx] ||
        {};
      const fallbackPrompt = isVideo
        ? `(~${targetClipSec}s clip) ${bible.worldStyle}. Visual depiction of: ${pb.textSpan}. Smooth push-in camera move. Audio: Subtle natural room tone.`
        : `Medium shot, eye-level. ${pb.textSpan}. ${bible.worldStyle}. ${arFlag}`;

      return validateAndSanitizeBeat(
        {
          ...rb,
          imagePrompt: rb.imagePrompt || fallbackPrompt,
        },
        pb,
        bible,
        {
          format,
          generationMode,
          isI2V,
          targetVideoDuration: targetClipSec,
        }
      );
    });

    const firstStartFrame = beats.find((b) => b.startFramePrompt)?.startFramePrompt;
    return {
      index: planned.index,
      narratorLine: planned.narratorLine,
      estimatedSeconds: isVideo ? targetClipSec : planned.estimatedSeconds,
      beats,
      ...(firstStartFrame ? { startFramePrompt: firstStartFrame } : {}),
      timeOfDay: matched?.timeOfDay ? normalizeUnicodeAndDashes(String(matched.timeOfDay)) : undefined,
      lightingState: matched?.lightingState
        ? sanitizeMotionForStillFrame(String(matched.lightingState))
        : undefined,
    };
  });
}

export function assembleStoryResult(params: {
  req: GenerateStoryRequest;
  bible: StoryBible;
  scenes: Scene[];
  timingSource?: 'actual' | 'estimated';
  totalPlannedScenes?: number;
  isPartial?: boolean;
  stageLabel?: string;
}): StoryGenerationResult {
  const { req, bible, scenes, timingSource, totalPlannedScenes, isPartial, stageLabel } = params;
  const isVideo = req.generationMode === 'video';

  const characterSheet: Record<string, string> = {};
  for (const c of bible.cast) {
    characterSheet[c.name] = `${c.role}: ${c.visualLock}`;
  }
  if (bible.threat && !/^(?:none|n\/a|not\s+applicable)\.?$/i.test(bible.threat.trim())) {
    characterSheet['Threat'] = bible.threat;
  }

  const locationSheet: Record<string, string> = {};
  for (const l of bible.locations) {
    locationSheet[l.name] = l.visualLock;
  }

  const styleProfile: StyleProfile = {
    artStyle: bible.worldStyle,
    colorPalette: bible.colorPalette,
    lighting: bible.lighting,
    eraAndSetting: bible.locations.map((l) => l.name).join(', ') || 'Story world',
    styleFamily: bible.styleFamily,
  };

  const totalDurationSeconds =
    Math.round(scenes.reduce((acc, sc) => acc + (sc.estimatedSeconds || 0), 0) * 10) / 10;

  return {
    totalDurationSeconds,
    styleProfile,
    characterSheet,
    locationSheet,
    scenes: [...scenes],
    generationMode: req.generationMode,
    videoWorkflow: isVideo ? req.videoWorkflow || 'standard' : undefined,
    videoVoiceoverAudio: isVideo ? Boolean(req.videoVoiceoverAudio) : undefined,
    targetVideoDuration: isVideo ? resolveTargetVideoDuration(req) : undefined,
    openingHookPriority: req.openingHookPriority ? true : undefined,
    storyBible: bible,
    assumptions: bible.assumptions,
    timingSource,
    progress: isPartial
      ? {
          completedScenes: scenes.length,
          totalPlannedScenes,
          isPartial: true,
          stageLabel:
            stageLabel ||
            `Scene ${scenes.length} of ${totalPlannedScenes || scenes.length} ready...`,
        }
      : undefined,
  };
}

export function getGroundedProgressForRequest(
  req: GenerateStoryRequest | null | undefined
): GroundedCheckpointProgress | null {
  if (!req || !req.story || !req.story.trim()) return null;
  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });
  if (prepared.words.length === 0) return null;

  const isVideo = req.generationMode === 'video';
  const key = buildCheckpointKey(
    prepared.cleanNarration,
    prepared.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    resolveTargetVideoDuration(req),
    req.openingHookPriority,
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
    }
  );
  return summarizeGroundedCheckpoint(key);
}

export function clearGroundedProgressForRequest(req: GenerateStoryRequest | null | undefined): void {
  if (!req || !req.story || !req.story.trim()) return;
  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });
  if (prepared.words.length === 0) return;

  const isVideo = req.generationMode === 'video';
  const key = buildCheckpointKey(
    prepared.cleanNarration,
    prepared.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    resolveTargetVideoDuration(req),
    req.openingHookPriority,
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
    }
  );
  clearGroundedCheckpoint(key);
}

export async function executeDirectPipeline(
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  onPartialResult?: OnPartialStoryCallback
): Promise<StoryGenerationResult> {
  if (userSignal?.aborted) {
    throw new DOMException('Cancelled by user', 'AbortError');
  }

  onStatusMessage?.('Step 1: Splitting script to fit pacing & clip duration...');
  const plan = planNarrationClips(req);
  if (plan.totalWords === 0 || plan.plannedScenes.length === 0) {
    throw new Error('Story script cannot be empty.');
  }

  const isVideo = req.generationMode === 'video';
  const checkpointKey = buildCheckpointKey(
    plan.cleanNarration,
    plan.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    resolveTargetVideoDuration(req),
    req.openingHookPriority,
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
    }
  );

  const existingCkpt = getGroundedCheckpoint(checkpointKey);
  let bible: StoryBible;
  let plannedScenes = plan.plannedScenes;
  const completedScenes: Scene[] = [];

  if (existingCkpt && existingCkpt.totalWords === plan.totalWords && existingCkpt.bible) {
    bible = existingCkpt.bible;
    if (Array.isArray(existingCkpt.plannedScenes) && existingCkpt.plannedScenes.length > 0) {
      plannedScenes = existingCkpt.plannedScenes;
    }
    if (Array.isArray(existingCkpt.completedScenes) && existingCkpt.completedScenes.length > 0) {
      completedScenes.push(...existingCkpt.completedScenes);
    }
    onStatusMessage?.(`Resuming from saved Story Bible (${completedScenes.length}/${plannedScenes.length} scenes done)...`);
  } else {
    onStatusMessage?.('Step 2: Locking Story Bible (cast, locations & style)...');
    bible = await generateStoryBible(
      req,
      plannedScenes,
      plan.authorNotes,
      apiKey,
      userSignal,
      onStatusMessage
    );
    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes,
      completedScenes: [],
    });
  }

  if (onPartialResult && !userSignal?.aborted) {
    onPartialResult(
      assembleStoryResult({
        req,
        bible,
        scenes: completedScenes,
        timingSource: plan.timingSource,
        totalPlannedScenes: plannedScenes.length,
        isPartial: true,
        stageLabel:
          completedScenes.length > 0
            ? `Resumed ${completedScenes.length} of ${plannedScenes.length} scenes...`
            : 'Story Bible locked. Writing visual prompts...',
      })
    );
  }

  const batchSize = req.format === 'long' ? 2 : 4;
  let previousSummaries: string[] = completedScenes
    .slice(-2)
    .flatMap((s) => s.beats.slice(-1).map((b) => `Scene ${s.index}: [${b.shotType}] ${b.imagePrompt.slice(0, 140)}`));

  for (let i = completedScenes.length; i < plannedScenes.length; i += batchSize) {
    if (userSignal?.aborted) {
      throw new DOMException('Cancelled by user', 'AbortError');
    }

    const batch = plannedScenes.slice(i, i + batchSize);
    const firstNum = batch[0].index;
    const lastNum = batch[batch.length - 1].index;

    await paceGeminiStep({
      apiKey,
      delayMs: i === 0 ? 700 : 1200,
      userSignal,
      onStatusMessage,
      nextStepLabel: `Step 3: Writing visual prompts for Scenes ${firstNum}-${lastNum} of ${plannedScenes.length}...`,
    });

    onStatusMessage?.(`Step 3: Writing visual prompts for Scenes ${firstNum}-${lastNum} of ${plannedScenes.length}...`);

    const writtenBatch = await generateSceneBatch(
      batch,
      bible,
      previousSummaries.slice(-2),
      req,
      apiKey,
      userSignal,
      onStatusMessage
    );

    completedScenes.push(...writtenBatch);
    previousSummaries = completedScenes
      .slice(-2)
      .flatMap((s) => s.beats.slice(-1).map((b) => `Scene ${s.index}: [${b.shotType}] ${b.imagePrompt.slice(0, 140)}`));

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes,
      completedScenes,
    });

    if (onPartialResult && !userSignal?.aborted) {
      onPartialResult(
        assembleStoryResult({
          req,
          bible,
          scenes: completedScenes,
          timingSource: plan.timingSource,
          totalPlannedScenes: plannedScenes.length,
          isPartial: true,
          stageLabel: `Scenes 1-${completedScenes.length} of ${plannedScenes.length} ready...`,
        })
      );
    }
  }

  clearGroundedCheckpoint(checkpointKey);

  return assembleStoryResult({
    req,
    bible,
    scenes: completedScenes,
    timingSource: plan.timingSource,
    totalPlannedScenes: plannedScenes.length,
    isPartial: false,
  });
}
