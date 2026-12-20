import {
  Beat,
  GenerateStoryRequest,
  Scene,
  StoryBible,
} from "../../types";
import { PlannedClipScene } from "../groundedCheckpoint";
import {
  analyzeStoryAdaptation,
  buildBeatPatternDirective,
  buildStoryBibleAdaptationDirective,
  StoryAdaptationProfile,
} from "../storyAdapter";
import {
  classifyVisualStyleFamily,
  getStyleNativeRenderCue,
  isCartoonOrAnimatedStyle,
} from "../textSanitizers";
import type { ContinuityIssueRecord } from "./continuityAuditor";
import {
  clampStyleTag,
  resolveTargetVideoDuration,
  resolveYearStampTargets,
} from "./lockSanitizers";
import {
  detectSplitVerbObjectGap,
  formatBeatLedgerSummary,
  inferMaxSceneEffectLevel,
  isPlaceContrastBeatText,
} from "./promptCompiler";

export const STORY_BIBLE_SCHEMA = {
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
          traits: {
            type: 'OBJECT',
            description: 'Single-source-of-truth structured traits used to synthesize consistent locks across all views.',
            properties: {
              age: { type: 'STRING', description: 'e.g. 33-year-old' },
              gender: { type: 'STRING', description: 'e.g. male, female, or group' },
              skin: { type: 'STRING', description: 'e.g. fair skin' },
              hair: { type: 'STRING', description: 'e.g. neatly combed brown hair' },
              facialHair: { type: 'STRING', description: 'Exact facial hair if any (e.g. sideburns, thin mustache, shaggy dark beard), or empty if clean-shaven.' },
              outfit: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Exact colored garments (e.g. ["blue lab coat", "charcoal grey shirt"]).' },
              accessories: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Declared accessories only (e.g. ["rectangular glasses"]).' },
            },
          },
          visualLock: {
            type: 'STRING',
            description: 'Complete physical and outfit description strictly matching the requested visual style (30 to 55 words, complete sentences, zero parentheses).',
          },
          shortLock: {
            type: 'STRING',
            description: 'Complete pose-neutral appearance lock starting with explicit age/gender + skin/hair color & cut + 1 facial feature + explicit colored top/bottom garments (15 words or fewer, full phrase, never cut mid-phrase; ZERO style buzzwords, ZERO mood/expression filler, ZERO verbs or placement).',
          },
          exteriorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral outside look with age/gender + skin/hair + facial feature + explicit colored garments matching visualLock (15 words or fewer, ZERO style filler, verbs, or placement).',
          },
          interiorLock: {
            type: 'STRING',
            description: 'Complete pose-neutral inside look with age/gender + skin/hair + facial feature + exact colored garments matching suited status (15 words or fewer, ZERO style filler, verbs, or placement).',
          },
          detailLock: {
            type: 'STRING',
            description: 'Complete pose-neutral body-part close-up appearance ONLY (12 words or fewer, e.g. <skin tone, facial feature, hair> or <beak/coat color and marking>).',
          },
          faceLock: {
            type: 'STRING',
            description: 'Complete pose-neutral age, skin tone, hair color/cut, eyebrows/glasses/facial hair, and upper collar neckline close-up appearance (14 words or fewer, zero hands, trousers, or boots).',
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
          actionVerbs: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Physical verbs valid for this prop (e.g. ["pluck", "strum"] for a lute).',
          },
          forbiddenVerbs: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Physically wrong verbs for this prop (e.g. ["bow"] for a lute).',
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
          environmentType: {
            type: 'STRING',
            enum: ['inhabitable', 'outer_space', 'abstract'],
            description: 'Mark star clusters, nebulae, galaxies, and deep space as "outer_space"; mark conceptual voids/data spaces as "abstract"; mark normal rooms, buildings, fields, and streets as "inhabitable".',
          },
          locationScale: {
            type: 'STRING',
            enum: ['microscopic', 'interior_room', 'exterior_landmark', 'orbital_space', 'abstract_void'],
            description: 'Real-world physical scale: "microscopic" for cells/bacteria/molecules, "interior_room" for enclosed rooms/control centers, "exterior_landmark" for monuments/plazas/streets/launch pads, "orbital_space" for space/orbit/nebulae, "abstract_void" for empty conceptual voids.',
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
      description: 'Compact 4 to 8 word complete art medium phrase ONLY (complete noun phrase with no trailing "with" or orphaned modifiers; zero location-specific lighting, cast species, or scene props).',
    },
    colorPalette: {
      type: 'STRING',
      description: 'Cohesive base tones plus all declared accent colors (NEVER write monochrome when colored accents exist).',
    },
    lighting: {
      type: 'STRING',
      description: 'Concise 2 to 5 word lighting phrase with NO commas, NO trailing "creating/casting ..." clauses, NO Kelvin numbers, and NO audio words.',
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
    sceneContracts: {
      type: 'ARRAY',
      description: 'Hard per-scene contract locking era, locationId, allowed castIds, allowed propIds, and sceneMode so Step 3 cannot mix eras or teleport wrong actors.',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          eraGroup: { type: 'STRING', description: 'e.g. "1859" or "modern_day"' },
          locationId: { type: 'STRING' },
          allowedCastIds: { type: 'ARRAY', items: { type: 'STRING' } },
          allowedPropIds: { type: 'ARRAY', items: { type: 'STRING' } },
          sceneMode: {
            type: 'STRING',
            enum: ['inhabited', 'absence_mystery', 'abstract_concept'],
          },
        },
        required: ['sceneIndex', 'locationId', 'allowedCastIds', 'allowedPropIds'],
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

export const SCENE_BATCH_SCHEMA = {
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
                  enum: ['eye-level', 'low-angle', 'high-angle', 'overhead', 'dutch-angle', 'over-the-shoulder'],
                  description: 'Lowercase camera angle enum.',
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
                  description: '26 to 38 words of concrete visual action, posture, locked outfit/hair/skin specifics, expression, and object interaction (no Details:, no styleTag, no --ar, no narration echo).',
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

/**
 * Builds a dynamic copy of SCENE_BATCH_SCHEMA constrained to only the exact
 * locationId, castIds, and visibleIds allowed for a batch by sceneContracts
 * (falling back cleanly to valid Story Bible IDs when contracts are absent).
 * Never emits empty `enum: []` arrays because Gemini rejects them.
 */
export function buildScopedSceneBatchSchema(
  bible: StoryBible,
  batchScenes: Array<{ index: number }>,
  options?: { isVideo?: boolean }
): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(SCENE_BATCH_SCHEMA)) as any;
  const beatProps = cloned?.properties?.scenes?.items?.properties?.beats?.items?.properties;
  if (!beatProps) return cloned;

  const sceneIdxSet = new Set(batchScenes.map((s) => s.index));
  const contracts = (bible.sceneContracts || []).filter((c) => sceneIdxSet.has(c.sceneIndex));

  const validLocationIds = new Set((bible.locations || []).map((l) => l.id).filter(Boolean));
  const validCastIds = new Set((bible.cast || []).map((c) => c.id).filter(Boolean));
  const validPropIds = new Set((bible.props || []).map((p) => p.id).filter(Boolean));

  const hasFullContracts =
    contracts.length > 0 && contracts.length === batchScenes.length;

  const allowedLocs = Array.from(
    new Set(
      (hasFullContracts
        ? contracts.map((c) => c.locationId).filter((id) => validLocationIds.has(id))
        : Array.from(validLocationIds)
      ).filter(Boolean)
    )
  );
  const allowedCast = Array.from(
    new Set(
      (hasFullContracts
        ? contracts.flatMap((c) => c.allowedCastIds || []).filter((id) => validCastIds.has(id))
        : Array.from(validCastIds)
      ).filter(Boolean)
    )
  );
  const allowedProps = Array.from(
    new Set(
      (hasFullContracts
        ? contracts.flatMap((c) => c.allowedPropIds || []).filter((id) => validPropIds.has(id))
        : Array.from(validPropIds)
      ).filter(Boolean)
    )
  );
  const allowedVisible = Array.from(new Set([...allowedCast, ...allowedProps]));

  if (allowedLocs.length > 0 && allowedLocs.length <= 64) {
    beatProps.locationId = {
      ...beatProps.locationId,
      enum: allowedLocs,
    };
  }
  if (allowedCast.length > 0 && allowedCast.length <= 64) {
    beatProps.castIds = {
      ...beatProps.castIds,
      items: { type: 'STRING', enum: allowedCast },
    };
  } else if (hasFullContracts && contracts.every((c) => (c.allowedCastIds || []).length === 0)) {
    beatProps.castIds = {
      ...beatProps.castIds,
      maxItems: 0,
      description: 'No cast allowed in this batch (absence_mystery / uninhabited scenes): MUST be [].',
    };
  }
  if (allowedVisible.length > 0 && allowedVisible.length <= 100) {
    beatProps.visibleIds = {
      ...beatProps.visibleIds,
      items: { type: 'STRING', enum: allowedVisible },
    };
  }
  // Prevent blank/skeleton action beats like Dancing Plague S6 B1 (13 words total)
  if (beatProps.physicalAction) {
    beatProps.physicalAction = {
      ...beatProps.physicalAction,
      minLength: 40,
    };
  }
  const beatItems = cloned?.properties?.scenes?.items?.properties?.beats?.items;
  if (beatItems && !options?.isVideo) {
    if (beatProps.subjectPlacement) {
      beatProps.subjectPlacement = { ...beatProps.subjectPlacement, minLength: 10 };
    }
    if (beatProps.beatCue) {
      beatProps.beatCue = { ...beatProps.beatCue, minLength: 12 };
    }
    const baseRequired = Array.isArray(beatItems.required) ? beatItems.required : [];
    beatItems.required = Array.from(
      new Set([...baseRequired, 'subjectPlacement', 'physicalAction', 'beatCue'])
    );
  }

  return cloned;
}

export const MISSING_LOCATIONS_SCHEMA = {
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

export function buildStoryBiblePrompt(params: {
  req: GenerateStoryRequest;
  plannedScenes: PlannedClipScene[];
  authorNotes?: string;
  adaptation: StoryAdaptationProfile;
}): string {
  const { req, plannedScenes, authorNotes, adaptation } = params;
  const adaptationDirective = buildStoryBibleAdaptationDirective(adaptation, plannedScenes);
  const requestedStyle =
    (req.characterStyle || "").trim() || "Cinematic visual storytelling";
  const sceneOutline = plannedScenes
    .map((s) => {
      const beatList = (s.beats || [])
        .map((b) => `  Beat ${b.beatIndex} (${b.estimatedSeconds}s): "${b.textSpan}"`)
        .join("\n");
      const eraHint = s.timeFrame || s.eraOfPeople ? ` [${s.timeFrame || "event time"} | ${s.eraOfPeople || "story era"}]` : "";
      return `Scene ${s.index}${eraHint}: "${s.narratorLine}"\n${beatList}`;
    })
    .join("\n");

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
- POSE-NEUTRAL, SPECIFICS-RICH CAST & PROP LOCKS (12 TO 15 WORDS OR FEWER EACH, COMPLETE PHRASES): Write every lock as a complete phrase joined with clear comma clauses — NEVER cut mid-phrase ("He with a neutral", "and a serious", "and a wide"), NEVER waste lock words on art-style boilerplate ("in blocky low-poly geometry") or vague mood ("neutral expression") inside shortLock/exteriorLock/interiorLock, and NEVER insert stray commas between adjective and noun ("Pale, skin"). For EVERY singular human character, lock concrete identity markers in visualLock, shortLock, exteriorLock, interiorLock, and faceLock: (1) exact age + gender ("48-year-old middle-aged man", "19-year-old young man"), (2) skin tone + specific hair color & cut/hairline ("pale skin, receding salt-and-pepper brown hair", "olive skin, short tousled dark-brown hair", "tan skin, spiky gelled blonde hair"), (3) at least 1 concrete facial identifier ("rectangular black glasses, thin mustache", "thick dark eyebrows"), and (4) explicit colors and materials for EVERY top, bottom, footwear, and story-declared accessory ("drab green polyester vest, crisp white button-up shirt, dark charcoal slacks"; include "shiny silver wristwatch" ONLY when narration mentions it). For recurring groups ("Townspeople"), lock 2-3 specific named outfits rather than vague "colorful shirts". Assign firstSceneIndex = 1 to any recurring role visibly operating inside Scene 1 (e.g. a store cashier visible in Scene 1) so Scene 1 Beat 1 always receives their locked identity. Keep each prop visually distinct across scenes (never blend a Scene 6 golden permission slip into an earlier scene's white route map), use cumulative counter stateVariants (e.g. "4998", "4999", "5000") rather than remaining-count digits ("2", "1"), and remove ALL movement verbs, gerunds (-ing words), lighting words, sky, orientation phrases, and placement phrases.
- PHYSICAL-ONLY LOCATION LOCKS, FLASHBACKS & STATE-AWARE LOCKS: locations[].visualLock and sub-locks must describe the real physical place (shapes, terrain/architecture surfaces, fixed objects, real named-place character when known, keeping exact apostrophes in place names) and NEVER contain lighting or style sentences (no "aesthetic", "film", "mood", "lighting", or "sky"). NEVER create abstract UI overlays/screens/HUDs/menus as locations[] entries, NEVER use snake_case tokens ("bright_daylight"), and NEVER invent unrelated filler locations (random busker corners, unmentioned living rooms, or macro brain rooms for personal character dramas) absent from narration. When narration depicts a specific remembered flashback or incident (e.g. grandpa teaching the boys to fish at a lake, or stubbing a toe), create the matching concrete setting and flashback cast entries (e.g. "Grandpa", "Lakeside Wooden Pier") rather than repeating static bedroom shots. Set locations[].locationType to "interior" for enclosed interiors (including bedrooms, living rooms, stores) and anatomical cutaways (always "exterior" when name contains Exterior, Surface, Courtyard, Field, Street, Plaza, Porch, or Shore). Set locations[].locationScale accurately ("microscopic", "interior_room", "exterior_landmark", "orbital_space", or "abstract_void"). For real landmarks/monuments (e.g., Eiffel Tower, pyramids, rockets), NEVER assign miniature scale wording like "12-foot scale". For historic or space/science sites that have BOTH an outdoor site and an indoor control/analysis room, ALWAYS create TWO separate locations[] entries (e.g., "Kennedy Space Center Launch Pad" as exterior_landmark AND "1977 Mission Control Room" as interior_room) — NEVER stuff a "small metal security shed" into an exterior site's interiorLock! When a location changes between intact and decayed/ruined states, provide BOTH intactLock and devastatedLock (plus damageSceneIndex / damageBeatIndex) using ONLY materials listed in visualLock (never mix wood vs marble/stone). ${adaptation.isMultiLocationDynamic ? `MULTI-LOCATION REQUIREMENT: This story spans multiple concepts/environments — create at least ${adaptation.targetMinDistinctLocations} distinct locations[] matching each scene's narrative focus (keeping external ocean/feeding settings separate from internal anatomical cross-sections) and assign varied locationId values across whereabouts[] and beatLedger[].` : 'SINGLE-SCENARIO & STORY-GROUNDED LOCATIONS: Keep ALL locations[] grounded strictly in the settings named or directly implied by the narration (including memory/flashback settings when narrated, vehicle exteriors + enclosed cabins, or newly opened compartments); NEVER invent unrelated parks, busker corners, piers, or living rooms absent from narration.'} In monochrome styles, do NOT use chromatic color words anywhere except declared paletteAccents[].
- YEAR RULE: NEVER create a calendar, dated paper, Date Stamp, or typography prop in props[]. A story year appears ONLY on the Year Stamp title card if enabled.
- COUNTED GROUPS & OCCASION CUES: Whenever narration names a counted group ("three <role>"), create ONE separate cast entry per member with its own lock and a distinct visual accent; for "soldiers", "men", "thousands", or general crowds, add plural group cast entries preserving style traits (e.g. "Decaying British Soldiers"). When narration names a holiday, occasion, season, or ceremony, add period-natural visual cues (candles, lanterns, evergreen sprigs, ribbons) to props[] and motifs[] without inventing historical facts.
- FIXED ELEMENTS & REAL-WORLD POSTURES (locations[].fixedElements[]): List EVERY fixed room, structural, or natural element beats may use here (e.g. restraint harnesses, control console, columns, shelves) and keep furniture colors/materials consistent between visualLock and fixedElements (never switch sofa color across scenes). Writers may NOT introduce unlisted fixtures or contradict them (e.g., if restraint harnesses exist without seats, crew stand or are strapped in — NEVER seated).
- SEPARATE MECHANISM PROPS & CHRONOLOGICAL CAUSALITY: Keep distinct controls or mechanisms separate in props[] (<Object A> and <Object B>, such as Iron Lever, Iron Gears, and Hidden Wall Compartment, MUST remain separate props when distinct with firstSceneIndex allowing prior-beat setup). Enforce strict cause-and-effect order (lever pulled to its locked stop BEFORE internal gears grind/rotate) and keep the active protagonist's hands/figure anchored across mechanism beats unless an explicit detail crop isolates hardware or an internal anatomy cutaway drops exterior cast.
- SIGNATURE FEATURES (cast[].signature[]): Give EVERY cast member 2 to 3 identity markers strictly from the cast design (<feature 1>, <feature 2>, <expression>). NEVER invent unlisted clothing or accessories (gloves, watches, hats) not stated in narration/cast design. Keep hand/sleeve traits separate from face/chest traits. NEVER put action poses in handsLock.
- GROUP ACTORS, IMPLIED AGENTS & ERA ISOLATION: Whenever narration names a group or role, include a group entity in cast[] with clear visual traits and exact firstSceneIndex matching its narrated arrival (a later-arriving force NEVER gets firstSceneIndex earlier than its arrival — use neutral local guards before arrival). For 'later time' scenes (modern analysis/researchers/searchers discovering an abandoned site), include separate later-era or searcher cast entries so eras and victims/discoverers never mix in one frame — NEVER depict a deceased historical victim standing alive in an aftermath/ending scene investigating their own fate. Whenever narration implies an agent (deployed -> arriving soldiers; firing -> gunners; rescued -> rescuers; message arrived -> receiving officer; medal awarded -> presenting officer), list them in cast[] so scenes can depict them directly. Keep every character's facial hair and outfit colors 100% IDENTICAL between visualLock, exteriorLock, interiorLock, and detailLock (never put "sideburns" in one lock and "mustache" in another, or "blue lab coat" in one and "white lab coat" in another).
- PERSISTENT CHARACTER STATE (stateTimeline[]): When a character suffers an injury, persistent change, or changing numeric counter (<injury, lost gear, or floating digit value>), record castId, fromSceneIndex, fromBeatIndex, condition, and visibleMarkers[] so EVERY beat in that state carries that exact marker (and never injects a later red number onto an earlier clean zero beat).
- MISSING LOCATIONS RULE & NO DUPLICATE PROP/LOCATION: Create a separate locations[] entry for EVERY distinct physical setting, opposing-side position (when narration places rival groups on opposite sides before meeting), ship cargo hold vs cabin, control room vs launch pad, AND vehicle interior needed by ANY scene. Never reuse the nearest existing location for a distinct interior or exterior zone (e.g., never put a telegraph desk on a mountain ridge, mission control inside a launch pad shed, cargo barrels inside a small desk cabin, or modern satellites on an 1859 brick observatory). NEVER duplicate a built structure or stage name (such as "Wooden Stage") in both locations[] and props[] — put it in locations[] OR props[], never both.
- LIGHTING VARIANTS (locations[].lightingVariants[]): Provide pose-neutral locks per lighting state only when needed, without sky/lighting clichés.
- PROP STATE VARIANTS (props[].stateVariants[]): Provide pose-neutral locks per state whenever an object has before/after states (such as intact vs decayed, or open vs closed). Match prop state to its narrated action (a kicked ball is inflated, never deflated; a burning lamp/candle is lit).
- PROP ACCURACY, IMPLIED IDIOMATIC PROPS & CHRONOLOGICAL REVEAL (props[]): Match props accurately to the narration and historical era (e.g. machine guns eject small brass cartridge cases, never artillery shells; add transport vehicles such as a military truck from deployment/arrival forward). Whenever narration implies a physical object without naming it literally ("call the police" -> Telephone; "steal your belongings" -> Household Valuables/Open Bag; "zoning laws" -> Zoning Map/Notice), register that concrete prop in props[] with firstSceneIndex matching its beat. NEVER literalize idioms, figures of speech, or metaphors into physical props (e.g. "butterfly effect" must NOT spawn a real butterfly). Set each prop's firstSceneIndex strictly to the scene where that specific item is introduced (if Scene 2 only mentions "chores" and Scene 3 names "vacuum", "dishes", and "fitted sheets", keep those items' firstSceneIndex = 3 so Scene 2 does not spoil them early). Give each named real-world prop ONE complete appearance-only lock listing its real distinguishing parts (e.g. pan magazine, perforated barrel jacket, wooden stock, bipod — NO orientation phrases like "barrel forward"), and reuse that exact lock everywhere (except distinct stateVariants). NEVER describe projected light as solid material, and never use blocky/rectangular/prismatic/jagged for curved objects.
- MOTIFS (motifs[]): List 3 to 6 concrete recurring visual motifs already established in the story (<motif 1>, <motif 2>, <motif 3>) for abstract narration scenes.
- WHEREABOUTS TABLE (whereabouts[]): Derive chronologically from the narration for EVERY scene (1..${plannedScenes.length}) and every active cast member: place, insideOutside ("inside" or "outside"), and suited ("suited" or "unsuited"). Keep opposing sides in their own separate locations until the narration explicitly says they meet. Keep each scene consistently inside OR outside, and NEVER show characters before their first narrated arrival.
- PALETTE & ACCENTS (colorPalette + paletteAccents[]): List allowed accent colors per element. NEVER write "monochrome" if colored accents exist. Never leak palette label phrases as backdrop objects.
- SPATIAL MAP (spatialMap): One concise paragraph fixing where each major object sits relative to the others and where the primary light source is.
- EFFECT LADDER & SCENE CEILINGS: Define a 5-level intensity ladder (1..5) and assign sceneEffectLevels[].maxLevel matching each scene's narration wording.
- COLOR SCRIPT (colorScript[]): Emit an entry for EVERY scene (1..${plannedScenes.length}) specifying palette, allowed lightHue, and forbiddenHues. Keep ONE consistent primary lighting baseline and time of day per scene and across continuous scenes in the same room unless narration explicitly shifts time or setting. Keep zero-gravity or cosmic void characters drifting or floating (never standing).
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
- OPENING PLACE (openingPlace): Identify the story's main place (kingdom, country, city, castle, battlefield, building, or region) in openingPlace.name and list 3 to 4 recognizable exterior features (architecture, terrain, water, vegetation, textless banners or flags) in openingPlace.visualLock, plus a matching exterior locations[] entry.
- STRUCTURED TRAITS & SCENE CONTRACTS (traits, sceneContracts[]): For every human cast member, populate traits { age, gender, skin, hair, facialHair, outfit[], accessories[] } so all view locks synthesize consistently from one source of truth. Mark every location's environmentType ("inhabitable" | "outer_space" | "abstract"). Populate sceneContracts[] for EVERY scene (1..${plannedScenes.length}) with exact eraGroup, locationId, allowedCastIds[], allowedPropIds[], and sceneMode ("inhabited" | "absence_mystery" | "abstract_concept") — e.g., mark abandoned/ghost-ship scenes as "absence_mystery" with allowedCastIds: [], keep historical eras separate from modern scenes, NEVER put unsuited humans inside "outer_space" or "abstract" locations, and assign only the matching era's cast/location.

${authorNotes ? `AUTHOR NOTES:\n${authorNotes}\n` : ''}STORY NARRATION SCENES & PROPOSED BEAT CUTS:
${sceneOutline}

Produce the JSON Story Bible.`;
  return prompt;
}

export function buildMissingLocationsPrompt(params: {
  bible: StoryBible;
  missing: Array<{ id: string; name: string; isInterior: boolean; contextHint: string }>;
}): string {
  const { bible, missing } = params;
  return `Create concise Story Bible location locks for these missing story settings so beats never fall back to the wrong setting.
World Style: ${bible.worldStyle}
Palette: ${bible.colorPalette}
Rules:
- Describe ONLY physical place features (shapes, surfaces, fixed objects, real named-place character when known).
- Write visualLock (<=20 words) and exteriorLock/interiorLock/detailLock (<=12 words each) as short comma-separated noun phrases — NEVER prose paragraphs.
- NEVER write lighting, style/aesthetic sentences, or meta-commentary (no "as this is an exterior/interior", "not applicable", or "sky").

MISSING SETTINGS:
${missing.map((m) => `- [${m.id}] ${m.name} (${m.isInterior ? "interior" : "exterior"}): ${m.contextHint}`).join("\n")}

Return JSON locations[] with visualLock, exteriorLock, interiorLock, and detailLock for every missing setting.`;
}

export function buildSceneBatchPrompt(params: {
  batchScenes: PlannedClipScene[];
  bible: StoryBible;
  previousBeatSummaries: string[];
  req: GenerateStoryRequest;
  totalPlannedScenes?: number;
  yearStampTarget?:
    | Array<{ sceneIndex: number; beatIndex: number; year: string }>
    | { sceneIndex: number; beatIndex: number; year: string }
    | null;
  fullNarration?: string;
  prevBatchLastLocationId?: string;
}): {
  prompt: string;
  resolvedBatchYearTargets: Array<{ sceneIndex: number; beatIndex: number; year: string }>;
  fullNarrationForSlots: string;
  arFlag: string;
  targetClipSec: number;
  includeVoiceover: boolean;
  styleTag: string;
  batchAdaptation: StoryAdaptationProfile;
  batchStampMap: Map<string, string>;
  castSummary: string;
  propsSummary: string;
  locationSummary: string;
  scopedCastSummary: string;
  scopedPropsSummary: string;
  scopedLocationSummary: string;
  modeInstructions: string;
} {
  const {
    batchScenes,
    bible,
    previousBeatSummaries,
    req,
    totalPlannedScenes,
    yearStampTarget,
    fullNarration,
    prevBatchLastLocationId,
  } = params;
  const format = req.format || 'short';
  const arFlag = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const generationMode = req.generationMode || 'image';
  const isVideo = generationMode === 'video';
  const isI2V = isVideo;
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
        headerParts.push(`  Required Quantity Equivalent (tag beat showsQuantityProxy=true, depict concrete visual count/distance/duration equivalent; never write the word "proxy" in prompt text): ${sc.quantityCues.join(', ')}`);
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
      // Carry forward each character's latest known whereabouts (location + inside/outside + suited/unsuited) at or before sc.index
      const carriedWhereaboutsMap = new Map<string, NonNullable<StoryBible['whereabouts']>[number]>();
      for (const wb of [...(bible.whereabouts || [])].sort((a, b) => a.sceneIndex - b.sceneIndex)) {
        if (wb.sceneIndex <= sc.index) {
          carriedWhereaboutsMap.set(String(wb.castId || wb.castName || '').toLowerCase(), wb);
        }
      }
      const activeWhereabouts =
        sceneWhereabouts.length > 0 ? sceneWhereabouts : Array.from(carriedWhereaboutsMap.values());
      const sceneContractForHeader = (bible.sceneContracts || []).find((c) => c.sceneIndex === sc.index);
      if (sceneContractForHeader?.locationId) {
        const contractLoc = bible.locations.find((l) => l.id === sceneContractForHeader.locationId);
        if (contractLoc) {
          headerParts.push(`  Locked Scene Location: "${contractLoc.name}" [${contractLoc.id}]`);
        }
      }
      if (activeWhereabouts.length > 0 && !batchAdaptation.isMultiLocationDynamic) {
        headerParts.push(
          `  Active Whereabouts & Outfit State: ${activeWhereabouts.map((w) => `${w.castName || w.castId} -> ${w.place} (${w.insideOutside}, ${w.suited})`).join('; ')}`
        );
      }
      if (ceiling !== undefined) headerParts.push(`  Max Effect Level: ${ceiling} (NEVER exceed ${ceiling})`);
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
              `- S${e.sceneIndex}B${e.beatIndex}: loc=${e.locationId || 'primary'}, view=${e.view || 'exterior'}, light=${e.lighting || 'natural'}${e.beamState ? `, beam=${e.beamState}` : ''}, cast=[${(e.castIds || []).join(',')}], shot=${e.shotType || 'Medium Shot'} (${e.cameraAngle || 'eye-level'})`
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
    : `MODE: Text to Image (Slot-Compiled Still Frames), ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill creative slots (subjectPlacement, physicalAction, beatCue) cleanly so the TypeScript Slot Compiler attaches locked Cast/Location Details and styleTag automatically:
- subjectPlacement: exact frame position (foreground/midground/background, left/right) and gaze or facing direction.
- physicalAction: 26 to 38 words of concrete visual action, posture, locked outfit/hair/skin specifics, exact prop/counter state, and hand/body engagement tied to this beat; when a recurring character appears in body, keep their concrete identity traits (age/gender, hair, key outfit) consistent across every beat.
- beatCue: 1 visible beat-specific detail plus light direction (plus optional imagePrompt fallback).
- shotType MUST be one of: Wide Establishing, Wide Shot, Medium Shot, Close-Up, Extreme Close-Up. Put angle ONLY in cameraAngle (lowercase).
- Set view to "exterior", "interior", or "detail", set focusId, and set lighting in plain natural English (e.g. "overcast daylight", "cool fluorescent", "warm golden", "dim ambient" — NEVER snake_case or "beat-specific").
- DO NOT write framing prose (e.g. "Low-angle Wide Shot"), art-style adjectives (e.g. "low-poly", "stylized 3D"), lighting labels inside physicalAction, Details: blocks, or styleTag inside slots.
- ABSENT / EMPTY BEATS: If a beat shows an empty search area or absence of a person or object, set castIds: [] / propIds: [] for those absent entities and depict only the visible positive physical evidence (e.g., "untouched" -> "neatly folded wool coat and smoothly stretched bunk blankets"; "without any mention of trouble" -> "clean, evenly spaced cursive ink lines ending calmly"; "no dancers remain" -> "empty weathered timber stage under quiet dusk light").
- VERB PAYOFF, ACTORS & CAUSE BEFORE EFFECT: Depict keyAction (showsKeyAction=true), concrete keyActors (people, animals, or characters ONLY — never abstract concepts or theory titles like "Fermi Paradox" or "Kintsugi"), named groups/forces (show multiple members or gear, never empty scenery or unrelated animals), and causal agents BEFORE effects.
- PERSISTENT STATE, CHRONOLOGY & NO UNLISTED ITEMS: Advance actions strictly forward across beats (never jump back to preparing an action already executed in an earlier beat, and keep worn/strapped gear such as a parachute visible once equipped); reflect active stateTimeline markers; NEVER invent unlisted <object> props, glowing fantasy effects, or character items (such as unlisted gloves or watches) absent from the Story Bible or narration. Keep instrument verbs accurate to the locked prop (e.g., a lute is plucked/strummed, NEVER bowed).
- STRICT ERA & LOCATION BINDING: Match every beat's locationId, castIds, and propIds strictly to THAT scene's narration, era, and setting — NEVER drop an earlier-era protagonist or prop into a modern lab/ice-core scene (unless explicitly framed as an archival photo/projection), NEVER place an office desk operator outdoors on a mountain ridge, NEVER place unsuited humans standing inside microscopic environments (cells/bacteria), iron lattice cross-sections, outer space, star clusters, nebulae, or abstract voids (keep researchers/guides in their lab/control room or plaza), NEVER replay a one-time historical marking action (like circling a printout in red ink) in later scenes, and keep indoor close-ups/interiors strictly "Inside <Location>" using room-appropriate fixtures (never a mail slot inside a bathroom, snow inside a cafe, or sunlight at midnight).
- HERO ACTION ON LAUNCHES, KEY EVENTS & S1 B1 PROP HOOK: When narration states a launch, impact, or headline event (e.g. "launched Voyager 1"), show that hero prop/event directly (e.g. Titan launch rocket lifting off) — never substitute generic standing poses. When Scene 1 Beat 1 names a concrete hero prop (e.g. "I bought an antique brass mailbox"), frame Scene 1 Beat 1 as a Medium Shot showcasing that prop prominently in foreground/hands and widen to Wide Establishing / Wide Shot in Beat 2 for setting context.
- LIGHTING VALUES: Always give real visual lighting words (e.g. "dim blue moonlight", "warm tungsten glow", "cold overcast daylight") — NEVER write "none", "n/a", or "null".
- QUANTITY EQUIVALENT: On scenes with Required Quantity cues, tag one beat showsQuantityProxy=true depicting a concrete visible count, distance, or scale equivalent. Never write the word "proxy" inside prompt text.
- PRONOUN, WARDROBE, ROOM & NO-REPEAT LOCK: Keep pronouns locked to each character's Bible gender ("he/his" for male, "she/her" for female — never drift to "they/their" for a single named character). Keep lower-body clothing/pants/footwear and shade words strictly consistent across every lock and beat (never drift from "navy blue sweater" to "muted grey sweater" or "navy hoodie" to "blue hoodie"). Keep editing, workstation, apartment, bedroom, sleep, and neural-link scenes inside their declared interior rooms (NEVER floating on an exterior "Skyline" ledge), and keep ALL beats of a single scene in ONE room unless narration explicitly moves the character (never ping-pong Apartment -> Bank -> Apartment inside one scene). When narration says "image/silhouette/shape/outline/pattern of <prop>", show it ONLY as a flat pattern, stain, shadow, or reflection — NEVER spawn a solid physical prop on the table. Any narration mentioning "carpet", "rug", "floor", "ceiling", or "apartment" MUST use an interior room location (never a park or skyline). Keep unrelated props out of desk-writing beats, and never repeat an identical short placeholder sentence across beats. When narration names actors paying/watching (e.g. "farmers are paying me"), show them visibly in at least one beat.
- SETUP BEFORE PAYOFF: When Beat N spotlights an <object>, introduce that <object> inside Beat N-1's visible space (visibleIds) first!
- Positive visuals only: NEVER write negative phrasing ("no <object>", "without <subject>", "no rings", "absence of", "devoid of", "no trace of", "nothing", "no signs of", "no splatters", or "not visible"). Always translate negative narration into positive visible proof.`;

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
  * DYNAMIC MULTI-LOCATION PROGRESSION: Follow the Locked Beat State Ledger locations so scenes travel across distinct environments rather than camping in 1-2 spots (applies to Still Images and Flow I2V alike).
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
- LITERAL PROOF PER BEAT: Show one concrete visible moment matching this beat's own voiceover phrase (never jump ahead to a later beat's entrance, retreat, or prop, and never start with a bare pronoun). Pair phone calls with speaking into the phone, negative directives with positive visual contrast, warnings with imminent peril, and sensory/auditory similes ("sounded like a drum solo", "felt like an earthquake") strictly with the real source object vibrating/acting in the current setting (NEVER spawn literal simile props or jump to an unrelated venue). Never emit placeholder gaze phrases like "no gaze.".
- NEGATIONS, ERAS & REALISM: Decline shows cracks/dust/emptiness; "unsolved" shows open pages/notes; absent items show empty space. Match each scene's timeFrame and era strictly (no anachronisms or pre-arrival factions). Keep swimmers treading water in deep ocean, match postures to fixedElements (no kneeling at waist-high tables), keep exact group counts consistent, and never invent unlisted props/gloves/watches/hats or turn mimed/pretend objects solid.
- ACTIVE VERBS & STATE CONTINUITY: Depict arrivals mid-approach before touchdown; keep falling figures mid-air, space-void figures drifting, consumed food as empty plates/crumbs, and increasing counters moving forward chronologically. On comparisons isolating one organ (e.g., tongue vs elephant), omit the full animal body; on present-reaction + past-cause sentences, cut to the flashback room only for past-cause beats.
- CODES, TEXT & ABSTRACTIONS: Year stamp is the only text allowed except one short code (<=4 chars) in one Close-Up OR verbatim quoted text on a narrated sign/note. Represent abstract/sound concepts with literal documentary evidence (breath mist, footprints, dust, ripples), zero floating clip-art icons, and zero sound words ("wordlessly", "grinding").
- SLOT LENGTH & HYGIENE: Write 50 to 60 combined words across subjectPlacement + physicalAction + beatCue (38 to 48 for detail crops), using complete subject + finite verb + object sentences. Never copy 5+ consecutive narration words, never write "Interior of ...", never repeat sentences/clauses, and never leak framing/style/lighting labels inside physicalAction.
- LOCATION, LIGHTING & STYLE: Use "Inside <Location>" only for enclosed interiors and "At <Location>" for exteriors. Keep one consistent primary lighting per location matching "${bible.lighting}" unless narration shifts time (no overcast indoors, no "sun light" or repeated light words). Apply paletteAccents directly onto the named object/vehicle. ${isCartoonOrAnimatedStyle(bible.worldStyle) ? 'Use authentic cartoon vocabulary (exaggerated poses, expressive eyes, motion lines).' : 'Keep ' + bible.worldStyle + ' vocabulary ONLY in styleTag at the end.'}
- RAPID-CUT VARIETY & CAMERA RULES: For rapid Text to Image pacing, vary shotType, cameraAngle, primary action verb, focal object, and placement EVERY beat — NEVER reuse the previous beat's verb+object pair or recycle a sentence across scenes (never repeat "Medium Shot, eye-level" 3x in a row, keep "midground center" <= 20%, place every Close-Up/ECU in foreground, use Wide Shot for large crowds, keep a solo character's screen side consistent inside a scene). Never pair low-angle with looking downward or high-angle Close-Up with downward face reactions. Match detail crops to body part (faceLock, handsLock, bootsLock).
- FIELD ORDER & CANONICAL OUTPUT: "<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>. Details: ... <style>." Keep exact sceneIndex and beatIndex. Include timeFrame and eraOfPeople on every scene.
${!isVideo && req.yearStamp !== false && resolvedBatchYearTargets.length > 0 ? `- OPENING PLACE STAMP SHOTS: Every beat marked [OPENING PLACE STAMP SHOT] MUST be a Wide Establishing exterior of "${bible.openingPlace?.name || 'main place'}" (${bible.openingPlace?.visualLock || 'period features'}) with NO characters (castIds = []) and NO event actions; the system appends the title card automatically (never write title card text yourself).` : !isVideo && req.yearStamp === false ? '- YEAR STAMP OFF: Do NOT add any year title card overlay to any beat.' : ''}

SCENES TO WRITE:
${sceneConstraintsBlock}`;
  return {
    prompt,
    resolvedBatchYearTargets,
    fullNarrationForSlots,
    arFlag,
    targetClipSec,
    includeVoiceover,
    styleTag,
    batchAdaptation,
    batchStampMap,
    castSummary,
    propsSummary,
    locationSummary,
    scopedCastSummary,
    scopedPropsSummary,
    scopedLocationSummary,
    modeInstructions,
  };
}

export function buildTargetedRepairRules(
  codes: Set<ContinuityIssueRecord['code']>,
  bible: StoryBible,
  isDynamicRepairStory: boolean
): string {
  const hasAny = (...list: ContinuityIssueRecord['code'][]) => list.some((c) => codes.has(c));
  const rules: string[] = [
    `- Action sentence(s) ONLY inside imagePrompt, 50 to 60 words (strictly >= 45 words; 38 to 48 words for detail crops) in canonical field order "<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>. Details: ... <style>." stating a concrete finite subject + verb + object matching the Beat Voiceover with locked character, prop, and lighting specifics.`,
  ];

  if (
    hasAny(
      'broken_field_order',
      'broken_lock_or_sentence',
      'cutoff_fragment',
      'short_tail_sentence',
      'restated_final_clause',
      'body_too_short',
      'subsecond_nonclause_beat',
      'repeated_sentence',
      'camel_case_leak',
      'interior_of_phrase'
    )
  ) {
    rules.push(
      `- GRAMMAR & FORMAT: Eliminate any trailing cut-off fragment, dangling participle+possessive opener, dangling "and,"/"in," clause, restated clause (>70% overlap), camelCase token, or <4-word tail; fix exact field order, avoid opening with a bare pronoun ("It holds..."), avoid "cast sheet" or slicing Details locks mid-word, and never copy 5+ consecutive words verbatim from narration.`
    );
  }

  if (hasAny('whereabouts_mismatch', 'missing_location', 'wrong_location_preposition', 'duplicate_location')) {
    rules.push(
      `- LOCATION & WHEREABOUTS: Use "Inside" ONLY for interiors and "At" for exteriors (always "At" for Exterior/Surface/Courtyard/Field/Street/Plaza/Shore; cabin shots never "At Lunar Surface"); match locationId, castIds, and inside/outside whereabouts strictly to the Story Bible; ${isDynamicRepairStory ? 'keep distinct dynamic cutaway locations per the Beat State Ledger' : 'keep one location per scene unless narration moves'}; keep apostrophes in place names.`
    );
  }

  if (
    hasAny(
      'premature_object_status',
      'missing_destination_setup',
      'split_object_lag',
      'hero_object_missing_or_transferred',
      'reveal_sequence_error',
      'state_ledger_violation',
      'ungrounded_state_change',
      'state_variant_mismatch',
      'missing_persistent_state',
      'standing_prop_clause',
      'unintroduced_interaction'
    )
  ) {
    rules.push(
      `- STATE & PROP SEQUENCE: Honor State Transitions, objectStatusLedger, and prop stateVariants strictly; never place a prop at its destination or spoil a later reveal/lock/gavel before its beat; show plain unbroken wood door before lock reveal; keep standing/detached props from being treated as wearing/standing actors; keep predators hovering rather than retreating early and depict conditional warnings as tense imminent peril.`
    );
  }

  if (hasAny('missing_year_stamp', 'text_or_argument_leak', 'mental_state_in_prompt', 'sound_word_in_prompt', 'placeholder_wording')) {
    rules.push(
      `- NO TEXT, MENTAL OR SOUND WORDS: Remove placeholder wording, argument words (proving, confirming, showing that, demonstrating, signifies, highlights, emphasizing), mental-state words, and ungrounded quoted text; replace sound words ("singing", "carols", "listening", "spectral", "sound", "wordlessly", "emits a grinding") with visible parted mouths, breath mist, or stillness. Year/relative-time appears ONLY as the system-appended Year Stamp on a Wide Establishing exterior of "${bible.openingPlace?.name || 'main place'}" with NO characters or event effects (except at most ONE short named code <=4 chars in ONE Close-Up/ECU beat, or an explicit narrated sign quote).`
    );
  }

  if (
    hasAny(
      'era_anachronism',
      'out_of_place_mismatch',
      'material_contradiction',
      'inconsistent_prop_lock',
      'unapproved_invented_prop',
      'abstract_unapproved_prop',
      'ungrounded_gag_prop',
      'missing_prop_setup',
      'curved_prop_shape'
    )
  ) {
    rules.push(
      `- ERA, MATERIALS & PROPS: Keep people in eraOfPeople and prop locks strictly appearance-only and era-accurate; never invent unlisted props/gloves/watches/hats/beards or contradict marble/stone/pristine/decayed locks; keep pretend/air props visibly empty-handed; preserve outOfPlace prop contrast.`
    );
  }

  if (
    hasAny(
      'cast_trait_contradiction',
      'missing_signature_feature',
      'wrong_entity_detail_lock',
      'wrong_view_lock',
      'pose_or_verb_in_lock',
      'organ_lock_on_hand_crop',
      'lean_mismatch'
    )
  ) {
    rules.push(
      `- CAST, CROP & VIEW LOCKS: Keep cast traits, signature features, and view (exterior/interior/detail) locks exact and pose-neutral; match Details lock to the visible crop/entity; isolate internal anatomy cutaways without leaking external animal locks; place Extreme Close-Up in foreground only, pair boots-only crops with Close-Up + bootsLock, and match leaning/structural angles.`
    );
  }

  if (
    hasAny(
      'scene_lighting_flip',
      'overcast_light_conflict',
      'lighting_in_location_lock',
      'repeated_lighting_phrase',
      'duplicate_light_word',
      'color_script_conflict',
      'palette_out_of_bounds',
      'effect_level_exceeded',
      'ungrounded_beam_on'
    )
  ) {
    rules.push(
      `- LIGHTING, PALETTE & EFFECTS: Match scene lighting and Color Script (respect Forbidden hues and Max Effect Level); never write "sun light", "firelight light", "lights light", or repeat lighting phrases; keep lighting headers concise (single clause), keep lighting out of location locks, apply declared paletteAccents to named props/vehicles, and keep beam/effect states grounded.`
    );
  }

  if (
    hasAny(
      'missing_reveal_subject',
      'missing_moment_inset',
      'missing_key_object',
      'missing_payoff_image',
      'missing_theme_motif',
      'missing_visual_proxy',
      'missing_sensory_carrier',
      'missing_verb_payoff',
      'missing_cause_or_agent',
      'missing_quantity_proxy',
      'missing_motion_cue',
      'generic_alternate_life',
      'missing_sheet_specific'
    )
  ) {
    rules.push(
      `- CONCRETE VISUAL PROOF: Depict the exact concrete subject, moment inset, payoffImage target, motif, motion cue, cause/agent, or quantity equivalent (4+ figures for "men/soldiers/thousands"; varied crowd for "world's greatest") named in Failures to fix and Beat Voiceover; phone calls show talking into phone near ear/mouth (never button-mashing); ocean scenes tread water/float (never "stands"); keep single protagonists visibly anchored on causal mechanism follow-ups.`
    );
  }

  if (hasAny('invalid_label_or_style', 'banned_style_vocabulary', 'style_tag_count')) {
    rules.push(
      `- STYLE & CAMERA LABELS: ${isCartoonOrAnimatedStyle(bible.worldStyle) ? 'Use cartoon vocabulary (squash and stretch, big expressive eyes, exaggerated poses, motion lines, bouncy stance) and eliminate out-of-style editorial words.' : 'Use vocabulary faithful to ' + bible.worldStyle + '.'} NEVER pair cameraAngle = "low-angle" with "looking/facing/gazing downward", NEVER pair "facing away" with "illuminates his face against the rear walls", and NEVER write "as the camera follows..." or inline style phrases.`
    );
  }

  if (hasAny('repetitive_action_stage', 'duplicate_action_run', 'consecutive_duplicate_state', 'chronological_order_error', 'unlisted_fixed_element')) {
    rules.push(
      `- VARIETY & CHRONOLOGY: Vary primary verb+object and pose from adjacent beats, match restraint harnesses/fixtures from fixedElements, keep opposing sides separated before meeting, and maintain strict chronological order.`
    );
  }

  rules.push(
    `- Populate updated locationId, focusId, lighting, view, castIds, visibleIds, states, actorState, showsKeyAction, showsActors, showsQuantityProxy, and imagePrompt for this beat.`
  );
  return rules.join('\n');
}

export function buildBeatRepairPrompt(params: {
  target: {
    sceneIndex: number;
    beatIndex: number;
    codes: Set<ContinuityIssueRecord["code"]>;
    messages: string[];
  };
  currRef: { scene: Scene; beat: Beat };
  prevRef: { scene: Scene; beat: Beat } | null;
  nextRef: { scene: Scene; beat: Beat } | null;
  bible: StoryBible;
  castSummary: string;
  propsSummary: string;
  locationSummary: string;
  isI2VStartFrameRepair: boolean;
  isDynamicRepairStory: boolean;
}): string {
  const {
    target,
    currRef,
    prevRef,
    nextRef,
    bible,
    castSummary,
    propsSummary,
    locationSummary,
    isI2VStartFrameRepair,
    isDynamicRepairStory,
  } = params;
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

      const targetedRules = buildTargetedRepairRules(target.codes, bible, isDynamicRepairStory);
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
${targetedRules}

FLAGGED BEATS TO REWRITE:
${targetBlock}`;
  return repairPrompt;
}
