import {
  AllowedShotType,
  Beat,
  BeatViewMode,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryBible,
  StoryBibleCastMember,
  StoryBibleColorScriptEntry,
  StoryBibleEffectLevel,
  StoryBibleLocation,
  StoryBiblePaletteAccent,
  StoryBibleProp,
  StoryBibleSceneEffectCeiling,
  StoryBibleWhereaboutsEntry,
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
  isFullClauseText,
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
          name: { type: 'STRING', description: 'Plain readable display name, e.g. Maya or Neil Armstrong.' },
          role: { type: 'STRING', description: 'Role in the story.' },
          visualLock: {
            type: 'STRING',
            description: 'Complete physical and outfit description strictly matching the requested visual style (30 to 55 words, complete sentences, zero parentheses).',
          },
          shortLock: {
            type: 'STRING',
            description: 'Compact complete visual lock (14 to 20 words) with zero parentheses.',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Appearance when outside/exterior (e.g. bulky white EVA suit with gold reflective visor).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Appearance inside a craft/room matching whereabouts suited status (e.g. unhelmeted blue flight suit seated in cockpit).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Body-part detail lock for close-ups ONLY (boots/gloves/visor/face traits without full-body posture).',
          },
          firstSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this character first appears.',
          },
        },
        required: ['id', 'name', 'role', 'visualLock', 'shortLock', 'exteriorLock', 'interiorLock', 'detailLock'],
      },
    },
    props: {
      type: 'ARRAY',
      description: 'Every recurring story prop or physical focal object (rocket, lunar module, command module, flag, boot, violin case, etc.).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Short identifier.' },
          name: { type: 'STRING', description: 'Plain readable prop name, e.g. Lunar Module Eagle.' },
          shortLock: {
            type: 'STRING',
            description: '12 to 20 complete words: real-world silhouette, color, size, distinctive parts. Never use blocky/rectangular/prismatic/jagged for curved objects.',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Full outdoor silhouette (e.g. gold foil landing craft with four spindly legs and metallic struts).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Inside-craft view ONLY (e.g. cramped cabin with toggle switches and instrument console; NEVER exterior landing legs).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Close-up hardware/surface details ONLY (latches, dial cluster, fabric weave, brass bridge).',
          },
          firstSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this prop first appears.',
          },
        },
        required: ['id', 'name', 'shortLock', 'exteriorLock', 'interiorLock', 'detailLock', 'firstSceneIndex'],
      },
    },
    motifs: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: '3 to 6 recurring concrete visual motifs already in the story (e.g. footprint, flag, Earth sphere, lunar lander, launch tower) for abstract narration scenes.',
    },
    whereabouts: {
      type: 'ARRAY',
      description: 'Chronological scene-by-scene character whereabouts derived strictly from narration.',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          castId: { type: 'STRING' },
          castName: { type: 'STRING' },
          locationId: { type: 'STRING' },
          place: { type: 'STRING', description: 'Exact setting name (e.g. Command Module Interior, Sea of Tranquility, Pacific Ocean).' },
          insideOutside: { type: 'STRING', enum: ['inside', 'outside'] },
          suited: { type: 'STRING', enum: ['suited', 'unsuited'] },
        },
        required: ['sceneIndex', 'castId', 'place', 'insideOutside', 'suited'],
      },
    },
    paletteAccents: {
      type: 'ARRAY',
      description: 'Allowed accent colors per story element (must align with colorPalette and exclude monochrome contradictions).',
      items: {
        type: 'OBJECT',
        properties: {
          element: { type: 'STRING', description: 'e.g. engine flare, United States flag, Pacific Ocean, lunar foil' },
          colors: { type: 'STRING', description: 'e.g. thermal orange and white, red white and blue, ocean blue, metallic gold' },
        },
        required: ['element', 'colors'],
      },
    },
    threat: {
      type: 'STRING',
      description: 'Optional antagonist or hazard visual look if applicable, otherwise empty string.',
    },
    locations: {
      type: 'ARRAY',
      description: 'Every distinct physical setting AND vehicle interior needed across all scenes (never reuse nearest existing location for a distinct interior or recovery zone).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING', description: 'Plain readable place name.' },
          visualLock: {
            type: 'STRING',
            description: 'Complete environment description matching the requested visual style (25 to 50 words).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Outdoor view of this location (empty string if purely an interior).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Interior cabin/room view of this location (empty string if purely an exterior).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Close-up ground/surface texture of this location.',
          },
        },
        required: ['id', 'name', 'visualLock', 'exteriorLock', 'interiorLock', 'detailLock'],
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
      description: 'Cohesive base tones plus all declared accent colors (NEVER write monochrome when colored accents exist).',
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
    'motifs',
    'whereabouts',
    'paletteAccents',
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
                shotType: {
                  type: 'STRING',
                  enum: ['Wide Establishing', 'Wide Shot', 'Medium Shot', 'Close-Up', 'Extreme Close-Up'],
                },
                cameraAngle: {
                  type: 'STRING',
                  description: 'Lowercase angle: eye-level, low-angle, high-angle, overhead, dutch-angle, or over-the-shoulder.',
                },
                cameraMovement: { type: 'STRING', description: 'Static Crisp Frame for still images, or smooth camera move for video' },
                view: {
                  type: 'STRING',
                  enum: ['exterior', 'interior', 'detail'],
                  description: 'View scope: exterior (outdoors), interior (inside craft/room), or detail (body-part or isolated prop close-up).',
                },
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
                showsKeyAction: {
                  type: 'BOOLEAN',
                  description: 'True when this beat directly shows the scene keyAction happening visually.',
                },
                showsActors: {
                  type: 'BOOLEAN',
                  description: 'True when this beat shows the scene keyActors visibly as people.',
                },
                imagePrompt: {
                  type: 'STRING',
                  description: 'Action sentence(s) only (NO framing words, NO style sentences, NO inline character/prop locks; system builds Details: and styleTag).',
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
              required: ['beatIndex', 'shotType', 'cameraAngle', 'cameraMovement', 'view', 'imagePrompt'],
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

const NON_ACTOR_PROPER_NOUNS = new Set([
  'The', 'On', 'In', 'After', 'When', 'They', 'This', 'That', 'Apollo', 'Saturn',
  'Kennedy', 'Kennedy Space Center', 'Space', 'Center', 'Sea', 'Sea Of Tranquility',
  'Tranquility', 'Moon', 'Earth', 'Pacific', 'Pacific Ocean', 'Ocean',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Eagle', 'Columbia', 'United', 'United States', 'States', 'Attic', 'Cosmic',
  'Mission', 'Module', 'Lunar', 'Command', 'Dr', 'St', 'Venice', 'Geneva',
]);

export function isAbstractNarrationSentence(sentence: string): boolean {
  const s = (sentence || '').trim();
  if (!s) return false;
  const hasAbstractTheme =
    /\b(?:changed\s+human\s+understanding|paved\s+the\s+way|marked\s+a\s+turning\s+point|for\s+future\s+(?:generations|space\s+travel)|scientific\s+discovery|humanity'?s\s+(?:understanding|reach|future)|forever\s+altered|legacy\s+of|symbol\s+of\s+(?:hope|progress|unity))\b/i.test(
      s
    );
  const hasConcretePhysicalEvent =
    /\b(?:rocket\s+launched|splashed\s+down|entered\s+the\s+lunar\s+module|stepped\s+onto|landed\s+in|collected\s+soil|planted\s+the)\b/i.test(
      s
    );
  return hasAbstractTheme && !hasConcretePhysicalEvent;
}

export function extractSceneKeyActionAndActors(sentence: string): {
  keyAction: string;
  keyActors: string[];
  isAbstractNarration: boolean;
} {
  const s = (sentence || '').trim();
  const isAbstractNarration = isAbstractNarrationSentence(s);

  const actorSet = new Set<string>();
  // 1. Multi-word person names (e.g. "Neil Armstrong", "Buzz Aldrin", "Michael Collins")
  const twoWordNames = s.match(/\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/g) || [];
  for (const name of twoWordNames) {
    const parts = name.split(/\s+/);
    if (
      !NON_ACTOR_PROPER_NOUNS.has(name) &&
      !parts.some((part) => NON_ACTOR_PROPER_NOUNS.has(part))
    ) {
      actorSet.add(name);
    }
  }
  // 2. Standalone proper names after sentence start or known crew roles
  const groupMatches = s.match(/\b(?:the\s+crew|astronauts|humans|human|crew|pilot|keeper)\b/gi) || [];
  for (const gm of groupMatches) {
    actorSet.add(gm.toLowerCase());
  }
  if (actorSet.size === 0) {
    const singleCaps = s.match(/\b[A-Z][a-z]{2,}\b/g) || [];
    for (const cap of singleCaps) {
      if (!NON_ACTOR_PROPER_NOUNS.has(cap)) {
        actorSet.add(cap);
      }
    }
  }

  // Extract main verb/action phrase
  let keyAction = '';
  const actionPatterns: RegExp[] = [
    /\b((?:a\s+)?(?:Saturn\s+V\s+)?rocket\s+launched[^,.;]*)/i,
    /\b((?:the\s+)?crew\s+splashed\s+down[^,.;]*)/i,
    /\b((?:the\s+)?Eagle\s+landed[^,.;]*)/i,
    /\b((?:humans?|Armstrong|[A-Z][a-z]+)\s+(?:first\s+)?stepped\s+onto[^,.;]*)/i,
    /\b(step\s+onto\s+the\s+surface[^,.;]*)/i,
    /\b(entered\s+the\s+lunar\s+module[^,.;]*)/i,
    /\b(remained\s+in\s+the\s+command\s+module[^,.;]*)/i,
    /\b(collected\s+soil\s+samples[^.;]*)/i,
    /\b(rejoining\s+[A-Z][a-z]+\s+in\s+orbit[^,.;]*)/i,
    /\b(changed\s+human\s+understanding[^,.;]*)/i,
  ];
  for (const rx of actionPatterns) {
    const m = s.match(rx);
    if (m && m[1]) {
      keyAction = m[1].trim().replace(/[,.;]+$/, '');
      break;
    }
  }
  if (!keyAction) {
    keyAction = s.split(/\s+/).slice(0, 8).join(' ').replace(/[,.;]+$/, '');
  }

  return {
    keyAction,
    keyActors: Array.from(actorSet),
    isAbstractNarration,
  };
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
      const meta = extractSceneKeyActionAndActors(cs.narratorLine);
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
        ...(!isVideo
          ? {
              keyAction: meta.keyAction,
              keyActors: meta.keyActors,
              isAbstractNarration: meta.isAbstractNarration,
            }
          : {}),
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
    // Text to Image: each sentence is 1 scene split into phrase-level beats (>= 1.0s unless full clause)
    sentences.forEach((sentence, idx) => {
      const phraseChunks = splitSentenceIntoPhraseBeats(sentence);
      const verified = verifySceneBeatsJoinToNarration(sentence, phraseChunks);
      const safeChunks = verified.valid ? phraseChunks : [sentence];
      const meta = extractSceneKeyActionAndActors(sentence);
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
        keyAction: meta.keyAction,
        keyActors: meta.keyActors,
        isAbstractNarration: meta.isAbstractNarration,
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

const INTERIOR_EXTERIOR_NOISE_RE =
  /\b(?:four\s+spindly\s+(?:landing\s+)?legs?|spindly\s+(?:landing\s+)?legs?|landing\s+legs?|landing\s+struts?|tall\s+rocket\s+body|vertical\s+white\s+hull|exterior\s+heat\s+shield|star[-\s]?filled\s+void)\b/gi;

function sanitizeInteriorLockText(rawLock: string | undefined): string | undefined {
  if (!rawLock) return undefined;
  const cleaned = cleanCompleteLock(rawLock, 20);
  if (!cleaned) return undefined;
  const scrubbed = cleaned
    .replace(INTERIOR_EXTERIOR_NOISE_RE, '')
    .replace(/\bwith\s+and\b/gi, 'with')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
    .trim();
  return scrubbed.split(/\s+/).filter(Boolean).length >= 3 ? scrubbed : undefined;
}

function normalizePaletteWithAccents(
  rawPalette: string,
  paletteAccents: StoryBiblePaletteAccent[]
): string {
  let out = normalizeUnicodeAndDashes(rawPalette || 'Natural cohesive tones matching story mood').trim();
  const hasNonMonochromeColors =
    paletteAccents.length > 0 ||
    /\b(?:gold|blue|orange|red|amber|green|yellow|brown|tan|crimson|teal|cyan)\b/i.test(out);
  if (hasNonMonochromeColors && /\bmonochrome\b/i.test(out)) {
    out = out
      .replace(/\bhigh[-\s]?contrast\s+monochrome\b/gi, 'high-contrast light and dark tonal palette')
      .replace(/\bmonochrome\b/gi, 'stark dark-and-light tonal base')
      .replace(/,\s*,+/g, ',')
      .trim();
  }
  if (paletteAccents.length > 0) {
    const missingAccents = paletteAccents
      .filter((a) => a.colors && !out.toLowerCase().includes(a.colors.toLowerCase()))
      .map((a) => `${a.colors} (${a.element})`);
    if (missingAccents.length > 0) {
      out = `${out.replace(/[.]+$/, '')}; declared accents: ${missingAccents.join(', ')}.`;
    }
  }
  return out;
}

/**
 * Step 2: Single Gemini call to lock cast, props, motifs, whereabouts, palette accents, spatial map, effect ladder, color script, and style.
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
- Use PLAIN READABLE CHARACTER, PROP, AND LOCATION NAMES (for example: "Neil Armstrong", "Lunar Module Eagle", "Command Module Interior", "Pacific Ocean"), NEVER snake_case codes.
- MISSING LOCATIONS RULE: Create a separate locations[] entry for EVERY distinct physical setting AND vehicle interior needed by ANY scene (including interiors like Command Module Interior or Lunar Module Interior, and landing/recovery zones like Pacific Ocean). Never reuse the nearest existing location for a distinct room or exterior zone.
- VIEW-AWARE LOCKS (exteriorLock, interiorLock, detailLock):
  - For every cast member: exteriorLock (outside/EVA look), interiorLock (inside craft/room matching whereabouts suited status), detailLock (body-part close-up traits ONLY such as boots, gloves, or helmet visor; NEVER full-body posture).
  - For every prop: exteriorLock (full outside silhouette), interiorLock (inside-cabin view ONLY; NEVER exterior landing legs or rocket body), detailLock (close-up surface/controls/latches).
  - For every location: exteriorLock, interiorLock, detailLock matching that exact setting.
- PROPS SHEET (props[]): Include EVERY recurring object. Real-world silhouette comes from the real object; style words describe rendering only. NEVER use blocky, rectangular, prismatic, or jagged as shape words for curved objects (violins, cases, bows, watches, rockets, spheres, globes).
- MOTIFS (motifs[]): List 3 to 6 concrete recurring visual motifs already established in the story (e.g. footprint, flag, Earth sphere, lunar lander, launch tower) for abstract narration scenes.
- WHEREABOUTS TABLE (whereabouts[]): Derive chronologically from the narration for EVERY scene (1..${plannedScenes.length}) and every active cast member: place, insideOutside ("inside" or "outside"), and suited ("suited" or "unsuited"). Characters must NEVER appear before their first narrated arrival.
- PALETTE & ACCENTS (colorPalette + paletteAccents[]): List allowed accent colors per element (e.g. thermal orange for engine flare, red white and blue for flag, deep ocean blue for Pacific Ocean). NEVER write "monochrome" if colored accents exist.
- SPATIAL MAP (spatialMap): One concise paragraph fixing where each major object sits relative to the others and where the primary light source is.
- EFFECT LADDER & SCENE CEILINGS: Define a 5-level intensity ladder (1 = stillness/dust, 2 = faint localized shimmer/hum, 3 = room-filling glowing light, 4 = room dissolving/transforming, 5 = climax peak) and assign sceneEffectLevels[].maxLevel strictly matching each scene's narration wording.
- COLOR SCRIPT (colorScript[]): Specify per-scene palette, allowed lightHue, and forbiddenHues.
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
            ...(c.exteriorLock ? { exteriorLock: cleanCompleteLock(String(c.exteriorLock), 20) } : {}),
            ...(c.interiorLock ? { interiorLock: cleanCompleteLock(String(c.interiorLock), 20) } : {}),
            ...(c.detailLock ? { detailLock: cleanCompleteLock(String(c.detailLock), 16) } : {}),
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
          const cleanLock = (txt: any, cap = 20): string | undefined => {
            if (!txt) return undefined;
            let locked = cleanCompleteLock(String(txt), cap);
            if (CURVED_PROP_NAME_RE.test(propName)) {
              locked = sanitizeCurvedPropShapeWords(locked);
            }
            return locked || undefined;
          };
          const shortLock = cleanLock(p.shortLock, 20) || propName;
          const exteriorLock = cleanLock(p.exteriorLock, 20);
          const interiorLock = sanitizeInteriorLockText(cleanLock(p.interiorLock, 20));
          const detailLock = cleanLock(p.detailLock, 16);
          return {
            id: String(p.id || `prop_${idx + 1}`),
            name: propName,
            shortLock,
            ...(exteriorLock ? { exteriorLock } : {}),
            ...(interiorLock ? { interiorLock } : {}),
            ...(detailLock ? { detailLock } : {}),
            firstSceneIndex:
              typeof p.firstSceneIndex === 'number' && p.firstSceneIndex >= 1
                ? Math.floor(p.firstSceneIndex)
                : 1,
          };
        })
    : [];

  const locations: StoryBibleLocation[] = Array.isArray(raw?.locations)
    ? raw.locations
        .filter((l: any) => l && (l.name || l.id) && l.visualLock)
        .map((l: any, idx: number) => ({
          id: String(l.id || `loc_${idx + 1}`),
          name: formatEntityDisplayName(String(l.name || l.id || `Location ${idx + 1}`)),
          visualLock: normalizeUnicodeAndDashes(String(l.visualLock)).replace(/[()]/g, '').replace(/,+\s*$/, '.'),
          ...(l.exteriorLock ? { exteriorLock: cleanCompleteLock(String(l.exteriorLock), 22) } : {}),
          ...(l.interiorLock ? { interiorLock: cleanCompleteLock(String(l.interiorLock), 22) } : {}),
          ...(l.detailLock ? { detailLock: cleanCompleteLock(String(l.detailLock), 16) } : {}),
        }))
    : [];

  const motifs: string[] = Array.isArray(raw?.motifs)
    ? raw.motifs.map((m: any) => normalizeUnicodeAndDashes(String(m)).trim()).filter(Boolean)
    : [];

  const whereabouts: StoryBibleWhereaboutsEntry[] = Array.isArray(raw?.whereabouts)
    ? raw.whereabouts
        .filter((w: any) => w && typeof w.sceneIndex === 'number' && (w.castId || w.castName) && w.place)
        .map((w: any) => ({
          sceneIndex: Math.floor(w.sceneIndex),
          castId: String(w.castId || w.castName),
          ...(w.castName ? { castName: formatEntityDisplayName(String(w.castName)) } : {}),
          ...(w.locationId ? { locationId: String(w.locationId) } : {}),
          place: formatEntityDisplayName(String(w.place)),
          insideOutside: w.insideOutside === 'inside' ? 'inside' : 'outside',
          suited: w.suited === 'unsuited' ? 'unsuited' : 'suited',
        }))
    : [];

  const paletteAccents: StoryBiblePaletteAccent[] = Array.isArray(raw?.paletteAccents)
    ? raw.paletteAccents
        .filter((a: any) => a && a.element && a.colors)
        .map((a: any) => ({
          element: normalizeUnicodeAndDashes(String(a.element)).trim(),
          colors: normalizeUnicodeAndDashes(String(a.colors)).trim(),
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
  const colorPalette = normalizePaletteWithAccents(
    String(raw?.colorPalette || 'Natural cohesive tones matching story mood'),
    paletteAccents
  );

  return {
    cast,
    ...(props.length > 0 ? { props } : {}),
    ...(motifs.length > 0 ? { motifs } : {}),
    ...(whereabouts.length > 0 ? { whereabouts } : {}),
    ...(paletteAccents.length > 0 ? { paletteAccents } : {}),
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
    colorPalette,
    lighting: sanitizeMotionForStillFrame(String(raw?.lighting || 'Directional natural lighting matching story atmosphere')),
    era: raw?.era ? normalizeUnicodeAndDashes(String(raw.era)) : '',
    payoffImage: raw?.payoffImage ? normalizeUnicodeAndDashes(String(raw.payoffImage)) : '',
    styleFamily,
    assumptions: Array.isArray(raw?.assumptions) ? raw.assumptions.map((a: any) => normalizeUnicodeAndDashes(String(a))) : [],
  };
}

const MISSING_LOCATIONS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    locations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          visualLock: { type: 'STRING' },
          exteriorLock: { type: 'STRING' },
          interiorLock: { type: 'STRING' },
          detailLock: { type: 'STRING' },
        },
        required: ['id', 'name', 'visualLock', 'exteriorLock', 'interiorLock', 'detailLock'],
      },
    },
  },
  required: ['locations'],
};

function locationMatchesPlaceName(locName: string, placeCandidate: string): boolean {
  const a = locName.toLowerCase().trim();
  const b = placeCandidate.toLowerCase().trim();
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const bWords = b.split(/\s+/).filter((w) => w.length >= 4);
  return bWords.length > 0 && bWords.every((w) => a.includes(w));
}

function detectMissingSettingNames(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[]
): Array<{ id: string; name: string; isInterior: boolean; contextHint: string }> {
  const missing: Array<{ id: string; name: string; isInterior: boolean; contextHint: string }> = [];
  const hasLoc = (candidate: string): boolean =>
    bible.locations.some((l) => locationMatchesPlaceName(l.name, candidate));
  const queueMissing = (id: string, name: string, isInterior: boolean, contextHint: string) => {
    if (!hasLoc(name) && !missing.some((m) => locationMatchesPlaceName(m.name, name))) {
      missing.push({ id, name, isInterior, contextHint });
    }
  };

  for (const w of bible.whereabouts || []) {
    if (w.place && !hasLoc(w.place)) {
      queueMissing(
        w.locationId || w.place.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        w.place,
        w.insideOutside === 'inside',
        `Whereabouts Scene ${w.sceneIndex}: ${w.place} (${w.insideOutside})`
      );
    }
  }

  for (const sc of plannedScenes) {
    const line = sc.narratorLine || '';
    if (/\bPacific\s+Ocean\b/i.test(line)) {
      queueMissing('pacific_ocean', 'Pacific Ocean', false, line);
    }
    if (/\b(?:entered|inside)\s+(?:the\s+)?lunar\s+module\b/i.test(line)) {
      queueMissing('lunar_module_interior', 'Lunar Module Interior', true, line);
    }
    if (/\b(?:remained\s+in|rejoining|inside)\s+(?:the\s+)?command\s+module\b/i.test(line)) {
      queueMissing('command_module_interior', 'Command Module Interior', true, line);
    }
    if (/\bmission\s+control\b/i.test(line)) {
      queueMissing('mission_control', 'Mission Control', true, line);
    }
  }

  return missing;
}

/**
 * Ensures any setting implied by narration or whereabouts exists in bible.locations with locks before writing beats.
 */
export async function ensureMissingBibleLocations(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[],
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void
): Promise<StoryBible> {
  const missing = detectMissingSettingNames(bible, plannedScenes);
  if (missing.length === 0) return bible;

  let generated: StoryBibleLocation[] = [];
  if (apiKey && !userSignal?.aborted) {
    try {
      const resp = await executeGeminiSchemaCall<{ locations?: any[] }>({
        apiKey,
        prompt: `Create complete Story Bible location locks for these missing story settings so beats never fall back to the wrong setting.
World Style: ${bible.worldStyle}
Lighting: ${bible.lighting}
Palette: ${bible.colorPalette}

MISSING SETTINGS:
${missing.map((m) => `- [${m.id}] ${m.name} (${m.isInterior ? 'interior' : 'exterior'}): ${m.contextHint}`).join('\n')}

Return JSON locations[] with visualLock, exteriorLock, interiorLock, and detailLock for every missing setting.`,
        modelQuality: req.modelQuality || 'standard',
        responseSchema: MISSING_LOCATIONS_SCHEMA,
        temperature: 0.2,
        thinkingLevel: 'low',
        errorContext: 'Missing Bible locations generation',
        userSignal,
        onStatusMessage,
        timeoutMs: 45000,
      });
      if (Array.isArray(resp?.locations)) {
        generated = resp.locations
          .filter((l: any) => l && l.name && l.visualLock)
          .map((l: any, idx: number) => ({
            id: String(l.id || missing[idx]?.id || `loc_extra_${idx + 1}`),
            name: formatEntityDisplayName(String(l.name)),
            visualLock: normalizeUnicodeAndDashes(String(l.visualLock)).replace(/[()]/g, ''),
            ...(l.exteriorLock ? { exteriorLock: cleanCompleteLock(String(l.exteriorLock), 22) } : {}),
            ...(l.interiorLock ? { interiorLock: cleanCompleteLock(String(l.interiorLock), 22) } : {}),
            ...(l.detailLock ? { detailLock: cleanCompleteLock(String(l.detailLock), 16) } : {}),
          }));
      }
    } catch {
      // Deterministic lock completion below handles offline or mock fallback cleanly
    }
  }

  const mergedLocations = [...bible.locations];
  for (const m of missing) {
    const fromGemini = generated.find((g) => locationMatchesPlaceName(g.name, m.name));
    if (fromGemini) {
      mergedLocations.push(fromGemini);
      continue;
    }
    const baseDesc = m.isInterior
      ? `Cramped spacecraft cabin of ${m.name} lined with instrument panels, switches, and soft instrument console glow`
      : /\bocean\b/i.test(m.name)
        ? `Wide sunlit blue Pacific Ocean water surface with rolling waves, bright horizon, and crisp sky`
        : `${m.name} environment grounded cleanly in the story world`;
    mergedLocations.push({
      id: m.id,
      name: m.name,
      visualLock: `${baseDesc}.`,
      ...(m.isInterior
        ? { interiorLock: baseDesc, detailLock: 'close instrument dial panels, toggle switches, and cabin bulkhead rivets' }
        : { exteriorLock: baseDesc, detailLock: 'sunlit surface ripples and water spray highlights' }),
    });
  }

  return {
    ...bible,
    locations: mergedLocations,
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
  promptText: string,
  sceneNarration?: string
): string | undefined {
  if (!bible.locations || bible.locations.length === 0) return undefined;
  const combinedText = `${promptText} ${sceneNarration || ''}`;
  // Prefer explicit setting match if prompt/narration names a specific setting directly
  const sortedLocs = [...bible.locations].sort((a, b) => b.name.length - a.name.length);
  const directMention = sortedLocs.find((l) =>
    new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(promptText)
  );
  const rawRef = String(rawLocationId || '').trim().toLowerCase();
  if (rawRef) {
    const exact = bible.locations.find(
      (l) => l.id.toLowerCase() === rawRef || l.name.toLowerCase() === rawRef
    );
    if (exact) {
      // Do not keep an orbit location when the beat itself explicitly states Pacific Ocean
      if (directMention && directMention.id !== exact.id && /\b(?:pacific\s+ocean|splashdown|ocean)\b/i.test(combinedText) && /\borbit\b/i.test(exact.name)) {
        return directMention.id;
      }
      return exact.id;
    }
  }
  if (directMention) return directMention.id;
  const byNarration = sortedLocs.find((l) =>
    new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(sceneNarration || '')
  );
  return byNarration?.id;
}

const ALLOWED_SHOT_TYPES: AllowedShotType[] = [
  'Wide Establishing',
  'Wide Shot',
  'Medium Shot',
  'Close-Up',
  'Extreme Close-Up',
];

export function normalizeShotType(rawShotType: string | undefined): AllowedShotType {
  const s = normalizeUnicodeAndDashes(String(rawShotType || '')).trim().toLowerCase();
  if (!s) return 'Medium Shot';
  if (/\b(?:wide\s+establishing|establishing|extreme\s+wide)\b/.test(s)) return 'Wide Establishing';
  if (/\b(?:wide(?:\s+shot)?|long\s+shot)\b/.test(s)) return 'Wide Shot';
  if (/\b(?:extreme\s+close[-\s]?up|ecu)\b/.test(s)) return 'Extreme Close-Up';
  if (/\b(?:close[-\s]?up|tight\s+close)\b/.test(s)) return 'Close-Up';
  if (/\bmedium(?:\s+shot)?\b/.test(s)) return 'Medium Shot';
  // If writer mistakenly put an angle like "Low-angle" into shotType, default cleanly to Medium Shot
  return 'Medium Shot';
}

export function normalizeCameraAngle(rawAngle: string | undefined): string {
  const s = normalizeUnicodeAndDashes(String(rawAngle || '')).trim().toLowerCase();
  if (!s) return 'eye-level';
  if (/\blow[-\s]?angle\b/.test(s)) return 'low-angle';
  if (/\bhigh[-\s]?angle\b/.test(s)) return 'high-angle';
  if (/\b(?:overhead|bird'?s[-\s]?eye|top[-\s]?down)\b/.test(s)) return 'overhead';
  if (/\bdutch\b/.test(s)) return 'dutch-angle';
  if (/\bover[-\s]?the[-\s]?shoulder\b/.test(s)) return 'over-the-shoulder';
  return 'eye-level';
}

function inferBeatView(
  rawView: unknown,
  shotType: AllowedShotType,
  actionBody: string,
  loc: StoryBibleLocation | undefined,
  whereaboutsEntry: StoryBibleWhereaboutsEntry | undefined
): BeatViewMode {
  const normalizedRaw = typeof rawView === 'string' ? rawView.trim().toLowerCase() : '';
  const bodyFocusesDetail =
    (shotType === 'Close-Up' || shotType === 'Extreme Close-Up') &&
    (/\b(?:boots?|gloves?|hands?|fingers?|face|eyes?|profile|visor|helmet|latches?|controls?|switches?|console|dial|scoop|violin|bow|footprint)\b/i.test(
      actionBody
    ) ||
      !/\b(?:horizon|landscape|standing\s+together|launch\s+pad|sky)\b/i.test(actionBody));

  if (bodyFocusesDetail) return 'detail';
  if (normalizedRaw === 'detail' || normalizedRaw === 'interior' || normalizedRaw === 'exterior') {
    return normalizedRaw as BeatViewMode;
  }
  const locLooksInterior = Boolean(loc && /\b(?:interior|cabin|cockpit|room|attic|hall|control)\b/i.test(loc.name));
  const bodyLooksInterior = /\b(?:inside\s+the\s+(?:cabin|cockpit|command\s+module|lunar\s+module)|control\s+panels?|dashboard|porthole|bulkhead)\b/i.test(
    actionBody
  );
  if (locLooksInterior || bodyLooksInterior) return 'interior';
  if (whereaboutsEntry?.insideOutside === 'inside' && !/\b(?:rocket|capsule|craft|module|ship)\b[^.]{0,35}\b(?:launch|orbiting|hovering|descending|floating\s+in\s+the\s+deep\s+blue)\b/i.test(actionBody)) {
    return 'interior';
  }
  return 'exterior';
}

function pickBodyPartDetailLock(fullLock: string, actionText: string, explicitDetailLock?: string): string {
  const base = cleanCompleteLock(explicitDetailLock || fullLock, 16);
  if (!base) return '';
  const clauses = base
    .split(/,|;|\band\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const isBootsOnly =
    /\b(?:boots?|feet|footsteps?|stepping)\b/i.test(actionText) &&
    !/\b(?:face|eyes?|visor|head|gloves?|hands?|fingers?)\b/i.test(actionText);
  if (isBootsOnly) {
    const bootClauses = clauses.filter((c) => /\b(?:boots?|soles?|tread|white|pressurized|heavy|footwear)\b/i.test(c) && !/\b(?:helmet|visor|hair|face|eyes?|torso|posture|standing|stiff|rigid)\b/i.test(c));
    return bootClauses.length > 0 ? bootClauses.slice(0, 2).join(', ') : 'thick white pressurized boots';
  }

  const isHandsOnly =
    /\b(?:hands?|gloves?|fingers?|wrists?|palms?|knuckles?|latch|scoop)\b/i.test(actionText) &&
    !/\b(?:face|eyes?|head|visor|boots?|full\s+figure|standing)\b/i.test(actionText);
  if (isHandsOnly) {
    const handClauses = clauses.filter(
      (c) =>
        !/\b(?:hair|bob|eyes?|face|eyebrows?|freckles|glasses|ponytail|braids?|beard|mustache|trousers|pants|boots?|shoes|helmet|visor|posture|standing)\b/i.test(
          c
        ) &&
        /\b(?:gloves?|hands?|fingers?|tunic|sleeve|sleeves|jacket|coat|shirt|cuff|cuffs|skin|angular|ink|sweater|white|fabric)\b/i.test(
          c
        )
    );
    if (handClauses.length > 0) return handClauses.slice(0, 2).join(', ');
    return 'gloved hands and sleeve cuffs';
  }

  const isFaceFocus = /\b(?:face|eyes?|profile|visor|helmet|head|eyebrows?|expression|gaze)\b/i.test(actionText);
  if (isFaceFocus) {
    const faceClauses = clauses.filter(
      (c) =>
        !/\b(?:trousers|pants|boots?|shoes|legs|standing|stiff\s+posture)\b/i.test(c) &&
        /\b(?:girl|boy|woman|man|young|elderly|hair|bob|eyes?|face|eyebrows?|head|visor|helmet|collar|freckles|expression|glasses|round|sprite)\b/i.test(
          c
        )
    );
    if (faceClauses.length > 0) return faceClauses.slice(0, 3).join(', ');
  }

  return base;
}

function selectCastLockForView(
  member: StoryBibleCastMember,
  view: BeatViewMode,
  actionText: string,
  whereaboutsEntry?: StoryBibleWhereaboutsEntry
): string {
  const baseShort = cleanCompleteLock(member.shortLock || member.visualLock, 20);
  if (view === 'detail') {
    return pickBodyPartDetailLock(baseShort, actionText, member.detailLock);
  }
  if (view === 'interior') {
    let lock = cleanCompleteLock(member.interiorLock || baseShort, 20);
    if (whereaboutsEntry?.suited === 'unsuited' && !member.interiorLock) {
      lock = lock.replace(/\b(?:pressurized\s+)?(?:white\s+)?space\s*suit\b/gi, 'flight suit').replace(/\breflective\s+(?:gold\s+)?visor\b/gi, 'unhelmeted face');
    }
    return lock;
  }
  return cleanCompleteLock(member.exteriorLock || baseShort, 20);
}

function selectPropLockForView(prop: StoryBibleProp, view: BeatViewMode): string | undefined {
  let chosen: string | undefined;
  if (view === 'detail') {
    chosen = prop.detailLock ? cleanCompleteLock(prop.detailLock, 16) : cleanCompleteLock(prop.shortLock, 18);
  } else if (view === 'interior') {
    chosen = prop.interiorLock
      ? sanitizeInteriorLockText(prop.interiorLock)
      : sanitizeInteriorLockText(prop.shortLock);
  } else {
    chosen = cleanCompleteLock(prop.exteriorLock || prop.shortLock, 20);
  }
  if (!chosen) return undefined;
  if (CURVED_PROP_NAME_RE.test(prop.name)) {
    chosen = sanitizeCurvedPropShapeWords(chosen);
  }
  return chosen;
}

function selectLocationLockForView(loc: StoryBibleLocation, view: BeatViewMode): string {
  if (view === 'detail') {
    return loc.detailLock ? cleanCompleteLock(loc.detailLock, 16) : '';
  }
  if (view === 'interior') {
    const raw = loc.interiorLock || loc.visualLock;
    return cleanCompleteLock(raw.replace(INTERIOR_EXTERIOR_NOISE_RE, ''), 22);
  }
  return cleanCompleteLock(loc.exteriorLock || loc.visualLock, 22);
}

function stripExistingDetailsAndInlineLocks(text: string, bible: StoryBible): string {
  let out = (text || '').trim();
  // Remove any previous Details: block
  out = out.replace(/\s*Details:\s*[^.]*(?:\.[^.]*)*\.?\s*$/i, '').trim();
  // Strip any accidental legacy parenthesized locks Name (...) or Name (...)'s
  for (const c of bible.cast) {
    const esc = escapeRegExp(c.name);
    out = out.replace(
      new RegExp(`\\b(${esc})\\s*\\([^)]*\\)(['’]s)?`, 'gi'),
      (_, nameToken, possessive) => `${nameToken}${possessive || ''}`
    );
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

function composeActionPlusDetails(
  actionText: string,
  entries: Array<{ label: string; lock: string }>
): string {
  const cleanAction = actionText.replace(/[,\s]+$/, '').trim();
  const actionEnded = cleanAction
    ? /[.!?]$/.test(cleanAction)
      ? cleanAction
      : `${cleanAction}.`
    : '';
  if (entries.length === 0) return actionEnded;
  const detailsBody = entries
    .map((e) => `${e.label}: ${e.lock.replace(/[.]+$/, '').trim()}`)
    .join('. ');
  return actionEnded ? `${actionEnded} Details: ${detailsBody}.` : `Details: ${detailsBody}.`;
}

export function injectCastVisualLocks(
  text: string,
  castIds: string[],
  bible: StoryBible,
  sceneIndex: number,
  shotType?: string,
  view: BeatViewMode = 'exterior'
): string {
  if (!text || castIds.length === 0) return text;
  const cleanText = stripExistingDetailsAndInlineLocks(text, bible);
  const effectiveView: BeatViewMode =
    view === 'exterior' && /\bclose[-\s]?up\b/i.test(shotType || '') ? 'detail' : view;
  const entries: Array<{ label: string; lock: string }> = [];

  for (const cid of castIds) {
    const member = bible.cast.find((c) => c.id === cid || c.name === cid);
    if (!member) continue;
    if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) continue;
    if (PROP_ONLY_ROLE_RE.test(member.role || '')) continue;
    const wb = bible.whereabouts?.find(
      (w) => w.sceneIndex === sceneIndex && (w.castId === member.id || w.castName?.toLowerCase() === member.name.toLowerCase())
    );
    const lock = selectCastLockForView(member, effectiveView, cleanText, wb);
    if (lock) {
      entries.push({ label: member.name, lock });
    }
  }
  return composeActionPlusDetails(cleanText, entries);
}

export function injectPropVisualLocks(
  text: string,
  visiblePropIds: string[],
  bible: StoryBible,
  sceneIndex: number,
  view: BeatViewMode = 'exterior'
): string {
  const props = Array.isArray(bible.props) ? bible.props : [];
  if (!text || props.length === 0 || visiblePropIds.length === 0) return text;

  const sortedProps = visiblePropIds
    .map((pid) => props.find((p) => p.id === pid || p.name === pid))
    .filter((p): p is StoryBibleProp => Boolean(p))
    .sort((a, b) => b.name.length - a.name.length);

  const entries: Array<{ label: string; lock: string }> = [];
  for (const prop of sortedProps) {
    if (prop.firstSceneIndex && prop.firstSceneIndex > sceneIndex) continue;
    const propLock = selectPropLockForView(prop, view);
    if (propLock) {
      entries.push({ label: prop.name, lock: propLock });
    }
  }
  return composeActionPlusDetails(text, entries);
}

const WRITER_STYLE_PHRASES_RE =
  /\b(?:1990s\s+retro\s+video\s+game(?:\s+style)?|low[-\s]?polygon\s+1990s\s+retro\s+video\s+game(?:\s+style)?(?:\s+rendering\s+of)?|retro\s+video\s+game(?:\s+style)?|PS1\s+era\s+graphics|late\s+nineties\s+software\s+rendering(?:\s+constraints)?|classic\s+(?:1990s\s+)?console\s+(?:space\s+simulation\s+)?game(?:\s+aesthetic)?|early\s+gaming\s+models?|rigid\s+gaming\s+character\s+model|stylized\s+low[-\s]?polygon\s+3D\s+game\s+models?|low[-\s]?polygon\s+3D\s+rendering|low[-\s]?resolution\s+textures?|flat[-\s]?shaded\s+surfaces?|visible\s+vertex\s+snaps?|aliased\s+edges(?:\s+and\s+vertex\s+snapping)?(?:\s+typical\s+of\s+PS1\s+era\s+graphics)?|vertex\s+snapping|crisp\s+vertex\s+edges|frame[-\s]?rate\s+limited|nostalgic\s+minimalist\s+feel)\b[,;\s]*/gi;

const INLINE_CONFLICTING_FRAMING_RE =
  /\b(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:close\s+perspective\s+on|a\s+close\s+view\s+of|close\s+view\s+of|wide\s+cinematic\s+shot\s+of|wide\s+establishing\s+shot\s+of|wide\s+landscape\s+view\s+(?:of|across)?|extreme\s+close[-\s]?up\s+(?:on|of)|tight\s+close[-\s]?up\s+(?:on|of)|medium\s+shot\s+(?:on|of)|from\s+a\s+(?:low|high)[-\s]?angle(?:\s+perspective)?)\b[,:\s]*/gi;

function stripProseFramingOpeners(text: string): string {
  let out = text.trim();
  const proseOpenerRe =
    /^(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:wide\s+cinematic|wide\s+establishing|wide\s+landscape|atmospheric\s+cinematic\s+realism|extreme\s+wide|establishing|long|medium|tight\s+close[-\s]?up|extreme\s+close[-\s]?up|close[-\s]?up|close|over[-\s]?the[-\s]?shoulder)\s+(?:cinematic\s+|atmospheric\s+|establishing\s+)?(?:shot|view|frame|angle|perspective|landscape\s+shot)\s*(?:,\s*)?(?:of\s+|on\s+|focusing\s+on\s+|showing\s+)?/i;
  for (let pass = 0; pass < 2; pass++) {
    out = out.replace(proseOpenerRe, '').trim();
  }
  out = out.replace(INLINE_CONFLICTING_FRAMING_RE, ' ');
  out = out.replace(/^(?:looking\s+(?:down|out|up|across)\s+(?:at|into|toward|from)\s+|from\s+(?:high\s+above|eye[-\s]?level|low[-\s]?angle|high[-\s]?angle)[,\s]+)/i, '');
  out = out.replace(/^(?:of|showing)\s+/i, '').trim();
  return out.replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim();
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
    /\b(?:a\s+close\s+view|close\s+perspective\s+on|extreme\s+close[-\s]?up|tight\s+close[-\s]?up|wide\s+landscape)\b/i.test(
      rawText
    )
  ) {
    return `Shot label "${shotType}" conflicts with framing prose`;
  }
  if (
    /\b(?:wide|establishing|long)\b/i.test(shotType) &&
    /\b(?:tight\s+close[-\s]?up|extreme\s+close[-\s]?up|close\s+perspective\s+on)\b/i.test(rawText)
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
  const shotType = normalizeShotType(options.shotType);
  const cameraAngle = normalizeCameraAngle(options.cameraAngle);
  const activeCast = bible.cast.filter(
    (c) => (c.firstSceneIndex === undefined || c.firstSceneIndex <= sceneIndex) && !PROP_ONLY_ROLE_RE.test(c.role || '')
  );
  const primaryLoc = bible.locations[0];
  const styleCue = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);

  if (options.generationMode === 'video') {
    const leadCast = activeCast[0]
      ? `${activeCast[0].name}, ${cleanCompleteLock(activeCast[0].shortLock || activeCast[0].visualLock, 20)},`
      : 'A solitary story figure';
    const locPhrase = primaryLoc
      ? `${primaryLoc.name}, ${cleanCompleteLock(primaryLoc.visualLock, 22)}`
      : 'anchored in the main story environment';
    const clipSec = options.targetVideoDuration || 5;
    if (options.isI2V) {
      return `(~${clipSec}s clip) ${shotType}, ${cameraAngle}, ${leadCast} holds steady tension inside ${locPhrase} under ${bible.lighting}. Smooth push-in camera move. Audio: Subtle ambient room tone.`;
    }
    return `(~${clipSec}s clip) ${shotType}, ${cameraAngle}, ${leadCast} inside ${locPhrase}, ${bible.lighting}, ${styleCue}. Smooth push-in camera move. Audio: Subtle ambient room tone.`;
  }

  const actorSubject = activeCast[0] ? activeCast[0].name : 'A solitary story figure';
  const detailsEntries: Array<{ label: string; lock: string }> = [];
  if (activeCast[0]) {
    detailsEntries.push({
      label: activeCast[0].name,
      lock: selectCastLockForView(activeCast[0], 'exterior', ''),
    });
  }
  if (primaryLoc) {
    detailsEntries.push({
      label: primaryLoc.name,
      lock: selectLocationLockForView(primaryLoc, 'exterior'),
    });
  }
  const body = composeActionPlusDetails(`${actorSubject} holds position under ${bible.lighting}`, detailsEntries);
  return `${shotType}, ${cameraAngle}, ${body} ${styleCue}. ${getOrientationTail(options.format)}`;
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

function stripDuplicateStyleTagsFromBody(body: string, bible: StoryBible): string {
  let out = body;
  const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
  if (tag) {
    const tagBase = tag.replace(/[.]+$/, '').trim();
    if (tagBase) {
      out = out.replace(new RegExp(`[,\\s.]*${escapeRegExp(tagBase)}[.]*`, 'gi'), ' ');
    }
  }
  if (bible.worldStyle && bible.worldStyle.length > 16) {
    const wsBase = bible.worldStyle.replace(/[.]+$/, '').trim();
    if (wsBase) {
      out = out.replace(new RegExp(`[,\\s.]*${escapeRegExp(wsBase)}[.]*`, 'gi'), ' ');
    }
  }
  out = out.replace(WRITER_STYLE_PHRASES_RE, ' ');
  // Remove legacy ", set in <Location>" stubs
  out = out.replace(/,\s*set\s+in\s+[^.,;]+(?=[.,;]|$)/gi, '');
  return out
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .replace(/^[,\s]+/, '')
    .trim();
}

/**
 * Structural cleanup, view-aware Details: grounding, label/style normalization, & issue flagger.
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
    sceneNarration?: string;
    isFinalStoryBeat?: boolean;
    isAbstractNarration?: boolean;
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

  const shotType = normalizeShotType(rawBeat.shotType);
  const cameraAngle = normalizeCameraAngle(rawBeat.cameraAngle);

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
    promptForEntityMatch,
    options.sceneNarration
  );
  const resolvedLocation = resolvedLocationId
    ? bible.locations.find((l) => l.id === resolvedLocationId)
    : undefined;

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

  const firstWhereabouts = bible.whereabouts?.find((w) => w.sceneIndex === sceneIndex);
  let resolvedView: BeatViewMode = inferBeatView(
    rawBeat.view,
    shotType,
    promptForEntityMatch,
    resolvedLocation,
    firstWhereabouts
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
      // Remove leading repeated shotType/cameraAngle prefixes (exact or normalized)
      const exactPrefixRe = new RegExp(
        `^(?:${escapeRegExp(shotType)}|${escapeRegExp(String(rawBeat.shotType || ''))})\\s*,\\s*(?:${escapeRegExp(cameraAngle)}|${escapeRegExp(String(rawBeat.cameraAngle || ''))})\\s*,\\s*`,
        'i'
      );
      body = body.replace(exactPrefixRe, '').trim();
      body = stripProseFramingOpeners(body);

      // Strip redundant style sentences, worldStyle, duplicate styleTags, legacy parens, and old Details: block
      body = stripDuplicateStyleTagsFromBody(body, bible);
      body = stripExistingDetailsAndInlineLocks(body, bible);

      // Strip any accidental location-lock contamination from other locations (e.g. star void / Earth sphere on Pacific Ocean)
      if (resolvedLocation && /\bocean\b/i.test(resolvedLocation.name)) {
        body = body
          .replace(/\bA\s+black\s+background\s+void\s+filled\s+with[^.]*\./gi, '')
          .replace(/\b(?:deep\s+space\s+void|star\s+textures?|glowing\s+(?:pixelated\s+)?sphere\s+representing\s+the\s+glowing\s+Earth)\b[^.]*\.?/gi, '')
          .trim();
      }
      if (resolvedView === 'interior') {
        body = body.replace(INTERIOR_EXTERIOR_NOISE_RE, '').replace(/,\s*,+/g, ',').trim();
      }

      // Build ONE view-aware Details: sentence at the end of body (action sentence stays unbroken first)
      const detailsEntries: Array<{ label: string; lock: string }> = [];

      // 1. Every visible cast member gets their own view-aware lock
      for (const cid of resolvedCastIds) {
        const member = bible.cast.find((c) => c.id === cid);
        if (!member) continue;
        if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) continue;
        if (PROP_ONLY_ROLE_RE.test(member.role || '')) continue;
        const wb = bible.whereabouts?.find(
          (w) =>
            w.sceneIndex === sceneIndex &&
            (w.castId === member.id || w.castName?.toLowerCase() === member.name.toLowerCase())
        );
        const cLock = selectCastLockForView(member, resolvedView, body, wb);
        if (cLock) {
          detailsEntries.push({ label: member.name, lock: cLock });
        }
      }

      // 2. Every visible prop gets its own view-aware lock
      const sortedProps = resolvedPropIds
        .map((pid) => (bible.props || []).find((p) => p.id === pid))
        .filter((p): p is StoryBibleProp => Boolean(p))
        .sort((a, b) => b.name.length - a.name.length);
      for (const prop of sortedProps) {
        if (prop.firstSceneIndex && prop.firstSceneIndex > sceneIndex) continue;
        const pLock = selectPropLockForView(prop, resolvedView);
        if (pLock) {
          detailsEntries.push({ label: prop.name, lock: pLock });
        }
      }

      // 3. Inject location lock ONLY for the beat's own locationId (never another location!) and respecting view
      if (resolvedLocation && resolvedView !== 'detail') {
        const locLock = selectLocationLockForView(resolvedLocation, resolvedView);
        if (locLock) {
          detailsEntries.push({ label: resolvedLocation.name, lock: locLock });
        }
      }

      const actionClean = body
        .replace(/[.]+$/, '')
        .replace(/,\s*$/, '')
        .trim();

      const bodyWithDetails = composeActionPlusDetails(actionClean, detailsEntries);

      // Append styleTag ONCE right before orientation tail
      const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
      const bodyClean = stripDuplicateStyleTagsFromBody(bodyWithDetails, bible)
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
      if (hasNarrationOverlap5Plus(actionClean, plannedBeat.textSpan)) {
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
    view: resolvedView,
    ...(resolvedCastIds.length > 0 ? { castIds: resolvedCastIds } : {}),
    ...(resolvedLocationId ? { locationId: resolvedLocationId } : {}),
    ...(mergedVisibleIds.length > 0 ? { visibleIds: mergedVisibleIds } : {}),
    ...(states && states.length > 0 ? { states } : {}),
    ...(actorState ? { actorState } : {}),
    ...(typeof rawBeat.showsKeyAction === 'boolean' ? { showsKeyAction: rawBeat.showsKeyAction } : {}),
    ...(typeof rawBeat.showsActors === 'boolean' ? { showsActors: rawBeat.showsActors } : {}),
    ...(options.isAbstractNarration ? { isAbstractNarration: true } : {}),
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
    | 'color_script_conflict'
    | 'wrong_view_lock'
    | 'missing_location'
    | 'whereabouts_mismatch'
    | 'missing_verb_payoff'
    | 'abstract_unapproved_prop'
    | 'palette_out_of_bounds'
    | 'invalid_label_or_style'
    | 'subsecond_nonclause_beat';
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

    const actionPartOnly = body.split(/\bDetails:\s*/i)[0] || body;

    // Part 8 (1 & 2): View-aware lock contamination & missing setting check
    const isInteriorFrame =
      beat.view === 'interior' ||
      /\b(?:inside\s+the\s+(?:cabin|cockpit|command\s+module|lunar\s+module)|interior\s+of\s+(?:the\s+)?(?:lunar\s+module|command\s+module)|cramped\s+cockpit\s+interior)\b/i.test(
        actionPartOnly
      );
    if (isInteriorFrame && INTERIOR_EXTERIOR_NOISE_RE.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Interior beat contains exterior-only silhouette details such as landing legs',
      });
    }
    if (
      /\b(?:pacific\s+ocean|splashdown|splashed\s+down)\b/i.test(`${scene.narratorLine} ${body}`) &&
      /\b(?:star\s+void|star\s+textures?|star[-\s]?field|black\s+background\s+void|earth\s+sphere|glowing\s+(?:pixelated\s+)?sphere)\b/i.test(
        body
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Ocean splashdown beat contains deep-space star void or Earth sphere',
      });
    }
    if (
      beat.view === 'detail' &&
      /\b(?:boots?|gloves?|hands?)\b/i.test(actionPartOnly) &&
      !/\b(?:face|eyes?|visor|full\s+figure)\b/i.test(actionPartOnly) &&
      /\b(?:reflective\s+visor|bob\s+hair|dark\s+trousers|stiff,?\s+rigid\s+posture)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Body-part detail shot contains full-body or unrelated face lock',
      });
    }

    // Check if beat/scene requires a setting missing from bible.locations
    const neededSetting = /\bPacific\s+Ocean\b/i.test(scene.narratorLine || '')
      ? 'Pacific Ocean'
      : /\b(?:entered|inside)\s+(?:the\s+)?lunar\s+module\b/i.test(scene.narratorLine || '')
        ? 'Lunar Module Interior'
        : /\b(?:remained\s+in|rejoining|inside)\s+(?:the\s+)?command\s+module\b/i.test(scene.narratorLine || '')
          ? 'Command Module Interior'
          : null;
    if (
      neededSetting &&
      !bible.locations.some((l) => locationMatchesPlaceName(l.name, neededSetting))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_location',
        message: `Scene requires missing Story Bible location "${neededSetting}"`,
      });
    }

    // Part 8 (4): Whereabouts validation (inside/outside + premature appearance + suited status)
    if (Array.isArray(bible.whereabouts) && bible.whereabouts.length > 0) {
      const beatCastSet = new Set<string>(beat.castIds || []);
      for (const c of bible.cast) {
        if (new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(actionPartOnly)) {
          beatCastSet.add(c.id);
        }
      }
      for (const cid of beatCastSet) {
        const member = bible.cast.find((c) => c.id === cid || c.name === cid);
        if (!member) continue;
        const memberWhereabouts = bible.whereabouts.filter(
          (w) =>
            w.castId === member.id ||
            w.castName?.toLowerCase() === member.name.toLowerCase()
        );
        const firstArrivalScene =
          memberWhereabouts.length > 0
            ? Math.min(...memberWhereabouts.map((w) => w.sceneIndex))
            : member.firstSceneIndex || 1;
        if (scene.index < firstArrivalScene) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} shown in Scene ${scene.index} before first narrated arrival (Scene ${firstArrivalScene})`,
          });
          continue;
        }
        const wb = memberWhereabouts.find((w) => w.sceneIndex === scene.index);
        if (!wb) continue;
        if (
          wb.insideOutside === 'inside' &&
          (beat.view === 'exterior' ||
            /\b(?:standing\s+on\s+the\s+(?:launch\s+pad|surface)|floating\s+in\s+the\s+dark\s+void|looking\s+up\s+towards\s+the\s+massive)\b/i.test(
              actionPartOnly
            ))
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} placed outside craft while whereabouts table says inside (${wb.place})`,
          });
        } else if (
          wb.insideOutside === 'outside' &&
          (beat.view === 'interior' ||
            /\b(?:inside\s+the\s+(?:cockpit|cabin|command\s+module|lunar\s+module))\b/i.test(
              actionPartOnly
            ))
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} placed inside craft while whereabouts table says outside (${wb.place})`,
          });
        }
        if (
          wb.suited === 'unsuited' &&
          /\b(?:pressurized\s+(?:white\s+)?space\s*suit|space\s+helmet|reflective\s+(?:gold\s+)?visor)\b/i.test(
            body
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} shown in EVA space suit while whereabouts table says unsuited`,
          });
        }
      }
    }

    // Part 8 (6): Abstract narration unapproved props
    const isAbstractBeat =
      Boolean(beat.isAbstractNarration) ||
      Boolean(scene.isAbstractNarration) ||
      isAbstractNarrationSentence(scene.narratorLine || '');
    if (isAbstractBeat) {
      const approvedNames = [
        ...(bible.props || []).map((p) => p.name.toLowerCase()),
        ...(bible.motifs || []).map((m) => m.toLowerCase()),
      ];
      const concreteObjectsToCheck = [
        'compass',
        'pencil',
        'lunar map',
        'console display screen',
        'display screen',
        'blueprint',
        'desk',
        'chair',
        'clipboard',
        'telescope',
        'astronaut glove',
        'metallic table',
      ];
      for (const obj of concreteObjectsToCheck) {
        const isApproved = approvedNames.some((app) => app.includes(obj) || obj.includes(app));
        if (!isApproved && new RegExp(`\\b${escapeRegExp(obj)}\\b`, 'i').test(actionPartOnly)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'abstract_unapproved_prop',
            message: `Abstract narration beat invented unapproved object "${obj}" outside Bible props/motifs`,
          });
          break;
        }
      }
    }

    // Part 8 (7): Palette accent & monochrome conflict validation
    if (Array.isArray(bible.paletteAccents) && bible.paletteAccents.length > 0) {
      if (/\bmonochrome\b/i.test(bible.colorPalette || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'palette_out_of_bounds',
          message: 'Story Bible colorPalette declares monochrome alongside colored accents',
        });
      }
      const allowedColorText = [
        bible.colorPalette || '',
        ...(bible.paletteAccents || []).map((a) => a.colors),
        sceneColor?.palette || '',
        sceneColor?.lightHue || '',
      ]
        .join(' ')
        .toLowerCase();
      const hueChecks: Array<{ rx: RegExp; key: string }> = [
        { rx: /\borange\b/i, key: 'orange' },
        { rx: /\b(?:purple|violet|magenta)\b/i, key: 'purple' },
        { rx: /\b(?:pink|rose)\b/i, key: 'pink' },
        { rx: /\b(?:green|emerald)\b/i, key: 'green' },
        { rx: /\b(?:red|crimson)\b/i, key: 'red' },
        { rx: /\bblue\b/i, key: 'blue' },
        { rx: /\b(?:neon|cyan|teal)\b/i, key: 'neon' },
        { rx: /\bsunset\b/i, key: 'sunset' },
      ];
      for (const hc of hueChecks) {
        if (hc.rx.test(actionPartOnly) && !allowedColorText.includes(hc.key)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'palette_out_of_bounds',
            message: `Hue "${hc.key}" is outside the Story Bible palette and declared element accents`,
          });
          break;
        }
      }
    }

    // Part 8 (8 & 9): Allowed labels, clean prose without style/framing leakage, and >= 1.0s non-clause timing
    if (!ALLOWED_SHOT_TYPES.includes(beat.shotType as AllowedShotType)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: `shotType "${beat.shotType}" must be one of ${ALLOWED_SHOT_TYPES.join(', ')}`,
      });
    }
    if (
      (beat.shotType || '').toLowerCase() === (beat.cameraAngle || '').toLowerCase() ||
      INLINE_CONFLICTING_FRAMING_RE.test(actionPartOnly) ||
      WRITER_STYLE_PHRASES_RE.test(actionPartOnly)
    ) {
      WRITER_STYLE_PHRASES_RE.lastIndex = 0;
      INLINE_CONFLICTING_FRAMING_RE.lastIndex = 0;
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: 'Beat contains duplicate shot/angle label, conflicting framing prose, or extra style phrase',
      });
    }
    WRITER_STYLE_PHRASES_RE.lastIndex = 0;
    INLINE_CONFLICTING_FRAMING_RE.lastIndex = 0;

    if ((beat.estimatedSeconds || 0) < 1.0 && !isFullClauseText(beat.textSpan || '')) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'subsecond_nonclause_beat',
        message: `Beat ${beat.beatIndex} (${beat.estimatedSeconds}s) is under 1.0s and not a full clause`,
      });
    }
  }

  // Part 8 (5): Scene-level Verb Payoff & Actors check (only when scene has keyAction/keyActors metadata)
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const isAbs = Boolean(scene.isAbstractNarration) || isAbstractNarrationSentence(scene.narratorLine || '');
    if (isAbs) continue;
    const hasKeyActionMeta = Boolean(scene.keyAction && scene.keyAction.trim());
    const hasKeyActorsMeta = Array.isArray(scene.keyActors) && scene.keyActors.length > 0;
    if (!hasKeyActionMeta && !hasKeyActorsMeta) continue;

    const anyKeyActionBeat = scene.beats.some((b) => {
      if (!b.showsKeyAction) return false;
      const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || b.imagePrompt || '';
      if (/\blaunch/i.test(scene.keyAction || '') && !/\b(?:liftoff|lift\s*off|ascending|rising|clear\s+of\s+the\s+pad|exhaust\s+plume|roaring\s+flame|blasting\s+upward)\b/i.test(act)) {
        return false;
      }
      return true;
    });
    const anyActorsBeat = scene.beats.some((b) => {
      if (!b.showsActors) return false;
      const hasCastOrPeople =
        (Array.isArray(b.castIds) && b.castIds.length > 0) ||
        /\b(?:crew|astronauts?|pilots?|humans?|armstrong|aldrin|collins|maya)\b/i.test(
          (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || ''
        );
      return hasCastOrPeople;
    });

    if ((hasKeyActionMeta && !anyKeyActionBeat) || (hasKeyActorsMeta && !anyActorsBeat)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: scene.beats[0].beatIndex,
        code: 'missing_verb_payoff',
        message: `Scene ${scene.index} must tag and visually depict both keyAction (${scene.keyAction || 'action'}) and keyActors (${(scene.keyActors || []).join(', ') || 'actors'})`,
      });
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
              `- [${c.id}] ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}) | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
          )
          .join('\n')
      : 'No named characters; focus on setting, objects, and atmosphere.';

  const propsSummary =
    Array.isArray(bible.props) && bible.props.length > 0
      ? bible.props
          .map(
            (p) =>
              `- [${p.id}] ${p.name} (enters Scene ${p.firstSceneIndex || 1}) | ext: ${p.exteriorLock || p.shortLock}${p.interiorLock ? ` | int: ${p.interiorLock}` : ''}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`
          )
          .join('\n')
      : 'Use concrete named story props consistently across beats.';

  const locationSummary =
    bible.locations.length > 0
      ? bible.locations
          .map(
            (l) =>
              `- [${l.id}] ${l.name}: ${l.visualLock}${l.interiorLock ? ` (int: ${l.interiorLock})` : ''}${l.exteriorLock ? ` (ext: ${l.exteriorLock})` : ''}`
          )
          .join('\n')
      : 'Ground environment naturally in the story.';

  const effectLadderSummary =
    Array.isArray(bible.effectLadder) && bible.effectLadder.length > 0
      ? bible.effectLadder.map((e) => `  Level ${e.level}: ${e.description}`).join('\n')
      : '';

  const sceneConstraintsBlock = batchScenes
    .map((sc) => {
      const ceiling = bible.sceneEffectLevels?.find((s) => s.sceneIndex === sc.index)?.maxLevel;
      const colorCue = bible.colorScript?.find((c) => c.sceneIndex === sc.index);
      const sceneWhereabouts = (bible.whereabouts || []).filter((w) => w.sceneIndex === sc.index);
      const beatLines = sc.beats
        .map((b, idx) => {
          const nextBeatSpan = sc.beats[idx + 1]?.textSpan;
          return `  Beat ${b.beatIndex} (${isVideo ? `${targetClipSec}s` : `${b.estimatedSeconds}s`}): "${b.textSpan}"${nextBeatSpan ? ` (Next beat: "${nextBeatSpan}")` : ''}${b.shotType ? ` [Requested shot: ${b.shotType}]` : ''}`;
        })
        .join('\n');
      const headerParts = [`Scene ${sc.index} Narration: "${sc.narratorLine}"`];
      if (sc.keyAction) headerParts.push(`  Required Key Action (tag beat showsKeyAction=true): ${sc.keyAction}`);
      if (sc.keyActors && sc.keyActors.length > 0) {
        headerParts.push(`  Required Key Actors (tag beat showsActors=true, show people not just vehicle): ${sc.keyActors.join(', ')}`);
      }
      if (sc.isAbstractNarration) {
        headerParts.push(
          `  ABSTRACT NARRATION RULE: Do NOT invent new props or rooms. Reuse Bible motifs [${(bible.motifs || []).join(', ')}] in ONE location.`
        );
      }
      if (sceneWhereabouts.length > 0) {
        headerParts.push(
          `  Whereabouts: ${sceneWhereabouts.map((w) => `${w.castName || w.castId} -> ${w.place} (${w.insideOutside}, ${w.suited})`).join('; ')}`
        );
      }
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
For EVERY beat write imagePrompt as clean action sentence(s) ONLY (system appends "Details: ..." and styleTag automatically):
- shotType MUST be one of: Wide Establishing, Wide Shot, Medium Shot, Close-Up, Extreme Close-Up. Put angle ONLY in cameraAngle (lowercase).
- Set view to "exterior", "interior", or "detail" (body-part or isolated prop close-up). Follow the scene Whereabouts strictly!
- DO NOT write framing prose ("a close perspective on", "wide shot of") or style sentences ("1990s retro video game", "PS1 era graphics") inside imagePrompt.
- VERB PAYOFF: At least one beat per scene must depict the scene Required Key Action actually happening (set showsKeyAction=true) and show Required Key Actors as people (set showsActors=true).
- SETUP BEFORE PAYOFF: When Beat N spotlights, lights, opens, or focuses on a prop, that prop MUST appear inside Beat N-1's visible space (visibleIds + scene) first!
- CAUSE & EFFECT + LEDGER: Fill castIds, locationId, visibleIds, states, and actorState. Never invent explosions or off-palette hues.
- Positive visuals only: NEVER write "no ships", "without people", "nothing", or "not visible".`;

  const prompt = `Write complete, copy-paste-ready visual prompts for these scenes while preserving strict continuity, whereabouts accuracy, and verb payoff.

WORLD STYLE & CRAFT RULES:
- Style Family: ${bible.styleFamily}
- Art Style: ${bible.worldStyle}
- Style Tag (placed ONCE at prompt end automatically by system; do not write inside imagePrompt): ${styleTag}
- Craft: ${craftCue}
- Color Palette: ${bible.colorPalette}
${bible.paletteAccents && bible.paletteAccents.length > 0 ? `- Allowed Accents: ${bible.paletteAccents.map((a) => `${a.element}: ${a.colors}`).join('; ')}` : ''}
- Base Lighting: ${bible.lighting}
${bible.era ? `- Era Context: ${bible.era}` : ''}
${bible.payoffImage ? `- Climax Payoff Target (for the final beat of the story): ${bible.payoffImage}` : ''}
${bible.styleFamily === 'minimalist_flat' || bible.styleFamily === 'illustration_2d' ? '- IMPORTANT: Never inject photoreal camera jargon (no 24mm, 85mm, bokeh, shallow depth of field, skin pores, or Kelvin numbers).' : ''}
${req.openingHookPriority ? '- OPENING HOOK PRIORITY: Scene 1 Beat 1 must deliver the boldest, highest-curiosity visual frame of the entire batch.' : ''}

CAST (follow Whereabouts strictly; NEVER show a character before their firstSceneIndex or narrated arrival):
${castSummary}
${bible.threat ? `Threat/Hazard: ${bible.threat}\n` : ''}
PROPS SHEET (use exact real-world silhouettes; never call curved objects blocky/rectangular/prismatic/jagged):
${propsSummary}
${bible.motifs && bible.motifs.length > 0 ? `\nRECURRING MOTIFS (use ONLY these for abstract narration scenes): ${bible.motifs.join(', ')}\n` : ''}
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
- Write full natural action sentences, never clipped fragments, never placeholder phrases ("represents", "an object"), and NEVER copy 5+ words straight from the spoken narration line.
- Vary shotType and cameraAngle between adjacent beats in the same scene so no two consecutive beats look identical.
- If view is "detail" (boots/gloves/face close-up), describe ONLY that detail, never full-body blocking.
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
          sceneNarration: planned.narratorLine,
          isFinalStoryBeat,
          isAbstractNarration: planned.isAbstractNarration,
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
                sceneNarration: planned.narratorLine,
                isFinalStoryBeat:
                  Boolean(totalPlannedScenes) &&
                  planned.index === totalPlannedScenes &&
                  rep.index === planned.beats.length - 1,
                isAbstractNarration: planned.isAbstractNarration,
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
      ...(planned.keyAction ? { keyAction: planned.keyAction } : {}),
      ...(planned.keyActors && planned.keyActors.length > 0 ? { keyActors: planned.keyActors } : {}),
      ...(planned.isAbstractNarration ? { isAbstractNarration: true } : {}),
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
    .map(
      (c) =>
        `- [${c.id}] ${c.name} | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
    )
    .join('\n');
  const propsSummary = (bible.props || [])
    .map(
      (p) =>
        `- [${p.id}] ${p.name} | ext: ${p.exteriorLock || p.shortLock}${p.interiorLock ? ` | int: ${p.interiorLock}` : ''}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`
    )
    .join('\n');
  const locationSummary = bible.locations.map((l) => `- [${l.id}] ${l.name}: ${l.visualLock}`).join('\n');

  const repairPrompt = `Repair ONLY the flagged storyboard beats below to eliminate all listed continuity, whereabouts, verb-payoff, motif, palette, silhouette, and effect-ceiling errors.

STORY BIBLE LEDGER:
- Style Family: ${bible.styleFamily}
- World Style: ${bible.worldStyle}
- Palette: ${bible.colorPalette}
${bible.paletteAccents?.length ? `- Allowed Accents: ${bible.paletteAccents.map((a) => `${a.element}: ${a.colors}`).join('; ')}` : ''}
- Spatial Map: ${bible.spatialMap || ''}
- Cast:\n${castSummary || 'None'}
- Props:\n${propsSummary || 'None'}
${bible.motifs?.length ? `- Motifs (for abstract narration): ${bible.motifs.join(', ')}` : ''}
- Locations:\n${locationSummary || 'None'}

REPAIR RULES:
- Action sentence(s) ONLY inside imagePrompt (system generates "Details:" and appends styleTag once).
- Set view ("exterior", "interior", or "detail"), shotType (Wide Establishing / Wide Shot / Medium Shot / Close-Up / Extreme Close-Up), and lowercase cameraAngle.
- Follow Whereabouts strictly (never put an inside character outside; never put exterior landing legs inside an interior beat).
- If flagged for missing verb payoff or actors, set showsKeyAction=true and/or showsActors=true and visually show the action and people.
- Never use placeholder wording ("represents", "an object") or blocky/rectangular/prismatic/jagged on curved props.
- Stay strictly within Max Effect Level, Color Script forbidden hues, and allowed palette accents.
- Populate updated locationId, view, castIds, visibleIds, states, actorState, showsKeyAction, showsActors, and imagePrompt for each repaired beat.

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
            sceneNarration: sc.narratorLine,
            isFinalStoryBeat: sc.index === totalScenes && bIdx === sc.beats.length - 1,
            isAbstractNarration: sc.isAbstractNarration,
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
    bible = await ensureMissingBibleLocations(
      bible,
      plannedScenes,
      req,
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
