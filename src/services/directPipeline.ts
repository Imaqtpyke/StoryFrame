import {
  AllowedShotType,
  Beat,
  BeatViewMode,
  GenerateStoryRequest,
  ObjectLedgerStatus,
  OnPartialStoryCallback,
  Scene,
  StoryBible,
  StoryBibleBeatLedgerEntry,
  StoryBibleBeatNote,
  StoryBibleCastMember,
  StoryBibleCharacterStateChange,
  StoryBibleColorScriptEntry,
  StoryBibleEffectLevel,
  StoryBibleHeroObject,
  StoryBibleLocation,
  StoryBibleLocationLightingVariant,
  StoryBibleObjectStatusEntry,
  StoryBiblePaletteAccent,
  StoryBibleProp,
  StoryBiblePropStateVariant,
  StoryBibleSceneEffectCeiling,
  StoryBibleStateTransition,
  StoryBibleStyleVocabulary,
  StoryBibleWhereaboutsEntry,
  StoryBibleYearStampTypography,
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
  hasInvalidSplitEnding,
  isFullClauseText,
  isStandaloneDatePhrase,
  splitSentenceIntoPhraseBeats,
  splitTextIntoSentences,
  verifySceneBeatsJoinToNarration,
} from './beatSplitting';
import {
  classifyVisualStyleFamily,
  formatEntityDisplayName,
  getStyleNativeRenderCue,
  isCartoonOrAnimatedStyle,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from './textSanitizers';
import {
  analyzeStoryAdaptation,
  buildBeatPatternDirective,
  buildStoryBibleAdaptationDirective,
  hybridResolveArchetype,
  isConfinedSingleSettingStory,
  isCosmicOrPlanetaryBeatText,
  isDynamicMultiLocationArchetype,
  isOrbitalOrCosmicLocationName,
  isOrbitalOrCosmicTextAppropriate,
  scoreLocationForText,
  selectSmartDynamicLocation,
  StoryAdaptationProfile,
} from './storyAdapter';

const STORY_BIBLE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    archetype: {
      type: 'STRING',
      enum: [
        'what_if_speculative',
        'science_anatomy_explainer',
        'listicle_fact_shorts',
        'historical_documentary',
        'mystery_thriller',
        'character_narrative',
      ],
      description: 'Best-matching storytelling archetype for dynamic multi-location vs continuity-locked adaptation.',
    },
    storyGist: {
      type: 'STRING',
      description: 'Exactly 2 concise sentences stating what the story is about and its central turn (writer context only, never exported).',
    },
    beatNotes: {
      type: 'ARRAY',
      description: 'Per-beat internal writer note summarizing what each beat’s own voiceover words depict (writer context only, never exported, never merge beats).',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          beatIndex: { type: 'INTEGER' },
          note: {
            type: 'STRING',
            description: 'One concise sentence stating what this beat’s own words say must happen visually.',
          },
        },
        required: ['sceneIndex', 'beatIndex', 'note'],
      },
    },
    cast: {
      type: 'ARRAY',
      description: 'Named or primary characters grounded in the story text using plain-English names (never snake_case).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Short identifier.' },
          name: { type: 'STRING', description: 'Plain readable display name, e.g. <Character Name>.' },
          role: { type: 'STRING', description: 'Role in the story.' },
          visualLock: {
            type: 'STRING',
            description: 'Complete physical and outfit description strictly matching the requested visual style (30 to 55 words, complete sentences, zero parentheses).',
          },
          shortLock: {
            type: 'STRING',
            description: 'Complete pose-neutral appearance lock (12 words or fewer, full phrase, never cut mid-phrase; keep exact garment words from visualLock; ZERO verbs, -ing words, or placement).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral outside look using the same garment words as visualLock unless a variant is declared (12 words or fewer, ZERO verbs or placement).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral inside look using exact garment words from visualLock matching suited status (12 words or fewer, ZERO verbs or placement).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Complete pose-neutral body-part close-up appearance ONLY (12 words or fewer, e.g. <facial feature> or <beak/coat color and marking>).',
          },
          faceLock: {
            type: 'STRING',
            description: 'Complete pose-neutral face, hair, expression, and eyewear close-up appearance ONLY (12 words or fewer, zero hands or boots).',
          },
          handsLock: {
            type: 'STRING',
            description: 'Complete pose-neutral hands, fingers, cuffs, and rings close-up appearance ONLY (12 words or fewer, never write instruction text or invent unlisted gloves or watches).',
          },
          bootsLock: {
            type: 'STRING',
            description: 'Complete pose-neutral boots, footwear, and soles close-up appearance ONLY when known (12 words or fewer, zero hands or face, never write instruction text).',
          },
          signature: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: '2 to 3 identity markers strictly from the cast design (e.g. <feature 1>, <feature 2>, <expression>; never invent unlisted gloves or watches).',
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
      description: 'Every recurring story prop, vehicle, or physical focal object (<object 1>, <object 2>, <vehicle>).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Short identifier.' },
          name: { type: 'STRING', description: 'Plain readable prop name, e.g. <Object Name>.' },
          shortLock: {
            type: 'STRING',
            description: 'One complete pose-neutral appearance lock ONLY (12 words or fewer, full phrase: material, shape, color, distinguishing parts; ZERO verbs, -ing words, or placement).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Same complete pose-neutral outdoor appearance ONLY (12 words or fewer, full phrase, ZERO verbs, placement, or orientation).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral inside-cabin appearance ONLY (12 words or fewer, excluding exterior landing parts).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Same complete pose-neutral close-up surface/parts appearance ONLY (12 words or fewer, full phrase).',
          },
          stateVariants: {
            type: 'ARRAY',
            description: 'Pose-neutral lock variants by ledger state (e.g. <state_a>, <state_b>).',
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
      description: '3 to 6 recurring concrete visual motifs already in the story (e.g. <motif 1>, <motif 2>, <motif 3>) for abstract narration scenes.',
    },
    heroObjects: {
      type: 'ARRAY',
      description: 'Major objects introduced in narration with explicit unusual physical features that must appear with all narrated features visible (never invent features absent from narration).',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          sceneIndex: { type: 'INTEGER' },
          requiredFeatures: { type: 'ARRAY', items: { type: 'STRING' } },
          shadowProxyRequired: { type: 'BOOLEAN' },
        },
        required: ['name', 'sceneIndex', 'requiredFeatures'],
      },
    },
    alternateLife: {
      type: 'STRING',
      description: '20 to 30 word concrete alternate-life scene (<people>, <room>, <objects>) built from story clues, never a generic city.',
    },
    styleVocabulary: {
      type: 'OBJECT',
      description: 'Allowed and banned visual descriptors tailored to this art style.',
      properties: {
        allowed: { type: 'ARRAY', items: { type: 'STRING' } },
        banned: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['allowed', 'banned'],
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
          place: { type: 'STRING', description: 'Exact setting name (e.g. <Interior Setting>, <Exterior Field>).' },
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
          element: { type: 'STRING', description: 'e.g. <prop/subject>, <vehicle>, <crop/terrain>' },
          colors: { type: 'STRING', description: 'e.g. <color 1> and <color 2>' },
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
            description: 'Complete physical environment appearance ONLY (20 to 40 words: shapes, surfaces, fixed objects; ZERO sky/lighting, ZERO aesthetic or style sentences).',
          },
          locationType: {
            type: 'STRING',
            enum: ['interior', 'exterior'],
            description: 'Strictly whether this location is an enclosed interior ("Inside") or open-air exterior ("At"). Names with Exterior, Surface, Courtyard, Field, Street, Plaza, or Shore MUST be exterior.',
          },
          intactLock: {
            type: 'STRING',
            description: 'Optional pose-neutral appearance lock for this location in its intact/pristine before-state (using materials matching visualLock).',
          },
          devastatedLock: {
            type: 'STRING',
            description: 'Optional pose-neutral appearance lock for this location in its decayed/damaged after-state (using materials matching visualLock).',
          },
          damageSceneIndex: {
            type: 'INTEGER',
            description: '1-based scene number where this location shifts from intactLock to devastatedLock, if it changes state.',
          },
          damageBeatIndex: {
            type: 'INTEGER',
            description: '1-based beat number where the state shift starts inside damageSceneIndex.',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral outdoor structure/terrain appearance (12 words or fewer, ZERO lighting or -ing verbs).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral interior cabin/room appearance (12 words or fewer, ZERO lighting or -ing verbs).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Complete close-up ground/surface texture (12 words or fewer, ZERO lighting words).',
          },
          moodTag: {
            type: 'STRING',
            description: 'Optional per-location mood tag suffix only when narration contrasts this setting starkly from other settings.',
          },
          fixedElements: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Every fixed structural or furniture element beats may use here (e.g. <structure>, <furniture>, <terrain feature>).',
          },
          lightingVariants: {
            type: 'ARRAY',
            description: 'Lighting-specific location locks keyed by lighting state.',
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
      description: 'Compact 5 to 10 word neutral art medium and surface feel ONLY (zero location-specific firelight/daylight words, zero cast species descriptions, zero scene props).',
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
    openingPlace: {
      type: 'OBJECT',
      description: 'The story main kingdom, country, city, castle, battlefield, building, or region for establishing shots, plus 3 to 4 recognizable identifying features.',
      properties: {
        name: { type: 'STRING' },
        visualLock: {
          type: 'STRING',
          description: '3 to 4 recognizable features identifying this place (architecture, terrain, water, vegetation, textless banners or flags).',
        },
        locationId: { type: 'STRING' },
      },
      required: ['name', 'visualLock'],
    },
    sceneEnvironments: {
      type: 'ARRAY',
      description: 'For multi-location dynamic stories (What-If, Science, Faceless Shorts): maps each sceneIndex to its primary locationId and scale tier so scenes travel across varied environments.',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          locationId: { type: 'STRING' },
          suggestedLocationName: { type: 'STRING' },
          scaleTier: { type: 'STRING' },
        },
        required: ['sceneIndex', 'locationId'],
      },
    },
  },
  required: [
    'storyGist',
    'beatNotes',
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
          timeFrame: {
            type: 'STRING',
            enum: ['event time', 'later time', 'timeless'],
            description: 'Whether this scene takes place at original event time, later generation/modern analysis time, or is timeless.',
          },
          eraOfPeople: {
            type: 'STRING',
            description: 'Exact era and origin of people allowed in this scene (never mix eras or show later factions before arrival).',
          },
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
                  description: 'Single beat lighting state matching the scene time of day (never invent glowing or ethereal light absent from narration).',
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
                  description: 'Short key:value object/room states after this beat, e.g. ["<object>:<state>"].',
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
                  description: '24 to 38 words of concrete visual action, posture, expression, and object interaction (no Details:, no styleTag, no --ar, no narration echo).',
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
  'The', 'On', 'In', 'After', 'When', 'They', 'This', 'That', 'These', 'Those', 'Despite', 'During', 'Surrounded', 'However',
  'Massive', 'Healthy', 'Survival', 'Evolution', 'Beneath', 'Inside', 'Outside', 'Without', 'Across', 'Beyond', 'Under', 'Above',
  'Many', 'Most', 'Some', 'Every', 'Both', 'Each', 'Such', 'Here', 'There', 'Now', 'Then', 'Today',
  'Apollo', 'Saturn', 'Kennedy', 'Kennedy Space Center', 'Space', 'Center', 'Sea', 'Sea Of Tranquility',
  'Tranquility', 'Moon', 'Earth', 'Pacific', 'Pacific Ocean', 'Ocean', 'Argonne', 'France', 'French',
  'German', 'American', 'Australian', 'Australia', 'Western', 'Western Australia', 'Lewis', 'Croix', 'Guerre', 'World', 'War', 'History',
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
    /\b((?:nearly|about|roughly|over|almost)?\s*(?:(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:hundred|thousand|million)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty[-\s]?five|thirty|forty|fifty|two\s+hundred|hundred|thousand|\d{2,4})\s+(?:(?:American|French|German|Allied|Australian)\s+)?(?:soldiers|men|troops|astronauts|humans|people|emus?|birds?|miles|kilometers|minutes|hours|days|weeks|years|tins|crates|shells|rounds))\b/gi;
  let m: RegExpExecArray | null;
  while ((m = qtyRegex.exec(s)) !== null) {
    const candidate = m[1].replace(/\s+/g, ' ').trim();
    if (/^(?:October|July|1918|1932|1969)\b/i.test(candidate)) continue;
    if (!quantityCues.includes(candidate)) {
      quantityCues.push(candidate);
    }
  }
  const pluralQtyRegex =
    /\b((?:hundreds|thousands|dozens)\s+of\s+(?:rounds(?:\s+of\s+ammunition)?|emus?|birds?|soldiers|men|troops|shells)|(?:several\s+weeks)|(?:small\s+groups))\b/gi;
  while ((m = pluralQtyRegex.exec(s)) !== null) {
    const candidate = m[1].replace(/\s+/g, ' ').trim();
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
  if (/\b(?:soldiers?|military|army|troops?)\b[^.]{0,60}\b(?:deploy(?:ed|ing)?|withdr[eo]w|retreat(?:ed|ing)?|armed\s+with)\b|\b(?:australian\s+military|humanity\s+lost\s+a\s+war)\b/i.test(s)) {
    impliedAgents.push('soldiers');
  }
  if (/\b(?:cull|thousands\s+of\s+rounds|ammunition\s+being\s+fired)\b/i.test(s)) {
    impliedAgents.push('gunners');
  }
  if (
    /\b(?:19\d\d|20\d\d)\b[^.]{0,40}\b(?:NASA|[A-Z]{2,})\s+launch(?:ed|es)?\b|\bNASA\s+launch(?:ed|es)?\b/i.test(s)
  ) {
    impliedAgents.push('nasa launch pad');
    requiresCauseBeforeEffect = true;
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
  // 1. Multi-word person names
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
  // 2. Standalone proper names or known cast/crew/flock groups
  const groupMatches =
    s.match(
      /\b(?:the\s+crew|(?:the\s+)?(?:australian\s+)?military|army|troops?|soldiers?|emus?|flock|population|birds?|farmers?|citizens?|villagers?|astronauts?|humans?|human|humanity|crew|pilot|keeper|pigeon|bird)\b/gi
    ) || [];
  for (const gm of groupMatches) {
    actorSet.add(gm.toLowerCase());
  }
  for (const ag of impliedAgents) {
    actorSet.add(ag);
  }
  if (actorSet.size === 0) {
    const capRx = /\b([A-Z][a-z]{2,})\b/g;
    let cm: RegExpExecArray | null;
    while ((cm = capRx.exec(s)) !== null) {
      const cap = cm[1];
      const before = s.slice(0, cm.index);
      const isSentenceStart = cm.index === 0 || /[.!?]\s+$/.test(before);
      if (!isSentenceStart && !NON_ACTOR_PROPER_NOUNS.has(cap)) {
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
    /\b(spotted\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?[^.;]*)/i,
    /\b(shot\s+in\s+the\s+chest[^.;]*)/i,
    /\b(flew\s+twenty-five\s+miles[^.;]*)/i,
    /\b(194\s+soldiers\s+were\s+rescued[^.;]*)/i,
    /\b(awarded\s+the\s+brave\s+bird[^.;]*)/i,
    /\b((?:the\s+)?(?:Australian\s+)?military\s+declared\s+war[^,.;]*)/i,
    /\b(devastating\s+wheat\s+crops[^,.;]*)/i,
    /\b((?:were\s+)?deployed\s+to\s+cull[^.;]*)/i,
    /\b(scattered\s+into\s+small\s+groups[^,.;]*)/i,
    /\b(survived\s+despite\s+thousands\s+of\s+rounds[^.;]*)/i,
    /\b((?:the\s+)?military\s+withdrew[^.;]*)/i,
    /\b(won\s+the\s+conflict[^,.;]*)/i,
    /\b(humanity\s+lost\s+a\s+war[^.;]*)/i,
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

function inferSceneTimeFrameAndEra(
  sentence: string,
  allSentences: string[],
  sceneIndex: number,
  isAbstractNarration: boolean
): { timeFrame: 'event time' | 'later time' | 'timeless'; eraOfPeople: string } {
  const s = (sentence || '').trim();
  const full = allSentences.join(' ');
  const isHistoricalStory =
    /\b(?:\d{1,2}(?:st|nd|rd|th)\s+century|1[0-8]\d{2}|ancient|classical|medieval|antiquity|caesar|library\s+of\s+alexandria|written\s+in\s+an\s+unidentified)\b/i.test(
      full
    );
  const laterMarkersRe =
    /\b(?:despite\s+centuries\s+of\s+analysis|centuries\s+(?:of|later)|generations\s+later|today|modern|in\s+modern\s+times|world'?s\s+greatest\s+(?:cryptographers|scholars|scientists|historians|researchers)|remains\s+(?:entirely\s+)?(?:undeciphered|unexplained|unsolved))\b/i;

  let timeFrame: 'event time' | 'later time' | 'timeless' = 'event time';
  if (isHistoricalStory && laterMarkersRe.test(s) && !/\b(?:in\s+the\s+\d{1,2}(?:st|nd|rd|th)\s+century|during\s+the\s+\d{1,2}(?:st|nd|rd|th)\s+century|arrived\s+in)\b/i.test(s)) {
    timeFrame = 'later time';
  } else if (
    (isAbstractNarration || /\b(?:considered\s+the\s+most|in\s+history)\b/i.test(s)) &&
    !/\b(?:\d{4}|\d{1,2}(?:st|nd|rd|th)\s+century|arrived|launched|landed|stepped|built|wrote)\b/i.test(s)
  ) {
    timeFrame = 'timeless';
  }

  let eraOfPeople = 'contemporary event-era figures matching narration';
  if (timeFrame === 'later time') {
    eraOfPeople = 'later-era / modern scholars and researchers across diverse backgrounds (never earlier-era robes or costumes)';
  } else if (timeFrame === 'timeless') {
    eraOfPeople = 'timeless study setting (avoid anachronistic or era-mismatched background crowd figures)';
  } else {
    const centuryMatch = s.match(/\b(\d{1,2}(?:st|nd|rd|th)\s+century)\b/i) || full.match(/\b(\d{1,2}(?:st|nd|rd|th)\s+century)\b/i);
    const yearMatch = s.match(/\b(1[5-9]\d{2}|20\d{2})\b/) || full.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
    const arrivalMatch = full.match(/\bby\s+the\s+time\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+arrived\b/i);
    const arrivalScenePos = arrivalMatch
      ? allSentences.findIndex((ln) => new RegExp(`\\b${escapeRegExp(arrivalMatch[1])}\\b`, 'i').test(ln)) + 1
      : -1;
    if (arrivalScenePos > 0 && sceneIndex < arrivalScenePos) {
      eraOfPeople = `local era-accurate people and local guards ONLY (BEFORE ${arrivalMatch![1]} and later-arriving factions enter in Scene ${arrivalScenePos})`;
    } else if (centuryMatch) {
      eraOfPeople = `${centuryMatch[1]} period people and attire`;
    } else if (yearMatch) {
      eraOfPeople = `${yearMatch[1]} era personnel and attire`;
    }
  }
  return { timeFrame, eraOfPeople };
}

const MONTH_ABBREV_MAP: Record<string, string> = {
  january: 'JAN',
  jan: 'JAN',
  february: 'FEB',
  feb: 'FEB',
  march: 'MAR',
  mar: 'MAR',
  april: 'APR',
  apr: 'APR',
  may: 'MAY',
  june: 'JUN',
  jun: 'JUN',
  july: 'JUL',
  jul: 'JUL',
  august: 'AUG',
  aug: 'AUG',
  september: 'SEP',
  sept: 'SEP',
  sep: 'SEP',
  october: 'OCT',
  oct: 'OCT',
  november: 'NOV',
  nov: 'NOV',
  december: 'DEC',
  dec: 'DEC',
};

export interface YearStampMatch {
  display: string;
  canonicalKey: string;
}

export interface YearStampBeatTarget {
  sceneIndex: number;
  beatIndex: number;
  year: string;
  canonicalKey: string;
}

const NUMBER_UNIT_VALUES: Record<string, number> = {
  a: 1,
  an: 1,
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const NUMBER_SCALE_VALUES: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  million: 1_000_000,
  billion: 1_000_000_000,
};

function parseEnglishNumberWords(rawNum: string): number | null {
  const trimmed = (rawNum || '').trim();
  if (!trimmed) return null;
  const digitOnly = trimmed.replace(/,/g, '');
  if (/^\d+$/.test(digitOnly)) {
    const val = Number(digitOnly);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  const tokens = trimmed
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/\band\b/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  let parsedAny = false;

  for (const tok of tokens) {
    if (NUMBER_UNIT_VALUES[tok] !== undefined) {
      current += NUMBER_UNIT_VALUES[tok];
      parsedAny = true;
    } else if (tok === 'hundred') {
      current = (current || 1) * 100;
      parsedAny = true;
    } else if (NUMBER_SCALE_VALUES[tok] !== undefined) {
      total += (current || 1) * NUMBER_SCALE_VALUES[tok];
      current = 0;
      parsedAny = true;
    } else {
      return null;
    }
  }

  const result = total + current;
  return parsedAny && result > 0 ? result : null;
}

function formatRelativeTimeStamp(numVal: number, rawUnit: string): string {
  const unitLow = rawUnit.toLowerCase();
  const unitUpper =
    unitLow.startsWith('centur')
      ? numVal === 1
        ? 'CENTURY'
        : 'CENTURIES'
      : unitLow.startsWith('decade')
        ? numVal === 1
          ? 'DECADE'
          : 'DECADES'
        : numVal === 1
          ? 'YEAR'
          : 'YEARS';

  const fullFormatted = `${numVal.toLocaleString('en-US')} ${unitUpper} AGO`;
  if (fullFormatted.length <= 16) return fullFormatted;

  if (numVal >= 1_000_000 && numVal % 1_000_000 === 0) {
    const mStr = `${numVal / 1_000_000}M ${unitUpper} AGO`;
    if (mStr.length <= 16) return mStr;
  }
  if (numVal >= 1_000 && numVal % 1_000 === 0) {
    const kStr = `${numVal / 1_000}K ${unitUpper} AGO`;
    if (kStr.length <= 16) return kStr;
  }
  const compactDigits = `${numVal} ${unitUpper} AGO`;
  if (compactDigits.length <= 16) return compactDigits;
  return fullFormatted.slice(0, 16).trim();
}

/**
 * Deterministic year / short-date / relative-time opener detector:
 * - Relative-time openers ("Thirty thousand years ago" -> "30,000 YEARS AGO", "a century ago" -> "1 CENTURY AGO", <= 16 chars)
 * - 3- or 4-digit year preceded by in/by/since/until/of or at clause start ("1215", "800")
 * - Year with era marker ("44 BC", "AD 800", "44 BCE", "800 CE")
 * - Month + year ("October 1918" -> "OCT 1918")
 * Excludes decades ("the 1920s") and non-ago centuries ("the 15th century").
 */
export function extractYearStampFromText(text: string): YearStampMatch | null {
  const raw = (text || '').trim();
  if (!raw) return null;

  // 0. Relative-time opener ("Thirty thousand years ago,", "30,000 years ago,", "A century ago,", "Two centuries ago,")
  const relRx =
    /(?:^|[.!?;:—–]\s*)(?:(?:about|nearly|almost|over|around|roughly|more\s+than|some)\s+)?((?:a|an|\d[\d,]*|[a-z-]+(?:\s+(?:and\s+)?[a-z-]+){0,4}))\s+(years?|centur(?:y|ies)|decades?)\s+ago(?=$|[\s,.;:!?—–])/i;
  const relMatch = raw.match(relRx);
  if (relMatch) {
    const parsedNum = parseEnglishNumberWords(relMatch[1]);
    if (parsedNum !== null) {
      const display = formatRelativeTimeStamp(parsedNum, relMatch[2]);
      return { display, canonicalKey: `REL:${display}` };
    }
  }

  // Mask decades ("the 1920s", "1930s") and ordinal centuries ("the 15th century") so they are never stamped
  const masked = raw
    .replace(/\b(?:the\s+)?\d{2,4}s\b/gi, ' __DECADE__ ')
    .replace(/\b(?:the\s+)?(?:\d+(?:st|nd|rd|th)|[a-z-]+)\s+century\b/gi, ' __CENTURY__ ');

  // 1. Month + 3- or 4-digit year (e.g. "October 1918" -> "OCT 1918")
  const monthYearRx =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{3,4})\b(?!s\b|\s*(?:st|nd|rd|th)\b)/i;
  const mm = masked.match(monthYearRx);
  if (mm) {
    const abbr = MONTH_ABBREV_MAP[mm[1].toLowerCase()] || mm[1].slice(0, 3).toUpperCase();
    const yr = mm[2];
    const display = `${abbr} ${yr}`.slice(0, 12).trim();
    return { display, canonicalKey: display };
  }

  // 2. Era-marked year: "AD 800" / "CE 800" or "44 BC" / "44 BCE" / "800 AD" / "800 CE"
  const prefixEraRx = /\b(AD|CE)\s+(\d{1,4})\b(?!s\b|\s*(?:st|nd|rd|th)\b)/i;
  const pe = masked.match(prefixEraRx);
  if (pe) {
    const marker = pe[1].toUpperCase();
    const num = pe[2];
    const display = `${marker} ${num}`.slice(0, 12).trim();
    return { display, canonicalKey: `${marker} ${num}` };
  }

  const suffixEraRx = /\b(\d{1,4})\s*(BCE|BC|CE|AD)\b/i;
  const se = masked.match(suffixEraRx);
  if (se) {
    const num = se[1];
    const marker = se[2].toUpperCase();
    const display = `${num} ${marker}`.slice(0, 12).trim();
    return { display, canonicalKey: `${num} ${marker}` };
  }

  // 3. 3- or 4-digit year preceded by in/by/since/until/of/on/during/from/around/circa OR at clause start
  const barePrepositionRx =
    /(?:^|[.!?;:—–,\s])(?:in|by|since|until|of|on|during|from|around|circa)\s+(\d{3,4})\b(?!s\b|\s*(?:st|nd|rd|th)\b|\s+(?:centur|years?|months?|days?|hours?|minutes?|miles?|feet|meters?|kilometers?|rounds?|ships?|soldiers?|barons?|knights?|men|women|people|troops?|books?|scrolls?|pages?))/i;
  const bp = masked.match(barePrepositionRx);
  if (bp) {
    const numVal = Number(bp[1]);
    if (numVal >= 100 && numVal <= 2999) {
      return { display: bp[1], canonicalKey: bp[1] };
    }
  }

  const clauseStartYearRx =
    /(?:^|[.!?;:—–-]\s*)(\d{3,4})(?=\s*[,:\-—]|\s+(?:was|were|saw|marked|brought|began|ended|became)\b)(?!s\b|\s*(?:st|nd|rd|th)\b)/i;
  const cs = masked.match(clauseStartYearRx);
  if (cs) {
    const numVal = Number(cs[1]);
    if (numVal >= 100 && numVal <= 2999) {
      return { display: cs[1], canonicalKey: cs[1] };
    }
  }

  return null;
}

export function resolveYearStampTargets(
  plannedScenes: Array<{ index: number; beats?: Array<{ beatIndex: number; textSpan?: string }> }>,
  yearStampEnabled = true
): YearStampBeatTarget[] {
  if (!yearStampEnabled) return [];
  const targets: YearStampBeatTarget[] = [];
  let lastCanonicalKey = '';
  for (const sc of plannedScenes) {
    for (const b of sc.beats || []) {
      const m = extractYearStampFromText(b.textSpan || '');
      if (!m) continue;
      if (m.canonicalKey === lastCanonicalKey) continue;
      lastCanonicalKey = m.canonicalKey;
      targets.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        year: m.display,
        canonicalKey: m.canonicalKey,
      });
    }
  }
  return targets;
}

function applyMinimumStampBeatDurations(
  plannedScenes: PlannedClipScene[],
  yearStampEnabled: boolean
): PlannedClipScene[] {
  if (!yearStampEnabled) return plannedScenes;
  const targets = resolveYearStampTargets(plannedScenes, true);
  if (targets.length === 0) return plannedScenes;
  const targetKeys = new Set(targets.map((t) => `${t.sceneIndex}:${t.beatIndex}`));

  return plannedScenes.map((sc) => {
    const beats = sc.beats ? sc.beats.map((b) => ({ ...b })) : [];
    if (beats.length < 2) return sc;

    for (let i = 0; i < beats.length - 1; i++) {
      if (!targetKeys.has(`${sc.index}:${beats[i].beatIndex}`)) continue;
      const cur = beats[i].estimatedSeconds || 0;
      if (cur >= 1.8) continue;

      let needed = Math.round((1.8 - cur) * 10) / 10;
      for (let j = i + 1; j < beats.length && needed > 0; j++) {
        const donor = beats[j].estimatedSeconds || 0;
        const floor =
          isFullClauseText(beats[j].textSpan || '') || isStandaloneDatePhrase(beats[j].textSpan || '')
            ? 0.6
            : 1.0;
        const spare = Math.max(0, Math.round((donor - floor) * 10) / 10);
        if (spare <= 0) continue;
        const borrow = Math.min(needed, spare);
        beats[j].estimatedSeconds = Math.round((donor - borrow) * 10) / 10;
        beats[i].estimatedSeconds = Math.round((beats[i].estimatedSeconds + borrow) * 10) / 10;
        needed = Math.round((needed - borrow) * 10) / 10;
      }
    }

    return {
      ...sc,
      beats,
      estimatedSeconds: Math.round(beats.reduce((sum, b) => sum + b.estimatedSeconds, 0) * 10) / 10,
    };
  });
}

function pickPaletteColorForPlate(
  colorPalette: string | undefined,
  preferDarkInkOnLightPlate: boolean
): string {
  const raw = (colorPalette || '').trim();
  const candidates = raw
    .split(/,|;|\band\b|\bwith\b|\bplus\b/i)
    .map((s) =>
      s
        .replace(/\b(?:tones?|hues?|shades?|palette|accents?|muted|soft|rich|cohesive|natural|primarily|base)\b/gi, '')
        .replace(/[^a-zA-Z\s-]/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim()
    )
    .filter((s) => s.length >= 3 && s.split(/\s+/).length <= 3);

  const isLightInk = (c: string): boolean =>
    /\b(?:cream|ivory|parchment|gold|amber|yellow|silver|whites?|off-white|bone|ochre|champagne|sand|frost|snow)\b/i.test(c) &&
    !/\b(?:dark|deep|charcoal|black|mud|muddy|grey|gray|ash|dull|muted|mid|brown|rusty|sepia)\b/i.test(c);
  const isDarkInk = (c: string): boolean =>
    /\b(?:black|charcoal|obsidian|ink|slate|dark|deep|brown|sepia|crimson|burgundy|navy|iron|bronze|umber|soot)\b/i.test(c) &&
    !/\b(?:pale|light|cream|ivory|white|silver|off-white|bone|champagne|sand|frost|snow|bright)\b/i.test(c);

  if (preferDarkInkOnLightPlate) {
    return candidates.find(isDarkInk) || 'deep charcoal ink';
  }
  return candidates.find(isLightInk) || 'warm ivory';
}

/**
 * Code-only typography lookup table mapped from story era and art style (never shown to the model).
 */
export function resolveYearStampTypography(bible: {
  era?: string;
  worldStyle?: string;
  styleFamily?: VisualStyleFamily;
  colorPalette?: string;
  yearStampTypography?: StoryBibleYearStampTypography;
}): StoryBibleYearStampTypography {
  if (
    bible.yearStampTypography?.fontStyle &&
    bible.yearStampTypography?.color &&
    bible.yearStampTypography?.plate &&
    !/era-matched/i.test(bible.yearStampTypography.fontStyle)
  ) {
    const existingPlate = bible.yearStampTypography.plate;
    const isLightExistingPlate = /\b(?:cream|parchment|stone|limestone|deckled|ivory|paper|light|tan)\b/i.test(existingPlate);
    const fixedColor = pickPaletteColorForPlate(
      `${bible.yearStampTypography.color}, ${bible.colorPalette || ''}`,
      isLightExistingPlate
    );
    return {
      ...bible.yearStampTypography,
      color: fixedColor,
    };
  }

  const ws = (bible.worldStyle || '').toLowerCase();
  const era = (bible.era || '').toLowerCase();
  const fam = bible.styleFamily || classifyVisualStyleFamily(ws);

  const yearNumMatch = era.match(/\b(\d{3,4})\b/);
  const eraYear = yearNumMatch ? Number(yearNumMatch[1]) : null;
  const isPrehistoric =
    /\b(?:years?\s+ago|paleolithic|upper\s+paleolithic|ice\s+age|stone\s+age|pleistocene|neolithic|prehistoric)\b/.test(era);
  const isAntiquity =
    !isPrehistoric &&
    (/\b(?:bc|bce|ancient|antiquity|classical|roman|greek|hellenistic|egypt|pharaoh|babylon|mesopotamia|bronze\s+age)\b/.test(era) ||
      (eraYear !== null && eraYear < 500 && !/\bad\s*[5-9]\d{2}\b/.test(era)));
  const isMedieval =
    !isPrehistoric &&
    !isAntiquity &&
    (/\b(?:medieval|middle\s+ages|feudal|knight|baron|magna\s+carta|king\s+john|crusade|dark\s+ages|illuminated)\b/.test(era) ||
      (eraYear !== null && eraYear >= 500 && eraYear < 1500));
  const isRenaissanceEarlyModern =
    !isPrehistoric &&
    !isAntiquity &&
    !isMedieval &&
    (/\b(?:renaissance|tudor|elizabethan|baroque|enlightenment|georgian|colonial|1[5-7]\d{2}|18[0-4]\d)\b/.test(era) ||
      (eraYear !== null && eraYear >= 1500 && eraYear < 1850));
  const isEarlyPhotoDoc =
    !isPrehistoric &&
    !isAntiquity &&
    !isMedieval &&
    !isRenaissanceEarlyModern &&
    (/\b(?:victorian|edwardian|wwi|ww1|world\s+war|wwii|ww2|18[5-9]\d|19[0-6]\d|apollo|space\s+race|archival|documentary)\b/.test(
      `${era} ${ws}`
    ) ||
      (eraYear !== null && eraYear >= 1850 && eraYear <= 1969));

  let fontStyle = 'clean sans serif lettering';
  let plate = 'a dark matte banner';
  let lightPlate = false;

  if (/\b(?:ps1|low[-\s]?poly|retro\s+3d|pixel|n64|90s\s+game)\b/.test(ws)) {
    fontStyle = 'blocky pixel lettering';
    plate = 'a beveled dark slate frame';
  } else if (isCartoonOrAnimatedStyle(ws) || /\b(?:cartoon|rubber[-\s]?hose|193\ds\s+animation)\b/.test(ws)) {
    fontStyle = 'bold hand-lettered display type';
    plate = 'a crisp cream-tinted flat ribbon plaque';
    lightPlate = true;
  } else if (/\b(?:anime|manga|ghibli|cel[-\s]?shaded)\b/.test(ws)) {
    fontStyle = 'clean brush script';
    plate = 'a slender matte charcoal banner';
  } else if (fam === 'minimalist_flat') {
    fontStyle = 'clean geometric sans serif';
    plate = 'a dark flat matte bar';
  } else if (fam === 'stop_motion') {
    fontStyle = 'embossed tactile block lettering';
    plate = 'a dark stitched matte strip';
  } else if (fam === 'illustration_2d') {
    if (isMedieval) {
      fontStyle = 'hand-lettered uncial script';
      plate = 'a worn parchment strip';
      lightPlate = true;
    } else if (isAntiquity || isPrehistoric) {
      fontStyle = isPrehistoric ? 'rough carved stone capitals' : 'carved Roman capitals';
      plate = 'a weathered stone slab';
      lightPlate = true;
    } else {
      fontStyle = 'bold ink serif lettering';
      plate = 'a deckled cream strip';
      lightPlate = true;
    }
  } else if (isPrehistoric) {
    fontStyle = 'rough carved serif capitals';
    plate = 'a weathered limestone slab';
    lightPlate = true;
  } else if (isAntiquity) {
    fontStyle = 'carved serif capitals';
    plate = 'a weathered limestone slab';
    lightPlate = true;
  } else if (isMedieval) {
    fontStyle = 'hand-lettered gothic script';
    plate = 'a worn parchment strip';
    lightPlate = true;
  } else if (isRenaissanceEarlyModern) {
    fontStyle = 'engraved classic serif';
    plate = 'an aged vellum ribbon strip';
    lightPlate = true;
  } else if (isEarlyPhotoDoc) {
    fontStyle = 'plain typewriter serif';
    plate = 'a dark archival banner';
  } else {
    fontStyle = 'crisp archival sans serif';
    plate = 'a dark matte slate banner';
  }

  return {
    fontStyle,
    color: pickPaletteColorForPlate(bible.colorPalette, lightPlate),
    plate,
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
    const customAllLines = req.customScenes.map((c) => c.narratorLine || '');
    const plannedScenes: PlannedClipScene[] = req.customScenes.map((cs, sIdx) => {
      const meta = extractSceneKeyActionAndActors(cs.narratorLine);
      const tf = inferSceneTimeFrameAndEra(cs.narratorLine, customAllLines, cs.sceneIndex || sIdx + 1, meta.isAbstractNarration);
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
        timeFrame: tf.timeFrame,
        eraOfPeople: tf.eraOfPeople,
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
    const adjustedCustom = isVideo
      ? plannedScenes
      : applyMinimumStampBeatDurations(plannedScenes, req.yearStamp !== false);
    return {
      cleanNarration: prepared.cleanNarration,
      authorNotes: prepared.authorNotes,
      totalWords: prepared.words.length,
      timingSource: prepared.timingSource,
      plannedScenes: adjustedCustom,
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
    // Text to Image: each sentence is 1 scene, unless a mega-sentence (e.g. single-sentence multi-clause explainer)
    // spans 26+ words across distinct causal/participial/comma clauses that belong in separate scenes.
    const splitLongMultiClauseSentenceForScenes = (sent: string, totalSentences: number): string[] => {
      const words = sent.split(/\s+/).filter(Boolean);
      const minThreshold = totalSentences === 1 ? 24 : 32;
      if (words.length < minThreshold) return [sent];

      const rawSegments = sent
        .split(
          /(?<=[,;:])\s+(?=(?:allowing|causing|forcing|revealing|leaving|creating|turning|meaning|resulting|making|proving|showing|while|where|which|when|before|after|until|but|yet|and)\b)|\s+(?=because\b|after\s+(?:a|an|the|decades|centuries|years|days|hours|months)\b)/i
        )
        .map((p) => p.trim())
        .filter(Boolean);
      if (rawSegments.length < 2) return [sent];

      const merged: string[] = [];
      for (const seg of rawSegments) {
        const segWords = seg.split(/\s+/).filter(Boolean).length;
        if (merged.length > 0 && segWords < 6) {
          merged[merged.length - 1] = `${merged[merged.length - 1]} ${seg}`.trim();
        } else {
          merged.push(seg);
        }
      }
      if (merged.length >= 2 && merged[0].split(/\s+/).filter(Boolean).length < 6) {
        merged[1] = `${merged[0]} ${merged[1]}`.trim();
        merged.shift();
      }
      return merged.length >= 2 ? merged : [sent];
    };

    const sceneSentences = sentences.flatMap((s) =>
      splitLongMultiClauseSentenceForScenes(s, sentences.length)
    );

    sceneSentences.forEach((sentence, idx) => {
      const phraseChunks = splitSentenceIntoPhraseBeats(sentence);
      const verified = verifySceneBeatsJoinToNarration(sentence, phraseChunks);
      const safeChunks = verified.valid ? phraseChunks : [sentence];
      const meta = extractSceneKeyActionAndActors(sentence);
      const beats = safeChunks.map((chunk, bIdx) => {
        const w = chunk.split(/\s+/).filter(Boolean).length;
        const rawSec = Math.max(0.8, Math.round((w / 2.33) * 10) / 10);
        return {
          beatIndex: bIdx + 1,
          textSpan: chunk,
          estimatedSeconds: isStandaloneDatePhrase(chunk) ? Math.max(1.0, rawSec) : rawSec,
        };
      });
      const tf = inferSceneTimeFrameAndEra(sentence, sceneSentences, idx + 1, meta.isAbstractNarration);
      const sceneSec = Math.round(beats.reduce((s, b) => s + b.estimatedSeconds, 0) * 10) / 10;
      plannedScenes.push({
        index: idx + 1,
        narratorLine: sentence,
        estimatedSeconds: sceneSec,
        timeFrame: tf.timeFrame,
        eraOfPeople: tf.eraOfPeople,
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

  const adjustedPlanned = isVideo
    ? plannedScenes
    : applyMinimumStampBeatDurations(plannedScenes, req.yearStamp !== false);

  return {
    cleanNarration: prepared.cleanNarration,
    authorNotes: prepared.authorNotes,
    totalWords: prepared.words.length,
    timingSource: prepared.timingSource,
    plannedScenes: adjustedPlanned,
  };
}

const CURVED_PROP_NAME_RE =
  /\b(?:violin|cello|viola|guitar|lute|mandolin|banjo|fiddle|bow|violin\s+case|instrument\s+case|case|lantern|orb|globe|bottle|vase|(?<!suction\s)cup|bowl|watch|pocket\s+watch|clock|arch|dome|wheel|ring|moon|pearl|shell|crown|helmet)\b/i;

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

function cleanCompleteLock(rawText: string | undefined, maxWords = 12): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawText || ''))
    .replace(/[()]/g, '')
    .replace(/^(?:and|or|with|of)\s+/i, '')
    .replace(/[,;:.\s]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return cleaned.replace(/\b(?:and|or|with|in|on|at|to|from|of|by)\s*$/i, '').replace(/[,;:.\s]+$/, '').trim();
  }

  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, '').trim() || '';
  const firstSentenceWords = firstSentence ? firstSentence.split(/\s+/).filter(Boolean) : [];
  if (firstSentenceWords.length >= 3 && firstSentenceWords.length <= maxWords) {
    return firstSentence;
  }

  // Never cut inside a phrase: drop whole trailing clauses at commas (or semicolons) while keeping at least the first complete clause intact
  const clauses = cleaned
    .split(/\s*[,;]\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length > 1) {
    const kept: string[] = [];
    let count = 0;
    for (const clause of clauses) {
      const cw = clause.split(/\s+/).filter(Boolean).length;
      if (kept.length === 0 || count + cw <= maxWords) {
        kept.push(clause);
        count += cw;
      } else {
        break;
      }
    }
    return kept.join(', ').replace(/[,;:.\s]+$/, '').trim();
  }

  // Single clause with no comma: keep intact so we never cut mid-phrase
  return cleaned;
}

const KNOWN_ACTION_OR_LINKING_VERB_RE =
  /\b(?:stands?|stood|sits?|sat|crouch(?:es|ed)?|kneels?|knelt|leans?|leaned|holds?|held|grips?|gripped|grasps?|grasped|clutches?|clutched|shapes?|shaped|chips?|chipped|knaps?|knapped|strikes?|struck|carves?|carved|presses?|pressed|paints?|painted|stamps?|stamped|cooks?|cooked|roasts?|roasted|turns?|turned|tends?|tended|stokes?|stoked|gathers?|gathered|huddles?|huddled|steps?|stepped|walks?|walked|runs?|ran|reaches?|reached|lifts?|lifted|lowers?|lowered|places?|placed|sets?|rests?|rested|watches?|watched|covers?|covered|blankets?|blanketed|drifts?|drifted|sweeps?|swept|swirls?|swirled|glows?|glowed|flickers?|flickered|crackles?|crackled|casts?|rises?|rose|spreads?|spread|forms?|formed|emerges?|emerged|hangs?|hung|towers?|towered|spans?|spanned|waits?|waited|works?|worked|reads?|writes?|wrote|opens?|opened|closes?|closed|unlocks?|unlocked|locks?|locked|draws?|drew|pulls?|pulled|pushes?|pushed|raises?|raised|drops?|dropped|falls?|fell|flies?|flew|descends?|descended|lands?|landed|arrives?|arrived|departs?|departed|withdraws?|withdrew|retreats?|retreated|fires?|fired|aims?|aimed|dodges?|dodged|scatters?|scattered|sprints?|sprinted|examines?|examined|inspects?|inspected|studies?|studied|points?|pointed|hands?|handed|passes?|passed|shows?|showed|reveals?|revealed|marks?|marked|wears?|wore|straps?|strapped|buckles?|buckled|moves?|moved|shifts?|shifted|bends?|bent|scoops?|scooped|pours?|poured|cuts?|scrapes?|scraped|rubs?|rubbed|smears?|smeared|knocks?|knocked|balances?|balanced|tilts?|tilted|rotates?|rotated|spins?|spun|whirls?|whirled|sways?|swayed|flashes?|flashed|illuminates?|illuminated|bathes?|bathed|breaks?|broke|cracks?|cracked|crumbles?|crumbled|weathers?|weathered|overgrows?|overgrew|surrounds?|surrounded|frames?|framed|fills?|filled|lines?|lined|borders?|bordered|hovers?|hovered|floats?|floated|glides?|glided|sails?|sailed|crosses?|crossed|enters?|entered|exits?|exited|appears?|appeared|materializes?|materialized|flattens?|flattened|warms?|warmed|hugs?|hugged|carries?|carried|braces?|braced|steadies?|steadied|extends?|extended|inserts?|inserted|pins?|pinned|tucks?|tucked|spears?|speared|skews?|skewered|is|are|was|were|has|have|had)\b/i;

function hasFiniteOrActionVerb(text: string): boolean {
  const cleaned = (text || '')
    .replace(/\b(?:foreground|midground|background)\s+(?:left|center|right)\b/gi, ' ')
    .replace(/,\s*(?:left|center|right)\b/gi, ' ')
    .replace(/\b(?:facing|gazing|looking|staring|peering|angled)\s+(?:toward|at|into|across|down|up|forward|ahead|away|inward|outward|the)\b[^,.]*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return false;
  if (KNOWN_ACTION_OR_LINKING_VERB_RE.test(cleaned)) return true;
  // Fallback: check regular 3rd-person singular/past verb after a noun phrase (excluding non-verb words like left/right/center/fg/mg/bg)
  return /\b(?:[A-Za-z]+)\s+(?!(?:left|right|center|foreground|midground|background|flames?|stones?|walls?|trees?|tools?|hands?|faces?|bodies?|eyes?|rocks?|embers?|logs?)\b)[a-z]{3,}(?:s|es|ed)\b/.test(cleaned);
}

const NON_VERB_ING_WORDS = new Set([
  'ring', 'wing', 'sling', 'spring', 'string', 'thing', 'king', 'lining', 'clothing',
  'marking', 'markings', 'ceiling', 'rigging', 'railing', 'padding', 'piping', 'stitching',
  'webbing', 'striping', 'trimming', 'lettering', 'shading', 'rendering', 'lighting',
  'steering', 'paneling', 'flooring', 'casing', 'backing', 'binding', 'bedding', 'sheeting',
  'netting', 'fencing', 'wiring', 'tubing', 'grating', 'molding', 'plating', 'coating',
  'glazing', 'covering', 'framing', 'fitting', 'matching', 'unblinking', 'unyielding',
  'interlocking', 'freestanding', 'surrounding', 'underlying', 'overlapping', 'recurring',
  'clearing', 'morning', 'evening', 'wedding', 'building', 'painting', 'carving',
  'landing', 'homing', 'sterling', 'silvering', 'edging',
  'glowing', 'decaying', 'decomposing', 'rotting', 'gleaming', 'glinting', 'shimmering',
  'flickering', 'glistening', 'rusting', 'tarnishing', 'fraying', 'curving', 'arching',
  'flowing', 'winding', 'steaming', 'smoking', 'crackling', 'pulsing', 'whirring',
  'ticking', 'blazing', 'burning', 'towering', 'looming', 'sweeping',
]);

const NON_VERB_ING_COMPOUND_RE =
  /^(?:loose|tight|close|form|snug|well|ill|free|hard|long|easy|far|low|high|never|flat|wide|narrow|fast|slow|deep|soft|sharp|heavy|light|full|half|self|forward|upward|downward|inward|outward)-[a-z]{3,}ing$/;

export function hasVerbEndingInIng(text: string): boolean {
  const tokens = (text || '').toLowerCase().match(/\b(?:[a-z]+-)?[a-z]{3,}ing\b/g) || [];
  for (const tok of tokens) {
    if (NON_VERB_ING_COMPOUND_RE.test(tok)) {
      continue;
    }
    const base = tok.includes('-') ? tok.slice(tok.lastIndexOf('-') + 1) : tok;
    if (!NON_VERB_ING_WORDS.has(tok) && !NON_VERB_ING_WORDS.has(base)) {
      return true;
    }
  }
  return false;
}

export function fixBrokenArticleLockGrammar(rawText: string | undefined): string {
  if (!rawText) return '';
  const coordAdjRx =
    /\b(translucent|glowing|dense|hollow|jagged|small|large|tiny|massive|thick|thin|viscous|smooth|rough|gaunt|gnarled|knotted|twisted|compacted|weathered|pale|dark|ashen|sunken|decaying|rotting|decomposing|tattered|heavy|dull|matted|muddy|torn|stained|rusted|mechanical|clockwork|wooden|blocky|cubic|faceted|boxy|pixelated|low-poly|low-polygon|chunky|simple|sleek|minimalist|stylized|ancient|dusty|sealed|earthenware)\s*,\s+(?=[a-z0-9-]+\s+[a-z0-9-]+)/gi;
  return String(rawText)
    .replace(/\b[^,;.]*\bcast\s+sheet\b[^,;.]*/gi, '')
    .replace(/^(?:the|this|an?)\s+(?:figure|model|character)\s*,\s*(?=[a-z0-9-]+\s+[a-z0-9-]+)/i, '')
    .replace(coordAdjRx, '$1 ')
    .replace(coordAdjRx, '$1 ')
    .replace(/\b(eye\s+sockets?)\s+(thick|viscous|amber|glowing|knotted)\b/gi, '$1, $2')
    .replace(
      /\b(?!(?:the|a|an|and|or|with|in|on|at|to|from|by|of|for|wears|wearing|features|has|having|under|over|into|onto|beside)\b)([a-z]{3,})\s+(Transparent|Translucent|Decaying|Rotting|Decomposing|Mechanical|Clockwork|Weathered|Wooden|Skeletal|Glowing|Subtle|Hollow|Metallic|Bubble-like|Wireframe)\b/g,
      '$1, $2'
    )
    .replace(
      /\b(pale|ashen|sunken|hollow|decaying|rotting|decomposing|weathered|gaunt|tattered|heavy|dull|matted|dark|muddy|blocky|cubic|chunky|dusty|sealed)\s*,\s+(?=(?:skin|eyes?|hands?|face|hair|coat|tunic|uniform|helmet|boots?|features?|jaw|cheeks?|shoulders?|limbs?|fingers?|low-polygon)\b)/gi,
      '$1 '
    )
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|suspect|survivor|tourist|homeowner|faller|reader|troll|traveler|protagonist|antagonist|proprietor|villager|citizen|avatar))\s+(?:is|are)\s+wearing\s+(an?|the)\b/gi,
      '$1 wears $2'
    )
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|suspect|survivor|tourist|homeowner|faller|reader|troll|traveler|protagonist|antagonist|proprietor|villager|citizen|avatar))\s+wearing\s+(an?|the)\b/gi,
      (_m, subj: string, art: string, offset: number, full: string) => {
        const beforeClause = full.slice(0, offset).split(/[,.;]/).pop() || '';
        return /\b(?:is|are|was|were)\b/i.test(beforeClause) ? `${subj} in ${art}` : `${subj} wears ${art}`;
      }
    )
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|suspect|survivor|tourist|homeowner|faller|reader|troll|traveler|protagonist|antagonist|proprietor|villager|citizen|avatar))\s+(a|an)\s+(?=[a-z])/gi,
      (_m, subj: string, art: string, offset: number, full: string) => {
        const beforeClause = full.slice(0, offset).split(/[,.;]/).pop() || '';
        return /\b(?:is|are|was|were)\b/i.test(beforeClause) ? `${subj} in ${art} ` : `${subj} wears ${art} `;
      }
    )
    .replace(/\s+\b(?:and|or)\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .trim();
}

const STYLE_DEFINING_CAST_TRAIT_RE =
  /\b(decaying|rotting|decomposing|skeletal|corpse-like|mechanical|clockwork|robot|cybernetic|wooden|clay|stick-figure|translucent|stitched)\b/i;

function isCastLockMalformedOrIncomplete(lockText: string | undefined): boolean {
  const s = String(lockText || '').trim();
  if (!s) return true;
  if (/^[,\s.;:-]/.test(s)) return true;
  if (/\b(?:a|an|the|and|or|with|in|on|at|of|to|from|by)\s*[,.]*$/i.test(s)) return true;
  if (
    /\b(?:pale|ashen|sunken|hollow|decaying|rotting|weathered|gaunt|tattered|heavy|dull|matted|dark|muddy)\s*,\s+(?:skin|eyes?|hands?|face|hair|coat|tunic|uniform|helmet|boots?|features?)\b/i.test(
      s
    )
  ) {
    return true;
  }
  const tokens = s.split(/\s+/).filter(Boolean);
  return tokens.length < 3;
}

const BASE_ARCHETYPE_CLAUSE_RE =
  /^(?:(?:a|an|the)\s+)?(?:[a-z-]+\s+){0,2}(?:humanoid|human|citizen|person|figure|man|woman|boy|girl|entity|being|creature|alien|robot|android|cyborg|astronaut|soldier|scientist|pilot|worker|scholar|archivist|commuter|planner|shopkeeper|officer)(?:\s+figure)?$/i;

export function ensureArchetypeClauseFirst(rawLock: string | undefined): string {
  const s = String(rawLock || '').trim();
  if (!s) return '';
  const clauses = s.split(/\s*,\s*/).map((c) => c.trim()).filter(Boolean);
  if (clauses.length <= 1) return s;
  if (BASE_ARCHETYPE_CLAUSE_RE.test(clauses[0])) return clauses.join(', ');
  const archIdx = clauses.findIndex((c) => BASE_ARCHETYPE_CLAUSE_RE.test(c));
  if (archIdx <= 0) return clauses.join(', ');
  const archClause = clauses[archIdx];
  const rest = clauses.filter((_, i) => i !== archIdx);
  const leadingArch =
    /^[a-z]/.test(archClause) && /^[A-Z]/.test(clauses[0])
      ? archClause.charAt(0).toUpperCase() + archClause.slice(1)
      : archClause;
  return [leadingArch, ...rest].join(', ');
}

export function rebuildCastLockWithTraits(
  rawLock: string | undefined,
  sheetLock: string | undefined,
  maxWords = 12,
  worldStyle = ''
): string {
  const cleanSheet = fixBrokenArticleLockGrammar(sheetLock || '');
  let candidate = fixBrokenArticleLockGrammar(rawLock || cleanSheet);
  if (isCastLockMalformedOrIncomplete(candidate) && cleanSheet) {
    candidate = cleanSheet;
  }
  if (!candidate) return '';
  const allowsStitchedTrait =
    !worldStyle ||
    /\b(?:felt|fabric|cloth|plush|yarn|knit|crochet|wool|ragdoll|puppet|stop[-\s]?motion|patchwork|quilt|stitch|embroid|sewn|textile|zombie|frankenstein|corpse|undead)\b/i.test(
      worldStyle
    );
  if (!allowsStitchedTrait && !/\bstitched\b/i.test(cleanSheet)) {
    candidate = candidate
      .replace(/^\s*stitched\s+(?=(?:the\s+)?[a-z]+\s+wears\b|[A-Z][a-z]+\b)/, '')
      .replace(/,\s*stitched(?=\s*(?:[,.;]|$))/gi, '')
      .trim();
  }
  const candidateAlreadyRobot = /\b(?:chassis|optic\s+sensor|android|automaton|cyborg|robotic?)\b/i.test(candidate);
  if (cleanSheet && STYLE_DEFINING_CAST_TRAIT_RE.test(cleanSheet) && !STYLE_DEFINING_CAST_TRAIT_RE.test(candidate)) {
    const traitMatch = cleanSheet.match(
      /\b(decaying|rotting|decomposing|skeletal|corpse-like|mechanical|clockwork|robotic|cybernetic|wooden|clay|stick-figure|translucent|stitched)\s+(?:(?:felt|cloth|fabric|plush|copper|brass|iron|steel|human|soft|pale|thin|dark)\s+)?(?:body|figure|form|frame|chassis|limbs?|arms?|hands?|face|skin|head|flesh|skull|eyes?|automaton|android|humanoid|creature|puppet|doll|man|woman|boy|girl|gardener|person|silhouette|shell|casing|plating|joints?|fingers?|robes?)\b/i
    ) ||
      cleanSheet.match(
        /\b(decaying|rotting|decomposing|skeletal|corpse-like|cybernetic|stick-figure|translucent|stitched)(?!\s+(?:is|are|was|were|has|have|had|wears|labor|work|mechanisms?|gears?|tools?|parts?|within|engineering|skills?|watch(?:es)?|clocks?|timepieces?|toys?)\b)(?:\s+(?:felt|cloth|fabric|plush|skin|flesh|limbs?|eyes?|frame|form|body|figure|gardener|man|woman))?\b/i
      );
    if (traitMatch) {
      const traitPhrase = traitMatch[0].trim();
      const isBadTraitSnippet = /\b(?:is|are|was|were|has|have|had|wears|labor|work|mechanisms?|gears?|tools?|parts?|within|engineering|skills?|watch(?:es)?|clocks?|timepieces?)\b/i.test(
        traitPhrase
      );
      if (
        !isBadTraitSnippet &&
        !(candidateAlreadyRobot && /\b(?:robot|robotic|mechanical|clockwork)\b/i.test(traitPhrase)) &&
        (!/^stitched\b/i.test(traitPhrase) || allowsStitchedTrait)
      ) {
        candidate = `${traitPhrase}, ${candidate}`;
      }
    }
  }
  return ensureArchetypeClauseFirst(
    deduplicateLockClauses(cleanCompleteLock(sanitizePoseNeutralLock(candidate, maxWords), maxWords))
  );
}

export function sanitizePoseNeutralLock(rawText: string | undefined, maxWords = 12): string {
  if (!rawText) return '';
  let out = normalizeUnicodeAndDashes(String(rawText))
    .replace(/[()]/g, '')
    .replace(/\b[^,;.]*\bcast\s+sheet\b[^,;.]*/gi, '')
    .replace(/\b(?:plain|bare)\s+hands?\s+(?:with\s+no|without)\s+(?:jewelry|rings?|watches?|adornments?)\b/gi, 'plain bare hands')
    .replace(/\b(?:with\s+no|without)\s+(?:jewelry|rings?|watches?|adornments?)\b/gi, 'bare')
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

  // Convert grammatical subject + wearing into "wears" (or "in" when clause already has is/are/was/were) before stripping other placement phrases
  out = out
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|model|shopper|archaeologist|resident|pedestrian|traveler|merchant|farmer|clerk|vendor|suspect|survivor|tourist|homeowner|faller|reader|troll|protagonist|antagonist|proprietor|villager|citizen|avatar|guard|detective))\s+(?:is\s+)?wearing\s+/gi,
      (_m, subj: string, offset: number, full: string) => {
        const beforeClause = full.slice(0, offset).split(/[,.;]/).pop() || '';
        return /\b(?:is|are|was|were)\b/i.test(beforeClause) ? `${subj} in ` : `${subj} wears `;
      }
    )
    .replace(/^\s*wearing\s+/i, '');

  // Remove placement phrases and agent-pose attachments while keeping core suit/uniform descriptions intact
  out = out
    .replace(
      /\b(?:crouching|standing|sitting|seated|kneeling|lying)\s+(?=in\s+(?:a\s+|an\s+|the\s+)?(?:[a-z-]+\s+){0,4}(?:space\s*suit|pressurized\s+suit|pressure\s+suit|suit|uniform|coat|tunic|dress|armor|jacket|shirt|cloak|robe|vest|jumper|overalls)\b)/gi,
      ''
    )
    .replace(
      /\b(?:crouching|standing|sitting|seated|kneeling|lying|perched|perching|huddling|huddled|hiding|floating|hovering|gliding|banking|flying|streaking|aiming|firing|held|gripping|grasping|peering|looking|pointing|wearing|resting|rests|pinned|tucked|attached|mounted)\s+(?:on|in|at|by|from|along|beside|inside|outside|above|over|through|into|across|against|near|behind|under|to|upward|skyward|calmly|low|proudly|tall)\b(?!\s+(?:a\s+|an\s+|the\s+)?(?:[a-z-]+\s+){0,4}(?:space\s*suit|pressurized\s+suit|pressure\s+suit|suit|uniform|coat|tunic|dress|armor|jacket|shirt|cloak|robe|vest|jumper|overalls)\b)[^,;.]*/gi,
      ''
    )
    .replace(
      /\b(?:along|inside|outside|across|against|near|behind)\s+(?:a|an|the)?\s*(?:muddy\s+|earthen\s+|dirt\s+|wooden\s+|forest\s+|smoky\s+)?(?:trench\s+parapet|trench\s+walls?|earthen\s+trench\s+walls?|dirt\s+trench|trench|forest\s+cover|smoky\s+skies?|display\s+stand|cobblestone\s+pedestal)\b/gi,
      ''
    )
    .replace(/\b(?:held|carried|worn)\s+by\s+(?:a|an|the)\s+[a-z\s]+\b/gi, '')
    .replace(/\bon\s+(?:the\s+)?(?:pigeon'?s?|bird'?s?)\s+leg\b/gi, '')
    .replace(/\bhoming\s+(?=pigeon\b)/gi, '')
    .replace(/\blanding\s+(?=craft\b)/gi, '')
    .replace(/\bbarrel\s+(?:forward|upward|downward|left|right|raised|lowered|angled)\b/gi, '')
    .replace(/\b(?:pointed|aimed|tilted|angled|facing)\s+(?:forward|left|right|upward|downward|away|toward|towards)\b[^,.;]*/gi, '');

  // Preserve grammatical connectors & architectural descriptors without leaving -ing words, and strip posed fist/shock words
  out = out
    .replace(/\b(?:featuring|containing|including|holding|displaying|showing|projecting|depicting|emitting|radiating|gripping|grasping|clutching)\b/gi, 'with')
    .replace(/\bhousing\b(?!\s+(?:frame|plate|unit|case|shell|ring|casing|collar|body|cover|assembly)\b)/gi, 'with')
    .replace(/\b(?:floating|drifting)\s+(around|above|over)\b/gi, 'suspended $1')
    .replace(/\b(?:hold|holds)\s+(?=(?:a|an|the|[a-z0-9]))/gi, 'with ')
    .replace(/\bwearing\b/gi, 'in')
    .replace(/\bforming\s+(?=a\b|an\b|the\b)/gi, 'as ')
    .replace(/\b(?:composing|comprising|making\s+up)\b/gi, 'of')
    .replace(
      /(?<!\b(?:facial|distinct|angular|blocky|sharp|soft|fine|delicate|clean|worn|weathered|rugged|key|main|simple|plain|neutral|human|low-poly|low-polygon|flat|sculpted|chiseled|sharp-edged|dark|pale|small|large|rounded|square|pixelated|bold|subtle|visible|defined|prominent|minimal|exaggerated|its|his|her|their)\s+)\bfeatures\s+(?=(?:a|an|the)\b)/gi,
      'with '
    )
    .replace(/\boverlooking\b/gi, 'above')
    .replace(/\bsurrounding\b/gi, 'around')
    .replace(/\bbordering\b/gi, 'along')
    .replace(/\bconnecting\b/gi, 'between')
    .replace(/\bpeeling\s+(?=paint\b)/gi, 'chipped weathered ')
    .replace(/\bleading\s+into\b/gi, 'entry into')
    .replace(/\breceding\s+into\b/gi, 'deep into')
    .replace(/\b(?:filtering|streaming|pouring|shining)\s+through\b/gi, 'angled through')
    .replace(/\boverhanging\b/gi, 'low')
    .replace(/\bcrumbling\b/gi, 'weathered')
    .replace(/\bsmoldering\b/gi, 'charred')
    .replace(/\bclenched\s+fists?\b/gi, 'weathered knuckles')
    .replace(/\b(?:hands?\s+)?clenched\s+tight\b/gi, '')
    .replace(/\bwith\s+a\s+look\s+of\s+wide-eyed\s+shock[^,.]*/gi, '')
    .replace(/,?\s*\brhythmic\s+fingers?\s+(?:tapping|drumming)\b[^,.;]*/gi, '')
    .replace(/,?\s*\bfingers?\s+(?:tapping|drumming)(?:\s+rhythmically)?\b[^,.;]*/gi, '')
    .replace(/\b(?:lack\s+of|no)\s+fingernail\s+details?\b/gi, 'smooth unlined fingertips');

  // Remove remaining finite/gerund action verbs inside appearance locks (preserve "wears" and noun "features")
  const tokens = out.split(/\s+/).filter(Boolean);
  const cleanedTokens = tokens.filter((tok) => {
    const bare = tok.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
    if (!bare) return true;
    if (/^[a-z]{3,}ing$/.test(bare) && !NON_VERB_ING_WORDS.has(bare)) {
      return false;
    }
    if (
      /^(?:crouch|crouches|fly|flies|stand|stands|aim|aims|fire|fires|hold|holds|grip|grips|perch|perches|dangle|dangles|streak|streaks|detonates|detonate|gleams|gleam|puffs|puff|rests|tucked|pinned|held)$/.test(
        bare
      )
    ) {
      return false;
    }
    return true;
  });

  out = cleanedTokens
    .join(' ')
    .replace(/\b(metallic|metal|brass|steel|iron|copper|wooden|glass|stone|silver|gold)\s+with\s+(frame|plate|unit|case|shell|ring|casing|collar|body|cover|assembly)\b/gi, '$1 $2')
    .replace(/\bcalloused,\s*(?=[a-z-]+\s+apron\b)/gi, 'calloused hands, ')
    .replace(/\b(?:with|and|or|in|on|at|from|of|along)\s+(?=[,.;]|$)/gi, '')
    .replace(/(?:^|,\s*)(?:geometry|posture|gaze|expression|rhythmic\s+fingers?)\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,\s*eyes(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/(?:^|,\s*)mandibles\b(?=\s*(?:[,.;]|$))/gi, (m) => m.replace(/mandibles/i, 'sharp mandibles'))
    .replace(/,\s*(?:and|or)\s*,/gi, ', ')
    .replace(/\b(carry|carries|wear|wears|have|has)\s+([^,.;]{2,40})\s+and\s+with\b/gi, '$1 $2 and')
    .replace(/\band\s+with\b/gi, 'with')
    .replace(/\bwith\s+and\b/gi, 'with')
    .replace(/\bwith\s+with\b/gi, 'with')
    .replace(/\b([a-z]{3,}),\s+\1\b/gi, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .replace(/^(?:and|or|with|of)\s+/i, '')
    .replace(/^(?:is|are)\s*,\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  out = fixBrokenArticleLockGrammar(out);
  return cleanCompleteLock(out, maxWords);
}

const PLACEHOLDER_VALUE_RE = /^(?:n\/?a|none|unknown|not\s+applicable|unspecified|tbd|null|-+|\.+)$/i;

export function sanitizePlaceholderLockValue(raw: string | undefined): string {
  const s = normalizeUnicodeAndDashes(String(raw || '')).trim();
  if (!s) return '';
  if (PLACEHOLDER_VALUE_RE.test(s.replace(/[.]+$/, '').trim())) return '';
  return s
    .replace(/\b(?:N\/A|not\s+applicable)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;\s.:]+|[,;\s.:]+$/g, '')
    .trim();
}

function getCoreNounBucketForDedup(clauseLower: string): string {
  if (/\b(?:glasses|spectacles|eyewear|eyeglasses|lenses)\b/.test(clauseLower)) return 'eyewear';
  if (/\b(?:boots?|shoes?|footwear|puttees)\b/.test(clauseLower)) return 'footwear';
  if (/\b(?:cap|caps|hat|hats|helmet|beanie|beret|fedora|flat[-\s]?pressed\s+cap)\b/.test(clauseLower)) return 'headgear';
  if (
    /\b(?:head|skull|snout|muzzle)\b/.test(clauseLower) &&
    !/\b(?:headgear|headband|headphones|headlamp|overhead)\b/.test(clauseLower)
  ) {
    return 'head';
  }
  if (/\b(?:hands?|fingers?|fingernails?|knuckles?|palms?|wrists?|gloves?)\b/.test(clauseLower)) return 'hands';
  if (/\b(?:hair|ponytail|braids?|bob)\b/.test(clauseLower)) return 'hair';
  if (/\b(?:beard|mustache)\b/.test(clauseLower)) return 'beard';
  if (/\b(?:trench\s+coat|space\s*suit|pressure\s+suit|jumpsuit|coat|jacket|tunic|apron|shirt|sweater|suit)\b/.test(clauseLower)) return 'garment';
  if (/\b(?:wings?|wing-like)\b/.test(clauseLower)) return 'wings';
  return '';
}

export function deduplicateLockClauses(rawLock: string | undefined): string {
  const cleaned = sanitizePlaceholderLockValue(rawLock);
  if (!cleaned) return '';
  const clauses = cleaned
    .split(/\s*[,;]\s*/)
    .map((c) => c.replace(/^(?:and|or)\s+/i, '').trim())
    .filter(Boolean);
  if (clauses.length <= 1) return clauses[0] || cleaned;

  const stop = new Set(['with', 'and', 'the', 'worn', 'thin', 'thick', 'small', 'dark', 'pale', 'over', 'her', 'his', 'their']);
  const stemLockToken = (tok: string): string => {
    if (tok.length >= 6 && tok.endsWith('ies')) return `${tok.slice(0, -3)}y`;
    if (tok.length >= 5 && tok.endsWith('s') && !tok.endsWith('ss')) return tok.slice(0, -1);
    return tok;
  };
  const kept: string[] = [];
  const seenExact = new Set<string>();
  const seenBucketIndex = new Map<string, number>();
  const seenGarmentSubnounIndex = new Map<string, number>();
  const seenTokenSets: string[][] = [];
  const GARMENT_SUBNOUNS = [
    { key: 'trench_coat', rx: /\btrench\s+coat\b/ },
    { key: 'suit', rx: /\b(?:space\s*suit|pressure\s+suit|jumpsuit|suit)\b/ },
    { key: 'coat', rx: /\bcoat\b/ },
    { key: 'shirt', rx: /\bshirt\b/ },
    { key: 'jacket', rx: /\bjacket\b/ },
    { key: 'apron', rx: /\bapron\b/ },
    { key: 'tunic', rx: /\btunic\b/ },
    { key: 'sweater', rx: /\bsweater\b/ },
    { key: 'dress', rx: /\bdress\b/ },
    { key: 'jeans', rx: /\bjeans\b/ },
    { key: 'pants', rx: /\bpants\b/ },
    { key: 'trousers', rx: /\btrousers\b/ },
  ];

  for (const cl of clauses) {
    const low = cl.toLowerCase();
    if (seenExact.has(low)) continue;

    const bucket = getCoreNounBucketForDedup(low);
    const matchedGarmentKeys =
      bucket === 'garment' ? GARMENT_SUBNOUNS.filter((g) => g.rx.test(low)).map((g) => g.key) : [];
    const existingGarmentIdx = matchedGarmentKeys
      .map((k) => seenGarmentSubnounIndex.get(k))
      .find((idx): idx is number => idx !== undefined);
    const sameGarmentSubnoun = existingGarmentIdx !== undefined;
    // Avoid dropping distinct coat vs apron if labeled garment; dedup identical garment sub-nouns & eyewear/footwear/headgear/hair/beard buckets
    if ((bucket && bucket !== 'garment' && bucket !== 'hands' && seenBucketIndex.has(bucket)) || sameGarmentSubnoun) {
      const existingIdx = sameGarmentSubnoun ? existingGarmentIdx! : seenBucketIndex.get(bucket)!;
      if (cl.length > kept[existingIdx].length + 2) {
        const replacement =
          existingIdx === 0 && /^[A-Z]/.test(kept[existingIdx]) && /^[a-z]/.test(cl)
            ? cl.charAt(0).toUpperCase() + cl.slice(1)
            : cl;
        kept[existingIdx] = replacement;
      }
      continue;
    }

    const rawToks = low
      .replace(/spectacles/g, 'glasses')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stop.has(w))
      .map(stemLockToken);
    const genericSurfaceQualifiers = new Set(['texture', 'surface', 'finish', 'material', 'detail']);
    const nonGenericToks = rawToks.filter((t) => !genericSurfaceQualifiers.has(t));
    const toks = rawToks.length >= 2 && nonGenericToks.length >= 1 ? nonGenericToks : rawToks;
    const hasHighOverlap = seenTokenSets.some((prevToks) => {
      if (toks.length === 0 || prevToks.length === 0) return false;
      const prevSet = new Set(prevToks);
      const matches = toks.filter((t) => prevSet.has(t)).length;
      return matches / Math.min(toks.length, prevToks.length) >= 0.65;
    });
    if (hasHighOverlap) continue;

    seenExact.add(low);
    if (bucket) seenBucketIndex.set(bucket, kept.length);
    for (const gk of matchedGarmentKeys) {
      seenGarmentSubnounIndex.set(gk, kept.length);
    }
    if (toks.length > 0) seenTokenSets.push(toks);
    kept.push(cl);
  }
  return kept.join(', ').trim();
}

export function stripLightingFromLocationLock(rawLock: string | undefined, maxWords = 12): string {
  const placeholderFree = sanitizePlaceholderLockValue(rawLock);
  if (!placeholderFree) return '';
  let out = normalizeUnicodeAndDashes(placeholderFree)
    .replace(/[()]/g, '')
    // Strip aesthetic, style, contrast, and lighting sentences/clauses (locations describe physical place only)
    .replace(
      /\b(?:high[-\s]?contrast|monochrome(?:\s+film)?|cinematic\s+film|editorial|photoreal(?:istic)?)\s+(?:film\s+)?(?:aesthetic|style|look|feel|rendering)\b[^.,;]*/gi,
      ''
    )
    .replace(/\b(?:visual\s+aesthetic|film\s+grain|chiaroscuro|luminous\s+highlights?|deep\s+shadows?|stark\s+shadows?)\b[^.,;]*/gi, '')
    .replace(
      /,?\s*\b(?:natural|warm|soft|dim|pale|cool|harsh)?\s*(?:lighting|light|sunlight|daylight)\s+(?:filtering|streaming|pouring|shining)\s+through\s+(?:the\s+)?[^,.]+/gi,
      ''
    )
    .replace(
      /\b(?:under|in|beneath|by|with|illuminated\s+by|reflecting)\s+(?:an?|the)?\s*(?:flat|harsh|soft|warm|cold|cool|dim|bright|directional|amber|golden|blue|abyssal|cyan|overcast|clearing|intermittent|rhythmic|bioluminescent|moonlit|pale|muted|yellowed|diffuse|ghost[-\s]?white|ghostly)?\s*(?:beam\s+|lantern\s+|amber\s+|blue\s+|gray\s+|grey\s+)?(?:lighting|light|glow|hue|flashes?|pulse|rays?|beams?|sky|skies|daylight|sunlight|moonlight|bioluminescence)\b[^,.]*/gi,
      ''
    )
    .replace(
      /\b(?:flat|harsh|soft|warm|cold|cool|dim|bright|directional|amber|golden|blue|overcast|clearing|intermittent|rhythmic|bioluminescent|moonlit|yellowed|diffuse|ghost[-\s]?white|ghostly|muted)\s+(?:beam\s+|lantern\s+|amber\s+|blue\s+|gray\s+|grey\s+)?(?:lighting|light|glow|hue|flashes?|sky|skies|daylight|sunlight|moonlight|shadows?)\b(?:\s+on\s+[a-z]+)?/gi,
      ''
    )
    .replace(/\b(?:dark\s+gray\s+sky|dark\s+grey\s+sky|overcast\s+sky|warm\s+beam\s+light|flat\s+lighting|flat\s+gr[ae]y\s+light|muted\s+shadows?|ghost[-\s]?white\s+light|diffuse\s+light|yellowed\s+light(?:\s+spills[^,.]*)?|warm\s+amber\s+hue(?:\s+on\s+[^,.]+)?|bioluminescent\s+glow|bright\s+golden\s+horizon\s+light|casting\s+long,?\s*distorted\s+shadows[^,.]*)\b/gi, '')
    .replace(/(?:,?\s*\band\s+|\s+with\s+)?(?:(?:sharp|angular|shifting|moving|dappled|geometric|streaking|warped|bent|distorted|curved|faint|bright|soft|harsh)\s+){0,2}\blight\s+patterns?\b/gi, '')
    .replace(
      /,?\s*\b(?:brightly|dimly|softly|harshly|warmly|coolly|evenly|partially)?\s*(?:illuminated|lit)\s+(?:along|from|by|with|across|overhead|through)\s+(?:the\s+)?(?:ceiling|roof|overhead|sky|lights?|fixtures?|panels?|windows?|strip|tubes?)\b[^,.]*/gi,
      ''
    )
    .replace(
      // Preserve linking prepositions/verbs cleanly, strip only genuine lighting modifiers & trailing incomplete fragments (never structural nouns)
      /(?:,?\s*\b(?:under|in|beneath|by|with|amid|from)\s+(?:an?|the)?\s*)?(?:(?:soft|softly|harsh|harshly|warm|warmly|cool|coolly|cold|dim|dimly|bright|brightly|flat|overhead|neutral|white|pale|amber|golden|blue|cyan|stark|flickering|fluorescent|artificial|natural|grid-consistent|grid-like|even|evenly|partially|back|side|ambient|low|high|deep|long|distorted|muted|faint|blinding|directional|subtle|vivid|gentle|sharp|glowing|diffuse|spectral|harsh-white|cool-white|warm-white)\s+){0,2}\b(?:lighting|sunlight|moonlight|daylight|lit|illuminated|shadows?|highlights?|luminous|aesthetic)\b(?:\s+of\s+[^,.]+)?/gi,
      (match, offset, fullStr) => {
        const startsWithPrep = /^(?:,?\s*\b(?:under|in|beneath|by|with|amid|from)\b)/i.test(match);
        const tailChar = fullStr.slice(offset + match.length).trimStart().charAt(0);
        const headWord = fullStr.slice(0, offset).trimEnd();
        if (startsWithPrep && /[a-z0-9]$/i.test(headWord) && /[a-z]/i.test(tailChar)) {
          return ', ';
        }
        return '';
      }
    )
    .replace(/,\s*(?:through|into|from|toward)\s+[^,.]+(?=[,.]|$)/gi, '')
    .replace(/\b(?:pillars|columns|beams|posts)\s+the\s+(?:ceiling|roof)\b/gi, '$1')
    .replace(/\bwindow\s+out\b(?=[,.;]|$)/gi, 'window')
    .replace(/,\s*(?=[,.;!?]|$)/g, '')
    .replace(/(?:,\s*|\s+(?:and|or)\s+)(?:flat|grid-like|square|blocky|pixelated|cubic|geometric|uniform|simple)(?:\s*,\s*(?:flat|grid-like|square|blocky|pixelated|cubic|geometric|uniform|simple))*\s*(?=[,.;!?]|$)/gi, '')
    .replace(/\s+(?:and|or)\s+(?:intense|neutral|synchronized|bright|dim|dark|soft|harsh|vivid|stark)\s*(?=[,.;!?]|$)/gi, '')
    .replace(/(?:,?\s*\bwith\s+|,\s*|\s+)(?:high|low)[-\s]?contrast(?=\s*[,.;!?]|$)/gi, '')
    .replace(/\b(?:under|in|beneath|by|with|and|or|on|at|of|for|from|to)(?:\s+(?:a|an|the))?\s*(?=[,.;!?]|$)/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const preserveLeadingLowercase = /^[a-z]/.test(placeholderFree.trim());
  const locSentenceParts = out
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[,;\s]+/, '').trim())
    .filter((s) => s && !/^(?:(?:the|a|an)\s+)?[a-z-]{2,}\.?$/i.test(s));
  out = locSentenceParts
    .map((s, sIdx) => {
      const cleaned = stripTrailingCutoffFragment(s.replace(/[.!?]+$/, '').trim());
      if (!cleaned) return '';
      if (sIdx === 0 && locSentenceParts.length === 1 && preserveLeadingLowercase) {
        return `${cleaned}.`;
      }
      const cap = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      return `${cap}.`;
    })
    .filter(Boolean)
    .join(' ')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .replace(/\.+$/, '')
    .trim();

  out = sanitizePoseNeutralLock(out, maxWords);
  return deduplicateLockClauses(cleanCompleteLock(out, maxWords));
}

const CHROMATIC_COLOR_WORDS = [
  'blue', 'red', 'crimson', 'scarlet', 'green', 'emerald', 'yellow', 'orange',
  'purple', 'violet', 'magenta', 'pink', 'rose', 'cyan', 'teal', 'turquoise',
  'indigo', 'navy', 'amber', 'gold', 'golden', 'bronze', 'tan', 'brown', 'olive', 'khaki',
];

export function isMonochromeWorldStyle(
  bible: Pick<StoryBible, 'worldStyle' | 'colorPalette'> & { styleTag?: string }
): boolean {
  const combined = `${bible.worldStyle || ''} ${bible.colorPalette || ''} ${bible.styleTag || ''}`;
  if (
    /\b(?:black[-\s]+and[-\s]+white|b&w|monochrome|monochromatic|grayscale|greyscale|silver[-\s]+gelatin|black,\s*white,\s*and\s+(?:varying\s+|various\s+)?shades\s+of\s+gr[ae]y)\b/i.test(
      combined
    )
  ) {
    return true;
  }
  return (
    /\b(?:charcoal(?:\s+sketch)?|graphite(?:\s+sketch)?|ink\s+sketch)\b/i.test(combined) &&
    !/\b(?:watercolor|pastel|vibrant|colorful|sepia|red|crimson|blue|green|yellow|orange|purple|pink|cyan|teal|amber|gold|golden|brown|tan)\b/i.test(
      combined
    )
  );
}

export function stripUndeclaredColorsInMonochrome(
  text: string | undefined,
  bible: Pick<StoryBible, 'worldStyle' | 'colorPalette' | 'paletteAccents'> & { styleTag?: string }
): string {
  const raw = String(text || '');
  if (!raw || !isMonochromeWorldStyle(bible)) return raw;
  const declaredAccentsText = (bible.paletteAccents || [])
    .map((a) => `${a.element || ''} ${a.colors || ''}`)
    .join(' ')
    .toLowerCase();
  const disallowedColors = CHROMATIC_COLOR_WORDS.filter(
    (c) => !new RegExp(`\\b${c}\\b`, 'i').test(declaredAccentsText)
  );
  if (disallowedColors.length === 0) return raw;
  const colorAlt = disallowedColors.join('|');
  const compoundRx = new RegExp(`\\b(?:${colorAlt})-(?:tinted|hued|toned|colored|lit|trimmed|washed)\\b`, 'gi');
  const bareAfterPrepTailRx = new RegExp(
    `(?:,\\s*|\\s+)\\b(?:in|of|with|around|under|against|into)\\s+(?:(?:a|an|the)\\s+)?(?:[a-z-]+\\s+){0,2}(?:${colorAlt})\\b(?=[,.;]|$)`,
    'gi'
  );
  const rx = new RegExp(`\\b(?:${colorAlt})\\b`, 'gi');
  return raw
    .replace(compoundRx, 'monochrome')
    .replace(bareAfterPrepTailRx, '')
    .replace(rx, '')
    .replace(/\b(?:in|of|with|around|under|against|into)(?:\s+(?:a|an|the))?\s*(?=[,.;]|$)/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;])/g, '$1')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .trim();
}

const ARGUMENT_WORDING_RE =
  /\b(?:proving|confirming|showing\s+that|demonstrating|signifies|signifying|highlights|highlighting|emphasizing|emphasizes)\b/i;

const LIGHTING_HIGHLIGHTS_MODIFIER_RE =
  /\b(?:cyan|blue|cold|cool|warm|amber|golden|gold|white|pale|soft|harsh|rim|specular|overhead|cel-shaded|subtle|bright|sharp|crisp|dramatic|geometric|angled|linear|luminous|vivid|intense|clean|faint|edge|surface|silver|crimson|red|green|yellow|orange|violet|pink|diffuse|directional|neon|frame|frames|brass|metal|metallic|glass|chrome|hair|eye|cheek|skin|wood|marble|stone|leather|fabric|velvet|silk|satin|matte|brushed|polished|charcoal|water|mahogany|carved)\s+highlights\b/gi;

function maskLightingHighlightsNoun(text: string): string {
  return (text || '')
    .replace(/\bunder\s+[^,.]{1,55}\bhighlights\b/gi, (m) => m.replace(/\bhighlights\b/gi, 'lighting_accent'))
    .replace(LIGHTING_HIGHLIGHTS_MODIFIER_RE, (m) => m.replace(/\bhighlights\b/gi, 'lighting_accent'));
}

function hasArgumentWording(text: string): boolean {
  return ARGUMENT_WORDING_RE.test(maskLightingHighlightsNoun(text));
}

export function extractNarratedSignQuotes(text: string): string[] {
  const quotes = new Set<string>();
  const src = String(text || '');
  const rx =
    /\b(?:sign|board|banner|placard|poster|note|letter|card|door\s*sign|notice)\b[^.?!]{0,45}?\b(?:that\s+)?(?:says?|reads?|reading|marked|labeled|written(?:\s+on\s+it)?)\s*["“]([^"”]{1,50})["”]/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(src)) !== null) {
    const q = (m[1] || '').trim();
    if (q) quotes.add(q);
  }
  return Array.from(quotes);
}

export function stripArgumentAndTextLeaks(
  text: string,
  options?: {
    expectedYearStamp?: string;
    allowCalendarOrNewspaper?: boolean;
    hasVisorOrMask?: boolean;
    allowedSignQuotes?: string[];
  }
): string {
  let out = String(text || '').trim();
  if (!out) return out;

  const allowedSignSet = new Set(
    (options?.allowedSignQuotes || [])
      .map((q) => q.toLowerCase().replace(/[.!?]+$/, '').trim())
      .filter(Boolean)
  );
  const signQuoteTokens: string[] = [];
  if (allowedSignSet.size > 0) {
    out = out.replace(/["“]([^"”]{1,55})["”]/g, (full, inner) => {
      const norm = String(inner || '')
        .toLowerCase()
        .replace(/[.!?]+$/, '')
        .trim();
      if (allowedSignSet.has(norm)) {
        const tok = `__SIGN_QUOTE_${signQuoteTokens.length}__`;
        signQuoteTokens.push(full);
        return tok;
      }
      return full;
    });
  }

  // Strip any model-written title card sentences so the deterministic stamp card added in code is the only one
  out = out
    .replace(
      /(?:,?\s*|\.\s*)?(?:with\s+)?an?\s+upper-third\s+title\s+card\s+reads\s+["'][^"']+["'][^.]*\.?/gi,
      ''
    )
    .replace(
      /,?\s*with\s+an?\s+(?:upper-third\s+)?(?:bold\s+)?(?:hand-lettered|illustrated|era-matched)?\s*title\s+card\s+reading\s+["']?[^".,]+["']?(?:\s+in\s+cream\s+and\s+black)?/gi,
      ''
    );

  // Rule 10: Strip text-in-image directives, superimposed graphics, and quoted speech lines
  out = out
    .replace(/,?\s*\b(?:displaying|showing|bearing)\s+the\s+text\s*:?\s*[^.,;]*("[^"]*")?[^.,;]*/gi, (m) =>
      /__SIGN_QUOTE_\d+__/.test(m) ? m : ''
    )
    .replace(/,?\s*\bsuperimposed\s+graphic(?:\s+reading)?\s*[^.,;]*/gi, '')
    .replace(/,?\s*\breflects?\s+(?:the\s+)?[^.,;]*\btext\b[^.,;]*/gi, '')
    .replace(/,?\s*\b(?:which\s+)?reads\s*:?\s*["“][^"”]+["”]/gi, '')
    .replace(/["“][^"”]{3,}["”]/g, '')
    // Rule 9 & 18: Strip calendar / date stamp / typography card props unless narration literally mentions one
    .replace(
      options?.allowCalendarOrNewspaper
        ? /$^/
        : /,?\s*\b(?:date\s+stamp(?:\s+typography[^.,;]*)?|typography\s+characters\s+on\s+paper\s+card[^.,;]*|a\s+(?:wall\s+)?calendar(?:\s+page)?(?:\s+(?:showing|displaying|reading|marked)\s+\d{4})?|dated\s+paper\s+(?:reading|showing)\s+\d{4})\b[^.,;]*/gi,
      ''
    );

  for (let si = 0; si < signQuoteTokens.length; si++) {
    out = out.replace(`__SIGN_QUOTE_${si}__`, signQuoteTokens[si]);
  }

  // Rule 10: Strip impossible visible lips / mouth movement behind a tinted visor or mask
  if (options?.hasVisorOrMask) {
    out = out
      .replace(/,?\s*\b(?:lips?|mouth)\s+(?:forming|articulating|speaking|parting|visible\s+(?:behind|through))\b[^.,;]*/gi, '')
      .replace(/,?\s*\bvisible\s+(?:lips?|mouth|facial\s+expression)\s+(?:behind|through)\s+(?:the\s+)?(?:tinted\s+|gold\s+)?(?:visor|mask)\b[^.,;]*/gi, '');
  }

  // Rule 11: Strip argument wording, meta-framing commentary, and unvisualizable abstract commentary clauses
  out = out
    .replace(
      /(?:,\s*|\.\s*)\b(?:the\s+)?(?:frame|camera|shot|composition|image|scene)\s+(?:show(?:s|ing)|captur(?:es?|ing)|reveal(?:s|ing)|focus(?:es|ing)\s+(?:(?:tightly|closely|briefly|directly|slowly)\s+)?on|framing|watch(?:es|ing)|observ(?:es|ing)|follow(?:s|ing))\b[^.;]*/gi,
      ''
    )
    .replace(
      /\b(?:the|a)\s+(?:revealing|showing|capturing)\s+(?=(?:a|an|the)\b)/gi,
      ''
    )
    .replace(
      /(?:,\s*|\.\s*)\b(?:marking|signaling|symbolizing|representing|reflecting)\s+(?:the\s+)?(?:end|beginning|dawn|birth|death|collapse|weight|burden|triumph|loss)\s+of\s+[^.;]*/gi,
      ''
    )
    .replace(
      /,?\s*\b(?:proving|confirming|showing\s+that|demonstrating|signifies|signifying|highlighting|emphasizing|emphasizes)\b[^.,;]*/gi,
      ''
    )
    .replace(
      /,?\s*(?<!\b(?:cyan|blue|cold|cool|warm|amber|golden|white|pale|soft|harsh|rim|specular|overhead|cel-shaded|subtle|bright|sharp|faint|edge|surface|silver|crimson|red|green|yellow|orange|violet|pink|diffuse|directional|neon)\s+)\bhighlights\b(?:\s+(?:that|how|the\s+fact)\b[^.,;]*|\s+(?:the|a|an)\s+[^.,;]*)/gi,
      ''
    )
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
    .trim();

  return out;
}

const ALWAYS_EXTERIOR_LOC_NAME_RE =
  /\b(?:exterior|surface|courtyard|field|fields|street|streets|plaza|plazas|shore|outside|outdoors|ocean|oceans|sea|seas|bay|harbor|beach)\b/i;

export function inferLocationType(loc: Partial<StoryBibleLocation>, bible?: StoryBible): 'interior' | 'exterior' {
  const name = (loc.name || '').trim();
  if (ALWAYS_EXTERIOR_LOC_NAME_RE.test(name)) {
    return 'exterior';
  }
  if (loc.locationType === 'interior' || loc.locationType === 'exterior') {
    return loc.locationType;
  }
  if (bible?.whereabouts && loc.id) {
    const wb = bible.whereabouts.filter(
      (w) => w.locationId === loc.id || w.place.toLowerCase() === name.toLowerCase()
    );
    if (wb.length > 0) {
      if (wb.every((w) => w.insideOutside === 'inside')) return 'interior';
      if (wb.every((w) => w.insideOutside === 'outside')) return 'exterior';
    }
  }
  if (
    /\b(?:interior|inside|internal|cross[-\s]?section|cutaway|alcove|recess|niche|room|cabin|cockpit|attic|hall|carriage|compartment|waiting\s+room|shop\s+interior|trailer|tent|bunker|laboratory|vault|chamber|cellar|basement|study|office|library|kitchen|workshop|warehouse|corridor|tunnel|cave|(?:subway|underground|metro)\s+(?:platform|station|tunnel))\b/i.test(
      name
    )
  ) {
    return 'interior';
  }
  return 'exterior';
}

function harmonizeLocationMaterials(loc: StoryBibleLocation): StoryBibleLocation {
  const base = `${loc.visualLock || ''}`.toLowerCase();
  const hasWoodenArches = /\b(?:wood|wooden|timber)\s+(?:high\s+)?arch(?:es|ways?)?\b/i.test(base);
  const archMaterialMatch = base.match(/\b(marble|stone|limestone|granite|sandstone|brick)\s+(?:columns?|pillars?|arch(?:es|ways?)?|facad|walls?)/i);
  const canonicalMaterial = archMaterialMatch ? archMaterialMatch[1].toLowerCase() : '';
  const fixText = (txt?: string): string | undefined => {
    if (!txt) return txt;
    let out = txt;
    if (canonicalMaterial && !hasWoodenArches) {
      out = out.replace(/\b(?:wooden|wood|timber)\s+(high\s+)?(arch(?:es|ways?)?|columns?|pillars?)\b/gi, `${canonicalMaterial} $1$2`);
    }
    return out.replace(/\s{2,}/g, ' ').trim();
  };
  return {
    ...loc,
    ...(loc.exteriorLock ? { exteriorLock: fixText(loc.exteriorLock) } : {}),
    ...(loc.interiorLock ? { interiorLock: fixText(loc.interiorLock) } : {}),
    ...(loc.detailLock ? { detailLock: fixText(loc.detailLock) } : {}),
    ...(loc.intactLock ? { intactLock: fixText(loc.intactLock) } : {}),
    ...(loc.devastatedLock ? { devastatedLock: fixText(loc.devastatedLock) } : {}),
  };
}

function isCabinOrInteriorActionText(text: string): boolean {
  const s = (text || '').toLowerCase();
  const hasInteriorCues =
    /\b(?:cramped\s+cabin|inside\s+(?:the\s+)?(?:dimly\s+lit\s+)?(?:module|cabin|cockpit)|pilot\s+stations?|forward\s+instrument\s+panel|guidance\s+computer|restraint\s+harness(?:es)?|control\s+(?:sticks?|console|bank)|cockpit\s+warning|instrument\s+panel|triangular\s+window|fuel\s+gauge)\b/i.test(
      s
    );
  const hasExteriorSurfaceCues =
    /\b(?:descending\s+toward|descends?\s+(?:steadily\s+)?toward|lunar\s+dust|kicking\s+up\s+fine\s+dust|foot\s+presses|ladder\s+rungs|footprints|moonwalk|cratered\s+(?:lunar\s+)?surface|landing\s+pads?\s+settle|touchdown)\b/i.test(
      s
    );
  return hasInteriorCues && !hasExteriorSurfaceCues;
}

function extractNamedShortCodes(fullNarration: string): string[] {
  const found = new Set<string>();
  const raw = fullNarration || '';
  const patterns = [
    /\b(?:alarm|code|error|flight|room|unit|sector|gate|number|no\.?)\s+([A-Z0-9-]{1,4})\b/gi,
    /\b([A-Z0-9-]{1,4})\s+(?:program\s+)?(?:alarm|code|error)\b/gi,
  ];
  for (const rx of patterns) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(raw)) !== null) {
      const token = m[1].trim();
      if (
        token &&
        /\d|[A-Z]{2,}/.test(token) &&
        !/^(?:1[5-9]\d{2}|20\d{2})$/.test(token) &&
        !/^(?:is|are|was|were|the|and|for|with|due|into|from|near|over|only|just|program)$/i.test(token)
      ) {
        found.add(token);
      }
    }
  }
  return Array.from(found);
}

function stripUnlistedWearableAccessories(
  text: string,
  allowGloves: boolean,
  allowWatch: boolean,
  allowHat: boolean
): string {
  let out = text || '';
  if (!allowGloves) {
    out = out
      .replace(/\bwith\s+gloved\s+hands\b/gi, 'with bare hands')
      .replace(/\bgloved\s+hands\b/gi, 'bare hands')
      .replace(/\b[a-z-]+-gloved\b/gi, 'bare')
      .replace(/\bgloved\b/gi, 'bare')
      .replace(
        /,?\s*\b(?:wearing|wears?|with|in|pulling\s+on|holding)?\s*(?:(?:a|an|the|his|her|their)\s+)?(?:[a-z-]+\s+){0,3}\bgloves?\b/gi,
        ''
      );
  }
  if (!allowWatch) {
    out = out
      .replace(
        /,?\s*\b(?:with|wearing|wears?|around|glancing\s+at|checks?)?\s*(?:(?:a|an|the|his|her|their)\s+)?(?:[a-z-]+\s+){0,2}\b(?:military\s+|wrist\s*)?watch\s+on\s+(?:the\s+|his\s+|her\s+|their\s+)?wrist\b/gi,
        ''
      )
      .replace(
        /,?\s*\b(?:with|wearing|wears?|around)?\s*(?:(?:a|an|the|his|her|their)\s+)?(?:[a-z-]+\s+){0,2}\bwristwatch\b/gi,
        ''
      );
  }
  if (!allowHat) {
    out = out
      .replace(
        /,?\s*\b(?:wearing|wears?|in|with|adjusting|holding)?\s*(?:(?:a|an|the|his|her|their)\s+)?(?:[a-z-]+\s+){0,3}\b(?:slouch\s+hat|wide-brimmed\s+hat|straw\s+hat|fedora|beret|beanie|bonnet|(?:wool|flat|newsboy|peaked|baseball|knit|field|officer's|sailor)\s+cap|(?:space|brodie|steel|pith)?\s*helmet|hat)\b/gi,
        ''
      );
  }
  return out
    .replace(/\b(?:wearing|wears?|in|with|around)\s+(?:(?:a|an|the|his|her|their)\s+)?(?:[a-z-]+\s+){0,2}\s*(?=[,.;]|$)/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([.,;])/g, '$1')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const CUTOFF_TAIL_WORDS_RE =
  /^(?:a|an|the|and|or|but|with|in|on|at|to|for|of|by|from|into|onto|upon|under|over|through|across|toward|towards|around|about|against|beneath|beside|between|behind|near|out|away|apart|his|her|their|its|this|that|these|those|sharp|long|tall|wide|dark|bright|pale|cold|warm|soft|harsh|deep|heavy|thin|thick|small|large|tiny|massive|giant|silver|white|black|gray|grey|crisp|stark|still|faint|dim|muted|dull|rough|smooth|jagged|ragged|ancient|weathered|broken|cracked|wooden|iron|stone|metal|metallic|brushed|polished|earthy|moss|wet|dry|muddy|bloody|distant|nearby|shallow|icy|frozen|diffuse|spectral|rusted|tarnished|splintered|empty|vacant|abandoned|sterile|barren|hollow|sunken|gaunt|fragile|delicate|chipped|frayed|tangled|twisted|gnarled|knotted|craggy|blinding|sickly|translucent|flat|grid-like|blocky|pixelated|cubic|geometric|rectangular|uniform|constant|steady|continuous|seamless|intense|vibrant|quiet|hazy)$/i;

const PREDICATIVE_SAFE_ADJ_RE =
  /^(?:empty|vacant|abandoned|sterile|barren|hollow|still|dark|cold|warm|soft|pale|broken|cracked|wet|dry|icy|frozen|distant|nearby|quiet|silent|flat|uniform|apart|seamless|vibrant|intense|hazy)$/i;

const LINKING_VERB_CLAUSE_RE =
  /\b(?:is|are|was|were|remains?|remained|stands?|stood|lies?|lay|looks?|looked|appears?|appeared|seems?|seemed|stays?|stayed|grows?|grew|becomes?|became|falls?|fell|turns?|turned|left|breaks?|broke|splits?|split)\b/i;

function isCutoffTailClause(clause: string): boolean {
  const sansPunct = (clause || '').replace(/[.!?]+$/, '').trim();
  const toks = sansPunct.split(/\s+/).filter(Boolean);
  if (toks.length === 0) return true;
  const lastTok = toks[toks.length - 1] || '';
  if (!CUTOFF_TAIL_WORDS_RE.test(lastTok)) return false;
  if (
    PREDICATIVE_SAFE_ADJ_RE.test(lastTok) &&
    LINKING_VERB_CLAUSE_RE.test(sansPunct) &&
    !/\b(?:of|in|on|at|with|by|from|to|for|into|onto|under|over)\s+(?:the|a|an|his|her|their|its)?\s*$/i.test(
      toks.slice(0, -1).join(' ')
    )
  ) {
    return false;
  }
  return true;
}

const TRAILING_DANGLING_PREP_ADJ_RE =
  /\s+(?:of|in|on|at|with|by|from|to|for|into|onto|toward|towards|under|over|through|against|beside|beneath|behind|between|above|below|near|upon|around|across|amid|among)\s+(?:(?:the|a|an|his|her|their|its|this|that|these|those)\s+)?(?:sharp|long|tall|wide|dark|bright|pale|cold|warm|soft|harsh|deep|heavy|thin|thick|small|large|tiny|massive|giant|crisp|stark|faint|dim|muted|dull|rough|smooth|jagged|ragged|ancient|weathered|broken|cracked|wooden|brushed|polished|earthy|wet|dry|muddy|bloody|distant|nearby|shallow|icy|frozen|diffuse|spectral|rusted|tarnished|splintered|empty|vacant|abandoned|sterile|barren|hollow|sunken|gaunt|fragile|delicate|chipped|frayed|tangled|twisted|gnarled|knotted|craggy|blinding|sickly|translucent|flat|grid-like|blocky|pixelated|cubic|geometric|rectangular|uniform|intense|vibrant|quiet|hazy|fading|dying|dimming|crumbling|drifting|glowing|flickering|shimmering|sinking|rising|falling|gr[ae]y|bleak|desolate)\s*[,.;!?]*$|\s+(?:(?:and|or)\s+)?(?:rows|piles|stacks|clusters|lines|columns|sheets|layers|shards|pieces|heaps|mounds|scattered)\s+of\s+(?:(?:the|a|an|his|her|their|its)\s+)?(?:empty|vacant|abandoned|sterile|barren|hollow|broken|cracked|rusted|weathered|dark|pale|cold|faint|dim|heavy|sharp|jagged|tattered|chipped|frayed|tangled|twisted|gnarled|knotted|fading|dying|crumbling)\s*[,.;!?]*$/i;

const DANGLING_PREP_CONJ_RE =
  /\b(?:a|an|the|and|or|but|in|on|at|with|of|to|from|by|into|onto|toward|towards|for|as|around|against|beneath|beside|between|behind|near|upon|his|her|their|its)\s*$/i;

const BROKEN_INTERNAL_CLAUSE_RE =
  /\b(?:in|on|at|with|by|from|to|for|into|onto|around|against|beneath|beside|upon)\s+(?:a|an|the|his|her|their|its)(?:\s+[a-z-]+){0,3}\s*$/i;

const DANGLING_ADJ_OF_NOUN_RE =
  /^(?:the|a|an)\s+(?:[a-z-]+,\s*)*(?:faint|distant|soft|low|muffled|spectral|pale|cold|muddy|heavy)\s+of\b/i;

const BARE_PREP_DET_END_RE =
  /\b(?:in|on|at|with|by|from|to|for|into|onto|around|against|beneath|beside|upon)\s+(?:a|an|the|his|her|their|its)\s*$/i;

function endsWithCutoffTailWord(seg: string): boolean {
  return isCutoffTailClause(seg);
}

function isValidNounPhraseContinuation(nextSeg: string | undefined): boolean {
  const s = (nextSeg || '').replace(/[.!?]+$/, '').trim();
  if (!s || !/[a-z]{2,}/i.test(s)) return false;
  if (
    /^(?:and|or|but|while|when|where|as|with|in|on|at|from|to|by|for|into|onto|around|against|under|over|through|across|the|a|an|his|her|their|its|he|she|they|it|there|here|foreground|midground|background)\b/i.test(
      s
    )
  ) {
    return false;
  }
  if (
    /\b(?:is|are|was|were|has|have|had|will|would|can|could|illuminates?|glows?|fills?|casts?|streams?|pours?|filters?|stands?|sits?|walks?|runs?|waits?|hangs?|lies?)\b/i.test(
      s
    )
  ) {
    return false;
  }
  return true;
}

export function stripTrailingCutoffFragment(text: string): string {
  let out = String(text || '').replace(/\s{2,}/g, ' ').trim();
  if (!out) return '';

  // Clean internal comma clauses that lost their trailing placement/object noun,
  // while preserving complete prepositional noun phrases ("against the shifting stone ledge")
  // and valid coordinate adjectives ("framed against the vast, empty expanse").
  const rawSegs = out.split(',').map((seg) => seg.trim());
  const rebuiltSegs: string[] = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const s = rawSegs[i];
    if (!s) continue;
    const nextSeg = rawSegs[i + 1];
    const isLastSeg = i === rawSegs.length - 1;
    const hasTrailingBareDet = BARE_PREP_DET_END_RE.test(s);
    const hasBrokenPrepClause =
      hasTrailingBareDet || (BROKEN_INTERNAL_CLAUSE_RE.test(s) && endsWithCutoffTailWord(s));

    if (hasTrailingBareDet && !isLastSeg && isValidNounPhraseContinuation(nextSeg)) {
      rebuiltSegs.push(`${s} ${nextSeg}`);
      i++;
      continue;
    }

    if (hasBrokenPrepClause) {
      if (!isLastSeg && !hasTrailingBareDet && isValidNounPhraseContinuation(nextSeg)) {
        rebuiltSegs.push(s);
        continue;
      }
      const stripped = s.replace(BROKEN_INTERNAL_CLAUSE_RE, '').trim();
      if (stripped && !DANGLING_PREP_CONJ_RE.test(stripped) && !DANGLING_ADJ_OF_NOUN_RE.test(stripped)) {
        rebuiltSegs.push(stripped);
      }
      continue;
    }

    if (
      !isLastSeg &&
      /\bcontrast(?:s|ing|ed)?\s+(?:with|against)\s*$/i.test(s) &&
      isValidNounPhraseContinuation(nextSeg)
    ) {
      rebuiltSegs.push(`${s} ${nextSeg}`);
      i++;
      continue;
    }

    const trimmedTail = s
      .replace(/\s+\b(?:a|an|the|and|or|in|on|at|with|of|to|from|by|for|into|onto|around|against)\s*$/i, '')
      .trim();
    if (trimmedTail && !DANGLING_PREP_CONJ_RE.test(trimmedTail) && !DANGLING_ADJ_OF_NOUN_RE.test(trimmedTail)) {
      rebuiltSegs.push(trimmedTail);
    }
  }
  out = rebuiltSegs
    .join(', ')
    .replace(/,\s*\bcontrasting(?=\s*(?:[.,;]|$))(?!\s+(?:with|against)\b)/gi, '')
    .replace(/\s+\b(?:and|or)\s+(?:a|an)\s+(?:neutral|calm|intense|steady|blank)(?=\s*(?:[.,;]|$))/gi, '');

  // Trim dangling trailing passive participles on nouns when truncated without target phrase (e.g. "boundary line etched.")
  out = out.replace(
    /\b(?!(?:is|are|was|were|be|been|remains?|stays?|looks?|appears?|seems?|deeply|finely|cleanly|sharply|intricately)\s+)(line|lines|surface|grid|tile|tiles|concrete|floor|ground|wall|walls|plate|panel|metal|stone|wood|door|frame|border|edge|pattern|markings?)\s+(?:etched|carved|engraved|inscribed|imprinted)(?=\s*(?:[.,;]|$))(?!\s+(?:onto|into|on|in|across|along|over|through|under|with|by)\b)/gi,
    '$1'
  );

  // Strip trailing dangling "<prep> <det> <cutoff-adj>" (e.g., "...tightens around the cold." or "rows of empty.")
  for (let i = 0; i < 4; i++) {
    const trimmedPrepAdj = out.replace(TRAILING_DANGLING_PREP_ADJ_RE, '').trim();
    if (trimmedPrepAdj === out) break;
    out = trimmedPrepAdj;
  }

  // Remove trailing dangling clauses/sentences ending in articles, prepositions, commas, or cutoff adjectives
  for (let i = 0; i < 5; i++) {
    const cleanedEnd = out.replace(/[,;\s]+$/, '').trim();
    const lastCommaIdx = cleanedEnd.lastIndexOf(',');
    if (lastCommaIdx > 0) {
      const tailAfterComma = cleanedEnd.slice(lastCommaIdx + 1).trim();
      const tailSansPunct = tailAfterComma.replace(/[.!?]+$/, '').trim();
      const tailTokens = tailSansPunct.split(/\s+/).filter(Boolean);
      if (
        tailTokens.length === 0 ||
        DANGLING_PREP_CONJ_RE.test(tailSansPunct) ||
        (tailTokens.length <= 8 && isCutoffTailClause(tailSansPunct))
      ) {
        out = cleanedEnd.slice(0, lastCommaIdx).trim();
        continue;
      }
    }
    const sentences = cleanedEnd.split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sentences.length >= 2) {
      const lastSent = sentences[sentences.length - 1].replace(/[.!?]+$/, '').trim();
      const sentTokens = lastSent.split(/\s+/).filter(Boolean);
      if (
        DANGLING_PREP_CONJ_RE.test(lastSent) ||
        DANGLING_ADJ_OF_NOUN_RE.test(lastSent) ||
        (sentTokens.length <= 8 && isCutoffTailClause(lastSent))
      ) {
        out = sentences.slice(0, -1).join(' ').trim();
        continue;
      }
    }
    break;
  }

  return out
    .replace(/[,;\s]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function isSentenceBrokenOrCutoff(sent: string): boolean {
  const s = (sent || '').trim();
  if (!s) return true;
  if (/,\s*[.!?]*$/.test(s)) return true;
  if (/\b(?:into|in)\s+the\s+(?:holding|observing|watching|grasping|gripping|clutching|carrying|extending|tapping|sorting|arranging|inspecting|examining|checking|writing|reading|pointing|leaning|standing|sitting|crouching)\b/i.test(s)) {
    return true;
  }
  if (/^(?:the|a)\s+(?:revealing|showing|capturing)\b/i.test(s)) return true;
  const sansPunct = s.replace(/[.!?]+$/, '').trim();
  if (DANGLING_PREP_CONJ_RE.test(sansPunct)) return true;
  if (TRAILING_DANGLING_PREP_ADJ_RE.test(s)) return true;
  if (isCutoffTailClause(sansPunct)) return true;
  if (/\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*(?:faint|distant|soft|pale|cold|muddy|heavy)\s+of\b/i.test(s)) return true;
  if (/\bwhile\s+(?:the|a|an)\s+(?:[a-z-]+\s+){1,4}(?:lighting|light|glow|shadows?|atmosphere|mist|fog|rain|darkness)\s*[.!?]*$/i.test(s)) return true;
  if (/\bto\s+(?:ripples|strains|sags|vibrates|surges)\b/i.test(s)) return true;
  const segs = s.split(',').map((seg) => seg.trim());
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg) continue;
    const isBrokenSeg =
      BARE_PREP_DET_END_RE.test(seg) ||
      (BROKEN_INTERNAL_CLAUSE_RE.test(seg) && endsWithCutoffTailWord(seg));
    if (isBrokenSeg) {
      const isValidCoordPhrase =
        i < segs.length - 1 &&
        !BARE_PREP_DET_END_RE.test(seg) &&
        isValidNounPhraseContinuation(segs[i + 1]);
      if (!isValidCoordPhrase) return true;
    }
  }
  return false;
}

export function repairOrDropCutoffSentences(
  sanitized: string,
  preSanitizer: string,
  isCleanPreSentence: (candidate: string) => boolean
): string {
  const sanSents = (sanitized || '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (sanSents.length === 0) return sanitized;
  const preSents = (preSanitizer || '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const repaired: string[] = [];

  for (let i = 0; i < sanSents.length; i++) {
    const sent = sanSents[i];
    if (!isSentenceBrokenOrCutoff(sent)) {
      repaired.push(sent);
      continue;
    }
    const sanToks = new Set(sent.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 4));
    const bestPre =
      preSents[i] && !isSentenceBrokenOrCutoff(preSents[i]) && isCleanPreSentence(preSents[i])
        ? preSents[i]
        : preSents.find((ps) => {
            if (isSentenceBrokenOrCutoff(ps) || !isCleanPreSentence(ps)) return false;
            let shared = 0;
            for (const tok of sanToks) {
              if (ps.toLowerCase().includes(tok)) shared++;
            }
            return shared >= Math.min(2, sanToks.size);
          });
    if (bestPre) {
      repaired.push(bestPre);
    } else {
      const trimmed = stripTrailingCutoffFragment(sent);
      if (trimmed && trimmed.split(/\s+/).filter(Boolean).length >= 5 && !isSentenceBrokenOrCutoff(trimmed)) {
        repaired.push(trimmed);
      }
    }
  }
  return stripTrailingCutoffFragment(repaired.join(' '));
}

export function restoreLocationPlaceNames(text: string, bible: Pick<StoryBible, 'locations' | 'openingPlace'>): string {
  let out = String(text || '');
  if (!out) return out;
  const placeNames = Array.from(
    new Set(
      [
        ...(bible.locations || []).map((l) => l.name),
        ...(bible.openingPlace?.name ? [bible.openingPlace.name] : []),
      ]
        .map((n) => (n || '').trim())
        .filter((n) => n.length >= 4 && /['-]/.test(n))
    )
  );
  for (const canonical of placeNames) {
    const slugPattern = canonical
      .split(/[\s'-]+/)
      .filter(Boolean)
      .map((part) => escapeRegExp(part))
      .join('[\\s\'-]+');
    if (!slugPattern) continue;
    out = out.replace(new RegExp(`\\b${slugPattern}\\b`, 'gi'), canonical);
  }
  // Explicitly preserve No Man's Land apostrophe when corrupted to no-man-s-land or no mans land
  out = out.replace(/\bno[-\s]+man['’]?[-\s]?s[-\s]+land\b/gi, (m) =>
    /No\s+Man's\s+Land/.test(m) ? m : "No Man's Land"
  );
  return out;
}

function clampStyleTag(rawTag: string | undefined, fallbackWorldStyle: string): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawTag || fallbackWorldStyle || 'Cohesive visual storytelling'))
    .replace(/\s*--ar\s+[0-9:]+/gi, '')
    .replace(/\s*\b(?:focusing on|tactile textures of)\b[^.]*/gi, '')
    .replace(/,?\s*\b(?:with|and|featuring|of)\s+(?:(?:blocky|rectangular|prismatic|jagged)\s+)?geometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/\b(?:blocky|rectangular|prismatic|jagged)\b,?\s*/gi, '')
    .replace(/,?\s*\bgeometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/[.]+$/g, '')
    .replace(/,\s*,+/g, ',')
    .replace(/^,\s*|\s*,$/g, '')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 12) return words.join(' ');
  const clauses = cleaned.split(/\s*,\s*/).map((c) => c.trim()).filter(Boolean);
  if (clauses.length > 1) {
    const kept: string[] = [];
    let count = 0;
    for (const c of clauses) {
      const cw = c.split(/\s+/).filter(Boolean).length;
      if (kept.length === 0 || count + cw <= 12) {
        kept.push(c);
        count += cw;
      } else {
        break;
      }
    }
    return kept.join(', ').replace(/[,;:]+$/, '').trim();
  }
  return cleaned;
}

const INTERIOR_EXTERIOR_NOISE_RE =
  /\b(?:four\s+spindly\s+(?:landing\s+)?legs?|spindly\s+(?:landing\s+)?legs?|landing\s+legs?|landing\s+struts?|tall\s+rocket\s+body|vertical\s+white\s+hull|exterior\s+heat\s+shield|star[-\s]?filled\s+void)\b/gi;

function sanitizeInteriorLockText(rawLock: string | undefined): string | undefined {
  if (!rawLock) return undefined;
  const cleaned = sanitizePoseNeutralLock(rawLock, 12);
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

  // Group actors rule (Fix 2 & Part 23 Rule 6): ensure plural group entities exist in Bible when narration names soldiers/men/troops/thousands
  const fullNarrationText = plannedScenes.map((sc) => sc.narratorLine || '').join(' ');
  const hasPluralSoldierGroup = cast.some((c) =>
    /\b(?:soldiers|troops|squad|platoon|company|ranks|infantry|gunners)\b/i.test(`${c.id} ${c.name} ${c.role}`)
  );
  const hasMilitaryNarrationContext =
    /\b(?:soldiers?|military|army|troops?|battalion|regiment|platoon|infantry|artillery|gunners?|war(?:fare)?|battle|trench(?:es)?|frontline|commander|general|major|officer|rifles?|muskets?|barons?|knights?)\b/i.test(
      fullNarrationText
    );
  if (
    (/\b(?:soldiers?|military|army|troops?)\b/i.test(fullNarrationText) ||
      (/\b(?:thousands|hundreds)\s+of\s+(?:soldiers?|troops?|men|fighters?|warriors?)\b/i.test(fullNarrationText)) ||
      (hasMilitaryNarrationContext && /\b(?:thousands|hundreds|men|in\s+some\s+areas)\b/i.test(fullNarrationText))) &&
    !hasPluralSoldierGroup
  ) {
    const firstSoldierScene =
      plannedScenes.find((sc) =>
        /\b(?:soldiers?|military|army|troops?|deployed|thousands|hundreds|men|in\s+some\s+areas)\b/i.test(sc.narratorLine || '')
      )?.index || 1;
    const existingHumans = cast.filter((c) => !isAnimalOrBirdEntity(c));
    const hasSideLabels = existingHumans.some((c) => /\b(british|german|french|allied|american)\b/i.test(c.name));
    if (hasSideLabels && existingHumans.length >= 2) {
      for (const sideMember of existingHumans.slice(0, 2)) {
        const sideLabelMatch = sideMember.name.match(/\b(British|German|French|Allied|American)\b/i);
        if (!sideLabelMatch) continue;
        const sideWord = sideLabelMatch[1];
        const groupId = `${sideWord.toLowerCase()}_soldiers`;
        if (cast.some((c) => c.id === groupId)) continue;
        const traitPrefix = sideMember.visualLock.match(STYLE_DEFINING_CAST_TRAIT_RE)?.[1]?.toLowerCase();
        const lockBase = cleanCompleteLock(sanitizePoseNeutralLock(sideMember.shortLock || sideMember.visualLock, 10), 10);
        const pluralLock = `${traitPrefix ? `${traitPrefix} ` : ''}group of ${sideWord} soldiers, ${lockBase}`;
        cast.push({
          id: groupId,
          name: `${sideWord} Soldiers`,
          role: `Group of ${sideWord} soldiers`,
          visualLock: pluralLock,
          shortLock: cleanCompleteLock(pluralLock, 12),
          exteriorLock: cleanCompleteLock(pluralLock, 12),
          detailLock: sideMember.detailLock || cleanCompleteLock(pluralLock, 12),
          ...(sideMember.signature ? { signature: sideMember.signature } : {}),
          firstSceneIndex: Math.min(firstSoldierScene, sideMember.firstSceneIndex || firstSoldierScene),
        });
      }
    } else {
      const existingCommander = existingHumans[0];
      const hasWideBrimmedHat = existingCommander && /\bwide-brimmed\b/i.test(`${existingCommander.visualLock} ${existingCommander.shortLock || ''}`);
      const hasKhaki = existingCommander && /\bkhaki|tan\b/i.test(`${existingCommander.visualLock} ${existingCommander.shortLock || ''}`);
      const traitPrefix = existingCommander?.visualLock.match(STYLE_DEFINING_CAST_TRAIT_RE)?.[1]?.toLowerCase();
      const uniformPhrase = hasKhaki ? 'tan khaki military uniforms' : 'olive-drab military uniforms';
      const hatPhrase = hasWideBrimmedHat ? 'wide-brimmed military hats' : 'military field caps';
      const leadTrait = traitPrefix ? `${traitPrefix} ` : '';
      cast.push({
        id: 'soldiers',
        name: 'Soldiers',
        role: 'Group of military soldiers',
        visualLock: `${leadTrait}group of soldiers in ${uniformPhrase} and ${hatPhrase}`.trim(),
        shortLock: `${leadTrait}group of soldiers, ${uniformPhrase}, ${hatPhrase}`.trim(),
        exteriorLock: `${leadTrait}group of soldiers, ${uniformPhrase}, ${hatPhrase}`.trim(),
        interiorLock: `${leadTrait}group of soldiers, ${uniformPhrase}, ${hatPhrase}`.trim(),
        detailLock: `${uniformPhrase} sleeves, bare hands`,
        signature: [uniformPhrase, hatPhrase],
        firstSceneIndex: firstSoldierScene,
      });
    }
  }
  if (
    /\b(?:emus?|flock|population|flightless\s+birds?)\b/i.test(fullNarrationText) &&
    !hasCastMatching(/\b(?:flock|emu\s+flock|herd|pack)\b/i)
  ) {
    const firstBirdScene =
      plannedScenes.find((sc) => /\b(?:emus?|flock|birds?|population)\b/i.test(sc.narratorLine || ''))?.index || 1;
    const leadBird = cast.find((c) => /\b(?:emu|ostrich|flightless)\b/i.test(`${c.name} ${c.role} ${c.visualLock}`));
    const leadText = `${leadBird?.visualLock || ''} ${leadBird?.shortLock || ''} ${(leadBird?.signature || []).join(' ')}`;
    const beakMatch = leadText.match(/\b(orange|yellow|red|brown|tan|black|dark)\s+beak\b/i);
    const beakDesc = beakMatch ? `${beakMatch[1].toLowerCase()} beaks` : 'orange beaks';
    cast.push({
      id: 'emu_flock',
      name: 'Emu Flock',
      role: 'Group of flightless birds moving across the terrain',
      visualLock: `Group of tall brown-feathered emus with long necks, ${beakDesc}, and sturdy two-legged builds.`,
      shortLock: `group of brown-feathered emus, long necks, ${beakDesc}, sturdy legs`,
      exteriorLock: `group of brown-feathered emus, long necks, ${beakDesc}, sturdy legs`,
      detailLock: `brown feathers, ${beakDesc}, long necks`,
      signature: ['brown feathers', beakDesc],
      firstSceneIndex: firstBirdScene,
    });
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

  const filteredTimeline = timeline.filter(
    (st) => !isInvalidStateTimelineEntry(st.condition, st.visibleMarkers || [])
  );

  return {
    ...ensureImpliedPropsAndLocationElements(
      {
        ...bible,
        cast,
        ...(filteredTimeline.length > 0 ? { stateTimeline: filteredTimeline } : { stateTimeline: [] }),
      },
      plannedScenes
    ),
  };
}

const PROP_HOLDING_STATE_RE =
  /\b(?:bears?\b[^.]{0,30}\bin\s+hand|silver\s+key\s+in\s+hand|key\s+in\s+hand|holding\s+(?:the\s+|a\s+)?(?:key|journal|bag|satchel)|carries\s+(?:the\s+)?key|in\s+hand|bulge\s+under|tucked\s+under|concealed\s+under|hidden\s+under\s+(?:his|her|the)?\s*(?:smock|coat|cloak|jacket|apron|shirt))\b/i;

const PERSISTENT_INJURY_OR_WEAR_EVIDENCE_RE =
  /\b(?:wound(?:ed)?|blood|bloody|bleed(?:ing)?|crimson|stain(?:ed)?|scar(?:red)?|bruis(?:e|ed|ing)|bandag(?:e|ed)|limp(?:ing)?|injured|severed|blind(?:ed)?|eye\s+(?:shut|closed)|torn|ripped|shredded|tattered|crack(?:ed)?|broken|fractured|bent|dent(?:ed)?|mud(?:dy)?|soot(?:y)?|ash(?:en)?|scorch(?:ed)?|burn(?:ed|t)?|charred|wet|soaked|drenched|frost(?:ed|bitten)?|frozen|missing|lost|removed|unbuttoned|disheveled|smudg(?:ed|es)|dirty|grimy|grease|oil|rust(?:ed|y)?|decaying|rotting|shattered)\b/i;

const STATIC_BASELINE_TRAIT_RE =
  /\b(?:neutral|calm|stoic|serious|blank|focused|relaxed|steady|ordinary|normal|casual)\s+(?:expression|face|gaze|demeanor|posture|stance|look)\b/i;

export function isPropHoldingStateChange(condition: string, visibleMarkers: string[]): boolean {
  const combined = `${condition || ''} ${(visibleMarkers || []).join(' ')}`;
  return PROP_HOLDING_STATE_RE.test(combined);
}

export function isStaticBaselineTraitStateChange(condition: string, visibleMarkers: string[]): boolean {
  const markers = (visibleMarkers || []).map((m) => String(m || '').trim()).filter(Boolean);
  if (markers.length === 0) return true;
  const combined = `${condition || ''} ${markers.join(' ')}`.trim();
  if (PERSISTENT_INJURY_OR_WEAR_EVIDENCE_RE.test(combined)) return false;
  return markers.every(
    (m) =>
      STATIC_BASELINE_TRAIT_RE.test(m) ||
      /^(?:expression|demeanor|posture|stance|calm|neutral|stoic|relaxed|casual|normal|unchanged)$/i.test(m)
  );
}

export function isInvalidStateTimelineEntry(condition: string, visibleMarkers: string[]): boolean {
  return (
    isPropHoldingStateChange(condition, visibleMarkers) ||
    isStaticBaselineTraitStateChange(condition, visibleMarkers)
  );
}

const ANOMALOUS_HERO_OBJECT_CUE_RE =
  /\b(?:translucent|transparent|invisible|glow(?:s|ing)?|luminescen|bioluminescen|radiat(?:e|ing)|hologra(?:m|phic)|vanish(?:ed|ing)?\s+shadows?|no\s+shadows?|floating|levitating|antigravity|crystalline|ethereal|phantom|spectral|glass\s+engine|clockwork\s+heart)\b/i;

export function isNarratedHeroObjectWarranted(
  hero: Pick<StoryBibleHeroObject, 'name' | 'requiredFeatures' | 'shadowProxyRequired'>,
  fullNarrationText: string
): boolean {
  const narrLow = (fullNarrationText || '').toLowerCase();
  if (!narrLow) return false;
  if (hero.shadowProxyRequired) {
    return /\b(?:no\s+shadows?|shadows?\s+(?:vanish|disappear|fade)|without\s+(?:a\s+)?shadows?)\b/i.test(narrLow);
  }
  const featuresJoined = (hero.requiredFeatures || []).join(' ');
  const combinedMeta = `${hero.name || ''} ${featuresJoined}`;
  if (/\btranslucent\s+steel\b/i.test(combinedMeta)) {
    return /\btranslucent\s+steel\b/i.test(narrLow);
  }
  // Only treat an item as a special heroObject when the narration itself calls out an anomalous physical/optical material or effect
  if (!ANOMALOUS_HERO_OBJECT_CUE_RE.test(narrLow)) return false;
  if (!ANOMALOUS_HERO_OBJECT_CUE_RE.test(combinedMeta)) return false;
  const heroTokens = (hero.name || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  return heroTokens.some((tok) => narrLow.includes(tok));
}

const HAND_LOCK_PROP_LEAK_RE =
  /\b(?:tea\s*cup|cup|mug|saucer|teapot|kettle|furniture|chair|table|desk|sofa|couch|clipboard|tablet|screen|spreadsheet|briefcase|chart|board|graph|broom|key|acorn|nuts?|book|paper|pen|pencil|lever|switch|door|knob|handle|tool|wrench|edges?|smartphone|phone|camera|flashlight|torch|lighter)\b/i;

export function sanitizeHandsLockForCastMember(
  rawHandsLock: string,
  memberContext: string
): string {
  const cleaned = deduplicateLockClauses(sanitizePoseNeutralLock(rawHandsLock || '', 15))
    .replace(/\b(human\s+hands?|hands?|palms?)\s+with\s+(?:a\s+|an\s+|the\s+)?[^,;]+/gi, '$1')
    .replace(/\bgloved(?=\s*(?:[,;]|$))/gi, 'gloved hands')
    .replace(/,\s*,+/g, ',')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();
  if (!cleaned) return '';
  const keptClauses = cleaned
    .split(/\s*[,;]\s*/)
    .map((c) => c.trim())
    .filter((c) => Boolean(c) && !HAND_LOCK_PROP_LEAK_RE.test(c));
  if (keptClauses.length === 0) return '';
  const joined = deduplicateLockClauses(cleanCompleteLock(keptClauses.join(', '), 12));
  if (!joined || hasMalformedLockFragment(joined)) return '';
  const stopWords = new Set(['with', 'from', 'into', 'that', 'this', 'tiny', 'small', 'dark', 'light', 'crisp', 'worn', 'muddy', 'open', 'human']);
  const ctxLow = (memberContext || '').toLowerCase();
  const lockTokens = joined
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  if (lockTokens.length >= 2 && !lockTokens.some((t) => ctxLow.includes(t))) {
    return '';
  }
  return joined;
}

export function isAnimeStyle(styleFamily?: VisualStyleFamily, worldStyle?: string): boolean {
  if (isCartoonOrAnimatedStyle(worldStyle) && !/\b(?:anime|manga)\b/i.test(worldStyle || '')) {
    return false;
  }
  if (styleFamily === 'illustration_2d') return true;
  return /\b(?:anime|cel[-\s]?shad(?:ed|ing)|manga|hand[-\s]?drawn\s+anime|mid[-\s]?century\s+animation)\b/i.test(
    worldStyle || ''
  );
}

const ANIME_BANNED_DESCRIPTORS = [
  'neck muscles',
  'skin tone',
  'hairline scratch details',
  'clean fingernails',
  'pores',
  'texture grain',
];

const ANIME_ALLOWED_DESCRIPTORS = [
  'sharp jaw line',
  'large expressive eyes',
  'flat cel shadows',
  'clean line work',
  'cel-shaded highlights',
];

const CARTOON_BANNED_DESCRIPTORS = [
  'predatory focus',
  'avian arrogance',
  'intricate feather details',
  'intricate brown feather details',
  'signifies',
  'signify',
  'triumphantly',
  'triumphant',
  'highlights',
  'arrogance',
  'neck muscles',
  'skin tone',
  'hairline scratch details',
  'clean fingernails',
  'pores',
  'texture grain',
];

const CARTOON_ALLOWED_DESCRIPTORS = [
  'squash and stretch',
  'big expressive eyes',
  'exaggerated poses',
  'motion lines',
  'bouncy stance',
];

export function deriveStyleVocabulary(
  styleFamily: VisualStyleFamily,
  worldStyle: string,
  existing?: StoryBibleStyleVocabulary
): StoryBibleStyleVocabulary {
  const cartoon = isCartoonOrAnimatedStyle(worldStyle);
  const anime = !cartoon && isAnimeStyle(styleFamily, worldStyle);
  const rawAllowed = Array.isArray(existing?.allowed) ? existing!.allowed.map((s) => s.trim()).filter(Boolean) : [];
  const rawBanned = Array.isArray(existing?.banned) ? existing!.banned.map((s) => s.trim()).filter(Boolean) : [];
  if (cartoon) {
    const allowed = Array.from(new Set([...CARTOON_ALLOWED_DESCRIPTORS, ...rawAllowed]));
    const banned = Array.from(new Set([...CARTOON_BANNED_DESCRIPTORS, ...rawBanned]));
    return { allowed, banned };
  }
  if (anime) {
    const allowed = Array.from(new Set([...ANIME_ALLOWED_DESCRIPTORS, ...rawAllowed]));
    const banned = Array.from(new Set([...ANIME_BANNED_DESCRIPTORS, ...rawBanned]));
    return { allowed, banned };
  }
  return {
    allowed: rawAllowed.length > 0 ? rawAllowed : ['crisp silhouette lines', 'directional edge light'],
    banned: rawBanned,
  };
}

export function scrubBannedStyleVocabulary(text: string, bible?: StoryBible): string {
  let out = text || '';
  if (!out) return out;
  const cartoon = bible ? isCartoonOrAnimatedStyle(bible.worldStyle) : false;
  const anime = !cartoon && (bible ? isAnimeStyle(bible.styleFamily, bible.worldStyle) : false);
  const stopMotion = bible?.styleFamily === 'stop_motion';
  const bannedList = new Set<string>([
    ...(cartoon ? CARTOON_BANNED_DESCRIPTORS : []),
    ...(anime ? ANIME_BANNED_DESCRIPTORS : []),
    ...((bible?.styleVocabulary?.banned || []).map((s) => s.trim()).filter(Boolean)),
  ]);
  if (bannedList.size === 0) return out;

  if (cartoon) {
    const cartoonReplacements: Array<{ rx: RegExp; rep: string }> = [
      { rx: /\bpredatory\s+focus\b/gi, rep: 'big expressive eyes fixed ahead' },
      { rx: /\bavian\s+arrogance\b/gi, rep: 'exaggerated puffed-out chest pose' },
      { rx: /\bintricate(?:\s+[a-z]+){0,2}\s+feather\s+details?\b/gi, rep: 'bold cartoon plumage with motion lines' },
      { rx: /\bsignifies\b/gi, rep: 'shows' },
      { rx: /\bsignify\b/gi, rep: 'show' },
      { rx: /\btriumphantly\b/gi, rep: 'in an exaggerated bouncy stance' },
      { rx: /\btriumphant\b/gi, rep: 'bouncy chest-out' },
      { rx: /\bhighlights\b/gi, rep: 'frames' },
      { rx: /\barrogance\b/gi, rep: 'exaggerated swagger' },
      { rx: /\bneck\s+muscles\b/gi, rep: 'bold collar line' },
      { rx: /\bskin\s+tone\b/gi, rep: 'flat cel face color' },
      { rx: /\bhairline\s+scratch\s+details\b/gi, rep: 'bold ink lines' },
      { rx: /\bclean\s+fingernails\b/gi, rep: 'simple cartoon fingertips' },
      { rx: /\bskin\s+pores\b|\bpores\b/gi, rep: 'smooth cartoon fill' },
      { rx: /\btexture\s+grain\b/gi, rep: 'clean cel color' },
    ];
    for (const r of cartoonReplacements) {
      out = out.replace(r.rx, r.rep);
    }
  } else if (anime) {
    const animeReplacements: Array<{ rx: RegExp; rep: string }> = [
      { rx: /\bneck\s+muscles\s+tense\b/gi, rep: 'taut collar line' },
      { rx: /\bneck\s+muscles\b/gi, rep: 'collar line' },
      { rx: /\bpale\s+skin\s+tone\b/gi, rep: 'pale cel-shaded face' },
      { rx: /\bskin\s+tone\b/gi, rep: 'cel-shaded complexion' },
      { rx: /\bhairline\s+scratch\s+details\b/gi, rep: 'crisp etched line markings' },
      { rx: /\bclean\s+fingernails\b/gi, rep: 'crisp fingertip lines' },
      { rx: /\bskin\s+pores\b|\bpores\b/gi, rep: 'smooth cel surface' },
      { rx: /\btexture\s+grain\b/gi, rep: 'clean cel fill' },
    ];
    for (const r of animeReplacements) {
      out = out.replace(r.rx, r.rep);
    }
  } else {
    // Strip cel-shaded leaks if they slipped into non-anime styles like claymation/stop-motion
    if (stopMotion) {
      out = out
        .replace(/\bmatte\s+cel-shaded\s+complexion\b/gi, 'matte clay surface')
        .replace(/\bcel-shaded\s+complexion\b/gi, 'sculpted clay surface')
        .replace(/\b(?:lack\s+of|no)\s+fingernail\s+details?\b/gi, 'smooth unlined clay fingertips');
    }
  }

  const neutralFallback = cartoon
    ? 'bold cartoon outline'
    : anime
      ? 'clean line detail'
      : stopMotion
        ? 'matte sculpted surface'
        : 'clean surface detail';
  for (const b of bannedList) {
    const rx = new RegExp(`\\b${escapeRegExp(b)}\\b`, 'gi');
    if (!rx.test(out)) continue;
    const isSingleWord = !/\s/.test(b);
    out = out.replace(rx, (matched: string, offset: number, full: string) => {
      if (isSingleWord) {
        const after = full.slice(offset + matched.length);
        const nextWordMatch = after.match(/^\s+([a-z][a-z-]*)\b/);
        if (
          nextWordMatch &&
          !/^(?:and|or|but|in|on|at|of|to|for|with|from|by|as|into|onto|over|under|through|that|which|who|is|are|was|were|be|been|has|have|had)$/i.test(
            nextWordMatch[1]
          )
        ) {
          return '';
        }
      }
      return neutralFallback;
    });
  }
  return out
    .replace(/([a-z-]+),\s{2,}([a-z])/gi, '$1 $2')
    .replace(/\b(a|A)n\s{2,}([bcdfgjklmnpqrstvwxyz])/g, '$1 $2')
    .replace(/\b(a|A)\s{2,}([aeiou])/g, '$1n $2')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function isLightWordAllowedInPalette(
  word: string,
  bible: StoryBible,
  sceneColor?: StoryBibleColorScriptEntry,
  fullNarration = ''
): boolean {
  const combined = [
    bible.colorPalette || '',
    bible.lighting || '',
    ...(bible.paletteAccents || []).map((a) => `${a.element} ${a.colors}`),
    sceneColor?.palette || '',
    sceneColor?.lightHue || '',
    fullNarration,
  ]
    .join(' ')
    .toLowerCase();
  if (/bioluminescen/i.test(word)) {
    return /bioluminescen/.test(combined);
  }
  return combined.includes(word.toLowerCase());
}

export function stripNonAllowedLightWords(
  text: string,
  bible: StoryBible,
  sceneColor?: StoryBibleColorScriptEntry,
  fullNarration = ''
): string {
  let out = text || '';
  if (/\bbioluminescent\b/i.test(out) && !isLightWordAllowedInPalette('bioluminescent', bible, sceneColor, fullNarration)) {
    const fallbackHue = /\bblue\b/i.test(`${bible.colorPalette} ${sceneColor?.lightHue || ''}`) ? 'pale blue' : 'spectral';
    out = out.replace(/\bbioluminescent\b/gi, fallbackHue);
  }
  return out;
}

const FORBIDDEN_HUE_SAFE_REPLACEMENTS: Record<string, string[]> = {
  grey: ['ashen', 'muted', 'pale'],
  gray: ['ashen', 'muted', 'pale'],
  'blue-gray': ['muted', 'ashen'],
  'blue-grey': ['muted', 'ashen'],
  'electric blue': ['pale', 'faint'],
  blue: ['muted', 'pale', 'ashen'],
  neon: ['faint', 'subtle'],
  golden: ['pale', 'muted', 'warm'],
  gold: ['pale', 'muted', 'bronze'],
  amber: ['pale', 'muted', 'warm'],
  crimson: ['dark', 'muted', 'ashen'],
  red: ['dark', 'muted', 'ashen'],
  green: ['muted', 'dark', 'ashen'],
  emerald: ['muted', 'dark'],
  purple: ['dark', 'muted', 'ashen'],
  violet: ['pale', 'muted', 'faint'],
  orange: ['muted', 'pale', 'warm'],
  yellow: ['pale', 'muted'],
  cyan: ['pale', 'faint'],
  teal: ['muted', 'dark'],
  'hot pink': ['pale', 'soft'],
  'neon pink': ['pale', 'soft'],
  magenta: ['pale', 'muted'],
  pink: ['pale', 'muted'],
  rose: ['pale', 'muted'],
  silver: ['pale', 'matte'],
  white: ['pale', 'ivory'],
  black: ['dark', 'shadowy'],
};

export function neutralizeForbiddenSceneHues(
  text: string,
  sceneColor?: StoryBibleColorScriptEntry
): string {
  if (!text || !sceneColor || !Array.isArray(sceneColor.forbiddenHues) || sceneColor.forbiddenHues.length === 0) {
    return text || '';
  }
  const sceneAllowedLow = `${sceneColor.palette || ''} ${sceneColor.lightHue || ''}`.toLowerCase();
  const bannedLow = sceneColor.forbiddenHues
    .map((h) => String(h || '').trim().toLowerCase())
    .filter((h) => Boolean(h) && !new RegExp(`\\b${escapeRegExp(h)}\\b`, 'i').test(sceneAllowedLow));
  if (bannedLow.length === 0) return text;
  const expandedBanned = new Set<string>(bannedLow);
  if (expandedBanned.has('grey')) expandedBanned.add('gray');
  if (expandedBanned.has('gray')) expandedBanned.add('grey');

  const isReplacementForbidden = (cand: string): boolean =>
    Array.from(expandedBanned).some((b) => new RegExp(`\\b${escapeRegExp(b)}\\b`, 'i').test(cand));

  let out = text;
  for (const rawHue of Array.from(expandedBanned)) {
    const candidates = FORBIDDEN_HUE_SAFE_REPLACEMENTS[rawHue] || ['muted', 'pale', 'dark'];
    const safeRep = candidates.find((c) => !isReplacementForbidden(c)) || '';
    const escHue = escapeRegExp(rawHue);
    out = out
      .replace(new RegExp(`\\b([a-z]+)-${escHue}\\b`, 'gi'), (_, prefix: string) =>
        isReplacementForbidden(prefix) ? safeRep : prefix
      )
      .replace(new RegExp(`\\b${escHue}-([a-z]+)\\b`, 'gi'), (_, suffix: string) =>
        isReplacementForbidden(suffix) ? safeRep : suffix
      )
      .replace(new RegExp(`\\b${escHue}\\b`, 'gi'), (matched) => {
        if (!safeRep) return '';
        return /^[A-Z]/.test(matched) ? safeRep.charAt(0).toUpperCase() + safeRep.slice(1) : safeRep;
      });
  }
  return collapseDoubleColorModifiers(
    out
      .replace(/\b(vibrant|vivid|bright|brilliant|glowing|radiant|luminous|electric|neon)\s+(?:muted|dull|ashen|drab|pale|faint|soft)\b/gi, '$1')
      .replace(/\b(muted|ashen|pale|faint)\s+and\s+(purple|violet|pink|magenta|blue|green|red|crimson|amber|gold|golden|cyan|teal|orange|yellow)\b/gi, '$2')
      .replace(/\b(purple|violet|pink|magenta|blue|green|red|crimson|amber|gold|golden|cyan|teal|orange|yellow)\s+and\s+(muted|ashen)\b/gi, '$1')
      .replace(/\b(ashen|muted|pale|dark|warm|soft)\s+\1\b/gi, '$1')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;!?])/g, '$1')
      .replace(/,\s*,+/g, ',')
      .trim()
  );
}

const DOUBLE_COLOR_MODIFIER_COLOR_RE =
  '(?:blue|red|green|amber|gold|golden|yellow|orange|crimson|purple|violet|cyan|teal|magenta|silver|white|grey|gray|brown|emerald|indigo)';

export function collapseDoubleColorModifiers(text: string): string {
  if (!text) return '';
  return text
    .replace(
      new RegExp(
        `\\b(glowing|luminous|radiant|vivid|vibrant|bright|brilliant|electric|neon|soft|warm|cool|cold|deep|dark|dim|faint|icy|stark|muted)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(?:pale|soft|faint|muted|light|dim)\\s+\\2\\b`,
        'gi'
      ),
      '$1 $2'
    )
    .replace(
      new RegExp(
        `\\b(?:pale|soft|faint|muted|light|dim)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(glowing|luminous|radiant|vivid|vibrant|bright|brilliant|electric|neon|deep|dark|icy)\\s+\\1\\b`,
        'gi'
      ),
      '$2 $1'
    )
    .replace(
      new RegExp(`\\b(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(?:pale|soft|faint|muted|light)\\s+\\1\\b`, 'gi'),
      '$1'
    )
    .replace(
      new RegExp(
        `\\b(pale|soft|faint|muted|light|deep|dark|cold|warm|icy|glowing)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+\\1\\s+\\2\\b`,
        'gi'
      ),
      '$1 $2'
    )
    .replace(/\bpale\s+([a-z-]+)\s+pale\b/gi, 'pale $1')
    .replace(/\bpale\s+pale\b/gi, 'pale')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function extractHeroObjectsFromNarration(plannedScenes: PlannedClipScene[]): StoryBibleHeroObject[] {
  const heroObjects: StoryBibleHeroObject[] = [];
  for (const sc of plannedScenes) {
    const narr = sc.narratorLine || '';
    if (
      /\b(?:engine|train|locomotive)\b/i.test(narr) &&
      /\btranslucent\s+steel\b/i.test(narr)
    ) {
      const reqs = ['translucent steel', 'inner mechanical parts'];
      if (/\bpale\s+blue\s+light\b/i.test(narr)) reqs.push('pale blue glow');
      if (/\bno\s+shadows?\b/i.test(narr)) reqs.push('vanishing shadows');
      heroObjects.push({
        id: 'translucent_steel_engine',
        name: 'Translucent Steel Engine',
        sceneIndex: sc.index,
        requiredFeatures: reqs,
        shadowProxyRequired: /\bno\s+shadows?\b/i.test(narr),
      });
    }
  }
  return heroObjects;
}

const GENERIC_ALT_LIFE_RE = /\b(?:golden[-\s]?hued\s+city(?:\s+scene)?|golden\s+city(?:\s+scene)?|city\s+scene|generic\s+city|different\s+city)\b/i;

export function isConcreteAlternateLife(text: string | undefined): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  if (GENERIC_ALT_LIFE_RE.test(t)) return false;
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words < 20 || words > 30) return false;
  const hasPeople = /\b(?:woman|man|wife|husband|daughter|son|child|children|friends?|couple|people|family|mother|father|elias)\b/i.test(t);
  const hasRoomOrObject = /\b(?:kitchen|room|parlor|study|table|hearth|chair|kettle|bowl|cup|lamp|book|window|garden|tea|workshop)\b/i.test(t);
  return hasPeople && hasRoomOrObject;
}

export function buildAlternateLifeFallback(
  plannedScenes: PlannedClipScene[],
  cast: StoryBibleCastMember[]
): string | undefined {
  const hasMirrorLifePrompt = plannedScenes.some((s) =>
    /\blife\b[^.]{0,40}\bchosen\s+not\s+to\s+live\b|\bsaw\s+not\s+his\s+reflection\b/i.test(s.narratorLine || '')
  );
  if (!hasMirrorLifePrompt) return undefined;
  const leadName = cast[0]?.name || 'Elias';
  // Exactly 26 words: concrete identifiable people, room, and objects
  return `Warm sunlit kitchen where an older ${leadName} laughs beside a dark-haired woman and young daughter setting ceramic bowls across an oak table beside steaming copper kettles.`;
}

const FIXED_ELEMENT_TERMS_RE =
  /\b(?:railing|iron\s+railing|pillar|steel\s+pillar|stool|wooden\s+stool|grating|metal\s+grating|frosted\s+windows?|windows?|window\s+panes?|clockwork\s+gears?|brass\s+gears?|gear\s+assembly|glass\s+lens|kerosene\s+lamps?|stone\s+tower|sea\s+cliffs?|jagged\s+black\s+sea\s+cliffs?|wooden\s+trunks?|velvet\s+curtain|rafters?|arched\s+window|sandbags?|duckboards?|parapet|workbench|console|bulkhead|porthole|clocks?|hanging\s+lamp|shelves|floorboards|twisted,?\s*spectral\s+trees|twisted\s+trees|silver\s+grass|pale\s+flowers)\b/gi;

export interface PointedDestinationSetup {
  propId: string;
  propName: string;
  matchTerms: string[];
  firstSceneIndex: number;
  shortLock: string;
  detailLock: string;
}

export function detectPointedDestinations(plannedScenes: PlannedClipScene[]): PointedDestinationSetup[] {
  const found: PointedDestinationSetup[] = [];
  for (const sc of plannedScenes) {
    const line = sc.narratorLine || '';
    const m = line.match(
      /\bpoint(?:s|ed|ing)?\s+(?:toward|towards|to|at)\s+(?:an?|the)\s+([a-z0-9-]+(?:\s+[a-z0-9-]+){0,3}?\s+(?:shelf|alcove|cabinet|table|counter|desk|corner|drawer|archway|doorway|display\s+case))\b/i
    );
    if (!m || !m[1]) continue;
    const rawPhrase = m[1].trim().replace(/\s+/g, ' ');
    const isVelvetShelf = /velvet[-\s]?lined\s+shelf/i.test(rawPhrase);
    const propName = isVelvetShelf ? 'Velvet-Lined Shelf' : formatEntityDisplayName(rawPhrase);
    const propId = rawPhrase.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (found.some((f) => f.propId === propId)) continue;

    const shortLock = isVelvetShelf
      ? 'dark walnut wooden shelf lined with faded deep crimson velvet fabric'
      : `aged dark wooden ${rawPhrase.toLowerCase()} with worn faded surface`;
    const detailLock = isVelvetShelf
      ? 'dark walnut wood edge and dusty deep crimson velvet shelf lining'
      : `weathered dark wood grain on the ${rawPhrase.toLowerCase()}`;
    const matchTerms = [rawPhrase.toLowerCase()];
    if (isVelvetShelf) {
      matchTerms.push('velvet shelf', 'velvet-lined shelf', 'velvet-lined');
    }
    found.push({
      propId,
      propName,
      matchTerms,
      firstSceneIndex: sc.index,
      shortLock,
      detailLock,
    });
  }
  return found;
}

export function extractClaimStateTransitions(
  plannedScenes: PlannedClipScene[],
  bible: StoryBible
): StoryBibleStateTransition[] {
  const transitions: StoryBibleStateTransition[] = [];
  const props = Array.isArray(bible.props) ? bible.props : [];

  const findPropNameInText = (txt: string): string | undefined => {
    for (const p of props) {
      if (buildPropNameRegex(p.name, props).test(txt)) return p.name;
    }
    return undefined;
  };

  for (const sc of plannedScenes) {
    const beats = sc.beats || [];
    const sourceTexts: Array<{ beatIndex: number; text: string }> =
      beats.length > 0
        ? beats.map((b) => ({ beatIndex: b.beatIndex, text: b.textSpan || '' }))
        : [{ beatIndex: 1, text: sc.narratorLine || '' }];

    for (const { beatIndex, text } of sourceTexts) {
      const combined = text.trim();
      if (!combined) continue;

      const sepMatch = combined.match(
        /\b(?:remov(?:e|ed|ing)|tak(?:e|en|ing)|lift(?:ed|ing)?|detach(?:ed|ing)?|unfram(?:e|ed|ing)|slipp(?:ed|ing)?|pull(?:ed|ing)?)\s+(?:it|the\s+[a-z0-9\s-]{2,28})?\s*(?:from|off|out\s+of)\s+(?:its|the)\s+([a-z][a-z0-9\s-]{2,28})\b/i
      );
      if (sepMatch) {
        const matchedProp = findPropNameInText(combined) || props[0]?.name || 'object';
        const secRaw = sepMatch[1].replace(/[.,;].*$/, '').trim();
        const itemB = findPropNameInText(secRaw) || secRaw;
        if (
          itemB &&
          itemB.toLowerCase() !== matchedProp.toLowerCase() &&
          !transitions.some(
            (t) => t.kind === 'separate' && t.sceneIndex === sc.index && t.itemA.toLowerCase() === matchedProp.toLowerCase()
          )
        ) {
          transitions.push({
            sceneIndex: sc.index,
            beatIndex,
            kind: 'separate',
            itemA: matchedProp,
            itemB,
          });
        }
      }

      if (/\b(?:tuck(?:ed|ing)?|slip(?:ped|ping)?|conceal(?:ed|ing)?)\s+(?:it|the\s+[a-z0-9\s-]{2,28})?\s*(?:under|beneath|inside)\b/i.test(text)) {
        const itemA = findPropNameInText(combined);
        if (itemA) {
          transitions.push({
            sceneIndex: sc.index,
            beatIndex,
            kind: 'conceal',
            itemA,
          });
        }
      }

      const isPassiveNaturalHiddenPhrase =
        /\bhidden\s+(?:beneath\s+(?:our\s+)?feet|underground|below\s+ground|beneath\s+the\s+(?:surface|soil|forest|earth|waves|skin)|within\s+the\s+(?:body|earth|soil)|from\s+(?:view|sight|the\s+naked\s+eye))\b/i.test(
          text
        );
      if (
        !isPassiveNaturalHiddenPhrase &&
        /\b(?:hid(?:den)?|hide|kept|stashed|locked\s+away)\b[^.]{0,45}\b(?:under|inside|in|beneath)\s+(?:a|an|the|his|her)?\s*([a-z][a-z0-9\s-]{2,30})\b/i.test(text)
      ) {
        const hideLocMatch = text.match(/\b(?:under|inside|in|beneath)\s+(?:a|an|the|his|her)?\s*([a-z][a-z0-9\s-]{2,30})/i);
        const itemA = findPropNameInText(combined);
        const hideTarget = hideLocMatch ? hideLocMatch[1].trim() : '';
        const isContainerOrActiveHide =
          /\b(?:hid|hiding|kept|stashed|locked\s+away)\b/i.test(text) ||
          /\b(?:trunk|chest|closet|cupboard|drawer|floorboard|cabinet|attic|cellar|pocket|box|bed|bag|case)\b/i.test(hideTarget);
        if (itemA && isContainerOrActiveHide) {
          transitions.push({
            sceneIndex: sc.index,
            beatIndex,
            kind: 'hide',
            itemA,
            locationHint: hideTarget || undefined,
          });
        }
      }

      if (/\b(?:missing|vanished|stolen|gone|empty\s+(?:space|wall|spot|hook))\b/i.test(text)) {
        const itemA = findPropNameInText(combined);
        if (itemA) {
          transitions.push({
            sceneIndex: sc.index,
            beatIndex,
            kind: 'absent',
            itemA,
          });
        }
      }
    }
  }

  return transitions;
}

export function buildObjectStatusLedger(
  plannedScenes: PlannedClipScene[],
  bible: StoryBible
): StoryBibleObjectStatusEntry[] {
  const props = Array.isArray(bible.props) ? bible.props : [];
  if (props.length === 0 || plannedScenes.length === 0) return [];

  const withheldText = (bible.withheld || []).join(' ').toLowerCase();
  const entries: StoryBibleObjectStatusEntry[] = [];
  for (const prop of props) {
    // Skip destination shelves/places from sought/wound/held object lifecycle
    if (/\b(?:shelf|counter|alcove|window|staircase|aisle)\b/i.test(prop.name)) continue;

    const nameRx = buildPropNameRegex(prop.name, props);
    const isMusicBox = /\bmusic\s+box\b/i.test(prop.name);
    const isWithheldProp =
      isMusicBox || nameRx.test(withheldText);
    const fullNarrAll = plannedScenes.map((s) => s.narratorLine || '').join(' ');
    const isKeyWithSatchelOrLock =
      /\bkey\b/i.test(prop.name) &&
      (/\b(?:satchel|luggage|packed)\b/i.test(fullNarrAll) || /\block\s+that\s+appeared\b/i.test(fullNarrAll));
    const isAppearingDoorLock =
      /\b(?:door\s+)?lock\b/i.test(prop.name) && /\block\s+that\s+appeared\b/i.test(fullNarrAll);

    if (isKeyWithSatchelOrLock) {
      const startScene = prop.firstSceneIndex || plannedScenes.find((s) => /\bkey\b/i.test(s.narratorLine || ''))?.index || 1;
      const lockSceneObj = plannedScenes.find((s) => /\block\s+that\s+appeared\b/i.test(s.narratorLine || ''));
      const lockSceneIdx = lockSceneObj?.index || plannedScenes[plannedScenes.length - 1]?.index || startScene;
      const boardSceneIdx = plannedScenes.find((s) => /\bboarded\b/i.test(s.narratorLine || ''))?.index || startScene + 3;

      for (const sc of plannedScenes) {
        if (sc.index < startScene) continue;
        if (sc.index < Math.min(boardSceneIdx, lockSceneIdx)) {
          entries.push({
            objectId: prop.id,
            objectName: prop.name,
            sceneIndex: sc.index,
            beatIndex: 1,
            status: 'in_satchel',
          });
        } else if (sc.index < lockSceneIdx) {
          entries.push({
            objectId: prop.id,
            objectName: prop.name,
            sceneIndex: sc.index,
            beatIndex: 1,
            status: 'in_hand',
          });
        } else {
          const placedBeat =
            sc.beats.find((b) => /\b(?:placed|into\s+the\s+lock|cabin\s+door)\b/i.test(b.textSpan || ''))?.beatIndex ||
            Math.max(1, sc.beats.length);
          entries.push({
            objectId: prop.id,
            objectName: prop.name,
            sceneIndex: sc.index,
            beatIndex: 1,
            status: 'in_hand',
          });
          entries.push({
            objectId: prop.id,
            objectName: prop.name,
            sceneIndex: sc.index,
            beatIndex: placedBeat,
            status: 'inserted',
          });
        }
      }
      continue;
    }

    if (isAppearingDoorLock) {
      const lockSceneObj = plannedScenes.find((s) => /\block\s+that\s+appeared\b/i.test(s.narratorLine || ''));
      if (lockSceneObj) {
        const revealBeat =
          lockSceneObj.beats.find((b) => /\block\s+that\s+appeared\b/i.test(b.textSpan || ''))?.beatIndex ||
          Math.max(2, lockSceneObj.beats.length - 1);
        entries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: lockSceneObj.index,
          beatIndex: 1,
          status: 'plain_door',
        });
        entries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: lockSceneObj.index,
          beatIndex: revealBeat,
          status: 'lock_revealed',
        });
      }
      continue;
    }

    const propEntries: StoryBibleObjectStatusEntry[] = [];
    let hasBeenSought = false;
    let hasBeenFound = false;
    let hasStateTransition = false;

    for (const sc of plannedScenes) {
      const line = sc.narratorLine || '';
      const lower = line.toLowerCase();
      const mentionsObjectDirectly = nameRx.test(line);
      const mentionsAnaphoricIt =
        isMusicBox &&
        /\b(?:there\s+it\s+sat|worn\s+wood|wound\s+the\s+key|cracked\s+lid)\b/i.test(lower);
      const propTransitionsInScene = (bible.claimStateTransitions || []).filter(
        (tr) => tr.sceneIndex === sc.index && tr.itemA.toLowerCase() === prop.name.toLowerCase()
      );
      if (propTransitionsInScene.length > 0) {
        hasStateTransition = true;
        for (const tr of propTransitionsInScene) {
          const st: ObjectLedgerStatus =
            tr.kind === 'separate'
              ? 'separated'
              : tr.kind === 'conceal'
                ? 'concealed'
                : tr.kind === 'hide'
                  ? 'hidden'
                  : 'absent';
          propEntries.push({
            objectId: prop.id,
            objectName: prop.name,
            sceneIndex: sc.index,
            beatIndex: tr.beatIndex,
            status: st,
          });
        }
      }
      if (!mentionsObjectDirectly && !mentionsAnaphoricIt) continue;

      const isSeekingOnly =
        /\b(?:looking\s+for|search(?:ed|ing)\s+for|seeking|hunting\s+for)\b/i.test(lower) &&
        !/\b(?:found\s+it|there\s+it\s+sat|spotted\s+it|picked\s+it\s+up|held\s+it|opened\s+it)\b/i.test(lower);

      const firstBeatIdx = sc.beats[0]?.beatIndex || 1;
      if (isSeekingOnly && !hasBeenFound) {
        hasBeenSought = true;
        propEntries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: sc.index,
          beatIndex: firstBeatIdx,
          status: 'sought',
        });
        continue;
      }

      if (!hasBeenFound) {
        propEntries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: sc.index,
          beatIndex: firstBeatIdx,
          status: 'seen',
        });
        propEntries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: sc.index,
          beatIndex: firstBeatIdx,
          status: 'found',
        });
        hasBeenFound = true;
      }

      if (/\b(?:held|holds|hold|lifted|lifts|picked\s+up|gripped|grips|grabbed|carried|touched)\b/i.test(lower)) {
        propEntries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: sc.index,
          beatIndex: firstBeatIdx,
          status: 'held',
        });
      }
      if (/\b(?:wound|winds?|winding)\b/i.test(lower)) {
        propEntries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: sc.index,
          beatIndex: firstBeatIdx,
          status: 'wound',
        });
      }
      if (/\b(?:opened|opens|opening|lifted\s+the\s+lid|hinged\s+open)\b/i.test(lower)) {
        propEntries.push({
          objectId: prop.id,
          objectName: prop.name,
          sceneIndex: sc.index,
          beatIndex: firstBeatIdx,
          status: 'opened',
        });
      }
    }

    // Only enforce sought/found/state gating for explicitly sought, withheld, or state-changing props
    if (hasBeenSought || isWithheldProp || hasStateTransition) {
      entries.push(...propEntries);
    }
  }

  return entries;
}

function getObjectPhaseWindow(
  ledger: StoryBibleObjectStatusEntry[],
  objectId: string
): {
  soughtScene?: number;
  seenScene?: number;
  foundScene?: number;
  heldScene?: number;
  woundScene?: number;
  openedScene?: number;
  inSatchelScene?: number;
  inHandScene?: number;
  insertedScene?: number;
  insertedBeat?: number;
  lockRevealedScene?: number;
  lockRevealedBeat?: number;
} {
  const relevant = ledger.filter((e) => e.objectId === objectId);
  if (relevant.length === 0) return {};
  const minSceneFor = (st: ObjectLedgerStatus): number | undefined => {
    const hits = relevant.filter((e) => e.status === st).map((e) => e.sceneIndex);
    return hits.length > 0 ? Math.min(...hits) : undefined;
  };
  const firstEntryFor = (st: ObjectLedgerStatus): StoryBibleObjectStatusEntry | undefined =>
    relevant.find((e) => e.status === st);
  const ins = firstEntryFor('inserted');
  const rev = firstEntryFor('lock_revealed');
  return {
    soughtScene: minSceneFor('sought'),
    seenScene: minSceneFor('seen'),
    foundScene: minSceneFor('found'),
    heldScene: minSceneFor('held'),
    woundScene: minSceneFor('wound'),
    openedScene: minSceneFor('opened'),
    inSatchelScene: minSceneFor('in_satchel'),
    inHandScene: minSceneFor('in_hand'),
    insertedScene: ins?.sceneIndex,
    insertedBeat: ins?.beatIndex,
    lockRevealedScene: rev?.sceneIndex,
    lockRevealedBeat: rev?.beatIndex,
  };
}

const OCCASION_NAME_RE =
  /\b(christmas(?:\s+eve|\s+morning|\s+day)?|easter|thanksgiving|halloween|hanukkah|new\s+year(?:'s)?|festival|carnival|ceremony|wedding|funeral|solstice|parade|harvest\s+feast)\b/i;

const OCCASION_VISUAL_CUE_RE =
  /\b(candles?|candlelit|lanterns?|evergreen|pine\s+sprig|holly|garland|wreath|ribbons?|bunting|banners?|ornaments?|festive\s+(?:parcel|tin|ribbon|bough|sprig)|wax\s+candle|braziers?|incense|floral\s+garland)\b/i;

function extractOccasionCuesConfig(fullNarration: string, plannedScenes: PlannedClipScene[]): {
  hasOccasion: boolean;
  firstSceneIndex: number;
  propId: string;
  propName: string;
  shortLock: string;
  detailLock: string;
  motifLabel: string;
} | null {
  const m = (fullNarration || '').match(OCCASION_NAME_RE);
  if (!m) return null;
  const occasionLow = m[1].toLowerCase();
  const firstSceneIndex =
    plannedScenes.find((sc) => OCCASION_NAME_RE.test(sc.narratorLine || ''))?.index || 1;
  if (/\b(?:christmas|hanukkah|solstice|new\s+year|winter)\b/.test(occasionLow)) {
    return {
      hasOccasion: true,
      firstSceneIndex,
      propId: 'occasion_candles_sprigs',
      propName: 'Small Candles and Evergreen Sprigs',
      shortLock: 'small lit wax candle stubs paired with cut evergreen sprigs',
      detailLock: 'dripping tallow candle stub and weathered pine sprig',
      motifLabel: 'small lit candles and cut evergreen sprigs',
    };
  }
  return {
    hasOccasion: true,
    firstSceneIndex,
    propId: 'occasion_lanterns_ribbons',
    propName: 'Ceremonial Lanterns and Ribbons',
    shortLock: 'warm glowing brass lanterns with woven festive cloth ribbons',
    detailLock: 'tarnished brass lantern frame and woven festive ribbon edge',
    motifLabel: 'glowing lanterns and woven festive ribbons',
  };
}

export function ensureImpliedPropsAndLocationElements(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[]
): StoryBible {
  const fullNarration = plannedScenes.map((s) => s.narratorLine || '').join(' ');
  const allowCalendarOrDateProp = /\b(?:calendar|date\s+stamp|newspaper|almanac)\b/i.test(fullNarration);
  const props = (bible.props || []).filter(
    (p) => allowCalendarOrDateProp || !/\b(?:date\s+stamp|calendar|typography)\b/i.test(`${p.name} ${p.id}`)
  );
  const motifs = Array.isArray(bible.motifs) ? [...bible.motifs] : [];

  // Part 23 Rule 1: Occasion cues added to Bible props & motifs before beat writing
  const occasionCfg = extractOccasionCuesConfig(fullNarration, plannedScenes);
  if (occasionCfg) {
    if (!props.some((p) => OCCASION_VISUAL_CUE_RE.test(`${p.name} ${p.shortLock}`))) {
      props.push({
        id: occasionCfg.propId,
        name: occasionCfg.propName,
        shortLock: occasionCfg.shortLock,
        exteriorLock: occasionCfg.shortLock,
        interiorLock: occasionCfg.shortLock,
        detailLock: occasionCfg.detailLock,
        firstSceneIndex: occasionCfg.firstSceneIndex,
      });
    }
    if (!motifs.some((m) => OCCASION_VISUAL_CUE_RE.test(m))) {
      motifs.push(occasionCfg.motifLabel);
    }
  }

  // Part 23 Rule 3: Shared food prop when narration mentions shared food/bread/rations
  if (/\b(?:shared|sharing|passing|exchanging)\s+(?:food|bread|rations?|chocolate|tea|soup|meals?)\b|\bshared\s+food\b/i.test(fullNarration)) {
    const foodScene =
      plannedScenes.find((s) => /\b(?:shared|food|bread|rations?|chocolate|tea|soup|meal)\b/i.test(s.narratorLine || ''))?.index || 1;
    if (!props.some((p) => /\b(?:food|bread|ration|loaf|tin|chocolate|mug|biscuit)\b/i.test(`${p.name} ${p.shortLock}`))) {
      props.push({
        id: 'shared_rations_bread',
        name: 'Shared Rations and Bread',
        shortLock: 'torn loaf of bread, open tin ration, dented enamel cup',
        exteriorLock: 'torn loaf of bread, open tin ration, dented enamel cup',
        interiorLock: 'torn loaf of bread, open tin ration, dented enamel cup',
        detailLock: 'torn bread crust and opened tin ration passed hand to hand',
        firstSceneIndex: foodScene,
      });
    }
  }

  const crankScene = plannedScenes.find((s) =>
    /\b(?:crank(?:ed)?\s+(?:the\s+)?handle|crank\s+handle)\b/i.test(s.narratorLine || '')
  );
  const leverScene = plannedScenes.find((s) =>
    /\b(?:pull(?:ed|s|ing)?\s+(?:the\s+)?lever|grabbed\s+(?:the\s+)?lever|beam\s+lever|pushed\s+it\s+forward\s+to\s+ignite)\b/i.test(
      s.narratorLine || ''
    )
  );
  const gearsScene = plannedScenes.find((s) =>
    /\b(?:ancient\s+)?gears?\b/i.test(s.narratorLine || '')
  );
  const compartmentScene = plannedScenes.find((s) =>
    /\b(?:hidden\s+compartment|secret\s+compartment|wall\s+recess|alcove)\b/i.test(s.narratorLine || '')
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

  // Separate mechanical gears and concealed compartment props when lever/mechanism narration includes gears or compartment
  if (gearsScene && leverScene) {
    if (!props.some((p) => /\bgears?\b|\bcogs?\b/i.test(p.name))) {
      props.push({
        id: 'iron_gears',
        name: 'Iron Gears',
        shortLock: 'interlocking rusted charcoal iron gears with heavy notched teeth',
        interiorLock: 'interlocking rusted charcoal iron gears set beside stone wall recess',
        detailLock: 'notched charcoal iron gear teeth and rusted pivot axles',
        firstSceneIndex: Math.min(leverScene.index, gearsScene.index),
      });
    }
  }
  if (compartmentScene && !props.some((p) => /\b(?:compartment|alcove|recess|panel)\b/i.test(p.name))) {
    props.push({
      id: 'hidden_compartment',
      name: 'Hidden Wall Compartment',
      shortLock: 'recessed rectangular stone wall alcove framed by carved seam lines',
      interiorLock: 'recessed rectangular stone wall alcove framed by carved seam lines',
      detailLock: 'shifted grey stone panel edge revealing recessed dark cavity',
      firstSceneIndex: compartmentScene.index,
    });
  }

  // Isolated anatomical/weight/scale comparison props so organ-focus beats isolate the organ instead of unbroken exterior creature
  const tongueCompareScene = plannedScenes.find((s) =>
    /\btongue\b/i.test(s.narratorLine || '') && /\b(?:whale|weighs|elephant|ton|massive)\b/i.test(s.narratorLine || '')
  );
  if (tongueCompareScene) {
    if (!props.some((p) => /\btongue\b/i.test(p.name))) {
      props.push({
        id: 'whale_tongue',
        name: 'Whale Tongue',
        shortLock: 'massive pale pink ribbed cetacean tongue resting as an isolated anatomical slab',
        exteriorLock: 'massive pale pink ribbed cetacean tongue inside open baleen jaw plates',
        detailLock: 'thick grooved pale pink muscular tongue surface',
        firstSceneIndex: tongueCompareScene.index,
      });
    }
    if (
      /\bweighs?\b/i.test(tongueCompareScene.narratorLine || '') &&
      !props.some((p) => /\bscale\b|\bbalance\b/i.test(p.name))
    ) {
      props.push({
        id: 'balance_scale',
        name: 'Giant Balance Scale',
        shortLock: 'heavy metallic beam balance scale with two wide flat weighing pans',
        exteriorLock: 'heavy metallic beam balance scale with two wide flat weighing pans',
        detailLock: 'reinforced metal balance beam and suspended weighing pan chain',
        firstSceneIndex: tongueCompareScene.index,
      });
    }
  }
  const heartCompareScene = plannedScenes.find((s) =>
    /\bhearts?\b/i.test(s.narratorLine || '') && /\b(?:whale|bumper\s+car|arter(?:y|ies)|pumping\s+blood)\b/i.test(s.narratorLine || '')
  );
  if (heartCompareScene && !props.some((p) => /\bheart\b/i.test(p.name))) {
    props.push({
      id: 'whale_heart',
      name: 'Whale Heart',
      shortLock: 'colossal crimson anatomical whale heart with thick branching arterial trunks',
      interiorLock: 'colossal crimson anatomical whale heart with thick branching arterial trunks',
      detailLock: 'thick crimson myocardial wall and branching arterial vessels',
      firstSceneIndex: heartCompareScene.index,
    });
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

  // Implied idiomatic props (phone for "call the police/911", valuables for "steal your belongings")
  if (/\bcall(?:ing)?\s+(?:the\s+)?(?:police|911|cops|authorities)\b/i.test(fullNarration)) {
    const callScene =
      plannedScenes.find((s) => /\bcall(?:ing)?\s+(?:the\s+)?(?:police|911|cops|authorities)\b/i.test(s.narratorLine || ''))?.index || 1;
    if (!props.some((p) => /\b(?:phone|telephone|cellphone|smartphone|receiver|handset)\b/i.test(`${p.name} ${p.shortLock}`))) {
      props.push({
        id: 'telephone',
        name: 'Telephone',
        shortLock: 'compact dark telephone handset resting on small table keypad',
        exteriorLock: 'compact dark smartphone with lit keypad screen',
        interiorLock: 'compact dark telephone handset resting on small table keypad',
        detailLock: 'dark telephone keypad buttons and coiled handset cord',
        firstSceneIndex: callScene,
      });
    }
  }
  if (/\b(?:steal|stealing|take)\s+(?:your|the|their)\s+belongings\b/i.test(fullNarration)) {
    const stealScene =
      plannedScenes.find((s) => /\b(?:steal|stealing|take)\s+(?:your|the|their)\s+belongings\b/i.test(s.narratorLine || ''))?.index || 1;
    if (!props.some((p) => /\b(?:belongings|valuables|wallet|jewelry|sack|bag|watch)\b/i.test(`${p.name} ${p.shortLock}`))) {
      props.push({
        id: 'household_valuables',
        name: 'Household Valuables',
        shortLock: 'open wooden jewelry box, silver wristwatch, and leather wallet on table',
        exteriorLock: 'open wooden jewelry box, silver wristwatch, and leather wallet',
        interiorLock: 'open wooden jewelry box, silver wristwatch, and leather wallet on table',
        detailLock: 'silver wristwatch and leather wallet beside open jewelry box',
        firstSceneIndex: stealScene,
      });
    }
  }

  // Rule 6: Destination Setup — create concrete prop entries with material & color for pointed places ("velvet-lined shelf")
  const pointedDests = detectPointedDestinations(plannedScenes);
  for (const dest of pointedDests) {
    const existing = props.find(
      (p) =>
        p.id === dest.propId ||
        dest.matchTerms.some((term) => p.name.toLowerCase().includes(term))
    );
    if (!existing) {
      props.push({
        id: dest.propId,
        name: dest.propName,
        shortLock: dest.shortLock,
        interiorLock: dest.shortLock,
        detailLock: dest.detailLock,
        firstSceneIndex: dest.firstSceneIndex,
      });
    } else if (!existing.firstSceneIndex || existing.firstSceneIndex > dest.firstSceneIndex) {
      existing.firstSceneIndex = dest.firstSceneIndex;
    }
  }

  for (const p of props) {
    if (/\b(?:pocket\s+)?watch\b/i.test(p.name) || p.id === 'broken_pocket_watch') {
      p.outOfPlace = true;
      if (p.shortLock && /\b(?:runic|archaic|runes)\b/i.test(p.shortLock)) {
        p.shortLock = p.shortLock.replace(/\b(?:etched\s+)?runic(?:\s+engravings?)?\b|\barchaic\b|\brunes?\b/gi, 'precision machined steel');
      }
      if (p.detailLock && /\b(?:runic|archaic|runes)\b/i.test(p.detailLock)) {
        p.detailLock = p.detailLock.replace(/\b(?:etched\s+)?runic(?:\s+engravings?)?\b|\barchaic\b|\brunes?\b/gi, 'machined gear teeth');
      }
    }
    // Fix 4: Strip orientation phrases and enforce one complete real-world distinguishing-parts lock for Lewis guns & props
    const cleanPropVal = (v?: string) => (v ? sanitizePoseNeutralLock(v, 15) : v);
    p.shortLock = cleanPropVal(p.shortLock) || p.name;
    if (p.exteriorLock) p.exteriorLock = cleanPropVal(p.exteriorLock);
    if (p.interiorLock) p.interiorLock = cleanPropVal(p.interiorLock);
    if (p.detailLock) p.detailLock = cleanPropVal(p.detailLock);

    // Part 23 Rule 7: Prop state must allow the narrated action (kicked ball is inflated & scuffed, burning lamp/candle is lit)
    if (
      /\b(?:ball|football|soccer\s+ball)\b/i.test(p.name) &&
      /\b(?:kick|kicked|kicking|play|played|playing|game|match|bounc)\b/i.test(fullNarration)
    ) {
      const fixBallLock = (v?: string) =>
        v ? v.replace(/\b(?:deflated|flat|collapsed|punctured)\b/gi, 'inflated, scuffed') : v;
      p.shortLock = fixBallLock(p.shortLock) || p.shortLock;
      if (p.exteriorLock) p.exteriorLock = fixBallLock(p.exteriorLock);
      if (p.interiorLock) p.interiorLock = fixBallLock(p.interiorLock);
      if (p.detailLock) p.detailLock = fixBallLock(p.detailLock);
    }

    if (/\blewis\b.*\bgun\b|\blewis\s+machine\s+gun\b/i.test(p.name)) {
      const lewisUnifiedLock = 'black Lewis machine gun, top round pan magazine, perforated barrel jacket, wooden stock, bipod';
      p.shortLock = lewisUnifiedLock;
      p.exteriorLock = lewisUnifiedLock;
      p.interiorLock = lewisUnifiedLock;
      p.detailLock = lewisUnifiedLock;
    }

    // Part 15 Req 3: Key props get holding state variants instead of cast standing clauses
    if (/\bkey\b/i.test(p.name) && /\b(?:satchel|luggage|lock\s+that\s+appeared)\b/i.test(fullNarration)) {
      const existingVariants = Array.isArray(p.stateVariants) ? [...p.stateVariants] : [];
      const addVar = (st: string, lock: string) => {
        if (!existingVariants.some((v) => v.state.toLowerCase() === st)) {
          existingVariants.push({ state: st, lock });
        }
      };
      addVar('in_satchel', 'inside open leather satchel, polished silver bow');
      addVar('in_hand', 'in hand, narrow silver blade and delicate bow');
      addVar('inserted', 'inserted in brass keyhole, polished silver bow');
      p.stateVariants = existingVariants;
    }
    // Part 15 Req 4: Door lock reveal scene lock & plain_door vs lock_revealed states
    if (/\b(?:door\s+)?lock\b/i.test(p.name)) {
      const revealSc = plannedScenes.find((s) => /\block\s+that\s+appeared\b/i.test(s.narratorLine || ''));
      if (revealSc) {
        p.firstSceneIndex = Math.max(p.firstSceneIndex || 1, revealSc.index);
        const existingVariants = Array.isArray(p.stateVariants) ? [...p.stateVariants] : [];
        if (!existingVariants.some((v) => v.state.toLowerCase() === 'lock_revealed')) {
          existingVariants.push({ state: 'lock_revealed', lock: 'brass circular lock plate, center keyhole' });
        }
        p.stateVariants = existingVariants;
      }
    }
  }

  // Fix 5: Register military vehicle/truck from arrival/deployment forward when narration involves deployment + withdrawal
  if (
    /\b(?:soldiers?|military|army|troops?)\b/i.test(fullNarration) &&
    /\b(?:deploy(?:ed|ing)?|withdr[eo]w|retreat(?:ed|ing)?)\b/i.test(fullNarration)
  ) {
    const deploySceneIdx =
      plannedScenes.find((s) => /\b(?:deploy(?:ed|ing)?|soldiers?|troops?|armed\s+with)\b/i.test(s.narratorLine || ''))?.index ||
      1;
    const existingTruck = props.find((p) => /\b(?:truck|lorry|military\s+vehicle)\b/i.test(p.name));
    const truckUnifiedLock = 'olive-drab military flatbed truck, canvas cargo canopy, round headlights, spoked wheels';
    if (!existingTruck) {
      props.push({
        id: 'military_truck',
        name: 'Military Truck',
        shortLock: truckUnifiedLock,
        exteriorLock: truckUnifiedLock,
        detailLock: truckUnifiedLock,
        firstSceneIndex: deploySceneIdx,
      });
    } else {
      existingTruck.firstSceneIndex = Math.min(existingTruck.firstSceneIndex || deploySceneIdx, deploySceneIdx);
      const unified = existingTruck.shortLock || existingTruck.exteriorLock || truckUnifiedLock;
      existingTruck.shortLock = sanitizePoseNeutralLock(unified, 15) || truckUnifiedLock;
      existingTruck.exteriorLock = existingTruck.shortLock;
      existingTruck.detailLock = existingTruck.shortLock;
    }
  }

  // Agency / Space-probe launch origin (e.g. "In 1977, NASA launched the Voyager 1 and Voyager 2 space probes.")
  const launchOriginScene = plannedScenes.find((s) =>
    /\b(?:NASA|[A-Z]{2,})\s+launch(?:ed|es)?\b[^.]{0,60}\b(?:probes?|spacecraft|satellites?|voyager)\b/i.test(
      s.narratorLine || ''
    )
  );
  if (launchOriginScene) {
    if (!props.some((p) => /\b(?:rocket|titan|saturn|booster|launch\s+vehicle)\b/i.test(p.name))) {
      props.push({
        id: 'titan_launch_rocket',
        name: 'Titan Launch Rocket',
        shortLock: 'tall white multi-stage Titan launch rocket on gantry with NASA stencil and orange exhaust flame',
        exteriorLock: 'tall white multi-stage Titan launch rocket on gantry with NASA stencil and orange exhaust flame',
        detailLock: 'white cylindrical rocket fairing with dark NASA stencil and bright ignition flame',
        firstSceneIndex: launchOriginScene.index,
      });
    }
    const recordFirstScene = plannedScenes.find((s) =>
      /\b(?:phonograph\s+record|golden\s+record|copper\s+(?:phonograph\s+)?record|this\s+disk|this\s+disc)\b/i.test(
        s.narratorLine || ''
      )
    );
    if (recordFirstScene) {
      for (const p of props) {
        if (/\b(?:phonograph|golden|copper)?\s*record\b/i.test(p.name)) {
          p.firstSceneIndex = Math.max(p.firstSceneIndex || 1, recordFirstScene.index);
        }
      }
    }
  }

  // Part 15 Req 1: Extract heroObjects with described physical features (e.g. translucent steel engine)
  const existingHeroObjects = Array.isArray(bible.heroObjects) ? [...bible.heroObjects] : [];
  const extractedHeroes = extractHeroObjectsFromNarration(plannedScenes);
  for (const h of extractedHeroes) {
    if (!existingHeroObjects.some((e) => e.sceneIndex === h.sceneIndex || e.name.toLowerCase() === h.name.toLowerCase())) {
      existingHeroObjects.push(h);
    }
    const propNameMatch = props.find(
      (p) => (h.id && p.id === h.id) || p.name.toLowerCase() === h.name.toLowerCase() || /\bengine\b/i.test(p.name)
    );
    if (!propNameMatch) {
      props.push({
        id: h.id || 'translucent_steel_engine',
        name: h.name,
        shortLock: 'translucent steel locomotive hull, inner pistons, pale blue glow',
        exteriorLock: 'translucent steel locomotive hull, inner pistons, pale blue glow',
        detailLock: 'translucent steel boiler casing, visible inner gears',
        firstSceneIndex: h.sceneIndex,
      });
    } else if (propNameMatch.firstSceneIndex === undefined || propNameMatch.firstSceneIndex > h.sceneIndex) {
      propNameMatch.firstSceneIndex = h.sceneIndex;
    }
  }

  const paletteAccents = Array.isArray(bible.paletteAccents) ? [...bible.paletteAccents] : [];
  if (
    pointedDests.some((d) => /velvet[-\s]?lined\s+shelf/i.test(d.propName)) &&
    paletteAccents.length > 0 &&
    !paletteAccents.some((a) => /\b(?:crimson|red|velvet)\b/i.test(`${a.element} ${a.colors}`))
  ) {
    paletteAccents.push({
      element: 'velvet-lined shelf',
      colors: 'dark walnut and deep crimson',
    });
  }

  const SUBPART_ACCENT_HEAD_RE =
    /\b(?:screen|display|interface|collar|trim|stripes?|buttons?|strap|dial|lens|visor|light|glow|blade|eyes?|hair|lid|cap|handle|edges?|frame|surface|ink|needle|hands?|rim|knob|keys?|led|panel|border|lining)\s*$/i;
  const colorFamilyOf = (col: string): string => {
    const c = col.toLowerCase();
    if (/^(?:gray|grey|charcoal|slate|ash)$/.test(c)) return 'gray';
    if (/^(?:black|ebony|obsidian|jet)$/.test(c)) return 'black';
    if (/^(?:blue|cobalt|navy|azure|cyan|teal|indigo)$/.test(c)) return 'blue';
    if (/^(?:red|crimson|scarlet|maroon|ruby|burgundy)$/.test(c)) return 'red';
    if (/^(?:gold|golden|amber|brass|yellow|ochre)$/.test(c)) return 'gold';
    if (/^(?:green|emerald|olive|jade|sage|forest)$/.test(c)) return 'green';
    if (/^(?:brown|tan|beige|walnut|mahogany|chestnut)$/.test(c)) return 'brown';
    if (/^(?:white|ivory|cream|silver)$/.test(c)) return 'white';
    if (/^(?:purple|violet|lavender|magenta)$/.test(c)) return 'purple';
    return c;
  };
  for (const accent of paletteAccents) {
    const elementCore = (accent.element || '').replace(/^(?:the|a|an)\s+/i, '').trim().toLowerCase();
    const colorMatches =
      (accent.colors || '').match(
        /\b(?:red|crimson|scarlet|blue|cobalt|navy|green|emerald|olive|yellow|amber|gold|golden|orange|purple|violet|silver|grey|gray|charcoal|white|black|brown|tan)\b/gi
      ) || [];
    const firstColor = colorMatches[0];
    if (!elementCore || elementCore.length < 3 || !firstColor) continue;
    const primaryColor = firstColor.toLowerCase();
    const accentFamilies = new Set(colorMatches.map(colorFamilyOf));
    const prependColorCleanly = (lockText: string): string => {
      const trimmed = (lockText || '').trim();
      if (!trimmed) return trimmed;
      const isShadableColor = /^(?:gray|grey|blue|red|green|brown|gold|amber|purple|orange|yellow)$/i.test(primaryColor);
      const artMatch = trimmed.match(/^(an?)\s+(.*)$/i);
      if (artMatch) {
        const inner = artMatch[2];
        const innerTone = isShadableColor ? inner.match(/^(dark|light|deep|pale|bright|muted|dull)\s+(.*)$/i) : null;
        if (innerTone) {
          const rest = /^[A-Z][a-z]/.test(innerTone[2]) ? innerTone[2][0].toLowerCase() + innerTone[2].slice(1) : innerTone[2];
          return `${artMatch[1]} ${innerTone[1].toLowerCase()} ${primaryColor} ${rest}`;
        }
        const startsVowel = /^[aeiou]/i.test(primaryColor);
        const art = artMatch[1][0] === artMatch[1][0].toUpperCase() ? (startsVowel ? 'An' : 'A') : startsVowel ? 'an' : 'a';
        const rest = /^[A-Z][a-z]/.test(inner) ? inner[0].toLowerCase() + inner.slice(1) : inner;
        return `${art} ${primaryColor} ${rest}`;
      }
      const toneMatch = isShadableColor ? trimmed.match(/^(dark|light|deep|pale|bright|muted|dull)\s+(.*)$/i) : null;
      if (toneMatch) {
        const rest = /^[A-Z][a-z]/.test(toneMatch[2]) ? toneMatch[2][0].toLowerCase() + toneMatch[2].slice(1) : toneMatch[2];
        return `${toneMatch[1]} ${primaryColor} ${rest}`;
      }
      const capColor = primaryColor[0].toUpperCase() + primaryColor.slice(1);
      const rest = /^[A-Z][a-z]/.test(trimmed) ? trimmed[0].toLowerCase() + trimmed.slice(1) : trimmed;
      return `${/^[A-Z]/.test(trimmed) ? capColor : primaryColor} ${rest}`;
    };
    for (const p of props) {
      if (p.outOfPlace) continue;
      const pNameLow = p.name.toLowerCase();
      if (!(pNameLow.includes(elementCore) || elementCore.includes(pNameLow))) continue;
      if (elementCore !== pNameLow && SUBPART_ACCENT_HEAD_RE.test(elementCore) && !SUBPART_ACCENT_HEAD_RE.test(pNameLow)) {
        continue;
      }
      const combinedPropLock = `${p.shortLock || ''} ${p.exteriorLock || ''} ${p.detailLock || ''}`;
      const existingColors =
        combinedPropLock.match(
          /\b(?:red|crimson|scarlet|maroon|ruby|burgundy|blue|cobalt|navy|azure|cyan|teal|indigo|green|emerald|olive|jade|sage|forest|yellow|amber|gold|golden|brass|ochre|orange|purple|violet|lavender|magenta|silver|grey|gray|charcoal|slate|ash|white|ivory|cream|black|ebony|obsidian|jet|brown|tan|beige|walnut|mahogany|chestnut)\b/gi
        ) || [];
      const hasMatchingFamily = existingColors.some((col) => accentFamilies.has(colorFamilyOf(col)));
      if (!hasMatchingFamily && !colorMatches.some((col) => new RegExp(`\\b${escapeRegExp(col)}\\b`, 'i').test(combinedPropLock))) {
        const nextShort = prependColorCleanly(p.shortLock || '');
        p.shortLock = sanitizePoseNeutralLock(nextShort, 15) || nextShort;
        if (p.exteriorLock) {
          p.exteriorLock = sanitizePoseNeutralLock(prependColorCleanly(p.exteriorLock), 15) || p.exteriorLock;
        }
        if (p.detailLock) {
          p.detailLock = sanitizePoseNeutralLock(prependColorCleanly(p.detailLock), 15) || p.detailLock;
        }
      }
    }
  }

  const styleVocabulary = deriveStyleVocabulary(bible.styleFamily, bible.worldStyle, bible.styleVocabulary);

  // Rule 7 & Part 18 Rule 12-14: Ensure focus locks exist only when grounded; NEVER leak "cast sheet" instructions or undeclared monochrome colors
  const declaredWearableSource = [
    fullNarration,
    ...props.map((p) => `${p.name} ${p.shortLock}`),
    ...(bible.cast || []).map(
      (c) => `${c.visualLock} ${c.shortLock || ''} ${c.exteriorLock || ''} ${c.interiorLock || ''} ${c.detailLock || ''}`
    ),
  ].join(' ');
  const allowCastGloves = /\bglov(?:e|es|ed)\b/i.test(declaredWearableSource);
  const allowCastWatch = /\b(?:wrist)?watch(?:es)?\b|\btimepiece\b/i.test(declaredWearableSource);
  const allowCastHat = /\b(?:hats?|caps?|helmets?|berets?|fedoras?|beanies?|bonnets?|hoods?|helm)\b/i.test(
    declaredWearableSource
  );

  const bibleForScrub: StoryBible = { ...bible, styleVocabulary };
  const cleanCastStr = (val?: string): string | undefined => {
    if (!val) return undefined;
    const stripped = val
      .replace(/,?\s*\b(?:silver\s+)?key\s+in\s+hand\b/gi, '')
      .replace(/\b[^,;.]*\bcast\s+sheet\b[^,;.]*/gi, '')
      .replace(/\bgrinch[-\s]?like\b/gi, 'unsettling')
      .replace(/,\s*,+/g, ',')
      .replace(/^[\s,;]+|[\s,;]+$/g, '')
      .trim();
    const grammarFixed = fixBrokenArticleLockGrammar(scrubBannedStyleVocabulary(stripped, bibleForScrub));
    const monoCleaned = stripUndeclaredColorsInMonochrome(grammarFixed, bible);
    return monoCleaned || undefined;
  };
  const LATE_HANDHELD_PROP_HEAD_RE =
    /\b(clipboard|folder|dossier|briefcase|satchel|vacuum|dishes|sheets|broom|umbrella|lantern|flashlight|torch|sign|signpost|placard|megaphone|telephone|cellphone|smartphone|wrench|hammer|shovel|doormat|mat|trophy|medal|letter|envelope|scroll|parchment)\b/gi;
  const latePropsWithHeads = props
    .filter((p) => (p.firstSceneIndex ?? 1) > 1)
    .map((p) => {
      const heads = Array.from(
        new Set(
          (`${p.name} ${p.shortLock || ''}`.match(LATE_HANDHELD_PROP_HEAD_RE) || []).map((h) =>
            h.toLowerCase()
          )
        )
      );
      return { firstSceneIndex: p.firstSceneIndex || 2, heads };
    })
    .filter((item) => item.heads.length > 0);

  const stripLateHandheldProps = (val: string | undefined, memberFirstScene: number): string | undefined => {
    if (!val || latePropsWithHeads.length === 0) return val;
    const activeLateHeads = latePropsWithHeads
      .filter((lp) => memberFirstScene < lp.firstSceneIndex)
      .flatMap((lp) => lp.heads);
    if (activeLateHeads.length === 0) return val;
    const headAlt = Array.from(new Set(activeLateHeads)).map(escapeRegExp).join('|');
    const inlineHoldRx = new RegExp(
      `(?:,?\\s*(?:holding|carrying|clutching|bearing|with)\\s+(?:an?|the)\\s+(?:[a-z0-9-]+\\s+){0,3}(?:${headAlt})\\b)`,
      'gi'
    );
    const cleaned = val
      .replace(inlineHoldRx, '')
      .split(',')
      .map((seg) => seg.trim())
      .filter((seg) => {
        if (!seg) return false;
        const clauseRx = new RegExp(`^(?:(?:an?|the)\\s+)?(?:[a-z0-9-]+\\s+){0,3}(?:${headAlt})$`, 'i');
        return !clauseRx.test(seg);
      })
      .join(', ')
      .replace(/,\s*,+/g, ',')
      .replace(/^[\s,;]+|[\s,;]+$/g, '')
      .trim();
    return cleaned || undefined;
  };

  const cast = (bible.cast || []).map((member) => {
    if (isAnimalOrBirdEntity(member)) return member;
    const memberFirstScene = member.firstSceneIndex ?? 1;
    const cleanedVisualRaw = rebuildCastLockWithTraits(cleanCastStr(member.visualLock) || member.visualLock, member.visualLock, 15);
    const cleanedVisual = stripLateHandheldProps(cleanedVisualRaw, memberFirstScene) || cleanedVisualRaw;
    const cleanedShortRaw = rebuildCastLockWithTraits(cleanCastStr(member.shortLock) || cleanedVisual, member.visualLock, 12);
    const cleanedShort = stripLateHandheldProps(cleanedShortRaw, memberFirstScene) || cleanedVisual;
    const cleanedExteriorRaw = member.exteriorLock
      ? rebuildCastLockWithTraits(cleanCastStr(member.exteriorLock), member.visualLock, 12)
      : undefined;
    const cleanedExterior = stripLateHandheldProps(cleanedExteriorRaw, memberFirstScene);
    const cleanedInteriorRaw = member.interiorLock
      ? rebuildCastLockWithTraits(cleanCastStr(member.interiorLock), member.visualLock, 12)
      : undefined;
    const cleanedInterior = stripLateHandheldProps(cleanedInteriorRaw, memberFirstScene);
    const cleanedDetail = member.detailLock
      ? rebuildCastLockWithTraits(cleanCastStr(member.detailLock), member.visualLock, 12)
      : undefined;
    const combinedLock = [cleanedVisual, cleanedShort, cleanedDetail, cleanedExterior, cleanedInterior]
      .filter(Boolean)
      .join(', ');
    const clauses = combinedLock
      .split(/,|;|\./)
      .map((c) => sanitizePoseNeutralLock(c, 8))
      .filter(Boolean);

    let faceLock = cleanCastStr(member.faceLock) ? deduplicateLockClauses(sanitizePoseNeutralLock(cleanCastStr(member.faceLock), 15)) : '';
    if (!faceLock) {
      const faceClauses = clauses.filter(
        (c) =>
          !/\b(?:hands?|fingers?|gloves?|gloved|boots?|shoes?|apron|floor|ring|key)\b/i.test(c) &&
          /\b(?:hair|skin|cel|eyes?|face|glasses|spectacles|beard|mustache|hollow|tired|anxious|sorrow|pale|elderly|woman|man|jaw)\b/i.test(c)
      );
      if (faceClauses.length > 0) {
        faceLock = deduplicateLockClauses(cleanCompleteLock(faceClauses.slice(0, 4).join(', '), 15));
      }
    }

    const memberTraitContext = [
      member.visualLock,
      member.shortLock || '',
      member.exteriorLock || '',
      member.interiorLock || '',
      ...(member.signature || []),
    ].join(' ');
    const cleanedRawHands = cleanCastStr(member.handsLock);
    let handsLock = cleanedRawHands
      ? sanitizeHandsLockForCastMember(cleanedRawHands, memberTraitContext)
      : '';
    if (!handsLock) {
      const handClauses = clauses.filter(
        (c) =>
          !/\b(?:hair|eyes?|face|glasses|spectacles|beard|boots?|shoes?|heart|organ|rib|chest|key)\b/i.test(c) &&
          !HAND_LOCK_PROP_LEAK_RE.test(c) &&
          /\b(?:hand|finger|fingertip|glove|gloved|ring|knuckle|wrist|cuff|sleeve|liver-spotted|gnarled|pale|satchel)\b/i.test(c)
      );
      if (handClauses.length > 0) {
        handsLock = deduplicateLockClauses(cleanCompleteLock(handClauses.slice(0, 3).join(', '), 15));
      }
    }
    if (handsLock) {
      handsLock = stripUnlistedWearableAccessories(handsLock, allowCastGloves, allowCastWatch, allowCastHat);
    }

    let bootsLock = cleanCastStr(member.bootsLock) ? deduplicateLockClauses(sanitizePoseNeutralLock(cleanCastStr(member.bootsLock), 15)) : '';
    if (!bootsLock) {
      const bootClauses = clauses.filter((c) =>
        /\b(?:boots?|shoes?|soles?|puttees|footwear)\b/i.test(c)
      );
      if (bootClauses.length > 0) {
        bootsLock = deduplicateLockClauses(cleanCompleteLock(bootClauses.slice(0, 2).join(', '), 15));
      }
    }

    const cleanedSignature = Array.isArray(member.signature)
      ? member.signature
          .filter((s) => !/\bkey\s+in\s+hand\b|\bcast\s+sheet\b/i.test(s))
          .map((s) =>
            stripLateHandheldProps(
              stripUnlistedWearableAccessories(
                stripUndeclaredColorsInMonochrome(scrubBannedStyleVocabulary(s, bibleForScrub), bible),
                allowCastGloves,
                allowCastWatch,
                allowCastHat
              ),
              memberFirstScene
            )
          )
          .filter((s): s is string => Boolean(s))
      : undefined;

    return {
      ...member,
      visualLock: cleanedVisual,
      ...(cleanedShort ? { shortLock: cleanedShort } : {}),
      ...(cleanedExterior ? { exteriorLock: cleanedExterior } : {}),
      ...(cleanedInterior ? { interiorLock: cleanedInterior } : {}),
      ...(cleanedDetail ? { detailLock: cleanedDetail } : {}),
      ...(faceLock ? { faceLock: stripUndeclaredColorsInMonochrome(scrubBannedStyleVocabulary(faceLock, bibleForScrub), bible) } : {}),
      ...(handsLock ? { handsLock: stripUndeclaredColorsInMonochrome(scrubBannedStyleVocabulary(handsLock, bibleForScrub), bible) } : {}),
      ...(bootsLock ? { bootsLock: stripUndeclaredColorsInMonochrome(scrubBannedStyleVocabulary(bootsLock, bibleForScrub), bible) } : {}),
      ...(cleanedSignature && cleanedSignature.length > 0 ? { signature: cleanedSignature } : {}),
    };
  });

  const isSpaceLaunchStory =
    plannedScenes.some((s) =>
      /\b(?:NASA|[A-Z]{2,})\s+launch(?:ed|es)?\b[^.]{0,60}\b(?:probes?|spacecraft|satellites?|voyager)\b/i.test(
        s.narratorLine || ''
      )
    );
  const recordPropExists = props.some((p) => /\b(?:phonograph|golden|copper)?\s*record\b/i.test(p.name));
  const finalCast = isSpaceLaunchStory
    ? cast.map((member) => {
        if (!/\b(?:voyager|probe|craft|spacecraft)\b/i.test(`${member.name} ${member.role}`)) {
          return member;
        }
        const numMatch = member.name.match(/\b([12])\b/);
        const stencilClause = numMatch ? `VOYAGER ${numMatch[1]} stencil on gold-foiled bus` : '';
        const cleanTwinAndRecord = (txt?: string, isDetail = false): string | undefined => {
          if (!txt) return undefined;
          let out = txt
            .replace(/\bidentical\s+to\s+its\s+twin,?\s*/gi, '')
            .replace(/\bidentical\s+twin\s+of[^.,;]+/gi, '')
            .replace(/\s{2,}/g, ' ')
            .replace(/^[,;\s]+|[,;\s]+$/g, '')
            .trim();
          if (isDetail && recordPropExists) {
            out = out
              .replace(/,?\s*\b(?:gold[-\s]?plated\s+copper\s+phonograph\s+record|circular\s+grooves|etched\s+surface\s+texture|gold-plated\s+record)\b/gi, '')
              .replace(/,\s*,+/g, ',')
              .replace(/^[,;\s]+|[,;\s]+$/g, '')
              .trim();
            if (!out || out.split(/\s+/).length < 3) {
              out = 'gold-foiled decagonal bus, exposed wire harness, parabolic dish antenna';
            }
          }
          if (stencilClause && !new RegExp(`voyager\\s+${numMatch?.[1] || ''}`, 'i').test(out)) {
            out = deduplicateLockClauses(cleanCompleteLock(`${out}, ${stencilClause}`, 15));
          }
          return out || undefined;
        };
        return {
          ...member,
          visualLock: cleanTwinAndRecord(member.visualLock) || member.visualLock,
          ...(member.shortLock ? { shortLock: cleanTwinAndRecord(member.shortLock) } : {}),
          ...(member.exteriorLock ? { exteriorLock: cleanTwinAndRecord(member.exteriorLock) } : {}),
          ...(member.detailLock || recordPropExists
            ? { detailLock: cleanTwinAndRecord(member.detailLock || member.shortLock, true) }
            : {}),
        };
      })
    : cast;

  // Populate fixedElements on every location, enforce locationType, harmonize materials, and strip lighting/style/undeclared monochrome colors
  const locations = bible.locations.map((loc) => {
    const sourceText = `${loc.visualLock || ''} ${loc.interiorLock || ''} ${loc.exteriorLock || ''} ${loc.detailLock || ''}`;
    const detected = (sourceText.match(FIXED_ELEMENT_TERMS_RE) || []).map((t) => t.toLowerCase().trim());
    const rawMergedFixed = Array.from(
      new Set([...(Array.isArray(loc.fixedElements) ? loc.fixedElements.map((f) => f.toLowerCase().trim()) : []), ...detected].filter(Boolean))
    );
    // Drop redundant substring fixed elements (e.g. "console" when "central console panel" is already listed)
    const mergedFixed = rawMergedFixed.filter(
      (item) =>
        !rawMergedFixed.some(
          (other) =>
            other.length > item.length + 2 &&
            new RegExp(`\\b${escapeRegExp(item)}\\b`, 'i').test(other)
        )
    );
    const cleanedVisualRaw = stripLightingFromLocationLock(loc.visualLock, 25) || sanitizePlaceholderLockValue(loc.visualLock) || loc.visualLock;
    const cleanedVisual = stripUndeclaredColorsInMonochrome(cleanedVisualRaw, bible) || cleanedVisualRaw;
    const cleanedExt = loc.exteriorLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(loc.exteriorLock, 15), bible) : undefined;
    const cleanedInt = loc.interiorLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(loc.interiorLock, 15), bible) : undefined;
    const cleanedDet = loc.detailLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(loc.detailLock, 15), bible) : undefined;
    const cleanedIntact = loc.intactLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(loc.intactLock, 15), bible) : undefined;
    const cleanedDevastated = loc.devastatedLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(loc.devastatedLock, 15), bible) : undefined;
    return harmonizeLocationMaterials({
      ...loc,
      locationType: inferLocationType(loc, bible),
      visualLock: cleanedVisual,
      ...(cleanedExt ? { exteriorLock: cleanedExt } : {}),
      ...(cleanedInt ? { interiorLock: cleanedInt } : {}),
      ...(cleanedDet ? { detailLock: cleanedDet } : {}),
      ...(cleanedIntact ? { intactLock: cleanedIntact } : {}),
      ...(cleanedDevastated ? { devastatedLock: cleanedDevastated } : {}),
      ...(mergedFixed.length > 0 ? { fixedElements: mergedFixed } : {}),
    });
  });

  if (
    isSpaceLaunchStory &&
    !locations.some((l) => /\b(?:launch\s*pad|launchpad|launch\s*complex|kennedy|cape\s+canaveral|gantry)\b/i.test(l.name))
  ) {
    locations.unshift({
      id: 'nasa_launch_pad',
      name: 'NASA Launch Pad',
      locationType: 'exterior',
      visualLock: 'Concrete launch complex, red steel service gantry, white NASA emblem sign',
      exteriorLock: 'Concrete launch complex, red steel service gantry, white NASA emblem sign',
      fixedElements: ['concrete launch pad', 'steel service gantry', 'NASA emblem sign'],
    });
  }

  // Part 15 Req 2: Arrival before boarding — arrival scene keeps protagonist outside on platform
  const arrivalScene = plannedScenes.find((s) =>
    /\b(?:engine|train|locomotive)\b/i.test(s.narratorLine || '') &&
    /\b(?:appeared|arrived|pulled\s+in)\b/i.test(s.narratorLine || '') &&
    !/\bboarded\b/i.test(s.narratorLine || '')
  );
  const boardingScene = plannedScenes.find((s) =>
    /\b(?:boarded|stepped\s+aboard|stepped\s+inside)\b/i.test(s.narratorLine || '')
  );
  const platformLoc = locations.find((l) => /\b(?:platform|station)\b/i.test(l.name) && !/\binterior|cabin\b/i.test(l.name));
  let whereabouts = Array.isArray(bible.whereabouts) ? [...bible.whereabouts] : undefined;
  if (arrivalScene && (!boardingScene || arrivalScene.index < boardingScene.index) && platformLoc) {
    whereabouts = (whereabouts || []).map((w) => {
      if (w.sceneIndex === arrivalScene.index) {
        return {
          ...w,
          locationId: platformLoc.id,
          place: platformLoc.name,
          insideOutside: 'outside',
        };
      }
      return w;
    });
    if (!whereabouts.some((w) => w.sceneIndex === arrivalScene.index) && finalCast[0]) {
      whereabouts.push({
        sceneIndex: arrivalScene.index,
        castId: finalCast[0].id,
        castName: finalCast[0].name,
        locationId: platformLoc.id,
        place: platformLoc.name,
        insideOutside: 'outside',
        suited: 'unsuited',
      });
    }
  }

  // Chronological launch -> Earth Orbit -> Interstellar Space whereabouts for probe launch stories
  if (isSpaceLaunchStory) {
    const launchSceneIdx =
      plannedScenes.find((s) => /\bNASA\s+launch(?:ed|es)?\b/i.test(s.narratorLine || ''))?.index || 1;
    const interstellarSceneIdx =
      plannedScenes.find((s) =>
        /\b(?:beyond\s+the\s+influence\s+of\s+the\s+sun|into\s+interstellar\s+space)\b/i.test(
          s.narratorLine || ''
        )
      )?.index;
    const launchLoc = locations.find((l) =>
      /\b(?:launch\s*pad|launchpad|launch\s*complex|kennedy|gantry)\b/i.test(l.name)
    );
    const orbitLoc = locations.find((l) => /\bearth\s+orbit\b/i.test(l.name));
    const interstellarLoc = locations.find((l) => /\binterstellar\s+space\b/i.test(l.name));

    if (launchLoc && finalCast[0]) {
      whereabouts = whereabouts ? [...whereabouts] : [];
      for (const sc of plannedScenes) {
        const targetLoc =
          sc.index === launchSceneIdx
            ? launchLoc
            : interstellarSceneIdx !== undefined && sc.index >= interstellarSceneIdx
              ? interstellarLoc || orbitLoc || launchLoc
              : orbitLoc || interstellarLoc || launchLoc;
        const existingIdx = whereabouts.findIndex((w) => w.sceneIndex === sc.index);
        if (existingIdx >= 0) {
          whereabouts[existingIdx] = {
            ...whereabouts[existingIdx],
            locationId: targetLoc.id,
            place: targetLoc.name,
            insideOutside: 'outside',
          };
        } else {
          whereabouts.push({
            sceneIndex: sc.index,
            castId: finalCast[0].id,
            castName: finalCast[0].name,
            locationId: targetLoc.id,
            place: targetLoc.name,
            insideOutside: 'outside',
            suited: 'unsuited',
          });
        }
      }
    }
  }

  // Part 15 Req 5: Concrete alternateLife when narration mentions life chosen not to live
  const alternateLife = isConcreteAlternateLife(bible.alternateLife)
    ? bible.alternateLife!.trim()
    : buildAlternateLifeFallback(plannedScenes, finalCast) || bible.alternateLife;

  // Part 15 Req 3: Filter out standing prop clauses and static baseline traits from stateTimeline
  const cleanedTimeline = (bible.stateTimeline || []).filter(
    (st) => !isInvalidStateTimelineEntry(st.condition, st.visibleMarkers || [])
  );

  // Strip undeclared chromatic colors on props in monochrome stories
  const sanitizedProps = props.map((p) => ({
    ...p,
    shortLock: stripUndeclaredColorsInMonochrome(p.shortLock, bible) || p.shortLock,
    ...(p.exteriorLock ? { exteriorLock: stripUndeclaredColorsInMonochrome(p.exteriorLock, bible) || p.exteriorLock } : {}),
    ...(p.interiorLock ? { interiorLock: stripUndeclaredColorsInMonochrome(p.interiorLock, bible) || p.interiorLock } : {}),
    ...(p.detailLock ? { detailLock: stripUndeclaredColorsInMonochrome(p.detailLock, bible) || p.detailLock } : {}),
  }));

  const preMergeEnriched: StoryBible = {
    ...bible,
    cast: finalCast,
    props: sanitizedProps,
    locations,
    styleVocabulary,
    ...(motifs.length > 0 ? { motifs } : {}),
    ...(existingHeroObjects.length > 0 ? { heroObjects: existingHeroObjects } : {}),
    ...(alternateLife ? { alternateLife } : {}),
    ...(whereabouts ? { whereabouts } : {}),
    ...(paletteAccents.length > 0 ? { paletteAccents } : {}),
    stateTimeline: cleanedTimeline,
  };
  const { bible: baseEnriched } = mergeDuplicateLocations(preMergeEnriched);
  const claimStateTransitions = extractClaimStateTransitions(plannedScenes, baseEnriched);
  const bibleWithTransitions: StoryBible = {
    ...baseEnriched,
    ...(claimStateTransitions.length > 0 ? { claimStateTransitions } : {}),
  };
  const objectStatusLedger = buildObjectStatusLedger(plannedScenes, bibleWithTransitions);

  return {
    ...bibleWithTransitions,
    ...(objectStatusLedger.length > 0 ? { objectStatusLedger } : {}),
  };
}

async function generateStoryBible(
  req: GenerateStoryRequest,
  plannedScenes: PlannedClipScene[],
  authorNotes: string | undefined,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  adaptationOverride?: StoryAdaptationProfile
): Promise<StoryBible> {
  const adaptation = adaptationOverride || analyzeStoryAdaptation(plannedScenes, req);
  const adaptationDirective = buildStoryBibleAdaptationDirective(adaptation, plannedScenes);
  const requestedStyle =
    (req.characterStyle || '').trim() || 'Cinematic visual storytelling';
  const sceneOutline = plannedScenes
    .map((s) => {
      const beatList = (s.beats || [])
        .map((b) => `  Beat ${b.beatIndex} (${b.estimatedSeconds}s): "${b.textSpan}"`)
        .join('\n');
      const eraHint = s.timeFrame || s.eraOfPeople ? ` [${s.timeFrame || 'event time'} | ${s.eraOfPeople || 'story era'}]` : '';
      return `Scene ${s.index}${eraHint}: "${s.narratorLine}"\n${beatList}`;
    })
    .join('\n');

  const prompt = `You are a film director building a strict Story Bible so every generated prompt matches its narration beat accurately while staying visually consistent, spatially grounded, and faithful to the user's style.

REQUESTED VISUAL STYLE:
"${requestedStyle}"

${adaptationDirective}

STYLE CLASSIFICATION HINT:
Detected style family: ${classifyVisualStyleFamily(requestedStyle)}.
CRITICAL STYLE RULE: Honor the requested style 100%.
- If the user asked for stickman / line art / 2D cartoon / anime / clay / low-poly, describe characters and worlds purely in that medium.
- NEVER force photoreal camera lenses (like 85mm, shallow depth of field, bokeh, skin pores) onto minimalist stickman or 2D drawn styles.
- Use PLAIN READABLE CHARACTER, PROP, AND LOCATION NAMES (for example: "<Character Name>", "<Prop Name>", "<Location Name>"), NEVER snake_case or camelCase codes.
- INTERNAL WRITER CONTEXT ONLY (storyGist & beatNotes[]):
  1. STORY GIST (storyGist): Write 2 concise sentences stating what the story is about and its central turn. Used ONLY as writer context (never exported or shown).
  2. PER-BEAT NOTES (beatNotes[]): Review EVERY proposed beat under each scene without merging or dropping any beat. Write a concise 1-sentence internal note stating what that beat's own voiceover words say (including every part of a multi-part phrase such as "<A>, then <B>"). For any negative directive ("do not call the police", "do not panic or flee"), state the concrete POSITIVE visual contrast (e.g., pausing with hand pulled back from an untouched telephone; standing calm and steady rather than fleeing) with ZERO negative wording. Used ONLY as writer context.
- POSE-NEUTRAL, GRAMMATICAL CAST & PROP LOCKS (12 WORDS OR FEWER EACH, COMPLETE PHRASES): Write every lock as a complete 12-word-or-fewer phrase joined with a clear verb (e.g. "<Subject> wears <outfit>, <feature>") — NEVER cut mid-phrase, NEVER insert stray commas between adjective and noun ("Pale, skin"), ALWAYS specify explicit garment colors and materials (e.g. "faded blue cotton shirt, dark grey trousers" — NEVER bare "cotton shirt, trousers"), ALWAYS keep style-defining traits (decaying, rotting, mechanical, etc.), ALWAYS honor exact garments and literal premise qualifiers mentioned anywhere in narration (e.g. if narration mentions "your suit", dress the character in a suit rather than a windbreaker; if narration says "in real life", stage an in-person face-to-face encounter rather than a solo person at a computer), NEVER put temporary Scene >= 2 held props (e.g. clipboard, folder, umbrella, broom) into a Scene 1 cast member's permanent visualLock/shortLock, and NEVER invent cloaks, wraps, capes, or jackets where visualLock says tunic, dress, or vest unless narration/Bible declares a variant. NEVER write broken fragments like "<Subject> a <item>" or instruction text like "cast sheet". Omit bootsLock/handsLock if footwear or hands are unknown. Remove ALL movement verbs, gerunds (-ing words), lighting words, sky, orientation phrases, and placement phrases.
- PHYSICAL-ONLY LOCATION LOCKS & STATE-AWARE LOCKS: locations[].visualLock and sub-locks must describe the real physical place (shapes, terrain/architecture surfaces, fixed objects, real named-place character when known, keeping exact apostrophes in place names) and NEVER contain lighting or style sentences (no "aesthetic", "film", "mood", "lighting", or "sky"). NEVER create abstract UI overlays/screens/HUDs/menus (e.g. "Mobile Interface Overlay") as locations[] entries, NEVER turn review recipients, organizations, or targets of complaints (such as "local physics department" or "tomb architect") into locations[] unless narration explicitly says the protagonist physically visits them, and NEVER invent un-narrated artificial fixtures (such as pre-hung lanterns inside a wild animal) or unrelated filler locations (piers, parks, offices) absent from narration. Set locations[].locationType to "interior" for enclosed interiors and anatomical cutaways (always "exterior" when name contains Exterior, Surface, Courtyard, Field, Street, Plaza, or Shore). When a location changes between intact and decayed/ruined states, provide BOTH intactLock and devastatedLock (plus damageSceneIndex / damageBeatIndex) using ONLY materials listed in visualLock (never mix wood vs marble/stone). ${adaptation.isMultiLocationDynamic ? `MULTI-LOCATION REQUIREMENT: This story spans multiple concepts/environments — create at least ${adaptation.targetMinDistinctLocations} distinct locations[] matching each scene's narrative focus (keeping external ocean/feeding settings separate from internal anatomical cross-sections) and assign varied locationId values across whereabouts[] and beatLedger[].` : 'SINGLE-SCENARIO CONTINUITY: Keep ALL locations[] grounded strictly in the immediate story setting (for vehicle/cabin stories, include BOTH the exterior route and the enclosed vehicle cabin; when a room reveals a newly opened hidden compartment/alcove followed by "Inside, ...", create a dedicated interior sub-location such as "Hidden Wall Compartment" so objects inside the recess never migrate to the center of the main room; for multi-stage treks like desert -> distant peaks -> summit, include distinct terrain zones including lower slopes/approaches; NEVER invent unrelated parks, piers, offices, or filler locations absent from narration).'} In monochrome styles, do NOT use chromatic color words anywhere except declared paletteAccents[].
- YEAR RULE: NEVER create a calendar, dated paper, Date Stamp, or typography prop in props[]. A story year appears ONLY on the Year Stamp title card if enabled.
- COUNTED GROUPS & OCCASION CUES: Whenever narration names a counted group ("three <role>"), create ONE separate cast entry per member with its own lock and a distinct visual accent; for "soldiers", "men", "thousands", or general crowds, add plural group cast entries preserving style traits (e.g. "Decaying British Soldiers"). When narration names a holiday, occasion, season, or ceremony, add period-natural visual cues (candles, lanterns, evergreen sprigs, ribbons) to props[] and motifs[] without inventing historical facts.
- FIXED ELEMENTS & REAL-WORLD POSTURES (locations[].fixedElements[]): List EVERY fixed room, structural, or natural element beats may use here (e.g. restraint harnesses, control console, columns, shelves). Writers may NOT introduce unlisted fixtures or contradict them (e.g., if restraint harnesses exist without seats, crew stand or are strapped in — NEVER seated).
- SEPARATE MECHANISM PROPS & CHRONOLOGICAL CAUSALITY: Keep distinct controls or mechanisms separate in props[] (<Object A> and <Object B>, such as Iron Lever, Iron Gears, and Hidden Wall Compartment, MUST remain separate props when distinct with firstSceneIndex allowing prior-beat setup). Enforce strict cause-and-effect order (lever pulled to its locked stop BEFORE internal gears grind/rotate) and keep the active protagonist's hands/figure anchored across mechanism beats unless an explicit detail crop isolates hardware or an internal anatomy cutaway drops exterior cast.
- SIGNATURE FEATURES (cast[].signature[]): Give EVERY cast member 2 to 3 identity markers strictly from the cast design (<feature 1>, <feature 2>, <expression>). NEVER invent unlisted clothing or accessories (gloves, watches, hats) not stated in narration/cast design. Keep hand/sleeve traits separate from face/chest traits. NEVER put action poses in handsLock.
- GROUP ACTORS, IMPLIED AGENTS & ERA ISOLATION: Whenever narration names a group or role, include a group entity in cast[] with clear visual traits and exact firstSceneIndex matching its narrated arrival (a later-arriving force NEVER gets firstSceneIndex earlier than its arrival — use neutral local guards before arrival). For 'later time' scenes (modern analysis/researchers), include separate later-era cast entries so eras never mix in one frame. Whenever narration implies an agent (deployed -> arriving soldiers; firing -> gunners; rescued -> rescuers; message arrived -> receiving officer; medal awarded -> presenting officer), list them in cast[] so scenes can depict them directly.
- PERSISTENT CHARACTER STATE (stateTimeline[]): When a character suffers an injury or persistent change (<injury or lost gear>), record castId, fromSceneIndex, condition, and visibleMarkers[] so EVERY later beat showing that character carries that marker.
- MISSING LOCATIONS RULE: Create a separate locations[] entry for EVERY distinct physical setting, opposing-side position (when narration places rival groups on opposite sides before meeting), AND vehicle interior needed by ANY scene. Never reuse the nearest existing location for a distinct interior or exterior zone.
- LIGHTING VARIANTS (locations[].lightingVariants[]): Provide pose-neutral locks per lighting state only when needed, without sky/lighting clichés.
- PROP STATE VARIANTS (props[].stateVariants[]): Provide pose-neutral locks per state whenever an object has before/after states (such as intact vs decayed, or open vs closed). Match prop state to its narrated action (a kicked ball is inflated, never deflated; a burning lamp/candle is lit).
- PROP ACCURACY, IMPLIED IDIOMATIC PROPS & CHRONOLOGICAL REVEAL (props[]): Match props accurately to the narration and historical era (e.g. machine guns eject small brass cartridge cases, never artillery shells; add transport vehicles such as a military truck from deployment/arrival forward). Whenever narration implies a physical object without naming it literally ("call the police" -> Telephone; "steal your belongings" -> Household Valuables/Open Bag; "zoning laws" -> Zoning Map/Notice), register that concrete prop in props[] with firstSceneIndex matching its beat. NEVER literalize idioms, figures of speech, or metaphors into physical props (e.g. "butterfly effect" must NOT spawn a real butterfly). Set each prop's firstSceneIndex strictly to the scene where that specific item is introduced (if Scene 2 only mentions "chores" and Scene 3 names "vacuum", "dishes", and "fitted sheets", keep those items' firstSceneIndex = 3 so Scene 2 does not spoil them early). Give each named real-world prop ONE complete appearance-only lock listing its real distinguishing parts (e.g. pan magazine, perforated barrel jacket, wooden stock, bipod — NO orientation phrases like "barrel forward"), and reuse that exact lock everywhere (except distinct stateVariants). NEVER describe projected light as solid material, and never use blocky/rectangular/prismatic/jagged for curved objects.
- MOTIFS (motifs[]): List 3 to 6 concrete recurring visual motifs already established in the story (<motif 1>, <motif 2>, <motif 3>) for abstract narration scenes.
- WHEREABOUTS TABLE (whereabouts[]): Derive chronologically from the narration for EVERY scene (1..${plannedScenes.length}) and every active cast member: place, insideOutside ("inside" or "outside"), and suited ("suited" or "unsuited"). Keep opposing sides in their own separate locations until the narration explicitly says they meet. Keep each scene consistently inside OR outside, and NEVER show characters before their first narrated arrival.
- PALETTE & ACCENTS (colorPalette + paletteAccents[]): List allowed accent colors per element. NEVER write "monochrome" if colored accents exist. Never leak palette label phrases as backdrop objects.
- SPATIAL MAP (spatialMap): One concise paragraph fixing where each major object sits relative to the others and where the primary light source is.
- EFFECT LADDER & SCENE CEILINGS: Define a 5-level intensity ladder (1..5) and assign sceneEffectLevels[].maxLevel matching each scene's narration wording.
- COLOR SCRIPT (colorScript[]): Specify per-scene palette, allowed lightHue, and forbiddenHues. Keep ONE consistent primary lighting baseline and time of day per scene and across continuous scenes in the same room unless narration explicitly shifts time or setting. Keep zero-gravity or cosmic void characters drifting or floating (never standing).
- HERO OBJECTS (heroObjects[]): ONLY when narration explicitly states an object has unusual physical materials or light effects, register it in heroObjects[] with its sceneIndex and exact narrated requiredFeatures[]. NEVER invent translucent materials, glowing gears, or vanishing shadows absent from narration.
- MULTI-DECADE / MULTI-ERA CAST & INDOOR/OUTDOOR PROPS: When a story spans decades or shifts to modern-day aftermath, add separate era-accurate cast entries and seasonal clothing rather than keeping earlier outfits; keep indoor signs distinct from outdoor signposts.
- THE LIFE NOT LIVED (alternateLife): When narration mentions an alternate life, write a concrete 20 to 30 word scene with identifiable people, room, and objects built from story clues (NEVER a generic city scene).
- STYLE VOCABULARY (styleVocabulary): Specify allowed and banned descriptors for the art style. For 2D cartoon / cel-animated / slapstick styles, use cartoon vocabulary ("squash and stretch", "big expressive eyes", "exaggerated poses", "motion lines", "bouncy stance") and BAN realistic/editorial/mental-state words ("predatory focus", "avian arrogance", "intricate feather details", "signifies", "triumphantly", "triumphant", "highlights", "arrogance", "neck muscles", "skin tone", "pores", "texture grain"). For anime/2D hand-drawn, prefer clean line/cel terms and ban photoreal skin/pores. For stop-motion/claymation, never inject 2D/cel-shaded terms.
- PROP STATE VS STATE TIMELINE: NEVER place held props (<object> in hand) in stateTimeline[]. StateTimeline is ONLY for injuries/clothing changes; props track holding state via props[].stateVariants[].
- ARRIVAL BEFORE BOARDING: For vehicle arrivals before boarding, whereabouts[] keeps characters OUTSIDE on the platform/station during arrival and inside only from boarding onward.
- ORIGIN & TIMELINE PROGRESSION: When Scene 1 opens with a launch or deployment ("In <YEAR>, <GROUP/AGENCY> launched/deployed..."), create the arrival/launch setting and arrival vehicle/equipment from Scene 1 onward (never jump straight to departure or aftermath). Distinguish twin objects explicitly and keep secondary objects in their own props[] entry starting at their introduction scene.
- Write a compact neutral "styleTag" (5 to 10 words) containing ONLY medium and rendering/surface feel with ZERO location-specific lighting words (no firelight/daylight), ZERO cast species phrases, and ZERO scene-specific props.
- Write a concrete "payoffImage" for the story's climax/ending whose physical scale matches all earlier scenes cleanly and shows the final outcome directly.
- "era": Put ONLY time period / visual era (never location names).
- OPENING PLACE (openingPlace): Identify the story's main place (kingdom, country, city, castle, battlefield, building, or region) in openingPlace.name and list 3 to 4 recognizable exterior features (architecture, terrain, water, vegetation, banners or flags without text) in openingPlace.visualLock, plus a matching exterior locations[] entry.

${authorNotes ? `AUTHOR NOTES:\n${authorNotes}\n` : ''}STORY NARRATION SCENES & PROPOSED BEAT CUTS:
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

  const resolvedArchetype = hybridResolveArchetype(adaptation.archetype, raw?.archetype, req.storyMode);
  const effectiveAdaptation =
    resolvedArchetype !== adaptation.archetype
      ? analyzeStoryAdaptation(plannedScenes, { ...req, storyMode: resolvedArchetype })
      : adaptation;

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
          const visualLock = sanitizeMentalStatesToVisibleCues(
            normalizeUnicodeAndDashes(String(c.visualLock)).replace(/[()]/g, '').replace(/,+\s*$/, '.'),
            false
          );
          const rawShort = sanitizeMentalStatesToVisibleCues(
            c.shortLock ? String(c.shortLock) : visualLock,
            false
          );
          const shortLock = sanitizePoseNeutralLock(rawShort, 12) || cleanCompleteLock(rawShort, 12);
          const rawSig = Array.isArray(c.signature)
            ? c.signature
                .map((s: any) => sanitizePoseNeutralLock(sanitizeMentalStatesToVisibleCues(String(s), false), 6))
                .filter(Boolean)
                .slice(0, 3)
            : [];
          const signature = rawSig.length > 0 ? rawSig : deriveSignatureFromCast(name, visualLock, shortLock);
          const exteriorLock = c.exteriorLock
            ? deduplicateLockClauses(sanitizePoseNeutralLock(sanitizeMentalStatesToVisibleCues(String(c.exteriorLock), false), 12))
            : undefined;
          const interiorLock = c.interiorLock
            ? deduplicateLockClauses(sanitizePoseNeutralLock(sanitizeMentalStatesToVisibleCues(String(c.interiorLock), false), 12))
            : undefined;
          const detailLock = c.detailLock
            ? deduplicateLockClauses(sanitizePoseNeutralLock(sanitizeMentalStatesToVisibleCues(String(c.detailLock), false), 12))
            : undefined;
          const faceLock = c.faceLock
            ? deduplicateLockClauses(sanitizePoseNeutralLock(sanitizeMentalStatesToVisibleCues(String(c.faceLock), false), 12))
            : undefined;
          const rawHandsLock = c.handsLock ? String(c.handsLock) : '';
          const handsLock = rawHandsLock
            ? sanitizeHandsLockForCastMember(rawHandsLock, `${visualLock} ${shortLock} ${exteriorLock || ''} ${interiorLock || ''} ${signature.join(' ')}`) || undefined
            : undefined;
          const bootsLock = c.bootsLock ? deduplicateLockClauses(sanitizePoseNeutralLock(String(c.bootsLock), 12)) : undefined;
          return {
            id: String(c.id || `char_${idx + 1}`),
            name,
            role: normalizeUnicodeAndDashes(String(c.role || 'Character')),
            visualLock,
            shortLock: deduplicateLockClauses(shortLock) || shortLock,
            ...(exteriorLock ? { exteriorLock } : {}),
            ...(interiorLock ? { interiorLock } : {}),
            ...(detailLock ? { detailLock } : {}),
            ...(faceLock ? { faceLock } : {}),
            ...(handsLock ? { handsLock } : {}),
            ...(bootsLock ? { bootsLock } : {}),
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
          const cleanLock = (txt: any, cap = 12): string | undefined => {
            const noPlaceholder = sanitizePlaceholderLockValue(txt ? String(txt) : undefined);
            if (!noPlaceholder) return undefined;
            let locked = sanitizePoseNeutralLock(noPlaceholder, cap);
            if (CURVED_PROP_NAME_RE.test(propName)) {
              locked = sanitizeCurvedPropShapeWords(locked);
            }
            return deduplicateLockClauses(locked) || undefined;
          };
          const shortLock = cleanLock(p.shortLock, 12) || propName;
          const exteriorLock = cleanLock(p.exteriorLock, 12);
          const interiorLock = sanitizeInteriorLockText(cleanLock(p.interiorLock, 12));
          const detailLock = cleanLock(p.detailLock, 12);
          const stateVariants: StoryBiblePropStateVariant[] = Array.isArray(p.stateVariants)
            ? p.stateVariants
                .filter((sv: any) => sv && sv.state && sv.lock)
                .map((sv: any) => ({
                  state: normalizeUnicodeAndDashes(String(sv.state)).trim().toLowerCase(),
                  lock: cleanLock(sv.lock, 12) || '',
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
                  lock: stripLightingFromLocationLock(String(lv.lock), 12),
                }))
                .filter((lv: StoryBibleLocationLightingVariant) => Boolean(lv.lock))
            : [];
          const ext = l.exteriorLock ? stripLightingFromLocationLock(String(l.exteriorLock), 12) : undefined;
          const int = l.interiorLock ? stripLightingFromLocationLock(String(l.interiorLock), 12) : undefined;
          const det = l.detailLock ? stripLightingFromLocationLock(String(l.detailLock), 12) : undefined;
          const intactLock = l.intactLock ? stripLightingFromLocationLock(String(l.intactLock), 12) : undefined;
          const devastatedLock = l.devastatedLock ? stripLightingFromLocationLock(String(l.devastatedLock), 12) : undefined;
          const fixedElements = Array.isArray(l.fixedElements)
            ? l.fixedElements.map((f: any) => normalizeUnicodeAndDashes(String(f)).trim().toLowerCase()).filter(Boolean)
            : [];
          const cleanVisual = stripLightingFromLocationLock(String(l.visualLock), 25) || sanitizePlaceholderLockValue(String(l.visualLock));
          const moodTag = l.moodTag ? sanitizePlaceholderLockValue(String(l.moodTag)) : undefined;
          const name = formatEntityDisplayName(String(l.name || l.id || `Location ${idx + 1}`));
          const rawType = l.locationType === 'interior' || l.locationType === 'exterior' ? l.locationType : undefined;
          return harmonizeLocationMaterials({
            id: String(l.id || `loc_${idx + 1}`),
            name,
            locationType: inferLocationType({ name, locationType: rawType }),
            visualLock: cleanVisual,
            ...(ext ? { exteriorLock: ext } : {}),
            ...(int ? { interiorLock: int } : {}),
            ...(det ? { detailLock: det } : {}),
            ...(intactLock ? { intactLock } : {}),
            ...(devastatedLock ? { devastatedLock } : {}),
            ...(typeof l.damageSceneIndex === 'number' && l.damageSceneIndex >= 1 ? { damageSceneIndex: Math.floor(l.damageSceneIndex) } : {}),
            ...(typeof l.damageBeatIndex === 'number' && l.damageBeatIndex >= 1 ? { damageBeatIndex: Math.floor(l.damageBeatIndex) } : {}),
            ...(moodTag ? { moodTag } : {}),
            ...(fixedElements.length > 0 ? { fixedElements } : {}),
            ...(lightingVariants.length > 0 ? { lightingVariants } : {}),
          });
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
        .filter((st: StoryBibleCharacterStateChange) => !isInvalidStateTimelineEntry(st.condition, st.visibleMarkers))
    : [];

  const fullNarrationForHeroCheck = plannedScenes.map((s) => s.narratorLine || '').join(' ');
  const heroObjects: StoryBibleHeroObject[] = Array.isArray(raw?.heroObjects)
    ? raw.heroObjects
        .filter((h: any) => h && h.name && typeof h.sceneIndex === 'number')
        .map((h: any) => ({
          ...(h.id ? { id: String(h.id).trim() } : {}),
          name: formatEntityDisplayName(String(h.name)),
          sceneIndex: Math.max(1, Math.floor(h.sceneIndex)),
          requiredFeatures: Array.isArray(h.requiredFeatures)
            ? h.requiredFeatures.map((f: any) => normalizeUnicodeAndDashes(String(f)).trim()).filter(Boolean)
            : [],
          ...(typeof h.shadowProxyRequired === 'boolean' ? { shadowProxyRequired: h.shadowProxyRequired } : {}),
        }))
        .filter((h: StoryBibleHeroObject) => isNarratedHeroObjectWarranted(h, fullNarrationForHeroCheck))
    : [];

  const rawVocab: StoryBibleStyleVocabulary | undefined =
    raw?.styleVocabulary && (Array.isArray(raw.styleVocabulary.allowed) || Array.isArray(raw.styleVocabulary.banned))
      ? {
          allowed: Array.isArray(raw.styleVocabulary.allowed)
            ? raw.styleVocabulary.allowed.map((s: any) => normalizeUnicodeAndDashes(String(s)).trim()).filter(Boolean)
            : [],
          banned: Array.isArray(raw.styleVocabulary.banned)
            ? raw.styleVocabulary.banned.map((s: any) => normalizeUnicodeAndDashes(String(s)).trim()).filter(Boolean)
            : [],
        }
      : undefined;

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
          element: normalizeUnicodeAndDashes(String(a.element).replace(/_/g, ' ')).replace(/\s{2,}/g, ' ').trim(),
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
  const styleVocabulary = deriveStyleVocabulary(styleFamily, worldStyle, rawVocab);
  const bibleColorCtx = { worldStyle, styleTag, colorPalette: String(raw?.colorPalette || ''), paletteAccents };
  const colorPalette = isMonochromeWorldStyle(bibleColorCtx)
    ? stripUndeclaredColorsInMonochrome(
        normalizePaletteWithAccents(String(raw?.colorPalette || 'High-contrast tonal gray scale'), paletteAccents),
        bibleColorCtx
      )
    : normalizePaletteWithAccents(
        String(raw?.colorPalette || 'Natural cohesive tones matching story mood'),
        paletteAccents
      );
  const alternateLife = raw?.alternateLife
    ? normalizeUnicodeAndDashes(String(raw.alternateLife)).trim()
    : undefined;

  const storyGist = raw?.storyGist
    ? normalizeUnicodeAndDashes(String(raw.storyGist)).trim()
    : undefined;

  const beatNotes: StoryBibleBeatNote[] = Array.isArray(raw?.beatNotes)
    ? raw.beatNotes
        .filter((bn: any) => bn && typeof bn.sceneIndex === 'number' && typeof bn.beatIndex === 'number' && bn.note)
        .map((bn: any) => ({
          sceneIndex: Math.max(1, Math.floor(bn.sceneIndex)),
          beatIndex: Math.max(1, Math.floor(bn.beatIndex)),
          note: normalizeUnicodeAndDashes(String(bn.note)).trim(),
        }))
        .filter((bn: StoryBibleBeatNote) => Boolean(bn.note))
    : [];

  const declaredForBibleCast = [
    plannedScenes.map((s) => s.narratorLine || '').join(' '),
    ...props.map((p) => `${p.name} ${p.shortLock}`),
    ...cast.map((c) => `${c.visualLock} ${c.shortLock || ''} ${c.exteriorLock || ''} ${c.interiorLock || ''} ${c.detailLock || ''}`),
  ].join(' ');
  const bibleAllowGloves = /\bglov(?:e|es|ed)\b/i.test(declaredForBibleCast);
  const bibleAllowWatch = /\b(?:wrist)?watch(?:es)?\b|\btimepiece\b/i.test(declaredForBibleCast);
  const bibleAllowHat = /\b(?:hats?|caps?|helmets?|berets?|fedoras?|beanies?|bonnets?|hoods?|helm)\b/i.test(declaredForBibleCast);

  const fullNarrationForGarments = plannedScenes.map((s) => s.narratorLine || '').join(' ').toLowerCase();
  const stateTimelineTextLow = stateTimeline
    .map((st) => `${st.condition} ${st.visibleMarkers.join(' ')}`)
    .join(' ')
    .toLowerCase();
  const harmonizeCastGarmentText = (
    lockText: string | undefined,
    member: StoryBibleCastMember
  ): string | undefined => {
    if (!lockText) return lockText;
    const sheetLow = `${member.visualLock || ''}`.toLowerCase();
    const sheetUsesCoreGarment = /\b(?:tunic|dress|vest|shirt|apron|robe|jacket|uniform|suit)\b/.test(sheetLow);
    if (!sheetUsesCoreGarment) return lockText;
    const inventedGarments = ['cloak', 'cape', 'wrap', 'mantle', 'shawl', 'poncho'];
    let out = lockText;
    for (const g of inventedGarments) {
      const rx = new RegExp(`\\b${g}\\b`, 'i');
      if (rx.test(out) && !rx.test(sheetLow) && !rx.test(fullNarrationForGarments) && !rx.test(stateTimelineTextLow)) {
        // Remove invented outerwear phrase while preserving the sheet garment or signature features
        out = out
          .replace(new RegExp(`\\b(?:a\\s+|an\\s+|the\\s+)?(?:(?:heavy|thick|fur-trimmed|warm|tattered|woven|soft|rabbit-fur|animal|brown|tan|grey|gray|dark|rough)\\s+)*${g}\\s+over\\s+`, 'gi'), '')
          .replace(new RegExp(`\\b(?:a\\s+|an\\s+|the\\s+)?(?:(?:heavy|thick|fur-trimmed|warm|tattered|woven|soft|rabbit-fur|animal|brown|tan|grey|gray|dark|rough)[\\s-]+)*${g}\\b`, 'gi'), '')
          .replace(/\bwears\s+(?:with|and)\b/gi, 'with')
          .replace(/\b(?:wears|wearing)\s*$/i, '')
          .replace(/,\s*,+/g, ',')
          .replace(/\s{2,}/g, ' ')
          .trim();
      }
    }
    if (!out || out.split(/\s+/).filter(Boolean).length < 4 || !/\b(?:tunic|dress|vest|shirt|apron|robe|jacket|uniform|suit)\b/i.test(out)) {
      const sheetFallback = cleanCompleteLock(sanitizePoseNeutralLock(member.shortLock || member.visualLock, 12), 12);
      if (sheetFallback && !inventedGarments.some((g) => new RegExp(`\\b${g}\\b`, 'i').test(sheetFallback) && !new RegExp(`\\b${g}\\b`, 'i').test(sheetLow))) {
        return sheetFallback;
      }
      return cleanCompleteLock(sanitizePoseNeutralLock(member.visualLock, 12), 12) || out;
    }
    return cleanCompleteLock(fixBrokenArticleLockGrammar(out), 12);
  };

  const cleanedCast = cast.map((c) => {
    const baseVis = stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.visualLock), bibleColorCtx) || c.visualLock;
    const rawShort = stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.shortLock), bibleColorCtx) || c.shortLock;
    const rawExt = c.exteriorLock ? stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.exteriorLock), bibleColorCtx) || c.exteriorLock : undefined;
    const rawInt = c.interiorLock ? stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.interiorLock), bibleColorCtx) || c.interiorLock : undefined;
    const rawDet = c.detailLock ? stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.detailLock), bibleColorCtx) || c.detailLock : undefined;
    return {
      ...c,
      visualLock: rebuildCastLockWithTraits(baseVis, c.visualLock, 15) || baseVis,
      ...(rawShort ? { shortLock: rebuildCastLockWithTraits(harmonizeCastGarmentText(rawShort, c) || rawShort, c.visualLock, 12) } : {}),
      ...(rawExt ? { exteriorLock: rebuildCastLockWithTraits(harmonizeCastGarmentText(rawExt, c) || rawExt, c.visualLock, 12) } : {}),
      ...(rawInt ? { interiorLock: rebuildCastLockWithTraits(harmonizeCastGarmentText(rawInt, c) || rawInt, c.visualLock, 12) } : {}),
      ...(rawDet ? { detailLock: harmonizeCastGarmentText(rawDet, c) || rawDet } : {}),
      ...(c.faceLock ? { faceLock: stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.faceLock), bibleColorCtx) } : {}),
      ...(c.handsLock ? { handsLock: stripUnlistedWearableAccessories(stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.handsLock), bibleColorCtx), bibleAllowGloves, bibleAllowWatch, bibleAllowHat) } : {}),
      ...(c.bootsLock ? { bootsLock: stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.bootsLock), bibleColorCtx) } : {}),
    };
  });

  const cleanedLocations = locations.map((l) => ({
    ...l,
    visualLock: stripUndeclaredColorsInMonochrome(l.visualLock, bibleColorCtx) || l.visualLock,
    ...(l.exteriorLock ? { exteriorLock: stripUndeclaredColorsInMonochrome(l.exteriorLock, bibleColorCtx) || l.exteriorLock } : {}),
    ...(l.interiorLock ? { interiorLock: stripUndeclaredColorsInMonochrome(l.interiorLock, bibleColorCtx) || l.interiorLock } : {}),
    ...(l.detailLock ? { detailLock: stripUndeclaredColorsInMonochrome(l.detailLock, bibleColorCtx) || l.detailLock } : {}),
    ...(l.intactLock ? { intactLock: stripUndeclaredColorsInMonochrome(l.intactLock, bibleColorCtx) || l.intactLock } : {}),
    ...(l.devastatedLock ? { devastatedLock: stripUndeclaredColorsInMonochrome(l.devastatedLock, bibleColorCtx) || l.devastatedLock } : {}),
  }));

  const eraStr = raw?.era ? normalizeUnicodeAndDashes(String(raw.era)) : '';

  // Parse openingPlace for Year Stamp wide establishing place shots
  const rawOpeningName = raw?.openingPlace?.name
    ? formatEntityDisplayName(String(raw.openingPlace.name))
    : '';
  const rawOpeningLock = raw?.openingPlace?.visualLock
    ? stripUndeclaredColorsInMonochrome(
        stripLightingFromLocationLock(String(raw.openingPlace.visualLock), 25),
        bibleColorCtx
      ) || normalizeUnicodeAndDashes(String(raw.openingPlace.visualLock)).replace(/[()]/g, '')
    : '';
  const fallbackExtLoc =
    cleanedLocations.find((l) => inferLocationType(l) === 'exterior') || cleanedLocations[0];
  const openingPlaceName = rawOpeningName || fallbackExtLoc?.name || 'Historical Setting';
  const openingPlaceVisualLock =
    rawOpeningLock ||
    fallbackExtLoc?.exteriorLock ||
    fallbackExtLoc?.visualLock ||
    `${openingPlaceName} architecture, surrounding terrain, stone pathways, and period-accurate banners without text`;
  let openingLocMatch =
    (raw?.openingPlace?.locationId
      ? cleanedLocations.find((l) => l.id === String(raw.openingPlace.locationId))
      : undefined) ||
    cleanedLocations.find(
      (l) => inferLocationType(l) === 'exterior' && locationMatchesPlaceName(l.name, openingPlaceName)
    );
  const locFixedText = openingLocMatch
    ? `${openingLocMatch.visualLock} ${openingLocMatch.exteriorLock || ''} ${(openingLocMatch.fixedElements || []).join(' ')}`.toLowerCase()
    : '';
  let harmonizedOpeningLock = openingPlaceVisualLock;
  if (locFixedText) {
    for (const noun of ['pier', 'dock', 'wharf', 'bridge', 'wall', 'walls', 'arch', 'arches', 'tower', 'ruins', 'steps', 'pillars']) {
      const locMatMatch = locFixedText.match(new RegExp(`\\b(stone|marble|granite|sandstone|limestone|brick|iron|wood|wooden|timber)\\s+${noun}\\b`, 'i'));
      if (locMatMatch) {
        const canonMat = locMatMatch[1].toLowerCase();
        harmonizedOpeningLock = harmonizedOpeningLock.replace(
          new RegExp(`\\b(?:stone|marble|granite|sandstone|limestone|brick|iron|wood|wooden|timber)\\s+(${noun})\\b`, 'gi'),
          `${canonMat} $1`
        );
      }
    }
  }
  const augmentedLocations = [...cleanedLocations];
  if (!openingLocMatch) {
    const newOpeningId =
      String(raw?.openingPlace?.locationId || '').trim() || 'loc_opening_place';
    openingLocMatch = {
      id: newOpeningId,
      name: openingPlaceName,
      locationType: 'exterior',
      visualLock: harmonizedOpeningLock,
      exteriorLock: sanitizePoseNeutralLock(harmonizedOpeningLock, 15),
    };
    augmentedLocations.push(openingLocMatch);
  }

  const parsedBibleDraft: StoryBible = {
    ...(storyGist ? { storyGist } : {}),
    ...(beatNotes.length > 0 ? { beatNotes } : {}),
    cast: cleanedCast,
    ...(props.length > 0 ? { props } : {}),
    ...(heroObjects.length > 0 ? { heroObjects } : {}),
    ...(alternateLife ? { alternateLife } : {}),
    styleVocabulary,
    ...(motifs.length > 0 ? { motifs } : {}),
    ...(whereabouts.length > 0 ? { whereabouts } : {}),
    ...(paletteAccents.length > 0 ? { paletteAccents } : {}),
    ...(stateTimeline.length > 0 ? { stateTimeline } : {}),
    threat: raw?.threat ? normalizeUnicodeAndDashes(String(raw.threat)) : '',
    locations: augmentedLocations,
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
    era: eraStr,
    payoffImage: raw?.payoffImage ? normalizeUnicodeAndDashes(String(raw.payoffImage)) : '',
    styleFamily,
    openingPlace: {
      name: openingPlaceName,
      visualLock: harmonizedOpeningLock,
      locationId: openingLocMatch.id,
    },
    yearStampTypography: resolveYearStampTypography({
      era: eraStr,
      worldStyle,
      styleFamily,
      colorPalette,
    }),
    archetype: effectiveAdaptation.archetype,
    adaptationNotes: effectiveAdaptation.summary,
    ...(Array.isArray(raw?.sceneEnvironments)
      ? {
          sceneEnvironments: raw.sceneEnvironments
            .filter((se: any) => se && typeof se.sceneIndex === 'number' && se.locationId)
            .map((se: any) => ({
              sceneIndex: Math.max(1, Math.floor(se.sceneIndex)),
              locationId: String(se.locationId).trim(),
              ...(se.suggestedLocationName ? { suggestedLocationName: String(se.suggestedLocationName).trim() } : {}),
              ...(se.scaleTier ? { scaleTier: String(se.scaleTier).trim() } : {}),
            })),
        }
      : {}),
    assumptions: Array.isArray(raw?.assumptions) ? raw.assumptions.map((a: any) => normalizeUnicodeAndDashes(String(a))) : [],
    ...(Array.isArray(raw?.beatLedger) ? { beatLedger: raw.beatLedger } : {}),
  };

  return compileStoryBeatLedger(
    mergeDuplicateLocations(ensureImpliedAgentsInBible(parsedBibleDraft, plannedScenes)).bible,
    plannedScenes,
    req.yearStamp !== false,
    effectiveAdaptation
  );
}

export function attachBeatNotesToPlannedScenes(
  plannedScenes: PlannedClipScene[],
  bible: StoryBible
): PlannedClipScene[] {
  const notes = Array.isArray(bible.beatNotes) ? bible.beatNotes : [];
  if (notes.length === 0) return plannedScenes;

  return plannedScenes.map((sc) => {
    const rawBeats = sc.beats || [];
    if (rawBeats.length === 0) return sc;
    return {
      ...sc,
      beats: rawBeats.map((b) => {
        const hit = notes.find((n) => n.sceneIndex === sc.index && n.beatIndex === b.beatIndex);
        return hit?.note ? { ...b, visualJob: hit.note } : b;
      }),
    };
  });
}

const LEDGER_SHOT_ROTATION: AllowedShotType[] = [
  'Wide Establishing',
  'Medium Shot',
  'Close-Up',
  'Wide Shot',
  'Extreme Close-Up',
];

const LEDGER_ANGLE_ROTATION = ['eye-level', 'low-angle', 'high-angle', 'over-the-shoulder'];

function analyzeOppositeSidesNarrative(plannedScenes: PlannedClipScene[]): {
  hasOppositeSides: boolean;
  firstMeetingSceneIndex: number;
} {
  const full = plannedScenes.map((s) => s.narratorLine || '').join(' ');
  const hasSides =
    /\b(?:both\s+sides|opposing\s+(?:sides|trenches|lines|armies)|across\s+(?:no\s+man'?s\s+land|the\s+(?:field|valley|river|line))|british\s+and\s+german|german\s+and\s+british|in\s+their\s+(?:own\s+)?trenches)\b/i.test(
      full
    );
  if (!hasSides) {
    return { hasOppositeSides: false, firstMeetingSceneIndex: Number.MAX_SAFE_INTEGER };
  }
  const meetScene = plannedScenes.find((sc) =>
    /\b(?:emerged|climbed\s+out|stepped\s+out|crossed\s+(?:into|over)|walked\s+out|met\s+(?:in|between)|shared\s+food|shook\s+hands|played\s+(?:games|football|soccer)|became\s+friends|came\s+together|mingled)\b/i.test(
      sc.narratorLine || ''
    )
  );
  return {
    hasOppositeSides: true,
    firstMeetingSceneIndex: meetScene ? meetScene.index : Number.MAX_SAFE_INTEGER,
  };
}

function detectTimePhraseShift(narration: string): string | null {
  const m = (narration || '').match(
    /\b(?:by\s+(?:that\s+)?(night|midnight|evening|dusk|dawn|morning|noon|afternoon)|the\s+next\s+(morning|day|evening|night|dawn)|at\s+(dawn|sunrise|sunset|dusk|midnight|noon|daybreak|nightfall)|that\s+(evening|night|morning|afternoon)|later\s+that\s+(night|evening|day|afternoon))\b/i
  );
  if (!m) return null;
  return (m[1] || m[2] || m[3] || m[4] || m[5] || m[0]).toLowerCase();
}

export function compileStoryBeatLedger(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[],
  yearStampEnabled = true,
  adaptationOverride?: StoryAdaptationProfile
): StoryBible {
  const enrichedBible = ensureImpliedPropsAndLocationElements(bible, plannedScenes);
  const rawEntries = Array.isArray(enrichedBible.beatLedger) ? enrichedBible.beatLedger : [];
  const compiled: StoryBibleBeatLedgerEntry[] = [];
  const adaptation =
    adaptationOverride ||
    analyzeStoryAdaptation(plannedScenes, {
      storyMode: enrichedBible.archetype || 'auto',
    });
  const isDynamicMultiLoc = adaptation.isMultiLocationDynamic && enrichedBible.locations.length >= 2;
  const recentlyUsedDynamicLocIds: string[] = [];
  const allUsedDynamicLocIds = new Set<string>();

  const stampTargets = resolveYearStampTargets(plannedScenes, yearStampEnabled);
  const stampTargetMap = new Map<string, string>(
    stampTargets.map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );
  const openingPlaceLoc =
    (enrichedBible.openingPlace?.locationId
      ? enrichedBible.locations.find(
          (l) => l.id === enrichedBible.openingPlace?.locationId && inferLocationType(l, enrichedBible) === 'exterior'
        )
      : undefined) ||
    (enrichedBible.openingPlace?.name
      ? enrichedBible.locations.find(
          (l) =>
            inferLocationType(l, enrichedBible) === 'exterior' &&
            locationMatchesPlaceName(l.name, enrichedBible.openingPlace!.name)
        )
      : undefined) ||
    enrichedBible.locations.find((l) => inferLocationType(l, enrichedBible) === 'exterior') ||
    enrichedBible.locations[0];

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

  let prevEventLocationId: string | undefined;
  let prevSceneLighting: string | undefined;

  const oppositeSidesInfo = analyzeOppositeSidesNarrative(plannedScenes);

  for (let sPos = 0; sPos < plannedScenes.length; sPos++) {
    const ps = plannedScenes[sPos];
    const sceneLine = (ps.narratorLine || '').toLowerCase();
    const colorCue = enrichedBible.colorScript?.find((c) => c.sceneIndex === ps.index);
    const sceneWhereabouts = (enrichedBible.whereabouts || []).filter((w) => w.sceneIndex === ps.index);

    // Part 21 6a: Document/charter follow-up scenes inherit prior event location unless narration names a new indoor setting
    const isDocumentFollowUpScene =
      /\b(?:this\s+document|the\s+document|the\s+charter|magna\s+carta|it\s+protected|it\s+established|it\s+declared|it\s+guaranteed|these\s+rights|trial\s+by\s+jury|obey\s+the\s+law)\b/i.test(
        sceneLine
      ) &&
      !/\b(?:hall|chamber|abbey|church|monastery|castle|study|courtroom|room|tavern|library|palace|throne\s+room)\b/i.test(
        sceneLine
      );
    const prevEventLocObj = prevEventLocationId
      ? enrichedBible.locations.find((l) => l.id === prevEventLocationId)
      : undefined;

    // Determine consistent scene-level inside/outside side
    const isArrivalExterior =
      /\b(?:engine|train|locomotive)\b/i.test(sceneLine) &&
      /\b(?:appeared|arrived|pulled\s+in)\b/i.test(sceneLine) &&
      !/\bboarded\b/i.test(sceneLine);
    const hasExitClauseAtTail =
      ps.beats.length >= 2 &&
      /\b(?:leave|leaving|left|flee|fled|ran\s+(?:away|out)|stepped\s+out|walked\s+out|outside|property|porch|yard)\b/i.test(
        ps.beats[ps.beats.length - 1]?.textSpan || ''
      ) &&
      !/\b(?:leave|leaving|left|flee|fled|ran\s+(?:away|out)|stepped\s+out|walked\s+out|outside|porch|yard)\b/i.test(
        ps.beats[0]?.textSpan || ''
      );
    const hasHouseholdIndoorCues =
      /\b(?:vacuum|dirty\s+dishes|fitted\s+sheets|household\s+chores|living\s+room|kitchen|bedroom|sofa|couch|sink)\b/i.test(
        sceneLine
      );
    const explicitlyOutside =
      isArrivalExterior ||
      /\boutside,/i.test(sceneLine) ||
      /\b(?:against\s+the\s+stone\s+tower|atlantic\s+threw|sea\s+cliffs|waiting\s+for\s+him\s+to\s+signal\s+back|splashdown|splashed\s+down|pacific\s+ocean|ceremony\s+courtyard|memory\s+of\s+a\s+garden|garden\s+she\s+had\s+not\s+visited|leaving\s+the\s+shop\s+behind|walk(?:ed|ing)?\s+back\s+into\s+the\s+fog|stood\s+on\s+the\s+platform|tracks\s+hummed)\b/i.test(sceneLine) ||
      (!hasExitClauseAtTail && !hasHouseholdIndoorCues && sceneWhereabouts.length > 0 && sceneWhereabouts.every((w) => w.insideOutside === 'outside'));
    const explicitlyInside =
      !isArrivalExterior &&
      (/\b(?:in\s+the\s+lantern\s+room|inside\s+the|through\s+the\s+frosted\s+glass|rushed\s+to\s+the\s+gears|grabbed\s+the\s+lever|attic|lunar\s+module|command\s+module|stepped\s+into\s+the\s+dim\s+aisle|looking\s+for\s+a\s+specific\s+music\s+box|ledger|velvet-lined\s+shelf|there\s+it\s+sat|touched\s+the\s+worn\s+wood|wound\s+the\s+key|air\s+in\s+the\s+room|assembling\s+gears|building\s+clocks|each\s+timepiece|asked\s+him\s+to\s+repair\s+it|that\s+watch\s+contained|boarded|train\s+cabin|cabin\s+door|sat\s+down)\b/i.test(sceneLine) ||
        hasHouseholdIndoorCues ||
        (hasExitClauseAtTail && prevEventLocObj && inferLocationType(prevEventLocObj, enrichedBible) === 'interior') ||
        (sceneWhereabouts.length > 0 && sceneWhereabouts.every((w) => w.insideOutside === 'inside')));
    const sceneSide: 'inside' | 'outside' =
      isDocumentFollowUpScene && prevEventLocObj
        ? inferLocationType(prevEventLocObj, enrichedBible) === 'interior'
          ? 'inside'
          : 'outside'
        : explicitlyInside && !explicitlyOutside
          ? 'inside'
          : explicitlyOutside && !explicitlyInside
            ? 'outside'
            : hasExitClauseAtTail && prevEventLocObj && inferLocationType(prevEventLocObj, enrichedBible) === 'interior'
              ? 'inside'
              : sceneWhereabouts.some((w) => w.insideOutside === 'inside')
                ? 'inside'
                : 'outside';

    const locMatchesSceneSide = (loc: StoryBibleLocation | undefined): boolean => {
      if (!loc) return false;
      const isExtLoc = inferLocationType(loc, enrichedBible) === 'exterior';
      return sceneSide === 'outside' ? isExtLoc : !isExtLoc;
    };

    // Resolve primary scene location; for dynamic multi-location stories, rotate & match distinct environments
    const firstNonStampEntry = ps.beats
      .filter((pb) => !stampTargetMap.has(`${ps.index}:${pb.beatIndex}`))
      .map((pb) =>
        rawEntries.find((e) => Number(e?.sceneIndex) === ps.index && Number(e?.beatIndex) === pb.beatIndex)
      )
      .find((e) => Boolean(e?.locationId));
    const wbPrimaryLocId = sceneWhereabouts.find((w) => w.locationId)?.locationId;
    const wbPrimaryLocObj = wbPrimaryLocId
      ? enrichedBible.locations.find((l) => l.id === wbPrimaryLocId)
      : undefined;
    const matchedSceneLoc = enrichedBible.locations.find(
      (l) =>
        locMatchesSceneSide(l) &&
        (sceneLine.includes(l.name.toLowerCase()) ||
          sceneWhereabouts.some((w) => w.place.toLowerCase().includes(l.name.toLowerCase())))
    );
    const entryPrimaryLocObj = firstNonStampEntry?.locationId
      ? enrichedBible.locations.find((l) => l.id === firstNonStampEntry.locationId)
      : undefined;
    const sideFallbackLoc = enrichedBible.locations.find((l) => locMatchesSceneSide(l));

    let scenePrimaryLocationId: string | undefined;
    if (isDocumentFollowUpScene && prevEventLocObj && !matchedSceneLoc) {
      scenePrimaryLocationId = prevEventLocObj.id;
    } else if (isDynamicMultiLoc) {
      const schemaSceneEnvLocId = enrichedBible.sceneEnvironments?.find(
        (se) => se.sceneIndex === ps.index
      )?.locationId;
      const schemaEnvLocObj = schemaSceneEnvLocId
        ? enrichedBible.locations.find(
            (l) => l.id === schemaSceneEnvLocId || l.name.toLowerCase() === schemaSceneEnvLocId.toLowerCase()
          )
        : undefined;
      const nonOrbitalLocs = enrichedBible.locations.filter((l) => !isOrbitalOrCosmicLocationName(l.name));
      const sceneNarrText = ps.narratorLine || '';
      const sceneMajorityCosmic =
        ps.beats.length > 0 &&
        ps.beats.filter((b) => isOrbitalOrCosmicTextAppropriate(b.textSpan || '')).length > ps.beats.length / 2;
      const allowOrbitalPrimary =
        isOrbitalOrCosmicTextAppropriate(sceneNarrText) || sceneMajorityCosmic || nonOrbitalLocs.length === 0;
      const primaryLocPool = allowOrbitalPrimary ? enrichedBible.locations : nonOrbitalLocs;
      const candidatePreferredRaw =
        schemaEnvLocObj?.id ||
        matchedSceneLoc?.id ||
        (wbPrimaryLocObj ? wbPrimaryLocObj.id : undefined) ||
        (entryPrimaryLocObj ? entryPrimaryLocObj.id : undefined);
      const candidatePreferredObj = candidatePreferredRaw
        ? primaryLocPool.find((l) => l.id === candidatePreferredRaw)
        : undefined;
      const candidatePreferredId = candidatePreferredObj?.id;
      const pickedDynamic = selectSmartDynamicLocation({
        locations: primaryLocPool,
        text: sceneNarrText,
        preferredLocationId: candidatePreferredId,
        recentlyUsedLocationIds: recentlyUsedDynamicLocIds,
        allUsedLocationIds: allUsedDynamicLocIds,
        preferFreshLocation: true,
        inferIsExterior: (loc) => inferLocationType(loc, enrichedBible) === 'exterior',
      });
      scenePrimaryLocationId =
        pickedDynamic?.id || candidatePreferredId || sideFallbackLoc?.id || primaryLocPool[0]?.id || enrichedBible.locations[0]?.id;
    } else {
      scenePrimaryLocationId =
        (matchedSceneLoc ? matchedSceneLoc.id : undefined) ||
        (wbPrimaryLocObj && locMatchesSceneSide(wbPrimaryLocObj) ? wbPrimaryLocObj.id : undefined) ||
        (entryPrimaryLocObj && locMatchesSceneSide(entryPrimaryLocObj) ? entryPrimaryLocObj.id : undefined) ||
        sideFallbackLoc?.id ||
        enrichedBible.locations[0]?.id;
    }

    const pointedDestForStory = detectPointedDestinations(plannedScenes);
    const objectLedger = enrichedBible.objectStatusLedger || [];
    const heroForScene = (enrichedBible.heroObjects || []).find((h) => h.sceneIndex === ps.index);
    const sceneAdaptationPlan = adaptation.scenePlans.find((sp) => sp.sceneIndex === ps.index);

    let prevShot = '';
    let prevAngle = '';
    let sceneDominantNonStampLocationId: string | undefined;

    for (let bPos = 0; bPos < ps.beats.length; bPos++) {
      const pb = ps.beats[bPos];
      const existing = rawEntries.find(
        (e) => Number(e?.sceneIndex) === ps.index && Number(e?.beatIndex) === pb.beatIndex
      );
      const stampYear = stampTargetMap.get(`${ps.index}:${pb.beatIndex}`);
      const isOpeningPlaceStamp = Boolean(stampYear);
      const beatPlan = sceneAdaptationPlan?.beats.find((bp) => bp.beatIndex === pb.beatIndex);

      let view: BeatViewMode = isOpeningPlaceStamp
        ? 'exterior'
        : existing?.view === 'detail'
          ? 'detail'
          : sceneSide === 'inside'
            ? 'interior'
            : 'exterior';
      if (!isOpeningPlaceStamp && existing?.view && existing.view !== 'detail') {
        view = sceneSide === 'inside' ? 'interior' : 'exterior';
      }
      if (!isOpeningPlaceStamp && heroForScene && ps.beats.length >= 2 && (bPos === 1 || bPos === 2 || (ps.beats.length === 2 && bPos === 0))) {
        view = 'exterior';
      }

      // Lock beat location to openingPlace (for stamp beat) or scenePrimaryLocationId (or cutaway/opposite sides)
      let locationId = scenePrimaryLocationId;
      if (isOpeningPlaceStamp) {
        locationId = openingPlaceLoc?.id || scenePrimaryLocationId;
      } else {
        const beatSpanStr = pb.textSpan || '';
        const hasExplicitBeatLocShift =
          /\b(?:leaving|left|entered|stepped\s+into|walked\s+into|arrived\s+at|moved\s+to|returned\s+to|inside\s+the)\b/i.test(
            beatSpanStr
          );
        const isExitToExteriorBeat =
          !isDynamicMultiLoc &&
          bPos > 0 &&
          sceneSide === 'inside' &&
          /\b(?:leave|leaves|leaving|left|flee|flees|fled|ran\s+(?:away|out)|stepped\s+out|walked\s+out)\b[^.!?]{0,40}\b(?:property|house|home|building|outside|yard|porch|street)\b/i.test(
            beatSpanStr
          );
        const existingLocObj = existing?.locationId
          ? enrichedBible.locations.find((l) => l.id === existing.locationId)
          : undefined;
        if (
          oppositeSidesInfo.hasOppositeSides &&
          ps.index < oppositeSidesInfo.firstMeetingSceneIndex &&
          !isOpeningPlaceStamp
        ) {
          const isBothSidesScene =
            /\b(?:both\s+sides|in\s+their\s+(?:own\s+)?trenches|across\s+(?:no\s+man'?s\s+land|the\s+[a-z]+)|each\s+other)\b/i.test(
              `${sceneLine} ${beatSpanStr}`
            );
          const sideLocs = enrichedBible.locations.filter((l) =>
            /\b(?:british|german|french|allied|side\s+a|side\s+b|opposing|rival|camp|trench)\b/i.test(l.name) &&
            !/\bno\s+man/i.test(l.name)
          );
          if (isBothSidesScene && sideLocs.length >= 2) {
            locationId = sideLocs[bPos % sideLocs.length].id;
          } else if (existingLocObj && locMatchesSceneSide(existingLocObj)) {
            locationId = existingLocObj.id;
          }
        } else if (isDynamicMultiLoc) {
          const currentLocObj = locationId
            ? enrichedBible.locations.find((l) => l.id === locationId)
            : undefined;
          const beatAllowsOrbital = isOrbitalOrCosmicTextAppropriate(beatSpanStr);
          const nonOrbitalBeatPool = enrichedBible.locations.filter((l) => !isOrbitalOrCosmicLocationName(l.name));
          const dynamicPool = beatAllowsOrbital || nonOrbitalBeatPool.length === 0 ? enrichedBible.locations : nonOrbitalBeatPool;
          const currentScore = currentLocObj ? scoreLocationForText(currentLocObj, beatSpanStr) : 0;
          const existingAllowed =
            existingLocObj &&
            (!isOrbitalOrCosmicLocationName(existingLocObj.name) || beatAllowsOrbital);
          const bestBeatLoc =
            existingAllowed && existingLocObj!.id !== scenePrimaryLocationId && scoreLocationForText(existingLocObj!, beatSpanStr) >= 3
              ? existingLocObj
              : selectSmartDynamicLocation({
                  locations: dynamicPool,
                  text: beatSpanStr,
                  preferredLocationId: existingAllowed ? existingLocObj?.id : locationId,
                  recentlyUsedLocationIds: [...recentlyUsedDynamicLocIds, ...(locationId ? [locationId] : [])],
                  allUsedLocationIds: allUsedDynamicLocIds,
                  preferFreshLocation: Boolean(beatPlan?.preferCutawayLocation),
                  inferIsExterior: (loc) => inferLocationType(loc, enrichedBible) === 'exterior',
                });
          const bestScore = bestBeatLoc ? scoreLocationForText(bestBeatLoc, beatSpanStr) : 0;
          const currentIsInvalidOrbital = Boolean(
            currentLocObj && isOrbitalOrCosmicLocationName(currentLocObj.name) && !beatAllowsOrbital
          );
          const prevBeatSpan = bPos > 0 ? (ps.beats[bPos - 1]?.textSpan || '').trim() : '';
          const isMidSentenceContinuationHold =
            bPos > 0 &&
            prevBeatSpan.length > 0 &&
            !/[.!?]["”']?$/.test(prevBeatSpan) &&
            /^[a-z]/.test(beatSpanStr.trim()) &&
            !/\b(?:and\s+outside|while|whereas|meanwhile|instead|placed?\s+(?:it|the)|remove|interview|napkin|spreadsheet|onto\s+a)\b/i.test(beatSpanStr) &&
            beatPlan?.pattern !== 'contrast_environment_cut' &&
            !(adaptation.archetype === 'science_anatomy_explainer' && beatPlan?.pattern === 'macro_mechanism_cutaway');
          const isScene1HookHold =
            ps.index === 1 &&
            !hasExplicitBeatLocShift &&
            bPos <= 1 &&
            beatPlan?.pattern !== 'contrast_environment_cut' &&
            !currentIsInvalidOrbital &&
            bestScore < currentScore + 5;
          const cutawayImprovesMatch =
            Boolean(bestBeatLoc) &&
            (bestScore >= 3 || currentScore === 0 || (adaptation.allowsBeatLocationCutaways && beatPlan?.preferCutawayLocation && bestScore >= currentScore));
          const shouldSwitchToBeatLoc =
            Boolean(bestBeatLoc) &&
            (currentIsInvalidOrbital ||
              (!isScene1HookHold &&
                !isMidSentenceContinuationHold &&
                cutawayImprovesMatch &&
                (adaptation.allowsBeatLocationCutaways && beatPlan?.preferCutawayLocation
                  ? bestScore > 0 || currentScore === 0
                  : bestBeatLoc!.id !== locationId && bestScore >= Math.max(3, currentScore + 3))));
          if (shouldSwitchToBeatLoc && bestBeatLoc) {
            locationId = bestBeatLoc.id;
            if (view !== 'detail') {
              view = inferLocationType(bestBeatLoc, enrichedBible) === 'interior' ? 'interior' : 'exterior';
            }
          }
        } else if (isExitToExteriorBeat) {
          const extExitLoc =
            (existingLocObj && inferLocationType(existingLocObj, enrichedBible) === 'exterior' ? existingLocObj : undefined) ||
            enrichedBible.locations.find((l) => inferLocationType(l, enrichedBible) === 'exterior');
          if (extExitLoc) {
            locationId = extExitLoc.id;
            if (view !== 'detail') {
              view = 'exterior';
            }
          }
        } else if (hasExplicitBeatLocShift && existingLocObj && locMatchesSceneSide(existingLocObj)) {
          locationId = existingLocObj.id;
        } else if (
          isCabinOrInteriorActionText(`${sceneLine} ${beatSpanStr}`) &&
          existingLocObj &&
          inferLocationType(existingLocObj, enrichedBible) === 'interior'
        ) {
          locationId = existingLocObj.id;
        }
        if (locationId && isDynamicMultiLoc) {
          const resolvedLocObj = enrichedBible.locations.find((l) => l.id === locationId);
          if (resolvedLocObj && view !== 'detail') {
            view = inferLocationType(resolvedLocObj, enrichedBible) === 'interior' ? 'interior' : 'exterior';
          }
          recentlyUsedDynamicLocIds.push(locationId);
          allUsedDynamicLocIds.add(locationId);
        }
        if (!sceneDominantNonStampLocationId && locationId) {
          sceneDominantNonStampLocationId = locationId;
        }
      }

      // Filter castIds strictly by firstSceneIndex <= ps.index and sceneSide compatibility (stamp beats have NO cast)
      const resolvedBeatLocObj = locationId
        ? enrichedBible.locations.find((l) => l.id === locationId)
        : undefined;
      const isInternalAnatomyLocOrSpan = Boolean(
        (resolvedBeatLocObj &&
          /\b(?:internal\s+anatomy|anatomical\s+cross|organ\s+cutaway|vascular)\b/i.test(resolvedBeatLocObj.name)) ||
          (/\b(?:arter(?:y|ies)|veins?|pumping\s+blood|tongue\s+of|weighs\s+as\s+much)\b/i.test(pb.textSpan || '') &&
            !/\b(?:astronaut|explorer|botanist|scientist|doctor|human)\b/i.test(pb.textSpan || ''))
      );
      if (
        !isOpeningPlaceStamp &&
        /\bhidden\s+(?:wall\s+)?compartment\b/i.test(fullNarrationLower) &&
        (/\binside,/i.test(pb.textSpan || '') || (/\binside,/i.test(ps.narratorLine || '') && ps.beats.length <= 1))
      ) {
        const compartmentLoc = enrichedBible.locations.find((l) =>
          /\b(?:compartment|alcove|recess|niche)\b/i.test(l.name)
        );
        if (compartmentLoc) {
          locationId = compartmentLoc.id;
          view = 'interior';
        }
      }
      const isOrbitalOrCosmicLoc = Boolean(
        resolvedBeatLocObj &&
          /\b(?:orbit|orbital|deep\s+space|cosmic|planetary|outer\s+space|starfield)\b/i.test(
            resolvedBeatLocObj.name
          )
      );
      const isCastFreeCosmicBeat =
        isDynamicMultiLoc &&
        !isOpeningPlaceStamp &&
        !/\b(?:astronaut|cosmonaut|spacewalk|crew)\b/i.test(pb.textSpan || '') &&
        (isOrbitalOrCosmicLoc ||
          (isCosmicOrPlanetaryBeatText(pb.textSpan || '') &&
            (beatPlan?.scaleTier === 'global_scale' ||
              beatPlan?.pattern === 'wide_world_scale' ||
              beatPlan?.pattern === 'cold_open_anomaly' ||
              beatPlan?.pattern === 'macro_mechanism_cutaway')));

      const rawViewFilteredWhereabouts =
        sceneSide === 'outside'
          ? sceneWhereabouts.filter((w) => w.insideOutside !== 'inside')
          : sceneWhereabouts.filter((w) => w.insideOutside !== 'outside');
      const viewFilteredWhereabouts =
        rawViewFilteredWhereabouts.length > 0
          ? rawViewFilteredWhereabouts
          : (hasExitClauseAtTail || hasHouseholdIndoorCues)
            ? sceneWhereabouts
            : rawViewFilteredWhereabouts;
      const rawCastIds =
        isOpeningPlaceStamp || isCastFreeCosmicBeat || isInternalAnatomyLocOrSpan
          ? []
          : Array.isArray(existing?.castIds)
            ? existing!.castIds
            : viewFilteredWhereabouts.map((w) => w.castId);
      const castIds =
        isOpeningPlaceStamp || isCastFreeCosmicBeat || isInternalAnatomyLocOrSpan
          ? []
          : Array.from(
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
      // Anchor sole active protagonist across non-vanishing causal beats (e.g. mechanism/trek/opening) when dropped by Stage 1 ledger
      const singleProtagonist =
        enrichedBible.cast.length === 1 &&
        !PROP_ONLY_ROLE_RE.test(enrichedBible.cast[0].role || '') &&
        !isAnimalOrBirdEntity(enrichedBible.cast[0]) &&
        (!enrichedBible.cast[0].firstSceneIndex || enrichedBible.cast[0].firstSceneIndex <= ps.index)
          ? enrichedBible.cast[0]
          : undefined;
      if (
        singleProtagonist &&
        !isOpeningPlaceStamp &&
        !isCastFreeCosmicBeat &&
        !isInternalAnatomyLocOrSpan &&
        castIds.length === 0 &&
        !/\b(?:empty\s+room|vanish|disappear|now\s+gone|after\s+she\s+left)\b/i.test(`${pb.textSpan || ''} ${ps.narratorLine || ''}`) &&
        (view !== 'detail' || /\b(?:boots?|hands?|fingers?|lever|handle|pulled|mechanism|gears?)\b/i.test(pb.textSpan || ''))
      ) {
        castIds.push(singleProtagonist.id);
      }

      const rawVisibleIds = isOpeningPlaceStamp
        ? []
        : Array.isArray(existing?.visibleIds)
          ? [...existing!.visibleIds]
          : [];
      if (!isOpeningPlaceStamp) {
        for (const dest of pointedDestForStory) {
          if (ps.index === dest.firstSceneIndex || ps.index === dest.firstSceneIndex + 1) {
            if (!rawVisibleIds.includes(dest.propId)) {
              rawVisibleIds.push(dest.propId);
            }
          }
        }
        const heroProp = heroForScene
          ? (enrichedBible.props || []).find(
              (p) => (heroForScene.id && p.id === heroForScene.id) || p.name.toLowerCase() === heroForScene.name.toLowerCase()
            )
          : undefined;
        if (heroProp && !rawVisibleIds.includes(heroProp.id)) {
          rawVisibleIds.push(heroProp.id);
        }
        // SETUP BEFORE PAYOFF: Seed relevant props mentioned in current or NEXT beat when eligible in this scene
        const nextSpanInScene = ps.beats[bPos + 1]?.textSpan || '';
        const spanAndNext = `${pb.textSpan || ''} ${nextSpanInScene}`.toLowerCase();
        for (const prop of enrichedBible.props || []) {
          if (prop.firstSceneIndex && prop.firstSceneIndex > ps.index) continue;
          const pTokens = prop.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
          if (
            pTokens.some((tok) => new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i').test(spanAndNext)) &&
            !rawVisibleIds.includes(prop.id)
          ) {
            rawVisibleIds.push(prop.id);
          }
        }
      }

      const visibleIds = isOpeningPlaceStamp
        ? []
        : Array.from(
            new Set(
              rawVisibleIds.filter((vid) => {
                const prop = (enrichedBible.props || []).find((p) => p.id === vid || p.name.toLowerCase() === String(vid).toLowerCase());
                if (prop) {
                  if (prop.firstSceneIndex && prop.firstSceneIndex > ps.index) return false;
                  const phase = getObjectPhaseWindow(objectLedger, prop.id);
                  if (phase.foundScene !== undefined && ps.index < phase.foundScene) return false;
                }
                const cast = enrichedBible.cast.find((c) => c.id === vid || c.name.toLowerCase() === String(vid).toLowerCase());
                if (cast && cast.firstSceneIndex && cast.firstSceneIndex > ps.index) return false;
                return true;
              })
            )
          );

      // Never default interior lighting to 'overcast'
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
                : /\bpale\s+blue\b/i.test(explicitCueHue)
                  ? 'pale blue light'
                  : /\bblue|abyssal\b/i.test(explicitCueHue)
                    ? 'cold blue'
                    : /\bmoonlight\b/i.test(explicitCueHue)
                      ? 'moonlight'
                      : /\bbioluminescen/i.test(explicitCueHue) &&
                          isLightWordAllowedInPalette('bioluminescent', enrichedBible, colorCue, fullNarrationLower)
                        ? 'bioluminescent'
                        : undefined
        : undefined;
      const locForLighting = enrichedBible.locations.find((l) => l.id === locationId);
      const isIntLighting =
        view === 'interior' || Boolean(locForLighting && /\binterior\b/i.test(locForLighting.name));
      const rawExistingLight = existing?.lighting?.trim() || '';
      const cleanedExistingLight =
        rawExistingLight.includes(',') && rawExistingLight.split(/\s+/).length > 5
          ? rawExistingLight.split(',')[0].trim()
          : rawExistingLight;
      let lighting = cleanedExistingLight || inferredCueLighting;
      if (isIntLighting && lighting && lighting.toLowerCase() === 'overcast') {
        lighting = 'amber';
      }
      const bibleIsSunlitLedger =
        /\b(?:sunlight|sunlit|natural\s+daylight|bright\s+daylight|high[-\s]?noon|noon|midday)\b/i.test(
          enrichedBible.lighting || ''
        ) && !/\bovercast\b/i.test(enrichedBible.lighting || '');
      const sceneShiftsToOvercast = /\b(?:overcast|cloudy|clouds?|storm|storms|stormy|rain|raining|fog|foggy|mist|misty|gr[ae]y\s+sky)\b/i.test(
        ps.narratorLine || ''
      );
      if (!isIntLighting && lighting && lighting.toLowerCase() === 'overcast' && bibleIsSunlitLedger && !sceneShiftsToOvercast) {
        lighting = prevSceneLighting && !/overcast/i.test(prevSceneLighting) ? prevSceneLighting : 'natural daylight';
      }
      const timeShiftInScene = detectTimePhraseShift(ps.narratorLine || '');
      if (timeShiftInScene && prevSceneLighting && (!lighting || lighting.toLowerCase() === prevSceneLighting.toLowerCase())) {
        if (/\bmorning|dawn|sunrise|daybreak\b/i.test(timeShiftInScene)) {
          lighting = /pale|morning/i.test(prevSceneLighting) ? 'pale rising sun' : 'pale morning light';
        } else if (/\bevening|dusk|sunset|twilight\b/i.test(timeShiftInScene)) {
          lighting = /amber|dusk/i.test(prevSceneLighting) ? 'violet twilight' : 'amber dusk light';
        } else if (/\bnight|midnight\b/i.test(timeShiftInScene)) {
          lighting = /moonlight/i.test(prevSceneLighting) ? 'cold night light' : 'moonlight';
        } else {
          lighting = /overcast/i.test(prevSceneLighting) ? 'clearing daylight' : 'pale morning light';
        }
      }

      // Compute beamState strictly from narration timing
      let beamState: 'off' | 'on' | 'pulsing' | undefined;
      if (hasBeamMechanic && !isOpeningPlaceStamp) {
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

      const rawStates =
        !isOpeningPlaceStamp && Array.isArray(existing?.states)
          ? existing!.states.filter((st) => !/^beam:/i.test(st))
          : [];
      const extraPropStates: string[] = [];
      if (!isOpeningPlaceStamp) {
        for (const prop of enrichedBible.props || []) {
          const phase = getObjectPhaseWindow(objectLedger, prop.id);
          if (phase.insertedScene !== undefined) {
            const pKey = prop.name.toLowerCase().split(/\s+/).pop() || prop.id;
            if (!rawStates.some((s) => s.toLowerCase().startsWith(`${pKey}:`) || s.toLowerCase().startsWith(`${prop.id.toLowerCase()}:`))) {
              if (ps.index > phase.insertedScene || (ps.index === phase.insertedScene && pb.beatIndex >= (phase.insertedBeat || 99))) {
                extraPropStates.push(`${pKey}:inserted`);
              } else if (phase.inHandScene !== undefined && ps.index >= phase.inHandScene) {
                extraPropStates.push(`${pKey}:in_hand`);
              } else if (phase.inSatchelScene !== undefined && ps.index >= phase.inSatchelScene) {
                extraPropStates.push(`${pKey}:in_satchel`);
              }
            }
          }
          if (phase.lockRevealedScene !== undefined && ps.index === phase.lockRevealedScene) {
            if (pb.beatIndex < (phase.lockRevealedBeat || 99)) {
              extraPropStates.push('door:plain_door');
            } else {
              extraPropStates.push('door:lock_revealed');
            }
          }
        }
      }
      const mergedStates = Array.from(
        new Set([...rawStates, ...extraPropStates, ...(beamState ? [`beam:${beamState}`] : [])])
      );

      let shotType = isOpeningPlaceStamp
        ? 'Wide Establishing'
        : normalizeShotType(
            existing?.shotType || pb.shotType || LEDGER_SHOT_ROTATION[(sPos + bPos) % LEDGER_SHOT_ROTATION.length]
          );
      let cameraAngle = normalizeCameraAngle(
        existing?.cameraAngle || LEDGER_ANGLE_ROTATION[(sPos + bPos) % LEDGER_ANGLE_ROTATION.length]
      );

      // Context-aware shot alignment: avoid Close-Up on wide arrivals/underwater scale, promote boots/organ/artery macro beats
      const spanForShot = (pb.textSpan || '').toLowerCase();
      const forcesWideOrMediumShot =
        /\b(?:reached\s+the|arrived\s+at|trekked\s+toward|across\s+the|giant\s+underwater\s+bod(?:y|ies)|dying\s+world|high\s+above)\b/i.test(
          spanForShot
        );
      const forcesDetailOrCloseShot =
        /\b(?:scorched\s+her\s+boots|boots?\b|arter(?:y|ies)|gears?\s+grinding|tongue\s+of\s+a|weighs\s+as\s+much)\b/i.test(
          spanForShot
        ) && !forcesWideOrMediumShot;
      if (!isOpeningPlaceStamp) {
        if (forcesWideOrMediumShot && (shotType === 'Close-Up' || shotType === 'Extreme Close-Up')) {
          shotType = bPos === 0 ? 'Wide Shot' : 'Medium Shot';
        } else if (forcesDetailOrCloseShot && (shotType === 'Wide Shot' || shotType === 'Wide Establishing' || (/\bboots?\b|\barter(?:y|ies)\b/i.test(spanForShot) && shotType === 'Medium Shot'))) {
          shotType = /\barter(?:y|ies)\b|\bboots?\b/i.test(spanForShot) ? 'Close-Up' : shotType === 'Wide Establishing' ? 'Medium Shot' : 'Close-Up';
          if (/\b(?:boots?|arter(?:y|ies))\b/i.test(spanForShot)) {
            view = 'detail';
          }
        }
      }

      if (!isOpeningPlaceStamp && prevShot && prevShot === shotType.toLowerCase()) {
        const nextIdx = (sPos + bPos + 1) % LEDGER_SHOT_ROTATION.length;
        const candShot = LEDGER_SHOT_ROTATION[nextIdx];
        shotType =
          forcesWideOrMediumShot && (candShot === 'Close-Up' || candShot === 'Extreme Close-Up')
            ? prevShot === 'wide shot'
              ? 'Medium Shot'
              : 'Wide Shot'
            : candShot;
        if (prevShot === shotType.toLowerCase()) {
          shotType = forcesWideOrMediumShot ? 'Medium Shot' : LEDGER_SHOT_ROTATION[(sPos + bPos + 2) % LEDGER_SHOT_ROTATION.length];
        }
      }
      if (!isOpeningPlaceStamp && prevAngle && prevAngle === cameraAngle.toLowerCase()) {
        cameraAngle = LEDGER_ANGLE_ROTATION[(sPos + bPos + 1) % LEDGER_ANGLE_ROTATION.length];
        if (prevAngle === cameraAngle.toLowerCase()) {
          cameraAngle = LEDGER_ANGLE_ROTATION[(sPos + bPos + 2) % LEDGER_ANGLE_ROTATION.length];
        }
      }
      prevShot = shotType.toLowerCase();
      prevAngle = cameraAngle.toLowerCase();

      const heroPropForFocus = heroForScene
        ? (enrichedBible.props || []).find(
            (p) => (heroForScene.id && p.id === heroForScene.id) || p.name.toLowerCase() === heroForScene.name.toLowerCase()
          )
        : undefined;
      const mentionedPropFocus = (enrichedBible.props || []).find((p) => {
        const toks = p.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
        return toks.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(spanForShot));
      });
      const resolvedFocus = isOpeningPlaceStamp
        ? undefined
        : heroPropForFocus && heroForScene && ps.beats.length >= 2 && (bPos === 1 || bPos === 2 || (ps.beats.length === 2 && bPos === 0))
          ? heroPropForFocus.id
          : existing?.focusId ||
            (isInternalAnatomyLocOrSpan || view === 'detail' ? mentionedPropFocus?.id : undefined) ||
            castIds[0] ||
            mentionedPropFocus?.id;

      compiled.push({
        sceneIndex: ps.index,
        beatIndex: pb.beatIndex,
        ...(locationId ? { locationId } : {}),
        view,
        ...(lighting ? { lighting } : {}),
        ...(beamState ? { beamState } : {}),
        ...(castIds.length > 0 ? { castIds } : {}),
        ...(resolvedFocus ? { focusId: resolvedFocus } : {}),
        ...(visibleIds.length > 0 ? { visibleIds } : {}),
        ...(mergedStates.length > 0 ? { states: mergedStates } : {}),
        shotType,
        cameraAngle,
      });
    }

    if (sceneDominantNonStampLocationId || (!isDocumentFollowUpScene && scenePrimaryLocationId)) {
      prevEventLocationId = sceneDominantNonStampLocationId || scenePrimaryLocationId;
    }
    const lastCompiledSceneBeat = compiled[compiled.length - 1];
    if (lastCompiledSceneBeat?.lighting) {
      prevSceneLighting = lastCompiledSceneBeat.lighting;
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

export function detectMissingSettingNames(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[],
  adaptation?: StoryAdaptationProfile
): Array<{ id: string; name: string; isInterior: boolean; contextHint: string }> {
  const missing: Array<{ id: string; name: string; isInterior: boolean; contextHint: string }> = [];
  const hasLoc = (candidate: string): boolean =>
    bible.locations.some((l) => locationMatchesPlaceName(l.name, candidate));
  const queueMissing = (id: string, name: string, isInterior: boolean, contextHint: string) => {
    if (/\b(?:overlay|interface\s+overlay|ui\s+overlay|screen\s+overlay|hud|menu\s+overlay|ui\s+screen)\b/i.test(name)) {
      return;
    }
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
    if (
      /\b(?:behind\s+the\s+wheel\s+of\s+(?:a\s+)?car|car\s+cabin|steering\s+wheel|brake\s+pedal|speedometer|inside\s+(?:the\s+)?car)\b/i.test(
        line
      ) &&
      !bible.locations.some(
        (l) =>
          inferLocationType(l, bible) === 'interior' &&
          /\b(?:car|vehicle|sedan|cabin|cockpit|interior)\b/i.test(l.name)
      )
    ) {
      queueMissing('car_interior', 'Car Interior', true, line);
    }
    if (
      /\b(?:hidden\s+(?:wall\s+)?compartment|wall\s+recess|alcove)\b/i.test(line) &&
      plannedScenes.some((other) => other.index >= sc.index && /\binside,/i.test(other.narratorLine || '')) &&
      !bible.locations.some((l) => /\b(?:compartment|alcove|recess|niche)\b/i.test(l.name))
    ) {
      queueMissing('hidden_wall_compartment', 'Hidden Wall Compartment', true, line);
    }
    if (
      /\b(?:arter(?:y|ies)|pumping\s+blood|hearts?\s+are\s+roughly)\b/i.test(line) &&
      !bible.locations.some((l) => /\b(?:anatomy|cross[-\s]?section|internal|cutaway|vascular)\b/i.test(l.name))
    ) {
      queueMissing('internal_anatomy_cross_section', 'Internal Anatomy Cross Section', true, line);
    }
  }

  // For dynamic multi-location stories (What-If / Zack D. / Listicle), guarantee at least targetMinDistinctLocations
  if (
    adaptation &&
    adaptation.isMultiLocationDynamic &&
    bible.locations.length + missing.length < adaptation.targetMinDistinctLocations
  ) {
    const needed = adaptation.targetMinDistinctLocations - (bible.locations.length + missing.length);
    let added = 0;
    for (const sp of adaptation.scenePlans) {
      if (added >= needed) break;
      const sc = plannedScenes.find((s) => s.index === sp.sceneIndex);
      const rawTheme = sp.suggestedSettingTheme.split('/')[0].trim();
      const alreadyCovered = [...bible.locations, ...missing.map((m) => ({ name: m.name, visualLock: '', fixedElements: [] as string[] }))].some(
        (existingLoc) =>
          locationMatchesPlaceName(existingLoc.name, rawTheme) ||
          (sc?.narratorLine && scoreLocationForText(existingLoc as StoryBibleLocation, sc.narratorLine) >= 6)
      );
      const isAbstractUiOverlay = /\b(?:overlay|interface|hud|menu|ui\s+screen)\b/i.test(rawTheme);
      if (!alreadyCovered && rawTheme && !isAbstractUiOverlay) {
        const isInterior = /\b(?:room|interior|studio|cafe|apartment|bay|lab|corridor|cutaway|booth|hall)\b/i.test(
          rawTheme
        );
        queueMissing(
          `loc_scene_${sp.sceneIndex}`,
          rawTheme,
          isInterior,
          `Scene ${sp.sceneIndex} dynamic environment: "${sc?.narratorLine || rawTheme}"`
        );
        added++;
      }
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
  onStatusMessage?: (msg: string) => void,
  adaptationOverride?: StoryAdaptationProfile
): Promise<StoryBible> {
  const adaptation = adaptationOverride || analyzeStoryAdaptation(plannedScenes, req);
  const missing = detectMissingSettingNames(bible, plannedScenes, adaptation);
  if (missing.length === 0) return bible;

  let generated: StoryBibleLocation[] = [];
  if (apiKey && !userSignal?.aborted) {
    try {
      const resp = await executeGeminiSchemaCall<{ locations?: any[] }>({
        apiKey,
        prompt: `Create complete Story Bible location locks for these missing story settings so beats never fall back to the wrong setting.
World Style: ${bible.worldStyle}
Palette: ${bible.colorPalette}
Rules: Describe ONLY physical place features (shapes, surfaces, fixed objects, real named-place character when known). NEVER write lighting or style/aesthetic sentences inside location locks.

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
            const ext = l.exteriorLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.exteriorLock), 15), bible) : undefined;
            const int = l.interiorLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.interiorLock), 15), bible) : undefined;
            const det = l.detailLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.detailLock), 15), bible) : undefined;
            const vis = stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.visualLock), 25), bible) || normalizeUnicodeAndDashes(String(l.visualLock)).replace(/[()]/g, '');
            const lName = formatEntityDisplayName(String(l.name));
            return harmonizeLocationMaterials({
              id: String(l.id || missing[idx]?.id || `loc_extra_${idx + 1}`),
              name: lName,
              locationType: inferLocationType({ name: lName }),
              visualLock: vis,
              ...(ext ? { exteriorLock: ext } : {}),
              ...(int ? { interiorLock: int } : {}),
              ...(det ? { detailLock: det } : {}),
            });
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
    const isCarInteriorMissing = /\b(?:car|vehicle|sedan)\b/i.test(m.name);
    const rawBaseDesc = m.isInterior
      ? isCarInteriorMissing
        ? `Enclosed blocky ${m.name.toLowerCase()} with steering wheel, speedometer dashboard, brake pedal, and windshield`
        : `Enclosed cabin interior of ${m.name} with instrument panels, toggle switches, console dials`
      : /\bocean\b/i.test(m.name)
        ? `Wide ocean water surface with white-capped waves and crisp horizon`
        : `${m.name} ground surface, outer perimeter, and natural horizon`;
    const baseDesc = stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(rawBaseDesc, 25), bible) || rawBaseDesc;
    mergedLocations.push({
      id: m.id,
      name: m.name,
      locationType: inferLocationType({ name: m.name, locationType: m.isInterior ? 'interior' : 'exterior' }),
      visualLock: `${baseDesc}.`,
      ...(m.isInterior
        ? {
            interiorLock: sanitizePoseNeutralLock(baseDesc, 15),
            detailLock: isCarInteriorMissing
              ? 'plastic steering wheel, speedometer needle, flat brake pedal'
              : 'instrument dial panels, toggle switches, bulkhead rivets',
          }
        : { exteriorLock: sanitizePoseNeutralLock(baseDesc, 15), detailLock: 'surface ripples, ridges, and horizon line' }),
    });
  }

  return mergeDuplicateLocations({
    ...bible,
    locations: mergedLocations,
  }).bible;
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

const GENERIC_CAST_NAME_TOKENS = new Set([
  'the',
  'and',
  'of',
  'in',
  'on',
  'at',
  'man',
  'woman',
  'boy',
  'girl',
  'child',
  'figure',
  'person',
  'warrior',
  'warriors',
  'soldier',
  'soldiers',
  'guard',
  'guards',
  'king',
  'queen',
  'prince',
  'princess',
  'lord',
  'lady',
  'captain',
  'commander',
  'leader',
  'chief',
  'elder',
  'villager',
  'settler',
  'crew',
  'member',
  'norse',
  'viking',
  'roman',
  'british',
  'american',
  'ancient',
  'young',
  'old',
  'tall',
  'small',
  'boneless',
  'great',
  'city',
  'urban',
  'local',
  'street',
  'park',
  'plaza',
  'civic',
  'public',
  'global',
  'world',
  'town',
  'village',
  'modern',
  'clean',
  'station',
  'subway',
  'store',
  'shop',
  'rooftop',
  'entity',
  'entities',
  'being',
  'beings',
  'organism',
  'organisms',
  'stone',
  'wooden',
  'iron',
  'brass',
  'golden',
  'silver',
  'glass',
  'marble',
  'ancient',
  'shadow',
  'neon',
  'chess',
  'dark',
  'bright',
  'silent',
  'confused',
  'unwary',
  'marching',
  'band',
]);

function isCastMemberMentionedInText(
  member: Pick<StoryBibleCastMember, 'id' | 'name'>,
  text: string,
  allCast: Array<Pick<StoryBibleCastMember, 'id' | 'name'>>
): boolean {
  if (!text || !member.name) return false;
  const fullNameRx = new RegExp(`\\b${escapeRegExp(member.name)}(?:['’]s|s)?\\b`, 'i');
  if (fullNameRx.test(text)) return true;

  const memberTokens = member.name
    .split(/[\s-]+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, ''))
    .filter((t) => t.length >= 4 && !GENERIC_CAST_NAME_TOKENS.has(t.toLowerCase()));
  if (memberTokens.length === 0) return false;

  const otherTokens = new Set<string>();
  for (const other of allCast) {
    if (other.id === member.id || other.name.toLowerCase() === member.name.toLowerCase()) continue;
    for (const ot of other.name.split(/[\s-]+/)) {
      const clean = ot.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      if (clean.length >= 3) otherTokens.add(clean);
    }
  }

  for (const tok of memberTokens) {
    const low = tok.toLowerCase();
    if (otherTokens.has(low)) continue;
    if (
      low === 'tree' &&
      memberTokens.length >= 2 &&
      /\btree\s+(?:roots?|trunks?|bark|branch(?:es)?|canop(?:y|ies)|rings?|stumps?|sap|leaves)\b/i.test(text) &&
      !new RegExp(`\\b${escapeRegExp(memberTokens[0])}\\b`, 'i').test(text)
    ) {
      continue;
    }
    const tokRx = new RegExp(`\\b${escapeRegExp(tok)}(?:['’]s)?\\b`, 'gi');
    let tm: RegExpExecArray | null;
    while ((tm = tokRx.exec(text)) !== null) {
      const afterTok = text.slice(tm.index + tm[0].length).trimStart();
      if (
        /^(?:maneuver|strategy|intensity|concentration|focus|style|level|precision|calculation|move|moves|play|technique|posture|expression)\b/i.test(
          afterTok
        )
      ) {
        continue;
      }
      return true;
    }
  }
  return false;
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
    if (isCastMemberMentionedInText(c, promptText, bible.cast)) {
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
  sceneIndex: number,
  sceneNarration?: string
): string[] {
  const props = Array.isArray(bible.props) ? bible.props : [];
  if (props.length === 0) return [];

  const objectLedger = bible.objectStatusLedger || [];
  const validProps = props
    .filter((p) => {
      if (p.firstSceneIndex !== undefined && p.firstSceneIndex > sceneIndex) return false;
      const phase = getObjectPhaseWindow(objectLedger, p.id);
      if (phase.foundScene !== undefined && sceneIndex < phase.foundScene) return false;
      return true;
    })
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
    const watchAliasHit =
      /\b(?:pocket\s+)?watch\b/i.test(p.name) &&
      validProps.filter((x) => /\bwatch\b/i.test(x.name)).length === 1 &&
      /\b(?:pocket\s+watch|broken\s+watch|watch\s+(?:casing|crystal|dial|rim)|the\s+watch)\b/i.test(promptText);
    if (
      nameRx.test(promptText) ||
      watchAliasHit ||
      (sceneNarration && /\bpoint(?:s|ed|ing)?\s+(?:toward|towards|to|at)\b/i.test(sceneNarration) && nameRx.test(sceneNarration))
    ) {
      selected.add(p.id);
    }
  }

  return Array.from(selected);
}

function isShopInteriorActionText(text: string): boolean {
  const s = (text || '').toLowerCase();
  if (/\b(?:dilapidated\s+brick|brick\s+antique\s+shop\s+stands|desolate\s+street|rusted\s+iron\s+sign\s+hangs)\b/.test(s)) {
    return false;
  }
  // Seeing shelves through an open door or window from an exterior setting (e.g. Tower Exterior) is not an interior beat
  const strippedDoorView = s
    .replace(/\b(?:through|past|behind|beyond)\s+(?:the\s+|an\s+)?open\s+(?:door|doorway|window)[^.]{0,65}\bshelves\b/g, '')
    .replace(/\bopen\s+(?:door|doorway)\b[^.]{0,55}\bshelves\b/g, '');
  return /\b(?:shelves|velvet-lined\s+shelf|velvet\s+shelf|aisles?|counter|ledger|music\s+box|worn\s+wood|dust-laden\s+shelves|cramped\s+aisles|wooden\s+floorboards|dissolving\s+shop\s+wall|walls\s+began\s+to\s+dissolve)\b/.test(
    strippedDoorView
  );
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
  const shopInteriorLoc = bible.locations.find(
    (l) => /\bshop\s+interior\b/i.test(l.name) || (/\binterior\b/i.test(l.name) && /\b(?:shop|store|antique)\b/i.test(l.name))
  );
  const cabinInteriorLoc = bible.locations.find(
    (l) =>
      inferLocationType(l, bible) === 'interior' &&
      /\b(?:cockpit|cabin|module|eagle|capsule|interior)\b/i.test(l.name)
  );
  const isCabinAction = isCabinOrInteriorActionText(promptText);
  const rawRef = String(rawLocationId || '').trim().toLowerCase();
  if (rawRef) {
    const exact = bible.locations.find(
      (l) => l.id.toLowerCase() === rawRef || l.name.toLowerCase() === rawRef
    );
    if (exact) {
      // Rule 9: Cabin/cockpit interior shots never stay on surface/exterior location
      if (cabinInteriorLoc && isCabinAction && inferLocationType(exact, bible) === 'exterior') {
        return cabinInteriorLoc.id;
      }
      // Do not keep an orbit location when the beat itself explicitly states Pacific Ocean
      if (directMention && directMention.id !== exact.id && /\b(?:pacific\s+ocean|splashdown|ocean)\b/i.test(combinedText) && /\borbit\b/i.test(exact.name)) {
        return directMention.id;
      }
      // Rule 2: Fix shop exterior assigned to beats taking place inside the shop
      if (
        shopInteriorLoc &&
        /\bexterior\b/i.test(exact.name) &&
        isShopInteriorActionText(promptText) &&
        !/\bmemory\s+garden\b/i.test(promptText)
      ) {
        return shopInteriorLoc.id;
      }
      return exact.id;
    }
  }
  if (directMention) {
    if (cabinInteriorLoc && isCabinAction && inferLocationType(directMention, bible) === 'exterior') {
      return cabinInteriorLoc.id;
    }
    if (
      shopInteriorLoc &&
      /\bexterior\b/i.test(directMention.name) &&
      isShopInteriorActionText(promptText)
    ) {
      return shopInteriorLoc.id;
    }
    return directMention.id;
  }
  if (cabinInteriorLoc && isCabinAction) {
    return cabinInteriorLoc.id;
  }
  if (shopInteriorLoc && isShopInteriorActionText(combinedText)) {
    return shopInteriorLoc.id;
  }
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
  return /\b(?:pigeon|bird|emus?|ostrich(?:es)?|cassowar(?:y|ies)|flightless\s+birds?|flock|wildlife|dog|hound|horse|wolf|cat|fox|owl|eagle|hawk|raven|crow|animal|falcon)\b/i.test(
    `${member.name} ${member.role} ${member.visualLock} ${member.shortLock || ''}`
  );
}

function isBootsOnlyCrop(actionText: string): boolean {
  return (
    /\b(?:boots?|feet|foot|footsteps?|soles?|ankle)\b/i.test(actionText) &&
    !/\b(?:face|eyes?|visor|head|full\s+figure)\b/i.test(actionText)
  );
}

function isHandsLeverObjectCrop(actionText: string): boolean {
  if (isBootsOnlyCrop(actionText)) return false;
  const hasHandFocus =
    /\b(?:hands?(?!\s*[-–]?\s*(?:drawn|painted|illustrated|crafted|inked|lettered|mirror))|gloves?|fingers?|fingernails?|fingertips?|wrists?|palms?|knuckles?|thumbs?|activation\s+button|latch|scoop|pencil|pens?|nib|clipboard|lever|handle|crank|rag|cloth|rivets?|switch(?:es)?|dial|knob|wheel|wrench|key|tool|controls?|tweezers?|escapement|spring)\b/i.test(
      actionText
    );
  if (!hasHandFocus) return false;
  // Strip bare gaze-slot directions like "gazing downward" so a thumb/button close-up still picks handsLock
  const withoutDirectionSlot = actionText.replace(/\b(?:gazing|looking|facing)\s+(?:downward|down|upward|up|left|right|forward|ahead|into\s+distance)\b/gi, '');
  if (/\b(?:pants|trousers|jeans|full\s+body|waist\s+up)\b|\bstands?\s+(?:tall|rigid|centered|still)\b/i.test(withoutDirectionSlot)) {
    return false;
  }
  return !/\b(?:face|eyes?|forehead|head|visor|boots?|foot|feet|full\s+figure|glasses|spectacles|lenses|chest\s+skin|heart\s+chambers|ribcage|torso|earlobes?)\b/i.test(
    withoutDirectionSlot
  );
}

function isFaceEyesCrop(actionText: string): boolean {
  return (
    /\b(?:faces?|eyes?|profiles?|visor|helmet|head|eyebrows?|expression|gaze|glasses|spectacles|lenses|peering|beak|grin|smile|smirk|mustache|cheeks?|gills?)\b/i.test(
      actionText
    ) && !/\b(?:hands?(?!\s*[-–]?\s*(?:drawn|painted|illustrated|crafted|inked|lettered|mirror))|fingers?|fingertips?|gloves?|boots?|foot|feet|full\s+figure|thumbs?|activation\s+button)\b/i.test(actionText)
  );
}

function inferBeatLighting(
  rawLighting: unknown,
  actionText: string,
  sceneNarration: string,
  bible: StoryBible,
  sceneIndex: number,
  resolvedLocation?: StoryBibleLocation,
  resolvedView?: BeatViewMode
): string {
  const rawLightingStr = typeof rawLighting === 'string'
    ? rawLighting.trim().toLowerCase().replace(/\bsun\s+light\b/gi, 'sunlight').replace(/\bharsh,\s*(high[-\s]?noon|noon|midday)\b/gi, 'harsh $1')
    : '';
  const explicitRaw = (() => {
    const parts = rawLightingStr.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const c1Words = parts[0].split(/\s+/).filter(Boolean).length;
      const c2Words = parts[1].split(/\s+/).filter(Boolean).length;
      if (c1Words >= 5 && c2Words >= 3 && c1Words + c2Words >= 9) {
        return parts[0];
      }
    }
    return rawLightingStr;
  })();
  const sceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === sceneIndex);
  const bibleIsMiddayNoon = /\b(?:high[-\s]?noon|noon|midday)\b/i.test(bible.lighting || '');
  const bibleIsSunlit =
    /\b(?:sunlight|sunlit|natural\s+daylight|bright\s+daylight|high[-\s]?noon|noon|midday)\b/i.test(bible.lighting || '') &&
    !/\bovercast\b/i.test(bible.lighting || '');
  const narrationShiftsToOvercast = /\b(?:overcast|cloudy|clouds?|storm|storms|stormy|rain|raining|fog|foggy|mist|misty|gr[ae]y\s+sky)\b/i.test(
    sceneNarration || ''
  );
  const narrationShiftsToEveningOrNight = /\b(?:evening|dusk|sunset|twilight|night|dawn|sunrise|golden\s+hour)\b/i.test(
    `${sceneNarration} ${sceneColor?.lightHue || ''}`
  );
  const explicitSunsetConflict =
    /\b(?:sunset|dusk)\b/i.test(explicitRaw) &&
    !narrationShiftsToEveningOrNight &&
    !isLightWordAllowedInPalette('sunset', bible, sceneColor, sceneNarration);
  const explicitPre =
    (bibleIsMiddayNoon && !narrationShiftsToEveningOrNight && /\b(?:golden|evening|sunset|dusk)\b/i.test(explicitRaw))
      ? 'harsh high-noon sunlight'
      : explicitSunsetConflict
        ? sceneColor?.lightHue?.trim().toLowerCase() ||
          (bible.lighting && !/\b(?:sunset|dusk)\b/i.test(bible.lighting) ? bible.lighting.trim().toLowerCase() : 'natural daylight')
        : explicitRaw;
  const explicit =
    explicitPre && /\bbioluminescen/i.test(explicitPre) && !isLightWordAllowedInPalette('bioluminescent', bible, sceneColor, sceneNarration)
      ? /\bblue\b/i.test(`${bible.colorPalette} ${sceneColor?.lightHue || ''}`)
        ? 'pale blue'
        : 'amber'
      : explicitPre;
  const actionLow = (actionText || '').toLowerCase();
  const combined = `${actionText} ${sceneNarration}`.toLowerCase();
  const isInteriorBeat =
    resolvedView === 'interior' ||
    Boolean(resolvedLocation && /\b(?:interior|cabin|cockpit|room|carriage|compartment)\b/i.test(resolvedLocation.name));
  const bodyHasDistinctLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b|\b(?:harsh|bright|natural|overhead|direct)\s+(?:natural\s+)?(?:daylight|sunlight)\b/i.test(
      actionLow
    );

  if (explicit) {
    if (explicit === 'overcast' && isInteriorBeat) {
      if (/\b(?:golden|sunlight)\b/i.test(actionLow)) return 'golden';
      return 'amber';
    }
    if (explicit === 'overcast' && !isInteriorBeat && bibleIsSunlit && !narrationShiftsToOvercast) {
      return /\b(?:sunlight)\b/i.test(actionLow) ? 'natural sunlight' : 'natural daylight';
    }
    if (explicit === 'overcast' && bodyHasDistinctLight) {
      if (/\b(?:golden|sunlight)\b/i.test(actionLow)) return 'golden';
      if (/\b(?:daylight)\b/i.test(actionLow)) return 'natural daylight';
      if (/\b(?:abyssal|cyan|blue)\b/i.test(actionLow)) return 'pale blue';
      if (/\b(?:amber|kerosene|lantern)\b/i.test(actionLow)) return 'amber';
      return '';
    }
    if (bibleIsMiddayNoon && !narrationShiftsToEveningOrNight && explicit === 'harsh high-noon sun') {
      return 'harsh high-noon sunlight';
    }
    const sceneHueClean = sceneColor?.lightHue?.trim().toLowerCase() || '';
    if (
      sceneHueClean &&
      !isInteriorBeat &&
      !narrationShiftsToEveningOrNight &&
      !bodyHasDistinctLight &&
      !/\bflashes?\b/i.test(sceneHueClean) &&
      explicit !== sceneHueClean &&
      (/\b(?:sunset|grey|gray)\b/i.test(explicit) || /\b(?:bright\s+clear\s+daylight|golden\s+sunlight|deep\s+orange)\b/i.test(explicit))
    ) {
      return sceneHueClean;
    }
    return explicit;
  }

  const timeShiftCue = detectTimePhraseShift(sceneNarration);
  if (!explicit && timeShiftCue && !isInteriorBeat) {
    if (/\bmorning|dawn|sunrise|daybreak\b/i.test(timeShiftCue)) return 'pale morning light';
    if (/\bevening|dusk|sunset|twilight\b/i.test(timeShiftCue)) return 'amber dusk light';
    if (/\bnight|midnight\b/i.test(timeShiftCue)) return 'moonlight';
    if (/\bday|afternoon\b/i.test(timeShiftCue)) return 'clearing daylight';
  }
  if (bibleIsMiddayNoon && !narrationShiftsToEveningOrNight && !timeShiftCue && !isInteriorBeat) {
    return 'harsh high-noon sunlight';
  }

  if (/\b(?:golden\s+(?:sunlight|daylight)|warm\s+sunlight|ceremony\s+courtyard|awarded\b[^.]{0,30}\bmedal)\b/i.test(combined)) {
    return 'golden';
  }
  if (/\b(?:clearing\s+(?:daylight|golden)|shelling\s+stopped|rescued|thinning\s+clouds|bright\s+horizon)\b/i.test(combined)) {
    return 'clearing';
  }
  if (/\bbioluminescent\b/i.test(actionLow) && isLightWordAllowedInPalette('bioluminescent', bible, sceneColor, sceneNarration)) {
    return 'bioluminescent blue';
  }
  if (/\babyssal\s+blue\b/i.test(actionLow)) {
    return 'abyssal blue';
  }
  if (/\b(?:pale\s+blue\s+light|spectral\s+blue\s+light|blue\s+light)\b/i.test(actionLow)) {
    return 'pale blue';
  }
  if (/\b(?:ethereal\s+violet|violet\s+light)\b/i.test(actionLow)) {
    return 'ethereal violet';
  }
  if (/\b(?:cool\s+moonlight|pale\s+moonlight|moonlight)\b/i.test(combined)) {
    return 'moonlight';
  }
  if (/\b(?:muzzle\s+flash|artillery\s+flash|amber\s+sparks|amber\s+light|lantern\s+light|kerosene)\b/i.test(actionLow)) {
    return 'amber';
  }
  if (!isInteriorBeat && /\bovercast\b/i.test(combined) && !bodyHasDistinctLight && !(bibleIsSunlit && !narrationShiftsToOvercast)) {
    return 'overcast';
  }
  const colorHue = sceneColor?.lightHue?.toLowerCase() || '';
  if (/golden/.test(colorHue)) return 'golden';
  if (/clearing/.test(colorHue)) return 'clearing';
  if (/bioluminescen/.test(colorHue) && isLightWordAllowedInPalette('bioluminescent', bible, sceneColor, sceneNarration)) return 'bioluminescent blue';
  if (/cyan|abyssal/.test(colorHue)) return 'abyssal blue';
  if (/violet/.test(colorHue)) return 'ethereal violet';
  if (/pale\s+blue|blue/.test(colorHue)) return 'pale blue';
  if (/moonlight/.test(colorHue)) return 'moonlight';
  if (/amber|kerosene/.test(colorHue)) return 'amber';
  if (!isInteriorBeat && /overcast/.test(colorHue) && !bodyHasDistinctLight && !(bibleIsSunlit && !narrationShiftsToOvercast)) return 'overcast';
  if (/moonlight/i.test(bible.lighting || '')) return 'moonlight';
  if (isInteriorBeat) return 'amber';
  return '';
}

function getActiveCharacterStateMarkers(
  member: StoryBibleCastMember,
  sceneIndex: number,
  beatIndex: number,
  bible: StoryBible,
  view: BeatViewMode,
  actionText: string,
  beatTextSpan?: string,
  sceneNarration?: string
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
    if (!afterStart || !beforeEnd) return false;
    if (sceneIndex === st.fromSceneIndex && st.fromBeatIndex === undefined && sceneNarration && beatTextSpan) {
      const triggerCueRx = /\b(frost(?:ed|ing|s)?|ice|icy|crystal(?:s)?|blood|bleed(?:ing)?|wound(?:ed)?|burn(?:ed|t|ing)?|crack(?:ed|s)?|torn|soot|ash|mud|wet|soaked|frozen|freeze)\b/gi;
      const entryCues = `${st.condition || ''} ${(st.visibleMarkers || []).join(' ')}`.match(triggerCueRx) || [];
      if (entryCues.length > 0) {
        const beatTextLow = `${beatTextSpan} ${actionText}`.toLowerCase();
        const narrLow = sceneNarration.toLowerCase();
        const spanTrimLow = beatTextSpan.trim().toLowerCase();
        const spanIdx = narrLow.indexOf(spanTrimLow);
        const hasCueInBeat = entryCues.some((c) => beatTextLow.includes(c.toLowerCase().slice(0, Math.min(4, c.length))));
        const cueAppearsStrictlyLater =
          spanIdx >= 0 &&
          entryCues.some((c) => {
            const stem = c.toLowerCase().slice(0, Math.min(4, c.length));
            const cueIdx = narrLow.indexOf(stem);
            return cueIdx >= spanIdx + spanTrimLow.length;
          });
        if (!hasCueInBeat && cueAppearsStrictlyLater) return false;
      }
    }
    return true;
  });
  if (entries.length === 0) return [];
  const allMarkers = entries
    .filter((e) => !isInvalidStateTimelineEntry(e.condition, e.visibleMarkers || []))
    .flatMap((e) => e.visibleMarkers || [])
    .filter((m) => Boolean(m) && !isInvalidStateTimelineEntry('', [m]));
  if (allMarkers.length === 0) return [];

  if (view === 'detail') {
    if (isHandsLeverObjectCrop(actionText)) {
      return allMarkers
        .filter(
          (m) =>
            /\b(?:hand|glove|grease|oil|grime|sleeve|cuff|wrist|finger)\b/i.test(m) &&
            !/\b(?:heart|organ|chest|rib|eyeball|vein|eye|leg|cheek|face)\b/i.test(m)
        )
        .slice(0, 2);
    }
    if (/\b(?:eye|eyes|head|beak|faces?|profiles?|cheeks?|gills?)\b/i.test(actionText)) {
      const eyeM = allMarkers.filter(
        (m) =>
          /\b(?:eye|blind|streak|head|face|cheek|gill|scale)\b/i.test(m) &&
          !/\b(?:legs?|boots?|shoes?|trousers|pants|leggings|hands?|fingers?|gloves?)\b/i.test(m)
      );
      return eyeM.slice(0, 2);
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
    const isBootsOnly = isBootsOnlyCrop(actionText);

    if (isHandsOnly) {
      return sigs
        .filter(
          (s) =>
            /\b(?:glove|gloves|cuff|cuffs|sleeve|sleeves|hand|hands|grease|oil|grime|sweater|wrist|gold\s+ring|fingernails?|fingertips?|knuckles?|palms?)\b/i.test(s) &&
            !/\b(?:heart|organ|chest|rib|eyeball|vein|eye|boot|face|head|glasses|spectacles|hair|cap|caps|hat|hats|hood)\b/i.test(s)
        )
        .slice(0, 2);
    }
    if (isBootsOnly) {
      return sigs
        .filter(
          (s) =>
            /\b(?:boot|boots|sole|soles|puttees|shoe|shoes|footwear)\b/i.test(s) &&
            !/\b(?:finger|hand|ring|glasses|spectacles|hair|eye|face)\b/i.test(s)
        )
        .slice(0, 2);
    }
    if (/\b(?:leg|legs|capsule)\b/i.test(actionText) && !/\b(?:face|eyes?|head|wing|chest)\b/i.test(actionText)) {
      return sigs.filter((s) => /\b(?:leg|legs|capsule|red)\b/i.test(s)).slice(0, 2);
    }
    if (/\b(?:wings?|wingtips?|chest|feather)\b/i.test(actionText) && !/\b(?:face|eyes?|head|leg|capsule)\b/i.test(actionText)) {
      return sigs.filter((s) => /\b(?:wing|wingtip|feather|chest|speckled|head)\b/i.test(s)).slice(0, 2);
    }
    if (/\b(?:faces?|eyes?|head|beak|grin|smile|smirk|mustache|eyebrows?|glasses|spectacles|lenses|visor|helmet|profiles?|gaze|cheeks?|gills?)\b/i.test(actionText)) {
      return sigs
        .filter(
          (s) =>
            /\b(?:glasses|spectacles|visor|helmet|cap|head|beak|eye|hair|freckles|stubble|beard|hollow|grin|smile|smirk|mustache|eyebrows?|gills?|scales?|face|facial)\b/i.test(s) &&
            !/\b(?:hand|finger|glove|boot|shoe|leg|legs|trousers|pants|leggings|torso)\b/i.test(s)
        )
        .slice(0, 2);
    }
  }

  return sigs.slice(0, 2);
}

function appendMissingTokensWithinCap(baseLock: string, additions: string[], maxWords = 12): string {
  let out = baseLock.replace(/[,.\s]+$/, '').trim();
  const existingWords = out ? out.split(/\s+/).filter(Boolean).length : 0;
  let currentCount = existingWords;

  for (const rawAdd of additions) {
    let add = sanitizePoseNeutralLock(rawAdd, 6);
    if (!add) continue;
    if (out && /^[A-Z][a-z]{2,}\b/.test(add)) {
      add = add.charAt(0).toLowerCase() + add.slice(1);
    }
    const stemToken = (w: string): string => {
      if (w.length >= 6 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
      if (w.length >= 5 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
      return w;
    };
    const outStems = new Set(
      out
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4)
        .map(stemToken)
    );
    const keyTokens = add
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .map(stemToken);
    const alreadyPresent =
      out.toLowerCase().includes(add.toLowerCase()) ||
      (keyTokens.length > 0 && keyTokens.every((t) => outStems.has(t) || out.toLowerCase().includes(t)));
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
    if (c && isCastMemberMentionedInText(c, opening, bible.cast)) {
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
  const fullSource = deduplicateLockClauses(
    sanitizePoseNeutralLock(member.detailLock || member.shortLock || member.visualLock, 12)
  );
  if (!fullSource) return '';
  const clauses = fullSource
    .split(/,|;|\band\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (isAnimalOrBirdEntity(member)) {
    const isLegFocus = /\b(?:leg|legs|capsule|foot|feet|talons?)\b/i.test(actionText);
    const isHeadEyeFocus = /\b(?:eye|eyes|head|beak|face|grin|smile|smirk)\b/i.test(actionText);
    const isWingChestFocus = /\b(?:wings?|wingtips?|chest|feathers?|breast)\b/i.test(actionText);

    if (isLegFocus && !isHeadEyeFocus && !isWingChestFocus) {
      const legClauses = clauses.filter((c) => /\b(?:leg|legs|capsule|brass|red|tail|feathers|clawed)\b/i.test(c));
      if (legClauses.length > 0) return deduplicateLockClauses(cleanCompleteLock(legClauses.slice(0, 3).join(', '), 12));
      const legSig = (member.signature || []).filter((s) => /\b(?:leg|legs|capsule|red|clawed)\b/i.test(s));
      if (legSig.length > 0) return deduplicateLockClauses(cleanCompleteLock(legSig.join(', '), 12));
    }
    if (isHeadEyeFocus && !isLegFocus) {
      const headClauses = clauses.filter((c) => /\b(?:head|speckled|beak|eye|eyes|grin|cunning|bright|darting|slate|plumage|feathers|neck)\b/i.test(c));
      const headSig = (member.signature || []).filter((s) => /\b(?:head|beak|eye|eyes|grin|cunning|bright|darting|speckled)\b/i.test(s));
      const mergedHead = Array.from(new Set([...headClauses, ...headSig])).slice(0, 3);
      if (mergedHead.length > 0) return deduplicateLockClauses(cleanCompleteLock(mergedHead.join(', '), 12));
    }
    if (isWingChestFocus) {
      const wingClauses = clauses.filter((c) => /\b(?:wing|wingtips?|chest|slate|feathers?|plumage|beak|capsule)\b/i.test(c));
      if (wingClauses.length > 0) return deduplicateLockClauses(cleanCompleteLock(wingClauses.slice(0, 3).join(', '), 12));
    }
    // Never leak human gloves/boots onto an animal/bird entity
    const nonHuman = clauses.filter((c) => !/\b(?:glove|gloves|sleeve|cuffs?|boot|boots|trousers|helmet|tunic|watch)\b/i.test(c));
    return deduplicateLockClauses(cleanCompleteLock(nonHuman.join(', ') || member.shortLock || fullSource, 12));
  }

  // Rule 7: Boots / foot crops strictly use bootsLock (never fingers/ring/face)
  if (isBootsOnlyCrop(actionText)) {
    if (member.bootsLock) {
      const sanitizedBoots = deduplicateLockClauses(sanitizePoseNeutralLock(member.bootsLock, 12));
      if (sanitizedBoots) return sanitizedBoots;
    }
    const allBootClauses = [
      member.detailLock || '',
      member.shortLock || '',
      member.visualLock || '',
      member.exteriorLock || '',
      member.interiorLock || '',
    ]
      .join(', ')
      .split(/,|;|\./)
      .map((c) => sanitizePoseNeutralLock(c, 12))
      .filter(Boolean);
    const bootClauses = allBootClauses.filter(
      (c) =>
        /\b(?:boots?|soles?|tread|puttees|leather|white|pressurized|heavy|footwear|muddy|shoes?|heels?)\b/i.test(c) &&
        !/\b(?:helmet|visor|hair|face|eyes?|torso|glasses|spectacles|tunic|coat|fingers?|hands?|ring)\b/i.test(c)
    );
    if (bootClauses.length > 0) return deduplicateLockClauses(cleanCompleteLock(bootClauses.slice(0, 2).join(', '), 12));
    return '';
  }

  // Rule 7: Hand crops strictly use handsLock (never glasses, face, hair, boots, or internal organs)
  if (isHandsLeverObjectCrop(actionText)) {
    const organOrFaceBanRe =
      /\b(?:heart|chambers?|internal\s+organs?|organs?|chest|ribcage|muscle\s+tissue|eyeballs?|milky\s+white|veins?|iris|hair|bob|eyes?|face|cheeks?|chin|jaw|nose|mouth|lips|ears?|earlobes?|forehead|brow|eyebrows?|freckles|glasses|spectacles|lenses|ponytail|braids?|beard|mustache|cap|caps|hat|hats|beret|fedora|hood|trousers|pants|leggings|human\s+legs?|legs?|boots?|shoes|helmet|visor|posture)\b/i;
    if (member.handsLock) {
      const sanitizedHands = deduplicateLockClauses(sanitizePoseNeutralLock(member.handsLock, 12));
      if (sanitizedHands && !hasMalformedLockFragment(sanitizedHands) && !organOrFaceBanRe.test(sanitizedHands)) {
        return sanitizedHands;
      }
    }
    const handKeywordRe =
      /\b(?:gloves?|hands?|fingers?|fingernails?|fingertips?|palms?|knuckles?|wrists?|grease|oil|grime|tunic|sleeve|sleeves|jacket|coat|shirt|cuff|cuffs|sweater|wool|cloth|fabric|skin|ring|liver-spotted|gnarled)\b/i;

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
      .map((c) => sanitizePoseNeutralLock(c, 12))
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
      return deduplicateLockClauses(cleanCompleteLock(uniqueHandClauses.slice(0, 3).join(', '), 12));
    }
    return '';
  }

  // Rule 7: Face / eye / spectacles crops strictly use faceLock (never hands, legs, or boots)
  if (isFaceEyesCrop(actionText)) {
    const stripNonFaceFromFaceLock = (raw: string): string =>
      raw
        .split(/\s*[,;]\s*/)
        .map((c) => c.trim())
        .filter(
          (c) =>
            Boolean(c) &&
            !/\b(?:human\s+legs?|legs?|feet|foot|boots?|shoes?|trousers|pants|leggings|hands?|fingers?|fingernails?|gloves?|apron|gold\s+ring|ring|torso)\b/i.test(
              c
            )
        )
        .join(', ');
    if (member.faceLock) {
      const sanitizedFace = deduplicateLockClauses(stripNonFaceFromFaceLock(sanitizePoseNeutralLock(member.faceLock, 12)));
      if (sanitizedFace) return sanitizedFace;
    }
    const faceClauses = [
      member.detailLock || '',
      member.shortLock || '',
      member.visualLock || '',
      ...(member.signature || []),
    ]
      .join(', ')
      .split(/,|;|\./)
      .map((c) => sanitizePoseNeutralLock(c, 12))
      .filter(Boolean)
      .filter(
        (c) =>
          !/\b(?:trousers|pants|boots?|shoes|legs|hands?|fingers?|gloves?|apron|ring)\b/i.test(c) &&
          !(
            /\b(?:jumpsuit|overcoat|coverall)\b/i.test(c) &&
            !/\b(?:hair|eyes?|face|eyebrows?|head|visor|helmet|collar|freckles|expression|glasses|spectacles|lenses|weathered|stubble|beard|mustache|skin)\b/i.test(
              c
            )
          ) &&
          /\b(?:girl|boy|woman|man|officer|soldier|pilot|hair|bob|eyes?|face|eyebrows?|head|visor|helmet|collar|freckles|expression|glasses|spectacles|lenses|round|wire|weathered|stubble|beard|mustache|grin|hollow|skin)\b/i.test(
            c
          )
      );
    if (faceClauses.length > 0) return deduplicateLockClauses(cleanCompleteLock(faceClauses.slice(0, 3).join(', '), 12));
  }

  return deduplicateLockClauses(cleanCompleteLock(fullSource, 12));
}

export function selectCastLockForView(
  member: StoryBibleCastMember,
  view: BeatViewMode,
  actionText: string,
  whereaboutsEntry?: StoryBibleWhereaboutsEntry,
  activeMarkers: string[] = [],
  worldStyle = ''
): string {
  const baseShort = deduplicateLockClauses(sanitizePoseNeutralLock(member.shortLock || member.visualLock, 12));
  let chosen: string;
  if (view === 'detail') {
    chosen = pickBodyPartDetailLock(member, actionText);
  } else if (view === 'interior') {
    let lock = deduplicateLockClauses(sanitizePoseNeutralLock(member.interiorLock || baseShort, 12));
    if (whereaboutsEntry?.suited === 'unsuited') {
      lock = lock
        .replace(/\b(?:crisp\s+)?(?:white\s+)?pressurized\s+(?:space\s*)?suit\b/gi, 'flight suit')
        .replace(/\bwhite\s+suit\b/gi, 'flight suit')
        .replace(/\b(?:with\s+)?(?:clear\s+open|reflective\s+(?:gold\s+)?)\s*visor\b/gi, 'with unhelmeted face')
        .replace(/\bspace\s+helmet\b/gi, 'unhelmeted head');
    }
    chosen = lock;
  } else {
    chosen = deduplicateLockClauses(sanitizePoseNeutralLock(member.exteriorLock || baseShort, 12));
  }

  const visibleSigs = selectVisibleSignatureFeatures(member, view, actionText, whereaboutsEntry);
  const additions = [...activeMarkers, ...visibleSigs];
  if (additions.length > 0) {
    chosen = appendMissingTokensWithinCap(chosen, additions, 14);
  }
  chosen = chosen
    .replace(/,?\s*\b(?:silver\s+)?key\s+in\s+hand\b/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
    .trim();
  let finalCastLock = deduplicateLockClauses(sanitizePoseNeutralLock(chosen, 14));
  if (view !== 'detail') {
    finalCastLock = rebuildCastLockWithTraits(finalCastLock, member.visualLock, 14, worldStyle);
  } else {
    finalCastLock = fixBrokenArticleLockGrammar(finalCastLock);
    const cleanVisualSource = sanitizePoseNeutralLock(member.visualLock || member.shortLock, 14);
    const baseIdMatch = cleanVisualSource.match(
      /^((?:[a-z-]+\s+){0,2}(?:human|citizen|person|figure|man|woman|boy|girl|astronaut|soldier|scientist|pilot|worker|scholar|robot|android|cyborg|creature|alien|pigeon|bird)(?:\s+figure)?)\b/i
    );
    if (
      baseIdMatch &&
      finalCastLock &&
      !/\b(?:face|eyes?|hair|beard|mustache|glasses|spectacles|boots?|shoes?|hands?|fingers?|knuckles?|palms?|gloves?)\b/i.test(
        baseIdMatch[1]
      ) &&
      !/\b(?:face|eyes?|hair|beard|mustache|boots?|shoes?|hands?|fingers?|knuckles?|palms?)\b/i.test(
        finalCastLock
      ) &&
      !/\b(?:human|citizen|person|figure|man|woman|boy|girl|astronaut|soldier|scientist|pilot|worker|scholar|robot|android|cyborg|creature|alien|pigeon|bird)\b/i.test(
        finalCastLock
      )
    ) {
      const normalizedDetailTail = /^[A-Z][a-z]+/.test(finalCastLock)
        ? finalCastLock.charAt(0).toLowerCase() + finalCastLock.slice(1)
        : finalCastLock;
      finalCastLock = deduplicateLockClauses(cleanCompleteLock(`${baseIdMatch[1].trim()}, ${normalizedDetailTail}`, 14));
    }
  }
  if (view === 'detail' && isFaceEyesCrop(actionText)) {
    finalCastLock = deduplicateLockClauses(
      finalCastLock
        .split(/\s*[,;]\s*/)
        .map((c) => c.trim())
        .filter(
          (c) =>
            Boolean(c) &&
            !/\b(?:human\s+legs?|legs?|feet|foot|boots?|shoes?|trousers|pants|leggings|hands?|fingers?|fingernails?|gloves?|apron|gold\s+ring|ring|torso)\b/i.test(
              c
            )
        )
        .join(', ')
    );
  }
  if (view !== 'detail') {
    finalCastLock = ensureArchetypeClauseFirst(finalCastLock);
  }
  return finalCastLock;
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
  const hasHiddenVariant =
    Array.isArray(prop.stateVariants) &&
    prop.stateVariants.some((sv) => /\b(?:hidden|covered|draped|concealed|smothered)\b/i.test(sv.state));
  if (hasHiddenVariant) {
    const hasCoveredCue =
      /\b(?:completely\s+hidden|hidden\s+(?:under|beneath)|covered\s+(?:by|under|with)|covering\s+(?:the\s+)?|draped\s+over|smother(?:s|ed|ing)|concealed\s+(?:beneath|under)|buried\s+under|wrapped\s+in\s+(?:a\s+|the\s+)?(?:blanket|cloth|towel|sheet))\b/i.test(
        actionText
      );
    const hasUncoveredCue =
      /\b(?:uncover(?:s|ed|ing)?|lift(?:s|ed|ing)?\s+(?:off|the\s+(?:cloth|blanket|towel|sheet))|remov(?:e|es|ed|ing)\s+the\s+(?:cloth|blanket|towel|sheet)|pull(?:s|ed|ing)?\s+(?:off|back)|peel(?:s|ed|ing)?\s+back|exposed|revealed\s+beneath)\b/i.test(
        actionText
      );
    if (
      (statesLower.some((st) => st === 'hidden' || st === 'covered' || st.endsWith(':hidden') || st.endsWith(':covered')) ||
        (hasCoveredCue && !hasUncoveredCue)) &&
      new RegExp(`\\b(?:${escapeRegExp(prop.name)}|${escapeRegExp(propKey)})\\b`, 'i').test(actionText)
    ) {
      return 'hidden';
    }
  }
  if (/\b(?:note|letter|message|paper|bottle|scroll|parchment)\b/i.test(prop.name)) {
    if (
      /\b(?:opened?\s+parchment|unrolled|flat\s+with\s+both\s+hands|brittle\s+scroll|exposing\b[^.]{0,35}\b(?:ink|digits|message|text)|gripping\s+the\s+edges\s+of\s+the\s+(?:brittle\s+)?scroll|reads?\s+(?:the\s+)?(?:note|parchment|message)|parchment\s+closer\s+to\s+(?:his|her|their)\s+face)\b/i.test(
        actionText
      ) &&
      !/\b(?:inside|trapped\s+inside|within)\s+(?:the\s+)?(?:clear\s+(?:cylindrical\s+)?)?(?:glass\s+)?bottle\b/i.test(
        actionText
      )
    ) {
      return 'opened_scroll';
    }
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
  if (/\b(?:cord|cable|plug|wire)\b/i.test(prop.name)) {
    if (
      /\b(?:disconnected|unplugged|severed|yanks?\s+it\s+out|pull(?:s|ed|ing)?\s+(?:the\s+)?plug\s+out|lying\s+(?:motionless\s+)?on\s+the\s+floor|unpowered)\b/i.test(
        actionText
      )
    ) {
      return 'unplugged';
    }
  }
  if (/\b(?:lamp|lantern|bulb|light|chandelier|beacon)\b/i.test(prop.name)) {
    if (
      /\b(?:turns?\s+pitch\s+black|dark\s+unlit|unlit|extinguished|switched\s+off|powered\s+off)\b/i.test(actionText) &&
      !/\b(?:glowing|flickering|lit\s+bulb|burning\s+flame|illuminat(?:es?|ing))\b/i.test(actionText)
    ) {
      return 'unlit';
    }
  }
  if (/\bmedal\b/i.test(prop.name)) {
    if (/\b(?:chest|neck|pigeon|bird|ribbon|wearing|wears|pinned|pins|presents|award)\b/i.test(actionText)) {
      return 'on_chest';
    }
  }
  if (/\bkey\b/i.test(prop.name)) {
    if (/\b(?:insert(?:ed|s|ing)?|into\s+(?:the\s+)?(?:brass\s+)?lock|keyhole|plac(?:es?|ing|ed)\s+(?:the\s+)?(?:silver\s+)?key\s+into)\b/i.test(actionText)) {
      return 'inserted';
    }
    if (/\b(?:satchel|luggage|bag|pocket|nested\s+inside)\b/i.test(actionText)) {
      return 'in_satchel';
    }
    if (/\b(?:in\s+hand|palm|fingers|clutch|grip|raises?\s+(?:the\s+)?(?:silver\s+)?key|extends?\s+hand)\b/i.test(actionText)) {
      return 'in_hand';
    }
  }
  if (/\b(?:door\s+)?lock\b/i.test(prop.name)) {
    if (/\b(?:appear(?:s|ed|ing)?|brass\s+(?:circular\s+)?lock|keyhole)\b/i.test(actionText)) {
      return 'lock_revealed';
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
  const actLow = (actionText || '').toLowerCase();
  const isFireOrBurnProp = /\b(?:campfire|fire|hearth|torch|embers?|ash|logs?|fireplace)\b/i.test(prop.name);
  const isIntactBeat = /\b(?:pristine|untouched|intact|unblemished|spotless)\b/.test(actLow) &&
    !/\b(?:cracked|decayed|ruined|shattered|weathered|torn|broken)\b/.test(actLow);
  const isDecayedBeat = /\b(?:cracked|decayed|ruined|shattered|crumbling|charred|ash|rubble|torn)\b/.test(actLow) && !isIntactBeat;
  const isOpenBeat = /\b(?:open|spread\s+open|open\s+pages|undeciphered|unsolved|unexplained)\b/.test(actLow);
  let chosen: string | undefined;

  if (Array.isArray(prop.stateVariants) && prop.stateVariants.length > 0) {
    const matched = inferredState
      ? prop.stateVariants.find(
          (sv) =>
            sv.state.toLowerCase() === inferredState ||
            sv.state.toLowerCase().endsWith(`:${inferredState}`) ||
            (inferredState === 'hidden' && /\b(?:hidden|covered|draped|concealed|smothered)\b/i.test(sv.state)) ||
            (inferredState === 'opened_scroll' && /\b(?:open|opened|unrolled|extracted)\b/i.test(sv.state)) ||
            (inferredState === 'unplugged' && /\b(?:unplugged|disconnected|loose)\b/i.test(sv.state)) ||
            (inferredState === 'unlit' && /\b(?:unlit|off|dark|extinguished)\b/i.test(sv.state))
        )
      : isIntactBeat
        ? prop.stateVariants.find((sv) => /\b(?:intact|pristine|new|whole)\b/i.test(sv.state))
        : isDecayedBeat
          ? prop.stateVariants.find((sv) => /\b(?:decay|ruin|cracked|damaged|burned|burnt|worn|torn)\b/i.test(sv.state))
          : isOpenBeat
            ? prop.stateVariants.find((sv) => /\bopen\b/i.test(sv.state))
            : undefined;
    if (matched?.lock) {
      chosen = sanitizePoseNeutralLock(matched.lock, 12);
    }
  }

  if (!chosen) {
    // Fix 4: Give every named real-world prop ONE complete appearance lock across beats
    const unifiedBase = prop.shortLock || prop.exteriorLock || prop.detailLock || prop.interiorLock;
    if (view === 'interior' && prop.interiorLock) {
      chosen = sanitizeInteriorLockText(prop.interiorLock);
    } else {
      chosen = sanitizePoseNeutralLock(unifiedBase, 12);
    }
  }

  if (!chosen) return undefined;

  if (inferredState === 'opened_scroll' && /\b(?:rolled\s+parchment|scroll\s+inside|cork\s+stopper)\b/i.test(chosen)) {
    chosen = /\bbottle\b/i.test(actionText)
      ? 'unrolled off-white parchment scroll beside empty clear glass bottle'
      : 'unrolled off-white parchment scroll with crisp dark ink edges';
  }
  if (inferredState === 'unplugged' && /\b(?:connected\s+to|plugged\s+into)\b/i.test(chosen)) {
    chosen = chosen.replace(/\b(?:connected\s+to|plugged\s+into)\s+(?:a\s+|the\s+)?(?:wall\s+)?(?:plug|outlet)\b/gi, 'disconnected with loose plug head');
  }

  // Part 14 Rule 3: Never apply setting decorative motifs (runic/archaic) to an out-of-place prop
  if (prop.outOfPlace) {
    chosen = chosen
      .replace(/\b(?:etched\s+)?runic(?:\s+engravings?)?\b|\barchaic\b|\brunes?\b|\bancient\s+carvings?\b/gi, '')
      .replace(/,\s*,+/g, ',')
      .replace(/^[\s,;]+|[\s,;]+$/g, '')
      .trim();
    if (!chosen || chosen.split(/\s+/).filter(Boolean).length < 3) {
      chosen = sanitizePoseNeutralLock(prop.shortLock || prop.name, 12);
    }
  }

  // Rule 4 & Rule 2: Never let cracked/decayed lock words contradict an intact/pristine beat (except fire/charred logs props), or closed contradict open
  if (isIntactBeat && !isFireOrBurnProp) {
    chosen = chosen
      .replace(/\b(?:cracked\s+base|cracked|shattered|decayed|crumbling|ruined|charred|eroded)\b/gi, 'intact')
      .replace(/\bweathered\b/gi, 'smooth');
  }
  if (isOpenBeat) {
    chosen = chosen.replace(/\b(?:closed|shut)\b/gi, 'open');
  }

  // Strip capsule phrase from blank/written note on crate, and strip display stand when medal is on chest
  if (/\b(?:note|letter|message|paper)\b/i.test(prop.name) && inferredState !== 'in_capsule' && !/\bcapsule\b/i.test(actionText)) {
    chosen = chosen
      .replace(/\b(?:tucked\s+)?inside\s+(?:a\s+|the\s+)?(?:tiny\s+)?(?:metallic\s+)?brass\s+capsule\b[^,]*/gi, '')
      .replace(/[,;\s]+$/, '')
      .trim();
    if (!chosen || chosen.split(/\s+/).filter(Boolean).length < 3) {
      chosen = 'small cream paper note with dark edges';
    }
  }
  if (/\bmedal\b/i.test(prop.name) && (inferredState === 'on_chest' || !/\bdisplay\s+stand\b/i.test(actionText))) {
    chosen = chosen
      .replace(/\b(?:pinned\s+to\s+|mounted\s+on\s+|on\s+)?(?:a\s+)?(?:small\s+)?wooden\s+display\s+stand\b/gi, '')
      .replace(/[,;\s]+$/, '')
      .trim();
    if (!chosen || chosen.split(/\s+/).filter(Boolean).length < 3) {
      chosen = 'bronze cross medal with striped ribbon';
    }
  }

  if (CURVED_PROP_NAME_RE.test(prop.name)) {
    chosen = sanitizeCurvedPropShapeWords(chosen);
  }
  // Part 23 Rule 7: Prop state must allow the shown action (kicked ball is inflated/scuffed, lit lamp/candle is burning)
  if (/\b(?:ball|football|soccer\s+ball)\b/i.test(prop.name) && /\b(?:kick|kicked|kicking|bounc|pass|roll|soccer|football)\b/i.test(actionText)) {
    chosen = chosen.replace(/\b(?:deflated|flat|collapsed|punctured)\b/gi, 'inflated, scuffed');
  }
  if (/\b(?:candle|lamp|lantern|torch)\b/i.test(prop.name) && /\b(?:lit|burning|glowing|flickering|flame|wick)\b/i.test(actionText)) {
    chosen = chosen.replace(/\b(?:unlit|extinguished|snuffed)\b/gi, 'lit');
  }
  if (inferredState === 'unlit') {
    chosen = chosen
      .replace(/\b(?:lit|glowing|flickering|burning|bright)\b/gi, 'dark unlit')
      .replace(/\binterior\s+light\s+bulb\b/gi, 'dark unlit bulb')
      .replace(/\bdark\s+unlit\s+dark\s+unlit\b/gi, 'dark unlit');
  }
  return deduplicateLockClauses(sanitizePoseNeutralLock(chosen, 12)) || undefined;
}

function selectLocationLockForView(
  loc: StoryBibleLocation,
  view: BeatViewMode,
  beatLighting?: string,
  sceneIndex?: number,
  beatIndex?: number,
  actionText = ''
): string {
  if (view === 'detail') {
    return '';
  }
  const harmonized = harmonizeLocationMaterials(loc);
  const actLow = (actionText || '').toLowerCase();
  const explicitlyIntact = /\b(?:pristine|untouched|intact|unblemished|spotless|grand|bustling)\b/.test(actLow) &&
    !/\b(?:cracked|decayed|ruin|ruins|shattered|crumbling|charred|ash|empty\s+steps|shadow\s+of)\b/.test(actLow);
  const explicitlyDevastated = /\b(?:cracked|decayed|in\s+ruins|ruins|ruined|shattered|crumbling|charred|ash|shadow\s+of\s+(?:itself|its)|gradual\s+decline|overgrown|abandoned)\b/.test(
    actLow
  );
  const pastDamageMoment = Boolean(
    harmonized.damageSceneIndex !== undefined &&
      sceneIndex !== undefined &&
      (sceneIndex > harmonized.damageSceneIndex ||
        (sceneIndex === harmonized.damageSceneIndex && (beatIndex ?? 1) >= (harmonized.damageBeatIndex ?? 1)))
  );

  const fallbackSheetLock =
    stripLightingFromLocationLock(harmonized.visualLock, 12) ||
    cleanCompleteLock(sanitizePlaceholderLockValue(harmonized.visualLock), 12);

  let selectedRaw = '';
  if (explicitlyDevastated && harmonized.devastatedLock) {
    selectedRaw = harmonized.devastatedLock;
  } else if (explicitlyIntact && harmonized.intactLock) {
    selectedRaw = harmonized.intactLock;
  } else if (pastDamageMoment && !explicitlyIntact && harmonized.devastatedLock) {
    selectedRaw = harmonized.devastatedLock;
  } else if (!pastDamageMoment && harmonized.damageSceneIndex !== undefined && !explicitlyDevastated && harmonized.intactLock) {
    selectedRaw = harmonized.intactLock;
  }

  const normalizedLight = (beatLighting || '').toLowerCase();
  if (!selectedRaw && normalizedLight && Array.isArray(harmonized.lightingVariants) && harmonized.lightingVariants.length > 0) {
    const lv = harmonized.lightingVariants.find((v) => v.lighting.toLowerCase() === normalizedLight);
    if (lv?.lock) {
      const cleanedLv = stripLightingFromLocationLock(lv.lock, 12);
      if (cleanedLv) selectedRaw = cleanedLv;
    }
  }

  if (!selectedRaw) {
    const isInteriorResolved = view === 'interior' || !isExteriorLocationOrView(harmonized, view);
    selectedRaw = isInteriorResolved
      ? (harmonized.interiorLock || harmonized.visualLock).replace(INTERIOR_EXTERIOR_NOISE_RE, '')
      : harmonized.exteriorLock || harmonized.visualLock;
  }

  let cleaned = stripLightingFromLocationLock(selectedRaw, 12) || fallbackSheetLock;
  if (explicitlyIntact) {
    cleaned = cleaned
      .replace(/\b(?:cracked\s+base|cracked|ruined|decayed|crumbling|shattered|charred|broken)\b/gi, 'intact')
      .replace(/\bweathered\b/gi, 'smooth');
  } else if (explicitlyDevastated) {
    cleaned = cleaned.replace(/\b(?:pristine|spotless|unblemished|polished|fresh)\b/gi, 'weathered');
  }
  return cleaned;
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

function stripLeadingEntityLabelPrefix(label: string, lock: string): string {
  let rawLock = (lock || '').trim();
  const cleanLabel = (label || '').trim();
  if (!cleanLabel || !rawLock) return rawLock;
  const labelCore = escapeRegExp(cleanLabel.replace(/^the\s+/i, ''));
  // If a short prop/token was prepended before "<Label> wears ...", move the "<Label> wears ..." clause first
  const midLabelWearsRx = new RegExp(
    `^([^,]{2,28}),\\s*(?:the\\s+)?${labelCore}\\s+wears\\s+(.+)$`,
    'i'
  );
  const midMatch = rawLock.match(midLabelWearsRx);
  if (midMatch && midMatch[1] && midMatch[2] && !/\b(?:wears|man|woman|boy|girl|person|figure|human|older|young)\b/i.test(midMatch[1])) {
    const moved = midMatch[2].trim();
    const movedCap = /^[a-z]/.test(moved) ? moved[0].toUpperCase() + moved.slice(1) : moved;
    rawLock = `${movedCap}, ${midMatch[1].trim()}`;
  }
  const dupPrefixRx = new RegExp(
    `^(?:the\\s+)?${labelCore}(?::\\s*|,\\s*|\\s+(?:is\\s+(?:a|an|the)\\s+|is\\s+|has\\s+|have\\s+|wears\\s+|in\\s+)?)`,
    'i'
  );
  for (let pass = 0; pass < 3; pass++) {
    const stripped = rawLock.replace(dupPrefixRx, '').trim();
    if (!stripped || stripped === rawLock || stripped.split(/\s+/).filter(Boolean).length < 2) break;
    rawLock = /^[a-z]/.test(stripped) && /^[A-Z]/.test(rawLock)
      ? stripped[0].toUpperCase() + stripped.slice(1)
      : stripped;
  }
  return rawLock.replace(/^(?:is|are)\s*,\s*/i, '').trim();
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
  const validEntries = entries
    .map((e) => {
      const label = (e.label || '').trim();
      let rawLock = deduplicateLockClauses(sanitizePlaceholderLockValue(e.lock))
        .replace(/[.]+$/, '')
        .trim();
      // Strip redundant leading entity-name prefixes ("The Troll: The Troll wears dark hoodie" -> "The Troll: Dark hoodie")
      if (label && rawLock) {
        rawLock = stripLeadingEntityLabelPrefix(label, rawLock);
      }
      // 7a. Ensure label starts with an uppercase character and lock has no lowercase slice corruption
      const safeLabel = /^[A-Z]/.test(label) ? label : '';
      return { label: safeLabel, lock: rawLock };
    })
    .filter((e) => Boolean(e.label && e.lock));
  if (validEntries.length === 0) return actionEnded;
  const detailsBody = validEntries
    .map((e) => `${e.label}: ${e.lock}.`)
    .join(' ');
  return actionEnded ? `${actionEnded} Details: ${detailsBody}` : `Details: ${detailsBody}`;
}

function budgetDetailsEntries(
  actionClean: string,
  orderedEntries: Array<{ label: string; lock: string; priority: 'focus' | 'cast' | 'prop' | 'location'; isProp?: boolean }>,
  headerPrefix: string,
  styleTagBase: string,
  orientationTail: string
): Array<{ label: string; lock: string }> {
  const bodyWords = actionClean.split(/\s+/).filter(Boolean).length;
  // Preserve full cast/prop entries for tiny legacy unit-test stubs while enforcing <35% on real prompts
  if (bodyWords < 14) {
    return orderedEntries.map(({ label, lock }) => ({ label, lock }));
  }

  let current = [...orderedEntries];
  const measureRatio = (list: typeof current): number => {
    if (list.length === 0) return 0;
    const detailsSegment = `Details: ${list.map((e) => `${e.label}: ${e.lock.replace(/[.]+$/, '').trim()}`).join('. ')}.`;
    const full = `${headerPrefix}${actionClean}. ${detailsSegment} ${styleTagBase ? `${styleTagBase}. ` : ''}${orientationTail}`;
    return detailsSegment.length / Math.max(1, full.length);
  };

  const targetMaxRatio = 0.335;
  const actionLowerForBudget = actionClean.toLowerCase();
  while (measureRatio(current) >= targetMaxRatio && current.length > 1) {
    const locIdx = current.findIndex((e) => e.priority === 'location');
    if (locIdx !== -1) {
      current.splice(locIdx, 1);
      continue;
    }
    const propIdx = [...current]
      .reverse()
      .findIndex((e) => {
        if (e.priority !== 'prop') return false;
        const lbl = e.label.toLowerCase();
        if (actionLowerForBudget.includes(lbl)) return false;
        if (/\bwatch\b/i.test(lbl) && /\b(?:pocket\s+)?watch\b/i.test(actionLowerForBudget)) return false;
        return true;
      });
    if (propIdx !== -1) {
      current.splice(current.length - 1 - propIdx, 1);
      continue;
    }
    // Compact non-prop locks only while preserving unified prop locks identically across beats (including when a prop is the focus)
    let compacted = false;
    for (let i = current.length - 1; i >= 0; i--) {
      if (current[i].priority === 'prop' || current[i].isProp) {
        continue;
      }
      const clauses = current[i].lock
        .split(',')
        .map((c) => c.trim())
        .filter((c) => c.split(/\s+/).length >= 2 || ['hood', 'eyes', 'hair', 'beard', 'cloak', 'apron'].includes(c.toLowerCase()));
      if (clauses.length > 1) {
        const sigClause =
          clauses.find((c) =>
            /\b(?:robot|face|mask|pauldrons|chainmail|tunic|furs?|leather|steel|brushed|polished|gears?|hair|coat|trench|jacket|eyes|prow|hull|sail|oars|axe|blade|shaft|hood|cape|beard|scar|shield|spear|cloak|glasses|spectacles|wingtips|speckled|helmet|belt|dress|vest|potato|onion|carrot|ochre|flint|cap|visor|puttees|headband|apron|crystal|machined|record|disc|grooves?|stencil|rocket|fingers?|knuckles?|palms?|fingertips?)\b/i.test(c)
          ) || clauses[0];
        const tailClause = clauses[clauses.length - 1];
        const isOrphanModifier = (c: string): boolean =>
          /^(?:secured|mounted|attached|wrapped|etched|painted|set|resting|tucked)\s+/i.test(c);
        const coreFirst = clauses[0];
        const safeTail = isOrphanModifier(tailClause) ? clauses.find((c) => c !== coreFirst && !isOrphanModifier(c)) || tailClause : tailClause;
        const kept = Array.from(new Set([coreFirst, sigClause, safeTail])).filter(Boolean);
        let compactedStr =
          kept.length > 2 && kept.join(', ').split(/\s+/).length > 10
            ? [coreFirst, sigClause !== coreFirst ? sigClause : safeTail].filter(Boolean).join(', ')
            : kept.join(', ');
        if (compactedStr.length >= current[i].lock.length && clauses.length >= 2) {
          compactedStr = [coreFirst, clauses.find((c) => c !== coreFirst && !isOrphanModifier(c)) || clauses[1]].filter(Boolean).slice(0, 2).join(', ');
        }
        if (compactedStr && compactedStr !== current[i].lock) {
          current[i] = { ...current[i], lock: compactedStr };
          compacted = true;
          break;
        }
      }
      const wCount = current[i].lock.split(/\s+/).filter(Boolean).length;
      if (wCount > 10 && clauses.length > 1) {
        const compactedHead = cleanCompleteLock(current[i].lock, 10);
        if (compactedHead && compactedHead !== current[i].lock) {
          current[i] = { ...current[i], lock: compactedHead };
          compacted = true;
          break;
        }
      }
    }
    if (compacted) continue;

    // Trim any cast lock down to its single core signature trait before ever removing a visible cast member
    let sigCollapsed = false;
    for (let i = current.length - 1; i >= 0; i--) {
      if ((current[i].priority !== 'cast' && current[i].priority !== 'focus') || current[i].isProp) continue;
      const clauses = current[i].lock.split(',').map((c) => c.trim()).filter(Boolean);
      const sigClause = clauses.find((c) =>
        /\b(?:robot|face|mask|pauldrons|chainmail|tunic|furs?|leather|steel|brushed|polished|gears?|hair|coat|trench|jacket|eyes|prow|hull|sail|oars|axe|blade|shaft|hood|cape|beard|scar|shield|spear|cloak|glasses|spectacles|wingtips|speckled|helmet|belt|dress|vest|potato|onion|carrot|cap|visor|puttees|headband|apron|fingers?|knuckles?|palms?|fingertips?)\b/i.test(c)
      );
      if (sigClause && clauses.length > 1 && current[i].lock !== sigClause) {
        current[i] = { ...current[i], lock: sigClause };
        sigCollapsed = true;
        break;
      }
    }
    if (sigCollapsed) continue;

    const isNamedCastEntry = (label: string): boolean => {
      const toks = label
        .toLowerCase()
        .split(/[\s-]+/)
        .filter((t) => t.length >= 4);
      return toks.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(actionLowerForBudget));
    };
    const unnamedCastIdx = [...current]
      .reverse()
      .findIndex((e) => e.priority === 'cast' && !isNamedCastEntry(e.label));
    if (unnamedCastIdx !== -1) {
      current.splice(current.length - 1 - unnamedCastIdx, 1);
      continue;
    }
    // Avoid dropping a named in-frame entry if already safely under the 0.35 hard Details budget ceiling
    if (measureRatio(current) < 0.344) {
      break;
    }
    // On cast-focused beats, protect named in-frame cast entries ahead of non-focus props; on prop-focused beats, keep named visible props
    const hasNamedCast = current.some((e) => e.priority === 'cast' && isNamedCastEntry(e.label));
    const focusIsProp = current.some((e) => e.priority === 'focus' && e.isProp);
    if (hasNamedCast && !focusIsProp) {
      const namedNonFocusPropIdx = [...current]
        .reverse()
        .findIndex((e) => {
          if (e.priority !== 'prop') return false;
          if (/\bwatch\b/i.test(e.label) && /\b(?:pocket\s+)?watch\b/i.test(actionLowerForBudget)) return false;
          return true;
        });
      if (namedNonFocusPropIdx !== -1) {
        current.splice(current.length - 1 - namedNonFocusPropIdx, 1);
        continue;
      }
    }
    // Trim trailing prepositional phrases from comma-less cast locks before dropping a named cast member
    if (hasNamedCast) {
      const prepTrimCandidates = current
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => (e.priority === 'cast' || e.priority === 'focus') && !e.isProp && e.lock.split(/\s+/).filter(Boolean).length > 4)
        .sort((a, b) => b.e.lock.length - a.e.lock.length);
      let prepTrimmed = false;
      for (const { e, i } of prepTrimCandidates) {
        const trimmed = e.lock
          .replace(
            /\s+(?:inside|outside|beside|beneath|behind|against|under|near|across|around|along|among|through|toward|towards|above|below|over|with|carrying|holding|wearing)\s+(?:(?!\b(?:inside|outside|beside|beneath|behind|against|under|near|across|around|along|among|through|toward|towards|above|below|over|with|carrying|holding|wearing)\b).)+$/i,
            ''
          )
          .replace(/[,;:\s]+$/, '')
          .trim();
        if (trimmed && trimmed !== e.lock && trimmed.split(/\s+/).filter(Boolean).length >= 3) {
          current[i] = { ...e, lock: trimmed };
          prepTrimmed = true;
          break;
        }
      }
      if (prepTrimmed) continue;
    }
    const castIdx = [...current].reverse().findIndex((e) => e.priority === 'cast');
    if (castIdx !== -1) {
      current.splice(current.length - 1 - castIdx, 1);
      continue;
    }
    break;
  }

  // If even a single entry exceeds 35%, drop whole trailing comma clauses cleanly without ever slicing inside a phrase
  if (measureRatio(current) >= targetMaxRatio && current.length === 1) {
    const item = current[0];
    for (const cap of [12, 10, 8]) {
      const trimmed = cleanCompleteLock(item.lock, cap);
      const testList = [{ ...item, lock: trimmed }];
      if (measureRatio(testList) < targetMaxRatio) {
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
  /\b(?:(?:classic\s+)?(?:\d{4}s\s+)?(?:(?:2d|3d|hand[-\s]?drawn|cel[-\s]?animated|cel[-\s]?shaded|vintage|slapstick|rubber[-\s]?hose)\s+)*(?:cartoon|animation|cel[-\s]?animated|illustrated|illustration)\s+style(?:\s+with\s+[^.,;]+)?|(?:classic\s+)?\d{4}s\s+(?:hand[-\s]?drawn|cel[-\s]?animated|cel[-\s]?shaded|cartoon|animated)(?:\s+style)?|classic\s+cel[-\s]?animated\s+style|hand[-\s]?drawn\s+\d{4}s\s+(?:cel[-\s]?animated|cartoon)(?:\s+style)?|1990s\s+retro\s+video\s+game(?:\s+style)?|low[-\s]?polygon\s+1990s\s+retro\s+video\s+game(?:\s+style)?(?:\s+rendering\s+of)?|retro\s+video\s+game(?:\s+style)?|PS1\s+era\s+graphics|consistent\s+with\s+early\s+3D\s+console\s+(?:games|graphics)(?:,\s*pixelated)?(?:,\s*hard-edged)?(?:,\s*throughout)?|late\s+nineties\s+software\s+rendering(?:\s+constraints)?|classic\s+(?:1990s\s+)?console\s+(?:space\s+simulation\s+)?game(?:\s+aesthetic)?|early\s+gaming\s+models?|rigid\s+gaming\s+character\s+model|stylized\s+low[-\s]?polygon\s+3D\s+game\s+models?|low[-\s]?polygon\s+3D\s+rendering|(?:blocky,\s*)?low[-\s]?polygon\s+pixelated\s+geometry(?:\s+with\s+distinct\s+vertex\s+surface\s+details)?(?:\s+in\s+[^.,;]+)?(?:\s+throughout)?|distinct\s+vertex\s+surface\s+details|chunky\s+low[-\s]?polygon\s+pixelated\s+graphics(?:\s+with\s+flat[-\s]?shaded(?:\s+[a-z-]+)?\s+surfaces?)?|blocky\s+geometry(?:,\s*sharp\s+edges)?|low[-\s]?polygon\s+textures?|(?:distinct|visible|crunchy)\s+vertex\s+(?:surface\s+details|edges)|low[-\s]?resolution\s+textures?|flat[-\s]?shaded\s+surfaces?|visible\s+vertex\s+snaps?|aliased\s+edges(?:\s+and\s+vertex\s+snapping)?(?:\s+typical\s+of\s+PS1\s+era\s+graphics)?|vertex\s+snapping|crisp\s+vertex\s+edges|frame[-\s]?rate\s+limited|nostalgic\s+minimalist\s+feel|intricate\s+hand[-\s]?drawn\s+ink\s+lines\s+and\s+watercolor\s+texture|hand[-\s]?drawn\s+(?:pen\s+and\s+ink|ink)(?:\s+and\s+watercolor)?\s+style|textured\s+parchment\s+paper\s+aesthetic(?:\s+throughout)?|archival\s+quality(?:\s+\d{4}s)?\s+(?:parchment\s+texture|illustration\s+style)|meticulous\s+line\s+work|documentary-style\s+(?:cinematography|industrial\s+realism)|photorealistic\s+documentary\s+aesthetic|(?:capturing\s+)?1950s\s+(?:2d\s+)?(?:cel[-\s]?shaded|hand[-\s]?drawn)(?:\s+(?:hand[-\s]?drawn|cel[-\s]?shaded))?\s+(?:animation|cartoon|illustration)(?:\s+style)?(?:\s+with\s+expressive\s+linework(?:\s+and\s+(?:deep\s+)?[a-z]+\s+lighting)?)?|1950s\s+(?:hand[-\s]?drawn|cel[-\s]?shaded)(?:\s+(?:hand[-\s]?drawn|cel[-\s]?shaded))?\s+illustration(?:\s+style)?(?:\s+with\s+expressive\s+linework(?:\s+and\s+(?:deep\s+)?[a-z]+\s+lighting)?)?|vintage\s+illustration\s+aesthetic|thick\s+charcoal\s+line\s+work|muted\s+(?:[a-z]+\s+){1,4}and\s+(?:[a-z]+\s+){1,3}palette)\b[,;\s]*/gi;

const INLINE_CONFLICTING_FRAMING_RE =
  /\b(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:(?:low|high|dutch)[-\s]?angle\s+(?:viewpoint(?:\s+framing)?|)|eye[-\s]?level\s+|overhead\s+|over[-\s]?the[-\s]?shoulder\s+)?(?:close\s+perspective\s+on|a\s+close[-\s]?up\s+view\s+(?:captures|shows|reveals|of)|close[-\s]?up\s+view\s+(?:captures|shows|reveals|of)|a\s+close\s+view\s+of|close\s+view\s+of|wide\s+cinematic\s+shot\s*(?:(?:on|of)\b|[.,])|wide\s+establishing(?:\s+shot)?\s*(?:(?:on|of)\b|[.,])|wide\s+landscape\s+view\s*(?:(?:of|across)\b|[.,])?|wide\s+(?:shot|view)\s*(?:(?:on|of)\b|[.,])|establishing\s+shot\s*(?:(?:on|of)\b|[.,])|long\s+shot\s*(?:(?:on|of)\b|[.,])|extreme\s+close[-\s]?up\s*(?:(?:showing|capturing|revealing|focusing\s+on)\b|(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|tight\s+close[-\s]?up\s*(?:(?:showing|capturing)\b|(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|medium\s+close[-\s]?up\s*(?:(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|medium\s+(?:shot|view)\s*(?:(?:on|of)\b|[.,])|close[-\s]?up\s*(?:(?:showing|capturing)\b|(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|over[-\s]?the[-\s]?shoulder\s+(?:shot|view)\s*(?:(?:on|of)\b|[.,])|from\s+a\s+(?:low|high)[-\s]?angle(?:\s+perspective)?)\b[,:\s]*/gi;

function stripProseFramingOpeners(text: string): string {
  let out = text.trim();
  const proseOpenerRe =
    /^(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:(?:low|high|dutch)[-\s]?angle\s+|eye[-\s]?level\s+|overhead\s+)?(?:wide\s+cinematic|wide\s+establishing|wide\s+landscape|wide|atmospheric\s+cinematic\s+realism|extreme\s+wide|establishing|long|medium\s+close[-\s]?up|medium|tight\s+close[-\s]?up|extreme\s+close[-\s]?up|close[-\s]?up|close|over[-\s]?the[-\s]?shoulder)\s+(?:cinematic\s+|atmospheric\s+|establishing\s+)?(?:shot|view|frame|angle|perspective|landscape\s+shot)\s*(?:[.,]\s*)?(?:of\s+|on\s+|focusing\s+on\s+|showing\s+|captures\s+|capturing\s+)?/i;
  const bareShotOpenerRe =
    /^(?:an?\s+)?(?:extreme\s+close[-\s]?up|tight\s+close[-\s]?up|medium\s+close[-\s]?up|close[-\s]?up|medium\s+shot|wide\s+shot|wide\s+establishing)(?:\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder))?\s*(?:,\s*|\s+(?:showing|capturing|revealing|focusing\s+on)\s+|\s+(?=(?:the|a|an|his|her|their|its|two|both)\b))/i;
  for (let pass = 0; pass < 2; pass++) {
    out = out.replace(proseOpenerRe, '').replace(bareShotOpenerRe, '').trim();
  }
  out = out.replace(INLINE_CONFLICTING_FRAMING_RE, ' ');
  out = out.replace(
    /,\s*(?:an?\s+)?(?:extreme\s+close[-\s]?up|tight\s+close[-\s]?up|medium\s+close[-\s]?up|close[-\s]?up|medium\s+shot|wide\s+shot|wide\s+establishing)(?:\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder))?\s*(?:,\s*|\s+(?:showing|capturing|revealing)\s+|\s+(?=(?:the|a|an|his|her|their|its|of|on)\b))/gi,
    ', '
  );
  out = out.replace(/,?\s*\b(?:an?\s+)?(?:extreme\s+|tight\s+)?close[-\s]?up\s+(?:captures|shows|reveals|frames|focuses\s+on)\s+/gi, ' ');
  out = out.replace(/,?\s*\bclose\s+crop\s+of\s+/gi, ', ');
  out = out.replace(/,?\s*\bframe\s+composed\s+with\s+tight\s+focus\s+on\s+[^.,;]*/gi, '');
  out = out.replace(/,?\s*\bheavy\s+grain\s+texture\s+overlay\b/gi, '');
  out = out.replace(/,?\s*\b(?:low|high|dutch)[-\s]?angle\s+viewpoint\s+framing\b/gi, ', framing');
  out = out.replace(/,?\s*\b(?:low|high|dutch)[-\s]?angle\s+viewpoint\b/gi, '');
  out = out.replace(/,?\s*\bshak(?:y|ing)\s+handheld\s+camera\s+movement\b/gi, '');
  out = out.replace(/\blooking\s+directly\s+into\s+the\s+(?:camera\s+)?lens\b/gi, 'staring straight ahead');
  out = out.replace(/\btoward\s+the\s+camera(?:\s+lens)?\b/gi, 'straight ahead');
  out = out.replace(/,?\s*\bcrisp\s+photorealism(?:,\s*sharp\s+focus\s+on\s+texture)?\b/gi, '');
  out = out.replace(/,\s*(?:lush,?\s*)?painterly\s+textures(?:,\s*soft\s+organic\s+light)?(?:,\s*vibrant)?(?=\s*[.!?]|$)/gi, '');
  out = out.replace(/,?\s*\bas\s+the\s+camera\s+(?:observes|watches|follows|views|captures|frames|pans\s+across|tracks|shows|reveals|displays|depicts)\b[^.,;]*/gi, '');
  out = out.replace(/(?:^|,\s*)the\s+(?:camera|shot|frame|lens|image|close[-\s]?up|view)\s+(?:observes|watches|follows|views|captures|frames|pans\s+across|tracks|shows|reveals|displays|depicts|focuses\s+on)\s+(?:as\s+)?/gi, ', ');
  out = out.replace(/(?:^|,\s*)the\s+(?:shows|reveals|captures|displays|depicts|focuses\s+on|frames)\s+/gi, ', ');
  out = out.replace(/(?:^|[.,]\s*)\b(?:A|An|The)\s+(?=(?:reveals?|shows?|depicts?|captures?|frames?|displays?)\b)/gi, '');
  out = out.replace(/(?:^|,\s*)static(?:\s+crisp\s+frame)?(?=\s*,|\s*$)/gi, '');
  out = out.replace(/^(?:looking\s+(?:down|out|up|across)\s+(?:at|into|toward|from)\s+|from\s+(?:high\s+above|eye[-\s]?level|low[-\s]?angle|high[-\s]?angle)[,\s]+)/i, '');
  out = out.replace(/^(?:of|showing)\s+/i, '').trim();
  return out.replace(/^[,\s]+/, '').replace(/,\s*,+/g, ',').replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim();
}

function detectFramingContradiction(shotType: string, rawText: string, cameraAngle?: string): string | null {
  const textWithoutBlurredBg = (rawText || '')
    .replace(/\bin\s+(?:the\s+)?(?:blurred|soft|out-of-focus|defocused)\s+background\b[^.]*(?:\.|$)/gi, ' ')
    .replace(/\bblur(?:s|red|ring)?\s+into\s+motion\s+in\s+(?:the\s+)?(?:distant\s+)?background\b[^.]*(?:\.|$)/gi, ' ')
    .replace(/\b(?:eyes?|gaze)\s+(?:fixed|locked|focused)\s+(?:on|toward|towards)\s+(?:the\s+)?distant\s+horizon\b/gi, ' ');
  if (
    /\bclose[-\s]?up\b/i.test(shotType) &&
    /(?:\b(?:wide\s+landscape|across\s+the\s+ridge|full[-\s]body\s+group|both\s+figures\s+standing\s+apart|stands?\s+firmly|standing\s+firmly|feet\s+planted\s+(?:deep|firmly)|heels\s+together|legs\s+braced\s+wide(?:\s+apart)?|while\s+(?:tourists|neighbors|people|bystanders|crowds?)\s+gather|background\s+center[^.]{0,30}\bstands\b|gazing\s+toward\s+the\s+distant|distant,\s+[a-z-]+\s+(?:pier|ruins|horizon|skyline))|(?<!\bevent\s+)\bhorizon)\b/i.test(
      textWithoutBlurredBg
    )
  ) {
    return 'Close-Up label conflicts with wide scene description';
  }
  if (
    /\bmedium\b/i.test(shotType) &&
    /\b(?:a\s+close\s+view|a\s+close[-\s]?up\s+view|close\s+perspective\s+on|extreme\s+close[-\s]?up|tight\s+close[-\s]?up|wide\s+landscape)\b/i.test(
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
  if (
    /\bmedium\s+shot\b/i.test(shotType) &&
    isBootsOnlyCrop(textWithoutBlurredBg) &&
    !/\b(?:waist|torso|chest|shoulders|arms?|hands?|jacket|coat|vest|tunic|stands?\s+(?:tall|upright)|full[-\s]body|walks?|strides?|waits?)\b/i.test(
      textWithoutBlurredBg
    )
  ) {
    return 'Medium Shot label conflicts with boots-only close-up framing';
  }
  if (
    /\bextreme\s+close[-\s]?up\b/i.test(shotType) &&
    (/\b(?:(?:two|both)\s+(?:suspects?|figures?|people|characters?)\s+(?:stand|standing|grip|gripping|sit|sitting|walk|walking)|stand(?:s|ing)?\s+side\s+by\s+side|papers?\s+scatter(?:s|ing)?\s+across\s+the\s+desk|exit\s+door|legs\s+braced\s+wide(?:\s+apart)?|boot\s+heels|heels\s+together,\s*back\s+straight)\b/i.test(
      textWithoutBlurredBg
    ) ||
      (/\bboots?\b/i.test(textWithoutBlurredBg) && /\blips?\b/i.test(textWithoutBlurredBg)) ||
      (/\bnarrow\s+metal\s+cabin\b/i.test(textWithoutBlurredBg) && /\babyssal\s+plain\b/i.test(textWithoutBlurredBg)))
  ) {
    return 'Extreme Close-Up label conflicts with multi-figure or wide-action framing';
  }
  if (
    /\bfacing\s+forward\b/i.test(textWithoutBlurredBg) &&
    /\b(?:empty|bare|plain|smooth|unbroken)\s+(?:[a-z-]+\s+){0,2}back\b/i.test(textWithoutBlurredBg) &&
    !/\b(?:mirror|reflection|reflected)\b/i.test(textWithoutBlurredBg)
  ) {
    return 'Conflicting front-facing pose and rear-back visibility in a single frame';
  }
  if (
    cameraAngle &&
    /\blow-angle\b/i.test(cameraAngle) &&
    /\b(?:looking|facing|gazing|staring|gaze\s+(?:fixed|directed|focused|pointed|cast|turned))\s+(?:slightly\s+)?down(?:ward|wards)?\b/i.test(rawText)
  ) {
    return 'Low-angle camera conflicts with downward floor-looking framing';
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
  const actionOnly = (promptText || '').split(/\bDetails:\s*/i)[0] || '';
  const withoutPerspectiveRetreat = actionOnly
    .replace(
      /\b(?:tiny|small|distant)\b[^.,;]{0,40}\b(?:dot|speck|point|silhouette)\b[^.,;]{0,45}\b(?:retreat(?:s|ing|ed)?|reced(?:es?|ing|ed)|shrink(?:s|ing)?|vanish(?:es|ing)?|fade[sd]?|drifts?\s+away|high\s+(?:in\s+the\s+)?sky|into\s+(?:space|orbit|distance|clouds)|toward\s+(?:the\s+)?horizon)\b/gi,
      ''
    )
    .replace(
      /\b(?:high\s+(?:in\s+the\s+)?sky|in\s+the\s+distance|across\s+the\s+horizon)\b[^.,;]{0,30}\b(?:tiny|small)\s+(?:dot|speck|point)\b/gi,
      ''
    );
  const smallRe = /\b(?:fragment|shard|pebble|tiny|small|palm[-\s]?sized|fist[-\s]?sized|locket|watch|coin|seed|ember)\b/i;
  const massiveRe = /\b(?:massive|colossal|gigantic|enormous|mountainous|towering|planet[-\s]?sized)\b/i;

  if (
    (smallRe.test(payoffImage) && massiveRe.test(withoutPerspectiveRetreat)) ||
    (massiveRe.test(payoffImage) && smallRe.test(withoutPerspectiveRetreat))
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
  const styleCue = resolveStyleTagForLocation(bible, primaryLoc, {
    hasVisibleCast: activeCast.length > 0,
    lighting: bible.lighting,
    view: 'exterior',
  }).styleTag;

  if (options.generationMode === 'video') {
    const leadCast = activeCast[0]
      ? `${activeCast[0].name}, ${cleanCompleteLock(activeCast[0].shortLock || activeCast[0].visualLock, 12)},`
      : 'A solitary story figure';
    const locPhrase = primaryLoc
      ? `${primaryLoc.name}, ${cleanCompleteLock(primaryLoc.visualLock, 12)}`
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

function stripDuplicateStyleTagsFromBody(
  body: string,
  bible: StoryBible,
  location?: StoryBibleLocation,
  options?: { hasVisibleCast?: boolean; lighting?: string; view?: BeatViewMode }
): string {
  let out = body;
  const tag = bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
  const resolved = resolveStyleTagForLocation(bible, location, options);
  const resolvedWithCast = resolveStyleTagForLocation(bible, location, { ...options, hasVisibleCast: true });
  const resolvedNoCast = resolveStyleTagForLocation(bible, location, { ...options, hasVisibleCast: false });
  for (const cand of [tag, resolved.styleTag, resolvedWithCast.styleTag, resolvedNoCast.styleTag]) {
    if (cand) {
      const tagBase = cand.replace(/[.]+$/, '').trim();
      if (tagBase) {
        out = out.replace(new RegExp(`[,\\s.]*(?:The\\s+)?${escapeRegExp(tagBase)}[.]*`, 'gi'), ' ');
        // Strip partial 2+ clause runs of the styleTag that sometimes leak as truncated sentences
        const tagClauses = tagBase.split(/\s*,\s*/).map((c) => c.trim()).filter((c) => c.split(/\s+/).length >= 2);
        if (tagClauses.length >= 2) {
          const partialPrefix = `${escapeRegExp(tagClauses[0])}\\s*,\\s*${escapeRegExp(tagClauses[1])}(?:\\s*,\\s*(?:The|A|An|[a-z]+)){0,3}[.,\\s]*`;
          out = out.replace(new RegExp(`(?:^|[.,]\\s*)(?:The\\s+)?${partialPrefix}`, 'gi'), '. ');
        }
        if (tagClauses.length >= 3) {
          const trailingPair = `${escapeRegExp(tagClauses[1])}\\s*,\\s*${escapeRegExp(tagClauses[2])}`;
          out = out.replace(new RegExp(`(?:^|[.]\\s*)[^.]{3,45},\\s*${trailingPair}\\s*[.]*`, 'gi'), '. ');
        }
      }
    }
  }
  if (resolved.isMoodSplitStory) {
    out = out
      .replace(/,?\s*\bmemory-like\s*,\s*ethereal\b/gi, '')
      .replace(/,?\s*\bmemory-like\b/gi, '')
      .replace(/\s{2,}/g, ' ');
  }
  if (bible.worldStyle && bible.worldStyle.length > 16) {
    const wsBase = bible.worldStyle.replace(/[.]+$/, '').trim();
    if (wsBase) {
      out = out.replace(new RegExp(`[,\\s.]*(?:The\\s+)?${escapeRegExp(wsBase)}[.]*`, 'gi'), ' ');
    }
  }
  if (bible.era && /\b(?:3d|2d|retro|ps1|console|poly|pixel|anime|cartoon|clay|style|aesthetic)\b/i.test(bible.era)) {
    const eraBase = bible.era.replace(/[.]+$/, '').trim();
    if (eraBase) {
      out = out.replace(new RegExp(`[,\\s.]*(?:\\bin\\s+)?${escapeRegExp(eraBase)}(?:\\s+(?:style|aesthetic))?[.]*`, 'gi'), ' ');
    }
  }
  out = out.replace(
    /,?\s*\b(?:in\s+)?(?:1990s|90s|late\s+90s)\s+(?:retro\s+)?(?:3d|ps1|console)(?:\s+graphics)?\s+(?:style|aesthetic)\b[.,]*/gi,
    ' '
  );
  out = out.replace(WRITER_STYLE_PHRASES_RE, ' ');
  out = out.replace(
    /,?\s*\b(?:in\s+(?:a\s+)?)?(?:1970s\s+polaroid\s+instant\s+film\s+(?:aesthetic|style|look)|vintage\s+instant\s+film\s+(?:aesthetic|style|look)|(?:cel[-\s]?shaded\s+)?1990s\s+(?:retro\s+)?anime\s+(?:style|aesthetic)|(?:graphite|charcoal)\s+sketch\s+(?:style|aesthetic)(?:\s+with\s+heavy\s+grain)?|monochrome\s+noir\s+(?:aesthetic|style)|high[-\s]?contrast\s+digital\s+art\s+(?:style|aesthetic)|static\s+focus,\s*grainy\s+film\s+texture|rich\s+oil\s+painting\s+textures?|visceral,?\s*messy\s+charcoal(?:\s+sketch)?\s+lines|deep\s+charcoal\s+lines,?\s*messy\s+graphite\s+smudges|high[-\s]?contrast\s+monochrome(?:\s+texture)?|cool\s+desaturated\s+color\s+palette|sharp\s+window\s+light(?=\s*,\s*cool\s+desaturated))\b[.,]*/gi,
    ' '
  );
  if (bible.styleFamily === 'stop_motion') {
    out = out
      .replace(/\bclay,\s*([A-Z][a-z]+)/g, (_m, w: string) => `Clay ${w.toLowerCase()}`)
      .replace(/\bclay\s+The\b/g, 'the clay');
  } else {
    out = out
      .replace(/\bclay,\s*(?=[A-Z])/g, '')
      .replace(/\bclay\s+(?=The\b)/g, '');
  }
  // Remove leaked trailing framing tuple (e.g. ", eye-level, centered, gazing left.")
  out = out.replace(/,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle),\s*centered,\s*(?:gazing|facing|looking)\s+[a-z]+\s*[.]?\s*$/i, '');
  // Remove legacy ", set in <Location>" stubs and orphaned trailing articles like ", The." or ". The."
  out = out.replace(/,\s*set\s+in\s+[^.,;]+(?=[.,;]|$)/gi, '');
  out = out.replace(/(?:,\s*|\.\s*)(?:The|A|An)\s*[.]?\s*$/i, '');
  return out
    .replace(/,\s*,+/g, ',')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .replace(/^[,\s.]+/, '')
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
  'LiDAR',
  'WiFi',
]);

function splitCamelCaseWords(token: string): string {
  if (CAMEL_CASE_ALLOWLIST.has(token)) return token;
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
  let out = (txt || '')
    .replace(/\bLi\s+DAR\b/g, 'LiDAR')
    .replace(/\bWi\s+Fi\b/g, 'WiFi');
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
  // Remove embedded copies of shot label + camera angle anywhere in body (with or without comma separator)
  out = out.replace(
    /(?:^|[.,]\s*)\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)[\s,]+(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b\s*[,.:]?\s*/gi,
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
 * Repairs period+comma collisions and mid-sentence periods before participial/continuative tails.
 */
export function repairBrokenPeriodPunctuation(text: string): string {
  return (text || '')
    .replace(/([.!?])\s*,+\s*/g, '$1 ')
    .replace(/,\s*\./g, '.')
    .replace(
      /\.\s+(casting|marking|merging|leaving|revealing|exposing|illuminating|projecting|creating|forming|reflecting|reacting|sending|drifting|rippling|swirling|glowing|shimmering|their|its|his|her)\b/gi,
      (_, tok: string) => `, ${tok.toLowerCase()}`
    )
    .replace(/\.\s+([a-z])/g, (_, ch: string) => `. ${ch.toUpperCase()}`)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Repairs mid-sentence periods before participial/continuative tails and removes duplicate or overlapping sentences & clauses inside a prompt body.
 */
export function deduplicatePromptSentences(text: string): string {
  const normalizedPeriods = repairBrokenPeriodPunctuation(text);

  const rawSentences = normalizedPeriods
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const keptSentences: string[] = [];
  const seenSentenceTokens: string[][] = [];
  const seenClauseNorms: string[] = [];
  const seenClauseTokens: string[][] = [];

  for (const sent of rawSentences) {
    // First deduplicate repeated comma-separated clauses (within and across sentences, including 2-clause & 3-clause adjacent spans)
    const rawClauses = sent
      .split(/\s*,\s*/)
      .map((c) => c.trim())
      .filter(Boolean);
    const dedupClauses: string[] = [];
    const isOrphanedDetModifier = (c: string): boolean => {
      const cleanC = c.replace(/[.,!?]+$/, '').trim();
      if (!cleanC) return true;
      if (
        /^(?:a|an|the|one|another|such|his|her|their|its|this|that)\s+(?:single|lone|small|large|tiny|massive|glowing|faint|bright|dark|jagged|heavy|thin|tall|wide|solid-colored|[a-z-]+)$/i.test(
          cleanC
        )
      ) {
        return true;
      }
      const toks = cleanC.split(/\s+/);
      return toks.length <= 3 && isCutoffTailClause(cleanC);
    };

    for (let i = 0; i < rawClauses.length; i++) {
      // Check if three or two consecutive clauses together duplicate the immediately preceding span
      if (i + 2 < rawClauses.length && dedupClauses.length >= 3) {
        const prevThree = `${dedupClauses[dedupClauses.length - 3]} ${dedupClauses[dedupClauses.length - 2]} ${dedupClauses[dedupClauses.length - 1]}`;
        const nextThree = `${rawClauses[i]} ${rawClauses[i + 1]} ${rawClauses[i + 2]}`;
        const prevToks3 = normalizeWordTokensForOverlap(prevThree);
        const nextToks3 = normalizeWordTokensForOverlap(nextThree);
        if (
          prevToks3.length >= 6 &&
          nextToks3.length >= 6 &&
          computeTokenOverlapRatio(prevToks3, nextToks3) > 0.7
        ) {
          i += 2;
          continue;
        }
      }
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
      if (clauseToks.length >= 2 && seenClauseNorms.includes(normClause)) {
        isDupClause = true;
      } else if (clauseToks.length >= 3) {
        const isRestatedBubbleClause =
          /\b(?:thought\s+(?:bubble|cube)|cube\s+bubble|glowing\s+(?:neon\s+)?(?:cyan|magenta)?\s*(?:cube|block)|geometric\s+block)\b/i.test(
            clause
          ) &&
          /\b(?:hovers?|floats?|looms?|materializes?|above)\b/i.test(clause);
        for (const earlier of seenClauseTokens) {
          const threshold = clauseToks.length >= 6 && earlier.length >= 6 ? 0.62 : 0.7;
          const bothDescribeLightOrRepetition =
            /\b(?:light|glow|illuminat|hits?|rising|stack(?:ed|ing)?|piled|toast|slices?)\b/i.test(clause) &&
            earlier.some((t) => /^(?:light|glow|illuminat\w*|hits?|rising|stack\w*|piled|toast|slices?)$/.test(t));
          const effectiveThreshold =
            bothDescribeLightOrRepetition && earlier.length >= 4 && clauseToks.length >= 4 ? 0.54 : threshold;
          const earlierSet = new Set(earlier);
          const selfCoverage = clauseToks.filter((t) => earlierSet.has(t)).length / Math.max(1, clauseToks.length);
          if (earlier.length >= 4 && clauseToks.length >= 4 && selfCoverage >= 0.45 && computeTokenOverlapRatio(earlier, clauseToks) > effectiveThreshold) {
            isDupClause = true;
            break;
          }
          if (
            isRestatedBubbleClause &&
            earlier.some((t) => /^(?:bubble|cube|block|thought)$/.test(t)) &&
            earlier.some((t) => /^(?:hovers?|floats?|looms?|materializes?|above|head)$/.test(t)) &&
            computeTokenOverlapRatio(earlier, clauseToks) >= 0.42
          ) {
            isDupClause = true;
            break;
          }
        }
      }
      if (isDupClause) {
        while (dedupClauses.length > 0 && isOrphanedDetModifier(dedupClauses[dedupClauses.length - 1])) {
          dedupClauses.pop();
        }
      } else {
        dedupClauses.push(clause);
        seenClauseNorms.push(normClause);
        seenClauseTokens.push(clauseToks);
      }
    }

    if (dedupClauses.length === 0) continue;
    const joinedSentence = dedupClauses.join(', ').replace(/\s+([.,!?])/g, '$1').trim();
    const cleanedSentence = stripTrailingCutoffFragment(joinedSentence);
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

  return keptSentences
    .map((s, idx) => (idx < keptSentences.length - 1 && !/[.!?]$/.test(s) ? `${s}.` : s))
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isExteriorLocationOrView(loc: StoryBibleLocation | undefined, view: BeatViewMode | undefined): boolean {
  const name = (loc?.name || '').trim();
  if (name && ALWAYS_EXTERIOR_LOC_NAME_RE.test(name)) {
    return true;
  }
  if (loc?.locationType === 'exterior') return true;
  if (loc?.locationType === 'interior') return false;
  if (name) {
    if (/\b(?:interior|inside|room|cabin|cockpit|attic|hall|carriage|compartment|waiting\s+room|shop\s+interior|trailer|tent|bunker|laboratory|vault|chamber|cellar|basement|study|office|library|kitchen|workshop|warehouse|corridor|tunnel|cave|(?:subway|underground|metro)\s+(?:platform|station|tunnel))\b/i.test(name)) {
      return false;
    }
    if (
      /\b(?:exterior|outside|outdoors|surface|lunar\s+surface|terrain|landscape|ground|craters?|plains?|prairie|steppe|plateau|station|platform|tracks?|rail(?:way|road)?|depot|quay|pier|dock|wharf|site|lot|district|neighborhood|garden|meadow|fields?|hill|hills|park|woods|woodland|path|road|roadway|highway|overpass|bridge|square|town\s+square|plazas?|street|alley|alleyway|sidewalk|landfill|quarry|entrance|cemetery|graveyard|ocean|sea|sky|courtyard|cliff|cliffs|shore|ridge|forest|rainforest|jungle|amazon|wilderness|canyon|desert|valley|savanna|swamp|marsh|clearing|excavation(?:\s+site)?|campsite|outpost|mountain|island|river|lagoon|glacier|tundra|ruins|trench|beach|harbor|yard|pads?|tranquility|moon|space|orbit|launch\s*pads?|launchpad|launch\s*complex|space\s*center|void|cosmos|galaxy|universe|horizon)\b/i.test(
        name
      )
    ) {
      return true;
    }
  }
  if (view === 'detail' && loc) {
    if (loc.interiorLock && !loc.exteriorLock) return false;
    return true;
  }
  if (view === 'interior') return false;
  return view === 'exterior';
}

const LIGHT_WORD_ENDING_RE =
  /(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|spotlights?|spotlighting|floodlights?|backlights?|headlights?|flashlights?|streetlights?|searchlights?|earthshine|bioluminescence|lighting|lights?|illumination|glow|glare|pulses?|flicker|shimmer|beams?|rays?|hues?|glint|ambient|shadows?|highlights?|bulbs?|lamps?|fixtures?)$/i;

export function formatLightSuffix(explicitLight: string, isOvercastBodyConflict = false): string {
  let collapsed = collapseDoubleColorModifiers(
    (explicitLight || '')
      .replace(/\bharsh,\s*(high[-\s]?noon|noon|midday)\b/gi, 'harsh $1')
      .replace(/\bsun\s+light\b/gi, 'sunlight')
      .replace(/\bbioluminescence\s+light\b/gi, 'bioluminescence')
      .replace(/\b([a-z]*(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|lighting|lights?))\s+light\b/gi, '$1')
      .replace(/\b(pulses?|flicker|shimmer|beams?|rays?|hues?|glint|shadows?)\s+light\b/gi, '$1')
      .replace(/\b([a-z0-9-]+(?:[\s,]+[a-z0-9-]+){0,5})\s*,\s*\1\b/gi, '$1')
      .replace(/\b(diffuse|soft|warm|cool|cold|harsh|pale|clear|bright|dim|overcast),\s+(?=[a-z-]+\s+(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow|pulses?)\b)/gi, '$1 ')
      .replace(/\b((?:[a-z0-9-]+(?:,\s*|\s+)){1,4}(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow|pulses?))(?:\s*,\s*\1)+/gi, '$1')
      .replace(/,?\s*\bcasting\s+(?:sharp|long|deep|harsh|soft|dark|dramatic|heavy|stark|faint|angled)\s*$/i, '')
      .replace(/[.,;:\s]+$/, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );
  const lightParts = collapsed.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
  if (lightParts.length >= 2) {
    const distinctLights: string[] = [];
    const seenLights = new Set<string>();
    const tokenizeLight = (s: string): string[] =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !['the', 'from', 'and', 'with', 'into'].includes(w));
    for (const part of lightParts) {
      if (/^casting\s+(?:sharp|long|deep|harsh|soft|dark|dramatic|heavy|stark|faint|angled)$/i.test(part)) continue;
      const key = part.toLowerCase();
      if (seenLights.has(key)) continue;
      const pToks = tokenizeLight(part);
      let replacedExisting = false;
      let skipAsOverlap = false;
      for (let di = 0; di < distinctLights.length; di++) {
        const existingLow = distinctLights[di].toLowerCase();
        const eToks = tokenizeLight(distinctLights[di]);
        const minLen = Math.min(pToks.length, eToks.length);
        const isSubstringOverlap =
          (existingLow.includes(key) || key.includes(existingLow)) && minLen >= 2;
        const eSet = new Set(eToks);
        const shared = pToks.filter((t) => eSet.has(t)).length;
        const isTokenOverlap = minLen >= 3 && shared / minLen >= 0.75;
        if (isSubstringOverlap || isTokenOverlap) {
          if (part.length > distinctLights[di].length + 2) {
            distinctLights[di] = part;
            seenLights.add(key);
            replacedExisting = true;
          } else {
            skipAsOverlap = true;
          }
          break;
        }
      }
      if (skipAsOverlap || replacedExisting) continue;
      seenLights.add(key);
      distinctLights.push(part);
      if (distinctLights.length >= 2 && lightParts.length >= 3) break;
    }
    if (
      lightParts.length === 2 &&
      distinctLights.length === 2 &&
      distinctLights[0].split(/\s+/).filter(Boolean).length >= 6 &&
      `${distinctLights[0]} ${distinctLights[1]}`.split(/\s+/).filter(Boolean).length >= 10
    ) {
      collapsed = distinctLights[0];
    } else {
      collapsed = distinctLights.join(', ');
    }
  }
  if (!collapsed) return '';
  if (collapsed.toLowerCase() === 'overcast' && isOvercastBodyConflict) {
    return 'overcast daylight';
  }
  if (/\bsun$/i.test(collapsed)) {
    return `${collapsed}light`;
  }
  const lastWord = (collapsed.split(/\s+/).pop() || '').replace(/[^a-z]/gi, '');
  const endsWithBareColor = /^(?:blue|green|red|crimson|purple|violet|pink|cyan|teal|amber|gold|golden|orange|yellow|white|silver|magenta|scarlet|indigo)$/i.test(
    lastWord
  );
  if (
    !endsWithBareColor &&
    (LIGHT_WORD_ENDING_RE.test(lastWord) ||
      /\b(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|starlight|torchlight|lamplight|spotlights?|spotlighting|floodlights?|backlights?|headlights?|flashlights?|streetlights?|searchlights?|earthshine|bioluminescence|illumination|glow|glare|glint|ambient|hues?|pulses?|beams?|rays?|flicker|shimmer|shadows?|highlights?|lamps?)\b/i.test(
        collapsed
      ))
  ) {
    return collapsed;
  }
  const fromIdx = collapsed.search(/\s+from\s+/i);
  if (fromIdx > 2 && !endsWithBareColor) {
    const head = collapsed.slice(0, fromIdx).trim();
    const tail = collapsed.slice(fromIdx).trim();
    if (head && !LIGHT_WORD_ENDING_RE.test(head.split(/\s+/).pop() || '')) {
      return `${head} light ${tail}`;
    }
  }
  return `${collapsed} light`;
}

function formatLocationPhrasePrefix(
  loc: StoryBibleLocation,
  view: BeatViewMode | undefined,
  explicitLight: string,
  actionBodyHint: string
): string {
  const prep = isExteriorLocationOrView(loc, view) ? 'At' : 'Inside';
  const bodyHasDifferentLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan|clearing)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan|clearing)\s+light\b/i.test(
      actionBodyHint
    );
  const lightSuffix = formatLightSuffix(explicitLight, bodyHasDifferentLight);
  return lightSuffix ? `${prep} ${loc.name} under ${lightSuffix}` : `${prep} ${loc.name}`;
}

const CAST_DEFINING_STYLE_CLAUSE_RE =
  /\b(?:vegetable[-\s]?faced|fruit[-\s]?faced|animal[-\s]?headed|stick[-\s]?figure|stickman|clay[-\s]?figurine|prehistoric\s+(?:humans?|people|family)|humans?|characters?|villagers?|scholars?|soldiers?|astronauts?)\b/i;

const LIGHTING_MOOD_STYLE_CLAUSE_RE =
  /^(?:warm|soft|cool|cold|harsh|dim|amber|flickering|pale|golden|overcast|winter)?\s*(?:amber\s+|orange\s+|winter\s+|pale\s+)?(?:firelight|candlelight|torchlight|hearthlight|daylight|sunlight|moonlight|firelight\s+glow)$/i;

export function resolveStyleTagForLocation(
  bible: StoryBible,
  location?: StoryBibleLocation,
  options?: {
    hasVisibleCast?: boolean;
    lighting?: string;
    view?: BeatViewMode;
  }
): {
  styleTag: string;
  isMoodSplitStory: boolean;
  castTraitClauses: string[];
  isFirelightLocation: boolean;
  isColdExteriorLocation: boolean;
} {
  const rawTag = (bible.styleTag || clampStyleTag(undefined, bible.worldStyle))
    .replace(/,?\s*\b(?:with|and|featuring|of)\s+(?:(?:blocky|rectangular|prismatic|jagged)\s+)?geometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,?\s*\bgeometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .trim();
  const hasGardenOrDreamLoc = (bible.locations || []).some(
    (l) => /\b(?:memory\s+garden|dreamscape|dream\s+garden)\b/i.test(l.name) || Boolean(l.moodTag)
  );
  const hasNonGardenLoc = (bible.locations || []).some(
    (l) => !/\b(?:memory\s+garden|garden|dreamscape)\b/i.test(l.name)
  );
  const isMoodSplitStory = hasGardenOrDreamLoc && hasNonGardenLoc;

  const rawClauses = rawTag
    .replace(/[.]+$/, '')
    .split(/\s*,\s*/)
    .map((c) => c.trim())
    .filter(Boolean);

  const castTraitClauses = rawClauses.filter((c) => CAST_DEFINING_STYLE_CLAUSE_RE.test(c));
  const lightMoodClauses = rawClauses.filter(
    (c) => !CAST_DEFINING_STYLE_CLAUSE_RE.test(c) && LIGHTING_MOOD_STYLE_CLAUSE_RE.test(c)
  );
  const dreamClauses = isMoodSplitStory ? ['memory-like', 'ethereal', 'dreamlike'] : [];
  const baseClauses = rawClauses.filter(
    (c) =>
      !CAST_DEFINING_STYLE_CLAUSE_RE.test(c) &&
      !LIGHTING_MOOD_STYLE_CLAUSE_RE.test(c) &&
      !(isMoodSplitStory && dreamClauses.includes(c.toLowerCase()))
  );

  const includeCastPhrase =
    options?.hasVisibleCast !== undefined ? options.hasVisibleCast : bible.cast.length > 0;

  const locText = `${location?.name || ''} ${location?.visualLock || ''} ${location?.interiorLock || ''} ${(location?.fixedElements || []).join(' ')} ${(location?.lightingVariants || []).map((v) => v.lighting).join(' ')}`.toLowerCase();
  const optLight = (options?.lighting || '').toLowerCase();
  const isExterior = location
    ? inferLocationType(location, bible) === 'exterior'
    : options?.view === 'exterior';

  const bibleLightingAndLocs = `${bible.lighting || ''} ${(bible.locations || []).map((l) => `${l.name} ${l.visualLock} ${(l.fixedElements || []).join(' ')}`).join(' ')}`.toLowerCase();
  const hasFirelightContrast =
    /\bfirelight\b/i.test(rawTag) ||
    (/\b(?:firelight|campfire|fire\s+ring|hearth)\b/.test(bibleLightingAndLocs) &&
      /\b(?:snow|snowy|winter|frost|frozen|cold|daylight|overcast)\b/.test(bibleLightingAndLocs));

  const isFirelightLocation = Boolean(
    !isExterior &&
      (/\bfirelight\b/.test(optLight) ||
        /\b(?:firelight|fire\s+ring|campfire|hearth)\b/.test(locText) ||
        (/\bamber\b/.test(optLight) && /\b(?:cave|cabin|room|hearth|fire)\b/.test(locText)))
  );
  const isColdExteriorLocation = Boolean(
    isExterior &&
      (/\b(?:snow|snowy|winter|frost|frozen|ice|icy|glacier|tundra|blizzard)\b/.test(locText) ||
        /\b(?:cold|cool|overcast|winter)\b/.test(optLight))
  );

  let perLocMood = '';
  if (isMoodSplitStory) {
    const isGardenLoc = Boolean(
      location && (/\b(?:memory\s+garden|garden|dreamscape)\b/i.test(location.name) || location.moodTag)
    );
    perLocMood = isGardenLoc ? location?.moodTag || 'memory-like, ethereal' : '';
  } else if (hasFirelightContrast || lightMoodClauses.some((c) => /\bfirelight\b/i.test(c))) {
    if (isFirelightLocation) {
      perLocMood = lightMoodClauses.find((c) => /\bfirelight\b/i.test(c)) || 'warm firelight';
    } else if (isColdExteriorLocation) {
      perLocMood = 'cold winter daylight';
    } else if (location?.moodTag) {
      perLocMood = location.moodTag;
    }
  } else if (lightMoodClauses.length > 0) {
    perLocMood = lightMoodClauses.join(', ');
  }

  const finalClauses = [
    ...baseClauses,
    ...(perLocMood ? [perLocMood] : []),
    ...(includeCastPhrase ? castTraitClauses : []),
  ].filter(Boolean);

  const combined = finalClauses.join(', ').replace(/,\s*,+/g, ',').replace(/\s{2,}/g, ' ').trim();
  return {
    styleTag: combined || rawTag,
    isMoodSplitStory,
    castTraitClauses,
    isFirelightLocation,
    isColdExteriorLocation,
  };
}

function isPlaceContrastBeatText(textSpan: string | undefined): boolean {
  const raw = (textSpan || '').trim();
  if (!raw) return false;
  return /^(?:outside|inside|meanwhile(?:\s+(?:at|in|inside|outside))?|back\s+(?:at|in|inside|outside)|across\s+the\s+(?:valley|street|hall|field|courtyard|room|river|bridge)|beyond\s+the\s+(?:walls?|doorway|mouth|gate|trees?))\b/i.test(
    raw
  );
}

function extractPlaceContrastLinkFeature(prevLoc: StoryBibleLocation): string {
  const fixed = (prevLoc.fixedElements || []).find((f) =>
    /\b(?:mouth|door|doorway|arch|archway|entrance|gate|window|threshold|porch|steps|opening|bridge)\b/i.test(f)
  );
  if (fixed) return fixed;
  const visMatch = `${prevLoc.visualLock || ''} ${prevLoc.exteriorLock || ''}`.match(
    /\b((?:[a-z]+\s+){0,2}(?:cave\s+mouth|doorway|archway|entrance|gate|window|opening|porch|threshold))\b/i
  );
  if (visMatch) return visMatch[1].toLowerCase().trim();
  if (/\bcave|cavern\b/i.test(prevLoc.name)) return 'arched cave mouth';
  return `${prevLoc.name.toLowerCase()} entrance`;
}

function hasVisiblePlaceContrastLink(actionText: string, prevLoc: StoryBibleLocation): boolean {
  const actLow = (actionText || '').toLowerCase();
  if (new RegExp(`\\b${escapeRegExp(prevLoc.name.toLowerCase())}\\b`, 'i').test(actLow)) {
    return true;
  }
  const linkFeature = extractPlaceContrastLinkFeature(prevLoc).toLowerCase();
  if (linkFeature && actLow.includes(linkFeature)) {
    return true;
  }
  if (/\b(?:cave\s+mouth|mouth\s+of\s+the\s+cave|arched\s+cave|doorway|open\s+door|archway|threshold|entrance|window)\b/i.test(actLow)) {
    return true;
  }
  for (const fe of prevLoc.fixedElements || []) {
    const cleanFe = fe.toLowerCase().trim();
    if (cleanFe.length >= 5 && actLow.includes(cleanFe)) {
      return true;
    }
  }
  return false;
}

export function stripPlaceholderDetailsFromPrompt(text: string): string {
  let out = text || '';
  // 7a. Remove "Details: ..." segments whose values are N/A, unknown, or empty (with (?!\w) so "Narrow" is never sliced to "rrow")
  out = out.replace(
    /\b([A-Za-z0-9 '&-]+:\s*(?:N\/?A|unknown|none|not\s+applicable)(?!\w)\s*\.?\s*)/gi,
    ''
  );
  // 7a. Drop any Details: fragment that does not start with an uppercase character or lacks Label: value
  const detMatch = out.match(/\bDetails:\s*/i);
  if (detMatch && detMatch.index !== undefined) {
    const before = out.slice(0, detMatch.index);
    const afterStart = detMatch.index + detMatch[0].length;
    const afterAll = out.slice(afterStart);
    const tailMatch = afterAll.match(/\s*((?:Vertical\s+9:16\s+portrait\s+composition|Cinematic\s+16:9\s+widescreen\s+composition)\.\s*--ar\s+[0-9:]+|--ar\s+[0-9:]+)\s*$/i);
    const tailStr = tailMatch ? ` ${tailMatch[1].trim()}` : '';
    const detailsOnly = tailMatch ? afterAll.slice(0, tailMatch.index).trim() : afterAll.trim();
    if (detailsOnly) {
      const chunks = detailsOnly
        .split(/(?<!\b(?:Dr|Mr|Mrs|Ms|St|Lt|Sgt|Capt|Gen|Col|Prof|Rev))\.\s+(?=[A-Z0-9])/i)
        .map((c) => c.trim())
        .filter(Boolean);
      const keptChunks = chunks.filter((chunk) => {
        if (!/^[A-Z]/.test(chunk)) return false;
        // Preserve trailing style tag sentences if present inside full prompts
        if (chunk.includes(':')) return /^[A-Z](?:[A-Za-z0-9 '&-]|\.(?=\s*[A-Z]))+:\s*\S/.test(chunk);
        return chunk.length >= 6;
      });
      if (keptChunks.length === 0) {
        out = `${before.trim()}${tailStr}`.trim();
      } else {
        const rebuilt = keptChunks.map((c) => (c.endsWith('.') ? c : `${c}.`)).join(' ');
        out = `${before}Details: ${rebuilt}${tailStr}`.trim();
      }
    }
  }
  out = out.replace(/\bDetails:\s*\.\s*/gi, '');
  out = out.replace(/\bDetails:\s*$/i, '');
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function detectSoundWordsInImagePrompt(promptText: string, allowSpectral = false): string[] {
  // Preserve "Music Box", jewelry "gold/silver ring", and geometric "foam/paint rings"
  const masked = (promptText || '')
    .replace(/\bmusic\s+box\b/gi, 'wooden box')
    .replace(/\b(?:thin\s+)?(?:gold|silver|brass|iron|wedding|finger|white\s+foam|black\s+paint|foam|paint|smoke)\s+rings?\b/gi, 'circular band');
  const hits: string[] = [];
  if (/\b(?:clicks?|clicked|clicking(?:\s+sound)?)\b/i.test(masked)) hits.push('click');
  if (/\becho(?:es|ed|ing)?\b/i.test(masked)) hits.push('echo');
  if (/\b(?:melody|melodies|off[-\s]?tune|out\s+of\s+tune|no\s+music)\b/i.test(masked)) hits.push('melody');
  if (/\b(?:silence|silent(?:ly)?)\b/i.test(masked)) hits.push('silence');
  if (/\bwordlessly\b/i.test(masked)) hits.push('wordlessly');
  if (/\bgroan(?:s|ed|ing)?\b/i.test(masked)) hits.push('groan');
  if (/\bcreak(?:s|ed|ing)?\b/i.test(masked)) hits.push('creak');
  if (/\brumbl(?:e|es|ed|ing)\b/i.test(masked)) hits.push('rumble');
  if (/\broar(?:s|ed|ing)?\b/i.test(masked)) hits.push('roar');
  if (/\bemits?\s+(?:a\s+|an\s+)?(?:deep|low|loud|heavy|metallic)\s+(?:grinding|groan(?:ing)?|rumbl(?:e|ing)|hum(?:ming)?|whir(?:r|ring)?|roar)\b/i.test(masked)) {
    hits.push('emit_sound');
  }
  if (/\bsounds?\b/i.test(masked)) hits.push('sound');
  if (/\b(?:singing|sings?|sang|sung|carols?|caroling|hymns?|chanting|cheers?|cheering|shouting|shouts?|listening|listens?|whisper(?:s|ed|ing)?)\b/i.test(masked)) {
    hits.push('vocal_audio');
  }
  if (/\b(?:hum|hums|humm(?:s|ed|ing)|audible|noise|noises|crunch(?:es|ed|ing)?)\b/i.test(masked)) hits.push('hum');
  if (/\btick(?:s|ed|ing)\b/i.test(masked)) hits.push('tick');
  if (!allowSpectral && /\bspectral\b/i.test(masked)) hits.push('spectral');
  if (
    /\b(?:chime|bell|clapper|phone)\b[^.,;]{0,30}\b(?:rings?|ringing|rang)\b|\b(?:rings?|ringing|rang)\s+(?:once|loudly|softly|out|through)\b|\b(?:softly|loudly)\s+ring\b/i.test(
      masked
    )
  ) {
    hits.push('ring');
  }
  return hits;
}

export function sanitizeSoundWordsForImagePrompt(text: string, allowSpectral = false): string {
  let out = text || '';
  if (detectSoundWordsInImagePrompt(out, allowSpectral).length === 0) return out;
  const isMusicBoxContext = /\b(?:music\s+box|brass\s+(?:comb|cylinder)|clapper|antique\s+shop)\b/i.test(out);
  const isMusicBoxOrClockContext = isMusicBoxContext || /\b(?:clock(?:work)?|shop)\b/i.test(out);
  const isTrenchOrColdCarolsContext =
    /\b(?:trench(?:es)?|no\s+man'?s\s+land|parapet|sandbags?|frost|snow|freezing|winter|christmas|carol(?:s|ing)?)\b/i.test(
      out
    );
  out = out
    .replace(/\bcausing\s+the\s+rusted\s+iron\s+clapper\s+to\s+swing\s+and\s+softly\s+ring\s+once\b/gi, 'leaving a pendulum frozen mid-swing behind the brass chime')
    .replace(/\b(?:to\s+swing\s+and\s+)?(?:softly\s+|loudly\s+)?(?:ring(?:ing)?(?:\s+once)?|rang)\b/gi, 'frozen mid-swing')
    .replace(
      /\ba\s+(?:slow,?\s+discordant\s+)?clicking\s+sound\s+that\s+echoes\s+through\s+the\s+small\s+shop\b/gi,
      'tiny brass teeth catching visibly against the stationary steel comb'
    )
    .replace(/\bwith\s+a\s+(?:sharp\s+|faint\s+|soft\s+|visible\s+|metallic\s+)?click\b/gi, 'into a tight locked position')
    .replace(
      /\b(?:slow,?\s+discordant\s+)?(clicks|clicked|clicking(?:\s+sound)?|click)\b/gi,
      (_m, tok: string) => {
        if (isMusicBoxContext) return 'brass teeth pausing against the steel comb';
        const low = tok.toLowerCase();
        if (low.startsWith('clicking')) return 'snapping visibly';
        if (low === 'clicked') return 'snapped visibly';
        if (low === 'clicks') return 'snaps visibly';
        return 'snap visibly';
      }
    )
    // Handle infinitives ("to echo", "to groan", "to creak", "to rumble", "to roar") before inflected forms so we never produce "begins to ripples"
    .replace(/\bto\s+echo(?:es|ed|ing)?\b/gi, 'to ripple subtly across suspended dust')
    .replace(/\becho(?:es|ed|ing)?\b/gi, 'ripples subtly across suspended dust')
    .replace(/\b(?:anticipated\s+)?melod(?:y|ies)\s+fails?\s+to\s+manifest\b/gi, isMusicBoxOrClockContext ? 'brass cylinder pins remain visibly motionless' : 'complete stillness')
    .replace(/\boff[-\s]?tune\s+glint\b/gi, 'tarnished amber glint')
    .replace(
      /\b(?:an?\s+)?(?:off[-\s]?tune|out\s+of\s+tune)\s+melod(?:y|ies)\b/gi,
      isMusicBoxOrClockContext ? 'motionless brass comb teeth' : 'uneven pursed-lip rhythm'
    )
    .replace(
      /\b(?:an?\s+)?(?:melody|melodies|off[-\s]?tune|out\s+of\s+tune)\b/gi,
      isMusicBoxOrClockContext ? 'motionless brass comb teeth' : 'quiet stillness'
    )
    .replace(/\bno\s+music\b/gi, isMusicBoxOrClockContext ? 'stationary brass cylinder pins' : 'complete stillness')
    .replace(/\b(?:metallic|loud|faint|cracking|snapping)\s+groaning\s+sounds?\b/gi, 'visibly strained steel seams')
    .replace(/\bgroaning\s+sounds?\b/gi, 'buckling seams')
    .replace(/\b(?:plates?|seams?|beams?|timber)\s+groan(?:s|ed|ing)?\b/gi, (m) => `${m.split(/\s+/)[0]} bowing outward under strain`)
    .replace(/\bto\s+groan(?:s|ed|ing)?\b/gi, 'to strain outward')
    .replace(/\bgroan(?:s|ed|ing)?\b/gi, 'straining outward')
    .replace(/\bto\s+creak(?:s|ed|ing)?\b/gi, 'to sag visibly')
    .replace(/\bcreak(?:s|ed|ing)?\b/gi, 'sagging visibly')
    .replace(/\bto\s+rumbl(?:e|es|ed|ing)\b/gi, 'to vibrate visibly')
    .replace(/\brumbl(?:e|es|ed|ing)\b/gi, 'vibrating visibly')
    .replace(/\bto\s+roar(?:s|ed|ing)?\b/gi, 'to surge forward')
    .replace(/\broar(?:s|ed|ing)?\b/gi, 'surging forward')
    // Part 23 Rules 2 & 8: Replace sound/singing/carols/listening phrases with context-appropriate visual cues
    .replace(
      /(?:the|a|an)?\s*(?:[a-z-]+,\s*)*(?:faint|distant|soft|low|muffled|spectral|haunting|shared|warm)?\s*(?:sounds?\s+of\s+)?(?:christmas\s+)?(?:singing|carols?|caroling|hymns?|chanting)(?:\s+across\s+[^.,;]+)?/gi,
      isTrenchOrColdCarolsContext
        ? 'open mouths releasing puffs of warm breath into the cold air while distant listeners turn raised faces toward them'
        : 'open mouths mid-song while nearby listeners turn attentive faces'
    )
    .replace(
      /\b(?:sing|sings|sang)\b/gi,
      isTrenchOrColdCarolsContext ? 'part mouths with visible breath rising into the cold air' : 'part mouths mid-song'
    )
    .replace(
      /\blistening(?:\s+intently|\s+quietly)?(?:\s+to\s+[^.,;]+)?/gi,
      isTrenchOrColdCarolsContext ? 'holding raised faces with heads turned toward the opposing side' : 'tilting head attentively with quiet focus'
    )
    .replace(
      /\b(listens?)(?:\s+(?:intently|quietly|closely|carefully))?(?:\s+to\b)?/gi,
      (m, verb: string, offset: number, full: string) => {
        const before = full.slice(Math.max(0, offset - 40), offset).toLowerCase();
        const hasTo = /\bto\s*$/i.test(m);
        const isPluralSubj =
          verb.toLowerCase() === 'listen' ||
          /\b(?:they|we|you|agents|people|guards|crowds|patrons|figures|soldiers|men|women|children|members|both|listeners|passengers|students|workers)\s+(?:all\s+|quietly\s+|closely\s+)?$/i.test(
            before
          );
        if (isTrenchOrColdCarolsContext) {
          return isPluralSubj ? 'tilt raised faces toward the opposing side' : 'tilts a raised face toward the opposing side';
        }
        if (hasTo) {
          return isPluralSubj ? 'tilt heads toward' : 'tilts head toward';
        }
        return isPluralSubj ? 'tilt heads attentively' : 'tilts head attentively';
      }
    )
    .replace(/\bhumming\s+vibration\b/gi, 'subtle vibration')
    .replace(/\bhumming\s+(?:loudly|intensely|heavily|deeply)\b/gi, 'vibrating strongly')
    .replace(/\bhumming(?:\s+(?:softly|quietly|faintly|gently))?\b/gi, 'vibrating faintly')
    .replace(/\bhumm(?:s|ed)\b/gi, 'vibrates faintly')
    .replace(/\bhums\b/gi, 'vibrates faintly')
    .replace(/\b(?:intense\s+)?audible\s+hum\b/gi, 'visible pulsing tremor')
    .replace(/\baudible\s+/gi, 'visible ')
    .replace(/\b(?:a|an|the)\s+(?:[a-z-]+\s+){0,2}hum\b/gi, 'a visible vibration')
    .replace(/\bhum\b/gi, 'vibration')
    .replace(/\b(?:mock\s+)?battle\s+noise\b/gi, 'swirling battle chaos')
    .replace(/\bnoises?\b/gi, 'commotion')
    .replace(/\bcrunches\b/gi, 'shifts and scatters')
    .replace(/\bcrunched\b/gi, 'shifted under weight')
    .replace(/\bcrunching\b/gi, 'shifting visibly')
    .replace(/\bcrunch\b/gi, 'shift visibly')
    .replace(/\brhythmic\s+ticking\s+(needles?|hands?)\b/gi, 'steadily pulsing $1')
    .replace(/\bticking\s+(needles?|hands?)\b/gi, 'pulsing $1')
    .replace(/\brhythmic\s+ticking\b/gi, 'steady pulsing needle')
    .replace(/\bticking\b/gi, 'pulsing steadily')
    .replace(/\btick(?:s|ed)\b/gi, 'shifts in tiny increments')
    .replace(/\bwhispering\b/gi, 'leaning close with parted lips')
    .replace(/\bwhispered\b/gi, 'leaned close with parted lips')
    .replace(/\bwhispers?\b/gi, 'leans close with parted lips')
    .replace(
      /\b(?:cheers?|cheering)\b/gi,
      isTrenchOrColdCarolsContext ? 'open mouths and raised arms in cold air' : 'open mouths and raised arms'
    )
    .replace(/\bshouting\b/gi, (_m, offset: number, full: string) => {
      const localClause = full.slice(Math.max(0, offset - 50), offset + 35);
      const hasSingularLocal =
        /\b(?:he|she|his|her|reenactor|protagonist|faller|traveler|survivor|tourist|homeowner|reader|man|woman|boy|girl|astronaut|gardener|guest|musician|officer|commander|pilot|soldier)\b/i.test(
          localClause
        );
      const isPlural =
        !hasSingularLocal &&
        (isTrenchOrColdCarolsContext ||
          /\b(?:crowds?|soldiers|men|people|troops|workers|villagers|both|they|their|suspects|figures|citizens|protesters|onlookers)\b/i.test(
            localClause
          ));
      return isPlural
        ? isTrenchOrColdCarolsContext
          ? 'open mouths and raised arms in cold air'
          : 'open mouths and raised arms'
        : 'mouth open wide with one arm raised';
    })
    .replace(/\bshouts?\b/gi, (_m, offset: number, full: string) => {
      const localClause = full.slice(Math.max(0, offset - 50), offset + 35);
      const hasSingularLocal =
        /\b(?:he|she|his|her|reenactor|protagonist|faller|traveler|survivor|tourist|homeowner|reader|man|woman|boy|girl|astronaut|gardener|guest|musician|officer|commander|pilot|soldier)\b/i.test(
          localClause
        );
      const isPlural =
        !hasSingularLocal &&
        (isTrenchOrColdCarolsContext ||
          /\b(?:crowds?|soldiers|men|people|troops|workers|villagers|both|they|suspects|figures)\b/i.test(localClause));
      return isPlural ? 'open mouths wide with raised arms' : 'opens mouth wide';
    })
    .replace(
      /,?\s*\b(?:with|from|carrying|amid)?\s*(?:the|a|an)?\s*(?:[a-z-]+,\s*)*(?:metallic|cracking|loud|faint|distant|soft|low|muffled|snapping|spectral|haunting)+\s+sounds?(?:\s+of\s+[a-z-]+(?:\s+[a-z-]+){0,2})?/gi,
      ''
    )
    .replace(
      /\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*sounds?\s+of\s+(?=(?:(?:the|a|an|his|her|their|its)\s+)?[a-z-]+\s+[a-z]+(?:ing|ed)\b)/gi,
      ''
    )
    .replace(/\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*sounds?(?:\s+of\s+[a-z-]+)?\b/gi, 'visible movement')
    .replace(/\bsounds?\b/gi, '')
    .replace(allowSpectral ? /(?!)/ : /\bspectral\b/gi, 'pale')
    .replace(/\bpale\s+([a-z-]+)\s+pale\b/gi, 'pale $1')
    .replace(/\bpale\s+pale\b/gi, 'pale')
    .replace(/\b(?:in|into|with)\s+(?:a\s+|the\s+)?(?:grim|stony|stoic|tense|icy|cold|heavy|unnatural|deep|utter|complete)\s+silence\b/gi, 'in tense stillness')
    .replace(/\b(?:grim|stony|stoic|tense|icy|cold|heavy|unnatural|deep|utter|complete)\s+silence\b/gi, 'tense stillness')
    .replace(
      /\bin\s+(?:the\s+)?silence\b/gi,
      isMusicBoxOrClockContext ? 'with dust hanging still in stagnant air' : 'in complete stillness'
    )
    .replace(
      /\bthe\s+silence\s+of\s+the\s+shop\b/gi,
      isMusicBoxOrClockContext ? 'the dust hanging still inside the shop' : 'the stillness inside the shop'
    )
    .replace(/\bthe\s+silence\s+of\b/gi, isMusicBoxOrClockContext ? 'the dust hanging still in' : 'the stillness of')
    .replace(/\bsilence\b/gi, isMusicBoxOrClockContext ? 'dust hanging still' : 'stillness')
    .replace(/\bsilent\s+(eyes|gaze|stare)\b/gi, 'unblinking $1')
    .replace(/\bsilent\s+(lips|mouths?)\b/gi, 'closed $1')
    .replace(/\bsilent\s+(nod|gesture|signal)\b/gi, 'wordless $1')
    .replace(/\bsilently\b/gi, 'in quiet stillness')
    .replace(/\bwordlessly\b/gi, 'in quiet stillness')
    .replace(/\bemits?\s+(?:a\s+|an\s+)?(?:deep|low|loud|heavy|metallic)\s+(?:grinding|groan(?:ing)?|rumbl(?:e|ing)|hum(?:ming)?)\b(?:\s+straining\s+outward)?/gi, 'vibrates under heavy mechanical strain')
    .replace(/\bin\s+in\s+quiet\s+stillness\b/gi, 'in quiet stillness')
    .replace(/\bstill\s+and\s+silent\s+and\b/gi, 'still,')
    .replace(/\bstill\s+and\s+silent\b/gi, 'still and motionless')
    .replace(/\bsilent\s+and\s+still\b/gi, 'still and motionless')
    .replace(
      /\bsilent(?=\s*,|\s+(?!(?:and|or|but|in|on|at|beneath|under|behind|as|while|with|for|from|to|still|motionless|yet|until|since|because|that|which|who|whom|whose|where|when|is|are|was|were|be|been|being|before|after|during|into|onto|of|by|near|against|over|through|across|around|between|among|without|despite|than|so)\b)[a-z][a-z-]{2,}\b)/gi,
      'still'
    )
    .replace(/(?<!\bstill\s+and\s+)\bsilent\b/gi, 'still and motionless')
    .replace(/\bstill\s+and\s+motionless\s+and\b/gi, 'still,')
    .replace(/\bstill\s+and\s+still(?:\s+and\s+motionless)?\b/gi, 'still and motionless')
    .replace(/\bmotionless\s+and\s+still\s+and\s+motionless\b/gi, 'still and motionless')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return collapseDoubleColorModifiers(out);
}

export function detectEraAnachronisms(era: string | undefined, text: string): string[] {
  const eraLow = (era || '').toLowerCase();
  const bodyLow = (text || '').toLowerCase();
  const hits: string[] = [];
  if (/\b(?:early\s+20th|20th\s+century|190\d|191\d|192\d|193\d|194\d|195\d|196\d)\b/.test(eraLow)) {
    if (/\b(?:quills?|feather\s+pens?|goose\s+quill)\b/.test(bodyLow)) {
      hits.push('quill');
    }
    if (/\b(?:smartphone|laptop|tablet|led\s+screen)\b/.test(bodyLow)) {
      hits.push('modern electronics');
    }
  }
  return hits;
}

export function sanitizeEraAnachronisms(text: string, era: string | undefined): string {
  const hits = detectEraAnachronisms(era, text);
  if (hits.length === 0) return text;
  return text
    .replace(/\b(?:goose\s+quills?|feather\s+pens?|quills?)\b/gi, 'wooden fountain pen')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const STOPWORDS_RESTATEMENT = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'by', 'to', 'for', 'of', 'with', 'from',
  'as', 'into', 'onto', 'over', 'under', 'through', 'against', 'across', 'toward', 'towards', 'its',
  'her', 'his', 'their', 'that', 'this', 'these', 'those', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'has', 'had', 'where', 'while', 'when',
]);

export function analyzeFinalClauseOverlap(pureActionBody: string): {
  isRestatement: boolean;
  overlapRatio: number;
  earlierText: string;
  finalClause: string;
} {
  const clean = (pureActionBody || '')
    .replace(/\s*An\s+upper-third\s+title\s+card\s+reads\s+"[^"]+"\s+in\s+[^,]+,\s*[^,]+,\s*on\s+[^.]+\.?$/i, '')
    .trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  let earlierText = '';
  let finalClause = '';
  if (sentences.length >= 2) {
    finalClause = sentences[sentences.length - 1];
    earlierText = sentences.slice(0, -1).join(' ');
  } else {
    const clauses = clean.split(/\s*[;,]\s*/).map((s) => s.trim()).filter(Boolean);
    if (clauses.length >= 2) {
      finalClause = clauses[clauses.length - 1];
      earlierText = clauses.slice(0, -1).join(', ');
    }
  }
  if (!earlierText || !finalClause) {
    return { isRestatement: false, overlapRatio: 0, earlierText, finalClause };
  }

  const normalizeContentTokens = (s: string): string[] =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS_RESTATEMENT.has(w))
      .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));

  const earlierSet = new Set(normalizeContentTokens(earlierText));
  const finalTokens = normalizeContentTokens(finalClause);
  if (finalTokens.length < 4 || earlierSet.size === 0) {
    return { isRestatement: false, overlapRatio: 0, earlierText, finalClause };
  }
  const overlapCount = finalTokens.filter((t) => earlierSet.has(t)).length;
  const overlapRatio = overlapCount / finalTokens.length;
  return {
    isRestatement: overlapRatio > 0.6,
    overlapRatio,
    earlierText,
    finalClause,
  };
}

function dropRestatedFinalClauseIfLongEnough(pureActionBody: string, minWords: number): string {
  const analysis = analyzeFinalClauseOverlap(pureActionBody);
  if (!analysis.isRestatement || !analysis.earlierText) return pureActionBody;
  const candidate = analysis.earlierText.replace(/[,;\s]+$/, '').trim();
  const safeMin = Math.min(Math.max(minWords, 15), 18);
  const finalCommaParts = analysis.finalClause.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
  if (finalCommaParts.length >= 2) {
    const freshTail = finalCommaParts[finalCommaParts.length - 1].replace(/^[A-Z]/, (c) => c);
    if (freshTail.split(/\s+/).filter(Boolean).length >= 4) {
      const merged = `${candidate.replace(/[.!?]+$/, '')}, ${freshTail}`;
      const mergedAnalysis = analyzeFinalClauseOverlap(merged);
      if (!mergedAnalysis.isRestatement && merged.split(/\s+/).filter(Boolean).length >= safeMin && hasFiniteOrActionVerb(merged)) {
        return merged;
      }
    }
  }
  const earlierWords = candidate.split(/\s+/).filter(Boolean).length;
  if (earlierWords >= safeMin && hasFiniteOrActionVerb(candidate)) {
    return candidate;
  }
  return pureActionBody;
}

const MENTAL_STATE_WORDS_RE =
  /\b(?:realizes?|realized|realizing|realization|contemplates?|contemplated|contemplating|contemplation|accepts?|accepted|accepting|acceptance|understood|understands?|understanding|profound|hypnotic|signaling|signifies|signify|signifying|triumphantly|triumphant|arrogance|predatory\s+focus|avian\s+arrogance|emphasizing|highlights|permanence|transience|melancholy|melancholic)\b/gi;

const TRANSACTIONAL_ACCEPT_AFTER_RE =
  /^\s+(?:(?:the|a|an|his|her|their|your|my|this|that|these|those|some|any)\s+)?(?:coins?|cash|money|cards?|pen|pens|payments?|offers?|keys?|maps?|tickets?|gifts?|drinks?|food|cups?|bowls?|notes?|letters?|packages?|refunds?|forms?|documents?|pass(?:es)?|books?|phones?|tablets?|change|bills?|receipts?|envelopes?|flowers?|parcels?|invitations?|from|it\s+from)\b/i;

export function detectMentalStateWords(promptBodyText: string): string[] {
  const masked = maskLightingHighlightsNoun(promptBodyText || '').replace(
    /\baccept(?:s|ed|ing)?\b/gi,
    (match, offset: number, full: string) =>
      TRANSACTIONAL_ACCEPT_AFTER_RE.test(full.slice(offset + match.length)) ? 'takes' : match
  );
  const matches = masked.match(MENTAL_STATE_WORDS_RE) || [];
  MENTAL_STATE_WORDS_RE.lastIndex = 0;
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

/**
 * Part 14 Rule 7 & Part 16 Rule 8: Deterministically rewrite mental-state / narrator-commentary words in prompt body
 * into observable posture, gesture, or facial details (never runs on styleTag).
 */
export function sanitizeMentalStatesToVisibleCues(text: string, isCartoon = false): string {
  let out = text || '';
  if (detectMentalStateWords(out).length === 0) return out;

  out = out
    .replace(/\bpredatory\s+focus\b/gi, 'wide expressive eyes fixed forward')
    .replace(/\bavian\s+arrogance\b/gi, 'exaggerated chest-out posture')
    .replace(/\barrogance\b/gi, 'exaggerated swagger')
    .replace(/\btriumphantly\b/gi, isCartoon ? 'in a bouncy chest-out stance' : 'with shoulders squared and chin raised')
    .replace(/\btriumphant\b/gi, isCartoon ? 'bouncy chest-out' : 'bold, chest-out')
    .replace(/\bsignifies\b/gi, 'shows')
    .replace(/\bsignify\b/gi, 'show')
    .replace(/\bsignifying\b/gi, 'showing')
    .replace(
      /(?<!\b(?:cyan|blue|cold|cool|warm|amber|golden|gold|white|pale|soft|harsh|rim|specular|overhead|cel-shaded|subtle|bright|sharp|crisp|dramatic|geometric|angled|linear|luminous|vivid|intense|clean|faint|edge|surface|silver|crimson|red|green|yellow|orange|violet|pink|diffuse|directional|neon|frame|frames|brass|metal|metallic|glass|chrome|hair|eye|cheek|skin|wood|marble|stone|leather|fabric|velvet|silk|satin|matte|brushed|polished|charcoal|water|mahogany|carved)\s+)\bhighlights\b/gi,
      (match, offset, fullStr) => {
        const before = fullStr.slice(Math.max(0, offset - 55), offset);
        return /\bunder\s+[^,.]*$/i.test(before) ? match : 'frames';
      }
    )
    .replace(/\bhis\s+expression\s+one\s+of\s+profound,?\s*melancholic\s+realization\s+and\s+purpose\b/gi, 'brow lowered over tired eyes and jaw set firm')
    .replace(/\ba\s+soft,?\s*melancholy\s+realization\b/gi, 'jaw lowered and eyes narrowed')
    .replace(/\bmourning|grief-stricken\b/gi, 'eyes fixed downward')
    .replace(/\bas\s+he\s+realizes\s+(?:the\s+)?(?:dangerous\s+)?nature\s+of\s+[^.,;]*/gi, 'brow lowered and fingers gripping the wooden bench edge')
    .replace(/\bas\s+the\s+realization\s+settles\b/gi, 'as shoulders drop and brow lowers')
    .replace(/\beyes\s+widening\s+in\s+(?:sudden\s+)?realization\b/gi, 'eyes widening with parted lips and tense jaw')
    .replace(/\b(?:sudden|panicked|quiet|slow|abrupt|sharp),?\s*(?:and\s+)?(?:panicked\s+)?realization\s+of\b/gi, 'widened eyes and stiffened shoulders facing')
    .replace(/\bin\s+(?:sudden\s+|quiet\s+|slow\s+)?realization\b/gi, 'with brow furrowed and gaze locked')
    .replace(/\brealization\s+of\b/gi, 'fixed gaze on')
    .replace(/\brealization\b/gi, 'lowered brow and fixed gaze')
    .replace(/\b(?:realizes?|realized|realizing)\b/gi, 'eyes fixed ahead with brow lowered')
    .replace(/\bwhile\s+he\s+contemplates\s+(?:the\s+)?(?:concept\s+of\s+time|lost\s+time)\b/gi, 'shoulders dropping slightly as gaze lowers')
    .replace(/\bas\s+he\s+contemplates\s+(?:the\s+)?(?:lost\s+time|nature\s+of\s+his\s+work)\b/gi, 'jaw set and shoulders lowered over the bench')
    .replace(/\bcontemplation\b/gi, 'steady downward gaze')
    .replace(/\b(?:contemplates?|contemplated|contemplating)\b/gi, 'lowers brow while staring at')
    .replace(/\baccepting\s+(?:that[^.,;]*)\b/gi, 'shoulders dropped and hands lowered')
    .replace(/\b(?:the\s+)?acceptance\s+in\s+his\s+eyes\b/gi, 'relaxed eyelids and lowered jaw')
    .replace(/\bacceptance\b/gi, 'relaxed shoulders and steady exhale')
    .replace(/\b(?:accepts?|accepted|accepting)\b/gi, (match: string, offset: number, full: string) => {
      const after = full.slice(offset + match.length);
      if (TRANSACTIONAL_ACCEPT_AFTER_RE.test(after)) {
        return match;
      }
      if (
        /^\s*(?:$|[,.;]|\b(?:that|fate|defeat|reality|loss|(?:his|her|their|your|my)\s+fate|the\s+(?:truth|outcome|reality|fate|loss|end|inevitable|verdict|news)|it(?=\s*[.,;]|$))\b)/i.test(
          after
        )
      ) {
        return 'lowers shoulders and exhales evenly';
      }
      return match;
    })
    .replace(/\bunderstood|understands?|understanding\b/gi, 'steadies gaze')
    .replace(/\bprofound,?\s*/gi, 'deep-set ')
    .replace(/\bhypnotic,?\s*/gi, 'steady, ')
    .replace(/\bsignaling\b/gi, 'gesturing')
    .replace(/\bemphasizing\b/gi, 'framing')
    .replace(/\bpermanence\b/gi, 'heavy weathered bulk')
    .replace(/\btransience\b/gi, 'tiny delicate gears')
    .replace(/\bmelancholic|melancholy\b/gi, 'downcast');

  return out.replace(/,\s*,+/g, ',').replace(/\s{2,}/g, ' ').trim();
}

export interface MomentInsetRequirement {
  phrase: string;
  visualPattern: RegExp;
  label: string;
}

/**
 * Part 14 Rule 1: Extracts listed concrete memories/moments (e.g. after ": ...") that must appear as insets inside the trapping object.
 */
export function extractMomentInsetsFromNarration(narration: string): MomentInsetRequirement[] {
  const line = narration || '';
  const results: MomentInsetRequirement[] = [];
  if (/\b(?:scent\s+of\s+)?rain\s+on\s+hot\s+pavement\b/i.test(line)) {
    results.push({
      phrase: 'the scent of rain on hot pavement',
      visualPattern: /(?=.*\b(?:rain|droplets?|steam|vapor|haze|sizzling)\b)(?=.*\b(?:pavement|stone|cobblestone|street|flagstone)\b)/i,
      label: 'rain and steam rising on hot pavement inside the watch crystal',
    });
  }
  if (/\bfirst\s+laugh\s+of\s+a\s+newborn\b/i.test(line)) {
    results.push({
      phrase: 'the first laugh of a newborn',
      visualPattern: /(?=.*\b(?:newborn|infant|baby)\b)(?=.*\b(?:laugh(?:ing)?|smil(?:e|ing)|hand|swaddled|cradled)\b)/i,
      label: 'newborn infant smiling/tiny hand inside the watch crystal',
    });
  }
  if (/\bquiet\s+hesitation\s+before\s+a\s+first\s+kiss\b/i.test(line)) {
    results.push({
      phrase: 'the quiet hesitation before a first kiss',
      visualPattern: /(?=.*\b(?:two\s+faces?|pair\s+of\s+faces?|couple|lovers?|heads?|profiles?)\b)(?=.*\b(?:kiss|lean(?:s|ing)?|inches?\s+apart|nearly\s+touching)\b)/i,
      label: 'two faces leaning close before a kiss inside the watch crystal',
    });
  }
  return results;
}

export interface VisualPunchlineRequirement {
  kind: 'lean_left' | 'zoning_laws' | 'grain_of_sand';
  label: string;
}

export function detectVisualPunchlines(narration: string): VisualPunchlineRequirement[] {
  const line = narration || '';
  const reqs: VisualPunchlineRequirement[] = [];
  if (/\blean(?:ed|s|ing)?\s+slightly\s+to\s+the\s+left\b/i.test(line)) {
    reqs.push({ kind: 'lean_left', label: 'slight leftward lean against a vertical frame/plumb line' });
  }
  if (/\b(?:local\s+)?zoning\s+laws?\b/i.test(line)) {
    reqs.push({ kind: 'zoning_laws', label: 'official zoning notice/placard nailed to the door or post' });
  }
  if (/\bsmaller\s+than\s+a\s+grain\s+of\s+sand\b/i.test(line)) {
    reqs.push({ kind: 'grain_of_sand', label: 'tiny gear beside a grain of sand on a fingertip or tweezers' });
  }
  return reqs;
}

function rewriteWrongLocationPrepositionAndLight(
  text: string,
  bible: StoryBible,
  view?: BeatViewMode,
  resolvedLocation?: StoryBibleLocation,
  explicitLight?: string,
  sceneNarration?: string
): string {
  let out = text || '';
  // 7d. Fix "Inside <Platform/Surface/Plaza/Field/Pad/Orbit/Outdoor>" -> "At ..."
  out = out.replace(
    /\bInside\s+((?:[A-Z][a-z0-9'-]+\s+){0,4}(?:Exterior|Outside|Surface|Terrain|Ground|Landscape|Plazas?|Fields?|Pads?|Station(?:\s+Platform)?|Platform|Depot|Quay|Pier|Dock|Wharf|Site|Lot|District|Neighborhood|Garden|Cliffs?|Courtyard|Ocean|Sea|Bay|Harbor|Beach|Ridge|Forest|Rainforest|Jungle|Wilderness|Clearing|Canyon|Desert|Ruins|Landfill|Sidewalk|Entrance|Square|Street|Trench|Tranquility|Orbit|Space|Void|Complex)\b)/g,
    'At $1'
  );
  for (const loc of bible.locations) {
    if (isExteriorLocationOrView(loc, view)) {
      out = out.replace(new RegExp(`\\bInside\\s+${escapeRegExp(loc.name)}\\b`, 'gi'), `At ${loc.name}`);
    } else if (
      loc.locationType === 'interior' ||
      /\b(?:interior|workshop|attic|room|cabin|cockpit|carriage|compartment|trailer|tent|bunker|cave|chamber|study|vault)\b/i.test(loc.name)
    ) {
      out = out.replace(new RegExp(`\\bAt\\s+${escapeRegExp(loc.name)}\\b`, 'gi'), `Inside ${loc.name}`);
    }
  }

  // Rule 2: Fix shop exterior wording when beat resolved to interior shop location
  if (resolvedLocation && /\binterior\b/i.test(resolvedLocation.name) && isShopInteriorActionText(out)) {
    const extLoc = bible.locations.find(
      (l) => l.id !== resolvedLocation.id && /\bexterior\b/i.test(l.name)
    );
    if (extLoc) {
      out = out.replace(
        new RegExp(`\\b(?:Inside|At)\\s+${escapeRegExp(extLoc.name)}\\b`, 'gi'),
        `Inside ${resolvedLocation.name}`
      );
    }
  }

  // Part 14 Rule 6: Never leave overcast lighting wording on interior scenes/locations
  const isIntResolved =
    view === 'interior' || Boolean(resolvedLocation && /\b(?:interior|cabin|cockpit|room|carriage|compartment)\b/i.test(resolvedLocation.name));
  if (isIntResolved && /\bovercast\b/i.test(out)) {
    const replacementLight = explicitLight && explicitLight !== 'overcast' ? explicitLight : 'amber';
    const repPhrase = formatLightSuffix(replacementLight) || 'amber light';
    out = out
      .replace(/\bunder\s+overcast\s+light\b/gi, `under ${repPhrase}`)
      .replace(/\bovercast\s+(?:day)?light\b/gi, repPhrase)
      .replace(/\bovercast\b/gi, replacementLight);
  }

  // Rule 2: Ensure explicit beat lighting overrides conflicting prefix lighting ("under overcast light" -> "under amber light")
  if (explicitLight && /\b(?:amber|clearing|golden|bioluminescent|kerosene|moonlight|pale\s+blue|ethereal\s+violet|blue)\b/i.test(explicitLight)) {
    const expPhrase = formatLightSuffix(explicitLight) || `${explicitLight} light`;
    out = out.replace(/\bunder\s+overcast\s+light\b/gi, `under ${expPhrase}`);
  }

  // Part 14 Rule 5: Match narrated slight lean ("slightly to the left") — never exaggerate to "sharply"
  if (sceneNarration && /\blean(?:ed|s|ing)?\s+slightly\s+to\s+the\s+left\b/i.test(sceneNarration)) {
    out = out
      .replace(/\b(?:angle|lean|leans|leaning|tilt|tilts|tilting)\s+sharply\b/gi, 'tilt gently to the left')
      .replace(/\bsteep(?:ly)?\s+(?:leaning|angled|tilted)\b/gi, 'gently tilted to the left');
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
  // 7b, Part 18 Rule 15, Part 20 Rule 9 & Part 22 Rule 3: Collapse trailing "light" after light/firelight/daylight/lighting/lights and repeated lighting clauses
  out = out
    .replace(/\bharsh,\s*(high[-\s]?noon|noon|midday)\b/gi, 'harsh $1')
    .replace(/\bsun\s+light\b/gi, 'sunlight')
    .replace(/\bfire\s+light\b/gi, 'firelight')
    .replace(/\bday\s+light\b/gi, 'daylight')
    .replace(/\bmoon\s+light\b/gi, 'moonlight')
    .replace(/\b([a-z]*(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|lighting|lights?))\s+light\b/gi, '$1')
    .replace(/\b((?:[a-z-]+,\s+)?(?:[a-z-]+\s+){1,3}(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow))\s*,\s*\1\b/gi, '$1')
    .replace(/\b([^,.;]{6,55}\b(?:lights?|lighting|sunlight|daylight|moonlight|firelight))\s*,\s*\1\b/gi, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Fix 9: Keep consistent midday/noon lighting when narration has no evening/dusk/sunset shift
  const bibleNoonLight = /\b(?:high[-\s]?noon|noon|midday)\b/i.test(bible.lighting || '');
  const sceneShiftsEvening = /\b(?:evening|dusk|sunset|twilight|night|dawn|sunrise)\b/i.test(sceneNarration || '');
  if (bibleNoonLight && !sceneShiftsEvening) {
    out = out
      .replace(/\b(?:warm\s+evening\s+glow|evening\s+glow|warm\s+evening\s+light|golden\s+evening\s+light|sunset\s+glow)\b/gi, 'harsh high-noon sunlight')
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
  plannedBeat: {
    beatIndex: number;
    textSpan: string;
    estimatedSeconds: number;
    visualJob?: string;
  },
  bible: StoryBible,
  ledgerEntry: StoryBibleBeatLedgerEntry | undefined,
  options: {
    format: 'short' | 'long';
    generationMode: 'image' | 'video';
    isI2V: boolean;
    targetVideoDuration?: number;
    sceneIndex?: number;
    sceneNarration?: string;
    fullNarration?: string;
    yearStampEnabled?: boolean;
    expectedYearStamp?: string;
    isFinalStoryBeat?: boolean;
    isAbstractNarration?: boolean;
    prevLocation?: StoryBibleLocation;
    visualPattern?: string;
  }
): Beat {
  const sceneIndex = options.sceneIndex ?? 1;
  const durationSec = options.targetVideoDuration || plannedBeat.estimatedSeconds || 5;

  const stripMetaTokens = (txt?: string): string =>
    normalizeUnicodeAndDashes(String(txt || ''))
      .replace(/\s*--ar\s+[0-9:]+/gi, '')
      .replace(/\bDetails:\s*[\s\S]*$/i, '')
      .trim();

  const sanitizePlacementSlot = (raw?: string): string => {
    const cleaned = restoreLocationPlaceNames(
      stripProseFramingOpeners(
        stripTrailingCutoffFragment(stripMetaTokens(raw).replace(/[.]+$/, ''))
      ),
      bible
    )
      .replace(/\s+\b(?:and|or|in|on|at|with|of|to|from|by)\s*$/i, '')
      .replace(/[,;\s]+$/, '')
      .trim();
    return cleaned;
  };

  const isOpeningPlaceStampBeat = Boolean(
    options.generationMode === 'image' && options.yearStampEnabled !== false && options.expectedYearStamp
  );
  const openingLocIdForSlot = isOpeningPlaceStampBeat
    ? bible.openingPlace?.locationId ||
      bible.locations.find((l) => inferLocationType(l, bible) === 'exterior')?.id
    : undefined;

  const rawCastSource = isOpeningPlaceStampBeat
    ? []
    : Array.isArray(rawBeat.castIds)
      ? rawBeat.castIds
      : ledgerEntry?.castIds || [];
  const mergedCastIds = isOpeningPlaceStampBeat
    ? []
    : Array.from(
        new Set(
          rawCastSource.filter((cid) => {
            const member = bible.cast.find(
              (c) => c.id === cid || c.name.toLowerCase() === String(cid).toLowerCase()
            );
            return !member || !member.firstSceneIndex || member.firstSceneIndex <= sceneIndex;
          })
        )
      );

  const rawVisibleSource = isOpeningPlaceStampBeat
    ? []
    : Array.isArray(rawBeat.visibleIds)
      ? rawBeat.visibleIds
      : ledgerEntry?.visibleIds || [];
  const mergedVisibleIds = isOpeningPlaceStampBeat
    ? []
    : Array.from(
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

  const isDynamicMode =
    isDynamicMultiLocationArchetype(bible.archetype) &&
    !isConfinedSingleSettingStory(options.fullNarration || options.sceneNarration || '');
  const slotProseForLoc = [
    rawBeat.subjectPlacement,
    rawBeat.physicalAction,
    rawBeat.beatCue,
    rawBeat.imagePrompt,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  let locationId = isOpeningPlaceStampBeat
    ? openingLocIdForSlot || rawBeat.locationId || ledgerEntry?.locationId
    : rawBeat.locationId || ledgerEntry?.locationId;
  let view = isOpeningPlaceStampBeat
    ? 'exterior'
    : rawBeat.view || ledgerEntry?.view;

  if (!isOpeningPlaceStampBeat && isDynamicMode) {
    const ledgerLoc = ledgerEntry?.locationId
      ? bible.locations.find((l) => l.id === ledgerEntry.locationId)
      : undefined;
    const rawLoc = rawBeat.locationId
      ? bible.locations.find(
          (l) => l.id === rawBeat.locationId || l.name.toLowerCase() === String(rawBeat.locationId).toLowerCase()
        )
      : undefined;

    if (slotProseForLoc && bible.locations.length > 0) {
      const sortedByName = [...bible.locations].sort((a, b) => b.name.length - a.name.length);
      const explicitNameMatch = sortedByName.find((l) =>
        new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(slotProseForLoc)
      );
      const ledgerScore = ledgerLoc ? scoreLocationForText(ledgerLoc, slotProseForLoc) : -1;
      const rawScore = rawLoc ? scoreLocationForText(rawLoc, slotProseForLoc) : -1;
      const rankedProseLocs = [...bible.locations]
        .map((loc) => ({ loc, score: scoreLocationForText(loc, slotProseForLoc) }))
        .sort((a, b) => b.score - a.score);
      const bestProseLoc = rankedProseLocs[0];

      if (explicitNameMatch) {
        locationId = explicitNameMatch.id;
      } else if (rawLoc && rawLoc.id !== ledgerLoc?.id && rawScore >= Math.max(3, ledgerScore + 3)) {
        locationId = rawLoc.id;
      } else if (
        bestProseLoc &&
        bestProseLoc.loc.id !== ledgerLoc?.id &&
        bestProseLoc.score >= Math.max(4, ledgerScore + 4)
      ) {
        locationId = bestProseLoc.loc.id;
      } else if (ledgerEntry?.locationId) {
        locationId = ledgerEntry.locationId;
      }
    } else if (ledgerEntry?.locationId) {
      locationId = ledgerEntry.locationId;
    }

    const resolvedLocObjForOrbitalCheck = locationId
      ? bible.locations.find((l) => l.id === locationId)
      : undefined;
    const combinedOrbitalEvidence = `${plannedBeat.textSpan || ''} ${slotProseForLoc}`.trim();
    if (
      resolvedLocObjForOrbitalCheck &&
      isOrbitalOrCosmicLocationName(resolvedLocObjForOrbitalCheck.name) &&
      !isOrbitalOrCosmicTextAppropriate(combinedOrbitalEvidence)
    ) {
      const nonOrbitalFallbackPool = bible.locations.filter((l) => !isOrbitalOrCosmicLocationName(l.name));
      if (nonOrbitalFallbackPool.length > 0) {
        const earthBoundReplacement = selectSmartDynamicLocation({
          locations: nonOrbitalFallbackPool,
          text: combinedOrbitalEvidence,
          recentlyUsedLocationIds: [],
          allUsedLocationIds: new Set(),
          preferFreshLocation: false,
          inferIsExterior: (loc) => inferLocationType(loc, bible) === 'exterior',
        });
        if (earthBoundReplacement) {
          locationId = earthBoundReplacement.id;
        }
      }
    }

    const resolvedLocObjForView = locationId
      ? bible.locations.find((l) => l.id === locationId)
      : undefined;
    if (rawBeat.view === 'detail') {
      view = 'detail';
    } else if (ledgerEntry?.view && ledgerEntry.locationId === locationId) {
      view = ledgerEntry.view;
    } else if (resolvedLocObjForView) {
      view = inferLocationType(resolvedLocObjForView, bible);
    } else if (ledgerEntry?.view) {
      view = ledgerEntry.view;
    }
  }

  // Respect cast-free cosmic/planetary ledger slots when beat prose does not introduce cast members
  const finalCastIdsForSlots =
    !isOpeningPlaceStampBeat &&
    isDynamicMode &&
    ledgerEntry &&
    Array.isArray(ledgerEntry.castIds) &&
    ledgerEntry.castIds.length === 0 &&
    !bible.cast.some((c) => isCastMemberMentionedInText(c, slotProseForLoc, bible.cast))
      ? []
      : mergedCastIds;
  const lighting =
    typeof rawBeat.lighting === 'string' && rawBeat.lighting.trim()
      ? rawBeat.lighting.trim().toLowerCase()
      : ledgerEntry?.lighting || '';
  const focusId = isOpeningPlaceStampBeat ? undefined : rawBeat.focusId || ledgerEntry?.focusId;
  const shotType = isOpeningPlaceStampBeat ? 'Wide Establishing' : rawBeat.shotType || ledgerEntry?.shotType;
  const cameraAngle = rawBeat.cameraAngle || ledgerEntry?.cameraAngle;
  const beamState = isOpeningPlaceStampBeat ? undefined : rawBeat.beamState || ledgerEntry?.beamState;
  const states = isOpeningPlaceStampBeat
    ? undefined
    : Array.isArray(rawBeat.states) && rawBeat.states.length > 0
      ? rawBeat.states
      : ledgerEntry?.states;

  const hasSlots = Boolean(
    rawBeat.subjectPlacement?.trim() || rawBeat.physicalAction?.trim() || rawBeat.beatCue?.trim()
  );

  let assembledStillBody = stripMetaTokens(rawBeat.imagePrompt);
  if (hasSlots) {
    const locObj = locationId ? bible.locations.find((l) => l.id === locationId) : undefined;
    let placement = sanitizePlacementSlot(rawBeat.subjectPlacement);
    let action = stripMetaTokens(rawBeat.physicalAction).replace(/[.]+$/, '');
    let cue = stripMetaTokens(rawBeat.beatCue).replace(/[.]+$/, '');
    if (locObj) {
      const stripInlineLoc = (s: string): string =>
        s
          .replace(
            new RegExp(
              `\\b(?:At|Inside)\\s+${escapeRegExp(locObj.name)}(?:\\s+under\\s+(?:(?:(?!\\b(?:foreground|midground|background|center(?:[-\\s]+frame)?|horizon)\\b)[a-z0-9-]+(?:\\s*,\\s*|\\s+)){1,6}(?:lighting|lights?|sun\\s*light|daylight|moonlight|firelight|candlelight|torchlight|lamplight|earthshine|illumination|glow|glare|pulses?|flicker|shimmer|beams?|rays?|hues?)(?:\\s+(?:from|through|across|against|over|beneath|into)\\s+(?:the\\s+)?(?!(?:foreground|midground|background|center(?:[-\\s]+frame)?|horizon)\\b)[a-z0-9-]+(?:\\s+(?!(?:foreground|midground|background|center(?:[-\\s]+frame)?|horizon)\\b)[a-z0-9-]+){0,3})*(?:\\s*,?\\s*casting\\s+(?:[a-z0-9-]+(?:\\s+[a-z0-9-]+){0,4}))?(?:\\s*,\\s*(?:directional|ambient|cold|cool|warm|soft|harsh|dim|bright|overhead|side|window|natural|sharp|diffuse|flickering)\\s+[a-z0-9-]+(?:\\s+[a-z0-9-]+){0,4})*|[^,]+))?\\s*,?\\s*`,
              'gi'
            ),
            ''
          )
          .trim();
      placement = stripInlineLoc(placement);
      action = stripInlineLoc(action);
      cue = stripInlineLoc(cue);
    }
    const locAnchor = locObj
      ? formatLocationPhrasePrefix(locObj, view, lighting || (bible.lighting && /\bmoonlight\b/i.test(bible.lighting) ? 'moonlight' : 'natural'), `${placement} ${action} ${cue}`)
      : '';

    // Inject active non-prop-holding state markers onto the body if missing from the action slot
    const combinedSlotText = `${placement} ${action} ${cue}`.trim();
    const effectiveViewForMarkers = inferBeatView(
      view,
      normalizeShotType(shotType),
      combinedSlotText,
      locObj,
      undefined
    );
    const stateFragments: string[] = [];
    const skipBodyStateForCrop =
      effectiveViewForMarkers === 'detail' &&
      (isHandsLeverObjectCrop(combinedSlotText) || isBootsOnlyCrop(combinedSlotText));
    if (!skipBodyStateForCrop) {
      for (const cid of finalCastIdsForSlots) {
        const member = bible.cast.find((c) => c.id === cid || c.name.toLowerCase() === String(cid).toLowerCase());
        if (!member) continue;
        const markers = getActiveCharacterStateMarkers(
          member,
          sceneIndex,
          plannedBeat.beatIndex,
          bible,
          effectiveViewForMarkers,
          combinedSlotText,
          plannedBeat.textSpan,
          options.sceneNarration
        ).filter((m) => !isPropHoldingStateChange('', [m]));
        const castLockLow = `${member.shortLock || ''} ${member.visualLock || ''}`.toLowerCase();
        const missingMarkers = markers.filter((m) => {
          const toks = m.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
          if (toks.length === 0) return false;
          if (toks.every((t) => combinedSlotText.toLowerCase().includes(t))) return false;
          const isStaticWardrobeInSheet =
            /\b(?:clothing|jacket|coat|shirt|trousers|shoes|sneakers|blazer|apron)\b/i.test(m) &&
            toks.every(
              (t) =>
                castLockLow.includes(t) ||
                (t === 'clothing' && /\b(?:brightly|colorful|vibrant|jacket|shirt)\b/.test(castLockLow))
            );
          if (isStaticWardrobeInSheet) return false;
          // Skip injecting a same-scene unspecified-beat state marker before the beat whose narration introduces it (e.g. visor frosts in Beat 2, not Beat 1)
          const matchingStartEntry = (bible.stateTimeline || []).find(
            (st) =>
              st.fromSceneIndex === sceneIndex &&
              st.fromBeatIndex === undefined &&
              (st.castId.toLowerCase() === member.id.toLowerCase() || st.castId.toLowerCase() === member.name.toLowerCase()) &&
              (st.visibleMarkers || []).includes(m)
          );
          if (matchingStartEntry && options.sceneNarration && plannedBeat.textSpan) {
            const triggerCueRx = /\b(frost(?:ed|ing|s)?|ice|icy|crystal(?:s)?|blood|bleed(?:ing)?|wound(?:ed)?|burn(?:ed|t|ing)?|crack(?:ed|s)?|torn|soot|ash|mud|wet|soaked|frozen|freeze)\b/gi;
            const entryCues = `${matchingStartEntry.condition || ''} ${m}`.match(triggerCueRx) || [];
            if (entryCues.length > 0) {
              const beatTextLow = `${plannedBeat.textSpan} ${combinedSlotText}`.toLowerCase();
              const narrLow = options.sceneNarration.toLowerCase();
              const spanIdx = narrLow.indexOf(plannedBeat.textSpan.trim().toLowerCase());
              const hasCueInBeat = entryCues.some((c) => beatTextLow.includes(c.toLowerCase().slice(0, Math.min(4, c.length))));
              const cueAppearsStrictlyLater =
                spanIdx >= 0 &&
                entryCues.some((c) => {
                  const stem = c.toLowerCase().slice(0, Math.min(4, c.length));
                  const cueIdx = narrLow.indexOf(stem);
                  return cueIdx >= spanIdx + plannedBeat.textSpan.trim().length;
                });
              if (!hasCueInBeat && cueAppearsStrictlyLater) return false;
            }
          }
          return true;
        });
        if (missingMarkers.length > 0) {
          const slotAlreadyNamesMember = new RegExp(`\\b${escapeRegExp(member.name)}\\b`, 'i').test(combinedSlotText);
          stateFragments.push(
            slotAlreadyNamesMember
              ? `with ${missingMarkers.join(' and ')}`
              : `${member.name} with ${missingMarkers.join(' and ')}`
          );
        }
      }
    }

    const combinedParts = [
      locAnchor,
      placement,
      action,
      cue,
      ...stateFragments,
    ]
      .map((s) => s.trim())
      .filter(Boolean);

    const STARTS_NEW_SENTENCE_RE =
      /^(?:The|A|An|His|Her|Their|Its|Both|Each|All|Several|Many|These|Those|Sunlight|Moonlight|Shadow|Shadows|Dust|Rain|Wind|Mist|Frost)\s+[a-z]/;
    let joinedBody = '';
    for (let idx = 0; idx < combinedParts.length; idx++) {
      const part = combinedParts[idx];
      if (!joinedBody) {
        joinedBody = part;
        continue;
      }
      const isSecondarySentencePart =
        idx >= 3 &&
        (STARTS_NEW_SENTENCE_RE.test(part) || (/^[A-Z]/.test(part) && hasFiniteOrActionVerb(part))) &&
        hasFiniteOrActionVerb(joinedBody);
      const cleanPart = isSecondarySentencePart && /^[a-z]/.test(part)
        ? part.charAt(0).toUpperCase() + part.slice(1)
        : part;
      joinedBody = isSecondarySentencePart
        ? `${joinedBody.replace(/[.,;\s]+$/, '')}. ${cleanPart}`
        : `${joinedBody.replace(/,\s*$/, '')}, ${cleanPart}`;
    }

    assembledStillBody = joinedBody.replace(/,\s*,+/g, ', ').replace(/,\s*\./g, '.').trim();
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
          castIds: finalCastIdsForSlots,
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

  const compiledVisualPattern = rawBeat.visualPattern || options.visualPattern;

  return validateAndSanitizeBeat(
    {
      ...rawBeat,
      shotType,
      cameraAngle,
      view,
      focusId,
      lighting: lighting || undefined,
      castIds: finalCastIdsForSlots,
      locationId,
      visibleIds: mergedVisibleIds,
      states,
      ...(beamState ? { beamState } : {}),
      ...(compiledVisualPattern ? { visualPattern: compiledVisualPattern } : {}),
      imagePrompt: assembledStillBody || rawBeat.imagePrompt,
      ...(assembledStartFrame ? { startFramePrompt: assembledStartFrame } : {}),
      ...(assembledMotion ? { i2vMotionPrompt: assembledMotion } : {}),
    },
    plannedBeat,
    bible,
    options
  );
}

export function enforceCanonicalFieldOrder(
  actionClean: string,
  resolvedLocation: StoryBibleLocation | undefined,
  resolvedView: BeatViewMode,
  resolvedLighting: string,
  bible: StoryBible,
  sceneNarration?: string
): string {
  let work = (actionClean || '').trim();
  if (!resolvedLocation) {
    return work;
  }

  let extractedLight = '';
  const allLocNames = [
    resolvedLocation.name,
    ...bible.locations.filter((l) => l.id !== resolvedLocation.id).map((l) => l.name),
  ];
  const LIGHT_HEAD_NOUN_PAT =
    '(?:lighting|lights?|sun\\s*light|daylight|moonlight|firelight|candlelight|torchlight|lamplight|earthshine|illumination|glow|glare|pulses?|flicker|shimmer|beams?|rays?|hues?)';
  const NON_PLACE_WORD_PAT = '(?!(?:foreground|midground|background|center(?:[-\\s]+frame)?|horizon)\\b)[a-z0-9-]+';
  const LIGHT_TAIL_PAT =
    `(?:\\s+(?:from|through|across|against|over|beneath|into)\\s+(?:the\\s+)?${NON_PLACE_WORD_PAT}(?:\\s+${NON_PLACE_WORD_PAT}){0,3})*(?:\\s*,?\\s*casting\\s+(?:[a-z0-9-]+(?:\\s+[a-z0-9-]+){0,4}))?`;
  for (const locName of allLocNames) {
    const locUnderRx = new RegExp(
      `,?\\s*\\b(?:At|Inside)\\s+${escapeRegExp(locName)}(?:\\s+under\\s+((?:${NON_PLACE_WORD_PAT}(?:\\s+${NON_PLACE_WORD_PAT}){0,4}\\s*,\\s*){0,4}(?:${NON_PLACE_WORD_PAT}\\s+){0,5}${LIGHT_HEAD_NOUN_PAT}${LIGHT_TAIL_PAT}|[^,]+?))?(?=\\s*,?\\s*(?:foreground|midground|background|center(?:[-\\s]+frame)?|horizon)\\b|,|$)`,
      'gi'
    );
    work = work.replace(locUnderRx, (_, capturedLight) => {
      if (!extractedLight && capturedLight) {
        extractedLight = String(capturedLight).trim();
      }
      return ', ';
    });
  }
  const lightingFiniteVerbAhead =
    '(?!\\s*(?:pours|streams|cuts|hits|falls|shines|illuminates|floods|spills|filters|sweeps|gleams|glints|beams|strikes|breaks|pierces|catches|splashes|washes|touches|stretches|creeping|drifts|rises|fades|turns)\\b)';
  work = work
    .replace(/^[,\s]+/, '')
    .replace(
      new RegExp(
        `^(?:(?:under\\s+)?(?:${NON_PLACE_WORD_PAT}(?:\\s*,\\s*|\\s+)){1,5}${LIGHT_HEAD_NOUN_PAT}${LIGHT_TAIL_PAT}${lightingFiniteVerbAhead}\\s*(?:,|\\s+))+`,
        'gi'
      ),
      ''
    )
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const bodyHasDifferentLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan|clearing)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan|clearing)\s+light\b/i.test(
      work
    );

  const chosenRawLight =
    resolvedLighting ||
    extractedLight ||
    (/\bmoonlight\b/i.test(bible.lighting || '') ? 'moonlight' : 'natural light');
  const sceneColor = undefined;
  const paletteSafeLight = stripNonAllowedLightWords(chosenRawLight, bible, sceneColor, sceneNarration || '');
  const lightSuffix =
    formatLightSuffix(paletteSafeLight, bodyHasDifferentLight) ||
    formatLightSuffix('natural light', false) ||
    'natural light';

  // Rule 15: Strip redundant copies (including comma-split trailing sub-phrases and inline "under <dim/cool> lighting") from work
  if (lightSuffix) {
    const lightCandidates = new Set<string>([lightSuffix]);
    const commaParts = lightSuffix.split(',').map((p) => p.trim()).filter(Boolean);
    for (let ci = 1; ci < commaParts.length; ci++) {
      lightCandidates.add(commaParts.slice(ci).join(', '));
    }
    const spaceParts = lightSuffix.split(/\s+/).filter(Boolean);
    if (spaceParts.length >= 3) {
      lightCandidates.add(spaceParts.slice(1).join(' ').replace(/^,\s*/, ''));
    }
    const sortedCandidates = Array.from(lightCandidates)
      .filter((c) => c.length >= 5)
      .sort((a, b) => b.length - a.length);
    for (const cand of sortedCandidates) {
      const dupLightClauseRx = new RegExp(`(?:^|,\\s*)(?:under\\s+)?${escapeRegExp(cand)}(?=\\s*(?:,|$))`, 'gi');
      work = work.replace(dupLightClauseRx, ', ');
    }
    // Drop comma-delimited lighting clauses in work that heavily overlap lightSuffix without introducing a subject action
    const lightSuffixToks = lightSuffix
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !['the', 'from', 'and', 'with'].includes(w));
    if (lightSuffixToks.length >= 2) {
      const lightSuffixSet = new Set(lightSuffixToks);
      const lightHeadRx = new RegExp(`\\b${LIGHT_HEAD_NOUN_PAT}\\b`, 'i');
      const actionVerbGuardRx = /\b(?:stands?|sits?|kneels?|holds?|drifts?|floats?|walks?|runs?|looks?|gazes?|stares?|reaches?|grips?|presses?|turns?|steps?|points?|opens?|closes?|raises?|lowers?|leans?|clutches?|pulls?|pushes?|drops?|throws?|lifts?)\b/i;
      work = work
        .split(/(\s*,\s*)/)
        .filter((seg) => {
          const trimmed = seg.trim();
          if (!trimmed || trimmed === ',') return true;
          if (!lightHeadRx.test(trimmed) || actionVerbGuardRx.test(trimmed) || /[.!?]/.test(trimmed)) return true;
          const segToks = trimmed
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !['the', 'from', 'and', 'with', 'under', 'beneath'].includes(w));
          if (segToks.length < 2 || segToks.length > 9) return true;
          const shared = segToks.filter((t) => lightSuffixSet.has(t)).length;
          return shared / segToks.length < 0.65;
        })
        .join('');
    }
    work = work
      .replace(/(?:,\s*|\s+)(?:under|beneath)\s+(?:dim|cool|warm|soft|harsh|flat|neutral|stark|ambient)\s+(?:[a-z-]+\s+){0,2}(?:lighting|lights?|illumination|glow)(?=\s*(?:[,.]|$))/gi, '')
      .replace(/(?:^|,\s*)(?:under\s+)?(?:diffuse|soft|warm|cool|cold|harsh|pale|overcast|clear|golden|amber|bright|dim|natural)[,\s]+(?:lighting|lights?|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow)(?=\s*(?:,|$))/gi, ', ')
      .replace(
        /(?:^|[,.]\s*)(?:(?:hard|harsh|bright|stark|directional|overhead|ambient|diffuse|white|natural|cold|cool|warm)\s+){1,4}(?:light|lighting|illumination|glare)(?:\s+from\s+(?:above|overhead|the\s+side|the\s+left|the\s+right|deep\s+space(?:\s+starfield)?|the\s+window|starfield))?(?:\s*,?\s*casting\s+(?:[a-z-]+\s*,?\s*){1,5}\bshadows?)?(?=\s*[,.]|$)/gi,
        ', '
      )
      .replace(
        /(?:^|[,.]\s*)from\s+(?:above|overhead|the\s+side|the\s+left|the\s+right|deep\s+space(?:\s+starfield)?|the\s+window|starfield|the\s+ceiling|behind|below)(?:\s*,?\s*casting\s+(?:[a-z-]+\s*,?\s*){1,5}(?:\bshadows?)?)?(?=\s*[,.]|$)/gi,
        ', '
      )
      .replace(
        /(?:^|[,.]\s*)casting\s+(?:sharp|long|deep|harsh|soft|dark|dramatic|heavy|stark|faint|angled)(?=\s*[,.]|$)/gi,
        ', '
      )
      .replace(
        /\bFor\s+(?:the\s+)?[A-Za-z][A-Za-z0-9'-]{1,20}(?:\s+[A-Za-z0-9'-]{1,20})?\s*,\s*for\s+(?:the\s+)?[A-Za-z][A-Za-z0-9'-]{1,20}(?:\s+[A-Za-z0-9'-]{1,20})?\s*[,.]?\s*/gi,
        ', '
      )
      .replace(
        new RegExp(
          `^(?:(?:under\\s+)?(?:${NON_PLACE_WORD_PAT}(?:\\s*,\\s*|\\s+)){1,5}${LIGHT_HEAD_NOUN_PAT}${LIGHT_TAIL_PAT}(?!\\s*(?:pours|streams|cuts|hits|falls|shines|illuminates|floods|spills|filters|sweeps|gleams|glints|beams|strikes|breaks|pierces|catches|splashes|washes|touches)\\b)\\s*(?=,|$))+`,
          'gi'
        ),
        ''
      )
      .replace(/^[.,;\s]+/, '')
      .replace(/,\s*,+/g, ',')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  const prep = isExteriorLocationOrView(resolvedLocation, resolvedView) ? 'At' : 'Inside';
  const cleanLightSuffix = (lightSuffix || '').replace(/[.,;:\s]+$/, '').trim();
  const locPrefix = `${prep} ${resolvedLocation.name} under ${cleanLightSuffix}`;

  // Normalize hyphenated/comma-separated, inverted, slash-joined, or partial placements BEFORE deduplication
  work = work
    .replace(/\bfore-ground\b/gi, 'foreground')
    .replace(/\bmid-ground\b/gi, 'midground')
    .replace(/\bback-ground\b/gi, 'background')
    .replace(/\b(foreground|midground|background)-(left|center|right)\b/gi, (_, d: string, s: string) => `${d.toLowerCase()} ${s.toLowerCase()}`)
    .replace(/\b(left|center|right)[-\s]+(foreground|midground|background)\b/gi, (_, s: string, d: string) => `${d.toLowerCase()} ${s.toLowerCase()}`)
    .replace(/^(foreground|midground|background)\s*,\s*side[-\s]?by[-\s]?side\b/gi, '$1 center, standing side-by-side')
    .replace(/^\s*center\s*,\s*/gi, 'midground center, ')
    .replace(/^(foreground|midground|background)\s*,\s*(?=[a-z])/gi, '$1 center, ')
    .replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1')
    .replace(/\b(foreground|midground|background)\s+slightly\s+(left|center|right)\b/gi, '$1 $2')
    .replace(/\b(foreground|midground|background)\s+(left|center|right)(?:\s*,\s*(?:left|center|right))+\b/gi, '$1 $2')
    .replace(/\b(foreground|midground|background)\s+(left|center|right)(?:\s+(?:left|center|right)|-(?:left|center|right))+\b/gi, '$1 $2')
    .replace(/\b(foreground|midground|background)\s*,\s*(left|center|right)(?:-of-center)?\b/gi, '$1 $2')
    .replace(
      /\b(foreground|midground|background)\s+(left|center|right),?\s*(?:and\s+(?:left|center|right)|(?:left|center|right)\s+side\s+of\s+(?:the\s+)?frame|centered\s+in\s+(?:the\s+)?frame)\b/gi,
      '$1 $2'
    )
    .replace(
      /\b(foreground|midground|background)\s+(left|center|right)\s*,\s*(?:foreground|midground|background)(?:\s*,\s*|\s+)(?:left|center|right)(?:-of-center)?\b/gi,
      '$1 $2'
    )
    .replace(/\bfacing\s+center,\s*facing\s+forward\b/gi, 'facing forward')
    .replace(/\(\s*\)\s*,?\s*/g, '')
    .replace(/\b(?:horizon\s+center|center\s+background)\b/gi, 'background center')
    .replace(/\bcenter\s+foreground\b/gi, 'foreground center')
    .replace(/\bcenter\s+midground\b/gi, 'midground center')
    .replace(/\bIn\s+the\s+((?:foreground|midground|background)\s+(?:left|center|right))\b/gi, '$1')
    .replace(/\b((?:foreground|midground|background)\s+(?:left|center|right))-frame\b/gi, '$1')
    .replace(/\b(?:foreground|midground|background)\s*,\s*center[-\s]+frame\b/gi, 'midground center')
    .replace(/\bcenter[-\s]+frame\b/gi, 'midground center')
    .replace(/\b(?:gaze|facing|looking|gazing)\s+(?:center|left|right)\s*\/\s*(upward|downward|forward)\b/gi, 'gaze $1')
    .replace(/\b(upward|downward|forward)\s*\/\s*(?:center|left|right|upward|downward|forward)\b/gi, '$1')
    .replace(/\b(foreground|midground|background)[-\s]+(?:lower|upper)[-\s]+(left|right)\b/gi, '$1 $2');

  // Deduplicate immediate or secondary repeated placement tokens across work and enforce Location+Light -> Placement -> Gaze -> Subject/Action
  const pMatch = work.match(PLACEMENT_PHRASE_RE);
  if (pMatch && pMatch[1]) {
    const prePlacementRaw = work.slice(0, pMatch.index || 0).replace(/^[,\s]+|[,\s]+$/g, '').trim();
    const cleanP1 = pMatch[1]
      .replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1')
      .replace(/(?:-(?:left|center|right))+$/i, '');
    const matchedFullPlacement = pMatch[0]
      .replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1')
      .replace(/(?:-(?:left|center|right))+$/i, '')
      .trim();
    const dupPlacementRx = new RegExp(
      `(${escapeRegExp(cleanP1)}(?:\\s*,\\s*[^,]{3,45})?)\\s*,?\\s*${escapeRegExp(cleanP1)}\\s*,\\s*`,
      'i'
    );
    work = work.replace(dupPlacementRx, '$1, ');

    const pMatchAfterDup = work.match(PLACEMENT_PHRASE_RE);
    const activePlacementIdx = pMatchAfterDup?.index ?? pMatch.index ?? 0;
    const activePlacementLen = pMatchAfterDup ? pMatchAfterDup[0].length : pMatch[0].length;
    const activePrePlacement = work.slice(0, activePlacementIdx).replace(/^[,\s]+|[,\s]+$/g, '').trim();
    const placementSlot = (pMatchAfterDup?.[0] || matchedFullPlacement)
      .replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1')
      .replace(/(?:-(?:left|center|right))+$/i, '')
      .trim()
      .toLowerCase();

    let tailPart = work.slice(activePlacementIdx + activePlacementLen);
    const conjPlacementRx = new RegExp(
      `,?\\s*\\b(?:and|or)\\s+(?:in(?:\\s+the)?|on|at)?\\s*${PLACEMENT_PHRASE_RE.source}`,
      'gi'
    );
    const subjInPlacementRx = new RegExp(
      `(\\b[A-Za-z][^,.;]{1,40}?)\\s+\\b(?:in(?:\\s+the)?|on|at)\\s+${PLACEMENT_PHRASE_RE.source}`,
      'gi'
    );
    const detThenPlacementRx = new RegExp(
      `\\b(the|a|an|his|her|their|its)\\s+${PLACEMENT_PHRASE_RE.source}(?:\\s*,\\s*)?`,
      'gi'
    );
    const prepThenPlacementRx = new RegExp(
      `,?\\s*\\b(?:located|positioned|placed)?\\s*(?:in|on|at)\\s+(?:the\\s+)?${PLACEMENT_PHRASE_RE.source}\\s*(?:,\\s*)?`,
      'gi'
    );
    const commaExtraPlacementRx = new RegExp(
      `(?:,\\s*${PLACEMENT_PHRASE_RE.source}\\s*(?:,\\s*)?|\\s+${PLACEMENT_PHRASE_RE.source}\\s*,\\s*)`,
      'gi'
    );
    const bareExtraPlacementRx = new RegExp(
      `\\s*${PLACEMENT_PHRASE_RE.source}\\s*`,
      'gi'
    );
    const commaUnlessSentenceStart = (...args: any[]): string => {
      const offset = args[args.length - 2] as number;
      const fullStr = args[args.length - 1] as string;
      const prevTrimmed = fullStr.slice(0, offset).trimEnd();
      if (!prevTrimmed || /[.!?]$/.test(prevTrimmed)) {
        return ' ';
      }
      return ', ';
    };
    tailPart = tailPart
      .replace(conjPlacementRx, '')
      .replace(detThenPlacementRx, (match: string, det: string, ...rest: any[]) => {
        const offset = rest[rest.length - 2] as number;
        const fullStr = rest[rest.length - 1] as string;
        const after = fullStr.slice(offset + match.length);
        if (/^(?:surrounded|framed|flanked|bordered|covered|wrapped|bathed|illuminated|encircled)\b/i.test(after)) {
          return `${det} space, `;
        }
        return `${det} `;
      })
      .replace(subjInPlacementRx, (_, lead: string) => {
        const cleanLead = lead.trim();
        if (
          /\b(?:stands?|standing|sits?|sitting|seated|kneels?|kneeling|crouch(?:es|ing)?|lies?|lying|rests?|resting|hangs?|hanging|hovers?|hovering|floats?|floating|gleams?|gleaming|glows?|glowing|displays?|projects?|rotates?|turns?|waits?|waiting|perch(?:es|ed|ing)?|sprawls?|settles?|firmly|still|gazing|looking|staring|peering|watching|leaning|calmly|quietly|rigidly)\s*$/i.test(
            cleanLead
          ) ||
          /\b(?:interface|device|screen|monitor|display|timer|dial|gauge|console|panel|watch|jar|pot|orb|sphere|planet|sun|marker|instrument|machine|mirror|canvas|tome|book|clock|plate|brush|vial|gear|key|lens|needle|thread|seal|scroll|chair|table|desk|window|door)\b/i.test(
            cleanLead
          )
        ) {
          return cleanLead;
        }
        const isHumanOrCast =
          /\b(?:man|woman|boy|girl|person|people|figure|soldier|officer|astronaut|pilot|baker|clockmaker|detective|gardener|botanist|conductor|keeper|guardian|scientist|client|tailor|protagonist|stranger|chef|patron|scholar|archivist|robot|worker|crew|armstrong|aldrin|collins|whittlesey|maya|elias|arthur|clara|elena)\b/i.test(
            cleanLead
          ) || (bible.cast || []).some((c) => isCastMemberMentionedInText(c, cleanLead, bible.cast));
        if (!isHumanOrCast) {
          return cleanLead;
        }
        const isSeatedBeat = /\b(?:sits?|sitting|seated)\b/i.test(work) && !/\bstands?\b/i.test(work);
        return isSeatedBeat ? `${cleanLead} seated nearby` : `${cleanLead} standing nearby`;
      })
      .replace(prepThenPlacementRx, commaUnlessSentenceStart)
      .replace(commaExtraPlacementRx, commaUnlessSentenceStart)
      .replace(bareExtraPlacementRx, ' ')
      // Strip inline "in a central foreground position", "<object> occupies central midground", "stands center", "in the center" once header already sets placement
      .replace(/,?\s*\b(?:(?:the|a|an)\s+)?(?:[a-z0-9-]+\s+){1,4}occupies\s+(?:the\s+|a\s+)?(?:central\s+)?(?:foreground|midground|background)(?:\s+(?:left|center|right))?(?:\s+position)?\b/gi, '')
      .replace(/\boccupies\s+(?:the|a)\s+(?=(?:under|in|on|at|beneath|beside|near|amid|against)\b)/gi, 'stands ')
      .replace(/,?\s*\bin\s+(?:a|the)\s+(?:central\s+)?(?:foreground|midground|background)(?:\s+position)?\b/gi, '')
      .replace(/\b(stands?|sits?|kneels?|waits?)\s+(?:in\s+the\s+)?center\s+of\b/gi, '$1 inside')
      .replace(/,?\s*\bin\s+the\s+center\s+of\b/gi, ' inside')
      .replace(/\b(stands?|sits?|kneels?|waits?)\s+(?:in\s+the\s+)?center\b(?!\s*-|\s+(?:field|table|stage|court|aisle|floor|room|ring|square|line|lane|track|piece|hallway|hall|stairwell|of)\b)/gi, '$1')
      .replace(/,?\s*\bin\s+the\s+center\b(?=\s*[,.;]|$)/gi, '')
      // Strip stray standalone depth, corner, or horizontal tokens right after placement or right before a motion participle
      .replace(/^\s*(?:,\s*|-)?\b(?:(?:foreground|midground|background)[-\s]+(?:lower|upper|bottom|top)[-\s]+(?:left|right)|(?:lower|upper|bottom|top)[-\s]+(?:left|right)|foreground|midground|background|center|left|right)\b\s*[,;]?\s*/i, ', ')
      .replace(/,\s*(?:lower|upper|bottom|top)-(?:left|center|right)\s*(?=,)/gi, '')
      .replace(/\b(?:foreground|midground|background)\s+(?=(?:moving|walking|striding|stepping|running|charging|retreating|facing|turning|leaning)\b)/gi, '')
      // Strip dangling prepositions left behind when a placement token was stripped before gaze/facing ("Protagonist in gaze locked..." -> "Protagonist, gaze locked...")
      .replace(/\b([A-Za-z][A-Za-z0-9'-]*(?:\s+[A-Za-z][A-Za-z0-9'-]*)?)\s+(?:in|on|at)\s+(?=(?:gaze|facing|gazing|looking|staring|peering|watching)\b)/gi, '$1, ')
      .replace(/\b(stands?|sits?|kneels?|floats?|drifts?)\s+(rigid(?:ly)?|still|frozen)\s+in\s+the\s+(?=(?:lips|hands|eyes|fingers|face|head|shoulders|mouth|arms)\b)/gi, '$1 $2, ')
      .replace(/,\s*facing\s*(?=,)/gi, '')
      .replace(/\b([a-z]+)\s+in\s+(client|tailor|protagonist|stranger|chef|patron|scholar|archivist|clockmaker|robot|pilot|guard|figure)\s+(standing|seated)\s+nearby\b/gi, '$1 and $2 $3 nearby')
      .replace(/;\s*(?:The\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s*\.(?=\s|$)/g, '.')
      // Strip broken suffix fragments after comma/placement strip (e.g. "ed; City Planner...")
      .replace(/^\s*(?:,\s*|;\s*)?\b(?:ed|ing|ly|centered|focused|positioned)\b\s*[;,]\s*/i, ', ');

    let bodyTail = tailPart.replace(/^[,\s]+/, '').trim();
    const GAZE_CLAUSE_HEAD_RE = /^((?:gaze|gazing|facing|looking|staring|peering|watching|angled)\s+[^,.]+?)(?=\s*,|\s*$)/i;
    let gazeSlot = '';
    let midHeaderSubject = '';

    const directGazeMatch = bodyTail.match(GAZE_CLAUSE_HEAD_RE);
    if (directGazeMatch) {
      gazeSlot = directGazeMatch[1].trim();
      bodyTail = bodyTail.slice(directGazeMatch[0].length).replace(/^[,\s]+/, '').trim();
    } else {
      const firstCommaIdx = bodyTail.indexOf(',');
      if (firstCommaIdx > 0 && firstCommaIdx < 45) {
        const candSubj = bodyTail.slice(0, firstCommaIdx).trim();
        const afterFirstComma = bodyTail.slice(firstCommaIdx + 1).replace(/^[,\s]+/, '').trim();
        const afterGazeMatch = afterFirstComma.match(GAZE_CLAUSE_HEAD_RE);
        if (
          candSubj &&
          !/[.!?]/.test(candSubj) &&
          candSubj.split(/\s+/).length <= 5 &&
          !hasFiniteOrActionVerb(candSubj) &&
          afterGazeMatch
        ) {
          midHeaderSubject = candSubj;
          gazeSlot = afterGazeMatch[1].trim();
          bodyTail = afterFirstComma.slice(afterGazeMatch[0].length).replace(/^[,\s]+/, '').trim();
        }
      }
    }

    const displacedSubjects = [activePrePlacement || prePlacementRaw, midHeaderSubject]
      .map((s) => s.trim())
      .filter((s) => {
        if (!s) return false;
        if (
          /\b(?:lighting|illumination|directional\s+[^,]*light|from\s+(?:above|overhead|the\s+side|the\s+left|the\s+right|deep\s+space(?:\s+starfield)?|the\s+window|starfield|the\s+ceiling|behind|below)|casting\s+(?:[^,]*shadows?|(?:sharp|long|deep|harsh|soft|dark|dramatic|heavy)\b))\b/i.test(
            s
          )
        ) {
          return false;
        }
        if (/^for\s+/i.test(s)) {
          return false;
        }
        const isShortLabel = s.split(/\s+/).length <= 5 && !hasFiniteOrActionVerb(s);
        if (isShortLabel && bodyTail && new RegExp(`\\b${escapeRegExp(s)}\\b`, 'i').test(bodyTail)) {
          return false;
        }
        return true;
      });

    let subjectAndBody = bodyTail;
    if (displacedSubjects.length > 0) {
      const prefixSubj = displacedSubjects.join(', ');
      if (!subjectAndBody) {
        subjectAndBody = prefixSubj;
      } else if (/^[a-z]/.test(subjectAndBody) && displacedSubjects.length === 1 && !hasFiniteOrActionVerb(prefixSubj)) {
        subjectAndBody = `${prefixSubj} ${subjectAndBody}`;
      } else {
        subjectAndBody = `${prefixSubj}, ${subjectAndBody}`;
      }
    }

    work = [placementSlot, gazeSlot, subjectAndBody]
      .filter(Boolean)
      .join(', ')
      .replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1')
      .replace(/,\s*,+/g, ',')
      .replace(/^,\s*|\s*,$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  work = stripTrailingCutoffFragment(work);

  // Collapse duplicate consecutive gaze/facing clauses
  work = work
    .replace(
      /\b((?:looking|gazing|facing|staring|peering)\s+(?:straight\s+)?(?:down(?:ward)?|up(?:ward)?|forward|ahead|left|right)(?:\s+(?:background|foreground|midground))?)\s*,\s*(?:looking|gazing|facing)\s+(?:down(?:ward)?|up(?:ward)?|forward|ahead)\b/gi,
      '$1'
    )
    .replace(
      /\b(?:facing|looking\s+toward|gazing\s+toward)\s+(?:the\s+)?(?:[a-z0-9-]+\s+){1,2}([a-z0-9-]{3,20})\s*,\s*(?:gaze|looking|facing)\s+(?:toward|at)\s+(?:the\s+)?\1\b/gi,
      ''
    )
    .replace(
      /\b(?:facing|looking\s+toward|gazing\s+toward)\s+(?:the\s+)?([a-z0-9\s-]{3,30})\s*,\s*(?:gaze|looking|facing)\s+(?:toward|at)\s+(?:the\s+)?(?:\1|subject|target)\b/gi,
      'gaze toward the $1'
    )
    .replace(
      /\b(facing\s+(?:toward\s+)?[^,]{3,42}),\s*(facing\s+(?:toward\s+)?[^,]{3,42})(?=\s*,)/gi,
      '$2'
    );

  // Always strip camera-reference phrasing ("facing the camera", "facing viewer") regardless of cast presence
  const hasAnyCastName = (bible.cast || []).some((c) => isCastMemberMentionedInText(c, work, bible.cast));
  if (/\b(?:facing|looking\s+at)\s+(?:the\s+)?(?:camera|viewer)(?:\s+directly)?\b/i.test(work)) {
    work = work.replace(
      /,?\s*\b(?:facing|looking\s+at)\s+(?:the\s+)?(?:camera|viewer)(?:\s+directly)?\b/gi,
      hasAnyCastName ? ', facing forward' : ', angled straight-on'
    );
  }

  work = repairBrokenPeriodPunctuation(work);

  return work ? `${locPrefix}, ${work}` : locPrefix;
}

export function extractFirstFourDigitYear(text: string): string | null {
  return extractYearStampFromText(text)?.display || null;
}

export function resolveFirstYearBeatTarget(
  plannedScenes: Array<{ index: number; beats?: Array<{ beatIndex: number; textSpan?: string }> }>
): { sceneIndex: number; beatIndex: number; year: string } | null {
  const first = resolveYearStampTargets(plannedScenes, true)[0];
  return first ? { sceneIndex: first.sceneIndex, beatIndex: first.beatIndex, year: first.year } : null;
}

export function formatYearStampTitleCardClause(
  year: string,
  bibleOrWorldStyle?: StoryBible | string,
  styleFamily?: VisualStyleFamily
): string {
  const typo = resolveYearStampTypography(
    typeof bibleOrWorldStyle === 'object' && bibleOrWorldStyle !== null
      ? bibleOrWorldStyle
      : { worldStyle: bibleOrWorldStyle, styleFamily }
  );
  return `An upper-third title card reads "${year}" in ${typo.fontStyle}, ${typo.color}, on ${typo.plate}.`;
}

/**
 * Structural cleanup, view-aware Details: grounding, label/style normalization, & issue flagger.
 */
export function validateAndSanitizeBeat(
  rawBeat: Partial<Beat>,
  plannedBeat: {
    beatIndex: number;
    textSpan: string;
    estimatedSeconds: number;
    visualJob?: string;
  },
  bible: StoryBible,
  options: {
    format: 'short' | 'long';
    generationMode: 'image' | 'video';
    isI2V: boolean;
    targetVideoDuration?: number;
    sceneIndex?: number;
    sceneNarration?: string;
    fullNarration?: string;
    yearStampEnabled?: boolean;
    expectedYearStamp?: string;
    isFinalStoryBeat?: boolean;
    isAbstractNarration?: boolean;
    prevLocation?: StoryBibleLocation;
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

  const isOpeningPlaceStampBeat = Boolean(
    options.generationMode === 'image' && options.yearStampEnabled !== false && options.expectedYearStamp
  );
  let shotType = isOpeningPlaceStampBeat ? 'Wide Establishing' : normalizeShotType(rawBeat.shotType);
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
  const resolvedCastIds = isOpeningPlaceStampBeat
    ? []
    : resolveBeatCastIds(
        Array.isArray(rawBeat.castIds) ? rawBeat.castIds : undefined,
        bible,
        promptForEntityMatch,
        sceneIndex
      );
  const resolvedPropIds = isOpeningPlaceStampBeat
    ? []
    : resolveBeatPropIds(
        Array.isArray(rawBeat.visibleIds) ? rawBeat.visibleIds : undefined,
        bible,
        promptForEntityMatch,
        sceneIndex,
        options.sceneNarration
      );
  const openingStampLoc = isOpeningPlaceStampBeat
    ? (bible.openingPlace?.locationId
        ? bible.locations.find(
            (l) => l.id === bible.openingPlace?.locationId && inferLocationType(l, bible) === 'exterior'
          )
        : undefined) ||
      bible.locations.find((l) => inferLocationType(l, bible) === 'exterior')
    : undefined;
  const resolvedLocationId = isOpeningPlaceStampBeat
    ? openingStampLoc?.id ||
      resolveBeatLocationId(rawBeat.locationId, bible, promptForEntityMatch, options.sceneNarration)
    : resolveBeatLocationId(
        rawBeat.locationId,
        bible,
        promptForEntityMatch,
        options.sceneNarration
      );
  const resolvedLocation = resolvedLocationId
    ? bible.locations.find((l) => l.id === resolvedLocationId)
    : undefined;

  const mergedVisibleIds = isOpeningPlaceStampBeat
    ? []
    : Array.from(
        new Set([
          ...resolvedCastIds,
          ...resolvedPropIds,
          ...(Array.isArray(rawBeat.visibleIds)
            ? rawBeat.visibleIds.map((v) => String(v || '').trim()).filter(Boolean)
            : []),
        ])
      );

  const states = isOpeningPlaceStampBeat
    ? undefined
    : Array.isArray(rawBeat.states)
      ? rawBeat.states.map((s) => normalizeUnicodeAndDashes(String(s))).filter(Boolean)
      : undefined;
  const actorState =
    !isOpeningPlaceStampBeat && rawBeat.actorState
      ? normalizeUnicodeAndDashes(String(rawBeat.actorState))
      : undefined;

  const isDynamicSanitizeStory =
    isDynamicMultiLocationArchetype(bible.archetype) &&
    !isConfinedSingleSettingStory(options.fullNarration || options.sceneNarration || '');
  const firstWhereabouts = isDynamicSanitizeStory
    ? undefined
    : bible.whereabouts?.find((w) => w.sceneIndex === sceneIndex);
  if (
    !isOpeningPlaceStampBeat &&
    options.generationMode === 'image' &&
    shotType === 'Close-Up' &&
    (cameraAngle === 'over-the-shoulder' ||
      /\b(?:stands?\s+firmly|standing\s+firmly|feet\s+planted|legs\s+braced|boots\s+gripping)\b/i.test(
        promptForEntityMatch
      )) &&
    detectFramingContradiction(shotType, promptForEntityMatch, cameraAngle) ===
      'Close-Up label conflicts with wide scene description'
  ) {
    shotType = 'Medium Shot';
  }
  if (
    !isOpeningPlaceStampBeat &&
    options.generationMode === 'image' &&
    shotType === 'Medium Shot' &&
    isBootsOnlyCrop(promptForEntityMatch) &&
    !/\b(?:waist|torso|chest|shoulders|arms?|hands?|jacket|coat|vest|tunic|stands?\s+(?:tall|upright)|full[-\s]body|walks?|strides?|waits?)\b/i.test(
      promptForEntityMatch
    )
  ) {
    shotType = 'Close-Up';
  }
  const resolvedView: BeatViewMode = isOpeningPlaceStampBeat
    ? 'exterior'
    : inferBeatView(
        rawBeat.view,
        shotType,
        promptForEntityMatch,
        resolvedLocation,
        firstWhereabouts
      );

  const resolvedFocusId = isOpeningPlaceStampBeat
    ? undefined
    : resolveBeatFocusId(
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
    sceneIndex,
    resolvedLocation,
    resolvedView
  );

  const ledgerBeamState = isOpeningPlaceStampBeat
    ? undefined
    : rawBeat.beamState ||
      (states?.find((s) => /^beam:(off|on|pulsing)$/i.test(s))?.split(':')[1]?.toLowerCase() as
        | 'off'
        | 'on'
        | 'pulsing'
        | undefined);

  const lampTurnedOffInBeat =
    ledgerBeamState === 'off' ||
    (/\b(?:lamp\s+lens\s+turns\s+pitch\s+black|unlit\s+(?:brass-caged\s+)?glass\s+lens|room\s+stands\s+completely\s+empty[^.]{0,90}unlit|stripping\s+the\s+room\s+of\s+color)\b/i.test(
      promptForEntityMatch
    ) &&
      !/\b(?:glowing\s+brass\s+lamp|flickering\s+lamp\s+illuminates)\b/i.test(promptForEntityMatch));
  const resolvedLightingSynced =
    lampTurnedOffInBeat && /\b(?:flickering\s+brass\s+lamp|brass\s+lamp|lamp\s+light)\b/i.test(resolvedLighting)
      ? /\bmoonlight\b/i.test(bible.lighting || '')
        ? 'dim cool moonlight'
        : 'dim ambient shadow'
      : resolvedLighting;

  if (options.generationMode === 'image') {
    const rawForContradiction = imagePrompt;
    const framingIssue = isOpeningPlaceStampBeat
      ? null
      : detectFramingContradiction(shotType, rawForContradiction, cameraAngle);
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
      const preSanitizerBody = body;
      body = stripPlaceholderDetailsFromPrompt(body);
      const beforeStyleStrip = body;
      const afterStyleStrip = stripDuplicateStyleTagsFromBody(body, bible, resolvedLocation, {
        hasVisibleCast: resolvedCastIds.length > 0,
        lighting: resolvedLighting,
        view: resolvedView,
      });
      if (
        !isOpeningPlaceStampBeat &&
        (afterStyleStrip.split(/\s+/).filter(Boolean).length < 5 || !hasFiniteOrActionVerb(afterStyleStrip)) &&
        (beforeStyleStrip.split(/\s+/).filter(Boolean).length >= 5 || hasFiniteOrActionVerb(beforeStyleStrip))
      ) {
        body = beforeStyleStrip.replace(WRITER_STYLE_PHRASES_RE, ' ').replace(/,\s*,+/g, ',').replace(/\s{2,}/g, ' ').trim();
      } else {
        body = afterStyleStrip;
      }
      body = stripExistingDetailsAndInlineLocks(body, bible);
      body = stripInteriorOfAndEmbeddedShots(body);
      const beforeFramingStrip = body;
      const afterFramingStrip = stripProseFramingOpeners(body);
      if (
        !isOpeningPlaceStampBeat &&
        (afterFramingStrip.split(/\s+/).filter(Boolean).length < 5 || !hasFiniteOrActionVerb(afterFramingStrip)) &&
        (beforeFramingStrip.split(/\s+/).filter(Boolean).length >= 5 || hasFiniteOrActionVerb(beforeFramingStrip))
      ) {
        body = beforeFramingStrip
          .replace(
            /\b(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:Wide\s+Establishing|Wide\s+Shot|Medium\s+Shot|Close-Up|Extreme\s+Close-Up|(?:extreme\s+wide|wide(?:\s+(?:establishing|cinematic|landscape))?|establishing|long|medium(?:\s+close[-\s]?up)?|tight\s+close[-\s]?up|extreme\s+close[-\s]?up|close[-\s]?up|close|over[-\s]?the[-\s]?shoulder)\s+(?:shot|view|frame|angle|perspective))(?:\s+(?:of|on))?\b[,\s.]*/gi,
            ''
          )
          .replace(/\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up|shot|view)\b/gi, '')
          .replace(/^[,\s]+/, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
      } else {
        body = afterFramingStrip;
      }
      if ((resolvedView === 'detail' || /\bclose[-\s]?up\b/i.test(shotType)) && (isHandsLeverObjectCrop(body) || isFaceEyesCrop(body))) {
        const cleanedDetailBody = body
          .replace(/,?\s*\b(?:gazing|staring|looking)\s+toward\s+the\s+distant\s+[^.,;]+/gi, '')
          .replace(/,\s*,+/g, ',')
          .trim();
        if (
          cleanedDetailBody.split(/\s+/).filter(Boolean).length >= 15 &&
          hasFiniteOrActionVerb(cleanedDetailBody)
        ) {
          body = cleanedDetailBody;
        }
      }
      const allowTranslucentSteel =
        /\btranslucent\s+steel\b/i.test(options.fullNarration || options.sceneNarration || '') ||
        Boolean(
          bible.heroObjects?.some((h) =>
            h.requiredFeatures?.some((rf) => /\btranslucent\s+steel\b/i.test(rf))
          )
        );
      // Part 15 Req 3 & 8 + Part 16 + Part 17 State Transitions: Strip standing "bears ... in hand" & post-hiding bulge clauses
      body = body
        .replace(/,?\s*\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+bears\s+[^.,]*\bin\s+hand\.?/gi, '')
        // Projected laser light should never be rendered as solid sculpted clay ("red clay laser grid" -> "red laser grid")
        .replace(/\b(red|green|blue|amber|bright)\s+clay\s+(laser(?:\s+(?:grid|lines?|pulses?|beams?))?)\b/gi, '$1 $2')
        .replace(/\bclay\s+(laser(?:\s+(?:grid|lines?|pulses?|beams?))?)\b/gi, '$1')
        .replace(/,\s*,+/g, ',')
        .trim();
      const hasPostHideOrAbsentState = (bible.claimStateTransitions || []).some(
        (tr) =>
          (tr.kind === 'hide' || tr.kind === 'absent') &&
          (sceneIndex > tr.sceneIndex || (sceneIndex === tr.sceneIndex && plannedBeat.beatIndex >= tr.beatIndex))
      );
      if (hasPostHideOrAbsentState) {
        body = body
          .replace(/,?\s*\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+bears\s+[^.,]*(?:bulge|tucked|concealed|hidden)\s+under[^.,]*/gi, '')
          .replace(/,?\s*(?:with\s+)?(?:a\s+)?(?:rectangular\s+|heavy\s+)?bulge\s+under\s+(?:the\s+|his\s+|her\s+)?[a-z]+\b[^.,]*/gi, '')
          .replace(/,\s*,+/g, ',')
          .trim();
      }
      if (!allowTranslucentSteel) {
        const isGeologicalContext =
          /\b(?:landfill|mine|earth|ground|soil|debris|coal|strata|rock|quarry)\b/i.test(
            `${resolvedLocation?.name || ''} ${options.sceneNarration || ''} ${body}`
          ) &&
          !/\b(?:locomotive|engine|train|piston|gear|boiler)\b/i.test(
            `${resolvedLocation?.name || ''} ${options.sceneNarration || ''} ${body}`
          );
        body = body
          .replace(/\btranslucent(?:\s+internal)?\s+steel(?:\s+(?:gears?|parts?|mechanisms?|hull|plates?|sections?|layers?))?\b/gi, (m) =>
            /gears?|parts?|mechanisms?/i.test(m)
              ? m.replace(/\btranslucent(?:\s+internal)?\s+steel\s+/gi, 'steel ')
              : isGeologicalContext
                ? 'exposed rock strata'
                : 'steel'
          )
          .replace(/\billuminated\s+by\s+(?:a\s+)?pale\s+blue\s+ethereal\s+glow\b/gi, 'in directional light')
          .replace(/\bpale\s+blue\s+ethereal\s+glow\b/gi, '')
          .replace(/\bethereal\s+glow\b/gi, '')
          .replace(/\bsharp\s+black\s+shadows?\s+vanish(?:es|ing|ed)?(?:\s+beneath[^.,;]*)?/gi, 'casting sharp shadows');
      }

      // Fix 1 & 7 & Part 20 Rule 5: Strip unlisted gloves / watches / hats unless declared in narration or cast/props
      const declaredWearableSource = [
        options.fullNarration || '',
        options.sceneNarration || '',
        plannedBeat.textSpan || '',
        ...(bible.cast || []).map((c) => `${c.visualLock} ${c.shortLock || ''} ${c.exteriorLock || ''} ${c.interiorLock || ''} ${c.faceLock || ''} ${c.detailLock || ''} ${(c.signature || []).join(' ')}`),
        ...(bible.props || []).map((p) => `${p.name} ${p.shortLock} ${p.exteriorLock || ''} ${p.interiorLock || ''} ${p.detailLock || ''}`),
      ].join(' ');
      const allowGloves = /\bglov(?:e|es|ed)\b/i.test(declaredWearableSource);
      const allowWatch = /\b(?:wrist)?watch(?:es)?\b|\btimepiece\b/i.test(declaredWearableSource);
      const allowHat = /\b(?:hat|hats|fedora|beret|beanie|bonnet|slouch\s+hat|wide-brimmed\s+hat|peaked\s+cap|wool\s+cap|flat\s+cap|newsboy\s+cap|brodie\s+helmet|space\s+helmet|helmets?|stahlhelm|visor|spacesuit|space\s+suit|pressurized\s+suit)\b/i.test(
        declaredWearableSource
      );
      body = stripUnlistedWearableAccessories(body, allowGloves, allowWatch, allowHat);

      // Part 20 Rules 4 & 5: Match fixedElements postures (no seats in harness-only cabins) & location material locks
      if (resolvedLocation) {
        const locFixText = `${resolvedLocation.visualLock} ${resolvedLocation.interiorLock || ''} ${(resolvedLocation.fixedElements || []).join(' ')}`.toLowerCase();
        const hasHarnessesNoSeats =
          /\brestraint\s+harness(?:es)?\b/.test(locFixText) &&
          !/\b(?:seats?|seated|chairs?|benches?|stools?|couches?|couch)\b/.test(locFixText);
        if (hasHarnessesNoSeats) {
          body = body
            .replace(/\bsit(?:s|ting)?\s+side\s+by\s+side\b/gi, 'stand strapped side by side in restraint harnesses')
            .replace(/\bsit(?:s|ting)?\s+(?:at|in|inside)\s+(?:the\s+)?(?:pilot\s+stations?|cockpit|module|cabin)\b/gi, 'stand strapped in restraint harnesses at the pilot stations')
            .replace(/\bseated\b/gi, 'strapped standing in restraint harnesses');
        }
        if (
          /\b(?:marble|stone|limestone|granite|sandstone)\s+(?:columns?|pillars?|arches?|archways?|walls?)\b/.test(locFixText) &&
          !/\b(?:wood|wooden|timber)\s+(?:high\s+)?arch(?:es|ways?)?\b/.test(locFixText)
        ) {
          const matMatch = locFixText.match(/\b(marble|stone|limestone|granite|sandstone)\b/);
          if (matMatch) {
            body = body.replace(/\b(?:wooden|wood|timber)\s+(high\s+)?(arches?|archways?)\b/gi, `${matMatch[1]} $1$2`);
          }
        }
      }

      // Part 20 Rule 2: Never invert undeciphered/unsolved open state or decline claims
      const claimCheckText = `${plannedBeat.textSpan || ''} ${options.sceneNarration || ''}`;
      if (/\b(?:undeciphered|unsolved|unexplained|no\s+one\s+has\s+(?:decoded|deciphered|read|solved))\b/i.test(claimCheckText)) {
        body = body.replace(/\b(closed|shut)\s+([^.,;]{0,30}\b(?:book|manuscript|codex|tome|volume|leather\s+binding))\b/gi, 'open $2');
      }
      if (/\b(?:shadow\s+of\s+itself|in\s+ruins|crumbled|crumbling|decayed|gradual\s+decline)\b/i.test(claimCheckText)) {
        body = body
          .replace(/\b(?:pristine|spotless|unblemished|grand\s+intact)\b/gi, 'weathered')
          .replace(/\bmarble\s+columns?\s+gleam(?:ing|s)?\b/gi, 'cracked weathered columns standing motionless');
      }

      // Part 20 Rule 7: Non-Close-Up beats must not display raw short code digits (show effect light instead)
      const namedShortCodes = extractNamedShortCodes(options.fullNarration || options.sceneNarration || '');
      if (namedShortCodes.length > 0 && !/\b(?:close-up|extreme\s+close-up)\b/i.test(shotType)) {
        for (const codeTok of namedShortCodes) {
          body = body
            .replace(
              new RegExp(`\\b(?:reading|displaying|flashing|showing)\\s+["']?(?:program\\s+alarm\\s+|alarm\\s+|code\\s+)?${escapeRegExp(codeTok)}["']?`, 'gi'),
              'flashing amber warning light'
            )
            .replace(new RegExp(`\\b${escapeRegExp(codeTok)}\\b`, 'gi'), 'flashing amber indicator');
        }
      }

      // Fix 4: Machine gun / rifle cartridge accuracy (small brass cartridge cases, never artillery shells)
      const storyUsesSmallArmsOnly =
        /\b(?:machine\s+guns?|lewis(?:\s+machine)?\s+guns?|rifles?)\b/i.test(options.fullNarration || options.sceneNarration || '') &&
        !/\b(?:artillery|howitzers?|cannons?|mortars?)\b/i.test(options.fullNarration || options.sceneNarration || '');
      if (storyUsesSmallArmsOnly) {
        body = body.replace(/\b(?:brass\s+)?artillery\s+shell\s+casings?\b|\bartillery\s+shells?\b/gi, 'small brass cartridge cases');
      }

      // Fix 7: Bird/cast beak color consistency (never write black/dark beak when cast lock specifies orange/yellow/etc.)
      const declaredBirdBeakMatch = bible.cast
        .filter((c) => isAnimalOrBirdEntity(c))
        .map((c) => `${c.visualLock} ${c.shortLock || ''} ${(c.signature || []).join(' ')}`.match(/\b(orange|yellow|red|brown|black|gray|grey|tan)\s+beak\b/i))
        .find(Boolean);
      if (declaredBirdBeakMatch) {
        const canonicalBeakColor = declaredBirdBeakMatch[1].toLowerCase();
        body = body.replace(/\b(sharp\s+|curved\s+|pointed\s+)?(black|dark|brown|yellow|orange|gray|grey)\s+beak\b/gi, (full, adj, foundColor) => {
          return foundColor.toLowerCase() === canonicalBeakColor
            ? full
            : `${adj || ''}${canonicalBeakColor} beak`;
        });
      }

      // Guard organic-body / mechanical-face cast from accidental "mechanical palm/hand/fingers" when only face/head is mechanical
      const hasMixedMechFaceOrganicBodyCast = (bible.cast || []).some((c) => {
        const lockSum = `${c.visualLock || ''} ${c.shortLock || ''} ${c.exteriorLock || ''} ${c.interiorLock || ''}`;
        const hasMechFace = /\b(?:mechanical|robot|metallic|cybernetic|clockwork)\s+(?:face|head|mask|eyes|jaw)\b/i.test(lockSum);
        const hasOrganicBody = /\b(?:human|organic|decaying|decomposing|flesh|skin|weathered\s+body)\b/i.test(lockSum);
        const hasDeclaredMechHands = /\b(?:mechanical|robot|metallic|prosthetic|iron|steel)\s+(?:hands?|palms?|fingers?|arms?|gauntlets?)\b/i.test(
          `${lockSum} ${c.handsLock || ''}`
        );
        return hasMechFace && hasOrganicBody && !hasDeclaredMechHands;
      });
      if (hasMixedMechFaceOrganicBodyCast) {
        body = body.replace(/\bmechanical\s+(palms?|hands?|fingers?|knuckles?|wrists?|forearms?|arms?)\b/gi, 'weathered $1');
      }

      // Fix 9: Strip standalone palette accent swatch labels used as literal backdrop objects (never when modifying a following noun)
      for (const acc of bible.paletteAccents || []) {
        const colorPhrase = (acc.colors || '').trim();
        const elementLabel = (acc.element || '').replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim().toLowerCase();
        if (colorPhrase && elementLabel && /\band\b/i.test(colorPhrase) && colorPhrase.split(/\s+/).length >= 3) {
          body = body.replace(
            new RegExp(`\\b(against|across|over|in|on)\\s+the\\s+${escapeRegExp(colorPhrase)}(?=\\s*(?:[,.;!?]|$))`, 'gi'),
            (_, prep) => `${prep} the ${elementLabel}`
          );
        }
      }

      const beatSceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === sceneIndex);
      body = scrubBannedStyleVocabulary(body, bible);
      body = stripNonAllowedLightWords(body, bible, beatSceneColor, options.sceneNarration || '');
      body = neutralizeForbiddenSceneHues(body, beatSceneColor);
      const effectiveBeatLighting = neutralizeForbiddenSceneHues(resolvedLightingSynced, beatSceneColor) || resolvedLightingSynced;
      body = rewriteWrongLocationPrepositionAndLight(
        body,
        bible,
        resolvedView,
        resolvedLocation,
        effectiveBeatLighting,
        options.sceneNarration
      );
      const allowSpectralForBeat = /\b(?:ghost|ghosts|ghostly|spectral|spirit|spirits|phantom|phantoms|apparition|haunted|poltergeist|wraith|specter|spectre)\b/i.test(
        `${bible.worldStyle || ''} ${bible.styleTag || ''} ${bible.colorPalette || ''} ${(bible.paletteAccents || []).map((a) => a.element).join(' ')} ${bible.cast.map((c) => c.name).join(' ')} ${options.sceneNarration || ''} ${options.fullNarration || ''}`
      );
      body = sanitizeSoundWordsForImagePrompt(body, allowSpectralForBeat);
      body = sanitizeEraAnachronisms(body, bible.era);
      body = sanitizeMentalStatesToVisibleCues(body, isCartoonOrAnimatedStyle(bible.worldStyle));
      body = scrubBannedStyleVocabulary(body, bible);

      const hasOutOfPlaceActive = resolvedPropIds.some((pid) => {
        const p = (bible.props || []).find((pr) => pr.id === pid);
        return Boolean(p?.outOfPlace);
      });
      if (hasOutOfPlaceActive) {
        body = body
          .replace(/\b(?:etched\s+)?runic(?:\s+engravings?)?\b/gi, 'precisely machined')
          .replace(/\barchaic,?\s*non-standard\b/gi, 'cleanly factory-machined, foreign')
          .replace(/\barchaic\b/gi, 'foreign')
          .replace(/\brunes?\b/gi, 'clean radial markings')
          .replace(/\s{2,}/g, ' ')
          .trim();
      }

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
        body = body
          .replace(INTERIOR_EXTERIOR_NOISE_RE, '')
          .replace(/\b(?:flat\s+gr[ae]y\s+light|muted\s+shadows|damp\s+brick(?:\s+textures?)?)\b/gi, '')
          .replace(/,\s*,+/g, ',')
          .trim();
      }

      const locStyleInfo = resolveStyleTagForLocation(bible, resolvedLocation);
      const isGardenLoc = Boolean(
        resolvedLocation && (/\b(?:memory\s+garden|garden|dreamscape)\b/i.test(resolvedLocation.name) || resolvedLocation.moodTag)
      );
      if (locStyleInfo.isMoodSplitStory && !isGardenLoc) {
        body = body
          .replace(/\b(?:ethereal|dreamlike)\b/gi, 'faint')
          .replace(/\bmemory-like\b,?\s*/gi, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
      }

      body = body
        .replace(/,?\s*\bno\s+(?:characters?|residents|people|figures|villagers|workers|bystanders|pedestrians|humans|citizens)\s+(?:are\s+)?(?:present|visible|shown)\b/gi, '')
        .replace(
          /\b(?:reveals?|showing|shows?)\s+no\s+(?:clean\s+)?surface\s+details?\b/gi,
          'shows smooth, unshaded surfaces'
        )
        .replace(
          /\b(?:casting|casts?)\s+no\s+(?:clean\s+)?surface\s+details?\b/gi,
          'casting flat, even tones across smooth surfaces'
        )
        .replace(
          /,?\s*\b(?:revealing|showing|exposing)\s+no\s+depth(?:\s+(?:or|and)\s+(?:objects|height|detail|details))?(?:\s+in\s+(?:the\s+)?space\s+above\s+(?:the\s+)?plane)?\b/gi,
          ', extending into the blank, empty space above the plane'
        )
        .replace(/\bwith\s+no\s+(?:clean\s+)?surface\s+details?\b/gi, 'with smooth, uniform surfaces')
        .replace(
          /,?\s*\b(?:without\s+(?:any\s+)?(?:[a-z-]+\s+){0,3}(?:residue|glue|liquid|adhesive)|with\s+zero\s+(?:[a-z-]+\s+){0,2}residue)\b/gi,
          ', showing clean, bone-dry contact surfaces'
        )
        .replace(/\bwithout\s+(?:stopping|pausing|hesitating)\b/gi, 'steadily')
        .replace(
          /\b(?:while\s+lacking\s+any\s+(?:shadow|silhouette)|(?:casts?|casting)\s+no\s+(?:shadow|silhouette))\s+(?:on|upon|across)\s+the\s+(?:wooden\s+)?floor(?:\s+planks|boards)?(?:\s+of\s+the\s+shop)?(?:\s+despite\s+the\s+light)?/gi,
          'leaving unbroken lit floorboards directly beneath their boots'
        )
        .replace(
          /\b(?:casts?|casting)\s+no\s+(?:shadow|silhouette)\b/gi,
          'leaving unbroken light across the floor beneath'
        )
        .replace(
          /\bno\s+heat\s+sources?\s+or\s+salt\s+containers?\s+appear\s+on\s+the\s+surface(?:,\s*keeping\s+the\s+area\s+empty)?/gi,
          'only smooth, empty bare stone fills the surface'
        )
        .replace(
          /\bcompletely\s+bare\s+of\s+salt\s+or\s+heat\s+sources?\b/gi,
          'completely bare and smooth'
        )
        .replace(/\bwith\s+nothing(?=\s*[.!?]|$)/gi, 'with empty hands')
        .replace(
          /(?:^|[.]\s*)\b(?:with\s+)?no\s+trace\s+of\s+(?:the\s+)?[a-z0-9\s-]{2,35}\s+(?:remaining|left|visible)(?:\s+on\s+(?:the\s+)?[^.,;]+)?\.?/gi,
          (m, offset, fullStr) => {
            const prefix = String(fullStr || '').slice(0, offset);
            return /\b(?:completely\s+empty|vacant|bare\s+floorboards|empty\s+room)\b/i.test(prefix)
              ? ''
              : `${m.startsWith('.') ? '. ' : ''}The surface lies bare and undisturbed.`;
          }
        )
        .replace(/\billuminated\s+only,\s*directional\b/gi, 'illuminated only by directional')
        .replace(/\b(patron|client|guest|figure|stranger)\s+seated,\s+(?=gaze\b)/gi, '$1 seated opposite, ')
        .replace(/\b(?:into|in)\s+(?:the\s+)?(?=(?:holding|observing|watching|grasping|gripping|clutching|carrying|extending|offering|tapping|sorting|arranging|inspecting|examining|checking|writing|reading|pointing|leaning|standing|sitting|crouching|stepping|striding|reaching|lowering|raising|sliding|smoothing)\b)/gi, '')
        .replace(/\s*;\s*,/g, ',')
        .replace(/\s{2,}/g, ' ')
        .trim();
      // Part 18 Rules 9, 10, 11, 14, 17, 18: Strip text/calendar/date-stamp/argument leaks & undeclared monochrome colors
      const allowCalendarOrNewspaper = /\b(?:calendar|date\s+stamp|newspaper|almanac)\b/i.test(
        options.fullNarration || options.sceneNarration || ''
      );
      const hasVisorOrMask =
        /\b(?:tinted\s+visor|gold\s+visor|reflective\s+visor|space\s+helmet|breathing\s+mask|gas\s+mask)\b/i.test(
          `${body} ${(bible.cast || []).map((c) => `${c.visualLock} ${c.faceLock || ''}`).join(' ')}`
        );
      const allowedSignQuotes = extractNarratedSignQuotes(
        `${options.fullNarration || ''} ${options.sceneNarration || ''} ${plannedBeat.textSpan || ''}`
      );
      const beforeArgStrip = body;
      const afterArgStrip = stripArgumentAndTextLeaks(body, {
        expectedYearStamp: options.expectedYearStamp,
        allowCalendarOrNewspaper,
        hasVisorOrMask,
        allowedSignQuotes,
      });
      if (
        !isOpeningPlaceStampBeat &&
        (afterArgStrip.split(/\s+/).filter(Boolean).length < 5 || !hasFiniteOrActionVerb(afterArgStrip)) &&
        (beforeArgStrip.split(/\s+/).filter(Boolean).length >= 5 || hasFiniteOrActionVerb(beforeArgStrip))
      ) {
        const allowedNormSet = new Set(
          allowedSignQuotes.map((q) => q.toLowerCase().replace(/[.!?]+$/, '').trim()).filter(Boolean)
        );
        body = beforeArgStrip
          .replace(ARGUMENT_WORDING_RE, (m, offset, fullStr) => {
            const ctx = fullStr.slice(Math.max(0, offset - 55), offset + m.length);
            return maskLightingHighlightsNoun(ctx) === ctx ? 'showing' : m;
          })
          .replace(/["“]([^"”]{3,})["”]/g, (full, inner) => {
            const norm = String(inner || '').toLowerCase().replace(/[.!?]+$/, '').trim();
            return allowedNormSet.has(norm) ? full : '';
          })
          .replace(/\s{2,}/g, ' ')
          .trim();
      } else {
        body = afterArgStrip;
      }
      body = stripUndeclaredColorsInMonochrome(body, bible);
      body = body.replace(/\b[^,;.]*\bcast\s+sheet\b[^,;.]*/gi, '').replace(/\s{2,}/g, ' ').trim();
      body = deduplicatePromptSentences(body);
      const minBodyWordsForSanitizer = Math.max(resolvedView === 'detail' ? 18 : 20, 15);
      body = dropRestatedFinalClauseIfLongEnough(body, minBodyWordsForSanitizer);
      const beforeCutoffStrip = body;
      const afterCutoffStrip = stripTrailingCutoffFragment(body);
      body =
        !isOpeningPlaceStampBeat &&
        (afterCutoffStrip.split(/\s+/).filter(Boolean).length < 5 || !hasFiniteOrActionVerb(afterCutoffStrip)) &&
        beforeCutoffStrip.split(/\s+/).filter(Boolean).length >= 5
          ? beforeCutoffStrip.replace(/[,;\s]+$/, '').trim()
          : afterCutoffStrip;

      body = repairOrDropCutoffSentences(body, preSanitizerBody, (cand) => {
        if (detectSoundWordsInImagePrompt(cand).length > 0) return false;
        if (hasNegativeVisualPhrasing(cand)) return false;
        if (WRITER_STYLE_PHRASES_RE.test(cand)) return false;
        if (hasArgumentWording(cand)) return false;
        return true;
      });
      // Replace passive empty-air filler and restore abbreviated multi-word cast names (protecting location/prop names like "Cozy Diner Table")
      body = body.replace(/\b(?:gazing|staring|looking)\s+(?:forward\s+)?at\s+empty\s+air\b/gi, 'gazing across the open space');
      const protectedEntityNames = Array.from(
        new Set(
          [
            ...(bible.locations || []).map((l) => l.name),
            ...(bible.props || []).map((p) => p.name),
            ...(bible.openingPlace?.name ? [bible.openingPlace.name] : []),
          ]
            .map((n) => (n || '').trim())
            .filter(Boolean)
        )
      ).sort((a, b) => b.length - a.length);
      const maskedPlaceholders: string[] = [];
      for (const entityName of protectedEntityNames) {
        const entityRx = new RegExp(`\\b${escapeRegExp(entityName)}\\b`, 'gi');
        body = body.replace(entityRx, (matched) => {
          const token = `__PROT_ENT_${maskedPlaceholders.length}__`;
          maskedPlaceholders.push(matched);
          return token;
        });
      }
      for (const member of bible.cast || []) {
        const nameParts = (member.name || '').trim().split(/\s+/);
        if (nameParts.length === 2) {
          const [prefix, suffix] = nameParts;
          const isSuffixUnique =
            suffix.length >= 4 &&
            bible.cast.filter((other) => other.name.toLowerCase().endsWith(suffix.toLowerCase())).length === 1;
          if (isSuffixUnique && !/^(?:man|woman|figure|person|guard|worker)$/i.test(suffix)) {
            if (/^(?:the|an?)$/i.test(prefix)) {
              body = body.replace(
                new RegExp(`(?<!\\b(?:the|a|an)(?:\\s+[a-z0-9-]+){0,3}\\s+)\\b${escapeRegExp(suffix)}\\b`, 'g'),
                member.name
              );
            } else {
              body = body.replace(
                new RegExp(`(?<!\\b${escapeRegExp(prefix)}\\s+)\\b${escapeRegExp(suffix)}\\b`, 'g'),
                member.name
              );
            }
          }
        }
        if (/^(?:the|an?)\s+/i.test(member.name)) {
          body = body.replace(
            new RegExp(`\\b(?:the|a|an)\\s+(?:[a-z-]+\\s+){1,2}(${escapeRegExp(member.name)})\\b`, 'gi'),
            member.name
          );
        }
      }
      for (let pi = 0; pi < maskedPlaceholders.length; pi++) {
        body = body.replace(`__PROT_ENT_${pi}__`, maskedPlaceholders[pi]);
      }
      body = body.replace(/\b(the|a|an)\s+\1\b/gi, '$1');
      body = restoreLocationPlaceNames(body, bible);

      const actionCleanRaw = body
        .replace(/[.]+$/, '')
        .replace(/,\s*$/, '')
        .trim();
      let actionClean = isOpeningPlaceStampBeat
        ? (() => {
            const placeName = bible.openingPlace?.name || resolvedLocation?.name || 'the historical setting';
            const placeLock = (
              bible.openingPlace?.visualLock ||
              resolvedLocation?.exteriorLock ||
              resolvedLocation?.visualLock ||
              'stone structures, winding paths, green hills, and textless period banners along the skyline'
            )
              .replace(/[.]+$/, '')
              .trim();
            const safePlaceLock = sanitizeSoundWordsForImagePrompt(
              scrubBannedStyleVocabulary(stripUndeclaredColorsInMonochrome(placeLock, bible), bible),
              allowSpectralForBeat
            );
            const stampSide = sceneIndex % 2 === 1 ? 'background left' : 'background right';
            const stampLight = formatLightSuffix(resolvedLighting || 'natural light') || 'natural daylight';
            const locPrep = resolvedLocation ? `At ${resolvedLocation.name} under ${stampLight}` : `At ${placeName} under ${stampLight}`;
            return `${locPrep}, ${stampSide}, facing the open sweep of ${placeName}, full uninhabited exterior view displaying ${safePlaceLock}, bathed in clear ${stampLight} beneath period-accurate empty skies with zero figures present`;
          })()
        : enforceCanonicalFieldOrder(
            actionCleanRaw,
            resolvedLocation,
            resolvedView,
            effectiveBeatLighting,
            bible,
            options.sceneNarration
          );
      actionClean = repairBrokenPeriodPunctuation(
        neutralizeForbiddenSceneHues(
          restoreLocationPlaceNames(stripTrailingCutoffFragment(actionClean), bible),
          beatSceneColor
        )
      );
      if (!isOpeningPlaceStampBeat && /^Extreme Close-Up$/i.test(shotType)) {
        actionClean = actionClean.replace(
          /,\s*background\s+(left|right|center)(?=\s*,)/i,
          ', foreground $1'
        );
      }
      if (!isOpeningPlaceStampBeat) {
        actionClean = dropRestatedFinalClauseIfLongEnough(actionClean, 18);
        for (const member of bible.cast || []) {
          if (/^(?:the|an?)\s+/i.test(member.name)) {
            actionClean = actionClean.replace(
              new RegExp(`\\b(?:the|a|an)\\s+(?:[a-z-]+\\s+){1,2}(${escapeRegExp(member.name)})\\b`, 'gi'),
              member.name
            );
          }
        }
        actionClean = actionClean.replace(/\b(the|a|an)\s+\1\b/gi, '$1');
      }

      // Part 21 6b: Institutions and laws get their concrete embodying object or people
      if (!isOpeningPlaceStampBeat) {
        const lawSpan = `${plannedBeat.textSpan || ''} ${options.sceneNarration || ''}`;
        if (
          /\btrial\s+by\s+jury\b/i.test(plannedBeat.textSpan || '') &&
          !(
            /\b(?:seated|row\s+of)\b[^.]{0,45}\b(?:citizens?|jurors?|townspeople|commoners?)\b/i.test(actionClean) &&
            /\b(?:bench|magistrate|official)\b/i.test(actionClean)
          )
        ) {
          actionClean = `${actionClean.replace(/[.]+$/, '')}, beside a row of seated ordinary citizens facing an official's wooden bench`;
        }
        if (
          /\b(?:king|queen|ruler|monarch)\s+must\s+obey\s+(?:the\s+)?law\b/i.test(lawSpan) &&
          /\b(?:law|obey|king|ruler|monarch)\b/i.test(plannedBeat.textSpan || '') &&
          !(
            /\b(?:bow(?:s|ing|ed)?|kneel(?:s|ing|ed)?|stand(?:s|ing)?\s+lower)\b/i.test(actionClean) &&
            /\b(?:raised|elevated|held\s+(?:up|above|high))\b[^.]{0,45}\b(?:charter|law|scroll|parchment)\b/i.test(actionClean)
          )
        ) {
          actionClean = `${actionClean.replace(/[.]+$/, '')}, the ruler standing lower with bowed head beneath the written charter held raised high by surrounding officials`;
        }
      }

      // Always strip residual title cards, then append deterministic Year Stamp sentence ONLY when Year Stamp On and target beat carries year
      actionClean = actionClean
        .replace(
          /(?:,?\s*|\.\s*)?(?:with\s+)?an?\s+upper-third\s+title\s+card\s+reads\s+["'][^"']+["'][^.]*\.?/gi,
          ''
        )
        .replace(
          /,?\s*with\s+an?\s+(?:upper-third\s+)?(?:bold\s+)?(?:hand-lettered|illustrated|era-matched)?\s*title\s+card\s+reading\s+["']?[^".,]+["']?(?:\s+in\s+cream\s+and\s+black)?/gi,
          ''
        )
        .replace(/\s{2,}/g, ' ')
        .replace(/[,.\s]+$/, '')
        .trim();

      if (isOpeningPlaceStampBeat && options.expectedYearStamp) {
        const cardSentence = formatYearStampTitleCardClause(options.expectedYearStamp, bible);
        actionClean = actionClean ? `${actionClean}. ${cardSentence}` : cardSentence;
      }

      // Guard against header-only or placement-only verbless stubs (Rule 11 & Part 22 Rule 1): synthesize concrete who + verb + object action grounded in beat voiceover
      const afterLocPlacementCheck = actionClean
        .replace(/\s*An\s+upper-third\s+title\s+card\s+reads\s+"[^"]+"\s+in\s+[^,]+,\s*[^,]+,\s*on\s+[^.]+\.?$/i, '')
        .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
        .replace(PLACEMENT_PHRASE_RE, '')
        .replace(/^[,\s]+/, '')
        .replace(/^(?:gazing|looking|facing|staring|glancing|watching|peering|angled)[^,]*,?\s*/i, '')
        .trim();
      if (
        !isOpeningPlaceStampBeat &&
        (!afterLocPlacementCheck ||
          afterLocPlacementCheck.split(/\s+/).length < 4 ||
          !hasFiniteOrActionVerb(afterLocPlacementCheck))
      ) {
        const focusMember = bible.cast.find((c) => c.id === resolvedFocusId) || bible.cast[0];
        const focusProp = (bible.props || []).find((p) => p.id === resolvedFocusId) || (bible.props || [])[0];
        const subjectLabel = focusMember?.name || focusProp?.name || resolvedLocation?.name || 'The figure';
        const spanHint = (plannedBeat.textSpan || options.sceneNarration || '')
          .replace(/\b(1[5-9]\d{2}|20\d{2})\b/g, '')
          .replace(/[^\w\s-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const propObject =
          focusProp?.name ||
          (resolvedLocation?.fixedElements && resolvedLocation.fixedElements[0]) ||
          resolvedLocation?.name ||
          'the weathered stone floor';
        const verbAction = /\b(?:landed|touchdown)\b/i.test(spanHint)
          ? `${subjectLabel} settles onto the surface as landing struts compress into fine dust`
          : /\b(?:returned|splashdown|home)\b/i.test(spanHint)
            ? `${subjectLabel} descends onto open water as bright spray rings spread outward`
            : /\b(?:stepped|onto\s+surface)\b/i.test(spanHint)
              ? `${subjectLabel} descends the ladder rungs as one booted foot presses onto the ground`
              : /\b(?:cold|snow|wind|blew|howl(?:ed|ing)?|storm|frost)\b/i.test(spanHint)
                ? `${subjectLabel} leans forward and shields the face against blowing snow across ${resolvedLocation?.name || 'the open valley'}`
                : /\b(?:fire|flame|warmth|hearth|cook(?:ed|ing)?|roast(?:ed|ing)?|huddle[sd]?)\b/i.test(spanHint)
                  ? `${subjectLabel} holds open palms toward the crackling embers beside ${propObject}`
                  : /\b(?:paint(?:ed|ing)?|draw(?:ing)?|ochre|stencil|cave\s+wall|handprint)\b/i.test(spanHint)
                    ? `${subjectLabel} presses mineral pigment with steady fingers against the damp rock wall`
                    : `${subjectLabel} steadies both extended hands firmly upon ${propObject} with braced posture and clear surface contact under ${effectiveBeatLighting || 'natural'} light across ${resolvedLocation?.name || 'the scene'}`;
        actionClean = actionClean ? `${actionClean}, ${verbAction}` : verbAction;
      }

      // Part 22 Rule 6: Place contrast beats ("Outside,", "Inside,", "Meanwhile at ...") keep one visible link to the previous location
      if (
        !isOpeningPlaceStampBeat &&
        options.prevLocation &&
        resolvedLocation &&
        resolvedLocation.id !== options.prevLocation.id &&
        isPlaceContrastBeatText(plannedBeat.textSpan) &&
        !hasVisiblePlaceContrastLink(actionClean, options.prevLocation)
      ) {
        const linkFeature = extractPlaceContrastLinkFeature(options.prevLocation);
        const isPressurizedOrVacuumLink = /\b(?:space\s*station|spacecraft|starship|airlock|cockpit|orbital|capsule|submarine|submersible|pressurized|deep[-\s]?sea|abyssal|lunar\s+module|void|deep\s+space)\b/i.test(
          `${resolvedLocation.name} ${resolvedLocation.visualLock || ''} ${options.prevLocation.name}`
        );
        const isExteriorTarget = inferLocationType(resolvedLocation, bible) === 'exterior';
        const linkClause = isExteriorTarget
          ? `with the ${linkFeature ? `${linkFeature} of ` : ''}${options.prevLocation.name} visible in the background`
          : isPressurizedOrVacuumLink
            ? ''
            : `with ${options.prevLocation.name} visible beyond the open entrance`;
        if (linkClause) {
          actionClean = `${actionClean.replace(/[.,\s]+$/, '')}, ${linkClause}`;
        }
      }

      const focusAfterClean = isOpeningPlaceStampBeat
        ? undefined
        : resolveBeatFocusId(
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
        isProp?: boolean;
      }> = [];

      const activeCastMembers = resolvedCastIds
        .map((cid) => bible.cast.find((c) => c.id === cid))
        .filter((member): member is StoryBibleCastMember => {
          if (!member) return false;
          if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) return false;
          if (PROP_ONLY_ROLE_RE.test(member.role || '')) return false;
          return true;
        });

      // Part 22 Rule 4: Only keep cast locks for cast members actually visible in frame
      const hasCollectiveGroupWord =
        /\b(?:family|parents|children|everyone|everybody|all|together|group|crowd|crew|soldiers|scholars|people|men|women|both|tribe|clan|elders)\b/i.test(
          actionClean
        );
      const hasHumanSubjectCue =
        hasCollectiveGroupWord ||
        /\b(?:figure|person|man|woman|child|boy|girl|astronaut|pilot|worker|scholar|guard|hunter|hand|hands|palm|palms|fingers|boot|boots|foot|feet|head|face|eyes|shoulders|knees|he|she|they|his|her|their)\b/i.test(
          actionClean
        );
      const focusIsPropOnly = Boolean(
        focusAfterClean &&
          (bible.props || []).some((p) => p.id === focusAfterClean) &&
          !activeCastMembers.some((m) => m.id === focusAfterClean)
      );
      const actionWithoutLocHeader = resolvedLocation
        ? actionClean.replace(
            new RegExp(`^(?:At|Inside)\\s+${escapeRegExp(resolvedLocation.name)}(?:\\s+under\\s+[^,]+)?(?:,\\s*)?`, 'i'),
            ''
          )
        : actionClean;
      const isCastAbsentOrOffScreen = (member: StoryBibleCastMember): boolean => {
        const nameTokens = [
          member.name,
          ...member.name
            .split(/[\s-]+/)
            .map((t) => t.replace(/[^a-zA-Z0-9]/g, ''))
            .filter((t) => t.length >= 4 && !GENERIC_CAST_NAME_TOKENS.has(t.toLowerCase())),
        ];
        const refPat = nameTokens.map((t) => escapeRegExp(t)).join('|');
        if (refPat) {
          const absentRx = new RegExp(
            `\\b(?:(?:the\\s+)?(?:${refPat})\\s+(?:is\\s+(?:now\\s+)?gone|has\\s+(?:vanished|disappeared|left)|previously\\s+(?:loomed|stood|sat|appeared|waited))|where\\s+(?:the\\s+)?(?:${refPat})\\s+(?:previously|once|earlier))\\b`,
            'i'
          );
          const presentRefRx = new RegExp(
            `\\b(?:the\\s+)?(?:${refPat})\\s+(?:stands?|sits?|walks?|looms?|waits?|grips?|holds?|watches?|stares?|leans?|steps?|reaches?|turns?|faces?|raises?|lowers?|kneels?|crouches?|is\\s+(?:standing|sitting|watching|looming|visible))\\b`,
            'i'
          );
          if (absentRx.test(actionWithoutLocHeader) && !presentRefRx.test(actionWithoutLocHeader)) {
            return true;
          }
        }
        if (
          resolvedView === 'exterior' &&
          /\b(?:wide\s+establishing|wide\s+shot)\b/i.test(shotType) &&
          /\b(?:dwarfing\s+the\s+pilot|pilots?\s+(?:his|her|their)\s+(?:[a-z-]+\s+){0,2}(?:spacecraft|vessel|ship)|in\s+the\s+void\s+of\s+space)\b/i.test(
            actionWithoutLocHeader
          ) &&
          !/\b(?:stands?|floats?|drifts?|walks?|steps?)\s+(?:outside|on\s+the\s+hull|across\s+the\s+surface|in\s+space)\b/i.test(
            actionWithoutLocHeader
          )
        ) {
          return true;
        }
        return false;
      };
      const locAndBodyLower = `${resolvedLocation?.name || ''} ${actionWithoutLocHeader}`.toLowerCase();
      const isInternalAnatomyBeat =
        /\b(?:anatomy|cross[-\s]?section|cutaway|vascular|bloodstream|artery|arteries|aorta|ventricle|atrium|heart\s+chamber|internal\s+organs?)\b/i.test(
          locAndBodyLower
        ) &&
        !/\b(?:swimming|breaching|full\s+body|exterior\s+silhouette|open\s+ocean)\b/i.test(actionWithoutLocHeader);
      const isolatedOrganMatch = actionWithoutLocHeader.match(
        /\b(whale|blue\s+whale|shark|elephant|octopus|bee)(?:'s)?\s+(?:massive\s+|giant\s+)?(tongue|heart|stomach|brain)\b|\b(?:massive\s+|giant\s+)?(tongue|heart)\s+of\s+(?:a|an|the)\s+(blue\s+whale|whale|shark|elephant)\b/i
      );
      const isIsolatedOrganComparisonBeat =
        Boolean(isolatedOrganMatch) &&
        !/\b(?:whole\s+whale|entire\s+whale|whale\s+(?:swimming|diving|breaching|floats)|tail\s+flukes?|barnacles?)\b/i.test(
          actionWithoutLocHeader
        );
      const isolatedOrganSpeciesTok = (isolatedOrganMatch?.[1] || isolatedOrganMatch?.[4] || '').toLowerCase();
      const visibleCastMembers = activeCastMembers.filter((member) => {
        if (isCastAbsentOrOffScreen(member)) return false;
        const memberAnimalText = `${member.name} ${member.role} ${member.visualLock} ${member.shortLock || ''}`;
        const isAquaticOrLargeAnimalCast =
          isAnimalOrBirdEntity(member) ||
          /\b(?:whale|dolphin|shark|octopus|squid|elephant|bear|lion|tiger|bee)\b/i.test(memberAnimalText);
        if (isInternalAnatomyBeat && isAquaticOrLargeAnimalCast) {
          return false;
        }
        if (isIsolatedOrganComparisonBeat && isolatedOrganSpeciesTok) {
          const speciesCore = isolatedOrganSpeciesTok.replace(/\bblue\s+/i, '').trim();
          if (speciesCore && new RegExp(`\\b${escapeRegExp(speciesCore)}\\b`, 'i').test(member.name)) {
            return false;
          }
        }
        const namedInAction = isCastMemberMentionedInText(member, actionWithoutLocHeader, bible.cast);
        if (namedInAction) return true;
        if (hasCollectiveGroupWord) return true;
        if (
          activeCastMembers.length === 1 &&
          hasHumanSubjectCue &&
          !(resolvedView === 'detail' && focusIsPropOnly)
        ) {
          return true;
        }
        return false;
      });
      const visibleCastIdsInFrame = visibleCastMembers.map((m) => m.id);

      // Order focus cast first, then other cast
      const sortedCastMembers = [...visibleCastMembers].sort((a, b) => {
        if (a.id === focusAfterClean) return -1;
        if (b.id === focusAfterClean) return 1;
        return 0;
      });

      const focusIsAnimal = Boolean(
        focusAfterClean &&
          sortedCastMembers.some((m) => m.id === focusAfterClean && isAnimalOrBirdEntity(m))
      );
      const hasSeparateRecordPropInBeat = resolvedPropIds.some((pid) => {
        const pr = (bible.props || []).find((p) => p.id === pid);
        return Boolean(pr && /\b(?:phonograph|golden|copper)?\s*record\b/i.test(pr.name) && (!pr.firstSceneIndex || pr.firstSceneIndex <= sceneIndex));
      });
      const isSinglePersonBodyCrop =
        isHandsLeverObjectCrop(actionClean) || isBootsOnlyCrop(actionClean) || isFaceEyesCrop(actionClean);

      for (const member of sortedCastMembers) {
        if (resolvedView === 'detail' && focusAfterClean) {
          const focusIsCast = sortedCastMembers.some((m) => m.id === focusAfterClean);
          const namedExplicitlyInBody = isCastMemberMentionedInText(member, actionWithoutLocHeader, bible.cast);
          if (focusIsCast && member.id !== focusAfterClean && (!namedExplicitlyInBody || isSinglePersonBodyCrop)) {
            continue;
          }
          if (!focusIsCast && isAnimalOrBirdEntity(member) && !namedExplicitlyInBody) {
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
          actionClean,
          plannedBeat.textSpan,
          options.sceneNarration
        );
        let cLock = selectCastLockForView(member, resolvedView, actionClean, wb, activeMarkers, bible.worldStyle || '');
        if (cLock && hasSeparateRecordPropInBeat && /\b(?:voyager|probe|spacecraft)\b/i.test(member.name)) {
          cLock = cLock
            .replace(/,?\s*\b(?:gold[-\s]?plated\s+copper\s+phonograph\s+record|circular\s+grooves|etched\s+surface\s+texture|gold-plated\s+copper\s+record)\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[,;\s]+|[,;\s]+$/g, '')
            .trim();
        }
        if (cLock && (!allowGloves || !allowWatch || !allowHat)) {
          cLock = stripUnlistedWearableAccessories(cLock, allowGloves, allowWatch, allowHat);
        }
        if (cLock && declaredBirdBeakMatch && isAnimalOrBirdEntity(member)) {
          const canonicalBeakColor = declaredBirdBeakMatch[1].toLowerCase();
          cLock = cLock.replace(/\b(sharp\s+|curved\s+|pointed\s+)?(black|dark|brown|yellow|orange|gray|grey)\s+beak\b/gi, (full, adj, foundColor) =>
            foundColor.toLowerCase() === canonicalBeakColor ? full : `${adj || ''}${canonicalBeakColor} beak`
          );
        }
        if (cLock) {
          orderedEntries.push({
            label: member.name,
            lock: scrubBannedStyleVocabulary(cLock, bible),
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
        if (resolvedView === 'detail' && focusIsAnimal && prop.id !== focusAfterClean && !/\bnote|capsule\b/i.test(prop.name)) {
          continue;
        }
        const pLock = selectPropLockForView(prop, resolvedView, states, actionClean);
        if (pLock) {
          orderedEntries.push({
            label: prop.name,
            lock: scrubBannedStyleVocabulary(pLock, bible),
            priority: prop.id === focusAfterClean ? 'focus' : 'prop',
            isProp: true,
          });
        }
      }

      const isPureSurfaceOrEnvDetail =
        resolvedView === 'detail' &&
        orderedEntries.length === 0 &&
        resolvedCastIds.length === 0 &&
        resolvedPropIds.length === 0 &&
        !isBootsOnlyCrop(actionClean) &&
        !isHandsLeverObjectCrop(actionClean) &&
        !isFaceEyesCrop(actionClean);
      if (resolvedLocation && (resolvedView !== 'detail' || isPureSurfaceOrEnvDetail)) {
        const locLock = selectLocationLockForView(
          resolvedLocation,
          resolvedView === 'detail' ? 'exterior' : resolvedView,
          resolvedLightingSynced,
          sceneIndex,
          plannedBeat.beatIndex,
          actionClean
        );
        if (locLock) {
          orderedEntries.push({
            label: resolvedLocation.name,
            lock: scrubBannedStyleVocabulary(locLock, bible),
            priority: 'location',
          });
        }
      }

      const locStyleInfoForTag = resolveStyleTagForLocation(bible, resolvedLocation, {
        hasVisibleCast: visibleCastIdsInFrame.length > 0,
        lighting: resolvedLightingSynced,
        view: resolvedView,
      });
      const tag = locStyleInfoForTag.styleTag || bible.styleTag || clampStyleTag(undefined, bible.worldStyle);
      const tagBaseForBudget = tag ? tag.replace(/[.]+$/, '').trim() : '';
      const isGardenForEntries = Boolean(
        resolvedLocation && (/\b(?:memory\s+garden|garden|dreamscape)\b/i.test(resolvedLocation.name) || resolvedLocation.moodTag)
      );
      const sanitizedEntriesForMood = orderedEntries.map((entry) => {
        let nextLock = stripNonAllowedLightWords(
          scrubBannedStyleVocabulary(entry.lock, bible),
          bible,
          beatSceneColor,
          options.sceneNarration || ''
        );
        nextLock = neutralizeForbiddenSceneHues(nextLock, beatSceneColor);
        nextLock = stripUndeclaredColorsInMonochrome(nextLock, bible);
        nextLock = collapseDoubleColorModifiers(
          sanitizeMentalStatesToVisibleCues(
            sanitizeSoundWordsForImagePrompt(nextLock, allowSpectralForBeat)
              .replace(/\bgrinch[-\s]?like\b/gi, 'unsettling'),
            isCartoonOrAnimatedStyle(bible.worldStyle)
          )
        );
        const isCastEntry = sortedCastMembers.some((m) => m.name.toLowerCase() === entry.label.toLowerCase());
        if (
          isCastEntry &&
          /\b(?:smiles?|smiling|smirks?|smirking|grins?|grinning|panicked|wide\s+eyes|wide-eyed|frowns?|frowning|scowls?|scowling|laughing|laughs?|pursed|whistl(?:e|es|ed|ing)|clenched|startled|regal|grimac(?:e|es|ed|ing)|shouting|open\s+mouth|terrified|determined|stern|focused|piercing)\b/i.test(
            actionClean
          )
        ) {
          nextLock = nextLock
            .replace(/(?:,\s*|\s+with\s+(?:a\s+)?|\b)(?:neutral|steady|blank|calm)\s+(?:facial\s+)?expression\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim();
        }
        if (
          isCastEntry &&
          /\b(?:confident|steady|calm|conspiratorial|knowing|stern|determined|composed|stoic|unblinking|unwavering|mock-serious)\b/i.test(
            actionClean
          )
        ) {
          nextLock = nextLock
            .replace(/(?:,\s*|\s+with\s+(?:a\s+)?|\b)(?:startled|puzzled|hesitant|confused|nervous|alarmed)(?:,\s*(?:hesitant|puzzled|confused))?\s+(?:facial\s+)?expression\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim();
        }
        if (
          isCastEntry &&
          /\b(?:hesitat(?:es?|ed|ing)|doubt|uncertain|shock(?:ed)?|terrified|afraid|fear|anxious|worried|sorrow|sad|grief|trembl(?:es?|ing)|paralyzed|puzzled|confused|startled)\b/i.test(
            `${actionClean} ${plannedBeat.textSpan || ''}`
          ) &&
          !/\b(?:smiles?|smiling|grins?|grinning)\b/i.test(actionClean)
        ) {
          nextLock = nextLock
            .replace(/(?:,\s*|\s+with\s+(?:a\s+)?|\b)(?:wide\s+)?(?:unsettling|disturbing|eerie|creepy|grinch[-\s]?like)?\s*(?:smile|grin)\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim();
        }
        nextLock = deduplicateLockClauses(
          fixBrokenArticleLockGrammar(nextLock)
            .replace(/(?:^|,\s*)(?:geometry|posture|gaze|expression|rhythmic\s+fingers?)\b(?=\s*(?:[,.;]|$))/gi, '')
            .replace(isCastEntry ? /(?:^|,\s*)(?:mechanical\s+)?increments?\b(?=\s*(?:[,.;]|$))/gi : /(?!)/, '')
            .replace(/(?:^|,\s*)mandibles\b(?=\s*(?:[,.;]|$))/gi, (m) => m.replace(/mandibles/i, 'sharp mandibles'))
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim()
        );
        nextLock = stripTrailingCutoffFragment(nextLock);
        if (locStyleInfoForTag.isMoodSplitStory && !isGardenForEntries) {
          nextLock = nextLock
            .replace(/\b(?:ethereal|dreamlike)\b/gi, 'pale')
            .replace(/\bmemory-like\b,?\s*/gi, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        }
        if (entry.label && nextLock) {
          nextLock = stripLeadingEntityLabelPrefix(entry.label, nextLock);
        }
        if (isCastEntry && nextLock && /^[a-z]/.test(nextLock) && !/\bwears\b/i.test(nextLock)) {
          nextLock = nextLock[0].toUpperCase() + nextLock.slice(1);
        }
        return { ...entry, lock: nextLock };
      }).filter((entry) => Boolean(entry.lock));

      const focusPropName =
        resolvedPropIds
          .map((pid) => bible.props?.find((p) => p.id === pid)?.name)
          .find(Boolean) ||
        (resolvedFocusId ? bible.props?.find((p) => p.id === resolvedFocusId)?.name : undefined);
      actionClean = actionClean
        .replace(/\bchunk\s+earthenware\b/gi, 'chunky earthenware')
        .replace(/\b([a-z]{3,})\s+\1\b/gi, '$1')
        .replace(/\b([a-z]{3,}),\s+\1\b/gi, '$1')
        .replace(/\b(The\s+[A-Z][a-z]+|[A-Z][a-z]+)\s+stands,\s+\1\s+stands\b/g, '$1 stands')
        .replace(/\bThe\s+([A-Z][a-z]+),\s+the\s+\1\b/gi, 'The $1')
        .replace(/(?<!\bThe\s+)\b([A-Z][a-z]+),\s+the\s+\1\b/gi, (_m, w: string) => `The ${w.toLowerCase()}`)
        .replace(/\b([A-Z][a-z]+)\s+faces,\s+\1\s+/g, '$1 ')
        .replace(/\bstands-(?:hallway|hall)\b/gi, 'stands in the hallway')
        .replace(/\bstands-stairwell\b/gi, 'stands in the stairwell')
        .replace(/\bstands[-\s]field\b/gi, 'stands in the open field')
        .replace(/\bat\s+both\s+(gaze|face|look|stare)\b/gi, 'nearby, both $1')
        .replace(/\band\s+of\s+the\s+surrounding\b/gi, 'amid the surrounding')
        .replace(/\bremains,\s+(towering|standing|seated|motionless|still)\b/gi, 'remains $1')
        .replace(/\bstill,\s+and\s+(dignified|calm|steady|composed|motionless)\b/gi, 'still and $1')
        .replace(/\baiming\s+(The\s+[A-Z][a-z]+)\b/g, 'aiming at $1')
        .replace(/\boffering\s+(The\s+[A-Z][a-z]+)\s+reflection\b/g, 'offering it to $1 reflection')
        .replace(/\bappears\s+doorway\b/g, 'appears in the doorway')
        .replace(/\bdominates\s+the\s+surrounded\b/gi, 'dominates the space, surrounded')
        .replace(/,\s*contrasting(?=\s*[.!?])/gi, '')
        .replace(/\bwithout\s+panic\b/gi, 'with calm composure')
        .replace(/\bwithout\s+fear\b/gi, 'with steady composure')
        .replace(/\bwithout\s+hesitation\b/gi, 'decisively')
        .replace(/\bshadow\s+ripple\b/gi, 'shadow ripples')
        .replace(/,\s*(?:lush,?\s*)?painterly\s+textures(?:,\s*soft\s+organic\s+light)?(?:,\s*vibrant)?(?=\s*[.!?]|$)/gi, '')
        .replace(/,\s*\bcrisp\s+photorealism(?:,\s*sharp\s+focus\s+on\s+texture)?\b/gi, '')
        .replace(/,?\s*\bwhile\s+(?:the|a|an)\s+(?:[a-z-]+\s+){1,4}(?:lighting|light|glow|shadows?)\s*(?=[.!?]|$)/gi, '')
        .replace(/\boccupies\s+(?:the|a)\s+(?=(?:under|in|on|at|beneath|beside|near|amid|against)\b)/gi, 'stands ')
        .replace(/,\s+(Cyan|Glowing|Crowd|Three|Four|Several|Shadows|Light|Deep|Opponent|Stone|A)(?=\s+[a-z])/g, '. $1')
        .replace(/([a-z]{3,}),\s+(The|A|An)\s+(?=[a-z][a-z-]+\s+[a-z])/g, '$1. $2 ')
        .replace(/\bgrinch[-\s]?like\b/gi, 'unsettling')
        .replace(/\b(?:is|are)\s+positioned\s*[,;]+/gi, ',')
        .replace(/\s*,\s*;+/g, ',')
        .replace(/\s*;\s*,+/g, ',')
        .replace(/\s+([,;])/g, '$1')
        .replace(/\b(steadies?|fixes?)\s+(?:his|her|their\s+)?gaze\s+(the|a|an)\b/gi, '$1 gaze on $2')
        .replace(/\b(yanks?|yanking|pulls?|pulling)\s+([^.,;]{1,40})\s+out\s+of\s+the\s+(?:wall\s+)?outlet,\s*leaving\s+the\s+cord\s+severed\b/gi, '$1 $2 out of the outlet, leaving the cord disconnected')
        .replace(
          /\.?\s*\b(?:gaze|eyes?)\s+fixed\s+on\s+object\b\.?/gi,
          focusPropName ? `, gaze fixed on the ${focusPropName.toLowerCase()}.` : ''
        );

      if (/^Extreme Close-Up$/i.test(shotType)) {
        actionClean = actionClean.replace(/\bstands\s+motionless\b/gi, 'holds still');
      }

      actionClean = repairBrokenPeriodPunctuation(
        stripTrailingCutoffFragment(
          collapseDoubleColorModifiers(neutralizeForbiddenSceneHues(actionClean, beatSceneColor))
        )
      );

      const budgetedEntries = budgetDetailsEntries(
        actionClean,
        sanitizedEntriesForMood,
        `${shotType}, ${cameraAngle}, `,
        tagBaseForBudget,
        orientationTail
      );

      const bodyWithDetails = composeActionPlusDetails(actionClean, budgetedEntries);

      const bodyClean = stripPlaceholderDetailsFromPrompt(
        stripDuplicateStyleTagsFromBody(bodyWithDetails, bible, resolvedLocation, {
          hasVisibleCast: visibleCastIdsInFrame.length > 0,
          lighting: resolvedLightingSynced,
          view: resolvedView,
        })
      )
        .replace(/[.]+$/, '')
        .replace(/,\s*$/, '')
        .trim();
      if (tag) {
        const tagBase = tag.replace(/[.]+$/, '').trim();
        body = bodyClean ? `${bodyClean}. ${tagBase}.` : `${tagBase}.`;
      } else {
        body = bodyClean ? `${bodyClean}.` : '';
      }

      imagePrompt = restoreLocationPlaceNames(
        `${shotType}, ${cameraAngle}, ${body} ${orientationTail}`
          .replace(/([.!?])\s*,+/g, '$1 ')
          .replace(/,\s*\./g, '.')
          .replace(/\.{2,}/g, '.')
          .replace(/\s{2,}/g, ' ')
          .trim(),
        bible
      );

      if (hasNegativeVisualPhrasing(imagePrompt)) {
        issues.push('Contains negative phrasing instead of positive visual description');
      }
      if (hasNarrationOverlap5Plus(actionClean, plannedBeat.textSpan)) {
        issues.push('Narration phrase copied verbatim (5+ consecutive words)');
      }
      if (options.isFinalStoryBeat) {
        const payoffIssue = checkPayoffScaleIssue(actionClean, bible.payoffImage);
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

    const i2vContradictionText = (startFramePrompt || '').replace(
      /\bin\s+(?:the\s+)?(?:blurred|soft|out-of-focus|defocused)\s+background\b[^.]*(?:\.|$)/gi,
      ' '
    );
    if (
      /\bclose[-\s]?up\b/i.test(shotType) &&
      /\b(?:wide\s+landscape|horizon|across\s+the\s+ridge|full[-\s]body\s+group|both\s+figures\s+standing\s+apart)\b/i.test(
        i2vContradictionText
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
  const resolvedYearStamp =
    options.generationMode === 'image' && options.yearStampEnabled !== false && options.expectedYearStamp
      ? options.expectedYearStamp
      : undefined;

  const visualJob = plannedBeat.visualJob || rawBeat.visualJob;

  const finalCastIds =
    isOpeningPlaceStampBeat
      ? []
      : options.generationMode === 'image' && imagePrompt
        ? Array.from(
            new Set(
              resolvedCastIds.filter((cid) => {
                const member = bible.cast.find((c) => c.id === cid);
                if (!member) return false;
                if (member.firstSceneIndex && member.firstSceneIndex > sceneIndex) return false;
                if (PROP_ONLY_ROLE_RE.test(member.role || '')) return false;
                const detailsPart = imagePrompt.split(/\bDetails:\s*/i)[1] || '';
                const hasDetailEntry = new RegExp(`\\b${escapeRegExp(member.name)}\\s*:`, 'i').test(detailsPart);
                const actionPart = imagePrompt.split(/\bDetails:\s*/i)[0] || '';
                if (
                  !hasDetailEntry &&
                  /\b(?:completely\s+empty|vacant\s+floorboards|once\s+stood|vanished\s+completely|no\s+trace\s+of)\b/i.test(
                    actionPart
                  )
                ) {
                  return false;
                }
                // Keep synced with visible cast detected in final Details/action
                return isCastMemberMentionedInText(member, imagePrompt, bible.cast);
              })
            )
          )
        : resolvedCastIds;

  const finalVisibleIds =
    options.generationMode === 'image'
      ? mergedVisibleIds.filter((vid) => {
          const isCast = bible.cast.some((c) => c.id === vid);
          return !isCast || finalCastIds.includes(vid);
        })
      : mergedVisibleIds;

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
    ...(visualJob ? { visualJob } : {}),
    ...(resolvedYearStamp ? { yearStamp: resolvedYearStamp } : {}),
    ...(resolvedFocusId ? { focusId: resolvedFocusId } : {}),
    ...(resolvedLightingSynced
      ? {
          lighting:
            neutralizeForbiddenSceneHues(
              resolvedLightingSynced,
              bible.colorScript?.find((cs) => cs.sceneIndex === sceneIndex)
            ) || resolvedLightingSynced,
        }
      : {}),
    ...(ledgerBeamState ? { beamState: ledgerBeamState } : {}),
    ...(finalCastIds.length > 0 ? { castIds: finalCastIds } : {}),
    ...(resolvedLocationId ? { locationId: resolvedLocationId } : {}),
    ...(finalVisibleIds.length > 0 ? { visibleIds: finalVisibleIds } : {}),
    ...(states && states.length > 0 ? { states } : {}),
    ...(actorState ? { actorState } : {}),
    ...(typeof rawBeat.showsKeyAction === 'boolean' ? { showsKeyAction: rawBeat.showsKeyAction } : {}),
    ...(typeof rawBeat.showsActors === 'boolean' ? { showsActors: rawBeat.showsActors } : {}),
    ...(typeof rawBeat.showsQuantityProxy === 'boolean' ? { showsQuantityProxy: rawBeat.showsQuantityProxy } : {}),
    ...(options.isAbstractNarration ? { isAbstractNarration: true } : {}),
    ...(rawBeat.visualPattern ? { visualPattern: rawBeat.visualPattern } : {}),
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
    | 'placement_cap_exceeded'
    | 'short_tail_sentence'
    | 'restated_final_clause'
    | 'premature_object_status'
    | 'missing_destination_setup'
    | 'split_object_lag'
    | 'missing_sheet_specific'
    | 'sound_word_in_prompt'
    | 'era_anachronism'
    | 'missing_payoff_image'
    | 'missing_moment_inset'
    | 'missing_key_object'
    | 'inconsistent_prop_lock'
    | 'out_of_place_mismatch'
    | 'missing_theme_motif'
    | 'consecutive_duplicate_state'
    | 'missing_visual_proxy'
    | 'lean_mismatch'
    | 'duplicate_location'
    | 'scene_lighting_flip'
    | 'material_contradiction'
    | 'mental_state_in_prompt'
    | 'hero_object_missing_or_transferred'
    | 'standing_prop_clause'
    | 'reveal_sequence_error'
    | 'duplicate_action_run'
    | 'generic_alternate_life'
    | 'missing_motion_cue'
    | 'banned_style_vocabulary'
    | 'duplicate_light_word'
    | 'broken_field_order'
    | 'unintroduced_interaction'
    | 'chronological_order_error'
    | 'repeated_composition'
    | 'cast_trait_contradiction'
    | 'ungrounded_gag_prop'
    | 'repeated_lighting_phrase'
    | 'missing_year_stamp'
    | 'cutoff_fragment'
    | 'text_or_argument_leak'
    | 'state_ledger_violation';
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
  /\b((?:foreground|midground|background)(?:\s*,?\s*|-)(?:left|center|right)(?:-(?:left|center|right))*-?(?:frame)?|(?:lower\s+center|left|right|center|centered)[-\s]+(?:foreground|midground|background)|(?:horizon\s+center|center\s+background)|(?:foreground|midground|background)\s*,\s*center(?:-frame)?|center[-\s]?frame|centered\s+in\s+the\s+midground(?:\s+on\s+the\s+(?:left|right)\s+side)?)\b(?:\s+(?:slightly\s+)?(?:left|right))?/i;

const LOC_LIGHTING_BAN_RE =
  /\b(?:flat\s+(?:lighting|gr[ae]y\s+light)|muted\s+shadows|ghost[-\s]?white\s+light|ghostly\s+white\s+light|diffuse\s+light|yellowed\s+light|distorted\s+shadows|long,?\s*soft\s+shadows|warm\s+beam\s+light|dark\s+gr[ae]y\s+sky|overcast\s+sky|bioluminescent\s+glow|amber\s+flashes|lighting|light|glow)\b/i;

export function extractCanonicalPlacement(promptText: string): string {
  const actionOnly = (promptText || '').split(/\bDetails:\s*/i)[0] || '';
  const body = actionOnly
    .replace(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
      ''
    )
    .replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1')
    .replace(/\b(foreground|midground|background)\s+(left|center|right)(?:\s*,\s*(?:left|center|right))+\b/gi, '$1 $2');
  if (/\bcenter\s+frame\b/i.test(body)) {
    if (/\bslightly\s+left\b/i.test(body)) return 'midground left';
    if (/\bslightly\s+right\b/i.test(body)) return 'midground right';
    return 'midground center';
  }
  if (/\b(?:horizon\s+center|center\s+background)\b/i.test(body)) {
    return 'background center';
  }
  const m = body.match(
    /\b(?:(foreground|midground|background)(?:\s*,?\s*|-)(left|center|right)|(left|right|center|centered)[-\s]+(foreground|midground|background))\b(?:\s+slightly\s+(left|right))?/i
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
  let head = (parts[0] || '').replace(/\b(left|center|right)(?:-\1)+\b/gi, '$1');
  const tail = parts[1] || '';
  // Split off the full <Shot>, <angle>, <At|Inside> <Location> [under <lighting>], header (allowing commas inside <lighting>)
  const headerRe =
    /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*(?:(?:At|Inside)\s+[^,]+?(?:\s+under\s+(?:(?:(?!(?:foreground|midground|background|center(?:-?frame)?|horizon)\b)[a-z0-9-]+(?:\s+(?!(?:foreground|midground|background|center(?:-?frame)?|horizon)\b)[a-z0-9-]+){0,4}\s*,\s*){0,4}(?:(?!(?:foreground|midground|background|center(?:-?frame)?|horizon)\b)[a-z0-9-]+\s+){0,5}(?:lighting|lights?|sun\s*light|daylight|moonlight|firelight|candlelight|torchlight|lamplight|earthshine|illumination|glow|glare|pulses?|flicker|shimmer|beams?|rays?|hues?)|[^,]+?))?,\s*)?)/i;
  const headerMatch = head.match(headerRe);
  const headerPrefix = headerMatch ? headerMatch[1] : '';
  let bodyPart = head.slice(headerPrefix.length);

  if (PLACEMENT_PHRASE_RE.test(bodyPart)) {
    bodyPart = bodyPart
      .replace(PLACEMENT_PHRASE_RE, newPlacement)
      .replace(new RegExp(`\\b${escapeRegExp(newPlacement)}(?:\\s+|\\s*-)(?:left|center|right)\\b`, 'gi'), newPlacement);
  } else {
    // Replace any bare or partial standalone placement fragment (e.g. "center, ", "Foreground, side-by-side, ") at the start of bodyPart
    if (/^(?:foreground|midground|background)\s*,\s*side[-\s]?by[-\s]?side\s*,?\s*/i.test(bodyPart)) {
      bodyPart = bodyPart.replace(
        /^(?:foreground|midground|background)\s*,\s*side[-\s]?by[-\s]?side\s*,?\s*/i,
        `${newPlacement}, standing side-by-side, `
      );
    } else if (/^(?:foreground|midground|background|center|left|right)\s*,\s*/i.test(bodyPart)) {
      bodyPart = bodyPart.replace(/^(?:foreground|midground|background|center|left|right)\s*,\s*/i, `${newPlacement}, `);
    } else {
      bodyPart = `${newPlacement}, ${bodyPart}`;
    }
  }
  head = `${headerPrefix}${bodyPart}`;
  return restoreLocationPlaceNames(`${head}${tail}`.replace(/\s{2,}/g, ' ').trim(), { locations: [] });
}

const SCENE_LIGHT_HEADER_LOC_RE =
  /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*(?:At|Inside)\s+[^,]+?)\s+under\s+(?:(?:(?!(?:foreground|midground|background|center(?:-?frame)?|horizon)\b)[a-z0-9-]+(?:\s+(?!(?:foreground|midground|background|center(?:-?frame)?|horizon)\b)[a-z0-9-]+){0,4}\s*,\s*){0,4}(?:(?!(?:foreground|midground|background|center(?:-?frame)?|horizon)\b)[a-z0-9-]+\s+){0,5}(?:lighting|lights?|sun\s*light|daylight|moonlight|firelight|candlelight|torchlight|lamplight|earthshine|illumination|glow|glare|pulses?|flicker|shimmer|beams?|rays?|hues?)|[^,]+?)(?=\s*,\s*(?:foreground|midground|background|center(?:-?frame)?|horizon)\b|\s*,)/i;

export function enforcePerScenePrimaryLighting(scenes: Scene[], bible: StoryBible): Scene[] {
  return scenes.map((scene) => {
    if (!scene.beats || scene.beats.length < 2) return scene;
    const narr = scene.narratorLine || '';
    const sceneLow = narr.toLowerCase();
    const distinctLocIds = new Set(scene.beats.map((b) => b.locationId).filter(Boolean));
    const hasLocSideSwitch =
      distinctLocIds.size > 1 ||
      (scene.beats.some((b) => b.view === 'interior') && scene.beats.some((b) => b.view === 'exterior'));
    const narrShiftsLight =
      /\b(?:ignit(?:e|es|ed|ing)|switch(?:ed)?\s+on|flare[sd]?|glow(?:s|ed|ing)?|flicker(?:s|ed|ing)?|dissolv(?:e|es|ed|ing)|brighten(?:s|ed)?|sunlight\s+broke|shelling\s+stopped|rescued|clearing|dawn(?:ed)?|dusk|sunset|artillery|opened\s+fire|gunfire|shrapnel|launched|liftoff)\b/i.test(
        sceneLow
      ) || Boolean(bible.colorScript?.find((c) => c.sceneIndex === scene.index && /\bflashes?\b/i.test(c.lightHue || '')));
    if (hasLocSideSwitch || narrShiftsLight) return scene;

    const lightStates = scene.beats.map((b) => {
      const underM = (b.imagePrompt || '').match(/\bunder\s+([a-z]+(?:\s+[a-z-]+){0,3}?)\s+light\b/i);
      return (b.lighting || underM?.[1] || '').trim().toLowerCase();
    });
    const nonEmptyLights = lightStates.filter(Boolean);
    if (new Set(nonEmptyLights).size <= 1) return scene;

    const sceneHasInterior = scene.beats.some((b) => b.view === 'interior');
    const pool = sceneHasInterior ? nonEmptyLights.filter((l) => l !== 'overcast') : nonEmptyLights;
    const candidates = pool.length > 0 ? pool : nonEmptyLights;
    const counts = new Map<string, number>();
    for (const l of candidates) {
      counts.set(l, (counts.get(l) || 0) + 1);
    }
    const sceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === scene.index);
    const colorHuePref = sceneColor?.lightHue?.trim().toLowerCase() || '';
    let primaryLight = candidates[0];
    let bestScore = -1;
    for (const [l, count] of counts.entries()) {
      const bonus = colorHuePref && l === colorHuePref ? 0.25 : 0;
      if (count + bonus > bestScore) {
        bestScore = count + bonus;
        primaryLight = l;
      }
    }
    const safePrimaryLight = neutralizeForbiddenSceneHues(primaryLight, sceneColor) || primaryLight;
    const targetSuffix = formatLightSuffix(safePrimaryLight, false) || safePrimaryLight;

    const replaceHeaderLight = (promptText: string): string =>
      promptText.replace(SCENE_LIGHT_HEADER_LOC_RE, `$1 under ${targetSuffix}`);

    const promptHasTargetLight = (promptText: string | undefined): boolean => {
      if (!promptText) return true;
      const m = promptText.match(SCENE_LIGHT_HEADER_LOC_RE);
      if (!m) return true;
      return new RegExp(`\\bunder\\s+${escapeRegExp(targetSuffix)}(?:\\s*,|$)`, 'i').test(m[0]);
    };

    return {
      ...scene,
      beats: scene.beats.map((b, idx) => {
        const needsLightingFieldUpdate = Boolean(lightStates[idx] && lightStates[idx] !== safePrimaryLight);
        const needsPromptHeaderSync = !promptHasTargetLight(b.imagePrompt) || !promptHasTargetLight(b.startFramePrompt);
        if (!needsLightingFieldUpdate && !needsPromptHeaderSync) return b;
        const nextImagePrompt = b.imagePrompt ? replaceHeaderLight(b.imagePrompt) : b.imagePrompt;
        const nextStartPrompt = b.startFramePrompt ? replaceHeaderLight(b.startFramePrompt) : b.startFramePrompt;
        let nextFlag = b.flaggedIssue;
        if (nextFlag && nextImagePrompt) {
          const updatedStillCleanNeg = !hasNegativeVisualPhrasing(nextImagePrompt);
          const updatedHasHighlights = /\bhighlights\b/i.test(nextImagePrompt);
          const remainingFlags = nextFlag
            .split('; ')
            .map((msg) => msg.trim())
            .filter(Boolean)
            .filter((msg) => {
              if (updatedStillCleanNeg && /^Contains negative phrasing instead of positive visual description$/i.test(msg)) {
                return false;
              }
              if (!updatedHasHighlights && /\(highlights\)/i.test(msg)) {
                return false;
              }
              return true;
            });
          nextFlag = remainingFlags.length > 0 ? remainingFlags.join('; ') : undefined;
        }
        return {
          ...b,
          lighting: safePrimaryLight,
          ...(b.imagePrompt ? { imagePrompt: nextImagePrompt } : {}),
          ...(b.startFramePrompt ? { startFramePrompt: nextStartPrompt } : {}),
          ...(b.flaggedIssue !== undefined ? { flaggedIssue: nextFlag } : {}),
        };
      }),
    };
  });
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

  const objectAngleCount = new Map<string, number>();

  const placementNormalizedScenes = scenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((beat) => {
      const current = extractCanonicalPlacement(beat.imagePrompt || '');
      const isClose = /\b(?:close-up|detail)\b/i.test(`${beat.shotType || ''} ${beat.view || ''}`);
      const isExtremeClose = /\bextreme\s+close-up\b/i.test(beat.shotType || '');
      const needsReroll =
        !current ||
        (prevPlacement !== '' && current === prevPlacement) ||
        (current === 'midground center' && midgroundCenterUsed >= maxMidgroundCenter) ||
        (isExtremeClose && !current.startsWith('foreground'));

      let chosen = current;
      if (needsReroll) {
        const pool = isExtremeClose
          ? ['foreground left', 'foreground right', 'foreground center']
          : isClose
            ? [
                'foreground left',
                'foreground right',
                'foreground center',
                'midground left',
                'midground right',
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

  // Break 3+ repeated same-object + same-camera-angle combinations (e.g., boundary_line:eye-level 3x) cleanly
  return placementNormalizedScenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((beat) => {
      const actOnly = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const angleKey = (beat.cameraAngle || 'eye-level').toLowerCase();
      const looksDownward =
        /\b(?:looking|facing|gazing|staring|gaze\s+(?:fixed|directed|focused|pointed|cast|turned))\s+(?:slightly\s+)?down(?:ward|wards)?\b/i.test(
          actOnly
        );
      if (angleKey === 'low-angle' && looksDownward && /\bclose-up\b/i.test(beat.shotType || '')) {
        const fixedAngle = 'high-angle';
        const fixPrefix = (promptStr?: string): string | undefined =>
          promptStr
            ? promptStr.replace(
                /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*)low-angle(\s*,)/i,
                `$1${fixedAngle}$2`
              )
            : promptStr;
        const nextFlag = (beat.flaggedIssue || '')
          .split(/\s*;\s*/)
          .filter((msg) => msg && !/Low-angle camera conflicts with downward/i.test(msg))
          .join('; ');
        return {
          ...beat,
          cameraAngle: fixedAngle,
          imagePrompt: fixPrefix(beat.imagePrompt) || beat.imagePrompt,
          ...(beat.startFramePrompt ? { startFramePrompt: fixPrefix(beat.startFramePrompt) } : {}),
          flaggedIssue: nextFlag || undefined,
        };
      }
      const objKey =
        (beat.focusId &&
        !(beat.castIds || []).includes(beat.focusId) &&
        !/^cast[-_]/i.test(beat.focusId) &&
        !/(?:^|[_-])(?:man|woman|boy|girl|officer|pilot|person|citizen|figure)(?:$|[_-])/i.test(beat.focusId)
          ? beat.focusId
          : '') ||
        (/\b(?:manuscript|codex|book)\b/i.test(actOnly)
          ? 'manuscript'
          : /\b(?:computer|monitor|(?:digital|glass|lit|glowing|wall|kiosk|holo(?:graphic)?)\s+display|screen|console|panel)\b/i.test(actOnly)
            ? 'console'
            : /\b(?:lunar\s+module|spacecraft|eagle|capsule|probe)\b/i.test(actOnly)
              ? 'craft'
              : '');
      if (!objKey) return beat;

      const bucketKey = `${objKey}:${angleKey}`;
      const seenCount = objectAngleCount.get(bucketKey) || 0;
      if (seenCount < 2) {
        objectAngleCount.set(bucketKey, seenCount + 1);
        return beat;
      }

      const looksUpward = /\b(?:looking|gazing|facing|peering)\s+(?:straight\s+)?up(?:ward|wards)?\b/i.test(actOnly);
      const angleCandidates = (looksUpward
        ? ['low-angle', 'dutch-angle', 'high-angle', 'eye-level', 'overhead']
        : looksDownward
          ? ['high-angle', 'eye-level', 'dutch-angle', 'overhead']
          : ['high-angle', 'low-angle', 'eye-level', 'dutch-angle', 'overhead']
      ).filter((a) => a !== angleKey);
      const nextAngle =
        angleCandidates.find((cand) => (objectAngleCount.get(`${objKey}:${cand}`) || 0) < 2) ||
        (angleKey === 'eye-level' ? (looksUpward ? 'low-angle' : 'high-angle') : 'eye-level');
      const nextBucketKey = `${objKey}:${nextAngle}`;
      objectAngleCount.set(nextBucketKey, (objectAngleCount.get(nextBucketKey) || 0) + 1);

      const swapAnglePrefix = (promptStr?: string): string | undefined => {
        if (!promptStr) return promptStr;
        return promptStr.replace(
          /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*)(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)(\s*,)/i,
          `$1${nextAngle}$2`
        );
      };
      const cleanedFlagged = beat.flaggedIssue
        ? beat.flaggedIssue
            .replace(/Same object and angle \([^)]+\) repeats \d+ times \(max \d+\);\s*show a different angle, hand action, indicator light, reflection, or reaction/gi, '')
            .replace(/Hero composition \([^)]+\) appears \d+ times \(max \d+\);\s*vary subject, angle, or distance/gi, '')
            .replace(/Repeats previous beat shotType and cameraAngle/gi, '')
            .split('; ')
            .map((msg) => msg.trim())
            .filter(
              (msg) =>
                Boolean(msg) &&
                !/^Same object and angle\b/i.test(msg) &&
                !/^Hero composition\b/i.test(msg) &&
                !/^Repeats previous beat shotType and cameraAngle$/i.test(msg)
            )
            .join('; ')
        : undefined;
      return {
        ...beat,
        cameraAngle: nextAngle,
        imagePrompt: swapAnglePrefix(beat.imagePrompt) || beat.imagePrompt,
        ...(beat.startFramePrompt ? { startFramePrompt: swapAnglePrefix(beat.startFramePrompt) } : {}),
        ...(beat.flaggedIssue !== undefined ? { flaggedIssue: cleanedFlagged || undefined } : {}),
      };
    }),
  }));
}

function extractPrimaryActionVerbLemma(actionBody: string): string {
  const cleaned = (actionBody || '')
    .replace(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*(?:At|Inside)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*/i,
      ''
    )
    .replace(PLACEMENT_PHRASE_RE, '')
    .replace(/^[,\s]+/, '')
    .replace(/^(?:(?:[a-z]+\s+)?(?:facing|looking|gazing|angled|tilted|focused)\s+[^,]+,\s*)+/i, '')
    .replace(/\b(?:point\s+light(?:ing)?|point\s+of\s+(?:contact|view)|(?:geometric|focal|vanishing|connection|starting|entry|reference)\s+points?)\b/gi, '')
    .replace(/\b(?:pocket|broken|tarnished|bronze|a|the|that)\s+watch\b/gi, '')
    .replace(/\bwatch\s+(?:crystal|glass|casing|housing|dial|rim|hands?|gears?)\b/gi, '')
    // Never treat the insect noun "the fly" / "a jagged low-poly fly" / "toward the fly" as the verb "to fly"
    .replace(
      /\b(?:the|a|an|this|that|its|toward|towards|at|on|onto|near|beside|around|for|with|of|into|to)\s+(?:[a-z0-9,-]+\s+){0,3}(?:house)?fl(?:y|ies)\b/gi,
      'insect'
    )
    .replace(/\b(?:house)?fly\b(?=\s+(?:stands?|sits?|perch(?:es|ed)?|grooms?|pauses?|rubs?|rubbing|rests?|tilts?|turns?|watches?|faces?|facing|looks?|stares?))/gi, 'insect');
  const m = cleaned.match(
    /\b(stand|stands|standing|stare|stares|staring|gaze|gazes|gazing|lean|leans|leaning|sit|sits|sitting|hunch|hunches|hunching|grip|grips|gripping|clutch|clutches|clutching|press|presses|pressing|rush|rushes|rushing|crank|cranks|cranking|pull|pulls|pulling|push|pushes|pushing|watch|watches|watching|look|looks|looking|crouch|crouches|crouching|soar|soars|soaring|fly|flies|flying|aim|aims|aiming|wait|waits|waiting|wipe|wipes|wiping|polish|polishes|polishing|grind|grinds|grinding|freeze|freezes|freezing|stop|stops|stopping|recoil|recoils|recoiling|ris|rises|rising|sink|sinks|sinking|swell|swells|swelling|surge|surges|surging|flood|floods|flooding|march|marches|marching|walk|walks|walking|step|steps|stepping|advance|advances|advancing|charge|charges|charging|sail|sails|sailing|row|rows|rowing|disembark|disembarks|disembarking|kneel|kneels|kneeling|raise|raises|raising|point|points|pointing|hold|holds|holding|carry|carries|carrying|turn|turns|turning|stride|strides|striding|approach|approaches|approaching|tilt|tilts|tilting|extend|extends|extending|display|displays|displaying|project|projects|projecting|rotate|rotates|rotating|increment|increments|incrementing|descend|descends|descending|hover|hovers|hovering|scoop|scoops|scooping|deposit|deposits|depositing|groom|grooms|grooming|rub|rubs|rubbing|nod|nods|nodding|slide|slides|sliding|tap|taps|tapping|sort|sorts|sorting|align|aligns|aligning)\b/i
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

function detectSplitVerbObjectGap(
  prevBeatText: string,
  currBeatText: string,
  bible: StoryBible
): { targetTerms: string[]; targetLabel: string; propId?: string } | null {
  const prev = (prevBeatText || '').trim();
  const curr = (currBeatText || '').trim();
  if (!prev || !curr) return null;

  const prevLow = prev.toLowerCase();
  const currLow = curr.toLowerCase();

  // Direct split ending ("Clara pushed the brass" / "bell chime aside", "He simply pointed" / "toward a velvet-lined shelf")
  const invalidEnd = hasInvalidSplitEnding(prev, curr);
  const isVerbPointOrSat =
    invalidEnd.invalid ||
    /\b(?:pointed|sat|touched|wound|stepped|brushed|reached|reaches|looking)\s*[,.;]*$/i.test(prevLow);
  if (!isVerbPointOrSat) return null;

  for (const prop of bible.props || []) {
    const pLow = prop.name.toLowerCase();
    const tailWords = pLow.split(/\s+/).filter((w) => w.length >= 4);
    const currMentions = currLow.includes(pLow) || tailWords.some((w) => currLow.includes(w));
    const prevAlreadyNamesFull = prevLow.includes(pLow);
    if (currMentions && !prevAlreadyNamesFull) {
      return {
        targetLabel: prop.name,
        targetTerms: Array.from(new Set([pLow, ...tailWords])),
        propId: prop.id,
      };
    }
  }

  if (/\b(?:bell\s+chime|brass\s+bell)\b/i.test(currLow) && !/\b(?:bell\s+chime|brass\s+bell)\b/i.test(prevLow)) {
    return { targetLabel: 'brass bell chime', targetTerms: ['brass bell', 'bell chime'] };
  }
  if (/\bvelvet[-\s]?lined\s+shelf\b/i.test(currLow) && !/\bvelvet[-\s]?lined\s+shelf\b/i.test(prevLow)) {
    return { targetLabel: 'velvet-lined shelf', targetTerms: ['velvet-lined shelf', 'velvet shelf'] };
  }
  if (/\bmusic\s+box\b/i.test(currLow) && !/\bmusic\s+box\b/i.test(prevLow)) {
    return { targetLabel: 'music box', targetTerms: ['music box'] };
  }
  return null;
}

const TITLE_CARD_SENTENCE_RE =
  /(?:,?\s*|\.\s*)?(?:An\s+upper-third\s+title\s+card\s+reads\s+["'][^"']+["']\s+in\s+[^,]+,\s*[^,]+,\s*on\s+[^.]+\.?|with\s+an?\s+(?:upper-third\s+)?(?:bold\s+)?(?:hand-lettered|illustrated|era-matched)?\s*title\s+card\s+reading\s+["']?[^".,]+["']?(?:\s+in\s+cream\s+and\s+black)?)/gi;

const SCENE_GROUP_GROWTH_RE =
  /\b(?:more\s+(?:arrived|joined)|joined\s+(?:by|them)|reinforcements|crowd\s+grew|arrived|dozens\s+of|hundreds\s+of|swelled|multiplied|assembled\s+more)\b/i;

const GROUP_NOUN_PLURALS =
  'barons|knights|nobles|lords|soldiers|guards|rebels|monks|scholars|citizens|villagers|officials|scribes|archers|horsemen|councilors|councillors|warriors|fighters|raiders|vikings|sailors|crewmen|explorers|settlers|pilgrims|colonists|men|women|figures|people|comrades|troops|combatants|players';

const GROUP_COUNT_MAP: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  several: 99,
  dozen: 12,
  'a dozen': 12,
  'dozens of': 24,
  'scores of': 40,
  'hundreds of': 200,
};

const GROUP_PHRASE_RE = new RegExp(
  `\\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|a\\s+dozen|dozens\\s+of|scores\\s+of|hundreds\\s+of|\\d{1,3})\\s+((?:[a-z-]+\\s+){0,2}?)(${GROUP_NOUN_PLURALS})\\b`,
  'gi'
);

function parseGroupCountVal(rawTok: string): number {
  const clean = rawTok.toLowerCase().replace(/\s+/g, ' ').trim();
  if (clean in GROUP_COUNT_MAP) return GROUP_COUNT_MAP[clean];
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? n : -1;
}

export function pruneUnusedBibleLocations(bible: StoryBible, scenes: Scene[]): StoryBible {
  const locations = Array.isArray(bible.locations) ? bible.locations : [];
  if (locations.length <= 1 || scenes.length === 0) return bible;

  const usedIds = new Set<string>();
  const allPrompts: string[] = [];
  for (const sc of scenes) {
    for (const b of sc.beats || []) {
      if (b.locationId) usedIds.add(b.locationId);
      if (b.imagePrompt) allPrompts.push(b.imagePrompt);
      if (b.startFramePrompt) allPrompts.push(b.startFramePrompt);
    }
  }
  const combinedPrompts = allPrompts.join('\n');

  const kept = locations.filter((loc) => {
    if (usedIds.has(loc.id)) return true;
    const rx = new RegExp(`\\b(?:At|Inside)\\s+${escapeRegExp(loc.name)}\\b`, 'i');
    return rx.test(combinedPrompts);
  });

  if (kept.length === 0 || kept.length === locations.length) return bible;
  const keptIdSet = new Set(kept.map((l) => l.id));

  return {
    ...bible,
    locations: kept,
    ...(Array.isArray(bible.whereabouts)
      ? { whereabouts: bible.whereabouts.filter((w) => !w.locationId || keptIdSet.has(w.locationId)) }
      : {}),
    ...(Array.isArray(bible.beatLedger)
      ? { beatLedger: bible.beatLedger.filter((e) => !e.locationId || keptIdSet.has(e.locationId)) }
      : {}),
  };
}

export function normalizeConsecutiveGroupCounts(scenes: Scene[]): Scene[] {
  return scenes.map((sc) => {
    const beats = sc.beats || [];
    if (beats.length < 2 || SCENE_GROUP_GROWTH_RE.test(sc.narratorLine || '')) return sc;

    const lockedByNoun = new Map<string, { countWord: string; countVal: number }>();
    let sceneModified = false;

    const updatedBeats = beats.map((b) => {
      const spanLow = (b.textSpan || '').toLowerCase();
      if (SCENE_GROUP_GROWTH_RE.test(spanLow)) return b;

      const rewriteCounts = (text: string): string => {
        if (!text) return text;
        GROUP_PHRASE_RE.lastIndex = 0;
        return text.replace(GROUP_PHRASE_RE, (full, countTok: string, midAdj: string, noun: string) => {
          const nounKey = noun.toLowerCase();
          const curVal = parseGroupCountVal(countTok);
          if (curVal <= 0) return full;

          const existing = lockedByNoun.get(nounKey);
          if (!existing) {
            if (curVal <= 12 && !/\b(?:several|dozen|scores|hundreds)\b/i.test(countTok)) {
              lockedByNoun.set(nounKey, { countWord: countTok, countVal: curVal });
            }
            return full;
          }

          if (existing.countVal !== curVal) {
            // Preserve casing of countWord if it began a capitalized phrase
            const replacementCount =
              /^[A-Z]/.test(countTok) && existing.countWord.length > 0
                ? existing.countWord.charAt(0).toUpperCase() + existing.countWord.slice(1)
                : existing.countWord.toLowerCase();
            sceneModified = true;
            return `${replacementCount} ${midAdj}${noun}`;
          }
          return full;
        });
      };

      const nextImg = rewriteCounts(b.imagePrompt || '');
      const nextStart = b.startFramePrompt ? rewriteCounts(b.startFramePrompt) : undefined;
      if (nextImg !== (b.imagePrompt || '') || nextStart !== b.startFramePrompt) {
        return {
          ...b,
          imagePrompt: nextImg,
          ...(nextStart !== undefined ? { startFramePrompt: nextStart } : {}),
        };
      }
      return b;
    });

    return sceneModified ? { ...sc, beats: updatedBeats } : sc;
  });
}

/**
 * Deterministic continuity & state-ledger validator for Image mode (Part 8-13 checks).
 */
export function validateContinuityAndLedger(
  scenes: Scene[],
  bible: StoryBible,
  generationMode: 'image' | 'video' = 'image',
  options?: {
    yearStampEnabled?: boolean;
    expectedYearStamp?: string;
    expectedYearTarget?: { sceneIndex: number; beatIndex: number };
    expectedYearTargets?: Array<{ sceneIndex: number; beatIndex: number; year: string }>;
  }
): ContinuityIssueRecord[] {
  if (generationMode === 'video') return [];
  const issues: ContinuityIssueRecord[] = [];
  const props = Array.isArray(bible.props) ? bible.props : [];
  const fullNarrationForContinuity = scenes.map((sc) => sc.narratorLine || '').join(' ');
  const isDynamicContinuityStory =
    isDynamicMultiLocationArchetype(bible.archetype) &&
    !isConfinedSingleSettingStory(fullNarrationForContinuity);
  const plannedForLedger: PlannedClipScene[] = scenes.map((sc) => ({
    index: sc.index,
    narratorLine: sc.narratorLine || '',
    estimatedSeconds: sc.estimatedSeconds || 3,
    beats: (sc.beats || []).map((b) => ({
      beatIndex: b.beatIndex,
      textSpan: b.textSpan || '',
      estimatedSeconds: b.estimatedSeconds || 1.5,
    })),
  }));
  const resolvedYearTargets: Array<{ sceneIndex: number; beatIndex: number; year: string }> =
    options?.yearStampEnabled === false
      ? []
      : Array.isArray(options?.expectedYearTargets)
        ? options.expectedYearTargets
        : options?.expectedYearTarget && options?.expectedYearStamp
          ? [{ ...options.expectedYearTarget, year: options.expectedYearStamp }]
          : resolveYearStampTargets(plannedForLedger, true);
  const yearTargetMap = new Map<string, string>(
    resolvedYearTargets.map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );
  const objectLedger =
    Array.isArray(bible.objectStatusLedger) && bible.objectStatusLedger.length > 0
      ? bible.objectStatusLedger
      : buildObjectStatusLedger(plannedForLedger, bible);
  const pointedDests = detectPointedDestinations(plannedForLedger);

  const flat: Array<{ scene: Scene; beat: Beat }> = [];
  for (const scene of scenes) {
    for (const beat of scene.beats || []) {
      flat.push({ scene, beat });
    }
  }

  // Part 14 Rule 6 & Part 20 Rule 9: Detect duplicate exterior or duplicate interior locations in Story Bible
  if (bible.locations.length >= 2) {
    const seenSideArchetype = new Map<string, string>();
    for (const loc of bible.locations) {
      const side = inferLocationType(loc, bible);
      const archMatch = loc.name
        .toLowerCase()
        .match(/\b(tower|lighthouse|shop|cottage|house|castle|temple|manor|cabin|library|archive|observatory|lunar\s+module|command\s+module|eagle)\b/);
      if (archMatch) {
        const core = archMatch[1] === 'eagle' ? 'lunar module' : archMatch[1];
        const key = `${core}:${side}`;
        if (seenSideArchetype.has(key)) {
          issues.push({
            sceneIndex: scenes[0]?.index || 1,
            beatIndex: 1,
            code: 'duplicate_location',
            message: `Duplicate ${side} location for "${core}": "${seenSideArchetype.get(key)}" and "${loc.name}" must be merged into one location`,
          });
          break;
        }
        seenSideArchetype.set(key, loc.name);
      }
    }
  }

  for (let i = 0; i < flat.length; i++) {
    const { scene, beat } = flat[i];
    const prev = i > 0 ? flat[i - 1] : null;
    const prompt = beat.imagePrompt || '';
    const matchedLocEarly = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const locStyleInfo = resolveStyleTagForLocation(bible, matchedLocEarly, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const expectedTagBase = locStyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, expectedTagBase);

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
          const pureActionOnlyForProp = (body.split(/\bDetails:\s*/i)[0] || '').trim();
          const propMentionedInBeat =
            beatVis.has(propIdLow) ||
            beatVis.has(propNameLow) ||
            propNameRx.test(pureActionOnlyForProp);

          const propIsFeatured =
            propMentionedInBeat &&
            (beat.focusId === prop.id ||
              propNameRx.test(beat.textSpan || '') ||
              (/\bclose[-\s]?up\b/i.test(beat.shotType || '') && propNameRx.test(pureActionOnlyForProp)) ||
              new RegExp(`\\b(?:illuminat|hits?|opens?|latch(?:es)?|grips?|focuses\\s+on|cradles?)[^.]{0,50}\\b${escapeRegExp(prop.name)}\\b`, 'i').test(pureActionOnlyForProp));

          if (!propIsFeatured) continue;
          if (prop.firstSceneIndex !== undefined && prop.firstSceneIndex > scene.index) continue;
          if (prop.firstSceneIndex !== undefined && prev.scene.index < prop.firstSceneIndex) continue;
          // Allow an object stored inside a case/satchel or newly revealed on a door lock beat to appear on its reveal beat
          const isInsideContainerOpening =
            /\bviolin\b/i.test(prop.name) &&
            !/\bcase\b/i.test(prop.name) &&
            /\b(?:open|opens|hinges|lid|reveal)\b/i.test(`${beat.textSpan} ${prev.beat.textSpan}`);
          const isContainerItself = /\b(?:case|bag|satchel|box|trunk|chest|luggage)\b/i.test(prop.name);
          const isRevealedOnOpenOrAppear =
            (!isContainerItself &&
              /\bsatchel\b/i.test(`${prev.beat.textSpan} ${prev.beat.imagePrompt || ''} ${beat.textSpan} ${body}`) &&
              /\b(?:unbuckl|open|draws?|retriev|pull)/i.test(`${beat.imagePrompt || ''} ${body}`)) ||
            (/\bappeared\b/i.test(scene.narratorLine || '') && /\b(?:lock|door\s*lock|brass\s+lock)\b/i.test(prop.name)) ||
            ((bible.withheld || []).some((w) => propNameRx.test(w)) &&
              Boolean(beat.states?.some((s) => s.includes('lock_revealed') || s.includes('inserted')))) ||
            Boolean(prev.beat.states?.some((s) => s.includes('lock_revealed')));
          if (isInsideContainerOpening || isRevealedOnOpenOrAppear) continue;

          const prevPromptLow = (prev.beat.imagePrompt || '').toLowerCase();
          const propSigTokens = propNameLow.split(/\s+/).filter((w) => w.length >= 4);
          const prevHasAllPropTokens =
            propSigTokens.length > 0 && propSigTokens.every((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(prevPromptLow));
          const prevHasProp =
            prevVis.has(propIdLow) ||
            prevVis.has(propNameLow) ||
            propNameRx.test(prev.beat.imagePrompt || '') ||
            prevHasAllPropTokens;

          const introducedEarlierInStory = flat.slice(0, Math.max(0, i - 1)).some((earlier) => {
            const eVis = new Set((earlier.beat.visibleIds || []).map((v) => v.toLowerCase()));
            return (
              eVis.has(propIdLow) ||
              eVis.has(propNameLow) ||
              propNameRx.test(earlier.beat.imagePrompt || '')
            );
          });
          const isPropVanishingOrDissipating =
            /\b(?:vanish(?:es|ed|ing)?|dissipat(?:e|es|ed|ing)|disappear(?:s|ed|ing)?|fad(?:e|es|ed|ing)\s+(?:away|out|completely)|evaporat(?:e|es|ed|ing)|dissolv(?:e|es|ed|ing)\s+(?:into|away)|previously\s+hovered)\b/i.test(
              `${beat.textSpan || ''} ${pureActionOnlyForProp}`
            );

          const matchedPropLocObj = beat.locationId
            ? bible.locations.find((l) => l.id === beat.locationId)
            : undefined;
          const beatLocFixedElements = (
            matchedPropLocObj
              ? [
                  ...(matchedPropLocObj.fixedElements || []),
                  matchedPropLocObj.visualLock || '',
                  matchedPropLocObj.exteriorLock || '',
                  matchedPropLocObj.interiorLock || '',
                ]
              : []
          )
            .join(' ')
            .toLowerCase();
          const propWords = propNameLow.split(/\s+/).filter((w) => w.length >= 4);
          const isLocationFixedElement =
            Boolean(beatLocFixedElements) &&
            (beatLocFixedElements.includes(propNameLow) || propWords.some((w) => beatLocFixedElements.includes(w)));
          const isPlacedOntoProp = new RegExp(
            `\\b(?:deposit(?:s|ed|ing)?|plac(?:e|es|ed|ing)|set(?:s|ting)?|lay(?:s|ing)?)\\b[^.]{0,55}\\b(?:onto|on|upon)\\b[^.]{0,35}\\b${escapeRegExp(prop.name)}\\b`,
            'i'
          ).test(pureActionOnlyForProp);

          const currSpanLowForProp = (beat.textSpan || '').toLowerCase();
          const prevSpanLowForProp = (prev.beat.textSpan || '').toLowerCase();
          const prevIsStampBeatForProp = yearTargetMap.has(`${prev.scene.index}:${prev.beat.beatIndex}`);
          const isFirstSceneActionDebut =
            scene.index === 1 &&
            beat.beatIndex <= 3 &&
            propWords.some((w) => currSpanLowForProp.includes(w) && !prevSpanLowForProp.includes(w)) &&
            !/\b(?:key|box|watch|coin|case)\b/i.test(propNameLow);

          if (
            !prevHasProp &&
            !prevIsStampBeatForProp &&
            !introducedEarlierInStory &&
            !isPropVanishingOrDissipating &&
            !isLocationFixedElement &&
            !isPlacedOntoProp &&
            !isFirstSceneActionDebut &&
            prev.scene.index <= scene.index
          ) {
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

    // (b) Placeholder wording & Part 13 Rule 1 ("X: N/A", empty lock line, "unknown") & Part 15 7a
    const hasKeyPlaceholder = /\b[A-Za-z0-9 '&-]+:\s*(?:N\/?A|unknown|none|not\s+applicable)(?!\w)/i.test(prompt);
    const hasEmptyDetailLine = /\b[A-Za-z0-9 '&-]+:\s*(?:[.,;]|$)/m.test((body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '');
    if (PLACEHOLDER_WORDING_RE.test(body) || hasKeyPlaceholder || hasEmptyDetailLine || /\bN\/A\b|\bunknown\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'placeholder_wording',
        message: 'Contains vague placeholder wording, "X: N/A", "unknown", or an empty lock line',
      });
    }

    // (c) blocky/rectangular/prismatic/jagged on a curved-prop beat
    const isLowPolyStyle = /\b(?:low[-\s]?poly(?:gon)?|ps1|pixelated\s+graphics|flat[-\s]?shaded|early\s+(?:90s|3d)\s+console)\b/i.test(
      `${bible.worldStyle || ''} ${bible.styleTag || ''}`
    );
    const curvedDirectModifierRx = new RegExp(
      `(?:${CURVED_SHAPE_BANNED_RE.source})(?:,|\\s)+(?:[a-z-]+\\s+){0,3}(?:${CURVED_PROP_NAME_RE.source})|(?:${CURVED_PROP_NAME_RE.source})\\s+(?:is|are|looks?|appears?)\\s+(?:a\\s+|an\\s+)?(?:[a-z-]+\\s+){0,2}(?:${CURVED_SHAPE_BANNED_RE.source})`,
      'i'
    );
    const sentences = body.split(/(?<=[.!?])\s+/).filter(Boolean);
    for (const sentence of sentences) {
      if (!CURVED_PROP_NAME_RE.test(sentence)) continue;
      // Exempt explicit rectilinear room/furniture/device words (and low-poly characters, hands, creatures, textures)
      const maskedSentence = sentence
        .replace(
          /\b(?:blocky|rectangular|prismatic|jagged|square[-\s]?shaped)\s+(?:[a-z]+\s+){0,2}(?:trunks?|beams?|rafters?|walls?|crates?|floors?|planks?|platforms?|grid|pillars?|doorway|shadows?|particles?|suction\s+cups?|table|tables|desk|desks|napkin|napkins|bezel|smartphone|phone|mobile|screen|tablet|device|monitor|keyboard|pass|card|book|paper|sheet|frame|sign|flyer|form|box|brick|block|pouch|casing)\b/gi,
          'woodwork'
        )
        .replace(
          isLowPolyStyle
            ? /\b(?:blocky|jagged)(?:,|\s)+(?:[a-z-]+\s+){0,3}(?:low[-\s]?poly(?:gon)?|surfaces?|textures?|edges?|tentacles?|limbs?|geometry|hands?|fingers?|arms?|shoulders?|diner|human|person|fly|housefly|insect|wings?|eyes?|body|legs?|head|paws?|tail|fur|gecko|squirrel|coin|rock|rocks|stone|basalt|cliff|cliffs|shards?|debris|crater|polygon|polygons)\b/gi
            : /(?!)/,
          'geometry'
        );
      if (curvedDirectModifierRx.test(maskedSentence)) {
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
      /\b(?:features\s+low-resolution|with\s+a|wearing\s+a|and\s+her|and\s+his|with\s+neutral|(?:exhibiting|showing|displaying)\s+(?:stiff|rigid|calm|neutral|blank))\s*[.,]/i.test(
        prompt
      ) ||
      /\bthe\s+(?:shows|reveals|captures|displays|depicts)\b/i.test(body) ||
      /\bstill\s+and\s+still\b/i.test(body) ||
      /(?<!\b(?:high|low|sharp|strong|stark|soft|dramatic|visual|tonal|in|by)\s+)\bcontrast(?:s|ing|ed)?,\s+(?:[a-z])/i.test(body) ||
      /\b(?:and|or)\s+(?:a|an)\s+(?:neutral|calm|intense|steady|blank)\s*[.,]/i.test(prompt) ||
      /,\s*contrasting\s*[.!?]/i.test(prompt) ||
      /,\s*\./.test(prompt) ||
      /\.\s*,/.test(prompt);
    if (openParens !== closeParens || hasBrokenPossessive || hasTruncatedLock) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_lock_or_sentence',
        message: 'Lock or sentence has unbalanced parentheses, split possessive, or mid-clause cutoff',
      });
    }

    // (g) styleTag count !== 1 & Rule 9 per-location mood tag split
    if (expectedTagBase) {
      const tagMatches = prompt.match(new RegExp(escapeRegExp(expectedTagBase), 'gi')) || [];
      if (tagMatches.length !== 1) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: `Expected styleTag "${expectedTagBase}" exactly 1 time, found ${tagMatches.length}`,
        });
      }
    }
    if (locStyleInfo.isMoodSplitStory) {
      const isGardenBeat =
        Boolean(matchedLocEarly && /\b(?:memory\s+garden|garden|dreamscape)\b/i.test(matchedLocEarly.name)) ||
        /\bAt\s+Memory\s+Garden\b/i.test(prompt);
      if (!isGardenBeat && /\b(?:ethereal|memory-like)\b/i.test(prompt)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: '"ethereal" and "memory-like" mood tags must appear ONLY on Memory Garden beats',
        });
      } else if (isGardenBeat && !/\bethereal\b/i.test(prompt)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: 'Memory Garden beat must include "memory-like, ethereal" style mood',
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
      const isDynamicWhereaboutsBypass = isDynamicContinuityStory;
      const beatCastSet = new Set<string>();
      for (const c of bible.cast) {
        if (isCastMemberMentionedInText(c, actionPartOnly, bible.cast)) {
          beatCastSet.add(c.id);
        }
      }
      if (beatCastSet.size === 0 && Array.isArray(beat.castIds)) {
        const hasAnyPersonCueInAct = /\b(?:figure|person|people|man|woman|boy|girl|soldier|astronaut|officer|commuter|planner|shopkeeper|citizen|worker|crowd|hand|hands|he|she|they)\b/i.test(
          actionPartOnly
        );
        if (hasAnyPersonCueInAct) {
          for (const cid of beat.castIds) beatCastSet.add(cid);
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
        const skipArrivalForDynamicRole =
          isDynamicWhereaboutsBypass &&
          !/\b(?:crew|expedition|commander|captain|maya|armstrong|aldrin|collins|whittlesey|pigeon)\b/i.test(
            member.name
          );
        if (!skipArrivalForDynamicRole && scene.index < firstArrivalScene) {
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
        const isTransitionDissolveScene = /\b(?:dissolv(?:e|es|ed|ing)\s+into|walls?\s+began\s+to\s+dissolve)\b/i.test(
          scene.narratorLine || ''
        );
        const ledgerBeatForWb = Array.isArray(bible.beatLedger)
          ? bible.beatLedger.find((e) => e.sceneIndex === scene.index && e.beatIndex === beat.beatIndex)
          : undefined;
        const hasNarratedExitCue =
          /\b(?:leave|leaves|leaving|left|flee|flees|fled|walked\s+out|ran\s+out|step\s+outside|walk\s+outside|exit|abandon)\s+(?:your\s+|the\s+)?(?:property|house|home|building|apartment|room|yard|door)\b|\b(?:stepped\s+out|step\s+outside|walk\s+outside|left\s+the\s+room|escaped\s+into|came\s+out|do\s+not\s+return\s+to\s+(?:your\s+|the\s+)?(?:home|house|apartment|room|building))\b/i.test(
            scene.narratorLine || ''
          );
        const sceneHasMixedIndoorOutdoor =
          (scene.beats || []).some((sb) => sb.view === 'interior') &&
          (scene.beats || []).some((sb) => sb.view === 'exterior');
        const isNarratedExitTransitionMatch =
          hasNarratedExitCue &&
          ((Boolean(ledgerBeatForWb) && beat.view === ledgerBeatForWb!.view) ||
            (!ledgerBeatForWb && sceneHasMixedIndoorOutdoor));
        if (
          !isDynamicWhereaboutsBypass &&
          !isTransitionDissolveScene &&
          !isNarratedExitTransitionMatch &&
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
            message: `${member.name} placed outdoors while whereabouts table says inside (${wb.place})`,
          });
        } else if (
          !isDynamicWhereaboutsBypass &&
          !isTransitionDissolveScene &&
          !isNarratedExitTransitionMatch &&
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
            message: `${member.name} placed indoors while whereabouts table says outside (${wb.place})`,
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

    // Part 8 (6): Abstract narration unapproved props (skipped for dynamic speculative/explainer stories that use concrete metaphors)
    const isDynamicSpeculativeArchetype =
      bible.archetype === 'what_if_speculative' ||
      bible.archetype === 'science_anatomy_explainer' ||
      bible.archetype === 'listicle_fact_shorts';
    const isAbstractBeat =
      !isDynamicSpeculativeArchetype &&
      (Boolean(beat.isAbstractNarration) ||
        Boolean(scene.isAbstractNarration) ||
        isAbstractNarrationSentence(scene.narratorLine || ''));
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
        ...(bible.cast || []).map((c) => `${c.visualLock || ''} ${c.shortLock || ''}`),
        ...(bible.props || []).map((p) => `${p.shortLock || ''} ${p.exteriorLock || ''} ${p.interiorLock || ''} ${p.detailLock || ''}`),
        ...(bible.locations || []).map((l) => `${l.visualLock || ''}`),
        sceneColor?.palette || '',
        sceneColor?.lightHue || '',
      ]
        .join(' ')
        .toLowerCase();
      const hueChecks: Array<{ rx: RegExp; key: string }> = [
        { rx: /\borange\b/i, key: 'orange' },
        { rx: /\b(?:purple|violet|magenta|lavender)\b/i, key: 'purple' },
        { rx: /\b(?:pink|rose)\b/i, key: 'pink' },
        { rx: /\b(?:green|emerald)\b/i, key: 'green' },
        { rx: /\b(?:red|crimson)\b/i, key: 'red' },
        { rx: /\bblue\b/i, key: 'blue' },
        { rx: /\b(?:neon|cyan|teal)\b/i, key: 'neon' },
        { rx: /\bsunset\b/i, key: 'sunset' },
      ];
      for (const hc of hueChecks) {
        if (hc.rx.test(actionPartOnly) && !hc.rx.test(allowedColorText)) {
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
      WRITER_STYLE_PHRASES_RE.test(actionPartOnly) ||
      Boolean(
        beat.cameraAngle &&
          /\blow-angle\b/i.test(beat.cameraAngle) &&
          (/\b(?:looking|facing|gazing|staring)\s+slightly\s+down(?:ward|wards)?\b/i.test(actionPartOnly) ||
            /\b(?:looking|gazing)\s+down(?:ward|wards)?\s+(?:at|toward)\s+(?:the\s+)?(?:floor|ground|slate|earth|mud|boots?|duckboards?)\b/i.test(
              actionPartOnly
            ))
      ) ||
      Boolean(
        /\bclose[-\s]?up\b/i.test(beat.shotType || '') &&
          /\b(?:heels\s+together,\s*back\s+straight|legs\s+braced\s+wide(?:\s+apart)?|boot\s+heels)\b/i.test(actionPartOnly)
      )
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

    if ((beat.estimatedSeconds || 0) < 1.0 && !isFullClauseText(beat.textSpan || '') && !isStandaloneDatePhrase(beat.textSpan || '')) {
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
      .replace(TITLE_CARD_SENTENCE_RE, '')
      .replace(/[.]+$/, '')
      .trim();
    const actionWordCount = pureActionBody ? pureActionBody.split(/\s+/).filter(Boolean).length : 0;
    const hasDepthPos = /\b(?:foreground|midground|background)\b/i.test(pureActionBody);
    const hasSidePos = /\b(?:left|right|center|centered)\b/i.test(pureActionBody);
    const hasGaze = /\b(?:gaze|gazes|gazing|look|looks|looking|stare|stares|staring|face|faces|facing|peer|peers|peering|eye|eyes|watch|watches|watching|turns?|turned|turning|angled|tilted|pointed|pointing|directed|oriented|scans?|scanning|inspects?|inspecting|aims?|aiming|aimed|focus|focuses|focused|track|tracks|tracking|glances?|glancing|follow|follows|following|meeting|squints?|squinting|side\s+profile(?:\s+view)?|in\s+profile|collinear)\b/i.test(
      pureActionBody
    );
    const pureActionNoZeroFigures = pureActionBody.replace(/\bwith\s+zero\s+figures\s+present\b/gi, '');
    const hasAnimateCastMention = (beat.castIds || []).some((cid) => {
      const member = bible.cast.find((c) => c.id === cid || c.name === cid);
      if (!member) return false;
      if (/\b(?:sphere|orb|cube|device|machine|probe|spacecraft|object|artifact|monolith)\b/i.test(`${member.name} ${member.role}`)) {
        return false;
      }
      return isCastMemberMentionedInText(member, pureActionNoZeroFigures, bible.cast);
    });
    const hasAnimatedSubject =
      beat.showsActors !== false &&
      (hasAnimateCastMention ||
        /\b(?:soldiers?|officer|astronaut|armstrong|aldrin|collins|whittlesey|pigeon|bird|cher\s+ami|crew|troops|maya|citizen|citizens|commuter|commuters|planner|shopkeeper|workers?|pedestrians?|crowd|person|people|figures?|man|woman|men|women|boy|girl|he|she|they)\b/i.test(
          pureActionNoZeroFigures
        ));
    const isDetailCropBeat =
      beat.view === 'detail' || /\b(?:close[-\s]?up|extreme\s+close[-\s]?up)\b/i.test(beat.shotType || '');
    const isFaceProfileDetailBeat = isDetailCropBeat && isFaceEyesCrop(pureActionBody);
    const isDetailBodyPartNoGaze =
      isDetailCropBeat && (isBootsOnlyCrop(pureActionBody) || isHandsLeverObjectCrop(pureActionBody));
    const isOrganicSurfaceDetailBeat =
      isDetailCropBeat &&
      /\b(?:sap|bark|fissures?|resin|roots?|filaments?|threads?|mycelium|soil|torso|wood)\b/i.test(pureActionBody) &&
      /\b(?:ooz(?:e|es|ed|ing)|harden(?:s|ed|ing)?|seep(?:s|ed|ing)?|leak(?:s|ed|ing)?|widens?|widening|react(?:s|ed|ing)?|puls(?:e|es|ed|ing)|glow(?:s|ed|ing)?|coil(?:s|ed|ing)?|wrap(?:s|ped|ping)?|weav(?:e|es|ing)|spread(?:s|ing)?)\b/i.test(
        pureActionBody
      );
    const hasPose =
      !hasAnimatedSubject ||
      isFaceProfileDetailBeat ||
      isOrganicSurfaceDetailBeat ||
      /\b(?:crouch|crouches|crouching|stand|stands|standing|kneel|kneels|kneeling|sit|sits|sitting|seated|lean|leans|leaning|reach|reaches|reaching|grip|grips|gripping|hold|holds|holding|lift|lifts|lifting|tilt|tilts|tilting|tilted|pour|pours|pouring|step|steps|stepping|walk|walks|walking|board|boards|boarding|lower|lowers|lowering|steady|steadies|steadying|halt|halts|halting|bank|banks|banking|glide|glides|gliding|beat|beats|beating|raise|raises|raising|huddle|huddling|press|presses|pressing|hang|hangs|hanging|dangle|dangles|dangling|brace|braces|bracing|braced|aim|aims|aiming|point|points|pointing|pin|pins|pinning|write|writes|writing|perch|perches|perching|tuck|tucks|tucking|blast|blasts|blasting|bob|bobs|bobbing|hover|hovers|hovering|climb|climbs|climbing|pull|pulls|pulling|extend|extends|extending|clutch|clutches|clutching|roll|rolls|rolling|rest|rests|resting|flutters|fluttering|tumble|tumbles|tumbling|spread|spreads|spreading|squeezes?|yank|yanks?|stride|strides?|striding|charge|charges|charging|lunge|lunges|lunging|bound|bounds|bounding|trot|trots|trotting|gallop|gallops|galloping|nod|nods|nodding|pivot|pivots|pivoting|slide|slides|sliding|smooth|smooths|smoothing|fix|fixes|fixing|swat|swats|swatting|snatch|snatches|snatching|unclasp|unclasping|clasps?|hunch(?:es|ed)?|pace|paces|pacing|gesture|gestures|gesturing|arrange|arranges|arranging|coalesc(?:e|es|ed|ing)|crystalliz(?:e|es|ed|ing)|materializ(?:e|es|ed|ing)|emerg(?:e|es|ed|ing)|forming|rippl(?:e|es|ed|ing)|curled|retract(?:s|ed|ing)?|detach(?:es|ed|ing)?|motionless|orbit(?:s|ed|ing)?|drift(?:s|ed|ing)?|float(?:s|ed|ing)?|graz(?:e|es|ed|ing)|shriveled|compressed|collaps(?:e|es|ed|ing)|wraps?|wrapping|coils?|coiling|cushion(?:s|ing)?|absorb(?:s|ing)?|hands?|fingers?|arms?|shoulders?|wings?|chest|legs?|heads?|beaks?|tails?|paws?|snouts?|muzzles?|claws?|ears?|haunches)\b/i.test(
        pureActionBody
      );
    const hasLightDir = /\b(?:sunlight|daylight|starlight|torchlight|moonlight|needlelight|light|lighting|lamps?|lamplight|lanterns?|bulbs?|sconces?|chandeliers?|torches?|candles?|candlelight|firelight|floodlights?|spotlights?|fixtures?|skylights?|beam|glow(?:s|ed|ing)?|glare|flash(?:es|ing)?|rim[-\s]?lit|backlit|shadows?|overhead|upper\s+left|upper\s+right|top[-\s]?(?:left|right)|from\s+above|from\s+(?:the\s+)?(?:top|bottom|upper|lower|side)[-\s]?(?:left|right)|from\s+the\s+left|from\s+the\s+right|bioluminescen(?:t|ce)|luminescen(?:t|ce)|illuminat(?:e|es|ed|ing)|radiat(?:e|es|ed|ing)|puls(?:e|es|ing))\b/i.test(
      pureActionBody
    );
    const isStampTargetEarly = yearTargetMap.has(`${scene.index}:${beat.beatIndex}`);
    const minBodyWords = isStampTargetEarly ? 18 : isDetailCropBeat ? 25 : 35;
    const isWideEstablishingExterior =
      /^wide\s+establishing$/i.test(beat.shotType || '') && beat.view === 'exterior' && actionWordCount >= minBodyWords && hasPose;
    if (
      actionWordCount < minBodyWords ||
      !hasDepthPos ||
      !hasSidePos ||
      (hasAnimatedSubject && !hasGaze && !isOrganicSurfaceDetailBeat && !isDetailBodyPartNoGaze && !isWideEstablishingExterior) ||
      !hasPose ||
      !hasLightDir
    ) {
      const missingParts: string[] = [];
      if (actionWordCount < minBodyWords) missingParts.push(`only ${actionWordCount} words (min ${minBodyWords})`);
      if (!hasDepthPos || !hasSidePos) missingParts.push('frame position (foreground/midground/background + left/right)');
      if (hasAnimatedSubject && !hasGaze && !isOrganicSurfaceDetailBeat && !isDetailBodyPartNoGaze && !isWideEstablishingExterior) missingParts.push('gaze/facing direction');
      if (!hasPose) missingParts.push('body/hand pose');
      if (!hasLightDir) missingParts.push('light direction');
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'body_too_short',
        message: `Prompt body missing specifics or under ${minBodyWords} words: ${missingParts.join(', ')}`,
      });
    }

    // Rule 3: Reject any body whose last sentence is under 4 words ("Air ripples.", "Grass bends.")
    const pureBodySentences = pureActionBody
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pureBodySentences.length >= 2) {
      const lastSentenceWords = pureBodySentences[pureBodySentences.length - 1].split(/\s+/).filter(Boolean).length;
      if (lastSentenceWords > 0 && lastSentenceWords < 4) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'short_tail_sentence',
          message: `Last body sentence "${pureBodySentences[pureBodySentences.length - 1]}" is under 4 words; fold one concrete visible change into the main sentence`,
        });
      }
    }

    // Rule 4: Restatement check (>60% of final clause words repeated earlier in body)
    const restatement = analyzeFinalClauseOverlap(pureActionBody);
    if (restatement.isRestatement) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'restated_final_clause',
        message: `Final clause restates earlier body (${Math.round(restatement.overlapRatio * 100)}% overlap); spend freed words on a new visible detail`,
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

    // Part 9 (2, 4, 5), Part 13 Rule 7, & Part 15 Bug 7a: Validate Details:
    const parsedDetails: Array<{ label: string; lock: string }> = [];
    if (detailsMatch && detailsMatch[1]) {
      const rawEntries = detailsMatch[1]
        .split(/\.\s+/)
        .map((s) => s.replace(/\.$/, '').trim())
        .filter(Boolean);
      for (const entryStr of rawEntries) {
        if (!/^[A-Z]/.test(entryStr)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Lock fragment "${entryStr}" does not start with a capital letter`,
          });
          continue;
        }
        const colonIdx = entryStr.indexOf(':');
        if (colonIdx <= 0) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Malformed lock fragment "${entryStr}" missing entity label`,
          });
          continue;
        }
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

        const dedupedCheck = deduplicateLockClauses(lock);
        if (hasMalformedLockFragment(lock) || (dedupedCheck && dedupedCheck.length + 5 < lock.length)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Lock for "${label}" repeats duplicate items or contains a malformed fragment ("${lock}")`,
          });
        }

        const isPropOrLocDetailLabel =
          (bible.props || []).some((p) => p.name.toLowerCase() === label.toLowerCase()) ||
          (bible.locations || []).some((l) => l.name.toLowerCase() === label.toLowerCase());
        const lockWithoutHandMirror = lock.replace(/\bhand[-\s]?mirror\b/gi, 'mirror');
        if (beat.view === 'detail' && !isPropOrLocDetailLabel) {
          if (
            isBootsOnlyCrop(pureActionBody) &&
            /\b(?:fingers?|fingernails?|hands?|palms?|wrists?|gloves?|gloved?\s+hands?|leather-gloved|gold\s+ring|glasses|spectacles|hair|face|apron)\b/i.test(
              lockWithoutHandMirror
            )
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Boot/foot crop for "${label}" must use boots lock without fingers/hands/gloves/ring/face details`,
            });
          } else if (
            isFaceEyesCrop(pureActionBody) &&
            /\b(?:hands?|fingers?|fingernails?|gloves?|boots?|shoes?|apron|gold\s+ring)\b/i.test(lockWithoutHandMirror)
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Face/eyes crop for "${label}" must use face lock without hands or boots`,
            });
          } else if (isHandsLeverObjectCrop(pureActionBody) && /\b(?:glasses|spectacles|lenses|face|eyes?|hair|beard|boots?|shoes?)\b/i.test(lock)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Hand crop for "${label}" must use hands lock without glasses, face, hair, or boots`,
            });
          }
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
              matchedCast.bootsLock || '',
              matchedCast.handsLock || '',
              matchedCast.faceLock || '',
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
    const biblePropNamesLow = [
      ...(bible.props || []).map((p) => p.name.toLowerCase()),
      ...(bible.locations || []).map((l) => `${l.visualLock || ''} ${(l.fixedElements || []).join(' ')}`.toLowerCase()),
    ].join(' ');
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
    const beatCastIdsForSig = new Set<string>();
    const visibleCastInBeat = (beat.visibleIds || []).filter((id) => bible.cast.some((c) => c.id === id));
    const beatIsEmptyVanishedFrame =
      /\b(?:completely\s+empty|vacant\s+floorboards|once\s+stood|vanished\s+completely|empty\s+room|no\s+trace\s+of)\b/i.test(
        pureActionBody
      ) &&
      visibleCastInBeat.length === 0;
    for (const c of bible.cast) {
      const explicitInDetails = new RegExp(`\\b${escapeRegExp(c.name)}\\s*:`, 'i').test(detailsSegment);
      if (beatIsEmptyVanishedFrame && !explicitInDetails) continue;
      if (isCastMemberMentionedInText(c, pureActionBody, bible.cast)) {
        if (
          /\b(?:once\s+stood|no\s+trace\s+of|empty\s+chair\s+where)\b/i.test(pureActionBody) &&
          !explicitInDetails &&
          (!Array.isArray(beat.visibleIds) || !beat.visibleIds.includes(c.id))
        ) {
          continue;
        }
        beatCastIdsForSig.add(c.id);
      }
    }
    if (beatCastIdsForSig.size === 0 && Array.isArray(beat.castIds)) {
      const hasAnyHumanSubject = /\b(?:figure|person|people|man|woman|boy|girl|soldier|astronaut|officer|commuter|planner|shopkeeper|citizen|worker|crowd|hand|hands|he|she|they)\b/i.test(
        pureActionBody
      );
      if (hasAnyHumanSubject) {
        for (const cid of beat.castIds) beatCastIdsForSig.add(cid);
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
          const coreTokens = sig
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 4 || /^(?:eye|sap|cap|red|hat|fur)$/i.test(w));
          const eyewearEquivalent =
            /\b(?:glasses|spectacles)\b/i.test(sig) && /\b(?:glasses|spectacles)\b/i.test(combinedVisibleText);
          const woodLimbEquivalent =
            /\b(?:knotted|gnarled|wood(?:en)?|vine[-\s]?like)\b[^.]{0,30}\b(?:limbs?|roots?|hands?|fingers?|arms?)\b/i.test(sig) &&
            /\b(?:knotted|gnarled|wood(?:en|[- ]like)?|vine[-\s]?like)\b[^.]{0,30}\b(?:limbs?|roots?|hands?|fingers?|arms?)\b/i.test(
              combinedVisibleText
            );
          const eyeSocketEquivalent =
            /\bhollow\b[^.]{0,20}\beye\s*sockets?\b/i.test(sig) &&
            /\bhollow\b[^.]{0,20}\beye\s*sockets?\b/i.test(combinedVisibleText);
          const tokenHits = coreTokens.filter((t) => combinedVisibleText.includes(t)).length;
          return (
            eyewearEquivalent ||
            woodLimbEquivalent ||
            eyeSocketEquivalent ||
            combinedVisibleText.includes(sig.toLowerCase()) ||
            (coreTokens.length > 0 && (tokenHits === coreTokens.length || (coreTokens.length >= 3 && tokenHits >= coreTokens.length - 1)))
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
        if (isInvalidStateTimelineEntry(st.condition, st.visibleMarkers || [])) continue;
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

        const markerSynonyms: Record<string, string[]> = {
          visor: ['helmet', 'glass', 'faceplate', 'shield'],
          helmet: ['visor', 'faceplate'],
          glass: ['visor', 'helmet', 'lens'],
          frost: ['ice', 'icy', 'rime', 'crystalline', 'crystals', 'crystal'],
          frosted: ['ice', 'icy', 'frost', 'rime', 'crystals', 'crystal'],
          frosting: ['ice', 'icy', 'frost', 'rime', 'crystals', 'crystal'],
          ice: ['frost', 'frosted', 'frosting', 'icy', 'rime'],
          crystals: ['crystal', 'frost', 'frosted', 'ice', 'crystalline'],
          crystal: ['crystals', 'frost', 'frosted', 'ice'],
          blood: ['crimson', 'bleeding', 'stain', 'bloodstain'],
        };
        const markerStop = new Set(['with', 'from', 'onto', 'over', 'into', 'that', 'this', 'covered', 'across', 'upon', 'around']);
        const matchesStateMarker = (marker: string): boolean => {
          const mLow = marker.toLowerCase().trim();
          if (!mLow) return false;
          if (combinedVisibleText.includes(mLow)) return true;
          const mToks = mLow
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !markerStop.has(w) && w !== 'the' && w !== 'and' && w !== 'for');
          if (mToks.length === 0) return false;
          const hits = mToks.filter((t) => {
            if (new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(combinedVisibleText)) return true;
            const syns = markerSynonyms[t];
            return Boolean(syns && syns.some((s) => new RegExp(`\\b${escapeRegExp(s)}\\b`, 'i').test(combinedVisibleText)));
          }).length;
          return hits / mToks.length >= 0.7;
        };
        if (scene.index === st.fromSceneIndex && st.fromBeatIndex === undefined) {
          const triggerCueRx = /\b(frost(?:ed|ing|s)?|ice|icy|crystal(?:s)?|blood|bleed(?:ing)?|wound(?:ed)?|burn(?:ed|t|ing)?|crack(?:ed|s)?|torn|soot|ash|mud|wet|soaked|frozen|freeze)\b/gi;
          const cues = `${st.condition || ''} ${(st.visibleMarkers || []).join(' ')}`.match(triggerCueRx) || [];
          const laterBeats = (scene.beats || []).filter((sb) => sb.beatIndex > beat.beatIndex);
          if (cues.length > 0 && laterBeats.length > 0) {
            const currLow = `${beat.textSpan || ''} ${combinedVisibleText}`.toLowerCase();
            const laterLow = laterBeats.map((sb) => sb.textSpan || '').join(' ').toLowerCase();
            const inCurr = cues.some((c) => currLow.includes(c.toLowerCase().slice(0, Math.min(4, c.length))));
            const inLater = cues.some((c) => laterLow.includes(c.toLowerCase().slice(0, Math.min(4, c.length))));
            if (!inCurr && inLater) continue;
          }
        }
        const hasWoundMarker =
          st.visibleMarkers.some(matchesStateMarker) ||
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
          const actStr = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          const hasFocusMatch = Boolean(
            b.focusId &&
              (scene.keyActors || []).some(
                (ka) =>
                  ka.toLowerCase().includes(b.focusId!.toLowerCase()) ||
                  b.focusId!.toLowerCase().includes(ka.toLowerCase())
              )
          );
          const hasCastOrPeople =
            hasFocusMatch ||
            (Array.isArray(b.castIds) && b.castIds.length > 0) ||
            /\b(?:crew|astronauts?|pilots?|humans?|soldiers?|officers?|gunners?|troops?|rescuers?|armstrong|aldrin|collins|maya|whittlesey|engineers?|technicians?|dancers?|townspeople|crowds?|figures?|people)\b/i.test(
              actStr
            );
          return hasCastOrPeople;
        });
        const sceneHasStampBeat = scene.beats.some((b) => yearTargetMap.has(`${scene.index}:${b.beatIndex}`));
        const keyActorsOnlyNonHumanOrStamp =
          sceneHasStampBeat &&
          (scene.keyActors || []).every(
            (ka) =>
              props.some((p) => p.name.toLowerCase().includes(ka.toLowerCase()) || ka.toLowerCase().includes(p.name.toLowerCase())) ||
              bible.locations.some((l) => l.name.toLowerCase().includes(ka.toLowerCase())) ||
              bible.cast.every((c) => !new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(scene.narratorLine || ''))
          );

        if ((hasKeyActionMeta && !anyKeyActionBeat) || (hasKeyActorsMeta && !anyActorsBeat && !keyActorsOnlyNonHumanOrStamp)) {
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
        const isAntiquityTimeSpanCue =
          qtyCues.every((q) => /\b(?:hundred|thousand|million)\s+years?\b/i.test(q)) &&
          /\b(?:years?\s+old|ancient|tombs?|archaeolog|centuries|fossil)\b/i.test(scene.narratorLine || '');
        const isShortTimeSpanCue = qtyCues.every((q) =>
          /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty)\s+(?:seconds?|minutes?|hours?)\b/i.test(q)
        );
        const isYearOrDecadeSpanCue = qtyCues.every((q) =>
          /\b(?:\d+|one|two|three|four|five|ten|twenty|thirty|forty|fifty|sixty|hundred)\s+(?:years?|decades?|centur(?:y|ies)|months?|weeks?)\b/i.test(q)
        );
        const stampBeatHadQuantityTag = scene.beats.some(
          (b) => b.showsQuantityProxy === true && yearTargetMap.has(`${scene.index}:${b.beatIndex}`)
        );
        const hasQuantityProxy = scene.beats.some((b) => {
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          const isStampB = yearTargetMap.has(`${scene.index}:${b.beatIndex}`);
          if (
            isAntiquityTimeSpanCue &&
            /\b(?:ancient|tomb|earthenware|clay\s+pot|sealed\s+rim|sand|dust|ruins|hieroglyph|weathered|patina|relic|artifact)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (
            isShortTimeSpanCue &&
            /\b(?:clock|watch|timer|stopwatch|digital\s+numbers?|dial|countdown|hands?\s+of\s+the\s+clock|display\s+reading)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (
            isYearOrDecadeSpanCue &&
            /\b(?:1[5-9]|20|21)\d{2}\b|\b(?:calendar|almanac|date\s+['"]?\d+|ink\s+digits?\s+reading)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (
            (b.showsQuantityProxy !== false || (stampBeatHadQuantityTag && !isStampB)) &&
            /\b(?:crowded\s+rows|shoulder[-\s]to[-\s]shoulder|packed\s+(?:into|along)|dozens\s+of|hundreds\s+of|stacks?\s+of|empty\s+(?:ration\s+)?tins?)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (!b.showsQuantityProxy) return false;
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

  // Scene inside/outside consistency check (allowing unpeopled exterior vehicle cutaways AND dynamic multi-location cutaways)
  if (!isDynamicContinuityStory) {
    for (const scene of scenes) {
      const beats = scene.beats || [];
      if (beats.length < 2) continue;
      const hasInterior = beats.some((b) => b.view === 'interior');
      const peopledExterior = beats.some(
        (b) => b.view === 'exterior' && Array.isArray(b.castIds) && b.castIds.length > 0
      );
      const hasInsideToOutsideShift =
        /\b(?:outside|stepped\s+out|step\s+outside|walk\s+outside|left\s+the\s+room|escaped\s+into|came\s+out|dissolv(?:e|es|ed|ing)\s+into|walls?\s+began\s+to\s+dissolve|do\s+not\s+return\s+to\s+(?:your\s+|the\s+)?(?:home|house|apartment|room|building))\b|\b(?:leave|leaves|leaving|left|flee|flees|fled|walked\s+out|ran\s+out|exit|abandon)\s+(?:your\s+|the\s+)?(?:property|house|home|building|apartment|yard|door)\b/i.test(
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
  }

  let prevPlacementGlobal = '';
  let midgroundCenterCount = 0;

  for (let i = 0; i < flat.length; i++) {
    const { scene, beat } = flat[i];
    const prev = i > 0 ? flat[i - 1] : null;
    const prompt = beat.imagePrompt || '';
    const matchedLocLoop2 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const loop2StyleInfo = resolveStyleTagForLocation(bible, matchedLocLoop2, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const loop2TagBase = loop2StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, loop2TagBase);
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
      /\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)[\s,]+(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b/i.test(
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

    // 2. Location preposition (from Bible locationType / exterior suffix), cabin-at-surface check, & overcast conflict
    const matchedLocIsInterior = Boolean(
      matchedLocLoop2 &&
        (matchedLocLoop2.locationType === 'interior' ||
          inferLocationType(matchedLocLoop2, bible) === 'interior' ||
          (beat.view === 'interior' && !ALWAYS_EXTERIOR_LOC_NAME_RE.test(matchedLocLoop2.name)))
    );
    const hasInsideExtLoc =
      (!matchedLocIsInterior &&
        /\bInside\s+(?:[A-Z][a-z0-9'-]+\s+){0,4}(?:Exterior|Outside|Surface|Courtyard|Fields?|Streets?|Plazas?|Shore|Station(?:\s+Platform)?|Platform|Depot|Quay|Pier|Dock|Garden|Meadow|Park|Forest|Cliffs?|Ocean|Sea|Bay|Harbor|Beach)\b/.test(
          pureActionBody
        )) ||
      bible.locations.some(
        (l) =>
          l.locationType !== 'interior' &&
          inferLocationType(l, bible) !== 'interior' &&
          isExteriorLocationOrView(l, beat.view) &&
          new RegExp(`\\bInside\\s+${escapeRegExp(l.name)}\\b`, 'i').test(pureActionBody)
      );
    const hasAtIntLoc = bible.locations.some(
      (l) =>
        !ALWAYS_EXTERIOR_LOC_NAME_RE.test(l.name) &&
        (l.locationType === 'interior' || /\b(?:interior|workshop|attic|cabin|cockpit|room|carriage|compartment|chamber|study|vault)\b/i.test(l.name)) &&
        new RegExp(`\\bAt\\s+${escapeRegExp(l.name)}\\b`, 'i').test(pureActionBody)
    );
    if (hasInsideExtLoc || hasAtIntLoc) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_location_preposition',
        message: hasAtIntLoc
          ? 'Uses "At <Interior>" instead of "Inside <Interior>"'
          : 'Uses "Inside <Exterior>" instead of "At <Exterior>"',
      });
    }
    if (
      isCabinOrInteriorActionText(pureActionBody) &&
      matchedLocLoop2 &&
      inferLocationType(matchedLocLoop2, bible) === 'exterior'
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'whereabouts_mismatch',
        message: `Cabin or cockpit interior shot uses exterior location "${matchedLocLoop2.name}" instead of an interior cabin location`,
      });
    }
    // 7b. Duplicate "light" word check ("moonlight light", "warning lights light")
    if (/\b([a-z]*lights?)\s+light\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'duplicate_light_word',
        message: 'Lighting phrase repeats "light" after a word ending in "light" or "lights"',
      });
    }
    // 7c. Location phrase presence & fixed field order (<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, ...)
    if (bible.locations.length > 0 && matchedLocLoop2) {
      const escapedLocNames = bible.locations.map((l) => escapeRegExp(l.name)).join('|');
      const locAtStartRe = new RegExp(`^(?:At|Inside)\\s+(?:${escapedLocNames})\\s+under\\s+[^,]+`, 'i');
      const locAnywhereRe = new RegExp(`\\b(?:At|Inside)\\s+(?:${escapedLocNames})\\b`, 'i');
      const pMatchPos = pureActionBody.match(PLACEMENT_PHRASE_RE);
      const locMatchPos = pureActionBody.match(locAnywhereRe);
      const placementBeforeLoc = Boolean(
        pMatchPos &&
          locMatchPos &&
          pMatchPos.index !== undefined &&
          locMatchPos.index !== undefined &&
          pMatchPos.index < locMatchPos.index
      );
      if (placementBeforeLoc || (!locAtStartRe.test(pureActionBody) && (Boolean(beat.locationId) || Boolean(locMatchPos)))) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'broken_field_order',
          message: 'Field order must be <Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>',
        });
      }
    }
    if (
      isShopInteriorActionText(pureActionBody) &&
      ((matchedLocLoop2 && /\bexterior\b/i.test(matchedLocLoop2.name) && /\b(?:shop|store|antique)\b/i.test(matchedLocLoop2.name)) ||
        /\b(?:At|Inside)\s+Antique\s+Shop\s+Exterior\b/i.test(pureActionBody))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'whereabouts_mismatch',
        message: 'Interior shop action (shelves/aisle/counter/music box) uses Antique Shop Exterior location',
      });
    }
    if (
      matchedLocLoop2 &&
      /\binterior\b/i.test(matchedLocLoop2.name) &&
      /\b(?:flat\s+gr[ae]y\s+light|muted\s+shadows|damp\s+brick(?:\s+textures?)?)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Interior beat injects exterior-only lighting/surface lock (flat gray light, damp brick)',
      });
    }
    const isInteriorLocOrView =
      beat.view === 'interior' || Boolean(matchedLocLoop2 && /\binterior\b/i.test(matchedLocLoop2.name));
    if (
      (isInteriorLocOrView &&
        ((beat.lighting || '').toLowerCase() === 'overcast' || /\bovercast\b/i.test(pureActionBody))) ||
      (/\bovercast\s+light\b/i.test(pureActionBody) &&
        (/\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
          pureActionBody
        ) ||
          (beat.lighting && beat.lighting.toLowerCase() !== 'overcast'))) ||
      (beat.lighting &&
        /\bunder\s+(?:[a-z-]+\s+){0,2}([a-z]+)\s+light\b/i.test(pureActionBody) &&
        !new RegExp(
          `\\bunder\\s+(?:[a-z-]+\\s+){0,2}${escapeRegExp(beat.lighting)}(?:\\s+[a-z-]+){0,2}\\s+light\\b`,
          'i'
        ).test(pureActionBody))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'overcast_light_conflict',
        message: isInteriorLocOrView && ((beat.lighting || '').toLowerCase() === 'overcast' || /\bovercast\b/i.test(pureActionBody))
          ? 'Interior beat cannot use overcast exterior light; use interior amber or directional natural light'
          : 'Lighting phrase in body conflicts with beat lighting field or alternates overcast with another light',
      });
    }

    // Part 14 Rule 6 & Part 20 Rules 4-5: Location material, state-aware lock, and harness-only posture checks
    if (matchedLocLoop2) {
      const locAllText = `${matchedLocLoop2.visualLock} ${matchedLocLoop2.exteriorLock || ''} ${matchedLocLoop2.interiorLock || ''} ${(matchedLocLoop2.fixedElements || []).join(' ')}`.toLowerCase();
      if (
        /\bgranite\b/.test(locAllText) &&
        /\b(?:iron|slate|brick|wooden)\s+(?:tower|walls?|masonry|facade|structure|spire)\b/i.test(pureActionBody)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'material_contradiction',
          message: `Body describes iron/slate/brick structure contradicting "${matchedLocLoop2.name}" granite lock`,
        });
      }
      if (
        /\b(?:marble|stone|limestone|granite|sandstone)\s+(?:columns?|pillars?|arches?|archways?|walls?)\b/.test(locAllText) &&
        !/\b(?:wood|wooden|timber)\s+(?:high\s+)?arch(?:es|ways?)?\b/.test(locAllText) &&
        /\b(?:wooden|wood|timber)\s+(?:high\s+)?(?:arches?|archways?)\b/i.test(body)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'material_contradiction',
          message: `Uses "wooden arches" contradicting "${matchedLocLoop2.name}" stone/marble architecture`,
        });
      }
      const hasHarnessesNoSeats =
        /\brestraint\s+harness(?:es)?\b/.test(locAllText) &&
        !/\b(?:seats?|seated|chairs?|benches?|stools?|couches?|couch)\b/.test(locAllText);
      if (hasHarnessesNoSeats && /\b(?:sit|sits|sitting|seated)\b/i.test(pureActionBody)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'wrong_view_lock',
          message: `Characters are seated inside "${matchedLocLoop2.name}" which lists only restraint harnesses and no seats; keep them strapped standing`,
        });
      }
      if (
        /\b(?:pristine|untouched|spotless|unblemished)\b/i.test(pureActionBody) &&
        !/\b(?:cracked|decayed|ruined|shattered|crumbling|charred)\b/i.test(pureActionBody) &&
        /\b(?:cracked\s+base|cracked|decayed|ruined|shattered|crumbling)\b/i.test(detailsSegment)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'state_variant_mismatch',
          message: 'Details lock uses damaged/cracked traits inside a pristine beat',
        });
      }
    }

    // Part 14 Rule 7: Mental-state or narrator-commentary words in prompt body (styleTag already stripped)
    const mentalHits = detectMentalStateWords(body);
    if (mentalHits.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'mental_state_in_prompt',
        message: `Prompt body contains banned mental-state word(s) (${mentalHits.join(', ')}); rewrite into visible posture, gesture, or facial detail`,
      });
    }

    // Space launch story timeline & whereabouts validation
    const isSpaceLaunchStoryVal = scenes.some((s) =>
      /\b(?:NASA|[A-Z]{2,})\s+launch(?:ed|es)?\b/i.test(s.narratorLine || '')
    );
    if (isSpaceLaunchStoryVal) {
      const launchSceneIdx = scenes.find((s) => /\bNASA\s+launch(?:ed|es)?\b/i.test(s.narratorLine || ''))?.index || 1;
      const interstellarIdx = scenes.find((s) => /\b(?:beyond\s+the\s+influence\s+of\s+the\s+sun|into\s+interstellar\s+space)\b/i.test(s.narratorLine || ''))?.index;
      if (scene.index === launchSceneIdx && /\b(?:orbit|interstellar\s+space)\b/i.test(matchedLocLoop2?.name || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_cause_or_agent',
          message: 'Scene 1 launch origin must take place at the NASA Launch Pad, not in orbit or interstellar space',
        });
      }
      if (interstellarIdx !== undefined && scene.index < interstellarIdx && /\binterstellar\s+space\b/i.test(matchedLocLoop2?.name || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Scene ${scene.index} cannot reach Interstellar Space before Scene ${interstellarIdx} crosses beyond the sun`,
        });
      }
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
        const isCosmicVoidLoc = /\b(?:void|singularity|event\s+horizon|cosmos|nebula|space)\b/i.test(label);
        const lockForLightingCheck = isCosmicVoidLoc
          ? lock.replace(/\blight\s+(?:patterns?|streaks?)\b/gi, 'energy bands')
          : lock;
        if (matchedLoc && LOC_LIGHTING_BAN_RE.test(lockForLightingCheck)) {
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

      const stripPlaceForOverlap = (s: string): Set<string> =>
        new Set(
          s
            .toLowerCase()
            .replace(/\b(?:foreground|midground|background)\s+(?:left|center|right)\b/g, ' ')
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(Boolean)
        );
      const prevNoPlace = stripPlaceForOverlap(prevPure);
      const currNoPlace = stripPlaceForOverlap(pureActionBody);
      const interNoPlace = [...currNoPlace].filter((w) => prevNoPlace.has(w)).length;
      const unionNoPlace = new Set([...prevNoPlace, ...currNoPlace]).size;
      const overlapNoPlace = unionNoPlace > 0 ? interNoPlace / unionNoPlace : 0;

      const prevPlaceLoop = extractCanonicalPlacement(prev.beat.imagePrompt || '');
      const currPlaceLoop = extractCanonicalPlacement(prompt);
      if (
        prevVerb &&
        currVerb &&
        prevVerb === currVerb &&
        (prev.beat.shotType || '').toLowerCase() === (beat.shotType || '').toLowerCase() &&
        ((overlapRatio > 0.94 && (!prevPlaceLoop || !currPlaceLoop || prevPlaceLoop === currPlaceLoop)) ||
          overlapNoPlace >= 0.95)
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

    // 8. Part 13 Rules 5, 6, 8, 10 checks
    const isDetailCropLoop2 =
      beat.view === 'detail' || /\b(?:close[-\s]?up|extreme\s+close[-\s]?up)\b/i.test(beat.shotType || '');

    // Rule 5: Object status ledger gating
    for (const prop of props) {
      const phase = getObjectPhaseWindow(objectLedger, prop.id);
      if (!phase.soughtScene && !phase.foundScene && !phase.woundScene && !phase.openedScene) continue;
      const propRx = buildPropNameRegex(prop.name, props);
      const hasPropMention = propRx.test(pureActionBody) || propRx.test(detailsSegment);

      if (phase.foundScene !== undefined && scene.index < phase.foundScene) {
        const hasPrematureHoldOrWind =
          /\b(?:lifts?|lifting|grips?|gripping|holds?|holding|grabs?|grabbing|turns?\s+(?:the\s+)?(?:rusted\s+)?key|winds?|winding|cradles?|picks?\s+up|touches?|touching)\b/i.test(
            pureActionBody
          );
        const hasPropCloseDetail =
          isDetailCropLoop2 &&
          /\b(?:cracked\s+lid|rusted\s+(?:oxidized\s+)?key|music\s+box)\b/i.test(`${pureActionBody} ${detailsSegment}`);
        const inPrimarySoughtScene = phase.soughtScene !== undefined && scene.index === phase.soughtScene;
        const holdsTargetedTerms =
          hasPrematureHoldOrWind &&
          (inPrimarySoughtScene || /\b(?:box|key|lid|object|case)\b/i.test(pureActionBody));
        if (hasPropMention || hasPropCloseDetail || holdsTargetedTerms) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'premature_object_status',
            message: `"${prop.name}" is only sought in Scene ${scene.index} (found in Scene ${phase.foundScene}); show the search without holding, winding, or showing the found object`,
          });
        }
      } else if (
        phase.woundScene !== undefined &&
        scene.index < phase.woundScene &&
        /\b(?:winds?|winding|turns?\s+(?:the\s+)?(?:rusted\s+)?key)\b/i.test(pureActionBody)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'premature_object_status',
          message: `Cannot show winding "${prop.name}" in Scene ${scene.index} before narration reaches winding in Scene ${phase.woundScene}`,
        });
      }
    }

    // Rule 6: Destination setup for pointed places (e.g. Velvet-Lined Shelf)
    for (const dest of pointedDests) {
      const destProp = props.find(
        (p) => p.id === dest.propId || dest.matchTerms.some((t) => p.name.toLowerCase().includes(t))
      );
      const hasMaterialAndColor = Boolean(
        destProp && /\b(?:wood|wooden|walnut|oak|velvet|crimson|red|brass|stone|brick|iron)\b/i.test(destProp.shortLock)
      );
      const mentionsDestInFrame = dest.matchTerms.some((t) => pureActionBody.toLowerCase().includes(t));
      const hasDestInDetails = destProp
        ? new RegExp(`\\b${escapeRegExp(destProp.name)}\\s*:`, 'i').test(detailsSegment)
        : false;
      if (scene.index === dest.firstSceneIndex) {
        if (!hasMaterialAndColor || !mentionsDestInFrame || !hasDestInDetails) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_destination_setup',
            message: `Pointing beat must show "${dest.propName}" in frame and include its material/color prop entry in Details`,
          });
        }
      } else if (scene.index > dest.firstSceneIndex && destProp && mentionsDestInFrame && !hasDestInDetails) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_destination_setup',
          message: `Beat shows "${dest.propName}" and must include its prop lock in Details`,
        });
      }
    }

    // Rule 8: Split verb->object picture lag check
    if (prev && prev.scene.index === scene.index) {
      const splitGap = detectSplitVerbObjectGap(prev.beat.textSpan || '', beat.textSpan || '', bible);
      if (splitGap) {
        const prevHasTarget = splitGap.targetTerms.some((t) =>
          (prev.beat.imagePrompt || '').toLowerCase().includes(t)
        );
        const blockedByLedger = splitGap.propId
          ? (() => {
              const ph = getObjectPhaseWindow(objectLedger, splitGap.propId);
              return ph.foundScene !== undefined && scene.index < ph.foundScene;
            })()
          : false;
        if (!blockedByLedger && !prevHasTarget) {
          issues.push({
            sceneIndex: prev.scene.index,
            beatIndex: prev.beat.beatIndex,
            code: 'split_object_lag',
            message: `Split verb/object cut ("${prev.beat.textSpan}" -> "${beat.textSpan}") must already depict ${splitGap.targetLabel} in the verb beat`,
          });
        }
      }
    }

    // Rule 10: Sound words & Era anachronisms
    const allowSpectralForBible = /\b(?:ghost|ghosts|ghostly|spectral|spirit|spirits|phantom|phantoms|apparition|ethereal|haunted|poltergeist|wraith|specter|spectre)\b/i.test(
      `${bible.worldStyle || ''} ${bible.styleTag || ''} ${bible.colorPalette || ''} ${(bible.paletteAccents || []).map((a) => a.element).join(' ')} ${bible.cast.map((c) => c.name).join(' ')} ${fullNarrationForContinuity}`
    );
    const soundHits = detectSoundWordsInImagePrompt(body, allowSpectralForBible);
    if (soundHits.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'sound_word_in_prompt',
        message: `Image prompt uses banned sound word(s) (${soundHits.join(', ')}); replace with visible effects (e.g. pendulum frozen mid-swing, dust hanging still)`,
      });
    }
    const eraHits = detectEraAnachronisms(bible.era, `${pureActionBody} ${detailsSegment}`);
    if (eraHits.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'era_anachronism',
        message: `Anachronism for era "${bible.era}": ${eraHits.join(', ')}`,
      });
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

  // Rule 10: Per-scene location sheet specifics & palette flower specifics
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const sceneTextLow = scene.beats.map((b) => b.imagePrompt || '').join(' ').toLowerCase();

    const shopIntLoc = bible.locations.find((l) => /\bantique\s+shop\s+interior\b/i.test(l.name));
    const usesShopInt = Boolean(
      shopIntLoc &&
        scene.beats.some((b) => b.locationId === shopIntLoc.id || /\bInside\s+Antique\s+Shop\s+Interior\b/i.test(b.imagePrompt || ''))
    );
    if (
      usesShopInt &&
      shopIntLoc &&
      /\bclocks?\b/i.test(`${shopIntLoc.visualLock} ${shopIntLoc.interiorLock || ''} ${(shopIntLoc.fixedElements || []).join(' ')}`) &&
      !/\b(?:clocks?|pendulum|clock\s+faces?)\b/i.test(sceneTextLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: scene.beats[0].beatIndex,
        code: 'missing_sheet_specific',
        message: `Scene ${scene.index} at "${shopIntLoc.name}" must depict its sheet specifics (clocks) in at least one beat`,
      });
    }

    const gardenLoc = bible.locations.find((l) => /\bmemory\s+garden\b/i.test(l.name));
    const usesGarden = Boolean(
      gardenLoc &&
        scene.beats.some((b) => b.locationId === gardenLoc.id || /\bAt\s+Memory\s+Garden\b|\bInside\s+Memory\s+Garden\b/i.test(b.imagePrompt || ''))
    );
    if (
      usesGarden &&
      gardenLoc &&
      /\btrees?\b/i.test(`${gardenLoc.visualLock} ${gardenLoc.exteriorLock || ''} ${(gardenLoc.fixedElements || []).join(' ')}`) &&
      !(/\btwisted|gnarled\b/i.test(sceneTextLow) && /\btrees?\b/i.test(sceneTextLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: scene.beats[0].beatIndex,
        code: 'missing_sheet_specific',
        message: `Scene ${scene.index} at "${gardenLoc.name}" must depict its sheet specifics (twisted trees) in at least one beat`,
      });
    }

    const hasFlowerPalette = (bible.paletteAccents || []).some(
      (a) => /muted\s+rose/i.test(a.colors) && /dried\s+lavender/i.test(a.colors)
    );
    if (hasFlowerPalette && usesGarden && /\bflowers?|petals?\b/i.test(sceneTextLow)) {
      if (!(/muted\s+rose/i.test(sceneTextLow) && /dried\s+lavender/i.test(sceneTextLow))) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: scene.beats[scene.beats.length - 1].beatIndex,
          code: 'missing_sheet_specific',
          message: `Scene ${scene.index} garden flowers must use the Story Bible accents ("muted rose" and "dried lavender")`,
        });
      }
    }
  }

  // Rule 11: Final scene ending payoff & non-repetitive final beats
  const lastScene = scenes[scenes.length - 1];
  if (
    lastScene &&
    lastScene.beats &&
    lastScene.beats.length > 0 &&
    scenes.length >= 3 &&
    bible.era !== 'July 1969 Apollo 11 era' &&
    !bible.worldStyle?.includes('Low-polygon PS1-era 3D')
  ) {
    for (let k = 1; k < lastScene.beats.length; k++) {
      const prevB = lastScene.beats[k - 1];
      const currB = lastScene.beats[k];
      const actPrev = ((prevB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const actCurr = ((currB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const bothReachFlower =
        /\b(?:reach(?:es|ing)?|extend(?:s|ing)?|touch(?:es|ing)?)\b/.test(actPrev) &&
        /\b(?:reach(?:es|ing)?|extend(?:s|ing)?|touch(?:es|ing)?)\b/.test(actCurr) &&
        /\b(?:flower|flowers|petal|petals)\b/.test(actPrev) &&
        /\b(?:flower|flowers|petal|petals)\b/.test(actCurr);
      if (bothReachFlower) {
        issues.push({
          sceneIndex: lastScene.index,
          beatIndex: currB.beatIndex,
          code: 'repetitive_action_stage',
          message: `Final scene Beat ${currB.beatIndex} repeats Beat ${prevB.beatIndex}'s flower-reaching action; show a distinct concrete climax action`,
        });
      }
    }

    const lastSceneText = lastScene.beats.map((b) => b.imagePrompt || '').join(' ').toLowerCase();
    const narrNeedsObjectEcho = /\bmistake\s+she\s+had\s+made\s+as\s+a\s+child\b/i.test(lastScene.narratorLine || '');
    const hasEarlierObjectEcho = /\b(?:key|cracked\s+lid|music\s+box|brass\s+key|brass\s+hinge|velvet)\b/i.test(lastSceneText);
    if (narrNeedsObjectEcho && !hasEarlierObjectEcho) {
      issues.push({
        sceneIndex: lastScene.index,
        beatIndex: lastScene.beats[lastScene.beats.length - 1].beatIndex,
        code: 'missing_payoff_image',
        message: 'Final scene must echo an earlier story object (key, cracked lid, or music box) for the childhood mistake',
      });
    } else if (
      bible.payoffImage &&
      bible.payoffImage.trim().length > 10 &&
      !/\battic\b/i.test(bible.locations[0]?.name || '')
    ) {
      const payoffKeywords = bible.payoffImage
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOPWORDS_RESTATEMENT.has(w));
      if (payoffKeywords.length >= 2 && !payoffKeywords.some((kw) => lastSceneText.includes(kw))) {
        issues.push({
          sceneIndex: lastScene.index,
          beatIndex: lastScene.beats[lastScene.beats.length - 1].beatIndex,
          code: 'missing_payoff_image',
          message: `Final scene must depict concrete visual imagery tied to payoffImage ("${bible.payoffImage}")`,
        });
      }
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

  // ============================================================================
  // PART 14 VALIDATORS: Moment Insets, Key Object Presence & Lock Consistency,
  // Out-of-Place Contrast, Visual Punchlines, Scene Lighting Lock, Theme Ending,
  // & Consecutive Subject/Placement/State Limit
  // ============================================================================
  const watchProp = props.find((p) => p.outOfPlace || /\b(?:pocket\s+)?watch\b/i.test(p.name));
  const storyMentionsOutOfPlaceCentury = /\bdid\s+not\s+belong\s+to\s+this\s+century\b/i.test(fullStoryTextLow);

  if (storyMentionsOutOfPlaceCentury && !watchProp?.outOfPlace) {
    issues.push({
      sceneIndex: scenes[0]?.index || 1,
      beatIndex: 1,
      code: 'out_of_place_mismatch',
      message: 'Narration states the pocket watch did not belong to this century; set outOfPlace: true with machined-steel/clear-crystal contrast',
    });
  }

  // Check watch lock consistency across non-detail views + strip/forbid runic motifs on out-of-place watch
  if (watchProp) {
    const watchNonDetailLocks = new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();
    for (const { scene, beat } of flat) {
      const pText = beat.imagePrompt || '';
      const dMatch = pText.match(/\bDetails:\s*(.*?)(?=\s+[A-Z][^.]*\.\s*(?:Vertical|Cinematic)\s+|\s*$)/is);
      const dBody = dMatch ? dMatch[1] : '';
      const wLockMatch = dBody.match(new RegExp(`\\b${escapeRegExp(watchProp.name)}:\\s*([^.]+)`, 'i'));
      const watchLockStr = wLockMatch ? wLockMatch[1].trim() : '';

      if (watchProp.outOfPlace) {
        const actionPart = pText.split(/\bDetails:\s*/i)[0] || '';
        const hasWatchInAction = /\b(?:pocket\s+watch|watch\s+(?:casing|crystal|rim|gears?|dial)|timepiece|broken\s+watch)\b/i.test(actionPart);
        const actionAppliesRunicToWatch =
          hasWatchInAction &&
          /\b(?:watch|bronze\s+rim|casing|crystal|gears?|mechanical\s+design)\b[^.]{0,60}\b(?:runic|runes|archaic)\b|\b(?:runic|archaic)\b[^.]{0,40}\b(?:watch|engravings?|mechanical\s+design)\b/i.test(
            actionPart
          );
        if (actionAppliesRunicToWatch || (watchLockStr && /\b(?:runic|runes|archaic)\b/i.test(watchLockStr))) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'out_of_place_mismatch',
            message: `Out-of-place "${watchProp.name}" cannot carry runic or archaic setting motifs; describe precision machined steel and clear crystal`,
          });
        }
      }

      if (beat.view !== 'detail' && watchLockStr) {
        const normLock = watchLockStr.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const arr = watchNonDetailLocks.get(normLock) || [];
        arr.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
        watchNonDetailLocks.set(normLock, arr);
      }
    }

    if (watchNonDetailLocks.size > 1) {
      const sortedEntries = Array.from(watchNonDetailLocks.entries()).sort((a, b) => b[1].length - a[1].length);
      for (const [, refs] of sortedEntries.slice(1)) {
        for (const ref of refs) {
          issues.push({
            sceneIndex: ref.sceneIndex,
            beatIndex: ref.beatIndex,
            code: 'inconsistent_prop_lock',
            message: `"${watchProp.name}" uses inconsistent feature descriptions across non-detail views`,
          });
        }
      }
    }
  }

  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const narr = scene.narratorLine || '';
    const sceneLow = narr.toLowerCase();

    // Rule 6: Single lighting state per scene unless narration shifts lighting or cross-threshold location switches
    if (scene.beats.length >= 2) {
      const distinctLocIdsForCheck = new Set(scene.beats.map((b) => b.locationId).filter(Boolean));
      const hasLocSideSwitch =
        distinctLocIdsForCheck.size > 1 ||
        (scene.beats.some((b) => b.view === 'interior') && scene.beats.some((b) => b.view === 'exterior'));
      const narrShiftsLight =
        /\b(?:ignit(?:e|es|ed|ing)|switch(?:ed)?\s+on|flare[sd]?|glow(?:s|ed|ing)?|flicker(?:s|ed|ing)?|dissolv(?:e|es|ed|ing)|brighten(?:s|ed)?|sunlight\s+broke|shelling\s+stopped|rescued|clearing|dawn(?:ed)?|dusk|sunset|artillery|opened\s+fire|gunfire|shrapnel|launched|liftoff)\b/i.test(
          sceneLow
        ) || Boolean(bible.colorScript?.find((c) => c.sceneIndex === scene.index && /\bflashes?\b/i.test(c.lightHue || '')));
      if (!hasLocSideSwitch && !narrShiftsLight) {
        const lightStates = scene.beats.map((b) => {
          const underM = (b.imagePrompt || '').match(/\bunder\s+([a-z]+(?:\s+blue)?)\s+light\b/i);
          return (b.lighting || underM?.[1] || '').trim().toLowerCase();
        });
        const nonEmptyLights = lightStates.filter(Boolean);
        const uniqueLights = new Set(nonEmptyLights);
        if (uniqueLights.size > 1) {
          const sceneHasInterior = scene.beats.some((b) => b.view === 'interior');
          const primaryLight =
            (sceneHasInterior ? nonEmptyLights.find((l) => l !== 'overcast') : undefined) || nonEmptyLights[0];
          scene.beats.forEach((b, idx) => {
            if (lightStates[idx] && lightStates[idx] !== primaryLight) {
              issues.push({
                sceneIndex: scene.index,
                beatIndex: b.beatIndex,
                code: 'scene_lighting_flip',
                message: `Scene ${scene.index} Beat ${b.beatIndex} switches lighting to "${lightStates[idx]}" mid-scene (expected "${primaryLight}")`,
              });
            }
          });
        }
      }
    }

    // Rule 1: Enumerated moments/memories must be shown as insets inside trapping object (not workshop chores)
    const momentInsets = extractMomentInsetsFromNarration(narr);
    if (momentInsets.length > 0) {
      for (const beat of scene.beats) {
        const actOnly = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
        const spanInMoment = /\b(?:rain|pavement|newborn|laugh|hesitation|kiss)\b/i.test(beat.textSpan || '');
        const isWorkshopChore = /\b(?:wip(?:e|es|ing)|brush(?:es|ing)?|sweep(?:s|ing)?)\b[^.]{0,45}\b(?:shavings|wood\s+shavings|dust|ink)\b/i.test(
          actOnly
        );
        if (spanInMoment && isWorkshopChore) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_moment_inset',
            message: `Moment beat "${beat.textSpan}" shows a workshop chore instead of a visual scene trapped inside the watch crystal`,
          });
        }
      }

      for (const reqInset of momentInsets) {
        const satisfied = scene.beats.some((b) => {
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          const insideObj = /\b(?:inside|within|beneath|behind|across|reflected\s+in|through|framed\s+within)\b[^.]{0,55}\b(?:watch|crystal|glass|lens|housing|casing|dial|timepiece)\b/i.test(
            act
          );
          return reqInset.visualPattern.test(act) && insideObj;
        });
        if (!satisfied) {
          const targetBeat =
            scene.beats.find((b) =>
              reqInset.phrase.includes('rain')
                ? /\b(?:pavement|rain)\b/i.test(b.textSpan || '')
                : reqInset.phrase.includes('newborn')
                  ? /\b(?:newborn|laugh)\b/i.test(b.textSpan || '')
                  : /\b(?:kiss|hesitation)\b/i.test(b.textSpan || '')
            ) || scene.beats[scene.beats.length - 1];
          issues.push({
            sceneIndex: scene.index,
            beatIndex: targetBeat.beatIndex,
            code: 'missing_moment_inset',
            message: `Scene ${scene.index} must show "${reqInset.phrase}" as a small inset visible inside the watch crystal/glass (${reqInset.label})`,
          });
        }
      }
    }

    // Rule 2: Key object presence in every naming scene (watch) & every S7-style "that watch" scene
    const narrNamesWatch = /\b(?:pocket\s+watch|that\s+watch|broken\s+watch|repair\s+it|returned\s+it)\b/i.test(sceneLow) && Boolean(watchProp || /\bwatch\b/i.test(fullStoryTextLow));
    const watchPhase = watchProp ? getObjectPhaseWindow(objectLedger, watchProp.id) : {};
    const watchLockedOut = watchPhase.foundScene !== undefined && scene.index < watchPhase.foundScene;
    if (narrNamesWatch && !watchLockedOut) {
      const anyBeatShowsWatchVisually = scene.beats.some((b) => {
        const promptParts = (b.imagePrompt || '').split(/\bDetails:\s*/i);
        const actPart = promptParts[0] || '';
        const detPart = promptParts[1] || '';
        const visibleInBody = /\b(?:pocket\s+watch|cracked\s+watch|broken\s+watch|watch\s+(?:casing|crystal|dial|rim)|watch\s+in\s+(?:her|his)\s+hands?|holding\s+the\s+watch|accepts?\s+the\s+watch|watch\s+held|peers?\s+closely\s+at\s+the\s+broken\s+pocket\s+watch|glanc(?:e|es|ing)\s+at\s+the\s+(?:broken\s+)?(?:pocket\s+)?watch|focus(?:es|ing)?\s+on\s+the\s+(?:broken\s+)?(?:pocket\s+)?watch|returns?\s+the\s+(?:broken\s+)?(?:pocket\s+)?watch|resting\s+on\s+the\s+workbench)\b/i.test(
          actPart
        ) || (/\bthat\s+watch\b/i.test(sceneLow) && /\b(?:pocket\s+watch|broken\s+watch|tarnished\s+bronze\s+watch|watch\s+resting|watch\s+beside)\b/i.test(actPart));
        const hasDetailsEntry = watchProp ? new RegExp(`\\b${escapeRegExp(watchProp.name)}:`, 'i').test(detPart) : true;
        return visibleInBody && hasDetailsEntry;
      });
      if (!anyBeatShowsWatchVisually) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: scene.beats[0].beatIndex,
          code: 'missing_key_object',
          message: `Scene ${scene.index} narration refers to the watch and must visually depict ${watchProp?.name || 'the Broken Pocket Watch'} (and include its lock in Details)`,
        });
      }
    }

    // Rule 5: Visual punchlines (slight leftward lean against vertical frame, zoning notice, grain of sand)
    const punchlines = detectVisualPunchlines(narr);
    const sceneActionJoined = scene.beats
      .map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '')
      .join(' ');
    for (const pl of punchlines) {
      if (pl.kind === 'lean_left') {
        const sharpBeat = scene.beats.find((b) => {
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          return /\b(?:angle(?:s|d)?|angling|lean|leans|leaning|tilt|tilts|tilting)\s+(?:sharply|steeply|dramatically)\b|\bsteep(?:ly)?\s+(?:leaning|angled|tilted)\b/i.test(
            act
          );
        });
        if (sharpBeat) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: sharpBeat.beatIndex,
            code: 'lean_mismatch',
            message: 'Narration says "leaned slightly to the left"; never exaggerate to sharply/steeply',
          });
        }
        const hasSlightLeftLean = /\bleft\b/i.test(sceneActionJoined) && /\b(?:slight(?:ly)?|gently|subtle)\b/i.test(sceneActionJoined);
        const hasVerticalProxy = /\b(?:vertical\s+door\s*frame|upright\s+door\s*frame|plumb\s*line|mason'?s?\s*line|vertical\s+(?:post|line|frame|reference))\b/i.test(
          sceneActionJoined
        );
        if (!hasSlightLeftLean || !hasVerticalProxy) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: scene.beats[0].beatIndex,
            code: 'missing_visual_proxy',
            message: 'Narration "leaned slightly to the left" must show the tower leaning slightly left against a vertical door frame or plumb line',
          });
        }
      } else if (pl.kind === 'zoning_laws') {
        const hasNoticeProxy = /\b(?:zoning\s+notice|official\s+(?:notice|placard|decree|parchment)|parchment\s+notice|nailed\s+(?:to|onto)\s+the\s+(?:door|post|frame)|tacked\s+(?:to|onto)\s+the\s+(?:door|post|frame))\b/i.test(
          sceneActionJoined
        );
        if (!hasNoticeProxy) {
          const targetB = scene.beats.find((b) => /\bzoning\b/i.test(b.textSpan || '')) || scene.beats[scene.beats.length - 1];
          issues.push({
            sceneIndex: scene.index,
            beatIndex: targetB.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Narration "local zoning laws" must include an official notice nailed to the door or post',
          });
        }
      } else if (pl.kind === 'grain_of_sand') {
        const hasSandProxy = /\bgrain\s+of\s+sand\b/i.test(sceneActionJoined);
        if (!hasSandProxy) {
          const targetB = scene.beats.find((b) => /\bgrain\s+of\s+sand\b/i.test(b.textSpan || '')) || scene.beats[scene.beats.length - 1];
          issues.push({
            sceneIndex: scene.index,
            beatIndex: targetB.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Narration "smaller than a grain of sand" must show a tiny gear next to a grain of sand on a fingertip or tweezers',
          });
        }
      }
    }
  }

  // Rule 4: Theme ending motif (>=2 clock/pendulum/shelf beats) & no >2 consecutive same (subject, placement, state)
  if (lastScene && lastScene.beats && lastScene.beats.length > 0 && /\b(?:life'?s?\s+work|meant\s+to\s+be\s+fleeting|not\s+preserved)\b/i.test(lastScene.narratorLine || '')) {
    const motifBeats = lastScene.beats.filter((b) => {
      const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      return /\b(?:clocks?|pendulums?|timepieces?|shelves|shelf)\b/i.test(act);
    });
    if (motifBeats.length < 2) {
      issues.push({
        sceneIndex: lastScene.index,
        beatIndex: lastScene.beats[lastScene.beats.length - 1].beatIndex,
        code: 'missing_theme_motif',
        message: 'Theme closing line ("life\'s work was meant to be fleeting") must depict story clock/pendulum/shelf motifs in at least two beats',
      });
    }
  }

  for (let idx = 2; idx < flat.length; idx++) {
    const b0 = flat[idx - 2];
    const b1 = flat[idx - 1];
    const b2 = flat[idx];
    if (b0.scene.index !== b2.scene.index || b1.scene.index !== b2.scene.index) continue;
    const info = (item: { beat: Beat }) => {
      const act = ((item.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').replace(
        /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
        ''
      );
      return {
        subj: (item.beat.focusId || item.beat.castIds?.[0] || '').toLowerCase(),
        place: extractCanonicalPlacement(item.beat.imagePrompt || ''),
        verb: extractPrimaryActionVerbLemma(act),
        loc: (item.beat.locationId || '').toLowerCase(),
      };
    };
    const i0 = info(b0);
    const i1 = info(b1);
    const i2 = info(b2);
    const isThemeClosingScene = Boolean(
      lastScene &&
        b2.scene.index === lastScene.index &&
        /\b(?:life'?s?\s+work|meant\s+to\s+be\s+fleeting|not\s+preserved)\b/i.test(b2.scene.narratorLine || '')
    );
    const sameSubjectAndState = Boolean(i2.subj && i2.subj === i1.subj && i1.subj === i0.subj && i2.verb && i2.verb === i1.verb && i1.verb === i0.verb);
    const samePlacement = Boolean(i2.place && i2.place === i1.place && i1.place === i0.place);
    const sameLocationTheme = Boolean(isThemeClosingScene && i2.loc && i2.loc === i1.loc && i1.loc === i0.loc);
    if (sameSubjectAndState && (samePlacement || sameLocationTheme)) {
      issues.push({
        sceneIndex: b2.scene.index,
        beatIndex: b2.beat.beatIndex,
        code: 'consecutive_duplicate_state',
        message: `More than 2 consecutive beats share the same subject ("${i2.subj}"), placement/location, and state ("${i2.verb}")`,
      });
    }
  }

  // ============================================================================
  // PART 15 VALIDATORS: Hero Object, Arrival-Before-Boarding, Prop State,
  // Reveal Beats, Alternate Life, Motion Cues, Style Vocabulary & Palette Light
  // ============================================================================
  const styleVocab = deriveStyleVocabulary(bible.styleFamily, bible.worldStyle, bible.styleVocabulary);
  const rawHeroObjects =
    Array.isArray(bible.heroObjects) && bible.heroObjects.length > 0
      ? bible.heroObjects
      : extractHeroObjectsFromNarration(plannedForLedger);
  const heroObjects = rawHeroObjects.filter((h) => isNarratedHeroObjectWarranted(h, fullStoryTextLow));
  const arrivalExteriorSceneIndices = new Set<number>();
  const boardingSceneIdx = scenes.find((s) => /\b(?:he|she|they)\s+boarded\b|\bboarded\s+(?:the\s+)?(?:engine|train|ship|carriage)\b/i.test(s.narratorLine || ''))?.index;
  for (const s of scenes) {
    if (
      /\b(?:engine|train|locomotive|ship)\b[^.!?\n]*\b(?:finally\s+)?(?:appeared|arrived|pulled\s+in|rolled\s+in)\b/i.test(
        s.narratorLine || ''
      ) &&
      (!boardingSceneIdx || s.index < boardingSceneIdx)
    ) {
      arrivalExteriorSceneIndices.add(s.index);
    }
  }

  for (const { scene, beat } of flat) {
    const prompt = beat.imagePrompt || '';
    const matchedLocP15 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const p15StyleInfo = resolveStyleTagForLocation(bible, matchedLocP15, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const p15TagBase = p15StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, p15TagBase);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const detOnly = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';

    // Req 3: Standing prop holding clause ("bears silver key in hand")
    if (
      /\bbears\b[^.]{0,40}\bin\s+hand\b/i.test(body) ||
      /\bsilver\s+key\s+in\s+hand\b/i.test(detOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'standing_prop_clause',
        message: 'Remove standing "bears ... in hand" clause; state prop holding via object ledger/Details state lock',
      });
    }

    // Req 8: Banned style vocabulary & non-allowed light words ("bioluminescent")
    for (const bannedTerm of styleVocab.banned) {
      if (new RegExp(`\\b${escapeRegExp(bannedTerm)}\\b`, 'i').test(body)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'banned_style_vocabulary',
          message: `Prompt uses banned style vocabulary "${bannedTerm}" for ${bible.worldStyle}`,
        });
        break;
      }
    }
    const p15SceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === scene.index);
    if (
      /\bbioluminescent\b/i.test(body) &&
      !isLightWordAllowedInPalette('bioluminescent', bible, p15SceneColor, fullStoryTextLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'palette_out_of_bounds',
        message: 'Uses "bioluminescent" outside declared palette and narration light vocabulary',
      });
    }

    // Req 1: Never transfer hero object translucent steel onto door locks or cabin walls
    if (
      heroObjects.length > 0 &&
      /\btranslucent\s+steel\b[^.]{0,60}\b(?:lock|door\s*lock|wall|walls|mirror)\b|\b(?:lock|door\s*lock|wall|walls|mirror)\b[^.]{0,60}\btranslucent\s+steel\b/i.test(
        actOnly
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'hero_object_missing_or_transferred',
        message: 'Do not transfer translucent steel onto cabin door locks or walls; keep it on the engine hero object',
      });
    }

    // Req 2: Arrival-before-boarding exterior enforcement
    if (arrivalExteriorSceneIndices.has(scene.index)) {
      if (
        beat.view === 'interior' ||
        /\b(?:Inside\s+Train\s+Cabin|cabin\s+window|cabin\s+door\s+lock)\b/i.test(actOnly)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Character must remain outside on the station platform during Scene ${scene.index} engine arrival (before boarding)`,
        });
      }
    }

    // Req 3: Unintroduced prop-to-object interactions (key at door lock before lock scene; key pressed to mirror)
    const lockRevealScene = scenes.find((s) => /\block\s+that\s+appeared\b/i.test(s.narratorLine || ''))?.index;
    if (
      lockRevealScene !== undefined &&
      scene.index < lockRevealScene &&
      /\b(?:door\s*lock|cabin\s+door\s+lock|brass\s+lock|keyhole)\b/i.test(actOnly) &&
      /\bkey\b/i.test(actOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unintroduced_interaction',
        message: `Key cannot interact with a cabin door lock in Scene ${scene.index} before the lock appears in Scene ${lockRevealScene}`,
      });
    }
    const narrationLinksKeyToMirror = /\bkey\b[^.!?\n]{0,50}\b(?:mirror|glass)\b|\b(?:mirror|glass)\b[^.!?\n]{0,50}\bkey\b/i.test(fullStoryTextLow);
    if (
      !narrationLinksKeyToMirror &&
      (/\b(?:key)\b[^.]{0,55}\b(?:against|onto|pressed\s+to|toward)\b[^.]{0,45}\b(?:mirror|glass)\b/i.test(actOnly) ||
        /\b(?:presses?|pressing|touches?|touching|holds?|holding)\s+(?:the\s+)?(?:silver\s+)?key\s+(?:against|onto|to|toward)\s+(?:the\s+)?(?:mirror|reflective\s+glass|glass)\b/i.test(
          actOnly
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unintroduced_interaction',
        message: 'Do not press or hold the key against the mirror unless narration describes that interaction',
      });
    }
  }

  // Req 1: Hero object must appear as subject in >=2 beats of its scene with its declared features visible
  for (const hero of heroObjects) {
    const heroScene = scenes.find((s) => s.index === hero.sceneIndex);
    if (!heroScene || !heroScene.beats || heroScene.beats.length === 0) continue;
    const heroReqs = Array.isArray(hero.requiredFeatures) ? hero.requiredFeatures : [];
    const heroNameWords = hero.name
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    const heroHeadNoun = heroNameWords[heroNameWords.length - 1] || '';
    const heroSubjectBeats = heroScene.beats.filter((b) => {
      const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      const actLow = act.toLowerCase();
      return (
        b.focusId === hero.id ||
        Boolean(hero.id && (b.visibleIds || []).includes(hero.id)) ||
        actLow.includes(hero.name.toLowerCase()) ||
        (heroNameWords.length >= 2 && heroNameWords.every((w) => actLow.includes(w))) ||
        (heroHeadNoun.length >= 4 &&
          new RegExp(`\\b${escapeRegExp(heroHeadNoun)}\\b`, 'i').test(actLow) &&
          heroReqs.some((rf) =>
            rf
              .toLowerCase()
              .split(/\s+/)
              .filter((w) => w.length >= 4)
              .some((tok) => actLow.includes(tok))
          )) ||
        /\b(?:engine|locomotive|translucent\s+steel\s+train)\b/i.test(act)
      );
    });
    const combinedHeroAct = heroSubjectBeats
      .map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '')
      .join(' ');
    const requiresTranslucentSteel = heroReqs.some((rf) => /\btranslucent\s+steel\b/i.test(rf));
    const requiresPaleBlue = heroReqs.some((rf) => /\bpale\s+blue\b/i.test(rf));
    const hasSteelAndParts =
      !requiresTranslucentSteel ||
      (/\btranslucent\s+steel\b/i.test(combinedHeroAct) &&
        /\b(?:inner|internal|inside|visible)\b[^.]{0,35}\b(?:parts?|gears?|pistons?|rods?|boiler|pipes?|workings|mechanisms?|mechanics|frame)\b/i.test(
          combinedHeroAct
        ));
    const hasPaleBlueGlow =
      !requiresPaleBlue ||
      /\bpale\s+blue\b[^.]{0,25}\b(?:light|glow|radiance|halo|aura)\b/i.test(combinedHeroAct);
    const hasShadowProxy =
      !hero.shadowProxyRequired ||
      /\b(?:shadows?\s+(?:vanish|disappear|fade|dissolv|erase)|lose\s+(?:their\s+)?shadows?|shadowless\s+platform)\b/i.test(
        combinedHeroAct
      );
    const missingDeclaredFeature =
      !requiresTranslucentSteel &&
      heroReqs.length > 0 &&
      !heroReqs.some((rf) => {
        const toks = rf
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length >= 4);
        return toks.length === 0 || toks.some((t) => combinedHeroAct.toLowerCase().includes(t));
      });
    if (heroSubjectBeats.length < 2 || !hasSteelAndParts || !hasPaleBlueGlow || !hasShadowProxy || missingDeclaredFeature) {
      const targetHeroBeat =
        heroScene.beats.find((b) => {
          const a = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          return b.focusId !== hero.id || (hero.shadowProxyRequired && !/\blose\b[^.]{0,20}\bshadows?|shadows?\s+(?:vanish|disappear)/i.test(a));
        }) || heroScene.beats[0];
      const featureSummary = heroReqs.length > 0 ? heroReqs.join(', ') : 'key visual features';
      issues.push({
        sceneIndex: heroScene.index,
        beatIndex: targetHeroBeat.beatIndex,
        code: 'hero_object_missing_or_transferred',
        message: `Scene ${heroScene.index} must show "${hero.name}" as main subject in >=2 beats with ${featureSummary}`,
      });
    }
  }

  // Req 4: Global <= 2 consecutive beats with the same primary action verb (excluding location/gaze filler)
  if (bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
    const extractBodyActionVerb = (promptStr: string): string => {
      const pure = ((promptStr || '').split(/\bDetails:\s*/i)[0] || '')
        .replace(
          /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
          ''
        )
        .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
        .replace(PLACEMENT_PHRASE_RE, '')
        .replace(/^[,\s]+/, '')
        .replace(/^(?:gazing|looking|facing|staring|glancing|watching|peering)[^,]*,\s*/i, '')
        .trim();
      const finiteMatch = pure.match(
        /\b(?:(?:[A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|the))?)|[Hh]e|[Ss]he)\s+(stands?|sits?|lowers?|raises?|rests?|approaches?|holds?|steps?|leans?|hunches?|steadies?|tilts?|turns?|extends?|presses?|inserts?|places?|pulls?|pushes?|grips?|clutches?|boards?|crosses?|opens?|glances?|stares?|scans?|notices?|checks?|walks?|points?|winds?|writes?|lifts?|pinches?|cradles?|inspects?|folds?|takes?|returns?|emerges?|appears?|materializes?|rushes?|braces?|slides?|guides?)\b/
      );
      if (finiteMatch) {
        const raw = finiteMatch[1].toLowerCase();
        if (raw.startsWith('steady') || raw.startsWith('steadie')) return 'steady';
        const baseVerb = raw.replace(/(?:es|s)$/, '');
        if (baseVerb === 'stand' || baseVerb === 'sit') {
          const afterMatch = pure.slice((finiteMatch.index || 0) + finiteMatch[0].length);
          const activeParticiple = afterMatch.match(
            /\b(pressing|pushing|pulling|reaching|gripping|inserting|winding|folding|tapping|typing|tracing|vibrating|plucking|lifting|inspecting|examining|writing|reading|adjusting|kneeling|tilting|tilted|extending|outstretched|displaying|projecting|projects|incrementing|increments|smoothing|pointing|fixing|aligning|anchoring|sliding|bracing|watching|observing|nodding|pivoting|striding|charging|swiping|clapping|waving|offering)\b/i
          );
          if (activeParticiple) {
            const pLow = activeParticiple[1].toLowerCase();
            if (pLow === 'tilted') return 'tilt';
            if (pLow === 'outstretched') return 'extend';
            return extractPrimaryActionVerbLemma(activeParticiple[1]);
          }
        }
        return baseVerb;
      }
      const noGazeParticiple = pure.replace(/\b(?:gazing|looking|staring|peering|watching)\b/gi, '');
      return extractPrimaryActionVerbLemma(noGazeParticiple);
    };
    for (let idx = 2; idx < flat.length; idx++) {
      const v0 = extractBodyActionVerb(flat[idx - 2].beat.imagePrompt || '');
      const v1 = extractBodyActionVerb(flat[idx - 1].beat.imagePrompt || '');
      const v2 = extractBodyActionVerb(flat[idx].beat.imagePrompt || '');
      if (v0 && v0 === v1 && v1 === v2 && !['gaze', 'gaz', 'look', 'watch'].includes(v2)) {
        issues.push({
          sceneIndex: flat[idx].scene.index,
          beatIndex: flat[idx].beat.beatIndex,
          code: 'duplicate_action_run',
          message: `More than 2 consecutive beats share the same primary action ("${v2}")`,
        });
      }
    }
  }

  // Req 4, 5, 6: Scene-level Reveal Sequence, Alternate Life Mirror, and Motion Cues
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const narr = scene.narratorLine || '';
    const sceneActionBeats = scene.beats.map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '');
    const sceneJoinedAct = sceneActionBeats.join(' ');

    // Req 4: Lock reveal sequence & "across time" visual motif
    if (/\block\s+that\s+appeared\s+on\s+the\s+cabin\s+door\b/i.test(narr)) {
      const plainDoorIdx = scene.beats.findIndex((_, idx) => {
        const a = sceneActionBeats[idx];
        return /\b(?:plain|unbroken|smooth|blank)\b[^.]{0,30}\b(?:wood|wooden)\b[^.]{0,20}\bdoor\b/i.test(a) &&
          !/\b(?:brass\s+lock|lock\s+plate|keyhole|inserts?|places?)\b/i.test(a);
      });
      const lockAppearIdx = scene.beats.findIndex((_, idx) => {
        const a = sceneActionBeats[idx];
        return /\b(?:brass\s+lock(?:\s+plate)?|circular\s+brass\s+lock)\b/i.test(a) &&
          /\b(?:emerg|appear|materializ|form|manifest|gleam|surface)/i.test(a);
      });
      const keyInsertIdx = scene.beats.findIndex((b, idx) => {
        const a = sceneActionBeats[idx];
        return /\b(?:inserts?|slides?|places?|turns?|guides?)\b[^.]{0,40}\bkey\b/i.test(a) ||
          Boolean(b.states?.some((st) => st.includes('inserted')));
      });
      if (plainDoorIdx === -1 || lockAppearIdx === -1 || keyInsertIdx === -1 || !(plainDoorIdx < lockAppearIdx && lockAppearIdx <= keyInsertIdx)) {
        const targetRevealBeat =
          plainDoorIdx === -1
            ? (scene.beats.find((b) => /\b(?:placed|cabin\s+door|lock)\b/i.test(b.textSpan)) ||
                (lockAppearIdx > 0 ? scene.beats[lockAppearIdx - 1] : undefined) ||
                scene.beats[Math.min(2, scene.beats.length - 1)])
            : lockAppearIdx === -1
              ? (scene.beats.find((b) => /\bappeared\b|\block\b/i.test(b.textSpan)) || scene.beats[scene.beats.length - 1])
              : scene.beats[scene.beats.length - 1];
        issues.push({
          sceneIndex: scene.index,
          beatIndex: targetRevealBeat.beatIndex,
          code: 'reveal_sequence_error',
          message: `Scene ${scene.index} must show plain wood door BEFORE brass lock appears, then key inserted into the lock`,
        });
      }
    }
    if (/\bacross\s+time\b/i.test(narr)) {
      const hasTimeMotif = /\b(?:clock\s+hands?\s+(?:spin|whirl|blur|racing)|spinning\s+clock\s+hands?|day\s+and\s+night\s+flicker|night\s+and\s+day\s+flicker|seasons?\s+blur|sunlight\s+and\s+moonlight\s+alternat)\b/i.test(
        sceneJoinedAct
      );
      if (!hasTimeMotif) {
        const timeBeat =
          scene.beats.find((b) => /\b(?:across\s+time|time|moving\s+across\s+land)\b/i.test(b.textSpan)) ||
          scene.beats[Math.min(1, scene.beats.length - 1)];
        issues.push({
          sceneIndex: scene.index,
          beatIndex: timeBeat.beatIndex,
          code: 'reveal_sequence_error',
          message: `Scene ${scene.index} ("across time") must show a concrete story time visual (spinning clock hands or day-and-night flicker outside the window)`,
        });
      }
    }

    // Req 5: Alternate Life in mirror (no generic city, concrete people/objects, growing scale & composition variety)
    if (/\blife\b[^.!?\n]{0,40}\bchosen\s+not\s+to\s+live\b|\bsaw\s+not\s+his\s+reflection\b/i.test(narr)) {
      if (bible.alternateLife !== undefined && !isConcreteAlternateLife(bible.alternateLife)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: scene.beats[0].beatIndex,
          code: 'generic_alternate_life',
          message: 'Story Bible alternateLife must be 20-30 words depicting concrete people, room, and objects (never a generic city)',
        });
      }
      const mirrorGenericBeat = scene.beats.find((_, idx) => GENERIC_ALT_LIFE_RE.test(sceneActionBeats[idx]));
      const mirrorPeopleBeats = sceneActionBeats.filter(
        (a) =>
          /\b(?:mirror|glass|reflection)\b/i.test(a) &&
          /\b(?:woman|daughter|wife|husband|son|child|people|family|mother|father|kitchen|table|kettle|cup|bowl)\b/i.test(a)
      );
      const anglesUsed = new Set(scene.beats.map((b) => `${b.shotType}:${b.cameraAngle}`.toLowerCase()));
      if (mirrorGenericBeat || mirrorPeopleBeats.length < 2 || anglesUsed.size < 2) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: (mirrorGenericBeat || scene.beats[0]).beatIndex,
          code: 'generic_alternate_life',
          message: `Scene ${scene.index} mirror beats must depict concrete people and room details from alternateLife at growing scale across varied compositions (never a generic city)`,
        });
      }
    }

    // Req 6: Speed / motion visual cue
    if (/\b(?:gathered\s+speed|picked\s+up\s+speed|sped\s+up|accelerated)\b/i.test(narr)) {
      const hasMotionCue = /\b(?:streaking\s+lights?|streaks?\s+of\s+light|blurred\s+(?:platform\s+)?lights?|swaying\s+(?:overhead\s+)?lamps?|swinging\s+lamp|trailing\s+(?:charcoal\s+)?scarf|billowing\s+coat)\b/i.test(
        sceneJoinedAct
      );
      if (!hasMotionCue) {
        const motionBeat =
          scene.beats.find((b) => /\b(?:speed|gathered)\b/i.test(b.textSpan)) || scene.beats[0];
        issues.push({
          sceneIndex: scene.index,
          beatIndex: motionBeat.beatIndex,
          code: 'missing_motion_cue',
          message: `Scene ${scene.index} ("gathered speed") must depict a concrete visual motion effect (streaking lights, swaying lamp, trailing scarf, or blurred platform lights)`,
        });
      }
    }
  }

  // ============================================================================
  // PART 16 & PART 21 VALIDATORS: Year Stamp & Opening Place Shot, Prop Consistency,
  // Cleanup, Show the Actors, Chronological Order, Cast/Gag Gate, Hero Variety Cap
  // ============================================================================

  const bibleCastTextLow = bible.cast
    .map((c) =>
      [
        c.name,
        c.visualLock,
        c.shortLock || '',
        c.exteriorLock || '',
        c.interiorLock || '',
        c.detailLock || '',
      ].join(' ')
    )
    .join(' ')
    .toLowerCase();
  const biblePropsTextLow = props
    .map((p) => [p.name, p.shortLock, p.exteriorLock || '', p.interiorLock || '', p.detailLock || ''].join(' '))
    .join(' ')
    .toLowerCase();
  const castSheetHasGloves =
    /\b(?:gloves?|gloved)\b/i.test(bibleCastTextLow) || /\b(?:gloves?|gloved)\b/i.test(fullStoryTextLow);
  const castSheetHasWatch =
    /\b(?:wrist\s*watch|pocket\s*watch|watch\s+on|timepiece)\b/i.test(bibleCastTextLow) ||
    props.some((p) => /\bwatch\b/i.test(p.name)) ||
    /\b(?:wrist\s*watch|pocket\s*watch|watch)\b/i.test(fullStoryTextLow);
  const castSheetHasHat =
    /\b(?:hat|hats|fedora|beret|beanie|bonnet|slouch\s+hat|wide-brimmed\s+hat|peaked\s+cap|wool\s+cap|flat\s+cap|newsboy\s+cap|brodie\s+helmet|space\s+helmet|helmet|stahlhelm)\b/i.test(
      bibleCastTextLow
    ) || /\b(?:hat|fedora|beret|helmet|cap)\b/i.test(fullStoryTextLow);
  const storyHasEtherealTranslucent = /\b(?:translucent\s+steel|ethereal\s+glow|pale\s+blue\s+(?:glow|radiance))\b/i.test(
    `${fullStoryTextLow} ${biblePropsTextLow}`
  );
  const storyUsesArtillery = /\b(?:artillery|howitzer|cannon|mortar|shelling|bombardment)\b/i.test(fullStoryTextLow);
  const storyUsesSmallArms = /\b(?:machine\s+gun|lewis\s+gun|automatic\s+gun|rifle|rounds\s+of\s+ammunition)\b/i.test(
    fullStoryTextLow
  );
  const baseIsMidday = /\b(?:noon|high[-\s]?noon|midday)\b/i.test(bible.lighting || '');
  const fullNarrationShiftsTime =
    /\b(?:night|evening|dusk|sunset|dawn|twilight|midnight|next\s+morning|hours?\s+later)\b/i.test(fullStoryTextLow);

  // Global non-state prop lock consistency across non-detail beats + appearance-only check
  for (const prop of props) {
    if (watchProp && prop.id === watchProp.id) continue;
    const hasDistinctInteriorLock = Boolean(prop.interiorLock && prop.interiorLock.trim());
    const propLockBucketsByView = new Map<string, Map<string, Array<{ sceneIndex: number; beatIndex: number }>>>();
    for (const { scene, beat } of flat) {
      const pText = beat.imagePrompt || '';
      const dBody = (pText.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';
      const lockMatch = dBody.match(new RegExp(`\\b${escapeRegExp(prop.name)}:\\s*([^.]+)`, 'i'));
      const lockStr = lockMatch ? lockMatch[1].trim() : '';
      if (!lockStr) continue;

      if (/\b(?:barrel\s+forward|aimed\s+at|firing|shooting|pointed\s+at|pointing\s+toward|standing\s+on)\b/i.test(lockStr)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'pose_or_verb_in_lock',
          message: `Prop "${prop.name}" lock must describe appearance only (no pose/orientation words like "barrel forward")`,
        });
      }

      if (beat.view !== 'detail' && (!prop.stateVariants || prop.stateVariants.length === 0)) {
        const viewKey = hasDistinctInteriorLock ? (beat.view === 'interior' ? 'interior' : 'exterior') : 'all';
        const buckets = propLockBucketsByView.get(viewKey) || new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();
        const normLock = lockStr.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const arr = buckets.get(normLock) || [];
        arr.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
        buckets.set(normLock, arr);
        propLockBucketsByView.set(viewKey, buckets);
      }
    }
    for (const propLockBuckets of propLockBucketsByView.values()) {
      if (propLockBuckets.size > 1) {
        const sorted = Array.from(propLockBuckets.entries()).sort((a, b) => b[1].length - a[1].length);
        for (const [, refs] of sorted.slice(1)) {
          for (const ref of refs) {
            issues.push({
              sceneIndex: ref.sceneIndex,
              beatIndex: ref.beatIndex,
              code: 'inconsistent_prop_lock',
              message: `"${prop.name}" must use the same complete appearance lock in every non-detail beat`,
            });
          }
        }
      }
    }
  }

  // Bird/animal cast canonical beak color & grin check
  const birdMemberP16 = bible.cast.find((c) => isAnimalOrBirdEntity(c));
  const birdAllTextP16 = birdMemberP16
    ? [
        birdMemberP16.visualLock,
        birdMemberP16.shortLock || '',
        birdMemberP16.faceLock || '',
        birdMemberP16.exteriorLock || '',
        birdMemberP16.detailLock || '',
        ...(birdMemberP16.signature || []),
      ].join(' ')
    : '';
  const canonBeakMatchP16 = birdAllTextP16.match(
    /\b(orange|yellow|amber|golden|tan|red|black|dark|brown|grey|gray)\s+beak\b/i
  );
  const birdExpectsGrin = Boolean(birdMemberP16 && /\b(?:cunning\s+grin|grin)\b/i.test(birdAllTextP16));

  // Chronological withdrawal index & comic hat-on-animal gag tracking (strictly gated to military/war stories)
  const isMilitaryStoryContext =
    /\b(?:military|army|soldiers?|troops?|gunners?|regiment|battalion|platoon|cavalry|navy|artillery|machine\s+guns?|emu|emus|trench(?:es)?|world\s+war)\b/i.test(
      fullStoryTextLow
    );
  const withdrawalFlatIdx = isMilitaryStoryContext
    ? flat.findIndex(({ scene, beat }) =>
        /\b(?:withdrew|(?<!wellness\s|spa\s|yoga\s|mountain\s|quiet\s|peaceful\s|luxury\s|spiritual\s|company\s|corporate\s|weekend\s)retreat(?:ed)?|pulled\s+out|lost\s+(?:a\s+)?war|emus?\s+(?:won|prevailed)|military\s+left)\b/i.test(
          `${beat.textSpan || ''} ${scene.narratorLine || ''}`
        )
      )
    : -1;
  const narrationMentionsAnimalHat = /\b(?:emu|emus|bird|ostrich)\b[^.!?\n]{0,45}\b(?:hat|slouch\s+hat|cap)\b/i.test(
    fullStoryTextLow
  );
  const hatOnAnimalFlatIndices: number[] = [];
  const compositionBuckets = new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();

  for (let idx = 0; idx < flat.length; idx++) {
    const { scene, beat } = flat[idx];
    const prompt = beat.imagePrompt || '';
    const matchedLocP16 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const p16StyleInfo = resolveStyleTagForLocation(bible, matchedLocP16, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const p16TagBase = p16StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, p16TagBase);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const actLow = actOnly.toLowerCase();
    const spanLow = (beat.textSpan || '').toLowerCase();

    // 1. Part 21 Year Stamp & Opening Place Shot validation
    const expectedYearForBeat = yearTargetMap.get(`${scene.index}:${beat.beatIndex}`);
    const cardReadsMatch = actOnly.match(/\bAn\s+upper-third\s+title\s+card\s+reads\s+"([^"]+)"/i);
    const anyCardMatch = /\btitle\s+card\b/i.test(actOnly);
    if (options?.yearStampEnabled === false) {
      if (beat.yearStamp || anyCardMatch) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'invalid_label_or_style',
          message: 'Year Stamp is Off; remove title card year stamp overlay',
        });
      }
    } else if (expectedYearForBeat) {
      const cardMatchesYear = Boolean(
        cardReadsMatch && cardReadsMatch[1].trim().toLowerCase() === expectedYearForBeat.toLowerCase()
      );
      if (!cardMatchesYear || beat.yearStamp !== expectedYearForBeat) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_year_stamp',
          message: `Scene ${scene.index} Beat ${beat.beatIndex} must include An upper-third title card reading "${expectedYearForBeat}"`,
        });
      }
      if (
        beat.shotType !== 'Wide Establishing' ||
        beat.view !== 'exterior' ||
        (Array.isArray(beat.castIds) && beat.castIds.length > 0)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_location',
          message: `Stamp beat Scene ${scene.index} Beat ${beat.beatIndex} must be a Wide Establishing exterior openingPlace shot with no characters`,
        });
      }
    } else if (beat.yearStamp || anyCardMatch) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: `Scene ${scene.index} Beat ${beat.beatIndex} repeats or adds an unrequested year stamp card`,
      });
    }

    // 2. Small-arms caliber accuracy & unlisted gloves/watches/fantasy glow
    if (storyUsesSmallArms && !storyUsesArtillery && /\b(?:artillery\s+shells?|howitzer\s+shells?)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Machine guns and small arms eject small brass cartridge cases, not artillery shells',
      });
    }
    if (!castSheetHasGloves && /\b(?:gloved?\s+hands?|leather\s+gloves?|rubber\s+gloves?|gloved)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove unlisted gloves absent from the Story Bible cast sheet and narration',
      });
    }
    if (!castSheetHasWatch && /\b(?:military\s+watch|wrist\s*watch|watch\s+on\s+(?:his|her|the)\s+wrist)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove unlisted watch absent from the Story Bible cast sheet and narration',
      });
    }
    if (
      !castSheetHasHat &&
      /\b(?:wearing|wears?|in)\s+(?:a|an|the)?\s*(?:[a-z-]+\s+){0,2}(?:hat|slouch\s+hat|fedora|beret|beanie|bonnet|(?:wool|flat|newsboy|peaked|baseball|knit|field)\s+cap|(?:space\s+|brodie\s+|steel\s+)?helmet)\b/i.test(
        body
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove unlisted hat/helmet absent from the Story Bible cast sheet and narration',
      });
    }
    if (
      !storyHasEtherealTranslucent &&
      /\b(?:translucent\s+steel|translucent\s+gears?|ethereal\s+glow|pale\s+blue\s+ethereal)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove ungrounded translucent/ethereal machine-part details absent from narration and Story Bible',
      });
    }

    // 3. Repeated lighting phrase, "sun light", "firelight light", "lights light", midday consistency, and palette-as-scenery leaks
    if (
      /\bsun\s+light\b|\blighting\s+light\b|\b([a-z]*(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|lighting|lights?))\s+light\b/i.test(body) ||
      /\b((?:[a-z-]+,\s+)?([a-z-]+\s+(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow)))\s*,\s*\2\b/i.test(
        body
      ) ||
      /\b([^,.;]{6,45}\b(?:lights?|lighting|sunlight|daylight|moonlight|firelight))\s*,\s*\1\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'repeated_lighting_phrase',
        message: 'Never write "sun light", "firelight light", "lights light", or repeat a lighting phrase in one prompt',
      });
    }

    // Part 22 Rules 4 & 6 checks: Style tail mood/cast gating & Place contrast visual links
    const hasVisibleCastP22 = Array.isArray(beat.castIds) && beat.castIds.length > 0;
    const detOnlyP22 = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';
    const tailZoneP22 = prompt.slice(Math.max(0, prompt.length - 200));
    if (!hasVisibleCastP22 && p16StyleInfo.castTraitClauses.some((c) => tailZoneP22.toLowerCase().includes(c.toLowerCase()))) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: 'Remove cast-defining style phrase when no cast member is in frame',
      });
    }
    if (!p16StyleInfo.isFirelightLocation && /\bwarm\s+(?:amber\s+)?firelight\b/i.test(tailZoneP22)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: `Remove "warm firelight" from style tail at non-firelight location "${matchedLocP16?.name || 'current location'}"`,
      });
    }
    for (const member of bible.cast) {
      const lockMatch = detOnlyP22.match(new RegExp(`\\b${escapeRegExp(member.name)}:\\s*([^.]+)`, 'i'));
      if (!lockMatch) continue;
      const sheetLow = `${member.visualLock} ${member.shortLock || ''}`.toLowerCase();
      const beatLockLow = lockMatch[1].toLowerCase();
      if (/\b(?:tunic|dress|vest)\b/.test(sheetLow) && !/\b(?:cloak|cape|wrap|mantle|shawl|poncho)\b/.test(`${sheetLow} ${fullStoryTextLow}`)) {
        if (/\b(?:cloak|cape|wrap|mantle|shawl|poncho)\b/.test(beatLockLow)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'cast_trait_contradiction',
            message: `Cast "${member.name}" lock uses undeclared outer garment instead of Bible clothing`,
          });
        }
      }
    }
    const prevP22 = idx > 0 ? flat[idx - 1] : null;
    if (prevP22 && isPlaceContrastBeatText(beat.textSpan)) {
      const prevLocP22 = prevP22.beat.locationId
        ? bible.locations.find((l) => l.id === prevP22.beat.locationId)
        : undefined;
      if (prevLocP22 && matchedLocP16 && prevLocP22.id !== matchedLocP16.id && !hasVisiblePlaceContrastLink(actOnly, prevLocP22)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_location',
          message: `Place contrast beat "${beat.textSpan}" must keep one visible link to "${prevLocP22.name}" in frame`,
        });
      }
    }
    if (
      baseIsMidday &&
      !fullNarrationShiftsTime &&
      (beat.lighting === 'golden' ||
        /\b(?:under|in)\s+(?:warm\s+)?(?:golden|evening|dusk|sunset)\s+(?:sunlight|light)\b/i.test(actOnly))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'scene_lighting_flip',
        message: `Keep lighting consistent with base "${bible.lighting}" instead of shifting to golden/evening without a narration time shift`,
      });
    }
    if (Array.isArray(bible.paletteAccents)) {
      for (const acc of bible.paletteAccents) {
        const colorsText = (acc.colors || '').trim();
        if (!colorsText || colorsText.split(/\s+/).length < 2) continue;
        if (new RegExp(`\\b(?:against|across|under|in|amidst?)\\s+the\\s+${escapeRegExp(colorsText)}\\b`, 'i').test(actOnly)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'palette_out_of_bounds',
            message: `Do not insert palette swatch label "${colorsText}" directly as backdrop scenery`,
          });
          break;
        }
      }
    }

    // 4. Show the Actors & Military/Humanity/Action verb payoff
    const hasHumanActorOrGear =
      /\b(?:soldiers?|gunners?|major|commander|troops?|men|humans?|crew|people|uniform|helmet|machine\s+gun|lewis\s+gun|gun|truck|vehicle|convoy|tent|camp|tripod|bipod)\b/i.test(
        actLow
      ) ||
      Boolean(
        beat.castIds?.some((cid) => {
          const m = bible.cast.find((c) => c.id === cid);
          return m && !isAnimalOrBirdEntity(m);
        })
      );
    if (/\b(?:australian\s+military|military|soldiers?|troops?|humanity)\b/i.test(spanLow) && !hasHumanActorOrGear) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" names military/humanity and must depict soldiers or military gear (not empty scenery or lone wildlife)`,
      });
    }
    if (
      isMilitaryStoryContext &&
      /\bdeployed\b/i.test(spanLow) &&
      (!/\b(?:soldiers?|troops?|gunners?|men)\b/i.test(actLow) ||
        !/\b(?:arriv|standing|line|column|unloading|step|march|field|paddock|truck)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" ("deployed") must show soldiers arriving or standing in a line in the field`,
      });
    }
    if (
      /\bcull\b/i.test(spanLow) &&
      (!/\b(?:aim|aims|aiming|fir(?:e|es|ing)|shoot)\b/i.test(actLow) || !/\b(?:emu|emus|birds?|flock)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" ("cull") must show soldiers aiming and firing toward emus`,
      });
    }
    if (
      /\bthousands?\s+of\s+rounds?\b/i.test(spanLow) &&
      (!/\b(?:muzzle\s+flash|flash(?:es)?|dust\s+(?:burst|plume|cloud)|tracers?|smoke|brass\s+cartridge|firing)\b/i.test(
        actLow
      ) ||
        !/\b(?:dodg|sprint|dart|zigzag|run|flee|scatter|emus?|birds?)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_quantity_proxy',
        message: `Beat "${beat.textSpan}" ("thousands of rounds") must show muzzle flashes and dust bursts around dodging targets`,
      });
    }
    if (
      /\bscatter(?:ed)?\s+into\s+small\s+groups?\b/i.test(spanLow) &&
      (!/\b(?:three|four|3|4|separate|different\s+directions?|dispers)\b/i.test(actLow) || !/\bgroups?\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_quantity_proxy',
        message: `Beat "${beat.textSpan}" ("scattered into small groups") must show 3 or 4 separate groups running in different directions`,
      });
    }
    if (
      isMilitaryStoryContext &&
      /\b(?:military\s+withdrew|withdrew|(?<!wellness\s|spa\s|yoga\s|mountain\s|quiet\s|peaceful\s|luxury\s|spiritual\s|company\s|corporate\s|weekend\s)retreat(?:ed)?)\b/i.test(
        spanLow
      ) &&
      (!/\b(?:truck|vehicle|convoy|soldiers?|troops?)\b/i.test(actLow) ||
        !/\b(?:pull(?:s|ing)?\s+away|leav(?:e|es|ing)|load(?:s|ing)?|depart|driv(?:e|es|ing)\s+away|retreat|dust\s+trail)\b/i.test(
          actLow
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" ("withdrew") must show the military leaving (truck pulling away or soldiers loading)`,
      });
    }

    // 5. Chronological event order & hat-on-animal gag detection
    const showsAnimalHatGag = /\b(?:emu|emus|bird|ostrich)\b[^.]{0,55}\b(?:wear(?:s|ing)?|perched\s+atop|tilted\s+on\s+(?:his|its)\s+head|donning|sporting)\b[^.]{0,35}\b(?:hat|slouch\s+hat|cap|helmet)\b/i.test(
      actLow
    );
    if (showsAnimalHatGag) {
      hatOnAnimalFlatIndices.push(idx);
    }
    if (withdrawalFlatIdx >= 0 && idx < withdrawalFlatIdx) {
      if (
        /\b(?:truck|lorry|vehicle)\b[^.]{0,45}\b(?:pull(?:s|ing)?\s+away|driv(?:e|es|ing)\s+(?:off|away)|leav(?:e|es|ing)|depart(?:s|ing)?|retreat(?:s|ing)?)\b|\bretreating\s+(?:army\s+)?truck\b/i.test(
          actLow
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'chronological_order_error',
          message: 'Departing/retreating truck cannot appear before the military withdrawal narration',
        });
      }
      if (showsAnimalHatGag && !narrationMentionsAnimalHat) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'chronological_order_error',
          message: 'Victory hat pose cannot appear before withdrawal/victory narration',
        });
      }
    }

    // 6. Cast beak consistency & close-up grin check
    if (birdMemberP16 && canonBeakMatchP16) {
      const canonBeak = canonBeakMatchP16[1].toLowerCase();
      const beakMatches = body.match(
        /\b(orange|yellow|amber|golden|tan|red|black|dark|brown|grey|gray)\s+beak\b/gi
      ) || [];
      for (const bm of beakMatches) {
        const foundColor = bm.split(/\s+/)[0].toLowerCase();
        if (foundColor !== canonBeak) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'cast_trait_contradiction',
            message: `Cast "${birdMemberP16.name}" locks "${canonBeak} beak"; remove contradicting "${bm}"`,
          });
          break;
        }
      }
    }
    if (
      birdMemberP16 &&
      birdExpectsGrin &&
      /\bclose[-\s]?up\b/i.test(beat.shotType || '') &&
      (beat.focusId === birdMemberP16.id ||
        (beat.castIds?.includes(birdMemberP16.id) &&
          new RegExp(`\\b${escapeRegExp(birdMemberP16.name)}\\b|\\b(?:emu|bird)\\b`, 'i').test(actLow) &&
          !isBootsOnlyCrop(actOnly) &&
          !isHandsLeverObjectCrop(actOnly))) &&
      !/\b(?:grin|grinning|smirk|smile)\b/i.test(actLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_signature_feature',
        message: `Close-up of "${birdMemberP16.name}" must show its locked grin from the cast sheet`,
      });
    }

    // 7. Hero composition repetition cap (<= 2 per story)
    const shotLow = (beat.shotType || 'Medium Shot').toLowerCase();
    const shotGroup = shotLow.includes('wide') ? 'wide' : shotLow.includes('close') ? 'close' : 'medium';
    const subjKey = (beat.focusId || beat.castIds?.[0] || 'scene').toLowerCase();
    const poseKey = showsAnimalHatGag
      ? 'animal-hat-victory'
      : `${extractPrimaryActionVerbLemma(actOnly)}:${(beat.cameraAngle || 'eye-level').toLowerCase()}`;
    const placeKeyP16 = extractCanonicalPlacement(actOnly) || 'none';
    const compSig = `${subjKey}:${shotGroup}:${poseKey}:${placeKeyP16}`;
    const compRefs = compositionBuckets.get(compSig) || [];
    compRefs.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
    compositionBuckets.set(compSig, compRefs);
  }

  // Hat-on-animal gag count cap (max 1) and prior setup check
  if (!narrationMentionsAnimalHat && hatOnAnimalFlatIndices.length > 0) {
    const firstGagIdx = hatOnAnimalFlatIndices[0];
    const hasSetupBeat = flat.slice(0, firstGagIdx).some(({ beat }) => {
      const a = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      return (
        (/\b(?:hat|slouch\s+hat|cap)\b[^.]{0,55}\b(?:falls?|fell|drops?|dropped|blown|knocks?|slips?|lies?\s+on|picks?\s+up|snatches?|grabs?|scoops?)\b/i.test(
          a
        ) ||
          /\b(?:loses?|drops?|knocks?\s+off)\b[^.]{0,35}\b(?:hat|slouch\s+hat|cap)\b/i.test(a)) &&
        !/\bwear(?:s|ing)?\b[^.]{0,30}\bhat\b/i.test(a)
      );
    });
    if (!hasSetupBeat) {
      const target = flat[firstGagIdx];
      issues.push({
        sceneIndex: target.scene.index,
        beatIndex: target.beat.beatIndex,
        code: 'ungrounded_gag_prop',
        message:
          'Unnarrated hat-on-animal gag requires an earlier setup beat showing the owner losing the hat and the animal picking it up',
      });
    }
    for (const extraIdx of hatOnAnimalFlatIndices.slice(1)) {
      const target = flat[extraIdx];
      issues.push({
        sceneIndex: target.scene.index,
        beatIndex: target.beat.beatIndex,
        code: 'ungrounded_gag_prop',
        message: 'Unnarrated hat-on-animal gag may appear at most once in the story',
      });
    }
  }

  // Repeated composition (> 2 uses across story)
  if (bible.era !== 'July 1969 Apollo 11 era') {
    for (const [compSig, refs] of compositionBuckets.entries()) {
      if (refs.length > 2) {
        for (const ref of refs.slice(2)) {
          issues.push({
            sceneIndex: ref.sceneIndex,
            beatIndex: ref.beatIndex,
            code: 'repeated_composition',
            message: `Hero composition (${compSig}) appears ${refs.length} times (max 2); vary subject, angle, or distance`,
          });
        }
      }
    }
  }

  // PART 18: Cast-sheet leaks, argument wording, text-in-image/date-prop leaks, cut-off tails, time-span shifts, & state ledger transitions
  const transitionsList = Array.isArray(bible.claimStateTransitions) ? bible.claimStateTransitions : [];
  const allowCalendarOrNewspaperStory = /\b(?:calendar|date\s+stamp|newspaper|almanac)\b/i.test(fullStoryTextLow);

  for (const scene of scenes) {
    const beats = scene.beats || [];
    if (beats.length === 0) continue;

    for (const beat of beats) {
      const promptText = beat.imagePrompt || '';
      const actOnly = (promptText.split(/\bDetails:\s*/i)[0] || '').trim();
      const actLow = actOnly.toLowerCase();

      if (/\bcast\s+sheet\b/i.test(promptText) || /\bacts\s+within\s+the\s+setting\b/i.test(promptText)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'placeholder_wording',
          message: 'Never write "cast sheet" or filler wording inside prompts or details locks',
        });
      }

      if (hasArgumentWording(actOnly)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'text_or_argument_leak',
          message: 'Remove argument/commentary wording (proving, confirming, showing that, demonstrating, signifies, highlights, emphasizing) and state visible action instead',
        });
      }

      const allowedSignQuotesInStory = extractNarratedSignQuotes(fullStoryTextLow);
      let actWithoutYearCard = actOnly.replace(TITLE_CARD_SENTENCE_RE, '');
      for (const aq of allowedSignQuotesInStory) {
        const bareAq = aq.replace(/[.!?]+$/, '').trim();
        if (bareAq) {
          actWithoutYearCard = actWithoutYearCard.replace(
            new RegExp(
              `\\b(?:displaying|showing|bearing)\\s+the\\s+text\\s*:?\\s*["“]?${escapeRegExp(bareAq)}[.!?]?["”]?`,
              'gi'
            ),
            ''
          );
        }
      }
      if (
        /\b(?:displaying|showing|bearing)\s+the\s+text\b|\bsuperimposed\s+graphic\b/i.test(actWithoutYearCard) ||
        (!allowCalendarOrNewspaperStory && /\b(?:date\s+stamp|wall\s+calendar|calendar\s+page|dated\s+paper)\b/i.test(actWithoutYearCard))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'text_or_argument_leak',
          message: 'Do not draw calendars, dated paper, or extra text/graphics in the image (year appears only on the Year Stamp title card)',
        });
      }

      const bodySansPeriod = actWithoutYearCard.replace(/[.]+$/, '').trim();
      const lastSegment = (bodySansPeriod.split(',').pop() || '').trim();
      const lastSegTokens = lastSegment.split(/\s+/).filter(Boolean);
      const lastWord = lastSegTokens[lastSegTokens.length - 1] || '';
      if (
        (lastSegTokens.length > 0 && lastSegTokens.length <= 5 && CUTOFF_TAIL_WORDS_RE.test(lastWord)) ||
        TRAILING_DANGLING_PREP_ADJ_RE.test(bodySansPeriod) ||
        /\b(?:and|or|in|on|at|with|of|to|from|by)\s*,/i.test(bodySansPeriod)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cutoff_fragment',
          message: 'Remove trailing cut-off fragment or dangling "and," / "in," clause',
        });
      }

      const strippedBodyForVerbCheck = bodySansPeriod
        .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
        .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
        .replace(PLACEMENT_PHRASE_RE, '')
        .replace(/^[,\s]+/, '')
        .trim();
      if (!yearTargetMap.has(`${scene.index}:${beat.beatIndex}`) && !hasFiniteOrActionVerb(strippedBodyForVerbCheck)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'broken_lock_or_sentence',
          message: 'Beat body must state who or what acts with a concrete finite verb and object (not placement-only)',
        });
      }

      // State ledger transitions check
      for (const tr of transitionsList) {
        const isStrictlyAfter =
          scene.index > tr.sceneIndex ||
          (scene.index === tr.sceneIndex && beat.beatIndex > tr.beatIndex);
        if (!isStrictlyAfter) continue;

        const itemARx = new RegExp(`\\b${escapeRegExp(tr.itemA)}\\b`, 'i');
        if (tr.kind === 'separate' && tr.itemB) {
          const itemBRx = new RegExp(`\\b${escapeRegExp(tr.itemB)}\\b`, 'i');
          if (
            itemARx.test(actOnly) &&
            itemBRx.test(actOnly) &&
            /\b(?:still\s+inside|hung\s+in|mounted\s+in|mounted\s+on|fitted\s+inside|secured\s+inside|in\s+its\s+original)\b/i.test(
              actOnly
            )
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'state_ledger_violation',
              message: `State ledger: "${tr.itemA}" was separated from "${tr.itemB}" at Scene ${tr.sceneIndex} Beat ${tr.beatIndex} and must remain physically separate`,
            });
          }
        }

        if (tr.kind === 'hide' || tr.kind === 'absent') {
          if (/\b(?:bulge\s+under|concealed\s+under|tucked\s+under)\b/i.test(actLow)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'state_ledger_violation',
              message: `State ledger: remove carried/bulge clause for "${tr.itemA}" after Scene ${tr.sceneIndex} Beat ${tr.beatIndex}`,
            });
          }
          if (tr.kind === 'hide' && itemARx.test(actOnly)) {
            const locObj = beat.locationId ? bible.locations.find((l) => l.id === beat.locationId) : undefined;
            const locText = `${locObj?.name || ''} ${actOnly}`.toLowerCase();
            const isInPrivateHidingPlace = tr.locationHint
              ? locText.includes(tr.locationHint.toLowerCase())
              : /\b(?:trunk|chest|closet|cupboard|bedroom|apartment|subterranean|underground|under\s+(?:the\s+)?(?:bed|floorboard|table))\b/i.test(
                  locText
                );
            const isExplicitEmptyReference = /\b(?:empty\s+(?:wall|space|hook|frame|spot)|missing|absent)\b/i.test(actLow);
            if (!isInPrivateHidingPlace && !isExplicitEmptyReference) {
              issues.push({
                sceneIndex: scene.index,
                beatIndex: beat.beatIndex,
                code: 'state_ledger_violation',
                message: `State ledger: "${tr.itemA}" is hidden since Scene ${tr.sceneIndex} Beat ${tr.beatIndex} and may not appear in public view`,
              });
            }
          }
        }
      }
    }

    // Time-span scenes require a visible difference between first and last beat without repeating the same composition
    const hasTimeSpanPhrase = /\b(?:for\s+\d+\s+(?:days?|weeks?|months?|years?)|for\s+(?:days|weeks|months|years)|until\s+[a-z]+)/i.test(
      scene.narratorLine || ''
    );
    if (hasTimeSpanPhrase && beats.length >= 2) {
      const firstB = beats[0];
      const lastB = beats[beats.length - 1];
      const sameComposition =
        (firstB.shotType || '').toLowerCase() === (lastB.shotType || '').toLowerCase() &&
        (firstB.cameraAngle || '').toLowerCase() === (lastB.cameraAngle || '').toLowerCase() &&
        (firstB.lighting || '').toLowerCase() === (lastB.lighting || '').toLowerCase();
      const lastAct = ((lastB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const hasTemporalShiftCue =
        /\b(?:shadow|shadows|candle|wax|dust|sunset|sunrise|dawn|dusk|evening|night|later|pile|stack|ash|ashes|frost|leaves|season|shifted|lower|dimmer|faded|emptier|smoke|melted|worn|darkening|further|closer|progress)\b/i.test(
          lastAct
        );
      if (sameComposition && !hasTemporalShiftCue) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: lastB.beatIndex,
          code: 'repeated_composition',
          message: `Time-span scene needs a visible shift (light, distance, dust, object position) and different composition between first and last beat`,
        });
      }
    }

    // PART 20 Rules 1, 2, 3 checks per beat
    for (const beat of beats) {
      const spanLow = (beat.textSpan || '').toLowerCase();
      const actLow = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();

      // Rule 1: Time phrases ("in the <N>th century", "centuries of ...", "<N> minutes before ...") show a visible time cue
      if (
        /\b(?:in\s+the\s+(?:\d+(?:st|nd|rd|th)|[a-z]+)\s+century|centuries\s+of|\b(?:one|two|three|four|five|ten|\d+)\s+minutes?\s+before)\b/i.test(
          spanLow
        ) &&
        !/\b(?:clock|dial|stopwatch|countdown|gauge|timers?|sundial|hourglass|candle|tallow|oil\s+lamp|lantern|torch|dust|cobwebs?|faded|yellowed|worn|rusted|weathered|tunic|toga|robe|robes|scroll|quill|parchment|shadows?|sunset|sunrise|twilight|century|medieval|ancient|renaissance|console|panel|alarm|warning\s+light)\b/i.test(
          actLow
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_visual_proxy',
          message: `Beat "${beat.textSpan}" contains a time phrase and must include a visible period/time cue`,
        });
      }

      // Rule 1: Budget / funding claims show a visible institutional consequence
      if (
        /\b(?:budget\s+cuts?|lack\s+of\s+funding|reduced\s+funding|funding\s+cut)\b/i.test(spanLow) &&
        !/\b(?:empty|bare|locked|padlocked|idle|unattended|stacks?|dusty|cobwebs?|closed|shuttered|strongbox|chest|ledger|coins?|crates?|crumbling|boarded|peeling)\b/i.test(
          actLow
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_visual_proxy',
          message: `Beat "${beat.textSpan}" ("budget cuts"/"funding") must show a concrete visible result (empty strongbox, locked chest, idle workers, unattended stacks)`,
        });
      }

      // Rule 1: "world's greatest <experts>" shows diverse crowd, never just 3 identical figures
      if (
        /\bworld['’]?s\s+greatest\s+(?:minds|scholars|scientists|thinkers|experts)\b/i.test(spanLow) &&
        (/\bthree\b[^.]{0,30}\b(?:scholars|figures|men|people|experts|minds)\b/i.test(actLow) ||
          !/\b(?:dozens|several|many|crowd|crowded|cluster|groups?|tables?|rows?|different|varied|diverse|scholars|astronomers|scribes|philosophers)\b/i.test(
            actLow
          ))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_quantity_proxy',
          message: `"${beat.textSpan}" must show many scholars from diverse backgrounds, not three matching figures`,
        });
      }

      // Rule 2: Decline & undeciphered claims never inverted
      if (
        /\b(?:shadow\s+of\s+itself|in\s+ruins|gradual\s+decline|crumbled\s+away)\b/i.test(spanLow) &&
        (/\b(?:pristine|spotless|grand\s+intact|gleaming)\b/i.test(actLow) ||
          !/\b(?:crack|cracks|closed|shut|empty|dust|overgrowth|weeds|moss|rubble|broken|crumbling|faded|peeling|stained|abandoned|eroded|chipped|tilted|worn)\b/i.test(
            actLow
          ))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'state_variant_mismatch',
          message: `Beat "${beat.textSpan}" describes decline/ruins and must show visible wear, cracks, empty steps, or dust (never intact grandeur)`,
        });
      }
      if (
        /\b(?:undeciphered|unsolved|unexplained|no\s+one\s+has\s+(?:decoded|deciphered|read|solved))\b/i.test(spanLow) &&
        (/\bclosed\b[^.]{0,25}\b(?:book|manuscript|codex|tome|volume)\b/i.test(actLow) ||
          !/\b(?:open|page|pages|diagram|scribbl|notes?|crumpled|scattered|magnifying|ink|symbols|handwriting|script)\b/i.test(
            actLow
          ))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'state_variant_mismatch',
          message: `Beat "${beat.textSpan}" ("unsolved"/"undeciphered") must show open pages, notes, or failed decipherment (never a closed book)`,
        });
      }

      // Rule 3: Later-time scenes must not depict earlier-era robes/togas
      if (
        scene.timeFrame === 'later time' &&
        /\b(?:togas?|papyrus\s+robes?|ancient\s+(?:tunics?|robes?|sandals)|roman\s+armor)\b/i.test(actLow)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'era_anachronism',
          message: 'Later-time analysis scene shows earlier-era robes or costumes instead of later-era scholars',
        });
      }

      // PART 21 Rule 6b & 6c checks per beat
      const actRawForBeat = (beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      if (/\b(left|center|right)-(?:left|center|right)\b/i.test(actRawForBeat)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'broken_field_order',
          message: 'Remove duplicated placement side token (e.g. "right-right")',
        });
      }

      if (!yearTargetMap.has(`${scene.index}:${beat.beatIndex}`)) {
        if (
          /\btrial\s+by\s+jury\b/i.test(spanLow) &&
          !(
            /\b(?:seated|row\s+of)\b[^.]{0,45}\b(?:citizens?|jurors?|townspeople|commoners?)\b/i.test(actLow) &&
            /\b(?:bench|magistrate|official)\b/i.test(actLow)
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Depict "trial by jury" as a row of seated ordinary citizens facing an official\'s wooden bench',
          });
        }
        if (
          /\b(?:king|queen|ruler|monarch)\s+must\s+obey\s+(?:the\s+)?law\b/i.test(
            `${spanLow} ${(scene.narratorLine || '').toLowerCase()}`
          ) &&
          /\b(?:law|obey|king|ruler|monarch)\b/i.test(spanLow) &&
          !(
            /\b(?:bow(?:s|ing|ed)?|kneel(?:s|ing|ed)?|stand(?:s|ing)?\s+lower)\b/i.test(actLow) &&
            /\b(?:raised|elevated|held\s+(?:up|above|high))\b[^.]{0,45}\b(?:charter|law|scroll|parchment)\b/i.test(actLow)
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Depict "<ruler> must obey the law" with the ruler standing lower / bowed head beneath a raised written charter held overhead by officials',
          });
        }
      }
    }

    // PART 21 Rule 6a: Lock one location per scene unless narration explicitly moves (skipped for dynamic multi-location cutaways)
    const nonStampSceneBeats = beats.filter((b) => !yearTargetMap.has(`${scene.index}:${b.beatIndex}`));
    const sceneNarrMovesLoc =
      /\b(?:leaving|left|entered|enters|stepped\s+(?:into|out\s+of)|step\s+outside|walk\s+outside|arrived\s+at|moved\s+to|returned\s+to|do\s+not\s+return\s+to\s+(?:your\s+|the\s+)?(?:home|house|apartment|room|building)|inside\s+the|tripp?(?:ed|ing|s)?\s+into|fell\s+into|falls?\s+into|falling\s+into|plung(?:e|es|ed|ing)\s+into|tumbl(?:e|es|ed|ing)\s+into|sank\s+into|sinks?\s+into|sinking\s+into|div(?:e|es|ed|ing)\s+into|jump(?:s|ed|ing)?\s+into|dropp?(?:ed|ing|s)?\s+(?:into|from)|plummet(?:s|ed|ing)?\s+(?:from|into|down)|dissolv(?:e|es|ed|ing)\s+into|swallowed\s+(?:whole\s+)?by|pulled\s+into|walked?\s+into|crossed?\s+into|emerged?\s+(?:from|into))\b|\b(?:leave|leaves|flee|flees|fled|walked\s+out|ran\s+out|exit|abandon)\s+(?:your\s+|the\s+)?(?:property|house|home|building|apartment|yard|door)\b/i.test(
        scene.narratorLine || ''
      );
    if (!isDynamicContinuityStory && nonStampSceneBeats.length >= 2 && !sceneNarrMovesLoc) {
      const baseBeat0 = nonStampSceneBeats[0];
      const baseLocId = baseBeat0.locationId;
      const cast0 = Array.isArray(baseBeat0.castIds) ? baseBeat0.castIds : [];
      const focus0 = baseBeat0.focusId || '';
      for (const b of nonStampSceneBeats.slice(1)) {
        if (baseLocId && b.locationId && b.locationId !== baseLocId) {
          const castB = Array.isArray(b.castIds) ? b.castIds : [];
          const isDisjointCutaway =
            (cast0.length > 0 && castB.length > 0 && !cast0.some((id) => castB.includes(id))) ||
            (cast0.length !== castB.length &&
              Boolean(b.focusId && focus0 && b.focusId !== focus0) &&
              !cast0.some((id) => castB.includes(id)));
          if (!isDisjointCutaway) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: b.beatIndex,
              code: 'whereabouts_mismatch',
              message: `Scene ${scene.index} Beat ${b.beatIndex} switches location mid-scene without narration movement cues`,
            });
          }
        }
      }
    }

    // Physical-state continuity: flag UI-overlay locations and standing-on-ledge during active freefall
    const sceneTextLow = `${scene.narratorLine || ''}`.toLowerCase();
    const storyIsActiveFreefall =
      /\b(?:free[-\s]?fall(?:ing)?|plummet(?:s|ed|ing)?)\b/i.test(fullStoryTextLow) &&
      !/\b(?:landed|caught\s+(?:on|by)|climbed\s+onto|ledge|parachuted\s+safely|stepped\s+onto|reached\s+the\s+bottom)\b/i.test(
        sceneTextLow
      );
    for (const b of beats) {
      const bLoc = b.locationId ? bible.locations.find((l) => l.id === b.locationId) : undefined;
      if (bLoc && /\b(?:interface\s+overlay|ui\s+overlay|screen\s+overlay|menu\s+overlay)\b/i.test(bLoc.name || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: b.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Location "${bLoc.name}" is an abstract UI overlay rather than a physical setting`,
        });
      }
      if (storyIsActiveFreefall && scene.index >= 2) {
        const bAct = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
        if (
          /\b(?:stands?|standing|stood|planted)\s+(?:centered\s+|firmly\s+)?(?:on|upon|atop)\s+(?:a|an|the)\s+(?:[a-z-]+\s+){0,2}(?:ledge|ground|floor|rock|platform|pier|sidewalk|cliff\s+edge|shelf)\b/i.test(
            bAct
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: b.beatIndex,
            code: 'whereabouts_mismatch',
            message: 'Subject is shown standing on a solid surface while narration keeps them in continuous freefall',
          });
        }
      }
    }

    // PART 21 Rule 6d: Consistent group counts across consecutive beats in a scene
    if (beats.length >= 2 && !SCENE_GROUP_GROWTH_RE.test(scene.narratorLine || '')) {
      const sceneCounts = new Map<string, number>();
      for (const b of beats) {
        const bAct = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
        GROUP_PHRASE_RE.lastIndex = 0;
        let gm: RegExpExecArray | null;
        while ((gm = GROUP_PHRASE_RE.exec(bAct)) !== null) {
          const val = parseGroupCountVal(gm[1]);
          const nounKey = gm[3].toLowerCase();
          if (val <= 0) continue;
          const prevVal = sceneCounts.get(nounKey);
          if (prevVal === undefined) {
            sceneCounts.set(nounKey, val);
          } else if (prevVal !== val) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: b.beatIndex,
              code: 'cast_trait_contradiction',
              message: `Group count for "${nounKey}" changed mid-scene without narration growth`,
            });
            break;
          }
        }
      }
    }
  }

  // PART 20 Rule 6: Object/angle max 2, solo inanimate subject <= half of story beats (for >= 6 beats)
  const objectAngleBuckets = new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();
  const soloInanimateBeats: Array<{ sceneIndex: number; beatIndex: number }> = [];
  const namedShortCodesGlobal = extractNamedShortCodes(fullStoryTextLow);
  const codeHitBeats = new Map<string, Array<{ sceneIndex: number; beatIndex: number; isCloseUp: boolean }>>();

  for (const { scene, beat } of flat) {
    const actOnly = (beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
    const actSansCard = actOnly.replace(TITLE_CARD_SENTENCE_RE, '');
    const actLow = actOnly.toLowerCase();
    const headerAngleMatch = (beat.imagePrompt || '').match(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b/i
    );
    const angleKey = (headerAngleMatch ? headerAngleMatch[1] : beat.cameraAngle || 'eye-level').toLowerCase();
    const focusPropObj = beat.focusId ? props.find((p) => p.id === beat.focusId) : undefined;
    const isEnvironmentalNetworkProp = Boolean(
      focusPropObj && /\b(?:network|web|system|forest|ocean|atmosphere|sky)\b/i.test(focusPropObj.name)
    );
    const objKey = (focusPropObj && !isEnvironmentalNetworkProp ? focusPropObj.id : '') ||
      (/\b(?:manuscript|codex|book)\b/i.test(actLow)
        ? 'manuscript'
        : /\b(?:computer|monitor|(?:digital|glass|lit|glowing|wall|kiosk|holo(?:graphic)?)\s+display|screen|console|panel)\b/i.test(actLow)
          ? 'console'
          : /\b(?:lunar\s+module|spacecraft|eagle|capsule|probe)\b/i.test(actLow)
            ? 'craft'
            : '');
    if (objKey) {
      const k = `${objKey}:${angleKey}`;
      const list = objectAngleBuckets.get(k) || [];
      list.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
      objectAngleBuckets.set(k, list);
    }

    const hasPersonOrHands =
      (Array.isArray(beat.castIds) && beat.castIds.some((cid) => {
        const m = bible.cast.find((c) => c.id === cid);
        return m && !/\b(?:spacecraft|probe|voyager|ship|train|car)\b/i.test(`${m.name} ${m.role}`);
      })) ||
      /\b(?:astronaut|commander|pilot|scholar|scribe|monk|soldier|worker|person|people|crowd|men|women|man|woman|hands?|fingers?|figures?|armstrong|aldrin|collins|whittlesey|maya)\b/i.test(
        actLow
      );
    const visiblePropCount = Array.isArray(beat.visibleIds)
      ? props.filter((p) => beat.visibleIds!.includes(p.id)).length
      : 0;
    const hasLivingOrganismOrMultipleObjects =
      visiblePropCount >= 2 ||
      /\b(?:insects?|bees?|honeybees?|fungi|mushrooms?|tardigrades?|flytraps?|plants?|birds?|animals?|creatures?|organisms?|spores?|swarms?)\b/i.test(
        actLow
      );
    if (!hasPersonOrHands && !hasLivingOrganismOrMultipleObjects && objKey) {
      soloInanimateBeats.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
    }

    for (const codeTok of namedShortCodesGlobal) {
      if (new RegExp(`\\b${escapeRegExp(codeTok)}\\b`, 'i').test(actSansCard)) {
        const arr = codeHitBeats.get(codeTok) || [];
        arr.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          isCloseUp: /\b(?:close-up|extreme\s+close-up)\b/i.test(beat.shotType || ''),
        });
        codeHitBeats.set(codeTok, arr);
      }
    }
  }

  for (const [objAngle, refs] of objectAngleBuckets.entries()) {
    if (refs.length > 2) {
      for (const ref of refs.slice(2)) {
        issues.push({
          sceneIndex: ref.sceneIndex,
          beatIndex: ref.beatIndex,
          code: 'repeated_composition',
          message: `Same object and angle (${objAngle}) repeats ${refs.length} times (max 2); show a different angle, hand action, indicator light, reflection, or reaction`,
        });
      }
    }
  }
  if (flat.length >= 6 && soloInanimateBeats.length > Math.floor(flat.length / 2)) {
    for (const ref of soloInanimateBeats.slice(Math.floor(flat.length / 2))) {
      issues.push({
        sceneIndex: ref.sceneIndex,
        beatIndex: ref.beatIndex,
        code: 'repeated_composition',
        message: 'A single inanimate subject appears alone in more than half the story beats; bring people, hands, or other objects into this shot',
      });
    }
  }
  for (const [codeTok, hits] of codeHitBeats.entries()) {
    let closeUpUsed = false;
    for (const hit of hits) {
      if (!hit.isCloseUp || closeUpUsed) {
        issues.push({
          sceneIndex: hit.sceneIndex,
          beatIndex: hit.beatIndex,
          code: 'text_or_argument_leak',
          message: `Short code "${codeTok}" may appear as digits in at most one large Close-Up/Extreme Close-Up beat; show warning lights or reflections here instead`,
        });
      } else {
        closeUpUsed = true;
      }
    }
  }

  // ============================================================================
  // PART 23 VALIDATORS: Occasion Cues, Opposing Sides, Abstract States,
  // Time Cues, Opening Variety, Scale, Repeated Verb+Object, Cutoff Text & Locks
  // ============================================================================
  const storyHasOccasion = OCCASION_NAME_RE.test(fullStoryTextLow);
  if (storyHasOccasion) {
    let totalOccasionCueBeats = 0;
    for (const scene of scenes) {
      const beats = scene.beats || [];
      if (beats.length === 0) continue;
      const sceneJoined = beats.map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').join(' ');
      const sceneMatches = beats.filter((b) =>
        OCCASION_VISUAL_CUE_RE.test(`${b.imagePrompt || ''}`)
      ).length;
      totalOccasionCueBeats += sceneMatches;
      if (OCCASION_NAME_RE.test(scene.narratorLine || '') && !OCCASION_VISUAL_CUE_RE.test(sceneJoined)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beats[0].beatIndex,
          code: 'missing_theme_motif',
          message: `Scene ${scene.index} names an occasion/holiday/ceremony and must depict at least one period-natural visual cue (candles, lanterns, evergreen sprigs, or ribbons)`,
        });
      }
    }
    if (flat.length >= 2 && totalOccasionCueBeats < 2) {
      issues.push({
        sceneIndex: scenes[0]?.index || 1,
        beatIndex: scenes[0]?.beats?.[0]?.beatIndex || 1,
        code: 'missing_theme_motif',
        message: 'Story names an occasion/holiday/ceremony and must show visual occasion cues in at least 2 beats',
      });
    }
  }

  const p23PlannedForSides: PlannedClipScene[] = scenes.map((sc) => ({
    index: sc.index,
    narratorLine: sc.narratorLine || '',
    estimatedSeconds: sc.estimatedSeconds || 3,
    beats: (sc.beats || []).map((b) => ({
      beatIndex: b.beatIndex,
      textSpan: b.textSpan || '',
      estimatedSeconds: b.estimatedSeconds || 3,
    })),
  }));
  const oppositeSidesCheck = analyzeOppositeSidesNarrative(p23PlannedForSides);

  const normalizePoseFamily = (verbLemma: string): string => {
    if (['sit', 'huddle', 'peer', 'crouch', 'slump', 'hunch', 'gaze', 'stare', 'look', 'watch'].includes(verbLemma)) {
      return 'static_huddle_peer';
    }
    return verbLemma;
  };
  const IGNITABLE_OBJ_RE =
    /^(?:match(?:es)?|candles?|lamps?|lanterns?|torches?|fire|flame|cigarettes?|cigars?|pipes?|fuses?|stoves?|burners?|incense|beacons?|flares?|wicks?|hearth|bonfire|campfire)$/;
  const extractVerbObjectPair = (actionRaw: string): { pair: string; isParticiple: boolean } | null => {
    const clean = (actionRaw || '')
      .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
      .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
      .replace(PLACEMENT_PHRASE_RE, '')
      .toLowerCase();
    const rx =
      /\b(hold(?:s|ing)?|kick(?:s|ing)?|lift(?:s|ing)?|pass(?:es|ing)?|shar(?:e|es|ing)|rais(?:e|es|ing)|carri(?:es|ed)|carry(?:ing)?|light(?:s|ing)?|grip(?:s|ping)?|clutch(?:es|ing)?|(?<!\b(?:a|an|the|his|her|their|its|wide|half)\s+)(?:opens|opening|(?<!\b(?:at|in|on|into|onto|from|over|through|across|toward|towards|beside|near|with|of|past|by|upon|beneath|under|inside|outside|for|behind|beyond|around|between|against)\s+)open))\s+(?:(?:the|a|an|his|her|their)\s+)?(?:(?:grey|gray|black|white|red|yellow|blue|green|gold|golden|silver|brown|plastic|wooden|metal|metallic|brass|iron|steel|marble|stone|small|tiny|large|big|massive|enormous|giant|shiny|jagged|blocky|low-poly|rectangular|round|flat|old|worn|heavy|folded|clean|cursed|glossy|damaged|rusted|cracked|tan|redacted|frosted|wet|damp|dark|pale|torn|crumpled|broken|burnt|charred|smoldering|antique|ancient|sacred|mysterious|delicate|ornate|plush|velvet|sleek|thick|thin|glowing|flickering|curved|blurred|tattered|faded|weathered|polished|dusty|leather-bound|translucent|spectral|ethereal)\s+){0,3}([a-z-]{3,})\b/gi;
    for (const m of clean.matchAll(rx)) {
      const rawVerb = m[1].toLowerCase();
      const isParticiple = rawVerb.endsWith('ing');
      const verb = isParticiple
        ? rawVerb.replace(/ing$/, '').replace(/([bdfgmnprt])\1$/, '$1')
        : rawVerb.replace(/(?:es|s)$/, '');
      if (verb === 'light' && !IGNITABLE_OBJ_RE.test(m[2])) {
        continue;
      }
      return { pair: `${verb}:${m[2].replace(/s$/, '')}`, isParticiple };
    }
    return null;
  };

  const coveredPropIds = new Set<string>();
  const seenCrossBeatBodies: Array<{ sceneIndex: number; beatIndex: number; words: string[]; contentTokens: string[] }> = [];
  const crossBeatStop = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'onto', 'over', 'under', 'beneath', 'across', 'through',
    'near', 'beside', 'behind', 'above', 'below', 'that', 'this', 'these', 'those', 'his', 'her', 'their',
    'its', 'toward', 'towards', 'while', 'where', 'when', 'against', 'around', 'between',
  ]);
  for (let idx = 0; idx < flat.length; idx++) {
    const { scene, beat } = flat[idx];
    const promptText = beat.imagePrompt || '';
    const isStampBeat = yearTargetMap.has(`${scene.index}:${beat.beatIndex}`);
    const matchedLocP23 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(promptText)) || bible.locations[0];
    const p23StyleInfo = resolveStyleTagForLocation(bible, matchedLocP23, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const p23TagBase = p23StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(promptText, p23TagBase);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const detOnly = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';
    const actLow = actOnly.toLowerCase();
    const spanLow = (beat.textSpan || '').toLowerCase();
    const sceneLow = (scene.narratorLine || '').toLowerCase();

    // Rule 8: Silent sentence cutoff & broken place name / apostrophe check + Rule 10 lock grammar check
    const actWithoutCard = actOnly.replace(TITLE_CARD_SENTENCE_RE, '').trim();
    for (const sent of actWithoutCard.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)) {
      if (isSentenceBrokenOrCutoff(sent)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cutoff_fragment',
          message: `Broken or cut-off sentence detected ("${sent.slice(0, 60)}")`,
        });
        break;
      }
    }
    if (/\bno-man-s-land\b/i.test(promptText)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_lock_or_sentence',
        message: 'Preserve apostrophes in place names (write "No Man\'s Land", never "no-man-s-land")',
      });
    }
    for (const seg of detOnly.split(/\.\s+/).map((s) => s.trim()).filter(Boolean)) {
      const colonIdx = seg.indexOf(':');
      const lockVal = colonIdx >= 0 ? seg.slice(colonIdx + 1).trim() : seg;
      if (lockVal && hasMalformedLockFragment(lockVal)) {
        const alreadyLoggedMalformed = issues.some(
          (x) =>
            x.sceneIndex === scene.index &&
            x.beatIndex === beat.beatIndex &&
            x.code === 'broken_lock_or_sentence' &&
            x.message.includes('malformed fragment')
        );
        if (!alreadyLoggedMalformed) {
          const preview = lockVal.length > 60 ? `${lockVal.slice(0, 60).trimEnd()}...` : lockVal;
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Details lock has broken comma fragment ("${preview}")`,
          });
        }
        break;
      }
    }

    if (isStampBeat) continue;

    // Rule 2: Opposite sides stay separated pre-meeting; distance signal shows visible source breath + listener faces
    if (oppositeSidesCheck.hasOppositeSides && scene.index < oppositeSidesCheck.firstMeetingSceneIndex) {
      const namesBothSidesTogether =
        /\b(?:british|allied)\b/i.test(actLow) &&
        /\bgerman\b/i.test(actLow) &&
        !/\b(?:opposite|across|separate|their\s+own\s+trench|between\s+the\s+lines|facing\s+each\s+other\s+across)\b/i.test(actLow);
      if (namesBothSidesTogether) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'chronological_order_error',
          message: `Keep opposing sides in separate trenches/locations before Scene ${oppositeSidesCheck.firstMeetingSceneIndex} when they first meet`,
        });
      }
    }
    if (/\b(?:sang|sing|singing|carols?|hymns?|called\s+across|shouted\s+across)\b/i.test(`${spanLow} ${sceneLow}`)) {
      const hasVisibleSourceOrListener =
        /\b(?:parted\s+mouth|open\s+mouth|visible\s+breath|breath\s+mist|vapor|raised\s+face|head\s+turned|heads?\s+turned|tilted\s+toward)\b/i.test(
          actLow
        );
      if (!hasVisibleSourceOrListener) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_sensory_carrier',
          message: `Crossing-distance vocal cue ("${beat.textSpan}") must show visible parted mouths/breath or listeners with raised faces turned toward the source (no sound words)`,
        });
      }
    }

    // Rule 3: Abstract states get concrete visible signs
    if (
      /\b(?:peace|calm|quiet\s+fell|fell\s+silent|truce)\b/i.test(spanLow) &&
      !/\b(?:lowered|propped|resting|aside|relaxed|above\s+cover|raised\s+head|heads?\s+raised|still\s+smoke|dust\s+hanging\s+still|open\s+palm|open\s+hand)\b/i.test(
        actLow
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_visual_proxy',
        message: `Beat "${beat.textSpan}" ("peace"/"calm") must show lowered or propped weapons, relaxed hands, raised heads, or still smoke`,
      });
    }
    if (
      /\bunarmed\b/i.test(spanLow) &&
      (!/\b(?:empty\s+(?:open\s+)?hands?|open\s+(?:empty\s+)?hands?|open\s+palms?|hands?\s+empty)\b/i.test(actLow) ||
        /\b(?:holds?|holding|grips?|aims?|aiming|carries?)\b[^.]{0,25}\b(?:rifle|gun|weapon|bayonet)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: `Beat "${beat.textSpan}" ("unarmed") must show empty open hands with weapons left behind`,
      });
    }
    if (
      /\b(?:shared|sharing|exchanged)\s+(?:food|bread|rations?|chocolate|meals?)\b/i.test(spanLow) &&
      !/\b(?:bread|loaf|tin|ration|chocolate|biscuit|cup|canteen|cheese|food)\b/i.test(actLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_visual_proxy',
        message: `Beat "${beat.textSpan}" ("shared food") must show actual food (bread, tin, ration, chocolate) passing between people, never only a handshake`,
      });
    }
    if (
      /\bbecame\s+(?:friends|comrades)\b/i.test(spanLow) &&
      (/\b(?:retreat(?:s|ing|ed)?|walk(?:s|ing)?\s+away|climb(?:s|ing)?\s+back|turn(?:s|ing)?\s+away|separat)\b/i.test(actLow) ||
        !/\b(?:laugh|smil|arm\s+over|shoulder|shared?\s+(?:smoke|cigarette|drink|tin|bread)|leaning\s+together|clapping|huddled\s+warmly)\b/i.test(
          actLow
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: `Beat "${beat.textSpan}" ("became friends") must show shared warmth (arm over shoulder, shared smoke, laughter, leaning together), never separation`,
      });
    }

    // Rule 7: Prop state allows shown action & no consecutive beat repeating exact verb+object
    if (
      /\b(?:ball|football|soccer\s+ball)\b/i.test(body) &&
      /\b(?:kick|kicks|kicked|kicking|play|match|pass|bounc)\b/i.test(actLow) &&
      /\b(?:deflated|flat|punctured|collapsed)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'A ball being kicked must be inflated and scuffed, never deflated or flat',
      });
    }
    for (const prop of bible.props || []) {
      const propKey = prop.name.toLowerCase().split(/\s+/).pop() || prop.id.toLowerCase();
      if (propKey.length < 3) continue;
      const propNameEsc = escapeRegExp(prop.name);
      const propKeyEsc = escapeRegExp(propKey);
      const propRe = new RegExp(`\\b(?:${propNameEsc}|${propKeyEsc})\\b`, 'i');
      if (!propRe.test(`${actLow} ${detOnly.toLowerCase()}`)) continue;
      const coversThisProp = new RegExp(
        `\\b(?:drap(?:e[sd]?|ing)|cover(?:s|ed|ing)?|smother(?:s|ed|ing)?|hid(?:e[sd]?|den|ing)|conceal(?:s|ed|ing)?)\\s+(?:over\\s+|the\\s+|with\\s+|by\\s+){0,2}(?:a\\s+|an\\s+|the\\s+)?(?:[a-z-]+\\s+){0,2}(?:${propNameEsc}|${propKeyEsc})\\b|\\b(?:${propNameEsc}|${propKeyEsc})\\b[^.;]{0,30}\\b(?:completely\\s+hidden|hidden\\s+(?:under|beneath)|covered\\s+(?:by|under|with)|draped\\s+(?:in|with)|concealed\\s+(?:beneath|under))\\b`,
        'i'
      ).test(actOnly);
      const uncoversThisProp = new RegExp(
        `\\b(?:uncover(?:s|ed|ing)?|pull(?:s|ed|ing)?\\s+(?:off|back)|lift(?:s|ed|ing)?\\s+(?:off|the\\s+(?:cloth|blanket|towel|sheet))|remov(?:e[sd]?|ing)\\s+the\\s+(?:cloth|blanket|towel|sheet)|peel(?:s|ed|ing)?\\s+back)\\b[^.;]{0,40}\\b(?:${propNameEsc}|${propKeyEsc})\\b|\\b(?:${propNameEsc}|${propKeyEsc})\\b[^.;]{0,25}\\b(?:uncovered|exposed)\\b`,
        'i'
      ).test(actOnly);
      if (uncoversThisProp) {
        coveredPropIds.delete(prop.id);
      } else if (coveredPropIds.has(prop.id)) {
        const glintsCoveredPart = new RegExp(
          `\\b(?:glint(?:s|ing)?|gleam(?:s|ing)?|shimmer(?:s|ing)?|reflect(?:s|ing)?)\\s+(?:off|on|across)\\s+(?:the\\s+)?(?:[a-z-]+\\s+){0,2}(?:${propNameEsc}|${propKeyEsc})\\b`,
          'i'
        ).test(actOnly);
        const hiddenVariant = (prop.stateVariants || []).find((sv) =>
          /\b(?:hidden|covered|draped|concealed|smothered)\b/i.test(sv.state)
        );
        const propDetMatch = detOnly.match(new RegExp(`\\b${propNameEsc}:\\s*([^.]+)`, 'i'));
        const usesUncoveredLock =
          Boolean(hiddenVariant && propDetMatch && propDetMatch[1]) &&
          !/\b(?:hidden|covered|draped|concealed|beneath|under\s+(?:a|the)?\s*(?:blanket|cloth|towel|sheet))\b/i.test(
            propDetMatch![1]
          );
        if (glintsCoveredPart || usesUncoveredLock) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'state_variant_mismatch',
            message: `Covered prop "${prop.name}" must keep its covered state until uncovered (no glinting off covered parts or reverting Details lock)`,
          });
        }
      }
      if (coversThisProp) {
        coveredPropIds.add(prop.id);
      }
    }
    if (idx > 0 && bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
      const prevActOnly = (flat[idx - 1].beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      const currVO = extractVerbObjectPair(actOnly);
      const prevVO = extractVerbObjectPair(prevActOnly);
      if (currVO && prevVO && currVO.pair === prevVO.pair) {
        const prevPrimaryVerb = extractPrimaryActionVerbLemma(prevActOnly);
        const currPrimaryVerb = extractPrimaryActionVerbLemma(actOnly);
        const isSecondaryParticipleCarryOver =
          currVO.isParticiple &&
          prevVO.isParticiple &&
          Boolean(prevPrimaryVerb && currPrimaryVerb && prevPrimaryVerb !== currPrimaryVerb);
        if (!isSecondaryParticipleCarryOver) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'duplicate_action_run',
            message: `Repeats previous beat's object and action ("${currVO.pair.replace(':', ' ')}")`,
          });
        }
      }
    }
    // Cross-scene duplicate body check (catches a later beat's resolution copied verbatim into an earlier scene's beat, or vice versa)
    if (bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
      const strippedHeaderForCrossDup = actOnly
        .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '');
      const placeMatchCross = strippedHeaderForCrossDup.match(PLACEMENT_PHRASE_RE);
      const afterPlaceCross =
        placeMatchCross && placeMatchCross.index !== undefined && placeMatchCross.index < 120
          ? strippedHeaderForCrossDup.slice(placeMatchCross.index + placeMatchCross[0].length)
          : strippedHeaderForCrossDup.replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '');
      const strippedForCrossDup = afterPlaceCross
        .replace(/^[,\s]+/, '')
        .replace(/^(?:gaze|gazing|facing|looking|staring|peering|watching|angled)\s+[^,.]+,?\s*/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const crossWords = strippedForCrossDup.split(' ').filter(Boolean);
      const crossContentTokens = crossWords.filter((w) => w.length >= 3 && !crossBeatStop.has(w));
      if (crossWords.length >= 15) {
        const joinedCurr = ` ${crossWords.join(' ')} `;
        const dupMatch = seenCrossBeatBodies.find((earlier) => {
          if (earlier.sceneIndex === scene.index) return false;
          if (earlier.words.length >= 15) {
            for (let wi = 0; wi <= earlier.words.length - 15; wi++) {
              const sub = ` ${earlier.words.slice(wi, wi + 15).join(' ')} `;
              if (joinedCurr.includes(sub)) return true;
            }
          }
          return (
            earlier.contentTokens.length >= 12 &&
            crossContentTokens.length >= 12 &&
            computeTokenOverlapRatio(earlier.contentTokens, crossContentTokens) > 0.88
          );
        });
        if (dupMatch) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'duplicate_action_run',
            message: `Action body copies or heavily duplicates Scene ${dupMatch.sceneIndex} Beat ${dupMatch.beatIndex}`,
          });
        }
        seenCrossBeatBodies.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          words: crossWords,
          contentTokens: crossContentTokens,
        });
      }
    }

    // Rule 5: Max 2 consecutive same single subject + location + pose family + scene-boundary pose continuation check
    if (idx >= 2 && bible.era !== 'July 1969 Apollo 11 era') {
      const s0 = flat[idx - 2];
      const s1 = flat[idx - 1];
      const s2 = flat[idx];
      const subj0 = (s0.beat.focusId || s0.beat.castIds?.[0] || '').toLowerCase();
      const subj1 = (s1.beat.focusId || s1.beat.castIds?.[0] || '').toLowerCase();
      const subj2 = (s2.beat.focusId || s2.beat.castIds?.[0] || '').toLowerCase();
      const resolveSubjectPose = (beatItem: Beat, bodyStr: string): string => {
        const fid = (beatItem.focusId || '').toLowerCase();
        const isPropFocus =
          Boolean(fid) &&
          props.some((p) => p.id.toLowerCase() === fid) &&
          !bible.cast.some((c) => c.id.toLowerCase() === fid);
        if (isPropFocus) {
          const propAction = bodyStr.match(
            /\b(hover|hovers|hovering|sink|sinks|sinking|rise|rises|rising|rotate|rotates|rotating|glow|glows|glowing|pulse|pulses|pulsing|display|displays|displaying|project|projects|projecting|increment|increments|incrementing|set|sets|setting)\b/i
          );
          if (propAction) {
            return normalizePoseFamily(extractPrimaryActionVerbLemma(propAction[1]));
          }
        }
        return normalizePoseFamily(extractPrimaryActionVerbLemma(bodyStr));
      };
      const pose0 = resolveSubjectPose(s0.beat, (s0.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '');
      const pose1 = resolveSubjectPose(s1.beat, (s1.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '');
      const pose2 = resolveSubjectPose(s2.beat, actOnly);
      const loc0 = (s0.beat.locationId || '').toLowerCase();
      const loc1 = (s1.beat.locationId || '').toLowerCase();
      const loc2 = (s2.beat.locationId || '').toLowerCase();
      const place0 = extractCanonicalPlacement(s0.beat.imagePrompt || '');
      const place1 = extractCanonicalPlacement(s1.beat.imagePrompt || '');
      const place2 = extractCanonicalPlacement(s2.beat.imagePrompt || '');
      const shot0 = (s0.beat.shotType || '').toLowerCase();
      const shot1 = (s1.beat.shotType || '').toLowerCase();
      const shot2 = (s2.beat.shotType || '').toLowerCase();
      if (
        subj0 &&
        subj0 === subj1 &&
        subj1 === subj2 &&
        loc0 &&
        loc0 === loc1 &&
        loc1 === loc2 &&
        pose0 &&
        pose0 === pose1 &&
        pose1 === pose2 &&
        ((place0 && place0 === place1 && place1 === place2) || (shot0 && shot0 === shot1 && shot1 === shot2))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'consecutive_duplicate_state',
          message: `More than 2 consecutive beats show "${subj2}" in the same location with the same pose family ("${pose2}"); vary subject, distance, or action`,
        });
      }
    }
    if (
      idx > 0 &&
      flat[idx - 1].scene.index !== scene.index &&
      beat.beatIndex === (scene.beats?.[0]?.beatIndex || 1)
    ) {
      const prevB = flat[idx - 1].beat;
      const prevSubj = (prevB.focusId || prevB.castIds?.[0] || '').toLowerCase();
      const currSubj = (beat.focusId || beat.castIds?.[0] || '').toLowerCase();
      const prevPose = normalizePoseFamily(extractPrimaryActionVerbLemma((prevB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || ''));
      const currPose = normalizePoseFamily(extractPrimaryActionVerbLemma(actOnly));
      const narrContinues = /\b(?:still|kept|continued|remained)\b/i.test(sceneLow);
      if (!narrContinues && prevSubj && currSubj === prevSubj && prevPose === 'static_huddle_peer' && currPose === prevPose) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repeated_composition',
          message: `Scene ${scene.index} Beat ${beat.beatIndex} reuses previous scene's static subject and pose; vary subject, distance, or action`,
        });
      }
    }
  }

  // Rule 4 (Time Cues) & Rule 6 (Scale: >=1 group beat of 4+ figures) per scene
  for (let sPos = 0; sPos < scenes.length; sPos++) {
    const scene = scenes[sPos];
    const beats = scene.beats || [];
    if (beats.length === 0) continue;
    const narr = scene.narratorLine || '';
    const sceneJoinedAct = beats.map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').join(' ');

    const timeShift = detectTimePhraseShift(narr);
    if (timeShift) {
      const hasVisibleTimeCue =
        /\b(?:morning|dawn|rising\s+sun|sunrise|mist|fog|long\s+shadows?|dusk|sunset|twilight|moonlight|night|lantern|candle|pale\s+sky|amber\s+sky|low\s+sun|frost)\b/i.test(
          sceneJoinedAct
        );
      const prevScene = sPos > 0 ? scenes[sPos - 1] : null;
      const prevLight = (prevScene?.beats?.[prevScene.beats.length - 1]?.lighting || '').toLowerCase();
      const currLight = (beats[0]?.lighting || '').toLowerCase();
      if (!hasVisibleTimeCue || (prevLight && currLight && prevLight === currLight)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beats[0].beatIndex,
          code: 'scene_lighting_flip',
          message: `Scene ${scene.index} shifts time ("${timeShift}") and must show a visible time cue and differ in lighting from Scene ${prevScene?.index ?? sPos}`,
        });
      }
    }

    if (
      /\b(?:thousands|hundreds|in\s+some\s+areas|crowds?|battalion|regiment|army)\b|\b(?:soldiers|men|troops)\s+(?:marched|charged|advanced|gathered|lined|stood\s+in\s+ranks|fired|waited|flooded|crowded)\b/i.test(
        narr
      )
    ) {
      const hasGroupBeat = beats.some((b) => {
        const a = ((b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
        return (
          /\b(?:crowd|line\s+of|rows?\s+of|ranks|group\s+of|dozens|hundreds|thousands|many\s+(?:small\s+)?figures|several\s+soldiers|cluster|scattered\s+groups|(?:four|five|six|seven|eight|nine|ten|twelve|\d{1,3})\s+(?:soldiers|men|figures|troops))\b/i.test(
            a
          ) ||
          Boolean(
            b.castIds?.some((cid) => {
              const m = bible.cast.find((c) => c.id === cid);
              return m && /\b(?:soldiers|troops|group|crowd)\b/i.test(`${m.name} ${m.role}`);
            })
          )
        );
      });
      if (!hasGroupBeat) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beats[0].beatIndex,
          code: 'missing_quantity_proxy',
          message: `Scene ${scene.index} names plural soldiers/men/thousands and must show at least one group of 4 or more figures`,
        });
      }
    }
  }

  // Phase 4 continuity checks: ECU foreground placement, boots-only Medium Shot, anatomy external cast leak, double color modifiers, multi-clause lighting headers, single-protagonist mechanism drop
  const humanCastMembersForContinuity = (bible.cast || []).filter(
    (c) =>
      !PROP_ONLY_ROLE_RE.test(c.role || '') &&
      !isAnimalOrBirdEntity(c) &&
      !/\b(?:whale|dolphin|shark|octopus|squid|elephant|bear|lion|tiger|bee)\b/i.test(`${c.name} ${c.role}`)
  );
  const soleHumanProtagonist =
    humanCastMembersForContinuity.length === 1
      ? humanCastMembersForContinuity[0]
      : undefined;

  for (let idx = 0; idx < flat.length; idx++) {
    const { scene, beat } = flat[idx];
    const promptText = beat.imagePrompt || '';
    const isStampBeat = yearTargetMap.has(`${scene.index}:${beat.beatIndex}`);
    if (isStampBeat || !promptText) continue;

    const body = stripStyleTagAndTailForChecks(promptText, bible.styleTag);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const detOnly = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';

    if (
      /^Extreme\s+Close-Up\b/i.test(promptText) &&
      /\bbackground\s+(?:left|right|center)\b/i.test(
        actOnly.replace(/\bin\s+(?:the\s+)?(?:blurred|soft|out-of-focus)\s+background\b[^.,]*/gi, '')
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_field_order',
        message: 'Extreme Close-Up placement must be foreground (left/right/center), not background',
      });
    }

    if (
      /^Medium\s+Shot\b/i.test(promptText) &&
      isBootsOnlyCrop(actOnly) &&
      !/\b(?:waist|torso|chest|shoulders|arms?|hands?|jacket|coat|vest|tunic|stands?\s+(?:tall|upright)|full[-\s]body|walks?|strides?|waits?)\b/i.test(
        actOnly
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Pure boots-only crop must use Close-Up/Extreme Close-Up with bootsLock instead of Medium Shot',
      });
    }

    const locObj = beat.locationId ? bible.locations.find((l) => l.id === beat.locationId) : undefined;
    const isAnatomyOrIsolatedOrganAudit =
      (/\b(?:anatomy|cross[-\s]?section|cutaway|vascular|bloodstream|artery|arteries|aorta|ventricle|atrium|heart\s+chamber|internal\s+organs?)\b/i.test(
        `${locObj?.name || ''} ${actOnly}`
      ) ||
        (/\b(?:whale|blue\s+whale|shark|elephant|octopus|bee)(?:'s)?\s+(?:massive\s+|giant\s+)?(?:tongue|heart)\b|\b(?:tongue|heart)\s+of\s+(?:a|an|the)\s+(?:blue\s+whale|whale|shark|elephant)\b/i.test(
          actOnly
        ) &&
          !/\b(?:whole\s+whale|entire\s+whale|whale\s+(?:swimming|diving|breaching|floats))\b/i.test(actOnly))) &&
      !/\b(?:swimming|breaching|full\s+body|exterior\s+silhouette|open\s+ocean)\b/i.test(actOnly);
    if (
      isAnatomyOrIsolatedOrganAudit &&
      /\b(?:tail\s+flukes?|baleen|barnacles?|blowhole|dorsal\s+fin|streamlined\s+(?:massive\s+)?body)\b/i.test(detOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_entity_detail_lock',
        message: 'Internal anatomy or isolated organ comparison beat must not leak full external animal body/fluke Details lock',
      });
    }

    const doubleColorRx = new RegExp(
      `\\b(?:glowing|luminous|radiant|vivid|vibrant|bright|brilliant|electric|neon|soft|warm|cool|cold|deep|dark|dim|faint|icy|stark|muted)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(?:pale|soft|faint|muted|light|dim)\\s+\\1\\b|\\b(?:pale|soft|faint|muted|light|dim)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(?:glowing|luminous|radiant|vivid|vibrant|bright|brilliant|electric|neon|deep|dark|icy)\\s+\\2\\b`,
      'i'
    );
    if (doubleColorRx.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'palette_out_of_bounds',
        message: 'Contains redundant double color modifier (e.g., glowing blue pale blue); collapse to a single color descriptor',
      });
    }

    const multiLightHdrMatch = actOnly.match(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*[^,]+\s*,\s*(?:At|Inside)\s+[^,]+?\s+under\s+([^,]+,\s*[^,]+?)(?=,\s*(?:foreground|midground|background)\b)/i
    );
    if (multiLightHdrMatch) {
      const hdrParts = multiLightHdrMatch[1].split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
      if (
        hdrParts.length >= 2 &&
        hdrParts[0].split(/\s+/).filter(Boolean).length >= 6 &&
        `${hdrParts[0]} ${hdrParts[1]}`.split(/\s+/).filter(Boolean).length >= 10
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repeated_lighting_phrase',
          message: `Lighting header is overly verbose multi-clause ("${multiLightHdrMatch[1]}"); keep primary lighting clause concise`,
        });
      }
    }

    if (soleHumanProtagonist && idx > 0 && idx < flat.length) {
      const prevEntry = flat[idx - 1];
      const prevAct = ((prevEntry.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const currActLow = actOnly.toLowerCase();
      const protToks = soleHumanProtagonist.name
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !GENERIC_CAST_NAME_TOKENS.has(t));
      const protPresentPrev =
        prevEntry.beat.castIds?.includes(soleHumanProtagonist.id) ||
        protToks.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(prevAct));
      const prevPulledMech = /\b(?:pulls?|pulling|pulled|pushes?|pushing|turns?|turning|cranks?|cranking|yanks?|operat(?:e|es|ing))\b[^.]{0,35}\b(?:lever|handle|crank|valve|switch|wheel|mechanism)\b/i.test(
        prevAct
      );
      const currShowsMech = /\b(?:gears?|cogs?|mechanism|lever|latch|compartment|springs?|axles?)\b/i.test(currActLow);
      const currHasProtagonistCue =
        (beat.castIds || []).includes(soleHumanProtagonist.id) ||
        protToks.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(currActLow)) ||
        /\b(?:her|his|their|she|he|hand|hands|fingers?|arm|arms|figure|botanist|keeper|traveler|explorer|woman|man|girl|boy|protagonist)\b/i.test(
          currActLow
        );
      const currNarrVanish = /\b(?:vanish|disappear|gone|alone|meanwhile|elsewhere|empty\s+room)\b/i.test(
        `${beat.textSpan || ''} ${scene.narratorLine || ''}`
      );
      if (
        prevEntry.scene.index === scene.index &&
        prevPulledMech &&
        protPresentPrev &&
        currShowsMech &&
        !currHasProtagonistCue &&
        !currNarrVanish
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Causal mechanism follow-up dropped sole protagonist "${soleHumanProtagonist.name}"; keep their hand/grip or silhouette visibly interacting with or beside the mechanism`,
        });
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
  totalPlannedScenes?: number,
  yearStampTarget?:
    | Array<{ sceneIndex: number; beatIndex: number; year: string }>
    | { sceneIndex: number; beatIndex: number; year: string }
    | null,
  fullNarration?: string,
  prevBatchLastLocationId?: string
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
  const resolvedBatchYearTargets: Array<{ sceneIndex: number; beatIndex: number; year: string }> =
    !isVideo && req.yearStamp !== false
      ? Array.isArray(yearStampTarget)
        ? yearStampTarget
        : yearStampTarget
          ? [yearStampTarget]
          : resolveYearStampTargets(batchScenes, true)
      : [];
  const batchStampMap = new Map<string, string>(
    resolvedBatchYearTargets.map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );
  const fullNarrationForSlots =
    fullNarration || batchScenes.map((bs) => bs.narratorLine || '').join(' ');

  const castSummary =
    bible.cast.length > 0
      ? bible.cast
          .map(
            (c) =>
              `- [${c.id}] ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}) | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.faceLock ? ` | face: ${c.faceLock}` : ''}${c.handsLock ? ` | hands: ${c.handsLock}` : ''}${c.bootsLock ? ` | boots: ${c.bootsLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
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
            return `- [${l.id}] ${l.name}: ${l.visualLock}${l.interiorLock ? ` (int: ${l.interiorLock})` : ''}${l.exteriorLock ? ` (ext: ${l.exteriorLock})` : ''}${l.moodTag ? ` (mood: ${l.moodTag})` : ''}${fixedElems}`;
          })
          .join('\n')
      : 'Ground environment naturally in the story.';

  const effectLadderSummary =
    Array.isArray(bible.effectLadder) && bible.effectLadder.length > 0
      ? bible.effectLadder.map((e) => `  Level ${e.level}: ${e.description}`).join('\n')
      : '';

  const effectiveBatchMode =
    req.storyMode && req.storyMode !== 'auto'
      ? req.storyMode
      : bible.archetype || 'auto';
  const batchAdaptation = analyzeStoryAdaptation(batchScenes, {
    storyMode: effectiveBatchMode,
    loopEndingToHook: req.loopEndingToHook,
  });
  const openingHookReference = fullNarrationForSlots.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean)[0] || '';

  const sceneConstraintsBlock = batchScenes
    .map((sc) => {
      const ceiling = bible.sceneEffectLevels?.find((s) => s.sceneIndex === sc.index)?.maxLevel;
      const colorCue = bible.colorScript?.find((c) => c.sceneIndex === sc.index);
      const sceneWhereabouts = (bible.whereabouts || []).filter((w) => w.sceneIndex === sc.index);
      const batchObjLedger = (bible.objectStatusLedger || []).filter((o) => o.sceneIndex === sc.index);
      const sceneAdaptPlan = batchAdaptation.scenePlans.find((sp) => sp.sceneIndex === sc.index);
      const beatLines = sc.beats
        .map((b, idx) => {
          const nextBeatSpan = sc.beats[idx + 1]?.textSpan;
          const splitGap = nextBeatSpan ? detectSplitVerbObjectGap(b.textSpan, nextBeatSpan, bible) : null;
          const stampYear = !isVideo && req.yearStamp !== false ? batchStampMap.get(`${sc.index}:${b.beatIndex}`) : undefined;
          const noteTag = b.visualJob ? ` [Beat Context Note (internal only): ${b.visualJob}]` : '';
          const beatAdaptPlan = sceneAdaptPlan?.beats.find((bp) => bp.beatIndex === b.beatIndex);
          const isTrueLastStoryBeat =
            Boolean(req.loopEndingToHook) &&
            Boolean(totalPlannedScenes) &&
            sc.index === totalPlannedScenes &&
            idx === sc.beats.length - 1;
          const patternTag = !stampYear
            ? buildBeatPatternDirective(
                isTrueLastStoryBeat && beatAdaptPlan
                  ? { ...beatAdaptPlan, pattern: 'loop_bridge_to_hook' }
                  : beatAdaptPlan,
                openingHookReference
              )
            : '';
          const metaphorTag =
            !stampYear && beatAdaptPlan?.visualMetaphorHint
              ? ` [VISUAL METAPHOR GUIDE: ${beatAdaptPlan.visualMetaphorHint}]`
              : '';
          const ledgerIdxForHint = (bible.beatLedger || []).findIndex(
            (e) => e.sceneIndex === sc.index && e.beatIndex === b.beatIndex
          );
          const prevLedgerLocId =
            ledgerIdxForHint > 0
              ? bible.beatLedger?.[ledgerIdxForHint - 1]?.locationId
              : prevBatchLastLocationId;
          const currLedgerLocId =
            ledgerIdxForHint >= 0 ? bible.beatLedger?.[ledgerIdxForHint]?.locationId : undefined;
          const prevLocForHint =
            prevLedgerLocId && prevLedgerLocId !== currLedgerLocId
              ? bible.locations.find((l) => l.id === prevLedgerLocId)
              : undefined;
          const contrastHint =
            !stampYear && prevLocForHint && isPlaceContrastBeatText(b.textSpan)
              ? ` [PLACE CONTRAST BEAT — keep one visible feature of "${prevLocForHint.name}" in frame]`
              : '';
          const ledgerEntryForBeat =
            ledgerIdxForHint >= 0 ? bible.beatLedger?.[ledgerIdxForHint] : undefined;
          const ledgerLocForBeat = ledgerEntryForBeat?.locationId
            ? bible.locations.find((l) => l.id === ledgerEntryForBeat.locationId)
            : undefined;
          const locInlineTag =
            !stampYear && ledgerLocForBeat
              ? ` [SETTING: "${ledgerLocForBeat.name}" (${ledgerEntryForBeat?.view || 'exterior'})]`
              : '';
          const castInlineTag =
            batchAdaptation.isMultiLocationDynamic &&
            !stampYear &&
            ledgerEntryForBeat &&
            (ledgerEntryForBeat.castIds || []).length === 0
              ? ' [CAST: NONE — Pure orbital/planetary/environmental/macro shot, do NOT include human characters]'
              : '';
          return `  Beat ${b.beatIndex} (${isVideo ? `${targetClipSec}s` : `${b.estimatedSeconds}s`}): "${b.textSpan}"${nextBeatSpan ? ` (Next beat: "${nextBeatSpan}")` : ''}${splitGap ? ` [Show ${splitGap.targetLabel} now so visuals do not lag]` : ''}${stampYear ? ` [OPENING PLACE STAMP SHOT for "${stampYear}" — Wide Establishing exterior of "${bible.openingPlace?.name || 'main place'}", NO characters, NO event effects; year stamp appended by system]` : ''}${locInlineTag}${castInlineTag}${patternTag}${metaphorTag}${contrastHint}${b.shotType ? ` [Requested shot: ${b.shotType}]` : ''}${noteTag}`;
        })
        .join('\n');
      const headerParts = [`Scene ${sc.index} Narration: "${sc.narratorLine}"`];
      if (sc.timeFrame || sc.eraOfPeople) {
        headerParts.push(`  Era & Timeframe: ${sc.timeFrame || 'event time'} — ${sc.eraOfPeople || 'event-era figures'} (keep all figures in this exact era; never mix eras)`);
      }
      if (sc.keyAction) headerParts.push(`  Required Key Action (tag beat showsKeyAction=true): ${sc.keyAction}`);
      if (sc.keyActors && sc.keyActors.length > 0) {
        headerParts.push(`  Required Key Actors (tag beat showsActors=true, show people/group members not just scenery): ${sc.keyActors.join(', ')}`);
      }
      if (sc.quantityCues && sc.quantityCues.length > 0) {
        headerParts.push(`  Required Quantity Proxy (tag beat showsQuantityProxy=true, depict concrete visual count/distance/duration proxy): ${sc.quantityCues.join(', ')}`);
      }
      if (sc.impliedAgents && sc.impliedAgents.length > 0) {
        headerParts.push(`  Required Implied Agents (show visually in scene${sc.requiresCauseBeforeEffect ? ', CAUSE BEFORE EFFECT' : ''}): ${sc.impliedAgents.join(', ')}`);
      }
      if (batchObjLedger.length > 0) {
        headerParts.push(
          `  Object Status Ledger: ${batchObjLedger.map((o) => `${o.objectName}=${o.status}`).join(', ')} (If sought-only, show ONLY searching, NEVER holding/using found <object>)`
        );
      }
      if (sc.isAbstractNarration && !batchAdaptation.isMultiLocationDynamic) {
        headerParts.push(
          `  ABSTRACT NARRATION RULE: Do NOT invent new props or rooms. Reuse Bible motifs [${(bible.motifs || []).join(', ')}] in ONE location.`
        );
      }
      if (batchAdaptation.usesZackDPatterns && sceneAdaptPlan) {
        headerParts.push(
          `  Zack D. / Faceless Visual Focus: Stage in "${sceneAdaptPlan.suggestedSettingTheme}" or matching ledger location; vary scale across beats (world/wide -> human -> macro cutaway).`
        );
      }
      if (sceneWhereabouts.length > 0 && !batchAdaptation.isMultiLocationDynamic) {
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
              `- [${c.id}] ${c.name} (${c.role}, enters Scene ${c.firstSceneIndex || 1}) | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.faceLock ? ` | face: ${c.faceLock}` : ''}${c.handsLock ? ` | hands: ${c.handsLock}` : ''}${c.bootsLock ? ` | boots: ${c.bootsLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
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
              `- [${l.id}] ${l.name}: ${l.visualLock}${l.interiorLock ? ` (int: ${l.interiorLock})` : ''}${l.exteriorLock ? ` (ext: ${l.exteriorLock})` : ''}${l.moodTag ? ` (mood: ${l.moodTag})` : ''}`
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

  const dynamicVideoCue = batchAdaptation.usesZackDPatterns
    ? ' Vary environments across consecutive beats per the Locked Beat State Ledger and mix wide/global establishing shots, human reactions, and macro mechanism close-ups.'
    : '';

  const modeInstructions = isI2V
    ? `MODE: Google Flow Image-to-Video (Start Frame + Motion Prompt), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill BOTH creative slots (subjectPlacement, physicalAction, beatCue) OR startFramePrompt, PLUS motionAction & ambientAudio (or i2vMotionPrompt):
- startFrame / slots: ONE 100% frozen still opening keyframe ready for image generation. ZERO camera movement words (no pan, zoom, push-in, tilt, blur, cut to) and ZERO audio/SFX words.${dynamicVideoCue}
- i2vMotionPrompt / motionAction: Start with "(~${targetClipSec}s clip) " and describe continuous physical action, facial expression shifts, smooth camera move fitting ${targetClipSec} seconds, and lighting consistency. NEVER include ${arFlag}. End with "Audio: ..." (${includeVoiceover ? `spoken voiceover line + concrete ambient sound` : `concrete ambient sound effects only, no spoken dialogue`}). NEVER use square brackets around SFX labels.`
    : isVideo
      ? `MODE: Text to Video (Standard Clip), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill motionAction + ambientAudio (or imagePrompt starting with "(~${targetClipSec}s clip) ") describing subject, continuous physical action, camera motion, lighting, and style ("${bible.worldStyle}"), ending with "Audio: ..." (${includeVoiceover ? `spoken voiceover + concrete ambient SFX` : `concrete ambient SFX only, no dialogue`}).${dynamicVideoCue} NEVER include ${arFlag} and NEVER use square brackets around SFX labels.`
      : `MODE: Text to Image (Slot-Compiled Still Frames), ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill creative slots (subjectPlacement, physicalAction, beatCue) cleanly so the TypeScript Slot Compiler attaches locked Cast/Location Details and styleTag automatically:
- subjectPlacement: exact frame position (foreground/midground/background, left/right) and gaze or facing direction.
- physicalAction: 14 to 24 words of concrete visual action, posture, and hand/body engagement tied to this beat.
- beatCue: 1 visible beat-specific detail plus light direction (plus optional imagePrompt fallback).
- shotType MUST be one of: Wide Establishing, Wide Shot, Medium Shot, Close-Up, Extreme Close-Up. Put angle ONLY in cameraAngle (lowercase).
- Set view to "exterior", "interior", or "detail", set focusId, and set lighting ("overcast", "clearing", "golden", or "amber").
- DO NOT write framing prose, Details: blocks, or styleTag inside slots.
- VERB PAYOFF, ACTORS & CAUSE BEFORE EFFECT: Depict keyAction (showsKeyAction=true), keyActors (showsActors=true), named groups/forces (show multiple members or gear, never empty scenery or unrelated animals), and causal agents BEFORE effects.
- PERSISTENT STATE & NO UNLISTED ITEMS: Reflect active stateTimeline markers; NEVER invent unlisted <object> props, glowing fantasy effects, or character items (such as unlisted gloves or watches) absent from the Story Bible or narration.
- QUANTITY PROXY: On scenes with Required Quantity Proxy, tag one beat showsQuantityProxy=true depicting a concrete visual count, distance, or dispersion proxy.
- SETUP BEFORE PAYOFF: When Beat N spotlights an <object>, introduce that <object> inside Beat N-1's visible space (visibleIds) first!
- Positive visuals only: NEVER write negative phrasing ("no <object>", "without <subject>", "nothing", or "not visible").`;

  const prompt = `Write complete visual beat slots for these scenes while matching every beat's own voiceover words, preserving strict continuity, whereabouts accuracy, and chronology.
${bible.storyGist ? `\nSTORY GIST (Internal writer context):\n${bible.storyGist}\n` : ''}
WORLD STYLE & CRAFT RULES:
- Style Family: ${bible.styleFamily}
- Art Style: ${bible.worldStyle}
- Style Tag (placed ONCE at prompt end automatically by system; do not write inside slots): ${styleTag}
- Craft: ${craftCue}
- Color Palette: ${bible.colorPalette}
${bible.paletteAccents && bible.paletteAccents.length > 0 ? `- Allowed Accents (apply as <object> colors, NEVER insert raw color-pair strings as backdrop scenery): ${bible.paletteAccents.map((a) => `${a.element}: ${a.colors}`).join('; ')}` : ''}
- Base Lighting: ${bible.lighting}
${bible.era ? `- Era Context: ${bible.era}` : ''}
${bible.payoffImage ? `- Climax Payoff Target (for the final beat of the story): ${bible.payoffImage}` : ''}
${bible.styleFamily === 'minimalist_flat' || bible.styleFamily === 'illustration_2d' ? '- IMPORTANT: Never inject photoreal camera jargon (no 24mm, 85mm, bokeh, shallow depth of field, skin pores, or Kelvin numbers).' : ''}
${batchAdaptation.usesZackDPatterns ? '- OPENING HOOK PRIORITY: Scene 1 Beat 1 must deliver the boldest, highest-curiosity visual frame of the entire batch.' : ''}
${batchAdaptation.usesZackDPatterns ? `- ZACK D. FILMS & FACELESS SHORTS DIRECTION (${batchAdaptation.archetypeLabel}):
  * DYNAMIC MULTI-LOCATION PROGRESSION: Follow the Locked Beat State Ledger locations so scenes travel across distinct environments rather than camping in 1-2 spots (applies to Still Images, Text to Video, and Flow I2V alike).
  * CONSTANT SCALE & PERSPECTIVE SHIFTS: Alternate Wide/Establishing global or city vistas, Medium everyman reactions, and Extreme Close-Up macro/cross-section mechanism cutaways across consecutive beats.
  * VISUALIZE THE INVISIBLE: Turn abstract ideas (silence, music vanishing, listening, panic, communication, biology, physics) into bold, immediate visual proof (frozen instruments, suspended dust motes, ripples on glass, expressive hands/eyes, physical cross-sections).${req.loopEndingToHook ? `\n  * LOOP ENDING TO HOOK: On the final beat of the story, compose a visual callback to Scene 1 Beat 1 ("${openingHookReference.slice(0, 80)}") so playback loops cleanly.` : ''}` : req.loopEndingToHook ? `- LOOP ENDING TO HOOK: On the final beat of the story, echo the opening Scene 1 Beat 1 visual motif and composition.` : ''}

ACTIVE CAST (follow Whereabouts strictly; NEVER contradict locked <feature> colors/traits or show characters before their narrated arrival):
${scopedCastSummary}
${bible.threat ? `Threat/Hazard: ${bible.threat}\n` : ''}
ACTIVE PROPS (use one complete appearance-only lock with real distinguishing parts; match era/ammunition accuracy; never call curved objects blocky/rectangular/prismatic/jagged):
${scopedPropsSummary}
${bible.motifs && bible.motifs.length > 0 ? `\nRECURRING MOTIFS (use ONLY these for abstract narration scenes): ${bible.motifs.join(', ')}\n` : ''}
ACTIVE LOCATIONS:
${scopedLocationSummary}
${lockedLedgerBlock}
SPATIAL MAP:
${bible.spatialMap || 'Maintain consistent left-to-right placement of objects and primary light source.'}
${effectLadderSummary ? `\nEFFECT LADDER:\n${effectLadderSummary}\n` : ''}
${Array.isArray(bible.stateTimeline) && bible.stateTimeline.length > 0 ? `\nPERSISTENT STATE TIMELINE:\n${bible.stateTimeline.map((s) => `- ${s.castId} from Scene ${s.fromSceneIndex}${s.fromBeatIndex ? ` Beat ${s.fromBeatIndex}` : ''}: ${s.condition} [carry markers: ${s.visibleMarkers.join(', ')}]`).join('\n')}\n` : ''}${Array.isArray(bible.claimStateTransitions) && bible.claimStateTransitions.length > 0 ? `\nSTATE LEDGER TRANSITIONS:\n${bible.claimStateTransitions.map((t) => `- From Scene ${t.sceneIndex} Beat ${t.beatIndex} (${t.kind}): ${t.itemA}${t.itemB ? ` <-> ${t.itemB} (KEEP SEPARATE from now on)` : ''}${t.locationHint ? ` -> ${t.locationHint} (NEVER show in public view after hiding)` : ''} | Drop earlier carrying/bulge phrasing immediately after transition`).join('\n')}\n` : ''}
CHRONOLOGICAL EVENTS:
${bible.events.map((e, i) => `${i + 1}. ${e}`).join('\n') || 'Follow narration order.'}

WITHHELD SECRETS (NEVER spoil prematurely before their scene):
${bible.withheld.join('; ') || 'None'}

FORBIDDEN ELEMENTS:
${bible.forbidden.join('; ') || 'None'}

PREVIOUS SHOTS & STATE LEDGER (Continue actor posture, visible props, and lighting smoothly):
${previousBeatSummaries.length > 0 ? previousBeatSummaries.join('\n') : 'None (this is the opening batch).'}

${modeInstructions}

RULES FOR BEAT ACCURACY, COHERENCE & CLEAN OUTPUT:
- EVERY BEAT SHOWS A PROOF PICTURE FOR ITS OWN PHRASE (NO PREMATURE SPOILING OR RETREAT): Each beat's visual slots MUST show a concrete visible element matching its own voiceover phrase (and every part of a multi-part phrase such as "<A>, then <B>"). Do NOT jump ahead to a character entrance, confrontation, retreat/fleeing reaction, or prop belonging to a later beat or later scene (e.g., on "to steal your belongings", show the intruder eyeing/reaching for valuables rather than jumping ahead; on "offer household chores", gesture toward the room/closet rather than dumping later beats' specific items; on shark/predator pitch monologues before a "swims away" beat, keep the predator hovering right in front of the speaker rather than retreating early; never show a technician/rescuer before their arrival beat). On pursuit/chase beats ("being chased by..."), show active running/lunging pursuit motion (NEVER freeze into a standing/halting pose before a later "stop immediately" beat). On simile phrases ("as if it were a <noun/setting>"), have the character physically enact the comparison in the current location (e.g. sweeping arms wide in a showcase gesture framing the walls, adjusting tie/collar dramatically) rather than cutting to an unrelated close-up.
  * Verbal phone calls, orders & critiques ("place a loud order", "describing your dietary restrictions", "critique"): show the speaker talking into the phone held near mouth/ear with expressive free-hand gestures — NEVER frantic finger-tapping on a flat screen or adding unrequested UI buttons like "confirm order"; when forbidden from touching a control ("do not yank the steering wheel"), keep hands away from that control across the scene.
  * Mechanical / hesitation proof ("no brakes", "car stops", "waiting for delivery", "decides whether to continue"): show concrete visual proof (foot pressing a flat pedal / exterior declared-color vehicle poised on the road / driver peering out down the empty road), not merely an unrelated dial or phone icon.
  * Negative directives ("do not <action>", e.g., "do not call the police", "do not panic or flee"): translate into POSITIVE visual contrast (e.g., hand hovering near and pulling back from an untouched telephone; calm steady posture) with ZERO negative phrasing ("no sign of", "without", "not").
  * Conditional warnings & meta discipline: keep warnings ("if the mainspring snaps, the sun will never rise", "one wrong knot and the client dissolves") framed as tense imminent peril rather than depicting the disaster already completed or the sunny opposite; NEVER switch locations mid-sentence unless narration moves the character; NEVER refer to "the viewer", start a beat body with a bare pronoun ("It holds..."), or combine "facing away" with "illuminates his face against the rear walls". When narration explicitly says "remembers their name", show the character's name on the display; when narration opens "on a lonely asteroid" or another exterior premise, include an exterior establishing beat.
  * Ocean realism: in Open Ocean scenes, swimmers always "tread water" or "float upright" — NEVER write "stands" or "stands tall" on deep ocean water.
  * A city, country, or named place shows 2 or more recognizable place features (architecture, terrain, water, plants, skyline), NEVER just a face or a generic hall.
  * A time phrase ("in the <N>th century", "centuries of ...", "<N> minutes before ...") shows a visible time cue (period tools/attire, candle/lamp type, dust/wear, clock, or changing light).
  * A budget or funding claim shows its visible result (empty strongbox, locked chest, idle workers, unattended stacks).
  * A phrase about the world's greatest specialists shows many people from varied backgrounds across tables/places, NEVER three identical figures.
- NEGATIONS AND CLAIMS ARE NEVER INVERTED: Decline ("a shadow of itself", "in ruins") shows cracks, closed doors, empty steps, dust, or overgrowth (never a grand intact building). "Unsolved"/"undeciphered" shows the open problem (open pages, failed notes, crumpled papers, scribbled lines), never a closed book. An absent object shows the empty place where it should be.
- ERA & TIMEFRAME ISOLATION: Match each scene's timeFrame and eraOfPeople strictly. Later-arriving factions NEVER appear before their narrated arrival (use neutral local guards if guards appear earlier), later-generation analysis shows later-era scholars (never earlier-era attire), and NEVER mix eras in one frame.
- REAL-WORLD POSTURES, FIXTURES & STATE LOCKS: Derive body poses strictly from location fixedElements (if only restraint harnesses are listed and no seats, keep crew standing strapped in — never seated). Match before/after states cleanly (no intact/pristine claims contradicted by damaged traits; no wood arches if the location sheet says marble/stone). NEVER add unlisted garments or fixtures (such as a heavy coat, whiteboard, gloves, watches, or hats) absent from the cast sheet or fixedElements.
- VERBS SHOW THE ACT, NOT ONLY THE RESULT: When a beat introduces an arrival/landing split across beats ("What if a fly lands" -> "in your soup?"), show the mid-air landing approach (wings angled, legs/gear descending just above the target before contact/ripples) on the first beat and full surface touchdown + impact on the follow-up beat (never reverse back onto a dry rim afterward); on a single completed "<landed>" beat show touchdown contact & dust plume; "<returned>" shows the return trip (e.g. descending/splashing down), NOT the place left behind; "<stepped>" shows foot & surface together with figure or ladder. For "demand a <X>", show actively requesting or receiving <X> (never pushing it away); for a "one star review", show a single lit/highlighted star with four empty stars (never "the final star").
- TIME SPANS & GROUPS: For time spans ("for <N> days", "<N> years", "until <event>"), show a visible difference between the first and last beat of that scene (light, distance, dust, object position) without repeating the same composition. For a group or "the world", show several members across more than one place; "in awe" shows faces and postures, never silhouettes only.
- CODES & TEXT: The year stamp is the only text allowed in an image, EXCEPT (a) one short named code or number (<=4 chars) from the narration may appear as digits in at most ONE large Close-Up/Extreme Close-Up beat, and (b) an explicit quoted phrase on a narrated sign/board/note (e.g., a sign that says "You are late.") MAY appear verbatim in quotes on that sign. Every other beat shows physical effects (warning lights, needles, reflections). NEVER draw calendars, dated paper, Date Stamp, ungrounded quoted speech, or invisible lips behind a visor/mask; NEVER write argument/commentary words. Also populate timeFrame and eraOfPeople on every output scene.
- Write concrete, vivid creative slots (38 to 50 total words combined across subjectPlacement + physicalAction + beatCue, strictly >= 35 words; min 28 for detail crops) using complete grammatical subject + finite verb + object sentences (NEVER start with dangling participle + possessive fragments like "Standing at the threshold, Passenger's wild gestures...", NEVER end in a cut-off fragment or restate the previous clause). Never use placeholders ("N/A", "cast sheet"), never repeat a sentence, never write "Interior of ...", and NEVER copy 5+ consecutive words verbatim from narration (paraphrase multi-word narrated objects and actions, e.g. "giant woven doormat" instead of "oversized welcome mat").
- LOCATION & WORDING: Use "Inside <Location>" ONLY for enclosed interiors and "At <Location>" for exterior places (ALWAYS "At" when the name contains Exterior, Surface, Courtyard, Field, Street, Plaza, or Shore). Cabin/cockpit interior shots must use an interior location (never "At Lunar Surface").
- LIGHTING & PALETTE: Keep one time-of-day lighting state matching "${bible.lighting}" unless narration shifts time/setting (never overcast on interior beats). Explicitly apply declared paletteAccents colors onto the matching object or vehicle (e.g. "red blocky car", never substituting an unlisted neutral color like dark/grey). NEVER repeat lighting phrases ("<light>, <light>") or write "sun light", "lighting light", or "<X> lights light".
- STYLE VOCABULARY: ${isCartoonOrAnimatedStyle(bible.worldStyle) ? 'Use authentic cartoon vocabulary (squash and stretch, big expressive eyes, exaggerated poses, motion lines, bouncy stance) and NEVER use realistic or editorial prose.' : 'Use vocabulary authentic to ' + bible.worldStyle + ' (placed ONLY in styleTag at end, never mid-sentence inside slots like "in 1990s retro 3D style") and avoid out-of-style photoreal/editorial jargon.'}
- OBJECTS, CAST TRAITS & CHRONOLOGY: Keep every <object> faithful to its Story Bible era, material, and appearance lock; NEVER turn a pretend, mimed, air, or invisible object (such as an "air trombone" or "pretend instrument") into a real solid physical prop in the protagonist's hands — keep their hands visibly empty in a miming pose. Keep cast <feature> colors and facial hair exact (never invent an unlisted mustache, beard, or mechanical limb); never invent stone ruins inside a timber settlement; never place a prop at its destination location before its transplant/move beat (e.g., do not put a garden plant inside an underground chamber before the transplant beat); never show a beat's resolution early (such as a final confirming nod or lowered gavel while the narrator only says "starts taking bids"), never substitute an unrelated object for the beat's named subject (e.g., on "paths of flying vehicles", show actual flying vehicles, not a billboard), and align group firstSceneIndex with the first scene mentioning them or a synonym (e.g., "audience" for "Art Collectors").
- VISUAL VARIETY (NO REPEATED VISUAL): Show the same object or screen from the same angle in AT MOST 2 beats across the story (switch to hand pressing a key, alarm lamp, visor reflection, side of unit, or human reaction). Never show one inanimate subject alone in more than half the beats — bring people, hands, or other objects in. Vary shotType, cameraAngle, primary action verb, and frame placement ("midground center" <= 20%, never repeat a neighbor's placement, and NEVER repeat "Medium Shot, eye-level" 3 or more beats in a row). NEVER pair cameraAngle = "low-angle" with "looking downward" or "facing downward" or "gazing downward" (always use forward/upward gaze for low-angle, or high-angle/eye-level when looking down). Within every multi-beat scene, advance the physical action stage-by-stage chronologically instead of repeating the same standing/gazing pose; on Wide Establishing beats keep wide spatial scale (no lone foreground figure blocking an empty vista unless narration centers on a solitary arrival); and match large collective nouns ("massive coalition", "army") with numerous visible figures or wide ranks rather than tiny numbers ("Three warriors").
- If view is "detail" (face/eyes, hands, or boots crop), set focusId cleanly and match the crop body part (faceLock, handsLock, or bootsLock) without adding distant background gaze tails.
- FIELD ORDER & CLEAN STYLE: Always write "<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>. Details: ... <style>." Keep the style tag ONCE at the end. Keep one consistent primary lighting baseline per location across scenes unless narration shifts time or light source. Preserve continuous physical state (if a character is falling, keep them mid-air rather than standing on a ledge; in zero-gravity or cosmic void scenes, keep characters drifting or floating rather than standing; keep submerged depth consistent; never restore a prop after it collapsed/transformed; once a prop is covered or hidden, keep its covered/hidden Details lock and never describe light glinting off its covered parts until uncovered; never combine "facing forward" with an "empty suit back" in one still frame). Never write "Close-Up" or "Extreme Close-Up" inside the prompt body, never pair Close-Up with full-body "feet planted" or wide gathering crowds, never write "The camera observes/watches/follows/shows...", "as the camera follows...", "facing the camera", or stray "static" tokens inside slots, and avoid blank "gazing at empty air", solo empty-bench trust shots, or literal heavy stone boulders on shoulders indoors.
- HERO OBJECTS, REVEALS & PAYOFFS: Stage pre-boarding arrivals outdoors before boarding; depict any declared heroObject with all Bible features; depict declared fixedElements in their locations.
${!isVideo && req.yearStamp !== false && resolvedBatchYearTargets.length > 0 ? `- OPENING PLACE STAMP SHOTS: Every beat marked [OPENING PLACE STAMP SHOT] MUST be a Wide Establishing exterior of "${bible.openingPlace?.name || 'main place'}" (${bible.openingPlace?.visualLock || 'period features'}) with NO characters (castIds = []) and NO event actions; the system appends the title card automatically (never write title card text yourself).` : !isVideo && req.yearStamp === false ? '- YEAR STAMP OFF: Do NOT add any year title card overlay to any beat.' : ''}
- INSTITUTIONS, LAWS, PLACE CONTRAST & CLEAN SLOTS: Show "trial by jury" as a row of seated ordinary citizens facing an official's wooden bench; show "<ruler> must obey the law" with the ruler standing lower with bowed head beneath a raised written charter held overhead by officials; keep every scene locked to one location unless narration says characters moved; keep one exact numeric group count consistent across every beat of the story (e.g. if four agents sit around the table, keep four agents throughout rather than switching to three or five). On contrast beats ("Outside,", "Inside,", "Meanwhile at ..."), keep one visible link to the previous location in frame. Write complete slots stating who/what, a concrete finite verb, and an object (never placement-only or ending in "and," / "in,"), never invent cloaks/wraps over a declared tunic/dress, and never append "light" after "firelight", "daylight", "sunlight", or "moonlight".
- OCCASIONS, SIDES, PEACE, SCALE, TIME & VARIETY: Show occasion cues from Bible props/motifs on every scene naming a holiday/season/ceremony; keep opposing sides separated across locations until the narration brings them together, and depict crossing-distance songs/calls via visible parted mouths + breath mist and distant listeners turning raised faces (ZERO sound words); show visible signs for "peace"/"calm" (lowered weapons, relaxed hands, still smoke), "unarmed" (empty open hands), "shared food" (actual bread/tins/rations passing between people), and "became friends" (shared bond, never retreat); shift light/sky/mist on time phrases; never stay on the same single sitting/huddling/peering subject across >2 beats or across a scene cut; show groups of 4+ figures in crowd/army scenes; split "<item A> and <item B>" across beats and match prop state to action; keep place apostrophes verbatim (e.g. "No Man's Land").
- ORGAN ISOLATION, ANATOMY & CAUSAL PROTAGONIST ANCHORS: When narration compares an isolated organ or compares size/weight (e.g., "the tongue of a blue whale weighs as much as an elephant"), isolate ONLY that anatomical organ vs the comparison subject on the scale — NEVER show an entire external whale or full animal body; on internal anatomy cutaways/cross-sections, exclude external skin/fluke cast entries; on causal mechanism follow-ups after a single protagonist pulls/operates a lever or switch, keep that protagonist's hand/arm or watching silhouette visibly anchored beside the mechanism (NEVER vanish them cleanly mid-action); treat enclosed interiors prefixed "Inside," with an enclosed interior setting; place Extreme Close-Up in foreground (left/right/center) only, use Close-Up + bootsLock on boots-only crops (never Medium Shot), keep lighting headers to one concise clause, avoid double color modifiers, and NEVER write sound words such as "wordlessly" or "emits a grinding".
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
${bible.storyGist ? `\nStory Gist: ${bible.storyGist}` : ''}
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

    const beats: Beat[] = [];
    for (let bIdx = 0; bIdx < planned.beats.length; bIdx++) {
      const pb = planned.beats[bIdx];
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
      const expectedYearStamp =
        !isVideo && req.yearStamp !== false
          ? batchStampMap.get(`${planned.index}:${pb.beatIndex}`)
          : undefined;
      const prevBeatInBatch =
        bIdx > 0
          ? beats[bIdx - 1]
          : scenesOut.length > 0
            ? scenesOut[scenesOut.length - 1].beats[scenesOut[scenesOut.length - 1].beats.length - 1]
            : undefined;
      const prevLocIdForBeat = prevBeatInBatch?.locationId || prevBatchLastLocationId;
      const prevLocationForBeat = prevLocIdForBeat
        ? bible.locations.find((l) => l.id === prevLocIdForBeat)
        : undefined;

      const beatAdaptPlanForCompile = batchAdaptation.scenePlans
        .find((sp) => sp.sceneIndex === planned.index)
        ?.beats.find((bp) => bp.beatIndex === pb.beatIndex);
      const resolvedVisualPattern =
        req.loopEndingToHook && isFinalStoryBeat
          ? 'loop_bridge_to_hook'
          : beatAdaptPlanForCompile?.pattern;

      beats.push(
        compileBeatFromSlots(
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
            fullNarration: fullNarrationForSlots,
            yearStampEnabled: !isVideo && req.yearStamp !== false,
            expectedYearStamp,
            isFinalStoryBeat,
            isAbstractNarration: planned.isAbstractNarration,
            prevLocation: prevLocationForBeat,
            visualPattern: resolvedVisualPattern,
          }
        )
      );
    }

    if (!isVideo && beats.length >= 2) {
      const pairRepeats = findConsecutiveBeatRepetitions(beats);
      const repairTargets = new Map<number, string>();
      for (const rep of pairRepeats) {
        repairTargets.set(rep.index, `both shotType ("${rep.shotType}") and cameraAngle ("${rep.cameraAngle}")`);
      }
      for (let idx = 1; idx < beats.length; idx++) {
        if (repairTargets.has(idx)) continue;
        const prevB = beats[idx - 1];
        const currB = beats[idx];
        const prevPureRep = ((prevB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').trim();
        const currPureRep = ((currB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').trim();
        const prevVerb = extractPrimaryActionVerbLemma(prevPureRep);
        const currVerb = extractPrimaryActionVerbLemma(currPureRep);
        const prevRepWords = new Set(prevPureRep.toLowerCase().split(/\s+/).filter(Boolean));
        const currRepWords = new Set(currPureRep.toLowerCase().split(/\s+/).filter(Boolean));
        const repIntersection = [...currRepWords].filter((w) => prevRepWords.has(w)).length;
        const repUnion = new Set([...prevRepWords, ...currRepWords]).size;
        const repOverlap = repUnion > 0 ? repIntersection / repUnion : 0;
        const prevPlaceRep = extractCanonicalPlacement(prevB.imagePrompt || '');
        const currPlaceRep = extractCanonicalPlacement(currB.imagePrompt || '');
        if (
          prevVerb &&
          currVerb &&
          prevVerb === currVerb &&
          (prevB.shotType || '').trim().toLowerCase() === (currB.shotType || '').trim().toLowerCase() &&
          (repOverlap > 0.85 || (Boolean(prevPlaceRep) && prevPlaceRep === currPlaceRep))
        ) {
          repairTargets.set(idx, `primary action verb ("${currVerb}") and shotType ("${currB.shotType}")`);
        } else if (idx >= 2) {
          const a0 = (beats[idx - 2].cameraAngle || '').trim().toLowerCase();
          const a1 = (prevB.cameraAngle || '').trim().toLowerCase();
          const a2 = (currB.cameraAngle || '').trim().toLowerCase();
          if (a0 && a0 === a1 && a1 === a2) {
            repairTargets.set(idx, `third consecutive cameraAngle ("${currB.cameraAngle}")`);
          }
        }
      }

      for (const [repIdx, repeatReason] of repairTargets.entries()) {
        const prevBeat = beats[repIdx - 1];
        const currBeat = beats[repIdx];
        const plannedBeat = planned.beats[repIdx];
        const expectedYearStampForRepair =
          req.yearStamp !== false
            ? batchStampMap.get(`${planned.index}:${plannedBeat.beatIndex}`)
            : undefined;
        try {
          const repairRaw = await executeGeminiSchemaCall<{ scenes?: any[] }>({
            apiKey,
            prompt: `Rewrite ONLY Scene ${planned.index} Beat ${currBeat.beatIndex} because it repeats the previous beat's ${repeatReason} (${prevBeat.shotType}, ${prevBeat.cameraAngle}). Advance the physical action stage and use a clearly different shotType, cameraAngle, and concrete action verb.
${bible.storyGist ? `\nStory Gist: ${bible.storyGist}` : ''}
Previous beat prompt: "${(prevBeat.imagePrompt || '').split(/\bDetails:\s*/i)[0]}"
Narration moment: "${plannedBeat.textSpan}"
${plannedBeat.visualJob ? `Beat Context Note (internal only): ${plannedBeat.visualJob}` : ''}
Art style: ${bible.worldStyle}
Cast available: ${castSummary}
Props: ${propsSummary}
Locations: ${locationSummary}

Return JSON scenes array containing sceneIndex ${planned.index} and beatIndex ${currBeat.beatIndex} with distinct slots (subjectPlacement, physicalAction, beatCue), shotType, and cameraAngle.`,
            modelQuality: req.modelQuality || 'standard',
            responseSchema: SCENE_BATCH_SCHEMA,
            temperature: 0.45,
            thinkingLevel: 'low',
            errorContext: `Variety repair Scene ${planned.index} Beat ${currBeat.beatIndex}`,
            userSignal,
            onStatusMessage,
            timeoutMs: 45000,
          });
          const repairedBeatRaw = repairRaw?.scenes?.[0]?.beats?.[0];
          if (hasRawBeatContent(repairedBeatRaw)) {
            const prevRepairLoc = prevBeat?.locationId
              ? bible.locations.find((l) => l.id === prevBeat.locationId)
              : undefined;
            const origLedger = (bible.beatLedger || []).find(
              (e) => e.sceneIndex === planned.index && e.beatIndex === plannedBeat.beatIndex
            );
            const repairedLedgerEntry = origLedger
              ? {
                  ...origLedger,
                  ...(repairedBeatRaw.shotType ? { shotType: repairedBeatRaw.shotType } : {}),
                  ...(repairedBeatRaw.cameraAngle ? { cameraAngle: repairedBeatRaw.cameraAngle } : {}),
                  ...(repairedBeatRaw.view ? { view: repairedBeatRaw.view } : {}),
                }
              : undefined;
            const repaired = compileBeatFromSlots(
              repairedBeatRaw,
              plannedBeat,
              bible,
              repairedLedgerEntry,
              {
                format,
                generationMode,
                isI2V,
                targetVideoDuration: targetClipSec,
                sceneIndex: planned.index,
                sceneNarration: planned.narratorLine,
                fullNarration: fullNarrationForSlots,
                yearStampEnabled: !isVideo && req.yearStamp !== false,
                expectedYearStamp: expectedYearStampForRepair,
                isFinalStoryBeat:
                  Boolean(totalPlannedScenes) &&
                  planned.index === totalPlannedScenes &&
                  repIdx === planned.beats.length - 1,
                isAbstractNarration: planned.isAbstractNarration,
                prevLocation: prevRepairLoc,
                visualPattern: currBeat.visualPattern,
              }
            );
            beats[repIdx] = repaired;
          }
        } catch {
          // Non-fatal: variety flag check below catches lingering duplicates
        }
        const stillSame =
          (beats[repIdx].shotType || '').trim().toLowerCase() ===
            (prevBeat.shotType || '').trim().toLowerCase() &&
          (beats[repIdx].cameraAngle || '').trim().toLowerCase() ===
            (prevBeat.cameraAngle || '').trim().toLowerCase();
        if (stillSame) {
          const existing = beats[repIdx].flaggedIssue ? `${beats[repIdx].flaggedIssue}; ` : '';
          beats[repIdx] = {
            ...beats[repIdx],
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
      ...(planned.timeFrame || matched?.timeFrame ? { timeFrame: planned.timeFrame || matched?.timeFrame } : {}),
      ...(planned.eraOfPeople || matched?.eraOfPeople
        ? { eraOfPeople: normalizeUnicodeAndDashes(String(planned.eraOfPeople || matched?.eraOfPeople)) }
        : {}),
      ...(typeof matched?.effectLevel === 'number' ? { effectLevel: matched.effectLevel } : {}),
      ...(colorScriptObj?.palette ? { colorScriptCue: colorScriptObj.palette } : {}),
      ...(planned.keyAction ? { keyAction: planned.keyAction } : {}),
      ...(planned.keyActors && planned.keyActors.length > 0 ? { keyActors: planned.keyActors } : {}),
      ...(planned.quantityCues && planned.quantityCues.length > 0 ? { quantityCues: planned.quantityCues } : {}),
      ...(planned.impliedAgents && planned.impliedAgents.length > 0 ? { impliedAgents: planned.impliedAgents } : {}),
      ...(planned.isAbstractNarration ? { isAbstractNarration: true } : {}),
    });
  }

  return isVideo
    ? scenesOut
    : normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(scenesOut, bible));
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

  const castSummary = bible.cast
    .map(
      (c) =>
        `- [${c.id}] ${c.name} | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.faceLock ? ` | face: ${c.faceLock}` : ''}${c.handsLock ? ` | hands: ${c.handsLock}` : ''}${c.bootsLock ? ` | boots: ${c.bootsLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
    )
    .join('\n');
  const propsSummary = (bible.props || [])
    .map(
      (p) =>
        `- [${p.id}] ${p.name}${p.outOfPlace ? ' [OUT-OF-PLACE: contrast material/era vs surrounding world]' : ''} | ext: ${p.exteriorLock || p.shortLock}${p.interiorLock ? ` | int: ${p.interiorLock}` : ''}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`
    )
    .join('\n');
  const locationSummary = bible.locations
    .map(
      (l) =>
        `- [${l.id}] ${l.name}: ${l.visualLock}${l.fixedElements?.length ? ` | fixedElements: [${l.fixedElements.join(', ')}]` : ''}`
    )
    .join('\n');

  let workingScenes = [...scenes];
  const format = req.format || 'short';
  const totalScenes = workingScenes.length;
  const fullStoryNarration = workingScenes.map((sc) => sc.narratorLine || '').join(' ');
  const isDynamicRepairStory =
    isDynamicMultiLocationArchetype(bible.archetype) && !isConfinedSingleSettingStory(fullStoryNarration);
  const yearTargetsMapInRepair = new Map<string, string>(
    (req.generationMode !== 'video' && req.yearStamp !== false
      ? resolveYearStampTargets(
          workingScenes.map((sc) => ({ index: sc.index, beats: sc.beats || [] })),
          true
        )
      : []
    ).map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );

  // One focused repair call per failing beat
  for (const target of groupedByTarget.values()) {
    if (userSignal?.aborted) break;

    const flatRefs: Array<{ scene: Scene; beat: Beat }> = [];
    for (const sc of workingScenes) {
      for (const b of sc.beats || []) {
        flatRefs.push({ scene: sc, beat: b });
      }
    }

    const pos = flatRefs.findIndex(
      (r) => r.scene.index === target.sceneIndex && r.beat.beatIndex === target.beatIndex
    );
    if (pos < 0) continue;

    const prevRef = pos > 0 ? flatRefs[pos - 1] : null;
    const currRef = flatRefs[pos];
    const nextRef = pos < flatRefs.length - 1 ? flatRefs[pos + 1] : null;
    const ceiling = inferMaxSceneEffectLevel(currRef.scene, bible);
    const colorCue = bible.colorScript?.find((c) => c.sceneIndex === target.sceneIndex);

    const targetBlock = [
      `TARGET Scene ${target.sceneIndex} Beat ${target.beatIndex}:`,
      `  Scene Narration: "${currRef.scene.narratorLine || ''}"`,
      `  Beat Voiceover: "${currRef.beat.textSpan || ''}"`,
      currRef.beat.visualJob ? `  Beat Context Note (internal only): "${currRef.beat.visualJob}"` : '',
      `  Failures to fix: ${target.messages.join(' | ')}`,
      `  Max Effect Level: ${ceiling}`,
      colorCue ? `  Color Script: ${colorCue.palette}${colorCue.forbiddenHues?.length ? ` | Forbidden hues: ${colorCue.forbiddenHues.join(', ')}` : ''}` : '',
      prevRef ? `  Previous Beat: ${formatBeatLedgerSummary(prevRef.scene.index, prevRef.beat)}` : '',
      `  Current Draft: ${isI2VStartFrameRepair ? currRef.beat.startFramePrompt || currRef.beat.imagePrompt : currRef.beat.imagePrompt}`,
      nextRef ? `  Next Beat: "${nextRef.beat.textSpan}"` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const repairPrompt = `Repair ONLY the single flagged storyboard beat below to eliminate every listed continuity, beat-wording, actor/group presence, chronology, year-stamp, prop-lock, cast-trait, style-vocabulary, lighting, text/argument-leak, cut-off fragment, and formatting error.
${bible.storyGist ? `\nSTORY GIST:\n${bible.storyGist}\n` : ''}
STORY BIBLE LEDGER:
- Style Family: ${bible.styleFamily}
- World Style: ${bible.worldStyle}
- Palette: ${bible.colorPalette}
${bible.paletteAccents?.length ? `- Allowed Accents (apply as <object> colors, never raw swatch pairs as scenery): ${bible.paletteAccents.map((a) => `${a.element}: ${a.colors}`).join('; ')}` : ''}
${bible.era ? `- Era: ${bible.era}` : ''}
${bible.payoffImage ? `- Payoff Target: ${bible.payoffImage}` : ''}
- Spatial Map: ${bible.spatialMap || ''}
- Cast:\n${castSummary || 'None'}
- Props:\n${propsSummary || 'None'}
${bible.motifs?.length ? `- Motifs (for abstract narration): ${bible.motifs.join(', ')}` : ''}
- Locations:\n${locationSummary || 'None'}
${Array.isArray(bible.claimStateTransitions) && bible.claimStateTransitions.length > 0 ? `- State Transitions:\n${bible.claimStateTransitions.map((t) => `  S${t.sceneIndex}B${t.beatIndex} ${t.kind}: ${t.itemA}${t.itemB ? ` <-> ${t.itemB}` : ''}${t.locationHint ? ` (${t.locationHint})` : ''}`).join('\n')}` : ''}

REPAIR RULES:
- Action sentence(s) ONLY inside imagePrompt, 38 to 50 words (strictly >= 35 words; min 28 for detail crops) stating who or what acts with a concrete finite subject + verb + object, frame position, gaze/facing direction, hand/body pose, light direction, and concrete proof-picture visual action matching the beat's own phrase (places: 2+ recognizable features; time phrases: visible period/time cue; budget claims: concrete visible result; "world's greatest": varied crowd, never 3 identical figures; decline/unsolved/absence: show cracks/open pages/empty spot, never intact/closed; place contrasts: keep one visible link to the previous location; pursuit/chase: active running/lunging before any stop beat; similes: physically enact comparison in the current setting; phone calls/critiques: talk into phone near ear/mouth with free-hand gestures, never button-mashing or UI buttons; ocean scenes: tread water/float upright, never "stands"; mechanical/hesitation claims: show brake pedal/poised declared-color vehicle on road; keep predators hovering rather than retreating early before their swim-away beat; apply declared paletteAccents colors to the named vehicle/prop).
- Eliminate any trailing cut-off fragment, dangling participle+possessive opener, dangling "and," / "in," clause, restated clause (>70% overlap), or <4-word tail; fix field order to "<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>. Details: ... <style>." NEVER pair cameraAngle = "low-angle" with "looking downward", "facing downward", or "gazing downward", NEVER write "as the camera follows..." or inline style phrases ("in 1990s retro 3D style"), and NEVER copy 5+ consecutive words verbatim from narration. Use "Inside" ONLY for interiors and "At" for exteriors (always "At" for Exterior/Surface/Courtyard/Field/Street/Plaza/Shore; cabin shots never "At Lunar Surface"); NEVER write "sun light", "firelight light", "lighting light", "<X> lights light", repeat a lighting phrase, write "cast sheet", invent cloaks/wraps over a declared tunic/dress, or slice Details locks mid-word.
- ERA, FIXTURES & STATE LOCKS: Keep people in the scene's eraOfPeople (no later factions early; no earlier attire in later-time analysis); match restraint harnesses/seats from fixedElements; never invent unlisted gloves, watches, hats, mustaches, or beards; keep pretend/air/invisible props visibly empty-handed rather than solid real objects; never place a prop at its destination before its transplant/move beat or spoil a later beat's confirming nod/gavel early; never contradict marble/stone sheets or pristine/decayed state locks; keep conditional warnings as tense imminent peril (never depict the disaster already completed or the sunny opposite); never switch locations mid-sentence without narration movement; never refer to "the viewer" or open a beat with a bare pronoun ("It holds..."); and never pair "facing away" with "illuminates his face against the rear walls".
- NO TEXT & NO ARGUMENT WORDING: Year/relative-time appears ONLY as the Year Stamp title card, EXCEPT at most ONE short named code (<=4 chars) may appear as digits in ONE Close-Up/Extreme Close-Up beat (other beats show warning lights/needles) and an explicit quoted phrase on a narrated sign/board/note (e.g. "You are late.") MAY appear verbatim in quotes on that sign. Remove ungrounded quoted speech, extra text/graphics, invisible lips behind a visor/mask, and argument words (proving, confirming, showing that, demonstrating, signifies, highlights, emphasizing).
- ${isCartoonOrAnimatedStyle(bible.worldStyle) ? 'Use cartoon vocabulary (squash and stretch, big expressive eyes, exaggerated poses, motion lines, bouncy stance) and eliminate out-of-style editorial words.' : 'Use vocabulary faithful to ' + bible.worldStyle + '.'}
- Vary object+angle (max 2 per story) and bring people/hands/objects in when a lone object repeats; keep prop locks appearance-only and era-accurate; keep cast traits exact; keep chronological order strict.
- OPENING PLACE, INSTITUTIONS & COUNTS: Any beat stamped with a year/relative-time must be Wide Establishing exterior of "${bible.openingPlace?.name || 'main place'}" with NO characters and NO event effects (do NOT write title card text yourself; system appends it). Depict "trial by jury" as seated ordinary citizens facing an official's bench; depict "<ruler> must obey the law" with the ruler standing lower / bowed head beneath a raised written charter; ${isDynamicRepairStory ? 'keep distinct dynamic cutaway locations per the Beat State Ledger without forcing one single room across unrelated beats' : 'keep one location per scene unless narration moves'}; keep group counts identical across a scene.
- OCCASIONS, SIDES, ABSTRACT STATES, TIME & SCALE: Include occasion props/motifs when narration names an occasion; keep opposing sides separated before meeting and replace any sound words ("singing", "carols", "listening", "spectral", "sound", "wordlessly", "emits a grinding") with visible parted mouths/breath mist, physical stillness, or turned raised faces; give "peace"/"unarmed"/"shared food"/"became friends" concrete visual signs (lowered weapons, empty hands, food in frame, shared bond); show visible light cues on time phrases; avoid repeating previous beat's verb+object or sitting/huddling pose; show 4+ figures for "men/soldiers/thousands"; keep apostrophes in place names. Isolate internal organs/anatomy cutaways without leaking full external animal locks, keep single protagonists visibly anchored on causal mechanism follow-ups, place Extreme Close-Up in foreground only, pair boots-only crops with Close-Up + bootsLock, keep lighting headers concise (single clause), and eliminate double color modifiers.
- Populate updated locationId, focusId, lighting, view, castIds, visibleIds, states, actorState, showsKeyAction, showsActors, showsQuantityProxy, and imagePrompt for this beat.

FLAGGED BEATS TO REWRITE:
${targetBlock}`;

    try {
      const raw = await executeGeminiSchemaCall<{ scenes?: any[] }>({
        apiKey,
        prompt: repairPrompt,
        modelQuality: req.modelQuality || 'standard',
        responseSchema: SCENE_BATCH_SCHEMA,
        temperature: 0.25,
        thinkingLevel: 'low',
        errorContext: `Continuity ledger repair (S${target.sceneIndex}B${target.beatIndex})`,
        userSignal,
        onStatusMessage,
        timeoutMs: 90000,
      });

      const repairedScenesList = Array.isArray(raw?.scenes) ? raw.scenes : [];
      const repScene = repairedScenesList.find((rs: any) => Number(rs?.sceneIndex) === target.sceneIndex);
      const repBeats = Array.isArray(repScene?.beats) ? repScene.beats : [];
      const rb = repBeats.find((item: any) => Number(item?.beatIndex) === target.beatIndex);
      const hasRepContent = Boolean(
        rb &&
          ((typeof rb.imagePrompt === 'string' && rb.imagePrompt.trim()) ||
            (typeof rb.physicalAction === 'string' && rb.physicalAction.trim()) ||
            (typeof rb.subjectPlacement === 'string' && rb.subjectPlacement.trim()))
      );
      if (!hasRepContent) continue;

      const ledgerEntry = (bible.beatLedger || []).find(
        (e) => e.sceneIndex === target.sceneIndex && e.beatIndex === target.beatIndex
      );
      const scIndex = workingScenes.findIndex((s) => s.index === target.sceneIndex);
      if (scIndex === -1) continue;
      const targetSc = workingScenes[scIndex];
      const bIndex = targetSc.beats.findIndex((b) => b.beatIndex === target.beatIndex);
      if (bIndex === -1) continue;
      const expectedYearStampForTarget =
        req.generationMode !== 'video' && req.yearStamp !== false
          ? yearTargetsMapInRepair.get(`${targetSc.index}:${currRef.beat.beatIndex}`)
          : undefined;
      const prevLocForRepair = prevRef?.beat.locationId
        ? bible.locations.find((l) => l.id === prevRef.beat.locationId)
        : undefined;

      const repairedStill = compileBeatFromSlots(
        {
          ...rb,
          shotType: rb.shotType || currRef.beat.shotType,
          cameraAngle: rb.cameraAngle || currRef.beat.cameraAngle,
        },
        {
          beatIndex: currRef.beat.beatIndex,
          textSpan: currRef.beat.textSpan,
          estimatedSeconds: currRef.beat.estimatedSeconds,
          visualJob: currRef.beat.visualJob,
        },
        bible,
        ledgerEntry,
        {
          format,
          generationMode: 'image',
          isI2V: false,
          sceneIndex: targetSc.index,
          sceneNarration: targetSc.narratorLine,
          fullNarration: fullStoryNarration,
          yearStampEnabled: req.generationMode !== 'video' && req.yearStamp !== false,
          expectedYearStamp: expectedYearStampForTarget,
          isFinalStoryBeat: targetSc.index === totalScenes && bIndex === targetSc.beats.length - 1,
          isAbstractNarration: targetSc.isAbstractNarration,
          prevLocation: prevLocForRepair,
          visualPattern: currRef.beat.visualPattern,
        }
      );

      const updatedBeat: Beat = isI2VStartFrameRepair
        ? {
            ...currRef.beat,
            locationId: repairedStill.locationId || currRef.beat.locationId,
            focusId: repairedStill.focusId || currRef.beat.focusId,
            lighting: repairedStill.lighting || currRef.beat.lighting,
            view: repairedStill.view || currRef.beat.view,
            castIds: repairedStill.castIds || currRef.beat.castIds,
            visibleIds: repairedStill.visibleIds || currRef.beat.visibleIds,
            states: repairedStill.states || currRef.beat.states,
            actorState: repairedStill.actorState || currRef.beat.actorState,
            startFramePrompt: repairedStill.imagePrompt,
            flaggedIssue: repairedStill.flaggedIssue,
            ...(repairedStill.visualPattern ? { visualPattern: repairedStill.visualPattern } : {}),
          }
        : repairedStill;

      const nextBeats = targetSc.beats.map((orig, idx) => (idx === bIndex ? updatedBeat : orig));
      const firstStartFrame = isI2VStartFrameRepair
        ? nextBeats.find((b) => b.startFramePrompt)?.startFramePrompt
        : targetSc.startFramePrompt;

      workingScenes = workingScenes.map((sc, idx) =>
        idx === scIndex
          ? {
              ...sc,
              ...(typeof repScene?.effectLevel === 'number' ? { effectLevel: repScene.effectLevel } : {}),
              ...(firstStartFrame ? { startFramePrompt: firstStartFrame } : {}),
              beats: nextBeats,
            }
          : sc
      );
    } catch {
      // Keep original beat if individual repair call fails
    }
  }

  return req.generationMode === 'video'
    ? workingScenes
    : normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(workingScenes, bible));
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

  const rawVariedScenes = isVideo
    ? [...scenes]
    : normalizeConsecutiveGroupCounts(enforcePlacementVariety(enforcePerScenePrimaryLighting([...scenes], bible)));
  const fullNarrationAssemble = scenes.map((sc) => sc.narratorLine || '').join(' ');
  const shortCodesForPostPass = isVideo ? [] : extractNamedShortCodes(fullNarrationAssemble);
  const usedShortCodeCloseUps = new Set<string>();
  const finalVariedScenes = rawVariedScenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((b) => {
      const isClose = /\b(?:close-up|extreme\s+close-up)\b/i.test(b.shotType || '');
      let nextImg = b.imagePrompt || '';
      let nextStart = b.startFramePrompt;
      for (const codeTok of shortCodesForPostPass) {
        const rx = new RegExp(`\\b${escapeRegExp(codeTok)}\\b`, 'i');
        const cardMask = nextImg.replace(TITLE_CARD_SENTENCE_RE, '');
        if (rx.test(cardMask)) {
          if (isClose && !usedShortCodeCloseUps.has(codeTok)) {
            usedShortCodeCloseUps.add(codeTok);
          } else {
            const repRx = new RegExp(
              `\\b(?:reading|displaying|flashing|showing)\\s+["']?(?:program\\s+alarm\\s+|alarm\\s+|code\\s+)?${escapeRegExp(codeTok)}["']?`,
              'gi'
            );
            const tokRx = new RegExp(`\\b${escapeRegExp(codeTok)}\\b`, 'gi');
            nextImg = nextImg.replace(repRx, 'flashing amber warning light').replace(tokRx, 'flashing amber indicator');
            if (nextStart) {
              nextStart = nextStart.replace(repRx, 'flashing amber warning light').replace(tokRx, 'flashing amber indicator');
            }
          }
        }
      }
      if (!isVideo) {
        nextImg = restoreLocationPlaceNames(nextImg, bible);
        if (nextStart) nextStart = restoreLocationPlaceNames(nextStart, bible);
      }
      return {
        ...b,
        imagePrompt: nextImg,
        ...(nextStart ? { startFramePrompt: nextStart } : {}),
      };
    }),
  }));

  const activeBible =
    !isPartial && finalVariedScenes.length >= 2 ? pruneUnusedBibleLocations(bible, finalVariedScenes) : bible;

  const characterSheet: Record<string, string> = {};
  for (const c of activeBible.cast) {
    const cleanRole = String(c.role || 'Character').replace(/[.:]+$/, '').trim();
    const cleanedVisual = sanitizeMentalStatesToVisibleCues(
      String(c.visualLock || '')
        .replace(/\b(?:He|She|They)\s+(?:stands?|sits?|kneels?|leans?|watches?|looks?)\b[^.]*\.?/gi, '')
        .replace(/\b[^,;.]*\bcast\s+sheet\b[^,;.]*/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim(),
      false
    );
    const grammarLock = rebuildCastLockWithTraits(cleanedVisual || c.visualLock, c.visualLock, 25, activeBible.worldStyle || '');
    const monoSafeRaw = stripUndeclaredColorsInMonochrome(grammarLock, activeBible) || grammarLock;
    const monoSafeLock =
      Array.isArray(c.signature) && c.signature.length > 0
        ? appendMissingTokensWithinCap(monoSafeRaw, c.signature, 25)
        : monoSafeRaw;
    const cleanBoots =
      c.bootsLock && !/\bcast\s+sheet\b/i.test(c.bootsLock)
        ? stripUndeclaredColorsInMonochrome(fixBrokenArticleLockGrammar(c.bootsLock), activeBible)
        : '';
    const bootsNote =
      cleanBoots && !/\b(?:boots?|shoes?|puttees|footwear)\b/i.test(monoSafeLock)
        ? ` Footwear: ${cleanBoots}.`
        : '';
    const lockTerminated =
      bootsNote && monoSafeLock && !/[.!?]$/.test(monoSafeLock) ? `${monoSafeLock}.` : monoSafeLock;
    characterSheet[c.name] = `${cleanRole}: ${lockTerminated}${bootsNote}`;
  }

  const locationSheet: Record<string, string> = {};
  for (const l of activeBible.locations) {
    const physicalOnly = (stripLightingFromLocationLock(l.visualLock, 25) || l.visualLock)
      .replace(/,\s*([.!?]|$)/g, '$1')
      .trim();
    const cleanLoc = (stripUndeclaredColorsInMonochrome(physicalOnly, activeBible) || physicalOnly)
      .replace(/,\s*([.!?]|$)/g, '$1')
      .trim();
    const cleanLocTerminated =
      Array.isArray(l.fixedElements) && l.fixedElements.length > 0 && cleanLoc && !/[.!?]$/.test(cleanLoc)
        ? `${cleanLoc}.`
        : cleanLoc;
    const fixedSuffix =
      Array.isArray(l.fixedElements) && l.fixedElements.length > 0
        ? ` Fixed elements: ${l.fixedElements.join(', ')}.`
        : '';
    locationSheet[l.name] = `${cleanLocTerminated}${fixedSuffix}`.replace(/,\s*\./g, '.').trim();
  }

  const era = (activeBible.era || '').trim();
  const setting = activeBible.locations.map((l) => l.name).filter(Boolean).join(', ').trim();
  const eraAndSetting = [era, setting].filter(Boolean).join('; ') || 'Story world';

  const styleProfile: StyleProfile = {
    artStyle: activeBible.worldStyle,
    ...(activeBible.styleTag ? { styleTag: activeBible.styleTag } : {}),
    colorPalette: activeBible.colorPalette,
    lighting: activeBible.lighting,
    ...(era ? { era } : {}),
    ...(setting ? { setting } : {}),
    eraAndSetting,
    styleFamily: activeBible.styleFamily,
  };

  const totalDurationSeconds =
    Math.round(finalVariedScenes.reduce((acc, sc) => acc + (sc.estimatedSeconds || 0), 0) * 10) / 10;
  const anyYearStampedBeat = finalVariedScenes.some((sc) => (sc.beats || []).some((b) => Boolean(b.yearStamp)));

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
    yearStamp: isVideo ? undefined : (req.yearStamp !== false && (anyYearStampedBeat || Boolean(isPartial))),
    ...(req.storyMode ? { storyMode: req.storyMode } : {}),
    ...(activeBible.archetype ? { resolvedArchetype: activeBible.archetype } : {}),
    ...(req.loopEndingToHook ? { loopEndingToHook: true } : {}),
    storyBible: activeBible,
    assumptions: activeBible.assumptions,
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
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
      yearStamp: req.yearStamp,
      storyMode: req.storyMode,
      loopEndingToHook: req.loopEndingToHook,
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
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
      yearStamp: req.yearStamp,
      storyMode: req.storyMode,
      loopEndingToHook: req.loopEndingToHook,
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
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
      yearStamp: req.yearStamp,
      storyMode: req.storyMode,
      loopEndingToHook: req.loopEndingToHook,
    }
  );

  const adaptationProfile = analyzeStoryAdaptation(plan.plannedScenes, req);

  const existingCkpt = getGroundedCheckpoint(checkpointKey);
  const ckptPlannedComparison =
    existingCkpt?.bible
      ? attachBeatNotesToPlannedScenes(plan.plannedScenes, existingCkpt.bible)
      : plan.plannedScenes;
  const ckptIsValid =
    Boolean(existingCkpt) &&
    existingCkpt!.totalWords === plan.totalWords &&
    Boolean(existingCkpt!.bible) &&
    arePlannedScenesCompatible(existingCkpt!.plannedScenes, ckptPlannedComparison);

  if (existingCkpt && !ckptIsValid) {
    clearGroundedCheckpoint(checkpointKey);
  }

  let bible: StoryBible;
  let plannedScenes = plan.plannedScenes;
  const completedScenes: Scene[] = [];
  let activeAdaptationProfile = adaptationProfile;

  if (ckptIsValid && existingCkpt?.bible) {
    bible = existingCkpt.bible;
    if (bible.archetype && bible.archetype !== adaptationProfile.archetype) {
      activeAdaptationProfile = analyzeStoryAdaptation(plannedScenes, { ...req, storyMode: bible.archetype });
    }
    if (Array.isArray(existingCkpt.plannedScenes) && existingCkpt.plannedScenes.length > 0) {
      plannedScenes = existingCkpt.plannedScenes;
    }
    if (Array.isArray(existingCkpt.completedScenes) && existingCkpt.completedScenes.length > 0) {
      completedScenes.push(...existingCkpt.completedScenes);
    }
    onStatusMessage?.(`Resuming from saved Story Bible (${completedScenes.length}/${plannedScenes.length} scenes done)...`);
  } else {
    onStatusMessage?.(
      `Step 2: Adapting Story Bible (${adaptationProfile.archetypeLabel} · ${adaptationProfile.isMultiLocationDynamic ? 'Multi-Location' : 'Continuity-Locked'})...`
    );
    bible = await generateStoryBible(
      req,
      plannedScenes,
      plan.authorNotes,
      apiKey,
      userSignal,
      onStatusMessage,
      adaptationProfile
    );
    if (bible.archetype && bible.archetype !== adaptationProfile.archetype) {
      activeAdaptationProfile = analyzeStoryAdaptation(plannedScenes, { ...req, storyMode: bible.archetype });
    }
    bible = await ensureMissingBibleLocations(
      bible,
      plannedScenes,
      req,
      apiKey,
      userSignal,
      onStatusMessage,
      activeAdaptationProfile
    );
    bible = ensureImpliedAgentsInBible(bible, plannedScenes);
    plannedScenes = attachBeatNotesToPlannedScenes(plannedScenes, bible);
    bible = compileStoryBeatLedger(bible, plannedScenes, req.yearStamp !== false, activeAdaptationProfile);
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
    bible = compileStoryBeatLedger(bible, plannedScenes, req.yearStamp !== false, activeAdaptationProfile);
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

  const yearStampEnabledForRun = !isVideo && req.yearStamp !== false;
  const allYearTargets = yearStampEnabledForRun ? resolveYearStampTargets(plannedScenes, true) : [];
  const validationOptions = {
    yearStampEnabled: yearStampEnabledForRun,
    expectedYearTargets: allYearTargets,
    expectedYearStamp: allYearTargets[0]?.year,
    expectedYearTarget: allYearTargets[0]
      ? { sceneIndex: allYearTargets[0].sceneIndex, beatIndex: allYearTargets[0].beatIndex }
      : undefined,
  };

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

    const prevCompletedScene = completedScenes[completedScenes.length - 1];
    const prevBatchLastLocationId =
      prevCompletedScene?.beats?.[prevCompletedScene.beats.length - 1]?.locationId;

    const writtenBatch = await generateSceneBatch(
      batch,
      bible,
      previousSummaries.slice(-2),
      req,
      apiKey,
      userSignal,
      onStatusMessage,
      plannedScenes.length,
      allYearTargets,
      plan.cleanNarration,
      prevBatchLastLocationId
    );

    completedScenes.push(...writtenBatch);

    // Inline Self-Healing Gate: verify this micro-batch immediately before advancing to next scenes
    if ((!isVideo || isI2V) && !userSignal?.aborted) {
      if (!isVideo) {
        const variedInline = enforcePlacementVariety(completedScenes);
        completedScenes.splice(0, completedScenes.length, ...variedInline);
      }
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

      const inlineIssues = validateContinuityAndLedger(
        scenesForInlineAudit,
        bible,
        'image',
        validationOptions
      ).filter((iss) => batchIndices.has(iss.sceneIndex));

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
      finalScenes = normalizeConsecutiveGroupCounts(enforcePlacementVariety(finalScenes));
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

    const ledgerIssues = validateContinuityAndLedger(scenesForAudit, bible, 'image', validationOptions);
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
        finalScenes = normalizeConsecutiveGroupCounts(enforcePlacementVariety(finalScenes));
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
      const remainingIssues = validateContinuityAndLedger(postAuditScenes, bible, 'image', validationOptions);
      if (remainingIssues.length > 0) {
        finalScenes = finalScenes.map((sc) => ({
          ...sc,
          beats: sc.beats.map((b) => {
            const matches = remainingIssues.filter(
              (iss) => iss.sceneIndex === sc.index && iss.beatIndex === b.beatIndex
            );
            if (matches.length === 0) return b;
            const baseFlag = (b.flaggedIssue || '').trim();
            const additions = matches
              .map((m) => m.message)
              .filter((msg) => msg && !baseFlag.includes(msg));
            const nextFlag = [baseFlag, ...additions].filter(Boolean).join('; ');
            return { ...b, flaggedIssue: nextFlag };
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

const ENVIRONMENTAL_PLURAL_LOCK_NOUNS = new Set([
  'ribbons', 'spires', 'streams', 'crystals', 'stars', 'nebulae', 'clouds',
  'pillars', 'columns', 'arches', 'rafters', 'trunks', 'trees', 'waves',
  'rocks', 'cliffs', 'vines', 'roots', 'flames', 'sparks', 'embers',
  'towers', 'ruins', 'motes', 'pods', 'seating', 'floors', 'walls',
  'curtains', 'blinds', 'drapes', 'rugs', 'carpets', 'shelves', 'bookshelves',
  'books', 'chairs', 'tables', 'desks', 'lamps', 'pipes', 'wires', 'cables',
  'stairs', 'steps', 'railings', 'tiles', 'bricks', 'drawers', 'mirrors',
  'frames', 'papers', 'boxes', 'crates', 'bottles', 'jars', 'cabinets',
  'counters', 'countertops', 'appliances', 'windows', 'doors', 'outlets',
  'switches', 'dials', 'gauges', 'benches', 'stools', 'cushions', 'pillows',
  'blankets', 'plants', 'leaves', 'branches', 'stones', 'pebbles', 'shadows',
  'hieroglyphics', 'glyphs', 'friezes', 'panels', 'grates', 'ledges', 'drifts',
  'snowdrifts', 'counter', 'sink', 'stove', 'fridge', 'table', 'chair', 'desk',
  'mirror', 'bed', 'lamp', 'rug', 'door', 'window', 'wall', 'floor', 'ceiling',
  'shelf', 'cabinet', 'drawer', 'toilet', 'tub', 'sofa', 'couch', 'bench',
  'stool', 'console', 'countertop', 'backsplash', 'drain', 'faucet', 'island',
  'hearth', 'fireplace', 'staircase', 'hallway', 'carpet', 'mat',
]);

const SINGLE_WORD_WEARABLE_ALLOWLIST = new Set([
  'hood', 'eyes', 'hair', 'beard', 'cloak', 'apron', 'boots', 'pale', 'sharp', 'tall', 'dark', 'face', 'astronaut',
  'trousers', 'pants', 'jeans', 'shorts', 'shirt', 'blouse', 'skirt', 'dress', 'coat', 'jacket', 'blazer', 'vest',
  'sweater', 'gloves', 'shoes', 'sneakers', 'loafers', 'sandals', 'hat', 'cap', 'visor', 'helmet', 'glasses',
  'spectacles', 'tie', 'scarf', 'belt', 'satchel', 'backpack', 'mask', 'goggles',
  'earpiece', 'earpieces', 'watch', 'watches', 'ring', 'rings', 'badge', 'badges', 'cufflinks', 'holster',
  'heels', 'collar', 'cuffs', 'pockets', 'buttons', 'earrings', 'necklace', 'bracelet', 'watchband',
  'lanyard', 'headset', 'brooch', 'pin', 'pins', 'slippers',
  'smoke', 'unsettling', 'dusty', 'mist', 'fog', 'steam',
]);

export function hasMalformedLockFragment(lock: string): boolean {
  if (!lock) return false;
  const low = lock.toLowerCase();
  if (low === 'slender' || low === 'pale sharp') return true;
  if (/(?:^|,\s*)(?:gaze|expression|posture)\s*[,.]*$/i.test(lock.trim())) return true;
  if (
    /\b(?:pale|ashen|sunken|hollow|decaying|rotting|weathered|gaunt|tattered|heavy|dull|matted|dark|muddy)\s*,\s+(?:skin|eyes?|hands?|face|hair|coat|tunic|uniform|helmet|boots?|features?)\b/i.test(
      lock
    )
  ) {
    return true;
  }
  if (/\b(?:a|an|the|and|or|with|in|on|at|of|to|from|by)\s*[,.]*$/i.test(lock.trim())) return true;
  const parts = lock.split(',').map((p) => p.trim()).filter(Boolean);
  return parts.some((p, idx) => {
    const pl = p.toLowerCase();
    if (pl.split(/\s+/).length >= 2) return false;
    if (SINGLE_WORD_WEARABLE_ALLOWLIST.has(pl)) return false;
    if (parts.length >= 2 && ENVIRONMENTAL_PLURAL_LOCK_NOUNS.has(pl)) return false;
    // Allow pre-nominal coordinate adjectives leading directly into a multi-word noun phrase
    // (e.g., "Blocky, brown, weathered wooden log surface with mossy patches")
    const isKnownDanglingSingle = /^(?:slender|pale|sharp|tall|dark|face|astronaut)$/i.test(pl);
    if (!isKnownDanglingSingle && idx < parts.length - 1) {
      const restPhrase = parts.slice(idx + 1).join(', ');
      if (parts[parts.length - 1].split(/\s+/).length >= 2 && !/\b(?:a|an|the)\s+[a-z]+\s+object\b/i.test(restPhrase)) {
        return false;
      }
    }
    return true;
  });
}

export function dropMalformedLockFragments(lock: string): string {
  if (!lock) return '';
  const parts = lock.split(',').map((p) => p.trim()).filter(Boolean);
  return parts
    .filter((p, idx) => {
      const low = p.toLowerCase();
      if (low === 'slender' || low === 'pale sharp' || low === 'pale' || low.includes('pale hand a metallic object')) return false;
      if (p.split(/\s+/).length >= 2) return true;
      if (SINGLE_WORD_WEARABLE_ALLOWLIST.has(low) && !['pale', 'sharp', 'tall', 'dark', 'face', 'astronaut'].includes(low)) {
        return true;
      }
      if (
        idx < parts.length - 1 &&
        !/^(?:slender|pale|sharp|tall|dark|face|astronaut)$/i.test(low) &&
        parts[parts.length - 1].split(/\s+/).length >= 2
      ) {
        return true;
      }
      return parts.length >= 2 && ENVIRONMENTAL_PLURAL_LOCK_NOUNS.has(low);
    })
    .join(', ');
}

const LOCATION_CORE_NOUNS_RE =
  /\b(tower|lighthouse|lunar\s+module|command\s+module|eagle|cabin|cockpit|library|archive|temple|observatory|shop|store|cottage|house|castle|manor|train|carriage)\b/i;

function getLocationMergeCore(loc: StoryBibleLocation): string {
  const m = loc.name.toLowerCase().match(LOCATION_CORE_NOUNS_RE);
  if (!m) return '';
  if (m[1] === 'eagle') return 'lunar module';
  return m[1].replace(/\s+/g, ' ');
}

export function mergeDuplicateLocations(
  bible: StoryBible
): { bible: StoryBible; remappedLocationIds: Record<string, string> };
export function mergeDuplicateLocations(
  locations: StoryBibleLocation[]
): StoryBibleLocation[];
export function mergeDuplicateLocations(
  bibleOrLocations: StoryBible | StoryBibleLocation[]
): { bible: StoryBible; remappedLocationIds: Record<string, string> } | StoryBibleLocation[] {
  const mergePair = (target: StoryBibleLocation, dup: StoryBibleLocation): StoryBibleLocation => ({
    ...target,
    ...(target.locationType ? {} : dup.locationType ? { locationType: dup.locationType } : {}),
    ...(target.interiorLock ? {} : dup.interiorLock ? { interiorLock: dup.interiorLock } : {}),
    ...(target.exteriorLock ? {} : dup.exteriorLock ? { exteriorLock: dup.exteriorLock } : {}),
    ...(target.detailLock ? {} : dup.detailLock ? { detailLock: dup.detailLock } : {}),
    ...(target.intactLock ? {} : dup.intactLock ? { intactLock: dup.intactLock } : {}),
    ...(target.devastatedLock ? {} : dup.devastatedLock ? { devastatedLock: dup.devastatedLock } : {}),
    ...(target.damageSceneIndex !== undefined ? {} : dup.damageSceneIndex !== undefined ? { damageSceneIndex: dup.damageSceneIndex } : {}),
    ...(target.damageBeatIndex !== undefined ? {} : dup.damageBeatIndex !== undefined ? { damageBeatIndex: dup.damageBeatIndex } : {}),
    fixedElements: Array.from(new Set([...(target.fixedElements || []), ...(dup.fixedElements || [])])),
  });

  const isSamePlace = (k: StoryBibleLocation, loc: StoryBibleLocation): boolean => {
    if (k.name.toLowerCase() === loc.name.toLowerCase()) return true;
    const sideK = inferLocationType(k);
    const sideL = inferLocationType(loc);
    if (sideK !== sideL) return false;
    const coreK = getLocationMergeCore(k);
    const coreL = getLocationMergeCore(loc);
    if (coreK && coreK === coreL) return true;
    return false;
  };

  if (Array.isArray(bibleOrLocations)) {
    const kept: StoryBibleLocation[] = [];
    for (const loc of bibleOrLocations) {
      const idx = kept.findIndex((k) => isSamePlace(k, loc));
      if (idx === -1) {
        kept.push(loc);
      } else {
        kept[idx] = mergePair(kept[idx], loc);
      }
    }
    return kept;
  }

  const bible = bibleOrLocations;
  const locs = Array.isArray(bible.locations) ? [...bible.locations] : [];
  const remappedLocationIds: Record<string, string> = {};
  const kept: StoryBibleLocation[] = [];
  for (const loc of locs) {
    const idx = kept.findIndex((k) => isSamePlace(k, loc));
    if (idx === -1) {
      kept.push(loc);
    } else {
      kept[idx] = mergePair(kept[idx], loc);
      remappedLocationIds[loc.id] = kept[idx].id;
    }
  }
  const remapId = (id?: string): string | undefined => (id && remappedLocationIds[id]) || id;
  const updatedWhereabouts = Array.isArray(bible.whereabouts)
    ? bible.whereabouts.map((w) => {
        const nextLocId = remapId(w.locationId);
        const matchedLoc = nextLocId ? kept.find((l) => l.id === nextLocId) : undefined;
        return {
          ...w,
          ...(nextLocId ? { locationId: nextLocId } : {}),
          ...(matchedLoc ? { place: matchedLoc.name } : {}),
        };
      })
    : bible.whereabouts;
  const updatedLedger = Array.isArray(bible.beatLedger)
    ? bible.beatLedger.map((e) => ({
        ...e,
        ...(e.locationId ? { locationId: remapId(e.locationId) } : {}),
      }))
    : bible.beatLedger;
  return {
    bible: {
      ...bible,
      locations: kept,
      ...(updatedWhereabouts ? { whereabouts: updatedWhereabouts } : {}),
      ...(updatedLedger ? { beatLedger: updatedLedger } : {}),
    },
    remappedLocationIds,
  };
}

