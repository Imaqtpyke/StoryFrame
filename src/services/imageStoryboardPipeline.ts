import {
  Beat,
  CastAgeStageLabel,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryArchetype,
  StoryBible,
  StoryBibleCastAgeStage,
  StoryBibleCastMember,
  StoryBibleCharacterStateChange,
  StoryBibleLocation,
  StoryBibleLocationStateChange,
  StoryBibleProp,
  StoryBiblePropStateChange,
  StoryBibleScenePlanEntry,
  StoryBibleWithheldSecret,
  StoryFormat,
  StoryGenerationResult,
  StyleProfile,
  VisualStyleFamily,
} from '../types';
import {
  executeGeminiSchemaCall,
  resolveGeminiModelId,
  resolveThinkingLevelForStage,
} from './geminiApi';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PlannedClipScene,
  saveGroundedCheckpoint,
} from './groundedCheckpoint';
import {
  classifyVisualStyleFamily,
  collapseConsecutiveDuplicateWords,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
  sanitizeStoryTitle,
  stripLeakedSheetTagsAndParentheticalEchoes,
  stripLeakedYearStampOverlay,
  stripLightingFromArtStyle,
  stripSolidBackdropPhrases,
  userExplicitlyRequestsSolidBackdrop,
} from './textSanitizers';
import { escapeRegExp, planNarrationClips } from './pipeline/activeHelpers';
import { buildSceneStateGraph } from './pipeline/sceneStateGraph';
import {
  buildFallbackShotPlan,
  buildShotPlanPrompt,
  computeEarliestShotPlanScenes,
  enforceShotPlanDiversity,
  parseAndValidateShotPlan,
  STORY_SHOT_PLAN_RESPONSE_SCHEMA,
  syncEyeLevelOpeningToPlannedAngle,
  type PlannedBeatShot,
  type ShotPlanBeatInput,
  type ShotPlanEntityRegistry,
  type StoryShotPlan,
} from './pipeline/shotPlanner';
import {
  ensureExactReferenceNames,
  findActiveAgeStageForCast,
  findEmptyEstablishingRunIssues,
  findExactReferenceNameIssues,
  findFlatEmotionLabelIssues,
  findMissingLocationAnchorIssues,
  findMissingNamedEntityIssues,
  findPropAndLocationStateContradictions,
  findSceneSettingMismatchIssues,
  findWithheldSpoilerIssues,
  getConciseArchetypeDirective,
  resolveBeatReferences,
} from './storyReferences';
import { hydrateAllIndexedDbStorage } from './workspaceStorage';

const ALLOWED_ARCHETYPES: ReadonlySet<StoryArchetype> = new Set([
  'what_if_speculative',
  'science_anatomy_explainer',
  'listicle_fact_shorts',
  'historical_documentary',
  'mystery_thriller',
  'character_narrative',
]);

export const YEAR_TOKEN_RE = /\b(1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))\b/i;

const YEAR_PREP_STOPWORDS = new Set([
  'IN', 'ON', 'AT', 'BY', 'OF', 'TO', 'FROM', 'FOR', 'UNTIL', 'SINCE', 'AFTER', 'BEFORE',
  'CIRCA', 'YEAR', 'THE', 'AND', 'OR', 'BUT', 'WAS', 'WERE', 'ARE', 'IS', 'AROUND', 'ABOUT',
  'BY', 'UNTIL', 'DURING', 'MID', 'EARLY', 'LATE', 'BETWEEN',
]);

const TITLE_CASE_CALENDAR_WORDS = new Set([
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Year', 'Winter', 'Spring', 'Summer', 'Autumn', 'Fall', 'Century', 'Decade', 'Era', 'Mid', 'Early', 'Late',
]);

export function extractExplicitYearStamp(text: string): string | undefined {
  if (!text) return undefined;
  const re = new RegExp(YEAR_TOKEN_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const before = text.slice(Math.max(0, match.index - 28), match.index);
    // Ignore product/model/document/identifier numbers like "IBM 1401", "Model 1900", "Patent 1889", "Room 1892", "Ledger 1455", "Canon 1488", "Bell 1466"
    if (
      /\b(?:model|series|type|mark|mk|version|ver|no\.?|number|num|code|unit|patent|room|suite|apt|apartment|platform|gate|track|pier|berth|dock|bay|ward|cell|vault|cellar|cistern|crypt|tomb|locker|box|case|file|claim|order|badge|route|highway|hwy|flight|train|bus|car|ship|hull|engine|locomotive|lot|plot|sector|zone|district|section|chapter|clause|article|page|line|item|part|batch|serial|ref|id|ext|port|channel|station|depot|hangar|building|bldg|tower|floor|level|deck|cabin|ledger|canon|bell|scroll|chart|map|tome|book|vol|volume|folio|codex|tablet|statue|monument|arch|bridge|quay|hatch|crate|pallet|parcel|bundle|tag|stamp|seal|key|ticket|pass|permit|license|deed|charter|writ|bill|act|statute|treaty|kiln|barrel|sluice|mill|forge|foundry|furnace|vat|cask|drum|keg|tank|weir|dam|canal|dike|levee|wharf|jetty|barn|shed|hut|shack|storehouse|warehouse|granary|stable|tram|booth|row|flat|tape|bench|shelf|node|module|terminal|pod|relay|drone|server|panel|console|beacon|airlock|shaft|tunnel|bunker|capsule|probe|shuttle)\s+$/i.test(
        before
      )
    ) {
      continue;
    }
    const brandPrefix = before.match(/\b([A-Z]{2,6})\s+$/);
    if (brandPrefix && !YEAR_PREP_STOPWORDS.has(brandPrefix[1])) {
      continue;
    }
    const titleBrandPrefix = before.match(/\b(?:a|an|the|her|his|their|my|this|that)\s+([A-Z][a-zA-Z0-9-]{1,16})\s+$/i);
    if (titleBrandPrefix && /^[A-Z]/.test(titleBrandPrefix[1]) && !TITLE_CASE_CALENDAR_WORDS.has(titleBrandPrefix[1])) {
      continue;
    }
    return match[1].replace(/\s+/g, ' ').trim();
  }
  return undefined;
}

export interface SubtitleStyleSpec {
  styleLine: string;
  imageDirective: (text: string) => string;
  videoMotionDirective: (text: string) => string;
}

export function buildSubtitleStyleSpec(
  platform: string | undefined,
  aspectFlag: '--ar 9:16' | '--ar 16:9'
): SubtitleStyleSpec {
  const isVertical = aspectFlag === '--ar 9:16';
  const plat = (platform || '').trim();
  const baseStyle = isVertical
    ? 'bold clean white geometric sans-serif font, medium-large readable size, crisp black outline and soft drop shadow, centered in the lower-middle safe zone above the bottom app UI bar'
    : 'clean medium white geometric sans-serif font, subtle black outline and soft translucent dark bottom bar shadow, centered horizontally along the lower bottom third';
  const formatText = (t: string) => {
    let cleaned = t.trim().replace(/\s+/g, ' ').replace(/"/g, "'");
    // Strip wrapping outer quotes when the entire line is quoted
    cleaned = cleaned.replace(/^'+([^']+)'+([.,!?;:]*)$/, '$1$2');
    // Count non-contraction single quotes so word-internal apostrophes (e.g. Arthur's) stay intact
    const nonContractionQuotes =
      cleaned.match(/(?:^|[\s,;:.!?—–])'|'(?=$|[\s,;:.!?—–])/g) || [];
    if (nonContractionQuotes.length % 2 === 1) {
      if (/^'+[A-Za-z0-9]/.test(cleaned) && !/'[.,!?;:]*$/.test(cleaned)) {
        cleaned = cleaned.replace(/^'+/, '');
      } else if (/'[.,!?;:]*$/.test(cleaned) && !/^'+/.test(cleaned)) {
        cleaned = cleaned.replace(/'([.,!?;:]*)$/, '$1');
      }
    }
    return cleaned.trim();
  };
  return {
    styleLine: plat ? `${baseStyle} (${plat} ${isVertical ? '9:16' : '16:9'})` : baseStyle,
    imageDirective: (text: string) =>
      `Embedded subtitle overlay reading "${formatText(text)}" in ${baseStyle}.`,
    videoMotionDirective: (text: string) =>
      `Keep the embedded subtitle "${formatText(text)}" sharp, legible, and completely stationary in the exact same position, font, and size throughout the clip.`,
  };
}

export const COMPACT_BIBLE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    storySummary: { type: 'STRING' },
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
    },
    artStyle: { type: 'STRING' },
    styleTag: { type: 'STRING' },
    colorPalette: { type: 'STRING' },
    lighting: { type: 'STRING' },
    era: { type: 'STRING' },
    setting: { type: 'STRING' },
    worldStyle: { type: 'STRING' },
    yearStampTypography: {
      type: 'OBJECT',
      properties: {
        fontStyle: { type: 'STRING' },
        color: { type: 'STRING' },
        plate: { type: 'STRING' },
      },
      required: ['fontStyle', 'color', 'plate'],
    },
    cast: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          role: { type: 'STRING' },
          visualLock: { type: 'STRING' },
          shortLock: { type: 'STRING' },
          firstSceneIndex: { type: 'INTEGER' },
          ageStages: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                stage: { type: 'STRING', enum: ['infant', 'child', 'young', 'adult', 'elder'] },
                fromSceneIndex: { type: 'INTEGER' },
                untilSceneIndex: { type: 'INTEGER' },
                visualLock: { type: 'STRING' },
                shortLock: { type: 'STRING' },
              },
              required: ['stage', 'fromSceneIndex', 'visualLock'],
            },
          },
        },
        required: ['id', 'name', 'role', 'visualLock', 'shortLock', 'firstSceneIndex'],
      },
    },
    locations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          locationType: { type: 'STRING', enum: ['interior', 'exterior'] },
          visualLock: { type: 'STRING' },
          shortLock: { type: 'STRING' },
          moodTag: { type: 'STRING' },
          keyLightDirection: { type: 'STRING' },
          fixedElements: { type: 'ARRAY', items: { type: 'STRING' } },
          firstSceneIndex: { type: 'INTEGER' },
        },
        required: ['id', 'name', 'locationType', 'visualLock', 'shortLock', 'firstSceneIndex'],
      },
    },
    props: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          shortLock: { type: 'STRING' },
          firstSceneIndex: { type: 'INTEGER' },
        },
        required: ['id', 'name', 'shortLock', 'firstSceneIndex'],
      },
    },
    stateChanges: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          castId: { type: 'STRING' },
          fromSceneIndex: { type: 'INTEGER' },
          untilSceneIndex: { type: 'INTEGER' },
          visibleChange: { type: 'STRING' },
        },
        required: ['castId', 'fromSceneIndex', 'visibleChange'],
      },
    },
    propStates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          propId: { type: 'STRING' },
          fromSceneIndex: { type: 'INTEGER' },
          untilSceneIndex: { type: 'INTEGER' },
          state: { type: 'STRING' },
        },
        required: ['propId', 'fromSceneIndex', 'state'],
      },
    },
    locationStates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          locationId: { type: 'STRING' },
          fromSceneIndex: { type: 'INTEGER' },
          untilSceneIndex: { type: 'INTEGER' },
          state: { type: 'STRING' },
        },
        required: ['locationId', 'fromSceneIndex', 'state'],
      },
    },
    withheldSecrets: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          secret: { type: 'STRING' },
          revealSceneIndex: { type: 'INTEGER' },
        },
        required: ['secret', 'revealSceneIndex'],
      },
    },
    scenePlan: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          locationId: { type: 'STRING' },
          timeOfDay: { type: 'STRING' },
          lightingMood: { type: 'STRING' },
        },
        required: ['sceneIndex', 'locationId'],
      },
    },
    events: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    forbidden: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: [
    'title',
    'archetype',
    'artStyle',
    'colorPalette',
    'lighting',
    'era',
    'setting',
    'worldStyle',
    'cast',
    'locations',
  ],
};

export const DIRECT_BATCH_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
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
                  enum: [
                    'Eye-Level',
                    'Low-Angle',
                    'High-Angle',
                    'Overhead',
                    'Over-the-Shoulder',
                    'Dutch Angle',
                    "Bird's-Eye",
                    "Worm's-Eye",
                  ],
                },
                locationId: { type: 'STRING' },
                castIds: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                },
                yearStamp: { type: 'STRING' },
                visualFocus: { type: 'STRING' },
                imagePrompt: { type: 'STRING' },
              },
              required: ['beatIndex', 'shotType', 'locationId', 'visualFocus', 'imagePrompt'],
            },
          },
        },
        required: ['sceneIndex', 'beats'],
      },
    },
  },
  required: ['scenes'],
};

export interface RawBible {
  title?: string;
  storySummary?: string;
  archetype?: string;
  artStyle?: string;
  styleTag?: string;
  colorPalette?: string;
  lighting?: string;
  era?: string;
  setting?: string;
  worldStyle?: string;
  yearStampTypography?: { fontStyle?: string; color?: string; plate?: string };
  cast?: Array<{
    id?: string;
    name?: string;
    role?: string;
    visualLock?: string;
    shortLock?: string;
    firstSceneIndex?: number;
    ageStages?: Array<{
      stage?: string;
      fromSceneIndex?: number;
      untilSceneIndex?: number;
      visualLock?: string;
      shortLock?: string;
    }>;
  }>;
  locations?: Array<{
    id?: string;
    name?: string;
    locationType?: string;
    visualLock?: string;
    shortLock?: string;
    moodTag?: string;
    keyLightDirection?: string;
    fixedElements?: string[];
    firstSceneIndex?: number;
  }>;
  props?: Array<{
    id?: string;
    name?: string;
    shortLock?: string;
    firstSceneIndex?: number;
  }>;
  stateChanges?: Array<{
    castId?: string;
    fromSceneIndex?: number;
    untilSceneIndex?: number;
    visibleChange?: string;
  }>;
  propStates?: Array<{
    propId?: string;
    fromSceneIndex?: number;
    untilSceneIndex?: number;
    state?: string;
  }>;
  locationStates?: Array<{
    locationId?: string;
    fromSceneIndex?: number;
    untilSceneIndex?: number;
    state?: string;
  }>;
  withheldSecrets?: Array<{
    secret?: string;
    revealSceneIndex?: number;
  }>;
  scenePlan?: Array<{
    sceneIndex?: number;
    locationId?: string;
    timeOfDay?: string;
    lightingMood?: string;
  }>;
  events?: string[];
  forbidden?: string[];
}

interface RawBatch {
  scenes?: Array<{
    sceneIndex?: number;
    beats?: Array<{
      beatIndex?: number;
      shotType?: string;
      cameraAngle?: string;
      locationId?: string;
      castIds?: string[];
      yearStamp?: string;
      visualFocus?: string;
      imagePrompt?: string;
    }>;
  }>;
}

export function cleanText(val: unknown, fallback = ''): string {
  const s = typeof val === 'string' ? normalizeUnicodeAndDashes(val).trim() : '';
  return s || fallback;
}

function slugId(raw: string, prefix: string, index: number): string {
  const cleaned = (raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || `${prefix}_${index + 1}`;
}

function inferLocationTypeSimple(name: string, lock: string, explicit?: string): 'interior' | 'exterior' {
  if (explicit === 'interior' || explicit === 'exterior') return explicit;
  const text = `${name} ${lock}`.toLowerCase();
  if (
    /\b(interior|inside|room|hall|library|kitchen|bedroom|office|attic|basement|cellar|lab|laboratory|corridor|cabin|shop|store|cathedral|museum|studio|archive|cockpit|bridge|vault|chamber|tomb|tunnel|cave)\b/.test(
      text
    )
  ) {
    return 'interior';
  }
  return 'exterior';
}

export function deduplicateSentences(text: string): string {
  const parts = text
    .split(/(?<=[.!?])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(part);
  }
  return kept.join(' ').trim();
}

const ALWAYS_STRIP_BUZZWORDS_RE =
  /\b(?:8k|4k|uhd|hdr|masterpiece|best\s+quality|top\s+quality|high\s+quality|ultra[- ]?detailed|hyper[- ]?detailed|insanely\s+detailed|extremely\s+detailed|intricately\s+detailed|trending\s+on\s+artstation|award[- ]?winning|unreal\s+engine(?:\s*5)?|octane\s+render)\b/gi;

const NON_PHOTOREAL_BUZZWORDS_RE =
  /\b(?:hyper[- ]?realistic|ultra[- ]?realistic|photo[- ]?realistic)\b/gi;

export function cleanStyleDescription(raw: string): string {
  let s = cleanText(raw);
  if (!s) return '';
  s = s
    .replace(/\bps\s*1\b/gi, 'PS1')
    .replace(/\bps\s*2\b/gi, 'PS2')
    .replace(/\blow\s+poly\b/gi, 'low-poly')
    .replace(/\bcel\s+shaded\b/gi, 'cel-shaded')
    .replace(/\bstop\s+motion\b/gi, 'stop-motion')
    .replace(/\b3\s*d\b/gi, '3D')
    .replace(/\b2\s*d\b/gi, '2D');
  // Normalize casual "low-poly retro like PS1" -> "PS1 retro low-poly 3D"
  if (/\blow-poly\b/i.test(s) && /\bretro\b/i.test(s) && /\blike\s+PS1\b/i.test(s)) {
    s = s.replace(/\blow-poly\s+retro\s+like\s+PS1\b/gi, 'PS1 retro low-poly 3D');
  } else {
    s = s.replace(/\blike\s+PS1\b/gi, 'PS1-inspired');
  }
  // Collapse repeated trailing style nouns like "pixelated graphics PS1-inspired graphics" -> "pixelated PS1-inspired graphics"
  s = s.replace(/\b(graphics|style|aesthetic|visuals|rendering|animation)\b(?=[\s,]+.+\b\1\b)/gi, '');
  return s
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function stripPromptBuzzwords(prompt: string, styleFamily?: VisualStyleFamily): string {
  if (!prompt) return '';
  let out = prompt.replace(ALWAYS_STRIP_BUZZWORDS_RE, '');
  if (styleFamily !== 'photoreal') {
    out = out.replace(NON_PHOTOREAL_BUZZWORDS_RE, '');
  }
  return out
    .replace(/\s+,\s*/g, ', ')
    .replace(/,\s*,+/g, ',')
    .replace(/\(\s*,?\s*\)/g, '')
    .replace(/([.:;])\s*,+/g, '$1 ')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s]+/, '')
    .trim();
}

function mentionedInOpening(name: string, openingLow: string): boolean {
  if (!openingLow || !name) return false;
  const fullLow = name.trim().toLowerCase();
  if (fullLow.length < 4) return false;
  if (new RegExp(`\\b${escapeRegExp(fullLow)}(?=$|[\\s.,;:!?)'"])`, 'i').test(openingLow)) {
    return true;
  }
  const stripped = fullLow
    .replace(/^(?:the|open|vast|remote|deep|small|tiny|abandoned|dense|ancient|dark|frozen|wooden|cramped|main|outer)\s+/g, '')
    .trim();
  if (stripped !== fullLow && stripped.length >= 6) {
    return new RegExp(`\\b${escapeRegExp(stripped)}(?=$|[\\s.,;:!?)'"])`, 'i').test(openingLow);
  }
  return false;
}

function findEarliestMentionScene(
  name: string,
  sceneTextsLow: string[],
  fallbackOpeningLow: string
): number | undefined {
  if (sceneTextsLow.length > 0) {
    for (let i = 0; i < sceneTextsLow.length; i++) {
      if (mentionedInOpening(name, sceneTextsLow[i])) return i + 1;
    }
    return undefined;
  }
  return mentionedInOpening(name, fallbackOpeningLow) ? 1 : undefined;
}

export function normalizeCompactBible(
  raw: RawBible,
  req: GenerateStoryRequest,
  openingSceneText?: string,
  allSceneTexts?: string[],
  allowSolidBackdrop = false
): { bible: StoryBible; styleProfile: StyleProfile; title: string; archetype: StoryArchetype } {
  const openingLow = (openingSceneText || '').toLowerCase();
  const sceneTextsLow = Array.isArray(allSceneTexts)
    ? allSceneTexts.map((t) => (t || '').toLowerCase())
    : [];
  const requestedStyle = cleanStyleDescription(req.characterStyle || '');
  const rawArtStyle = requestedStyle || cleanStyleDescription(raw.artStyle || '') || 'Cinematic editorial illustration';
  const lightingFreeArtStyle = stripLightingFromArtStyle(rawArtStyle) || rawArtStyle;
  const artStyle = stripSolidBackdropPhrases(lightingFreeArtStyle, allowSolidBackdrop) || lightingFreeArtStyle;
  const styleFamily: VisualStyleFamily = classifyVisualStyleFamily(artStyle);
  const rawStyleTag = cleanText(raw.styleTag, artStyle).slice(0, 80);
  const lightingFreeStyleTag = stripLightingFromArtStyle(rawStyleTag) || artStyle;
  const styleTag = (stripSolidBackdropPhrases(lightingFreeStyleTag, allowSolidBackdrop) || lightingFreeStyleTag).slice(0, 80);
  const colorPalette = cleanText(raw.colorPalette, 'Balanced natural tones with subtle warm highlights');
  const lighting = cleanText(raw.lighting, 'Directional natural light with soft atmospheric shadows');
  const era = cleanText(raw.era, 'Contemporary');
  const setting = cleanText(raw.setting, 'Grounded story setting');
  const worldStyle = cleanText(raw.worldStyle, artStyle);

  const rawArchetype = cleanText(raw.archetype) as StoryArchetype;
  const archetype: StoryArchetype = ALLOWED_ARCHETYPES.has(rawArchetype)
    ? rawArchetype
    : 'character_narrative';

  const sanitizeFirstScene = (val: unknown): number | undefined => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
    const rounded = Math.round(val);
    return rounded >= 1 ? rounded : undefined;
  };

  const deriveShortLock = (fullLock: string, fallback: string): string => {
    const cleaned = cleanText(fullLock, fallback);
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length <= 12) return cleaned;
    return `${words.slice(0, 12).join(' ').replace(/[.,;:]+$/, '')}`;
  };

  const dedupeAdjacentWords = (s: string): string =>
    s.replace(/\b([A-Za-z0-9]+)(?:\s+\1)+\b/gi, '$1').replace(/\s{2,}/g, ' ').trim();

  const ALLOWED_AGE_STAGES: ReadonlySet<CastAgeStageLabel> = new Set([
    'infant',
    'child',
    'young',
    'adult',
    'elder',
  ]);

  const cast: StoryBibleCastMember[] = (Array.isArray(raw.cast) ? raw.cast : [])
    .filter((c) => c && (c.name || c.visualLock))
    .map((c, idx) => {
      const rawName = dedupeAdjacentWords(cleanText(c.name, `Character ${idx + 1}`));
      const name = rawName.replace(/\s+(?:1\d{3}|20\d{2})$/, '').trim() || rawName;
      const normalizeAgeShorthand = (s: string) => s.replace(/\b(\d{1,2})\s?yo\b/gi, '$1-year-old');
      const visualLock = normalizeAgeShorthand(cleanText(c.visualLock, name));
      const shortLock = normalizeAgeShorthand(cleanText(c.shortLock) || deriveShortLock(visualLock, name));
      const rawFirstScene = sanitizeFirstScene(c.firstSceneIndex);
      const earliestMention = findEarliestMentionScene(name, sceneTextsLow, openingLow);
      const firstSceneIndex =
        rawFirstScene && earliestMention && earliestMention < rawFirstScene
          ? earliestMention
          : rawFirstScene;
      const ageStages: StoryBibleCastAgeStage[] = (Array.isArray(c.ageStages) ? c.ageStages : [])
        .map((st): StoryBibleCastAgeStage | null => {
          const stageRaw = cleanText(st?.stage).toLowerCase() as CastAgeStageLabel;
          const fromSceneIndex = sanitizeFirstScene(st?.fromSceneIndex);
          const untilSceneIndex = sanitizeFirstScene(st?.untilSceneIndex);
          const stageVisualLock = normalizeAgeShorthand(cleanText(st?.visualLock));
          if (!ALLOWED_AGE_STAGES.has(stageRaw) || !fromSceneIndex || !stageVisualLock) {
            return null;
          }
          const stageShortLock = normalizeAgeShorthand(
            cleanText(st?.shortLock) || deriveShortLock(stageVisualLock, `${stageRaw} ${name}`)
          );
          return {
            stage: stageRaw,
            fromSceneIndex,
            ...(untilSceneIndex && untilSceneIndex >= fromSceneIndex ? { untilSceneIndex } : {}),
            visualLock: stageVisualLock,
            shortLock: stageShortLock,
          };
        })
        .filter((x): x is StoryBibleCastAgeStage => x !== null)
        .sort((a, b) => a.fromSceneIndex - b.fromSceneIndex);
      return {
        id: slugId(c.id || name, 'char', idx),
        name,
        role: cleanText(c.role, 'Character'),
        visualLock,
        shortLock,
        ...(firstSceneIndex ? { firstSceneIndex } : {}),
        ...(ageStages.length > 0 ? { ageStages } : {}),
      };
    });

  const stripWindowlessConflict = (text: string, light: string): string => {
    if (!/\bwindow\b/i.test(light) || /\bwindowless\b/i.test(light)) return text;
    return text
      .replace(/,?\s*\bwindowless\b,?/gi, (m) => (m.startsWith(',') && m.endsWith(',') ? ',' : ''))
      .replace(/,\s*,+/g, ',')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  const locations: StoryBibleLocation[] = (Array.isArray(raw.locations) ? raw.locations : [])
    .filter((l) => l && (l.name || l.visualLock))
    .map((l, idx) => {
      const name = dedupeAdjacentWords(cleanText(l.name, `Location ${idx + 1}`));
      const keyLight = cleanText(l.keyLightDirection).split(';')[0].trim();
      const baseMood = cleanText(l.moodTag).split(';')[0].trim();
      // Store pure directional light without gluing "; mysterious" / "; claustrophobic" mood suffixes
      const moodTag = keyLight || baseMood || lighting;
      const rawVisualLock = stripWindowlessConflict(cleanText(l.visualLock, name), moodTag);
      const rawShortLock = stripWindowlessConflict(
        cleanText(l.shortLock) || deriveShortLock(rawVisualLock, name),
        moodTag
      );
      const locationType = inferLocationTypeSimple(name, rawVisualLock, l.locationType);
      const visualLock =
        locationType === 'exterior'
          ? stripSolidBackdropPhrases(rawVisualLock, allowSolidBackdrop) || rawVisualLock
          : rawVisualLock;
      const shortLock =
        locationType === 'exterior'
          ? stripSolidBackdropPhrases(rawShortLock, allowSolidBackdrop) || rawShortLock
          : rawShortLock;
      const rawFirstScene = sanitizeFirstScene(l.firstSceneIndex);
      const earliestMention = findEarliestMentionScene(name, sceneTextsLow, openingLow);
      const firstSceneIndex =
        rawFirstScene && earliestMention && earliestMention < rawFirstScene
          ? earliestMention
          : rawFirstScene;
      const fixedElements = (Array.isArray(l.fixedElements) ? l.fixedElements : [])
        .map((el) => {
          const cleaned = cleanText(el);
          return locationType === 'exterior'
            ? stripSolidBackdropPhrases(cleaned, allowSolidBackdrop)
            : cleaned;
        })
        .filter(Boolean)
        .slice(0, 3);
      return {
        id: slugId(l.id || name, 'loc', idx),
        name,
        locationType,
        visualLock,
        exteriorLock: locationType === 'exterior' ? shortLock : undefined,
        interiorLock: locationType === 'interior' ? shortLock : undefined,
        moodTag,
        ...(fixedElements.length > 0 ? { fixedElements } : {}),
        ...(firstSceneIndex ? { firstSceneIndex } : {}),
      };
    });

  if (locations.length === 0) {
    locations.push({
      id: 'loc_main',
      name: setting,
      locationType: inferLocationTypeSimple(setting, worldStyle),
      visualLock: `${setting}, ${lighting}`,
      moodTag: lighting,
      firstSceneIndex: 1,
    });
  }

  const normalizeEntityWords = (s: string): string =>
    s.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  const PORTABLE_PROP_NOUNS = new Set([
    'bell', 'scroll', 'key', 'lantern', 'poster', 'book', 'cup', 'mug', 'bottle',
    'flask', 'letter', 'map', 'note', 'paper', 'pen', 'quill', 'sword', 'knife',
    'dagger', 'gun', 'rifle', 'pistol', 'axe', 'hammer', 'wrench', 'tool', 'bag',
    'satchel', 'box', 'crate', 'barrel', 'basket', 'jar', 'pot', 'pan', 'bowl',
    'plate', 'spoon', 'fork', 'ring', 'coin', 'watch', 'clock', 'compass', 'rope',
    'chain', 'flag', 'banner', 'sign', 'flute', 'drum', 'violin', 'harp', 'horn',
    'trumpet', 'torch', 'candle', 'lamp', 'radio', 'phone', 'camera', 'lens',
    'glasses', 'hat', 'cap', 'helmet', 'mask', 'coat', 'cloak', 'glove', 'boot',
    'shoe', 'bread', 'apple', 'meat', 'food', 'potion', 'vial', 'syringe', 'ticket',
    'badge', 'passport', 'id', 'card', 'folder', 'file', 'photo', 'picture',
    'painting', 'mirror', 'comb', 'brush', 'wheel', 'oar', 'paddle', 'net',
  ]);
  const STRUCTURAL_LOCATION_NOUNS = new Set([
    'stage', 'platform', 'scaffold', 'balcony', 'tower', 'bridge', 'gate', 'arch',
    'courtyard', 'square', 'plaza', 'hall', 'chapel', 'church', 'cathedral', 'temple',
    'barn', 'shed', 'cabin', 'cottage', 'house', 'hut', 'shack', 'wall', 'fence',
    'pier', 'dock', 'wharf', 'alley', 'street', 'road', 'path', 'corridor', 'room',
    'chamber', 'cell', 'vault', 'crypt', 'tomb', 'basement', 'cellar', 'attic',
    'roof', 'rooftop', 'staircase', 'stairs', 'porch', 'veranda', 'deck', 'stand',
    'booth', 'stall', 'fountain', 'well', 'monument', 'shrine', 'gazebo', 'pavilion',
    'gallery', 'lobby', 'foyer', 'nave', 'altar', 'pulpit', 'arena', 'stadium',
    'theater', 'theatre', 'office', 'kitchen', 'bedroom', 'library',
  ]);
  const locNormNames = new Set(locations.map((l) => normalizeEntityWords(l.name)).filter(Boolean));
  const locTrailingNouns = new Set(
    locations
      .map((l) => {
        const toks = normalizeEntityWords(l.name).split(' ').filter(Boolean);
        return toks.length > 0 ? toks[toks.length - 1] : '';
      })
      .filter((tok) => tok && STRUCTURAL_LOCATION_NOUNS.has(tok))
  );
  const isRedundantStructureProp = (propName: string): boolean => {
    const norm = normalizeEntityWords(propName);
    if (!norm) return false;
    if (locNormNames.has(norm)) return true;
    const toks = norm.split(' ').filter(Boolean);
    const head = toks[toks.length - 1] || '';
    if (!head || PORTABLE_PROP_NOUNS.has(head)) return false;
    if (locTrailingNouns.has(head)) return true;
    // Any prop whose full normalized name appears as a whole-word phrase inside a
    // Location Continuity Sheet name (e.g. "Gallows" inside "Town Square Gallows",
    // "Bridge" inside "Stone Bridge") is a built-in structure of that location.
    const phraseRx = new RegExp(`\\b${escapeRegExp(norm)}\\b`, 'i');
    return locations.some((l) => phraseRx.test(normalizeEntityWords(l.name)));
  };

  const props: StoryBibleProp[] = (Array.isArray(raw.props) ? raw.props : [])
    .filter((p) => p && (p.name || p.shortLock))
    .map((p, idx) => {
      const name = dedupeAdjacentWords(cleanText(p.name, `Prop ${idx + 1}`));
      const firstSceneIndex = sanitizeFirstScene(p.firstSceneIndex);
      return {
        id: slugId(p.id || name, 'prop', idx),
        name,
        shortLock: cleanText(p.shortLock, name),
        ...(firstSceneIndex ? { firstSceneIndex } : {}),
      };
    })
    .filter((p) => !isRedundantStructureProp(p.name));

  const yearStampTypography = {
    fontStyle: cleanText(raw.yearStampTypography?.fontStyle, 'clean bold geometric serif'),
    color: cleanText(raw.yearStampTypography?.color, 'crisp warm ivory'),
    plate: cleanText(raw.yearStampTypography?.plate, 'subtle translucent dark band in upper third'),
  };

  const title = sanitizeStoryTitle(typeof raw.title === 'string' ? raw.title : undefined, req.story);
  const styleProfile: StyleProfile = {
    artStyle,
    styleTag,
    colorPalette,
    lighting,
    era,
    setting,
    eraAndSetting: `${era} - ${setting}`,
    styleFamily,
  };

  const castIds = new Set(cast.map((c) => c.id));
  const stateTimeline: StoryBibleCharacterStateChange[] = (Array.isArray(raw.stateChanges) ? raw.stateChanges : [])
    .map((sc) => {
      const visibleChange = cleanText(sc?.visibleChange);
      const fromSceneIndex = sanitizeFirstScene(sc?.fromSceneIndex);
      const untilSceneIndex = sanitizeFirstScene(sc?.untilSceneIndex);
      const normalizedCastId = slugId(cleanText(sc?.castId), 'char', 0);
      if (
        !visibleChange ||
        !fromSceneIndex ||
        /\b(?:transitioning\s+(?:out|to|into|from)|age\s+transition|exits?\s+(?:the\s+)?story|leaves?\s+(?:the\s+)?story|appears?\s+later|replaced\s+by|no\s+longer\s+appears?)\b/i.test(
          visibleChange
        )
      ) {
        return null;
      }
      const matchedCastId = castIds.has(normalizedCastId)
        ? normalizedCastId
        : cast.find((c) => c.name.toLowerCase() === cleanText(sc?.castId).toLowerCase())?.id;
      if (!matchedCastId) return null;
      return {
        castId: matchedCastId,
        fromSceneIndex,
        ...(untilSceneIndex && untilSceneIndex >= fromSceneIndex ? { untilSceneIndex } : {}),
        condition: visibleChange,
        visibleMarkers: [visibleChange],
      };
    })
    .filter((x): x is StoryBibleCharacterStateChange => x !== null);

  const propIds = new Set(props.map((p) => p.id));
  const propStates: StoryBiblePropStateChange[] = (Array.isArray(raw.propStates) ? raw.propStates : [])
    .map((ps) => {
      const state = cleanText(ps?.state);
      const fromSceneIndex = sanitizeFirstScene(ps?.fromSceneIndex);
      const untilSceneIndex = sanitizeFirstScene(ps?.untilSceneIndex);
      const rawPropId = cleanText(ps?.propId);
      const slugged = slugId(rawPropId, 'prop', 0);
      if (!state || !fromSceneIndex || !rawPropId) return null;
      const matchedPropId = propIds.has(slugged)
        ? slugged
        : props.find((p) => p.name.toLowerCase() === rawPropId.toLowerCase())?.id;
      if (!matchedPropId) return null;
      return {
        propId: matchedPropId,
        fromSceneIndex,
        ...(untilSceneIndex && untilSceneIndex >= fromSceneIndex ? { untilSceneIndex } : {}),
        state,
      };
    })
    .filter((x): x is StoryBiblePropStateChange => x !== null);

  const locIds = new Set(locations.map((l) => l.id));
  const locationStates: StoryBibleLocationStateChange[] = (
    Array.isArray(raw.locationStates) ? raw.locationStates : []
  )
    .map((ls) => {
      const state = cleanText(ls?.state);
      const fromSceneIndex = sanitizeFirstScene(ls?.fromSceneIndex);
      const untilSceneIndex = sanitizeFirstScene(ls?.untilSceneIndex);
      const rawLocId = cleanText(ls?.locationId);
      const slugged = slugId(rawLocId, 'loc', 0);
      if (!state || !fromSceneIndex || !rawLocId) return null;
      const matchedLocId = locIds.has(slugged)
        ? slugged
        : locations.find((l) => l.name.toLowerCase() === rawLocId.toLowerCase())?.id;
      if (!matchedLocId) return null;
      return {
        locationId: matchedLocId,
        fromSceneIndex,
        ...(untilSceneIndex && untilSceneIndex >= fromSceneIndex ? { untilSceneIndex } : {}),
        state,
      };
    })
    .filter((x): x is StoryBibleLocationStateChange => x !== null);

  const withheldSecrets: StoryBibleWithheldSecret[] = (
    Array.isArray(raw.withheldSecrets) ? raw.withheldSecrets : []
  )
    .map((ws) => {
      const secret = cleanText(ws?.secret);
      const revealSceneIndex = sanitizeFirstScene(ws?.revealSceneIndex);
      if (!secret || !revealSceneIndex || revealSceneIndex < 2) return null;
      return { secret, revealSceneIndex };
    })
    .filter((x): x is StoryBibleWithheldSecret => x !== null);

  const seenPlanScenes = new Set<number>();
  const scenePlan: StoryBibleScenePlanEntry[] = (Array.isArray(raw.scenePlan) ? raw.scenePlan : [])
    .map((sp): StoryBibleScenePlanEntry | null => {
      const sceneIndex = sanitizeFirstScene(sp?.sceneIndex);
      const rawLocId = cleanText(sp?.locationId);
      if (!sceneIndex || !rawLocId || seenPlanScenes.has(sceneIndex)) return null;
      const slugged = slugId(rawLocId, 'loc', 0);
      const matchedLocId = locIds.has(slugged)
        ? slugged
        : locations.find((l) => l.name.toLowerCase() === rawLocId.toLowerCase())?.id;
      if (!matchedLocId) return null;
      seenPlanScenes.add(sceneIndex);
      const timeOfDay = cleanText(sp?.timeOfDay);
      const lightingMood = cleanText(sp?.lightingMood);
      return {
        sceneIndex,
        locationId: matchedLocId,
        ...(timeOfDay ? { timeOfDay } : {}),
        ...(lightingMood ? { lightingMood } : {}),
      };
    })
    .filter((x): x is StoryBibleScenePlanEntry => x !== null)
    .sort((a, b) => a.sceneIndex - b.sceneIndex);

  const storySummary = cleanText(raw.storySummary);

  const bible: StoryBible = {
    storyGist: storySummary || title,
    cast,
    locations,
    props,
    ...(stateTimeline.length > 0 ? { stateTimeline } : {}),
    ...(propStates.length > 0 ? { propStates } : {}),
    ...(locationStates.length > 0 ? { locationStates } : {}),
    ...(scenePlan.length > 0 ? { scenePlan } : {}),
    events: Array.isArray(raw.events) ? raw.events.map((e) => cleanText(e)).filter(Boolean) : [],
    withheld: withheldSecrets.map((w) => w.secret),
    ...(withheldSecrets.length > 0 ? { withheldSecrets } : {}),
    forbidden: Array.isArray(raw.forbidden) ? raw.forbidden.map((f) => cleanText(f)).filter(Boolean) : [],
    worldStyle,
    styleTag,
    colorPalette,
    lighting,
    era,
    styleFamily,
    yearStampTypography,
    archetype,
    assumptions: [],
  };

  return { bible, styleProfile, title, archetype };
}

export function buildCompactBiblePrompt(
  req: GenerateStoryRequest,
  plannedScenes: PlannedClipScene[],
  authorNotes?: string
): string {
  const sceneLines = plannedScenes
    .map((sc) => `Scene ${sc.index}: ${sc.narratorLine}`)
    .join('\n');
  const requestedStyle = cleanText(req.characterStyle);

  return [
    'Build a compact Story Bible JSON for a Text-to-Image storyboard.',
    'Rules:',
    '- CONCISE STORY TITLE: title MUST be a concise 2-6 word headline (never a full sentence or plot synopsis).',
    '- Auto-detect the best archetype for this story (storyMode is auto).',
    '- If the user specified a visual style below, preserve it faithfully in artStyle and worldStyle without overriding it into photorealism.',
    '- BASELINE / PRE-TRANSFORMATION CAST LOCKS & NO BAKED-IN POSES: For every cast member (including recurring named factions or groups), EVERY base Cast Continuity Sheet entry (visualLock and shortLock) MUST describe the character\'s initial/baseline appearance at their FIRST appearance in the story. ANY mid-story injury, physical transformation, costume change, or damage goes ONLY into stateChanges / Character State Timeline (From Scene N / Scenes N-M), NEVER into the base Cast Continuity Sheet. Write ONLY concrete, camera-visible baseline physical traits: approx age in full words (e.g. "45-year-old man" or "13-year-old girl", never shorthand like "13yo"), build, face shape, skin tone, hair color/style/hairline with viewer-POV left/right side anchoring for asymmetric traits (e.g. "parted on the left side", "faint scar above right eyebrow", "round brass glasses"), facial hair or clean-shaven, specific top/bottom garments with exact colors, materials, collar/sleeve cut, and footwear, plus always-worn accessories. Never bake temporary postures, emotions, or post-event injuries into the baseline visualLock or shortLock.',
    '- Provide shortLock (10-16 concrete words naming age, hair/face, and exact garment colors/silhouettes) for distant shots and visualLock (1-2 concrete sentences covering face/build, side-anchored hair/facial traits, top/bottom garments, and footwear) for medium/close shots.',
    '- Set accurate firstSceneIndex (1-based integer) on EVERY cast member, location, and prop: if an element is explicitly named or central in Scene 1, set firstSceneIndex to 1; use > 1 only for elements introduced later.',
    '- SHORT, REUSABLE CONTINUITY SHEET NAMES & PLURAL GROUPS: Give every cast member, location, and prop a short, natural name that fits smoothly inside shot prompts (for example "Emu" instead of "Emu Flock", "Lewis Gun" for "Lewis guns"). When narration refers to plural supporting groups alongside a named leader (e.g. "soldiers", "troops", "crew"), include a dedicated supporting group cast entry so scenes do not depict one lone person doing a team task.',
    '- Include EVERY distinct physical setting visited in the narration as its own location across ALL genres (public vs. private rooms, exterior vs. interior spaces, and dedicated vignette locations for modern analogies at the end of fables/parables), and omit unused settings. For multi-scene historical/documentary scripts whose narration explicitly shifts events off-site (e.g. migration, government deployment orders, travel, or retreats), create 2-3 distinct grounded locations instead of collapsing every scene into one field. Never bake post-disaster damage ("flooded", "wreckage", "capsized") into a location used BEFORE the disaster. For science/medical/mechanism stories (archetype "science_anatomy_explainer"), include a dedicated anatomical/microscopic cutaway location rendered in the locked art style.',
    '- For EVERY location, set locationType ("interior" or "exterior"), write shortLock and visualLock as a singular concrete architectural noun phrase naming wall/floor material, ceiling/light fixture, window placement or windowless status, and fixed layout details matching the art style. Populate fixedElements with 3 concise spatial landmarks anchored left/center/right (e.g. "tall arched window on left wall", "scarred oak desk centered under brass lamp", "iron-bound shelf along right wall") so rooms never rotate between cuts. Keep lighting consistent with architecture (do not mark "windowless" if keyLightDirection uses window light; keep blackout/outage locations unlit by overhead fluorescents/streetlights). Set keyLightDirection as a pure neutral directional lighting phrase only, and set firstSceneIndex.',
    '- NATURAL SKIES & NO SOLID-COLOR EXTERIOR BACKDROPS: Unless the user explicitly requested a flat/solid-backdrop style (e.g. stickman whiteboard, diagram, or solid background), NEVER put "solid-color background", "plain backdrop", or "solid background sky" in artStyle or exterior locations. Every exterior location must include a natural sky and distant horizon backdrop (clouds, distant spires/castles/rooftops/hills or mountains, atmospheric depth) matching the locked art style. Reserve clean studio backdrops ONLY for Character reference plates.',
    '- Populate scenePlan with ONE compact entry per scene (sceneIndex, primary locationId from locations, short timeOfDay like "morning", "midday", "dusk", "night", and short lightingMood) so every generation batch locks onto the exact same setting and lighting map.',
    '- Keep global lighting concise and neutral; never mix contradictory time-of-day cues (like midday sun and moonlight together) in one phrase.',
    '- Include stateChanges (Character State Timeline) STRICTLY for persistent visual appearance, wardrobe, prop-wear, or injury states that remain continuously true across the listed scenes: injuries/bandages/weathering (e.g., mud-stained torn clothes, bandaged arm, scraped forearm), barefoot or footwear changes, wearing/without headgear or outerwear, pregnancy (rounded belly beneath draped clothing), age/growth/aged appearance, captivity (chained -> freed), costume shifts across settings, and perched/held companion animals. Explicitly FORBID transient actions, poses, postures, or vehicle occupancy (e.g., sitting, standing, drinking, eating, running, walking, pointing, collapsed, lying, leaning, crouching, driving, riding, holding, or being inside a vehicle)—those belong ONLY in individual beat prompts. Write each visibleChange as a short third-person visual phrase without repeating the character name, and set untilSceneIndex before time jumps or modern vignettes.',
    '- Include key recurring props and concise cast entries for named factions/groups, each with accurate firstSceneIndex. Lock concrete physical hardware in each prop shortLock: exact color, material, scale, base/strap, and mechanism so props never shift color or shape between shots. Do NOT generate a Prop when a Location already IS that exact structure (e.g., do NOT create a "Wooden Stage" prop when "Town Square Stage" is already a Location).',
    '- Provide cohesive yearStampTypography (fontStyle, color, plate) matching the story era and art style.',
    '- Provide storySummary (2-3 plain sentences summarizing the full arc from opening hook through climax and ending).',
    '- Populate events (concise chronological plot milestones), forbidden (3-6 specific visual mistakes to avoid for this story), and withheldSecrets (up to 5 plot twists or hidden facts with revealSceneIndex >= 2 that MUST NOT appear visually before that scene).',
    '- Populate propStates (irreversible physical changes to key props like broken, opened, burned, drained, unsealed) and locationStates (lasting changes to locations like flooded, charred, collapsed, dark blackout, wrecked, AND ongoing crowd/world scale escalations such as "hundreds of dancers crowding the street" when narration escalates crowd size).',
    '- When a recurring character visibly ages across eras (infant, child, young, adult, elder), add ageStages entries inside that cast member (stage, fromSceneIndex, optional untilSceneIndex, visualLock, shortLock) so the right life-stage look overrides baseline automatically.',
    '- Keep every description crisp, tactile, and camera-visible.',
    '',
    `Aspect Ratio: ${req.format === 'long' ? '16:9 widescreen' : '9:16 vertical'}`,
    requestedStyle
      ? `Requested Visual Style (MUST follow strictly): ${requestedStyle}`
      : 'Requested Visual Style: None specified (choose the strongest cohesive style fitting this story).',
    authorNotes ? `Author Notes: ${authorNotes}` : '',
    '',
    'Narration Script:',
    sceneLines,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildImageBatchSystemInstruction(
  styleProfile: StyleProfile,
  aspectFlag: string,
  bible: StoryBible
): string {
  const typo = bible.yearStampTypography;
  const typoText = typo
    ? `${typo.fontStyle}, ${typo.color} text on a ${typo.plate}`
    : 'clean bold serif ivory lettering on a subtle dark upper band';
  const cleanArtStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;
  const surfaceGuidance = buildStyleNativeSurfaceGuidance(cleanArtStyle, styleProfile.styleFamily);

  return [
    'You are a storyboard prompt writer crafting concise, self-contained Text-to-Image prompts.',
    'Core Rules:',
    `1. SUBJECT-FIRST & MIDDLE-GROUND CONTINUITY (40-70 WORDS): Open every prompt with Shot Framing + Camera Angle + Subject & Action (e.g. "Medium low-angle shot of..."), then Setting & Lighting, ending with the lighting-free Art Style tag (${cleanArtStyle}) and ${aspectFlag}. Weave the exact Continuity Sheet name verbatim into clean natural prose for EVERY visible character, planned location (on Wide/Medium beats), and recurring prop so reference plates auto-attach (never replace full names with shortened aliases or surnames alone). NEVER emit parenthetical sheet dumps like "Name (Description)" and NEVER copy "[Exterior]", "[Interior]", "Exterior ", or "Interior " metadata prefixes inside generated prompts. For key subjects, weave their active locked hair/face, POV side-anchored traits, and exact garment colors/pieces naturally into the sentence; when a Cast or Group reference is attached, keep repeated wardrobe reminders concise using a short visual anchor phrase (4-8 words) rather than re-pasting the full sheet paragraph on every consecutive beat. For crowd cast entries (e.g. Townspeople), use a concise 4-8 word crowd cue instead of re-pasting a full multi-outfit crowd paragraph on every beat. On Wide/Medium beats, anchor at least 2 fixed spatial landmarks briefly. Weave tactile surface cues native to "${cleanArtStyle}" (${surfaceGuidance}).${bible.archetype === 'science_anatomy_explainer' ? ' For internal organs/mechanisms, stage a clean 3D anatomical cross-section or macro cutaway in the locked art style.' : ''}`,
    '2. CLEAN PROSE: Write 1-2 smooth sentences with no meta labels ("Wide:", "Palette:"), no parenthetical reference-sheet dumps, no "[Exterior]"/"[Interior]" prefixes, no buzzwords (8K, 4K, masterpiece, ultra-detailed, hyperrealistic), and no snake_case JSON IDs inside imagePrompt or visualFocus.',
    '3. EXPRESSIVE FACIAL MICRO-CUES & GROUNDED GESTURES: Never use flat emotion labels ("looks scared", "sad expression"). Show observable cues (brows, eyelids, lips, explicit eye-gaze target) and physical weight/contact (gripping, bracing, shoulder/torso lean) rather than passive warm-up wording ("about to", "preparing to").',
    '4. SHOT PLAN, CHRONOLOGICAL ORDER & SPATIAL CONTINUITY: Follow each beat\'s Planned Shot/Angle/Setting and planned action/focal moment STRICTLY in chronological beat-by-beat order—NEVER jump ahead to a later beat\'s payoff or reveal, and NEVER repeat the exact same action or pose across consecutive beats. Treat a scene\'s location as its primary default, not a rigid lock: allow 1-2 beat documentary cutaways to another established Story Bible location when narration explicitly shifts subject or action, without rapid alternating ping-pong (A -> B -> A -> B). Only attach character-owned props when that owner or scene context actually brings the prop. Respect interior vs exterior prepositions naturally ("inside" vs "outside at"/"along"), maintain 180-degree screen direction, and never run 3+ Eye-Level shots in a row. On exterior beats, show a natural sky and distant horizon depth (clouds, distant rooftops/spires/hills) matching the locked art style—never flat solid-color skies unless the user explicitly requested a flat/solid-backdrop style.',
    '5. LIGHTING & WORLD STATES: Honor each location\'s lighting, and let explicit narration shifts (time-of-day, weather, blackout) override it cleanly. Once night/blackout starts, keep subsequent scenes dark/unlit (overhead fluorescents and streetlights unlit) until morning/dawn/time jump; never mix sunlight and moonlight. Respect firstSceneIndex, withheldSecrets, active ageStages (never leak adult traits onto infants/children), stateChanges, propStates, and locationStates. PERSISTENT CROWD SCALE: once a street or square fills with dozens or hundreds of people, keep that dense background crowd present in every following scene in that area until narration explicitly says the crowd disperses—even when the foreground focuses on 1-2 subjects or officials on a stage. Never rewind an already-completed action. Stage intense beats as clear PG-13 camera-visible physical actions; keep modern analogies grounded without teleporting historical props.',
    '6. FROZEN VISUAL PROOF: Write visualFocus BEFORE imagePrompt (1 concrete visible line). Show visible physical proof for quantity/claim narration. Use sharp pattern-interrupt Close-Ups or Low-Angles on short pivot beats. Capture ONE frozen instant matching that beat\'s exact chronological moment with subtle foreground depth: zero camera motion verbs, zero motion blur, zero audio/SFX cues, zero unfilmable inner thoughts.',
    `7. YEAR STAMP: ONLY when a beat narration explicitly contains a 4-digit calendar year, set yearStamp to that year and include crisp foreground overlay lettering placed flat in the upper frame (never carved or displayed on physical screens/walls/props) reading that exact year in ${typoText}. Zero year plaques/dates on beats without a 4-digit year.`,
    `8. End EVERY imagePrompt with: ${aspectFlag}`,
  ].join('\n');
}

export function buildBatchPromptsRequest(
  batch: PlannedClipScene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: string,
  prevBeatSummary?: string,
  loopOpeningHook?: string,
  shotPlanByKey?: Map<string, PlannedBeatShot>
): string {
  const asInlineLock = (raw: string): string => {
    const stripped = raw.trim().replace(/[.,;:\s]+$/, '');
    if (!stripped) return '';
    return stripped.replace(
      /^(A|An|The|Small|Large|Tiny|Young|Elderly|Weathered|Athletic|Cramped|Heavy|Open|Worn|Simple|Dark|Bright)\b/,
      (m) => m.toLowerCase()
    );
  };
  const batchMinScene = batch.length > 0 ? Math.min(...batch.map((s) => s.index)) : 1;
  const batchMaxScene = batch.length > 0 ? Math.max(...batch.map((s) => s.index)) : batchMinScene;

  const castBlock =
    bible.cast.length > 0
      ? bible.cast
          .map((c) => {
            const ageNote =
              c.ageStages && c.ageStages.length > 0
                ? ` | life stages: ${c.ageStages
                    .map((st) => {
                      const range = st.untilSceneIndex
                        ? `Scenes ${st.fromSceneIndex}-${st.untilSceneIndex}`
                        : `from Scene ${st.fromSceneIndex}`;
                      return `${st.stage} ${range}: "${asInlineLock(st.visualLock)}"`;
                    })
                    .join('; ')}`
                : '';
            return `- Name: ${c.name} | id: ${c.id} | role: ${c.role} | enters Scene ${c.firstSceneIndex || 1} | distant look: "${asInlineLock(c.shortLock || c.visualLock)}" | medium/close look: "${asInlineLock(c.visualLock)}"${ageNote}`;
          })
          .join('\n')
      : '- None (no recurring named cast)';
  const locBlock = bible.locations
    .map((l) => {
      const wideLock = l.exteriorLock || l.interiorLock || l.visualLock;
      const lightPhrase = l.moodTag || styleProfile.lighting;
      const fixedNote =
        Array.isArray(l.fixedElements) && l.fixedElements.length > 0
          ? ` | fixed landmarks: ${l.fixedElements.map((f) => asInlineLock(f)).filter(Boolean).join('; ')}`
          : '';
      return `- Name: ${l.name} | id: ${l.id} | type: ${(l.locationType || 'exterior').toLowerCase()} | enters Scene ${l.firstSceneIndex || 1} | light: "${lightPhrase}" | distant look: "${asInlineLock(wideLock)}" | closer look: "${asInlineLock(l.visualLock)}"${fixedNote}`;
    })
    .join('\n');
  const propBlock =
    (bible.props || []).length > 0
      ? (bible.props || [])
          .map((p) => `- Name: ${p.name} | id: ${p.id} | enters Scene ${p.firstSceneIndex || 1} | look: ${asInlineLock(p.shortLock)}`)
          .join('\n')
      : '- None';
  const castNameById = new Map(bible.cast.map((c) => [c.id, c.name]));
  const propNameById = new Map((bible.props || []).map((p) => [p.id, p.name]));
  const locNameById = new Map(bible.locations.map((l) => [l.id, l.name]));

  const stateBlock =
    (bible.stateTimeline || []).length > 0
      ? (bible.stateTimeline || [])
          .map((st) => {
            const range = st.untilSceneIndex
              ? `Scenes ${st.fromSceneIndex}-${st.untilSceneIndex}`
              : `from Scene ${st.fromSceneIndex} onward`;
            return `- ${castNameById.get(st.castId) || st.castId} (${range}): ${asInlineLock(st.condition)}`;
          })
          .join('\n')
      : '- None (keep baseline appearance throughout)';

  const propStateLines = (bible.propStates || [])
    .filter((ps) => ps.fromSceneIndex <= batchMaxScene && (!ps.untilSceneIndex || ps.untilSceneIndex >= batchMinScene))
    .map((ps) => {
      const range = ps.untilSceneIndex
        ? `Scenes ${ps.fromSceneIndex}-${ps.untilSceneIndex}`
        : `from Scene ${ps.fromSceneIndex} onward`;
      return `- ${propNameById.get(ps.propId) || ps.propId} (${range}): ${asInlineLock(ps.state)}`;
    });

  const locStateLines = (bible.locationStates || [])
    .filter((ls) => ls.fromSceneIndex <= batchMaxScene && (!ls.untilSceneIndex || ls.untilSceneIndex >= batchMinScene))
    .map((ls) => {
      const range = ls.untilSceneIndex
        ? `Scenes ${ls.fromSceneIndex}-${ls.untilSceneIndex}`
        : `from Scene ${ls.fromSceneIndex} onward`;
      return `- ${locNameById.get(ls.locationId) || ls.locationId} (${range}): ${asInlineLock(ls.state)}`;
    });

  const activeWithheld = (bible.withheldSecrets || []).filter(
    (ws) => batchMinScene < ws.revealSceneIndex
  );

  const scenesBlock = batch
    .map((sc) => {
      const activeStates = (bible.stateTimeline || [])
        .filter((st) => sc.index >= st.fromSceneIndex && (!st.untilSceneIndex || sc.index <= st.untilSceneIndex))
        .map((st) => `${castNameById.get(st.castId) || st.castId}: ${asInlineLock(st.condition)}`);
      for (const c of bible.cast) {
        const activeStage = findActiveAgeStageForCast(c, sc.index);
        if (activeStage) {
          activeStates.push(`${c.name} [${activeStage.stage}]: ${asInlineLock(activeStage.visualLock)}`);
        }
      }
      for (const ps of bible.propStates || []) {
        if (sc.index >= ps.fromSceneIndex && (!ps.untilSceneIndex || sc.index <= ps.untilSceneIndex)) {
          activeStates.push(`Prop ${propNameById.get(ps.propId) || ps.propId}: ${asInlineLock(ps.state)}`);
        }
      }
      for (const ls of bible.locationStates || []) {
        if (sc.index >= ls.fromSceneIndex && (!ls.untilSceneIndex || sc.index <= ls.untilSceneIndex)) {
          activeStates.push(`Location ${locNameById.get(ls.locationId) || ls.locationId}: ${asInlineLock(ls.state)}`);
        }
      }
      const planEntry = (bible.scenePlan || []).find((sp) => sp.sceneIndex === sc.index);
      const plannedLocName = planEntry?.locationId ? locNameById.get(planEntry.locationId) || planEntry.locationId : '';
      const planParts = [
        planEntry?.locationId ? `${plannedLocName} (id=${planEntry.locationId})` : '',
        planEntry?.timeOfDay ? `time=${planEntry.timeOfDay}` : '',
        planEntry?.lightingMood ? `lighting=${planEntry.lightingMood}` : '',
      ].filter(Boolean);
      const planTag = planParts.length > 0 ? ` [Planned Setting: ${planParts.join(' | ')}]` : '';
      const stateTag = activeStates.length > 0 ? ` [Active states: ${activeStates.join('; ')}]` : '';
      const beatLines = sc.beats
        .map((b, bIdx) => {
          const sp = shotPlanByKey?.get(`${sc.index}:${b.beatIndex}`);
          const spParts: string[] = [];
          if (sp) {
            spParts.push(`shot=${sp.shotSize}`, `angle=${sp.cameraAngle}`);
            if (sp.locationId) spParts.push(`loc=${locNameById.get(sp.locationId) || sp.locationId} (${sp.locationId})`);
            if (sp.castIds.length > 0) spParts.push(`cast=[${sp.castIds.map((id) => castNameById.get(id) || id).join(', ')}]`);
            if (sp.propIds.length > 0) spParts.push(`props=[${sp.propIds.map((id) => propNameById.get(id) || id).join(', ')}]`);
            if (sp.visualProof) spParts.push(`proof="${sp.visualProof}"`);
            if (sp.stateNotes) spParts.push(`state="${sp.stateNotes}"`);
          }
          const spTag = spParts.length > 0 ? `\n    [Shot Plan: ${spParts.join(' | ')}]` : '';
          const line = `  Beat ${b.beatIndex}: "${b.textSpan}"${spTag}`;
          const nextBeat = sc.beats[bIdx + 1];
          if (nextBeat) {
            return `${line}\n    (Read-only next beat in Scene ${sc.index} - use ONLY to avoid inventing wrong props or rewinding, do NOT depict its future action early: "${nextBeat.textSpan}")`;
          }
          return line;
        })
        .join('\n');
      return `Scene ${sc.index}${planTag}${stateTag} ("${sc.narratorLine}"):\n${beatLines}`;
    })
    .join('\n\n');

  const summaryText = (bible.storyGist || '').trim();
  const eventsList = (bible.events || []).filter(Boolean);
  const forbiddenList = (bible.forbidden || []).filter(Boolean);
  const cleanArtStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;

  return [
    'Write ONE self-contained, concise Text-to-Image prompt for EVERY beat below. Follow all system instructions.',
    `Locked Art Style (lighting-free): ${cleanArtStyle}. Palette: ${styleProfile.colorPalette}. Global Lighting: ${styleProfile.lighting}. Aspect Ratio: ${aspectFlag}.`,
    getConciseArchetypeDirective(bible.archetype),
    summaryText ? `Story Summary: ${summaryText}` : '',
    eventsList.length > 0 ? `Key Plot Events: ${eventsList.map((e, idx) => `${idx + 1}. ${e}`).join(' ')}` : '',
    forbiddenList.length > 0 ? `Forbidden Mistakes for This Story: ${forbiddenList.join('; ')}` : '',
    activeWithheld.length > 0
      ? `Withheld Secrets (Do NOT show or hint before revealScene):\n${activeWithheld
          .map((w) => `- Until Scene ${w.revealSceneIndex}: ${w.secret}`)
          .join('\n')}`
      : '',
    loopOpeningHook
      ? `LOOP ENDING TO HOOK: On the VERY FINAL beat of the last scene, visually echo the opening hook motif/framing so the video loops cleanly back into Scene 1 Beat 1 (${loopOpeningHook}) — echo visual framing/motif ONLY and NEVER copy Scene 1's year stamp, date badge, or title-card text onto the final beat.`
      : '',
    prevBeatSummary ? `Previous Batch Continuity Handoff: ${prevBeatSummary}` : '',
    '',
    'Story Bible Cast:',
    castBlock,
    '',
    'Character State Timeline (Post-Event Changes):',
    stateBlock,
    ...(propStateLines.length > 0 ? ['', 'Active Prop State Changes:', ...propStateLines] : []),
    ...(locStateLines.length > 0 ? ['', 'Active Location State Changes:', ...locStateLines] : []),
    '',
    'Story Bible Locations:',
    locBlock,
    '',
    'Story Bible Props:',
    propBlock,
    '',
    'Beats to Illustrate (return exact sceneIndex and beatIndex):',
    scenesBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

export function splitScenesIntoBatches(plannedScenes: PlannedClipScene[], maxBeatsPerBatch = 12): PlannedClipScene[][] {
  const batches: PlannedClipScene[][] = [];
  let current: PlannedClipScene[] = [];
  let currentBeats = 0;

  for (const sc of plannedScenes) {
    const count = Math.max(1, sc.beats.length);
    if (current.length > 0 && currentBeats + count > maxBeatsPerBatch) {
      batches.push(current);
      current = [];
      currentBeats = 0;
    }
    current.push(sc);
    currentBeats += count;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Single lightweight validation & polish pass for Text-to-Image scenes.
 * Zero heavy regex word-surgery: cleans stray motion/audio cues, enforces exact --ar tail,
 * prevents contradictory "Inside <Exterior Location>" phrasing, removes duplicate sentences,
 * preserves exact narration textSpan, and guarantees embedded Year Stamp consistency.
 */
export function indefiniteArticle(phrase: string): 'a' | 'an' {
  const lead = (phrase || '').trim();
  if (!lead) return 'a';
  if (/^(?:hour|honest|heir|impact)\b/i.test(lead)) return 'an';
  if (/^(?:uni|use|eur|one\b)/i.test(lead)) return 'a';
  return /^[aeiou]/i.test(lead) ? 'an' : 'a';
}

export function polishStoryboardProse(text: string): string {
  if (!text) return '';
  let out = text
    // Collapse duplicate framing openings like "Wide Shot, High-Angle shot of", "Medium Wide Shot, Eye-Level shot of", or "Extreme Wide Shot, Low-Angle shot of"
    .replace(
      /^(Extreme\s+Wide|Medium\s+Wide|Wide|Medium|Full)\s+Shot,\s+(Eye-Level|Low-Angle|High-Angle|Overhead|Dutch\s+Angle|Over-the-Shoulder)\s+shot(?=[,\s])/i,
      (_m, s: string, a: string) => `${s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()} ${a.toLowerCase()} shot`
    )
    .replace(
      /^(Medium\s+Close-Up|Extreme\s+Close-Up|Macro\s+Close-Up|Close-Up),\s+(Eye-Level|Low-Angle|High-Angle|Overhead|Dutch\s+Angle|Over-the-Shoulder)\s+shot(?=[,\s])/i,
      (_m, s: string, a: string) => `${s}, ${a.toLowerCase()} shot`
    )
    .replace(
      /^(Extreme\s+Wide|Medium\s+Wide|Wide|Medium|Full)-shot\s+(eye-level|low-angle|high-angle|overhead)\s+of\b/i,
      (_m, s: string, a: string) => `${s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()} ${a.toLowerCase()} shot of`
    )
    .replace(
      /^(Extreme\s+Wide|Medium\s+Wide|Wide|Medium|Full)\s+shot,\s+(eye-level|low-angle|high-angle|overhead)\s+of\b/i,
      (_m, s: string, a: string) => `${s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()} ${a.toLowerCase()} shot of`
    )
    // Normalize clunky batch-tail framing syntax like "Wide shot from a low-angle of..." or "Wide establishing shot from a high-angle of..."
    .replace(
      /^(Extreme\s+Wide|Medium\s+Wide|Wide|Medium|Full)(?:\s+establishing)?\s+shot\s+from\s+(?:an?\s+)?(eye-level|low-angle|high-angle|overhead|over-the-shoulder|dutch\s+angle)(?:\s+(?:angle|view|perspective))?\s+of\b/i,
      (_m, s: string, a: string) => `${s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()} ${a.toLowerCase()} shot of`
    )
    .replace(
      /^(Medium\s+Close-Up|Extreme\s+Close-Up|Macro\s+Close-Up|Close-Up)\s+from\s+(?:an?\s+)?(eye-level|low-angle|high-angle|overhead|over-the-shoulder|dutch\s+angle)(?:\s+(?:angle|view|perspective))?\s+of\b/i,
      (_m, s: string, a: string) => `${s} ${a.toLowerCase()} shot of`
    )
    // Normalize capitalized framing headers like "Medium Eye-Level Shot of" / "Macro High-Angle Shot of"
    .replace(
      /^(Extreme\s+Wide|Medium\s+Wide|Extreme\s+Long|Medium\s+Close-Up|Extreme\s+Close-Up|Macro\s+Close-Up|Macro|Wide|Medium|Full)\s+(Eye-Level|Low-Angle|High-Angle|Overhead|Dutch\s+Angle|Over-the-Shoulder)\s+Shot(?=\s+of\b|,)/,
      (_m, s: string, a: string) => `${s} ${a.toLowerCase()} shot`
    )
    // Collapse duplicated location type suffixes like "Nuclear Silo Interior interior"
    .replace(/\b(Interior)\s+interior\b/gi, '$1')
    .replace(/\b(Exterior)\s+exterior\b/gi, '$1')
    // Fix common LLM grammar slip "lighting dimmers" -> "lighting dims"
    .replace(/\b(lighting|lights?)\s+dimmers\b/gi, (_m, noun: string) => `${noun} dims`)
    // Fix "a" before common vowel-sound visual adjectives and camera terms
    .replace(
      /\b([Aa])\s+(impact|armored|ancient|iron|amber|electric|obsidian|oil|intense|alien|overhead|empty|echoing|open|icy|arc|orbit|ominous|orange|upright|exposed|exhausted|angular|asymmetrical|abandoned|underground|underwater|ember|unlit|emerald|indigo|ivory|oak|ash)\b/g,
      (_m, art: string, word: string) => `${art === 'A' ? 'An' : 'an'} ${word}`
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
  return out;
}

export function stripPromptMetaLeaksAndIds(prompt: string, bible: StoryBible): string {
  if (!prompt) return '';
  let out = prompt;
  // Remove leaked prompt-instruction phrasing
  out = out.replace(/\bdirectly\s+inside\s+the\s+imagePrompt\b/gi, '');
  out = out.replace(/\binside\s+the\s+imagePrompt\b/gi, '');
  // Remove leaked Wide:/Close:/Wide Lock:/Close Lock: prefixes at sentence start or beginning
  out = out.replace(/(^|[.!?]\s+)(?:wide|close)(?:\s+lock)?\s*:\s*/gi, '$1');
  // Remove inline leaked "Palette: ... ." / "Base Lighting: ... ." / "Key-Light: ... ." blocks
  out = out.replace(/(?:^|\s)(?:palette|base\s+lighting|key[-\s]?light)\s*:\s*[^.!?]+[.!?]?/gi, ' ');
  // Remove leaked mood-tag fragments after semicolons (e.g. "from upper-left; mysterious showing...")
  out = out.replace(
    /;\s*(?:mysterious|somber|tense|relief|claustrophobic|hopeful|eerie|ominous|urgent|dramatic|calm|bleak|melancholic|desperate|triumphant|solemn|stark|grim|quiet|suspenseful)(?=\s|[.,!?]|$)/gi,
    ''
  );
  // Expand telegraphic age shorthand like "13yo" -> "13-year-old"
  out = out.replace(/\b(\d{1,2})\s?yo\b/gi, '$1-year-old');
  // Replace leaked snake_case cast/location/prop IDs with real human names
  const AGE_WORD_PAREN_SOURCE =
    '(?:youth|young|child|kid|teen|adult|old|elder|elderly|senior|junior|(?:aged\\s+)?\\d{1,3}(?:\\s+years?\\s+old)?|1[0-9]{3}|20[0-9]{2}|(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\\s](?:one|two|three|four|five|six|seven|eight|nine))?))';
  const stripAgeParen = (label: string) =>
    label
      .replace(new RegExp(`\\s*\\(${AGE_WORD_PAREN_SOURCE}\\)\\s*`, 'gi'), ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  const idReplacements: Array<{ id: string; name: string }> = [
    ...bible.cast.map((c) => ({ id: c.id, name: stripAgeParen(c.name) || c.name })),
    ...bible.locations.map((l) => ({ id: l.id, name: l.name })),
    ...(bible.props || []).map((p) => ({ id: p.id, name: p.name })),
  ]
    .filter((entry) => entry.id && entry.id.includes('_') && entry.name)
    .sort((a, b) => b.id.length - a.id.length);

  for (const { id, name } of idReplacements) {
    const idRx = new RegExp(`\\b${escapeRegExp(id)}\\b`, 'gi');
    out = out.replace(idRx, name);
  }
  // Clean accidental fake-surname or parenthetical age leaks (e.g. nora_young -> "Nora Young", tomas_old -> "Tomas Elder", "Elena (Youth)" -> "Elena", "Kenji (fifty-six)" -> "Kenji")
  for (const member of bible.cast) {
    const baseName = stripAgeParen(member.name);
    if (!baseName) continue;
    out = out.replace(
      new RegExp(`\\b(${escapeRegExp(baseName)})\\s*\\(${AGE_WORD_PAREN_SOURCE}\\)`, 'gi'),
      '$1'
    );
    const ageIdMatch = (member.id || '').match(/^([a-z0-9]+)_(young|youth|child|kid|teen|adult|old|elder|elderly|senior|junior)$/i);
    const parenAgeMatch = (member.name || '').match(/\((youth|young|child|kid|teen|adult|old|elder|elderly|senior|junior)\)/i);
    const suffixes = new Set<string>();
    if (ageIdMatch) suffixes.add(ageIdMatch[2]);
    if (parenAgeMatch) suffixes.add(parenAgeMatch[1]);
    if (ageIdMatch && /^(?:old|elder|elderly|senior)$/i.test(ageIdMatch[2])) {
      suffixes.add('elder');
      suffixes.add('old');
      suffixes.add('senior');
    }
    if (ageIdMatch && /^(?:young|youth|child|kid|teen)$/i.test(ageIdMatch[2])) {
      suffixes.add('youth');
      suffixes.add('young');
    }
    for (const suffix of suffixes) {
      if (!new RegExp(`\\b${escapeRegExp(suffix)}\\b`, 'i').test(baseName)) {
        out = out.replace(
          new RegExp(`\\b(${escapeRegExp(baseName)})\\s+${escapeRegExp(suffix)}(?=\\b|'s\\b)`, 'gi'),
          '$1'
        );
      }
    }
  }
  // Collapse doubled articles (e.g. "the The Egg Seller" -> "the Egg Seller", "The The Egg Seller" -> "The Egg Seller")
  out = out.replace(/\b(the|a|an)(?:\s+\1)+\b/gi, '$1');
  return out
    .replace(/\s+,\s*/g, ', ')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([.!?,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const MODEL_SUBTITLE_DUP_RE =
  /(?:^|\s+)(?:text\s+overlay|subtitle\s+overlay|embedded\s+subtitle(?:\s+overlay)?|subtitle)\s*:\s*["“”][^"“”\n]{1,360}["“”]\.?/gi;

export const MODEL_SUBTITLE_ECHO_RE =
  /(?:^|\s+)(?:Embedded\s+subtitle\s+overlay\s+reading|Keep\s+the\s+embedded\s+subtitle)\s+["“”][^"“”\n]{1,360}["“”][^.\n]*\.?/gi;

export function stripModelSubtitleDuplicates(prompt: string): string {
  return prompt
    .replace(MODEL_SUBTITLE_DUP_RE, ' ')
    .replace(MODEL_SUBTITLE_ECHO_RE, ' ')
    .replace(/([.!?])\s*[.!?]+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function validateAndPolishImageScenes(
  scenes: Scene[],
  plannedScenes: PlannedClipScene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: '--ar 9:16' | '--ar 16:9',
  subtitleSpec?: SubtitleStyleSpec,
  shotPlanByKey?: Map<string, PlannedBeatShot>
): Scene[] {
  const locById = new Map<string, StoryBibleLocation>();
  for (const loc of bible.locations) {
    locById.set(loc.id, loc);
  }
  const castById = new Map<string, StoryBibleCastMember>();
  for (const member of bible.cast || []) {
    castById.set(member.id, member);
  }

  const fallbackLoc = bible.locations[0];
  const knownEntityNames = [
    ...(bible.cast || []).map((c) => c.name),
    ...(bible.locations || []).map((l) => l.name),
    ...(bible.props || []).map((p) => p.name),
  ].filter(Boolean);
  const cleanArtStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;
  const typo = bible.yearStampTypography;
  const typoDesc = typo
    ? `${typo.fontStyle}, ${typo.color} text on a ${typo.plate}`
    : 'clean bold serif ivory lettering on a subtle dark upper band';

  return plannedScenes.map((planned, sIdx) => {
    const generatedScene = scenes.find((s) => s.index === planned.index) || scenes[sIdx];
    const scenePlanEntry = (bible.scenePlan || []).find((sp) => sp.sceneIndex === planned.index);
    const plannedSceneLoc =
      scenePlanEntry?.locationId && locById.has(scenePlanEntry.locationId)
        ? locById.get(scenePlanEntry.locationId)
        : undefined;
    const polishedBeats: Beat[] = planned.beats.map((pb, bIdx) => {
      const generatedBeat =
        generatedScene?.beats?.find((b) => b.beatIndex === pb.beatIndex) ||
        generatedScene?.beats?.[bIdx];
      const plannedShot = shotPlanByKey?.get(`${planned.index}:${pb.beatIndex}`);
      const plannedBeatLoc =
        plannedShot?.locationId && locById.has(plannedShot.locationId)
          ? locById.get(plannedShot.locationId)
          : undefined;

      const rawLocId = typeof generatedBeat?.locationId === 'string' ? generatedBeat.locationId.trim() : '';
      const matchedLoc = rawLocId ? locById.get(rawLocId) : undefined;
      const rawInvalidLocationId = rawLocId && !matchedLoc ? rawLocId : undefined;
      const loc = matchedLoc || plannedBeatLoc || plannedSceneLoc || fallbackLoc;
      const locType = loc?.locationType || 'exterior';

      let prompt = sanitizeMotionForStillFrame(generatedBeat?.imagePrompt || '');
      // Strip any existing --ar flag, leaked meta labels/IDs, empty AI buzzwords, photoreal leaks, and prior subtitle directives
      prompt = prompt.replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
      prompt = stripPromptMetaLeaksAndIds(prompt, bible);
      prompt = stripPromptBuzzwords(prompt, bible.styleFamily);
      prompt = stripPhotorealContamination(prompt, bible.styleFamily);
      prompt = stripModelSubtitleDuplicates(prompt);

      if (!prompt) {
        const placeClause = loc ? `${loc.name} (${locType}), ${loc.visualLock}` : styleProfile.setting;
        prompt = `${generatedBeat?.shotType || 'Medium Shot'} showing ${pb.textSpan} Set at ${placeClause}. Rendered in ${styleProfile.artStyle}, ${styleProfile.lighting}.`;
      }

      // Guard against contradictory "Inside <Exterior Location>" phrasing using explicit locationType
      if (loc && locType === 'exterior' && loc.name) {
        const escapedName = escapeRegExp(loc.name);
        const insideExtRe = new RegExp(
          `\\b(?:inside|indoors?\\s+(?:in|at)|interior\\s+of)\\s+(?:the\\s+)?${escapedName}(?=$|[\\s.,;:!?)'"])`,
          'gi'
        );
        prompt = prompt.replace(insideExtRe, `outside at ${loc.name}`);
      }
      if (loc && locType === 'interior' && loc.name) {
        const escapedName = escapeRegExp(loc.name);
        const outsideIntRe = new RegExp(
          `\\b(?:outside\\s+in\\s+the\\s+open\\s+air\\s+of|outdoors?\\s+at)\\s+(?:the\\s+)?${escapedName}(?=$|[\\s.,;:!?)'"])`,
          'gi'
        );
        prompt = prompt.replace(outsideIntRe, `inside ${loc.name}`);
      }
      // Catch generic "inside an open patch/clearing/field/beach" phrasing on exterior scenes
      if (locType === 'exterior') {
        prompt = prompt.replace(
          /\binside\s+((?:an?|the)\s+open\s+(?:patch|clearing|field|meadow|beach|area|stretch))\b/gi,
          'in $1'
        );
      }

      // Embedded Year Stamp guarantee for beats mentioning a REAL calendar year (ignores model/serial numbers like "IBM 1401")
      const prevBeatText = bIdx > 0 ? planned.beats[bIdx - 1]?.textSpan || '' : '';
      const rawYearCandidate = extractExplicitYearStamp(pb.textSpan);
      const isSplitBrandModelYear = Boolean(
        rawYearCandidate &&
          new RegExp(`^\\s*["'“‘(\\[\\-–—]*${escapeRegExp(rawYearCandidate)}\\b`).test(pb.textSpan) &&
          /\b(?:[A-Z]{2,6}|model|series|type|mark|mk|version|ver|no\.?|number|num|code|unit)\s*$/i.test(prevBeatText.trim()) &&
          !extractExplicitYearStamp(`${prevBeatText.trim()} ${pb.textSpan.trim()}`)
      );
      const finalYearStamp = !isSplitBrandModelYear ? rawYearCandidate : undefined;
      const hasStrayLetteringClause =
        /(?:(?:foreground|graphic|crisp|clean|minimal|small|subtle|digital|bold)\s+)*title[-\s]card(?:\s+overlay)?(?:\s+lettering)?\s+(?:reads|reading|displays|displaying|shows|showing)\b|title[-\s]card(?:\s+overlay)?\s+lettering|(?:letterpress|serif|sans[-\s]serif|typewriter|font|paper\s+rectangle|cardboard|scrap|plaque|plate|banner|band|stamp|note|sign|label|block\s+letters?|mosaic\s+letters?|carved\s+letters?|gold[-\s]leaf\s+letters?|imperial\s+[a-z\s]{0,20}letters?|lettering|letters?)(?:[^.!?]{0,95}?)\b(?:reads|reading|spelling|displays|displaying|shows|showing|featuring\s+the\s+text|with\s+the\s+text|text|written|inscribed|printed)\s+["']?(?:1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))["']?/i.test(
          prompt
        );
      if (finalYearStamp && !new RegExp(escapeRegExp(finalYearStamp), 'i').test(prompt)) {
        prompt = `${prompt.replace(/\.+$/, '')}. Title-card lettering reads "${finalYearStamp}" in ${typoDesc}.`;
      } else if (!finalYearStamp && hasStrayLetteringClause) {
        const hasArtStyleBefore = Boolean(
          styleProfile.artStyle && new RegExp(escapeRegExp(styleProfile.artStyle), 'i').test(prompt)
        );
        prompt = prompt
          .replace(
            /,?\s*revealing\s+(?:a\s+set\s+of\s+)?[^.!?]*?\b(?:letters?|lettering|text|card|plaque|stamp)\b[^.!?]*?\b(?:reads|reading|spelling|displays|displaying|shows|showing|inscribed|printed)\s+["']?(?:1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))["']?[^.!?]*?(?=,\s*(?:rendered|depicted|styled|captured|shown|built|modeled|[A-Z][a-z]+\s+[A-Z])|[.!?]|$)/gi,
            ''
          )
          .replace(
            /(?:^|[.!?]\s+)(?:a\s+|an\s+)?(?:piece\s+of\s+|scrap\s+of\s+|small\s+|weathered\s+|torn\s+|aged\s+|recycled\s+){0,4}(?:cardboard|paper\s+rectangle|paper\s+scrap|plaque|plate|banner|card|note|sign|label)[^.!?]*?\b(?:text|reads|reading|displays|displaying|shows|showing|written|inscribed|printed|font|letterpress|serif|lettering)\b[^.!?]*?(?:1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))["']?[^.!?]*(?=[.!?]|$)/gi,
            ' '
          )
          .replace(
            /,?\s*(?:(?:in|at|near|along)\s+the\s+(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?,?\s*)?(?:(?:as|while|featuring|displaying|showing|showcasing|with|and\s+showing)\s+(?:an?\s+)?(?:(?:[a-z-]+,?\s+){0,3}))?(?:an?\s+)?(?:(?:small|subtle|crisp|clean|minimal|digital|foreground|graphic|bold|sharp|white|black)\s+)*title[-\s]card(?:\s+overlay)?(?:\s+lettering)?\b[^.!?]*?(?=,\s*(?:rendered|depicted|styled|captured|shown|built|modeled)\s+in\b|[.!?]|$)/gi,
            ''
          )
          .replace(
            /,?\s*(?:featuring|displaying|showing|with|and\s+(?:featuring|displaying|showing))?\s*(?:a\s+|an\s+)?(?:[a-z]+\s+){0,4}(?:paper\s+rectangle|cardboard|scrap|plaque|plate|banner|card|label|band|block\s+letters?|mosaic\s+letters?|carved\s+letters?|letters?|lettering)\b[^.!?]*?\b(?:letterpress|serif|sans[-\s]serif|typewriter|font|lettering|text|reads|reading|spelling)\b[^.!?]*?(?:1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))["']?[^.!?]*?(?=,\s*(?:rendered|depicted|styled|captured|shown|built|modeled)\s+in\b|[.!?]|$)/gi,
            ''
          )
          .replace(/(^|[.!?]\s+)(?:in|at|near|along)\s+the\s+(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?\s*[.,;:]?(?=\s|$)/gi, '$1')
          .replace(/,?\s*\b(?:featuring|displaying|showing|with)\s+(?:an?\s+)?(?:[a-z-]+\s*){0,2}(?=,?\s*(?:rendered|depicted|styled|captured|shown|built|modeled)\s+in\b|[.!?]|$)/gi, '')
          .replace(/([.!?])\s*[.!?]+/g, '$1')
          .replace(/,\s*\./g, '.')
          .replace(/,\s*,+/g, ',')
          .replace(/\s+([.!?,;:])/g, '$1')
          .replace(/^[.,;:\s]+/, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
        let cleanedNoStyle = prompt
          .replace(/,?\s*(?:rendered|depicted|styled|captured|shown|built|modeled)\s+in\s+[^.!?]+[.!?]?$/i, '')
          .trim();
        if (styleProfile.artStyle) {
          cleanedNoStyle = cleanedNoStyle
            .replace(new RegExp(`[,.;\\s]*${escapeRegExp(styleProfile.artStyle)}[.!?]?$`, 'i'), '')
            .trim();
          const stubLeadWords = styleProfile.artStyle
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 3)
            .slice(0, 2);
          if (stubLeadWords.length >= 2) {
            cleanedNoStyle = cleanedNoStyle
              .replace(
                new RegExp(`[,.;\\s]*${escapeRegExp(stubLeadWords[0])}[\\s-]+${escapeRegExp(stubLeadWords[1])}[^.!?]*[.!?]?$`, 'i'),
                ''
              )
              .trim();
          }
        }
        cleanedNoStyle = cleanedNoStyle.replace(/[.,;:\s]+$/, '').trim();
        const isStubAfterStrip =
          !cleanedNoStyle ||
          /\b(?:of|with|showing|featuring|displaying|for|at|on|in|from|under|by|near|to|and|a|an|the)$/i.test(
            cleanedNoStyle
          ) ||
          cleanedNoStyle.split(/\s+/).length < 5;
        if (isStubAfterStrip) {
          const shotLabel = generatedBeat?.shotType || (bIdx === 0 ? 'Wide Establishing' : 'Medium Shot');
          const placeText = loc
            ? `${locType === 'interior' ? 'inside' : 'at'} ${loc.visualLock}`
            : `at ${styleProfile.setting}`;
          const lightText = loc?.moodTag || styleProfile.lighting;
          prompt = `${shotLabel} showing ${placeText} under ${lightText}, rendered in ${styleProfile.artStyle}.`;
        } else if (
          hasArtStyleBefore &&
          styleProfile.artStyle &&
          !new RegExp(escapeRegExp(styleProfile.artStyle), 'i').test(prompt)
        ) {
          prompt = `${prompt.replace(/[.,;:\s]+$/, '')}, rendered in ${styleProfile.artStyle}.`;
        }
      }

      // Deduplicate exact repeated sentences, clean spliced periods/doubled "under"/tracking verbs, fix "sitting on a hall", and normalize single --ar flag
      prompt = deduplicateSentences(prompt)
        .replace(/\btracking\s+(left-to-right|right-to-left)\b/gi, 'moving $1')
        .replace(
          /\bsitting\s+on\s+((?:a|the)\s+(?:vast\s+|grand\s+|dark\s+|empty\s+)?(?:stone\s+|marble\s+)?(?:hall|room|chamber|cave|throne\s+room))\b/gi,
          'sitting in $1'
        )
        .replace(
          /([a-z0-9])\.\s+(standing|sitting|walking|jogging|running|holding|looking|staring|leaning|floating|drifting|lying|kneeling|crouching|clinging|reaching|inside|outside|beside|aboard|across|under|against|near)\b/g,
          '$1, $2'
        )
        .replace(/\bunder\s+(an?\s+[^.,;]{2,28}?)\s+under\s+/gi, 'under $1 lit by ')
        .replace(/\b(overhead\s+[a-z\s]{2,32}?)\s+from\s+above\b/gi, '$1')
        .replace(/,\s*,+/g, ',')
        .replace(/\s{2,}/g, ' ')
        .trim();
      prompt = polishStoryboardProse(prompt);

      const visualJob = cleanText(generatedBeat?.visualJob);
      const rawAngle = cleanText(generatedBeat?.cameraAngle, 'Eye-Level');
      const strippedAngle =
        rawAngle
          .replace(/\btracking\b\s*/gi, '')
          .replace(/\s{2,}/g, ' ')
          .replace(/^[,\-/\s]+|[,\-/\s]+$/g, '')
          .trim() || 'Eye-Level';
      const isNonAngleShotWord =
        /^(?:extreme\s+)?(?:close[-\s]?up|macro|medium(?:\s+(?:shot|wide))?|wide(?:\s+(?:shot|establishing))?|establishing|detail(?:\s+shot)?)$/i.test(
          strippedAngle
        );
      const cleanedRawAngle = isNonAngleShotWord ? 'Eye-Level' : strippedAngle;
      const syncedFraming = inferFramingAndAngleFromPrompt(prompt);
      const isStrongPromptAngle = Boolean(
        syncedFraming.cameraAngle && syncedFraming.cameraAngle !== 'Eye-Level'
      );
      const isRawCanonicalAngle = isCanonicalAngleLabel(cleanedRawAngle);
      const rawCandidateAngle =
        isStrongPromptAngle ||
        (syncedFraming.cameraAngle && isRawCanonicalAngle) ||
        !cleanedRawAngle ||
        /^eye[-\s]level$/i.test(cleanedRawAngle)
          ? syncedFraming.cameraAngle || cleanedRawAngle
          : cleanedRawAngle;
      const angleSynced = syncEyeLevelOpeningToPlannedAngle(
        prompt,
        normalizeKnownAngleLabel(rawCandidateAngle),
        plannedShot?.cameraAngle
      );
      prompt = angleSynced.prompt;
      const cameraAngle = angleSynced.cameraAngle;
      const shotType =
        syncedFraming.shotType ||
        generatedBeat?.shotType ||
        (bIdx === 0 ? 'Wide Establishing' : 'Medium Shot');

      const rawCastIds =
        Array.isArray(generatedBeat?.castIds) && generatedBeat.castIds.length > 0
          ? generatedBeat.castIds
          : Array.isArray(plannedShot?.castIds)
            ? plannedShot.castIds
            : [];
      const activeCast = rawCastIds
        .map((id) => castById.get(id))
        .filter((c): c is StoryBibleCastMember => Boolean(c))
        .filter((c) => !c.firstSceneIndex || c.firstSceneIndex <= planned.index);
      prompt = stripLeakedSheetTagsAndParentheticalEchoes(prompt, knownEntityNames);
      prompt = ensureExactReferenceNames({
        prompt,
        location: loc,
        activeCast,
        shotType,
        allCast: bible.cast,
        artStyle: cleanArtStyle,
      });

      // Ensure locked art style tail is never dropped — and replace any partial trailing style clause (with or without "rendered in") instead of doubling it
      if (styleProfile.artStyle && !hasCoreArtStyle(prompt, styleProfile.artStyle)) {
        const styleLeadWords = styleProfile.artStyle
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3)
          .slice(0, 2);
        if (styleLeadWords.length >= 2) {
          const leadPattern = `${escapeRegExp(styleLeadWords[0])}[\\s-]+${escapeRegExp(styleLeadWords[1])}`;
          const partialStyleTailRx = new RegExp(
            `[,.;\\s]*(?:(?:rendered|depicted|styled|illustrated)\\s+)?(?:in\\s+(?:an?\\s+|the\\s+)?)?${leadPattern}[^.!?]*[.!?]?$`,
            'i'
          );
          prompt = prompt.replace(partialStyleTailRx, '').trim();
        }
        prompt = `${prompt.replace(/[.,;:\s]+$/, '')}, rendered in ${styleProfile.artStyle}.`;
      }

      prompt = collapseConsecutiveDuplicateWords(
        stripLeakedYearStampOverlay(prompt, Boolean(finalYearStamp))
      );
      const cleanedPrompt = prompt.replace(/[.,;:\s]+$/, '');
      prompt = subtitleSpec
        ? `${cleanedPrompt}. ${subtitleSpec.imageDirective(pb.textSpan)} ${aspectFlag}`
        : `${cleanedPrompt}. ${aspectFlag}`;

      return {
        beatIndex: pb.beatIndex,
        textSpan: pb.textSpan,
        imagePrompt: prompt,
        estimatedSeconds: pb.estimatedSeconds,
        shotType,
        cameraAngle,
        locationId: loc?.id,
        ...(rawInvalidLocationId ? { rawInvalidLocationId } : {}),
        castIds: Array.isArray(generatedBeat?.castIds) && generatedBeat.castIds.length > 0
          ? generatedBeat.castIds
          : activeCast.map((c) => c.id),
        view: locType === 'interior' ? 'interior' : 'exterior',
        ...(visualJob ? { visualJob } : {}),
        ...(finalYearStamp ? { yearStamp: finalYearStamp } : {}),
      };
    });

    return {
      index: planned.index,
      narratorLine: planned.narratorLine,
      estimatedSeconds: planned.estimatedSeconds,
      beats: polishedBeats,
      ...(scenePlanEntry?.timeOfDay ? { timeOfDay: scenePlanEntry.timeOfDay } : {}),
      lightingState: scenePlanEntry?.lightingMood || plannedSceneLoc?.moodTag || styleProfile.lighting,
    };
  });
}

function buildResultObject(params: {
  req: GenerateStoryRequest;
  title: string;
  bible: StoryBible;
  styleProfile: StyleProfile;
  archetype: StoryArchetype;
  scenes: Scene[];
  timingSource: 'actual' | 'estimated';
  totalPlannedScenes: number;
  isPartial: boolean;
  stageLabel?: string;
}): StoryGenerationResult {
  const { req, title, bible, styleProfile, archetype, scenes, timingSource, totalPlannedScenes, isPartial, stageLabel } = params;
  const totalDurationSeconds =
    Math.round(scenes.reduce((sum, sc) => sum + (sc.estimatedSeconds || 0), 0) * 10) / 10;

  const characterSheet: Record<string, string> = {};
  for (const c of bible.cast) {
    characterSheet[c.name] = `${c.role}: ${c.visualLock}`;
  }

  const locationSheet: Record<string, string> = {};
  for (const l of bible.locations) {
    const tag = l.locationType === 'interior' ? 'Interior' : 'Exterior';
    locationSheet[l.name] = `[${tag}] ${l.visualLock}`;
  }

  return {
    title,
    totalDurationSeconds,
    styleProfile,
    characterSheet,
    locationSheet,
    scenes,
    generationMode: 'image',
    yearStamp: true,
    autoSubtitles: req.autoSubtitles || undefined,
    storyMode: 'auto',
    resolvedArchetype: archetype,
    loopEndingToHook: req.loopEndingToHook || undefined,
    storyBible: bible,
    timingSource,
    ...(isPartial
      ? {
          progress: {
            completedScenes: scenes.length,
            totalPlannedScenes,
            isPartial: true,
            stageLabel,
          },
        }
      : {}),
  };
}

export async function executeImageStoryboardPipeline(
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  onPartialResult?: OnPartialStoryCallback
): Promise<StoryGenerationResult> {
  if (userSignal?.aborted) {
    throw new DOMException('Cancelled by user', 'AbortError');
  }

  // Embedded defaults locked for Text-to-Image
  const normalizedReq: GenerateStoryRequest = {
    ...req,
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };

  onStatusMessage?.('Splitting script into phrase-safe beats...');
  const plan = planNarrationClips(normalizedReq);
  if (plan.totalWords === 0 || plan.plannedScenes.length === 0) {
    throw new Error('Story script cannot be empty.');
  }

  const aspectFlag: '--ar 9:16' | '--ar 16:9' = normalizedReq.format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const checkpointKey = buildCheckpointKey(
    plan.cleanNarration,
    plan.authorNotes,
    normalizedReq.format || 'short',
    'image',
    normalizedReq.modelQuality || 'standard',
    normalizedReq.characterStyle,
    undefined,
    undefined,
    undefined,
    {
      beatMode: normalizedReq.beatMode,
      customScenes: normalizedReq.customScenes,
      yearStamp: true,
      storyMode: 'auto',
      loopEndingToHook: normalizedReq.loopEndingToHook,
      platform: normalizedReq.platform,
      durationMode: normalizedReq.durationMode,
      durationSeconds: normalizedReq.durationSeconds,
      quotaSaverMode: normalizedReq.quotaSaverMode,
      autoSubtitles: normalizedReq.autoSubtitles,
    }
  );
  const subtitleSpec = normalizedReq.autoSubtitles
    ? buildSubtitleStyleSpec(normalizedReq.platform, aspectFlag)
    : undefined;

  await hydrateAllIndexedDbStorage();
  const existingCkpt = getGroundedCheckpoint(checkpointKey);
  let bible: StoryBible;
  let styleProfile: StyleProfile;
  let title: string;
  let archetype: StoryArchetype;
  const completedScenes: Scene[] = [];

  const activeModelId = resolveGeminiModelId(normalizedReq.modelQuality);
  const bibleThinkingLevel = resolveThinkingLevelForStage(activeModelId, 'bible');
  const shotPlanThinkingLevel = resolveThinkingLevelForStage(activeModelId, 'shotPlan');
  const promptWriteThinkingLevel = resolveThinkingLevelForStage(activeModelId, 'promptWrite');

  const allowSolidBackdrop = userExplicitlyRequestsSolidBackdrop(normalizedReq.characterStyle);
  if (existingCkpt?.bible && existingCkpt.totalWords === plan.totalWords) {
    bible = {
      ...existingCkpt.bible,
      locations: existingCkpt.bible.locations.map((loc) =>
        loc.locationType === 'exterior'
          ? {
              ...loc,
              visualLock: stripSolidBackdropPhrases(loc.visualLock, allowSolidBackdrop) || loc.visualLock,
              ...(loc.exteriorLock
                ? { exteriorLock: stripSolidBackdropPhrases(loc.exteriorLock, allowSolidBackdrop) || loc.exteriorLock }
                : {}),
              ...(loc.fixedElements
                ? {
                    fixedElements: loc.fixedElements
                      .map((el) => stripSolidBackdropPhrases(el, allowSolidBackdrop))
                      .filter(Boolean),
                  }
                : {}),
            }
          : loc
      ),
    };
    archetype = bible.archetype || 'character_narrative';
    title = sanitizeStoryTitle(bible.storyGist, normalizedReq.story);
    const rawResumedArtStyle =
      cleanStyleDescription(normalizedReq.characterStyle || '') ||
      cleanStyleDescription(bible.worldStyle || '') ||
      bible.worldStyle;
    const lightingFreeResumedArtStyle = stripLightingFromArtStyle(rawResumedArtStyle) || rawResumedArtStyle;
    const resumedArtStyle =
      stripSolidBackdropPhrases(lightingFreeResumedArtStyle, allowSolidBackdrop) || lightingFreeResumedArtStyle;
    const lightingFreeResumedStyleTag = stripLightingFromArtStyle(bible.styleTag || '') || resumedArtStyle;
    const resumedStyleTag =
      stripSolidBackdropPhrases(lightingFreeResumedStyleTag, allowSolidBackdrop) || resumedArtStyle;
    styleProfile = {
      artStyle: resumedArtStyle,
      styleTag: resumedStyleTag,
      colorPalette: bible.colorPalette,
      lighting: bible.lighting,
      era: bible.era,
      setting: bible.locations[0]?.name || 'Story setting',
      eraAndSetting: `${bible.era || 'Contemporary'} - ${bible.locations[0]?.name || 'Story setting'}`,
      styleFamily: bible.styleFamily,
    };
    if (Array.isArray(existingCkpt.completedScenes)) {
      completedScenes.push(...existingCkpt.completedScenes);
    }
    onStatusMessage?.(
      `Resuming from saved Story Bible (${completedScenes.length}/${plan.plannedScenes.length} scenes done)...`
    );
  } else {
    if (existingCkpt) clearGroundedCheckpoint(checkpointKey);
    onStatusMessage?.('Building Story Bible...');
    const biblePrompt = buildCompactBiblePrompt(normalizedReq, plan.plannedScenes, plan.authorNotes);
    const isRecoverableOutputErr = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /truncated at the output token limit|runaway repetition loop|exceeded \d+ characters/i.test(msg);
    };
    let rawBible: RawBible;
    try {
      rawBible = await executeGeminiSchemaCall<RawBible>({
        apiKey,
        prompt: biblePrompt,
        modelQuality: normalizedReq.modelQuality,
        responseSchema: COMPACT_BIBLE_SCHEMA,
        thinkingLevel: bibleThinkingLevel,
        maxTokens: 16384,
        maxStreamChars: 32000,
        errorContext: 'Building Story Bible',
        userSignal,
        onStatusMessage,
      });
    } catch (err) {
      if (!isRecoverableOutputErr(err) || userSignal?.aborted) throw err;
      onStatusMessage?.('Story Bible looped or hit output limit; retrying with tighter focus...');
      rawBible = await executeGeminiSchemaCall<RawBible>({
        apiKey,
        prompt: `${biblePrompt}\n\nANTI-REPETITION: Keep JSON concise and finish the object cleanly. Do NOT repeat phrases or entries.`,
        modelQuality: normalizedReq.modelQuality,
        responseSchema: COMPACT_BIBLE_SCHEMA,
        thinkingLevel: bibleThinkingLevel,
        maxTokens: 16384,
        maxStreamChars: 32000,
        errorContext: 'Building Story Bible',
        userSignal,
        onStatusMessage,
      });
    }
    const normalized = normalizeCompactBible(
      rawBible,
      normalizedReq,
      plan.plannedScenes[0]?.narratorLine,
      plan.plannedScenes.map((s) => s.narratorLine),
      allowSolidBackdrop
    );
    bible = normalized.bible;
    styleProfile = normalized.styleProfile;
    title = normalized.title;
    archetype = normalized.archetype;

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes: plan.plannedScenes,
      completedScenes: [],
    });
  }

  // Call 2: 1-call full-story Shot Plan (graceful fallback if offline/mocked)
  const shotPlanRegistry: ShotPlanEntityRegistry = {
    cast: bible.cast.map((c) => ({ id: c.id, name: c.name, cue: c.shortLock })),
    locations: bible.locations.map((l) => ({ id: l.id, name: l.name, cue: l.exteriorLock || l.interiorLock || l.visualLock })),
    props: (bible.props || []).map((p) => ({ id: p.id, name: p.name, cue: p.shortLock })),
  };
  const shotPlanInputs: ShotPlanBeatInput[] = [];
  let globalBeatIdx = 0;
  for (const sc of plan.plannedScenes) {
    for (const b of sc.beats) {
      globalBeatIdx++;
      shotPlanInputs.push({
        beatIndex: globalBeatIdx,
        sceneIndex: sc.index,
        beatInScene: b.beatIndex,
        narrationSpan: b.textSpan,
        durationSec: b.estimatedSeconds,
      });
    }
  }
  let shotPlan: StoryShotPlan;
  if (
    existingCkpt?.totalWords === plan.totalWords &&
    existingCkpt?.shotPlan &&
    Array.isArray(existingCkpt.shotPlan.beats) &&
    existingCkpt.shotPlan.beats.length > 0
  ) {
    shotPlan = existingCkpt.shotPlan;
    onStatusMessage?.('Resuming saved shot plan...');
  } else {
    try {
      onStatusMessage?.('Planning visual shots across storyboard...');
      const rawShotPlan = await executeGeminiSchemaCall<unknown>({
        apiKey,
        prompt: buildShotPlanPrompt({
          beats: shotPlanInputs,
          registry: shotPlanRegistry,
          mode: 'image',
          storyTitle: title,
        }),
        modelQuality: normalizedReq.modelQuality,
        responseSchema: STORY_SHOT_PLAN_RESPONSE_SCHEMA,
        thinkingLevel: shotPlanThinkingLevel,
        maxTokens: 16384,
        maxStreamChars: Math.max(24000, shotPlanInputs.length * 1800),
        errorContext: 'Planning storyboard shots',
        userSignal,
        onStatusMessage,
      });
      shotPlan = enforceShotPlanDiversity(
        parseAndValidateShotPlan(rawShotPlan, shotPlanRegistry, 'image')
      );
    } catch (err) {
      if (userSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      shotPlan = enforceShotPlanDiversity(
        buildFallbackShotPlan(shotPlanInputs, shotPlanRegistry, 'image')
      );
    }
    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes: plan.plannedScenes,
      shotPlan,
      completedScenes,
    });
  }
  const shotPlanByKey = new Map<string, PlannedBeatShot>();
  for (const sp of shotPlan.beats) {
    shotPlanByKey.set(`${sp.sceneIndex}:${sp.beatInScene}`, sp);
  }
  const earliestPlanned = computeEarliestShotPlanScenes(shotPlan);
  for (const member of bible.cast) {
    const earliest = earliestPlanned.cast.get(member.id);
    if (earliest !== undefined && (!member.firstSceneIndex || earliest < member.firstSceneIndex)) {
      member.firstSceneIndex = earliest;
    }
  }
  for (const loc of bible.locations) {
    const earliest = earliestPlanned.locations.get(loc.id);
    if (earliest !== undefined && (!loc.firstSceneIndex || earliest < loc.firstSceneIndex)) {
      loc.firstSceneIndex = earliest;
    }
  }
  for (const prop of bible.props || []) {
    const earliest = earliestPlanned.props.get(prop.id);
    if (earliest !== undefined && (!prop.firstSceneIndex || earliest < prop.firstSceneIndex)) {
      prop.firstSceneIndex = earliest;
    }
  }

  const completedIdxSet = new Set(completedScenes.map((s) => s.index));
  const remainingScenes = plan.plannedScenes.filter((sc) => !completedIdxSet.has(sc.index));
  const batches = splitScenesIntoBatches(remainingScenes, 12);

  for (let i = 0; i < batches.length; i++) {
    if (userSignal?.aborted) {
      throw new DOMException('Cancelled by user', 'AbortError');
    }
    const batch = batches[i];
    const firstIdx = batch[0].index;
    const lastIdx = batch[batch.length - 1].index;
    const stageLabel =
      batch.length === 1
        ? `Writing Scene ${firstIdx} of ${plan.plannedScenes.length}...`
        : `Writing Scenes ${firstIdx}-${lastIdx} of ${plan.plannedScenes.length}...`;
    onStatusMessage?.(stageLabel);

    const lastCompleted = completedScenes[completedScenes.length - 1];
    const recentCompletedBeats = completedScenes.flatMap((s) => s.beats || []).slice(-2);
    const prevBeat = recentCompletedBeats[recentCompletedBeats.length - 1];
    const recentAngles = recentCompletedBeats
      .map((bt) => bt.cameraAngle || 'Eye-Level')
      .join(' -> ');
    let darkActive = false;
    for (const cs of completedScenes) {
      const cn = cs.narratorLine || '';
      if (/\b(?:morning|dawn|sunrise|daybreak|next\s+day|noon|midday|years?\s+later|decades?\s+later|months?\s+later|weeks?\s+later|today|nowadays)\b/i.test(cn)) {
        darkActive = false;
      }
      if (/\b(?:midnight|turned\s+off\s+the\s+streetlights?|pitch\s+dark|power\s+outage|blackout|night\s+fell|in\s+the\s+dark\s+of\s+night)\b/i.test(cn)) {
        darkActive = true;
      }
    }
    const ongoingLightNote = darkActive
      ? 'Ongoing Night/Blackout State: keep lights dark/unlit (no sunlight or glowing overhead fluorescents unless narration restores power or jumps to morning).'
      : '';
    let prevBeatSummary: string | undefined;
    if (prevBeat && lastCompleted) {
      const prevLoc = prevBeat.locationId ? bible.locations.find((l) => l.id === prevBeat.locationId) : undefined;
      const castNameById = new Map(bible.cast.map((c) => [c.id, c.name]));
      const activeStates = (bible.stateTimeline || [])
        .filter(
          (st) =>
            st.fromSceneIndex <= lastCompleted.index &&
            (!st.untilSceneIndex || lastCompleted.index <= st.untilSceneIndex)
        )
        .map((st) => `${castNameById.get(st.castId) || st.castId}: ${st.condition}`)
        .join('; ');
      prevBeatSummary = [
        `Scene ${lastCompleted.index} Beat ${prevBeat.beatIndex}`,
        `Shot: ${prevBeat.shotType || 'Shot'} (${prevBeat.cameraAngle || 'Eye-Level'})`,
        recentAngles ? `Recent Angles: ${recentAngles} (avoid 3+ Eye-Level in a row)` : '',
        prevLoc ? `Location: ${prevLoc.name} [${(prevLoc.locationType || 'exterior').toUpperCase()}]` : '',
        prevLoc?.moodTag ? `Lighting: ${prevLoc.moodTag}` : '',
        ongoingLightNote,
        prevBeat.visualJob ? `Last Visual: ${prevBeat.visualJob}` : `Line: "${prevBeat.textSpan}"`,
        activeStates ? `Active State Changes (layer onto locked outfit): ${activeStates}` : '',
        'Format Reminder: Open EVERY prompt with Shot Framing + Camera Angle + Subject & Action; put Art Style last.',
      ]
        .filter(Boolean)
        .join(' | ');
    }

    const lastPlannedIndex = plan.plannedScenes[plan.plannedScenes.length - 1]?.index;
    const isFinalBatch = Boolean(lastPlannedIndex && batch.some((sc) => sc.index === lastPlannedIndex));
    let loopOpeningHook: string | undefined;
    if (normalizedReq.loopEndingToHook && isFinalBatch && plan.plannedScenes.length > 1) {
      const openingBeat = completedScenes.find((s) => s.index === 1)?.beats?.[0];
      const openingPlanned = plan.plannedScenes[0]?.beats?.[0];
      loopOpeningHook = openingBeat
        ? `${openingBeat.shotType || 'Wide Establishing'}, ${openingBeat.visualJob || openingBeat.textSpan}`
        : openingPlanned
          ? `"${openingPlanned.textSpan}"`
          : undefined;
    }

    const isRecoverableImageBatchErr = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /truncated at the output token limit|runaway repetition loop|exceeded \d+ characters/i.test(msg);
    };
    const runImageBatchWithRetry = async (
      subBatch: PlannedClipScene[],
      subPrevSummary: string | undefined,
      subLoopHook: string | undefined,
      hasRetriedSingle: boolean,
      antiRepeatHint = false
    ): Promise<RawBatch> => {
      const subStart = subBatch[0].index;
      const subEnd = subBatch[subBatch.length - 1].index;
      const subLabel = subStart === subEnd ? `Scene ${subStart}` : `Scenes ${subStart}-${subEnd}`;
      const subBeatCount = subBatch.reduce((sum, sc) => sum + sc.beats.length, 0);
      const maxStreamChars = Math.max(24000, subBeatCount * 3500);
      const basePrompt = buildBatchPromptsRequest(
        subBatch,
        bible,
        styleProfile,
        aspectFlag,
        subPrevSummary,
        subLoopHook,
        shotPlanByKey
      );
      const requestPrompt = antiRepeatHint
        ? `${basePrompt}\n\nANTI-REPETITION: Output concise valid JSON only. Do NOT repeat phrases, sentences, or beats. Finish the JSON object cleanly.`
        : basePrompt;
      const systemInstruction = buildImageBatchSystemInstruction(styleProfile, aspectFlag, bible);
      try {
        return await executeGeminiSchemaCall<RawBatch>({
          apiKey,
          prompt: requestPrompt,
          systemInstruction,
          modelQuality: normalizedReq.modelQuality,
          responseSchema: DIRECT_BATCH_SCHEMA,
          thinkingLevel: promptWriteThinkingLevel,
          maxTokens: 16384,
          maxStreamChars,
          errorContext: `Writing ${subLabel}`,
          userSignal,
          onStatusMessage,
        });
      } catch (err) {
        if (!isRecoverableImageBatchErr(err) || userSignal?.aborted) {
          throw err;
        }
        if (subBatch.length > 1) {
          const mid = Math.ceil(subBatch.length / 2);
          const left = subBatch.slice(0, mid);
          const right = subBatch.slice(mid);
          onStatusMessage?.(
            `${subLabel} looped or hit output limit; splitting into smaller batches to recover...`
          );
          const leftRaw = await runImageBatchWithRetry(left, subPrevSummary, undefined, false, true);
          const leftLast = left[left.length - 1];
          const leftRawLastScene = Array.isArray(leftRaw?.scenes) ? leftRaw.scenes[leftRaw.scenes.length - 1] : undefined;
          const leftRawLastBeats = Array.isArray(leftRawLastScene?.beats) ? leftRawLastScene.beats : [];
          const leftLastAngles = leftRawLastBeats
            .slice(-2)
            .map((b) => b.cameraAngle || 'Eye-Level')
            .join(' -> ');
          const leftLastBeat = leftRawLastBeats[leftRawLastBeats.length - 1];
          const rightSummary = [
            `Scene ${leftLast.index} ended narration: "${leftLast.narratorLine}".`,
            leftLastAngles ? `Recent Angles: ${leftLastAngles} (vary away from 3+ Eye-Level).` : '',
            leftLastBeat?.locationId ? `Location: ${leftLastBeat.locationId}` : '',
            'Maintain active character states and ongoing lighting continuity.',
          ]
            .filter(Boolean)
            .join(' | ');
          const rightRaw = await runImageBatchWithRetry(right, rightSummary, subLoopHook, false, true);
          return {
            scenes: [
              ...(Array.isArray(leftRaw?.scenes) ? leftRaw.scenes : []),
              ...(Array.isArray(rightRaw?.scenes) ? rightRaw.scenes : []),
            ],
          };
        }
        if (!hasRetriedSingle) {
          onStatusMessage?.(`Scene ${subStart} looped or hit output limit; retrying with tighter focus...`);
          return runImageBatchWithRetry(subBatch, subPrevSummary, subLoopHook, true, true);
        }
        throw err;
      }
    };

    const rawBatch = await runImageBatchWithRetry(batch, prevBeatSummary, loopOpeningHook, false);

    const mappedRawScenes: Scene[] = (Array.isArray(rawBatch.scenes) ? rawBatch.scenes : []).map(
      (rs, rsIdx) => ({
        index: typeof rs.sceneIndex === 'number' ? rs.sceneIndex : batch[rsIdx]?.index || rsIdx + 1,
        narratorLine: batch[rsIdx]?.narratorLine || '',
        estimatedSeconds: batch[rsIdx]?.estimatedSeconds || 0,
        beats: (Array.isArray(rs.beats) ? rs.beats : []).map((rb, rbIdx) => ({
          beatIndex: typeof rb.beatIndex === 'number' ? rb.beatIndex : rbIdx + 1,
          textSpan: '',
          imagePrompt: typeof rb.imagePrompt === 'string' ? rb.imagePrompt : '',
          estimatedSeconds: 0,
          shotType: typeof rb.shotType === 'string' ? rb.shotType : undefined,
          cameraAngle: typeof rb.cameraAngle === 'string' ? rb.cameraAngle : undefined,
          locationId: typeof rb.locationId === 'string' ? rb.locationId : undefined,
          castIds: Array.isArray(rb.castIds) ? rb.castIds.filter((x): x is string => typeof x === 'string') : [],
          yearStamp: typeof rb.yearStamp === 'string' ? rb.yearStamp : undefined,
          visualJob: typeof rb.visualFocus === 'string' ? rb.visualFocus : undefined,
        })),
      })
    );

    const polishedBatch = validateAndPolishImageScenes(
      mappedRawScenes,
      batch,
      bible,
      styleProfile,
      aspectFlag,
      subtitleSpec,
      shotPlanByKey
    );

    completedScenes.push(...polishedBatch);
    completedScenes.sort((a, b) => a.index - b.index);

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes: plan.plannedScenes,
      shotPlan,
      completedScenes,
    });

    if (onPartialResult && i < batches.length - 1) {
      onPartialResult(
        buildResultObject({
          req: normalizedReq,
          title,
          bible,
          styleProfile,
          archetype,
          scenes: [...completedScenes],
          timingSource: plan.timingSource,
          totalPlannedScenes: plan.plannedScenes.length,
          isPartial: true,
          stageLabel,
        })
      );
    }
  }

  // Run lightweight offline continuity check (zero API calls)
  const detectedIssues = findImageContinuityIssues(completedScenes, bible);
  let finalScenes = completedScenes;

  if (detectedIssues.length > 0) {
    if (!normalizedReq.quotaSaverMode && !userSignal?.aborted) {
      const polishRun = await polishFlaggedImageScenes({
        scenes: finalScenes,
        plannedScenes: plan.plannedScenes,
        bible,
        styleProfile,
        aspectFlag,
        subtitleSpec,
        shotPlanByKey,
        apiKey,
        modelQuality: normalizedReq.modelQuality,
        initialIssues: detectedIssues,
        userSignal,
        onStatusMessage,
        throwOnAllChunksFailed: false,
      });
      finalScenes = polishRun.scenes;
    } else {
      finalScenes = stampImageContinuityIssues(finalScenes, detectedIssues);
    }
  }

  onStatusMessage?.('Finalizing prompts...');
  clearGroundedCheckpoint(checkpointKey);

  return buildResultObject({
    req: normalizedReq,
    title,
    bible,
    styleProfile,
    archetype,
    scenes: finalScenes,
    timingSource: plan.timingSource,
    totalPlannedScenes: plan.plannedScenes.length,
    isPartial: false,
  });
}

export interface ImageContinuityIssue {
  sceneIndex: number;
  beatIndex: number;
  code:
    | 'early_cast_spoiler'
    | 'early_location_spoiler'
    | 'location_whiplash'
    | 'duplicate_consecutive_beat'
    | 'style_contamination'
    | 'snake_case_leak'
    | 'missing_beat_action'
    | 'age_state_contradiction'
    | 'unfilmable_abstraction'
    | 'stray_year_stamp'
    | 'omitted_state_lock'
    | 'lighting_contradiction'
    | 'teleported_prop'
    | 'unnamed_aged_character'
    | 'spatial_grammar_glitch'
    | 'repeated_angle_run'
    | 'missing_character_appearance'
    | 'prop_color_drift'
    | 'zone_conflict'
    | 'camera_contradiction'
    | 'wardrobe_drift'
    | 'withheld_spoiler'
    | 'missing_named_entity'
    | 'prop_state_contradiction'
    | 'location_state_contradiction'
    | 'missing_location_anchor'
    | 'scene_setting_mismatch'
    | 'flat_emotion_label'
    | 'missing_exact_reference_name'
    | 'empty_establishing_run';
  message: string;
}

const STATE_MARKER_STOPWORDS = new Set([
  'wearing', 'dressed', 'visibly', 'visible', 'with', 'from', 'across', 'around', 'over', 'under',
  'heavy', 'light', 'dark', 'small', 'large', 'tiny', 'left', 'right', 'body', 'face', 'hand',
  'hands', 'eyes', 'head', 'hair', 'warm', 'cold', 'soft', 'hard', 'dusty', 'dirty', 'clean',
  'torn', 'stained', 'wrapped', 'tied', 'bound', 'holding', 'carrying', 'still', 'both', 'some',
  'into', 'onto', 'upon', 'near', 'back', 'front', 'side', 'long', 'short',
]);

function hasCoreArtStyle(prompt: string, artStyle: string): boolean {
  const styleClean = artStyle.trim();
  if (!styleClean) return true;
  if (new RegExp(escapeRegExp(styleClean), 'i').test(prompt)) return true;
  const promptLow = prompt.toLowerCase();
  // Require the leading medium prefix tokens (e.g. "ps1", "retro" for PS1 retro low-poly 3D) so surface-only echoes never drop the art style name
  const leadTokens = styleClean
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !PROMPT_STOPWORDS.has(w))
    .slice(0, 2);
  if (leadTokens.length > 0 && !leadTokens.every((t) => promptLow.includes(t))) {
    return false;
  }
  const tokens = styleClean
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !PROMPT_STOPWORDS.has(w));
  if (tokens.length === 0) return true;
  let matched = 0;
  for (const t of tokens) {
    if (promptLow.includes(t)) matched += 1;
  }
  return matched >= Math.max(1, Math.ceil(tokens.length * 0.5));
}

export function extractStateMarkerWords(condition: string): string[] {
  return Array.from(
    new Set(
      condition
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !STATE_MARKER_STOPWORDS.has(w) && !PROMPT_STOPWORDS.has(w))
    )
  );
}

function isCanonicalAngleLabel(angle: string): boolean {
  const normalized = angle.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized) return false;
  return ANGLE_LABELS.some((entry) => {
    if (normalized === entry.label.toLowerCase()) return true;
    const match = normalized.match(entry.re);
    return Boolean(match && match[0].length === normalized.length);
  });
}

function normalizeKnownAngleLabel(angle: string): string {
  const trimmed = angle.trim().replace(/\s+/g, ' ');
  for (const entry of ANGLE_LABELS) {
    const match = trimmed.match(entry.re);
    if (match && match[0].length === trimmed.length) {
      return entry.label;
    }
  }
  return trimmed;
}

const ANGLE_LABELS: Array<{ re: RegExp; label: string }> = [
  { re: /\bover[-\s](?:the[-\s])?shoulder\b/i, label: 'Over-the-Shoulder' },
  { re: /\bbird'?s?[-\s]eye\b/i, label: "Bird's-Eye" },
  { re: /\bworm'?s?[-\s]eye\b/i, label: "Worm's-Eye" },
  { re: /\bdutch\s+angle\b/i, label: 'Dutch Angle' },
  { re: /\boverhead\b(?!\s+(?:fluorescent|lights?|lighting|lamps?|tubes?|fixtures?|beams?|sunlight|sun|clouds?|ceiling|wires?|cables?))/i, label: 'Overhead' },
  { re: /\blow[-\s]angle\b/i, label: 'Low-Angle' },
  { re: /\bhigh[-\s]angle\b/i, label: 'High-Angle' },
  { re: /\beye[-\s]level\b/i, label: 'Eye-Level' },
];

const SHOT_TYPE_LABELS: Array<{ re: RegExp; label: string }> = [
  { re: /^extreme\s+close[-\s]up\b/i, label: 'Extreme Close-Up' },
  { re: /^medium\s+close[-\s]up\b/i, label: 'Medium Close-Up' },
  { re: /^close[-\s]up\b/i, label: 'Close-Up' },
  { re: /^wide\s+establishing\b/i, label: 'Wide Establishing' },
  { re: /^medium\s+wide(?:\s+shot)?\b/i, label: 'Medium Wide Shot' },
  { re: /^medium\b(?:\s+(?:low|high|eye|overhead|dutch|over|bird|worm)[-\s\w]*)?\s+shot\b/i, label: 'Medium Shot' },
  { re: /^wide\b(?:\s+(?:low|high|eye|overhead|dutch|over|bird|worm)[-\s\w]*)?\s+shot\b/i, label: 'Wide Shot' },
];

function inferFramingAndAngleFromPrompt(prompt: string): { shotType?: string; cameraAngle?: string } {
  const lead = prompt.trim().slice(0, 72);
  const openingClause = lead.split(/\s+of\s+|[.,;]/i)[0] || lead.slice(0, 48);
  let cameraAngle: string | undefined;
  let earliestIdx = Number.POSITIVE_INFINITY;
  for (const entry of ANGLE_LABELS) {
    const match = openingClause.match(entry.re);
    if (match && typeof match.index === 'number' && match.index < earliestIdx) {
      earliestIdx = match.index;
      cameraAngle = entry.label;
    }
  }
  let shotType: string | undefined;
  for (const entry of SHOT_TYPE_LABELS) {
    if (entry.re.test(lead)) {
      shotType = entry.label;
      break;
    }
  }
  return { shotType, cameraAngle };
}

export const AGE_STATE_CONTRADICTION_RE =
  /\b(?:infant|newborn|baby|toddler)(?:\s+(?:god|goddess|boy|girl|child|son|daughter|heir))?\s+(?:with|having|bearing|displaying|showing)\s+(?:an?\s+)?(?:athletic\s+build|muscular(?:\s+build)?|broad[-\s]shouldered|bearded|full[-\s]grown)\b|\byoung\s+(?:girl|boy)\b[^.!?]{0,65}\b(?:wrapped\s+in\s+(?:a\s+)?(?:soft\s+|warm\s+)?(?:white\s+)?(?:woolen\s+)?blanket\s+in\s+(?:her|his)\s+arms|swaddled\s+in\s+(?:her|his)\s+arms|newborn\s+(?:baby|infant|daughter|son))\b/i;

const UNFILMABLE_ABSTRACTION_RE =
  /\b(?:as\s+(?:he|she|they)\s+believes?|highlights?\s+(?:his|her|their)\s+transformation|highlighting\s+the\b|capturing\s+a\s+moment\s+of\b|structural\s+anchors?|conveying\s+(?:[a-z]+\s+){0,2}(?:confusion|dread|fear|grief|strain|tension|emotion|feeling|panic|sorrow|despair|anxiety|disorientation)|expression\s+shifting\s+from\b|unseen\s+(?:(?:divine|magical|dark|mystical)\s+)?(?:pressure|force|influence|power|presence|hum)|resonates?\s+through|internal\s+struggle|sense\s+of\s+(?:destiny|authority|purpose|dread|urgency|calm|unease|foreboding|resolve|duty|wonder|depth)|(?:feeling|rush|lingering)\s+(?:of\s+)?dread|lingering\s+dread|quiet\s+ache(?:\s+of\s+[a-z]+)?|pale\s+chill\s+of\s+[a-z]+|sharp\s+jolt\s+of\s+[a-z]+|cold\s+knot\s+of\s+[a-z]+|crushing\s+burden\s+of\s+[a-z]+|aching\s+hollow\s+chest|weight\s+of\s+memory|faint\s+tremor|distant\s+rumble\s+of\s+[a-z]+|realizes?\s+that|decides?\s+that|symboliz(?:e|es|ing)\s+[^.,;!?]{1,40}|representing\s+(?:the\s+)?(?:passage|history|time|legacy|struggle|empires?|memory|past|loss|hope|freedom)|signif(?:y|ies|ying)\b|blur\s+of\s+motion|motion\s+blur|(?:floorboards?|wood|boards?|hinges?|stairs?|beams?|timber|rafters?|hull|steel|roof|joists?|girders?|shed|barn|house|cabin|hut|building|structure|walls?)\s+(?:creak(?:s|ed|ing)?|groan(?:s|ed|ing)?)|structural\s+groaning|(?:groaning|creaking)\s+(?:[a-z-]+\s+){0,3}(?:beams?|wood|timber|rafters?|floorboards?|hull|steel|roof|joists?|girders?|support)|metallic\s+whine|eerie\s+silence|silence\s+echo(?:ed|es|ing)?|continues?\s+to\s+persist|radiates?\s+(?:a\s+)?quiet\s+strength|embodies?\s+(?:the\s+)?spirit|to\s+represent\s+(?:[a-z0-9]+\s+){1,4}(?:hours?|days?|weeks?|months?|years?|time|labor|passage|struggle)|time\s+stands\s+still|collective\s+unease|seems?\s+forgotten|transformative\s+sensation|visual\s+environment|absolute\s+clarity|praying\s+(?:the\s+)?[a-z]+\s+(?:above\s+)?stay|clicking\s+into\s+motion|click\s+to\s+a\s+halt|heavy\s+click|loud\s+crashing\s+sound|crashing\s+sound|listens?\s+to\s+the\s+sounds?\s+of\b|the\s+sounds?\s+of\s+(?:heavy\s+)?[a-z]+\b|flicker(?:s|ing)?\s+out\s+one\s+by\s+one|spin(?:s|ning)?\s+rapidly|as\s+the\s+(?:scene|shot|frame)\s+cuts?|reflecting\s+on\s+(?:a\s+)?(?:[a-z]+,?\s+){0,3}memor(?:y|ies)|moment\s+of\s+introspection)\b/i;

const SPATIAL_LOCK_PASTE_RE =
  /\b(?:stepping|standing|walking|pacing|kneeling|sitting|resting)\s+(?:firmly\s+|softly\s+|quietly\s+|slowly\s+)?onto\s+(?:an?|the)\s+(?:[a-z0-9-]+,?\s+){0,5}(?:interior\s+room|room|interior|hallway|chamber|building)\b/i;

const POWER_OUTAGE_NARR_RE =
  /\b(?:power\s+outage|blackout|turned\s+off\s+the\s+streetlights?|shut\s+off\s+the\s+(?:streetlights?|lights?|power)|streetlights?\s+went\s+out)\b/i;
const ACTIVE_FLUORESCENT_RE =
  /\b(?!unlit\b|dead\b|dark\b|extinguished\b|off\b|non[-\s]working\b)(?:(?:flickering|glowing|bright|harsh|buzzing|humming|lit)\s+)?(?:overhead\s+)?fluorescent(?:\s+(?:tubes?|lights?|lighting|lamps?|fixtures?))?\b/i;
const ACTIVE_ARTIFICIAL_OVERHEAD_RE =
  /\b(?:harsh|bright|glaring|blazing)\s+artificial\s+overhead\s+lighting\b/i;
const NEGATED_FLUORESCENT_RE =
  /\b(?:unlit|dead|dark|extinguished|off|non[-\s]working|broken|shut[-\s]off|no|without)\s+(?:overhead\s+)?fluorescent\b/i;
const NEGATED_OVERHEAD_RE =
  /\b(?:fading|failing|dying|dimming|extinguished|unlit|dead|off|without|no)\s+artificial\s+overhead\s+lighting\b|\bartificial\s+overhead\s+lighting\s+(?:fades?|dies?|dims?|flickers?\s+out)\b/i;

export const STRAY_LETTERING_YEAR_RE =
  /(?:title[-\s]card(?:\s+overlay)?(?:\s+lettering)?(?:[^.!?]{0,45}?)\b(?:reads|reading|spelling|displays|displaying|shows|showing)\s+["']?((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2})\b|(?:title[-\s]card|letterpress|serif|sans[-\s]serif|typewriter|font|paper\s+rectangle|cardboard|scrap|plaque|plate|banner|stamp|note|sign|label|block\s+letters?|mosaic\s+letters?|carved\s+letters?|gold[-\s]leaf\s+letters?|imperial\s+[a-z\s]{0,20}letters?|lettering|letters?)(?:[^.!?]{0,95}?)\b(?:reads|reading|spelling|displays|displaying|shows|showing|featuring\s+the\s+text|with\s+the\s+text|text|written|inscribed|printed)\s+["']?(1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))["']?)/i;

const CHAINED_SPAN_RE = /\b(?:were\s+chained|chained\s+(?:inside|to|up|in))\b/i;
const CHAINED_VISUAL_RE = /\b(?:chains?|shackles?|shackled|fetters?|manacles?|bound\s+in\s+iron)\b/i;

const PREGNANCY_SPAN_RE = /\bpregnant\b/i;
const PREGNANCY_VISUAL_RE =
  /\b(?:pregnant|pregnancy|rounded\s+(?:belly|stomach|abdomen)|swollen\s+(?:belly|stomach|abdomen)|expectant|cradl(?:e|es|ed|ing)\s+(?:her\s+)?(?:belly|stomach|abdomen|waist))\b/i;

const SWALLOW_SPAN_RE =
  /\b(?:swallow(?:ed|s|ing)?|devour(?:ed|s|ing)?)\b(?!\s+(?:the\s+|an?\s+)?(?:horizon|sky|clouds?|fog|mist|darkness|night|shadows?|city|street|road|valley|mountains?|landscape|shore|coastline|sun|moon|stars?|light|silence|sound|voice|scream|fear|grief|pride|words?|smoke|flames?)\b)/i;
const SWALLOW_VISUAL_RE =
  /\b(?:open\s+mouth|mouth\s+(?:wide|open)|jaws?\s+(?:wide|open)|swallow(?:s|ed|ing)?|devour(?:s|ed|ing)?|consum(?:es|ed|ing)|head\s+tilted\s+back|tilts?\s+(?:his|her|their)\s+head\s+back|lower(?:s|ed|ing)\s+[^.]{0,45}\b(?:mouth|jaws)|drop(?:s|ped|ping)\s+[^.]{0,45}\b(?:mouth|jaws)|gulp(?:s|ed|ing))\b/i;

const FREED_SPAN_RE = /\b(?:freed|unshackl(?:ed|es|ing)|released\s+from\s+chains)\b/i;
const FREED_VISUAL_RE =
  /\b(?:broken\s+chains?|broken\s+fragments?|shatter(?:s|ed|ing)|snapp?(?:s|ed|ing)|unlock(?:s|ed|ing)|sever(?:s|ed|ing)|unshackl|free(?:d|ing)|ris(?:e|es|ing)\s+free|stepping\s+free|chains?\b[^.!?]{0,35}\b(?:snap|snapp(?:ed|ing)|break|breaking|broken|shatter|shattered|fall|falling|drop|dropped|lying))\b/i;

const BIRTH_SPAN_RE = /\bgave\s+birth\b/i;
const BIRTH_VISUAL_RE =
  /\b(?:birth|labor|birthing|newborn|infant|swaddled|baby|childbirth|deliver(?:s|ed|ing)|cradl(?:e|es|ed|ing))\b/i;

export function findMissingBeatActionMessage(spanText: string, promptText: string): string | null {
  if (PREGNANCY_SPAN_RE.test(spanText) && !PREGNANCY_VISUAL_RE.test(promptText)) {
    return 'Narration mentions pregnancy, but the prompt does not show a visibly rounded belly or cradling gesture.';
  }
  if (BIRTH_SPAN_RE.test(spanText) && !BIRTH_VISUAL_RE.test(promptText)) {
    return 'Narration mentions giving birth, but the prompt shows no birthing chamber, labor pose, or newborn.';
  }
  if (SWALLOW_SPAN_RE.test(spanText) && !SWALLOW_VISUAL_RE.test(promptText)) {
    return 'Narration mentions swallowing/devouring, but the prompt has no dramatic open-jaw or consuming action.';
  }
  if (FREED_SPAN_RE.test(spanText) && !FREED_VISUAL_RE.test(promptText)) {
    return 'Narration mentions freeing prisoners, but the prompt does not show broken/shattered chains or rising free.';
  }
  if (CHAINED_SPAN_RE.test(spanText) && !CHAINED_VISUAL_RE.test(promptText)) {
    return 'Narration mentions chained captives, but the prompt shows no visible chains, shackles, or manacles.';
  }
  return null;
}

const PROMPT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'under', 'near', 'beside',
  'across', 'around', 'through', 'against', 'while', 'where', 'when', 'shot', 'frame', 'camera',
  'angle', 'view', 'style', 'rendered', 'lighting', 'light', 'palette', 'color', 'scene', 'image',
  'shows', 'showing', 'their', 'there', 'they', 'them', 'her', 'his', 'she', 'him', 'its', 'are',
  'was', 'were', 'has', 'have', 'had', 'not', 'but', 'all', 'one', 'two', 'out', 'off', 'top',
  'wide', 'medium', 'close', 'extreme',
]);

export const NON_PHOTOREAL_FAMILIES: ReadonlySet<VisualStyleFamily> = new Set([
  'minimalist_flat',
  'illustration_2d',
  'stop_motion',
  'stylized_3d',
]);

export const PHOTOREAL_CONTAMINATION_RE =
  /\b(?:85mm|50mm|35mm|24mm|f\/1\.4|f\/1\.8|f\/2\.0|f\/2\.8|bokeh|shallow\s+depth\s+of\s+field|depth\s+of\s+field|skin\s+pores|dslr|raw\s+photo|film\s+grain|anamorphic\s+lens)\b/i;

export const RETRO_3D_STYLE_RE =
  /\b(?:ps1|ps2|low[-\s]?poly|low[-\s]resolution\s+(?:geometry|textures?|polygons?)|dither(?:ed|ing)|pixel(?:ated)?|voxel|8[-\s]?bit|16[-\s]?bit|retro\s+(?:3d|game|gaming|console))\b/i;

export const RETRO_3D_CONTAMINATION_RE =
  /\b(?:pixelated\s+textures?|dithered\s+shadows?|faceted\s+polygon(?:\s+edges|s)?|low[-\s]poly(?:gon)?\s+(?:geometry|mesh|surfaces?)|blocky\s+polygons?)\b/i;

export const RETRO_3D_BLUR_CONTAMINATION_RE =
  /\b(?:(?:background|foreground)\s+is\s+blurred|blurred\s+(?:background|foreground)|blurred\s+in\s+the\s+(?:foreground|background)|rapid,?\s+blurred\s+movement)\b/i;

const APPEARANCE_MARKER_RE =
  /\b(?:shirt|gown|coat|overcoat|jacket|windbreaker|polo|sweater|cardigan|vest|hoodie|trousers|pants|jeans|skirt|dress|suit|apron|robe|cloak|cape|shawl|headscarf|uniform|tunic|toga|cap|hat|helmet|glasses|spectacles|scarf|boots|shoes|slippers|loafers|hair|beard|mustache|braid|ponytail|bun|bald|receding|poncho|parka|blouse|blazer|tie|collar|sleeves)\b/gi;

const PROP_COLOR_FAMILY: Record<string, string> = {
  brown: 'brown',
  tan: 'brown',
  chestnut: 'brown',
  mahogany: 'brown',
  walnut: 'brown',
  oak: 'brown',
  black: 'black',
  ebony: 'black',
  jet: 'black',
  white: 'white',
  ivory: 'white',
  cream: 'white',
  red: 'red',
  crimson: 'red',
  maroon: 'red',
  scarlet: 'red',
  burgundy: 'red',
  blue: 'blue',
  navy: 'blue',
  cobalt: 'blue',
  green: 'green',
  olive: 'green',
  emerald: 'green',
  yellow: 'yellow',
  gold: 'yellow',
  amber: 'yellow',
  grey: 'grey',
  gray: 'grey',
  silver: 'grey',
  charcoal: 'grey',
};

const PROP_COLOR_WORD_PATTERN = Object.keys(PROP_COLOR_FAMILY).join('|');
const PROP_COLOR_NOUN_RE = new RegExp(
  `\\b(${PROP_COLOR_WORD_PATTERN})\\s+(?:(?:worn|glossy|matte|faded|dark|light|old|aged|upright|heavy|wooden|leather(?:-bound)?|metal|iron|brass|plastic|cloth|velvet|linen|painted|lacquered|scuffed|chipped)\\s+){0,3}(diary|journal|notebook|ledger|book|piano|leather|watch|bottle|vial|box|case|bag|lantern|lamp|ring|key|sword|blade|coin|letter|phone|mirror|chair|desk|table|clock|tape|reel|camera|radio|glasses|envelope|pen)\\b`,
  'gi'
);

const HEAD_APPEARANCE_MARKER_RE =
  /\b(?:hair|beard|mustache|braid|ponytail|bald|receding|glasses|spectacles|scarf|hat|cap|helmet|collar|hood|scar|freckles|wrinkled|silver[-\s]haired|grey[-\s]haired|gray[-\s]haired|white[-\s]haired|bun|curls|curly|wavy|cropped)\b/gi;

const APPEARANCE_COLOR_MATERIAL_RE =
  /\b(?:navy|blue|red|crimson|maroon|burgundy|scarlet|green|olive|emerald|sage|yellow|amber|gold|golden|mustard|orange|rust|brown|chestnut|tan|khaki|beige|cream|ivory|white|black|charcoal|grey|gray|silver|purple|violet|pink|denim|leather|wool|woolen|linen|cotton|tweed|velvet|silk|corduroy|canvas|flannel|plaid|striped|checkered|brass|iron|steel|copper|bronze|blonde|blond|auburn|ginger|curly|wavy|braided|bald|receding|cropped|tousled|parted|glasses|spectacles|beard|mustache|scar|hooded|collared|sleeveless|buttoned|tattered|worn|weathered|faded)\b/gi;

export function findMissingCharacterAppearanceMessages(
  promptText: string,
  shotType: string | undefined,
  sceneIndex: number,
  bible: StoryBible,
  cameraAngle?: string
): string[] {
  const shotLow = (shotType || '').toLowerCase();
  const angleLow = (cameraAngle || '').toLowerCase();
  if (
    !promptText ||
    shotLow.includes('extreme close-up') ||
    shotLow.includes('macro') ||
    shotLow.includes('over-the-shoulder') ||
    angleLow.includes('over-the-shoulder')
  ) {
    return [];
  }
  const isTightCloseUp = shotLow.includes('close-up') && !shotLow.includes('medium close-up');
  const messages: string[] = [];
  const promptLow = promptText.toLowerCase();
  const activeStates = (bible.stateTimeline || []).filter(
    (st) => sceneIndex >= st.fromSceneIndex && (!st.untilSceneIndex || sceneIndex <= st.untilSceneIndex)
  );
  // Group cast entries that share the same base name (e.g. "Manfred (Young)" and "Manfred (Older)")
  // so matching the active age-stage outfit never triggers a false positive for the other sibling.
  const castByBaseName = new Map<string, StoryBibleCastMember[]>();
  for (const member of bible.cast || []) {
    const cleanName = member.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
    if (cleanName.length < 3) continue;
    const key = cleanName.toLowerCase();
    const group = castByBaseName.get(key) || [];
    group.push(member);
    castByBaseName.set(key, group);
  }
  for (const [, group] of castByBaseName) {
    const representative = group[0];
    const cleanName = representative.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
    const nameRx = new RegExp(`\\b${escapeRegExp(cleanName)}(?=$|[\\s.,;:!?)'"])`, 'i');
    if (!nameRx.test(promptText)) continue;

    const allMarkers = new Set<string>();
    const allHeadMarkers = new Set<string>();
    const allTraitTokens = new Set<string>();
    const allStateMarkers = new Set<string>();
    let hasEligibleMember = false;
    let hasEligibleHeadMember = false;

    const preferred =
      [...group]
        .filter((m) => !m.firstSceneIndex || m.firstSceneIndex <= sceneIndex)
        .sort((a, b) => (b.firstSceneIndex || 1) - (a.firstSceneIndex || 1))[0] || representative;
    const preferredActiveStage = findActiveAgeStageForCast(preferred, sceneIndex);
    const preferredLockDisplay = preferredActiveStage
      ? preferredActiveStage.shortLock || preferredActiveStage.visualLock
      : preferred.shortLock || preferred.visualLock;

    for (const member of group) {
      const activeStage = findActiveAgeStageForCast(member, sceneIndex);
      const lockSource = activeStage
        ? `${activeStage.visualLock || ''} ${activeStage.shortLock || ''}`
        : `${member.visualLock || ''} ${member.shortLock || ''} ${member.faceLock || ''}`;
      const lockMarkers = Array.from(
        new Set((lockSource.toLowerCase().match(APPEARANCE_MARKER_RE) || []).map((w) => w.toLowerCase()))
      );
      const headMarkers = Array.from(
        new Set((lockSource.toLowerCase().match(HEAD_APPEARANCE_MARKER_RE) || []).map((w) => w.toLowerCase()))
      );
      const traitTokens = Array.from(
        new Set((lockSource.toLowerCase().match(APPEARANCE_COLOR_MATERIAL_RE) || []).map((w) => w.toLowerCase()))
      );

      if (headMarkers.length >= 1) {
        hasEligibleHeadMember = true;
        for (const hm of headMarkers) allHeadMarkers.add(hm);
      }
      // Require 2+ concrete garment/hair markers in the Story Bible lock so minimal mocks are never flagged
      if (lockMarkers.length >= 2) {
        hasEligibleMember = true;
        for (const m of lockMarkers) allMarkers.add(m);
        for (const tt of traitTokens) allTraitTokens.add(tt);
      }
      const stateMarkers = activeStates
        .filter((st) => st.castId === member.id)
        .flatMap((st) => (st.condition.toLowerCase().match(APPEARANCE_MARKER_RE) || []).map((w) => w.toLowerCase()));
      for (const sm of stateMarkers) {
        allMarkers.add(sm);
        allStateMarkers.add(sm);
      }
      const stateHeadMarkers = activeStates
        .filter((st) => st.castId === member.id)
        .flatMap((st) => (st.condition.toLowerCase().match(HEAD_APPEARANCE_MARKER_RE) || []).map((w) => w.toLowerCase()));
      for (const shm of stateHeadMarkers) allHeadMarkers.add(shm);
    }

    const entityVisualTokens = new Set<string>();
    const nameWordSet = new Set(
      cleanName
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
    );
    const VISUAL_TOKEN_STOP = new Set([
      'with', 'from', 'that', 'this', 'these', 'those', 'very', 'into', 'onto', 'over', 'under', 'near',
      'wearing', 'wears', 'worn', 'holds', 'holding', 'looks', 'looking', 'has', 'have', 'and', 'the', 'for',
      'always', 'clean', 'character', 'figure', 'person', 'shot', 'frame', 'view', 'year', 'years', 'old',
      'slightly', 'soft', 'hard', 'both', 'each', 'some', 'more', 'most', 'only', 'also', 'when', 'where',
      'around', 'across', 'through', 'along', 'between', 'beneath', 'above', 'below', 'behind', 'front', 'back',
      'left', 'right', 'side', 'center', 'centered', 'full', 'half', 'part', 'parts', 'pair', 'style', 'look',
    ]);
    for (const member of group) {
      const activeStage = findActiveAgeStageForCast(member, sceneIndex);
      const descSource = activeStage
        ? `${activeStage.visualLock || ''} ${activeStage.shortLock || ''}`
        : `${member.visualLock || ''} ${member.shortLock || ''} ${member.faceLock || ''}`;
      for (const tok of descSource.toLowerCase().split(/[^a-z0-9]+/)) {
        if (tok.length >= 3 && !/^\d+$/.test(tok) && !VISUAL_TOKEN_STOP.has(tok) && !nameWordSet.has(tok)) {
          entityVisualTokens.add(tok);
        }
      }
      const stateDescs = activeStates
        .filter((st) => st.castId === member.id)
        .map((st) => st.condition || '')
        .join(' ');
      for (const tok of stateDescs.toLowerCase().split(/[^a-z0-9]+/)) {
        if (tok.length >= 3 && !/^\d+$/.test(tok) && !VISUAL_TOKEN_STOP.has(tok) && !nameWordSet.has(tok)) {
          entityVisualTokens.add(tok);
        }
      }
    }

    if (isTightCloseUp) {
      // Skip pure hand/object close-ups where the character's face/head is not the framed subject
      const isHandOrObjectCloseUp =
        /\bclose[-\s]?up\b[^.,;]{0,36}\b(?:of|on)\s+(?:[a-z'-]+\s+){0,4}(?:hands?|fingers?|palm|wrist|boots?|shoes?|feet|pocket|blade|key|diary|letter|note|coin|watch|ring|phone|bottle|cup|plate|door|lock|handle|knob|sundial|compass|lantern)\b/i.test(
          promptLow
        ) && !/\b(?:face|eyes|eyebrows|jaw|lips|cheeks|forehead|brow|profile|expression)\b/i.test(promptLow);
      if ((!hasEligibleHeadMember && entityVisualTokens.size < 2) || isHandOrObjectCloseUp) continue;

      const hasAnyHead = Array.from(allHeadMarkers).some((marker) =>
        new RegExp(`\\b${escapeRegExp(marker)}\\b`, 'i').test(promptLow)
      );
      const matchedVisualTokens = Array.from(entityVisualTokens).filter((tok) =>
        new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i').test(promptLow)
      );
      if (!hasAnyHead && matchedVisualTokens.length < 2) {
        messages.push(
          `${preferred.name} is named in a Close-Up without locked appearance specifics; weave their Story Bible description (${preferredLockDisplay}).`
        );
      }
      continue;
    }

    if (!hasEligibleMember) continue;

    // When the prompt already includes the exact Continuity Sheet name on a Wide/Medium/crowd shot,
    // Storyboard Runner auto-attaches the character's reference plate — do not flag concise
    // reference-backed prompts for omitting verbose hair + clothing paragraphs.
    const hasExactMemberName = group.some((m) =>
      new RegExp(`\\b${escapeRegExp((m.name || '').trim())}(?=$|[\\s.,;:!?)'"])`, 'i').test(promptText)
    );
    if (hasExactMemberName) continue;

    const matchedMarkers = Array.from(allMarkers).filter((marker) =>
      new RegExp(`\\b${escapeRegExp(marker)}\\b`, 'i').test(promptLow)
    );
    const hasMatchedTrait = Array.from(allTraitTokens).some((token) =>
      new RegExp(`\\b${escapeRegExp(token)}\\b`, 'i').test(promptLow)
    );
    const hasMatchedState = Array.from(allStateMarkers).some((sm) =>
      new RegExp(`\\b${escapeRegExp(sm)}\\b`, 'i').test(promptLow)
    );

    if (matchedMarkers.length === 0) {
      messages.push(
        `${preferred.name} is named without locked hair or clothing specifics; weave their Story Bible appearance lock (${preferredLockDisplay}).`
      );
    } else if (
      matchedMarkers.length === 1 &&
      allTraitTokens.size > 0 &&
      !hasMatchedTrait &&
      !hasMatchedState
    ) {
      messages.push(
        `${preferred.name} is described with bare generic clothing/hair wording missing locked colors or traits; weave their Story Bible appearance lock (${preferredLockDisplay}).`
      );
    }
  }
  return messages;
}

export function findPropColorDriftMessages(promptText: string, bible: StoryBible): string[] {
  if (!promptText || !(bible.props || []).length) return [];
  const messages: string[] = [];
  const promptPairs: Array<{ color: string; family: string; noun: string }> = [];
  PROP_COLOR_NOUN_RE.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = PROP_COLOR_NOUN_RE.exec(promptText)) !== null) {
    const color = pm[1].toLowerCase();
    const noun = pm[2].toLowerCase();
    const family = PROP_COLOR_FAMILY[color];
    if (family) promptPairs.push({ color, family, noun });
  }
  if (promptPairs.length === 0) return [];

  for (const prop of bible.props || []) {
    const lockText = `${prop.name || ''} ${prop.shortLock || ''}`;
    const lockPairs: Array<{ color: string; family: string; noun: string }> = [];
    PROP_COLOR_NOUN_RE.lastIndex = 0;
    let lm: RegExpExecArray | null;
    while ((lm = PROP_COLOR_NOUN_RE.exec(lockText)) !== null) {
      const color = lm[1].toLowerCase();
      const noun = lm[2].toLowerCase();
      const family = PROP_COLOR_FAMILY[color];
      if (family) lockPairs.push({ color, family, noun });
    }
    if (lockPairs.length === 0) continue;

    // Also associate prop name head noun (e.g. "diary" on "Clive's Diary") with the primary locked color
    const primaryLock = lockPairs[0];
    const extraNouns = (prop.name || '')
      .toLowerCase()
      .match(/\b(?:diary|journal|notebook|ledger|book|piano|watch|bottle|vial|box|case|bag|lantern|lamp|ring|key|sword|blade|coin|letter|phone|mirror|chair|desk|table|clock|tape|reel|camera|radio|glasses|envelope|pen)\b/g);
    const lockedNouns = new Set(lockPairs.map((lp) => lp.noun));
    for (const en of extraNouns || []) lockedNouns.add(en);

    for (const pp of promptPairs) {
      if (!lockedNouns.has(pp.noun)) continue;
      const matchingLock = lockPairs.find((lp) => lp.noun === pp.noun) || primaryLock;
      if (pp.family !== matchingLock.family) {
        // Ensure the locked color isn't also explicitly describing this same noun
        const hasLockedColorForNoun = promptPairs.some(
          (other) => other.noun === pp.noun && other.family === matchingLock.family
        );
        if (!hasLockedColorForNoun) {
          messages.push(
            `Prop "${prop.name}" drifted from locked "${matchingLock.color}" to "${pp.color} ${pp.noun}"; restore its Story Bible lock (${prop.shortLock}).`
          );
          break;
        }
      }
    }
  }
  return messages;
}

export function buildStyleNativeSurfaceGuidance(
  artStyle: string,
  styleFamily?: VisualStyleFamily
): string {
  if (RETRO_3D_STYLE_RE.test(artStyle || '')) {
    return 'faceted polygon edges, low-resolution pixelated textures, and dithered shadows — NEVER contradictory modern smooth words like "pristine smooth-surfaced" or "polished reflections"';
  }
  switch (styleFamily) {
    case 'illustration_2d':
      return 'clean hand-inked outlines, flat cel-shaded color fills, and soft painted or watercolor washes — NEVER 3D or PS1 gaming jargon like "pixelated textures", "dithered shadows", or "faceted polygons"';
    case 'stop_motion':
      return 'hand-sculpted clay seams, miniature fabric weave, and tactile matte props — NEVER 3D gaming jargon like "pixelated textures", "dithered shadows", or "faceted polygons"';
    case 'minimalist_flat':
      return 'crisp geometric silhouettes, flat solid color planes, and clean negative space — NEVER 3D gaming jargon like "pixelated textures", "dithered shadows", or "faceted polygons"';
    case 'photoreal':
      return 'grounded real-world surface textures (weathered wood grain, damp brick, coarse wool weave) — NEVER 3D gaming jargon like "pixelated textures", "dithered shadows", or "faceted polygons"';
    case 'stylized_3d':
      return 'beveled sculpted forms, matte painted shaders, and stylized cloth folds — NEVER retro PS1 jargon like "pixelated textures" or "dithered shadows"';
    default:
      return 'surface materials native to the locked art style — NEVER contradictory retro-gaming jargon like "pixelated textures", "dithered shadows", or "faceted polygons" unless the art style itself is PS1/pixel/low-poly';
  }
}

export function stripPhotorealContamination(prompt: string, styleFamily?: VisualStyleFamily): string {
  if (!prompt || !styleFamily || !NON_PHOTOREAL_FAMILIES.has(styleFamily)) return prompt;
  if (!PHOTOREAL_CONTAMINATION_RE.test(prompt)) return prompt;
  return prompt
    .replace(
      /,?\s*(?:shot\s+on\s+|captured\s+on\s+|with\s+|featuring\s+|showing\s+|using\s+)?(?:an?\s+)?(?:subtle\s+|fine\s+|heavy\s+|soft\s+|visible\s+)?(?:85mm|50mm|35mm|24mm)(?:\s+lens)?\b/gi,
      ''
    )
    .replace(
      /,?\s*(?:at\s+)?(?:f\/1\.4|f\/1\.8|f\/2\.0|f\/2\.8)\b/gi,
      ''
    )
    .replace(
      /,?\s*(?:with\s+|and\s+|featuring\s+|showing\s+|subtle\s+|soft\s+|fine\s+|visible\s+|creamy\s+|natural\s+|heavy\s+|detailed\s+)*(?:bokeh|shallow\s+depth\s+of\s+field|depth\s+of\s+field|skin\s+pores|dslr(?:\s+photo|\s+camera)?|raw\s+photo|film\s+grain|anamorphic\s+lens)\b/gi,
      ''
    )
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([.!?,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s]+/, '')
    .trim();
}

export const SNAKE_CASE_LEAK_RE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;

export function collectSharedStyleWords(bible: StoryBible): Set<string> {
  const shared = new Set<string>();
  const sources = [
    bible.worldStyle,
    bible.styleTag,
    bible.colorPalette,
    bible.lighting,
    ...bible.locations.map((l) => l.moodTag),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  for (const w of sources.split(/\s+/)) {
    if (w.length >= 3) shared.add(w);
  }
  return shared;
}

function collectLocationLockWords(loc?: StoryBibleLocation): Set<string> {
  const shared = new Set<string>();
  if (!loc) return shared;
  const sources = [loc.name, loc.visualLock, loc.exteriorLock, loc.interiorLock, loc.moodTag]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  for (const w of sources.split(/\s+/)) {
    if (w.length >= 3) shared.add(w);
  }
  return shared;
}

function collectCastAndPropLockWords(
  bible: StoryBible,
  beat: Beat,
  prevBeat: Beat
): Set<string> {
  const shared = new Set<string>();
  const castById = new Map(bible.cast.map((c) => [c.id, c]));
  const propById = new Map((bible.props || []).map((p) => [p.id, p]));
  const activeCast = new Set<StoryBibleCastMember>();
  const activeProps = new Set<StoryBibleProp>();

  for (const cid of [...(beat.castIds || []), ...(prevBeat.castIds || [])]) {
    const member = castById.get(cid);
    if (member) activeCast.add(member);
  }
  const beatPropIds = [
    ...((beat as { propIds?: string[] }).propIds || []),
    ...((prevBeat as { propIds?: string[] }).propIds || []),
    ...(beat.visibleIds || []),
    ...(prevBeat.visibleIds || []),
    ...(beat.focusId ? [beat.focusId] : []),
    ...(prevBeat.focusId ? [prevBeat.focusId] : []),
  ];
  for (const pid of beatPropIds) {
    const prop = propById.get(pid);
    if (prop) activeProps.add(prop);
  }

  const combinedPrompts = `${beat.imagePrompt || ''} ${prevBeat.imagePrompt || ''}`;
  for (const member of bible.cast) {
    if (!activeCast.has(member) && member.name) {
      const rx = new RegExp(`\\b${escapeRegExp(member.name)}(?=$|[\\s.,;:!?)'"])`, 'i');
      if (rx.test(combinedPrompts)) activeCast.add(member);
    }
  }
  for (const prop of bible.props || []) {
    if (!activeProps.has(prop) && prop.name) {
      const rx = new RegExp(`\\b${escapeRegExp(prop.name)}(?=$|[\\s.,;:!?)'"])`, 'i');
      if (rx.test(combinedPrompts)) activeProps.add(prop);
    }
  }

  const parts: string[] = [];
  for (const c of activeCast) {
    parts.push(
      c.name,
      c.visualLock,
      c.shortLock || '',
      c.exteriorLock || '',
      c.interiorLock || '',
      c.faceLock || '',
      c.detailLock || ''
    );
  }
  for (const p of activeProps) {
    parts.push(
      p.name,
      p.shortLock || '',
      p.exteriorLock || '',
      p.interiorLock || '',
      p.detailLock || ''
    );
  }

  const joined = parts
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  for (const w of joined.split(/\s+/)) {
    if (w.length >= 3) shared.add(w);
  }
  return shared;
}

function promptContentWords(
  prompt: string,
  sharedStyleWords?: Set<string>,
  sharedLocationWords?: Set<string>,
  sharedCastPropWords?: Set<string>
): Set<string> {
  const cleaned = prompt
    .replace(/--ar\s+\d+:\d+/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  const out = new Set<string>();
  for (const w of cleaned.split(/\s+/)) {
    if (
      w.length >= 3 &&
      !PROMPT_STOPWORDS.has(w) &&
      !sharedStyleWords?.has(w) &&
      !sharedLocationWords?.has(w) &&
      !sharedCastPropWords?.has(w)
    ) {
      out.add(w);
    }
  }
  return out;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const w of a) {
    if (b.has(w)) shared++;
  }
  return shared / (a.size + b.size - shared);
}

/**
 * Lightweight zero-API continuity check for Text-to-Image scenes.
 * Flags premature cast/location spoilers, intra-scene A->B->A ping-pong,
 * near-duplicate consecutive beats, and photoreal jargon leaking into stylized worlds.
 */
export function findImageContinuityIssues(
  scenes: Scene[],
  bible: StoryBible
): ImageContinuityIssue[] {
  const issues: ImageContinuityIssue[] = [];
  const castById = new Map(bible.cast.map((c) => [c.id, c]));
  const locById = new Map(bible.locations.map((l) => [l.id, l]));
  const isStylized = Boolean(bible.styleFamily && NON_PHOTOREAL_FAMILIES.has(bible.styleFamily));
  const sharedStyleWords = collectSharedStyleWords(bible);

  // Track ongoing night / midnight / blackout / pitch-dark continuity across consecutive scenes until dawn, morning, or a time jump
  const ongoingNightBlackoutScenes = new Set<number>();
  let inDarkNight = false;
  for (const sc of scenes) {
    const narr = sc.narratorLine || '';
    if (/\b(?:morning|dawn|sunrise|daybreak|next\s+day|noon|midday|years?\s+later|decades?\s+later|months?\s+later|weeks?\s+later|today|nowadays)\b/i.test(narr)) {
      inDarkNight = false;
    }
    if (/\b(?:midnight|turned\s+off\s+the\s+streetlights?|pitch\s+dark|power\s+outage|blackout|night\s+fell|in\s+the\s+dark\s+of\s+night)\b/i.test(narr)) {
      inDarkNight = true;
    }
    if (inDarkNight) {
      ongoingNightBlackoutScenes.add(sc.index);
    }
  }

  for (const sc of scenes) {
    const beats = sc.beats || [];
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i];
      const promptText = b.imagePrompt || '';

      // 1. Premature cast member spoiler (never flag Scene 1 cold-open / intro hook teases)
      const seenCastIds = new Set<string>();
      for (const cid of b.castIds || []) {
        const member = castById.get(cid);
        if (sc.index > 1 && member && member.firstSceneIndex && sc.index < member.firstSceneIndex) {
          seenCastIds.add(member.id);
          issues.push({
            sceneIndex: sc.index,
            beatIndex: b.beatIndex,
            code: 'early_cast_spoiler',
            message: `${member.name} appears before Scene ${member.firstSceneIndex}.`,
          });
        }
      }
      for (const member of bible.cast) {
        if (seenCastIds.has(member.id)) continue;
        if (sc.index <= 1 || !member.firstSceneIndex || sc.index >= member.firstSceneIndex) continue;
        const nameRx = new RegExp(`\\b${escapeRegExp(member.name)}(?=$|[\\s.,;:!?)'"])`, 'i');
        if (nameRx.test(promptText)) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: b.beatIndex,
            code: 'early_cast_spoiler',
            message: `${member.name} appears before Scene ${member.firstSceneIndex}.`,
          });
        }
      }

      // 2. Premature location spoiler (never flag Scene 1 cold-open / intro hook teases)
      const loc = b.locationId ? locById.get(b.locationId) : undefined;
      if (sc.index > 1 && loc && loc.firstSceneIndex && sc.index < loc.firstSceneIndex) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'early_location_spoiler',
          message: `${loc.name} appears before Scene ${loc.firstSceneIndex}.`,
        });
      }

      // 3. Intra-scene location whiplash: reserve for rapid alternating ping-pong (A -> B -> A -> B)
      //    or jumps to an unexplained/unregistered location (!locById.has(midLoc)).
      //    Allow a single clean mid-scene cutaway (A -> B -> A) to an established Story Bible location.
      if (i >= 2 && b.locationId && beats[i - 1].locationId && beats[i - 2].locationId) {
        const midLoc = beats[i - 1].locationId!;
        const isABA = b.locationId === beats[i - 2].locationId && b.locationId !== midLoc;
        if (isABA) {
          const isUnregisteredMid = !locById.has(midLoc);
          const isRapidPingPong = i >= 3 && beats[i - 3].locationId === midLoc;
          if (isUnregisteredMid || isRapidPingPong) {
            const prevLocName = locById.get(midLoc)?.name || midLoc;
            issues.push({
              sceneIndex: sc.index,
              beatIndex: beats[i - 1].beatIndex,
              code: 'location_whiplash',
              message: isUnregisteredMid
                ? `Location jumps to unregistered "${prevLocName}" and right back inside Scene ${sc.index}.`
                : `Location rapidly ping-pongs through ${prevLocName} inside Scene ${sc.index}.`,
            });
          }
        }
      }

      // 4. Near-duplicate consecutive beats in same location (intra-scene AND cross-scene boundary)
      const prevPair = (() => {
        if (i >= 1) return { sceneIndex: sc.index, beat: beats[i - 1] };
        const scPos = scenes.indexOf(sc);
        if (scPos > 0) {
          const prevBeats = scenes[scPos - 1].beats || [];
          if (prevBeats.length > 0) {
            return { sceneIndex: scenes[scPos - 1].index, beat: prevBeats[prevBeats.length - 1] };
          }
        }
        return null;
      })();
      if (prevPair) {
        const prev = prevPair.beat;
        const isCrossScene = prevPair.sceneIndex !== sc.index;
        const sameLoc = Boolean(b.locationId && prev.locationId && b.locationId === prev.locationId);
        const curShot = (b.shotType || '').toLowerCase();
        const prevShot = (prev.shotType || '').toLowerCase();
        const sameShot =
          (curShot && prevShot && curShot === prevShot) ||
          (curShot.includes('close-up') && prevShot.includes('close-up'));
        const curAngle = (b.cameraAngle || '').toLowerCase();
        const prevAngle = (prev.cameraAngle || '').toLowerCase();
        const sameAngle = Boolean(curAngle && prevAngle && curAngle === prevAngle);
        const differentAngle = Boolean(curAngle && prevAngle && curAngle !== prevAngle);
        if (sameLoc && !differentAngle) {
          const resolveCastKeySet = (beat: Beat): Set<string> => {
            const set = new Set<string>();
            for (const cid of beat.castIds || []) {
              if (cid) set.add(cid.trim().toLowerCase());
            }
            for (const cname of resolveBeatReferences(beat, bible).cast) {
              if (cname) {
                const matched = bible.cast.find((c) => c.name.trim().toLowerCase() === cname.trim().toLowerCase());
                set.add((matched?.id || cname).trim().toLowerCase());
              }
            }
            return set;
          };
          const curCastSet = resolveCastKeySet(b);
          const prevCastSet = resolveCastKeySet(prev);
          const sameCastSet =
            curCastSet.size === prevCastSet.size && [...curCastSet].every((k) => prevCastSet.has(k));
          const differentSubjects = (curCastSet.size > 0 || prevCastSet.size > 0) && !sameCastSet;
          if (!differentSubjects) {
            const sharedLocWords = collectLocationLockWords(loc);
            const sharedCastPropWords = collectCastAndPropLockWords(bible, b, prev);
            const sim = jaccardSimilarity(
              promptContentWords(promptText, sharedStyleWords, sharedLocWords, sharedCastPropWords),
              promptContentWords(prev.imagePrompt || '', sharedStyleWords, sharedLocWords, sharedCastPropWords)
            );
            if ((sameShot && sim >= 0.55) || (sameShot && sameAngle && sim >= 0.38) || sim >= 0.72) {
              const refLabel = isCrossScene
                ? `Scene ${prevPair.sceneIndex} Beat ${prev.beatIndex}`
                : `Beat ${prev.beatIndex}`;
              issues.push({
                sceneIndex: sc.index,
                beatIndex: b.beatIndex,
                code: 'duplicate_consecutive_beat',
                message: sameShot
                  ? `Very similar ${b.shotType || 'framing'} and wording to ${refLabel}; vary angle, shot size, or focal detail.`
                  : `Very similar scene content to ${refLabel} despite changing framing; stage a distinct pose, prop, or visible action.`,
              });
            }
          }
        }
      }

      // 5. Photoreal lens/skin contamination OR retro-3D/PS1 jargon bleeding into non-retro styles
      if (isStylized) {
        const contamMatch = promptText.match(PHOTOREAL_CONTAMINATION_RE);
        if (contamMatch) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: b.beatIndex,
            code: 'style_contamination',
            message: `Photoreal term "${contamMatch[0]}" clashes with ${bible.styleFamily} style; use style-native phrasing instead.`,
          });
        }
      }
      const isRetro3DStyle = RETRO_3D_STYLE_RE.test(
        `${bible.styleTag || ''} ${bible.worldStyle || ''} ${bible.styleFamily || ''}`
      );
      if (!isRetro3DStyle) {
        const retroMatch = promptText.match(RETRO_3D_CONTAMINATION_RE);
        if (retroMatch) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: b.beatIndex,
            code: 'style_contamination',
            message: `Retro-3D term "${retroMatch[0]}" clashes with "${bible.worldStyle || bible.styleFamily}"; replace with surface cues native to that art style.`,
          });
        }
      } else if (RETRO_3D_BLUR_CONTAMINATION_RE.test(promptText)) {
        const blurMatch = promptText.match(RETRO_3D_BLUR_CONTAMINATION_RE);
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'style_contamination',
          message: `Optical blur phrase "${blurMatch?.[0] || 'blurred background'}" clashes with crisp retro low-poly 3D rendering; keep edges faceted and sharp.`,
        });
      }

      // 5b. Missing locked character appearance specifics on Wide/Medium beats & locked prop color drift
      for (const msg of findMissingCharacterAppearanceMessages(promptText, b.shotType, sc.index, bible, b.cameraAngle)) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'missing_character_appearance',
          message: msg,
        });
      }
      for (const msg of findPropColorDriftMessages(promptText, bible)) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'prop_color_drift',
          message: msg,
        });
      }

      // 6. Unresolved snake_case identifier leaked into prompt text
      const snakeMatch = promptText.match(SNAKE_CASE_LEAK_RE);
      if (snakeMatch) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'snake_case_leak',
          message: `Raw identifier "${snakeMatch[0]}" leaked into the prompt; replace with the real human name and appearance lock.`,
        });
      }

      // 7. Missing visible beat action / physical state for key narration events
      const spanText = b.textSpan || '';
      const missingActionMsg = findMissingBeatActionMessage(spanText, promptText);
      if (missingActionMsg) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'missing_beat_action',
          message: missingActionMsg,
        });
      }

      // 8. Age / life-stage contradiction (e.g. "infant with athletic build" or "young girl" wrapped as newborn)
      const ageMatch = promptText.match(AGE_STATE_CONTRADICTION_RE);
      if (ageMatch) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'age_state_contradiction',
          message: `Age contradiction "${ageMatch[0]}": remove mismatched adult or child traits from infant/newborn beats.`,
        });
      }

      // Strip embedded subtitle directive before running visual-prose audits so literal spoken narration never triggers false visual flags
      const promptVisual = promptText
        .replace(/Embedded\s+subtitle\s+overlay\s+reading\s*"[^"]*"[\s\S]*?(?=\s*--ar\b|$)/gi, '')
        .trim();

      // 9. Unfilmable mental state or abstract meta-narration
      const absMatch = promptVisual.match(UNFILMABLE_ABSTRACTION_RE);
      if (absMatch) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'unfilmable_abstraction',
          message: `Unfilmable phrase "${absMatch[0]}": replace internal thoughts/meta wording with a concrete visible action or prop.`,
        });
      }

      // 10. Stray hallucinated year stamp on a beat without a real 4-digit calendar year in narration
      if (!extractExplicitYearStamp(spanText)) {
        const strayMatch = promptVisual.match(STRAY_LETTERING_YEAR_RE);
        if (strayMatch) {
          const strayDateLabel = strayMatch[1] || strayMatch[2] || strayMatch[0];
          issues.push({
            sceneIndex: sc.index,
            beatIndex: b.beatIndex,
            code: 'stray_year_stamp',
            message: `Hallucinated year "${strayDateLabel}" on a non-year beat; remove all date/cardboard/letterpress/title-card text.`,
          });
        }
      }

      // 11. Power outage / streetlight shutoff / sunset / ongoing-night / morning-vs-afternoon lighting contradiction
      const isPowerOrStreetlightOut =
        POWER_OUTAGE_NARR_RE.test(sc.narratorLine || '') || POWER_OUTAGE_NARR_RE.test(spanText);
      const isPostShutoffCandleBeat =
        /\b(?:turned\s+off\s+the\s+streetlights?|shut\s+off\s+the\s+streetlights?|power\s+outage|blackout)\b/i.test(
          sc.narratorLine || ''
        ) &&
        /\b(?:candle|candles|spark|gloom|darkness|flashlight|emergency|turned\s+off\s+the\s+streetlights?)\b/i.test(
          `${spanText} ${promptVisual}`
        );
      const isSunlightDuringOngoingNight =
        ongoingNightBlackoutScenes.has(sc.index) &&
        !/\b(?:before\s+midnight|earlier\s+that\s+day)\b/i.test(sc.narratorLine || '') &&
        /\b(?:late\s+sun|sun\s+casts|amber\s+sunbeams?|sunbeams|bright\s+sunlight|warm\s+sunlight|midday\s+sun(?:light)?|afternoon\s+sun(?:light)?|direct\s+overhead\s+sunlight|morning\s+sun(?:light)?)\b/i.test(
          promptVisual
        );
      const isMorningVsMiddayAfternoon =
        /\b(?:morning\s+sun|at\s+dawn|at\s+sunrise)\b/i.test(sc.narratorLine || '') &&
        /\b(?:midday\s+sun(?:light)?|afternoon\s+sun(?:light)?|sunset\s+light)\b/i.test(promptText);
      if (isPowerOrStreetlightOut && ACTIVE_FLUORESCENT_RE.test(promptText) && !NEGATED_FLUORESCENT_RE.test(promptText)) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'lighting_contradiction',
          message:
            'Power-outage beat still uses active/flickering fluorescent lighting; replace with unlit ceiling tubes and phone/flashlight/emergency glow.',
        });
      } else if (
        isPostShutoffCandleBeat &&
        ACTIVE_ARTIFICIAL_OVERHEAD_RE.test(promptText) &&
        !NEGATED_OVERHEAD_RE.test(promptText)
      ) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'lighting_contradiction',
          message:
            'Streetlight-shutoff / candle beat still uses harsh artificial overhead lighting; use dark unlit poles and warm flickering candlelight only.',
        });
      } else if (isSunlightDuringOngoingNight) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'lighting_contradiction',
          message:
            'Ongoing midnight/blackout scene reverted to sunlight; keep it dark with unlit lamps, moonlight, or warm candle/flashlight glow.',
        });
      } else if (isMorningVsMiddayAfternoon) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'lighting_contradiction',
          message:
            'Morning-sun scene uses midday/afternoon/sunset lighting; replace with crisp low-angle bright morning sunlight.',
        });
      } else if (
        /\b(?:by\s+sunset|at\s+sunset|as\s+the\s+sun\s+sets)\b/i.test(sc.narratorLine || '') &&
        ACTIVE_ARTIFICIAL_OVERHEAD_RE.test(promptText) &&
        !/\b(?:sunset|golden|amber|orange|dusk|low[-\s]angle\s+sun|setting\s+sun)\b/i.test(promptText)
      ) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'lighting_contradiction',
          message:
            'Sunset scene uses harsh artificial overhead lighting with no sunset cue; replace with low-angle amber/orange sunset light casting long shadows.',
        });
      }

      // 11a. Spatial lock-paste grammar glitch (e.g. "stepping firmly onto a pristine interior room")
      const spatialMatch = promptText.match(SPATIAL_LOCK_PASTE_RE);
      if (spatialMatch) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'spatial_grammar_glitch',
          message: `Spatial phrasing "${spatialMatch[0]}" pastes a room lock after "onto"; specify the actual surface (e.g. floor, tiles, stones) inside the room.`,
        });
      }
      // 11b. Historical prop teleported into a modern analogy vignette (e.g. 1957 vial on a campus library shelf)
      //      Do NOT flag historical artifacts that remain preserved, exhibited, or standing today.
      const isGenuineModernAnalogy =
        /\b(?:imagine|like\s+(?:when|a|an)|just\s+like|similarly|same\s+way|modern\s+(?:day\s+)?(?:example|equivalent|analogy)|whenever\s+(?:a|an|someone)|nowadays|today\s+(?:we|you|people|someone|commuters?|students?|drivers?|workers?))\b/i.test(
          sc.narratorLine || ''
        );
      const isPreservedDisplayContext =
        /\b(?:museum|gallery|exhibit(?:ed|ion)?|display(?:ed)?|on\s+display|display\s+case|glass\s+case|pedestal|plinth|monument|memorial|preserved|remains|still\s+stands?|still\s+kept|kept\s+in|still\s+there|archive|vault|cellar|crypt|tomb|atrium|tower|cathedral|fortress|castle|palace|abbey|church|shrine|temple)\b/i.test(
          `${sc.narratorLine || ''} ${b.textSpan || ''} ${loc?.name || ''} ${promptText}`
        );
      if (isGenuineModernAnalogy && loc && !isPreservedDisplayContext) {
        for (const prop of bible.props || []) {
          if (!prop.firstSceneIndex || prop.firstSceneIndex >= sc.index) continue;
          const propWords = prop.name
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 3 && !PROMPT_STOPWORDS.has(w));
          if (propWords.length < 2) continue;
          const promptLow = promptText.toLowerCase();
          if (propWords.every((w) => promptLow.includes(w))) {
            issues.push({
              sceneIndex: sc.index,
              beatIndex: b.beatIndex,
              code: 'teleported_prop',
              message: `Historical prop "${prop.name}" appears inside modern analogy setting "${loc.name}"; keep the frame on the modern person or cut back to the prop's original hiding place/museum.`,
            });
            break;
          }
        }
      }

      // 11c. Aged named character anonymized as "an elderly/older woman" / "a 64-year-old woman" without their name
      if (
        /\b(?:years\s+later|silver[-\s]haired|silver[-\s]streaked|white[-\s]haired|white[-\s]streaked|silver[-\s]templed|gray[-\s]haired|grey[-\s]haired|graying|elderly|middle[-\s]aged)\b/i.test(
          sc.narratorLine || ''
        ) &&
        /\b(?:elderly|older|aging|aged|middle[-\s]aged|frail|old|silver[-\s]haired|white[-\s]haired|gray[-\s]haired|grey[-\s]haired|(?:fifty|sixty|seventy|eighty|[4-9][0-9])(?:-[a-z]+)?[-\s]year[-\s]old)\s+(?:woman|man)\b/i.test(
          promptText
        )
      ) {
        const namedInScene = (bible.cast || []).find((c) => {
          const firstName = c.name.split(/[\s(]+/)[0];
          return firstName.length >= 3 && new RegExp(`\\b${escapeRegExp(firstName)}\\b`, 'i').test(sc.narratorLine || '');
        });
        const anyCastNamedInPrompt = (bible.cast || []).some((c) => {
          const firstName = c.name.split(/[\s(]+/)[0];
          return firstName.length >= 3 && new RegExp(`\\b${escapeRegExp(firstName)}\\b`, 'i').test(promptText);
        });
        if (namedInScene && !anyCastNamedInPrompt) {
          const displayName = namedInScene.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
          issues.push({
            sceneIndex: sc.index,
            beatIndex: b.beatIndex,
            code: 'unnamed_aged_character',
            message: `Aged character in Scene ${sc.index} is unnamed; include "${displayName}" alongside their aged appearance (e.g. "older ${displayName}").`,
          });
        }
      }
    }

    // 12. Dropped active Character State Timeline locks inside the beats where that character appears
    const activeSceneStates = (bible.stateTimeline || []).filter(
      (st) => sc.index >= st.fromSceneIndex && (!st.untilSceneIndex || sc.index <= st.untilSceneIndex)
    );
    const WEARABLE_STATE_RE =
      /\b(?:coat|jacket|raincoat|cloak|parka|apron|sling|bandage|handkerchief|gauze|harness|headlamp|cast|scarf)\b/i;
    const LOWER_BODY_STATE_RE =
      /\b(?:ankle|foot|feet|boot|boots|shoe|shoes|leg|legs|knee|knees|shin|calf|trouser|trousers|pants|hem|sock|socks)\b/i;
    const FOREARM_WRIST_STATE_RE = /\b(?:forearm|arm|elbow|wrist)\b/i;
    const HEAD_TORSO_STATE_RE = /\b(?:face|head|neck|shoulder|cheek|brow|jaw|eye|hair|coat|parka|cloak|jacket)\b/i;
    const FACE_HAND_CU_RE =
      /\b(?:face|eyes|eyebrows|cheekbones|cheeks|jaw|lips|forehead|hair|hands?|fingers?|wrist)\b/i;
    const FACE_ONLY_CU_RE =
      /\b(?:face|eyes|eyebrows|cheekbones|cheeks|jaw|lips|forehead|profile)\b/i;
    const ARM_VISIBLE_RE =
      /\b(?:arm|forearm|elbow|wrist|hands|fingers?|sleeve|sleeves)\b|\bhand\b(?!-(?:drawn|inked|painted|sculpted|crafted|colored|tinted|made|held|lettered))/i;
    if (activeSceneStates.length > 0 && beats.length > 0) {
      for (const st of activeSceneStates) {
        if (isTransientActionState(st.condition)) continue;
        const member = castById.get(st.castId);
        if (!member) continue;
        const cleanMemberName = member.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
        const memberNameRx = new RegExp(
          `\\b(?:${escapeRegExp(member.name)}${cleanMemberName && cleanMemberName !== member.name ? `|${escapeRegExp(cleanMemberName)}` : ''})(?=$|[\\s.,;:!?)'"])`,
          'i'
        );
        const characterBeats = beats.filter(
          (bt) => (bt.castIds || []).includes(st.castId) || memberNameRx.test(bt.imagePrompt || '')
        );
        if (characterBeats.length === 0) continue;
        const isLowerBodyState = LOWER_BODY_STATE_RE.test(st.condition);
        const isForearmOnlyState =
          FOREARM_WRIST_STATE_RE.test(st.condition) && !HEAD_TORSO_STATE_RE.test(st.condition);
        const eligibleBeats =
          isLowerBodyState || isForearmOnlyState
            ? characterBeats.filter((bt) => {
                const shotLow = (bt.shotType || '').toLowerCase();
                const pLow = (bt.imagePrompt || '').toLowerCase();
                if (
                  isLowerBodyState &&
                  shotLow.includes('close-up') &&
                  FACE_HAND_CU_RE.test(pLow) &&
                  !LOWER_BODY_STATE_RE.test(pLow)
                ) {
                  return false;
                }
                if (
                  isForearmOnlyState &&
                  shotLow.includes('close-up') &&
                  FACE_ONLY_CU_RE.test(pLow) &&
                  !ARM_VISIBLE_RE.test(pLow)
                ) {
                  return false;
                }
                return true;
              })
            : characterBeats;
        if (eligibleBeats.length === 0) continue;
        const markerWords = extractStateMarkerWords(st.condition);
        if (markerWords.length < 2) continue;
        const combinedCharPrompts = eligibleBeats
          .map((bt) => (bt.imagePrompt || '').toLowerCase())
          .join(' ');
        const hasAnyMarker = markerWords.some((mw) => combinedCharPrompts.includes(mw));
        if (!hasAnyMarker) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: eligibleBeats[0].beatIndex,
            code: 'omitted_state_lock',
            message: `${member.name} is missing active state "${st.condition}" in Scene ${sc.index}; layer it onto the character's base appearance.`,
          });
        } else if (WEARABLE_STATE_RE.test(st.condition) && sc.index > st.fromSceneIndex && eligibleBeats.length >= 2) {
          for (const bt of eligibleBeats) {
            const shotLow = (bt.shotType || '').toLowerCase();
            if (shotLow.includes('close-up')) continue;
            const pLow = (bt.imagePrompt || '').toLowerCase();
            if (!markerWords.some((mw) => pLow.includes(mw))) {
              issues.push({
                sceneIndex: sc.index,
                beatIndex: bt.beatIndex,
                code: 'omitted_state_lock',
                message: `${member.name} dropped active wearable/injury state "${st.condition}" in Beat ${bt.beatIndex}; keep it visible on Wide and Medium shots.`,
              });
            }
          }
        }
      }
    }
  }

  // 13. 3+ consecutive Eye-Level shots across the storyboard (flag every 3rd consecutive Eye-Level beat)
  let consecutiveEyeLevel = 0;
  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const ang = (bt.cameraAngle || '').trim().toLowerCase();
      if (ang === 'eye-level' || ang === 'eye level') {
        consecutiveEyeLevel += 1;
        if (consecutiveEyeLevel >= 3) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: bt.beatIndex,
            code: 'repeated_angle_run',
            message:
              'Three or more consecutive Eye-Level shots in a row; switch this beat to Low-Angle, High-Angle, Overhead, or Over-the-Shoulder for stronger visual variety.',
          });
          consecutiveEyeLevel = 0;
        }
      } else {
        consecutiveEyeLevel = 0;
      }
    }
  }

  // 14. SceneStateGraph structural checks (zone_conflict, camera_contradiction, explicit wardrobe color shift)
  for (const gIss of collectStateGraphContinuityIssues(scenes, bible, 'image')) {
    issues.push({
      sceneIndex: gIss.sceneIndex,
      beatIndex: gIss.beatIndex,
      code: gIss.code,
      message: gIss.message,
    });
  }

  // 15. Withheld secret spoilers, irreversible prop/location state contradictions, named-entity grounding, setting/anchor lock, and flat emotion labels
  const getImgPrompt = (bt: Beat) => bt.imagePrompt || '';
  for (const sIss of [
    ...findWithheldSpoilerIssues(scenes, bible, getImgPrompt),
    ...findPropAndLocationStateContradictions(scenes, bible, getImgPrompt),
    ...findMissingNamedEntityIssues(scenes, bible, getImgPrompt),
    ...findMissingLocationAnchorIssues(scenes, bible, getImgPrompt),
    ...findSceneSettingMismatchIssues(scenes, bible, getImgPrompt),
    ...findFlatEmotionLabelIssues(scenes, getImgPrompt),
    ...findExactReferenceNameIssues(scenes, bible, getImgPrompt),
    ...findEmptyEstablishingRunIssues(scenes, bible, getImgPrompt),
  ]) {
    issues.push({
      sceneIndex: sIss.sceneIndex,
      beatIndex: sIss.beatIndex,
      code: sIss.code,
      message: sIss.message,
    });
  }

  // Deduplicate by scene+beat+code
  const seen = new Set<string>();
  return issues.filter((iss) => {
    const key = `${iss.sceneIndex}:${iss.beatIndex}:${iss.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function findUnnamedAgedCharacterMessage(
  narratorLine: string,
  promptText: string,
  sceneIndex: number,
  bible: StoryBible
): string | null {
  if (
    !/\b(?:years\s+later|silver[-\s]haired|silver[-\s]streaked|white[-\s]haired|white[-\s]streaked|silver[-\s]templed|gray[-\s]haired|grey[-\s]haired|graying|elderly|middle[-\s]aged)\b/i.test(
      narratorLine || ''
    ) ||
    !/\b(?:elderly|older|aging|aged|middle[-\s]aged|frail|old|silver[-\s]haired|white[-\s]haired|gray[-\s]haired|grey[-\s]haired|(?:fifty|sixty|seventy|eighty|[4-9][0-9])(?:-[a-z]+)?[-\s]year[-\s]old)\s+(?:woman|man)\b/i.test(
      promptText || ''
    )
  ) {
    return null;
  }
  const namedInScene = (bible.cast || []).find((c) => {
    const firstName = c.name.split(/[\s(]+/)[0];
    return firstName.length >= 3 && new RegExp(`\\b${escapeRegExp(firstName)}\\b`, 'i').test(narratorLine || '');
  });
  const anyCastNamedInPrompt = (bible.cast || []).some((c) => {
    const firstName = c.name.split(/[\s(]+/)[0];
    return firstName.length >= 3 && new RegExp(`\\b${escapeRegExp(firstName)}\\b`, 'i').test(promptText || '');
  });
  if (namedInScene && !anyCastNamedInPrompt) {
    const displayName = namedInScene.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
    return `Aged character in Scene ${sceneIndex} is unnamed; include "${displayName}" alongside their aged appearance (e.g. "older ${displayName}").`;
  }
  return null;
}

const SHARED_WEARABLE_STATE_RE =
  /\b(?:coat|jacket|raincoat|cloak|parka|apron|sling|bandage|handkerchief|gauze|harness|headlamp|cast|scarf)\b/i;
const SHARED_LOWER_BODY_STATE_RE =
  /\b(?:ankle|foot|feet|boot|boots|shoe|shoes|leg|legs|knee|knees|shin|calf|trouser|trousers|pants|hem|sock|socks)\b/i;
const SHARED_FOREARM_WRIST_STATE_RE = /\b(?:forearm|arm|elbow|wrist)\b/i;
const SHARED_HEAD_TORSO_STATE_RE = /\b(?:face|head|neck|shoulder|cheek|brow|jaw|eye|hair|coat|parka|cloak|jacket)\b/i;
const SHARED_FACE_HAND_CU_RE =
  /\b(?:face|eyes|eyebrows|cheekbones|cheeks|jaw|lips|forehead|hair|hands?|fingers?|wrist)\b/i;
const SHARED_FACE_ONLY_CU_RE =
  /\b(?:face|eyes|eyebrows|cheekbones|cheeks|jaw|lips|forehead|profile)\b/i;
const SHARED_ARM_VISIBLE_RE =
  /\b(?:arm|forearm|elbow|wrist|hands|fingers?|sleeve|sleeves)\b|\bhand\b(?!-(?:drawn|inked|painted|sculpted|crafted|colored|tinted|made|held|lettered))/i;

const TRANSIENT_ACTION_STATE_RE =
  /^\s*(?:sitting|standing|drinking|eating|running|walking|pointing|collapsed|lying|leaning|kneeling|crouching|driving|riding|holding|jumping|climbing|falling|reaching|waving|sleeping|resting|perched|seated|crouched|sprawled)\b|\b(?:sitting|standing|drinking|eating|running|walking|pointing|collapsed|lying|leaning|kneeling|crouching|driving|riding|holding)\s+(?:in|on|at|by|near|with|from|into|onto|across|toward|towards|inside|beside|against|flat|down|up|a|an|the)\b|\binside\s+(?:a|an|the)\s+(?:[a-z0-9-]+\s+){0,3}(?:car|automobile|vehicle|truck|van|bus|train|boat|ship|plane|aircraft|cab|carriage|wagon|cart)\b/i;

export function isTransientActionState(condition: string): boolean {
  const cleaned = (condition || '').trim();
  if (!cleaned) return false;
  return TRANSIENT_ACTION_STATE_RE.test(cleaned);
}

export function findOmittedStateLockIssues(
  scene: Scene,
  bible: StoryBible,
  promptGetter: (beat: Beat) => string
): Array<{ sceneIndex: number; beatIndex: number; message: string }> {
  const results: Array<{ sceneIndex: number; beatIndex: number; message: string }> = [];
  const beats = scene.beats || [];
  const activeSceneStates = (bible.stateTimeline || []).filter(
    (st) => scene.index >= st.fromSceneIndex && (!st.untilSceneIndex || scene.index <= st.untilSceneIndex)
  );
  if (activeSceneStates.length === 0 || beats.length === 0) return results;

  const castById = new Map(bible.cast.map((c) => [c.id, c]));
  for (const st of activeSceneStates) {
    if (isTransientActionState(st.condition)) continue;
    const member = castById.get(st.castId);
    if (!member) continue;
    const cleanMemberName = member.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
    const memberNameRx = new RegExp(
      `\\b(?:${escapeRegExp(member.name)}${cleanMemberName && cleanMemberName !== member.name ? `|${escapeRegExp(cleanMemberName)}` : ''})(?=$|[\\s.,;:!?)'"])`,
      'i'
    );
    const characterBeats = beats.filter(
      (bt) => (bt.castIds || []).includes(st.castId) || memberNameRx.test(promptGetter(bt))
    );
    if (characterBeats.length === 0) continue;
    const isLowerBodyState = SHARED_LOWER_BODY_STATE_RE.test(st.condition);
    const isForearmOnlyState =
      SHARED_FOREARM_WRIST_STATE_RE.test(st.condition) && !SHARED_HEAD_TORSO_STATE_RE.test(st.condition);
    const eligibleBeats =
      isLowerBodyState || isForearmOnlyState
        ? characterBeats.filter((bt) => {
            const shotLow = (bt.shotType || '').toLowerCase();
            const pLow = promptGetter(bt).toLowerCase();
            if (
              isLowerBodyState &&
              shotLow.includes('close-up') &&
              SHARED_FACE_HAND_CU_RE.test(pLow) &&
              !SHARED_LOWER_BODY_STATE_RE.test(pLow)
            ) {
              return false;
            }
            if (
              isForearmOnlyState &&
              shotLow.includes('close-up') &&
              SHARED_FACE_ONLY_CU_RE.test(pLow) &&
              !SHARED_ARM_VISIBLE_RE.test(pLow)
            ) {
              return false;
            }
            return true;
          })
        : characterBeats;
    if (eligibleBeats.length === 0) continue;
    const markerWords = extractStateMarkerWords(st.condition);
    if (markerWords.length < 2) continue;
    const combinedCharPrompts = eligibleBeats
      .map((bt) => promptGetter(bt).toLowerCase())
      .join(' ');
    const hasAnyMarker = markerWords.some((mw) => combinedCharPrompts.includes(mw));
    if (!hasAnyMarker) {
      results.push({
        sceneIndex: scene.index,
        beatIndex: eligibleBeats[0].beatIndex,
        message: `${member.name} is missing active state "${st.condition}" in Scene ${scene.index}; layer it onto the character's base appearance.`,
      });
    } else if (SHARED_WEARABLE_STATE_RE.test(st.condition) && scene.index > st.fromSceneIndex && eligibleBeats.length >= 2) {
      for (const bt of eligibleBeats) {
        const shotLow = (bt.shotType || '').toLowerCase();
        if (shotLow.includes('close-up')) continue;
        const pLow = promptGetter(bt).toLowerCase();
        if (!markerWords.some((mw) => pLow.includes(mw))) {
          results.push({
            sceneIndex: scene.index,
            beatIndex: bt.beatIndex,
            message: `${member.name} dropped active wearable/injury state "${st.condition}" in Beat ${bt.beatIndex}; keep it visible on Wide and Medium shots.`,
          });
        }
      }
    }
  }
  return results;
}

export function collectStateGraphContinuityIssues(
  scenes: Scene[],
  bible: StoryBible,
  generationMode: 'image' | 'video'
): Array<{
  sceneIndex: number;
  beatIndex: number;
  code: 'zone_conflict' | 'camera_contradiction' | 'wardrobe_drift';
  message: string;
}> {
  if (!scenes.length) return [];
  const graphScenes =
    generationMode === 'video'
      ? scenes.map((sc) => ({
          ...sc,
          beats: (sc.beats || []).map((b) => ({
            ...b,
            imagePrompt: b.startFramePrompt || b.imagePrompt,
          })),
        }))
      : scenes;
  const graph = buildSceneStateGraph({
    totalDurationSeconds: graphScenes.reduce((sum, s) => sum + (s.estimatedSeconds || 0), 0),
    generationMode,
    styleProfile: {
      artStyle: bible.worldStyle || '',
      colorPalette: bible.colorPalette || '',
      lighting: bible.lighting || '',
      eraAndSetting: bible.era || '',
    },
    characterSheet: Object.fromEntries((bible.cast || []).map((c) => [c.name, c.visualLock])),
    locationSheet: Object.fromEntries((bible.locations || []).map((l) => [l.name, l.visualLock])),
    storyBible: bible,
    scenes: graphScenes,
  });

  const out: Array<{
    sceneIndex: number;
    beatIndex: number;
    code: 'zone_conflict' | 'camera_contradiction' | 'wardrobe_drift';
    message: string;
  }> = [];

  for (const a of graph.anomalies) {
    if ((a.code === 'zone_conflict' || a.code === 'camera_contradiction') && a.severity === 'error') {
      out.push({
        sceneIndex: a.sceneIndex,
        beatIndex: a.beatIndex,
        code: a.code,
        message: a.message,
      });
    } else if (a.code === 'wardrobe_drift' && /\bshifted\s+from\b/i.test(a.message)) {
      out.push({
        sceneIndex: a.sceneIndex,
        beatIndex: a.beatIndex,
        code: 'wardrobe_drift',
        message: a.message,
      });
    }
  }
  return out;
}

function stampImageContinuityIssues(
  scenes: Scene[],
  issues: ImageContinuityIssue[]
): Scene[] {
  if (issues.length === 0) {
    return scenes.map((sc) => ({
      ...sc,
      beats: (sc.beats || []).map((b) => (b.flaggedIssue ? { ...b, flaggedIssue: undefined } : b)),
    }));
  }
  return scenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((b) => {
      const matched = issues
        .filter((iss) => iss.sceneIndex === sc.index && iss.beatIndex === b.beatIndex)
        .map((iss) => iss.message);
      return matched.length > 0
        ? { ...b, flaggedIssue: matched.join('; ') }
        : { ...b, flaggedIssue: undefined };
    }),
  }));
}

function getSurroundingLocationId(scene: Scene, beatIndex: number): string | undefined {
  const beats = scene.beats || [];
  const idx = beats.findIndex((b) => b.beatIndex === beatIndex);
  if (idx > 0 && idx < beats.length - 1) {
    const prevLoc = beats[idx - 1].locationId;
    const nextLoc = beats[idx + 1].locationId;
    if (prevLoc && nextLoc && prevLoc === nextLoc && prevLoc !== beats[idx].locationId) {
      return prevLoc;
    }
  }
  return undefined;
}

export function buildTargetedPolishPrompt(
  issues: ImageContinuityIssue[],
  scenes: Scene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: string
): string {
  const byBeat = new Map<
    string,
    {
      scene: Scene;
      beat: Beat;
      messages: string[];
      hasWhiplash: boolean;
      hasSettingMismatch: boolean;
      hasMissingExactName: boolean;
    }
  >();
  for (const iss of issues) {
    const sc = scenes.find((s) => s.index === iss.sceneIndex);
    const bt = sc?.beats?.find((b) => b.beatIndex === iss.beatIndex);
    if (!sc || !bt) continue;
    const key = `${sc.index}:${bt.beatIndex}`;
    const existing = byBeat.get(key);
    if (existing) {
      existing.messages.push(iss.message);
      if (iss.code === 'location_whiplash') existing.hasWhiplash = true;
      if (iss.code === 'scene_setting_mismatch') existing.hasSettingMismatch = true;
      if (iss.code === 'missing_exact_reference_name') existing.hasMissingExactName = true;
    } else {
      byBeat.set(key, {
        scene: sc,
        beat: bt,
        messages: [iss.message],
        hasWhiplash: iss.code === 'location_whiplash',
        hasSettingMismatch: iss.code === 'scene_setting_mismatch',
        hasMissingExactName: iss.code === 'missing_exact_reference_name',
      });
    }
  }

  const locNameById = new Map(bible.locations.map((l) => [l.id, l.name]));
  const castNameById = new Map((bible.cast || []).map((c) => [c.id, c.name]));
  const scenePlanByIndex = new Map((bible.scenePlan || []).map((sp) => [sp.sceneIndex, sp]));
  const flaggedLines = Array.from(byBeat.values())
    .map(({ scene, beat, messages, hasWhiplash, hasSettingMismatch, hasMissingExactName }) => {
      const targetLocId = hasWhiplash ? getSurroundingLocationId(scene, beat.beatIndex) : undefined;
      const scenePlanLocId = scenePlanByIndex.get(scene.index)?.locationId;
      const settingTargetLocId =
        hasSettingMismatch && scenePlanLocId && locNameById.has(scenePlanLocId)
          ? scenePlanLocId
          : undefined;
      const targetLocLine = targetLocId
        ? `  Required locationId to fix whiplash: ${targetLocId} (${locNameById.get(targetLocId) || targetLocId})\n`
        : '';
      const settingTargetLine = settingTargetLocId
        ? `  Required target locationId & exact name: ${settingTargetLocId} (${locNameById.get(settingTargetLocId) || settingTargetLocId})\n`
        : '';
      const resolvedExactLocId = targetLocId || settingTargetLocId || beat.locationId || scenePlanLocId;
      const exactLocName = resolvedExactLocId ? locNameById.get(resolvedExactLocId) : undefined;
      const exactCastNames = (beat.castIds || [])
        .map((id) => castNameById.get(id))
        .filter((n): n is string => Boolean(n));
      const exactNamesLine =
        hasMissingExactName && (exactLocName || exactCastNames.length > 0)
          ? `  Exact Continuity Sheet names to use verbatim: ${[
              exactLocName ? `location="${exactLocName}"` : '',
              exactCastNames.length > 0 ? `cast=[${exactCastNames.join(', ')}]` : '',
            ]
              .filter(Boolean)
              .join('; ')}\n`
          : '';
      const beatList = scene.beats || [];
      const bPos = beatList.findIndex((b) => b.beatIndex === beat.beatIndex);
      const prevBeat = bPos > 0 ? beatList[bPos - 1] : undefined;
      const prevBeatLine = prevBeat
        ? `  Previous beat (Beat ${prevBeat.beatIndex}, "${prevBeat.textSpan}"): ${prevBeat.imagePrompt}\n`
        : '';
      return (
        `Scene ${scene.index} Beat ${beat.beatIndex} ("${beat.textSpan}") [Scene narration: "${scene.narratorLine}"]\n` +
        `  Current locationId: ${beat.locationId || 'none'} | Current shotType: ${beat.shotType || 'Medium Shot'}\n` +
        targetLocLine +
        settingTargetLine +
        exactNamesLine +
        prevBeatLine +
        `  Issues to fix: ${messages.join(' ')}\n` +
        `  Current prompt: ${beat.imagePrompt}`
      );
    })
    .join('\n\n');

  const validLocs = bible.locations
    .map((l) => {
      const fixedNote =
        Array.isArray(l.fixedElements) && l.fixedElements.length > 0
          ? ` | Fixed landmarks: ${l.fixedElements.join('; ')}`
          : '';
      return `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}] [lighting: ${l.moodTag || styleProfile.lighting}] [firstScene: ${l.firstSceneIndex || 1}]: ${l.visualLock}${fixedNote}`;
    })
    .join('\n');
  const castLockLines = (bible.cast || [])
    .map((c) => `- ${c.name} (${c.role}, firstScene ${c.firstSceneIndex || 1}): ${c.visualLock}`)
    .join('\n');
  const propLockLines = (bible.props || [])
    .map((p) => `- ${p.name} (firstScene ${p.firstSceneIndex || 1}): ${p.shortLock}`)
    .join('\n');

  return [
    'Rewrite ONLY the flagged beats below to resolve their continuity issues while preserving the locked art style and natural prose.',
    `Style: ${styleProfile.artStyle}. Palette: ${styleProfile.colorPalette}. Lighting: ${styleProfile.lighting}.`,
    'Rules:',
    `- SUBJECT-FIRST WITH EXPLICIT FRAMING: Open EVERY rewritten prompt with Shot Framing + Camera Angle + Subject & Concrete Action (e.g. "Wide eye-level shot of...", "Medium shot of...", "Close-up of..."), then Setting & that location's locked Lighting (never invent outdoor daylight inside an interior), and place the locked Art Style LAST (${styleProfile.artStyle}).`,
    '- Remove any premature character or location named before its firstScene; replace with anonymous silhouettes or an already-introduced setting fitting the narration.',
    '- Fix location whiplash by keeping the beat at the same location as the surrounding beats in that scene.',
    '- Fix duplicate_consecutive_beat by changing the shot size, camera angle, or concrete physical subject so it clearly contrasts with the previous beat (catch subjects mid-action with clear silhouette posture, anchored eye gaze, and natural foreground depth when fitting).',
    '- Fix repeated_angle_run by changing BOTH the cameraAngle JSON field AND the opening framing words of imagePrompt away from Eye-Level (e.g. switch to "Low-Angle" / "Low-angle...", "High-Angle" / "High-angle...", "Overhead" / "Overhead...", or "Over-the-Shoulder" / "Over-the-shoulder...").',
    '- Fix style_contamination by replacing mismatched photoreal lens/skin terms (85mm, bokeh, skin pores, DSLR, film grain), optical blur on retro low-poly 3D, OR mismatched retro-3D terms (pixelated textures, dithered shadows, faceted polygons) with style-native wording matching the locked art style.',
    '- Fix snake_case_leak by replacing any raw snake_case id with the real human character/object name and its concise visual description.',
    '- Fix missing_beat_action by staging a clear PG-13 camera-visible physical action, gesture, or biological state directly depicting the beat narration (e.g. rounded pregnant belly cradled with both hands, head tilted back with jaws wide open lowering a glowing swaddled silhouette, shattered iron chains in sparks, newborn in birthing chamber).',
    '- Fix age_state_contradiction by removing adult traits ("athletic build", "muscular", "bearded") or child traits ("young girl/boy") from any infant or newborn beat.',
    '- Fix unfilmable_abstraction by replacing mental/meta/audio/motion-blur phrases ("as he believes", "highlights his transformation", "highlighting the", "capturing a moment of", "conveying nervous confusion", "expression shifting from", "unseen presence", "vibrations signify", "floorboards creaking", "symbolizing a legacy", "representing the passage of history", "blur of motion") with a concrete visible expression, anchored eye gaze, pose, or prop.',
    '- Fix stray_year_stamp by removing any hallucinated year, plaque, cardboard, scrap, paper rectangle, or letterpress lettering on beats without a 4-digit year in narration.',
    '- Fix lighting_contradiction by turning off overhead fluorescent lights (unlit ceiling tubes) during power outages/blackouts, using phone/flashlight/emergency glow instead, keeping stalled subway trains stopped, and never teleporting historical props into modern bags.',
    '- Fix teleported_prop by removing the historical object from the modern analogy room (library shelf, subway bag, office desk) and instead keeping the frame on the modern person reacting OR cutting cleanly back to the prop inside its established historical hiding place or museum.',
    '- Fix unnamed_aged_character by keeping the character\'s real first name in the prompt alongside their aged description (e.g. "older Clara", "elderly Haru", "sixty-four-year-old Mireille Laurent").',
    '- Fix omitted_state_lock by visibly layering the required active character state (pregnancy, outerwear, companion animal, soot/dirt, harness, headlamp, bandage/injury) on top of their base appearance in every Wide/Medium beat where that character appears.',
    '- Fix missing_character_appearance by weaving the named character\'s locked hair/face and exact garment specifics from Cast below into the beat prompt.',
    '- Fix prop_color_drift by restoring the prop\'s exact locked color and material from Props below.',
    '- Fix zone_conflict by removing indoor-only furniture from exterior locations or exterior street framing from interior locations.',
    '- Fix camera_contradiction by picking ONE consistent camera angle (never mix Low-Angle with Overhead in the same beat).',
    '- Fix wardrobe_drift by restoring the character\'s locked garment color from Cast across consecutive beats.',
    '- Fix withheld_spoiler by removing any visual hint or object that reveals the withheld secret before its reveal scene.',
    '- Fix missing_named_entity by clearly depicting the named character or prop explicitly mentioned in the beat narration.',
    '- Fix prop_state_contradiction by keeping the prop in its current irreversible physical state (broken, opened, burned, drained, unsealed).',
    '- Fix location_state_contradiction by keeping the location in its current lasting physical state (flooded, charred, wrecked, blackout).',
    '- Fix missing_location_anchor by weaving at least 2 fixed spatial landmarks (walls, windows, floor, or fixed furniture) from the active location\'s Fixed landmarks into Wide/Medium beats so the room layout stays anchored.',
    '- Fix scene_setting_mismatch by assigning the valid Story Bible locationId matching the scene narration and Planned Setting, and matching the prompt\'s setting description to that location.',
    '- Fix flat_emotion_label by replacing generic emotion labels ("looks scared", "sad expression", "angry face", "worried look") with observable facial-muscle cues (brows, eyelids, jaw, lips, gaze target) and grounded physical posture.',
    '- Fix missing_exact_reference_name by writing the exact Continuity Sheet name verbatim for the active Cast member(s), Location (on Wide/Medium beats), or recurring Prop instead of shortened aliases or generic synonyms.',
    '- Fix empty_establishing_run by introducing visible subjects, active military/wildlife/conflict cues, or a tighter focal detail matching the narration instead of another empty landscape.',
    '- Advance the action forward from Previous beat: NEVER rewind an already-completed step (for example, do not re-pry or re-break a padlock after chains already snapped in the previous beat).',
    '- Keep prompts self-contained natural prose (2-4 sentences), zero meta prefixes (no Wide:, Close:, Palette:, Base Lighting:, directly inside the imagePrompt), zero empty buzzwords, zero motion/audio cues, ending with ' + aspectFlag,
    '- Return exact sceneIndex, beatIndex, and updated visualFocus for every rewritten beat.',
    '',
    ...(castLockLines ? ['Cast:', castLockLines, ''] : []),
    ...(propLockLines ? ['Props:', propLockLines, ''] : []),
    'Locations:',
    validLocs,
    '',
    'Flagged Beats:',
    flaggedLines,
  ].join('\n');
}

export function mergePolishedBeats(
  originalScenes: Scene[],
  rawPolish: RawBatch,
  plannedScenes: PlannedClipScene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: '--ar 9:16' | '--ar 16:9',
  issues: ImageContinuityIssue[] = [],
  subtitleSpec?: SubtitleStyleSpec,
  shotPlanByKey?: Map<string, PlannedBeatShot>
): Scene[] {
  const whiplashTargets = new Map<string, string>();
  for (const iss of issues) {
    if (iss.code !== 'location_whiplash') continue;
    const sc = originalScenes.find((s) => s.index === iss.sceneIndex);
    if (!sc) continue;
    const targetLocId = getSurroundingLocationId(sc, iss.beatIndex);
    if (targetLocId) {
      whiplashTargets.set(`${iss.sceneIndex}:${iss.beatIndex}`, targetLocId);
    }
  }

  const replacementMap = new Map<
    string,
    {
      shotType?: string;
      cameraAngle?: string;
      locationId?: string;
      castIds?: string[];
      yearStamp?: string;
      visualJob?: string;
      imagePrompt: string;
    }
  >();

  for (const rs of Array.isArray(rawPolish.scenes) ? rawPolish.scenes : []) {
    if (typeof rs.sceneIndex !== 'number') continue;
    for (const rb of Array.isArray(rs.beats) ? rs.beats : []) {
      if (typeof rb.beatIndex !== 'number' || typeof rb.imagePrompt !== 'string' || !rb.imagePrompt.trim()) {
        continue;
      }
      replacementMap.set(`${rs.sceneIndex}:${rb.beatIndex}`, {
        shotType: rb.shotType,
        cameraAngle: rb.cameraAngle,
        locationId: rb.locationId,
        castIds: Array.isArray(rb.castIds) ? rb.castIds.filter((x): x is string => typeof x === 'string') : [],
        yearStamp: rb.yearStamp,
        visualJob: typeof rb.visualFocus === 'string' ? rb.visualFocus : undefined,
        imagePrompt: rb.imagePrompt,
      });
    }
  }

  if (replacementMap.size === 0) return originalScenes;

  const mergedRaw: Scene[] = originalScenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((b) => {
      const key = `${sc.index}:${b.beatIndex}`;
      const rep = replacementMap.get(key);
      if (!rep) return b;
      const snappedLocationId = whiplashTargets.get(key) || rep.locationId || b.locationId;
      return {
        ...b,
        shotType: rep.shotType || b.shotType,
        cameraAngle: rep.cameraAngle || b.cameraAngle,
        locationId: snappedLocationId,
        rawInvalidLocationId: undefined,
        castIds: rep.castIds || b.castIds,
        yearStamp: rep.yearStamp || b.yearStamp,
        visualJob: rep.visualJob || b.visualJob,
        imagePrompt: rep.imagePrompt,
      };
    }),
  }));

  return validateAndPolishImageScenes(
    mergedRaw,
    plannedScenes,
    bible,
    styleProfile,
    aspectFlag,
    subtitleSpec,
    shotPlanByKey
  );
}

export interface PolishFlaggedStoryboardResult {
  scenes: Scene[];
  beforeBeatCount: number;
  afterBeatCount: number;
  remainingIssuesCount: number;
}

export async function polishFlaggedImageScenes(params: {
  scenes: Scene[];
  plannedScenes: PlannedClipScene[];
  bible: StoryBible;
  styleProfile: StyleProfile;
  aspectFlag: '--ar 9:16' | '--ar 16:9';
  subtitleSpec?: SubtitleStyleSpec;
  shotPlanByKey?: Map<string, PlannedBeatShot>;
  apiKey: string;
  modelQuality?: GenerateStoryRequest['modelQuality'];
  initialIssues?: ImageContinuityIssue[];
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
  throwOnAllChunksFailed?: boolean;
  executeCall?: (opts: {
    apiKey: string;
    prompt: string;
    systemInstruction?: string;
    modelQuality?: GenerateStoryRequest['modelQuality'];
    responseSchema: Record<string, unknown>;
    temperature?: number;
    thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
    maxTokens: number;
    maxStreamChars: number;
    errorContext: string;
    userSignal?: AbortSignal;
    onStatusMessage?: (msg: string) => void;
  }) => Promise<RawBatch>;
}): Promise<PolishFlaggedStoryboardResult> {
  const {
    scenes,
    plannedScenes,
    bible,
    styleProfile,
    aspectFlag,
    subtitleSpec,
    shotPlanByKey,
    apiKey,
    modelQuality,
    userSignal,
    onStatusMessage,
    throwOnAllChunksFailed = true,
    executeCall = executeGeminiSchemaCall,
  } = params;
  const judgeThinkingLevel = resolveThinkingLevelForStage(resolveGeminiModelId(modelQuality), 'judge');

  const detectedIssues = params.initialIssues ?? findImageContinuityIssues(scenes, bible);
  const beforeBeatCount = new Set(detectedIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`)).size;
  if (detectedIssues.length === 0) {
    return {
      scenes: stampImageContinuityIssues(scenes, []),
      beforeBeatCount: 0,
      afterBeatCount: 0,
      remainingIssuesCount: 0,
    };
  }

  let finalScenes = scenes;
  const issuesByBeat = new Map<string, ImageContinuityIssue[]>();
  for (const iss of detectedIssues) {
    const key = `${iss.sceneIndex}:${iss.beatIndex}`;
    const list = issuesByBeat.get(key);
    if (list) list.push(iss);
    else issuesByBeat.set(key, [iss]);
  }
  const beatKeys = Array.from(issuesByBeat.keys());
  const POLISH_CHUNK_SIZE = 12;
  const chunks: ImageContinuityIssue[][] = [];
  for (let c = 0; c < beatKeys.length; c += POLISH_CHUNK_SIZE) {
    const chunkIssues: ImageContinuityIssue[] = [];
    for (const k of beatKeys.slice(c, c + POLISH_CHUNK_SIZE)) {
      chunkIssues.push(...(issuesByBeat.get(k) || []));
    }
    if (chunkIssues.length > 0) chunks.push(chunkIssues);
  }
  const isRecoverablePolishErr = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /truncated at the output token limit|runaway repetition loop|exceeded \d+ characters/i.test(msg);
  };

  let succeededChunks = 0;
  let lastError: unknown = null;

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    if (userSignal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
    const chunkIssues = chunks[cIdx];
    const chunkBeatCount = new Set(chunkIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`)).size;
    const chunkMaxStreamChars = Math.max(24000, chunkBeatCount * 3500);
    onStatusMessage?.(
      chunks.length > 1
        ? `Polishing ${chunkBeatCount} flagged beat(s) for continuity (${cIdx + 1}/${chunks.length})...`
        : `Polishing ${chunkBeatCount} flagged ${chunkBeatCount === 1 ? 'beat' : 'beats'} for continuity...`
    );
    try {
      const polishPrompt = buildTargetedPolishPrompt(chunkIssues, finalScenes, bible, styleProfile, aspectFlag);
      const polishSystemInstruction = buildImageBatchSystemInstruction(styleProfile, aspectFlag, bible);
      let rawPolish: RawBatch;
      try {
        rawPolish = await executeCall({
          apiKey,
          prompt: polishPrompt,
          systemInstruction: polishSystemInstruction,
          modelQuality,
          responseSchema: DIRECT_BATCH_SCHEMA,
          thinkingLevel: judgeThinkingLevel,
          maxTokens: 16384,
          maxStreamChars: chunkMaxStreamChars,
          errorContext: 'Polishing flagged beats',
          userSignal,
          onStatusMessage,
        });
      } catch (innerErr) {
        if (!isRecoverablePolishErr(innerErr) || userSignal?.aborted) throw innerErr;
        rawPolish = await executeCall({
          apiKey,
          prompt: polishPrompt,
          systemInstruction: polishSystemInstruction,
          modelQuality,
          responseSchema: DIRECT_BATCH_SCHEMA,
          thinkingLevel: judgeThinkingLevel,
          maxTokens: 16384,
          maxStreamChars: chunkMaxStreamChars,
          errorContext: 'Polishing flagged beats',
          userSignal,
          onStatusMessage,
        });
      }
      finalScenes = mergePolishedBeats(
        finalScenes,
        rawPolish,
        plannedScenes,
        bible,
        styleProfile,
        aspectFlag,
        chunkIssues,
        subtitleSpec,
        shotPlanByKey
      );
      succeededChunks++;
    } catch (err) {
      if (userSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      lastError = err;
    }
  }

  if (succeededChunks === 0 && lastError && throwOnAllChunksFailed) {
    throw lastError;
  }

  const remainingIssues = findImageContinuityIssues(finalScenes, bible);
  finalScenes = stampImageContinuityIssues(finalScenes, remainingIssues);
  const afterBeatCount = new Set(remainingIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`)).size;
  return {
    scenes: finalScenes,
    beforeBeatCount,
    afterBeatCount,
    remainingIssuesCount: remainingIssues.length,
  };
}

export async function polishFlaggedImageStoryboard(params: {
  result: StoryGenerationResult;
  format: StoryFormat;
  platform: string;
  apiKey: string;
  modelQuality?: GenerateStoryRequest['modelQuality'];
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
}): Promise<PolishFlaggedStoryboardResult> {
  const { result, format, platform, apiKey, modelQuality, userSignal, onStatusMessage } = params;
  if (!result.storyBible) {
    throw new Error('This storyboard does not include a Story Bible to check against.');
  }
  const aspectFlag: '--ar 9:16' | '--ar 16:9' = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const subtitleSpec = result.autoSubtitles ? buildSubtitleStyleSpec(platform, aspectFlag) : undefined;
  const plannedScenes: PlannedClipScene[] = (result.scenes || []).map((sc) => ({
    index: sc.index,
    narratorLine: sc.narratorLine,
    estimatedSeconds: sc.estimatedSeconds,
    beats: (sc.beats || []).map((b) => ({
      beatIndex: b.beatIndex,
      textSpan: b.textSpan,
      estimatedSeconds: b.estimatedSeconds,
    })),
  }));

  return polishFlaggedImageScenes({
    scenes: result.scenes,
    plannedScenes,
    bible: result.storyBible,
    styleProfile: result.styleProfile,
    aspectFlag,
    subtitleSpec,
    apiKey,
    modelQuality,
    userSignal,
    onStatusMessage,
    throwOnAllChunksFailed: true,
  });
}
