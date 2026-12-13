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
      description: 'Split distinct physical sub-areas into separate locations (e.g. Lighthouse Stone Balcony vs Lighthouse Lantern Room).',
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
    styleTag: {
      type: 'STRING',
      description: 'Compact 6 to 12 word art medium, surface feel, and mood suffix with zero scene-specific props or materials.',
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
      description: 'Concise era, period, or world setting context.',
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
                castIds: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                  description: 'Exact Story Bible cast ids or names physically visible in this beat, or [] if none.',
                },
                locationId: {
                  type: 'STRING',
                  description: 'Exact Story Bible location id or name where this beat occurs.',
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

function clampStyleTag(rawTag: string | undefined, fallbackWorldStyle: string): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawTag || fallbackWorldStyle || 'Cohesive visual storytelling'))
    .replace(/\s*--ar\s+[0-9:]+/gi, '')
    .replace(/\s*\b(?:focusing on|tactile textures of)\b[^.]*/gi, '')
    .replace(/[.]+$/g, '')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 12) return words.join(' ');
  return words.slice(0, 12).join(' ').replace(/[,;:]+$/, '');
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
- Split distinct physical sub-areas into separate locations entries (for example: "Lighthouse Stone Balcony" AND "Lighthouse Lantern Room" instead of lumping distinct spaces together).
- Write a compact "styleTag" (6 to 12 words) containing ONLY medium, rendering feel, and mood with ZERO scene-specific materials, objects, or places.
- Write a concrete "payoffImage" for the story's climax/ending whose physical scale matches all earlier scenes cleanly.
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

  const worldStyle = normalizeUnicodeAndDashes(String(raw?.worldStyle || requestedStyle));
  const styleTag = clampStyleTag(raw?.styleTag, worldStyle);

  return {
    cast,
    threat: raw?.threat ? normalizeUnicodeAndDashes(String(raw.threat)) : '',
    locations,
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

function compactVisualLock(lock: string, maxWords = 38): string {
  const cleaned = normalizeUnicodeAndDashes(lock || '').replace(/[.]+$/, '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return words.slice(0, maxWords).join(' ').replace(/[,;:]+$/, '');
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

export function injectCastVisualLocks(
  text: string,
  castIds: string[],
  bible: StoryBible,
  sceneIndex: number
): string {
  if (!text || castIds.length === 0) return text;
  let out = text;

  for (const cid of castIds) {
    const member = bible.cast.find((c) => c.id === cid || c.name === cid);
    if (!member) continue;
    if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) continue;
    if (PROP_ONLY_ROLE_RE.test(member.role || '')) continue;

    const compact = compactVisualLock(member.visualLock, 38);
    if (!compact) continue;

    const lockKeywords = compact
      .toLowerCase()
      .split(/\W+/)
      .filter(
        (w) =>
          w.length >= 4 &&
          w !== member.name.toLowerCase() &&
          !['with', 'wearing', 'from', 'that', 'this', 'have', 'over'].includes(w)
      );

    const uniqueKeywords = Array.from(new Set(lockKeywords));
    const lowerOut = out.toLowerCase();
    let matchedCount = 0;
    for (const kw of uniqueKeywords) {
      if (lowerOut.includes(kw)) matchedCount++;
    }

    const alreadyHasParenLock = new RegExp(
      `\\b${escapeRegExp(member.name)}\\s*\\(`,
      'i'
    ).test(out);

    if (alreadyHasParenLock || matchedCount >= Math.min(3, Math.max(2, Math.floor(uniqueKeywords.length / 2)))) {
      continue;
    }

    const bareNameRx = new RegExp(`\\b(${escapeRegExp(member.name)})\\b`, 'i');
    if (bareNameRx.test(out)) {
      out = out.replace(bareNameRx, `$1 (${compact})`);
    } else {
      out = `${member.name} (${compact}), ${out}`;
    }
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
    ? `${activeCast[0].name} (${compactVisualLock(activeCast[0].visualLock, 30)})`
    : 'A solitary story figure';
  const primaryLoc = bible.locations[0]
    ? `${bible.locations[0].name}, ${compactVisualLock(bible.locations[0].visualLock, 26)}`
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

  let resolvedCastIds = resolveBeatCastIds(
    Array.isArray(rawBeat.castIds) ? rawBeat.castIds : undefined,
    bible,
    options.isI2V ? startFramePrompt || imagePrompt : imagePrompt,
    sceneIndex
  );
  let resolvedLocationId = resolveBeatLocationId(
    rawBeat.locationId,
    bible,
    options.isI2V ? startFramePrompt || imagePrompt : imagePrompt
  );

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

      // Strip redundant full worldStyle paste from end if present
      if (bible.worldStyle && bible.worldStyle.length > 16) {
        const wsRe = new RegExp(`[,\\s.]*${escapeRegExp(bible.worldStyle.replace(/[.]+$/, ''))}[.]*$`, 'i');
        body = body.replace(wsRe, '').trim();
      }

      // Inject visual locks for present cast whose visual details were omitted
      body = injectCastVisualLocks(body, resolvedCastIds, bible, sceneIndex);

      // Ground location name cleanly on wide/medium frames when Bible location was selected
      if (resolvedLocationId && /\b(?:wide|establishing|long|medium)\b/i.test(shotType)) {
        const loc = bible.locations.find((l) => l.id === resolvedLocationId);
        if (loc && !new RegExp(`\\b${escapeRegExp(loc.name)}\\b`, 'i').test(body)) {
          body = `${body.replace(/[.]+$/, '')}, set in ${loc.name}.`;
        }
      }

      // Append styleTag cleanly before orientation tail
      const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
      if (tag) {
        const tagBase = tag.replace(/[.]+$/, '');
        const trailingTagRe = new RegExp(`[,\\s.]*${escapeRegExp(tagBase)}[.]*$`, 'i');
        body = body.replace(trailingTagRe, '').trim();
        const bodyClean = body.replace(/[.]+$/, '').trim();
        body = `${bodyClean}. ${tagBase}.`;
      }

      imagePrompt = `${shotType}, ${cameraAngle}, ${body} ${orientationTail}`
        .replace(/\s{2,}/g, ' ')
        .trim();

      if (hasNegativeVisualPhrasing(imagePrompt)) {
        issues.push('Contains negative phrasing instead of positive visual description');
      }
      if (hasNarrationOverlap5Plus(body, plannedBeat.textSpan)) {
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
    soundCue,
    ...(startFramePrompt ? { startFramePrompt } : {}),
    ...(i2vMotionPrompt ? { i2vMotionPrompt } : {}),
    ...(uniqueIssues.length > 0 ? { flaggedIssue: uniqueIssues.join('; ') } : {}),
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
              `- [${c.id}] ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}): ${c.visualLock}`
          )
          .join('\n')
      : 'No named characters; focus on setting, objects, and atmosphere.';

  const locationSummary =
    bible.locations.length > 0
      ? bible.locations.map((l) => `- [${l.id}] ${l.name}: ${l.visualLock}`).join('\n')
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
For EVERY beat write imagePrompt as ONE frozen visual still frame (zero camera pan/zoom/motion blur or audio cues).
- DO NOT write framing prose openers like "A wide shot of" or "A medium shot focusing on" inside imagePrompt; put framing in shotType + cameraAngle ONLY, and start imagePrompt directly with concrete visual subjects, visible Story Bible character details, action/pose, visible setting, and lighting.
- Positive visuals only: NEVER write "no ships", "without people", "nothing", or "not visible". State ONLY what IS visually present.
- Mention ONLY textures and materials physically visible inside that specific frame.
- Populate castIds (every visible Bible character id) and locationId (matching one Bible location id).`;

  const prompt = `Write complete, copy-paste-ready visual prompts for these scenes while preserving strict continuity and natural flow from shot to shot.

WORLD STYLE & CRAFT RULES:
- Style Family: ${bible.styleFamily}
- Art Style: ${bible.worldStyle}
- Style Tag (for ending cues): ${styleTag}
- Craft: ${craftCue}
- Color Palette: ${bible.colorPalette}
- Base Lighting: ${bible.lighting}
${bible.era ? `- Era/Setting Context: ${bible.era}` : ''}
${bible.payoffImage ? `- Climax Payoff Target (for the final beat of the story): ${bible.payoffImage}` : ''}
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
- Write full natural sentences, never clipped fragments, and NEVER copy 5+ words straight from the spoken narration line.
- Vary shotType and cameraAngle between adjacent beats in the same scene so no two consecutive beats look identical.
- Match lighting intensity progressively across beats (e.g. faint glow -> soft glow -> bright beacon) without sudden jumps or drops.
- If shotType is Close-Up, focus strictly on the face, hands, or small object - never put wide landscape blocking in a Close-Up.
- Never leak internal IDs with underscores inside imagePrompt prose (write plain English names).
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
Locations: ${locationSummary}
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
    });
  }

  return scenesOut;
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

  const locationNames = bible.locations.map((l) => l.name).join(', ');
  const eraAndSetting = [bible.era, locationNames].filter(Boolean).join(' - ') || 'Story world';

  const styleProfile: StyleProfile = {
    artStyle: bible.worldStyle,
    ...(bible.styleTag ? { styleTag: bible.styleTag } : {}),
    colorPalette: bible.colorPalette,
    lighting: bible.lighting,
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
    .slice(-2)
    .flatMap((s) => s.beats.slice(-1).map((b) => `Scene ${s.index}: [${b.shotType}] ${b.imagePrompt.slice(0, 140)}`));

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
