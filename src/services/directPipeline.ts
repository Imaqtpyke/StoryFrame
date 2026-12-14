import {
  Beat,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryBible,
  StoryBibleColorScriptEntry,
  StoryBibleEffectLevel,
  StoryBibleProp,
  StoryBibleSceneEffectCeiling,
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
  splitSentenceIntoPhraseBeats,
  splitTextIntoSentences,
  verifySceneBeatsJoinToNarration,
} from './beatSplitting';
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
          name: { type: 'STRING', description: 'Plain readable display name, e.g. Maya or Leo.' },
          role: { type: 'STRING', description: 'Role in the story.' },
          visualLock: {
            type: 'STRING',
            description: 'Complete physical and outfit description strictly matching the requested visual style (30 to 55 words, complete sentences, zero parentheses).',
          },
          shortLock: {
            type: 'STRING',
            description: 'Compact complete visual lock (14 to 20 words: age/build, hair, outfit, key facial style) with zero parentheses and zero truncated clauses.',
          },
          firstSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this character first appears.',
          },
        },
        required: ['id', 'name', 'role', 'visualLock', 'shortLock'],
      },
    },
    props: {
      type: 'ARRAY',
      description: 'Every recurring story prop or physical focal object (curtain, window, trunks, violin case, violin, bow, etc.).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Short identifier.' },
          name: { type: 'STRING', description: 'Plain readable prop name, e.g. Violin Case.' },
          shortLock: {
            type: 'STRING',
            description: '12 to 20 complete words: real-world silhouette, color, size, distinctive parts. Never use blocky/rectangular/prismatic/jagged for curved objects.',
          },
          firstSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this prop first appears.',
          },
        },
        required: ['id', 'name', 'shortLock', 'firstSceneIndex'],
      },
    },
    threat: {
      type: 'STRING',
      description: 'Optional antagonist or hazard visual look if applicable, otherwise empty string.',
    },
    locations: {
      type: 'ARRAY',
      description: 'Split distinct physical sub-areas into separate locations (e.g. Attic Corner vs Cosmic Concert Hall).',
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
    spatialMap: {
      type: 'STRING',
      description: 'One short paragraph fixing where each major object sits relative to the others and where the primary light source sits.',
    },
    effectLadder: {
      type: 'ARRAY',
      description: 'Ordered intensity levels (1 to 5) scaling visual effects from calm stillness to climax.',
      items: {
        type: 'OBJECT',
        properties: {
          level: { type: 'INTEGER' },
          description: { type: 'STRING' },
        },
        required: ['level', 'description'],
      },
    },
    sceneEffectLevels: {
      type: 'ARRAY',
      description: 'Maximum allowed effect level per 1-based sceneIndex matching the narration intensity.',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          maxLevel: { type: 'INTEGER' },
        },
        required: ['sceneIndex', 'maxLevel'],
      },
    },
    colorScript: {
      type: 'ARRAY',
      description: 'Per-scene color and light hue progression (keep natural light scenes warm yellow/brown and restrict magic hues to scenes where magic appears).',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          palette: { type: 'STRING' },
          lightHue: { type: 'STRING' },
          forbiddenHues: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['sceneIndex', 'palette', 'lightHue', 'forbiddenHues'],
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
    styleTag: {
      type: 'STRING',
      description: 'Compact 6 to 12 word art medium, surface feel, and mood suffix with zero scene-specific props or shape-changing words like blocky/jagged.',
    },
    colorPalette: {
      type: 'STRING',
      description: 'Cohesive color palette derived from the story tone and requested visual style.',
    },
    lighting: {
      type: 'STRING',
      description: 'Natural lighting direction derived from the story without Kelvin numbers or audio words.',
    },
    era: {
      type: 'STRING',
      description: 'Concise era or time period context ONLY (never include location names).',
    },
    payoffImage: {
      type: 'STRING',
      description: 'Concrete closing climax image whose object scale matches earlier story events consistently.',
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
  required: [
    'cast',
    'props',
    'locations',
    'spatialMap',
    'effectLadder',
    'sceneEffectLevels',
    'colorScript',
    'events',
    'withheld',
    'forbidden',
    'worldStyle',
    'colorPalette',
    'lighting',
    'styleFamily',
  ],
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
          effectLevel: {
            type: 'INTEGER',
            description: 'Applied visual effect level (1..5), never exceeding sceneEffectLevels maxLevel.',
          },
          beats: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                beatIndex: { type: 'INTEGER' },
                shotType: { type: 'STRING', description: 'e.g. Wide Establishing, Medium Shot, Close-Up, Over-the-Shoulder' },
                cameraAngle: { type: 'STRING', description: 'e.g. eye-level, low-angle, high-angle' },
                cameraMovement: { type: 'STRING', description: 'Static Crisp Frame for still images, or smooth camera move for video' },
                castIds: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                  description: 'Exact Story Bible cast ids or names physically visible in this beat, or [] if none.',
                },
                locationId: {
                  type: 'STRING',
                  description: 'Exact Story Bible location id or name where this beat occurs.',
                },
                visibleIds: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                  description: 'All cast and prop ids visibly present inside this frame.',
                },
                states: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                  description: 'Short key:value object/room states after this beat, e.g. ["case:closed", "light:sunbeam"].',
                },
                actorState: {
                  type: 'STRING',
                  description: 'Concise actor posture, gaze, and held items at end of this beat.',
                },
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
        const est = isVideo ? targetClipSec : Math.max(0.8, Math.round((wCount / 2.33) * 10) / 10);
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
        : Math.round(beats.reduce((sum, b) => sum + b.estimatedSeconds, 0) * 10) / 10;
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

  // Split text into natural sentences while protecting abbreviations, initials, decimals, and ellipses
  const sentences = splitTextIntoSentences(prepared.cleanNarration);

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
    // Text to Image: each sentence is 1 scene split into phrase-level beats (2 to 5 words target, hard max 6)
    sentences.forEach((sentence, idx) => {
      const phraseChunks = splitSentenceIntoPhraseBeats(sentence);
      const verified = verifySceneBeatsJoinToNarration(sentence, phraseChunks);
      const safeChunks = verified.valid ? phraseChunks : [sentence];
      const beats = safeChunks.map((chunk, bIdx) => {
        const w = chunk.split(/\s+/).filter(Boolean).length;
        return {
          beatIndex: bIdx + 1,
          textSpan: chunk,
          estimatedSeconds: Math.max(0.8, Math.round((w / 2.33) * 10) / 10),
        };
      });
      const sceneSec = Math.round(beats.reduce((s, b) => s + b.estimatedSeconds, 0) * 10) / 10;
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

const CURVED_PROP_NAME_RE =
  /\b(?:violin|cello|viola|guitar|lute|mandolin|banjo|fiddle|bow|violin\s+case|instrument\s+case|case|lantern|orb|globe|bottle|vase|cup|bowl|watch|pocket\s+watch|clock|arch|dome|wheel|ring|moon|pearl|shell|crown|helmet)\b/i;

const CURVED_SHAPE_BANNED_RE =
  /\b(?:blocky|rectangular|prismatic|jagged|cube[-\s]?shaped|square[-\s]?shaped|box[-\s]?shaped)\b/gi;

function sanitizeCurvedPropShapeWords(text: string): string {
  return (text || '')
    .replace(/\brectangular\b/gi, 'contoured')
    .replace(/\bblocky\b/gi, 'curved')
    .replace(/\bprismatic\b/gi, 'sculpted')
    .replace(/\bjagged\b/gi, 'beveled')
    .replace(/\b(?:cube|square|box)[-\s]?shaped\b/gi, 'contoured')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function cleanCompleteLock(rawText: string | undefined, maxWords = 20): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawText || ''))
    .replace(/[()]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return cleaned.replace(/[,;:]+$/, '').replace(/[.]+$/, '').trim();
  }

  // Prefer the first complete sentence if it fits reasonably within maxWords + 2
  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, '').trim() || '';
  const firstSentenceWords = firstSentence ? firstSentence.split(/\s+/).filter(Boolean) : [];
  if (firstSentenceWords.length >= 6 && firstSentenceWords.length <= maxWords + 2) {
    return firstSentence;
  }

  // Otherwise slice up to maxWords and trim back past any dangling connector/modifier
  const sliced = words.slice(0, maxWords);
  const danglingEnds = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'with', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from',
    'her', 'his', 'their', 'its', 'that', 'which', 'who', 'features', 'featuring', 'wearing', 'low-resolution',
  ]);
  while (sliced.length > 6 && danglingEnds.has(sliced[sliced.length - 1].toLowerCase().replace(/[,.;:]+$/, ''))) {
    sliced.pop();
  }
  return sliced.join(' ').replace(/[,;:]+$/, '').replace(/[.]+$/, '').trim();
}

function clampStyleTag(rawTag: string | undefined, fallbackWorldStyle: string): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawTag || fallbackWorldStyle || 'Cohesive visual storytelling'))
    .replace(/\s*--ar\s+[0-9:]+/gi, '')
    .replace(/\s*\b(?:focusing on|tactile textures of)\b[^.]*/gi, '')
    .replace(/\b(?:blocky|rectangular|prismatic|jagged)\b,?\s*/gi, '')
    .replace(/[.]+$/g, '')
    .replace(/,\s*,+/g, ',')
    .replace(/^,\s*|\s*,$/g, '')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 12) return words.join(' ');
  return words.slice(0, 12).join(' ').replace(/[,;:]+$/, '');
}

/**
 * Step 2: Single Gemini call to lock cast, props, spatial map, effect ladder, color script, and style.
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

  const prompt = `You are a film director building a strict Story Bible so every generated prompt stays visually consistent, spatially grounded, and faithful to the user's style.

REQUESTED VISUAL STYLE:
"${requestedStyle}"

STYLE CLASSIFICATION HINT:
Detected style family: ${classifyVisualStyleFamily(requestedStyle)}.
CRITICAL STYLE RULE: Honor the requested style 100%.
- If the user asked for stickman / line art / 2D cartoon / anime / clay / low-poly, describe characters and worlds purely in that medium.
- NEVER force photoreal camera lenses (like 85mm, shallow depth of field, bokeh, skin pores) onto minimalist stickman or 2D drawn styles.
- Use PLAIN READABLE CHARACTER, PROP, AND LOCATION NAMES (for example: "Maya", "Violin Case", "The Attic"), NEVER snake_case codes.
- Split distinct physical sub-areas into separate locations entries.
- CAST shortLock: For each character write a complete 14 to 20 word visual phrase (age/build, hair, outfit, key facial style) with ZERO parentheses and ZERO cut-off phrases.
- PROPS SHEET (props[]): Include EVERY recurring object (curtain, window, trunks, violin case, violin, bow, envelope, watch, etc.). Write shortLock (12 to 20 complete words: real-world silhouette, color, size, distinctive parts) + firstSceneIndex.
  - CURVED OBJECT RULE: Real-world silhouette comes from the real object; style words describe rendering only (vertex-snapped, pixelated, flat-shaded, etc.). NEVER use blocky, rectangular, prismatic, or jagged as shape words for curved objects (violins, violin cases, bows, watches, lanterns, globes).
- SPATIAL MAP (spatialMap): One concise paragraph fixing where each major object sits relative to the others and where the primary light source is.
- EFFECT LADDER & SCENE CEILINGS: Define a 5-level intensity ladder (1 = stillness/dust, 2 = faint localized shimmer/hum, 3 = room-filling glowing light, 4 = room dissolving/transforming, 5 = climax peak) and assign sceneEffectLevels[].maxLevel strictly matching each scene's narration wording ("faint vibration" stays <= 2, no room-wide glitches!).
- COLOR SCRIPT (colorScript[]): Specify per-scene palette, allowed lightHue, and forbiddenHues (natural sunlight scenes stay warm yellow/brown/grey and forbid magic electric-blue/neon hues until magic begins).
- Write a compact "styleTag" (6 to 12 words) containing ONLY medium, rendering feel, and mood with ZERO scene-specific props and ZERO shape-distorting words like blocky or jagged.
- Write a concrete "payoffImage" for the story's climax/ending whose physical scale matches all earlier scenes cleanly.
- "era": Put ONLY time period / visual era (never location names).
- Complete every visual description cleanly as full sentences.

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
        .map((c: any, idx: number) => {
          const visualLock = normalizeUnicodeAndDashes(String(c.visualLock)).replace(/[()]/g, '').replace(/,+\s*$/, '.');
          const rawShort = c.shortLock ? String(c.shortLock) : visualLock;
          const shortLock = cleanCompleteLock(rawShort, 20);
          return {
            id: String(c.id || `char_${idx + 1}`),
            name: formatEntityDisplayName(String(c.name || c.id || `Character ${idx + 1}`)),
            role: normalizeUnicodeAndDashes(String(c.role || 'Character')),
            visualLock,
            shortLock,
            firstSceneIndex:
              typeof c.firstSceneIndex === 'number' && c.firstSceneIndex >= 1
                ? Math.floor(c.firstSceneIndex)
                : 1,
          };
        })
    : [];

  const props: StoryBibleProp[] = Array.isArray(raw?.props)
    ? raw.props
        .filter((p: any) => p && (p.name || p.id) && p.shortLock)
        .map((p: any, idx: number) => {
          const propName = formatEntityDisplayName(String(p.name || p.id || `Prop ${idx + 1}`));
          let shortLock = cleanCompleteLock(String(p.shortLock), 20);
          if (CURVED_PROP_NAME_RE.test(propName)) {
            shortLock = sanitizeCurvedPropShapeWords(shortLock);
          }
          return {
            id: String(p.id || `prop_${idx + 1}`),
            name: propName,
            shortLock,
            firstSceneIndex:
              typeof p.firstSceneIndex === 'number' && p.firstSceneIndex >= 1
                ? Math.floor(p.firstSceneIndex)
                : 1,
          };
        })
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

  const effectLadder: StoryBibleEffectLevel[] = Array.isArray(raw?.effectLadder)
    ? raw.effectLadder
        .filter((e: any) => e && typeof e.level === 'number' && e.description)
        .map((e: any) => ({
          level: Math.max(1, Math.min(5, Math.floor(e.level))),
          description: normalizeUnicodeAndDashes(String(e.description)),
        }))
    : [];

  const sceneEffectLevels: StoryBibleSceneEffectCeiling[] = Array.isArray(raw?.sceneEffectLevels)
    ? raw.sceneEffectLevels
        .filter((s: any) => s && typeof s.sceneIndex === 'number' && typeof s.maxLevel === 'number')
        .map((s: any) => ({
          sceneIndex: Math.floor(s.sceneIndex),
          maxLevel: Math.max(1, Math.min(5, Math.floor(s.maxLevel))),
        }))
    : [];

  const colorScript: StoryBibleColorScriptEntry[] = Array.isArray(raw?.colorScript)
    ? raw.colorScript
        .filter((cs: any) => cs && typeof cs.sceneIndex === 'number' && cs.palette)
        .map((cs: any) => ({
          sceneIndex: Math.floor(cs.sceneIndex),
          palette: normalizeUnicodeAndDashes(String(cs.palette)),
          lightHue: cs.lightHue ? normalizeUnicodeAndDashes(String(cs.lightHue)) : undefined,
          forbiddenHues: Array.isArray(cs.forbiddenHues)
            ? cs.forbiddenHues.map((h: any) => normalizeUnicodeAndDashes(String(h))).filter(Boolean)
            : [],
        }))
    : [];

  const worldStyle = normalizeUnicodeAndDashes(String(raw?.worldStyle || requestedStyle));
  const styleTag = clampStyleTag(raw?.styleTag, worldStyle);

  return {
    cast,
    ...(props.length > 0 ? { props } : {}),
    threat: raw?.threat ? normalizeUnicodeAndDashes(String(raw.threat)) : '',
    locations,
    ...(raw?.spatialMap ? { spatialMap: normalizeUnicodeAndDashes(String(raw.spatialMap)) } : {}),
    ...(effectLadder.length > 0 ? { effectLadder } : {}),
    ...(sceneEffectLevels.length > 0 ? { sceneEffectLevels } : {}),
    ...(colorScript.length > 0 ? { colorScript } : {}),
    events: Array.isArray(raw?.events) ? raw.events.map((e: any) => normalizeUnicodeAndDashes(String(e))) : [],
    withheld: Array.isArray(raw?.withheld) ? raw.withheld.map((w: any) => normalizeUnicodeAndDashes(String(w))) : [],
    forbidden: Array.isArray(raw?.forbidden) ? raw.forbidden.map((f: any) => normalizeUnicodeAndDashes(String(f))) : [],
    worldStyle,
    styleTag,
    colorPalette: normalizeUnicodeAndDashes(String(raw?.colorPalette || 'Natural cohesive tones matching story mood')),
    lighting: sanitizeMotionForStillFrame(String(raw?.lighting || 'Directional natural lighting matching story atmosphere')),
    era: raw?.era ? normalizeUnicodeAndDashes(String(raw.era)) : '',
    payoffImage: raw?.payoffImage ? normalizeUnicodeAndDashes(String(raw.payoffImage)) : '',
    styleFamily,
    assumptions: Array.isArray(raw?.assumptions) ? raw.assumptions.map((a: any) => normalizeUnicodeAndDashes(String(a))) : [],
  };
}

const PROP_ONLY_ROLE_RE = /\b(?:prop|object|artifact|item|device|relic|beacon|envelope|letter)\b/i;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getOrientationTail(format: 'short' | 'long'): string {
  return format === 'long'
    ? 'Cinematic 16:9 widescreen composition. --ar 16:9'
    : 'Vertical 9:16 portrait composition. --ar 9:16';
}

function resolveBeatCastIds(
  rawCastIds: string[] | undefined,
  bible: StoryBible,
  promptText: string,
  sceneIndex: number
): string[] {
  const validCast = bible.cast.filter(
    (c) => (c.firstSceneIndex === undefined || c.firstSceneIndex <= sceneIndex) && !PROP_ONLY_ROLE_RE.test(c.role || '')
  );
  if (validCast.length === 0) return [];

  const selected = new Set<string>();
  if (Array.isArray(rawCastIds) && rawCastIds.length > 0) {
    for (const rawRef of rawCastIds) {
      const ref = String(rawRef || '').trim().toLowerCase();
      if (!ref) continue;
      const hit = validCast.find(
        (c) => c.id.toLowerCase() === ref || c.name.toLowerCase() === ref
      );
      if (hit) selected.add(hit.id);
    }
  }

  for (const c of validCast) {
    const nameRx = new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i');
    if (nameRx.test(promptText)) {
      selected.add(c.id);
    }
  }

  return Array.from(selected);
}

function buildPropNameRegex(propName: string, allProps: StoryBibleProp[]): RegExp {
  const escaped = escapeRegExp(propName);
  const lower = propName.toLowerCase();
  const longerSuffixes = allProps
    .filter((other) => {
      const oLow = other.name.toLowerCase();
      return oLow.length > lower.length && oLow.startsWith(`${lower} `);
    })
    .map((other) => escapeRegExp(other.name.slice(propName.length).trim()))
    .filter(Boolean);

  if (longerSuffixes.length > 0) {
    return new RegExp(`\\b(${escaped})\\b(?!\\s+(?:${longerSuffixes.join('|')})\\b)(?!['’]s\\b)`, 'i');
  }
  return new RegExp(`\\b(${escaped})\\b(?!['’]s\\b)`, 'i');
}

function resolveBeatPropIds(
  rawVisibleIds: string[] | undefined,
  bible: StoryBible,
  promptText: string,
  sceneIndex: number
): string[] {
  const props = Array.isArray(bible.props) ? bible.props : [];
  if (props.length === 0) return [];

  const validProps = props
    .filter((p) => p.firstSceneIndex === undefined || p.firstSceneIndex <= sceneIndex)
    .sort((a, b) => b.name.length - a.name.length);
  const selected = new Set<string>();

  if (Array.isArray(rawVisibleIds)) {
    for (const rawRef of rawVisibleIds) {
      const ref = String(rawRef || '').trim().toLowerCase();
      if (!ref) continue;
      const hit = validProps.find(
        (p) => p.id.toLowerCase() === ref || p.name.toLowerCase() === ref
      );
      if (hit) selected.add(hit.id);
    }
  }

  for (const p of validProps) {
    const nameRx = buildPropNameRegex(p.name, props);
    if (nameRx.test(promptText)) {
      selected.add(p.id);
    }
  }

  return Array.from(selected);
}

function resolveBeatLocationId(
  rawLocationId: string | undefined,
  bible: StoryBible,
  promptText: string
): string | undefined {
  if (!bible.locations || bible.locations.length === 0) return undefined;
  const rawRef = String(rawLocationId || '').trim().toLowerCase();
  if (rawRef) {
    const exact = bible.locations.find(
      (l) => l.id.toLowerCase() === rawRef || l.name.toLowerCase() === rawRef
    );
    if (exact) return exact.id;
  }
  const byName = bible.locations.find((l) =>
    new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(promptText)
  );
  return byName?.id;
}

function pickFrameVisibleLock(
  fullShortLock: string,
  focus: 'full' | 'face' | 'hands'
): string {
  const cleaned = cleanCompleteLock(fullShortLock, 20);
  if (!cleaned || focus === 'full') return cleaned;

  const clauses = cleaned
    .split(/,|;|\band\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (focus === 'face') {
    const faceClauses = clauses.filter((c) =>
      /\b(?:girl|boy|woman|man|young|elderly|hair|bob|eyes|face|eyebrows|head|freckles|expression|glasses|low-poly|ink|round)\b/i.test(c)
    );
    if (faceClauses.length > 0) {
      return faceClauses.slice(0, 3).join(', ');
    }
  }

  if (focus === 'hands') {
    const handClauses = clauses.filter(
      (c) =>
        !/\b(?:hair|bob|eyes?|face|eyebrows?|freckles|glasses|ponytail|braids?|beard|mustache|trousers|pants|boots|shoes)\b/i.test(
          c
        ) &&
        /\b(?:tunic|sleeve|sleeves|jacket|coat|gloves|shirt|cuff|cuffs|skin|hands?|fingers?|angular|geometry|ink|sweater|dress|robe|cloak)\b/i.test(
          c
        )
    );
    if (handClauses.length > 0) {
      return handClauses.slice(0, 2).join(', ');
    }
    const nonHeadClauses = clauses.filter(
      (c) => !/\b(?:hair|bob|eyes?|face|eyebrows?|freckles|glasses|ponytail|braids?|beard|mustache)\b/i.test(c)
    );
    return nonHeadClauses[0] || clauses[clauses.length - 1] || cleaned;
  }

  return cleaned;
}

export function injectCastVisualLocks(
  text: string,
  castIds: string[],
  bible: StoryBible,
  sceneIndex: number,
  shotType?: string
): string {
  if (!text || castIds.length === 0) return text;
  let out = text;

  const isCloseUp = /\bclose[-\s]?up\b/i.test(shotType || '');

  for (const cid of castIds) {
    const member = bible.cast.find((c) => c.id === cid || c.name === cid);
    if (!member) continue;
    if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) continue;
    if (PROP_ONLY_ROLE_RE.test(member.role || '')) continue;

    const baseLock = cleanCompleteLock(member.shortLock || member.visualLock, 20);
    if (!baseLock) continue;

    // Strip any accidental legacy parenthesized lock (Name (...)) or broken possessive Name (...)'s
    const escapedName = escapeRegExp(member.name);
    out = out.replace(
      new RegExp(`\\b(${escapedName})\\s*\\([^)]*\\)(['’]s)?`, 'gi'),
      (_, nameToken, possessive) => `${nameToken}${possessive || ''}`
    );

    const hasHandsFocus =
      isCloseUp &&
      /\b(?:hands?|fingers?|wrists?|palms?|knuckles?)\b/i.test(out) &&
      !/\b(?:face|eyes?|head|full\s+figure|standing)\b/i.test(out);
    const hasFaceFocus =
      isCloseUp &&
      !hasHandsFocus &&
      /\b(?:face|eyes?|profile|eyebrows?|expression|cheeks?|chin|gaze)\b/i.test(out) &&
      !/\b(?:trousers|boots|shoes|standing\s+in)\b/i.test(out);

    const frameFocus: 'full' | 'face' | 'hands' = hasHandsFocus
      ? 'hands'
      : hasFaceFocus
        ? 'face'
        : 'full';
    const compact = pickFrameVisibleLock(baseLock, frameFocus);
    if (!compact) continue;

    const lockKeywords = compact
      .toLowerCase()
      .split(/\W+/)
      .filter(
        (w) =>
          w.length >= 4 &&
          w !== member.name.toLowerCase() &&
          !['with', 'wearing', 'from', 'that', 'this', 'have', 'over', 'simple'].includes(w)
      );

    const uniqueKeywords = Array.from(new Set(lockKeywords));
    const lowerOut = out.toLowerCase();
    let matchedCount = 0;
    for (const kw of uniqueKeywords) {
      if (lowerOut.includes(kw)) matchedCount++;
    }

    if (matchedCount >= Math.min(3, Math.max(2, Math.floor(uniqueKeywords.length / 2)))) {
      continue;
    }

    // Never insert inside Name's! Match non-possessive Name first.
    const bareNonPossessiveRx = new RegExp(`\\b(${escapedName})\\b(?!['’]s\\b)`, 'i');
    const possessivePartRx = new RegExp(
      `\\b(${escapedName}['’]s\\s+(?:hands?|fingers?|face|eyes?|profile|head|arms?)(?:\\s+(?:in\\s+profile|up\\s+close))?)\\b`,
      'i'
    );

    if (bareNonPossessiveRx.test(out)) {
      out = out.replace(bareNonPossessiveRx, (_, matchedName) => `${matchedName}, ${compact},`);
    } else if (possessivePartRx.test(out)) {
      out = out.replace(possessivePartRx, (_, matchedPhrase) => `${matchedPhrase}, framed with ${compact},`);
    } else {
      out = `${member.name}, ${compact}, ${out}`;
    }

    out = out.replace(/,\s*,+/g, ',').replace(/\s{2,}/g, ' ').trim();
  }

  return out;
}

export function injectPropVisualLocks(
  text: string,
  visiblePropIds: string[],
  bible: StoryBible,
  sceneIndex: number
): string {
  const props = Array.isArray(bible.props) ? bible.props : [];
  if (!text || props.length === 0 || visiblePropIds.length === 0) return text;
  let out = text;

  const sortedProps = visiblePropIds
    .map((pid) => props.find((p) => p.id === pid || p.name === pid))
    .filter((p): p is StoryBibleProp => Boolean(p))
    .sort((a, b) => b.name.length - a.name.length);

  for (const prop of sortedProps) {
    if (prop.firstSceneIndex && prop.firstSceneIndex > sceneIndex) continue;

    let propLock = cleanCompleteLock(prop.shortLock, 20);
    if (CURVED_PROP_NAME_RE.test(prop.name)) {
      propLock = sanitizeCurvedPropShapeWords(propLock);
    }
    if (!propLock) continue;

    const barePropRx = buildPropNameRegex(prop.name, props);
    const lockKeywords = propLock
      .toLowerCase()
      .split(/\W+/)
      .filter(
        (w) =>
          w.length >= 4 &&
          !prop.name.toLowerCase().includes(w) &&
          !['with', 'from', 'that', 'this', 'simple', 'small', 'large'].includes(w)
      );
    const uniqueKeywords = Array.from(new Set(lockKeywords));
    const lowerOut = out.toLowerCase();
    let matchedCount = 0;
    for (const kw of uniqueKeywords) {
      if (lowerOut.includes(kw)) matchedCount++;
    }

    if (out.includes(propLock) || matchedCount >= Math.min(3, Math.max(2, Math.floor(uniqueKeywords.length / 2)))) {
      continue;
    }

    if (barePropRx.test(out)) {
      out = out.replace(barePropRx, (_, matchedProp) => `${matchedProp}, ${propLock},`);
    } else {
      out = `${out.replace(/[.]+$/, '')}. ${prop.name}, ${propLock}.`;
    }
    out = out.replace(/,\s*,+/g, ',').replace(/,\s*\./g, '.').replace(/\s{2,}/g, ' ').trim();
  }

  return out;
}

function stripProseFramingOpeners(text: string): string {
  let out = text.trim();
  const proseOpenerRe =
    /^(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:wide\s+cinematic|wide\s+establishing|wide\s+landscape|atmospheric\s+cinematic\s+realism|extreme\s+wide|establishing|long|medium|tight\s+close[-\s]?up|extreme\s+close[-\s]?up|close[-\s]?up|close|over[-\s]?the[-\s]?shoulder)\s+(?:cinematic\s+|atmospheric\s+|establishing\s+)?(?:shot|view|frame|angle|landscape\s+shot)\s*(?:,\s*)?(?:of\s+|focusing\s+on\s+|showing\s+)?/i;
  for (let pass = 0; pass < 2; pass++) {
    out = out.replace(proseOpenerRe, '').trim();
  }
  out = out.replace(/^(?:looking\s+(?:down|out|up|across)\s+(?:at|into|toward|from)\s+|from\s+(?:high\s+above|eye[-\s]?level|low[-\s]?angle|high[-\s]?angle)[,\s]+)/i, '');
  out = out.replace(/^(?:of|showing)\s+/i, '').trim();
  return out;
}

function detectFramingContradiction(shotType: string, rawText: string): string | null {
  if (
    /\bclose[-\s]?up\b/i.test(shotType) &&
    /\b(?:wide\s+landscape|horizon|across\s+the\s+ridge|full[-\s]body\s+group|both\s+figures\s+standing\s+apart)\b/i.test(
      rawText
    )
  ) {
    return 'Close-Up label conflicts with wide scene description';
  }
  if (
    /\bmedium\b/i.test(shotType) &&
    /\b(?:a\s+close\s+view|extreme\s+close[-\s]?up|tight\s+close[-\s]?up|wide\s+landscape)\b/i.test(
      rawText
    )
  ) {
    return `Shot label "${shotType}" conflicts with framing prose`;
  }
  if (
    /\b(?:wide|establishing|long)\b/i.test(shotType) &&
    /\b(?:tight\s+close[-\s]?up|extreme\s+close[-\s]?up)\b/i.test(rawText)
  ) {
    return `Shot label "${shotType}" conflicts with framing prose`;
  }
  return null;
}

function hasNegativeVisualPhrasing(text: string): boolean {
  const withoutAudioNoDialogue = text.replace(/\bno\s+dialogue\b/gi, '');
  return /\b(?:there\s+(?:is|are)\s+no\b|no\s+(?!longer\b|doubt\b|matter\b|way\b)[a-z]{2,}(?:\s+visible|\s+present)?|without\s+(?:any\s+)?[a-z]{3,}|not\s+visible|\bnothing\b|\babsent\b)/i.test(
    withoutAudioNoDialogue
  );
}

function hasNarrationOverlap5Plus(promptText: string, narrationSpan: string): boolean {
  const normalizeTokens = (s: string): string[] =>
    (s || '')
      .toLowerCase()
      .replace(/--ar\s+[0-9:]+/gi, '')
      .replace(/\b(?:vertical\s+9:16\s+portrait\s+composition|cinematic\s+16:9\s+widescreen\s+composition)\b/gi, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

  const spanTokens = normalizeTokens(narrationSpan);
  if (spanTokens.length < 5) return false;
  const promptTokens = normalizeTokens(promptText);
  if (promptTokens.length < 5) return false;

  const promptJoined = ` ${promptTokens.join(' ')} `;
  for (let i = 0; i <= spanTokens.length - 5; i++) {
    const seq = ` ${spanTokens.slice(i, i + 5).join(' ')} `;
    if (promptJoined.includes(seq)) {
      return true;
    }
  }
  return false;
}

function checkPayoffScaleIssue(promptText: string, payoffImage?: string): string | null {
  if (!payoffImage || !payoffImage.trim()) return null;
  const smallRe = /\b(?:fragment|shard|pebble|tiny|small|palm[-\s]?sized|fist[-\s]?sized|locket|watch|coin|seed|ember)\b/i;
  const massiveRe = /\b(?:massive|colossal|gigantic|enormous|mountainous|towering|planet[-\s]?sized)\b/i;

  if (
    (smallRe.test(payoffImage) && massiveRe.test(promptText)) ||
    (massiveRe.test(payoffImage) && smallRe.test(promptText))
  ) {
    return 'Final beat scale contradicts Story Bible payoffImage';
  }
  return null;
}

export function buildNeutralFallbackPrompt(
  bible: StoryBible,
  sceneIndex: number,
  options: {
    format: 'short' | 'long';
    generationMode: 'image' | 'video';
    isI2V: boolean;
    targetVideoDuration?: number;
    shotType?: string;
    cameraAngle?: string;
  }
): string {
  const shotType = options.shotType || 'Medium Shot';
  const cameraAngle = options.cameraAngle || 'eye-level';
  const activeCast = bible.cast.filter(
    (c) => (c.firstSceneIndex === undefined || c.firstSceneIndex <= sceneIndex) && !PROP_ONLY_ROLE_RE.test(c.role || '')
  );
  const leadCast = activeCast[0]
    ? `${activeCast[0].name}, ${cleanCompleteLock(activeCast[0].shortLock || activeCast[0].visualLock, 20)},`
    : 'A solitary story figure';
  const primaryLoc = bible.locations[0]
    ? `${bible.locations[0].name}, ${cleanCompleteLock(bible.locations[0].visualLock, 22)}`
    : 'anchored in the main story environment';
  const styleCue = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);

  if (options.generationMode === 'video') {
    const clipSec = options.targetVideoDuration || 5;
    if (options.isI2V) {
      return `(~${clipSec}s clip) ${shotType}, ${cameraAngle}, ${leadCast} holds steady tension inside ${primaryLoc} under ${bible.lighting}. Smooth push-in camera move. Audio: Subtle ambient room tone.`;
    }
    return `(~${clipSec}s clip) ${shotType}, ${cameraAngle}, ${leadCast} inside ${primaryLoc}, ${bible.lighting}, ${styleCue}. Smooth push-in camera move. Audio: Subtle ambient room tone.`;
  }

  return `${shotType}, ${cameraAngle}, ${leadCast} positioned within ${primaryLoc}. ${bible.lighting}. ${styleCue}. ${getOrientationTail(options.format)}`;
}

export function findConsecutiveBeatRepetitions(
  beats: Beat[]
): Array<{ index: number; shotType: string; cameraAngle: string }> {
  const repeats: Array<{ index: number; shotType: string; cameraAngle: string }> = [];
  for (let i = 1; i < beats.length; i++) {
    const prevShot = (beats[i - 1].shotType || '').trim().toLowerCase();
    const currShot = (beats[i].shotType || '').trim().toLowerCase();
    const prevAngle = (beats[i - 1].cameraAngle || '').trim().toLowerCase();
    const currAngle = (beats[i].cameraAngle || '').trim().toLowerCase();
    if (prevShot && currShot && prevShot === currShot && prevAngle === currAngle) {
      repeats.push({
        index: i,
        shotType: beats[i].shotType || 'Medium Shot',
        cameraAngle: beats[i].cameraAngle || 'eye-level',
      });
    }
  }
  return repeats;
}

function getLocationGroundingSentence(locVisualLock: string): string {
  const cleaned = normalizeUnicodeAndDashes(locVisualLock || '')
    .replace(/[()]/g, '')
    .trim();
  if (!cleaned) return '';
  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, '').trim() || '';
  if (firstSentence && firstSentence.split(/\s+/).length <= 24) {
    return `${firstSentence}.`;
  }
  const locked = cleanCompleteLock(cleaned, 20);
  return locked ? `${locked}.` : '';
}

function stripDuplicateStyleTagsFromBody(body: string, bible: StoryBible): string {
  let out = body;
  if (bible.worldStyle && bible.worldStyle.length > 16) {
    const wsBase = bible.worldStyle.replace(/[.]+$/, '').trim();
    if (wsBase) {
      out = out.replace(new RegExp(`[,\\s.]*${escapeRegExp(wsBase)}[.]*`, 'gi'), ' ');
    }
  }
  const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
  if (tag) {
    const tagBase = tag.replace(/[.]+$/, '').trim();
    if (tagBase) {
      out = out.replace(new RegExp(`[,\\s.]*${escapeRegExp(tagBase)}[.]*`, 'gi'), ' ');
    }
  }
  // Remove legacy ", set in <Location>" stubs
  out = out.replace(/,\s*set\s+in\s+[^.,;]+(?=[.,;]|$)/gi, '');
  return out.replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim();
}

/**
 * Structural cleanup, framing enforcement, continuity grounding, & issue flagger.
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
    sceneIndex?: number;
    isFinalStoryBeat?: boolean;
  }
): Beat {
  const arFlag = options.format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const orientationTail = getOrientationTail(options.format);
  const durationSec = options.targetVideoDuration || plannedBeat.estimatedSeconds || 5;
  const sceneIndex = options.sceneIndex ?? 1;

  const replaceSnakeIds = (txt: string): string => {
    let out = txt;
    for (const c of bible.cast) {
      if (c.id && c.id.includes('_')) {
        const rx = new RegExp(`\\b${escapeRegExp(c.id)}\\b`, 'gi');
        out = out.replace(rx, c.name);
      }
    }
    for (const p of bible.props || []) {
      if (p.id && p.id.includes('_')) {
        const rx = new RegExp(`\\b${escapeRegExp(p.id)}\\b`, 'gi');
        out = out.replace(rx, p.name);
      }
    }
    for (const l of bible.locations) {
      if (l.id && l.id.includes('_')) {
        const rx = new RegExp(`\\b${escapeRegExp(l.id)}\\b`, 'gi');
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

  const shotType = normalizeUnicodeAndDashes(String(rawBeat.shotType || 'Medium Shot'));
  const cameraAngle = normalizeUnicodeAndDashes(String(rawBeat.cameraAngle || 'eye-level'));

  const issues: string[] = [];
  if (rawBeat.flaggedIssue) {
    issues.push(
      ...String(rawBeat.flaggedIssue)
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  const promptForEntityMatch = options.isI2V ? startFramePrompt || imagePrompt : imagePrompt;
  const resolvedCastIds = resolveBeatCastIds(
    Array.isArray(rawBeat.castIds) ? rawBeat.castIds : undefined,
    bible,
    promptForEntityMatch,
    sceneIndex
  );
  const resolvedPropIds = resolveBeatPropIds(
    Array.isArray(rawBeat.visibleIds) ? rawBeat.visibleIds : undefined,
    bible,
    promptForEntityMatch,
    sceneIndex
  );
  const resolvedLocationId = resolveBeatLocationId(
    rawBeat.locationId,
    bible,
    promptForEntityMatch
  );

  const mergedVisibleIds = Array.from(
    new Set([
      ...resolvedCastIds,
      ...resolvedPropIds,
      ...(Array.isArray(rawBeat.visibleIds)
        ? rawBeat.visibleIds.map((v) => String(v || '').trim()).filter(Boolean)
        : []),
    ])
  );

  const states = Array.isArray(rawBeat.states)
    ? rawBeat.states.map((s) => normalizeUnicodeAndDashes(String(s))).filter(Boolean)
    : undefined;
  const actorState = rawBeat.actorState
    ? normalizeUnicodeAndDashes(String(rawBeat.actorState))
    : undefined;

  if (options.generationMode === 'image') {
    const rawForContradiction = imagePrompt;
    const framingIssue = detectFramingContradiction(shotType, rawForContradiction);
    if (framingIssue) {
      issues.push(framingIssue);
    }

    let body = sanitizeMotionForStillFrame(imagePrompt)
      .replace(/\s*--ar\s+[0-9:]+/gi, '')
      .replace(/\bVertical\s+9:16\s+portrait\s+composition\.?/gi, '')
      .replace(/\bCinematic\s+16:9\s+widescreen\s+composition\.?/gi, '')
      .trim();

    if (!body) {
      issues.push('Visual prompt is empty');
    } else {
      // Remove any leading repeated shotType/cameraAngle prefix or conversational framing prose
      const exactPrefixRe = new RegExp(
        `^${escapeRegExp(shotType)}\\s*,\\s*${escapeRegExp(cameraAngle)}\\s*,\\s*`,
        'i'
      );
      body = body.replace(exactPrefixRe, '').trim();
      body = stripProseFramingOpeners(body);

      // Strip redundant worldStyle, duplicate styleTag occurrences, and ", set in X" suffixes everywhere inside body
      body = stripDuplicateStyleTagsFromBody(body, bible);

      // Inject clean comma-prose visual locks for present cast and visible props
      body = injectCastVisualLocks(body, resolvedCastIds, bible, sceneIndex, shotType);
      body = injectPropVisualLocks(body, resolvedPropIds, bible, sceneIndex);

      // Ground location using a complete sentence from loc.visualLock on wide/medium frames
      if (resolvedLocationId && /\b(?:wide|establishing|long|medium)\b/i.test(shotType)) {
        const loc = bible.locations.find((l) => l.id === resolvedLocationId);
        if (loc) {
          const locWords = loc.visualLock
            .toLowerCase()
            .split(/\W+/)
            .filter((w) => w.length >= 5);
          const alreadyDescribesLoc =
            new RegExp(`\\b${escapeRegExp(loc.name)}\\b`, 'i').test(body) ||
            locWords.filter((w) => body.toLowerCase().includes(w)).length >= 2;
          if (!alreadyDescribesLoc) {
            const locSentence = getLocationGroundingSentence(loc.visualLock);
            if (locSentence) {
              body = `${body.replace(/[.]+$/, '').trim()}. ${locSentence}`;
            }
          }
        }
      }

      // Append styleTag ONCE right before orientation tail
      const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
      const bodyClean = stripDuplicateStyleTagsFromBody(body, bible)
        .replace(/[.]+$/, '')
        .replace(/,\s*$/, '')
        .trim();
      if (tag) {
        const tagBase = tag.replace(/[.]+$/, '').trim();
        body = bodyClean ? `${bodyClean}. ${tagBase}.` : `${tagBase}.`;
      } else {
        body = bodyClean ? `${bodyClean}.` : '';
      }

      imagePrompt = `${shotType}, ${cameraAngle}, ${body} ${orientationTail}`
        .replace(/\.{2,}/g, '.')
        .replace(/\s{2,}/g, ' ')
        .trim();

      if (hasNegativeVisualPhrasing(imagePrompt)) {
        issues.push('Contains negative phrasing instead of positive visual description');
      }
      if (hasNarrationOverlap5Plus(bodyClean, plannedBeat.textSpan)) {
        issues.push('Narration phrase copied verbatim (5+ consecutive words)');
      }
      if (options.isFinalStoryBeat) {
        const payoffIssue = checkPayoffScaleIssue(imagePrompt, bible.payoffImage);
        if (payoffIssue) {
          issues.push(payoffIssue);
        }
      }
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

    if (
      /\bclose[-\s]?up\b/i.test(shotType) &&
      /\b(?:wide\s+landscape|horizon|across\s+the\s+ridge|full[-\s]body\s+group|both\s+figures\s+standing\s+apart)\b/i.test(
        startFramePrompt || ''
      )
    ) {
      issues.push('Close-Up label conflicts with wide scene description');
    }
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

  const checkText = options.isI2V ? startFramePrompt || '' : imagePrompt;
  if (/\b[a-z]{3,}_[a-z0-9_]{2,}\b/.test(`${checkText} ${i2vMotionPrompt || ''}`)) {
    issues.push('Contains internal snake_case token');
  }

  const uniqueIssues = Array.from(new Set(issues));

  return {
    beatIndex: plannedBeat.beatIndex,
    textSpan: plannedBeat.textSpan,
    imagePrompt,
    estimatedSeconds: options.generationMode === 'video' ? durationSec : plannedBeat.estimatedSeconds,
    shotType,
    cameraAngle,
    cameraMovement:
      options.generationMode === 'image'
        ? 'Static Crisp Frame'
        : normalizeUnicodeAndDashes(String(rawBeat.cameraMovement || 'Smooth Push-In')),
    ...(resolvedCastIds.length > 0 ? { castIds: resolvedCastIds } : {}),
    ...(resolvedLocationId ? { locationId: resolvedLocationId } : {}),
    ...(mergedVisibleIds.length > 0 ? { visibleIds: mergedVisibleIds } : {}),
    ...(states && states.length > 0 ? { states } : {}),
    ...(actorState ? { actorState } : {}),
    soundCue,
    ...(startFramePrompt ? { startFramePrompt } : {}),
    ...(i2vMotionPrompt ? { i2vMotionPrompt } : {}),
    ...(uniqueIssues.length > 0 ? { flaggedIssue: uniqueIssues.join('; ') } : {}),
  };
}

export interface ContinuityIssueRecord {
  sceneIndex: number;
  beatIndex: number;
  code:
    | 'missing_prop_setup'
    | 'placeholder_wording'
    | 'curved_prop_shape'
    | 'ungrounded_state_change'
    | 'effect_level_exceeded'
    | 'broken_lock_or_sentence'
    | 'style_tag_count'
    | 'color_script_conflict';
  message: string;
}

const PLACEHOLDER_WORDING_RE =
  /\b(?:represents?|an\s+abandoned\s+object|an?\s+object\b|structure\s+that|unknown\s+object|placeholder|some\s+kind\s+of|unspecified)\b/i;

function stripStyleTagAndTailForChecks(promptText: string, styleTag?: string): string {
  let out = promptText || '';
  out = out
    .replace(/\bVertical\s+9:16\s+portrait\s+composition\.\s*--ar\s+9:16$/i, '')
    .replace(/\bCinematic\s+16:9\s+widescreen\s+composition\.\s*--ar\s+16:9$/i, '')
    .replace(/\s*--ar\s+[0-9:]+$/i, '')
    .trim();
  if (styleTag) {
    const tagBase = styleTag.replace(/[.]+$/, '').trim();
    if (tagBase) {
      out = out.replace(new RegExp(`[,\\s.]*${escapeRegExp(tagBase)}[.]*$`, 'i'), '').trim();
    }
  }
  return out;
}

function inferMaxSceneEffectLevel(scene: Scene, bible: StoryBible): number {
  const fromBible = bible.sceneEffectLevels?.find((s) => s.sceneIndex === scene.index);
  if (fromBible && typeof fromBible.maxLevel === 'number') {
    return fromBible.maxLevel;
  }
  const line = (scene.narratorLine || '').toLowerCase();
  if (/\b(?:dissolve|infinite|concert hall|transform|transforms|erupt|shatter|explod)\b/.test(line)) {
    return 4;
  }
  if (/\b(?:swirling|chase\s+away|cosmic\s+energy|glowing\s+beams|radiat)\b/.test(line)) {
    return 3;
  }
  if (/\b(?:faint|hum|hums|vibration|shimmer|glimmer|flicker)\b/.test(line)) {
    return 2;
  }
  return 1;
}

/**
 * Deterministic continuity & state-ledger validator for Image mode (checks a through g + color script).
 */
export function validateContinuityAndLedger(
  scenes: Scene[],
  bible: StoryBible,
  generationMode: 'image' | 'video' = 'image'
): ContinuityIssueRecord[] {
  if (generationMode === 'video') return [];
  const issues: ContinuityIssueRecord[] = [];
  const props = Array.isArray(bible.props) ? bible.props : [];
  const tagBase = (bible.styleTag || '').replace(/[.]+$/, '').trim();

  const flat: Array<{ scene: Scene; beat: Beat }> = [];
  for (const scene of scenes) {
    for (const beat of scene.beats || []) {
      flat.push({ scene, beat });
    }
  }

  for (let i = 0; i < flat.length; i++) {
    const { scene, beat } = flat[i];
    const prev = i > 0 ? flat[i - 1] : null;
    const prompt = beat.imagePrompt || '';
    const body = stripStyleTagAndTailForChecks(prompt, bible.styleTag);

    // (a) Featured prop missing from previous beat's visibleIds or prompt
    if (prev && props.length > 0) {
      const isSpotlightBeat =
        /\bclose[-\s]?up\b/i.test(beat.shotType || '') ||
        /\b(?:illuminat|spotlights?|beam\s+hits?|focuses\s+on|latch|opens|lifts|draws|cradles|nested\s+inside)\b/i.test(
          `${beat.textSpan} ${body}`
        );

      if (isSpotlightBeat) {
        const beatVis = new Set((beat.visibleIds || []).map((v) => v.toLowerCase()));
        const prevVis = new Set((prev.beat.visibleIds || []).map((v) => v.toLowerCase()));

        for (const prop of props) {
          const propIdLow = prop.id.toLowerCase();
          const propNameLow = prop.name.toLowerCase();
          const propNameRx = buildPropNameRegex(prop.name, props);
          const propMentionedInBeat =
            beatVis.has(propIdLow) ||
            beatVis.has(propNameLow) ||
            propNameRx.test(body);

          const propIsFeatured =
            propMentionedInBeat &&
            (propNameRx.test(beat.textSpan || '') ||
              /\bclose[-\s]?up\b/i.test(beat.shotType || '') ||
              new RegExp(`\\b(?:illuminat|hits?|opens?|latch(?:es)?|grips?|focuses\\s+on|cradles?)[^.]{0,50}\\b${escapeRegExp(prop.name)}\\b`, 'i').test(body));

          if (!propIsFeatured) continue;
          if (prop.firstSceneIndex !== undefined && prop.firstSceneIndex > scene.index) continue;
          // Allow an object stored inside a case/container to first appear on the beat when that container opens
          const isInsideContainerOpening =
            /\bviolin\b/i.test(prop.name) &&
            !/\bcase\b/i.test(prop.name) &&
            /\b(?:open|opens|hinges|lid|reveal)\b/i.test(`${beat.textSpan} ${prev.beat.textSpan}`);
          if (isInsideContainerOpening) continue;

          const prevHasProp =
            prevVis.has(propIdLow) ||
            prevVis.has(propNameLow) ||
            propNameRx.test(prev.beat.imagePrompt || '');

          if (!prevHasProp && prev.scene.index <= scene.index) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'missing_prop_setup',
              message: `Featured prop "${prop.name}" must appear in the previous beat before being spotlighted`,
            });
          }
        }
      }
    }

    // (b) Placeholder wording
    if (PLACEHOLDER_WORDING_RE.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'placeholder_wording',
        message: 'Contains vague placeholder wording (such as "represents" or "an object")',
      });
    }

    // (c) blocky/rectangular/prismatic/jagged on a curved-prop beat
    const sentences = body.split(/(?<=[.!?])\s+/).filter(Boolean);
    for (const sentence of sentences) {
      const sentenceHasCurvedProp = CURVED_PROP_NAME_RE.test(sentence);
      if (!sentenceHasCurvedProp) continue;
      // Exempt explicit rectilinear room/furniture words in the same sentence so "wooden trunks" isn't false-flagged
      const maskedSentence = sentence
        .replace(
          /\b(?:blocky|rectangular|prismatic|jagged|square[-\s]?shaped)\s+(?:[a-z]+\s+){0,2}(?:trunks?|beams?|rafters?|walls?|crates?|floors?|planks?|platforms?|grid|pillars?|doorway|shadows?|particles?)\b/gi,
          'woodwork'
        );
      if (CURVED_SHAPE_BANNED_RE.test(maskedSentence)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'curved_prop_shape',
          message: 'Uses blocky/rectangular/prismatic/jagged shape words on a curved object',
        });
        break;
      }
    }

    // (d) State change with no showing beat
    if (prev) {
      const prevStates = (prev.beat.states || []).map((s) => s.toLowerCase());
      const currStates = (beat.states || []).map((s) => s.toLowerCase());
      const prevClosedCase =
        prevStates.some((s) => s.includes('case:closed')) ||
        /\bclosed\b[^.]{0,30}\bcase\b/i.test(prev.beat.imagePrompt || '');
      const currOpenCase =
        currStates.some((s) => s.includes('case:open')) ||
        /\b(?:partially\s+open|lid\s+hinges\s+open|case\s+is\s+open)\b/i.test(body);
      const showsOpeningAction =
        /\b(?:opens|opening|unlatch(?:es|ing)?|lifts?\s+(?:the\s+)?lid|hinges?\s+open|pushes?\s+(?:the\s+lid\s+)?open|pulls?\s+(?:the\s+lid\s+)?open|cracks?\s+open)\b/i.test(
          `${beat.textSpan} ${prev.beat.textSpan} ${body}`
        );

      if (prevClosedCase && currOpenCase && !showsOpeningAction) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'ungrounded_state_change',
          message: 'Prop opens without a beat showing the opening action',
        });
      }

      const prevWasAttic =
        prevStates.some((s) => s.includes('attic') && !s.includes('dissolved')) ||
        (/\battic\b/i.test(prev.beat.imagePrompt || '') && !/\b(?:dissolv|transform|vanish|concert\s+hall)\b/i.test(prev.beat.imagePrompt || ''));
      const currHallGone =
        /\b(?:attic\s+is\s+(?:completely\s+)?gone|completely\s+vanished)\b/i.test(body) &&
        !/\b(?:dissolv|transform)\b/i.test(prev.beat.imagePrompt || '');
      if (prevWasAttic && currHallGone) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'ungrounded_state_change',
          message: 'Environment vanishes or changes state without a transition beat showing it transform',
        });
      }
    }

    // (e) Intensity exceeding scene effectLevel / narration ceiling
    const maxLevel = inferMaxSceneEffectLevel(scene, bible);
    if (typeof scene.effectLevel === 'number' && scene.effectLevel > maxLevel) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'effect_level_exceeded',
        message: `Scene effect level ${scene.effectLevel} exceeds ceiling ${maxLevel}`,
      });
    } else if (
      maxLevel <= 2 &&
      /\b(?:entire\s+attic[^.]{0,30}\bglitch|glitch(?:ing|es)?|explod(?:e|es|ing)|explosion|erupts?|shatter(?:s|ing)?|cyclone|dissolves?\s+into)\b/i.test(
        body
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'effect_level_exceeded',
        message: `Effect exceeds subtle scene ceiling (maxLevel ${maxLevel})`,
      });
    } else if (
      !/\b(?:explod|explosion|erupt|shatter|blast)\b/i.test(scene.narratorLine || '') &&
      /\b(?:explosion|explodes?|erupts?|shatters?|blast)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'effect_level_exceeded',
        message: 'Invents explosive event not present in the narration',
      });
    }

    // (f) Unbalanced parentheses or incomplete sentence / broken possessive lock
    const openParens = (prompt.match(/\(/g) || []).length;
    const closeParens = (prompt.match(/\)/g) || []).length;
    const hasBrokenPossessive = /[,)]\s*['’]s\b/.test(prompt);
    const hasTruncatedLock =
      /\b(?:features\s+low-resolution|with\s+a|wearing\s+a|and\s+her|and\s+his)\s*[.,]/i.test(body) ||
      /,\s*\./.test(body);
    if (openParens !== closeParens || hasBrokenPossessive || hasTruncatedLock) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_lock_or_sentence',
        message: 'Lock or sentence has unbalanced parentheses, split possessive, or mid-clause cutoff',
      });
    }

    // (g) styleTag count !== 1
    if (tagBase) {
      const tagMatches = prompt.match(new RegExp(escapeRegExp(tagBase), 'gi')) || [];
      if (tagMatches.length !== 1) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: `Expected styleTag exactly 1 time, found ${tagMatches.length}`,
        });
      }
    }

    // Color script forbidden hues check
    const sceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === scene.index);
    if (sceneColor && Array.isArray(sceneColor.forbiddenHues) && sceneColor.forbiddenHues.length > 0) {
      for (const hue of sceneColor.forbiddenHues) {
        if (!hue) continue;
        if (new RegExp(`\\b${escapeRegExp(hue)}\\b`, 'i').test(body)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'color_script_conflict',
            message: `Uses forbidden hue "${hue}" before scene color script allows it`,
          });
          break;
        }
      }
    }
  }

  return issues;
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
  onStatusMessage?: (msg: string) => void,
  totalPlannedScenes?: number
): Promise<Scene[]> {
  const format = req.format || 'short';
  const arFlag = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const generationMode = req.generationMode || 'image';
  const isVideo = generationMode === 'video';
  const isI2V = isVideo && req.videoWorkflow === 'i2v';
  const targetClipSec = resolveTargetVideoDuration(req) || 5;
  const includeVoiceover = isVideo && Boolean(req.videoVoiceoverAudio);
  const craftCue = getStyleNativeRenderCue(bible.styleFamily, bible.worldStyle);
  const styleTag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);

  const castSummary =
    bible.cast.length > 0
      ? bible.cast
          .map(
            (c) =>
              `- [${c.id}] ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}): ${c.shortLock || c.visualLock}`
          )
          .join('\n')
      : 'No named characters; focus on setting, objects, and atmosphere.';

  const propsSummary =
    Array.isArray(bible.props) && bible.props.length > 0
      ? bible.props
          .map(
            (p) =>
              `- [${p.id}] ${p.name} (enters Scene ${p.firstSceneIndex || 1}): ${p.shortLock}`
          )
          .join('\n')
      : 'Use concrete named story props consistently across beats.';

  const locationSummary =
    bible.locations.length > 0
      ? bible.locations.map((l) => `- [${l.id}] ${l.name}: ${l.visualLock}`).join('\n')
      : 'Ground environment naturally in the story.';

  const effectLadderSummary =
    Array.isArray(bible.effectLadder) && bible.effectLadder.length > 0
      ? bible.effectLadder.map((e) => `  Level ${e.level}: ${e.description}`).join('\n')
      : '';

  const sceneConstraintsBlock = batchScenes
    .map((sc) => {
      const ceiling = bible.sceneEffectLevels?.find((s) => s.sceneIndex === sc.index)?.maxLevel;
      const colorCue = bible.colorScript?.find((c) => c.sceneIndex === sc.index);
      const beatLines = sc.beats
        .map((b, idx) => {
          const nextBeatSpan = sc.beats[idx + 1]?.textSpan;
          return `  Beat ${b.beatIndex} (${isVideo ? `${targetClipSec}s` : `${b.estimatedSeconds}s`}): "${b.textSpan}"${nextBeatSpan ? ` (Next beat: "${nextBeatSpan}")` : ''}${b.shotType ? ` [Requested shot: ${b.shotType}]` : ''}`;
        })
        .join('\n');
      const headerParts = [`Scene ${sc.index} Narration: "${sc.narratorLine}"`];
      if (ceiling !== undefined) headerParts.push(`  Max Effect Level: ${ceiling}`);
      if (colorCue) {
        headerParts.push(
          `  Color Script: ${colorCue.palette}${colorCue.lightHue ? ` | Light: ${colorCue.lightHue}` : ''}${colorCue.forbiddenHues && colorCue.forbiddenHues.length > 0 ? ` | Forbidden hues: ${colorCue.forbiddenHues.join(', ')}` : ''}`
        );
      }
      return `${headerParts.join('\n')}\n${beatLines}`;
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
For EVERY beat write imagePrompt as ONE frozen visual still frame (zero camera pan/zoom/motion blur or audio cues).
- DO NOT write framing prose openers like "A wide shot of" or "A medium shot focusing on" inside imagePrompt; put framing in shotType + cameraAngle ONLY.
- Use clean comma prose for characters/props, NEVER parentheses (...) and NEVER split possessives like "Maya's".
- SETUP BEFORE PAYOFF: When Beat N spotlights, lights, opens, or focuses on a prop, that prop MUST appear inside Beat N-1's visible space (visibleIds + scene) first!
- CAUSE & EFFECT + LEDGER: Fill visibleIds (all visible cast + prop ids), states (e.g. ["case:closed", "light:sunbeam"]), and actorState (posture, gaze, held items). Never skip a transition beat.
- CURVED PROP SILHOUETTE: Never use blocky, rectangular, prismatic, or jagged shape words for curved props (violin, violin case, bow, etc.); style words describe rendering only (keep style words under 20% of prompt).
- EFFECT LADDER & NO INVENTED EVENTS: Strictly stay at or below each scene's Max Effect Level. Never invent explosions or whole-room chaos unless explicitly stated in narration.
- Positive visuals only: NEVER write "no ships", "without people", "nothing", or "not visible". State ONLY what IS visually present.`;

  const prompt = `Write complete, copy-paste-ready visual prompts for these scenes while preserving strict continuity, spatial grounding, and natural flow from shot to shot.

WORLD STYLE & CRAFT RULES:
- Style Family: ${bible.styleFamily}
- Art Style: ${bible.worldStyle}
- Style Tag (placed ONCE at prompt end automatically by system; do not duplicate inside body): ${styleTag}
- Craft: ${craftCue}
- Color Palette: ${bible.colorPalette}
- Base Lighting: ${bible.lighting}
${bible.era ? `- Era Context: ${bible.era}` : ''}
${bible.payoffImage ? `- Climax Payoff Target (for the final beat of the story): ${bible.payoffImage}` : ''}
${bible.styleFamily === 'minimalist_flat' || bible.styleFamily === 'illustration_2d' ? '- IMPORTANT: Never inject photoreal camera jargon (no 24mm, 85mm, bokeh, shallow depth of field, skin pores, or Kelvin numbers).' : ''}
${req.openingHookPriority ? '- OPENING HOOK PRIORITY: Scene 1 Beat 1 must deliver the boldest, highest-curiosity visual frame of the entire batch.' : ''}

CAST (ONLY show a character in their firstSceneIndex or later, unless spoken earlier):
${castSummary}
${bible.threat ? `Threat/Hazard: ${bible.threat}\n` : ''}
PROPS SHEET (use exact real-world silhouettes; never call curved objects blocky/rectangular/prismatic/jagged):
${propsSummary}

LOCATIONS:
${locationSummary}

SPATIAL MAP:
${bible.spatialMap || 'Maintain consistent left-to-right placement of objects and primary light source.'}
${effectLadderSummary ? `\nEFFECT LADDER:\n${effectLadderSummary}\n` : ''}
CHRONOLOGICAL EVENTS:
${bible.events.map((e, i) => `${i + 1}. ${e}`).join('\n') || 'Follow narration order.'}

WITHHELD SECRETS (NEVER spoil prematurely before their scene):
${bible.withheld.join('; ') || 'None'}

FORBIDDEN ELEMENTS:
${bible.forbidden.join('; ') || 'None'}

PREVIOUS SHOTS & STATE LEDGER (Continue actor posture, visible props, and lighting smoothly):
${previousBeatSummaries.length > 0 ? previousBeatSummaries.join('\n') : 'None (this is the opening batch).'}

${modeInstructions}

RULES FOR SHOT COHERENCE & CLEAN OUTPUT:
- Write full natural sentences, never clipped fragments, never placeholder phrases ("represents", "an object"), and NEVER copy 5+ words straight from the spoken narration line.
- Vary shotType and cameraAngle between adjacent beats in the same scene so no two consecutive beats look identical.
- If shotType is Close-Up, focus strictly on the face, hands, or small object - never put wide landscape blocking in a Close-Up.
- Never leak internal IDs with underscores inside imagePrompt prose (write plain English names).
- Match every sceneIndex and beatIndex below exactly.

SCENES TO WRITE:
${sceneConstraintsBlock}`;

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
    timeoutMs: 90000,
  });

  const returnedScenes = Array.isArray(raw?.scenes) ? [...raw.scenes] : [];

  const findExactRawBeat = (sceneIdx: number, beatIdx: number): { matchedScene: any; rawBeat: any } => {
    const matchedScene = returnedScenes.find((rs: any) => Number(rs?.sceneIndex) === sceneIdx);
    const rawBeats = Array.isArray(matchedScene?.beats) ? matchedScene.beats : [];
    const rawBeat = rawBeats.find((item: any) => Number(item?.beatIndex) === beatIdx);
    return { matchedScene, rawBeat };
  };

  const missingRequests: Array<{ sceneIndex: number; narratorLine: string; beatIndex: number; textSpan: string }> = [];
  for (const planned of batchScenes) {
    for (const pb of planned.beats) {
      const { rawBeat } = findExactRawBeat(planned.index, pb.beatIndex);
      if (!rawBeat || typeof rawBeat.imagePrompt !== 'string' || !rawBeat.imagePrompt.trim()) {
        missingRequests.push({
          sceneIndex: planned.index,
          narratorLine: planned.narratorLine,
          beatIndex: pb.beatIndex,
          textSpan: pb.textSpan,
        });
      }
    }
  }

  if (missingRequests.length > 0 && !userSignal?.aborted) {
    try {
      const missingBlock = missingRequests
        .map(
          (m) =>
            `- Scene ${m.sceneIndex}, Beat ${m.beatIndex} (Scene narration: "${m.narratorLine}", Moment: "${m.textSpan}")`
        )
        .join('\n');
      const retryRaw = await executeGeminiSchemaCall<{ scenes?: any[] }>({
        apiKey,
        prompt: `Write ONLY the missing storyboard beats listed below. Match every sceneIndex and beatIndex strictly.

Art Style: ${bible.worldStyle}
Cast: ${castSummary}
Props: ${propsSummary}
Locations: ${locationSummary}
Spatial Map: ${bible.spatialMap || ''}
${modeInstructions}

MISSING BEATS TO FILL:
${missingBlock}`,
        modelQuality: req.modelQuality || 'standard',
        responseSchema: SCENE_BATCH_SCHEMA,
        temperature: 0.3,
        thinkingLevel: 'low',
        errorContext: `Missing beats retry (${missingRequests.length})`,
        userSignal,
        onStatusMessage,
        timeoutMs: 90000,
      });

      const recoveredScenes = Array.isArray(retryRaw?.scenes) ? retryRaw.scenes : [];
      for (const rec of recoveredScenes) {
        const sIdx = Number(rec?.sceneIndex);
        if (!sIdx) continue;
        const recBeats = Array.isArray(rec?.beats) ? rec.beats : [];
        const existingScene = returnedScenes.find((rs: any) => Number(rs?.sceneIndex) === sIdx);
        if (existingScene) {
          existingScene.beats = Array.isArray(existingScene.beats) ? existingScene.beats : [];
          for (const rb of recBeats) {
            const bIdx = Number(rb?.beatIndex);
            if (!existingScene.beats.some((eb: any) => Number(eb?.beatIndex) === bIdx && eb?.imagePrompt?.trim())) {
              existingScene.beats.push(rb);
            }
          }
        } else {
          returnedScenes.push(rec);
        }
      }
    } catch {
      // Fall through cleanly to neutral fallback with flaggedIssue per missing beat
    }
  }

  const scenesOut: Scene[] = [];

  for (const planned of batchScenes) {
    const matched = returnedScenes.find((rs: any) => Number(rs?.sceneIndex) === planned.index);
    const rawBeats = Array.isArray(matched?.beats) ? matched.beats : [];

    const beats: Beat[] = planned.beats.map((pb, bIdx) => {
      const rb = rawBeats.find((item: any) => Number(item?.beatIndex) === pb.beatIndex) || {};
      const hasRawPrompt = Boolean(typeof rb?.imagePrompt === 'string' && rb.imagePrompt.trim());
      const fallbackPrompt = buildNeutralFallbackPrompt(bible, planned.index, {
        format,
        generationMode,
        isI2V,
        targetVideoDuration: targetClipSec,
        shotType: rb?.shotType || pb.shotType,
        cameraAngle: rb?.cameraAngle,
      });

      const isFinalStoryBeat =
        Boolean(totalPlannedScenes) &&
        planned.index === totalPlannedScenes &&
        bIdx === planned.beats.length - 1;

      return validateAndSanitizeBeat(
        {
          ...rb,
          imagePrompt: hasRawPrompt ? rb.imagePrompt : fallbackPrompt,
          ...(hasRawPrompt ? {} : { flaggedIssue: 'Fallback prompt used' }),
        },
        pb,
        bible,
        {
          format,
          generationMode,
          isI2V,
          targetVideoDuration: targetClipSec,
          sceneIndex: planned.index,
          isFinalStoryBeat,
        }
      );
    });

    if (!isVideo && beats.length >= 2) {
      const repeats = findConsecutiveBeatRepetitions(beats);
      for (const rep of repeats) {
        const prevBeat = beats[rep.index - 1];
        const currBeat = beats[rep.index];
        const plannedBeat = planned.beats[rep.index];
        try {
          const repairRaw = await executeGeminiSchemaCall<{ scenes?: any[] }>({
            apiKey,
            prompt: `Rewrite ONLY Scene ${planned.index} Beat ${currBeat.beatIndex} so its shotType and cameraAngle differ clearly from the previous beat (${prevBeat.shotType}, ${prevBeat.cameraAngle}).

Narration moment: "${plannedBeat.textSpan}"
Art style: ${bible.worldStyle}
Cast available: ${castSummary}
Props: ${propsSummary}
Locations: ${locationSummary}

Return JSON scenes array containing sceneIndex ${planned.index} and beatIndex ${currBeat.beatIndex} with a distinct shotType and cameraAngle.`,
            modelQuality: req.modelQuality || 'standard',
            responseSchema: SCENE_BATCH_SCHEMA,
            temperature: 0.4,
            thinkingLevel: 'low',
            errorContext: `Variety repair Scene ${planned.index} Beat ${currBeat.beatIndex}`,
            userSignal,
            onStatusMessage,
            timeoutMs: 45000,
          });
          const repairedBeatRaw = repairRaw?.scenes?.[0]?.beats?.[0];
          if (repairedBeatRaw && repairedBeatRaw.imagePrompt) {
            const repaired = validateAndSanitizeBeat(
              repairedBeatRaw,
              plannedBeat,
              bible,
              {
                format,
                generationMode,
                isI2V,
                targetVideoDuration: targetClipSec,
                sceneIndex: planned.index,
                isFinalStoryBeat:
                  Boolean(totalPlannedScenes) &&
                  planned.index === totalPlannedScenes &&
                  rep.index === planned.beats.length - 1,
              }
            );
            beats[rep.index] = repaired;
          }
        } catch {
          // Non-fatal: variety flag check below catches lingering duplicates
        }
        const stillSame =
          (beats[rep.index].shotType || '').trim().toLowerCase() ===
            (prevBeat.shotType || '').trim().toLowerCase() &&
          (beats[rep.index].cameraAngle || '').trim().toLowerCase() ===
            (prevBeat.cameraAngle || '').trim().toLowerCase();
        if (stillSame) {
          const existing = beats[rep.index].flaggedIssue ? `${beats[rep.index].flaggedIssue}; ` : '';
          beats[rep.index] = {
            ...beats[rep.index],
            flaggedIssue: `${existing}Repeats previous beat shotType and cameraAngle`,
          };
        }
      }
    }

    const firstStartFrame = beats.find((b) => b.startFramePrompt)?.startFramePrompt;
    const colorScriptObj = bible.colorScript?.find((cs) => cs.sceneIndex === planned.index);
    scenesOut.push({
      index: planned.index,
      narratorLine: planned.narratorLine,
      estimatedSeconds: isVideo ? targetClipSec : planned.estimatedSeconds,
      beats,
      ...(firstStartFrame ? { startFramePrompt: firstStartFrame } : {}),
      timeOfDay: matched?.timeOfDay ? normalizeUnicodeAndDashes(String(matched.timeOfDay)) : undefined,
      lightingState: matched?.lightingState
        ? sanitizeMotionForStillFrame(String(matched.lightingState))
        : undefined,
      ...(typeof matched?.effectLevel === 'number' ? { effectLevel: matched.effectLevel } : {}),
      ...(colorScriptObj?.palette ? { colorScriptCue: colorScriptObj.palette } : {}),
    });
  }

  return scenesOut;
}

function formatBeatLedgerSummary(sceneIndex: number, b: Beat): string {
  return [
    `Scene ${sceneIndex} Beat ${b.beatIndex} [${b.shotType || 'Medium Shot'}, ${b.cameraAngle || 'eye-level'}]`,
    b.visibleIds?.length ? `visibleIds: [${b.visibleIds.join(', ')}]` : '',
    b.states?.length ? `states: [${b.states.join(', ')}]` : '',
    b.actorState ? `actorState: ${b.actorState}` : '',
    `Prompt: ${b.imagePrompt}`,
  ]
    .filter(Boolean)
    .join(' | ');
}

async function repairFlaggedStoryboardBeats(
  scenes: Scene[],
  issues: ContinuityIssueRecord[],
  bible: StoryBible,
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void
): Promise<Scene[]> {
  if (issues.length === 0 || req.generationMode === 'video') return scenes;

  const groupedByTarget = new Map<string, { sceneIndex: number; beatIndex: number; messages: string[] }>();
  for (const iss of issues) {
    const key = `${iss.sceneIndex}:${iss.beatIndex}`;
    const existing = groupedByTarget.get(key) || {
      sceneIndex: iss.sceneIndex,
      beatIndex: iss.beatIndex,
      messages: [],
    };
    if (!existing.messages.includes(iss.message)) {
      existing.messages.push(iss.message);
    }
    groupedByTarget.set(key, existing);
  }

  const flatRefs: Array<{ scene: Scene; beat: Beat }> = [];
  for (const sc of scenes) {
    for (const b of sc.beats || []) {
      flatRefs.push({ scene: sc, beat: b });
    }
  }

  const flaggedBlocks = Array.from(groupedByTarget.values()).map((target) => {
    const pos = flatRefs.findIndex(
      (r) => r.scene.index === target.sceneIndex && r.beat.beatIndex === target.beatIndex
    );
    const prevRef = pos > 0 ? flatRefs[pos - 1] : null;
    const currRef = pos >= 0 ? flatRefs[pos] : null;
    const nextRef = pos >= 0 && pos < flatRefs.length - 1 ? flatRefs[pos + 1] : null;
    const ceiling = currRef ? inferMaxSceneEffectLevel(currRef.scene, bible) : 3;
    const colorCue = bible.colorScript?.find((c) => c.sceneIndex === target.sceneIndex);

    return [
      `TARGET Scene ${target.sceneIndex} Beat ${target.beatIndex}:`,
      `  Scene Narration: "${currRef?.scene.narratorLine || ''}"`,
      `  Beat Voiceover: "${currRef?.beat.textSpan || ''}"`,
      `  Failures to fix: ${target.messages.join(' | ')}`,
      `  Max Effect Level: ${ceiling}`,
      colorCue ? `  Color Script: ${colorCue.palette}${colorCue.forbiddenHues?.length ? ` | Forbidden hues: ${colorCue.forbiddenHues.join(', ')}` : ''}` : '',
      prevRef ? `  Previous Beat: ${formatBeatLedgerSummary(prevRef.scene.index, prevRef.beat)}` : '',
      currRef ? `  Current Draft: ${currRef.beat.imagePrompt}` : '',
      nextRef ? `  Next Beat: "${nextRef.beat.textSpan}"` : '',
    ]
      .filter(Boolean)
      .join('\n');
  });

  const castSummary = bible.cast
    .map((c) => `- [${c.id}] ${c.name}: ${c.shortLock || c.visualLock}`)
    .join('\n');
  const propsSummary = (bible.props || [])
    .map((p) => `- [${p.id}] ${p.name}: ${p.shortLock}`)
    .join('\n');

  const repairPrompt = `Repair ONLY the flagged storyboard beats below to eliminate all listed continuity, silhouette, ledger, and effect-ceiling errors.

STORY BIBLE LEDGER:
- Style Family: ${bible.styleFamily}
- World Style: ${bible.worldStyle}
- Spatial Map: ${bible.spatialMap || ''}
- Cast:\n${castSummary || 'None'}
- Props:\n${propsSummary || 'None'}

REPAIR RULES:
- Use clean comma prose (NEVER parentheses, NEVER split possessives like "Maya's").
- Never use placeholder wording ("represents", "an object").
- Never use blocky, rectangular, prismatic, or jagged shape words on curved props.
- Stay strictly within Max Effect Level and Color Script forbidden hues.
- Do NOT include styleTag or --ar inside imagePrompt (the system appends them once).
- Populate updated visibleIds, states, actorState, and imagePrompt for each repaired beat.

FLAGGED BEATS TO REWRITE:
${flaggedBlocks.join('\n\n')}`;

  try {
    const raw = await executeGeminiSchemaCall<{ scenes?: any[] }>({
      apiKey,
      prompt: repairPrompt,
      modelQuality: req.modelQuality || 'standard',
      responseSchema: SCENE_BATCH_SCHEMA,
      temperature: 0.25,
      thinkingLevel: 'low',
      errorContext: 'Continuity ledger repair',
      userSignal,
      onStatusMessage,
      timeoutMs: 90000,
    });

    const repairedScenesList = Array.isArray(raw?.scenes) ? raw.scenes : [];
    const format = req.format || 'short';
    const totalScenes = scenes.length;

    return scenes.map((sc) => {
      const repScene = repairedScenesList.find((rs: any) => Number(rs?.sceneIndex) === sc.index);
      const repBeats = Array.isArray(repScene?.beats) ? repScene.beats : [];
      if (repBeats.length === 0) return sc;

      const updatedBeats = sc.beats.map((origBeat, bIdx) => {
        const rb = repBeats.find((item: any) => Number(item?.beatIndex) === origBeat.beatIndex);
        if (!rb || typeof rb.imagePrompt !== 'string' || !rb.imagePrompt.trim()) {
          return origBeat;
        }
        return validateAndSanitizeBeat(
          {
            ...rb,
            shotType: rb.shotType || origBeat.shotType,
            cameraAngle: rb.cameraAngle || origBeat.cameraAngle,
          },
          {
            beatIndex: origBeat.beatIndex,
            textSpan: origBeat.textSpan,
            estimatedSeconds: origBeat.estimatedSeconds,
          },
          bible,
          {
            format,
            generationMode: 'image',
            isI2V: false,
            sceneIndex: sc.index,
            isFinalStoryBeat: sc.index === totalScenes && bIdx === sc.beats.length - 1,
          }
        );
      });

      return {
        ...sc,
        ...(typeof repScene?.effectLevel === 'number' ? { effectLevel: repScene.effectLevel } : {}),
        beats: updatedBeats,
      };
    });
  } catch {
    return scenes;
  }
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

  const era = (bible.era || '').trim();
  const setting = bible.locations.map((l) => l.name).filter(Boolean).join(', ').trim();
  const eraAndSetting = [era, setting].filter(Boolean).join('; ') || 'Story world';

  const styleProfile: StyleProfile = {
    artStyle: bible.worldStyle,
    ...(bible.styleTag ? { styleTag: bible.styleTag } : {}),
    colorPalette: bible.colorPalette,
    lighting: bible.lighting,
    ...(era ? { era } : {}),
    ...(setting ? { setting } : {}),
    eraAndSetting,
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

export function arePlannedScenesCompatible(
  cached: PlannedClipScene[] | undefined,
  fresh: PlannedClipScene[]
): boolean {
  if (!Array.isArray(cached) || cached.length !== fresh.length) return false;
  for (let i = 0; i < fresh.length; i++) {
    const c = cached[i];
    const f = fresh[i];
    if (!c || c.index !== f.index || c.narratorLine !== f.narratorLine) return false;
    if (Math.abs((c.estimatedSeconds || 0) - (f.estimatedSeconds || 0)) > 0.05) return false;
    if (!Array.isArray(c.beats) || c.beats.length !== f.beats.length) return false;
    for (let j = 0; j < f.beats.length; j++) {
      const cb = c.beats[j];
      const fb = f.beats[j];
      if (
        !cb ||
        cb.beatIndex !== fb.beatIndex ||
        cb.textSpan !== fb.textSpan ||
        Math.abs((cb.estimatedSeconds || 0) - (fb.estimatedSeconds || 0)) > 0.05
      ) {
        return false;
      }
    }
  }
  return true;
}

export function packSceneBatches(
  scenes: PlannedClipScene[],
  maxBeatsPerBatch = 10
): PlannedClipScene[][] {
  if (!Array.isArray(scenes) || scenes.length === 0) return [];
  const cap = Math.max(1, maxBeatsPerBatch);
  const batches: PlannedClipScene[][] = [];
  let current: PlannedClipScene[] = [];
  let currentBeats = 0;

  for (const scene of scenes) {
    const sceneBeatCount = Math.max(1, scene.beats?.length || 1);
    if (current.length > 0 && currentBeats + sceneBeatCount > cap) {
      batches.push(current);
      current = [];
      currentBeats = 0;
    }
    current.push(scene);
    currentBeats += sceneBeatCount;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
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
  const ckptIsValid =
    Boolean(existingCkpt) &&
    existingCkpt!.totalWords === plan.totalWords &&
    Boolean(existingCkpt!.bible) &&
    arePlannedScenesCompatible(existingCkpt!.plannedScenes, plan.plannedScenes);

  if (existingCkpt && !ckptIsValid) {
    clearGroundedCheckpoint(checkpointKey);
  }

  let bible: StoryBible;
  let plannedScenes = plan.plannedScenes;
  const completedScenes: Scene[] = [];

  if (ckptIsValid && existingCkpt?.bible) {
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

  const remainingBatches = packSceneBatches(plannedScenes.slice(completedScenes.length), 10);
  let previousSummaries: string[] = completedScenes
    .flatMap((s) => s.beats.map((b) => formatBeatLedgerSummary(s.index, b)))
    .slice(-2);

  for (let bIdx = 0; bIdx < remainingBatches.length; bIdx++) {
    if (userSignal?.aborted) {
      throw new DOMException('Cancelled by user', 'AbortError');
    }

    const batch = remainingBatches[bIdx];
    const firstNum = batch[0].index;
    const lastNum = batch[batch.length - 1].index;

    await paceGeminiStep({
      apiKey,
      delayMs: bIdx === 0 && completedScenes.length === 0 ? 700 : 1200,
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
      onStatusMessage,
      plannedScenes.length
    );

    completedScenes.push(...writtenBatch);
    previousSummaries = completedScenes
      .flatMap((s) => s.beats.map((b) => formatBeatLedgerSummary(s.index, b)))
      .slice(-2);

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

  let finalScenes = completedScenes;
  if (!isVideo && !userSignal?.aborted) {
    const ledgerIssues = validateContinuityAndLedger(finalScenes, bible, 'image');
    if (ledgerIssues.length > 0) {
      onStatusMessage?.(`Checking continuity ledger (${ledgerIssues.length} flagged items)...`);
      finalScenes = await repairFlaggedStoryboardBeats(
        finalScenes,
        ledgerIssues,
        bible,
        req,
        apiKey,
        userSignal,
        onStatusMessage
      );
      const remainingIssues = validateContinuityAndLedger(finalScenes, bible, 'image');
      if (remainingIssues.length > 0) {
        finalScenes = finalScenes.map((sc) => ({
          ...sc,
          beats: sc.beats.map((b) => {
            const matches = remainingIssues.filter(
              (iss) => iss.sceneIndex === sc.index && iss.beatIndex === b.beatIndex
            );
            if (matches.length === 0) return b;
            const existing = b.flaggedIssue ? b.flaggedIssue.split('; ').filter(Boolean) : [];
            const merged = Array.from(new Set([...existing, ...matches.map((m) => m.message)]));
            return { ...b, flaggedIssue: merged.join('; ') };
          }),
        }));
      }
    }
  }

  clearGroundedCheckpoint(checkpointKey);

  return assembleStoryResult({
    req,
    bible,
    scenes: finalScenes,
    timingSource: plan.timingSource,
    totalPlannedScenes: plannedScenes.length,
    isPartial: false,
  });
}
