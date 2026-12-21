import {
  Beat,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryArchetype,
  StoryBible,
  StoryBibleCastMember,
  StoryBibleLocation,
  StoryBibleProp,
  StoryGenerationResult,
  StyleProfile,
  VisualStyleFamily,
} from '../types';
import { executeGeminiSchemaCall } from './geminiApi';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PlannedClipScene,
  saveGroundedCheckpoint,
} from './groundedCheckpoint';
import {
  classifyVisualStyleFamily,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from './textSanitizers';
import { escapeRegExp, planNarrationClips } from './pipeline/lockSanitizers';

const ALLOWED_ARCHETYPES: ReadonlySet<StoryArchetype> = new Set([
  'what_if_speculative',
  'science_anatomy_explainer',
  'listicle_fact_shorts',
  'historical_documentary',
  'mystery_thriller',
  'character_narrative',
]);

const YEAR_TOKEN_RE = /\b(1[0-9]{3}|20[0-9]{2}|[1-9][0-9]{2}\s?(?:AD|BC|BCE|CE))\b/i;

const COMPACT_BIBLE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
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
        },
        required: ['id', 'name', 'role', 'visualLock'],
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
          moodTag: { type: 'STRING' },
        },
        required: ['id', 'name', 'locationType', 'visualLock'],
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
        },
        required: ['id', 'name', 'shortLock'],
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

const DIRECT_BATCH_SCHEMA: Record<string, unknown> = {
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
                cameraAngle: { type: 'STRING' },
                locationId: { type: 'STRING' },
                castIds: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                },
                yearStamp: { type: 'STRING' },
                imagePrompt: { type: 'STRING' },
              },
              required: ['beatIndex', 'shotType', 'locationId', 'imagePrompt'],
            },
          },
        },
        required: ['sceneIndex', 'beats'],
      },
    },
  },
  required: ['scenes'],
};

interface RawBible {
  title?: string;
  archetype?: string;
  artStyle?: string;
  styleTag?: string;
  colorPalette?: string;
  lighting?: string;
  era?: string;
  setting?: string;
  worldStyle?: string;
  yearStampTypography?: { fontStyle?: string; color?: string; plate?: string };
  cast?: Array<{ id?: string; name?: string; role?: string; visualLock?: string }>;
  locations?: Array<{
    id?: string;
    name?: string;
    locationType?: string;
    visualLock?: string;
    moodTag?: string;
  }>;
  props?: Array<{ id?: string; name?: string; shortLock?: string }>;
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
      imagePrompt?: string;
    }>;
  }>;
}

function cleanText(val: unknown, fallback = ''): string {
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

function deduplicateSentences(text: string): string {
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

export function normalizeCompactBible(
  raw: RawBible,
  req: GenerateStoryRequest
): { bible: StoryBible; styleProfile: StyleProfile; title: string; archetype: StoryArchetype } {
  const requestedStyle = cleanText(req.characterStyle);
  const artStyle = requestedStyle || cleanText(raw.artStyle, 'Cinematic editorial illustration');
  const styleFamily: VisualStyleFamily = classifyVisualStyleFamily(artStyle);
  const styleTag = cleanText(raw.styleTag, artStyle).slice(0, 80);
  const colorPalette = cleanText(raw.colorPalette, 'Balanced natural tones with subtle warm highlights');
  const lighting = cleanText(raw.lighting, 'Directional natural light with soft atmospheric shadows');
  const era = cleanText(raw.era, 'Contemporary');
  const setting = cleanText(raw.setting, 'Grounded story setting');
  const worldStyle = cleanText(raw.worldStyle, artStyle);

  const rawArchetype = cleanText(raw.archetype) as StoryArchetype;
  const archetype: StoryArchetype = ALLOWED_ARCHETYPES.has(rawArchetype)
    ? rawArchetype
    : 'character_narrative';

  const cast: StoryBibleCastMember[] = (Array.isArray(raw.cast) ? raw.cast : [])
    .filter((c) => c && (c.name || c.visualLock))
    .map((c, idx) => {
      const name = cleanText(c.name, `Character ${idx + 1}`);
      const visualLock = cleanText(c.visualLock, name);
      return {
        id: slugId(c.id || name, 'char', idx),
        name,
        role: cleanText(c.role, 'Character'),
        visualLock,
        shortLock: visualLock,
      };
    });

  const locations: StoryBibleLocation[] = (Array.isArray(raw.locations) ? raw.locations : [])
    .filter((l) => l && (l.name || l.visualLock))
    .map((l, idx) => {
      const name = cleanText(l.name, `Location ${idx + 1}`);
      const visualLock = cleanText(l.visualLock, name);
      const locationType = inferLocationTypeSimple(name, visualLock, l.locationType);
      return {
        id: slugId(l.id || name, 'loc', idx),
        name,
        locationType,
        visualLock,
        moodTag: cleanText(l.moodTag, lighting),
      };
    });

  if (locations.length === 0) {
    locations.push({
      id: 'loc_main',
      name: setting,
      locationType: inferLocationTypeSimple(setting, worldStyle),
      visualLock: `${setting}, ${lighting}`,
      moodTag: lighting,
    });
  }

  const props: StoryBibleProp[] = (Array.isArray(raw.props) ? raw.props : [])
    .filter((p) => p && (p.name || p.shortLock))
    .map((p, idx) => {
      const name = cleanText(p.name, `Prop ${idx + 1}`);
      return {
        id: slugId(p.id || name, 'prop', idx),
        name,
        shortLock: cleanText(p.shortLock, name),
      };
    });

  const yearStampTypography = {
    fontStyle: cleanText(raw.yearStampTypography?.fontStyle, 'clean bold geometric serif'),
    color: cleanText(raw.yearStampTypography?.color, 'crisp warm ivory'),
    plate: cleanText(raw.yearStampTypography?.plate, 'subtle translucent dark band in upper third'),
  };

  const title = cleanText(raw.title, req.story.trim().split(/\s+/).slice(0, 6).join(' ') || 'Untitled Story');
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

  const bible: StoryBible = {
    storyGist: title,
    cast,
    locations,
    props,
    events: Array.isArray(raw.events) ? raw.events.map((e) => cleanText(e)).filter(Boolean) : [],
    withheld: [],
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

function buildCompactBiblePrompt(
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
    '- Auto-detect the best archetype for this story (storyMode is auto).',
    '- If the user specified a visual style below, preserve it faithfully in artStyle and worldStyle without overriding it into photorealism.',
    '- For every cast member, write ONLY visible physical traits (approx age, hair, outfit colors/garments, visible accessories). Do NOT include invisible emotions, thoughts, or personality traits.',
    '- For every location, explicitly set locationType to "interior" or "exterior", and describe consistent materials, architecture/landscape, and mood lighting.',
    '- Include key recurring props with concise visible descriptions.',
    '- Provide cohesive yearStampTypography (fontStyle, color, plate) matching the story era and art style so any beat mentioning a year gets consistent title-card lettering.',
    '- Keep every description crisp and concrete (1 sentence per lock).',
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

function buildBatchPromptsRequest(
  batch: PlannedClipScene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: string,
  prevBeatSummary?: string
): string {
  const castBlock =
    bible.cast.length > 0
      ? bible.cast.map((c) => `- ${c.id} (${c.name}, ${c.role}): ${c.visualLock}`).join('\n')
      : '- None (no recurring named cast)';
  const locBlock = bible.locations
    .map((l) => `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}]: ${l.visualLock}`)
    .join('\n');
  const propBlock =
    (bible.props || []).length > 0
      ? (bible.props || []).map((p) => `- ${p.id} (${p.name}): ${p.shortLock}`).join('\n')
      : '- None';
  const typo = bible.yearStampTypography;
  const typoText = typo
    ? `${typo.fontStyle}, ${typo.color} text on a ${typo.plate}`
    : 'clean bold serif ivory lettering on a subtle dark upper band';

  const scenesBlock = batch
    .map((sc) => {
      const beatLines = sc.beats
        .map((b) => `  Beat ${b.beatIndex}: "${b.textSpan}"`)
        .join('\n');
      return `Scene ${sc.index} ("${sc.narratorLine}"):\n${beatLines}`;
    })
    .join('\n\n');

  return [
    'Write ONE self-contained, natural-language Text-to-Image prompt for EVERY beat below.',
    'Core Rules:',
    `1. Match the exact locked art style on every beat: ${styleProfile.artStyle}. Palette: ${styleProfile.colorPalette}. Lighting: ${styleProfile.lighting}.`,
    '2. Natural prose only: weave shot framing, camera angle, setting/location, lighting, active cast appearance, and concrete subject action into 2-4 crisp sentences. Do NOT output robotic "Details:" lists or keyword dumps.',
    '3. Respect Interior/Exterior location locks strictly! Never write "inside" or "indoor" for an [EXTERIOR] location, and never write an open sky vista as the whole room for an [INTERIOR] location.',
    '4. Show exact physical visuals for every narration beat. If a beat is abstract or conceptual, translate it into a grounded physical metaphor or visual proof inside the story world.',
    '5. Keep character appearances consistent by naturally weaving the matching cast member clothing/hair/traits whenever they appear in the beat.',
    '6. Still images only: ZERO camera motion verbs (no pan, tilt, zoom, dolly, tracking shot, push in) and ZERO audio/SFX/dialogue directives.',
    `7. Embedded Year Stamp Rule: whenever a beat narration explicitly mentions a year or date (e.g. 1919, 1969, 1518, 865 AD), set yearStamp to that exact year string and include title-card lettering directly inside the imagePrompt reading that exact year in ${typoText}. Do NOT add year text on beats that do not mention a year.`,
    `8. End EVERY imagePrompt with the exact flag: ${aspectFlag}`,
    '9. Vary shotType and cameraAngle naturally across consecutive beats so adjacent frames feel edited and cinematic.',
    prevBeatSummary ? `Previous Beat Continuity Context: ${prevBeatSummary}` : '',
    '',
    'Story Bible Cast:',
    castBlock,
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

function splitScenesIntoBatches(plannedScenes: PlannedClipScene[], maxBeatsPerBatch = 16): PlannedClipScene[][] {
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
export function validateAndPolishImageScenes(
  scenes: Scene[],
  plannedScenes: PlannedClipScene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: '--ar 9:16' | '--ar 16:9'
): Scene[] {
  const locById = new Map<string, StoryBibleLocation>();
  for (const loc of bible.locations) {
    locById.set(loc.id, loc);
  }

  const fallbackLoc = bible.locations[0];
  const typo = bible.yearStampTypography;
  const typoDesc = typo
    ? `${typo.fontStyle}, ${typo.color} text on a ${typo.plate}`
    : 'clean bold serif ivory lettering on a subtle dark upper band';

  return plannedScenes.map((planned, sIdx) => {
    const generatedScene = scenes.find((s) => s.index === planned.index) || scenes[sIdx];
    const polishedBeats: Beat[] = planned.beats.map((pb, bIdx) => {
      const generatedBeat =
        generatedScene?.beats?.find((b) => b.beatIndex === pb.beatIndex) ||
        generatedScene?.beats?.[bIdx];

      const loc = (generatedBeat?.locationId && locById.get(generatedBeat.locationId)) || fallbackLoc;
      const locType = loc?.locationType || 'exterior';

      let prompt = sanitizeMotionForStillFrame(generatedBeat?.imagePrompt || '');
      // Strip any existing --ar flag so we normalize to exactly one valid flag at the end
      prompt = prompt.replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();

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

      // Embedded Year Stamp guarantee for beats mentioning a year
      const yearMatch = pb.textSpan.match(YEAR_TOKEN_RE);
      const detectedYear = yearMatch ? yearMatch[1].replace(/\s+/g, ' ').trim() : generatedBeat?.yearStamp;
      const finalYearStamp = yearMatch ? detectedYear : undefined;
      if (finalYearStamp && !new RegExp(escapeRegExp(finalYearStamp), 'i').test(prompt)) {
        prompt = `${prompt.replace(/\.+$/, '')}. Title-card lettering reads "${finalYearStamp}" in ${typoDesc}.`;
      }

      // Deduplicate exact repeated sentences and normalize ending punctuation + single --ar flag
      prompt = deduplicateSentences(prompt)
        .replace(/,\s*,+/g, ',')
        .replace(/\s{2,}/g, ' ')
        .trim();
      prompt = `${prompt.replace(/[.,;:\s]+$/, '')}. ${aspectFlag}`;

      return {
        beatIndex: pb.beatIndex,
        textSpan: pb.textSpan,
        imagePrompt: prompt,
        estimatedSeconds: pb.estimatedSeconds,
        shotType: generatedBeat?.shotType || (bIdx === 0 ? 'Wide Establishing' : 'Medium Shot'),
        cameraAngle: generatedBeat?.cameraAngle || 'Eye-Level',
        locationId: loc?.id,
        castIds: Array.isArray(generatedBeat?.castIds) ? generatedBeat.castIds : [],
        view: locType === 'interior' ? 'interior' : 'exterior',
        ...(finalYearStamp ? { yearStamp: finalYearStamp } : {}),
      };
    });

    return {
      index: planned.index,
      narratorLine: planned.narratorLine,
      estimatedSeconds: planned.estimatedSeconds,
      beats: polishedBeats,
      lightingState: styleProfile.lighting,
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
    }
  );

  const existingCkpt = getGroundedCheckpoint(checkpointKey);
  let bible: StoryBible;
  let styleProfile: StyleProfile;
  let title: string;
  let archetype: StoryArchetype;
  const completedScenes: Scene[] = [];

  if (existingCkpt?.bible && existingCkpt.totalWords === plan.totalWords) {
    bible = existingCkpt.bible;
    archetype = bible.archetype || 'character_narrative';
    title = bible.storyGist || 'Untitled Story';
    styleProfile = {
      artStyle: normalizedReq.characterStyle?.trim() || bible.worldStyle,
      styleTag: bible.styleTag,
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
    const rawBible = await executeGeminiSchemaCall<RawBible>({
      apiKey,
      prompt: buildCompactBiblePrompt(normalizedReq, plan.plannedScenes, plan.authorNotes),
      modelQuality: normalizedReq.modelQuality,
      responseSchema: COMPACT_BIBLE_SCHEMA,
      temperature: 0.25,
      thinkingLevel: 'low',
      errorContext: 'Building Story Bible',
      userSignal,
      onStatusMessage,
    });
    const normalized = normalizeCompactBible(rawBible, normalizedReq);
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

  const completedIdxSet = new Set(completedScenes.map((s) => s.index));
  const remainingScenes = plan.plannedScenes.filter((sc) => !completedIdxSet.has(sc.index));
  const batches = splitScenesIntoBatches(remainingScenes, 16);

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
    const prevBeat = lastCompleted?.beats?.[lastCompleted.beats.length - 1];
    const prevBeatSummary = prevBeat
      ? `Scene ${lastCompleted.index} Beat ${prevBeat.beatIndex} (${prevBeat.shotType || 'Shot'}): ${prevBeat.textSpan}`
      : undefined;

    const rawBatch = await executeGeminiSchemaCall<RawBatch>({
      apiKey,
      prompt: buildBatchPromptsRequest(batch, bible, styleProfile, aspectFlag, prevBeatSummary),
      modelQuality: normalizedReq.modelQuality,
      responseSchema: DIRECT_BATCH_SCHEMA,
      temperature: 0.35,
      thinkingLevel: 'minimal',
      errorContext: `Writing Scenes ${firstIdx}-${lastIdx}`,
      userSignal,
      onStatusMessage,
    });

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
        })),
      })
    );

    const polishedBatch = validateAndPolishImageScenes(
      mappedRawScenes,
      batch,
      bible,
      styleProfile,
      aspectFlag
    );

    completedScenes.push(...polishedBatch);
    completedScenes.sort((a, b) => a.index - b.index);

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes: plan.plannedScenes,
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

  onStatusMessage?.('Finalizing prompts...');
  clearGroundedCheckpoint(checkpointKey);

  return buildResultObject({
    req: normalizedReq,
    title,
    bible,
    styleProfile,
    archetype,
    scenes: completedScenes,
    timingSource: plan.timingSource,
    totalPlannedScenes: plan.plannedScenes.length,
    isPartial: false,
  });
}
