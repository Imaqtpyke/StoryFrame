import {
  Beat,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryBible,
  StoryBibleBeatNote,
  StoryBibleCastMember,
  StoryBibleCharacterStateChange,
  StoryBibleColorScriptEntry,
  StoryBibleEffectLevel,
  StoryBibleHeroObject,
  StoryBibleLocation,
  StoryBibleLocationLightingVariant,
  StoryBiblePaletteAccent,
  StoryBibleProp,
  StoryBiblePropStateVariant,
  StoryBibleSceneEffectCeiling,
  StoryBibleStyleVocabulary,
  StoryBibleWhereaboutsEntry,
  StoryGenerationResult,
  StyleProfile,
  VisualStyleFamily,
} from "../types";
import { executeGeminiSchemaCall, paceGeminiStep } from "./geminiApi";
import { executeImageStoryboardPipeline } from "./imageStoryboardPipeline";
import { executeVideoStoryboardPipeline } from "./videoStoryboardPipeline";
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PlannedClipScene,
  saveGroundedCheckpoint,
} from "./groundedCheckpoint";
export {
  clearGroundedProgressForRequest,
  getGroundedProgressForRequest,
} from "./groundedProgress";
import {
  classifyVisualStyleFamily,
  formatEntityDisplayName,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from "./textSanitizers";
import {
  analyzeStoryAdaptation,
  hybridResolveArchetype,
  StoryAdaptationProfile,
} from "./storyAdapter";
import {
  buildMissingLocationsPrompt,
  buildSceneBatchPrompt,
  buildScopedSceneBatchSchema,
  buildStoryBiblePrompt,
  MISSING_LOCATIONS_SCHEMA,
  SCENE_BATCH_SCHEMA,
  STORY_BIBLE_SCHEMA,
} from "./pipeline/schemasAndPrompts";
import {
  RawLocationsResponseSchema,
  RawSceneBatchResponseSchema,
  RawStoryBibleResponseSchema,
} from "./pipeline/boundarySchemas";
import {
  attachBeatNotesToPlannedScenes,
  clampStyleTag,
  cleanCompleteLock,
  compileStoryBeatLedger,
  CURVED_PROP_NAME_RE,
  deduplicateLockClauses,
  deriveSignatureFromCast,
  deriveStyleVocabulary,
  detectMissingSettingNames,
  ensureImpliedAgentsInBible,
  escapeRegExp,
  extractNamedShortCodes,
  fixBrokenArticleLockGrammar,
  harmonizeLocationMaterials,
  inferLocationType,
  isMonochromeWorldStyle,
  isInvalidStateTimelineEntry,
  isNarratedHeroObjectWarranted,
  locationMatchesPlaceName,
  mergeDuplicateLocations,
  normalizePaletteWithAccents,
  planNarrationClips,
  rebuildCastLockWithTraits,
  resolveTargetVideoDuration,
  resolveYearStampTargets,
  resolveYearStampTypography,
  restoreLocationPlaceNames,
  sanitizeCurvedPropShapeWords,
  sanitizeHandsLockForCastMember,
  sanitizeInteriorLockText,
  sanitizePlaceholderLockValue,
  sanitizePoseNeutralLock,
  stripLightingFromLocationLock,
  stripUnlistedWearableAccessories,
  fillMissingColorScriptEntries,
  stripUndeclaredColorsInMonochrome,
} from "./pipeline/lockSanitizers";
import {
  appendMissingTokensWithinCap,
  buildNeutralFallbackPrompt,
  compileBeatFromSlots,
  enforcePerScenePrimaryLighting,
  enforcePlacementVariety,
  extractCanonicalPlacement,
  extractPrimaryActionVerbLemma,
  findConsecutiveBeatRepetitions,
  formatBeatLedgerSummary,
  inferMaxSceneEffectLevel,
  normalizeConsecutiveGroupCounts,
  pruneUnusedBibleLocations,
  type RawSlotBeatInput,
  sanitizeMentalStatesToVisibleCues,
  TITLE_CARD_SENTENCE_RE,
} from "./pipeline/promptCompiler";
import {
  healCompiledScenesDeterministically,
  repairFlaggedStoryboardBeats,
  rescueStubStoryboardBeats,
  runDirectorQaPass,
  runFreshEyesVisualJudge,
} from "./pipeline/repairEngine";
import {
  collectCombinedErrorIssues,
  stampFlaggedIssuesOnScenes,
} from "./pipeline/auditHelper";
import {
  applySceneGraphIRPass,
  buildCumulativeStateLedger,
  formatStateLedgerForPrompt,
} from "./pipeline/sceneGraphIR";

interface RawCastItem {
  id?: unknown;
  name?: unknown;
  role?: unknown;
  visualLock?: unknown;
  shortLock?: unknown;
  signature?: unknown;
  exteriorLock?: unknown;
  interiorLock?: unknown;
  detailLock?: unknown;
  faceLock?: unknown;
  handsLock?: unknown;
  bootsLock?: unknown;
  firstSceneIndex?: unknown;
}

interface RawPropStateVariantItem {
  state?: unknown;
  lock?: unknown;
}

interface RawPropItem {
  id?: unknown;
  name?: unknown;
  shortLock?: unknown;
  exteriorLock?: unknown;
  interiorLock?: unknown;
  detailLock?: unknown;
  stateVariants?: unknown;
  firstSceneIndex?: unknown;
}

interface RawLocationLightingVariantItem {
  lighting?: unknown;
  lock?: unknown;
}

interface RawLocationItem {
  id?: unknown;
  name?: unknown;
  locationType?: unknown;
  locationScale?: unknown;
  visualLock?: unknown;
  exteriorLock?: unknown;
  interiorLock?: unknown;
  detailLock?: unknown;
  intactLock?: unknown;
  devastatedLock?: unknown;
  damageSceneIndex?: unknown;
  damageBeatIndex?: unknown;
  moodTag?: unknown;
  fixedElements?: unknown;
  lightingVariants?: unknown;
}

interface RawStateTimelineItem {
  castId?: unknown;
  fromSceneIndex?: unknown;
  fromBeatIndex?: unknown;
  untilSceneIndex?: unknown;
  condition?: unknown;
  visibleMarkers?: unknown;
}

interface RawHeroObjectItem {
  id?: unknown;
  name?: unknown;
  sceneIndex?: unknown;
  requiredFeatures?: unknown;
  shadowProxyRequired?: unknown;
}

interface RawWhereaboutsItem {
  sceneIndex?: unknown;
  castId?: unknown;
  castName?: unknown;
  locationId?: unknown;
  place?: unknown;
  insideOutside?: unknown;
  suited?: unknown;
}

interface RawPaletteAccentItem {
  element?: unknown;
  colors?: unknown;
}

interface RawEffectLevelItem {
  level?: unknown;
  description?: unknown;
}

interface RawSceneEffectLevelItem {
  sceneIndex?: unknown;
  maxLevel?: unknown;
}

interface RawColorScriptItem {
  sceneIndex?: unknown;
  palette?: unknown;
  lightHue?: unknown;
  forbiddenHues?: unknown;
}

interface RawBeatNoteItem {
  sceneIndex?: unknown;
  beatIndex?: unknown;
  note?: unknown;
}

interface RawSceneEnvironmentItem {
  sceneIndex?: unknown;
  locationId?: unknown;
  suggestedLocationName?: unknown;
  scaleTier?: unknown;
}

interface RawStoryBiblePayload {
  title?: unknown;
  archetype?: string;
  styleFamily?: unknown;
  styleTag?: string;
  worldStyle?: unknown;
  colorPalette?: unknown;
  lighting?: unknown;
  era?: unknown;
  threat?: unknown;
  spatialMap?: unknown;
  payoffImage?: unknown;
  alternateLife?: unknown;
  storyGist?: unknown;
  cast?: RawCastItem[];
  props?: RawPropItem[];
  locations?: RawLocationItem[];
  stateTimeline?: RawStateTimelineItem[];
  heroObjects?: RawHeroObjectItem[];
  styleVocabulary?: { allowed?: unknown; banned?: unknown };
  motifs?: unknown;
  whereabouts?: RawWhereaboutsItem[];
  paletteAccents?: RawPaletteAccentItem[];
  effectLadder?: RawEffectLevelItem[];
  sceneEffectLevels?: RawSceneEffectLevelItem[];
  colorScript?: RawColorScriptItem[];
  beatNotes?: RawBeatNoteItem[];
  events?: unknown;
  withheld?: unknown;
  forbidden?: unknown;
  sceneEnvironments?: RawSceneEnvironmentItem[];
  assumptions?: unknown;
  openingPlace?: { name?: unknown; visualLock?: unknown; locationId?: unknown };
  beatLedger?: StoryBible['beatLedger'];
  [key: string]: unknown;
}

interface RawSceneBatchItem {
  sceneIndex?: unknown;
  effectLevel?: unknown;
  timeOfDay?: unknown;
  lightingState?: unknown;
  timeFrame?: unknown;
  eraOfPeople?: unknown;
  beats?: RawSlotBeatInput[];
}

// Full re-export barrel for backward compatibility across App.tsx, beatRewriteService.ts, and systemTestSuite.ts
export * from "./pipeline/schemasAndPrompts";
export * from "./pipeline/lockSanitizers";
export * from "./pipeline/promptCompiler";
export * from "./pipeline/continuityAuditor";
export * from "./pipeline/repairEngine";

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
  const requestedStyle =
    (req.characterStyle || "").trim() || "Cinematic visual storytelling";
  const prompt = buildStoryBiblePrompt({
    req,
    plannedScenes,
    authorNotes,
    adaptation,
  });

  const raw = await executeGeminiSchemaCall<RawStoryBiblePayload>({
    apiKey,
    prompt,
    modelQuality: req.modelQuality || 'standard',
    responseSchema: STORY_BIBLE_SCHEMA,
    zodSchema: RawStoryBibleResponseSchema,
    temperature: 0.2,
    thinkingLevel: 'medium',
    errorContext: 'Story Bible generation',
    userSignal,
    onStatusMessage,
  });

  const resolvedArchetype = hybridResolveArchetype(
    adaptation.archetype,
    raw?.archetype,
    req.storyMode,
    plannedScenes.map((s) => s.narratorLine || '').join(' ')
  );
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
        .filter((c: RawCastItem) => Boolean(c && (c.name || c.id) && c.visualLock))
        .map((c: RawCastItem, idx: number) => {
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
                .map((s: unknown) => sanitizePoseNeutralLock(sanitizeMentalStatesToVisibleCues(String(s), false), 6))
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
        .filter((p: RawPropItem) => Boolean(p && (p.name || p.id) && p.shortLock))
        .map((p: RawPropItem, idx: number) => {
          const propName = formatEntityDisplayName(String(p.name || p.id || `Prop ${idx + 1}`));
          const cleanLock = (txt: unknown, cap = 12): string | undefined => {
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
            ? (p.stateVariants as RawPropStateVariantItem[])
                .filter((sv) => Boolean(sv && sv.state && sv.lock))
                .map((sv) => ({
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
        .filter((l: RawLocationItem) => Boolean(l && (l.name || l.id) && l.visualLock))
        .map((l: RawLocationItem, idx: number) => {
          const lightingVariants: StoryBibleLocationLightingVariant[] = Array.isArray(l.lightingVariants)
            ? (l.lightingVariants as RawLocationLightingVariantItem[])
                .filter((lv) => Boolean(lv && lv.lighting && lv.lock))
                .map((lv) => ({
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
            ? l.fixedElements.map((f: unknown) => normalizeUnicodeAndDashes(String(f)).trim().toLowerCase()).filter(Boolean)
            : [];
          const cleanVisual = stripLightingFromLocationLock(String(l.visualLock), 25) || sanitizePlaceholderLockValue(String(l.visualLock));
          const moodTag = l.moodTag ? sanitizePlaceholderLockValue(String(l.moodTag)) : undefined;
          const name = formatEntityDisplayName(String(l.name || l.id || `Location ${idx + 1}`));
          const rawType = l.locationType === 'interior' || l.locationType === 'exterior' ? l.locationType : undefined;
          const validScales: ReadonlyArray<NonNullable<StoryBibleLocation['locationScale']>> = [
            'microscopic',
            'interior_room',
            'exterior_landmark',
            'orbital_space',
            'abstract_void',
          ];
          const rawScale =
            typeof l.locationScale === 'string' &&
            validScales.includes(l.locationScale as NonNullable<StoryBibleLocation['locationScale']>)
              ? (l.locationScale as NonNullable<StoryBibleLocation['locationScale']>)
              : undefined;
          return harmonizeLocationMaterials({
            id: String(l.id || `loc_${idx + 1}`),
            name,
            locationType: inferLocationType({ name, locationType: rawType }),
            ...(rawScale ? { locationScale: rawScale } : {}),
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
        .filter((st: RawStateTimelineItem): st is RawStateTimelineItem & { castId: unknown; fromSceneIndex: number; visibleMarkers: unknown[] } =>
          Boolean(st && st.castId && typeof st.fromSceneIndex === 'number' && Array.isArray(st.visibleMarkers))
        )
        .map((st) => ({
          castId: String(st.castId).trim(),
          fromSceneIndex: Math.max(1, Math.floor(st.fromSceneIndex)),
          ...(typeof st.fromBeatIndex === 'number' ? { fromBeatIndex: Math.max(1, Math.floor(st.fromBeatIndex)) } : {}),
          ...(typeof st.untilSceneIndex === 'number' ? { untilSceneIndex: Math.max(1, Math.floor(st.untilSceneIndex)) } : {}),
          condition: normalizeUnicodeAndDashes(String(st.condition || '')).trim(),
          visibleMarkers: st.visibleMarkers.map((m: unknown) => sanitizePoseNeutralLock(String(m), 6)).filter(Boolean),
        }))
        .filter((st: StoryBibleCharacterStateChange) => !isInvalidStateTimelineEntry(st.condition, st.visibleMarkers))
    : [];

  const fullNarrationForHeroCheck = plannedScenes.map((s) => s.narratorLine || '').join(' ');
  const heroObjects: StoryBibleHeroObject[] = Array.isArray(raw?.heroObjects)
    ? raw.heroObjects
        .filter((h: RawHeroObjectItem): h is RawHeroObjectItem & { name: unknown; sceneIndex: number } =>
          Boolean(h && h.name && typeof h.sceneIndex === 'number')
        )
        .map((h) => ({
          ...(h.id ? { id: String(h.id).trim() } : {}),
          name: formatEntityDisplayName(String(h.name)),
          sceneIndex: Math.max(1, Math.floor(h.sceneIndex)),
          requiredFeatures: Array.isArray(h.requiredFeatures)
            ? h.requiredFeatures.map((f: unknown) => normalizeUnicodeAndDashes(String(f)).trim()).filter(Boolean)
            : [],
          ...(typeof h.shadowProxyRequired === 'boolean' ? { shadowProxyRequired: h.shadowProxyRequired } : {}),
        }))
        .filter((h: StoryBibleHeroObject) => isNarratedHeroObjectWarranted(h, fullNarrationForHeroCheck))
    : [];

  const rawVocab: StoryBibleStyleVocabulary | undefined =
    raw?.styleVocabulary && (Array.isArray(raw.styleVocabulary.allowed) || Array.isArray(raw.styleVocabulary.banned))
      ? {
          allowed: Array.isArray(raw.styleVocabulary.allowed)
            ? raw.styleVocabulary.allowed.map((s: unknown) => normalizeUnicodeAndDashes(String(s)).trim()).filter(Boolean)
            : [],
          banned: Array.isArray(raw.styleVocabulary.banned)
            ? raw.styleVocabulary.banned.map((s: unknown) => normalizeUnicodeAndDashes(String(s)).trim()).filter(Boolean)
            : [],
        }
      : undefined;

  const motifs: string[] = Array.isArray(raw?.motifs)
    ? raw.motifs.map((m: unknown) => normalizeUnicodeAndDashes(String(m)).trim()).filter(Boolean)
    : [];

  const whereabouts: StoryBibleWhereaboutsEntry[] = Array.isArray(raw?.whereabouts)
    ? raw.whereabouts
        .filter((w: RawWhereaboutsItem): w is RawWhereaboutsItem & { sceneIndex: number } =>
          Boolean(w && typeof w.sceneIndex === 'number' && (w.castId || w.castName) && w.place)
        )
        .map((w) => ({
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
        .filter((a: RawPaletteAccentItem) => Boolean(a && a.element && a.colors))
        .map((a: RawPaletteAccentItem) => ({
          element: normalizeUnicodeAndDashes(String(a.element).replace(/_/g, ' ')).replace(/\s{2,}/g, ' ').trim(),
          colors: normalizeUnicodeAndDashes(String(a.colors)).trim(),
        }))
    : [];

  const effectLadder: StoryBibleEffectLevel[] = Array.isArray(raw?.effectLadder)
    ? raw.effectLadder
        .filter((e: RawEffectLevelItem): e is RawEffectLevelItem & { level: number } =>
          Boolean(e && typeof e.level === 'number' && e.description)
        )
        .map((e) => ({
          level: Math.max(1, Math.min(5, Math.floor(e.level))),
          description: normalizeUnicodeAndDashes(String(e.description)),
        }))
    : [];

  const sceneEffectLevels: StoryBibleSceneEffectCeiling[] = Array.isArray(raw?.sceneEffectLevels)
    ? raw.sceneEffectLevels
        .filter((s: RawSceneEffectLevelItem): s is RawSceneEffectLevelItem & { sceneIndex: number; maxLevel: number } =>
          Boolean(s && typeof s.sceneIndex === 'number' && typeof s.maxLevel === 'number')
        )
        .map((s) => ({
          sceneIndex: Math.floor(s.sceneIndex),
          maxLevel: Math.max(1, Math.min(5, Math.floor(s.maxLevel))),
        }))
    : [];

  const rawColorScript: StoryBibleColorScriptEntry[] = Array.isArray(raw?.colorScript)
    ? raw.colorScript
        .filter((cs: RawColorScriptItem): cs is RawColorScriptItem & { sceneIndex: number } =>
          Boolean(cs && typeof cs.sceneIndex === 'number' && cs.palette)
        )
        .map((cs) => ({
          sceneIndex: Math.floor(cs.sceneIndex),
          palette: normalizeUnicodeAndDashes(String(cs.palette)),
          lightHue: cs.lightHue ? normalizeUnicodeAndDashes(String(cs.lightHue)) : undefined,
          forbiddenHues: Array.isArray(cs.forbiddenHues)
            ? cs.forbiddenHues.map((h: unknown) => normalizeUnicodeAndDashes(String(h))).filter(Boolean)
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
  const colorScript = fillMissingColorScriptEntries(
    rawColorScript,
    plannedScenes.length,
    colorPalette,
    String(raw?.lighting || '')
  );
  const alternateLife = raw?.alternateLife
    ? normalizeUnicodeAndDashes(String(raw.alternateLife)).trim()
    : undefined;

  const storyGist = raw?.storyGist
    ? normalizeUnicodeAndDashes(String(raw.storyGist)).trim()
    : undefined;

  const beatNotes: StoryBibleBeatNote[] = Array.isArray(raw?.beatNotes)
    ? raw.beatNotes
        .filter((bn: RawBeatNoteItem): bn is RawBeatNoteItem & { sceneIndex: number; beatIndex: number } =>
          Boolean(bn && typeof bn.sceneIndex === 'number' && typeof bn.beatIndex === 'number' && bn.note)
        )
        .map((bn) => ({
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
      ? cleanedLocations.find((l) => l.id === String(raw.openingPlace?.locationId))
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
    events: Array.isArray(raw?.events) ? raw.events.map((e: unknown) => normalizeUnicodeAndDashes(String(e))) : [],
    withheld: Array.isArray(raw?.withheld) ? raw.withheld.map((w: unknown) => normalizeUnicodeAndDashes(String(w))) : [],
    forbidden: Array.isArray(raw?.forbidden) ? raw.forbidden.map((f: unknown) => normalizeUnicodeAndDashes(String(f))) : [],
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
            .filter((se: RawSceneEnvironmentItem): se is RawSceneEnvironmentItem & { sceneIndex: number } =>
              Boolean(se && typeof se.sceneIndex === 'number' && se.locationId)
            )
            .map((se) => ({
              sceneIndex: Math.max(1, Math.floor(se.sceneIndex)),
              locationId: String(se.locationId).trim(),
              ...(se.suggestedLocationName ? { suggestedLocationName: String(se.suggestedLocationName).trim() } : {}),
              ...(se.scaleTier ? { scaleTier: String(se.scaleTier).trim() } : {}),
            })),
        }
      : {}),
    assumptions: Array.isArray(raw?.assumptions) ? raw.assumptions.map((a: unknown) => normalizeUnicodeAndDashes(String(a))) : [],
    ...(Array.isArray(raw?.beatLedger) ? { beatLedger: raw.beatLedger } : {}),
  };

  return compileStoryBeatLedger(
    mergeDuplicateLocations(ensureImpliedAgentsInBible(parsedBibleDraft, plannedScenes)).bible,
    plannedScenes,
    req.yearStamp !== false,
    effectiveAdaptation
  );
}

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
      const resp = await executeGeminiSchemaCall<{ locations?: RawLocationItem[] }>({
        apiKey,
        prompt: buildMissingLocationsPrompt({ bible, missing }),
        modelQuality: req.modelQuality || 'standard',
        responseSchema: MISSING_LOCATIONS_SCHEMA,
        zodSchema: RawLocationsResponseSchema,
        temperature: 0.2,
        thinkingLevel: 'low',
        errorContext: 'Missing Bible locations generation',
        userSignal,
        onStatusMessage,
        timeoutMs: 45000,
      });
      if (Array.isArray(resp?.locations)) {
        generated = resp.locations
          .filter((l: RawLocationItem) => Boolean(l && l.name && l.visualLock))
          .map((l: RawLocationItem, idx: number) => {
            const ext = l.exteriorLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.exteriorLock), 15), bible) : undefined;
            const int = l.interiorLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.interiorLock), 15), bible) : undefined;
            const det = l.detailLock ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.detailLock), 15), bible) : undefined;
            const vis = stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.visualLock), 25), bible) || normalizeUnicodeAndDashes(String(l.visualLock)).replace(/[()]/g, '');
            const lName = formatEntityDisplayName(String(l.name));
            const validExtraScales: ReadonlyArray<NonNullable<StoryBibleLocation['locationScale']>> = [
              'microscopic',
              'interior_room',
              'exterior_landmark',
              'orbital_space',
              'abstract_void',
            ];
            const extraScale =
              typeof l.locationScale === 'string' &&
              validExtraScales.includes(l.locationScale as NonNullable<StoryBibleLocation['locationScale']>)
                ? (l.locationScale as NonNullable<StoryBibleLocation['locationScale']>)
                : undefined;
            return harmonizeLocationMaterials({
              id: String(l.id || missing[idx]?.id || `loc_extra_${idx + 1}`),
              name: lName,
              locationType: inferLocationType({ name: lName }),
              ...(extraScale ? { locationScale: extraScale } : {}),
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

const VENUE_COMPLETENESS_CANDIDATE_RE =
  /\b(park|library|grocery\s+store|bookstore|thrift\s+store|office|hospital|school|classroom|cafe|coffee\s+shop|restaurant|bakery|pharmacy|museum|theater|mall|gym|city\s+street|sidewalk|canopy|forest|beach|station|bridge|alley|rooftop)\b/gi;

/**
 * Phase A Pre-Production Venue Completeness Gate (Low-Call OFF Text-to-Image only).
 * 0 extra API calls when every venue keyword in narration already matches bible.locations.
 * Otherwise makes 1 lightweight call to add missing physical places BEFORE beat generation.
 */
async function runVenueCompletenessGate(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[],
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void
): Promise<StoryBible> {
  if (
    req.quotaSaverMode ||
    req.generationMode === 'video' ||
    !apiKey ||
    userSignal?.aborted ||
    plannedScenes.length === 0
  ) {
    return bible;
  }

  const existingNamesLow = bible.locations.map((l) => l.name.toLowerCase());
  const uncovered = new Set<string>();
  for (const sc of plannedScenes) {
    const line = sc.narratorLine || '';
    let m: RegExpExecArray | null;
    VENUE_COMPLETENESS_CANDIDATE_RE.lastIndex = 0;
    while ((m = VENUE_COMPLETENESS_CANDIDATE_RE.exec(line)) !== null) {
      const term = m[1].toLowerCase().replace(/\s+/g, ' ');
      const covered = existingNamesLow.some((n) => n.includes(term));
      if (!covered) uncovered.add(term);
    }
  }
  if (uncovered.size === 0) return bible;

  const narrationList = plannedScenes
    .map((sc) => `Scene ${sc.index}: "${sc.narratorLine}"`)
    .join('\n');
  const existingList = bible.locations
    .map((l) => `- ${l.name} (${l.locationType || 'exterior'})`)
    .join('\n');
  const candidateHint = Array.from(uncovered).join(', ');

  const prompt = `You are a film pre-production supervisor checking if any physical locations visited in this narration are missing from the Location Sheet.
Unmatched setting keywords detected: [${candidateHint}].
Return ONLY genuinely distinct physical locations visited by the camera that are NOT already covered below (max 4). If every location is already covered, return { "locations": [] }.

EXISTING LOCATIONS:
${existingList || '- none'}

NARRATION:
${narrationList}`;

  try {
    onStatusMessage?.('Checking venue completeness across narration...');
    const resp = await executeGeminiSchemaCall<{ locations?: RawLocationItem[] }>({
      apiKey,
      prompt,
      modelQuality: req.modelQuality || 'standard',
      responseSchema: MISSING_LOCATIONS_SCHEMA,
      zodSchema: RawLocationsResponseSchema,
      temperature: 0.15,
      thinkingLevel: 'low',
      errorContext: 'Venue completeness gate',
      userSignal,
      onStatusMessage,
      timeoutMs: 45000,
    });

    if (!Array.isArray(resp?.locations) || resp.locations.length === 0) return bible;
    const merged = [...bible.locations];
    for (let idx = 0; idx < resp.locations.length && idx < 4; idx++) {
      const l = resp.locations[idx];
      if (!l?.name || !l?.visualLock) continue;
      const lName = formatEntityDisplayName(String(l.name));
      if (merged.some((ex) => locationMatchesPlaceName(ex.name, lName))) continue;
      const ext = l.exteriorLock
        ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.exteriorLock), 15), bible)
        : undefined;
      const int = l.interiorLock
        ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.interiorLock), 15), bible)
        : undefined;
      const det = l.detailLock
        ? stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.detailLock), 15), bible)
        : undefined;
      const vis =
        stripUndeclaredColorsInMonochrome(stripLightingFromLocationLock(String(l.visualLock), 25), bible) ||
        normalizeUnicodeAndDashes(String(l.visualLock)).replace(/[()]/g, '');
      merged.push(
        harmonizeLocationMaterials({
          id: String(l.id || `loc_gate_${lName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`),
          name: lName,
          locationType: inferLocationType({ name: lName }),
          visualLock: vis,
          ...(ext ? { exteriorLock: ext } : {}),
          ...(int ? { interiorLock: int } : {}),
          ...(det ? { detailLock: det } : {}),
        })
      );
    }
    return merged.length === bible.locations.length ? bible : { ...bible, locations: merged };
  } catch {
    return bible;
  }
}

function runBiblePreflight(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[],
  yearStampEnabled: boolean
): StoryBible {
  const GARMENT_NOUNS = ['hoodie', 'jacket', 'coat', 'shirt', 'sweater', 'vest', 'apron', 'tunic', 'jeans', 'pants', 'trousers', 'shorts', 'dress'];
  const SHADE_COLORS = [
    'navy\\s+blue', 'dark\\s+blue', 'light\\s+blue', 'dark\\s+brown', 'light\\s+brown',
    'dark\\s+grey', 'dark\\s+gray', 'light\\s+grey', 'light\\s+gray',
    'navy', 'charcoal', 'crimson', 'burgundy', 'emerald', 'olive', 'khaki', 'slate',
    'indigo', 'cobalt', 'maroon', 'teal', 'blue', 'red', 'green', 'brown', 'gray',
    'grey', 'black', 'white', 'tan', 'yellow', 'orange', 'purple',
  ];
  const SPECIFIC_SHADE_RX = /^(?:navy blue|dark blue|light blue|dark brown|light brown|dark grey|dark gray|light grey|light gray|navy|charcoal|crimson|burgundy|emerald|olive|khaki|slate|indigo|cobalt|maroon|teal)$/;

  // 1) Normalize garment shade drift across every lock field of each cast member
  const normalizedCast = (bible.cast || []).map((member) => {
    const allFields = [member.visualLock, member.shortLock, member.exteriorLock, member.interiorLock, member.detailLock]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    if (allFields.length <= 1) return member;
    const joined = allFields.join(' | ');
    const canonicalColorByGarment = new Map<string, string>();
    for (const noun of GARMENT_NOUNS) {
      const rx = new RegExp(`\\b(${SHADE_COLORS.join('|')})\\s+(?:[a-z-]+\\s+)?${noun}\\b`, 'gi');
      const found: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = rx.exec(joined)) !== null) {
        found.push(m[1].toLowerCase().replace(/\s+/g, ' '));
      }
      if (found.length < 2) continue;
      const unique = Array.from(new Set(found));
      if (unique.length <= 1) continue;
      const specific = unique.find((c) => SPECIFIC_SHADE_RX.test(c));
      canonicalColorByGarment.set(noun, specific || unique[0]);
    }
    if (canonicalColorByGarment.size === 0) return member;
    const harmonize = (val?: string): string | undefined => {
      if (!val) return val;
      let out = val;
      for (const [noun, canon] of canonicalColorByGarment.entries()) {
        const rx = new RegExp(`\\b(${SHADE_COLORS.join('|')})(\\s+(?:[a-z-]+\\s+)?${noun}\\b)`, 'gi');
        out = out.replace(rx, (full, oldColor: string, tail: string) => {
          const oldLow = oldColor.toLowerCase().replace(/\s+/g, ' ');
          if (oldLow === canon) return full;
          const sameFamily =
            ((oldLow === 'blue' || oldLow === 'navy') && (canon === 'navy' || canon === 'navy blue' || canon === 'dark blue' || canon === 'cobalt' || canon === 'indigo')) ||
            ((oldLow === 'gray' || oldLow === 'grey') && (canon === 'charcoal' || canon === 'slate' || canon === 'dark grey' || canon === 'dark gray' || canon === 'light grey' || canon === 'light gray')) ||
            (oldLow === 'brown' && (canon === 'dark brown' || canon === 'light brown')) ||
            (oldLow === 'red' && (canon === 'crimson' || canon === 'maroon' || canon === 'burgundy')) ||
            (oldLow === 'green' && (canon === 'emerald' || canon === 'olive'));
          if (!sameFamily) return full;
          return `${canon}${tail}`;
        });
      }
      return out;
    };
    return {
      ...member,
      visualLock: harmonize(member.visualLock) || member.visualLock,
      ...(member.shortLock ? { shortLock: harmonize(member.shortLock) } : {}),
      ...(member.exteriorLock ? { exteriorLock: harmonize(member.exteriorLock) } : {}),
      ...(member.interiorLock ? { interiorLock: harmonize(member.interiorLock) } : {}),
      ...(member.detailLock ? { detailLock: harmonize(member.detailLock) } : {}),
    };
  });

  // 2) Pre-route beatLedger entries away from Skyline exteriors on indoor/workstation/sleep narration,
  //    honor explicit scene whereabouts locations, pin single-scene ping-pong whiplash,
  //    and lock Scene 1 Beat 1 to a Medium Shot hero-prop hook when it names a concrete Bible prop.
  const yearTargets = yearStampEnabled ? resolveYearStampTargets(plannedScenes, true) : [];
  const hasS1B1YearStamp = yearTargets.some((t) => t.sceneIndex === 1 && t.beatIndex === 1);
  const locById = new Map((bible.locations || []).map((l) => [l.id, l]));
  const whereaboutsByScene = new Map<number, StoryBible['whereabouts']>();
  for (const w of bible.whereabouts || []) {
    const arr = whereaboutsByScene.get(w.sceneIndex) || [];
    arr.push(w);
    whereaboutsByScene.set(w.sceneIndex, arr);
  }

  let nextLedger = Array.isArray(bible.beatLedger)
    ? bible.beatLedger.map((entry) => {
        const scene = plannedScenes.find((s) => s.index === entry.sceneIndex);
        const beat = scene?.beats.find((b) => b.beatIndex === entry.beatIndex);
        const spanLow = `${beat?.textSpan || ''} ${scene?.narratorLine || ''}`.toLowerCase();
        let nextEntry = entry;

        // Honor explicit whereabouts interior room when scene narration does not send the cast outdoors
        const sceneWb = whereaboutsByScene.get(entry.sceneIndex);
        if (sceneWb && sceneWb.length === 1 && sceneWb[0].insideOutside === 'inside') {
          const wbLoc =
            (sceneWb[0].locationId && locById.get(sceneWb[0].locationId)) ||
            (bible.locations || []).find((l) => locationMatchesPlaceName(l.name, sceneWb[0].place));
          const hasExplicitOutdoorCue = /\b(?:outside|plaza|square|street|driveway|alley|sidewalk|park|outdoors)\b/.test(
            (beat?.textSpan || '').toLowerCase()
          );
          if (wbLoc && nextEntry.locationId !== wbLoc.id && !hasExplicitOutdoorCue) {
            nextEntry = { ...nextEntry, locationId: wbLoc.id, view: nextEntry.view === 'detail' ? 'detail' : 'interior' };
          }
        }

        const currLoc = nextEntry.locationId ? locById.get(nextEntry.locationId) : undefined;
        if (
          currLoc &&
          /\bskyline\b/i.test(currLoc.name) &&
          /\b(?:workstation|editing|timeline|sleep(?:ing)?|asleep|neural[-\s]?link|bedroom|pillow|blanket|mattress|apartment|carpet|rug|ceiling)\b/.test(spanLow) &&
          !/\b(?:rooftop|balcony|outside|street|plaza|cityscape)\b/.test((beat?.textSpan || '').toLowerCase())
        ) {
          const isBedroom = /\b(?:sleep(?:ing)?|asleep|bed|bedroom|pillow|blanket|mattress|dreaming|neural[-\s]?link)\b/.test(spanLow);
          const isWork = /\b(?:workstation|editing|timeline|monitor|keyboard|console|desk)\b/.test(spanLow);
          const bestInterior =
            (isBedroom
              ? (bible.locations || []).find((l) => inferLocationType(l, bible) === 'interior' && /\b(?:bedroom|sleep|pod|apartment|room)\b/i.test(l.name))
              : undefined) ||
            (isWork
              ? (bible.locations || []).find((l) => inferLocationType(l, bible) === 'interior' && /\b(?:workstation|studio|office|editing|lab|desk|bay)\b/i.test(l.name))
              : undefined) ||
            (bible.locations || []).find((l) => inferLocationType(l, bible) === 'interior');
          if (bestInterior) {
            nextEntry = { ...nextEntry, locationId: bestInterior.id, view: 'interior' };
          }
        }

        if (entry.sceneIndex === 1 && entry.beatIndex === 1 && !hasS1B1YearStamp && beat?.textSpan) {
          const beatSpanLow = beat.textSpan.toLowerCase();
          const heroProp = (bible.props || []).find((p) => {
            const pName = (p.name || '').toLowerCase().trim();
            return pName.length >= 4 && beatSpanLow.includes(pName);
          });
          if (heroProp) {
            const existingVis = Array.isArray(nextEntry.visibleIds) ? nextEntry.visibleIds : [];
            const nextVis = existingVis.includes(heroProp.id) ? existingVis : [...existingVis, heroProp.id];
            nextEntry = {
              ...nextEntry,
              shotType: nextEntry.shotType === 'Wide Establishing' || !nextEntry.shotType ? 'Medium Shot' : nextEntry.shotType,
              visibleIds: nextVis,
            };
          }
        }

        return nextEntry;
      })
    : bible.beatLedger;

  // 3) Eliminate single-scene A->B->A location whiplash in beatLedger when narration has no room transition cue
  if (Array.isArray(nextLedger) && nextLedger.length >= 3) {
    const sceneNums = Array.from(new Set(nextLedger.map((e) => e.sceneIndex)));
    for (const sNum of sceneNums) {
      const scene = plannedScenes.find((s) => s.index === sNum);
      const narLow = (scene?.narratorLine || '').toLowerCase();
      const hasTransitionCue = /\b(?:stepped?\s+out|walked?\s+out|went\s+to|left\s+the|returned?\s+to|entered|drove\s+to|headed\s+to|meanwhile|back\s+at)\b/.test(narLow);
      if (hasTransitionCue) continue;
      const entries = nextLedger.filter((e) => e.sceneIndex === sNum && e.locationId);
      if (entries.length < 3) continue;
      const counts = new Map<string, number>();
      for (const e of entries) counts.set(e.locationId!, (counts.get(e.locationId!) || 0) + 1);
      const sortedLocs = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
      if (sortedLocs.length >= 2 && sortedLocs[0][1] > sortedLocs[1][1]) {
        const dominantLocId = sortedLocs[0][0];
        const dominantLoc = locById.get(dominantLocId);
        const dominantView = dominantLoc ? inferLocationType(dominantLoc, bible) : undefined;
        nextLedger = nextLedger.map((e) => {
          if (e.sceneIndex !== sNum || e.locationId === dominantLocId) return e;
          return {
            ...e,
            locationId: dominantLocId,
            ...(dominantView && e.view !== 'detail' ? { view: dominantView } : {}),
          };
        });
      }
    }
  }

  // Ensure scopedBatchSchema allows any interior room that pre-flight re-routed from a Skyline location
  const nextContracts = Array.isArray(bible.sceneContracts) && Array.isArray(nextLedger)
    ? bible.sceneContracts.map((contract) => {
        const sceneLedger = nextLedger.filter((e) => e.sceneIndex === contract.sceneIndex && e.locationId);
        if (sceneLedger.length === 0) return contract;
        const currLoc = locById.get(contract.locationId);
        if (currLoc && /\bskyline\b/i.test(currLoc.name)) {
          const allMovedToSame = sceneLedger.every((e) => e.locationId && e.locationId !== contract.locationId);
          if (allMovedToSame) {
            return { ...contract, locationId: sceneLedger[0].locationId! };
          }
        }
        return contract;
      })
    : bible.sceneContracts;

  return {
    ...bible,
    cast: normalizedCast,
    ...(nextLedger ? { beatLedger: nextLedger } : {}),
    ...(nextContracts ? { sceneContracts: nextContracts } : {}),
  };
}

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
  const format = req.format || "short";
  const generationMode = req.generationMode || "image";
  const isVideo = generationMode === "video";
  const isI2V = isVideo;
  const {
    prompt,
    fullNarrationForSlots,
    targetClipSec,
    batchAdaptation,
    batchStampMap,
    castSummary,
    propsSummary,
    locationSummary,
    scopedCastSummary,
    scopedPropsSummary,
    scopedLocationSummary,
    modeInstructions,
  } = buildSceneBatchPrompt({
    batchScenes,
    bible,
    previousBeatSummaries,
    req,
    totalPlannedScenes,
    yearStampTarget,
    fullNarration,
    prevBatchLastLocationId,
  });

  const scopedBatchSchema = buildScopedSceneBatchSchema(bible, batchScenes, { isVideo });
  const raw = await executeGeminiSchemaCall<{ scenes?: RawSceneBatchItem[] }>({
    apiKey,
    prompt,
    modelQuality: req.modelQuality || 'standard',
    responseSchema: scopedBatchSchema,
    zodSchema: RawSceneBatchResponseSchema,
    temperature: 0.35,
    thinkingLevel: 'low',
    errorContext: `Scene prompt writing (${batchScenes[0]?.index}-${batchScenes[batchScenes.length - 1]?.index})`,
    userSignal,
    onStatusMessage,
    timeoutMs: 90000,
  });

  const returnedScenes: RawSceneBatchItem[] = Array.isArray(raw?.scenes) ? [...raw.scenes] : [];

  const hasRawBeatContent = (rb: RawSlotBeatInput | undefined): boolean =>
    Boolean(
      rb &&
        ((typeof rb.imagePrompt === 'string' && rb.imagePrompt.trim()) ||
          (typeof rb.physicalAction === 'string' && rb.physicalAction.trim()) ||
          (typeof rb.subjectPlacement === 'string' && rb.subjectPlacement.trim()) ||
          (typeof rb.motionAction === 'string' && rb.motionAction.trim()) ||
          (typeof rb.startFramePrompt === 'string' && rb.startFramePrompt.trim()))
    );

  const findExactRawBeat = (
    sceneIdx: number,
    beatIdx: number
  ): { matchedScene: RawSceneBatchItem | undefined; rawBeat: RawSlotBeatInput | undefined } => {
    const matchedScene = returnedScenes.find((rs) => Number(rs?.sceneIndex) === sceneIdx);
    const rawBeats = Array.isArray(matchedScene?.beats) ? matchedScene.beats : [];
    const rawBeat = rawBeats.find((item) => Number(item?.beatIndex) === beatIdx);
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
      const retryRaw = await executeGeminiSchemaCall<{ scenes?: RawSceneBatchItem[] }>({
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
        responseSchema: scopedBatchSchema,
        zodSchema: RawSceneBatchResponseSchema,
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
        const existingScene = returnedScenes.find((rs) => Number(rs?.sceneIndex) === sIdx);
        if (existingScene) {
          existingScene.beats = Array.isArray(existingScene.beats) ? existingScene.beats : [];
          for (const rb of recBeats) {
            const bIdx = Number(rb?.beatIndex);
            if (!existingScene.beats.some((eb) => Number(eb?.beatIndex) === bIdx && hasRawBeatContent(eb))) {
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
    const matched = returnedScenes.find((rs) => Number(rs?.sceneIndex) === planned.index);
    const rawBeats = Array.isArray(matched?.beats) ? matched.beats : [];

    const beats: Beat[] = [];
    let singleBeatRetriesUsed = 0;
    for (let bIdx = 0; bIdx < planned.beats.length; bIdx++) {
      const pb = planned.beats[bIdx];
      let rb: RawSlotBeatInput = rawBeats.find((item) => Number(item?.beatIndex) === pb.beatIndex) || {};
      let hasRawPrompt = hasRawBeatContent(rb);
      const maxMissingBeatRetries = req.quotaSaverMode ? 1 : 2;
      if (!hasRawPrompt && !userSignal?.aborted && singleBeatRetriesUsed < maxMissingBeatRetries) {
        singleBeatRetriesUsed++;
        try {
          const singleRaw = await executeGeminiSchemaCall<{ scenes?: RawSceneBatchItem[] }>({
            apiKey,
            prompt: `Generate this ONE missing storyboard beat accurately. Match sceneIndex=${planned.index} and beatIndex=${pb.beatIndex} strictly.
${bible.storyGist ? `\nStory Gist: ${bible.storyGist}` : ''}
Art Style: ${bible.worldStyle}
Cast: ${scopedCastSummary}
Props: ${scopedPropsSummary}
Locations: ${scopedLocationSummary}
${modeInstructions}

SCENE ${planned.index} NARRATION: "${planned.narratorLine}"
BEAT ${pb.beatIndex} MOMENT: "${pb.textSpan}"
Write concrete visual action that directly depicts this moment in real-world scale.`,
            modelQuality: req.modelQuality || 'standard',
            responseSchema: scopedBatchSchema,
            zodSchema: RawSceneBatchResponseSchema,
            temperature: 0.25,
            thinkingLevel: 'low',
            errorContext: `Single-beat fallback retry (S${planned.index}B${pb.beatIndex})`,
            userSignal,
            onStatusMessage,
            timeoutMs: 60000,
          });
          const recScene = (Array.isArray(singleRaw?.scenes) ? singleRaw.scenes : []).find(
            (rs) => Number(rs?.sceneIndex) === planned.index
          );
          const recBeat = (Array.isArray(recScene?.beats) ? recScene.beats : []).find(
            (item) => Number(item?.beatIndex) === pb.beatIndex
          );
          if (recBeat && hasRawBeatContent(recBeat)) {
            rb = recBeat;
            hasRawPrompt = true;
          }
        } catch {
          // Proceed to neutral fallback below
        }
      }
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
        if (req.quotaSaverMode) {
          const existing = currBeat.flaggedIssue ? `${currBeat.flaggedIssue}; ` : '';
          beats[repIdx] = {
            ...currBeat,
            flaggedIssue: `${existing}Repeats previous beat ${repeatReason}`,
          };
          continue;
        }
        const plannedBeat = planned.beats[repIdx];
        const expectedYearStampForRepair =
          req.yearStamp !== false
            ? batchStampMap.get(`${planned.index}:${plannedBeat.beatIndex}`)
            : undefined;
        try {
          const repairRaw = await executeGeminiSchemaCall<{ scenes?: RawSceneBatchItem[] }>({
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
            responseSchema: buildScopedSceneBatchSchema(bible, [planned], { isVideo }) || SCENE_BATCH_SCHEMA,
            zodSchema: RawSceneBatchResponseSchema,
            temperature: 0.45,
            thinkingLevel: 'low',
            errorContext: `Variety repair Scene ${planned.index} Beat ${currBeat.beatIndex}`,
            userSignal,
            onStatusMessage,
            timeoutMs: 45000,
          });
          const repairedBeatRaw = repairRaw?.scenes?.[0]?.beats?.[0];
          if (repairedBeatRaw && hasRawBeatContent(repairedBeatRaw)) {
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
      ...(() => {
        const tf = planned.timeFrame || matched?.timeFrame;
        return tf === 'event time' || tf === 'later time' || tf === 'timeless' ? { timeFrame: tf } : {};
      })(),
      ...(planned.eraOfPeople || matched?.eraOfPeople
        ? { eraOfPeople: normalizeUnicodeAndDashes(String(planned.eraOfPeople || matched?.eraOfPeople)) }
        : {}),
      ...(() => {
        if (typeof matched?.effectLevel !== 'number') return {};
        const maxLvl = inferMaxSceneEffectLevel(
          {
            index: planned.index,
            narratorLine: planned.narratorLine,
            estimatedSeconds: isVideo ? targetClipSec : planned.estimatedSeconds,
            beats,
          },
          bible
        );
        return { effectLevel: Math.max(1, Math.min(matched.effectLevel, maxLvl)) };
      })(),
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
    const grammarLock = rebuildCastLockWithTraits(cleanedVisual || c.visualLock, c.visualLock, 38, activeBible.worldStyle || '');
    const monoSafeRaw = stripUndeclaredColorsInMonochrome(grammarLock, activeBible) || grammarLock;
    const monoSafeLock =
      Array.isArray(c.signature) && c.signature.length > 0
        ? appendMissingTokensWithinCap(monoSafeRaw, c.signature, 38)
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

  return {
    totalDurationSeconds,
    styleProfile,
    characterSheet,
    locationSheet,
    scenes: finalVariedScenes,
    generationMode: req.generationMode,
    videoWorkflow: isVideo ? 'i2v' : undefined,
    videoVoiceoverAudio: isVideo ? Boolean(req.videoVoiceoverAudio) : undefined,
    targetVideoDuration: isVideo ? resolveTargetVideoDuration(req) : undefined,
    yearStamp: isVideo ? undefined : req.yearStamp !== false,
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

  // Easy / Light Path: Both Text-to-Image and Text-to-Video use clean natural-language pipelines.
  if (req.generationMode !== 'video') {
    return executeImageStoryboardPipeline(req, apiKey, userSignal, onStatusMessage, onPartialResult);
  }
  return executeVideoStoryboardPipeline(req, apiKey, userSignal, onStatusMessage, onPartialResult);
}

/** @deprecated Legacy pipeline kept temporarily for reference. */
export async function executeLegacyDirectPipeline(
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  onPartialResult?: OnPartialStoryCallback
): Promise<StoryGenerationResult> {
  onStatusMessage?.('Step 1: Splitting script to fit pacing & clip duration...');
  const plan = planNarrationClips(req);
  if (plan.totalWords === 0 || plan.plannedScenes.length === 0) {
    throw new Error('Story script cannot be empty.');
  }

  const isVideo = req.generationMode === 'video';
  const isI2V = isVideo;
  const checkpointKey = buildCheckpointKey(
    plan.cleanNarration,
    plan.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    resolveTargetVideoDuration(req),
    isVideo ? 'i2v' : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
      yearStamp: req.yearStamp,
      storyMode: req.storyMode,
      loopEndingToHook: req.loopEndingToHook,
      platform: req.platform,
      durationMode: req.durationMode,
      durationSeconds: req.durationSeconds,
      quotaSaverMode: req.quotaSaverMode,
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
    bible = await runVenueCompletenessGate(
      bible,
      plannedScenes,
      req,
      apiKey,
      userSignal,
      onStatusMessage
    );
    bible = ensureImpliedAgentsInBible(bible, plannedScenes);
    plannedScenes = attachBeatNotesToPlannedScenes(plannedScenes, bible);
    bible = compileStoryBeatLedger(bible, plannedScenes, req.yearStamp !== false, activeAdaptationProfile);
    bible = runBiblePreflight(bible, plannedScenes, !isVideo && req.yearStamp !== false);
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
    bible = runBiblePreflight(bible, plannedScenes, !isVideo && req.yearStamp !== false);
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

  const remainingBatches = packMicroSceneBatches(plannedScenes.slice(completedScenes.length), 4, 6);
  const sharedRepairSignatures = new Set<string>();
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
    const stateLedgerSummary = formatStateLedgerForPrompt(
      buildCumulativeStateLedger(completedScenes, bible),
      bible
    );
    const batchSummaries = stateLedgerSummary
      ? [...previousSummaries.slice(-2), stateLedgerSummary]
      : previousSummaries.slice(-2);

    const writtenBatch = await generateSceneBatch(
      batch,
      bible,
      batchSummaries,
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
    if (!userSignal?.aborted) {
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

      const inlineIssues = collectCombinedErrorIssues(scenesForInlineAudit, bible, {
        validationOptions,
        scopeSceneIndices: batchIndices,
      });

      if (inlineIssues.length > 0 && !req.quotaSaverMode) {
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
          onStatusMessage,
          {
            validationOptions,
            scopeSceneIndices: batchIndices,
            seenAttemptSignatures: sharedRepairSignatures,
          }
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
  if (!userSignal?.aborted) {
    if (!isVideo) {
      finalScenes = normalizeConsecutiveGroupCounts(
        enforcePlacementVariety(enforcePerScenePrimaryLighting(finalScenes, bible))
      );
      finalScenes = await rescueStubStoryboardBeats(
        finalScenes,
        bible,
        req,
        apiKey,
        userSignal,
        onStatusMessage,
        { validationOptions }
      );
      finalScenes = healCompiledScenesDeterministically(finalScenes, bible);
      finalScenes = applySceneGraphIRPass(finalScenes, bible).scenes;
      finalScenes = normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(finalScenes, bible));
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

    const trackedAuditMessages = new Set<string>();
    const ledgerIssues = collectCombinedErrorIssues(scenesForAudit, bible, {
      validationOptions,
    });
    for (const iss of ledgerIssues) {
      if (iss.message) trackedAuditMessages.add(iss.message.trim());
    }
    if (ledgerIssues.length > 0) {
      if (req.quotaSaverMode) {
        onStatusMessage?.(
          `Offline continuity audit flagged ${ledgerIssues.length} ${ledgerIssues.length === 1 ? 'item' : 'items'} (Low-Call Mode skipped extra API repair).`
        );
        finalScenes = stampFlaggedIssuesOnScenes(finalScenes, ledgerIssues, {
          replaceAuditFlags: true,
          previousAuditMessages: trackedAuditMessages,
        });
      } else {
        onStatusMessage?.(`Checking continuity ledger (${ledgerIssues.length} flagged items)...`);
        finalScenes = await repairFlaggedStoryboardBeats(
          finalScenes,
          ledgerIssues,
          bible,
          req,
          apiKey,
          userSignal,
          onStatusMessage,
          { validationOptions, seenAttemptSignatures: sharedRepairSignatures }
        );
        if (!isVideo) {
          finalScenes = normalizeConsecutiveGroupCounts(enforcePlacementVariety(finalScenes));
          finalScenes = healCompiledScenesDeterministically(finalScenes, bible);
          finalScenes = applySceneGraphIRPass(finalScenes, bible).scenes;
          finalScenes = normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(finalScenes, bible));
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
        const remainingIssues = collectCombinedErrorIssues(postAuditScenes, bible, {
          validationOptions,
        });
        for (const iss of remainingIssues) {
          if (iss.message) trackedAuditMessages.add(iss.message.trim());
        }
        finalScenes = stampFlaggedIssuesOnScenes(finalScenes, remainingIssues, {
          replaceAuditFlags: true,
          previousAuditMessages: trackedAuditMessages,
        });
      }
    }

    if (!req.quotaSaverMode && !userSignal?.aborted) {
      onStatusMessage?.('Running Director QA pass across storyboard...');
      finalScenes = await runDirectorQaPass(
        finalScenes,
        bible,
        req,
        apiKey,
        userSignal,
        onStatusMessage,
        { validationOptions }
      );
      if (!isVideo && !userSignal?.aborted) {
        finalScenes = await runFreshEyesVisualJudge(
          finalScenes,
          bible,
          req,
          apiKey,
          userSignal,
          onStatusMessage,
          { validationOptions }
        );
      }
      if (!isVideo) {
        finalScenes = normalizeConsecutiveGroupCounts(enforcePlacementVariety(finalScenes));
        finalScenes = healCompiledScenesDeterministically(finalScenes, bible);
        finalScenes = applySceneGraphIRPass(finalScenes, bible).scenes;
        finalScenes = normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(finalScenes, bible));
      }
      const postQaScenes = isI2V
        ? finalScenes.map((sc) => ({
            ...sc,
            beats: sc.beats.map((b) => ({
              ...b,
              imagePrompt: b.startFramePrompt || b.imagePrompt,
            })),
          }))
        : finalScenes;
      const postQaIssues = collectCombinedErrorIssues(postQaScenes, bible, {
        validationOptions,
      });
      for (const iss of postQaIssues) {
        if (iss.message) trackedAuditMessages.add(iss.message.trim());
      }
      finalScenes = stampFlaggedIssuesOnScenes(finalScenes, postQaIssues, {
        replaceAuditFlags: true,
        previousAuditMessages: trackedAuditMessages,
      });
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
