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
- PHYSICAL-ONLY LOCATION LOCKS, FLASHBACKS & STATE-AWARE LOCKS: locations[].visualLock and sub-locks must describe the real physical place (shapes, terrain/architecture surfaces, fixed objects, real named-place character when known, keeping exact apostrophes in place names) and NEVER contain lighting or style sentences (no "aesthetic", "film", "mood", "lighting", or "sky"). NEVER create abstract UI overlays/screens/HUDs/menus as locations[] entries, NEVER use snake_case tokens ("bright_daylight"), and NEVER invent unrelated filler locations (random busker corners, unmentioned living rooms, or macro brain rooms for personal character dramas) absent from narration. When narration depicts a specific remembered flashback or incident (e.g. grandpa teaching the boys to fish at a lake, or stubbing a toe), create the matching concrete setting and flashback cast entries (e.g. "Grandpa", "Lakeside Wooden Pier") rather than repeating static bedroom shots. Set locations[].locationType to "interior" for enclosed interiors (including bedrooms, living rooms, stores) and anatomical cutaways (always "exterior" when name contains Exterior, Surface, Courtyard, Field, Street, Plaza, Porch, or Shore). When a location changes between intact and decayed/ruined states, provide BOTH intactLock and devastatedLock (plus damageSceneIndex / damageBeatIndex) using ONLY materials listed in visualLock (never mix wood vs marble/stone). ${adaptation.isMultiLocationDynamic ? `MULTI-LOCATION REQUIREMENT: This story spans multiple concepts/environments — create at least ${adaptation.targetMinDistinctLocations} distinct locations[] matching each scene's narrative focus (keeping external ocean/feeding settings separate from internal anatomical cross-sections) and assign varied locationId values across whereabouts[] and beatLedger[].` : 'SINGLE-SCENARIO & STORY-GROUNDED LOCATIONS: Keep ALL locations[] grounded strictly in the settings named or directly implied by the narration (including memory/flashback settings when narrated, vehicle exteriors + enclosed cabins, or newly opened compartments); NEVER invent unrelated parks, busker corners, piers, or living rooms absent from narration.'} In monochrome styles, do NOT use chromatic color words anywhere except declared paletteAccents[].
- YEAR RULE: NEVER create a calendar, dated paper, Date Stamp, or typography prop in props[]. A story year appears ONLY on the Year Stamp title card if enabled.
- COUNTED GROUPS & OCCASION CUES: Whenever narration names a counted group ("three <role>"), create ONE separate cast entry per member with its own lock and a distinct visual accent; for "soldiers", "men", "thousands", or general crowds, add plural group cast entries preserving style traits (e.g. "Decaying British Soldiers"). When narration names a holiday, occasion, season, or ceremony, add period-natural visual cues (candles, lanterns, evergreen sprigs, ribbons) to props[] and motifs[] without inventing historical facts.
- FIXED ELEMENTS & REAL-WORLD POSTURES (locations[].fixedElements[]): List EVERY fixed room, structural, or natural element beats may use here (e.g. restraint harnesses, control console, columns, shelves) and keep furniture colors/materials consistent between visualLock and fixedElements (never switch sofa color across scenes). Writers may NOT introduce unlisted fixtures or contradict them (e.g., if restraint harnesses exist without seats, crew stand or are strapped in — NEVER seated).
- SEPARATE MECHANISM PROPS & CHRONOLOGICAL CAUSALITY: Keep distinct controls or mechanisms separate in props[] (<Object A> and <Object B>, such as Iron Lever, Iron Gears, and Hidden Wall Compartment, MUST remain separate props when distinct with firstSceneIndex allowing prior-beat setup). Enforce strict cause-and-effect order (lever pulled to its locked stop BEFORE internal gears grind/rotate) and keep the active protagonist's hands/figure anchored across mechanism beats unless an explicit detail crop isolates hardware or an internal anatomy cutaway drops exterior cast.
- SIGNATURE FEATURES (cast[].signature[]): Give EVERY cast member 2 to 3 identity markers strictly from the cast design (<feature 1>, <feature 2>, <expression>). NEVER invent unlisted clothing or accessories (gloves, watches, hats) not stated in narration/cast design. Keep hand/sleeve traits separate from face/chest traits. NEVER put action poses in handsLock.
- GROUP ACTORS, IMPLIED AGENTS & ERA ISOLATION: Whenever narration names a group or role, include a group entity in cast[] with clear visual traits and exact firstSceneIndex matching its narrated arrival (a later-arriving force NEVER gets firstSceneIndex earlier than its arrival — use neutral local guards before arrival). For 'later time' scenes (modern analysis/researchers/searchers discovering an abandoned site), include separate later-era or searcher cast entries so eras and victims/discoverers never mix in one frame — NEVER depict a deceased historical victim standing alive in an aftermath/ending scene investigating their own fate. Whenever narration implies an agent (deployed -> arriving soldiers; firing -> gunners; rescued -> rescuers; message arrived -> receiving officer; medal awarded -> presenting officer), list them in cast[] so scenes can depict them directly.
- PERSISTENT CHARACTER STATE (stateTimeline[]): When a character suffers an injury, persistent change, or changing numeric counter (<injury, lost gear, or floating digit value>), record castId, fromSceneIndex, fromBeatIndex, condition, and visibleMarkers[] so EVERY beat in that state carries that exact marker (and never injects a later red number onto an earlier clean zero beat).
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
  return prompt;
}

export function buildMissingLocationsPrompt(params: {
  bible: StoryBible;
  missing: Array<{ id: string; name: string; isInterior: boolean; contextHint: string }>;
}): string {
  const { bible, missing } = params;
  return `Create complete Story Bible location locks for these missing story settings so beats never fall back to the wrong setting.
World Style: ${bible.worldStyle}
Palette: ${bible.colorPalette}
Rules: Describe ONLY physical place features (shapes, surfaces, fixed objects, real named-place character when known). NEVER write lighting or style/aesthetic sentences inside location locks.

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
    : isVideo
      ? `MODE: Text to Video (Standard Clip), exact clip length: ${targetClipSec}s, ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill motionAction + ambientAudio (or imagePrompt starting with "(~${targetClipSec}s clip) ") describing subject, continuous physical action, camera motion, lighting, and style ("${bible.worldStyle}"), ending with "Audio: ..." (${includeVoiceover ? `spoken voiceover + concrete ambient SFX` : `concrete ambient SFX only, no dialogue`}).${dynamicVideoCue} NEVER include ${arFlag} and NEVER use square brackets around SFX labels.`
      : `MODE: Text to Image (Slot-Compiled Still Frames), ${format === 'long' ? '16:9 widescreen' : '9:16 vertical'}.
For EVERY beat fill creative slots (subjectPlacement, physicalAction, beatCue) cleanly so the TypeScript Slot Compiler attaches locked Cast/Location Details and styleTag automatically:
- subjectPlacement: exact frame position (foreground/midground/background, left/right) and gaze or facing direction.
- physicalAction: 26 to 38 words of concrete visual action, posture, locked outfit/hair/skin specifics, exact prop/counter state, and hand/body engagement tied to this beat; when a recurring character appears in body, keep their concrete identity traits (age/gender, hair, key outfit) consistent across every beat.
- beatCue: 1 visible beat-specific detail plus light direction (plus optional imagePrompt fallback).
- shotType MUST be one of: Wide Establishing, Wide Shot, Medium Shot, Close-Up, Extreme Close-Up. Put angle ONLY in cameraAngle (lowercase).
- Set view to "exterior", "interior", or "detail", set focusId, and set lighting in plain natural English (e.g. "overcast daylight", "cool fluorescent", "warm golden", "dim ambient" — NEVER snake_case or "beat-specific").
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
- Write concrete, vivid creative slots (50 to 60 total words combined across subjectPlacement + physicalAction + beatCue, strictly >= 45 words; 38 to 48 words for detail crops) using complete grammatical subject + finite verb + object sentences, spending the word budget on exact visual specifics (skin tone, hair cut/color, garment colors/footwear, exact counter/clock digits, and spatial/light direction) rather than vague adjectives or filler. NEVER start with dangling participle + possessive fragments like "Standing at the threshold, Passenger's wild gestures...", NEVER end in a cut-off fragment or restate the previous clause. Never use placeholders ("N/A", "cast sheet"), never repeat a sentence, never write "Interior of ...", and NEVER copy 5+ consecutive words verbatim from narration (paraphrase multi-word narrated objects and actions, e.g. "giant woven doormat" instead of "oversized welcome mat").
- LOCATION & WORDING: Use "Inside <Location>" ONLY for enclosed interiors and "At <Location>" for exterior places (ALWAYS "At" when the name contains Exterior, Surface, Courtyard, Field, Street, Plaza, or Shore). Cabin/cockpit interior shots must use an interior location (never "At Lunar Surface").
- LIGHTING & PALETTE: Keep one time-of-day lighting state matching "${bible.lighting}" unless narration shifts time/setting (never overcast on interior beats). Explicitly apply declared paletteAccents colors onto the matching object or vehicle (e.g. "red blocky car", never substituting an unlisted neutral color like dark/grey). NEVER repeat lighting phrases ("<light>, <light>") or write "sun light", "lighting light", or "<X> lights light".
- STYLE VOCABULARY: ${isCartoonOrAnimatedStyle(bible.worldStyle) ? 'Use authentic cartoon vocabulary (squash and stretch, big expressive eyes, exaggerated poses, motion lines, bouncy stance) and NEVER use realistic or editorial prose.' : 'Use vocabulary authentic to ' + bible.worldStyle + ' (placed ONLY in styleTag at end, never mid-sentence inside slots like "in 1990s retro 3D style") and avoid out-of-style photoreal/editorial jargon.'}
- OBJECTS, CAST TRAITS & CHRONOLOGY: Keep every <object> faithful to its Story Bible era, material, and appearance lock; NEVER turn a pretend, mimed, air, or invisible object (such as an "air trombone" or "pretend instrument") into a real solid physical prop in the protagonist's hands — keep their hands visibly empty in a miming pose. Keep cast <feature> colors and facial hair exact (never invent an unlisted mustache, beard, or mechanical limb); never invent stone ruins inside a timber settlement; never place a prop at its destination location before its transplant/move beat (e.g., do not put a garden plant inside an underground chamber before the transplant beat); never show a beat's resolution early (such as a final confirming nod or lowered gavel while the narrator only says "starts taking bids"), never substitute an unrelated object for the beat's named subject (e.g., on "paths of flying vehicles", show actual flying vehicles, not a billboard), and align group firstSceneIndex with the first scene mentioning them or a synonym (e.g., "audience" for "Art Collectors").
- VISUAL VARIETY & CONTINUITY (NO REPEATED VISUAL OR AXIS FLIPS): Show the same object or screen from the same angle in AT MOST 2 beats across the story (switch to hand pressing a key, alarm lamp, visor reflection, side of unit, or human reaction). Never show one inanimate subject alone in more than half the beats — bring people, hands, or other objects in. Vary shotType, cameraAngle, primary action verb, and frame placement ("midground center" <= 20%, never repeat a neighbor's placement, and NEVER repeat "Medium Shot, eye-level" 3 or more beats in a row). Place every Close-Up and Extreme Close-Up in foreground (left/right/center), NEVER midground or background, and NEVER use Close-Up for wide multi-figure treks (e.g., nine hikers crossing snowdrifts requires Wide Shot). Keep a solo character's horizontal screen side and facing direction consistent across consecutive beats within the same scene (unless narration explicitly turns them or cuts over-the-shoulder). NEVER pair cameraAngle = "low-angle" with "looking downward" / "gazing downward", NEVER pair "overhead" Wide Establishing with tiny unreadable facial expressions (use eye-level/high-angle Medium Shot or broad posture instead), and NEVER pair Close-Up + "high-angle" with "looking down" during a facial or eye reaction (use "eye-level" so eyes and expression remain clearly visible; reserve "high-angle" for overhead/floor views). Match posture to prop height: keep characters standing or leaning forward at waist-high tables, counters, and potting benches rather than kneeling beside them unless inspecting floor/ground level, and never oscillate stands -> kneels -> stands across beats. Within every multi-beat scene, advance the physical action stage-by-stage chronologically instead of repeating the same standing/gazing pose; on Wide Establishing beats keep wide spatial scale (no lone foreground figure blocking an empty vista unless narration centers on a solitary arrival); and match large collective nouns ("massive coalition", "army") with numerous visible figures or wide ranks rather than tiny numbers ("Three warriors").
- ABSTRACT & AUDITORY REVEALS USE CONCRETE VISUAL MOTIFS: Depict metaphorical, auditory, or unseen beats ("mimics human speech", "echo of a vanished person", "nurtures it", "remains an unsolved mystery") with unmistakable, literal documentary visuals rather than abstract narration verbs, simile prose ("like vocal cords", "speech-like pattern", "nurtures", "ripples"), or floating clip-art symbols (NEVER draw giant translucent floating question marks or icons hovering in the sky; show real evidence such as wind-erased bootprints in snow beside an empty torn tent, or an untouched archival ledger): e.g., condensed mist rising from parted fronds toward a leaned ear, a faint mist-formed silhouette/bootprint or weathered pack glimpsed beyond fogged glass, or pouring water from a small tin and pressing damp loam firmly around roots. Never write physical contradictions ("bare hand in a thick wool mitten", "bare-skinned wool-socked feet"), and keep missing-gear scenes free of boots/gear in action and Details.
- If view is "detail" (face/eyes, hands, or boots crop), set focusId cleanly and match the crop body part (faceLock, handsLock, or bootsLock) without adding distant background gaze tails.
- FIELD ORDER & CLEAN STYLE: Always write "<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>. Details: ... <style>." Keep the style tag ONCE at the end and NEVER leak framing/tone phrases ("tight, dark, claustrophobic frame", "deep, muted tones", "The scene features distinct geometric edges, low poly 3D rendering") inside the action body before Details:. Keep one consistent primary lighting baseline per location across scenes unless narration shifts time or light source (keep glow/schematic accents localized to the device/projection rather than turning an entire exterior snowy mountain green). Preserve continuous physical state (if a character is falling, keep them mid-air rather than standing on a ledge; in zero-gravity or cosmic void scenes, keep characters drifting or floating rather than standing; keep submerged depth consistent; never restore a prop after it collapsed/transformed; once a prop is covered or hidden, keep its covered/hidden Details lock and never describe light glinting off its covered parts until uncovered; never combine "facing forward" with an "empty suit back" in one still frame; never have deceased historical victims appear alive in ending/aftermath scenes investigating their own mystery; never show fleeing victims inspecting their own abandoned tent from outside before fleeing). Never write "Close-Up", "detailed close-up shot", or "The camera frame centers on" inside the prompt body, never pair Close-Up with full-body "feet planted" or wide gathering crowds, never write "The camera observes/watches/follows/shows...", "as the camera follows...", "facing the camera", or stray "static" tokens inside slots, and avoid blank "gazing at empty air", solo empty-bench trust shots, or literal heavy stone boulders on shoulders indoors.
- HERO OBJECTS, REVEALS & PAYOFFS: Stage pre-boarding arrivals outdoors before boarding; depict any declared heroObject with all Bible features; depict declared fixedElements in their locations.
${!isVideo && req.yearStamp !== false && resolvedBatchYearTargets.length > 0 ? `- OPENING PLACE STAMP SHOTS: Every beat marked [OPENING PLACE STAMP SHOT] MUST be a Wide Establishing exterior of "${bible.openingPlace?.name || 'main place'}" (${bible.openingPlace?.visualLock || 'period features'}) with NO characters (castIds = []) and NO event actions; the system appends the title card automatically (never write title card text yourself).` : !isVideo && req.yearStamp === false ? '- YEAR STAMP OFF: Do NOT add any year title card overlay to any beat.' : ''}
- INSTITUTIONS, LAWS, PLACE CONTRAST & CLEAN SLOTS: Show "trial by jury" as a row of seated ordinary citizens facing an official's wooden bench; show "<ruler> must obey the law" with the ruler standing lower with bowed head beneath a raised written charter held overhead by officials; keep every scene locked to one location unless narration says characters moved; keep one exact numeric group count consistent across every beat of the story (e.g. if four agents sit around the table, keep four agents throughout rather than switching to three or five). On contrast beats ("Outside,", "Inside,", "Meanwhile at ..."), keep one visible link to the previous location in frame. Write complete slots stating who/what, a concrete finite verb, and an object (never placement-only or ending in "and," / "in,"), never invent cloaks/wraps over a declared tunic/dress, and never append "light" after "firelight", "daylight", "sunlight", or "moonlight".
- OCCASIONS, SIDES, PEACE, SCALE, TIME & VARIETY: Show occasion cues from Bible props/motifs on every scene naming a holiday/season/ceremony; keep opposing sides separated across locations until the narration brings them together, and depict crossing-distance songs/calls via visible parted mouths + breath mist and distant listeners turning raised faces (ZERO sound words); show visible signs for "peace"/"calm" (lowered weapons, relaxed hands, still smoke), "unarmed" (empty open hands), "shared food" (actual bread/tins/rations passing between people), and "became friends" (shared bond, never retreat); shift light/sky/mist on time phrases; never stay on the same single sitting/huddling/peering subject across >2 beats or across a scene cut; show groups of 4+ figures in crowd/army scenes; split "<item A> and <item B>" across beats and match prop state to action; keep place apostrophes verbatim (e.g. "No Man's Land").
- ORGAN ISOLATION, ANATOMY & CAUSAL PROTAGONIST ANCHORS: When narration compares an isolated organ or compares size/weight (e.g., "the tongue of a blue whale weighs as much as an elephant"), isolate ONLY that anatomical organ vs the comparison subject on the scale — NEVER show an entire external whale or full animal body; on internal anatomy cutaways/cross-sections, exclude external skin/fluke cast entries; on causal mechanism follow-ups after a single protagonist pulls/operates a lever or switch, keep that protagonist's hand/arm or watching silhouette visibly anchored beside the mechanism (NEVER vanish them cleanly mid-action); treat enclosed interiors prefixed "Inside," with an enclosed interior setting; place Extreme Close-Up in foreground (left/right/center) only, use Close-Up + bootsLock on boots-only crops (never Medium Shot), keep lighting headers to one concise clause, avoid double color modifiers, and NEVER write sound words such as "wordlessly" or "emits a grinding".
- FLASHBACK VS PRESENT ROOM, ACTIVE VERBS, CONSUMED FOOD & BLOCKY/R6 ANATOMY: When a narration sentence pairs a present reaction with a past cause ("<Character> reacted because <past action in another room>"), keep the present-reaction beat in the present room (e.g. Kitchen) and cut to the flashback room ONLY for the past-cause beats, showing the active character performing the physical verb (e.g. kicking the ball toward the shelf, NEVER a stationary ball alone on the floor for 2 beats). Depict consumed food ("eating the last slice") with an empty plate and crumbs (never an untouched full slice), keep "would have turned to <N>" as a tense near-shift/flicker (never already settled), keep floating counters strictly above the head (never on the chest), show cumulative step/progress counters accurately (e.g. "4998" -> "4999" -> "5000", never replacing an increasing pedometer readout with a remaining-steps digit like "2" or "1"), never cross-contaminate a later scene's prop color/name onto an earlier scene's object, show cartoon sweat drops for "sweating bullets" in stylized animation, and honor blocky/toy anatomy (2D decal faces do NOT have hinged moving jaws or "C-shaped mouths", and C-shaped claw hands do NOT point individual fingers).
- Match every sceneIndex and beatIndex below exactly.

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
      `- CONCRETE VISUAL PROOF: Depict the exact concrete subject, moment inset, payoffImage target, motif, motion cue, cause/agent, or quantity proxy (4+ figures for "men/soldiers/thousands"; varied crowd for "world's greatest") named in Failures to fix and Beat Voiceover; phone calls show talking into phone near ear/mouth (never button-mashing); ocean scenes tread water/float (never "stands"); keep single protagonists visibly anchored on causal mechanism follow-ups.`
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
