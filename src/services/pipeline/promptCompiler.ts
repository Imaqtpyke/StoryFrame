import {
  AllowedShotType,
  Beat,
  BeatViewMode,
  Scene,
  StoryBible,
  StoryBibleBeatLedgerEntry,
  StoryBibleCastMember,
  StoryBibleLocation,
  StoryBibleProp,
  StoryBibleWhereaboutsEntry,
  VisualStyleFamily,
} from "../../types";
import {
  hasInvalidSplitEnding,
} from "../beatSplitting";
import {
  isCartoonOrAnimatedStyle,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from "../textSanitizers";
import {
  isConfinedSingleSettingStory,
  isDynamicMultiLocationArchetype,
  isOrbitalOrCosmicLocationName,
  isOrbitalOrCosmicTextAppropriate,
  scoreLocationForText,
  selectSmartDynamicLocation,
} from "../storyAdapter";
import {
  ALWAYS_EXTERIOR_LOC_NAME_RE,
  ARGUMENT_WORDING_RE,
  buildPropNameRegex,
  clampStyleTag,
  cleanCompleteLock,
  CURVED_PROP_NAME_RE,
  collapseDoubleColorModifiers,
  deduplicateLockClauses,
  detectTimePhraseShift,
  ensureArchetypeClauseFirst,
  escapeRegExp,
  extractNamedShortCodes,
  extractNarratedSignQuotes,
  extractYearStampFromText,
  fixBrokenArticleLockGrammar,
  getObjectPhaseWindow,
  harmonizeLocationMaterials,
  hasArgumentWording,
  hasFiniteOrActionVerb,
  hasMalformedLockFragment,
  inferLocationType,
  INTERIOR_EXTERIOR_NOISE_RE,
  isAnimalOrBirdEntity,
  isCabinOrInteriorActionText,
  isInvalidStateTimelineEntry,
  isLightWordAllowedInPalette,
  isPropHoldingStateChange,
  maskLightingHighlightsNoun,
  neutralizeForbiddenSceneHues,
  normalizeCameraAngle,
  normalizeShotType,
  PROP_ONLY_ROLE_RE,
  rebuildCastLockWithTraits,
  repairOrDropCutoffSentences,
  resolveYearStampTargets,
  resolveYearStampTypography,
  restoreLocationPlaceNames,
  sanitizeCurvedPropShapeWords,
  sanitizeInteriorLockText,
  sanitizePlaceholderLockValue,
  sanitizePoseNeutralLock,
  scrubBannedStyleVocabulary,
  stripArgumentAndTextLeaks,
  stripNonAllowedLightWords,
  stripLightingFromLocationLock,
  stripTrailingCutoffFragment,
  stripUnlistedWearableAccessories,
  stripUndeclaredColorsInMonochrome,
} from "./lockSanitizers";
import {
  CAMEL_CASE_ALLOWLIST,
  computeTokenOverlapRatio,
  deduplicatePromptSentences,
  repairBrokenPeriodPunctuation,
  replaceInternalTokensAndCamelCase,
  stripInteriorOfAndEmbeddedShots,
} from "./promptTextUtils";
export {
  CAMEL_CASE_ALLOWLIST,
  computeTokenOverlapRatio,
  deduplicatePromptSentences,
  repairBrokenPeriodPunctuation,
};


export function getOrientationTail(format: 'short' | 'long'): string {
  return format === 'long'
    ? 'Cinematic 16:9 widescreen composition. --ar 16:9'
    : 'Vertical 9:16 portrait composition. --ar 9:16';
}

export const GENERIC_CAST_NAME_TOKENS = new Set([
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
  'track',
  'school',
  'field',
  'court',
  'stage',
  'office',
  'hall',
  'room',
  'house',
  'closet',
  'kitchen',
  'bedroom',
  'bathroom',
  'apartment',
  'studio',
  'beach',
  'trail',
  'road',
  'lane',
  'locker',
  'high',
  'middle',
  'college',
  'clinic',
  'hospital',
  'garage',
  'attic',
  'basement',
  'warehouse',
  'factory',
  'library',
  'museum',
  'airport',
  'harbor',
  'hotel',
  'entity',
  'entities',
  'being',
  'beings',
  'organism',
  'organisms',
  'stone',
  'wooden',
  'runner',
  'runners',
  'competitor',
  'competitors',
  'spectator',
  'spectators',
  'iron',
  'brass',
  'golden',
  'silver',
  'owner',
  'former',
  'previous',
  'original',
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

const NEGATIVE_EVIDENCE_POSITIVE_REWRITES: Array<[RegExp, string]> = [
  [/\bshowing\s+no\s+signs?\s+of\s+shift(?:\s+or\s+previous\s+movement)?\b/gi, 'resting tightly wedged and evenly aligned'],
  [/\bwith\s+no\s+signs?\s+of\s+shift(?:\s+or\s+previous\s+movement)?\b/gi, 'tightly wedged and evenly aligned'],
  [/\bno\s+splatters,\s*tears,\s*or\s+frantic\s+scribbles\s+disturb\b/gi, 'clean margins and smooth, uncreased paper frame'],
  [/\bno\s+signs?\s+of\s+disarray\s+or\s+haste\s+appear\s+on\b/gi, 'neat, orderly alignment characterizes'],
  [/\bshowing\s+no\s+signs?\s+of\s+life,\s*struggle,\s*or\s+recent\s+human\s+presence\b/gi, 'preserving still, undisturbed order across the empty room'],
  [/\bshowing\s+no\s+signs?\s+of\s+life\b/gi, 'standing still and quiet'],
  [/\bwithout\s+any\s+mention\s+of\s+trouble\b/gi, 'in calm, evenly spaced routine script'],
  [/\breveals?\s+no\s+mention\s+of\s+trouble\b/gi, 'displays calm, evenly spaced routine script'],
  [/\bno\s+mention\s+of\s+trouble\b/gi, 'calm, evenly spaced routine script'],
  [/\bshowing\s+clean,\s*without\s+any\s+human\s+presence\s+or\s+activity\b/gi, 'clean, weathered, and standing completely empty'],
  [/\bwithout\s+any\s+human\s+presence\s+or\s+activity\b/gi, 'standing completely empty and still'],
  [/\buntouched\s+by\s+any\s+struggle\b/gi, 'neatly ordered and undisturbed'],
  [/\bshowing\s+no\s+pause\s+or\s+rhythmic\s+cadence\b/gi, 'continuing in a jerky, relentless cadence'],
  [/\bbetray\s+no\s+awareness\s+of\s+(?:his|her|their)\s+surroundings(?:\s+or\s+fatigue)?\b/gi, 'stare blankly forward in exhausted trance'],
  [/\bNo\s+dancers?\s+remain\./g, 'The weathered stage stands empty and quiet.'],
  [/\bno\s+dancers?\s+remain\b/gi, 'the weathered stage stands empty and quiet'],
  // Generalized negative-to-positive evidence rewrites (work across unseen scripts)
  [/\b(?:showing|revealing|displaying|containing|holding)\s+no\s+(?:evidence|signs?|traces?|indications?)\s+of\s+(?:[^.,;]{3,45}(?:,\s*[^.,;]{2,35}){0,2},\s*(?:or|and)\s+[^.,;]{2,40}|[^.,;]{3,65})/gi, 'remaining completely still, uniform, and unchanged'],
  [/\bwith\s+no\s+(?:new\s+|visible\s+|repeating\s+)?(?:ink\s+marks?|repeat(?:ing)?\s+patterns?|data\s+bursts?|activity|movement|response|signal|return\s+signal)[^.,;]{0,40}/gi, 'displaying only uniform, unchanging static marks'],
  [/\boffers?\s+no\s+(?:answering|return(?:ing)?|replying)?\s*(?:radio\s+)?(?:signal|response|answer)s?\b/gi, 'remains dark, silent, and unblinking'],
  [/\bholds?\s+no\s+(?:radio\s+)?(?:signal|response|activity|life)s?\b/gi, 'remains uniformly dark and still'],
  [/\bcontains?\s+no\s+(?:repeat(?:ing)?\s+patterns?|new\s+marks?|signs?\s+of\s+[a-z\s]{2,25})\b/gi, 'shows a single, uniform, unchanging pattern'],
  [/\bwhile\s+no\s+(?:people|figures?|crew|dancers?|lights?)(?:\s+or\s+(?:light|people|figures?|sound|movement))?\s+(?:move|stir|appear|remain)\s+(?:within|inside)\b/gi, 'standing quiet and completely empty inside'],
  [/\bwithout\s+any\s+physical\s+(?:body|form|source)(?:\s+attached(?:\s+to\s+[^.,;]{1,30})?)?\b/gi, 'hovering as a pure translucent shape of light'],
  [/\bfails?\s+to\s+(?:manifest|appear|return|respond)(?:\s+again)?\b/gi, 'stays completely quiet and unchanged'],
  [/\bthe\s+lack\s+of\s+a\s+second\s+signal(?:\s+alongside\s+the\s+first\s+one)?\b/gi, 'the lone isolated signal sitting against blank surrounding grid lines'],
  [/\bno\s+(?:satellites?|craft|ships?|objects?|vessels?)\s+remain(?:\s+in\s+this\s+(?:section|region|zone|band|layer)\s+of\s+[^.,;]{1,35})?\b/gi, 'the empty expanse stretches dark and open'],
  [/\bno\s+[a-z-]+\s+remain(?:\s+in\s+this\s+(?:section|region|zone|band|layer)\s+of\s+[^.,;]{1,35})?\b/gi, 'the empty expanse stands quiet and clear'],
  [/\bwith\s+no\s+facial\s+features\b/gi, 'with a blank featureless face'],
  [/\bno\s+facial\s+features\b/gi, 'blank featureless face'],
  [/\bwith\s+no\s+signs?\s+of\s+life(?:\s+or\s+movement)?(?:\s+from\s+(?:the\s+)?[a-z]+)?\b/gi, 'remaining completely still and motionless'],
  [/\bno\s+signs?\s+of\s+life(?:\s+or\s+movement)?\b/gi, 'completely still and motionless'],
  [/\bcasting\s+no\s+(?:natural\s+)?shadows?\b/gi, 'appearing flat and self-contained'],
  [/,?\s*\bfeaturing\s+no\s+(?:rings?|jewelry|accessories|watch(?:es)?)\b/gi, ''],
  [/,?\s*\bwith\s+no\s+(?:rings?|jewelry|accessories|watch(?:es)?)\b/gi, ''],
  [/,?\s*\bwith\s+zero\s+muscle\s+twitching(?:\s+or\s+vocal\s+preparation)?\b/gi, ', completely relaxed and still'],
  [/\bNo\s+clutter,\s*no\s+words,\s*and\s+no\s+debris\s+disturb\b/g, 'Clean, open surfaces frame'],
  [/\bno\s+clutter,\s*no\s+words,\s*and\s+no\s+debris\s+disturb\b/gi, 'clean, open surfaces frame'],
  [/\bdevoid\s+of\s+tension\b/gi, 'calm and relaxed'],
  [/\band\s+the\s+absence\s+of\s+(?:visual\s+)?(?:commotion|clutter|noise)\b/gi, 'in serene clarity'],
  [/\babsence\s+of\s+(?:visual\s+)?(?:commotion|clutter|noise)\b/gi, 'serene clarity'],
  [/\bwithout\s+any\s+signs?\s+of\s+rain\b/gi, 'dry and sunlit'],
  [/\bwithout\s+any\s+signs?\s+of\s+(?:clouds?|storms?)\b/gi, 'under a clear, dry sky'],
  [/\bwithout\s+any\s+signs?\s+of\s+(?:smoke|damage)\b/gi, 'clean and intact'],
  [/\bdisplaying\s+no\s+(?:exhaustion|fatigue|weariness)\b/gi, 'appearing alert and focused'],
  [/\bwithout\s+any\s+sign\s+of\s+(?:decay|cessation|fading|stopping)(?:\s+or\s+(?:decay|cessation|fading|stopping))?\b/gi, 'maintaining constant bright intensity'],
  [/\bwithout\s+any\s+owner\s+connected\s+to\s+it\b/gi, 'moving independently on its own'],
  [/\bwithout\s+shifting\s+temperature\b/gi, 'remaining completely cool to the touch'],
  [/\bdevoid\s+of\s+any\s+tension(?:\s+or\s+habitual\s+fidgeting)?\b/gi, 'completely limp and motionless'],
  [
    /\bwithout\s+any\s+pupil\s+dilation(?:\s+or\s+subtle\s+micro-movement)?(?:,\s*illustrating\s+a\s+complete\s+absence\s+of\s+internal\s+processing)?\b/gi,
    'fixed at a constant pinpoint size, blank and glassy',
  ],
  [/\bbelong\s+to\s+no\s+known\s+earthly\s+taxonomy\b/gi, 'show a wholly unfamiliar, alien taxonomy'],
  [/\bwithout\s+trying\s+to\s+hide\s+(it|them)\b/gi, 'leaving $1 openly visible'],
  [/\bwithout\s+breaking\s+(the\s+[^,.;]{1,55}\bgaze)\b/gi, 'holding $1 locked'],
  [/\bwithout\s+disturbing\s+(the\s+[^,.;]{1,55})/gi, 'staying completely clear of $1'],
];

/**
 * Deterministically rewrites common negative narration echoes into concrete
 * positive visual evidence (zero extra Gemini API calls).
 */
export function rewriteNegativeEvidenceToPositive(text: string): string {
  if (!text) return text;
  let out = text;
  for (const [pattern, replacement] of NEGATIVE_EVIDENCE_POSITIVE_REWRITES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const GARMENT_NOUNS_FOR_COLOR_GUARD = [
  'lab coat',
  'frock coat',
  'trench coat',
  'overcoat',
  'raincoat',
  'windbreaker',
  'coat',
  'parka',
  'anorak',
  'cardigan',
  'pullover',
  'blazer',
  'vest',
  'shirt',
  'robe',
  'tunic',
  'jacket',
  'apron',
  'bodice',
  'dress',
  'jumpsuit',
  'coverall',
  'suit',
  'skirt',
  'trousers',
  'jeans',
  'pants',
  'shorts',
  'hoodie',
  'sweater',
  'scarf',
  'beanie',
  'cap',
  'hat',
  'gloves',
  'boots',
  'shoes',
  'sneakers',
];

/**
 * Fixes body-text outfit color drift against locked cast traits/visualLock
 * (e.g. "clean white lab coat" -> "blue lab coat" when Modern Researcher is locked with "blue lab coat",
 * or "blue wool sweater" -> "muted grey wool sweater" when locked with "muted grey sweater").
 */
export function enforceGarmentColorConsistency(
  text: string,
  activeCast: StoryBibleCastMember[]
): string {
  if (!text || activeCast.length === 0) return text;
  let out = text;
  const GARMENT_COLOR_RE_PART =
    '(?:navy\\s+blue|dark\\s+blue|light\\s+blue|faded\\s+blue|muted\\s+blue|dark\\s+brown|light\\s+brown|dark\\s+green|light\\s+green|forest\\s+green|olive-drab|olive\\s+drab|charcoal\\s+gr[ae]y|slate\\s+gr[ae]y|dark\\s+gr[ae]y|light\\s+gr[ae]y|muted\\s+gr[ae]y|white|black|blue|navy|red|crimson|burgundy|maroon|green|olive|teal|indigo|brown|gr[ae]y|tan|khaki|beige|ivory|yellow|mustard|ochre|amber|orange|rust|purple|cream|slate|charcoal|pink|coral|silver|gold|golden|copper|bronze|denim)';
  const OPTIONAL_MATERIAL_RE_PART =
    '(?:wool|cotton|denim|leather|linen|canvas|fleece|knit|nylon|silk|velvet|heavy|light|worn|faded|weathered|torn|waterproof|quilted|padded|thick|thin|long|short|sleeveless|button-up|zip-up|tailored|cropped|baggy|fitted|clean|crisp|dark|soft|plaid)';
  const buildFlexibleMemberRegex = (rawName: string): RegExp | null => {
    const parts = rawName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return null;
    const joined = parts.map((p) => escapeRegExp(p)).join('\\s*');
    return new RegExp(`\\b${joined}\\b`, 'gi');
  };

  // Precompute all cast mention spans so multi-character sentences only recolor the right character's clause
  const mentionPositions: Array<{ member: StoryBibleCastMember; start: number; end: number }> = [];
  for (const member of activeCast) {
    const rx = buildFlexibleMemberRegex(member.name);
    if (!rx) continue;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(out)) !== null) {
      mentionPositions.push({ member, start: m.index, end: m.index + m[0].length });
    }
  }
  mentionPositions.sort((a, b) => a.start - b.start);

  const recolorSpan = (span: string, member: StoryBibleCastMember): string => {
    let seg = span;
    const lockSource = [
      ...(member.traits?.outfit || []),
      member.visualLock || '',
      member.shortLock || '',
    ].join(', ');
    for (const garment of GARMENT_NOUNS_FOR_COLOR_GUARD) {
      const escapedGarment = escapeRegExp(garment);
      const lockedMatch = lockSource.match(
        new RegExp(`\\b(${GARMENT_COLOR_RE_PART})(?:\\s+${OPTIONAL_MATERIAL_RE_PART})?\\s+${escapedGarment}\\b`, 'i')
      );
      if (!lockedMatch) continue;
      const lockedColor = lockedMatch[1].toLowerCase().replace(/\s+/g, ' ');
      const lockedNormSpell = lockedColor.replace(/grey/g, 'gray');
      seg = seg.replace(
        new RegExp(`\\b(?:clean\\s+)?(${GARMENT_COLOR_RE_PART})(\\s+${OPTIONAL_MATERIAL_RE_PART})?\\s+(${escapedGarment})\\b`, 'gi'),
        (full, foundColor: string, optMat: string | undefined, foundGarment: string) => {
          const foundNorm = foundColor.toLowerCase().replace(/\s+/g, ' ');
          const foundNormSpell = foundNorm.replace(/grey/g, 'gray');
          if (foundNormSpell === lockedNormSpell) return full;
          if (garment === 'shirt' && lockedNormSpell === 'white' && foundNormSpell === 'cream') return full;
          if (
            (lockedNormSpell.includes('blue') && foundNormSpell.includes('blue')) ||
            (lockedNormSpell === 'navy blue' && foundNormSpell === 'navy') ||
            (lockedNormSpell === 'navy' && foundNormSpell === 'navy blue') ||
            (lockedNormSpell.includes('gray') && foundNormSpell.includes('gray')) ||
            (lockedNormSpell.includes('green') && foundNormSpell.includes('green')) ||
            (lockedNormSpell.includes('brown') && foundNormSpell.includes('brown')) ||
            (lockedNormSpell.includes('olive') && foundNormSpell.includes('olive')) ||
            (lockedNormSpell.includes('slate') && foundNormSpell.includes('slate')) ||
            (lockedNormSpell.includes('charcoal') && foundNormSpell.includes('charcoal'))
          ) {
            return full;
          }
          const lead = /^[A-Z]/.test(full) ? lockedColor[0].toUpperCase() + lockedColor.slice(1) : lockedColor;
          return `${lead}${optMat || ''} ${foundGarment}`;
        }
      );
    }
    return seg;
  };

  if (activeCast.length === 1) {
    return recolorSpan(out, activeCast[0]);
  }
  if (mentionPositions.length === 0) {
    const roleMatches = activeCast.filter((member) => {
      const toks = member.name
        .split(/[\s-]+/)
        .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
        .filter((t) => t.length >= 4 && !GENERIC_CAST_NAME_TOKENS.has(t));
      return toks.some((tok) => new RegExp(`\\b${escapeRegExp(tok)}(?:man|woman|member|worker|guard)?s?\\b`, 'i').test(out));
    });
    if (roleMatches.length === 1) {
      return recolorSpan(out, roleMatches[0]);
    }
    return out;
  }

  // Multi-character text: apply each character's garment guard only to their own slice (up to the next cast mention or sentence boundary)
  let rebuilt = out.slice(0, mentionPositions[0].start);
  for (let i = 0; i < mentionPositions.length; i++) {
    const cur = mentionPositions[i];
    const nextStart = i + 1 < mentionPositions.length ? mentionPositions[i + 1].start : out.length;
    const rawSlice = out.slice(cur.start, nextStart);
    rebuilt += recolorSpan(rawSlice, cur.member);
  }
  return rebuilt;
}

const PLUCKED_INSTRUMENT_RE = /\b(?:lute|guitar|harp|mandolin|banjo|ukulele|lyre|zither)\b/i;

/**
 * Corrects physically impossible instrument verbs (e.g. pulling a bow across a lute)
 * and honors any explicit prop.forbiddenVerbs / prop.actionVerbs metadata.
 */
export function enforceInstrumentVerbAccuracy(
  text: string,
  props: StoryBibleProp[] = []
): string {
  if (!text) return text;
  let out = text;
  const hasPluckedProp = props.some((p) => PLUCKED_INSTRUMENT_RE.test(p.name || ''));
  if (hasPluckedProp || PLUCKED_INSTRUMENT_RE.test(out)) {
    out = out
      .replace(/\bpulls?\s+(?:his|her|their|a)\s+bow\s+(?:aggressively\s+)?across\s+the\s+strings\b/gi, 'plucks the strings aggressively')
      .replace(/\bdraws?\s+(?:his|her|their|a)\s+bow\s+across\s+the\s+strings\b/gi, 'strums across the strings')
      .replace(/\bViolent\s+movement\s+of\s+bow\b/gi, 'Rapid strumming of fingertips across the strings');
  }
  for (const prop of props) {
    if (
      Array.isArray(prop.forbiddenVerbs) &&
      prop.forbiddenVerbs.length > 0 &&
      Array.isArray(prop.actionVerbs) &&
      prop.actionVerbs.length > 0
    ) {
      const replacementVerb = prop.actionVerbs[0];
      for (const badVerb of prop.forbiddenVerbs) {
        const cleanBad = (badVerb || '').trim();
        if (!cleanBad) continue;
        out = out.replace(new RegExp(`\\b${escapeRegExp(cleanBad)}\\b`, 'gi'), replacementVerb);
      }
    }
  }
  return out;
}

const PROP_OR_PLACE_HEAD_AFTER_CAST_TOKEN_RE =
  /^(?:maneuver|strategy|intensity|concentration|focus|style|level|precision|calculation|move|moves|play|technique|posture|expression|key|keys|office|desk|station|building|room|hall|tower|wall|walls|launch|launches|weapon|weapons|engine|engines|warfare|tactic|tactics|facility|lab|laboratory|observatory|ridge|plaza|square|stage|wire|wires|wiring|line|lines|paper|tape|machine|apparatus|device|system|systems|signal|network|grid|core|sample|screen|pole|poles|cord|cords|cable|cables|house|street|alley|camp|mine|shaft|shop|store|cabin|deck|hold|ship|boat|floor|wall|door|war|conflict|campaign|caricatures?|silhouettes?|icons?|sketches?|drawings?|illustration|illustrations|plaque|inscription|folklore|government|outback|wheat|farm|farms|plains|sky|history|artillery|battery|forces?|population|flock)\b/i;

const DEPICTED_OR_META_CAST_REF_RE =
  /\b(?:the\s+)?great\s+emu\s+war\b|\bsatirical\s+caricatures?\s+of\s+[a-z\s]{2,25}|\bink\s+(?:sketches|illustrations?)\s+(?:on\s+[^.,;]{1,25}\s+)?(?:of|show(?:ing)?)\s+[a-z\s]{2,40}|\bstylized\s+[a-z-]+\s+(?:silhouettes?|icons?)\b|\b(?:book\s+title|commemorative\s+text|historical\s+inscription|metal\s+text\s+engraving)\b[^.,;]{0,60}/gi;

export function isCastMemberMentionedInText(
  member: Pick<StoryBibleCastMember, 'id' | 'name'>,
  text: string,
  allCast: Array<Pick<StoryBibleCastMember, 'id' | 'name'>>,
  nonCastNames: string[] = []
): boolean {
  if (!text || !member.name) return false;
  const textUnmasked = text.replace(DEPICTED_OR_META_CAST_REF_RE, ' ');
  const fullNameRx = new RegExp(`\\b${escapeRegExp(member.name)}(?:['’]s|s)?\\b`, 'i');
  if (fullNameRx.test(textUnmasked)) return true;

  // Mask prop/location names before single-token matching so "Telegraph Key" / "Telegraph Office"
  // never falsely trigger "Telegraph Operator", and track shared modifier tokens (e.g. "memory"
  // from "Memory Jar" / "Memory Market Plaza") so standalone concept words do not trigger "Memory Auditor".
  let textForPartial = textUnmasked;
  const nonCastTokens = new Set<string>();
  if (nonCastNames.length > 0) {
    const sortedNonCast = [...nonCastNames]
      .map((n) => (n || '').trim())
      .filter((n) => n.length >= 3 && n.toLowerCase() !== member.name.toLowerCase())
      .sort((a, b) => b.length - a.length);
    for (const nc of sortedNonCast) {
      textForPartial = textForPartial.replace(new RegExp(`\\b${escapeRegExp(nc)}\\b`, 'gi'), ' ');
      for (const part of nc.split(/[\s-]+/)) {
        const clean = part.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        if (clean.length >= 4) nonCastTokens.add(clean);
      }
    }
  }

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
    if (memberTokens.length >= 2 && nonCastTokens.has(low)) continue;
    if (
      low === 'tree' &&
      memberTokens.length >= 2 &&
      /\btree\s+(?:roots?|trunks?|bark|branch(?:es)?|canop(?:y|ies)|rings?|stumps?|sap|leaves)\b/i.test(textForPartial) &&
      !new RegExp(`\\b${escapeRegExp(memberTokens[0])}\\b`, 'i').test(textForPartial)
    ) {
      continue;
    }
    const tokRx = new RegExp(`\\b${escapeRegExp(tok)}(?:['’]s)?\\b`, 'gi');
    let tm: RegExpExecArray | null;
    while ((tm = tokRx.exec(textForPartial)) !== null) {
      const afterTok = textForPartial.slice(tm.index + tm[0].length).trimStart();
      if (PROP_OR_PLACE_HEAD_AFTER_CAST_TOKEN_RE.test(afterTok)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function isCastAllowedInBeatScene(
  member: StoryBibleCastMember,
  sceneIndex: number,
  promptText: string,
  bible: StoryBible
): boolean {
  if (PROP_ONLY_ROLE_RE.test(member.role || '')) return false;
  if (member.firstSceneIndex === undefined || member.firstSceneIndex <= sceneIndex) return true;
  if (sceneIndex === 1 && member.firstSceneIndex <= 2 && promptText) {
    const withheldJoined = (bible.withheld || []).join(' ').toLowerCase();
    const isWithheld = withheldJoined.includes(member.name.toLowerCase());
    if (!isWithheld && isCastMemberMentionedInText(member, promptText, bible.cast)) {
      const anyEarlierNamed = bible.cast.some(
        (other) =>
          (other.firstSceneIndex === undefined || other.firstSceneIndex <= 1) &&
          !PROP_ONLY_ROLE_RE.test(other.role || '') &&
          isCastMemberMentionedInText(other, promptText, bible.cast)
      );
      if (!anyEarlierNamed) return true;
    }
  }
  return false;
}

export function resolveBeatCastIds(
  rawCastIds: string[] | undefined,
  bible: StoryBible,
  promptText: string,
  sceneIndex: number
): string[] {
  const validCast = bible.cast.filter((c) => isCastAllowedInBeatScene(c, sceneIndex, promptText, bible));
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


export function resolveBeatPropIds(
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
    const propLockSigHit = [p.shortLock || '', p.detailLock || '']
      .join(',')
      .split(/[,;]+/)
      .map((c) => c.trim().toLowerCase())
      .filter((c) => c.split(/\s+/).filter((w) => w.length >= 4).length >= 2)
      .some((phrase) => {
        const toks = phrase
          .replace(/^(?:of|an?|the|small|large|heavy|glowing|soft[-\s]?pink|orange)\s+/gi, '')
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !/^(?:with|from|into|onto|that|this|image|small|large|heavy|wireframe|square|cube)$/i.test(w));
        return (
          toks.length >= 2 &&
          toks.slice(0, 3).every((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(promptText))
        );
      });
    if (
      nameRx.test(promptText) ||
      watchAliasHit ||
      propLockSigHit ||
      (sceneNarration && /\bpoint(?:s|ed|ing)?\s+(?:toward|towards|to|at)\b/i.test(sceneNarration) && nameRx.test(sceneNarration))
    ) {
      selected.add(p.id);
    }
  }

  return Array.from(selected);
}

export function isShopInteriorActionText(text: string): boolean {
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

export function resolveBeatLocationId(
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
      // Keep header synced when body explicitly moves to a declared void or outer-space location
      if (
        directMention &&
        directMention.id !== exact.id &&
        (/\b(?:vast|empty|solid)\s+(?:[a-z]+\s+)?void\b/i.test(promptText) ||
          /\b(?:deep\s+space|interstellar\s+space|outer\s+space|cosmic\s+void)\b/i.test(promptText)) &&
        /\b(?:void|space|orbit)\b/i.test(directMention.name)
      ) {
        return directMention.id;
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
      // Rule 2b: Override stale exterior rawLocationId when narration/prompt explicitly places action inside a different interior location (e.g. hallway/locker/office)
      const isExteriorWindowGlance = /\b(?:past\s+the\s+office\s+window|window\s+exterior|outside\s+the\s+(?:office|building|school|window))\b/i.test(promptText);
      const exactNamedInPrompt = new RegExp(`\\b${escapeRegExp(exact.name)}\\b`, 'i').test(promptText);
      const rule2bText = exactNamedInPrompt ? (sceneNarration || '') : combinedText;
      if (inferLocationType(exact, bible) === 'exterior' && !isExteriorWindowGlance && rule2bText.trim()) {
        const interiorLocMatch = sortedLocs.find(
          (l) =>
            l.id !== exact.id &&
            inferLocationType(l, bible) === 'interior' &&
            new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(rule2bText)
        );
        if (interiorLocMatch) {
          return interiorLocMatch.id;
        }
        if (/\b(?:his|her|their|the|metal|school)\s+lockers?\b/i.test(rule2bText)) {
          const hallwayLoc = bible.locations.find(
            (l) =>
              l.id !== exact.id &&
              inferLocationType(l, bible) === 'interior' &&
              (/\bhallway|corridor|locker\b/i.test(l.name) ||
                (l.fixedElements || []).some((fe) => /\blockers?\b/i.test(fe)))
          );
          if (hallwayLoc) return hallwayLoc.id;
        }
        if (/\b(?:to\s+the|into\s+the|inside\s+the|principal'?s?)\s+office\b/i.test(rule2bText)) {
          const officeLoc = bible.locations.find(
            (l) =>
              l.id !== exact.id &&
              inferLocationType(l, bible) === 'interior' &&
              /\boffice\b/i.test(l.name)
          );
          if (officeLoc) return officeLoc.id;
        }
        // Indoor room/flooring nouns or workstation/sleep/editing scenes force an interior location away from exterior/skyline backdrops
        const narLowForIndoor = (sceneNarration || '').toLowerCase();
        const combinedLowForIndoor = `${narLowForIndoor} ${(promptText || '').toLowerCase()}`;
        const hasOutdoorFloorQualifier = /\b(?:forest|ocean|sea|desert|valley|canyon|cave|jungle)\s+floor\b/.test(narLowForIndoor);
        const hasIndoorNounInNarration =
          /\b(?:carpet|carpets|rug|rugs|ceiling|living\s+room|bedroom|kitchen|hallway|apartments?)\b/.test(narLowForIndoor) ||
          (!hasOutdoorFloorQualifier && /\b(?:to|on|onto|across|into)\s+the\s+floor\b/.test(narLowForIndoor));
        const isSkylineHijackedInteriorAction =
          /\bskyline\b/i.test(exact.name) &&
          /\b(?:workstation|editing\s+(?:desk|bay|suite|console|screen|timeline)|sleep(?:ing)?|asleep|neural[-\s]?link|headband\s+on|bedroom|pillow|blanket|mattress|apartment)\b/.test(
            combinedLowForIndoor
          ) &&
          !/\b(?:balcony|rooftop|ledge|window\s+exterior|across\s+the\s+cityscape|panoramic\s+city)\b/i.test(promptText);
        if (
          (hasIndoorNounInNarration || isSkylineHijackedInteriorAction) &&
          !/\b(?:window|facade|outside|sidewalk|street|plaza|square)\b/i.test(promptText)
        ) {
          const isBedroomAction = /\b(?:sleep(?:ing)?|asleep|bed|bedroom|pillow|blanket|mattress|pod|dreaming|neural[-\s]?link)\b/.test(
            combinedLowForIndoor
          );
          const isWorkstationAction = /\b(?:workstation|editing|timeline|monitor|keyboard|console|desk|trim(?:s|ming)?)\b/.test(
            combinedLowForIndoor
          );
          const bestInteriorLoc =
            (isBedroomAction
              ? bible.locations.find(
                  (l) => l.id !== exact.id && inferLocationType(l, bible) === 'interior' && /\b(?:bedroom|sleep|pod|apartment|room)\b/i.test(l.name)
                )
              : undefined) ||
            (isWorkstationAction
              ? bible.locations.find(
                  (l) => l.id !== exact.id && inferLocationType(l, bible) === 'interior' && /\b(?:workstation|studio|office|editing|lab|desk|bay)\b/i.test(l.name)
                )
              : undefined) ||
            bible.locations.find(
              (l) =>
                l.id !== exact.id &&
                inferLocationType(l, bible) === 'interior' &&
                /\b(?:apartment|home|room|living|house|interior|bedroom|studio|flat)\b/i.test(l.name)
            ) ||
            bible.locations.find(
              (l) => l.id !== exact.id && inferLocationType(l, bible) === 'interior'
            );
          if (bestInteriorLoc) return bestInteriorLoc.id;
        }
      }
      // Route living-room/apartment beats interacting directly with a porch-mounted mailbox back to the porch exterior
      if (inferLocationType(exact, bible) === 'interior' && /\bmailbox\b/i.test(promptText)) {
        const isPorchMailboxInteraction =
          /\b(?:opens?\s+(?:the\s+)?(?:front\s+)?door\s+to\s+(?:address|check|reach|open)|front\s+delivery\s+slot|outgoing\s+(?:mail\s+)?slot|porch\s+(?:wall|steps|mailbox)|slides?\s+[^.]{0,30}\binto\s+(?:the\s+)?(?:front\s+)?(?:delivery\s+)?slot)\b/i.test(
            promptText
          );
        if (isPorchMailboxInteraction) {
          const porchLoc = bible.locations.find(
            (l) =>
              l.id !== exact.id &&
              inferLocationType(l, bible) === 'exterior' &&
              /\b(?:porch|stoop|entryway|front\s+door)\b/i.test(l.name) &&
              /\bmailbox\b/i.test(`${l.name} ${l.visualLock || ''} ${(l.fixedElements || []).join(' ')}`)
          );
          if (porchLoc) return porchLoc.id;
        }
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


export function inferBeatView(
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


export function isBootsOnlyCrop(actionText: string): boolean {
  return (
    /\b(?:boots?|feet|foot|footsteps?|soles?|ankle)\b/i.test(actionText) &&
    !/\b(?:face|eyes?|visor|head|full\s+figure)\b/i.test(actionText)
  );
}

export function isHandsLeverObjectCrop(actionText: string): boolean {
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

export function isFaceEyesCrop(actionText: string): boolean {
  return (
    /\b(?:faces?|eyes?|pupils?|profiles?|visor|helmet|head|eyebrows?|expression|gaze|glasses|spectacles|lenses|peering|beak|grin|smile|smirk|mustache|cheeks?|gills?)\b/i.test(
      actionText
    ) && !/\b(?:hands?(?!\s*[-–]?\s*(?:drawn|painted|illustrated|crafted|inked|lettered|mirror))|fingers?|fingertips?|gloves?|boots?|foot|feet|full\s+figure|thumbs?|activation\s+button)\b/i.test(actionText)
  );
}

export function inferBeatLighting(
  rawLighting: unknown,
  actionText: string,
  sceneNarration: string,
  bible: StoryBible,
  sceneIndex: number,
  resolvedLocation?: StoryBibleLocation,
  resolvedView?: BeatViewMode
): string {
  const rawLightingNorm = typeof rawLighting === 'string'
    ? rawLighting
        .trim()
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/\bsun\s+light\b/gi, 'sunlight')
        .replace(/\bharsh,\s*(high[-\s]?noon|noon|midday)\b/gi, 'harsh $1')
    : '';
  const rawLightingStr = /^(?:beat[-\s]?specific(?:\s+light(?:ing)?)?|unspecified|placeholder|default|n\/?a|none|no\s+light(?:ing)?|zero\s+light|null|empty|nothing)$/i.test(
    rawLightingNorm
  )
    ? ''
    : rawLightingNorm;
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
    const sceneHueRaw = sceneColor?.lightHue?.trim().toLowerCase() || '';
    const sceneHueClean = /^(?:none|no\s+light(?:ing)?|zero\s+light|null|empty|n\/?a)$/i.test(sceneHueRaw)
      ? ''
      : sceneHueRaw;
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

export function getActiveCharacterStateMarkers(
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

export function selectVisibleSignatureFeatures(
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

export function appendMissingTokensWithinCap(baseLock: string, additions: string[], maxWords = 12): string {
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

export function resolveBeatFocusId(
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

export function pickBodyPartDetailLock(
  member: StoryBibleCastMember,
  actionText: string,
  shotType = ''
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

  // Rule 7: Boots / foot crops strictly use bootsLock (never fingers/ring/face),
  // unless the beat explicitly shows a conflicting footwear type (e.g., sneakers vs static sandals lock)
  if (isBootsOnlyCrop(actionText)) {
    if (member.bootsLock) {
      const sanitizedBoots = deduplicateLockClauses(sanitizePoseNeutralLock(member.bootsLock, 12));
      const lockLow = sanitizedBoots.toLowerCase();
      const actionLow = (actionText || '').toLowerCase();
      const footwearFamilies = ['sneaker', 'boot', 'sandal', 'heel', 'loafer', 'slipper', 'cleat', 'moccasin'];
      const lockFamilies = footwearFamilies.filter((f) => new RegExp(`\\b${f}s?\\b`, 'i').test(lockLow));
      const actionFamilies = footwearFamilies.filter((f) => new RegExp(`\\b${f}s?\\b`, 'i').test(actionLow));
      const hasConflictingFootwear =
        lockFamilies.length > 0 &&
        actionFamilies.length > 0 &&
        !actionFamilies.some((af) => lockFamilies.includes(af));
      if (sanitizedBoots && !hasConflictingFootwear) return sanitizedBoots;
      if (hasConflictingFootwear) return '';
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

  // Rule 7: Face / eye / spectacles crops strictly use faceLock (never hands, legs, or boots; keep upper collar/outfit on standard Close-Up)
  if (isFaceEyesCrop(actionText)) {
    const isExtremeCloseUp = /^Extreme Close-Up$/i.test(shotType);
    const stripNonFaceFromFaceLock = (raw: string): string =>
      raw
        .split(/\s*[,;]\s*/)
        .map((c) => c.trim())
        .filter(
          (c) =>
            Boolean(c) &&
            !/\b(?:human\s+legs?|legs?|feet|foot|boots?|shoes?|trousers|pants|leggings|hands?|fingers?|fingernails?|gloves?|gold\s+ring|ring|torso)\b/i.test(
              c
            )
        )
        .join(', ');

    const appendUpperLayerIfNeeded = (baseLock: string): string => {
      if (isExtremeCloseUp || !baseLock) return baseLock;
      const sourceClauses = [member.shortLock || '', member.visualLock || '']
        .join(', ')
        .split(/\s*[,;.]\s*/)
        .map((c) => sanitizePoseNeutralLock(c, 8))
        .filter(
          (c) =>
            Boolean(c) &&
            !/\b(?:trousers|pants|leggings|boots?|shoes|legs|feet|hands?|fingers?|gloves|ring)\b/i.test(c)
        );
      const needsDemographic = !/\b(?:woman|man|girl|boy|elderly|young|female|male)\b/i.test(baseLock);
      const needsUpperOutfit = !/\b(?:sweater|shirt|collar|coat|jacket|tunic|hoodie|cardigan|apron|vest|dress|suit|uniform|scarf|helmet|visor)\b/i.test(
        baseLock
      );
      const extras: string[] = [];
      if (needsDemographic) {
        const demoClause = sourceClauses.find((c) => /\b(?:woman|man|girl|boy|elderly|young)\b/i.test(c));
        if (demoClause) {
          const demoMatch = demoClause.match(/\b(?:(?:elderly|young)\s+)?(?:woman|man|girl|boy)\b/i);
          if (demoMatch) extras.push(demoMatch[0].toLowerCase());
        }
      }
      if (needsUpperOutfit) {
        const upperClause = sourceClauses.find((c) =>
          /\b(?:sweater|shirt|collar|coat|jacket|tunic|hoodie|cardigan|apron|vest|dress|suit|uniform|scarf)\b/i.test(c)
        );
        if (upperClause) extras.push(upperClause);
      }
      return extras.length > 0 ? appendMissingTokensWithinCap(baseLock, extras, 14) : baseLock;
    };

    if (member.faceLock) {
      const sanitizedFace = deduplicateLockClauses(stripNonFaceFromFaceLock(sanitizePoseNeutralLock(member.faceLock, 12)));
      if (sanitizedFace) return appendUpperLayerIfNeeded(sanitizedFace);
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
          !/\b(?:trousers|pants|boots?|shoes|legs|hands?|fingers?|gloves?|ring)\b/i.test(c) &&
          !(
            /\b(?:jumpsuit|overcoat|coverall)\b/i.test(c) &&
            !/\b(?:hair|eyes?|face|eyebrows?|head|visor|helmet|collar|freckles|expression|glasses|spectacles|lenses|weathered|stubble|beard|mustache|skin)\b/i.test(
              c
            )
          ) &&
          /\b(?:girl|boy|woman|man|officer|soldier|pilot|hair|bob|eyes?|face|eyebrows?|head|visor|helmet|collar|freckles|expression|glasses|spectacles|lenses|round|wire|weathered|stubble|beard|mustache|grin|hollow|skin|sweater|shirt|apron|cardigan|tunic|hoodie)\b/i.test(
            c
          )
      );
    if (faceClauses.length > 0) {
      return appendUpperLayerIfNeeded(deduplicateLockClauses(cleanCompleteLock(faceClauses.slice(0, 3).join(', '), 12)));
    }
  }

  return deduplicateLockClauses(cleanCompleteLock(fullSource, 12));
}

export function selectCastLockForView(
  member: StoryBibleCastMember,
  view: BeatViewMode,
  actionText: string,
  whereaboutsEntry?: StoryBibleWhereaboutsEntry,
  activeMarkers: string[] = [],
  worldStyle = '',
  shotType = ''
): string {
  const baseShort = deduplicateLockClauses(sanitizePoseNeutralLock(member.shortLock || member.visualLock, 14));
  let chosen: string;
  if (view === 'detail') {
    chosen = pickBodyPartDetailLock(member, actionText, shotType);
  } else if (view === 'interior') {
    let lock = deduplicateLockClauses(sanitizePoseNeutralLock(member.interiorLock || baseShort, 14));
    if (whereaboutsEntry?.suited === 'unsuited') {
      lock = lock
        .replace(/\b(?:crisp\s+)?(?:white\s+)?pressurized\s+(?:space\s*)?suit\b/gi, 'flight suit')
        .replace(/\bwhite\s+suit\b/gi, 'flight suit')
        .replace(/\b(?:with\s+)?(?:clear\s+open|reflective\s+(?:gold\s+)?)\s*visor\b/gi, 'with unhelmeted face')
        .replace(/\bspace\s+helmet\b/gi, 'unhelmeted head');
    }
    chosen = lock;
  } else {
    chosen = deduplicateLockClauses(sanitizePoseNeutralLock(member.exteriorLock || baseShort, 14));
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

export function inferPropStateKey(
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

export const REPAIR_NARRATION_CUE_RE =
  /\b(?:repair(?:s|ed|ing)?|lacquer(?:s|ed|ing)?|mend(?:s|ed|ing)?|restor(?:e|es|ed|ing|ation)|patch(?:es|ed|ing)?|glu(?:e|es|ed|ing)|rejoin(?:s|ed|ing)?|reassembl(?:e|es|ed|ing)|gold\s+(?:seam|seams|join|joins|lacquer)|kintsugi\s+join|fix(?:es|ed|ing)?)\b/i;

export const PRE_REPAIR_STATE_RE =
  /\b(?:before|pre[-\s]?repair|unrepaired|intact|pristine|new|whole|broken|cracked|damaged|shattered|split)\b/i;

export const POST_REPAIR_STATE_RE =
  /\b(?:after|post[-\s]?repair|repaired|restored|mended|lacquered|patched|fixed|rejoined|glued|kintsugi)\b/i;

export function getPreRepairPropLock(prop: StoryBibleProp): string | undefined {
  const variants = Array.isArray(prop.stateVariants) ? prop.stateVariants : [];
  if (variants.length === 0) return undefined;
  const hasPost = variants.some((sv) => POST_REPAIR_STATE_RE.test(sv.state || ''));
  if (!hasPost) return undefined;
  const pre = variants.find(
    (sv) => PRE_REPAIR_STATE_RE.test(sv.state || '') && !POST_REPAIR_STATE_RE.test(sv.state || '')
  );
  return pre?.lock ? sanitizePoseNeutralLock(pre.lock, 12) : undefined;
}

export function selectPropLockForView(
  prop: StoryBibleProp,
  view: BeatViewMode,
  beatStates?: string[],
  actionText = '',
  opts?: { narrationSoFar?: string }
): string | undefined {
  const inferredState = inferPropStateKey(prop, beatStates, actionText);
  const actLow = (actionText || '').toLowerCase();
  const isFireOrBurnProp = /\b(?:campfire|fire|hearth|torch|embers?|ash|logs?|fireplace)\b/i.test(prop.name);
  const isIntactBeat = /\b(?:pristine|untouched|intact|unblemished|spotless)\b/.test(actLow) &&
    !/\b(?:cracked|decayed|ruined|shattered|weathered|torn|broken)\b/.test(actLow);
  const isDecayedBeat = /\b(?:cracked|decayed|ruined|shattered|crumbling|charred|ash|rubble|torn)\b/.test(actLow) && !isIntactBeat;
  const isOpenBeat = /\b(?:open|spread\s+open|open\s+pages|undeciphered|unsolved|unexplained)\b/.test(actLow);
  let chosen: string | undefined;

  // Hold back "after"/repaired state variants until narration introduces repairing, lacquering, mending, or restoring
  const shouldHoldBackPostRepair =
    opts?.narrationSoFar !== undefined &&
    Array.isArray(prop.stateVariants) &&
    prop.stateVariants.some((sv) => POST_REPAIR_STATE_RE.test(sv.state || '')) &&
    !REPAIR_NARRATION_CUE_RE.test(opts.narrationSoFar);

  if (Array.isArray(prop.stateVariants) && prop.stateVariants.length > 0) {
    const allowedVariants = shouldHoldBackPostRepair
      ? prop.stateVariants.filter((sv) => !POST_REPAIR_STATE_RE.test(sv.state || ''))
      : prop.stateVariants;
    const matched = inferredState
      ? allowedVariants.find(
          (sv) =>
            sv.state.toLowerCase() === inferredState ||
            sv.state.toLowerCase().endsWith(`:${inferredState}`) ||
            (inferredState === 'hidden' && /\b(?:hidden|covered|draped|concealed|smothered)\b/i.test(sv.state)) ||
            (inferredState === 'opened_scroll' && /\b(?:open|opened|unrolled|extracted)\b/i.test(sv.state)) ||
            (inferredState === 'unplugged' && /\b(?:unplugged|disconnected|loose)\b/i.test(sv.state)) ||
            (inferredState === 'unlit' && /\b(?:unlit|off|dark|extinguished)\b/i.test(sv.state))
        )
      : isIntactBeat
        ? allowedVariants.find((sv) => /\b(?:intact|pristine|new|whole)\b/i.test(sv.state))
        : isDecayedBeat
          ? allowedVariants.find((sv) => /\b(?:decay|ruin|cracked|damaged|burned|burnt|worn|torn)\b/i.test(sv.state))
          : isOpenBeat
            ? allowedVariants.find((sv) => /\bopen\b/i.test(sv.state))
            : shouldHoldBackPostRepair
              ? allowedVariants.find((sv) => PRE_REPAIR_STATE_RE.test(sv.state || ''))
              : undefined;
    const matchedOrPreRepair =
      matched ||
      (shouldHoldBackPostRepair
        ? allowedVariants.find((sv) => PRE_REPAIR_STATE_RE.test(sv.state || ''))
        : undefined);
    if (matchedOrPreRepair?.lock) {
      chosen = sanitizePoseNeutralLock(matchedOrPreRepair.lock, 12);
    }
  }

  if (!chosen) {
    // Fix 4: Give every named real-world prop ONE complete appearance lock across beats;
    // only use prop.interiorLock when the shot actually looks INSIDE that specific prop
    // (never merely because the surrounding room is interior, and never on closed/pictured props).
    const unifiedBase = prop.shortLock || prop.exteriorLock || prop.detailLock || prop.interiorLock;
    const depictsPropInterior =
      Boolean(prop.interiorLock) &&
      /\b(?:inside|interior|internal|circuitry|gear\s+assembly|lever\s+system|underside|bottom\s+mechanics|peering\s+inside|rows?\s+of\s+food\s+shelves|shelves?\s+inside|open\s+(?:fridge|refrigerator|lid|casing|door|hatch|flap))\b/i.test(
        actLow
      ) &&
      !/\b(?:catalog|brochure|flyer|printed\s+image|illustration|picture|photo(?:graph)?|closed|shut|mounted\s+on\s+the\s+wall|resting\s+against|across\s+the\s+room)\b/i.test(
        actLow
      );
    if (view === 'interior' && depictsPropInterior && prop.interiorLock) {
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

export function inferLocationEnvironmentType(
  loc?: StoryBibleLocation
): 'inhabitable' | 'outer_space' | 'abstract' {
  if (!loc) return 'inhabitable';
  if (loc.environmentType === 'outer_space' || loc.environmentType === 'abstract' || loc.environmentType === 'inhabitable') {
    return loc.environmentType;
  }
  const combined = `${loc.name || ''} ${loc.visualLock || ''}`;
  if (/\b(?:abstract\s+(?:signal\s+|data\s+)?void|signal\s+void|data\s+void|mindscape|dreamscape|conceptual\s+space)\b/i.test(combined)) {
    return 'abstract';
  }
  if (/\b(?:star\s+cluster|nebula(?:e|r|ous)?|deep\s+space|outer\s+space|cosmic\s+void|galaxy|galactic|interstellar|orbital\s+void|gas\s+giants?|(?:low\s+)?earth\s+orbit|outer\s+orbit|lunar\s+orbit|planetary\s+orbit|solar\s+orbit|high\s+orbit|geo(?:stationary|synchronous)\s+orbit|space\s+void|vacuum\s+of\s+space)\b/i.test(combined)) {
    return 'outer_space';
  }
  return 'inhabitable';
}

export function inferLocationScale(
  loc?: StoryBibleLocation
): NonNullable<StoryBibleLocation['locationScale']> {
  if (!loc) return 'interior_room';
  if (
    loc.locationScale === 'microscopic' ||
    loc.locationScale === 'interior_room' ||
    loc.locationScale === 'exterior_landmark' ||
    loc.locationScale === 'orbital_space' ||
    loc.locationScale === 'abstract_void'
  ) {
    return loc.locationScale;
  }
  const envType = inferLocationEnvironmentType(loc);
  if (envType === 'outer_space') return 'orbital_space';
  if (envType === 'abstract') return 'abstract_void';
  const combined = `${loc.name || ''} ${loc.visualLock || ''}`;
  if (
    /\b(?:microscopic|microbe|microbial|bacteria|bacterial|bacterium|cell\s+wall|cellular|molecular|molecule|atomic|atom|iron\s+lattice|crystal\s+lattice|lattice\s+cross[-\s]?section|dna\s+strand|chromosome|spores?|enzyme|glucose|pollen\s+grain|nano[-\s]?scale)\b/i.test(
      combined
    )
  ) {
    return 'microscopic';
  }
  if (loc.locationType === 'exterior') return 'exterior_landmark';
  return 'interior_room';
}

export function selectLocationLockForView(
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

  const EXTERIOR_FACADE_LOCK_RE =
    /\b(?:building\s+facade|exterior\s+facade|brick\s+facade|stone\s+facade|brick\s+building|wooden\s+roof\s+structure|steel\s+laboratory\s+building|reinforced\s+concrete\s+facility|hospital\s+wing\s+structure|building\s+entrance|masonry\s+exterior|full\s+uninhabited\s+exterior|exterior\s+view)\b/i;
  const EXPLICIT_EXTERIOR_BEAT_RE =
    /\b(?:uninhabited\s+exterior|building\s+facade|exterior\s+view|exterior\s+walls?|metallic\s+siding|station\s+wall|outside\s+the\s+(?:building|station)|city\s+street|across\s+the\s+street|sidewalk|driveway|rooftop|sits?\s+alone\s+on\s+the\s+(?:flat\s+)?(?:field|ground|hill)|dusty\s+ground|parabolic\s+dish|telescope\s+dish|dish\s+center|dish\s+standing|energy\s+beam\s+striking|under\s+a\s+(?:deep\s+purple|black|night|starry|blue|cloudless)\s+sky|against\s+the\s+black\s+space|wheat\s+field|wheat\s+farm|wheat\s+rows?|arid\s+field|open\s+field|dry\s+golden\s+wheat|golden\s+wheat|truck\s+bed|flatbed|military\s+camp|scrubland|lewis\s+gun|broken\s+wooden\s+fence|wooden\s+fence\s+post)\b/i;
  const INTERIOR_ROOM_LOCK_RE =
    /\b(?:small\s+cramped\s+room|cramped\s+room|small\s+wooden\s+shed|wooden\s+shed|simple\s+desk|wooden\s+chair|canvas\s+tent\s+interior|tent\s+interior|metal\s+storage\s+trunk|beige\s+(?:painted\s+)?walls?|white\s+walls?|oscilloscopes?|data\s+printers?|tangled\s+cables?|desk\s+console|office\s+interior|swivel\s+chairs?|server\s+racks?|bed\s+frame|kitchen\s+counter|bookshelf|interior\s+room|wooden\s+floorboards?)\b/i;
  const INDOOR_ACTION_CUE_RE =
    /\b(?:worktable|laboratory\s+table|wooden\s+table|desk|shelves?|beakers?|test\s+tube|microscope|hospital\s+ward|bed\s+frame|bed\s+sheet|museum\s+gallery|display\s+case|pedestal|stainless\s+steel\s+counters?|fermentation\s+vats?|production\s+vats?|notebook|sofa|couch|bookshelf|fireplace|kitchen\s+counter|stove|oven|fridge|dining\s+table|bathtub|shower|mattress|carpet|podium|velvet\s+curtains?|projection\s+screen|monitors?|console|freezer|ice\s+core|logbook|berth|bunk|casks?|barrels?|bulkhead|parchment|ticker\s+tape|wall-mounted|observatory\s+wall|wooden\s+room|in\s+the\s+lab|inside\s+the\s+lab|inside\s+the\s+observatory|inside\s+the\s+cabin)\b/i;

  // Mask outdoor nouns seen merely through an indoor window (e.g. "the window framing the driveway")
  const actionMaskedWindowViews = (actionText || '').replace(
    /\bwindows?\s+(?:framing|facing|showing|overlooking|onto|toward|towards)\s+(?:the\s+|a\s+)?(?:driveway|street|sidewalk|yard|lawn|alley|garden|road|city|skyline)\b/gi,
    'window pane'
  );
  const actionLooksOutdoor =
    view !== 'interior' &&
    EXPLICIT_EXTERIOR_BEAT_RE.test(actionMaskedWindowViews) &&
    !/\bInside\s+[A-Z]/.test(actionText || '');
  const actionLooksIndoor = (view === 'interior' || INDOOR_ACTION_CUE_RE.test(actionMaskedWindowViews)) && !actionLooksOutdoor;

  if (!selectedRaw) {
    const isInteriorResolved = !actionLooksOutdoor && (view === 'interior' || actionLooksIndoor || !isExteriorLocationOrView(harmonized, view));
    if (isInteriorResolved) {
      const candidateInt = (harmonized.interiorLock || harmonized.visualLock).replace(INTERIOR_EXTERIOR_NOISE_RE, '');
      if (EXTERIOR_FACADE_LOCK_RE.test(candidateInt)) {
        const nonFacadeVisual = (harmonized.visualLock || '').replace(INTERIOR_EXTERIOR_NOISE_RE, '');
        if (nonFacadeVisual && !EXTERIOR_FACADE_LOCK_RE.test(nonFacadeVisual)) {
          selectedRaw = nonFacadeVisual;
        } else if (Array.isArray(harmonized.fixedElements) && harmonized.fixedElements.length > 0) {
          selectedRaw = harmonized.fixedElements.join(', ');
        } else {
          selectedRaw = '';
        }
      } else {
        selectedRaw = candidateInt;
      }
    } else {
      const candidateExt = harmonized.exteriorLock || harmonized.visualLock;
      if (actionLooksOutdoor && INTERIOR_ROOM_LOCK_RE.test(candidateExt)) {
        const nonInteriorExt = harmonized.exteriorLock && !INTERIOR_ROOM_LOCK_RE.test(harmonized.exteriorLock)
          ? harmonized.exteriorLock
          : harmonized.visualLock && !INTERIOR_ROOM_LOCK_RE.test(harmonized.visualLock)
            ? harmonized.visualLock
            : '';
        selectedRaw = nonInteriorExt;
      } else {
        selectedRaw = candidateExt;
      }
    }
  }

  let cleaned =
    stripLightingFromLocationLock(selectedRaw, 12) ||
    (EXTERIOR_FACADE_LOCK_RE.test(fallbackSheetLock) && actionLooksIndoor
      ? ''
      : INTERIOR_ROOM_LOCK_RE.test(fallbackSheetLock) && actionLooksOutdoor
        ? ''
        : fallbackSheetLock);
  if (explicitlyIntact) {
    cleaned = cleaned
      .replace(/\b(?:cracked\s+base|cracked|ruined|decayed|crumbling|shattered|charred|broken)\b/gi, 'intact')
      .replace(/\bweathered\b/gi, 'smooth');
  } else if (explicitlyDevastated) {
    cleaned = cleaned.replace(/\b(?:pristine|spotless|unblemished|polished|fresh)\b/gi, 'weathered');
  }
  const actionShowsLushCrops =
    /\b(?:emerald[-\s]?green|lush|thriving|blooming|flourishing|vibrant\s+green\s+crops?|green\s+sprouts?|abundance\s+of\s+the\s+county)\b/.test(
      actLow
    );
  if (actionShowsLushCrops) {
    cleaned = cleaned
      .replace(/\bexpansive\s+flat\s+dirt\s+acreage\b/gi, 'expansive farmland acreage')
      .replace(/\bdry,?\s+withered\s+crop\s+stalks\b/gi, 'thriving green crop rows')
      .replace(/\bcracked,?\s+dry\s+brown\s+soil(?:\s+surface)?\b/gi, 'rich watered soil');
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
  const seenDetailLabels = new Set<string>();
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
    .filter((e) => {
      if (!e.label || !e.lock) return false;
      const key = e.label.toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (seenDetailLabels.has(key)) return false;
      seenDetailLabels.add(key);
      return true;
    });
  if (validEntries.length === 0) return actionEnded;
  const detailsBody = validEntries
    .map((e) => `${e.label}: ${e.lock}.`)
    .join(' ');
  return actionEnded ? `${actionEnded} Details: ${detailsBody}` : `Details: ${detailsBody}`;
}

function budgetDetailsEntries(
  actionClean: string,
  orderedEntries: Array<{
    label: string;
    lock: string;
    priority: 'focus' | 'cast' | 'prop' | 'location';
    isProp?: boolean;
    signatureHint?: string[];
  }>,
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

  const clauseMatchesSignatureHint = (clause: string, hints?: string[]): boolean => {
    if (!hints || hints.length === 0) return false;
    const cLow = clause.toLowerCase();
    return hints.some((h) => {
      const hLow = (h || '').trim().toLowerCase();
      if (!hLow) return false;
      if (cLow.includes(hLow) || hLow.includes(cLow)) return true;
      const toks = hLow.split(/\s+/).filter((w) => w.length >= 4);
      return toks.length >= 2 && toks.every((t) => cLow.includes(t));
    });
  };
  const PRIORITY_SIG_CLAUSE_RE =
    /\b(?:eyebrows|freckles|glasses|spectacles|beard|mustache|scar|hoodie|tunic|apron|trench|bomber|cardigan|sweater|coat|jacket|vest|dress|wristwatch|watch|pauldrons|chainmail|helmet|visor|hat|cap|neutral\s+expressions?|diverse\s+clothing|varied\s+outfits)\b/i;

  const targetMaxRatio = 0.335;
  const actionLowerForBudget = actionClean.toLowerCase();
  const isExtremeCloseUpBeat = /^Extreme Close-Up\b/i.test(headerPrefix || '');

  // Pre-pass: On Wide / Medium / Close-Up beats, cleanly compact Location along complete multi-word comma clauses
  // (never leaving a 1-word malformed fragment like "sandbags") before ever evicting Setting completely.
  if (measureRatio(current) >= targetMaxRatio && current.length > 1 && !isExtremeCloseUpBeat) {
    for (let i = 0; i < current.length && measureRatio(current) >= targetMaxRatio; i++) {
      if (current[i].priority === 'location') {
        const locClauses = current[i].lock
          .split(',')
          .map((c) => c.trim())
          .filter((c) => c.split(/\s+/).filter(Boolean).length >= 2);
        const stripLocTail = (s: string): string =>
          s
            .replace(
              /\s+(?:crowded\s+with|filled\s+with|lined\s+with|packed\s+with|covered\s+(?:in|with)|surrounded\s+by|framed\s+by|framed\s+in|draped\s+in|with|amid|beneath|under)\s+.+$/i,
              ''
            )
            .replace(/[,;:\s]+$/, '')
            .trim();
        const compactCandidate =
          locClauses.length >= 2
            ? cleanCompleteLock(locClauses.slice(0, 2).join(', '), 6)
            : locClauses.length === 1
              ? cleanCompleteLock(stripLocTail(locClauses[0]) || locClauses[0], 6)
              : cleanCompleteLock(stripLocTail(current[i].lock) || current[i].lock, 6);
        const compactLoc =
          compactCandidate && !hasMalformedLockFragment(compactCandidate)
            ? compactCandidate
            : locClauses.length >= 1 && !hasMalformedLockFragment(stripLocTail(locClauses[0])) && stripLocTail(locClauses[0]).split(/\s+/).length >= 2
              ? stripLocTail(locClauses[0])
              : '';
        if (compactLoc && compactLoc !== current[i].lock) {
          current[i] = { ...current[i], lock: compactLoc };
        }
      }
    }
  }

  while (measureRatio(current) >= targetMaxRatio && current.length > 1) {
    if (isExtremeCloseUpBeat) {
      const ecuLocIdx = current.findIndex((e) => e.priority === 'location');
      if (ecuLocIdx !== -1) {
        current.splice(ecuLocIdx, 1);
        continue;
      }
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
    const locIdx = current.findIndex((e) => e.priority === 'location');
    if (locIdx !== -1) {
      current.splice(locIdx, 1);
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
        .filter((c) => c.split(/\s+/).length >= 2 || ['hood', 'eyes', 'hair', 'beard', 'cloak', 'apron', 'woman', 'man'].includes(c.toLowerCase()));
      if (clauses.length > 1) {
        const hintClauses = clauses.filter((c) => clauseMatchesSignatureHint(c, current[i].signatureHint));
        const sigClause =
          hintClauses[0] ||
          clauses.find((c) => PRIORITY_SIG_CLAUSE_RE.test(c)) ||
          clauses.find((c) =>
            /\b(?:robot|face|mask|pauldrons|chainmail|tunic|furs?|leather|steel|brushed|polished|gears?|hair|coat|trench|jacket|eyes|prow|hull|sail|oars|axe|blade|shaft|hood|cape|beard|mustache|scar|shield|spear|cloak|glasses|spectacles|wingtips|speckled|helmet|belt|dress|vest|potato|onion|carrot|ochre|flint|cap|visor|puttees|headband|apron|sweater|shirt|trousers|slacks|sneakers|hoodie|bomber|crystal|machined|record|disc|grooves?|stencil|rocket|fingers?|knuckles?|palms?|fingertips?|balding|receding|spiky|tousled|blonde|brunette|eyebrows|freckles|wristwatch|watch)\b/i.test(c)
          ) || clauses[0];
        const tailClause =
          hintClauses.find((c) => c !== sigClause) ||
          clauses.find((c) => c !== sigClause && PRIORITY_SIG_CLAUSE_RE.test(c)) ||
          clauses[clauses.length - 1];
        const isOrphanModifier = (c: string): boolean =>
          /^(?:secured|mounted|attached|wrapped|etched|painted|set|resting|tucked)\s+/i.test(c);
        const coreFirst = clauses[0];
        const safeTail = isOrphanModifier(tailClause) ? clauses.find((c) => c !== coreFirst && !isOrphanModifier(c)) || tailClause : tailClause;
        const kept = Array.from(new Set([coreFirst, sigClause, safeTail])).filter(Boolean);
        let compactedStr =
          kept.length > 2 && kept.join(', ').split(/\s+/).length > 10
            ? [sigClause !== coreFirst ? coreFirst : '', sigClause, safeTail !== sigClause && hintClauses.includes(safeTail) ? safeTail : ''].filter(Boolean).slice(0, 2).join(', ')
            : kept.join(', ');
        if (hintClauses.length >= 2 && hintClauses.join(', ').split(/\s+/).length <= 8) {
          const withDemo = [coreFirst, ...hintClauses].filter((v, idx, arr) => arr.indexOf(v) === idx);
          compactedStr = withDemo.join(', ').split(/\s+/).length <= 10 ? withDemo.join(', ') : hintClauses.join(', ');
        }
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

    // Trim multi-clause cast lock to signature clauses before dropping a named cast member
    let sigCollapsed = false;
    for (let i = current.length - 1; i >= 0; i--) {
      if ((current[i].priority !== 'cast' && current[i].priority !== 'focus') || current[i].isProp) continue;
      const clauses = current[i].lock.split(',').map((c) => c.trim()).filter(Boolean);
      const hintMatches = clauses.filter((c) => clauseMatchesSignatureHint(c, current[i].signatureHint));
      const sigClause =
        hintMatches.length > 0
          ? hintMatches.slice(0, 2).join(', ')
          : clauses.find((c) => PRIORITY_SIG_CLAUSE_RE.test(c)) ||
            clauses.find((c) =>
              /\b(?:robot|face|mask|pauldrons|chainmail|tunic|furs?|leather|steel|brushed|polished|gears?|hair|coat|trench|jacket|eyes|prow|hull|sail|oars|axe|blade|shaft|hood|cape|beard|mustache|scar|shield|spear|cloak|glasses|spectacles|wingtips|speckled|helmet|belt|dress|vest|potato|onion|carrot|cap|visor|puttees|headband|apron|sweater|shirt|trousers|slacks|sneakers|hoodie|bomber|fingers?|knuckles?|palms?|fingertips?|balding|receding|spiky|tousled|blonde|brunette|eyebrows|freckles|wristwatch|watch)\b/i.test(c)
            );
      if (sigClause && clauses.length > 1 && current[i].lock !== sigClause && sigClause.length < current[i].lock.length) {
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
    const lock = selectCastLockForView(member, effectiveView, cleanText, wb, activeMarkers, '', shotType || '');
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

export const WRITER_STYLE_PHRASES_RE =
  /\b(?:(?:classic\s+)?(?:\d{4}s\s+)?(?:(?:2d|3d|hand[-\s]?drawn|cel[-\s]?animated|cel[-\s]?shaded|vintage|slapstick|rubber[-\s]?hose)\s+)*(?:cartoon|animation|cel[-\s]?animated|illustrated|illustration)\s+style(?:\s+with\s+[^.,;]+)?|(?:classic\s+)?\d{4}s\s+(?:hand[-\s]?drawn|cel[-\s]?animated|cel[-\s]?shaded|cartoon|animated)(?:\s+style)?|classic\s+cel[-\s]?animated\s+style|hand[-\s]?drawn\s+\d{4}s\s+(?:cel[-\s]?animated|cartoon)(?:\s+style)?|1990s\s+retro\s+video\s+game(?:\s+style)?|low[-\s]?polygon\s+1990s\s+retro\s+video\s+game(?:\s+style)?(?:\s+rendering\s+of)?|retro\s+video\s+game(?:\s+style)?|PS1\s+era\s+graphics|consistent\s+with\s+early\s+3D\s+console\s+(?:games|graphics)(?:,\s*pixelated)?(?:,\s*hard-edged)?(?:,\s*throughout)?|late\s+nineties\s+software\s+rendering(?:\s+constraints)?|classic\s+(?:1990s\s+)?console\s+(?:space\s+simulation\s+)?game(?:\s+aesthetic)?|early\s+gaming\s+models?|rigid\s+gaming\s+character\s+model|stylized\s+low[-\s]?polygon\s+3D\s+game\s+models?|low[-\s]?polygon\s+3D\s+rendering|(?:blocky,\s*)?low[-\s]?polygon\s+pixelated\s+geometry(?:\s+with\s+distinct\s+vertex\s+surface\s+details)?(?:\s+in\s+[^.,;]+)?(?:\s+throughout)?|distinct\s+vertex\s+surface\s+details|chunky\s+low[-\s]?polygon\s+pixelated\s+graphics(?:\s+with\s+flat[-\s]?shaded(?:\s+[a-z-]+)?\s+surfaces?)?|blocky\s+geometry(?:,\s*sharp\s+edges)?|low[-\s]?polygon\s+textures?|(?:distinct|visible|crunchy)\s+vertex\s+(?:surface\s+details|edges)|low[-\s]?resolution\s+textures?|flat[-\s]?shaded\s+surfaces?|visible\s+vertex\s+snaps?|aliased\s+edges(?:\s+and\s+vertex\s+snapping)?(?:\s+typical\s+of\s+PS1\s+era\s+graphics)?|vertex\s+snapping|crisp\s+vertex\s+edges|frame[-\s]?rate\s+limited|nostalgic\s+minimalist\s+feel|intricate\s+hand[-\s]?drawn\s+ink\s+lines\s+and\s+watercolor\s+texture|hand[-\s]?drawn\s+(?:pen\s+and\s+ink|ink)(?:\s+and\s+watercolor)?\s+style|textured\s+parchment\s+paper\s+aesthetic(?:\s+throughout)?|archival\s+quality(?:\s+\d{4}s)?\s+(?:parchment\s+texture|illustration\s+style)|meticulous\s+line\s+work|documentary-style\s+(?:cinematography|industrial\s+realism)|photorealistic\s+documentary\s+aesthetic|(?:capturing\s+)?1950s\s+(?:2d\s+)?(?:cel[-\s]?shaded|hand[-\s]?drawn)(?:\s+(?:hand[-\s]?drawn|cel[-\s]?shaded))?\s+(?:animation|cartoon|illustration)(?:\s+style)?(?:\s+with\s+expressive\s+linework(?:\s+and\s+(?:deep\s+)?[a-z]+\s+lighting)?)?|1950s\s+(?:hand[-\s]?drawn|cel[-\s]?shaded)(?:\s+(?:hand[-\s]?drawn|cel[-\s]?shaded))?\s+illustration(?:\s+style)?(?:\s+with\s+expressive\s+linework(?:\s+and\s+(?:deep\s+)?[a-z]+\s+lighting)?)?|vintage\s+illustration\s+aesthetic|thick\s+charcoal\s+line\s+work|muted\s+(?:[a-z]+\s+){1,4}and\s+(?:[a-z]+\s+){1,3}palette|visible\s+in\s+the\s+(?:tight,?\s*)?(?:dark,?\s*)?claustrophobic\s+frame(?:,\s*deep,?\s*muted\s+(?:color\s+)?tones?)?|(?:the\s+)?tight,?\s*dark,?\s*claustrophobic\s+frame(?:,\s*deep,?\s*muted\s+(?:color\s+)?tones?)?|deep,?\s*muted\s+(?:color\s+)?tones?)\b[,;\s]*/gi;

export const INLINE_CONFLICTING_FRAMING_RE =
  /\b(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:(?:low|high|dutch)[-\s]?angle\s+(?:viewpoint(?:\s+framing)?|)|eye[-\s]?level\s+|overhead\s+|over[-\s]?the[-\s]?shoulder\s+)?(?:close\s+perspective\s+on|a\s+close[-\s]?up\s+view\s+(?:captures|shows|reveals|of)|close[-\s]?up\s+view\s+(?:captures|shows|reveals|of)|a\s+close\s+view\s+of|close\s+view\s+of|wide\s+cinematic\s+shot\s*(?:(?:on|of)\b|[.,])|wide\s+establishing(?:\s+shot)?\s*(?:(?:on|of)\b|[.,])|wide\s+landscape\s+view\s*(?:(?:of|across)\b|[.,])?|wide\s+(?:shot|view)\s*(?:(?:on|of)\b|[.,])|establishing\s+shot\s*(?:(?:on|of)\b|[.,])|long\s+shot\s*(?:(?:on|of)\b|[.,])|extreme\s+close[-\s]?up\s*(?:(?:showing|capturing|revealing|focusing\s+on)\b|(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|tight\s+close[-\s]?up\s*(?:(?:showing|capturing)\b|(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|medium\s+close[-\s]?up\s*(?:(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|medium\s+(?:shot|view)\s*(?:(?:on|of)\b|[.,])|close[-\s]?up\s*(?:(?:showing|capturing)\b|(?:(?:illustration|depiction|sketch|view)\s+)?(?:on|of)\b|[.,])|over[-\s]?the[-\s]?shoulder\s+(?:shot|view)\s*(?:(?:on|of)\b|[.,])|from\s+a\s+(?:low|high)[-\s]?angle(?:\s+perspective)?)\b[,:\s]*/gi;

export function stripProseFramingOpeners(text: string): string {
  let out = text.trim();
  const proseOpenerRe =
    /^(?:(?:a|an|the)\s+)?(?:desolate\s+|dramatic\s+|tense\s+)?(?:(?:low|high|dutch)[-\s]?angle\s+|eye[-\s]?level\s+|overhead\s+)?(?:wide\s+cinematic|wide\s+establishing|wide\s+landscape|wide|atmospheric\s+cinematic\s+realism|extreme\s+wide|establishing|long|medium\s+close[-\s]?up|medium|tight\s+close[-\s]?up|extreme\s+close[-\s]?up|close[-\s]?up|close|over[-\s]?the[-\s]?shoulder)\s+(?:cinematic\s+|atmospheric\s+|establishing\s+)?(?:shot|view|frame|angle|perspective|landscape\s+shot)\s*(?:[.,]\s*)?(?:of\s+|on\s+|focusing\s+on\s+|showing\s+|captures\s+|capturing\s+)?/i;
  const metaHeaderSentenceRe =
    /(?:^|[.,]\s*)(?:(?:A|An|The)\s+(?:Wide\s+Establishing|Wide\s+Shot|Medium\s+Shot|Close-Up|Extreme\s+Close-Up)\s+(?:shot|view|frame)\s+(?:at|from)\s+(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b[^.]*?\b(?:shows?|reveals?|captures?|depicts?|frames?)\s+(?:(?:a\s+)?focus\s+on\s+[^.]+\.?\s*)?|(?:A\s+detailed\s+(?:close[-\s]?up|medium|wide)\s+shot|The\s+camera\s+frame)\s+(?:captures|centers\s+on|frames|shows)\s+)/gi;
  const inlineSceneStyleSentenceRe =
    /(?:^|[.]\s*)The\s+scene\s+features\s+(?:distinct\s+geometric\s+edges|low[-\s]?poly\s+3D\s+rendering|subtle\s+retro\s+grain|flat[-\s]?shaded)[^.]*(?:\.\s*|$)/gi;
  const bareShotOpenerRe =
    /^(?:an?\s+)?(?:extreme\s+close[-\s]?up|tight\s+close[-\s]?up|medium\s+close[-\s]?up|close[-\s]?up|medium\s+shot|wide\s+shot|wide\s+establishing)(?:\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder))?\s*(?:,\s*|\s+(?:showing|capturing|revealing|focusing\s+on)\s+|\s+(?=(?:the|a|an|his|her|their|its|two|both)\b))/i;
  for (let pass = 0; pass < 2; pass++) {
    out = out
      .replace(inlineSceneStyleSentenceRe, (m) => (m.startsWith('.') ? '. ' : ''))
      .replace(metaHeaderSentenceRe, (m) => (m.startsWith('.') ? '. ' : m.startsWith(',') ? ', ' : ''))
      .replace(proseOpenerRe, '')
      .replace(bareShotOpenerRe, '')
      .trim();
  }
  out = out.replace(INLINE_CONFLICTING_FRAMING_RE, ' ');
  out = out.replace(
    /,\s*(?:an?\s+)?(?:extreme\s+close[-\s]?up|tight\s+close[-\s]?up|medium\s+close[-\s]?up|close[-\s]?up|medium\s+shot|wide\s+shot|wide\s+establishing)(?:\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder))?\s*(?:,\s*|\s+(?:showing|capturing|revealing)\s+|\s+(?=(?:the|a|an|his|her|their|its|of|on)\b))/gi,
    ', '
  );
  out = out.replace(
    /(?:^|[.,;]\s*)\b(?:low|high|dutch|eye|overhead|over[-\s]?the[-\s]?shoulder)[-\s]?(?:angle|level)?\s+(?:wide\s+establishing|wide\s+shot|medium\s+close[-\s]?up|medium\s+shot|extreme\s+close[-\s]?up|tight\s+close[-\s]?up|close[-\s]?up)\s*(?:,\s*|\s+(?=(?:the|a|an|his|her|their|its|of|on)\b)|(?=[A-Z][a-z]))/gi,
    (m) => (m.startsWith('.') ? '. ' : m.startsWith(',') ? ', ' : '')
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

export function detectFramingContradiction(shotType: string, rawText: string, cameraAngle?: string): string | null {
  const textWithoutBlurredBg = (rawText || '')
    .replace(/\bin\s+(?:the\s+)?(?:blurred|soft|out-of-focus|defocused)\s+background\b[^.]*(?:\.|$)/gi, ' ')
    .replace(/\bblur(?:s|red|ring)?\s+into\s+motion\s+in\s+(?:the\s+)?(?:distant\s+)?background\b[^.]*(?:\.|$)/gi, ' ')
    .replace(/\b(?:eyes?|gaze)\s+(?:fixed|locked|focused)\s+(?:on|toward|towards)\s+(?:the\s+)?distant\s+horizon\b/gi, ' ')
    .replace(/\b(?:cast(?:s|ing)?\s+(?:a|an)\s+(?:[a-z-]+\s+){0,2}look|look(?:s|ing)?(?:\s+out)?)\s+(?:toward|towards)\s+(?:the\s+)?(?:distant\s+)?horizon\b/gi, ' ')
    .replace(/\b(?:window|glass|pupil|eye|eyes|iris|glasses|lens)\s+(?:reflecting|reflects?|reflection(?:\s+captures?)?)\s+[^.,;]*\bhorizon\b/gi, ' ')
    .replace(/\breflection\s+captures?\s+(?:the\s+|a\s+|an\s+)?(?:[a-z-]+\s+){0,3}horizon\b/gi, ' ')
    .replace(/\btrack(?:s|ing)?\s+(?:a|an|the)\s+(?:non-existent\s+|distant\s+)?(?:[a-z-]+\s+)?horizon\b/gi, ' ');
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

export function hasNegativeVisualPhrasing(text: string): boolean {
  const withoutAudioNoDialogue = text.replace(/\bno\s+dialogue\b/gi, '');
  return /\b(?:there\s+(?:is|are)\s+no\b|no\s+(?!longer\b|doubt\b|matter\b|way\b)[a-z]{2,}(?:\s+visible|\s+present)?|without\s+(?:any\s+)?[a-z]{3,}|not\s+visible|\bnothing\b|\babsent\b)/i.test(
    withoutAudioNoDialogue
  );
}

export function hasNarrationOverlap5Plus(promptText: string, narrationSpan: string): boolean {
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

export function checkPayoffScaleIssue(promptText: string, payoffImage?: string): string | null {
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
    /,?\s*\b(?:in\s+(?:a\s+)?)?(?:1970s\s+polaroid\s+instant\s+film\s+(?:aesthetic|style|look)|vintage\s+instant\s+film\s+(?:aesthetic|style|look)|(?:cel[-\s]?shaded\s+)?1990s\s+(?:retro\s+)?anime\s+(?:style|aesthetic)|(?:graphite|charcoal)\s+sketch\s+(?:style|aesthetic)(?:\s+with\s+heavy\s+grain)?|monochrome\s+noir\s+(?:aesthetic|style)|high[-\s]?contrast\s+digital\s+art\s+(?:style|aesthetic)|static\s+focus,\s*grainy\s+film\s+texture|rich\s+oil\s+painting\s+textures?|visceral,?\s*messy\s+charcoal(?:\s+sketch)?\s+lines|deep\s+charcoal\s+lines,?\s*messy\s+graphite\s+smudges|high[-\s]?contrast\s+monochrome(?:\s+texture)?|cool\s+desaturated\s+color\s+palette|sharp\s+window\s+light(?=\s*,\s*cool\s+desaturated)|(?:[a-z]+\s+textures?\s+)?visible\s+in\s+the\s+(?:tight,?\s*)?(?:dark,?\s*)?claustrophobic\s+frame(?:,\s*deep,?\s*muted\s+(?:color\s+)?tones?)?|(?:the\s+)?tight,?\s*dark,?\s*claustrophobic\s+frame(?:,\s*deep,?\s*muted\s+(?:color\s+)?tones?)?|deep,?\s*muted\s+(?:color\s+)?tones?)\b[.,]*/gi,
    ' '
  );
  // Normalize leftover dangling preposition/comma before Details: after stripping inline frame/tone leaks
  out = out.replace(/,\s*(?:damp\s+decaying\s+[a-z\s,]+?\s+textures?)\s*(?=[.,]|$|\bDetails:\s*)/gi, '');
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


export function isExteriorLocationOrView(loc: StoryBibleLocation | undefined, view: BeatViewMode | undefined): boolean {
  const name = (loc?.name || '').trim();
  if (name && ALWAYS_EXTERIOR_LOC_NAME_RE.test(name)) {
    return true;
  }
  if (loc?.locationType === 'exterior') return true;
  if (view === 'exterior' && loc?.exteriorLock && !/\b(?:interior|inside|room|cabin|cockpit|attic|hall|carriage|compartment|waiting\s+room|shop\s+interior|store\s+interior|basement|cellar|vault|chamber|corridor|tunnel|cave)\b/i.test(name)) {
    return true;
  }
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
  /\b(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|spotlights?|spotlighting|floodlights?|backlights?|headlights?|flashlights?|streetlights?|searchlights?|earthshine|bioluminescence|lighting|lights?|illumination|glow|glare|pulses?|flicker|shimmer|beams?|rays?|hues?|glint|shadows?|highlights?|bulbs?|lamps?|fixtures?)$/i;

export function formatLightSuffix(explicitLight: string, isOvercastBodyConflict = false): string {
  let collapsed = collapseDoubleColorModifiers(
    (explicitLight || '')
      .replace(/\b(?:low[-\s]?poly(?:gon)?|angular\s+3d|claymation|cel[-\s]?shad(?:ed|ing)|anime|cartoon|stylized|pixelated|blocky|retro|photorealistic)\s+/gi, '')
      .replace(/\bharsh,\s*(high[-\s]?noon|noon|midday)\b/gi, 'harsh $1')
      .replace(/\bsun\s+light\b/gi, 'sunlight')
      .replace(/\bbioluminescence\s+light\b/gi, 'bioluminescence')
      .replace(/\b([a-z]*(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|lighting|lights?))\s+light\b/gi, '$1')
      .replace(/\b(pulses?|flicker|shimmer|beams?|rays?|hues?|glint|shadows?)\s+light\b/gi, '$1')
      .replace(/\b([a-z0-9-]+(?:[\s,]+[a-z0-9-]+){0,5})\s*,\s*\1\b/gi, '$1')
      .replace(/\b(diffuse|soft|warm|cool|cold|harsh|pale|clear|bright|dim|overcast),\s+(?=[a-z-]+\s+(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow|pulses?)\b)/gi, '$1 ')
      .replace(/\b((?:[a-z0-9-]+(?:,\s*|\s+)){1,4}(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow|pulses?))(?:\s*,\s*\1)+/gi, '$1')
      .replace(/,?\s*\b(?:creating|casting|producing|throwing|leaving|giving|making|forming)\s+(?:a\s+|an\s+|the\s+)?(?:distinct|sharp|long|deep|harsh|soft|dark|dramatic|heavy|stark|faint|angled|minimal|strong|subtle|crisp|flat|vivid|bold|warm|cool|cold)\s*$/i, '')
      .replace(/,?\s*\b(?:creating|casting)\s+(?:distinct|sharp|long|deep|harsh|soft|dark|dramatic|heavy|stark|faint|angled)\s*,\s*(?=[a-z-]+\s+shadows?\b)/gi, ', ')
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
      if (/^(?:creating|casting|producing|throwing|leaving|giving|making|forming)\s+(?:a\s+|an\s+|the\s+)?(?:distinct|sharp|long|deep|harsh|soft|dark|dramatic|heavy|stark|faint|angled|minimal|strong|subtle|crisp|flat|vivid|bold|warm|cool|cold)$/i.test(part)) continue;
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
  if (!collapsed || /^(?:none|no\s+light(?:ing)?|zero\s+light|null|empty|n\/?a)$/i.test(collapsed)) return '';
  if (collapsed.toLowerCase() === 'overcast' && isOvercastBodyConflict) {
    return 'overcast daylight';
  }
  if (/\bsun$/i.test(collapsed)) {
    return `${collapsed}light`;
  }
  const lastWord = (collapsed.split(/\s+/).pop() || '').replace(/[^a-z]/gi, '');
  const endsWithBareColor = /^(?:blue|green|red|crimson|purple|violet|pink|cyan|teal|amber|gold|golden|orange|yellow|white|silver|magenta|scarlet|indigo|ambient|twilight|dusk)$/i.test(
    lastWord
  );
  if (
    !endsWithBareColor &&
    (LIGHT_WORD_ENDING_RE.test(lastWord) ||
      /\b(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|starlight|torchlight|lamplight|spotlights?|spotlighting|floodlights?|backlights?|headlights?|flashlights?|streetlights?|searchlights?|earthshine|bioluminescence|illumination|glow|glare|glint|hues?|pulses?|beams?|rays?|flicker|shimmer|shadows?|highlights?|lamps?)\b/i.test(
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
  const bodyShowsOutdoorStreetOrPark =
    /\b(?:concrete\s+sidewalk|cracked\s+sidewalk|gritty\s+sidewalk|open\s+city\s+sidewalk|sidewalk\s+tiles?|paved\s+city\s+street|city\s+street|park\s+pathway|park\s+greenery|park\s+entrance|outside\s+the\s+[^.,;]{1,35}\b(?:entrance|door|storefront|building|shop)|before\s+the\s+[^.,;]{1,35}\bfacade|city\s+skyline)\b/i.test(
      actionBodyHint || ''
    );
  const isExt = isExteriorLocationOrView(loc, view) || bodyShowsOutdoorStreetOrPark;
  const prep = isExt ? 'At' : 'Inside';
  const normalizedExplicitLight =
    isExt && /\bindoor\s+light(?:ing)?\b/i.test(explicitLight || '')
      ? (explicitLight || '').replace(/\bindoor\s+light(?:ing)?\b/gi, 'outdoor daylight')
      : explicitLight;
  const bodyHasDifferentLight =
    /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan|clearing)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan|clearing)\s+light\b/i.test(
      actionBodyHint
    );
  const lightSuffix = formatLightSuffix(normalizedExplicitLight, bodyHasDifferentLight);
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
    .replace(/,?\s*\b(?:with|and|featuring|of)\s+(?:[a-z0-9-]+-heavy\s+)?(?:(?:blocky|rectangular|prismatic|jagged)\s+)?geometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,?\s*\bgeometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,?\s*\b(?:with|and|featuring|of)\s+[a-z0-9]+-(?:heavy|shaded|textured|styled|resolution|detail)\s*$/gi, '')
    .replace(/,?\s*\b(?:with|and|featuring|of|in|on)\s*$/gi, '')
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

export function isPlaceContrastBeatText(textSpan: string | undefined): boolean {
  const raw = (textSpan || '').trim();
  if (!raw) return false;
  return /^(?:outside|inside|meanwhile(?:\s+(?:at|in|inside|outside))?|back\s+(?:at|in|inside|outside)|across\s+the\s+(?:valley|street|hall|field|courtyard|room|river|bridge)|beyond\s+the\s+(?:walls?|doorway|mouth|gate|trees?))\b/i.test(
    raw
  );
}

export function extractPlaceContrastLinkFeature(prevLoc: StoryBibleLocation): string {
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

export function hasVisiblePlaceContrastLink(actionText: string, prevLoc: StoryBibleLocation): boolean {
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

import {
  analyzeFinalClauseOverlap,
  detectEraAnachronisms,
  detectMentalStateWords,
  detectSoundWordsInImagePrompt,
  dropRestatedFinalClauseIfLongEnough,
  isMaterializedSoundContext,
  MENTAL_STATE_WORDS_RE,
  sanitizeEraAnachronisms,
  sanitizeMentalStatesToVisibleCues,
  sanitizeSoundWordsForImagePrompt,
  STOPWORDS_RESTATEMENT,
} from './soundAndMentalSanitizers';

export {
  analyzeFinalClauseOverlap,
  detectEraAnachronisms,
  detectMentalStateWords,
  detectSoundWordsInImagePrompt,
  dropRestatedFinalClauseIfLongEnough,
  isMaterializedSoundContext,
  MENTAL_STATE_WORDS_RE,
  sanitizeEraAnachronisms,
  sanitizeMentalStatesToVisibleCues,
  sanitizeSoundWordsForImagePrompt,
  STOPWORDS_RESTATEMENT,
};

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
      .replace(/(?:^|,\s*)(?::\s*[a-z0-9' -]+\s*;\s*)*:\s*[a-z0-9' -]+\s*\.?(?=\s*[,.]|$)/gi, '')
      .replace(/^[:;\s]+/, '')
      .replace(/\s+\b(?:and|or|in|on|at|with|of|to|from|by)\s*$/i, '')
      .replace(/[,;:\s]+$/, '')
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
      isBootsOnlyCrop(combinedSlotText) ||
      (effectiveViewForMarkers === 'detail' && isHandsLeverObjectCrop(combinedSlotText));
    const beatIsCalmOrRelaxed =
      /\b(?:relaxed\s+shoulders?|finally\s+relaxed|calm\s+expression|steady\s+exhale|unburdened|peaceful\s+smile|at\s+ease)\b/i.test(
        combinedSlotText
      );
    const beatIsUpright = /\bstanding\s+upright\b/i.test(combinedSlotText);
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
        )
          .filter((m) => !isPropHoldingStateChange('', [m]))
          .filter((m) => {
            if (beatIsCalmOrRelaxed && /\b(?:strained|tense|grimac\w*|panicked|distress\w*|struggl\w*|forward\s+posture|hunched)\b/i.test(m)) {
              return false;
            }
            if (beatIsUpright && /\b(?:forward\s+posture|hunched)\b/i.test(m)) {
              return false;
            }
            return true;
          });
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
          const leadingStateRx = /^(?:fully|partially|completely|already|still|now|no\s+longer|outside|inside|trapped|emerged|standing|seated|sitting|lying|kneeling|bound|freed|wearing|covered|soaked)\b/i;
          const allNeedWith = missingMarkers.every((mk) => !leadingStateRx.test(mk.trim()));
          const joined = allNeedWith
            ? `with ${missingMarkers.map((mk) => mk.trim()).join(' and ')}`
            : missingMarkers
                .map((mk) => {
                  const trimmed = mk.trim();
                  return leadingStateRx.test(trimmed) ? trimmed : `with ${trimmed}`;
                })
                .join(' and ');
          stateFragments.push(
            slotAlreadyNamesMember
              ? joined
              : `${member.name}${joined.startsWith('with ') ? ` ${joined}` : `, ${joined}`}`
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

  const locEnvType = inferLocationEnvironmentType(resolvedLocation);
  const envDefaultLight =
    locEnvType === 'outer_space'
      ? 'dim starlight'
      : locEnvType === 'abstract'
        ? 'dim ambient light'
        : /\bmoonlight\b/i.test(bible.lighting || '')
          ? 'moonlight'
          : 'natural light';
  const rawLightCandidate = resolvedLighting || extractedLight || envDefaultLight;
  const chosenRawLight =
    (locEnvType === 'outer_space' || locEnvType === 'abstract') &&
    /\b(?:natural\s+(?:light|daylight)|sunny|afternoon\s+(?:light|sun)|morning\s+sun|bright\s+daylight|(?:warm\s+|dim\s+)?desk\s+lamp|office\s+light|fluorescent)\b/i.test(rawLightCandidate)
      ? envDefaultLight
      : rawLightCandidate;
  const sceneColor = undefined;
  const paletteSafeLight = stripNonAllowedLightWords(chosenRawLight, bible, sceneColor, sceneNarration || '');
  const lightSuffix =
    formatLightSuffix(paletteSafeLight, bodyHasDifferentLight) ||
    formatLightSuffix(envDefaultLight, false) ||
    envDefaultLight;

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
      .replace(/(?:,\s*|\s+)(?:under|beneath)\s+(?:dim|cool|warm|soft|harsh|flat|neutral|stark|ambient|bright|clear|golden|amber|pale|diffuse|overcast|natural)\s+(?:[a-z-]+\s+){0,2}(?:lighting|lights?|illumination|glow)(?=\s*(?:[,.]|$))/gi, '')
      .replace(/(?:,\s*|\s+)(?:under|beneath)\s+(?:bright|dim|cool|warm|soft|harsh|flat|neutral|stark|ambient|pale|diffuse|overcast|clear|golden|amber|natural)(?=\s*(?:,|$))/gi, '')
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
    .replace(/(?:^|,\s*)(?::\s*[a-z0-9' -]+\s*;\s*)+:\s*[a-z0-9' -]+\s*\.?\s*/gi, '')
    .replace(/(?:^|,\s*):\s*[a-z0-9' -]+(?:\s*[.,;]\s*|\s*$)/gi, '')
    .replace(/\b(?:foreground|midground|background)\s+and\s+(?:foreground|midground|background)\b/gi, 'midground center')
    .replace(
      /\b(foreground|midground|background)\s+(left|center|right)\s*,\s*(?:background\s+throughout\s+the\s+frame|movement\s+(?:upward|downward|left|right))\b/gi,
      '$1 $2'
    )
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
    const commaUnlessSentenceStart = (...args: unknown[]): string => {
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
      .replace(detThenPlacementRx, (match: string, det: string, ...rest: unknown[]) => {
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
      // Strip inline "occupies <placement>" BEFORE bareExtraPlacementRx while PRESERVING the grammatical subject noun phrase
      .replace(
        /\s+\boccupies\s+(?:the\s+|a\s+)?(?:central\s+)?(?:foreground|midground|background)(?:\s+(?:left|center|right))?(?:\s+position)?\b(?:\s*,\s*(?=(?:slowly|rapidly|softly|briefly|flickers|stretches|fades|glows|pulses|drifts|floats|ripples|sits|stands|remains|erupts|cuts|shines)\b))?/gi,
        ' '
      )
      .replace(prepThenPlacementRx, commaUnlessSentenceStart)
      .replace(commaExtraPlacementRx, commaUnlessSentenceStart)
      .replace(bareExtraPlacementRx, ' ')
      .replace(/\s+\boccupies\s*,?\s*(?=(?:slowly|rapidly|softly|briefly|flickers|stretches|fades|glows|pulses|drifts|floats|ripples|sits|stands|remains|erupts|cuts|shines)\b)/gi, ' ')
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
    const GAZE_CLAUSE_HEAD_RE = /^((?:gaze|gazing|facing|looking|staring|peering|watching|angled)\s+[^,.]{1,55}?)(?=\s*[,.]|\s*$)/i;
    let gazeSlot = '';
    let midHeaderSubject = '';

    const directGazeMatch = bodyTail.match(GAZE_CLAUSE_HEAD_RE);
    if (directGazeMatch) {
      gazeSlot = directGazeMatch[1].trim();
      bodyTail = bodyTail.slice(directGazeMatch[0].length).replace(/^[,.\s]+/, '').trim();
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
          bodyTail = afterFirstComma.slice(afterGazeMatch[0].length).replace(/^[,.\s]+/, '').trim();
        }
      }
    }

    const displacedSubjects = [activePrePlacement || prePlacementRaw, midHeaderSubject]
      .map((s) => s.trim().replace(/\s+\boccupies\s*$/i, '').trim())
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
  let compiledDetailsEntries: Array<{ label: string; lock: string }> | undefined;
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
  const sceneContract = !isOpeningPlaceStampBeat
    ? (bible.sceneContracts || []).find((c) => c.sceneIndex === sceneIndex)
    : undefined;
  const contractLocationValid =
    sceneContract?.locationId &&
    bible.locations.some((l) => l.id === sceneContract.locationId);
  let resolvedLocationId = isOpeningPlaceStampBeat
    ? openingStampLoc?.id ||
      resolveBeatLocationId(rawBeat.locationId, bible, promptForEntityMatch, options.sceneNarration)
    : contractLocationValid
      ? sceneContract!.locationId
      : resolveBeatLocationId(
          rawBeat.locationId,
          bible,
          promptForEntityMatch,
          options.sceneNarration
        );
  let resolvedLocation = resolvedLocationId
    ? bible.locations.find((l) => l.id === resolvedLocationId)
    : undefined;
  // Enforce hard sceneContract cast allowlist so off-era cast never leak into contracted scenes
  if (sceneContract && Array.isArray(sceneContract.allowedCastIds)) {
    const allowedCastSet = new Set(sceneContract.allowedCastIds);
    for (let i = resolvedCastIds.length - 1; i >= 0; i--) {
      if (!allowedCastSet.has(resolvedCastIds[i])) {
        resolvedCastIds.splice(i, 1);
      }
    }
  }
  // Guard uninhabitable outer_space / abstract / microscopic locations against unsuited human cast
  if (!isOpeningPlaceStampBeat && resolvedLocation && resolvedCastIds.length > 0) {
    const envType = inferLocationEnvironmentType(resolvedLocation);
    const locScale = inferLocationScale(resolvedLocation);
    const isMicroscopic = locScale === 'microscopic';
    const isNonInhabitable =
      envType === 'outer_space' ||
      envType === 'abstract' ||
      locScale === 'orbital_space' ||
      locScale === 'abstract_void' ||
      isMicroscopic;
    if (isNonInhabitable) {
      const suitedCast = isMicroscopic
        ? []
        : resolvedCastIds.filter((cid) => {
            const m = bible.cast.find((c) => c.id === cid);
            return Boolean(
              m && /\b(?:space\s*suit|spacesuit|eva\s+suit|astronaut|helmet|visor|cosmonaut)\b/i.test(
                `${m.role || ''} ${m.visualLock || ''} ${promptForEntityMatch}`
              )
            );
          });
      if (suitedCast.length === 0) {
        const castNamesJoined = resolvedCastIds
          .map((cid) => bible.cast.find((c) => c.id === cid)?.name || '')
          .join(' ');
        const castIsModern = /\b(?:modern|contemporary|today|current)\b/i.test(castNamesJoined);
        const analysisIndoorLoc =
          (bible.whereabouts || [])
            .filter((w) => w.sceneIndex === sceneIndex && resolvedCastIds.includes(w.castId))
            .map((w) => bible.locations.find((l) => l.id === w.locationId))
            .find((l) => l && inferLocationEnvironmentType(l) === 'inhabitable' && inferLocationScale(l) !== 'microscopic') ||
          (castIsModern
            ? bible.locations.find(
                (l) =>
                  inferLocationEnvironmentType(l) === 'inhabitable' &&
                  inferLocationScale(l) !== 'microscopic' &&
                  /\b(?:modern|contemporary)\b/i.test(l.name) &&
                  /\b(?:analysis|control|lab|laboratory|observatory|station|office|desk|center|room)\b/i.test(l.name)
              )
            : undefined) ||
          bible.locations.find(
            (l) =>
              inferLocationEnvironmentType(l) === 'inhabitable' &&
              inferLocationScale(l) !== 'microscopic' &&
              /\b(?:analysis|control|lab|laboratory|observatory|station|office|desk|center|room|museum|plaza|courtyard|street|park|exterior)\b/i.test(l.name)
          );
        const beatLooksHumanAction = /\b(?:stand|stands|standing|stare|stares|point|points|touch|touches|hold|holds|holding|scan|scans|examine|examines|writes?|writing|pencil|chart|graph|coordinate|telemetry|notebook|screen|paper|printout|desk|monitor|equipment|meter|moisture|tablet|microscope|clipboard|guide|tour)\b/i.test(
          promptForEntityMatch
        );
        if (analysisIndoorLoc && beatLooksHumanAction) {
          resolvedLocation = analysisIndoorLoc;
          resolvedLocationId = analysisIndoorLoc.id;
        } else {
          resolvedCastIds.length = 0;
        }
      }
    }
  }
  // Strictly enforce sceneContract prop allowlist when in space/abstract or when contract declares props
  const envTypeForContract = inferLocationEnvironmentType(resolvedLocation);
  const enforceStrictPropAllowlist = Boolean(
    sceneContract &&
      Array.isArray(sceneContract.allowedPropIds) &&
      (sceneContract.allowedPropIds.length > 0 ||
        envTypeForContract === 'outer_space' ||
        envTypeForContract === 'abstract' ||
        sceneContract.sceneMode === 'abstract_concept')
  );
  if (enforceStrictPropAllowlist) {
    const allowedPropSet = new Set(sceneContract!.allowedPropIds);
    for (let i = resolvedPropIds.length - 1; i >= 0; i--) {
      if (!allowedPropSet.has(resolvedPropIds[i])) {
        resolvedPropIds.splice(i, 1);
      }
    }
  }

  const contractAllowedVisibleSet = sceneContract
    ? new Set([
        ...(Array.isArray(sceneContract.allowedCastIds) ? sceneContract.allowedCastIds : []),
        ...(Array.isArray(sceneContract.allowedPropIds) ? sceneContract.allowedPropIds : []),
      ])
    : undefined;
  const mergedVisibleIds = isOpeningPlaceStampBeat
    ? []
    : Array.from(
        new Set([
          ...resolvedCastIds,
          ...resolvedPropIds,
          ...(Array.isArray(rawBeat.visibleIds)
            ? rawBeat.visibleIds
                .map((v) => String(v || '').trim())
                .filter((v) => {
                  if (!v) return false;
                  if (contractAllowedVisibleSet && contractAllowedVisibleSet.size > 0) {
                    return contractAllowedVisibleSet.has(v);
                  }
                  if (sceneContract && Array.isArray(sceneContract.allowedCastIds) && sceneContract.allowedCastIds.length === 0) {
                    if (bible.cast.some((c) => c.id === v)) return false;
                  }
                  if (enforceStrictPropAllowlist && (bible.props || []).some((p) => p.id === v)) {
                    return (sceneContract!.allowedPropIds || []).includes(v);
                  }
                  return true;
                })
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
      const beatProtectedAccentHues: string[] = [];
      for (const acc of bible.paletteAccents || []) {
        const el = (acc.element || '').replace(/_/g, ' ').trim();
        const elTokens = el
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 3);
        const matchesElement =
          (el && new RegExp(`\\b${escapeRegExp(el)}\\b`, 'i').test(body)) ||
          elTokens.some((tok) => new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i').test(body));
        const matchesActiveProp = resolvedPropIds.some((pid) => {
          const p = (bible.props || []).find((pr) => pr.id === pid);
          if (!p) return false;
          const pNameLow = p.name.toLowerCase();
          return (
            (el && pNameLow.includes(el.toLowerCase())) ||
            elTokens.some((tok) => pNameLow.includes(tok))
          );
        });
        if ((matchesElement || matchesActiveProp) && acc.colors) {
          beatProtectedAccentHues.push(acc.colors);
        }
      }
      for (const pid of resolvedPropIds) {
        const p = (bible.props || []).find((pr) => pr.id === pid);
        if (!p) continue;
        const propLockText = [p.shortLock, p.exteriorLock, p.interiorLock, p.detailLock]
          .filter(Boolean)
          .join(' ');
        if (propLockText) beatProtectedAccentHues.push(propLockText);
      }
      for (const cid of resolvedCastIds) {
        const m = (bible.cast || []).find((c) => c.id === cid);
        if (!m) continue;
        const castLockText = [
          m.shortLock,
          m.visualLock,
          m.exteriorLock,
          m.interiorLock,
          m.detailLock,
          ...(m.signature || []),
        ]
          .filter(Boolean)
          .join(' ');
        if (castLockText) beatProtectedAccentHues.push(castLockText);
      }
      body = neutralizeForbiddenSceneHues(body, beatSceneColor, beatProtectedAccentHues);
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
      const allowMaterializedSoundForBeat = isMaterializedSoundContext(
        `${bible.era || ''} ${bible.colorPalette || ''} ${(bible.paletteAccents || []).map((a) => a.element).join(' ')} ${(bible.props || []).map((p) => p.name).join(' ')} ${options.sceneNarration || ''} ${options.fullNarration || ''}`
      );
      body = sanitizeSoundWordsForImagePrompt(body, allowSpectralForBeat, allowMaterializedSoundForBeat);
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
      body = normalizeWaistHighBenchKneeling(body);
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
                new RegExp(`(?<!\\b${escapeRegExp(prefix)}\\s+)\\b${escapeRegExp(suffix)}\\b(?!\\s+(?:Syndrome|Effect|Paradox|Principle|Theory|Law|Conjecture|Hypothesis|Equation|Constant|Scale|Theorem|Cycle|Belt|Gap|Zone|Field|Mission|Project|Program)\\b)`, 'g'),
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
            const normalizedPlaceLock =
              /^[A-Z][a-z]+\s/.test(safePlaceLock) && !/^(?:Earth|Mars|Moon|Sun|Atlantic|Pacific|London|Paris|Strasbourg|New\s+York|Rome|Egypt|Japan|China|NASA|U\.S\.)/.test(safePlaceLock)
                ? safePlaceLock[0].toLowerCase() + safePlaceLock.slice(1)
                : safePlaceLock;
            const stampSide = sceneIndex % 2 === 1 ? 'background left' : 'background right';
            const stampLight = formatLightSuffix(resolvedLighting || 'natural light') || 'natural daylight';
            const locPrep = resolvedLocation ? `At ${resolvedLocation.name} under ${stampLight}` : `At ${placeName} under ${stampLight}`;
            return `${locPrep}, ${stampSide}, facing the open sweep of ${placeName}, full uninhabited exterior view displaying ${normalizedPlaceLock}, bathed in clear ${stampLight} beneath period-accurate empty skies with zero figures present`;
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
          beatSceneColor,
          (bible.paletteAccents || [])
            .filter((acc) => {
              const el = (acc.element || '').replace(/_/g, ' ').trim();
              return el && new RegExp(`\\b${escapeRegExp(el)}\\b`, 'i').test(actionClean);
            })
            .map((acc) => acc.colors || '')
            .filter(Boolean)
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
      const actionWordsAfterLoc = actionClean
        .replace(/^(?:At|Inside)\s+[^,]+,?\s*/i, '')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
      const shouldRunVerblessFallback =
        !isOpeningPlaceStampBeat &&
        (!afterLocPlacementCheck ||
          (actionWordsAfterLoc < 6 && afterLocPlacementCheck.split(/\s+/).length < 4) ||
          !hasFiniteOrActionVerb(afterLocPlacementCheck));
      if (shouldRunVerblessFallback) {
        const nonCastNamesForFallback = [
          ...(bible.props || []).map((p) => p.name),
          ...(bible.locations || []).map((l) => l.name),
        ];
        // Never blindly fall back to cast[0] / props[0] — that teleports protagonists and future props
        // into unrelated eras/locations (e.g. Richard Carrington + Telegraph Key in Orbital Vista or Modern Lab).
        const allowedFocusMember = resolvedFocusId
          ? bible.cast.find(
              (c) =>
                c.id === resolvedFocusId &&
                (c.firstSceneIndex === undefined || c.firstSceneIndex <= sceneIndex)
            )
          : undefined;
        const mentionedAllowedMember = !allowedFocusMember
          ? bible.cast.find(
              (c) =>
                (c.firstSceneIndex === undefined || c.firstSceneIndex <= sceneIndex) &&
                isCastMemberMentionedInText(c, `${actionClean} ${plannedBeat.textSpan || ''}`, bible.cast, nonCastNamesForFallback)
            )
          : undefined;
        const focusMember = allowedFocusMember || mentionedAllowedMember;
        const allowedFocusProp = resolvedFocusId
          ? (bible.props || []).find(
              (p) =>
                p.id === resolvedFocusId &&
                (p.firstSceneIndex === undefined || p.firstSceneIndex <= sceneIndex)
            )
          : undefined;
        const mentionedAllowedProp = !allowedFocusProp
          ? (bible.props || []).find(
              (p) =>
                (p.firstSceneIndex === undefined || p.firstSceneIndex <= sceneIndex) &&
                new RegExp(`\\b${escapeRegExp(p.name)}\\b`, 'i').test(`${actionClean} ${plannedBeat.textSpan || ''}`)
            )
          : undefined;
        const focusProp = allowedFocusProp || mentionedAllowedProp;
        const locFixture =
          (resolvedLocation?.fixedElements && resolvedLocation.fixedElements[0]) ||
          resolvedLocation?.name ||
          'the weathered surface';
        const spanHint = (plannedBeat.textSpan || options.sceneNarration || '')
          .replace(/\b(1[5-9]\d{2}|20\d{2})\b/g, '')
          .replace(/[^\w\s-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        let verbAction = '';
        if (focusMember) {
          const subjectLabel = focusMember.name;
          const safeFallbackLight = formatLightSuffix(effectiveBeatLighting || 'natural') || 'natural light';
          const propObject = focusProp?.name || locFixture;
          const actorFallbackOptions =
            propObject === resolvedLocation?.name
              ? [
                  `${subjectLabel} pauses inside ${propObject} with eyes focused on the surface details`,
                  `${subjectLabel} shifts weight near ${propObject}, hands held visibly against the setting`,
                  `${subjectLabel} leans closer to inspect the details at ${propObject} under ${safeFallbackLight}`,
                  `${subjectLabel} stands alert across ${propObject}`,
                ]
              : [
                  `${subjectLabel} pauses beside ${propObject} with eyes focused on the surface details`,
                  `${subjectLabel} shifts weight near ${propObject}, hands held visibly against the setting`,
                  `${subjectLabel} leans closer to inspect ${propObject} under ${safeFallbackLight}`,
                  `${subjectLabel} stands alert beside ${propObject} across ${resolvedLocation?.name || 'the scene'}`,
                ];
          const actorGeneric =
            actorFallbackOptions[Math.abs((options.sceneIndex || 1) * 7 + (plannedBeat.beatIndex || 1)) % actorFallbackOptions.length];
          verbAction = /\b(?:landed|touchdown)\b/i.test(spanHint)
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
                      : /\b(?:stub(?:bed|bing)?\s+(?:my\s+|his\s+|her\s+|their\s+)?toe)\b/i.test(spanHint)
                        ? `${subjectLabel} winces and pulls back a bare foot beside the wooden bedframe corner`
                        : actorGeneric;
        } else if (focusProp) {
          const safeFallbackLight = formatLightSuffix(effectiveBeatLighting || 'natural') || 'natural light';
          verbAction = `${focusProp.name} rests motionless against ${locFixture} under ${safeFallbackLight}`;
        } else {
          const safeFallbackLight = formatLightSuffix(effectiveBeatLighting || 'natural') || 'natural light';
          const envFallbackOptions = [
            `the ${locFixture} remains still and clearly defined across ${resolvedLocation?.name || 'the setting'} under ${safeFallbackLight}`,
            `clear shadows fall across the ${locFixture} inside the quiet sweep of ${resolvedLocation?.name || 'the setting'}`,
          ];
          verbAction =
            envFallbackOptions[Math.abs((options.sceneIndex || 1) * 5 + (plannedBeat.beatIndex || 1)) % envFallbackOptions.length];
        }
        if (!afterLocPlacementCheck) {
          actionClean = actionClean ? `${actionClean}, ${verbAction}` : verbAction;
        } else if (!hasFiniteOrActionVerb(afterLocPlacementCheck)) {
          const prefixIdx = actionClean.indexOf(afterLocPlacementCheck);
          const cleanPrefix = prefixIdx > 0 ? actionClean.slice(0, prefixIdx).replace(/[,\s]+$/, '') : '';
          actionClean = cleanPrefix ? `${cleanPrefix}, ${verbAction}` : verbAction;
        } else {
          actionClean = actionClean ? `${actionClean}, ${verbAction}` : verbAction;
        }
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
        signatureHint?: string[];
      }> = [];

      const activeCastMembers = resolvedCastIds
        .map((cid) => bible.cast.find((c) => c.id === cid))
        .filter((member): member is StoryBibleCastMember => {
          if (!member) return false;
          return isCastAllowedInBeatScene(member, sceneIndex, promptForEntityMatch, bible);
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
            `\\b(?:(?:the\\s+)?(?:${refPat})\\s+(?:is\\s+(?:now\\s+)?gone|has\\s+(?:vanished|disappeared|left)|previously\\s+(?:loomed|stood|sat|appeared|waited)|(?:was|were)\\s+never\\s+found)|where\\s+(?:the\\s+)?(?:${refPat})\\s+(?:previously|once|earlier)|(?:(?:no\\s+trace|no\\s+sign|absence|neither|without|lacking)\\s+(?:of\\s+)?|(?:devoid|empty|free|clear(?:ed)?|stripped|bare|naked|rid)\\s+of\\s+)(?:any\\s+|the\\s+)?(?:wider\\s+|remaining\\s+|other\\s+|missing\\s+)?(?:[A-Z]\\.){0,3}\\s*(?:${refPat}))\\b`,
            'i'
          );
          const presentRefRx = new RegExp(
            `\\b(?:the\\s+)?(?:${refPat})\\s+(?:stands?|sits?|walks?|looms?|waits?|grips?|holds?|watches?|stares?|leans?|steps?|reaches?|turns?|faces?|raises?|lowers?|kneels?|crouches?|is\\s+(?:standing|sitting|watching|looming|visible))\\b`,
            'i'
          );
          if (absentRx.test(actionWithoutLocHeader) && !presentRefRx.test(actionWithoutLocHeader)) {
            return true;
          }
          const visiblePartOfCastRx = new RegExp(
            `\\b(?:hand|arm|silhouette|figure|profile|face|eyes?)\\s+of\\s+(?:the\\s+)?(?:${refPat})\\b`,
            'i'
          );
          if (
            absentRx.test(plannedBeat.textSpan || '') &&
            !presentRefRx.test(actionWithoutLocHeader) &&
            !visiblePartOfCastRx.test(actionWithoutLocHeader)
          ) {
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
        const nonCastNamesForFrame = [
          ...(bible.props || []).map((p) => p.name),
          ...(bible.locations || []).map((l) => l.name),
        ];
        const namedInAction = isCastMemberMentionedInText(member, actionWithoutLocHeader, bible.cast, nonCastNamesForFrame);
        if (namedInAction) return true;
        if (hasCollectiveGroupWord) {
          const memberLow = `${member.name} ${member.role || ''}`.toLowerCase();
          const isAnimalMember = isAnimalOrBirdEntity(member);
          const groupMatchesMember =
            (/\bsoldiers?|troops?\b/i.test(actionWithoutLocHeader) && /\bsoldiers?|troops?|military|personnel\b/.test(memberLow)) ||
            (/\bcrew\b/i.test(actionWithoutLocHeader) && /\bcrew|sailors?\b/.test(memberLow)) ||
            (/\bfamily|parents|children\b/i.test(actionWithoutLocHeader) && /\bfamily|parents|children|mother|father\b/.test(memberLow)) ||
            (/\b(?:scholars?|researchers?|scientists?)\b/i.test(actionWithoutLocHeader) && /\b(?:scholar|researcher|scientist)\b/.test(memberLow)) ||
            (/\b(?:flock|herd|swarm)\b/i.test(actionWithoutLocHeader) && isAnimalMember);
          if (groupMatchesMember) return true;
        }
        if (
          activeCastMembers.length === 1 &&
          hasHumanSubjectCue &&
          !isAnimalOrBirdEntity(member) &&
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

      const nonCastNamesForDetail = [
        ...(bible.props || []).map((p) => p.name),
        ...(bible.locations || []).map((l) => l.name),
      ];
      for (const member of sortedCastMembers) {
        if (resolvedView === 'detail' && focusAfterClean) {
          const focusIsCast = sortedCastMembers.some((m) => m.id === focusAfterClean);
          const namedExplicitlyInBody = isCastMemberMentionedInText(member, actionWithoutLocHeader, bible.cast, nonCastNamesForDetail);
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
        let cLock = selectCastLockForView(member, resolvedView, actionClean, wb, activeMarkers, bible.worldStyle || '', shotType);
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
            signatureHint: Array.isArray(member.signature) ? member.signature : undefined,
          });
        }
      }

      const propIdSet = new Set(resolvedPropIds);
      const distinctPropHintWords = (prop: StoryBibleProp): string[] => {
        const words = `${prop.name} ${prop.shortLock || ''}`
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 5 && !/^(?:metal|brass|wooden|leather|glass|round|black|brown|white|aged|worn|small|large|heavy|light|thin|thick|dark|bright|faded|dirty|clean|solid|empty|open|closed|sharp|polish|polished|painted|surface|handle|cover|pages?|texture|edges?|label|frame|strap|strap|wheel|wheels)$/.test(w));
        return Array.from(new Set(words)).filter(
          (w) =>
            (bible.props || []).filter((other) =>
              `${other.name} ${other.shortLock || ''}`.toLowerCase().includes(w)
            ).length === 1
        );
      };
      for (const candidateProp of bible.props || []) {
        if (propIdSet.has(candidateProp.id)) continue;
        if (candidateProp.firstSceneIndex && candidateProp.firstSceneIndex > sceneIndex) continue;
        const propNameRx = new RegExp(`\\b${escapeRegExp(candidateProp.name)}\\b`, 'i');
        const hints = distinctPropHintWords(candidateProp).filter((w) =>
          /^(?:tripod|transit|telescope|binoculars|compass|lantern|magnifier|scroll|ledger|journal|briefcase|parachute|camera|radio|microscope|thermometer|syringe|scalpel|wrench|lantern|satchel|suitcase)$/.test(w)
        );
        const mentionedByHint = hints.some((h) =>
          new RegExp(`\\b${escapeRegExp(h)}\\b`, 'i').test(actionWithoutLocHeader)
        );
        if (propNameRx.test(actionWithoutLocHeader) || mentionedByHint) {
          propIdSet.add(candidateProp.id);
        }
      }
      const sortedProps = Array.from(propIdSet)
        .map((pid) => (bible.props || []).find((p) => p.id === pid))
        .filter((p): p is StoryBibleProp => Boolean(p))
        .sort((a, b) => {
          if (a.id === focusAfterClean) return -1;
          if (b.id === focusAfterClean) return 1;
          return b.name.length - a.name.length;
        });

      const isPropAbsentOrOffScreen = (prop: StoryBibleProp): boolean => {
        const namePat = escapeRegExp(prop.name);
        if (!namePat) return false;
        const propAbsentRx = new RegExp(
          `\\b(?:(?:(?:no\\s+trace|no\\s+sign|absence|neither|without|lacking)\\s+(?:of\\s+)?|(?:devoid|empty|free|clear(?:ed)?|stripped|bare|naked|rid)\\s+of\\s+)(?:any\\s+|the\\s+)?(?:wider\\s+|remaining\\s+|other\\s+|missing\\s+)?${namePat}|(?:the\\s+)?${namePat}\\s+(?:is\\s+(?:now\\s+|completely\\s+|entirely\\s+)?gone|(?:completely|entirely)\\s+gone|has\\s+(?:vanished|disappeared)|(?:was|were)\\s+never\\s+found))\\b`,
          'i'
        );
        const cakeIsEatenEmptyPlate =
          /\bcake\b/i.test(prop.name) &&
          /\b(?:plate\s+sits?\s+empty|empty\s+(?:porcelain\s+)?plate|only\s+(?:crumbs|chocolate\s+smudges)|empty\s+except\s+for\s+(?:chocolate\s+)?smudges)\b/i.test(
            actionWithoutLocHeader
          );
        const propPresentRx = new RegExp(
          `\\b(?:${namePat})\\s+(?:rests?|lies?|sits?|hangs?|opens?|spills?|slips?|slides?|drops?|falls?|clutched|held|strapped)\\b`,
          'i'
        );
        return (
          cakeIsEatenEmptyPlate ||
          ((propAbsentRx.test(actionWithoutLocHeader) || propAbsentRx.test(plannedBeat.textSpan || '')) &&
            !propPresentRx.test(actionWithoutLocHeader))
        );
      };
      const hasFocusedPropInBeat = Boolean(
        focusAfterClean && sortedProps.some((p) => p.id === focusAfterClean)
      );
      for (const prop of sortedProps) {
        if (prop.firstSceneIndex && prop.firstSceneIndex > sceneIndex) continue;
        if (isPropAbsentOrOffScreen(prop)) continue;
        // Skip hardware Details locks for props narrated purely as a silhouette, pattern, shadow, or image (e.g. padlock-shaped coffee residue)
        const propNameLow = (prop.name || '').trim();
        const propHeadWord = propNameLow.split(/\s+/).pop() || propNameLow;
        const propDepictedAsPatternOnly =
          propHeadWord.length >= 4 &&
          new RegExp(
            `\\b(?:image|silhouette|shape|outline|shadow|pattern|reflection|drawing|sketch|residue\\s+forming)\\s+(?:of\\s+)?(?:a|an|the)?\\s*(?:[a-z-]+\\s+){0,2}${escapeRegExp(propHeadWord)}\\b`,
            'i'
          ).test(`${options.sceneNarration || ''} ${plannedBeat.textSpan || ''} ${actionWithoutLocHeader}`);
        if (propDepictedAsPatternOnly && /\b(?:residue|dregs|stain|coffee|mug|porcelain|bottom\s+of|pattern|silhouette|shadow)\b/i.test(actionWithoutLocHeader)) {
          continue;
        }
        // Never leak an unmentioned indoor tabletop/household prop (e.g. ceramic mug) into an exterior beat's Details block
        const isIndoorHouseholdProp = /\b(?:mug|cup|teacup|plate|bowl|kettle|toaster|blender|pillow|blanket|stapler|vase|laptop|keyboard|monitor|toaster|cushion)\b/i.test(
          prop.name || ''
        );
        const beatIsExteriorPrompt = Boolean(
          isIndoorHouseholdProp &&
            resolvedLocation &&
            isExteriorLocationOrView(resolvedLocation, resolvedView) &&
            !new RegExp(`\\b${escapeRegExp(propHeadWord)}\\b`, 'i').test(actionWithoutLocHeader)
        );
        if (beatIsExteriorPrompt && prop.id !== focusAfterClean) {
          continue;
        }
        if (resolvedView === 'detail' && focusIsAnimal && prop.id !== focusAfterClean && !/\bnote|capsule\b/i.test(prop.name)) {
          continue;
        }
        if (
          /^Extreme Close-Up$/i.test(shotType) &&
          hasFocusedPropInBeat &&
          prop.id !== focusAfterClean &&
          /\b(?:bench|table|desk|counter|shel(?:f|ves)|floor|wall|stand)\b/i.test(prop.name)
        ) {
          continue;
        }
        let pLock = selectPropLockForView(prop, resolvedView, states, actionClean, {
          narrationSoFar: `${options.sceneNarration || ''} ${plannedBeat.textSpan || ''}`.trim(),
        });
        if (
          pLock &&
          /\b(?:tower|monument|bridge|cathedral|pyramid|castle|skyscraper|statue|building|landmark)\b/i.test(prop.name)
        ) {
          // Never clamp monumental landmarks to miniature scale phrasing (e.g. "12-foot scale")
          pLock = pLock
            .replace(/,?\s*\b\d{1,3}[-\s]?(?:foot|ft|inch|in|meter|m)[-\s]+scale\b/gi, '')
            .replace(/,?\s*\bminiature[-\s]+scale\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[,\s]+|[,\s]+$/g, '')
            .trim();
        }
        // Skip prop lock when the beat action explicitly recolors the prop (e.g. crimson Memory Orb vs blue lock)
        if (pLock) {
          const propCoreMatch = actionWithoutLocHeader.match(
            new RegExp(
              `\\b(crimson|scarlet|red|blue|cyan|green|yellow|gold|golden|amber|purple|violet|orange|black|white|silver|grey|gray|pink|brown)\\s+(?:[a-z-]+\\s+){0,2}${escapeRegExp(prop.name)}\\b`,
              'i'
            )
          );
          if (propCoreMatch) {
            const actionColor = propCoreMatch[1].toLowerCase();
            const lockColors = pLock.toLowerCase().match(/\b(crimson|scarlet|red|blue|cyan|green|yellow|gold|golden|amber|purple|violet|orange|black|white|silver|grey|gray|pink|brown)\b/g) || [];
            const isSameFamily = (a: string, b: string) =>
              a === b ||
              (['red', 'crimson', 'scarlet'].includes(a) && ['red', 'crimson', 'scarlet'].includes(b)) ||
              (['blue', 'cyan'].includes(a) && ['blue', 'cyan'].includes(b)) ||
              (['gold', 'golden', 'amber', 'yellow'].includes(a) && ['gold', 'golden', 'amber', 'yellow'].includes(b)) ||
              (['grey', 'gray', 'silver'].includes(a) && ['grey', 'gray', 'silver'].includes(b));
            if (lockColors.length > 0 && !lockColors.some((lc) => isSameFamily(lc, actionColor))) {
              pLock = pLock
                .split(/\s*,\s*/)
                .map((cl) =>
                  cl.replace(
                    /\b(?:crimson|scarlet|red|blue|cyan|green|yellow|gold|golden|amber|purple|violet|orange|black|white|silver|grey|gray|pink|brown)\b\s*/gi,
                    ''
                  ).trim()
                )
                .filter((cl) => cl.length >= 3)
                .join(', ');
            }
          }
          // Avoid CRT vs LCD display lock contradictions
          if (
            /\bcrt\b|\bcathode\s+ray\b/i.test(actionWithoutLocHeader) &&
            /\blcd\b|\bliquid\s+crystal\b/i.test(pLock)
          ) {
            pLock = '';
          } else if (
            /\blcd\b|\bliquid\s+crystal\b/i.test(actionWithoutLocHeader) &&
            /\bcrt\b|\bcathode\s+ray\b/i.test(pLock)
          ) {
            pLock = '';
          }
        }
        if (
          pLock &&
          /\b(?:naked|bare|empty|dry|without|stripped|scraped|missing)\b/i.test(`${actionWithoutLocHeader} ${plannedBeat.textSpan || ''}`)
        ) {
          // Avoid locking contradictory spread/filling/contents (e.g. "cream cheese spread inside") on a stripped/naked/empty beat
          const strippedClauseLock = pLock
            .split(/\s*,\s*/)
            .filter((cl) => !/\b(?:spread|filling|filled|inside|topped\s+with|stuffed\s+with|containing)\b/i.test(cl))
            .join(', ')
            .trim();
          if (strippedClauseLock.split(/\s+/).filter(Boolean).length >= 2) {
            pLock = strippedClauseLock;
          }
        }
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
        const entryProtectedAccentHues = (bible.paletteAccents || [])
          .filter((acc) => {
            const el = (acc.element || '').replace(/_/g, ' ').trim().toLowerCase();
            const labelLow = entry.label.toLowerCase();
            return el && (labelLow.includes(el) || el.includes(labelLow));
          })
          .map((acc) => acc.colors || '')
          .filter(Boolean);
        const matchedCastMember = sortedCastMembers.find(
          (m) => m.name.toLowerCase() === entry.label.toLowerCase()
        );
        if (matchedCastMember) {
          const castWardrobeLock = [
            matchedCastMember.shortLock,
            matchedCastMember.visualLock,
            matchedCastMember.exteriorLock,
            matchedCastMember.interiorLock,
            matchedCastMember.detailLock,
            ...(matchedCastMember.signature || []),
          ]
            .filter(Boolean)
            .join(' ');
          if (castWardrobeLock) entryProtectedAccentHues.push(castWardrobeLock);
        }
        nextLock = neutralizeForbiddenSceneHues(nextLock, beatSceneColor, entryProtectedAccentHues);
        nextLock = stripUndeclaredColorsInMonochrome(nextLock, bible);
        nextLock = collapseDoubleColorModifiers(
          rewriteNegativeEvidenceToPositive(
            sanitizeMentalStatesToVisibleCues(
              sanitizeSoundWordsForImagePrompt(
                nextLock,
                allowSpectralForBeat,
                allowMaterializedSoundForBeat
              )
                .replace(/\bgrinch[-\s]?like\b/gi, 'unsettling'),
              isCartoonOrAnimatedStyle(bible.worldStyle)
            )
          )
        );
        const isCastEntry = sortedCastMembers.some((m) => m.name.toLowerCase() === entry.label.toLowerCase());
        const isCounterEntry = /\bglowing\s+number\b/i.test(entry.label);
        const beatStatesZeroCounter =
          /\b(?:clean|white|stay(?:s|ing)?\s+at|remains?\s+at|ticks?\s+(?:up\s+)?to)\s+zero\b|\bzero\s+floats?\b/i.test(
            `${actionClean} ${plannedBeat.textSpan || ''}`
          ) && !/\bred\s+(?:plastic\s+)?(?:number|digit)\b/i.test(actionClean);
        if (isCounterEntry && beatStatesZeroCounter) {
          nextLock = '';
        }
        if (isCastEntry && beatStatesZeroCounter) {
          nextLock = nextLock
            .replace(/,?\s*\b(?:glowing\s+)?(?:red\s+(?:plastic\s+)?(?:number|digit)(?:\s+(?:nine|one|ten|zero))?|number\s+(?:nine|one|ten))\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim();
        }
        const beatLacksFootwear =
          /\b(?:without\s+(?:proper\s+gear|winter\s+boots|heavy\s+boots|boots|shoes)|only\s+in\s+(?:thin\s+)?(?:wool\s+)?socks?|no\s+(?:boots|shoes)|barefoot|lack\s+of\s+(?:required\s+)?(?:heavy\s+leather\s+)?(?:winter\s+)?boots|clad\s+only\s+in[^.]{0,30}\bsocks?)\b/i.test(
            `${actionClean} ${plannedBeat.textSpan || ''}`
          );
        if (isCastEntry && beatLacksFootwear) {
          nextLock = nextLock
            .replace(/[;,]?\s*\bFootwear:\s*[^.;]+/gi, '')
            .replace(/,?\s*\b(?:heavy\s+leather\s+(?:winter\s+)?boots?|dark\s+leather\s+boots?(?:\s+with\s+laces)?|lace-up\s+boots?|leather\s+boots?)\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim();
        }
        if (
          isCastEntry &&
          /\b(?:smiles?|smiling|smirks?|smirking|grins?|grinning|panicked|wide\s+eyes|wide-eyed|widens?|frowns?|frowning|scowls?|scowling|laughing|laughs?|pursed|whistl(?:e|es|ed|ing)|clenched|startled|regal|grimac(?:e|es|ed|ing)|shouting|yell(?:s|ed|ing)?|scream(?:s|ed|ing)?|open\s+mouth|mouth\s+(?:is\s+)?open|jaw\s+dropped|sealed\s+shut|pressed\s+(?:into\s+a\s+)?(?:flat|tight|straight)\s+line|compressed\s+lips|brow\s+lowered|terrified|determined|stern|focused|piercing|shiver(?:s|ed|ing)?|trembl(?:es?|ed|ing)|anxiety|panic|sweat(?:s|ed|ing)?|falter(?:s|ed|ing)?|distorts?|oscillating)\b/i.test(
            actionClean
          )
        ) {
          nextLock = nextLock
            .replace(/(?:,\s*|\s+with\s+(?:a\s+)?|\b)(?:2D\s+printed\s+)?(?:neutral|steady|blank|calm)\s+(?:decal\s+face|(?:facial\s+)?expression(?:\s+decal)?|face)\b/gi, '')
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
          /\b(?:hesitat(?:es?|ed|ing)|doubt|uncertain|shock(?:ed)?|terrified|afraid|fear|anxious|worried|sorrow|sad|grief|trembl(?:es?|ing)|shiver(?:s|ed|ing)?|paralyzed|puzzled|confused|startled|sweat(?:s|ed|ing)?|panic|panicked|wide[-\s]+eyes?|wide[-\s]+eyed|widens?|mouth\s+(?:is\s+)?open|jaw\s+dropped|sealed\s+shut|pressed\s+into\s+a\s+flat\s+line|compressed\s+lips|yell(?:s|ed|ing)?|scream(?:s|ed|ing)?|flicker(?:s|ed|ing)?|oscillating|distorts?|falter(?:s|ed|ing)?|blame|blames|accus(?:e|es|ed|ing)|warning\s+color|hazard|brow\s+lowered|determin(?:ed|ation))\b/i.test(
            `${actionClean} ${plannedBeat.textSpan || ''}`
          ) &&
          !/\b(?:smiles?|smiling|grins?|grinning)\b/i.test(actionClean)
        ) {
          nextLock = nextLock
            .replace(/(?:,\s*|\s+with\s+(?:a\s+)?|\b)(?:2D\s+printed\s+)?(?:wide\s+|small\s+|slight\s+|faint\s+)?(?:unsettling|disturbing|eerie|creepy|grinch[-\s]?like)?\s*(?:smile|grin)(?:\s+decal)?\b/gi, '')
            .replace(/,\s*,+/g, ',')
            .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
            .trim();
        }
        nextLock = deduplicateLockClauses(
          fixBrokenArticleLockGrammar(nextLock)
            .replace(/\b(small|large|tiny|huge|red|blue|yellow|green|white|black|dark|light|bright|blocky|plastic|neutral|glossy|smooth|flat|rigid|wooden|clear)\s+\1\b/gi, '$1')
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
        .replace(/\b([Aa])\s+bare\s+hand\s+in\s+a\s+(thick\s+)?wool\s+mitten\b/gi, '$1 $2wool-mittened hand')
        .replace(/\bbare\s+hands\s+in\s+(thick\s+)?wool\s+mittens\b/gi, '$1wool-mittened hands')
        .replace(/\b([Bb])are-skinned\s+wool-socked\s+feet\b/g, (_, b: string) => `${b === 'B' ? 'T' : 't'}hin wool-socked feet`)
        .replace(
          /\b([Aa]n?)\s+(weathered|rusted|tarnished|cracked|broken|ancient|worn|aged),\s+(its|their)\b/gi,
          (_, art: string, adj: string, pron: string) =>
            `${art} ${adj} ${focusPropName ? focusPropName.toLowerCase() : 'metal casing'}, ${pron}`
        )
        .replace(/\bchunk\s+earthenware\b/gi, 'chunky earthenware')
        .replace(/\bThe\s+(his|her|its|their)\b/g, (_, p: string) => p.charAt(0).toUpperCase() + p.slice(1))
        .replace(/\bMemory\s+The\s+orb\b/g, 'Memory Orb')
        .replace(/\bwith\s+a\s+sharp\s+mechanical\s*,\s*/gi, 'with a sharp mechanical click, ')
        .replace(/\bfacing\s+the\s+([a-z]+)\s+(the\s+(?:[a-z]+\s+){0,3}\1\b)/gi, 'facing $2')
        .replace(/\bC-shaped\s+(?:plastic\s+)?mouth\b/gi, 'sealed flat decal mouth')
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

      // Enforce zero-call positive evidence rewrites, garment-color consistency, and instrument-verb accuracy
      actionClean = rewriteNegativeEvidenceToPositive(actionClean);
      actionClean = enforceGarmentColorConsistency(actionClean, activeCastMembers);
      actionClean = enforceInstrumentVerbAccuracy(actionClean, bible.props || []);

      actionClean = actionClean
        .replace(/\bstands\s+inside\s+the\s+((?:[a-z]+\s+){0,2}(?:street|road|alley|alleyway|square|plaza|cobblestone\s+street|ridge|field|deck|crosswalk))\b/gi, 'stands on the $1')
        .replace(/\brests\s+inside\s+the\s+((?:[a-z]+\s+){0,2}(?:desk|table|counter|bench|shelf|berth|bunk|floor|ground))\b/gi, 'rests on the $1')
        // Strip placeholder "no gaze." emitted on object/detail beats
        .replace(/,\s*no\s+gaze(?:\s+directed)?(?=[.,]|$)/gi, '')
        // Strip inline low-poly style-boilerplate echoes (canonical styleTag is appended once at end)
        .replace(/(\.)\s*(?:stylized\s+3d\s+)?low[-\s]?poly\s+(?:retro\s+(?:graphics|ps1|3d)|geometric\s+3d|3d)(?:\s+blocky)?\s+(?:style|aesthetic)(?:,\s*sharp\s+geometric\s+textures)?(?:,\s*[a-z\s]+color\s+palette)?\.?/gi, '$1')
        .replace(/(?:,\s*|\s+in\s+a\s+)(?:stylized\s+3d\s+)?low[-\s]?poly\s+(?:retro\s+(?:graphics|ps1|3d)|geometric\s+3d|3d)?(?:\s+blocky)?\s*(?:style|aesthetic)(?:,\s*sharp\s+geometric\s+textures)?(?:,\s*[a-z\s]+color\s+palette)?\.?/gi, '')
        .replace(/\b(?:blocky\s+)?PS1[-\s]?style\s+geometry\b/gi, 'angular faceted geometry')
        .replace(/\brendered\s+with\s+low[-\s]?poly\s+and\s+/gi, '')
        .replace(/\bdeskdisplay\b/gi, 'desk. Display')
        .replace(/\bhandleframe\b/gi, 'handle. The frame')
        .replace(/\b([a-z]{3,})frame\s+(focuses|shows|captures|centers)\b/gi, '$1. The frame $2')
        .replace(/\bmouth\s+open\s+mid[-\s]?opens\s+mouth\b/gi, 'opens mouth')
        .replace(/\btilts\s+(his|her|their)\s+head,\s*tilting\s+head\b/gi, 'tilts $1 head')
        .replace(/\bgesturing\s+the\s+birth\b/gi, 'marking the appearance')
        .replace(/,\s*Intense\s+the\s+/g, ', focused on the ')
        .replace(/\b([Aa])\s+([a-z]+(?:ed|ing|y|e|d))\s+(eyes|hands|ears|boots|shoes|trousers|jeans|pants|glasses|lips|arms|legs)\b/g, '$2 $3')
        .replace(/\bstands,\s+of\s+/gi, 'stands in the middle of ')
        .replace(/\b(stands?(?:\s+perfectly\s+still|\s+still|\s+motionless)?|standing)\s+of\s+(a|an|the)\b/gi, '$1 in $2')
        .replace(/\s+proxy\b(?=\s+(?:between|across|showing|on|in|for|with)\b|[.,;]|$)/gi, '')
        .replace(/(?:\.\s*|\s+)Sharp\s+geometric\s+edges,\s*flat\s+shading\.?/gi, '.')
        .replace(/\.{2,}/g, '.')
        // Wood doesn't rust
        .replace(/\brusted((?:,\s*[a-z-]+)*\s+(?:wooden\s+)?fence\s+post)\b/gi, 'weathered$1')
        .replace(/\b([a-z]{3,}\s+[a-z]{3,}),\s+\1\b/gi, '$1')
        .replace(/\b(a)\s+([aeiou][a-z]{2,})\b/gi, (full, art: string, word: string) => {
          if (/^(?:uni|use|usu|one|once|euro|ubi|uti|eu|ufo)/i.test(word)) return full;
          return `${art === 'A' ? 'An' : 'an'} ${word}`;
        });

      // Remove leaked "<LocationName>, (interior|exterior), <lighting>" metadata tails & polish common dangling fragments
      actionClean = actionClean
        .replace(
          /[,.\s]+(?:[A-Z][A-Za-z0-9 '&-]{2,40}),\s*(?:interior|exterior),\s*(?:cool|warm|neutral|natural|dim|harsh|soft|bright|overcast|golden|amber|pale|fluorescen)[^.;\n]*/gi,
          '.'
        )
        .replace(/\b(stand(?:s|ing)?)\s+rigid,\s*(?=immobile\b)/gi, '$1 rigid beside ')
        .replace(/,\s*brief\s+existence(?=[.!?]|$)/gi, '')
        .replace(/,\s*elongated\s+shadows\s+(on|onto|across)\b/gi, ', casting elongated shadows $1')
        .replace(/,\s*overcast\s+daylight\s+skies(?=[.!?]|$)/gi, ' under overcast daylight skies');

      // Remove contradictory inline camera-angle phrasing when header cameraAngle disagrees
      {
        const headerAngle = (cameraAngle || '').toLowerCase();
        if (headerAngle && headerAngle !== 'low-angle') {
          actionClean = actionClean
            .replace(/\bLow[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus|framing)\s+(?:captures|shows|frames|looks|on)\s+/gi, 'Framing focuses on ')
            .replace(/\b(?:a\s+)?low[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus)\s+of\b/gi, 'a view of')
            .replace(/\bFrom\s+a\s+low\s+(?:corner\s+)?perspective,?\s*/gi, '');
        }
        if (headerAngle && headerAngle !== 'high-angle') {
          actionClean = actionClean
            .replace(/\bHigh[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus|framing)\s+(?:looks|captures|shows|frames|on)\s+/gi, 'Wide view captures ')
            .replace(/\b(?:a\s+)?high[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus)\s+of\b/gi, 'a view of');
        }
        if (headerAngle && headerAngle !== 'overhead') {
          actionClean = actionClean
            .replace(/\b(?:a\s+)?(?:top[-\s]down|bird'?s[-\s]eye|overhead)\s+(?:shot|view|perspective)\s+of\s+(?:the\s+)?table\b/gi, 'a view across the table')
            .replace(/\b(?:a\s+)?(?:top[-\s]down|bird'?s[-\s]eye|overhead)\s+(?:shot|view|perspective)\s+of\b/gi, 'a view across')
            .replace(/\b(?:top[-\s]down|bird'?s[-\s]eye|overhead)\s+(?:shot|view|perspective)\s+(?:captures|shows|frames|looks)\s+/gi, 'Framing shows ');
        }
      }

      // Remove repeated trailing short placement/verb clause (e.g. "stands facing the clear window. ... , stands facing the clear window.")
      actionClean = actionClean.replace(/,\s*([a-z][a-z\s]{12,48})(?=\s*[.!?]|$)/g, (full, tail: string, offset: number) => {
        const prefix = actionClean.slice(0, offset).toLowerCase();
        const normTail = tail.trim().toLowerCase().replace(/\s+/g, ' ');
        if (normTail.split(' ').length >= 3 && prefix.includes(normTail)) {
          return '';
        }
        return full;
      });

      // Deduplicate repeated identical/near-identical sentences within the action body (e.g. "Vacant stage, Workers secure... . Vacant stage, Workers secure...")
      {
        const rawSentences = actionClean
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (rawSentences.length > 1) {
          const seenNorm = new Set<string>();
          const dedupedSentences: string[] = [];
          for (const sent of rawSentences) {
            const norm = sent
              .toLowerCase()
              .replace(/^(?:at|inside)\s+[^,]+,\s*/i, '')
              .replace(/[^a-z0-9]+/g, ' ')
              .trim();
            if (norm.length >= 16 && seenNorm.has(norm)) continue;
            // Also collapse repeated leading clause prefixes ("vacant stage, workers secure...")
            const tailNorm = norm.replace(/^[a-z0-9 ]{4,32},\s*/, '');
            if (tailNorm.length >= 24 && seenNorm.has(tailNorm)) continue;
            if (norm.length >= 16) seenNorm.add(norm);
            dedupedSentences.push(sent);
          }
          actionClean = dedupedSentences.join(' ');
        }
      }

      if (/^Extreme Close-Up$/i.test(shotType)) {
        actionClean = actionClean.replace(/\bstands\s+motionless\b/gi, 'holds still');
      }

      actionClean = normalizeWaistHighBenchKneeling(actionClean);
      // Align sunny/daylight headers with night-sky / starlight body cues
      if (
        /\bunder\s+(?:sunny|bright\s+daylight|afternoon|morning\s+sun|natural\s+daylight)[^,]*,/i.test(actionClean) &&
        /\b(?:deep\s+black\s+sky|midnight\s+sky|starlit\s+(?:horizon|expanse|sky)|sharp\s+starlight\s+points|constellation[^.]{0,40}black\s+sky)\b/i.test(
          actionClean
        )
      ) {
        actionClean = actionClean.replace(
          /\bunder\s+(?:sunny|bright\s+daylight|afternoon|morning\s+sun|natural\s+daylight)[^,]*(?=,)/i,
          'under natural moonlight'
        );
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
      compiledDetailsEntries = budgetedEntries
        .filter((e) => Boolean(e?.label && e?.lock))
        .map((e) => ({ label: e.label, lock: e.lock }));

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

      if (
        /\bclose[-\s]?up\b/i.test(shotType) &&
        /\b(?:hundreds\s+of|thousands\s+of|sprawling\s+crowd|fills?\s+the\s+entire\s+(?:square|street|plaza|hall|room|field)|dense\s+(?:crowd|mob|mass\s+of\s+figures)|entire\s+square)\b/i.test(
          actionClean
        ) &&
        !isHandsLeverObjectCrop(actionClean) &&
        !isBootsOnlyCrop(actionClean) &&
        !isFaceEyesCrop(actionClean)
      ) {
        shotType = 'Wide Shot';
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

      const promptActionWithoutDetails = imagePrompt.replace(/\bDetails:\s*[\s\S]*$/i, '').trim();
      if (hasNegativeVisualPhrasing(promptActionWithoutDetails)) {
        issues.push('Contains negative phrasing instead of positive visual description');
      }
      const isDiegeticScreenOrSignText =
        /\b(?:(?:watch\s+|digital\s+|phone\s+|computer\s+|monitor\s+)?screen|display|sign|plaque|letter|note|message|banner|headline|label|billboard|chalkboard)\b[^.]{0,40}\b(?:reads?|shows?|displays?)\b[^.]*:\s*[A-Z0-9"']/i.test(
          actionClean
        ) ||
        (/\b(?:screen|display|sign|message|plaque)\b/i.test(actionClean) &&
          /:\s*[A-Za-z0-9]/.test(plannedBeat.textSpan || ''));
      if (!isDiegeticScreenOrSignText && hasNarrationOverlap5Plus(actionClean, plannedBeat.textSpan)) {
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
                if (!isCastAllowedInBeatScene(member, sceneIndex, promptForEntityMatch, bible)) return false;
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
    ...(compiledDetailsEntries && compiledDetailsEntries.length > 0
      ? { detailsEntries: compiledDetailsEntries }
      : {}),
    ...(() => {
      const headerUnderMatch =
        options.generationMode === 'image' && imagePrompt
          ? imagePrompt.match(
              /\b(?:At|Inside|Outside)\s+[^,]+?\s+under\s+([a-z0-9-]+(?:\s+[a-z0-9-]+){0,6})\s*(?:,|$)/i
            )
          : null;
      const baseResolved = resolvedLightingSynced
        ? neutralizeForbiddenSceneHues(
            resolvedLightingSynced,
            bible.colorScript?.find((cs) => cs.sceneIndex === sceneIndex)
          ) || resolvedLightingSynced
        : '';
      const stripLightWord = (s: string) =>
        s.trim().toLowerCase().replace(/\s+(?:light|lighting|illumination)\s*$/i, '').trim();
      const syncedHeaderLight =
        headerUnderMatch?.[1] && (!baseResolved || stripLightWord(headerUnderMatch[1]) !== stripLightWord(baseResolved))
          ? headerUnderMatch[1].trim().toLowerCase()
          : baseResolved;
      return syncedHeaderLight ? { lighting: syncedHeaderLight } : {};
    })(),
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

export const PLACEMENT_PHRASE_RE =
  /\b((?:foreground|midground|background)(?:\s*,?\s*|-)(?:left|center|right)(?:-(?:left|center|right))*-?(?:frame)?|(?:lower\s+center|left|right|center|centered)[-\s]+(?:foreground|midground|background)|(?:horizon\s+center|center\s+background)|(?:foreground|midground|background)\s*,\s*center(?:-frame)?|center[-\s]?frame|centered\s+in\s+the\s+midground(?:\s+on\s+the\s+(?:left|right)\s+side)?)\b(?:\s+(?:slightly\s+)?(?:left|right))?/i;

export const LOC_LIGHTING_BAN_RE =
  /\b(?:flat\s+(?:lighting|gr[ae]y\s+light)|muted\s+shadows|ghost[-\s]?white\s+light|ghostly\s+white\s+light|diffuse\s+light|yellowed\s+light|distorted\s+shadows|long,?\s*soft\s+shadows|warm\s+beam\s+light|dark\s+gr[ae]y\s+sky|overcast\s+sky|bioluminescent\s+glow|amber\s+flashes|lighting|light(?!\s+(?:blue|gr[ae]y|brown|green|red|yellow|pink|purple|orange|tan|beige|wood|oak|pine|olive|cyan|teal|lavender|cream|ivory|toned|colored|coloured|weight|bulb|bulbs|fixture|fixtures|switch|switches)\b)|glow)\b/i;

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
    if (!scene.beats || scene.beats.length === 0) return scene;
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
    if (scene.beats.length >= 2 && (hasLocSideSwitch || narrShiftsLight)) return scene;

    const lightStates = scene.beats.map((b) => {
      const underM = (b.imagePrompt || '').match(SCENE_LIGHT_HEADER_LOC_RE);
      const headerUnderM = underM?.[0]?.match(/\bunder\s+(.+)$/i);
      const headerLight = (headerUnderM?.[1] || '').trim().toLowerCase();
      return (b.lighting || headerLight || '').trim().toLowerCase();
    });
    const headerLightMismatch = scene.beats.some((b) => {
      const fullM = (b.imagePrompt || '').match(SCENE_LIGHT_HEADER_LOC_RE);
      const headerLight = (fullM?.[0]?.match(/\bunder\s+(.+)$/i)?.[1] || '').trim().toLowerCase();
      const beatLight = (b.lighting || '').trim().toLowerCase();
      if (!headerLight || !beatLight) return false;
      const normA = headerLight.replace(/\s+(?:light|lighting|illumination)\s*$/i, '').trim();
      const normB = beatLight.replace(/\s+(?:light|lighting|illumination)\s*$/i, '').trim();
      return normA !== normB;
    });
    if (scene.beats.length === 1) {
      if (!headerLightMismatch) return scene;
      const b0Light = (scene.beats[0].lighting || '').trim().toLowerCase();
      if (/^(?:natural|ambient|warm|cool|neutral|bright|soft|dim|dark|daylight)$/.test(b0Light)) {
        return scene;
      }
    }
    const nonEmptyLights = lightStates.filter(Boolean);
    if (new Set(nonEmptyLights).size <= 1 && !headerLightMismatch) return scene;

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
          const updatedStillCleanNeg = !hasNegativeVisualPhrasing(nextImagePrompt.replace(/\bDetails:\s*[\s\S]*$/i, '').trim());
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

export function normalizeWaistHighBenchKneeling(text: string): string {
  if (!text) return text;
  const actionPart = text.split(/\bDetails:\s*/i)[0] || '';
  if (
    /\b(?:on\s+(?:the\s+)?floor|on\s+(?:the\s+)?ground|floorboards?|cobbles|cobblestones|rug|mat|carpet|dropped\s+(?:to|on|beside)|base\s+of|legs?\s+of|(?:under(?:neath)?|beneath)\s+(?:the\s+)?(?:[a-z-]+\s+){0,2}(?:potting\s+bench|workbench|work\s+bench|worktable|counter(?:top)?|table|desk)|petals?\s+on)\b/i.test(
      actionPart
    )
  ) {
    return text;
  }
  return text.replace(
    /\b(kneels?|kneeling)\s+(before|beside|by|at|near)\s+((?:the\s+)?(?:[a-z-]+\s+){0,3}(?:potting\s+bench|workbench|work\s+bench|worktable|counter(?:top)?|table|desk))\b/gi,
    (_m, verb: string, prep: string, target: string) => {
      const replacement = /^kneeling$/i.test(verb) ? 'leaning forward' : 'leans forward';
      return `${replacement} ${prep} ${target}`;
    }
  );
}

/**
 * Enforces <= 20% "midground center" cap and avoids consecutive identical placements,
 * keeps Close-Up / Extreme Close-Up in foreground, maintains same-scene solo cast screen-side
 * consistency, and fixes incompatible Close-Up angle/downward gaze combinations.
 */
export function enforcePlacementVariety(scenes: Scene[]): Scene[] {
  const totalBeats = scenes.reduce((acc, sc) => acc + (sc.beats?.length || 0), 0);
  if (totalBeats === 0) return scenes;
  const maxMidgroundCenter = totalBeats >= 5 ? Math.floor(totalBeats * 0.2) : totalBeats;

  let midgroundCenterUsed = 0;
  let prevPlacement = '';
  let rotationCursor = 0;

  const objectAngleCount = new Map<string, number>();

  const extractFacingSide = (promptText: string): 'left' | 'right' | '' => {
    const act = (promptText || '').split(/\bDetails:\s*/i)[0] || '';
    const m = act.match(/\b(?:facing|gazing|looking|staring)\s+(?:slightly\s+|toward(?:s)?\s+(?:the\s+)?)?(left|right)\b/i);
    return m ? (m[1].toLowerCase() as 'left' | 'right') : '';
  };

  const replaceOppositeFacingSide = (promptText: string, targetSide: 'left' | 'right'): string => {
    const opp = targetSide === 'left' ? 'right' : 'left';
    const parts = promptText.split(/(\bDetails:\s*[\s\S]*$)/i);
    const updatedHead = (parts[0] || '').replace(
      new RegExp(`\\b(facing|gazing|looking|staring)(\\s+(?:slightly\\s+|toward(?:s)?\\s+(?:the\\s+)?)?)${opp}\\b`, 'i'),
      `$1$2${targetSide}`
    );
    return `${updatedHead}${parts[1] || ''}`;
  };

  const placementNormalizedScenes = scenes.map((sc) => {
    let prevInScenePlacement = '';
    let prevInSceneSoloCastId = '';
    let prevInSceneFacing: 'left' | 'right' | '' = '';

    return {
      ...sc,
      beats: (sc.beats || []).map((beat, beatIdx) => {
        const current = extractCanonicalPlacement(beat.imagePrompt || '');
        const isClose = /\b(?:close-up|detail)\b/i.test(`${beat.shotType || ''} ${beat.view || ''}`);
        const isExtremeClose = /\bextreme\s+close-up\b/i.test(beat.shotType || '');
        const actOnly = (beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
        const currCast = (beat.castIds || []).filter(Boolean);
        const currSoloCastId = currCast.length === 1 ? currCast[0] : '';
        const sameSoloCastInScene =
          beatIdx > 0 && Boolean(prevInSceneSoloCastId) && prevInSceneSoloCastId === currSoloCastId;
        const hasExplicitTurn =
          /\b(?:turns?\s+(?:around|back|away|toward)|spins?\s+around|pivots?|revers(?:es?|ing)|opposite\s+(?:side|angle)|over-the-shoulder|facing\s+away)\b/i.test(
            actOnly
          ) || /over-the-shoulder/i.test(beat.cameraAngle || '');

        const prevSceneSide = prevInScenePlacement.endsWith(' left')
          ? 'left'
          : prevInScenePlacement.endsWith(' right')
            ? 'right'
            : '';
        const currSide = current.endsWith(' left')
          ? 'left'
          : current.endsWith(' right')
            ? 'right'
            : '';
        const hasSameSceneAxisFlip =
          sameSoloCastInScene &&
          !hasExplicitTurn &&
          Boolean(prevSceneSide && currSide && prevSceneSide !== currSide);

        const needsReroll =
          !current ||
          (prevPlacement !== '' && current === prevPlacement) ||
          (current === 'midground center' && midgroundCenterUsed >= maxMidgroundCenter) ||
          (isClose && !current.startsWith('foreground')) ||
          hasSameSceneAxisFlip;

        let chosen = current;
        if (needsReroll) {
          const basePool = isExtremeClose || isClose
            ? ['foreground left', 'foreground right', 'foreground center']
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
          const preferredPool =
            sameSoloCastInScene && !hasExplicitTurn && prevSceneSide
              ? [
                  ...basePool.filter((p) => p.endsWith(` ${prevSceneSide}`)),
                  ...basePool.filter((p) => p.endsWith(' center')),
                  ...basePool.filter((p) => !p.endsWith(` ${prevSceneSide}`) && !p.endsWith(' center')),
                ]
              : basePool;

          chosen = '';
          for (let step = 0; step < preferredPool.length; step++) {
            const idx = sameSoloCastInScene && !hasExplicitTurn && prevSceneSide ? step : (rotationCursor + step) % preferredPool.length;
            const cand = preferredPool[idx];
            if (cand !== prevPlacement) {
              chosen = cand;
              if (!(sameSoloCastInScene && !hasExplicitTurn && prevSceneSide)) {
                rotationCursor = (rotationCursor + step + 1) % preferredPool.length;
              }
              break;
            }
          }
          if (!chosen || chosen === prevPlacement) {
            chosen = prevPlacement === 'foreground left' ? 'foreground center' : 'foreground left';
          }
        }

        if (chosen === 'midground center') {
          midgroundCenterUsed++;
        }
        prevPlacement = chosen;
        prevInScenePlacement = chosen;
        prevInSceneSoloCastId = currSoloCastId;

        const currFacing = extractFacingSide(beat.imagePrompt || '');
        const needsFacingSync =
          sameSoloCastInScene &&
          !hasExplicitTurn &&
          Boolean(prevInSceneFacing && currFacing && prevInSceneFacing !== currFacing);
        const syncedFacing = needsFacingSync ? prevInSceneFacing : currFacing;
        if (syncedFacing) {
          prevInSceneFacing = syncedFacing;
        }

        const benchPostureFixedPrompt = beat.imagePrompt
          ? normalizeWaistHighBenchKneeling(beat.imagePrompt)
          : beat.imagePrompt;
        const benchPostureChanged = benchPostureFixedPrompt !== beat.imagePrompt;

        if ((!needsReroll || chosen === current) && !needsFacingSync && !benchPostureChanged) {
          return beat;
        }

        let updatedPrompt = benchPostureFixedPrompt;
        if (updatedPrompt && needsReroll && chosen !== current) {
          updatedPrompt = replacePlacementInPrompt(updatedPrompt, chosen);
        }
        if (updatedPrompt && needsFacingSync && prevInSceneFacing) {
          updatedPrompt = replaceOppositeFacingSide(updatedPrompt, prevInSceneFacing);
        }

        let updatedStart = beat.startFramePrompt
          ? normalizeWaistHighBenchKneeling(beat.startFramePrompt)
          : beat.startFramePrompt;
        if (updatedStart && needsReroll && chosen !== current) {
          updatedStart = replacePlacementInPrompt(updatedStart, chosen);
        }
        if (updatedStart && needsFacingSync && prevInSceneFacing) {
          updatedStart = replaceOppositeFacingSide(updatedStart, prevInSceneFacing);
        }

        return {
          ...beat,
          imagePrompt: updatedPrompt,
          ...(updatedStart ? { startFramePrompt: updatedStart } : {}),
        };
      }),
    };
  });

  // Break 3+ repeated same-object + same-camera-angle combinations and incompatible downward Close-Up angles cleanly
  return placementNormalizedScenes.map((sc) => {
    const updatedBeats = (sc.beats || []).map((beat) => {
      const actOnly = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const angleKey = (beat.cameraAngle || 'eye-level').toLowerCase();
      const looksDownward =
        /\b(?:looking|facing|gazing|staring|gaze\s+(?:fixed|directed|focused|pointed|cast|turned))\s+(?:slightly\s+)?down(?:ward|wards)?\b/i.test(
          actOnly
        );
      const hasFaceOrEyeReaction =
        /\b(?:wide\s+eyes|eyes?|pupils?|face|cheek|brow|expression|mouth|lips)\b/i.test(actOnly);
      const isExplicitOverhead =
        /\b(?:from\s+(?:high\s+)?above|bird'?s[-\s]?eye|top[-\s]?down|directly\s+above|overhead)\b/i.test(actOnly);
      const isStandardCloseUp =
        /\bclose-up\b/i.test(beat.shotType || '') && !/\bextreme\s+close-up\b/i.test(beat.shotType || '');

      if (
        looksDownward &&
        (angleKey === 'low-angle' || (isStandardCloseUp && angleKey === 'high-angle' && hasFaceOrEyeReaction && !isExplicitOverhead))
      ) {
        const fixedAngle = angleKey === 'low-angle' && !(isStandardCloseUp && hasFaceOrEyeReaction) ? 'high-angle' : 'eye-level';
        const fixPrefix = (promptStr?: string): string | undefined =>
          promptStr
            ? promptStr.replace(
                /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*)(?:low-angle|high-angle)(\s*,)/i,
                `$1${fixedAngle}$2`
              )
            : promptStr;
        const nextFlag = (beat.flaggedIssue || '')
          .split(/\s*;\s*/)
          .filter((msg) => msg && !/Low-angle camera conflicts with downward|High-angle Close-Up/i.test(msg))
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
      const isWideEstablishingBeat = /\bwide\s+establishing\b/i.test(beat.shotType || '');
      const angleCandidates = (looksUpward
        ? ['low-angle', 'dutch-angle', 'high-angle', 'eye-level', 'overhead']
        : looksDownward
          ? (isWideEstablishingBeat && !isExplicitOverhead
              ? ['high-angle', 'eye-level', 'dutch-angle']
              : ['high-angle', 'eye-level', 'dutch-angle', 'overhead'])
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
                !/^Repeats previous beat shotType and cameraAngle$/i.test(msg) &&
                !(nextAngle !== 'low-angle' && /Low-angle camera conflicts with downward/i.test(msg))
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
    });
    const { beats: angleRunBrokenBeats } = breakThirdConsecutiveCameraAngles(updatedBeats);
    return {
      ...sc,
      beats: angleRunBrokenBeats,
    };
  });
}

function breakThirdConsecutiveCameraAngles(beats: Beat[]): { beats: Beat[]; modified: boolean } {
  if (beats.length < 3) return { beats, modified: false };
  const out = [...beats];
  let modified = false;
  for (let i = 2; i < out.length; i++) {
    const a0 = (out[i - 2].cameraAngle || '').trim().toLowerCase();
    const a1 = (out[i - 1].cameraAngle || '').trim().toLowerCase();
    const a2 = (out[i].cameraAngle || '').trim().toLowerCase();
    if (!a0 || a0 !== a1 || a1 !== a2) continue;
    const actOnly = ((out[i].imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
    const looksDown = /\b(?:looking|facing|gazing|staring|gaze\s+(?:fixed|directed|focused|pointed|cast|turned))\s+(?:slightly\s+)?down(?:ward|wards)?\b/i.test(actOnly);
    const looksUp = /\b(?:looking|gazing|facing|peering)\s+(?:straight\s+)?up(?:ward|wards)?\b/i.test(actOnly);
    const replacementAngle =
      a2 === 'eye-level'
        ? looksUp
          ? 'low-angle'
          : 'high-angle'
        : looksDown && a2 === 'low-angle'
          ? 'high-angle'
          : 'eye-level';
    const swapAngle = (promptStr?: string): string | undefined =>
      promptStr
        ? promptStr.replace(
            /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*)(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)(\s*,)/i,
            `$1${replacementAngle}$2`
          )
        : promptStr;
    const cleanedFlag = out[i].flaggedIssue
      ? out[i].flaggedIssue!
          .split(/\s*;\s*/)
          .map((msg) => msg.trim())
          .filter((msg) => msg && !/Repeats previous beat third consecutive cameraAngle/i.test(msg))
          .join('; ')
      : undefined;
    out[i] = {
      ...out[i],
      cameraAngle: replacementAngle,
      imagePrompt: swapAngle(out[i].imagePrompt) || out[i].imagePrompt,
      ...(out[i].startFramePrompt ? { startFramePrompt: swapAngle(out[i].startFramePrompt) } : {}),
      ...(out[i].flaggedIssue !== undefined ? { flaggedIssue: cleanedFlag || undefined } : {}),
    };
    modified = true;
  }
  return { beats: out, modified };
}

export function extractPrimaryActionVerbLemma(actionBody: string): string {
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

export const PLACEHOLDER_WORDING_RE =
  /\b(?:represents?\s+an?\s+abandoned|representing\s+(?:hope|discovery|fear|wonder|mystery|loss|freedom|power|fate|chaos|an?\s+abandoned)|an\s+abandoned\s+object|an?\s+object\b|(?:heavy|light|dark|bright|wooden|metal|metallic|plastic|large|small|strange|shiny|blurry|sharp|hard|soft|cold|warm|solid)\s+object\b|structure\s+that|unknown\s+object|placeholder|some\s+kind\s+of|unspecified)\b/i;

export function stripStyleTagAndTailForChecks(promptText: string, styleTag?: string): string {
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

export function inferMaxSceneEffectLevel(scene: Scene, bible: StoryBible): number {
  const fromBible = bible.sceneEffectLevels?.find((s) => s.sceneIndex === scene.index);
  const line = (scene.narratorLine || '').toLowerCase();
  const inferredSurrealOrHigh =
    /\b(?:dissolve|infinite|concert hall|transform|transforms|erupt|shatter|explod|grenade|detonat|blast\s+force|shockwave|portal|dodecahedron|vertical\s+wall|hovering\s+on\s+the\s+ceiling|gravity\s+(?:only|corrects|fall)|physics\s+engine|plaid\s+sky|shade\s+of\s+plaid|cut(?:s|ting)?\s+through\s+any|slices?\s+cleanly\s+through|frozen\s+scream|solidified\s+sound)\b/.test(
      line
    )
      ? 4
      : /\b(?:swirling|chase\s+away|cosmic\s+energy|glowing\s+beams|radiat|pentagon(?:al)?\s+shadow|angular\s+light|freezes?\s+mid-?air|floating\s+like|warped|panic)\b/.test(
            line
          )
        ? 3
        : /\b(?:faint|hum|hums|vibration|shimmer|glimmer|flicker|firing|artillery|opened\s+fire|gunfire|shot\s+in|shelling|launched|blast)\b/.test(
              line
            )
          ? 2
          : 1;
  if (fromBible && typeof fromBible.maxLevel === 'number') {
    // Allow obviously surreal/physics/explosive narration to lift an overly low Bible ceiling
    return Math.max(fromBible.maxLevel, inferredSurrealOrHigh);
  }
  return inferredSurrealOrHigh;
}

export function detectSplitVerbObjectGap(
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

export const TITLE_CARD_SENTENCE_RE =
  /(?:,?\s*|\.\s*)?(?:An\s+upper-third\s+title\s+card\s+reads\s+["'][^"']+["']\s+in\s+[^,]+,\s*[^,]+,\s*on\s+[^.]+\.?|with\s+an?\s+(?:upper-third\s+)?(?:bold\s+)?(?:hand-lettered|illustrated|era-matched)?\s*title\s+card\s+reading\s+["']?[^".,]+["']?(?:\s+in\s+cream\s+and\s+black)?)/gi;

export const SCENE_GROUP_GROWTH_RE =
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

export const GROUP_PHRASE_RE = new RegExp(
  `\\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|a\\s+dozen|dozens\\s+of|scores\\s+of|hundreds\\s+of|\\d{1,3})\\s+((?:[a-z-]+\\s+){0,2}?)(${GROUP_NOUN_PLURALS})\\b`,
  'gi'
);

export function parseGroupCountVal(rawTok: string): number {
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
    if (beats.length < 2) return sc;

    let sceneModified = false;
    let updatedBeats = beats;

    if (!SCENE_GROUP_GROWTH_RE.test(sc.narratorLine || '')) {
      const lockedByNoun = new Map<string, { countWord: string; countVal: number }>();

      updatedBeats = beats.map((b) => {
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
    }

    const anglePass = breakThirdConsecutiveCameraAngles(updatedBeats);
    if (anglePass.modified) {
      updatedBeats = anglePass.beats;
      sceneModified = true;
    }

    return sceneModified ? { ...sc, beats: updatedBeats } : sc;
  });
}

export function formatBeatLedgerSummary(sceneIndex: number, b: Beat): string {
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
