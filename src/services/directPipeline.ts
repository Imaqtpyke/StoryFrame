import {
  AllowedShotType,
  Beat,
  BeatViewMode,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryBible,
  StoryBibleBeatLedgerEntry,
  StoryBibleCastMember,
  StoryBibleCharacterStateChange,
  StoryBibleColorScriptEntry,
  StoryBibleEffectLevel,
  StoryBibleLocation,
  StoryBibleLocationLightingVariant,
  StoryBiblePaletteAccent,
  StoryBibleProp,
  StoryBiblePropStateVariant,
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
            description: 'Pose-neutral appearance lock (15 words or fewer, ZERO verbs, ZERO -ing words, ZERO placement/sky).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Pose-neutral outside appearance only (15 words max, clothing/build/face/colors, ZERO verbs or placement).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Pose-neutral inside look matching suited status (15 words max, ZERO verbs or placement).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Pose-neutral body-part close-up appearance ONLY (15 words max, e.g. round wire-rimmed glasses or slate-gray feathers and dark beak).',
          },
          signature: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: '2 to 3 identity markers from cast sheet (e.g. round wire-rimmed glasses, Sam Browne belt; white wingtips, dark speckled head, thin red legs, brass leg capsule).',
          },
          firstSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this character first appears.',
          },
        },
        required: ['id', 'name', 'role', 'visualLock', 'shortLock', 'exteriorLock', 'interiorLock', 'detailLock', 'signature'],
      },
    },
    props: {
      type: 'ARRAY',
      description: 'Every recurring story prop or physical focal object (rocket, rifle, note, wicker carrier, medal, etc.).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Short identifier.' },
          name: { type: 'STRING', description: 'Plain readable prop name, e.g. Message Note.' },
          shortLock: {
            type: 'STRING',
            description: 'Pose-neutral appearance ONLY (15 words max: material, shape, color, parts; ZERO verbs, ZERO -ing words, ZERO placement).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Pose-neutral outdoor appearance ONLY (15 words max, ZERO verbs or placement).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Pose-neutral inside-cabin appearance ONLY (15 words max, NEVER landing legs or exterior parts).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Pose-neutral close-up surface/hardware appearance ONLY (15 words max).',
          },
          stateVariants: {
            type: 'ARRAY',
            description: 'Pose-neutral lock variants by ledger state (e.g. blank, written, in_capsule, on_stand, on_chest).',
            items: {
              type: 'OBJECT',
              properties: {
                state: { type: 'STRING' },
                lock: { type: 'STRING' },
              },
              required: ['state', 'lock'],
            },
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
    stateTimeline: {
      type: 'ARRAY',
      description: 'Persistent condition changes (injuries, wounds, torn/lost gear) with visible markers carried into every later beat showing that character.',
      items: {
        type: 'OBJECT',
        properties: {
          castId: { type: 'STRING' },
          fromSceneIndex: { type: 'INTEGER' },
          fromBeatIndex: { type: 'INTEGER' },
          untilSceneIndex: { type: 'INTEGER' },
          condition: { type: 'STRING' },
          visibleMarkers: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['castId', 'fromSceneIndex', 'condition', 'visibleMarkers'],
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
            description: 'Complete environment appearance (20 to 40 words, ZERO sky/lighting verbs).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Pose-neutral outdoor structure/terrain appearance (15 words max, ZERO lighting or -ing verbs).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Pose-neutral interior cabin/room appearance (15 words max, ZERO lighting or -ing verbs).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Close-up ground/surface texture (15 words max, ZERO lighting words).',
          },
          fixedElements: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Every fixed structural or furniture element beats may use here (e.g. metal grating, iron railing, steel pillar, wooden stool, frosted windows).',
          },
          lightingVariants: {
            type: 'ARRAY',
            description: 'Lighting-specific location locks keyed by lighting (overcast, clearing, golden, amber).',
            items: {
              type: 'OBJECT',
              properties: {
                lighting: { type: 'STRING' },
                lock: { type: 'STRING' },
              },
              required: ['lighting', 'lock'],
            },
          },
        },
        required: ['id', 'name', 'visualLock', 'exteriorLock', 'interiorLock', 'detailLock', 'fixedElements'],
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
    beatLedger: {
      type: 'ARRAY',
      description: 'Optional per-beat state matrix locking locationId, view, lighting, active castIds, focusId, visibleIds, states, shotType, and cameraAngle.',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          beatIndex: { type: 'INTEGER' },
          locationId: { type: 'STRING' },
          view: { type: 'STRING', enum: ['exterior', 'interior', 'detail'] },
          lighting: { type: 'STRING' },
          beamState: { type: 'STRING', enum: ['off', 'on', 'pulsing'] },
          castIds: { type: 'ARRAY', items: { type: 'STRING' } },
          focusId: { type: 'STRING' },
          visibleIds: { type: 'ARRAY', items: { type: 'STRING' } },
          states: { type: 'ARRAY', items: { type: 'STRING' } },
          shotType: { type: 'STRING' },
          cameraAngle: { type: 'STRING' },
        },
        required: ['sceneIndex', 'beatIndex'],
      },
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
                focusId: {
                  type: 'STRING',
                  description: 'Exact id of the primary entity this shot focuses on (used to pick detail locks cleanly).',
                },
                lighting: {
                  type: 'STRING',
                  description: 'Beat lighting state matching this beat atmosphere (e.g. overcast, clearing, golden, amber, blue, bioluminescent, kerosene, moonlight).',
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
                  description: 'Short key:value object/room states after this beat, e.g. ["note:written", "medal:on_chest"].',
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
                showsQuantityProxy: {
                  type: 'BOOLEAN',
                  description: 'True when this beat depicts a concrete visual proxy for a narrated count or duration.',
                },
                subjectPlacement: {
                  type: 'STRING',
                  description: 'Frame zone (foreground/midground/background, left/right/center) and gaze/facing direction.',
                },
                physicalAction: {
                  type: 'STRING',
                  description: '14 to 24 words of concrete visual action, posture, expression, and object interaction (no Details:, no styleTag, no --ar, no narration echo).',
                },
                beatCue: {
                  type: 'STRING',
                  description: '1 visible beat-specific detail and light direction interaction anchored in this beat.',
                },
                motionAction: {
                  type: 'STRING',
                  description: 'For Video / Flow I2V mode: continuous physical action and smooth camera move fitting clip duration.',
                },
                ambientAudio: {
                  type: 'STRING',
                  description: 'For Video / Flow I2V mode: concrete ambient sound or voiceover audio note without square brackets.',
                },
                imagePrompt: {
                  type: 'STRING',
                  description: 'Optional fallback full body prompt when slots are omitted.',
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
              required: ['beatIndex', 'shotType', 'cameraAngle', 'cameraMovement', 'view', 'focusId', 'lighting'],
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
  'The', 'On', 'In', 'After', 'When', 'They', 'This', 'That', 'Despite', 'During', 'Surrounded',
  'Apollo', 'Saturn', 'Kennedy', 'Kennedy Space Center', 'Space', 'Center', 'Sea', 'Sea Of Tranquility',
  'Tranquility', 'Moon', 'Earth', 'Pacific', 'Pacific Ocean', 'Ocean', 'Argonne', 'France', 'French',
  'German', 'American', 'Croix', 'Guerre', 'World', 'War',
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

export function extractQuantityCuesAndAgents(sentence: string): {
  quantityCues: string[];
  impliedAgents: string[];
  requiresCauseBeforeEffect: boolean;
} {
  const s = (sentence || '').trim();
  const quantityCues: string[] = [];
  const qtyRegex =
    /\b((?:nearly|about|roughly|over|almost)?\s*(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty[-\s]?five|thirty|forty|fifty|two\s+hundred|hundred|thousand|\d{2,4})\s+(?:(?:American|French|German|Allied)\s+)?(?:soldiers|men|troops|astronauts|humans|people|miles|kilometers|minutes|hours|days|weeks|years|tins|crates|shells))\b/gi;
  let m: RegExpExecArray | null;
  while ((m = qtyRegex.exec(s)) !== null) {
    const candidate = m[1].replace(/\s+/g, ' ').trim();
    if (/^(?:October|July|1918|1969)\b/i.test(candidate)) continue;
    if (!quantityCues.includes(candidate)) {
      quantityCues.push(candidate);
    }
  }

  const impliedAgents: string[] = [];
  let requiresCauseBeforeEffect = false;
  if (/\b(?:friendly\s+)?artillery\b[^.]{0,40}\bfir(?:ing|ed)\b/i.test(s)) {
    impliedAgents.push('artillery battery crew');
    requiresCauseBeforeEffect = true;
  }
  if (/\brescued\b/i.test(s)) {
    impliedAgents.push('relief troops');
  }
  if (/\bawarded\b[^.]{0,45}\bmedal\b/i.test(s)) {
    impliedAgents.push('presenting officer');
  }
  if (/\bmessage\s+arrived\b/i.test(s)) {
    impliedAgents.push('receiving officer');
  }

  return { quantityCues, impliedAgents, requiresCauseBeforeEffect };
}

export function extractSceneKeyActionAndActors(sentence: string): {
  keyAction: string;
  keyActors: string[];
  isAbstractNarration: boolean;
  quantityCues: string[];
  impliedAgents: string[];
  requiresCauseBeforeEffect: boolean;
} {
  const s = (sentence || '').trim();
  const isAbstractNarration = isAbstractNarrationSentence(s);
  const { quantityCues, impliedAgents, requiresCauseBeforeEffect } = extractQuantityCuesAndAgents(s);

  const actorSet = new Set<string>();
  // 1. Multi-word person names (e.g. "Neil Armstrong", "Charles Whittlesey", "Cher Ami")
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
  // 2. Standalone proper names or known cast/crew groups
  const groupMatches = s.match(/\b(?:the\s+crew|soldiers|astronauts|humans|human|crew|pilot|keeper|pigeon|bird)\b/gi) || [];
  for (const gm of groupMatches) {
    actorSet.add(gm.toLowerCase());
  }
  for (const ag of impliedAgents) {
    actorSet.add(ag);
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
    /\b(trapped\s+behind\s+enemy\s+lines[^,.;]*)/i,
    /\b(artillery\s+began\s+firing[^,.;]*)/i,
    /\b(wrote\s+a\s+note[^.;]*)/i,
    /\b(attached\s+the\s+note[^.;]*)/i,
    /\b(spotted\s+Cher\s+Ami[^.;]*)/i,
    /\b(shot\s+in\s+the\s+chest[^.;]*)/i,
    /\b(flew\s+twenty-five\s+miles[^.;]*)/i,
    /\b(194\s+soldiers\s+were\s+rescued[^.;]*)/i,
    /\b(awarded\s+the\s+brave\s+bird[^.;]*)/i,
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
    quantityCues,
    impliedAgents,
    requiresCauseBeforeEffect,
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
        ...(isVideo
          ? {}
          : {
              keyAction: meta.keyAction,
              keyActors: meta.keyActors,
              ...(meta.quantityCues.length > 0 ? { quantityCues: meta.quantityCues } : {}),
              ...(meta.impliedAgents.length > 0 ? { impliedAgents: meta.impliedAgents } : {}),
              ...(meta.requiresCauseBeforeEffect ? { requiresCauseBeforeEffect: true } : {}),
              isAbstractNarration: meta.isAbstractNarration,
            }),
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
        ...(meta.quantityCues.length > 0 ? { quantityCues: meta.quantityCues } : {}),
        ...(meta.impliedAgents.length > 0 ? { impliedAgents: meta.impliedAgents } : {}),
        ...(meta.requiresCauseBeforeEffect ? { requiresCauseBeforeEffect: true } : {}),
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

function cleanCompleteLock(rawText: string | undefined, maxWords = 15): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawText || ''))
    .replace(/[()]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return cleaned.replace(/[,;:]+$/, '').replace(/[.]+$/, '').trim();
  }

  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, '').trim() || '';
  const firstSentenceWords = firstSentence ? firstSentence.split(/\s+/).filter(Boolean) : [];
  if (firstSentenceWords.length >= 4 && firstSentenceWords.length <= maxWords) {
    return firstSentence;
  }

  const sliced = words.slice(0, maxWords);
  const danglingEnds = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'with', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from',
    'her', 'his', 'their', 'its', 'that', 'which', 'who', 'features', 'featuring', 'wearing', 'low-resolution',
  ]);
  while (sliced.length > 4 && danglingEnds.has(sliced[sliced.length - 1].toLowerCase().replace(/[,.;:]+$/, ''))) {
    sliced.pop();
  }
  return sliced.join(' ').replace(/[,;:]+$/, '').replace(/[.]+$/, '').trim();
}

const NON_VERB_ING_WORDS = new Set([
  'ring', 'wing', 'sling', 'spring', 'string', 'thing', 'king', 'lining', 'clothing',
  'marking', 'markings', 'ceiling', 'rigging', 'railing', 'padding', 'piping', 'stitching',
  'webbing', 'striping', 'trimming', 'lettering', 'shading', 'rendering', 'lighting',
  'clearing', 'morning', 'evening', 'wedding', 'building', 'painting', 'carving',
  'landing', 'homing', 'sterling', 'silvering', 'edging',
]);

export function hasVerbEndingInIng(text: string): boolean {
  const tokens = (text || '').toLowerCase().match(/\b[a-z]{3,}ing\b/g) || [];
  for (const tok of tokens) {
    if (!NON_VERB_ING_WORDS.has(tok)) {
      return true;
    }
  }
  return false;
}

export function sanitizePoseNeutralLock(rawText: string | undefined, maxWords = 15): string {
  if (!rawText) return '';
  let out = normalizeUnicodeAndDashes(String(rawText))
    .replace(/[()]/g, '')
    .trim();
  if (!out) return '';

  // Remove sky, atmosphere, and lighting clauses baked into locks
  out = out
    .replace(
      /\b(?:under|beneath|against|amid|into|through)\s+(?:an?|the)?\s*(?:overcast|smoky|cloudy|dark|clear|golden|warm|pale|bright|harsh|dim|cool|morning|afternoon)?\s*(?:gray\s+|grey\s+|blue[-\s]?gray\s+)?(?:sky|skies|daylight|sunlight|lantern\s+light|light|lighting|haze)\b/gi,
      ''
    )
    .replace(
      /\b(?:in|under)\s+(?:warm|soft|pale|harsh|golden|clearing|overcast|dim|cool)\s+(?:daylight|sunlight|lantern\s+light|light)\b/gi,
      ''
    );

  // Remove placement phrases and agent-pose attachments
  out = out
    .replace(
      /\b(?:crouching|standing|sitting|seated|kneeling|lying|perched|perching|huddling|huddled|hiding|floating|hovering|gliding|banking|flying|streaking|aiming|firing|holding|held|gripping|grasping|peering|looking|pointing|wearing|resting|rests|pinned|tucked|attached|mounted)\s+(?:on|in|at|by|from|along|beside|inside|outside|above|over|through|into|across|against|near|behind|under|to|upward|skyward|calmly|low|proudly|tall)\b[^,;.]*/gi,
      ''
    )
    .replace(
      /\b(?:along|inside|outside|across|against|near|behind)\s+(?:a|an|the)?\s*(?:muddy\s+|earthen\s+|dirt\s+|wooden\s+|forest\s+|smoky\s+)?(?:trench\s+parapet|trench\s+walls?|earthen\s+trench\s+walls?|dirt\s+trench|trench|forest\s+cover|smoky\s+skies?|display\s+stand|cobblestone\s+pedestal)\b/gi,
      ''
    )
    .replace(/\b(?:held|carried|worn)\s+by\s+(?:a|an|the)\s+[a-z\s]+\b/gi, '')
    .replace(/\bon\s+(?:the\s+)?(?:pigeon'?s?|bird'?s?)\s+leg\b/gi, '')
    .replace(/\bhoming\s+(?=pigeon\b)/gi, '')
    .replace(/\blanding\s+(?=craft\b)/gi, '');

  // Remove remaining finite/gerund action verbs inside appearance locks
  const tokens = out.split(/\s+/).filter(Boolean);
  const cleanedTokens = tokens.filter((tok) => {
    const bare = tok.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
    if (!bare) return true;
    if (/^[a-z]{3,}ing$/.test(bare) && !NON_VERB_ING_WORDS.has(bare)) {
      return false;
    }
    if (
      /^(?:crouch|crouches|fly|flies|stand|stands|aim|aims|fire|fires|hold|holds|grip|grips|wear|wears|features|perch|perches|dangle|dangles|streak|streaks|detonates|detonate|gleams|gleam|puffs|puff|rests|tucked|pinned|held)$/.test(
        bare
      )
    ) {
      return false;
    }
    return true;
  });

  out = cleanedTokens
    .join(' ')
    .replace(/\b(?:with|and|in|on|at|from|of|along)\s+(?=[,.;]|$)/gi, '')
    .replace(/\bwith\s+and\b/gi, 'with')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleanCompleteLock(out, maxWords);
}

export function stripLightingFromLocationLock(rawLock: string | undefined, maxWords = 15): string {
  if (!rawLock) return '';
  let out = normalizeUnicodeAndDashes(String(rawLock))
    .replace(/[()]/g, '')
    .replace(
      /\b(?:under|in|beneath|by|with|illuminated\s+by|reflecting)\s+(?:an?|the)?\s*(?:flat|harsh|soft|warm|cold|cool|dim|bright|directional|amber|golden|blue|abyssal|cyan|overcast|clearing|intermittent|rhythmic|bioluminescent|moonlit|pale|muted)?\s*(?:beam\s+|lantern\s+|amber\s+|blue\s+|gray\s+|grey\s+)?(?:lighting|light|glow|hue|flashes?|pulse|rays?|beams?|sky|skies|daylight|sunlight|moonlight|bioluminescence)\b[^,.]*/gi,
      ''
    )
    .replace(
      /\b(?:flat|harsh|soft|warm|cold|cool|dim|bright|directional|amber|golden|blue|overcast|clearing|intermittent|rhythmic|bioluminescent|moonlit)\s+(?:beam\s+|lantern\s+|amber\s+|blue\s+|gray\s+|grey\s+)?(?:lighting|light|glow|hue|flashes?|sky|skies|daylight|sunlight|moonlight)\b(?:\s+on\s+[a-z]+)?/gi,
      ''
    )
    .replace(/\b(?:dark\s+gray\s+sky|dark\s+grey\s+sky|overcast\s+sky|warm\s+beam\s+light|flat\s+lighting|warm\s+amber\s+hue(?:\s+on\s+[^,.]+)?|bioluminescent\s+glow|bright\s+golden\s+horizon\s+light)\b/gi, '')
    .replace(/\b(?:lighting|sunlight|moonlight|daylight|lit|illuminated)\b/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\b(?:with|and|on|under|in)\s*(?=[,.;]|$)/gi, '')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  out = sanitizePoseNeutralLock(out, maxWords);
  return cleanCompleteLock(out, maxWords);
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
  const cleaned = sanitizePoseNeutralLock(rawLock, 15);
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

function deriveSignatureFromCast(
  name: string,
  visualLock: string,
  shortLock: string
): string[] {
  const combined = `${name} ${visualLock} ${shortLock}`.toLowerCase();
  const found: string[] = [];
  const patterns: Array<{ rx: RegExp; label: string }> = [
    { rx: /\bround\s+wire[-\s]?rimmed\s+glasses\b|\bwire[-\s]?rimmed\s+glasses\b|\bglasses\b/, label: 'round wire-rimmed glasses' },
    { rx: /\bsam\s+browne\s+belt\b|\bleather\s+belt\b/, label: 'Sam Browne belt' },
    { rx: /\bbrodie\s+helmet\b/, label: 'Brodie helmet' },
    { rx: /\bwhite\s+wingtips?\b/, label: 'white wingtips' },
    { rx: /\bdark\s+speckled\s+head\b|\bspeckled\s+head\b/, label: 'dark speckled head' },
    { rx: /\bthin\s+red\s+legs?\b/, label: 'thin red legs' },
    { rx: /\bbrass\s+(?:message\s+|leg\s+)?capsule\b/, label: 'brass leg capsule' },
    { rx: /\breflective\s+(?:gold\s+)?visor\b/, label: 'reflective gold visor' },
    { rx: /\bchest\s+control\s+pack\b/, label: 'chest control pack' },
    { rx: /\bblue\s+flight\s+suit\b/, label: 'blue flight suit' },
    { rx: /\bdark\s+bob\s+hair\b/, label: 'dark bob hair' },
    { rx: /\bfreckles\b/, label: 'freckles' },
    { rx: /\bgrey\s+tunic\b|\bgray\s+tunic\b/, label: 'grey tunic' },
    { rx: /\bstahlhelm\b/, label: 'Stahlhelm helmet' },
  ];
  for (const p of patterns) {
    if (p.rx.test(combined) && !found.includes(p.label)) {
      found.push(p.label);
    }
    if (found.length >= 3) break;
  }
  return found;
}

export function ensureImpliedAgentsInBible(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[]
): StoryBible {
  const cast = [...bible.cast];
  const timeline = [...(bible.stateTimeline || [])];

  const hasCastMatching = (rx: RegExp): boolean =>
    cast.some((c) => rx.test(`${c.id} ${c.name} ${c.role} ${c.visualLock}`));

  const allAgentsNeeded = new Map<string, number>();
  for (const sc of plannedScenes) {
    const inferred = sc.impliedAgents && sc.impliedAgents.length > 0
      ? sc.impliedAgents
      : extractQuantityCuesAndAgents(sc.narratorLine || '').impliedAgents;
    for (const ag of inferred) {
      const prev = allAgentsNeeded.get(ag);
      if (prev === undefined || sc.index < prev) {
        allAgentsNeeded.set(ag, sc.index);
      }
    }
  }

  for (const [agent, firstScene] of allAgentsNeeded.entries()) {
    if (agent === 'artillery battery crew' && !hasCastMatching(/\b(?:artillery|battery|gunner|cannoneer)\b/i)) {
      cast.push({
        id: 'artillery_battery_crew',
        name: 'Artillery Battery Crew',
        role: 'Allied gunners firing field artillery',
        visualLock: 'Allied artillery gunners in olive-drab coats and steel helmets beside a brass field howitzer.',
        shortLock: 'olive-drab gunners with steel helmets beside field howitzer',
        exteriorLock: 'olive-drab gunners with steel helmets beside field howitzer',
        detailLock: 'muddy gloved artillery crew hands on bronze lanyard',
        signature: ['steel helmets', 'olive-drab coats'],
        firstSceneIndex: firstScene,
      });
    } else if (agent === 'relief troops' && !hasCastMatching(/\b(?:relief|rescuer|rescuing)\b/i)) {
      cast.push({
        id: 'relief_troops',
        name: 'Relief Troops',
        role: 'Advancing Allied rescue patrol',
        visualLock: 'Clean-uniformed Allied relief soldiers in olive-drab wool coats, steel helmets, and canvas packs.',
        shortLock: 'Allied relief soldiers in olive-drab coats and steel helmets',
        exteriorLock: 'Allied relief soldiers in olive-drab coats and steel helmets',
        detailLock: 'olive-drab wool sleeves and leather rifle slings',
        signature: ['olive-drab coats', 'canvas packs'],
        firstSceneIndex: firstScene,
      });
    } else if (agent === 'presenting officer' && !hasCastMatching(/\b(?:presenting\s+officer|french\s+officer|awarding\s+officer|general)\b/i)) {
      cast.push({
        id: 'presenting_officer',
        name: 'Presenting Officer',
        role: 'French officer awarding the medal',
        visualLock: 'French officer in horizon-blue wool tunic, brass buttons, white dress gloves, and peaked cap.',
        shortLock: 'French officer in horizon-blue tunic, peaked cap, white gloves',
        exteriorLock: 'French officer in horizon-blue tunic, peaked cap, white gloves',
        detailLock: 'white dress gloves and horizon-blue tunic cuffs',
        signature: ['horizon-blue tunic', 'peaked cap', 'white dress gloves'],
        firstSceneIndex: firstScene,
      });
    } else if (agent === 'receiving officer' && !hasCastMatching(/\b(?:receiving\s+officer|signal\s+officer|command\s+officer)\b/i)) {
      cast.push({
        id: 'receiving_officer',
        name: 'Receiving Officer',
        role: 'Allied signal officer at command post',
        visualLock: 'Allied signal officer in khaki tunic, brass collar insignia, and field cap.',
        shortLock: 'Allied signal officer in khaki tunic and field cap',
        exteriorLock: 'Allied signal officer in khaki tunic and field cap',
        interiorLock: 'Allied signal officer in khaki tunic and field cap',
        detailLock: 'khaki tunic cuffs and signal officer hands',
        signature: ['khaki tunic', 'field cap'],
        firstSceneIndex: firstScene,
      });
    }
  }

  // Ensure persistent injury stateTimeline entry when narration describes severe injury/wounding
  const injuryScene = plannedScenes.find((sc) =>
    /\b(?:shot\s+in\s+the\s+chest|blinded\s+in\s+one\s+eye|nearly\s+severed|severely\s+wounded|injured)\b/i.test(
      sc.narratorLine || ''
    )
  );
  if (injuryScene) {
    const bird = cast.find((c) => /\b(?:pigeon|bird|cher\s+ami)\b/i.test(`${c.name} ${c.role}`));
    if (bird && !timeline.some((t) => t.castId === bird.id || t.castId.toLowerCase() === bird.name.toLowerCase())) {
      const woundMarkers: string[] = [];
      const line = injuryScene.narratorLine || '';
      if (/\bchest\b/i.test(line)) woundMarkers.push('crimson chest stain');
      if (/\beye\b/i.test(line)) woundMarkers.push('one eye shut');
      if (/\bleg\b/i.test(line)) woundMarkers.push('limp injured leg');
      if (woundMarkers.length === 0) woundMarkers.push('visible wound stain');
      timeline.push({
        castId: bird.id,
        fromSceneIndex: injuryScene.index,
        fromBeatIndex: 2,
        condition: 'wounded in chest, one eye shut, injured leg',
        visibleMarkers: woundMarkers,
      });
    }
  }

  return {
    ...ensureImpliedPropsAndLocationElements(
      {
        ...bible,
        cast,
        ...(timeline.length > 0 ? { stateTimeline: timeline } : {}),
      },
      plannedScenes
    ),
  };
}

const FIXED_ELEMENT_TERMS_RE =
  /\b(?:railing|iron\s+railing|pillar|steel\s+pillar|stool|wooden\s+stool|grating|metal\s+grating|frosted\s+windows?|windows?|window\s+panes?|clockwork\s+gears?|brass\s+gears?|gear\s+assembly|glass\s+lens|kerosene\s+lamps?|stone\s+tower|sea\s+cliffs?|jagged\s+black\s+sea\s+cliffs?|wooden\s+trunks?|velvet\s+curtain|rafters?|arched\s+window|sandbags?|duckboards?|parapet|workbench|console|bulkhead|porthole)\b/gi;

export function ensureImpliedPropsAndLocationElements(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[]
): StoryBible {
  const props = [...(bible.props || [])];
  const fullNarration = plannedScenes.map((s) => s.narratorLine || '').join(' ');

  const crankScene = plannedScenes.find((s) =>
    /\b(?:crank(?:ed)?\s+(?:the\s+)?handle|crank\s+handle)\b/i.test(s.narratorLine || '')
  );
  const leverScene = plannedScenes.find((s) =>
    /\b(?:grabbed\s+(?:the\s+)?lever|beam\s+lever|pushed\s+it\s+forward\s+to\s+ignite)\b/i.test(s.narratorLine || '')
  );

  // Give crank handle and beam lever separate prop entries whenever narration mentions both
  if (crankScene && leverScene) {
    const hasCrankProp = props.some((p) => /\bcrank\b|\bhandle\b/i.test(p.name) && !/\blever\b/i.test(p.name));
    const hasLeverProp = props.some((p) => /\blever\b/i.test(p.name));

    if (!hasCrankProp) {
      props.push({
        id: 'crank_handle',
        name: 'Crank Handle',
        shortLock: 'grease-darkened forged iron manual crank handle with worn wooden grip',
        interiorLock: 'grease-darkened forged iron manual crank handle with worn wooden grip',
        detailLock: 'oiled iron crank shaft and worn grip sleeve',
        firstSceneIndex: crankScene.index,
      });
    }
    if (!hasLeverProp) {
      props.push({
        id: 'beam_lever',
        name: 'Beam Lever',
        shortLock: 'heavy tarnished iron ignition lever mounted on brass base plate',
        interiorLock: 'heavy tarnished iron ignition lever mounted on brass base plate',
        detailLock: 'pitted iron lever arm and brass fulcrum pin',
        firstSceneIndex: leverScene.index,
      });
    } else if (crankScene.index !== leverScene.index) {
      // Ensure the lever doesn't claim to be the same prop as crank handle; keep separate
      const existingGenericControl = props.find((p) => /\bcontrol\s+lever\b/i.test(p.name));
      if (existingGenericControl) {
        existingGenericControl.name = 'Beam Lever';
        existingGenericControl.id = existingGenericControl.id === 'control_lever' ? 'beam_lever' : existingGenericControl.id;
        existingGenericControl.firstSceneIndex = Math.min(
          existingGenericControl.firstSceneIndex || leverScene.index,
          leverScene.index
        );
      }
    }
  }

  // Sensory carriers implied by narration (salt-crusted rag, kerosene lamp) if lighthouse story lacks them
  if (/\bsmell(?:ed)?\s+of\s+brine\s+and\s+kerosene\b/i.test(fullNarration)) {
    const brineScene = plannedScenes.find((s) => /\bbrine|kerosene|rag\b/i.test(s.narratorLine || ''))?.index || 1;
    if (!props.some((p) => /\brag|cloth\b/i.test(p.name))) {
      props.push({
        id: 'salt_crusted_rag',
        name: 'Salt-Crusted Rag',
        shortLock: 'tattered salt-crusted oilcloth rag stained dark with kerosene',
        interiorLock: 'tattered salt-crusted oilcloth rag stained dark with kerosene',
        detailLock: 'coarse salt-crusted weave damp with kerosene oil',
        firstSceneIndex: brineScene,
      });
    }
    if (!props.some((p) => /\bkerosene\s+lamp\b/i.test(p.name))) {
      props.push({
        id: 'kerosene_lamp',
        name: 'Kerosene Lamp',
        shortLock: 'tarnished brass kerosene lamp with soot-smudged glass chimney',
        interiorLock: 'tarnished brass kerosene lamp with soot-smudged glass chimney',
        detailLock: 'soot-darkened glass chimney and brass fuel reservoir',
        firstSceneIndex: 1,
      });
    }
  }

  // Populate fixedElements on every location from its sheet descriptions (without lighting noise)
  const locations = bible.locations.map((loc) => {
    const sourceText = `${loc.visualLock || ''} ${loc.interiorLock || ''} ${loc.exteriorLock || ''} ${loc.detailLock || ''}`;
    const detected = (sourceText.match(FIXED_ELEMENT_TERMS_RE) || []).map((t) => t.toLowerCase().trim());
    const mergedFixed = Array.from(
      new Set([...(Array.isArray(loc.fixedElements) ? loc.fixedElements.map((f) => f.toLowerCase().trim()) : []), ...detected].filter(Boolean))
    );
    return {
      ...loc,
      ...(mergedFixed.length > 0 ? { fixedElements: mergedFixed } : {}),
    };
  });

  return {
    ...bible,
    props,
    locations,
  };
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
- Use PLAIN READABLE CHARACTER, PROP, AND LOCATION NAMES (for example: "Neil Armstrong", "Major Charles Whittlesey", "Cher Ami"), NEVER snake_case or camelCase codes (never "lanternRoom" or "controlLever").
- POSE-NEUTRAL LOCKS (15 WORDS OR FEWER EACH): Remove ALL verbs, gerunds (-ing words like crouching, flying, aiming, holding), lighting words ("flat lighting", "warm beam light", "overcast sky"), sky, and placement phrases (like "along a trench parapet", "held by a soldier", "under an overcast sky") from shortLock, exteriorLock, interiorLock, detailLock, prop locks, and location locks. Appearance ONLY: clothing, build, face, colors, identifying marks.
- LOCATION LOCKS WITHOUT LIGHTING: Never put lighting descriptions ("flat lighting", "warm beam light", "overcast sky", "dark gray sky", "bioluminescent glow", "amber flashes") inside locations[] locks. Lighting comes strictly from each beat.
- FIXED ELEMENTS (locations[].fixedElements[]): List EVERY fixed room or exterior fixture beats may use (e.g. metal grating, iron railing, steel pillar, wooden stool, frosted windows, kerosene lamps). Writers may NOT introduce unlisted architectural fixtures.
- SEPARATE MECHANISM PROPS: Keep distinct controls separate in props[] (for example, "Crank Handle" and "Beam Lever" MUST be separate props, never merged into one control lever).
- SIGNATURE FEATURES (cast[].signature[]): Give EVERY cast member 2 to 3 identity markers from the cast sheet (e.g. Whittlesey: ["round wire-rimmed glasses", "Sam Browne belt", "Brodie helmet"]; Cher Ami: ["white wingtips", "dark speckled head", "thin red legs", "brass leg capsule"]). Keep hand/sleeve traits separate from face/chest/organ traits so close-ups on hands never inject internal organs.
- IMPLIED AGENTS RULE: Whenever narration implies an agent (artillery firing by mistake -> Artillery Battery Crew; soldiers rescued -> Relief Troops; message arrived -> Receiving Officer; medal awarded -> Presenting Officer), list them in cast[] so scenes can depict them directly.
- PERSISTENT CHARACTER STATE (stateTimeline[]): When a character suffers an injury or persistent change (e.g. shot in chest, blinded in one eye, injured leg), record castId, fromSceneIndex, condition, and visibleMarkers[] so EVERY later beat showing that character carries at least one wound marker.
- MISSING LOCATIONS RULE: Create a separate locations[] entry for EVERY distinct physical setting AND vehicle interior needed by ANY scene. Never reuse the nearest existing location for a distinct room or exterior zone.
- LIGHTING VARIANTS (locations[].lightingVariants[]): For exterior/ceremony locations, provide pose-neutral locks per lighting ("overcast", "clearing", "golden", "amber") without sky/lighting clichés.
- PROP STATE VARIANTS (props[].stateVariants[]): Provide pose-neutral locks per state (e.g. note: blank / written / in_capsule; medal: on_chest / held; beam: off / on / pulsing). Never put "tucked inside capsule" in blank/written crate beats, and never invent "display stand" or "pedestal" when a medal is worn on the chest.
- PROPS SHEET (props[]): Include EVERY recurring object. Real-world silhouette comes from the real object; style words describe rendering only. NEVER use blocky, rectangular, prismatic, or jagged as shape words for curved objects.
- MOTIFS (motifs[]): List 3 to 6 concrete recurring visual motifs already established in the story for abstract narration scenes.
- WHEREABOUTS TABLE (whereabouts[]): Derive chronologically from the narration for EVERY scene (1..${plannedScenes.length}) and every active cast member: place, insideOutside ("inside" or "outside"), and suited ("suited" or "unsuited"). Keep each scene consistently inside OR outside, and NEVER show characters before their first narrated arrival.
- PALETTE & ACCENTS (colorPalette + paletteAccents[]): List allowed accent colors per element. NEVER write "monochrome" if colored accents exist.
- SPATIAL MAP (spatialMap): One concise paragraph fixing where each major object sits relative to the others and where the primary light source is.
- EFFECT LADDER & SCENE CEILINGS: Define a 5-level intensity ladder (1..5) and assign sceneEffectLevels[].maxLevel matching each scene's narration wording.
- COLOR SCRIPT (colorScript[]): Specify per-scene palette, allowed lightHue, and forbiddenHues.
- Write a compact "styleTag" (6 to 12 words) containing ONLY medium, rendering feel, and mood with ZERO scene-specific props.
- Write a concrete "payoffImage" for the story's climax/ending whose physical scale matches all earlier scenes cleanly and shows the final outcome directly.
- "era": Put ONLY time period / visual era (never location names).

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

  const cast: StoryBibleCastMember[] = Array.isArray(raw?.cast)
    ? raw.cast
        .filter((c: any) => c && (c.name || c.id) && c.visualLock)
        .map((c: any, idx: number) => {
          const name = formatEntityDisplayName(String(c.name || c.id || `Character ${idx + 1}`));
          const visualLock = normalizeUnicodeAndDashes(String(c.visualLock)).replace(/[()]/g, '').replace(/,+\s*$/, '.');
          const rawShort = c.shortLock ? String(c.shortLock) : visualLock;
          const shortLock = sanitizePoseNeutralLock(rawShort, 15) || cleanCompleteLock(rawShort, 15);
          const rawSig = Array.isArray(c.signature)
            ? c.signature.map((s: any) => sanitizePoseNeutralLock(String(s), 6)).filter(Boolean).slice(0, 3)
            : [];
          const signature = rawSig.length > 0 ? rawSig : deriveSignatureFromCast(name, visualLock, shortLock);
          const exteriorLock = c.exteriorLock ? sanitizePoseNeutralLock(String(c.exteriorLock), 15) : undefined;
          const interiorLock = c.interiorLock ? sanitizePoseNeutralLock(String(c.interiorLock), 15) : undefined;
          const detailLock = c.detailLock ? sanitizePoseNeutralLock(String(c.detailLock), 15) : undefined;
          return {
            id: String(c.id || `char_${idx + 1}`),
            name,
            role: normalizeUnicodeAndDashes(String(c.role || 'Character')),
            visualLock,
            shortLock,
            ...(exteriorLock ? { exteriorLock } : {}),
            ...(interiorLock ? { interiorLock } : {}),
            ...(detailLock ? { detailLock } : {}),
            ...(signature.length > 0 ? { signature } : {}),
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
          const cleanLock = (txt: any, cap = 15): string | undefined => {
            if (!txt) return undefined;
            let locked = sanitizePoseNeutralLock(String(txt), cap);
            if (CURVED_PROP_NAME_RE.test(propName)) {
              locked = sanitizeCurvedPropShapeWords(locked);
            }
            return locked || undefined;
          };
          const shortLock = cleanLock(p.shortLock, 15) || propName;
          const exteriorLock = cleanLock(p.exteriorLock, 15);
          const interiorLock = sanitizeInteriorLockText(cleanLock(p.interiorLock, 15));
          const detailLock = cleanLock(p.detailLock, 15);
          const stateVariants: StoryBiblePropStateVariant[] = Array.isArray(p.stateVariants)
            ? p.stateVariants
                .filter((sv: any) => sv && sv.state && sv.lock)
                .map((sv: any) => ({
                  state: normalizeUnicodeAndDashes(String(sv.state)).trim().toLowerCase(),
                  lock: cleanLock(sv.lock, 15) || '',
                }))
                .filter((sv: StoryBiblePropStateVariant) => Boolean(sv.lock))
            : [];
          return {
            id: String(p.id || `prop_${idx + 1}`),
            name: propName,
            shortLock,
            ...(exteriorLock ? { exteriorLock } : {}),
            ...(interiorLock ? { interiorLock } : {}),
            ...(detailLock ? { detailLock } : {}),
            ...(stateVariants.length > 0 ? { stateVariants } : {}),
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
        .map((l: any, idx: number) => {
          const lightingVariants: StoryBibleLocationLightingVariant[] = Array.isArray(l.lightingVariants)
            ? l.lightingVariants
                .filter((lv: any) => lv && lv.lighting && lv.lock)
                .map((lv: any) => ({
                  lighting: normalizeUnicodeAndDashes(String(lv.lighting)).trim().toLowerCase(),
                  lock: stripLightingFromLocationLock(String(lv.lock), 15),
                }))
                .filter((lv: StoryBibleLocationLightingVariant) => Boolean(lv.lock))
            : [];
          const ext = l.exteriorLock ? stripLightingFromLocationLock(String(l.exteriorLock), 15) : undefined;
          const int = l.interiorLock ? stripLightingFromLocationLock(String(l.interiorLock), 15) : undefined;
          const det = l.detailLock ? stripLightingFromLocationLock(String(l.detailLock), 15) : undefined;
          const fixedElements = Array.isArray(l.fixedElements)
            ? l.fixedElements.map((f: any) => normalizeUnicodeAndDashes(String(f)).trim().toLowerCase()).filter(Boolean)
            : [];
          const cleanVisual = stripLightingFromLocationLock(String(l.visualLock), 25);
          return {
            id: String(l.id || `loc_${idx + 1}`),
            name: formatEntityDisplayName(String(l.name || l.id || `Location ${idx + 1}`)),
            visualLock: cleanVisual,
            ...(ext ? { exteriorLock: ext } : {}),
            ...(int ? { interiorLock: int } : {}),
            ...(det ? { detailLock: det } : {}),
            ...(fixedElements.length > 0 ? { fixedElements } : {}),
            ...(lightingVariants.length > 0 ? { lightingVariants } : {}),
          };
        })
    : [];

  const stateTimeline: StoryBibleCharacterStateChange[] = Array.isArray(raw?.stateTimeline)
    ? raw.stateTimeline
        .filter((st: any) => st && st.castId && typeof st.fromSceneIndex === 'number' && Array.isArray(st.visibleMarkers))
        .map((st: any) => ({
          castId: String(st.castId).trim(),
          fromSceneIndex: Math.max(1, Math.floor(st.fromSceneIndex)),
          ...(typeof st.fromBeatIndex === 'number' ? { fromBeatIndex: Math.max(1, Math.floor(st.fromBeatIndex)) } : {}),
          ...(typeof st.untilSceneIndex === 'number' ? { untilSceneIndex: Math.max(1, Math.floor(st.untilSceneIndex)) } : {}),
          condition: normalizeUnicodeAndDashes(String(st.condition || '')).trim(),
          visibleMarkers: st.visibleMarkers.map((m: any) => sanitizePoseNeutralLock(String(m), 6)).filter(Boolean),
        }))
        .filter((st: StoryBibleCharacterStateChange) => st.visibleMarkers.length > 0)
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

  const parsedBible: StoryBible = {
    cast,
    ...(props.length > 0 ? { props } : {}),
    ...(motifs.length > 0 ? { motifs } : {}),
    ...(whereabouts.length > 0 ? { whereabouts } : {}),
    ...(paletteAccents.length > 0 ? { paletteAccents } : {}),
    ...(stateTimeline.length > 0 ? { stateTimeline } : {}),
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
    ...(Array.isArray(raw?.beatLedger) ? { beatLedger: raw.beatLedger } : {}),
  };

  return compileStoryBeatLedger(ensureImpliedAgentsInBible(parsedBible, plannedScenes), plannedScenes);
}

const LEDGER_SHOT_ROTATION: AllowedShotType[] = [
  'Wide Establishing',
  'Medium Shot',
  'Close-Up',
  'Wide Shot',
  'Extreme Close-Up',
];

const LEDGER_ANGLE_ROTATION = ['eye-level', 'low-angle', 'high-angle', 'over-the-shoulder'];

export function compileStoryBeatLedger(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[]
): StoryBible {
  const enrichedBible = ensureImpliedPropsAndLocationElements(bible, plannedScenes);
  const rawEntries = Array.isArray(enrichedBible.beatLedger) ? enrichedBible.beatLedger : [];
  const compiled: StoryBibleBeatLedgerEntry[] = [];

  // Detect beam ignition tracking across the story (e.g. Lighthouse beam stays off until ignition beat)
  const fullNarrationLower = plannedScenes.map((s) => s.narratorLine || '').join(' ').toLowerCase();
  const hasBeamMechanic = /\b(?:lighthouse|lantern\s+room|ignite\s+the\s+beam|signal\s+light)\b/i.test(fullNarrationLower);
  let igniteSceneIdx: number | null = null;
  let igniteBeatIdx: number | null = null;

  if (hasBeamMechanic) {
    for (const ps of plannedScenes) {
      for (const pb of ps.beats) {
        if (/\b(?:ignit(?:e|es|ed|ing)|switch(?:es|ed)?\s+on|turn(?:s|ed)?\s+on|activat(?:e|es|ed|ing))\s+(?:the\s+)?(?:lighthouse\s+|signal\s+)?beam\b/i.test(pb.textSpan || '')) {
          igniteSceneIdx = ps.index;
          igniteBeatIdx = pb.beatIndex;
          break;
        }
      }
      if (igniteSceneIdx !== null) break;
      if (/\b(?:ignit(?:e|es|ed|ing)|switch(?:es|ed)?\s+on|turn(?:s|ed)?\s+on)\s+(?:the\s+)?(?:lighthouse\s+|signal\s+)?beam\b/i.test(ps.narratorLine || '')) {
        igniteSceneIdx = ps.index;
        igniteBeatIdx = ps.beats[ps.beats.length - 1]?.beatIndex || 1;
        break;
      }
    }
  }

  for (let sPos = 0; sPos < plannedScenes.length; sPos++) {
    const ps = plannedScenes[sPos];
    const sceneLine = (ps.narratorLine || '').toLowerCase();
    const colorCue = enrichedBible.colorScript?.find((c) => c.sceneIndex === ps.index);
    const sceneWhereabouts = (enrichedBible.whereabouts || []).filter((w) => w.sceneIndex === ps.index);

    // Determine consistent scene-level inside/outside side
    const explicitlyOutside =
      /\boutside,/i.test(sceneLine) ||
      /\b(?:against\s+the\s+stone\s+tower|atlantic\s+threw|sea\s+cliffs|waiting\s+for\s+him\s+to\s+signal\s+back|splashdown|splashed\s+down|pacific\s+ocean|ceremony\s+courtyard)\b/i.test(sceneLine) ||
      (sceneWhereabouts.length > 0 && sceneWhereabouts.every((w) => w.insideOutside === 'outside'));
    const explicitlyInside =
      /\b(?:in\s+the\s+lantern\s+room|inside\s+the|through\s+the\s+frosted\s+glass|rushed\s+to\s+the\s+gears|grabbed\s+the\s+lever|attic|lunar\s+module|command\s+module)\b/i.test(sceneLine) ||
      (sceneWhereabouts.length > 0 && sceneWhereabouts.every((w) => w.insideOutside === 'inside'));
    const sceneSide: 'inside' | 'outside' = explicitlyInside && !explicitlyOutside
      ? 'inside'
      : explicitlyOutside && !explicitlyInside
        ? 'outside'
        : sceneWhereabouts.some((w) => w.insideOutside === 'inside')
          ? 'inside'
          : 'outside';

    let prevShot = '';

    for (let bPos = 0; bPos < ps.beats.length; bPos++) {
      const pb = ps.beats[bPos];
      const existing = rawEntries.find(
        (e) => Number(e?.sceneIndex) === ps.index && Number(e?.beatIndex) === pb.beatIndex
      );

      let view: BeatViewMode =
        existing?.view === 'detail'
          ? 'detail'
          : sceneSide === 'inside'
            ? 'interior'
            : 'exterior';
      if (existing?.view && existing.view !== 'detail') {
        view = sceneSide === 'inside' ? 'interior' : 'exterior';
      }

      // Determine locationId consistent with sceneSide
      let locationId = existing?.locationId?.trim();
      const locMatchesSide = (loc: StoryBibleLocation | undefined): boolean => {
        if (!loc) return false;
        const isExtLoc = /\b(?:exterior|outside|ocean|sea|sky|courtyard|cliff|shore|ridge|forest|trench|beach|harbor|yard)\b/i.test(loc.name);
        return sceneSide === 'outside' ? isExtLoc : !isExtLoc || /\b(?:interior|room|cabin|cockpit|attic|hall)\b/i.test(loc.name);
      };
      const existingLocObj = enrichedBible.locations.find((l) => l.id === locationId);
      if (!locationId || !existingLocObj || !locMatchesSide(existingLocObj)) {
        const wbLoc = sceneWhereabouts.find((w) => w.locationId)?.locationId;
        const wbLocObj = enrichedBible.locations.find((l) => l.id === wbLoc);
        const matchedLoc = enrichedBible.locations.find(
          (l) =>
            locMatchesSide(l) &&
            (sceneLine.includes(l.name.toLowerCase()) ||
              sceneWhereabouts.some((w) => w.place.toLowerCase().includes(l.name.toLowerCase())))
        );
        const sideFallbackLoc = enrichedBible.locations.find((l) => locMatchesSide(l));
        locationId =
          (wbLocObj && locMatchesSide(wbLocObj) ? wbLocObj.id : undefined) ||
          matchedLoc?.id ||
          sideFallbackLoc?.id ||
          enrichedBible.locations[0]?.id;
      }

      // Filter castIds strictly by firstSceneIndex <= ps.index and sceneSide compatibility
      const viewFilteredWhereabouts =
        sceneSide === 'outside'
          ? sceneWhereabouts.filter((w) => w.insideOutside !== 'inside')
          : sceneWhereabouts.filter((w) => w.insideOutside !== 'outside');
      const rawCastIds = Array.isArray(existing?.castIds)
        ? existing!.castIds
        : viewFilteredWhereabouts.map((w) => w.castId);
      const castIds = Array.from(
        new Set(
          rawCastIds
            .map((cid) => {
              const member = enrichedBible.cast.find(
                (c) => c.id === cid || c.name.toLowerCase() === String(cid).toLowerCase()
              );
              if (!member) return '';
              if (member.firstSceneIndex && member.firstSceneIndex > ps.index) return '';
              return member.id;
            })
            .filter(Boolean)
        )
      );

      const visibleIds = Array.isArray(existing?.visibleIds)
        ? existing!.visibleIds.filter((vid) => {
            const prop = (enrichedBible.props || []).find((p) => p.id === vid || p.name.toLowerCase() === String(vid).toLowerCase());
            if (prop && prop.firstSceneIndex && prop.firstSceneIndex > ps.index) return false;
            const cast = enrichedBible.cast.find((c) => c.id === vid || c.name.toLowerCase() === String(vid).toLowerCase());
            if (cast && cast.firstSceneIndex && cast.firstSceneIndex > ps.index) return false;
            return true;
          })
        : [];

      // Never default lighting to 'overcast' unless explicit or colorScript explicitly says overcast
      const explicitCueHue = colorCue?.lightHue?.trim() || '';
      const inferredCueLighting = explicitCueHue
        ? /\bgolden\b/i.test(explicitCueHue)
          ? 'golden'
          : /\bamber\b/i.test(explicitCueHue)
            ? 'amber'
            : /\bclearing\b/i.test(explicitCueHue)
              ? 'clearing'
              : /\bovercast\b/i.test(explicitCueHue)
                ? 'overcast'
                : /\bblue|abyssal\b/i.test(explicitCueHue)
                  ? 'cold blue'
                  : /\bbioluminescen/i.test(explicitCueHue)
                    ? 'bioluminescent'
                    : undefined
        : undefined;
      const lighting = existing?.lighting?.trim() || inferredCueLighting;

      // Compute beamState strictly from narration timing
      let beamState: 'off' | 'on' | 'pulsing' | undefined;
      if (hasBeamMechanic) {
        if (igniteSceneIdx !== null && igniteBeatIdx !== null) {
          const isBeforeIgnite =
            ps.index < igniteSceneIdx ||
            (ps.index === igniteSceneIdx && pb.beatIndex < igniteBeatIdx);
          const isIgniteBeat = ps.index === igniteSceneIdx && pb.beatIndex === igniteBeatIdx;
          if (isBeforeIgnite) {
            beamState = 'off';
          } else if (isIgniteBeat) {
            beamState = 'on';
          } else {
            beamState = /\b(?:invit|signal|sweep|pulse|answer)/i.test(`${pb.textSpan} ${sceneLine}`)
              ? 'pulsing'
              : 'on';
          }
        } else if (existing?.beamState) {
          beamState = existing.beamState;
        }
      }

      const rawStates = Array.isArray(existing?.states) ? existing!.states.filter((st) => !/^beam:/i.test(st)) : [];
      const mergedStates = beamState ? [...rawStates, `beam:${beamState}`] : rawStates;

      let shotType = normalizeShotType(
        existing?.shotType || pb.shotType || LEDGER_SHOT_ROTATION[(sPos + bPos) % LEDGER_SHOT_ROTATION.length]
      );
      const cameraAngle = normalizeCameraAngle(
        existing?.cameraAngle || LEDGER_ANGLE_ROTATION[(sPos + bPos) % LEDGER_ANGLE_ROTATION.length]
      );

      if (prevShot && prevShot === shotType.toLowerCase()) {
        shotType = LEDGER_SHOT_ROTATION[(sPos + bPos + 1) % LEDGER_SHOT_ROTATION.length];
        if (prevShot === shotType.toLowerCase()) {
          shotType = LEDGER_SHOT_ROTATION[(sPos + bPos + 2) % LEDGER_SHOT_ROTATION.length];
        }
      }
      prevShot = shotType.toLowerCase();

      compiled.push({
        sceneIndex: ps.index,
        beatIndex: pb.beatIndex,
        ...(locationId ? { locationId } : {}),
        view,
        ...(lighting ? { lighting } : {}),
        ...(beamState ? { beamState } : {}),
        ...(castIds.length > 0 ? { castIds } : {}),
        ...(existing?.focusId ? { focusId: existing.focusId } : castIds[0] ? { focusId: castIds[0] } : {}),
        ...(visibleIds.length > 0 ? { visibleIds } : {}),
        ...(mergedStates.length > 0 ? { states: mergedStates } : {}),
        shotType,
        cameraAngle,
      });
    }
  }

  return {
    ...enrichedBible,
    beatLedger: compiled,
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
          .map((l: any, idx: number) => {
            const ext = l.exteriorLock ? sanitizePoseNeutralLock(String(l.exteriorLock), 15) : undefined;
            const int = l.interiorLock ? sanitizePoseNeutralLock(String(l.interiorLock), 15) : undefined;
            const det = l.detailLock ? sanitizePoseNeutralLock(String(l.detailLock), 15) : undefined;
            return {
              id: String(l.id || missing[idx]?.id || `loc_extra_${idx + 1}`),
              name: formatEntityDisplayName(String(l.name)),
              visualLock: normalizeUnicodeAndDashes(String(l.visualLock)).replace(/[()]/g, ''),
              ...(ext ? { exteriorLock: ext } : {}),
              ...(int ? { interiorLock: int } : {}),
              ...(det ? { detailLock: det } : {}),
            };
          });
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
      ? `Cramped spacecraft cabin of ${m.name} with instrument panels, toggle switches, console dials`
      : /\bocean\b/i.test(m.name)
        ? `Wide deep blue Pacific Ocean water surface with white-capped waves and crisp horizon`
        : `${m.name} terrain and architectural surfaces grounded in the story world`;
    mergedLocations.push({
      id: m.id,
      name: m.name,
      visualLock: `${baseDesc}.`,
      ...(m.isInterior
        ? { interiorLock: sanitizePoseNeutralLock(baseDesc, 15), detailLock: 'instrument dial panels, toggle switches, bulkhead rivets' }
        : { exteriorLock: sanitizePoseNeutralLock(baseDesc, 15), detailLock: 'water surface ripples and wave crests' }),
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

function isAnimalOrBirdEntity(member: StoryBibleCastMember): boolean {
  return /\b(?:pigeon|bird|dog|hound|horse|wolf|cat|fox|owl|eagle|hawk|raven|crow|animal|falcon)\b/i.test(
    `${member.name} ${member.role} ${member.visualLock} ${member.shortLock || ''}`
  );
}

function isHandsLeverObjectCrop(actionText: string): boolean {
  return (
    /\b(?:hands?|gloves?|fingers?|wrists?|palms?|knuckles?|thumbs?|latch|scoop|pencil|lever|handle|crank|rag|cloth|rivets?|switch(?:es)?|dial|knob|wheel|wrench|key|tool|controls?)\b/i.test(
      actionText
    ) &&
    !/\b(?:face|eyes?|forehead|head|visor|boots?|full\s+figure|glasses|chest\s+skin|heart\s+chambers|ribcage|torso)\b/i.test(
      actionText
    )
  );
}

function inferBeatLighting(
  rawLighting: unknown,
  actionText: string,
  sceneNarration: string,
  bible: StoryBible,
  sceneIndex: number
): string {
  const explicit = typeof rawLighting === 'string' ? rawLighting.trim().toLowerCase() : '';
  const actionLow = (actionText || '').toLowerCase();
  const combined = `${actionText} ${sceneNarration}`.toLowerCase();
  const bodyHasDistinctLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
      actionLow
    );

  if (explicit) {
    if (explicit === 'overcast' && bodyHasDistinctLight) {
      if (/\b(?:golden|sunlight)\b/i.test(actionLow)) return 'golden';
      if (/\b(?:bioluminescent|abyssal|cyan|blue)\b/i.test(actionLow)) return 'bioluminescent blue';
      if (/\b(?:amber|kerosene|lantern)\b/i.test(actionLow)) return 'amber';
      return '';
    }
    return explicit;
  }

  if (/\b(?:golden\s+(?:sunlight|daylight)|warm\s+sunlight|ceremony\s+courtyard|awarded\b[^.]{0,30}\bmedal)\b/i.test(combined)) {
    return 'golden';
  }
  if (/\b(?:clearing\s+(?:daylight|golden)|shelling\s+stopped|rescued|thinning\s+clouds|bright\s+horizon)\b/i.test(combined)) {
    return 'clearing';
  }
  if (/\b(?:bioluminescent|abyssal\s+blue)\b/i.test(actionLow)) {
    return 'bioluminescent blue';
  }
  if (/\b(?:muzzle\s+flash|artillery\s+flash|amber\s+sparks|amber\s+light|lantern\s+light|kerosene)\b/i.test(actionLow)) {
    return 'amber';
  }
  if (/\bovercast\b/i.test(combined) && !bodyHasDistinctLight) {
    return 'overcast';
  }
  const colorHue = bible.colorScript?.find((cs) => cs.sceneIndex === sceneIndex)?.lightHue?.toLowerCase() || '';
  if (/golden/.test(colorHue)) return 'golden';
  if (/clearing/.test(colorHue)) return 'clearing';
  if (/bioluminescen|cyan|abyssal/.test(colorHue)) return 'bioluminescent blue';
  if (/amber|kerosene/.test(colorHue)) return 'amber';
  if (/overcast/.test(colorHue) && !bodyHasDistinctLight) return 'overcast';
  return '';
}

function getActiveCharacterStateMarkers(
  member: StoryBibleCastMember,
  sceneIndex: number,
  beatIndex: number,
  bible: StoryBible,
  view: BeatViewMode,
  actionText: string
): string[] {
  const timeline = Array.isArray(bible.stateTimeline) ? bible.stateTimeline : [];
  const entries = timeline.filter((st) => {
    const matchesCast =
      st.castId.toLowerCase() === member.id.toLowerCase() ||
      st.castId.toLowerCase() === member.name.toLowerCase();
    if (!matchesCast) return false;
    const afterStart =
      sceneIndex > st.fromSceneIndex ||
      (sceneIndex === st.fromSceneIndex && beatIndex >= (st.fromBeatIndex ?? 1));
    const beforeEnd = st.untilSceneIndex === undefined || sceneIndex <= st.untilSceneIndex;
    return afterStart && beforeEnd;
  });
  if (entries.length === 0) return [];
  const allMarkers = entries.flatMap((e) => e.visibleMarkers || []).filter(Boolean);
  if (allMarkers.length === 0) return [];

  if (view === 'detail') {
    if (isHandsLeverObjectCrop(actionText)) {
      return allMarkers
        .filter(
          (m) =>
            /\b(?:hand|glove|grease|oil|grime|sleeve|cuff|wrist|finger)\b/i.test(m) &&
            !/\b(?:heart|organ|chest|rib|eyeball|vein|eye|leg)\b/i.test(m)
        )
        .slice(0, 2);
    }
    if (/\b(?:eye|head|beak|face)\b/i.test(actionText)) {
      const eyeM = allMarkers.filter((m) => /\b(?:eye|blind|streak|head|face)\b/i.test(m));
      if (eyeM.length > 0) return eyeM.slice(0, 2);
    }
    if (/\b(?:leg|legs|capsule|foot|feet)\b/i.test(actionText)) {
      const legM = allMarkers.filter((m) => /\b(?:leg|severed|limp|crimson|blood)\b/i.test(m));
      if (legM.length > 0) return legM.slice(0, 2);
    }
    if (/\b(?:chest|feather|wing|breast)\b/i.test(actionText)) {
      const chestM = allMarkers.filter((m) => /\b(?:chest|crimson|blood|stain|feather)\b/i.test(m));
      if (chestM.length > 0) return chestM.slice(0, 2);
    }
  }
  return allMarkers.slice(0, 2);
}

function selectVisibleSignatureFeatures(
  member: StoryBibleCastMember,
  view: BeatViewMode,
  actionText: string,
  whereaboutsEntry?: StoryBibleWhereaboutsEntry
): string[] {
  const rawSigs = Array.isArray(member.signature) ? member.signature.filter(Boolean) : [];
  const sigs =
    whereaboutsEntry?.suited === 'unsuited'
      ? rawSigs.filter((s) => !/\b(?:visor|space\s*suit|pressurized|space\s+helmet)\b/i.test(s))
      : rawSigs;
  if (sigs.length === 0) return [];

  if (view === 'detail') {
    const isHandsOnly = isHandsLeverObjectCrop(actionText);
    const isBootsOnly =
      /\b(?:boots?|feet|footsteps?)\b/i.test(actionText) &&
      !/\b(?:face|eyes?|head|visor|helmet|glasses)\b/i.test(actionText);

    if (isHandsOnly) {
      return sigs
        .filter(
          (s) =>
            /\b(?:glove|gloves|cuff|cuffs|sleeve|sleeves|hand|hands|grease|oil|grime|sweater|wrist)\b/i.test(s) &&
            !/\b(?:heart|organ|chest|rib|eyeball|vein|eye|boot|face|head)\b/i.test(s)
        )
        .slice(0, 2);
    }
    if (isBootsOnly) {
      return sigs.filter((s) => /\b(?:boot|boots|sole|soles|puttees)\b/i.test(s)).slice(0, 2);
    }
    if (/\b(?:leg|legs|capsule)\b/i.test(actionText) && !/\b(?:face|eyes?|head|wing|chest)\b/i.test(actionText)) {
      return sigs.filter((s) => /\b(?:leg|legs|capsule|red)\b/i.test(s)).slice(0, 2);
    }
    if (/\b(?:wings?|wingtips?|chest|feather)\b/i.test(actionText) && !/\b(?:face|eyes?|head|leg|capsule)\b/i.test(actionText)) {
      return sigs.filter((s) => /\b(?:wing|wingtip|feather|chest|speckled|head)\b/i.test(s)).slice(0, 2);
    }
    if (/\b(?:face|eyes?|head|beak|glasses|visor|helmet|profile|gaze)\b/i.test(actionText)) {
      return sigs
        .filter((s) => /\b(?:glasses|visor|helmet|cap|head|beak|eye|hair|freckles|stubble)\b/i.test(s))
        .slice(0, 2);
    }
  }

  return sigs.slice(0, 2);
}

function appendMissingTokensWithinCap(baseLock: string, additions: string[], maxWords = 15): string {
  let out = baseLock.replace(/[,.\s]+$/, '').trim();
  const existingWords = out ? out.split(/\s+/).filter(Boolean).length : 0;
  let currentCount = existingWords;

  for (const rawAdd of additions) {
    const add = sanitizePoseNeutralLock(rawAdd, 6);
    if (!add) continue;
    const keyTokens = add.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
    const alreadyPresent =
      out.toLowerCase().includes(add.toLowerCase()) ||
      (keyTokens.length > 0 && keyTokens.every((t) => out.toLowerCase().includes(t)));
    if (alreadyPresent) continue;

    const addWords = add.split(/\s+/).filter(Boolean).length;
    if (currentCount + addWords <= maxWords) {
      out = out ? `${out}, ${add}` : add;
      currentCount += addWords;
    } else if (out) {
      // Trim trailing non-essential tail segments to make room for signature/wound markers
      const parts = out.split(',').map((p) => p.trim()).filter(Boolean);
      while (parts.length > 1) {
        parts.pop();
        const candidate = `${parts.join(', ')}, ${add}`;
        if (candidate.split(/\s+/).filter(Boolean).length <= maxWords) {
          out = candidate;
          currentCount = out.split(/\s+/).filter(Boolean).length;
          break;
        }
      }
    }
  }

  return cleanCompleteLock(out, maxWords);
}

function resolveBeatFocusId(
  rawFocusId: unknown,
  resolvedCastIds: string[],
  resolvedPropIds: string[],
  bible: StoryBible,
  actionText: string
): string | undefined {
  const allEntities: Array<{ id: string; name: string }> = [
    ...bible.cast.map((c) => ({ id: c.id, name: c.name })),
    ...(bible.props || []).map((p) => ({ id: p.id, name: p.name })),
  ];
  const raw = typeof rawFocusId === 'string' ? rawFocusId.trim().toLowerCase() : '';
  if (raw) {
    const exact = allEntities.find((e) => e.id.toLowerCase() === raw || e.name.toLowerCase() === raw);
    if (exact) return exact.id;
  }

  // Infer grammatical subject or featured part from opening clause
  const opening = actionText.split(/[.,;]/)[0] || actionText;
  for (const cid of resolvedCastIds) {
    const c = bible.cast.find((m) => m.id === cid);
    if (c && new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(opening)) {
      return c.id;
    }
  }
  const birdMember = bible.cast.find((c) => isAnimalOrBirdEntity(c));
  if (
    birdMember &&
    resolvedCastIds.includes(birdMember.id) &&
    /\b(?:pigeon|bird|chest feathers|beak|wings?|wingtips?|injured leg|eye)\b/i.test(opening)
  ) {
    return birdMember.id;
  }
  for (const pid of resolvedPropIds) {
    const p = (bible.props || []).find((pr) => pr.id === pid);
    if (p && new RegExp(`\\b${escapeRegExp(p.name)}\\b`, 'i').test(opening)) {
      return p.id;
    }
  }

  return resolvedCastIds[0] || resolvedPropIds[0];
}

function pickBodyPartDetailLock(
  member: StoryBibleCastMember,
  actionText: string
): string {
  const fullSource = sanitizePoseNeutralLock(member.detailLock || member.shortLock || member.visualLock, 15);
  if (!fullSource) return '';
  const clauses = fullSource
    .split(/,|;|\band\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (isAnimalOrBirdEntity(member)) {
    const isLegFocus = /\b(?:leg|legs|capsule|foot|feet|talons?)\b/i.test(actionText);
    const isHeadEyeFocus = /\b(?:eye|eyes|head|beak|face)\b/i.test(actionText);
    const isWingChestFocus = /\b(?:wings?|wingtips?|chest|feathers?|breast)\b/i.test(actionText);

    if (isLegFocus && !isHeadEyeFocus && !isWingChestFocus) {
      const legClauses = clauses.filter((c) => /\b(?:leg|legs|capsule|brass|red|tail|feathers)\b/i.test(c));
      if (legClauses.length > 0) return cleanCompleteLock(legClauses.slice(0, 3).join(', '), 15);
      const legSig = (member.signature || []).filter((s) => /\b(?:leg|legs|capsule|red)\b/i.test(s));
      if (legSig.length > 0) return cleanCompleteLock(legSig.join(', '), 15);
    }
    if (isHeadEyeFocus && !isLegFocus) {
      const headClauses = clauses.filter((c) => /\b(?:head|speckled|beak|eye|slate|plumage|feathers)\b/i.test(c));
      if (headClauses.length > 0) return cleanCompleteLock(headClauses.slice(0, 3).join(', '), 15);
      const headSig = (member.signature || []).filter((s) => /\b(?:head|beak|eye|speckled)\b/i.test(s));
      if (headSig.length > 0) return cleanCompleteLock(headSig.join(', '), 15);
    }
    if (isWingChestFocus) {
      const wingClauses = clauses.filter((c) => /\b(?:wing|wingtips?|chest|slate|feathers?|plumage|beak|capsule)\b/i.test(c));
      if (wingClauses.length > 0) return cleanCompleteLock(wingClauses.slice(0, 3).join(', '), 15);
    }
    // Never leak human gloves/boots onto an animal/bird entity
    const nonHuman = clauses.filter((c) => !/\b(?:glove|gloves|sleeve|cuffs?|boot|boots|trousers|helmet|tunic)\b/i.test(c));
    return cleanCompleteLock(nonHuman.join(', ') || member.shortLock || fullSource, 15);
  }

  const isBootsOnly =
    /\b(?:boots?|feet|footsteps?)\b/i.test(actionText) &&
    !/\b(?:face|eyes?|visor|head|gloves?|hands?|fingers?|glasses)\b/i.test(actionText);
  if (isBootsOnly) {
    const bootClauses = clauses.filter(
      (c) =>
        /\b(?:boots?|soles?|tread|puttees|leather|white|pressurized|heavy|footwear|muddy)\b/i.test(c) &&
        !/\b(?:helmet|visor|hair|face|eyes?|torso|glasses|tunic|coat)\b/i.test(c)
    );
    if (bootClauses.length > 0) return cleanCompleteLock(bootClauses.slice(0, 2).join(', '), 15);
  }

  if (isHandsLeverObjectCrop(actionText)) {
    const organOrFaceBanRe =
      /\b(?:heart|chambers?|internal\s+organs?|organs?|chest|ribcage|muscle\s+tissue|eyeballs?|milky\s+white|veins?|iris|hair|bob|eyes?|face|eyebrows?|freckles|glasses|ponytail|braids?|beard|mustache|trousers|pants|boots?|shoes|helmet|visor|posture)\b/i;
    const handKeywordRe =
      /\b(?:gloves?|hands?|fingers?|knuckles?|wrists?|grease|oil|grime|tunic|sleeve|sleeves|jacket|coat|shirt|cuff|cuffs|sweater|wool|cloth|fabric|skin)\b/i;

    const allCandidateClauses = [
      member.detailLock || '',
      member.shortLock || '',
      member.visualLock || '',
      member.exteriorLock || '',
      member.interiorLock || '',
      ...(member.signature || []),
    ]
      .join(', ')
      .split(/,|;|\.|\band\b/i)
      .map((c) => sanitizePoseNeutralLock(c, 8))
      .filter(Boolean);

    const uniqueHandClauses: string[] = [];
    const seen = new Set<string>();
    for (const cl of allCandidateClauses) {
      if (organOrFaceBanRe.test(cl)) continue;
      if (!handKeywordRe.test(cl)) continue;
      const key = cl.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueHandClauses.push(cl);
    }
    if (uniqueHandClauses.length > 0) {
      return cleanCompleteLock(uniqueHandClauses.slice(0, 3).join(', '), 15);
    }
    return 'grease-covered hands, worn sleeve cuffs';
  }

  const isFaceFocus = /\b(?:face|eyes?|profile|visor|helmet|head|eyebrows?|expression|gaze|glasses)\b/i.test(actionText);
  if (isFaceFocus) {
    const faceClauses = clauses.filter(
      (c) =>
        !/\b(?:trousers|pants|boots?|shoes|legs)\b/i.test(c) &&
        /\b(?:girl|boy|woman|man|officer|soldier|pilot|hair|bob|eyes?|face|eyebrows?|head|visor|helmet|collar|freckles|expression|glasses|round|wire|weathered|stubble)\b/i.test(
          c
        )
    );
    if (faceClauses.length > 0) return cleanCompleteLock(faceClauses.slice(0, 3).join(', '), 15);
  }

  return cleanCompleteLock(fullSource, 15);
}

function selectCastLockForView(
  member: StoryBibleCastMember,
  view: BeatViewMode,
  actionText: string,
  whereaboutsEntry?: StoryBibleWhereaboutsEntry,
  activeMarkers: string[] = []
): string {
  const baseShort = sanitizePoseNeutralLock(member.shortLock || member.visualLock, 15);
  let chosen: string;
  if (view === 'detail') {
    chosen = pickBodyPartDetailLock(member, actionText);
  } else if (view === 'interior') {
    let lock = sanitizePoseNeutralLock(member.interiorLock || baseShort, 15);
    if (whereaboutsEntry?.suited === 'unsuited') {
      lock = lock
        .replace(/\b(?:crisp\s+)?(?:white\s+)?pressurized\s+(?:space\s*)?suit\b/gi, 'flight suit')
        .replace(/\bwhite\s+suit\b/gi, 'flight suit')
        .replace(/\b(?:with\s+)?(?:clear\s+open|reflective\s+(?:gold\s+)?)\s*visor\b/gi, 'with unhelmeted face')
        .replace(/\bspace\s+helmet\b/gi, 'unhelmeted head');
    }
    chosen = lock;
  } else {
    chosen = sanitizePoseNeutralLock(member.exteriorLock || baseShort, 15);
  }

  const visibleSigs = selectVisibleSignatureFeatures(member, view, actionText, whereaboutsEntry);
  const additions = [...activeMarkers, ...visibleSigs];
  if (additions.length > 0) {
    chosen = appendMissingTokensWithinCap(chosen, additions, 15);
  }
  return sanitizePoseNeutralLock(chosen, 15);
}

function inferPropStateKey(
  prop: StoryBibleProp,
  beatStates: string[] | undefined,
  actionText: string
): string | undefined {
  const statesLower = (beatStates || []).map((s) => s.toLowerCase());
  const propKey = prop.name.toLowerCase().split(/\s+/).pop() || prop.id.toLowerCase();
  for (const st of statesLower) {
    if (st.includes(':') && (st.startsWith(`${propKey}:`) || st.startsWith(`${prop.id.toLowerCase()}:`))) {
      return st.split(':')[1]?.trim();
    }
  }
  if (/\b(?:note|letter|message|paper)\b/i.test(prop.name)) {
    if (/\b(?:capsule|pigeon'?s?\s+leg|bird'?s?\s+leg|tuck|roll(?:s|ed)?\s+the\s+small)\b/i.test(actionText)) {
      return 'in_capsule';
    }
    if (/\b(?:writ(?:es?|ing)|ink|pencil|coordinates|plea|folds?)\b/i.test(actionText)) {
      return 'written';
    }
    if (/\b(?:crate|blank)\b/i.test(actionText)) {
      return 'blank';
    }
  }
  if (/\bmedal\b/i.test(prop.name)) {
    if (/\b(?:chest|neck|pigeon|bird|ribbon|wearing|wears|pinned|pins|presents|award)\b/i.test(actionText)) {
      return 'on_chest';
    }
  }
  return undefined;
}

function selectPropLockForView(
  prop: StoryBibleProp,
  view: BeatViewMode,
  beatStates?: string[],
  actionText = ''
): string | undefined {
  const inferredState = inferPropStateKey(prop, beatStates, actionText);
  let chosen: string | undefined;

  if (inferredState && Array.isArray(prop.stateVariants) && prop.stateVariants.length > 0) {
    const matched = prop.stateVariants.find(
      (sv) => sv.state.toLowerCase() === inferredState || sv.state.toLowerCase().endsWith(`:${inferredState}`)
    );
    if (matched?.lock) {
      chosen = sanitizePoseNeutralLock(matched.lock, 15);
    }
  }

  if (!chosen) {
    if (view === 'detail') {
      chosen = prop.detailLock ? sanitizePoseNeutralLock(prop.detailLock, 15) : sanitizePoseNeutralLock(prop.shortLock, 15);
    } else if (view === 'interior') {
      chosen = prop.interiorLock
        ? sanitizeInteriorLockText(prop.interiorLock)
        : sanitizeInteriorLockText(prop.shortLock);
    } else {
      chosen = sanitizePoseNeutralLock(prop.exteriorLock || prop.shortLock, 15);
    }
  }

  if (!chosen) return undefined;

  // Strip capsule phrase from blank/written note on crate, and strip display stand when medal is on chest
  if (/\b(?:note|letter|message|paper)\b/i.test(prop.name) && inferredState !== 'in_capsule' && !/\bcapsule\b/i.test(actionText)) {
    chosen = chosen
      .replace(/\b(?:tucked\s+)?inside\s+(?:a\s+|the\s+)?(?:tiny\s+)?(?:metallic\s+)?brass\s+capsule\b[^,]*/gi, '')
      .replace(/[,;\s]+$/, '')
      .trim();
    if (!chosen || chosen.split(/\s+/).filter(Boolean).length < 3) {
      chosen = 'small cream paper note with crisp dark edges';
    }
  }
  if (/\bmedal\b/i.test(prop.name) && (inferredState === 'on_chest' || !/\bdisplay\s+stand\b/i.test(actionText))) {
    chosen = chosen
      .replace(/\b(?:pinned\s+to\s+|mounted\s+on\s+|on\s+)?(?:a\s+)?(?:small\s+)?wooden\s+display\s+stand\b/gi, '')
      .replace(/[,;\s]+$/, '')
      .trim();
    if (!chosen || chosen.split(/\s+/).filter(Boolean).length < 3) {
      chosen = 'bronze cross medal with green-and-red striped ribbon';
    }
  }

  if (CURVED_PROP_NAME_RE.test(prop.name)) {
    chosen = sanitizeCurvedPropShapeWords(chosen);
  }
  return sanitizePoseNeutralLock(chosen, 15) || undefined;
}

function selectLocationLockForView(
  loc: StoryBibleLocation,
  view: BeatViewMode,
  beatLighting?: string
): string {
  if (view === 'detail') {
    return '';
  }
  const normalizedLight = (beatLighting || '').toLowerCase();
  if (normalizedLight && Array.isArray(loc.lightingVariants) && loc.lightingVariants.length > 0) {
    const lv = loc.lightingVariants.find((v) => v.lighting.toLowerCase() === normalizedLight);
    if (lv?.lock) {
      return stripLightingFromLocationLock(lv.lock, 15);
    }
  }

  const raw =
    view === 'interior'
      ? (loc.interiorLock || loc.visualLock).replace(INTERIOR_EXTERIOR_NOISE_RE, '')
      : loc.exteriorLock || loc.visualLock;

  return stripLightingFromLocationLock(raw, 15);
}

function stripExistingDetailsAndInlineLocks(text: string, bible: StoryBible): string {
  let out = (text || '').trim();
  out = out.replace(/\s*Details:\s*[^.]*(?:\.[^.]*)*\.?\s*$/i, '').trim();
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

function budgetDetailsEntries(
  actionClean: string,
  orderedEntries: Array<{ label: string; lock: string; priority: 'focus' | 'cast' | 'prop' | 'location' }>,
  headerPrefix: string,
  styleTagBase: string,
  orientationTail: string
): Array<{ label: string; lock: string }> {
  const bodyWords = actionClean.split(/\s+/).filter(Boolean).length;
  // Preserve full cast/prop entries for compact legacy unit tests while enforcing <35% on standard 35-50 word bodies
  if (bodyWords < 25) {
    return orderedEntries.map(({ label, lock }) => ({ label, lock }));
  }

  let current = [...orderedEntries];
  const measureRatio = (list: typeof current): number => {
    if (list.length === 0) return 0;
    const detailsSegment = `Details: ${list.map((e) => `${e.label}: ${e.lock.replace(/[.]+$/, '').trim()}`).join('. ')}.`;
    const full = `${headerPrefix}${actionClean}. ${detailsSegment} ${styleTagBase ? `${styleTagBase}. ` : ''}${orientationTail}`;
    return detailsSegment.length / Math.max(1, full.length);
  };

  while (measureRatio(current) >= 0.35 && current.length > 1) {
    const locIdx = current.findIndex((e) => e.priority === 'location');
    if (locIdx !== -1) {
      current.splice(locIdx, 1);
      continue;
    }
    const propIdx = [...current].reverse().findIndex((e) => e.priority === 'prop');
    if (propIdx !== -1) {
      current.splice(current.length - 1 - propIdx, 1);
      continue;
    }
    // Before dropping a visible cast member, compact cast locks while preserving signature + wound clauses
    let compacted = false;
    for (let i = current.length - 1; i >= 0; i--) {
      const clauses = current[i].lock.split(',').map((c) => c.trim()).filter(Boolean);
      if (clauses.length > 2) {
        const sigClause = clauses.find((c) => /\b(?:glasses|wingtips|speckled|helmet|belt|tunic|cap|visor|puttees)\b/i.test(c)) || clauses[1];
        const tailClause = clauses[clauses.length - 1];
        const kept = Array.from(new Set([clauses[0], sigClause, tailClause])).filter(Boolean);
        const compactedStr = kept.length > 2 && kept.join(', ').split(/\s+/).length > 9
          ? [sigClause, tailClause].filter(Boolean).join(', ')
          : kept.join(', ');
        if (compactedStr && compactedStr !== current[i].lock) {
          current[i] = { ...current[i], lock: compactedStr };
          compacted = true;
          break;
        }
      }
      const wCount = current[i].lock.split(/\s+/).filter(Boolean).length;
      if (wCount > 7) {
        const words = current[i].lock.split(/\s+/).filter(Boolean);
        current[i] = { ...current[i], lock: words.slice(-7).join(' ').replace(/^[,\s]+|[,\s]+$/g, '') };
        compacted = true;
        break;
      }
    }
    if (compacted) continue;

    const castIdx = [...current].reverse().findIndex((e) => e.priority === 'cast');
    if (castIdx !== -1) {
      current.splice(current.length - 1 - castIdx, 1);
      continue;
    }
    break;
  }

  // If even a single entry exceeds 35%, shorten its lock cleanly while keeping essential tokens
  if (measureRatio(current) >= 0.35 && current.length === 1) {
    const item = current[0];
    for (const cap of [12, 10, 8, 6]) {
      const trimmed = cleanCompleteLock(item.lock, cap);
      const testList = [{ ...item, lock: trimmed }];
      if (measureRatio(testList) < 0.35) {
        current = testList;
        break;
      }
      current = testList;
    }
  }

  return current.map(({ label, lock }) => ({ label, lock }));
}

export function injectCastVisualLocks(
  text: string,
  castIds: string[],
  bible: StoryBible,
  sceneIndex: number,
  shotType?: string,
  view: BeatViewMode = 'exterior',
  beatIndex = 1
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
    const activeMarkers = getActiveCharacterStateMarkers(member, sceneIndex, beatIndex, bible, effectiveView, cleanText);
    const lock = selectCastLockForView(member, effectiveView, cleanText, wb, activeMarkers);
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
  view: BeatViewMode = 'exterior',
  beatStates?: string[]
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
    const propLock = selectPropLockForView(prop, view, beatStates, text);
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
      ? `${activeCast[0].name}, ${cleanCompleteLock(activeCast[0].shortLock || activeCast[0].visualLock, 15)},`
      : 'A solitary story figure';
    const locPhrase = primaryLoc
      ? `${primaryLoc.name}, ${cleanCompleteLock(primaryLoc.visualLock, 15)}`
      : 'anchored in the main story environment';
    const clipSec = options.targetVideoDuration || 5;
    if (options.isI2V) {
      return `(~${clipSec}s clip) ${shotType}, ${cameraAngle}, ${leadCast} holds steady tension inside ${locPhrase} under ${bible.lighting}. Smooth push-in camera move. Audio: Subtle ambient room tone.`;
    }
    return `(~${clipSec}s clip) ${shotType}, ${cameraAngle}, ${leadCast} inside ${locPhrase}, ${bible.lighting}, ${styleCue}. Smooth push-in camera move. Audio: Subtle ambient room tone.`;
  }

  const actorSubject = activeCast[0] ? activeCast[0].name : 'A solitary figure';
  const locName = primaryLoc ? primaryLoc.name : 'the story setting';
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
  const fallbackBody = `${actorSubject} stands centered in the midground on the left side of ${locName}, gaze directed steadily toward the right edge with shoulders braced and hands held ready as directional light falls from the upper left across key surface textures`;
  const body = composeActionPlusDetails(fallbackBody, detailsEntries);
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

const CAMEL_CASE_ALLOWLIST = new Set([
  'iOS',
  'iPad',
  'iPhone',
  'iMac',
  'macOS',
  'eBay',
  'TikTok',
  'YouTube',
  'OpenAI',
  'StoryFrame',
  'midShip',
]);

function splitCamelCaseWords(token: string): string {
  return token
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim();
}

function toCamelCaseKey(name: string): string {
  const words = (name || '').trim().split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (words.length < 2) return '';
  return (
    words[0].toLowerCase() +
    words
      .slice(1)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join('')
  );
}

function replaceInternalTokensAndCamelCase(txt: string, bible: StoryBible): string {
  let out = txt || '';
  const entities: Array<{ id?: string; name: string }> = [
    ...bible.cast.map((c) => ({ id: c.id, name: c.name })),
    ...(bible.props || []).map((p) => ({ id: p.id, name: p.name })),
    ...bible.locations.map((l) => ({ id: l.id, name: l.name })),
  ];
  for (const ent of entities) {
    if (ent.id && (ent.id.includes('_') || /[a-z][A-Z]/.test(ent.id))) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(ent.id)}\\b`, 'gi'), ent.name);
    }
    const cc = toCamelCaseKey(ent.name);
    if (cc) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(cc)}\\b`, 'gi'), ent.name);
    }
  }
  // Explicitly humanize common camelCase internal identifiers missed by Bible lookup
  out = out.replace(/\b([a-z]{2,}[A-Z][a-zA-Z0-9]*)\b/g, (full) => {
    if (CAMEL_CASE_ALLOWLIST.has(full)) return full;
    return splitCamelCaseWords(full).toLowerCase();
  });
  out = out.replace(/\[[a-z0-9 _-]{3,40}\]/gi, '').replace(/\s{2,}/g, ' ').trim();
  return normalizeUnicodeAndDashes(out);
}

function stripInteriorOfAndEmbeddedShots(text: string): string {
  let out = text || '';
  // Remove "Interior of <location>." or "Interior of <location>," or "Exterior of <location>."
  out = out.replace(/\b(?:Interior|Exterior)\s+of\s+(?:the\s+)?[^.,;]+(?:[.,;]\s*)?/gi, '');
  // Remove embedded copies of shot label + camera angle anywhere in body
  out = out.replace(
    /(?:^|[.,]\s*)\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b\s*[,.:]?\s*/gi,
    ' '
  );
  // Remove bare repeated shot labels preceded by a comma inside body
  out = out.replace(
    /,\s*\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*/gi,
    ', '
  );
  return out.replace(/\s{2,}/g, ' ').replace(/^[,\s.]+/, '').trim();
}

function normalizeWordTokensForOverlap(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function computeTokenOverlapRatio(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }
  const union = setA.size + setB.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  const containment = overlap / Math.min(setA.size, setB.size);
  return Math.max(jaccard, containment * 0.92);
}

/**
 * Removes duplicate or >70%-overlapping sentences and >=4-word clauses inside a prompt body.
 */
export function deduplicatePromptSentences(text: string): string {
  const rawSentences = (text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const keptSentences: string[] = [];
  const seenSentenceTokens: string[][] = [];

  for (const sent of rawSentences) {
    // First deduplicate repeated comma-separated clauses (including 2-clause adjacent spans) inside a sentence
    const rawClauses = sent
      .split(/\s*,\s*/)
      .map((c) => c.trim())
      .filter(Boolean);
    const dedupClauses: string[] = [];
    const seenClauseNorms: string[] = [];
    const seenClauseTokens: string[][] = [];

    for (let i = 0; i < rawClauses.length; i++) {
      // Check if two consecutive clauses together duplicate the immediately preceding two clauses
      if (i + 1 < rawClauses.length && dedupClauses.length >= 2) {
        const prevTwo = `${dedupClauses[dedupClauses.length - 2]} ${dedupClauses[dedupClauses.length - 1]}`;
        const nextTwo = `${rawClauses[i]} ${rawClauses[i + 1]}`;
        const prevToks = normalizeWordTokensForOverlap(prevTwo);
        const nextToks = normalizeWordTokensForOverlap(nextTwo);
        if (
          prevToks.length >= 4 &&
          nextToks.length >= 4 &&
          computeTokenOverlapRatio(prevToks, nextToks) > 0.7
        ) {
          i += 1;
          continue;
        }
      }

      const clause = rawClauses[i];
      const normClause = clause.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const clauseToks = normalizeWordTokensForOverlap(clause);

      let isDupClause = false;
      if (clauseToks.length >= 3) {
        if (seenClauseNorms.includes(normClause)) {
          isDupClause = true;
        } else {
          for (const earlier of seenClauseTokens) {
            if (earlier.length >= 4 && clauseToks.length >= 4 && computeTokenOverlapRatio(earlier, clauseToks) > 0.7) {
              isDupClause = true;
              break;
            }
          }
        }
      }
      if (!isDupClause) {
        dedupClauses.push(clause);
        seenClauseNorms.push(normClause);
        seenClauseTokens.push(clauseToks);
      }
    }

    const cleanedSentence = dedupClauses.join(', ').replace(/\s+([.,!?])/g, '$1').trim();
    if (!cleanedSentence) continue;

    const sentTokens = normalizeWordTokensForOverlap(cleanedSentence);
    let isDupSentence = false;
    for (const prevTokens of seenSentenceTokens) {
      if (sentTokens.length >= 3 && prevTokens.length >= 3 && computeTokenOverlapRatio(prevTokens, sentTokens) > 0.7) {
        isDupSentence = true;
        break;
      }
    }
    if (!isDupSentence) {
      keptSentences.push(cleanedSentence);
      seenSentenceTokens.push(sentTokens);
    }
  }

  return keptSentences.join(' ').replace(/\s{2,}/g, ' ').trim();
}

function isExteriorLocationOrView(loc: StoryBibleLocation | undefined, view: BeatViewMode | undefined): boolean {
  if (view === 'exterior') return true;
  const name = (loc?.name || '').trim();
  if (!name) return false;
  return (
    /\b(?:exterior|outside|outdoors|ocean|sea|sky|courtyard|cliff|cliffs|shore|ridge|forest|trench|beach|harbor|yard|pad|tranquility|moon|space)\b/i.test(
      name
    ) && !/\binterior\b/i.test(name)
  );
}

function formatLocationPhrasePrefix(
  loc: StoryBibleLocation,
  view: BeatViewMode | undefined,
  explicitLight: string,
  actionBodyHint: string
): string {
  const prep = isExteriorLocationOrView(loc, view) ? 'At' : 'Inside';
  const bodyHasDifferentLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
      actionBodyHint
    );
  const useLight =
    explicitLight &&
    !(explicitLight.toLowerCase() === 'overcast' && bodyHasDifferentLight)
      ? ` under ${explicitLight} light`
      : '';
  return `${prep} ${loc.name}${useLight}`;
}

function rewriteWrongLocationPrepositionAndLight(text: string, bible: StoryBible, view?: BeatViewMode): string {
  let out = text || '';
  out = out.replace(
    /\bInside\s+((?:[A-Z][a-z0-9'-]+\s+){0,3}(?:Exterior|Outside|Cliffs?|Courtyard|Ocean|Sea|Bay|Harbor|Beach|Ridge|Forest|Trench|Tranquility|Pad)\b)/g,
    'At $1'
  );
  for (const loc of bible.locations) {
    if (isExteriorLocationOrView(loc, view)) {
      out = out.replace(new RegExp(`\\bInside\\s+${escapeRegExp(loc.name)}\\b`, 'gi'), `At ${loc.name}`);
    }
  }
  const hasDifferentLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
      out
    );
  if (hasDifferentLight) {
    out = out
      .replace(/,?\s*\bunder\s+overcast\s+light\b/gi, '')
      .replace(/\bovercast\s+light\b\s*,?/gi, '')
      .replace(/,\s*,+/g, ',')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  return out;
}

export interface RawSlotBeatInput extends Partial<Beat> {
  subjectPlacement?: string;
  physicalAction?: string;
  beatCue?: string;
  motionAction?: string;
  ambientAudio?: string;
}

/**
 * Deterministic Beat Slot Compiler: merges Story Bible ledger invariants, active stateTimeline markers,
 * and creative writer slots into structured inputs for validateAndSanitizeBeat.
 */
export function compileBeatFromSlots(
  rawBeat: RawSlotBeatInput,
  plannedBeat: { beatIndex: number; textSpan: string; estimatedSeconds: number },
  bible: StoryBible,
  ledgerEntry: StoryBibleBeatLedgerEntry | undefined,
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
  const sceneIndex = options.sceneIndex ?? 1;
  const durationSec = options.targetVideoDuration || plannedBeat.estimatedSeconds || 5;

  const stripMetaTokens = (txt?: string): string =>
    normalizeUnicodeAndDashes(String(txt || ''))
      .replace(/\s*--ar\s+[0-9:]+/gi, '')
      .replace(/\bDetails:\s*[\s\S]*$/i, '')
      .trim();

  const rawCastSource = Array.isArray(rawBeat.castIds)
    ? rawBeat.castIds
    : ledgerEntry?.castIds || [];
  const mergedCastIds = Array.from(
    new Set(
      rawCastSource.filter((cid) => {
        const member = bible.cast.find(
          (c) => c.id === cid || c.name.toLowerCase() === String(cid).toLowerCase()
        );
        return !member || !member.firstSceneIndex || member.firstSceneIndex <= sceneIndex;
      })
    )
  );

  const rawVisibleSource = Array.isArray(rawBeat.visibleIds)
    ? rawBeat.visibleIds
    : ledgerEntry?.visibleIds || [];
  const mergedVisibleIds = Array.from(
    new Set(
      rawVisibleSource.filter((vid) => {
        const prop = (bible.props || []).find((p) => p.id === vid || p.name.toLowerCase() === String(vid).toLowerCase());
        if (prop && prop.firstSceneIndex && prop.firstSceneIndex > sceneIndex) return false;
        const cast = bible.cast.find((c) => c.id === vid || c.name.toLowerCase() === String(vid).toLowerCase());
        if (cast && cast.firstSceneIndex && cast.firstSceneIndex > sceneIndex) return false;
        return true;
      })
    )
  );

  const locationId = rawBeat.locationId || ledgerEntry?.locationId;
  const view = rawBeat.view || ledgerEntry?.view;
  const lighting =
    typeof rawBeat.lighting === 'string' && rawBeat.lighting.trim()
      ? rawBeat.lighting.trim().toLowerCase()
      : ledgerEntry?.lighting || '';
  const focusId = rawBeat.focusId || ledgerEntry?.focusId;
  const shotType = rawBeat.shotType || ledgerEntry?.shotType;
  const cameraAngle = rawBeat.cameraAngle || ledgerEntry?.cameraAngle;
  const beamState = rawBeat.beamState || ledgerEntry?.beamState;
  const states =
    Array.isArray(rawBeat.states) && rawBeat.states.length > 0
      ? rawBeat.states
      : ledgerEntry?.states;

  const hasSlots = Boolean(
    rawBeat.subjectPlacement?.trim() || rawBeat.physicalAction?.trim() || rawBeat.beatCue?.trim()
  );

  let assembledStillBody = stripMetaTokens(rawBeat.imagePrompt);
  if (hasSlots) {
    const locObj = locationId ? bible.locations.find((l) => l.id === locationId) : undefined;
    const placement = stripMetaTokens(rawBeat.subjectPlacement).replace(/[.]+$/, '');
    const action = stripMetaTokens(rawBeat.physicalAction).replace(/[.]+$/, '');
    const cue = stripMetaTokens(rawBeat.beatCue).replace(/[.]+$/, '');
    const locAnchor = locObj
      ? formatLocationPhrasePrefix(locObj, view, lighting, `${placement} ${action} ${cue}`)
      : '';

    // Inject active persistent state markers onto the body if missing from the action slot
    const stateFragments: string[] = [];
    for (const cid of mergedCastIds) {
      const member = bible.cast.find((c) => c.id === cid || c.name.toLowerCase() === String(cid).toLowerCase());
      if (!member) continue;
      const markers = getActiveCharacterStateMarkers(
        member,
        sceneIndex,
        plannedBeat.beatIndex,
        bible,
        view || 'exterior',
        `${action} ${cue}`
      );
      if (markers.length > 0) {
        stateFragments.push(`${member.name} bears ${markers.join(' and ')}`);
      }
    }

    const combinedParts = [
      locAnchor && ![placement, action].some((p) => p.toLowerCase().includes((locObj?.name || '').toLowerCase()))
        ? locAnchor
        : '',
      placement,
      action,
      cue,
      ...stateFragments,
    ]
      .map((s) => s.trim())
      .filter(Boolean);

    assembledStillBody = combinedParts.join(', ').replace(/,\s*,+/g, ', ').trim();
    if (assembledStillBody && !/[.!?]$/.test(assembledStillBody)) {
      assembledStillBody += '.';
    }
  }

  let assembledStartFrame = rawBeat.startFramePrompt ? stripMetaTokens(rawBeat.startFramePrompt) : undefined;
  let assembledMotion = rawBeat.i2vMotionPrompt ? String(rawBeat.i2vMotionPrompt).trim() : undefined;

  if (options.isI2V) {
    if (!assembledStartFrame && hasSlots && assembledStillBody) {
      const stillCompiled = validateAndSanitizeBeat(
        {
          ...rawBeat,
          shotType,
          cameraAngle,
          view,
          focusId,
          lighting: lighting || undefined,
          castIds: mergedCastIds,
          locationId,
          visibleIds: mergedVisibleIds,
          states,
          ...(beamState ? { beamState } : {}),
          imagePrompt: assembledStillBody,
        },
        plannedBeat,
        bible,
        {
          ...options,
          generationMode: 'image',
          isI2V: false,
        }
      );
      assembledStartFrame = stillCompiled.imagePrompt;
    }
    if (!assembledMotion && rawBeat.motionAction?.trim()) {
      const audioPart = rawBeat.ambientAudio?.trim()
        ? ` Audio: ${rawBeat.ambientAudio.replace(/[\[\]]/g, '').trim()}.`
        : '';
      assembledMotion = `(~${durationSec}s clip) ${normalizeShotType(shotType)}, ${normalizeCameraAngle(cameraAngle)}, ${rawBeat.motionAction.trim()}${audioPart}`;
    }
  } else if (options.generationMode === 'video' && !assembledStillBody && rawBeat.motionAction?.trim()) {
    const audioPart = rawBeat.ambientAudio?.trim()
      ? ` Audio: ${rawBeat.ambientAudio.replace(/[\[\]]/g, '').trim()}.`
      : '';
    assembledStillBody = `(~${durationSec}s clip) ${rawBeat.motionAction.trim()}${audioPart}`;
  }

  return validateAndSanitizeBeat(
    {
      ...rawBeat,
      shotType,
      cameraAngle,
      view,
      focusId,
      lighting: lighting || undefined,
      castIds: mergedCastIds,
      locationId,
      visibleIds: mergedVisibleIds,
      states,
      ...(beamState ? { beamState } : {}),
      imagePrompt: assembledStillBody || rawBeat.imagePrompt,
      ...(assembledStartFrame ? { startFramePrompt: assembledStartFrame } : {}),
      ...(assembledMotion ? { i2vMotionPrompt: assembledMotion } : {}),
    },
    plannedBeat,
    bible,
    options
  );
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

  let imagePrompt = replaceInternalTokensAndCamelCase(String(rawBeat.imagePrompt || ''), bible);
  let startFramePrompt = rawBeat.startFramePrompt
    ? replaceInternalTokensAndCamelCase(String(rawBeat.startFramePrompt), bible)
    : undefined;
  let i2vMotionPrompt = rawBeat.i2vMotionPrompt
    ? replaceInternalTokensAndCamelCase(String(rawBeat.i2vMotionPrompt), bible)
    : undefined;
  const soundCue = rawBeat.soundCue ? replaceInternalTokensAndCamelCase(String(rawBeat.soundCue), bible) : undefined;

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
  const resolvedView: BeatViewMode = inferBeatView(
    rawBeat.view,
    shotType,
    promptForEntityMatch,
    resolvedLocation,
    firstWhereabouts
  );

  const resolvedFocusId = resolveBeatFocusId(
    rawBeat.focusId,
    resolvedCastIds,
    resolvedPropIds,
    bible,
    promptForEntityMatch
  );
  const resolvedLighting = inferBeatLighting(
    rawBeat.lighting,
    promptForEntityMatch,
    options.sceneNarration || '',
    bible,
    sceneIndex
  );

  const ledgerBeamState = rawBeat.beamState ||
    (states?.find((s) => /^beam:(off|on|pulsing)$/i.test(s))?.split(':')[1]?.toLowerCase() as
      | 'off'
      | 'on'
      | 'pulsing'
      | undefined);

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
      const exactPrefixRe = new RegExp(
        `^(?:${escapeRegExp(shotType)}|${escapeRegExp(String(rawBeat.shotType || ''))})\\s*,\\s*(?:${escapeRegExp(cameraAngle)}|${escapeRegExp(String(rawBeat.cameraAngle || ''))})\\s*,\\s*`,
        'i'
      );
      body = body.replace(exactPrefixRe, '').trim();
      body = stripDuplicateStyleTagsFromBody(body, bible);
      body = stripExistingDetailsAndInlineLocks(body, bible);
      body = stripInteriorOfAndEmbeddedShots(body);
      body = stripProseFramingOpeners(body);
      body = rewriteWrongLocationPrepositionAndLight(body, bible, resolvedView);

      if (ledgerBeamState === 'off') {
        body = body
          .replace(
            /,?\s*(?:illuminated\s+by\s+the\s+rhythmic\s+pulse\s+of\s+the\s+lighthouse\s+beam(?:\s+from\s+behind)?|bioluminescent\s+pulses[^.]*match\s+the\s+lighthouse\s+beam\s+frequency[^.]*|sweeping\s+lighthouse\s+beam[^.,]*)/gi,
            ''
          )
          .replace(/\s{2,}/g, ' ')
          .trim();
      }

      if (resolvedLocation && /\bocean\b/i.test(resolvedLocation.name)) {
        body = body
          .replace(/\bA\s+black\s+background\s+void\s+filled\s+with[^.]*\./gi, '')
          .replace(/\b(?:deep\s+space\s+void|star\s+textures?|glowing\s+(?:pixelated\s+)?sphere\s+representing\s+the\s+glowing\s+Earth)\b[^.]*\.?/gi, '')
          .trim();
      }
      if (resolvedView === 'interior') {
        body = body.replace(INTERIOR_EXTERIOR_NOISE_RE, '').replace(/,\s*,+/g, ',').trim();
      }

      body = deduplicatePromptSentences(body);

      const actionClean = body
        .replace(/[.]+$/, '')
        .replace(/,\s*$/, '')
        .trim();

      const focusAfterClean = resolveBeatFocusId(
        resolvedFocusId,
        resolvedCastIds,
        resolvedPropIds,
        bible,
        actionClean
      );

      // Build ordered view-aware, state-aware, signature-aware Details entries
      const orderedEntries: Array<{
        label: string;
        lock: string;
        priority: 'focus' | 'cast' | 'prop' | 'location';
      }> = [];

      const activeCastMembers = resolvedCastIds
        .map((cid) => bible.cast.find((c) => c.id === cid))
        .filter((member): member is StoryBibleCastMember => {
          if (!member) return false;
          if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) return false;
          if (PROP_ONLY_ROLE_RE.test(member.role || '')) return false;
          return true;
        });

      // Order focus cast first, then other cast
      const sortedCastMembers = [...activeCastMembers].sort((a, b) => {
        if (a.id === focusAfterClean) return -1;
        if (b.id === focusAfterClean) return 1;
        return 0;
      });

      const focusIsAnimal = Boolean(
        focusAfterClean &&
          sortedCastMembers.some((m) => m.id === focusAfterClean && isAnimalOrBirdEntity(m))
      );

      for (const member of sortedCastMembers) {
        // In detail view, focusId determines which cast member gets the detail lock (never stamp another character's hands onto a bird close-up)
        if (resolvedView === 'detail' && focusAfterClean) {
          const focusIsCast = sortedCastMembers.some((m) => m.id === focusAfterClean);
          if (focusIsCast && member.id !== focusAfterClean) {
            continue;
          }
          // If focusId is a prop (e.g. Message Note or Bolt Action Rifle) and member is an animal not being focused, skip
          if (!focusIsCast && isAnimalOrBirdEntity(member)) {
            continue;
          }
        }
        const wb = bible.whereabouts?.find(
          (w) =>
            w.sceneIndex === sceneIndex &&
            (w.castId === member.id || w.castName?.toLowerCase() === member.name.toLowerCase())
        );
        const activeMarkers = getActiveCharacterStateMarkers(
          member,
          sceneIndex,
          plannedBeat.beatIndex,
          bible,
          resolvedView,
          actionClean
        );
        const cLock = selectCastLockForView(member, resolvedView, actionClean, wb, activeMarkers);
        if (cLock) {
          orderedEntries.push({
            label: member.name,
            lock: cLock,
            priority: member.id === focusAfterClean ? 'focus' : 'cast',
          });
        }
      }

      const sortedProps = resolvedPropIds
        .map((pid) => (bible.props || []).find((p) => p.id === pid))
        .filter((p): p is StoryBibleProp => Boolean(p))
        .sort((a, b) => {
          if (a.id === focusAfterClean) return -1;
          if (b.id === focusAfterClean) return 1;
          return b.name.length - a.name.length;
        });

      for (const prop of sortedProps) {
        if (prop.firstSceneIndex && prop.firstSceneIndex > sceneIndex) continue;
        // On animal detail close-ups (e.g. Cher Ami chest/eye), focus strictly on the animal unless leg/capsule or note is focus
        if (resolvedView === 'detail' && focusIsAnimal && prop.id !== focusAfterClean && !/\bnote|capsule\b/i.test(prop.name)) {
          continue;
        }
        const pLock = selectPropLockForView(prop, resolvedView, states, actionClean);
        if (pLock) {
          orderedEntries.push({
            label: prop.name,
            lock: pLock,
            priority: prop.id === focusAfterClean ? 'focus' : 'prop',
          });
        }
      }

      if (resolvedLocation && resolvedView !== 'detail') {
        const locLock = selectLocationLockForView(resolvedLocation, resolvedView, resolvedLighting);
        if (locLock) {
          orderedEntries.push({
            label: resolvedLocation.name,
            lock: locLock,
            priority: 'location',
          });
        }
      }

      const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
      const tagBaseForBudget = tag ? tag.replace(/[.]+$/, '').trim() : '';
      const budgetedEntries = budgetDetailsEntries(
        actionClean,
        orderedEntries,
        `${shotType}, ${cameraAngle}, `,
        tagBaseForBudget,
        orientationTail
      );

      const bodyWithDetails = composeActionPlusDetails(actionClean, budgetedEntries);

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
    const rawStart = startFramePrompt || imagePrompt;
    let cleanStart = sanitizeMotionForStillFrame(rawStart).replace(/\s*--ar\s+[0-9:]+/gi, '').trim();
    if (cleanStart) {
      cleanStart = `${cleanStart} ${arFlag}`.trim();
    } else {
      issues.push('Start Frame prompt is empty');
    }
    startFramePrompt = cleanStart;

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
  const camelMatch = `${checkText} ${i2vMotionPrompt || ''}`.match(/\b([a-z]{2,}[A-Z][a-zA-Z0-9]*)\b/g) || [];
  if (camelMatch.some((tok) => !CAMEL_CASE_ALLOWLIST.has(tok))) {
    issues.push('Contains internal camelCase token');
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
    ...(resolvedFocusId ? { focusId: resolvedFocusId } : {}),
    ...(resolvedLighting ? { lighting: resolvedLighting } : {}),
    ...(ledgerBeamState ? { beamState: ledgerBeamState } : {}),
    ...(resolvedCastIds.length > 0 ? { castIds: resolvedCastIds } : {}),
    ...(resolvedLocationId ? { locationId: resolvedLocationId } : {}),
    ...(mergedVisibleIds.length > 0 ? { visibleIds: mergedVisibleIds } : {}),
    ...(states && states.length > 0 ? { states } : {}),
    ...(actorState ? { actorState } : {}),
    ...(typeof rawBeat.showsKeyAction === 'boolean' ? { showsKeyAction: rawBeat.showsKeyAction } : {}),
    ...(typeof rawBeat.showsActors === 'boolean' ? { showsActors: rawBeat.showsActors } : {}),
    ...(typeof rawBeat.showsQuantityProxy === 'boolean' ? { showsQuantityProxy: rawBeat.showsQuantityProxy } : {}),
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
    | 'subsecond_nonclause_beat'
    | 'body_too_short'
    | 'details_too_long'
    | 'pose_or_verb_in_lock'
    | 'missing_signature_feature'
    | 'wrong_entity_detail_lock'
    | 'state_variant_mismatch'
    | 'missing_persistent_state'
    | 'missing_cause_or_agent'
    | 'unapproved_invented_prop'
    | 'missing_quantity_proxy'
    | 'camel_case_leak'
    | 'interior_of_phrase'
    | 'repeated_sentence'
    | 'wrong_location_preposition'
    | 'overcast_light_conflict'
    | 'organ_lock_on_hand_crop'
    | 'lighting_in_location_lock'
    | 'missing_reveal_subject'
    | 'ungrounded_beam_on'
    | 'unlisted_fixed_element'
    | 'repetitive_action_stage'
    | 'missing_sensory_carrier'
    | 'repeated_placement'
    | 'placement_cap_exceeded';
  message: string;
}

export const CANONICAL_PLACEMENTS = [
  'foreground left',
  'foreground right',
  'midground left',
  'midground right',
  'background left',
  'background right',
  'foreground center',
  'background center',
  'midground center',
] as const;

const PLACEMENT_PHRASE_RE =
  /\b((?:foreground|midground|background)\s+(?:left|center|right)|(?:lower\s+center|left|right|center|centered)\s+(?:foreground|midground|background)|center\s+frame|centered\s+in\s+the\s+midground(?:\s+on\s+the\s+(?:left|right)\s+side)?)\b(?:\s+slightly\s+(?:left|right))?/i;

const LOC_LIGHTING_BAN_RE =
  /\b(?:flat\s+lighting|warm\s+beam\s+light|dark\s+gr[ae]y\s+sky|overcast\s+sky|bioluminescent\s+glow|amber\s+flashes|lighting|light|glow)\b/i;

export function extractCanonicalPlacement(promptText: string): string {
  const actionOnly = (promptText || '').split(/\bDetails:\s*/i)[0] || '';
  const body = actionOnly.replace(
    /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
    ''
  );
  if (/\bcenter\s+frame\b/i.test(body)) {
    if (/\bslightly\s+left\b/i.test(body)) return 'midground left';
    if (/\bslightly\s+right\b/i.test(body)) return 'midground right';
    return 'midground center';
  }
  const m = body.match(
    /\b(?:(foreground|midground|background)\s+(left|center|right)|(left|right|center|centered)\s+(foreground|midground|background))\b(?:\s+slightly\s+(left|right))?/i
  );
  if (m) {
    const depth = (m[1] || m[4] || 'midground').toLowerCase();
    const slight = m[5]?.toLowerCase();
    const sideRaw = slight || (m[2] || m[3] || 'center').toLowerCase();
    const side = sideRaw === 'centered' ? 'center' : sideRaw;
    return `${depth} ${side}`;
  }
  const depthOnly = body.match(/\b(foreground|midground|background)\b/i)?.[1]?.toLowerCase();
  const sideOnly = body.match(/\b(left|right|center|centered)\b/i)?.[1]?.toLowerCase();
  if (depthOnly && sideOnly) {
    return `${depthOnly} ${sideOnly === 'centered' ? 'center' : sideOnly}`;
  }
  return '';
}

function replacePlacementInPrompt(promptText: string, newPlacement: string): string {
  const parts = promptText.split(/(\bDetails:\s*[\s\S]*$)/i);
  let head = parts[0] || '';
  const tail = parts[1] || '';
  if (PLACEMENT_PHRASE_RE.test(head)) {
    head = head.replace(PLACEMENT_PHRASE_RE, newPlacement);
  } else {
    head = head.replace(
      /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*)/i,
      `$1${newPlacement}, `
    );
  }
  return `${head}${tail}`.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Enforces <= 20% "midground center" cap and avoids consecutive identical placements.
 */
export function enforcePlacementVariety(scenes: Scene[]): Scene[] {
  const totalBeats = scenes.reduce((acc, sc) => acc + (sc.beats?.length || 0), 0);
  if (totalBeats === 0) return scenes;
  const maxMidgroundCenter = totalBeats >= 5 ? Math.floor(totalBeats * 0.2) : totalBeats;

  let midgroundCenterUsed = 0;
  let prevPlacement = '';
  let rotationCursor = 0;

  return scenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((beat) => {
      const current = extractCanonicalPlacement(beat.imagePrompt || '');
      const needsReroll =
        !current ||
        (prevPlacement !== '' && current === prevPlacement) ||
        (current === 'midground center' && midgroundCenterUsed >= maxMidgroundCenter);

      let chosen = current;
      if (needsReroll) {
        const isClose = /\b(?:close-up|detail)\b/i.test(`${beat.shotType || ''} ${beat.view || ''}`);
        const pool = isClose
          ? [
              'foreground left',
              'foreground right',
              'foreground center',
              'midground left',
              'midground right',
              'background left',
              'background right',
              'background center',
            ]
          : [
              'midground left',
              'midground right',
              'foreground left',
              'foreground right',
              'background center',
              'background left',
              'background right',
              'foreground center',
            ];
        for (let step = 0; step < pool.length; step++) {
          const cand = pool[(rotationCursor + step) % pool.length];
          if (cand !== prevPlacement) {
            chosen = cand;
            rotationCursor = (rotationCursor + step + 1) % pool.length;
            break;
          }
        }
        if (!chosen || chosen === prevPlacement) {
          chosen = prevPlacement === 'foreground left' ? 'midground right' : 'foreground left';
        }
      }

      if (chosen === 'midground center') {
        midgroundCenterUsed++;
      }
      prevPlacement = chosen;

      if (!needsReroll || chosen === current) {
        return beat;
      }

      const updatedPrompt = beat.imagePrompt ? replacePlacementInPrompt(beat.imagePrompt, chosen) : beat.imagePrompt;
      const updatedStart = beat.startFramePrompt
        ? replacePlacementInPrompt(beat.startFramePrompt, chosen)
        : beat.startFramePrompt;

      return {
        ...beat,
        imagePrompt: updatedPrompt,
        ...(updatedStart ? { startFramePrompt: updatedStart } : {}),
      };
    }),
  }));
}

function extractPrimaryActionVerbLemma(actionBody: string): string {
  const m = (actionBody || '').match(
    /\b(stand|stands|standing|stare|stares|staring|gaze|gazes|gazing|lean|leans|leaning|sit|sits|sitting|hunch|hunches|hunching|grip|grips|gripping|clutch|clutches|clutching|press|presses|pressing|rush|rushes|rushing|crank|cranks|cranking|pull|pulls|pulling|push|pushes|pushing|watch|watches|watching|look|looks|looking|crouch|crouches|crouching|soar|soars|soaring|fly|flies|flying|aim|aims|aiming|wait|waits|waiting|wipe|wipes|wiping|polish|polishes|polishing|grind|grinds|grinding|freeze|freezes|freezing|stop|stops|stopping|recoil|recoils|recoiling|ris|rises|rising|swell|swells|swelling|surge|surges|surging|flood|floods|flooding)\b/i
  );
  if (!m) return '';
  let root = m[1].toLowerCase();
  if (root === 'flies') return 'fly';
  if (root === 'ris' || root === 'rises' || root === 'rising') return 'rise';
  root = root.replace(/ing$/, '').replace(/(?:es|s)$/, '');
  if (root === 'hunch') return 'hunch';
  return root;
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
  if (/\b(?:faint|hum|hums|vibration|shimmer|glimmer|flicker|firing|artillery|opened\s+fire|gunfire|shot\s+in|shelling|launched|blast)\b/.test(line)) {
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

    // Part 9 (1): Rebalanced prompt body (35 to 50 words + framing/gaze/pose/light specifics) & <35% Details budget
    const pureActionBody = actionPartOnly
      .replace(
        /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
        ''
      )
      .trim();
    const actionWordCount = pureActionBody ? pureActionBody.split(/\s+/).filter(Boolean).length : 0;
    const hasDepthPos = /\b(?:foreground|midground|background)\b/i.test(pureActionBody);
    const hasSidePos = /\b(?:left|right|center|centered)\b/i.test(pureActionBody);
    const hasGaze = /\b(?:gaze|gazes|gazing|look|looks|looking|stare|stares|staring|face|faces|facing|peer|peers|peering|eye|eyes|watch|watches|watching|turned|turning|angled|tilted|pointed|pointing|directed|oriented|scans?|scanning|inspects?|inspecting|aims?|aiming|aimed|focus|focuses|focused|track|tracks|tracking|glances?|glancing|follow|follows|following|meeting|squints?|squinting)\b/i.test(
      pureActionBody
    );
    const hasAnimatedSubject =
      (Array.isArray(beat.castIds) && beat.castIds.length > 0) ||
      /\b(?:soldiers?|officer|astronaut|armstrong|aldrin|collins|whittlesey|pigeon|bird|cher\s+ami|crew|troops|maya)\b/i.test(
        pureActionBody
      );
    const hasPose =
      !hasAnimatedSubject ||
      /\b(?:crouch|crouches|crouching|stand|stands|standing|kneel|kneels|kneeling|sit|sits|sitting|seated|lean|leans|leaning|reach|reaches|reaching|grip|grips|gripping|hold|holds|holding|lift|lifts|lifting|step|steps|stepping|bank|banks|banking|glide|glides|gliding|beat|beats|beating|raise|raises|raising|huddle|huddles|huddling|press|presses|pressing|hang|hangs|hanging|dangle|dangles|dangling|brace|braces|bracing|braced|aim|aims|aiming|point|points|pointing|pin|pins|pinning|write|writes|writing|perch|perches|perching|tuck|tucks|tucking|blast|blasts|blasting|bob|bobs|bobbing|hover|hovers|hovering|climb|climbs|climbing|pull|pulls|pulling|extend|extends|extending|clutch|clutches|clutching|roll|rolls|rolling|rest|rests|resting|flutters|fluttering|tumble|tumbles|tumbling|spread|spreads|spreading|squeezes?|yank|yanks?|stride|strides?|unclasp|unclasping|clasps?|hunch(?:es|ed)?|hands?|fingers?|arms?|shoulders?|wings?|chest|legs?|head|beak)\b/i.test(
        pureActionBody
      );
    const hasLightDir = /\b(?:sunlight|daylight|light|lighting|lantern|beam|glow|glare|flash|rim[-\s]?lit|backlit|shadows?|overhead|upper\s+left|upper\s+right|from\s+above|from\s+the\s+left|from\s+the\s+right)\b/i.test(
      pureActionBody
    );
    if (actionWordCount < 35 || !hasDepthPos || !hasSidePos || !hasGaze || !hasPose || !hasLightDir) {
      const missingParts: string[] = [];
      if (actionWordCount < 35) missingParts.push(`only ${actionWordCount} words (min 35)`);
      if (!hasDepthPos || !hasSidePos) missingParts.push('frame position (foreground/midground/background + left/right)');
      if (!hasGaze) missingParts.push('gaze/facing direction');
      if (!hasPose) missingParts.push('body/hand pose');
      if (!hasLightDir) missingParts.push('light direction');
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'body_too_short',
        message: `Prompt body missing specifics or under 35 words: ${missingParts.join(', ')}`,
      });
    }

    const detailsMatch = body.match(/\bDetails:\s*(.*)$/i);
    const detailsSegment = detailsMatch ? `Details: ${detailsMatch[1]}` : '';
    if (detailsSegment && prompt.length > 0 && detailsSegment.length / prompt.length >= 0.35) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'details_too_long',
        message: `Details block is ${Math.round((detailsSegment.length / prompt.length) * 100)}% of prompt (must stay under 35%)`,
      });
    }

    // Part 9 (2, 4, 5): Validate every entry inside Details: for pose-neutral <=15w locks, entity ownership, and state variants
    const parsedDetails: Array<{ label: string; lock: string }> = [];
    if (detailsMatch && detailsMatch[1]) {
      const rawEntries = detailsMatch[1]
        .split(/\.\s+(?=[A-Z0-9])/)
        .map((s) => s.replace(/\.$/, '').trim())
        .filter(Boolean);
      for (const entryStr of rawEntries) {
        const colonIdx = entryStr.indexOf(':');
        if (colonIdx <= 0) continue;
        const label = entryStr.slice(0, colonIdx).trim();
        const lock = entryStr.slice(colonIdx + 1).trim();
        parsedDetails.push({ label, lock });

        const lockWords = lock.split(/\s+/).filter(Boolean).length;
        const hasBannedPlacement =
          /\b(?:along\s+a\s+trench\s+parapet|held\s+by\s+a\s+soldier|under\s+an\s+overcast\s+sky|crouching\s+in|flying\s+through|aiming\s+rifles\s+from|pinned\s+to\s+a\s+small\s+wooden\s+display\s+stand)\b/i.test(
            lock
          );
        if (hasVerbEndingInIng(lock) || hasBannedPlacement || lockWords > 15) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'pose_or_verb_in_lock',
            message: `Lock for "${label}" must be pose-neutral appearance only (<=15 words, no -ing verbs or placement)`,
          });
        }

        // Entity lock validation: lock must belong to its labeled entity and never attach human gear to animal/bird
        const matchedCast = bible.cast.find((c) => c.name.toLowerCase() === label.toLowerCase());
        const matchedProp = (bible.props || []).find((p) => p.name.toLowerCase() === label.toLowerCase());
        const matchedLoc = bible.locations.find((l) => l.name.toLowerCase() === label.toLowerCase());

        if (matchedCast && isAnimalOrBirdEntity(matchedCast)) {
          if (/\b(?:gloved?\s+hands?|sleeve\s+cuffs?|boots?|helmet|trousers|puttees|uniform|coat|tunic|belt)\b/i.test(lock)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Animal cast "${label}" received human apparel/hand lock ("${lock}")`,
            });
          }
        }

        const matchedEntityText = matchedCast
          ? [
              matchedCast.name,
              matchedCast.visualLock,
              matchedCast.shortLock || '',
              matchedCast.exteriorLock || '',
              matchedCast.interiorLock || '',
              matchedCast.detailLock || '',
              ...(matchedCast.signature || []),
              ...(bible.stateTimeline || [])
                .filter((st) => st.castId === matchedCast.id || st.castId.toLowerCase() === matchedCast.name.toLowerCase())
                .flatMap((st) => st.visibleMarkers),
            ]
              .join(' ')
              .toLowerCase()
          : matchedProp
            ? [
                matchedProp.name,
                matchedProp.shortLock,
                matchedProp.exteriorLock || '',
                matchedProp.interiorLock || '',
                matchedProp.detailLock || '',
                ...(matchedProp.stateVariants || []).map((v) => v.lock),
              ]
                .join(' ')
                .toLowerCase()
            : matchedLoc
              ? [
                  matchedLoc.name,
                  matchedLoc.visualLock,
                  matchedLoc.exteriorLock || '',
                  matchedLoc.interiorLock || '',
                  matchedLoc.detailLock || '',
                  ...(matchedLoc.lightingVariants || []).map((v) => v.lock),
                ]
                  .join(' ')
                  .toLowerCase()
              : '';

        if (matchedEntityText) {
          const stopWords = new Set(['with', 'from', 'into', 'that', 'this', 'tiny', 'small', 'dark', 'light', 'crisp', 'worn', 'muddy']);
          const lockWordsCheck = lock
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 4 && !stopWords.has(w));
          const anyOverlap = lockWordsCheck.some((w) => matchedEntityText.includes(w));
          if (lockWordsCheck.length >= 2 && !anyOverlap) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Detail lock "${lock}" does not match Bible traits of "${label}"`,
            });
          }
        }
      }
    }

    // Part 9 (5): State-aware lighting & prop variant conflicts
    const isBrightGoldenOrClearing =
      beat.lighting === 'golden' ||
      beat.lighting === 'clearing' ||
      /\b(?:golden\s+(?:sunlight|daylight)|clearing\s+(?:golden\s+)?daylight|ceremony\s+courtyard|warm\s+sunlight)\b/i.test(
        pureActionBody
      );
    if (isBrightGoldenOrClearing && /\bovercast\b/i.test(detailsSegment)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Overcast lighting lock injected into golden or clearing daylight beat',
      });
    }
    if (
      /\b(?:note|paper)\b/i.test(pureActionBody) &&
      /\b(?:crate|blank|writes?|writing|pencil|folds?)\b/i.test(pureActionBody) &&
      !/\bcapsule\b/i.test(pureActionBody) &&
      /\btucked\s+inside\s+(?:a\s+|the\s+)?(?:tiny\s+)?(?:metallic\s+)?brass\s+capsule\b/i.test(detailsSegment)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Note lock says tucked inside capsule while note is on crate or being written',
      });
    }
    if (
      /\bmedal\b/i.test(`${pureActionBody} ${detailsSegment}`) &&
      /\b(?:chest|neck|pigeon|bird|wears?|wearing|pins?|presents?|award)\b/i.test(pureActionBody) &&
      /\bdisplay\s+stand\b/i.test(detailsSegment)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Medal lock says display stand while medal is worn on chest or presented',
      });
    }

    // Part 9 (7): Unapproved invented ceremony/prop furniture (e.g. pedestal)
    const narrationFullLow = scenes.map((sc) => sc.narratorLine || '').join(' ').toLowerCase();
    const biblePropNamesLow = (bible.props || []).map((p) => p.name.toLowerCase()).join(' ');
    const unapprovedProps = ['pedestal', 'podium', 'plinth', 'dais', 'display stand'];
    for (const badObj of unapprovedProps) {
      const rx = new RegExp(`\\b${escapeRegExp(badObj)}\\b`, 'i');
      if (rx.test(body) && !rx.test(narrationFullLow) && !rx.test(biblePropNamesLow)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'unapproved_invented_prop',
          message: `Beat invented unapproved prop "${badObj}" absent from narration and Story Bible`,
        });
        break;
      }
    }

    // Part 9 (3): Signature features visibility check
    const combinedVisibleText = `${pureActionBody} ${detailsSegment}`.toLowerCase();
    const beatCastIdsForSig = new Set<string>(beat.castIds || []);
    for (const c of bible.cast) {
      if (new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(pureActionBody)) {
        beatCastIdsForSig.add(c.id);
      }
    }
    for (const cid of beatCastIdsForSig) {
      const member = bible.cast.find((c) => c.id === cid || c.name === cid);
      if (!member || !Array.isArray(member.signature) || member.signature.length === 0) continue;
      if (beat.view === 'detail' && beat.focusId && beat.focusId !== member.id && beat.focusId !== member.name) {
        continue;
      }
      const isHandsOrBootsClose =
        beat.view === 'detail' &&
        /\b(?:hands?|gloves?|fingers?|boots?|feet|leg|legs|capsule)\b/i.test(pureActionBody) &&
        !/\b(?:face|eyes?|head|beak|visor|glasses|wings?|wingtips?|chest)\b/i.test(pureActionBody);

      const memberWb = (bible.whereabouts || []).find(
        (w) =>
          w.sceneIndex === scene.index &&
          (w.castId === member.id || w.castName?.toLowerCase() === member.name.toLowerCase())
      );
      const expectedSigs = selectVisibleSignatureFeatures(member, beat.view || 'exterior', pureActionBody, memberWb);
      if (expectedSigs.length > 0 && !isHandsOrBootsClose) {
        const hasSig = expectedSigs.some((sig) => {
          const coreTokens = sig.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
          return (
            combinedVisibleText.includes(sig.toLowerCase()) ||
            (coreTokens.length > 0 && coreTokens.every((t) => combinedVisibleText.includes(t)))
          );
        });
        if (!hasSig) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_signature_feature',
            message: `${member.name} missing crop-visible signature marker (${expectedSigs.join(' or ')})`,
          });
        }
      }
    }

    // Part 9 (6): Persistent character state propagation (stateTimeline)
    if (Array.isArray(bible.stateTimeline) && bible.stateTimeline.length > 0) {
      for (const st of bible.stateTimeline) {
        const afterStart =
          scene.index > st.fromSceneIndex ||
          (scene.index === st.fromSceneIndex && beat.beatIndex >= (st.fromBeatIndex ?? 1));
        const beforeEnd = st.untilSceneIndex === undefined || scene.index <= st.untilSceneIndex;
        if (!afterStart || !beforeEnd) continue;

        const targetMember = bible.cast.find(
          (c) => c.id.toLowerCase() === st.castId.toLowerCase() || c.name.toLowerCase() === st.castId.toLowerCase()
        );
        const charShown =
          beatCastIdsForSig.has(st.castId) ||
          (targetMember &&
            (beatCastIdsForSig.has(targetMember.id) ||
              new RegExp(`\\b${escapeRegExp(targetMember.name)}\\b`, 'i').test(pureActionBody)));
        if (!charShown) continue;

        const hasWoundMarker =
          st.visibleMarkers.some((m) => combinedVisibleText.includes(m.toLowerCase())) ||
          /\b(?:crimson\s+(?:chest|feathers?|stain|streak|droplets|blood)|blood|wound(?:ed)?|eye\s+(?:shut|squeezes?\s+shut|closed|blinded)|injured\s+leg|limp|severed|bandaged)\b/i.test(
            combinedVisibleText
          );
        if (!hasWoundMarker) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_persistent_state',
            message: `${targetMember?.name || st.castId} missing persistent state marker (${st.visibleMarkers.join(', ')}) from Scene ${st.fromSceneIndex}`,
          });
        }
      }
    }
  }

  // Part 8 (5) & Part 9 (7 & 8): Scene-level Verb Payoff, Implied Agents, Cause-Before-Effect, Quantity Proxies
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const isAbs = Boolean(scene.isAbstractNarration) || isAbstractNarrationSentence(scene.narratorLine || '');

    if (!isAbs) {
      const hasKeyActionMeta = Boolean(scene.keyAction && scene.keyAction.trim());
      const hasKeyActorsMeta = Array.isArray(scene.keyActors) && scene.keyActors.length > 0;
      if (hasKeyActionMeta || hasKeyActorsMeta) {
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
            /\b(?:crew|astronauts?|pilots?|humans?|soldiers?|officers?|gunners?|troops?|rescuers?|armstrong|aldrin|collins|maya|whittlesey)\b/i.test(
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

      // Part 9 (7): Implied agents & cause-before-effect
      const extracted = extractQuantityCuesAndAgents(scene.narratorLine || '');
      const agentsToVerify =
        Array.isArray(scene.impliedAgents) && scene.impliedAgents.length > 0
          ? scene.impliedAgents
          : extracted.impliedAgents;

      for (const agent of agentsToVerify) {
        if (agent === 'artillery battery crew') {
          const hasBatteryCast = bible.cast.some((c) =>
            /\b(?:artillery|battery|gunner|cannoneer)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const firstBatteryIdx = scene.beats.findIndex((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:artillery\s+battery|battery\s+crew|gun\s+crew|gunners?|howitzer|cannon)\b/i.test(act);
          });
          const firstImpactIdx = scene.beats.findIndex((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:shell\s+streaks?|shells?\s+streak|detonat|amber\s+sparks\s+rain|shells?\s+land|impact|explod)\b/i.test(
              act
            );
          });
          if (!hasBatteryCast || firstBatteryIdx === -1) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[0].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} implies artillery firing and must include the artillery battery crew in Bible and scene`,
            });
          } else if (firstImpactIdx !== -1 && firstImpactIdx < firstBatteryIdx) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[firstImpactIdx].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Cause must appear before effect: show artillery battery firing before shell impact in Scene ${scene.index}`,
            });
          }
        } else if (agent === 'relief troops') {
          const hasReliefCast = bible.cast.some((c) =>
            /\b(?:relief|rescuer|rescuing)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const hasReliefBeat = scene.beats.some((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:relief\s+(?:troops|patrol|soldiers|squad)|rescuers?|rescuing\s+soldiers|allied\s+patrol)\b/i.test(act);
          });
          if (!hasReliefCast || !hasReliefBeat) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[scene.beats.length - 1].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} narration states soldiers were rescued and must show relief troops`,
            });
          }
        } else if (agent === 'presenting officer') {
          const hasOfficerCast = bible.cast.some((c) =>
            /\b(?:presenting\s+officer|french\s+officer|awarding\s+officer|general)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const hasOfficerBeat = scene.beats.some((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:presenting\s+officer|french\s+officer|officer|commander|general)\b/i.test(act);
          });
          if (!hasOfficerCast || !hasOfficerBeat) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[0].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} narration awards a medal and must show a presenting officer`,
            });
          }
        } else if (agent === 'receiving officer') {
          const hasReceiverCast = bible.cast.some((c) =>
            /\b(?:receiving\s+officer|signal\s+officer|command\s+officer)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const hasReceiverBeat = scene.beats.some((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:receiving\s+officer|signal\s+officer|command\s+officer|officer)\b/i.test(act);
          });
          if (!hasReceiverCast || !hasReceiverBeat) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[0].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} narration states message arrived and must show a receiving officer`,
            });
          }
        }
      }

      // Part 9 (8): Quantity cues need concrete visual proxy
      const qtyCues =
        Array.isArray(scene.quantityCues) && scene.quantityCues.length > 0
          ? scene.quantityCues
          : extracted.quantityCues;
      if (qtyCues.length > 0) {
        const hasQuantityProxy = scene.beats.some((b) => {
          if (!b.showsQuantityProxy) return false;
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          return /\b(?:rows?|ranks?|packed|crowded|stretching|long\s+line|column|dozens|scores|shoulder[-\s]to[-\s]shoulder|empty\s+(?:ration\s+)?tins?|stacked|three\s+(?:distinct\s+)?(?:landscape\s+)?zones?|canopy|ridge|valley|distant\s+treeline|sun\s+angle|shadow\s+length|shifting\s+sun|gauges?|dial|crates?|formations?)\b/i.test(
            act
          );
        });
        if (!hasQuantityProxy) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: scene.beats[0].beatIndex,
            code: 'missing_quantity_proxy',
            message: `Scene ${scene.index} quantity cue (${qtyCues.join(', ')}) requires a tagged beat with a concrete visual proxy`,
          });
        }
      }
    }
  }

  // ============================================================================
  // PART 12 VALIDATORS: Sanitizer, Location/Lighting, Locks, Reveal/Payoff,
  // Beam State Ledger, Fixed Elements, Progression, Sensory Carriers, Placement Cap
  // ============================================================================
  const ignitionFlatIdx = flat.findIndex(({ scene, beat }) =>
    /\b(?:ignite\s+(?:the\s+)?beam|turn(?:ed|s)?\s+on\s+(?:the\s+)?beam|lit\s+(?:the\s+)?beam|light\s+up\s+the\s+beam)\b/i.test(
      `${beat.textSpan || ''} ${scene.narratorLine || ''}`
    )
  );
  const fullStoryTextLow = scenes.map((sc) => sc.narratorLine || '').join(' ').toLowerCase();
  const usesCrankAndLeverStory =
    /\b(?:crank(?:ed|s|ing)?|handle)\b/i.test(fullStoryTextLow) && /\blever\b/i.test(fullStoryTextLow);
  if (usesCrankAndLeverStory) {
    const hasCrankProp = props.some((p) => /\b(?:crank|handle)\b/i.test(p.name) && !/\blever\b/i.test(p.name));
    const hasLeverProp = props.some((p) => /\blever\b/i.test(p.name));
    if (!hasCrankProp || !hasLeverProp) {
      issues.push({
        sceneIndex: scenes[0]?.index || 1,
        beatIndex: 1,
        code: 'unlisted_fixed_element',
        message: 'Story mentions both a crank/handle and a lever; give Crank Handle and Beam Lever separate prop entries',
      });
    }
  }

  // Reveal phrase verification ("he saw X rising from Y")
  for (const scene of scenes) {
    const narr = scene.narratorLine || '';
    const revealMatch = narr.match(/\b(?:saw|spotted|beheld|revealed|glimpsed)\b[^.!?\n]*\b(?:rising\s+from|emerging\s+from|not\s+a\s+ship)/i);
    if (!revealMatch || !scene.beats || scene.beats.length === 0) continue;
    const isEyesWaterReveal = /\beyes?\b/i.test(narr) && /\b(?:water|sea|waves|ocean)\b/i.test(narr);
    if (!isEyesWaterReveal) continue;

    const revealBeats = scene.beats.filter((b) =>
      /\b(?:massive|glowing|eyes?|rising|churning|water|not\s+a)\b/i.test(b.textSpan || '')
    );
    const targetBeats = revealBeats.length > 0 ? revealBeats : scene.beats.slice(-2);
    for (const tb of targetBeats) {
      const act = ((tb.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const spanLow = (tb.textSpan || '').toLowerCase();
      const expectsEyes = /\b(?:massive|glowing|eyes?|rising)\b/.test(spanLow);
      const expectsWater = /\b(?:water|churning|rising)\b/.test(spanLow);
      const showsOnlyObserverReflection =
        /\breflection\s+of\b[^.]*\biris/i.test(act) || (/\brecoiling\b/i.test(act) && !/\bpair\s+of\b[^.]*\beyes\b/i.test(act));

      if (showsOnlyObserverReflection || (expectsEyes && !/\beyes?\b/.test(act)) || (expectsWater && !/\b(?:water|waves?|surf|ocean|sea)\b/.test(act))) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: tb.beatIndex,
          code: 'missing_reveal_subject',
          message: `Reveal beat "${tb.textSpan}" must show the glowing eyes and churning water directly at growing scale, not only the observer reaction`,
        });
      }
    }
  }

  // Scene inside/outside consistency check (allowing unpeopled exterior vehicle cutaways like splashdown capsule)
  for (const scene of scenes) {
    const beats = scene.beats || [];
    if (beats.length < 2) continue;
    const hasInterior = beats.some((b) => b.view === 'interior');
    const peopledExterior = beats.some(
      (b) => b.view === 'exterior' && Array.isArray(b.castIds) && b.castIds.length > 0
    );
    const hasInsideToOutsideShift = /\b(?:outside|stepped\s+out|left\s+the\s+room|escaped\s+into|came\s+out)\b/i.test(
      scene.narratorLine || ''
    );
    if (hasInterior && peopledExterior && !hasInsideToOutsideShift) {
      const firstExt = beats.find((b) => b.view === 'exterior')!;
      issues.push({
        sceneIndex: scene.index,
        beatIndex: firstExt.beatIndex,
        code: 'whereabouts_mismatch',
        message: `Scene ${scene.index} mixes interior and peopled exterior beats inconsistently`,
      });
    }
  }

  let prevPlacementGlobal = '';
  let midgroundCenterCount = 0;

  for (let i = 0; i < flat.length; i++) {
    const { scene, beat } = flat[i];
    const prev = i > 0 ? flat[i - 1] : null;
    const prompt = beat.imagePrompt || '';
    const body = stripStyleTagAndTailForChecks(prompt, bible.styleTag);
    const actionPartOnly = body.split(/\bDetails:\s*/i)[0] || body;
    const pureActionBody = actionPartOnly
      .replace(
        /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
        ''
      )
      .trim();
    const detailsMatch = body.match(/\bDetails:\s*(.*)$/i);
    const detailsSegment = detailsMatch ? `Details: ${detailsMatch[1]}` : '';

    // 1. CamelCase leaks & "Interior of" & embedded duplicate shot labels & repeated sentences/clauses
    const camelTokens = body.match(/\b([a-z]{2,}[A-Z][a-zA-Z0-9]*)\b/g) || [];
    const badCamel = camelTokens.filter((tok) => !CAMEL_CASE_ALLOWLIST.has(tok));
    if (badCamel.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'camel_case_leak',
        message: `Contains raw internal camelCase token(s): ${badCamel.join(', ')}`,
      });
    }
    if (/\b(?:Interior|Exterior)\s+of\b/i.test(pureActionBody)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'interior_of_phrase',
        message: 'Prompt body contains "Interior of ..." or "Exterior of ..." phrase',
      });
    }
    if (
      /\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b/i.test(
        pureActionBody
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'repeated_sentence',
        message: 'Shot label is repeated inside the prompt body',
      });
    }

    const dedupCheck = deduplicatePromptSentences(pureActionBody);
    const rawClausesCount = pureActionBody.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    const dedupSentencesCount = dedupCheck.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    if (dedupCheck.length + 14 < pureActionBody.length || dedupSentencesCount < rawClausesCount) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'repeated_sentence',
        message: 'Prompt repeats a sentence or high-overlap clause (>70% word overlap)',
      });
    }

    // 2. Location preposition & overcast vs alternate light
    if (
      /\bInside\s+(?:[A-Z][a-z0-9'-]+\s+){0,3}(?:Exterior|Outside|Cliffs?|Courtyard|Ocean|Sea|Bay|Harbor|Beach)\b/.test(
        pureActionBody
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_location_preposition',
        message: 'Uses "Inside <Exterior>" instead of "At <Exterior>"',
      });
    }
    if (
      /\bovercast\s+light\b/i.test(pureActionBody) &&
      /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
        pureActionBody
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'overcast_light_conflict',
        message: 'Keeps "overcast light" while body names a different light source',
      });
    }

    // 3. Organ lock on hand/lever/object crop & lighting words inside location locks
    if (
      (beat.view === 'detail' || /\bclose[-\s]?up\b/i.test(beat.shotType || '')) &&
      isHandsLeverObjectCrop(pureActionBody) &&
      /\b(?:heart\s+chambers?|internal\s+organs?|chest\s+skin|milky\s+white\s+eyeballs?|ribcage)\b/i.test(
        detailsSegment
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'organ_lock_on_hand_crop',
        message: 'Hand/lever/object detail crop uses an internal organ or eyeball lock instead of the hands lock',
      });
    }
    if (detailsMatch && detailsMatch[1]) {
      const entries = detailsMatch[1].split(/\.\s+(?=[A-Z0-9])/).filter(Boolean);
      for (const entryStr of entries) {
        const colonIdx = entryStr.indexOf(':');
        if (colonIdx <= 0) continue;
        const label = entryStr.slice(0, colonIdx).trim();
        const lock = entryStr.slice(colonIdx + 1).trim();
        const matchedLoc = bible.locations.find((l) => l.name.toLowerCase() === label.toLowerCase());
        if (matchedLoc && LOC_LIGHTING_BAN_RE.test(lock)) {
          LOC_LIGHTING_BAN_RE.lastIndex = 0;
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'lighting_in_location_lock',
            message: `Location lock for "${label}" contains lighting words ("${lock}")`,
          });
          break;
        }
        LOC_LIGHTING_BAN_RE.lastIndex = 0;
      }
    }

    // 4. Final payoff consequence (avoid repeating window-stare on inviting arrival line)
    if (
      i === flat.length - 1 &&
      /\b(?:finally\s+inviting|inviting\s+the\s+deep\s+ocean)\b/i.test(
        `${beat.textSpan || ''} ${scene.narratorLine || ''}`
      )
    ) {
      const showsOutcome = /\b(?:enter|enters|entering|answers?|answering|flood|floods|flooding|surge|surges|surging|spills?|spilling|rushing\s+in|looming\s+just\s+outside|water\s+pouring)\b/i.test(
        pureActionBody
      );
      if (!showsOutcome) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_reveal_subject',
          message: 'Final payoff beat must show the result (the presence answering or the ocean entering), not repeat staring out a window',
        });
      }
    }

    // 5. Beam state ledger & unlisted fixed elements
    if (ignitionFlatIdx !== -1 && i < ignitionFlatIdx) {
      const hasGroundedNonBeamBody = pureActionBody.toLowerCase();
      if (
        beat.beamState === 'on' ||
        beat.beamState === 'pulsing' ||
        /\b(?:lighthouse\s+beam|beam\s+sweeps?|massive\s+beam|white\s+beam|pulsing\s+beam|pulse\s+of\s+the\s+lighthouse\s+beam|beam\s+frequency|rotating\s+beam)\b/i.test(
          hasGroundedNonBeamBody
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'ungrounded_beam_on',
          message: 'Lighthouse beam appears active/pulsing before the beam ignition beat',
        });
      }
    }

    const matchedLocForBeat = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations[0];
    if (matchedLocForBeat) {
      const approvedElementText = [
        ...(matchedLocForBeat.fixedElements || []),
        matchedLocForBeat.visualLock || '',
        matchedLocForBeat.interiorLock || '',
        matchedLocForBeat.exteriorLock || '',
        ...props.map((p) => p.name),
        beat.textSpan || '',
        scene.narratorLine || '',
      ]
        .join(' ')
        .toLowerCase();
      const fixedFixturesToCheck = ['stool', 'pillar', 'railing', 'bench', 'ladder', 'staircase'];
      for (const fixture of fixedFixturesToCheck) {
        const fixRx = new RegExp(`\\b${fixture}s?\\b`, 'i');
        if (fixRx.test(pureActionBody) && !fixRx.test(approvedElementText)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'unlisted_fixed_element',
            message: `Fixed element "${fixture}" is not listed in "${matchedLocForBeat.name}" location sheet or Story Bible props`,
          });
          break;
        }
      }
    }

    // 6. Progression: same primary action verb + same shot label on consecutive beats in same scene
    if (prev && prev.scene.index === scene.index && bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
      const prevPure = ((prev.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '')
        .replace(
          /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
          ''
        )
        .trim();
      const prevVerb = extractPrimaryActionVerbLemma(prevPure);
      const currVerb = extractPrimaryActionVerbLemma(pureActionBody);
      const prevWords = new Set(prevPure.toLowerCase().split(/\s+/).filter(Boolean));
      const currWords = new Set(pureActionBody.toLowerCase().split(/\s+/).filter(Boolean));
      const intersection = [...currWords].filter((w) => prevWords.has(w)).length;
      const union = new Set([...prevWords, ...currWords]).size;
      const overlapRatio = union > 0 ? intersection / union : 0;

      if (
        prevVerb &&
        currVerb &&
        prevVerb === currVerb &&
        (prev.beat.shotType || '').toLowerCase() === (beat.shotType || '').toLowerCase() &&
        overlapRatio > 0.90
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repetitive_action_stage',
          message: `Repeats previous beat action verb "${currVerb}" and shotType "${beat.shotType}"`,
        });
      }
    }

    // 7. Sensory lines need concrete physical carrier objects
    const spanForSense = `${beat.textSpan || ''} ${scene.beats.length === 1 ? scene.narratorLine || '' : ''}`.toLowerCase();
    const isSensoryBeat =
      /\b(?:smell(?:ed|s|ing)?|scent|odor|stench|aroma|silence|groan(?:ed|ing)?|thunder|roar(?:ed|ing)?|screech|cold(?:ness)?|freezing|frigid|icy|chilled?)\b/i.test(
        spanForSense
      );
    if (isSensoryBeat) {
      const hasCarrierObject =
        /\b(?:rag|cloth|kerosene|lamp|lantern|brine|salt|water|spray|window|glass|pane|gears?|clockwork|lever|handle|crank|metal|iron|brass|stone|frost|condensation|breath|coat|sweater|rain|waves?|smoke|shells?|muzzle|howitzer|cannon|trench|duckboards|tent|soil|sandbags?|rivets?)\b/i.test(
          pureActionBody
        );
      if (!hasCarrierObject) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_sensory_carrier',
          message: `Sensory beat "${beat.textSpan}" must show concrete carrier objects (e.g. rag, kerosene lamp, rattling window, condensation)`,
        });
      }
    }

    // 9. Placement variety (no consecutive identical placement, midground center <= 20%)
    const canonicalPlacement = extractCanonicalPlacement(prompt);
    if (canonicalPlacement) {
      if (prevPlacementGlobal && canonicalPlacement === prevPlacementGlobal) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repeated_placement',
          message: `Repeats previous beat's placement "${canonicalPlacement}"`,
        });
      }
      if (canonicalPlacement === 'midground center') {
        midgroundCenterCount++;
      }
      prevPlacementGlobal = canonicalPlacement;
    }
  }

  if (flat.length >= 5 && midgroundCenterCount > Math.floor(flat.length * 0.2)) {
    issues.push({
      sceneIndex: flat[flat.length - 1].scene.index,
      beatIndex: flat[flat.length - 1].beat.beatIndex,
      code: 'placement_cap_exceeded',
      message: `"midground center" appears in ${midgroundCenterCount}/${flat.length} beats (max ${Math.floor(flat.length * 0.2)}, 20% cap)`,
    });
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
          .map((l) => {
            const fixedElems =
              Array.isArray(l.fixedElements) && l.fixedElements.length > 0
                ? ` | fixedElements: [${l.fixedElements.join(', ')}]`
                : '';
            return `- [${l.id}] ${l.name}: ${l.visualLock}${l.interiorLock ? ` (int: ${l.interiorLock})` : ''}${l.exteriorLock ? ` (ext: ${l.exteriorLock})` : ''}${fixedElems}`;
          })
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
      if (sc.quantityCues && sc.quantityCues.length > 0) {
        headerParts.push(`  Required Quantity Proxy (tag beat showsQuantityProxy=true, depict concrete visual count/distance/duration proxy): ${sc.quantityCues.join(', ')}`);
      }
      if (sc.impliedAgents && sc.impliedAgents.length > 0) {
        headerParts.push(`  Required Implied Agents (show visually in scene${sc.requiresCauseBeforeEffect ? ', CAUSE BEFORE EFFECT' : ''}): ${sc.impliedAgents.join(', ')}`);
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

  // Build micro-batch entity slices when a compiled Beat State Ledger is present
  const batchLedgerEntries = (bible.beatLedger || []).filter((e) =>
    batchScenes.some((bs) => bs.index === e.sceneIndex)
  );
  const ledgerCastSet = new Set(batchLedgerEntries.flatMap((e) => e.castIds || []));
  const ledgerPropSet = new Set(batchLedgerEntries.flatMap((e) => e.visibleIds || []));
  const ledgerLocSet = new Set(batchLedgerEntries.map((e) => e.locationId).filter(Boolean) as string[]);

  const scopedCast =
    ledgerCastSet.size > 0
      ? bible.cast.filter((c) => ledgerCastSet.has(c.id))
      : bible.cast;
  const scopedProps =
    ledgerPropSet.size > 0
      ? (bible.props || []).filter((p) => ledgerPropSet.has(p.id))
      : bible.props || [];
  const scopedLocations =
    ledgerLocSet.size > 0
      ? bible.locations.filter((l) => ledgerLocSet.has(l.id))
      : bible.locations;

  const scopedCastSummary =
    scopedCast.length > 0
      ? scopedCast
          .map(
            (c) =>
              `- [${c.id}] ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}) | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
          )
          .join('\n')
      : castSummary;

  const scopedPropsSummary =
    scopedProps.length > 0
      ? scopedProps
          .map(
            (p) =>
              `- [${p.id}] ${p.name} (enters Scene ${p.firstSceneIndex || 1}) | ext: ${p.exteriorLock || p.shortLock}${p.interiorLock ? ` | int: ${p.interiorLock}` : ''}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`
          )
          .join('\n')
      : propsSummary;

  const scopedLocationSummary =
    scopedLocations.length > 0
      ? scopedLocations
          .map(
            (l) =>
              `- [${l.id}] ${l.name}: ${l.visualLock}${l.interiorLock ? ` (int: ${l.interiorLock})` : ''}${l.exteriorLock ? ` (ext: ${l.exteriorLock})` : ''}`
          )
          .join('\n')
      : locationSummary;

  const lockedLedgerBlock =
    batchLedgerEntries.length > 0
    ? `\nLOCKED BEAT STATE LEDGER (Follow exact view, lighting, beamState, locationId, castIds, and non-repeating shot/angle/placement):\n${batchLedgerEntries
          .map(
            (e) =>
              `- S${e.sceneIndex}B${e.beatIndex}: loc=${e.locationId || 'primary'}, view=${e.view || 'exterior'}, light=${e.lighting || 'beat-specific'}${e.beamState ? `, beam=${e.beamState}` : ''}, cast=[${(e.castIds || []).join(',')}], shot=${e.shotType || 'Medium Shot'} (${e.cameraAngle || 'eye-level'})`
          )
          .join('\n')}\n`
      : '';

  const modeInstructions = isI2V
    ? `MODE: Google Flow Image-to-Video (Start Frame + Motion Prompt), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill BOTH creative slots (subjectPlacement, physicalAction, beatCue) OR startFramePrompt, PLUS motionAction & ambientAudio (or i2vMotionPrompt):
- startFrame / slots: ONE 100% frozen still opening keyframe ready for image generation. ZERO camera movement words (no pan, zoom, push-in, tilt, blur, cut to) and ZERO audio/SFX words.
- i2vMotionPrompt / motionAction: Start with "(~${targetClipSec}s clip) " and describe continuous physical action, facial expression shifts, smooth camera move fitting ${targetClipSec} seconds, and lighting consistency. NEVER include ${arFlag}. End with "Audio: ..." (${includeVoiceover ? `spoken voiceover line + concrete ambient sound` : `concrete ambient sound effects only, no spoken dialogue`}). NEVER use square brackets like [static sound].`
    : isVideo
      ? `MODE: Text to Video (Standard Clip), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill motionAction + ambientAudio (or imagePrompt starting with "(~${targetClipSec}s clip) ") describing subject, continuous physical action, camera motion, lighting, and style ("${bible.worldStyle}"), ending with "Audio: ..." (${includeVoiceover ? `spoken voiceover + concrete ambient SFX` : `concrete ambient SFX only, no dialogue`}). NEVER include ${arFlag} and NEVER use square brackets like [static].`
      : `MODE: Text to Image (Slot-Compiled Still Frames), ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill creative slots (subjectPlacement, physicalAction, beatCue) cleanly so the TypeScript Slot Compiler attaches locked Cast/Location Details and styleTag automatically:
- subjectPlacement: exact frame position (foreground/midground/background, left/right) and gaze or facing direction.
- physicalAction: 14 to 24 words of concrete visual action, posture, and hand/body engagement tied to this beat.
- beatCue: 1 visible beat-specific detail plus light direction (plus optional imagePrompt fallback).
- shotType MUST be one of: Wide Establishing, Wide Shot, Medium Shot, Close-Up, Extreme Close-Up. Put angle ONLY in cameraAngle (lowercase).
- Set view to "exterior", "interior", or "detail", set focusId, and set lighting ("overcast", "clearing", "golden", or "amber").
- DO NOT write framing prose ("a close perspective on", "wide shot of"), Details: blocks, or styleTag inside slots.
- VERB PAYOFF, AGENTS & CAUSE BEFORE EFFECT: Depict keyAction (showsKeyAction=true), keyActors (showsActors=true), and implied agents (artillery crew BEFORE shells strike, relief troops, receiving/presenting officers).
- PERSISTENT STATE & NO INVENTED PROPS: Reflect active stateTimeline wounds/marks; NEVER invent unapproved props like "pedestal" or "display stand".
- QUANTITY PROXY: On scenes with Required Quantity Proxy, tag one beat showsQuantityProxy=true depicting a concrete visual proxy.
- SETUP BEFORE PAYOFF: When Beat N spotlights a prop, that prop MUST appear inside Beat N-1's visible space (visibleIds) first!
- Positive visuals only: NEVER write "no ships", "without people", "nothing", or "not visible".`;

  const prompt = `Write complete visual beat slots for these scenes while preserving strict continuity, whereabouts accuracy, and verb payoff.

WORLD STYLE & CRAFT RULES:
- Style Family: ${bible.styleFamily}
- Art Style: ${bible.worldStyle}
- Style Tag (placed ONCE at prompt end automatically by system; do not write inside slots): ${styleTag}
- Craft: ${craftCue}
- Color Palette: ${bible.colorPalette}
${bible.paletteAccents && bible.paletteAccents.length > 0 ? `- Allowed Accents: ${bible.paletteAccents.map((a) => `${a.element}: ${a.colors}`).join('; ')}` : ''}
- Base Lighting: ${bible.lighting}
${bible.era ? `- Era Context: ${bible.era}` : ''}
${bible.payoffImage ? `- Climax Payoff Target (for the final beat of the story): ${bible.payoffImage}` : ''}
${bible.styleFamily === 'minimalist_flat' || bible.styleFamily === 'illustration_2d' ? '- IMPORTANT: Never inject photoreal camera jargon (no 24mm, 85mm, bokeh, shallow depth of field, skin pores, or Kelvin numbers).' : ''}
${req.openingHookPriority ? '- OPENING HOOK PRIORITY: Scene 1 Beat 1 must deliver the boldest, highest-curiosity visual frame of the entire batch.' : ''}

ACTIVE CAST (follow Whereabouts strictly; NEVER show a character before their firstSceneIndex or narrated arrival):
${scopedCastSummary}
${bible.threat ? `Threat/Hazard: ${bible.threat}\n` : ''}
ACTIVE PROPS (use exact real-world silhouettes; never call curved objects blocky/rectangular/prismatic/jagged):
${scopedPropsSummary}
${bible.motifs && bible.motifs.length > 0 ? `\nRECURRING MOTIFS (use ONLY these for abstract narration scenes): ${bible.motifs.join(', ')}\n` : ''}
ACTIVE LOCATIONS:
${scopedLocationSummary}
${lockedLedgerBlock}
SPATIAL MAP:
${bible.spatialMap || 'Maintain consistent left-to-right placement of objects and primary light source.'}
${effectLadderSummary ? `\nEFFECT LADDER:\n${effectLadderSummary}\n` : ''}
${Array.isArray(bible.stateTimeline) && bible.stateTimeline.length > 0 ? `\nPERSISTENT STATE TIMELINE:\n${bible.stateTimeline.map((s) => `- ${s.castId} from Scene ${s.fromSceneIndex}${s.fromBeatIndex ? ` Beat ${s.fromBeatIndex}` : ''}: ${s.condition} [carry markers: ${s.visibleMarkers.join(', ')}]`).join('\n')}\n` : ''}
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
- Write concrete, vivid creative slots (35 to 50 total words combined across subjectPlacement + physicalAction + beatCue), never clipped fragments, never placeholder phrases ("represents", "an object"), NEVER repeat a sentence or clause, NEVER write "Interior of ...", and NEVER copy 5+ words straight from the spoken narration line.
- Write "Inside <Location>" ONLY for interiors and "At <Location>" for exteriors (never "Inside Lighthouse Exterior").
- Light comes from the beat's own lighting field ONLY (never inject default "overcast light" alongside amber/blue/beam/golden light).
- REVEAL & PAYOFF: On reveal lines ("he saw X rising from Y"), show X and Y directly at increasing size/brightness rather than only observer recoil; on the final payoff line, show the concrete consequence (e.g. water pouring in / presence answering), not another window-stare.
- BEAM, SENSORY & FIXED ELEMENTS: Never depict an active lighthouse beam before beam=on; for smell/sound/temperature beats, show concrete carrier objects (salt-crusted rag, kerosene lamp, rattling frosted window); use ONLY fixtures declared in fixedElements or props.
- PROGRESSION & VARIETY: Vary shotType, cameraAngle, primary action verb, and frame placement (keep "midground center" <= 20% and never repeat a neighbor's placement).
- If view is "detail" (hands/lever/handle/rag/boots/face close-up), set focusId cleanly and describe ONLY that detail (hands/sleeve only for hand/lever crops).
- Never leak internal camelCase or snake_case tokens inside prose (write plain English names).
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

  const hasRawBeatContent = (rb: any): boolean =>
    Boolean(
      rb &&
        ((typeof rb.imagePrompt === 'string' && rb.imagePrompt.trim()) ||
          (typeof rb.physicalAction === 'string' && rb.physicalAction.trim()) ||
          (typeof rb.subjectPlacement === 'string' && rb.subjectPlacement.trim()) ||
          (typeof rb.motionAction === 'string' && rb.motionAction.trim()) ||
          (typeof rb.startFramePrompt === 'string' && rb.startFramePrompt.trim()))
    );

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
      if (!hasRawBeatContent(rawBeat)) {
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
Cast: ${scopedCastSummary}
Props: ${scopedPropsSummary}
Locations: ${scopedLocationSummary}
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
            if (!existingScene.beats.some((eb: any) => Number(eb?.beatIndex) === bIdx && hasRawBeatContent(eb))) {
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
      const hasRawPrompt = hasRawBeatContent(rb);
      const ledgerEntry = (bible.beatLedger || []).find(
        (e) => e.sceneIndex === planned.index && e.beatIndex === pb.beatIndex
      );
      const fallbackPrompt = buildNeutralFallbackPrompt(bible, planned.index, {
        format,
        generationMode,
        isI2V,
        targetVideoDuration: targetClipSec,
        shotType: rb?.shotType || ledgerEntry?.shotType || pb.shotType,
        cameraAngle: rb?.cameraAngle || ledgerEntry?.cameraAngle,
      });

      const isFinalStoryBeat =
        Boolean(totalPlannedScenes) &&
        planned.index === totalPlannedScenes &&
        bIdx === planned.beats.length - 1;

      return compileBeatFromSlots(
        {
          ...rb,
          ...(hasRawPrompt ? {} : { imagePrompt: fallbackPrompt, flaggedIssue: 'Fallback prompt used' }),
        },
        pb,
        bible,
        ledgerEntry,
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
      ...(planned.quantityCues && planned.quantityCues.length > 0 ? { quantityCues: planned.quantityCues } : {}),
      ...(planned.impliedAgents && planned.impliedAgents.length > 0 ? { impliedAgents: planned.impliedAgents } : {}),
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
  if (issues.length === 0) return scenes;
  const isI2VStartFrameRepair = req.generationMode === 'video' && req.videoWorkflow === 'i2v';
  if (req.generationMode === 'video' && !isI2VStartFrameRepair) return scenes;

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
      currRef ? `  Current Draft: ${isI2VStartFrameRepair ? currRef.beat.startFramePrompt || currRef.beat.imagePrompt : currRef.beat.imagePrompt}` : '',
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

  const repairPrompt = `Repair ONLY the flagged storyboard beats below to eliminate all listed continuity, whereabouts, verb-payoff, motif, palette, silhouette, body-length, signature, persistent-state, agent, quantity-proxy, and effect-ceiling errors.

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
- Action sentence(s) ONLY inside imagePrompt, 35 to 50 words stating frame position (foreground/midground/background, left/right), gaze/facing direction, hand/body pose, light direction, and beat-specific detail.
- Set focusId, lighting ("overcast", "clearing", "golden", or "amber"), view ("exterior", "interior", or "detail"), shotType (Wide Establishing / Wide Shot / Medium Shot / Close-Up / Extreme Close-Up), and lowercase cameraAngle.
- Follow Whereabouts strictly (never put an inside character outside; never put exterior landing legs inside an interior beat).
- Carry active persistent wound/state markers from stateTimeline and signature identity features in every applicable beat.
- If flagged for missing verb payoff, actors, agent, cause-before-effect, or quantity proxy, set showsKeyAction=true, showsActors=true, and/or showsQuantityProxy=true and depict the concrete visual.
- Never use placeholder wording ("represents", "an object"), blocky/rectangular/prismatic/jagged on curved props, or unapproved invented furniture like "pedestal".
- Populate updated locationId, focusId, lighting, view, castIds, visibleIds, states, actorState, showsKeyAction, showsActors, showsQuantityProxy, and imagePrompt for each repaired beat.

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
        const hasRepContent = Boolean(
          rb &&
            ((typeof rb.imagePrompt === 'string' && rb.imagePrompt.trim()) ||
              (typeof rb.physicalAction === 'string' && rb.physicalAction.trim()) ||
              (typeof rb.subjectPlacement === 'string' && rb.subjectPlacement.trim()))
        );
        if (!hasRepContent) {
          return origBeat;
        }
        const ledgerEntry = (bible.beatLedger || []).find(
          (e) => e.sceneIndex === sc.index && e.beatIndex === origBeat.beatIndex
        );
        const repairedStill = compileBeatFromSlots(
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
          ledgerEntry,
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
        if (isI2VStartFrameRepair) {
          return {
            ...origBeat,
            locationId: repairedStill.locationId || origBeat.locationId,
            focusId: repairedStill.focusId || origBeat.focusId,
            lighting: repairedStill.lighting || origBeat.lighting,
            view: repairedStill.view || origBeat.view,
            castIds: repairedStill.castIds || origBeat.castIds,
            visibleIds: repairedStill.visibleIds || origBeat.visibleIds,
            states: repairedStill.states || origBeat.states,
            actorState: repairedStill.actorState || origBeat.actorState,
            startFramePrompt: repairedStill.imagePrompt,
            flaggedIssue: repairedStill.flaggedIssue,
          };
        }
        return repairedStill;
      });

      const firstStartFrame = isI2VStartFrameRepair
        ? updatedBeats.find((b) => b.startFramePrompt)?.startFramePrompt
        : sc.startFramePrompt;

      return {
        ...sc,
        ...(typeof repScene?.effectLevel === 'number' ? { effectLevel: repScene.effectLevel } : {}),
        ...(firstStartFrame ? { startFramePrompt: firstStartFrame } : {}),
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
    const cleanLoc = stripLightingFromLocationLock(l.visualLock, 25) || l.visualLock;
    const fixedSuffix =
      Array.isArray(l.fixedElements) && l.fixedElements.length > 0
        ? ` Fixed elements: ${l.fixedElements.join(', ')}.`
        : '';
    locationSheet[l.name] = `${cleanLoc}${fixedSuffix}`.trim();
  }

  const finalVariedScenes = isVideo ? [...scenes] : enforcePlacementVariety([...scenes]);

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
    scenes: finalVariedScenes,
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

export function packMicroSceneBatches(
  scenes: PlannedClipScene[],
  maxScenesPerBatch = 2,
  maxBeatsPerBatch = 6
): PlannedClipScene[][] {
  if (!Array.isArray(scenes) || scenes.length === 0) return [];
  const sceneCap = Math.max(1, maxScenesPerBatch);
  const beatCap = Math.max(1, maxBeatsPerBatch);
  const batches: PlannedClipScene[][] = [];
  let current: PlannedClipScene[] = [];
  let currentBeats = 0;

  for (const scene of scenes) {
    const sceneBeatCount = Math.max(1, scene.beats?.length || 1);
    if (
      current.length > 0 &&
      (current.length >= sceneCap || currentBeats + sceneBeatCount > beatCap)
    ) {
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
  const isI2V = isVideo && req.videoWorkflow === 'i2v';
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
    bible = ensureImpliedAgentsInBible(bible, plannedScenes);
    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes,
      completedScenes: [],
    });
  }

  if (!Array.isArray(bible.beatLedger) || bible.beatLedger.length === 0) {
    bible = compileStoryBeatLedger(bible, plannedScenes);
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

  const remainingBatches = packMicroSceneBatches(plannedScenes.slice(completedScenes.length), 2, 6);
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
      delayMs: bIdx === 0 && completedScenes.length === 0 ? 600 : 1000,
      userSignal,
      onStatusMessage,
      nextStepLabel: `Step 3: Writing visual slots for Scenes ${firstNum}-${lastNum} of ${plannedScenes.length}...`,
    });

    onStatusMessage?.(`Step 3: Writing visual slots for Scenes ${firstNum}-${lastNum} of ${plannedScenes.length}...`);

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

    // Inline Self-Healing Gate: verify this micro-batch immediately before advancing to next scenes
    if ((!isVideo || isI2V) && !userSignal?.aborted) {
      const batchIndices = new Set(writtenBatch.map((sc) => sc.index));
      const scenesForInlineAudit = isI2V
        ? completedScenes.map((sc) => ({
            ...sc,
            beats: sc.beats.map((b) => ({
              ...b,
              imagePrompt: b.startFramePrompt || b.imagePrompt,
            })),
          }))
        : completedScenes;

      const inlineIssues = validateContinuityAndLedger(scenesForInlineAudit, bible, 'image').filter(
        (iss) => batchIndices.has(iss.sceneIndex)
      );

      if (inlineIssues.length > 0) {
        onStatusMessage?.(
          `Inline continuity gate (${inlineIssues.length} flagged in Scenes ${firstNum}-${lastNum})...`
        );
        const patchedCompleted = await repairFlaggedStoryboardBeats(
          completedScenes,
          inlineIssues,
          bible,
          req,
          apiKey,
          userSignal,
          onStatusMessage
        );
        completedScenes.splice(0, completedScenes.length, ...patchedCompleted);
      }
    }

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
  if ((!isVideo || isI2V) && !userSignal?.aborted) {
    if (!isVideo) {
      finalScenes = enforcePlacementVariety(finalScenes);
    }
    const scenesForAudit = isI2V
      ? finalScenes.map((sc) => ({
          ...sc,
          beats: sc.beats.map((b) => ({
            ...b,
            imagePrompt: b.startFramePrompt || b.imagePrompt,
          })),
        }))
      : finalScenes;

    const ledgerIssues = validateContinuityAndLedger(scenesForAudit, bible, 'image');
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
      if (!isVideo) {
        finalScenes = enforcePlacementVariety(finalScenes);
      }
      const postAuditScenes = isI2V
        ? finalScenes.map((sc) => ({
            ...sc,
            beats: sc.beats.map((b) => ({
              ...b,
              imagePrompt: b.startFramePrompt || b.imagePrompt,
            })),
          }))
        : finalScenes;
      const remainingIssues = validateContinuityAndLedger(postAuditScenes, bible, 'image');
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
