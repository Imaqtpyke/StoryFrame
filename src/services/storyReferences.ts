import {
  Beat,
  Scene,
  StoryArchetype,
  StoryBible,
  StoryBibleCastAgeStage,
  StoryBibleCastMember,
  StoryBibleLocation,
  StoryFormat,
  StyleProfile,
} from '../types';
import { escapeRegExp } from './pipeline/activeHelpers';

export interface BeatReferenceSummary {
  cast: string[];
  location?: string;
  props: string[];
  all: string[];
}

export interface MasterReferenceSheetItem {
  id: string;
  kind: 'character' | 'location';
  title: string;
  subtitle?: string;
  prompt: string;
}

export interface SharedStoryCheckIssue {
  sceneIndex: number;
  beatIndex: number;
  code:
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

const GENERIC_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'under', 'near', 'beside',
  'across', 'around', 'through', 'against', 'while', 'where', 'when', 'was', 'were', 'has', 'have',
  'had', 'not', 'but', 'all', 'one', 'two', 'three', 'four', 'five', 'out', 'off', 'top', 'she',
  'her', 'his', 'him', 'they', 'them', 'their', 'there', 'here', 'only', 'very', 'just', 'like',
  'then', 'than', 'also', 'even', 'been', 'being', 'will', 'would', 'could', 'should', 'must',
  'real', 'secret', 'hidden', 'revealed', 'reveals', 'reveal', 'true', 'truth', 'actually',
  'later', 'before', 'after', 'about', 'until', 'story', 'scene', 'beat', 'character', 'person',
  'man', 'woman', 'boy', 'girl', 'child', 'elder', 'old', 'new', 'young', 'small', 'large', 'dark',
  'light', 'black', 'white', 'red', 'blue', 'green', 'brown', 'grey', 'gray', 'gold', 'silver',
  'wooden', 'metal', 'iron', 'glass', 'paper', 'cloth', 'stone', 'worn', 'dusty', 'clean', 'open',
  'closed', 'hand', 'hands', 'left', 'right', 'room', 'wall', 'door', 'floor', 'back', 'front',
]);

const FIRST_NAME_BLOCKLIST = new Set([
  'the', 'man', 'men', 'woman', 'women', 'boy', 'boys', 'girl', 'girls', 'child', 'children',
  'baby', 'infant', 'elder', 'elderly', 'old', 'young', 'guard', 'guards', 'soldier', 'soldiers',
  'crowd', 'people', 'townsfolk', 'townspeople', 'villagers', 'workers', 'clerks', 'citizens',
  'residents', 'passengers', 'students', 'doctors', 'nurses', 'rescuers', 'family', 'brother',
  'sister', 'mother', 'father', 'friend', 'stranger', 'figure', 'figures', 'group', 'team',
  'crew', 'captain', 'king', 'queen', 'prince', 'princess', 'lord', 'lady', 'officer', 'detective',
  'teacher', 'professor', 'boss', 'owner', 'clerk', 'driver', 'pilot', 'baker', 'farmer', 'merchant',
  'wealthy', 'poor', 'ancient', 'modern', 'anonymous', 'narrator', 'voice', 'everyone', 'someone',
  'anyone', 'nobody', 'others', 'locals', 'witness', 'witnesses', 'survivor', 'survivors',
]);

function extractDistinctiveWords(text: string): string[] {
  return Array.from(
    new Set(
      (text || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w))
    )
  );
}

const ALIAS_NON_DISTINCTIVE_RE =
  /^(?:flock|herd|pack|group|team|crew|squad|band|swarm|troop|unit|major|captain|doctor|prof|professor|colonel|general|sergeant|sir|lord|lady|harbor|harbour|port|dock|wharf|pier|tower|castle|palace|hall|gate|court|street|lane|road|avenue|alley|square|plaza|park|bridge|river|lake|coast|beach|shore|cliff|cave|hill|ridge|valley|plain|field|forest|woods|jungle|desert|marsh|swamp|island|city|town|village|station|market|shop|tavern|inn|church|temple|shrine|abbey|cellar|attic|roof|rooftop|watchman|keeper|guard|warden|sentinel|scout|hunter|rider|runner|walker|maker|smith|king|queen|prince|princess|duke|baron|chief|mayor|governor|minister|judge|priest|monk|nurse|officer|agent|pilot|driver|sailor|soldier|farmer|baker|miner|worker|clerk|merchant|stranger|traveler|wanderer|beggar|thief|spy|ghost|spirit|shadow|phantom|knight|ranger|archer|wizard|mage|witch|elder|master|young|senior|junior|little|great|grand|high|deep|dark|bright|pale|cold|warm|wild|lone|last|first|north|south|east|west|upper|lower|inner|outer|central|royal|ancient|modern|iron|steel|brass|copper|bronze)$/;

const GROUP_TRAILING_WORD_RE =
  /(?:s|people|folk|crowd|group|team|crew|flock|herd|pack|swarm|unit|corps|force|forces|guards|troops)$/i;

function buildLocationSettingWords(bible?: StoryBible): Set<string> {
  return new Set(
    (bible?.locations || [])
      .flatMap((l) =>
        [l.name, l.visualLock, l.exteriorLock, l.interiorLock]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
      )
      .filter((w) => w.length >= 3)
  );
}

function buildCastTrailingWordCounts(bible?: StoryBible): Map<string, number> {
  const counts = new Map<string, number>();
  for (const member of bible?.cast || []) {
    const tokens = (member.name || '')
      .trim()
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    if (tokens.length >= 1) {
      const lastWord = tokens[tokens.length - 1];
      counts.set(lastWord, (counts.get(lastWord) || 0) + 1);
    }
  }
  return counts;
}

function hasUniqueSurnameAlias(
  exactName: string,
  maskedText: string,
  castTrailingWordCounts: Map<string, number>,
  locationSettingWords: Set<string>
): boolean {
  const nameTokens = exactName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (nameTokens.length < 2) return false;
  const surname = nameTokens[nameTokens.length - 1];
  const isUniqueSurname =
    surname.length >= 3 &&
    castTrailingWordCounts.get(surname) === 1 &&
    !ALIAS_NON_DISTINCTIVE_RE.test(surname) &&
    !GENERIC_WORDS.has(surname) &&
    !locationSettingWords.has(surname) &&
    !GROUP_TRAILING_WORD_RE.test(surname);
  if (!isUniqueSurname) return false;
  return new RegExp(`\\b${escapeRegExp(surname)}\\b`, 'i').test(maskedText);
}

function maskExactMatches(text: string, candidate: string): { matched: boolean; masked: string } {
  const re = new RegExp(`\\b${escapeRegExp(candidate)}\\b`, 'gi');
  if (!re.test(text)) {
    return { matched: false, masked: text };
  }
  re.lastIndex = 0;
  return {
    matched: true,
    masked: text.replace(re, (m) => ' '.repeat(m.length)),
  };
}

/**
 * Single crisp archetype cue for batch generation prompts (replaces verbose adaptation blocks).
 */
export function getConciseArchetypeDirective(archetype?: StoryArchetype): string {
  switch (archetype) {
    case 'science_anatomy_explainer':
      return 'Archetype focus (Science/Anatomy Explainer): visualize internal mechanisms, organs, forces, or processes directly with clean cutaways and visual cause-and-effect rather than generic talking-head rooms.';
    case 'what_if_speculative':
      return 'Archetype focus (What-If Speculative): escalate visible world consequences step by step across beats, keeping the changed physical rule consistent from scene to scene.';
    case 'listicle_fact_shorts':
      return 'Archetype focus (Listicle/Fact Short): give each fact or item a sharp, unmistakable hero visual with strong silhouette contrast so viewers can scan each beat immediately.';
    case 'historical_documentary':
      return 'Archetype focus (Historical Documentary): keep architecture, uniforms, tools, and lighting historically grounded to the stated era with no anachronistic modern fixtures.';
    case 'mystery_thriller':
      return 'Archetype focus (Mystery/Thriller): build tension through framed sightlines, shadow contrast, clue isolation, and restrained reveals without spoiling later clues early.';
    case 'character_narrative':
    default:
      return 'Archetype focus (Character Narrative): anchor every beat on observable physical action, interpersonal framing, and clear emotional progression through posture and gaze.';
  }
}

/**
 * Returns the active life-stage visual override for a cast member in a given 1-based scene index.
 */
export function findActiveAgeStageForCast(
  member: StoryBibleCastMember,
  sceneIndex: number
): StoryBibleCastAgeStage | undefined {
  const stages = member.ageStages;
  if (!stages || stages.length === 0) return undefined;
  return stages.find(
    (st) =>
      sceneIndex >= st.fromSceneIndex &&
      (st.untilSceneIndex === undefined || sceneIndex <= st.untilSceneIndex)
  );
}

/**
 * Builds copy-ready Character Turnaround and Empty Location Master Plate prompts
 * for Google Flow / Imagen Reference-to-Video with zero extra AI calls.
 */
const NON_HUMAN_CREATURE_RE =
  /\b(?:emu|emus|bird|birds|flock|herd|pack|swarm|dog|dogs|wolf|wolves|horse|horses|cattle|cow|cows|lion|tiger|bear|deer|elk|whale|shark|dolphin|eagle|hawk|owl|crow|raven|rat|rats|mouse|mice|snake|lizard|insect|bee|bees|ant|ants|spider|creature|beast|monster|dragon|dinosaur|animal|wildlife|fauna|fish|school\s+of|livestock)\b/i;

export function buildCharacterReferenceSheetPrompt(params: {
  name: string;
  visualLock: string;
  artStyle: string;
  aspectFlag: '--ar 16:9' | '--ar 9:16';
  stageLabel?: string;
}): string {
  const cleanLock = (params.visualLock || '').trim().replace(/[.,;:\s]+$/, '');
  const cleanStyle = (params.artStyle || 'cinematic storybook illustration').trim().replace(/[.,;:\s]+$/, '');
  const stagePrefix = params.stageLabel ? `${params.stageLabel} ` : '';
  const isCreature = NON_HUMAN_CREATURE_RE.test(`${params.name} ${cleanLock}`);
  if (isCreature) {
    return `Creature reference sheet of a single representative ${stagePrefix}${params.name}, showing front view, three-quarter view, and side profile on a clean plain neutral studio backdrop with even soft studio lighting, consistent silhouette proportions and exact locked appearance: ${cleanLock}, rendered in ${cleanStyle}. ${params.aspectFlag}`;
  }
  return `Character reference turnaround sheet of ${stagePrefix}${params.name}, showing front view, three-quarter view, and side profile standing in a neutral relaxed posture on a clean plain neutral studio backdrop with even soft studio lighting, consistent head-to-body proportions and exact locked appearance: ${cleanLock}, rendered in ${cleanStyle}. ${params.aspectFlag}`;
}

export function buildLocationReferenceSheetPrompt(params: {
  location: StoryBibleLocation;
  artStyle: string;
  defaultLighting: string;
  aspectFlag: '--ar 16:9' | '--ar 9:16';
}): string {
  const { location, artStyle, defaultLighting, aspectFlag } = params;
  const cleanLock = (location.visualLock || location.name || '').trim().replace(/[.,;:\s]+$/, '');
  const cleanStyle = (artStyle || 'cinematic storybook illustration').trim().replace(/[.,;:\s]+$/, '');
  const lighting = (location.moodTag || defaultLighting || 'natural directional lighting')
    .trim()
    .replace(/[.,;:\s]+$/, '');
  const locType = location.locationType === 'interior' ? 'interior' : 'exterior';
  const fixedList = (location.fixedElements || [])
    .map((el) => el.trim().replace(/[.,;:\s]+$/, ''))
    .filter(Boolean);
  const fixedClause =
    fixedList.length > 0 ? `, fixed spatial landmarks: ${fixedList.join('; ')}` : '';
  return `Empty wide eye-level establishing reference plate of ${location.name} (${locType}) with no people in frame, locked spatial layout and architecture: ${cleanLock}${fixedClause}, under ${lighting}, rendered in ${cleanStyle}. ${aspectFlag}`;
}

export function buildMasterReferenceSheets(
  bible?: StoryBible,
  format: StoryFormat = 'short',
  styleProfile?: StyleProfile
): { characters: MasterReferenceSheetItem[]; locations: MasterReferenceSheetItem[] } {
  if (!bible) return { characters: [], locations: [] };
  // Turnaround character sheets read clearest in 16:9 (3 side-by-side views); location plates match the project aspect ratio
  const locationAr: '--ar 16:9' | '--ar 9:16' = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const artStyle = styleProfile?.artStyle || bible.worldStyle || 'cinematic illustration';
  const defaultLighting = styleProfile?.lighting || bible.lighting || 'natural directional lighting';

  const characters: MasterReferenceSheetItem[] = [];
  for (const member of bible.cast || []) {
    const cleanName = (member.name || '').trim();
    const cleanLock = (member.visualLock || member.shortLock || '').trim();
    if (!cleanName || !cleanLock) continue;
    characters.push({
      id: `ref-char-${member.id}`,
      kind: 'character',
      title: cleanName,
      subtitle: member.role ? `${member.role} · Turnaround Sheet` : 'Turnaround Sheet',
      prompt: buildCharacterReferenceSheetPrompt({
        name: cleanName,
        visualLock: cleanLock,
        artStyle,
        aspectFlag: '--ar 16:9',
      }),
    });
    for (const st of member.ageStages || []) {
      const stageLock = (st.visualLock || st.shortLock || '').trim();
      if (!stageLock) continue;
      const stageTitle = st.stage.charAt(0).toUpperCase() + st.stage.slice(1);
      const range = st.untilSceneIndex
        ? `Scenes ${st.fromSceneIndex}-${st.untilSceneIndex}`
        : `From Scene ${st.fromSceneIndex}`;
      characters.push({
        id: `ref-char-${member.id}-${st.stage}-${st.fromSceneIndex}`,
        kind: 'character',
        title: `${cleanName} (${stageTitle})`,
        subtitle: `${range} · Turnaround Sheet`,
        prompt: buildCharacterReferenceSheetPrompt({
          name: cleanName,
          visualLock: stageLock,
          artStyle,
          aspectFlag: '--ar 16:9',
          stageLabel: st.stage,
        }),
      });
    }
  }

  const locations: MasterReferenceSheetItem[] = [];
  for (const loc of bible.locations || []) {
    const cleanName = (loc.name || '').trim();
    if (!cleanName) continue;
    locations.push({
      id: `ref-loc-${loc.id}`,
      kind: 'location',
      title: cleanName,
      subtitle: `${loc.locationType === 'interior' ? 'Interior' : 'Exterior'} · Empty Master Plate`,
      prompt: buildLocationReferenceSheetPrompt({
        location: loc,
        artStyle,
        defaultLighting,
        aspectFlag: locationAr,
      }),
    });
  }

  return { characters, locations };
}

/**
 * Builds the reference-attachment list for Google Flow / image tools with zero extra AI calls.
 */
export function resolveBeatReferences(
  beat: Beat,
  bible?: StoryBible
): BeatReferenceSummary {
  if (!bible) {
    return { cast: [], props: [], all: [] };
  }
  const promptText = [beat.startFramePrompt || '', beat.imagePrompt || '', beat.visualJob || '']
    .join(' ')
    .trim();
  const promptAndSpan = `${promptText} ${beat.textSpan || ''}`;

  const castById = new Map((bible.cast || []).map((c) => [c.id, c]));
  const seenCastIds = new Set<string>();
  const cast: string[] = [];

  for (const cid of beat.castIds || []) {
    const member = castById.get(cid);
    if (member && !seenCastIds.has(member.id)) {
      seenCastIds.add(member.id);
      cast.push(member.name);
    }
  }

  const locationSettingWords = buildLocationSettingWords(bible);
  const castTrailingWordCounts = buildCastTrailingWordCounts(bible);
  const sortedCast = [...(bible.cast || [])].sort(
    (a, b) => (b.name || '').trim().length - (a.name || '').trim().length
  );

  // Pass 1: Match full exact Continuity Sheet cast names longest-first and mask them
  let maskedCastPrompt = promptText;
  for (const member of sortedCast) {
    const name = (member.name || '').trim();
    if (name.length < 2) continue;
    const exactRes = maskExactMatches(maskedCastPrompt, name);
    if (exactRes.matched) {
      maskedCastPrompt = exactRes.masked;
      if (!seenCastIds.has(member.id)) {
        seenCastIds.add(member.id);
        cast.push(name);
      }
    }
  }

  // Pass 2: Evaluate unique surname-only aliases on the masked remainder (a4947b8 guards)
  for (const member of sortedCast) {
    if (seenCastIds.has(member.id)) continue;
    const name = (member.name || '').trim();
    if (name.length < 2) continue;
    if (
      hasUniqueSurnameAlias(
        name,
        maskedCastPrompt,
        castTrailingWordCounts,
        locationSettingWords
      )
    ) {
      seenCastIds.add(member.id);
      cast.push(name);
    }
  }

  const loc = beat.locationId
    ? (bible.locations || []).find((l) => l.id === beat.locationId)
    : undefined;
  const location = loc?.name ? loc.name.trim() : undefined;

  const props: string[] = [];
  const seenProps = new Set<string>();
  const sortedProps = [...(bible.props || [])].sort(
    (a, b) => (b.name || '').trim().length - (a.name || '').trim().length
  );

  // Pass 1: Match full exact prop names longest-first and mask them before partial fallbacks
  let maskedPropPromptAndSpan = promptAndSpan;
  let maskedPropPromptText = promptText;
  for (const prop of sortedProps) {
    const pname = (prop.name || '').trim();
    if (pname.length < 3 || seenProps.has(prop.id)) continue;
    const fullRes = maskExactMatches(maskedPropPromptAndSpan, pname);
    if (fullRes.matched) {
      maskedPropPromptAndSpan = fullRes.masked;
      maskedPropPromptText = maskExactMatches(maskedPropPromptText, pname).masked;
      seenProps.add(prop.id);
      props.push(pname);
    }
  }

  // Pass 2: Partial multi-word fallback against masked prompt text only
  for (const prop of sortedProps) {
    const pname = (prop.name || '').trim();
    if (pname.length < 3 || seenProps.has(prop.id)) continue;
    const words = pname
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w));
    if (words.length >= 2) {
      const matched = words.filter((w) =>
        new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i').test(maskedPropPromptText)
      );
      if (matched.length >= 2) {
        seenProps.add(prop.id);
        props.push(pname);
      }
    }
  }

  const all = [...cast, ...(location ? [location] : []), ...props];
  return { cast, location, props, all };
}

export function formatAttachReferencesLine(beat: Beat, bible?: StoryBible): string {
  return resolveBeatReferences(beat, bible).all.join(', ');
}

interface StateContradictionPair {
  activeStateRe: RegExp;
  contradictPromptRe: RegExp;
  label: string;
}

const STATE_CONTRADICTION_PAIRS: ReadonlyArray<StateContradictionPair> = [
  {
    activeStateRe: /\b(?:broken|shattered|smashed|cracked\s+open|snapped\s+in\s+half|destroyed|crushed)\b/i,
    contradictPromptRe: /\b(?:intact|unbroken|pristine|undamaged|whole|sealed\s+shut|mint\s+condition)\b/i,
    label: 'broken/shattered vs. intact',
  },
  {
    activeStateRe: /\b(?:opened|pried\s+open|wide\s+open|unsealed|unshackled|unlocked)\b/i,
    contradictPromptRe: /\b(?:tightly\s+closed|sealed\s+shut|padlocked\s+shut|firmly\s+locked|unopened|still\s+sealed)\b/i,
    label: 'open/unsealed vs. closed/sealed',
  },
  {
    activeStateRe: /\b(?:burned|charred|scorched|ash|ashes|burnt\s+out|ruined\s+by\s+fire)\b/i,
    contradictPromptRe: /\b(?:freshly\s+painted|pristine|spotless|unburned|intact\s+wooden)\b/i,
    label: 'burned/charred vs. pristine/unburned',
  },
  {
    activeStateRe: /\b(?:flooded|submerged|underwater|filled\s+with\s+water|soaked\s+through)\b/i,
    contradictPromptRe: /\b(?:bone\s+dry|completely\s+dry|dusty\s+dry\s+floor|sun-baked\s+floor)\b/i,
    label: 'flooded/submerged vs. dry',
  },
  {
    activeStateRe: /\b(?:empty|drained|hollow|vacated|cleared\s+out)\b/i,
    contradictPromptRe: /\b(?:brimming\s+with|overflowing\s+with|packed\s+full\s+of|filled\s+to\s+the\s+brim)\b/i,
    label: 'empty/drained vs. overflowing',
  },
];

function stripEmbeddedSubtitleText(text: string): string {
  return (text || '')
    .replace(/Embedded\s+subtitle\s+overlay\s+reading\s*"[^"]*"[\s\S]*?(?=\s*--ar\b|$)/gi, '')
    .replace(/Keep\s+the\s+embedded\s+subtitle\s*"[^"]*"[\s\S]*$/gi, '')
    .trim();
}

/**
 * Checks whether a withheld secret leaks into beats before its revealSceneIndex.
 */
export function findWithheldSpoilerIssues(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const secrets = bible.withheldSecrets || [];
  if (secrets.length === 0) return [];
  const issues: SharedStoryCheckIssue[] = [];

  for (const entry of secrets) {
    const keywords = extractDistinctiveWords(entry.secret);
    if (keywords.length < 2) continue;
    const minMatches = keywords.length >= 4 ? 3 : 2;
    for (const sc of scenes) {
      if (sc.index >= entry.revealSceneIndex) continue;
      for (const bt of sc.beats || []) {
        const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt)).toLowerCase();
        if (!promptVisual) continue;
        // Skip words already present inside this beat's own narration (don't penalize literal narration match)
        const spanLow = (bt.textSpan || '').toLowerCase();
        const leaked = keywords.filter(
          (kw) =>
            new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(promptVisual) &&
            !new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(spanLow)
        );
        if (leaked.length >= minMatches) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: bt.beatIndex,
            code: 'withheld_spoiler',
            message: `Reveals withheld detail ("${entry.secret}") before Scene ${entry.revealSceneIndex} (matched: ${leaked.slice(0, 3).join(', ')}).`,
          });
        }
      }
    }
  }
  return issues;
}

/**
 * High-precision irreversible prop & location state contradiction checker.
 */
export function findPropAndLocationStateContradictions(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const issues: SharedStoryCheckIssue[] = [];
  const propsById = new Map((bible.props || []).map((p) => [p.id, p]));
  const locsById = new Map((bible.locations || []).map((l) => [l.id, l]));

  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt));
      if (!promptVisual) continue;

      for (const ps of bible.propStates || []) {
        if (sc.index < ps.fromSceneIndex) continue;
        if (ps.untilSceneIndex !== undefined && sc.index > ps.untilSceneIndex) continue;
        const prop = propsById.get(ps.propId);
        if (!prop) continue;
        const propKeywords = extractDistinctiveWords(prop.name);
        if (propKeywords.length === 0) continue;
        const propMentioned =
          new RegExp(`\\b${escapeRegExp(prop.name)}\\b`, 'i').test(promptVisual) ||
          propKeywords.some((kw) => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(promptVisual));
        if (!propMentioned) continue;

        // Check clauses mentioning this prop so unrelated objects don't trigger false positives
        const clauses = promptVisual.split(/[.!?;]+/);
        for (const pair of STATE_CONTRADICTION_PAIRS) {
          if (!pair.activeStateRe.test(ps.state)) continue;
          const badClause = clauses.find(
            (cl) =>
              (new RegExp(`\\b${escapeRegExp(prop.name)}\\b`, 'i').test(cl) ||
                propKeywords.some((kw) => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(cl))) &&
              pair.contradictPromptRe.test(cl)
          );
          if (badClause) {
            issues.push({
              sceneIndex: sc.index,
              beatIndex: bt.beatIndex,
              code: 'prop_state_contradiction',
              message: `${prop.name} should stay "${ps.state}" from Scene ${ps.fromSceneIndex}, but the prompt shows conflicting wording (${pair.label}).`,
            });
            break;
          }
        }
      }

      for (const ls of bible.locationStates || []) {
        if (sc.index < ls.fromSceneIndex) continue;
        if (ls.untilSceneIndex !== undefined && sc.index > ls.untilSceneIndex) continue;
        if (bt.locationId && bt.locationId !== ls.locationId) continue;
        const loc = locsById.get(ls.locationId);
        if (!loc) continue;
        if (!bt.locationId && !new RegExp(`\\b${escapeRegExp(loc.name)}\\b`, 'i').test(promptVisual)) {
          continue;
        }
        for (const pair of STATE_CONTRADICTION_PAIRS) {
          if (!pair.activeStateRe.test(ls.state)) continue;
          if (pair.contradictPromptRe.test(promptVisual)) {
            issues.push({
              sceneIndex: sc.index,
              beatIndex: bt.beatIndex,
              code: 'location_state_contradiction',
              message: `${loc.name} should reflect "${ls.state}" from Scene ${ls.fromSceneIndex}, but the prompt contradicts that state (${pair.label}).`,
            });
            break;
          }
        }
      }
    }
  }
  return issues;
}

/**
 * High-precision grounding check: flags beats whose narration explicitly names a known
 * Story Bible character (first name) or multi-word prop without referencing it in the prompt.
 */
export function findMissingNamedEntityIssues(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const issues: SharedStoryCheckIssue[] = [];

  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const span = (bt.textSpan || '').trim();
      if (!span) continue;
      // Skip tight close-ups of hands/eyes/objects when checking missing character names
      const shotLow = (bt.shotType || '').toLowerCase();
      const isExtremeCloseUp = shotLow.includes('extreme close-up');
      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt));
      const focusText = bt.visualJob || '';
      const combinedVisual = `${promptVisual} ${focusText}`;

      if (!isExtremeCloseUp) {
        const castIdsInBeat = new Set(bt.castIds || []);
        for (const member of bible.cast || []) {
          if (member.firstSceneIndex && sc.index < member.firstSceneIndex) continue;
          const firstName = (member.name || '').trim().split(/\s+/)[0];
          if (!firstName || firstName.length < 3) continue;
          if (FIRST_NAME_BLOCKLIST.has(firstName.toLowerCase())) continue;
          // Require capitalized proper-noun match inside narration to avoid common-word collisions (e.g. "Mark", "Will", "Grace", "Rose")
          const exactCaseFirst = new RegExp(`\\b${escapeRegExp(firstName)}\\b`);
          if (!exactCaseFirst.test(span)) continue;
          // Skip possessive mentions of an absent owner like "Clara's letter" when framing the object alone
          const nonPossessiveMatch = new RegExp(`\\b${escapeRegExp(firstName)}\\b(?!'s\\b)`).test(span);
          if (!nonPossessiveMatch) continue;

          const hasCastId = castIdsInBeat.has(member.id);
          const hasNameInPrompt = new RegExp(`\\b${escapeRegExp(firstName)}\\b`, 'i').test(combinedVisual);
          if (!hasCastId && !hasNameInPrompt) {
            issues.push({
              sceneIndex: sc.index,
              beatIndex: bt.beatIndex,
              code: 'missing_named_entity',
              message: `Narration names ${member.name}, but neither castIds nor the prompt depicts ${firstName}.`,
            });
          }
        }
      }

      for (const prop of bible.props || []) {
        if (prop.firstSceneIndex && sc.index < prop.firstSceneIndex) continue;
        const propName = (prop.name || '').trim();
        const words = propName.split(/\s+/).filter(Boolean);
        // High-precision: only enforce multi-word prop names or unambiguous 6+ char single-word names
        if (words.length < 2 && propName.length < 6) continue;
        const propNamedInSpan = new RegExp(`\\b${escapeRegExp(propName)}\\b`, 'i').test(span);
        if (!propNamedInSpan) continue;
        // Skip negation ("without the brass key", "no sign of the leather diary")
        if (
          new RegExp(`\\b(?:no|without|never|missing|lost|gone)\\s+(?:sign\\s+of\\s+)?(?:the\\s+|a\\s+|an\\s+|his\\s+|her\\s+|their\\s+)?${escapeRegExp(propName)}\\b`, 'i').test(span)
        ) {
          continue;
        }
        const propKeywords = extractDistinctiveWords(propName);
        const presentInPrompt =
          new RegExp(`\\b${escapeRegExp(propName)}\\b`, 'i').test(combinedVisual) ||
          (propKeywords.length >= 2 &&
            propKeywords.filter((kw) => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(combinedVisual)).length >=
              Math.min(2, propKeywords.length));
        if (!presentInPrompt) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: bt.beatIndex,
            code: 'missing_named_entity',
            message: `Narration explicitly mentions "${propName}", but the prompt omits it.`,
          });
        }
      }
    }
  }
  return issues;
}

/**
 * Flags Wide and Medium beats that completely omit all locked fixedElements from their active location.
 */
export function findMissingLocationAnchorIssues(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const locsById = new Map((bible.locations || []).map((l) => [l.id, l]));
  const issues: SharedStoryCheckIssue[] = [];

  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const shotLow = (bt.shotType || '').toLowerCase();
      if (
        /close[\s-]+up/.test(shotLow) ||
        shotLow.includes('macro') ||
        shotLow.includes('over-the-shoulder') ||
        /\b(?:insert|detail)\b/.test(shotLow)
      ) {
        continue;
      }
      if (!bt.locationId) continue;
      const loc = locsById.get(bt.locationId);
      const fixed = (loc?.fixedElements || []).map((e) => e.trim()).filter(Boolean);
      if (!loc || fixed.length < 2) continue;

      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt)).toLowerCase();
      if (!promptVisual) continue;

      const elementKeywordsList = fixed
        .map((el) => extractDistinctiveWords(el))
        .filter((kws) => kws.length > 0);
      if (elementKeywordsList.length < 2) continue;

      const matchedElements = elementKeywordsList.filter((kws) =>
        kws.some((kw) => {
          const base = escapeRegExp(kw);
          // Match simple English plurals (row/rows, arch/arches, balcony/balconies)
          const pluralRe = kw.endsWith('y') && kw.length > 3
            ? new RegExp(`\\b${escapeRegExp(kw.slice(0, -1))}(?:y|ies)\\b`, 'i')
            : new RegExp(`\\b${base}(?:s|es)?\\b`, 'i');
          return pluralRe.test(promptVisual);
        })
      ).length;

      if (matchedElements === 0) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: bt.beatIndex,
          code: 'missing_location_anchor',
          message: `${loc.name} is missing its fixed spatial landmarks on a ${bt.shotType || 'Medium/Wide'} beat; include 1-2 brief anchors (${fixed.slice(0, 3).join('; ')}).`,
        });
      }
    }
  }
  return issues;
}

const EXPLICIT_SETTING_PHRASE_RE =
  /\b(?:inside|in|into|on|at)\s+(?:the\s+|a\s+|an\s+|his\s+|her\s+|their\s+)?(kitchen|bedroom|bathroom|courtroom|classroom|hospital\s+room|hospital\s+ward|train\s+platform|train\s+station|subway\s+station|subway\s+platform|library|church|cathedral|basement|cellar|attic|elevator|harbor|dock|rooftop|forest|jungle|desert|beach|shoreline|alley|alleyway|office|laboratory|lab|prison\s+cell|dungeon|throne\s+room|throne\s+hall|cockpit|cabin|bridge|tavern|barn|garage|workshop|warehouse|greenhouse|cemetery|graveyard|observatory|lighthouse)\b/gi;

const SCENE_MOVEMENT_CUE_RE =
  /\b(?:walk(?:s|ed|ing)?\s+(?:into|out|to|toward)|step(?:s|ped|ping)?\s+(?:into|outside|out|onto)|enter(?:s|ed|ing)?|rush(?:es|ed|ing)?\s+(?:into|out|to)|ran\s+(?:into|out|to)|arriv(?:e|es|ed|ing)\s+(?:at|in)|meanwhile|cut\s+to|across\s+town|outside\s+the|inside\s+the|back\s+(?:at|in|inside))\b/i;

/**
 * Flags invalid/unrecognized locationIds, scenePlan mismatches without movement cues,
 * and explicit narration setting phrases that point to a different Story Bible location.
 */
export function findSceneSettingMismatchIssues(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const issues: SharedStoryCheckIssue[] = [];
  const locs = bible.locations || [];
  if (locs.length === 0) return issues;

  const locsById = new Map(locs.map((l) => [l.id, l]));
  const planByScene = new Map((bible.scenePlan || []).map((p) => [p.sceneIndex, p]));

  for (const sc of scenes) {
    const planned = planByScene.get(sc.index);
    const plannedLoc = planned ? locsById.get(planned.locationId) : undefined;
    const sceneHasMovement = SCENE_MOVEMENT_CUE_RE.test(sc.narratorLine || '');

    for (const bt of sc.beats || []) {
      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt));
      const span = (bt.textSpan || '').trim();

      // 1. Unknown/unrecognized locationId emitted by model
      if (bt.rawInvalidLocationId) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: bt.beatIndex,
          code: 'scene_setting_mismatch',
          message: `Unrecognized locationId "${bt.rawInvalidLocationId}" is not in the Story Bible; assign a valid location (${locs.map((l) => l.id).join(', ')}).`,
        });
        continue;
      }

      // 2. Explicit setting phrase in beat narration conflicts with chosen locationId while another Bible location matches
      if (locs.length >= 2 && span && bt.locationId) {
        const currentLoc = locsById.get(bt.locationId);
        const currentText = `${currentLoc?.name || ''} ${currentLoc?.visualLock || ''}`.toLowerCase();
        EXPLICIT_SETTING_PHRASE_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        let flaggedExplicit = false;
        while ((match = EXPLICIT_SETTING_PHRASE_RE.exec(span)) !== null) {
          const phrase = match[1].toLowerCase().trim();
          const phraseRe = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'i');
          if (phraseRe.test(currentText) || phraseRe.test(promptVisual)) continue;
          const matchingOtherLoc = locs.find(
            (l) =>
              l.id !== bt.locationId &&
              (!l.firstSceneIndex || sc.index >= l.firstSceneIndex) &&
              phraseRe.test(`${l.name} ${l.visualLock}`.toLowerCase())
          );
          if (matchingOtherLoc) {
            issues.push({
              sceneIndex: sc.index,
              beatIndex: bt.beatIndex,
              code: 'scene_setting_mismatch',
              message: `Narration places this beat at "${phrase}", which matches ${matchingOtherLoc.name} (${matchingOtherLoc.id}), not ${currentLoc?.name || bt.locationId}.`,
            });
            flaggedExplicit = true;
            break;
          }
        }
        if (flaggedExplicit) continue;
      }

      // 3. Scene Plan mismatch when scene narration has no transition cue and beat narration doesn't name the alternate location
      if (
        plannedLoc &&
        !sceneHasMovement &&
        bt.locationId &&
        bt.locationId !== plannedLoc.id &&
        (!plannedLoc.firstSceneIndex || sc.index >= plannedLoc.firstSceneIndex)
      ) {
        const chosenLoc = locsById.get(bt.locationId);
        const chosenWords = extractDistinctiveWords(chosenLoc?.name || '');
        const spanMentionsChosen =
          chosenLoc &&
          (new RegExp(`\\b${escapeRegExp(chosenLoc.name)}\\b`, 'i').test(span) ||
            chosenWords.some((w) => new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i').test(span)));
        if (!spanMentionsChosen) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: bt.beatIndex,
            code: 'scene_setting_mismatch',
            message: `Scene ${sc.index} is planned at ${plannedLoc.name} (${plannedLoc.id}), but Beat ${bt.beatIndex} drifted to ${chosenLoc?.name || bt.locationId}.`,
          });
        }
      }
    }
  }
  return issues;
}

const FLAT_EMOTION_LABEL_RE =
  /\b(?:(?:looks?|looking)\s+(?:very\s+|deeply\s+|visibly\s+)?(?:scared|terrified|frightened|sad|angry|furious|happy|worried|anxious|shocked|stunned|confused|nervous|devastated|upset|miserable|relieved|proud|guilty|jealous)|(?:a|an|with\s+(?:a|an))\s+(?:scared|terrified|frightened|sad|angry|furious|happy|worried|anxious|shocked|stunned|confused|nervous|devastated|upset)\s+(?:look|expression|face))\b/i;

const CONCRETE_FACIAL_CUE_RE =
  /\b(?:furrowed\s+brows?|knitted\s+brows?|raised\s+eyebrows?|raised\s+brows?|arched\s+brows?|drawn\s+brows?|brows?\s+(?:knitted|drawn|furrowed|pinched|pulled)|narrowed\s+eyes?|wide(?:ned)?\s+eyes\b|wide-eyed\b|squint(?:s|ing)?|eyelids?|clenched\s+jaw|tight(?:ened)?\s+jaw|set\s+jaw|slack\s+jaw|parted\s+lips?|pressed\s+lips?|tight(?:ened)?\s+lips?|pursed\s+lips?|quivering\s+lips?|trembling\s+lips?|flared\s+nostrils?|creased\s+forehead|taut\s+cheeks?|drawn\s+cheeks?|tear[-\s]rimmed|wet\s+lashes|gaze\s+(?:fixed|locked|darting|lowered|dropping|averted|trained)|staring\s+(?:down|up|straight|fixedly|blankly)|eyes?\s+(?:fixed|locked|darting|widening|narrowing|glistening|brimming)|head\s+tilted|chin\s+(?:tucked|lifted|trembling)|corners?\s+of\s+(?:his|her|their)\s+mouth)\b/i;

/**
 * Flags flat emotion labels ("looks scared", "sad expression", "angry face")
 * when the prompt omits concrete physical facial-muscle cues.
 */
export function findFlatEmotionLabelIssues(
  scenes: Scene[],
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const issues: SharedStoryCheckIssue[] = [];
  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt));
      if (!promptVisual) continue;
      const flatMatch = promptVisual.match(FLAT_EMOTION_LABEL_RE);
      if (flatMatch && !CONCRETE_FACIAL_CUE_RE.test(promptVisual)) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: bt.beatIndex,
          code: 'flat_emotion_label',
          message: `Flat emotion label ("${flatMatch[0]}") without physical facial cues; replace with concrete brows, eyelids, jaw, lip, or gaze details.`,
        });
      }
    }
  }
  return issues;
}

/**
 * Checks that active Cast members and Locations appear by their EXACT Continuity Sheet
 * name inside each Image Prompt / Video Start Frame so Storyboard Runner's exact-name
 * auto-attachment connects Ready reference plates reliably.
 */
export function findExactReferenceNameIssues(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const issues: SharedStoryCheckIssue[] = [];
  const locsById = new Map((bible.locations || []).map((l) => [l.id, l]));
  const locationSettingWords = buildLocationSettingWords(bible);
  const castTrailingWordCounts = buildCastTrailingWordCounts(bible);
  const sortedCast = [...(bible.cast || [])].sort(
    (a, b) => (b.name || '').trim().length - (a.name || '').trim().length
  );

  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt));
      if (!promptVisual) continue;
      const shotLow = (bt.shotType || '').toLowerCase();
      const isExtremeCloseUp = /extreme\s+close[\s-]+up/.test(shotLow) || shotLow.includes('macro');
      const isTightCloseUp = /close[\s-]+up/.test(shotLow) || shotLow.includes('macro');

      // Cast exact-name check: only when beat explicitly claims the cast member in castIds (non-ECU)
      // or mentions a unique personal surname alias without using the exact Continuity Sheet name.
      if (!isExtremeCloseUp) {
        const missingCastNames: string[] = [];
        const checkedCast = new Set<string>();
        const activeCastIds = new Set(bt.castIds || []);

        // Pass 1: Match full exact Continuity Sheet cast names longest-first and mask them
        let maskedCastPrompt = promptVisual;
        const exactMatchedCastIds = new Set<string>();
        for (const member of sortedCast) {
          const exactName = (member.name || '').trim();
          if (exactName.length < 2) continue;
          const exactRes = maskExactMatches(maskedCastPrompt, exactName);
          if (exactRes.matched) {
            maskedCastPrompt = exactRes.masked;
            exactMatchedCastIds.add(member.id);
          }
        }

        // Pass 2: Check remaining cast members for unique surname aliases or claimed castIds
        for (const member of bible.cast || []) {
          if (member.firstSceneIndex && sc.index < member.firstSceneIndex) continue;
          const exactName = (member.name || '').trim();
          if (exactName.length < 2 || checkedCast.has(member.id) || exactMatchedCastIds.has(member.id)) continue;

          const claimedById = activeCastIds.has(member.id);
          const mentionsAlias = hasUniqueSurnameAlias(
            exactName,
            maskedCastPrompt,
            castTrailingWordCounts,
            locationSettingWords
          );

          // Flag if the prompt uses a unique personal surname (like "Meredith" for "Major Meredith")
          // OR if it explicitly claims a castId on a non-close-up beat without naming them.
          // Multi-word leading/modifier tokens never match standalone.
          if (mentionsAlias || (claimedById && !isTightCloseUp)) {
            checkedCast.add(member.id);
            missingCastNames.push(exactName);
          }
        }
        if (missingCastNames.length > 0) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: bt.beatIndex,
            code: 'missing_exact_reference_name',
            message: `Include exact Continuity Sheet name${missingCastNames.length > 1 ? 's' : ''} (${missingCastNames.map((n) => `"${n}"`).join(', ')}) so reference auto-attachment matches.`,
          });
        }
      }

      // Location exact-name check on Wide and Medium beats
      if (!isTightCloseUp && bt.locationId) {
        const loc = locsById.get(bt.locationId);
        const locName = (loc?.name || '').trim();
        if (loc && locName.length >= 3) {
          const hasExactLoc = new RegExp(`\\b${escapeRegExp(locName)}\\b`, 'i').test(promptVisual);
          if (!hasExactLoc) {
            issues.push({
              sceneIndex: sc.index,
              beatIndex: bt.beatIndex,
              code: 'missing_exact_reference_name',
              message: `Include exact location name "${locName}" on this ${bt.shotType || 'Wide/Medium'} beat so the location reference auto-attaches.`,
            });
          }
        }
      }
    }
  }
  return issues;
}

const ACTIVE_SUBJECT_NAR_RE =
  /\b(?:war|operation|military|army|soldier|soldiers|troops|battle|invasion|migration|migrating|flock|herd|swarms?|attacks?|march(?:ed|es|ing)?|deploy(?:ed|s|ing)?|gun|guns|fire|fired|charge|charged|chase|chased|running|fleeing)\b/i;

/**
 * Flags runs of 3+ consecutive empty establishing/landscape beats (zero cast in frame)
 * when the narration has already introduced an active conflict, operation, migration, or group.
 */
export function findEmptyEstablishingRunIssues(
  scenes: Scene[],
  bible: StoryBible,
  getPromptText: (beat: Beat) => string
): SharedStoryCheckIssue[] {
  const issues: SharedStoryCheckIssue[] = [];
  if ((bible.cast || []).length === 0) return issues;
  let emptyRun = 0;

  for (const sc of scenes) {
    for (const bt of sc.beats || []) {
      const promptVisual = stripEmbeddedSubtitleText(getPromptText(bt));
      const shotLow = (bt.shotType || '').toLowerCase();
      const isWide = shotLow.includes('wide') || shotLow.includes('establishing');
      const hasCastId = (bt.castIds || []).length > 0;
      const hasAnyCastWord = (bible.cast || []).some((c) => {
        const words = (c.name || '')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && !/^(?:flock|herd|pack|group|team|crew|squad)$/.test(w));
        return words.some((w) => new RegExp(`\\b${escapeRegExp(w)}(?:s|es)?\\b`, 'i').test(promptVisual));
      });
      const hasEmptyPhrase = /\bno\s+(?:people|characters|figures|soldiers|birds|animals)\b|\bempty\s+(?:field|landscape|plain|road|street|room)\b/i.test(promptVisual);

      if (isWide && (!hasCastId && !hasAnyCastWord || hasEmptyPhrase)) {
        emptyRun += 1;
        if (emptyRun >= 3 && ACTIVE_SUBJECT_NAR_RE.test(`${bt.textSpan || ''} ${sc.narratorLine || ''}`)) {
          issues.push({
            sceneIndex: sc.index,
            beatIndex: bt.beatIndex,
            code: 'empty_establishing_run',
            message: `${emptyRun} consecutive empty wide establishing shots; introduce visible subjects, military/action cues, or a tighter focal detail fitting the narration.`,
          });
        }
      } else {
        emptyRun = 0;
      }
    }
  }
  return issues;
}

function joinNaturalNames(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

function replaceStandaloneAliasOutsideExact(
  text: string,
  exactName: string,
  alias: string
): { text: string; replaced: boolean } {
  const exactRe = new RegExp(`\\b${escapeRegExp(exactName)}\\b`, 'gi');
  const aliasRe = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'gi');
  const segments: Array<{ value: string; isExact: boolean }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = exactRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ value: text.slice(lastIndex, match.index), isExact: false });
    }
    segments.push({ value: match[0], isExact: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ value: text.slice(lastIndex), isExact: false });
  }

  let replaced = false;
  const rebuilt = segments
    .map((seg) => {
      if (seg.isExact) return seg.value;
      return seg.value.replace(aliasRe, () => {
        replaced = true;
        return exactName;
      });
    })
    .join('');

  return { text: rebuilt, replaced };
}

const TRAILING_STYLE_SENTENCE_RE =
  /([.!?])(\s+)((?:(?:Rendered|Illustrated|Styled|Painted|Drawn|Crafted)\s+in|(?:Art|Visual)\s+style\s*:|Style\s*:|In\s+the\s+style\s+of|Faithful\s+to|Clean,|Bold\s+cartoon\s+outlines,|Hand-drawn\s+2D\s+linework|Handcrafted\s+tactile\s+miniature|Cohesive\s+stylized\s+3D|Grounded\s+natural\s+optics)[^.!?]*[.!?]?)$/i;

const TRAILING_STYLE_CLAUSE_RE =
  /(,\s*(?:(?:rendered|illustrated|styled|painted|drawn|crafted)\s+in|in\s+the\s+style\s+of|faithful\s+to)[^.!?]*[.!?]?)$/i;

const STYLE_INTRODUCER_RE =
  /(?:(?:rendered|illustrated|styled|painted|drawn|crafted)\s+in|in\s+the\s+style\s+of|faithful\s+to|(?:art|visual)\s+style\s*:|style\s*:)\s*$/i;

function splitTrailingStyleSuffix(
  body: string,
  artStyle?: string
): { mainBody: string; styleSuffix: string } {
  const cleanStyle = (artStyle || '').trim().replace(/[.,;:\s]+$/, '');
  if (cleanStyle.length >= 4) {
    const styleRe = new RegExp(escapeRegExp(cleanStyle), 'gi');
    let match: RegExpExecArray | null;
    let lastEndMatch: RegExpExecArray | null = null;
    while ((match = styleRe.exec(body)) !== null) {
      const after = body.slice(match.index + match[0].length);
      // Match when artStyle ends the prompt OR is followed only by inline modifier clauses
      // (e.g. "with matte shading and clean edges.") inside the same final sentence.
      if (/^(?:[\s,;]+(?:with|featuring|in|and|using)\b[^.!?]*)?[.!?,\s]*$/i.test(after)) {
        lastEndMatch = match;
      }
    }
    if (lastEndMatch && lastEndMatch.index > 0) {
      let splitIdx = lastEndMatch.index;
      const before = body.slice(0, splitIdx);
      const introMatch = before.match(STYLE_INTRODUCER_RE);
      if (introMatch && introMatch.index !== undefined) {
        splitIdx = introMatch.index;
      }
      const prefix = body.slice(0, splitIdx);
      const sentBoundary = prefix.match(/([.!?])(\s+)$/);
      if (sentBoundary && sentBoundary.index !== undefined) {
        const cutAt = sentBoundary.index + sentBoundary[1].length;
        const mainBody = body.slice(0, cutAt).trimEnd();
        const styleSuffix = body.slice(cutAt);
        if (mainBody) return { mainBody, styleSuffix };
      }
      const commaBoundary = prefix.match(/(,\s*)$/);
      if (commaBoundary && commaBoundary.index !== undefined) {
        const mainBody = body.slice(0, commaBoundary.index).trimEnd();
        const styleSuffix = body.slice(commaBoundary.index);
        if (mainBody) return { mainBody, styleSuffix };
      }
      if (prefix.trim()) {
        return { mainBody: prefix.trimEnd(), styleSuffix: body.slice(splitIdx) };
      }
    }
  }

  const sentMatch = body.match(TRAILING_STYLE_SENTENCE_RE);
  if (sentMatch && sentMatch.index !== undefined) {
    const cutAt = sentMatch.index + sentMatch[1].length;
    const mainBody = body.slice(0, cutAt).trimEnd();
    const styleSuffix = body.slice(cutAt);
    if (mainBody) return { mainBody, styleSuffix };
  }

  const clauseMatch = body.match(TRAILING_STYLE_CLAUSE_RE);
  if (clauseMatch && clauseMatch.index !== undefined) {
    const mainBody = body.slice(0, clauseMatch.index).trimEnd();
    const styleSuffix = body.slice(clauseMatch.index);
    if (mainBody) return { mainBody, styleSuffix };
  }

  return { mainBody: body, styleSuffix: '' };
}

/**
 * Pure deterministic 0-API-call post-pass that anchors exact Continuity Sheet
 * location and active cast names into a beat prompt while preserving trailing
 * artStyle suffixes, `--ar X:Y` flags, and embedded subtitle directives.
 */
export function ensureExactReferenceNames(params: {
  prompt: string;
  location?: StoryBibleLocation;
  activeCast?: StoryBibleCastMember[];
  shotType?: string;
  allCast?: StoryBibleCastMember[];
  artStyle?: string;
}): string {
  const original = params.prompt || '';
  if (!original.trim()) return original;

  // Preserve trailing --ar flag and optional embedded subtitle tail
  let body = original;
  let arSuffix = '';
  const arMatch = body.match(/(\s*--ar\s+\d+\s*:\s*\d+)\s*$/i);
  if (arMatch) {
    arSuffix = arMatch[1];
    body = body.slice(0, body.length - arMatch[0].length);
  }

  let subtitleSuffix = '';
  const subtitleMatch = body.match(/(\s*Embedded\s+subtitle\s+overlay\s+reading\s*"[^"]*"[\s\S]*)$/i);
  if (subtitleMatch) {
    subtitleSuffix = subtitleMatch[1];
    body = body.slice(0, body.length - subtitleMatch[0].length);
  }

  body = body.trim();
  if (!body) return original;

  const shotLow = (params.shotType || '').toLowerCase();
  const isExtremeCloseUp =
    /extreme\s+close[\s-]+up/.test(shotLow) || /\b(?:macro|insert|detail)\b/.test(shotLow);
  const isTightCloseUp = /close[\s-]+up/.test(shotLow) || isExtremeCloseUp;

  const additions: string[] = [];

  // a) Location anchor (skip on close-up, medium close-up, extreme close-up, macro, insert, detail)
  const locName = (params.location?.name || '').trim();
  if (!isTightCloseUp && locName) {
    const hasExactLoc = new RegExp(`\\b${escapeRegExp(locName)}\\b`, 'i').test(body);
    if (!hasExactLoc) {
      const prep = params.location?.locationType === 'interior' ? 'inside' : 'at';
      additions.push(`${prep} ${locName}`);
    }
  }

  // b) Active cast anchor:
  //    - Always allow replacing an unambiguous unique trailing surname alias if present in the prompt text.
  //    - Skip blind ", featuring <Character>" insertion on close-up, medium close-up, extreme close-up,
  //      macro, insert, and detail shots.
  const activeCast = params.activeCast || [];
  if (activeCast.length > 0) {
    const referenceCastList = params.allCast && params.allCast.length > 0 ? params.allCast : activeCast;
    const castTrailingWordCounts = new Map<string, number>();
    for (const member of referenceCastList) {
      const tokens = (member.name || '')
        .trim()
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      if (tokens.length >= 1) {
        const lastWord = tokens[tokens.length - 1];
        castTrailingWordCounts.set(lastWord, (castTrailingWordCounts.get(lastWord) || 0) + 1);
      }
    }

    const locationSettingWords = new Set<string>(
      params.location
        ? [params.location.name, params.location.visualLock, params.location.exteriorLock, params.location.interiorLock]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 3)
        : []
    );

    const sortedAllCast = [...referenceCastList].sort(
      (a, b) => (b.name || '').trim().length - (a.name || '').trim().length
    );

    // Mask already-present exact names longest-first before checking unique surname aliases
    let maskedText = body;
    const exactMatchedIds = new Set<string>();
    for (const member of sortedAllCast) {
      const exactName = (member.name || '').trim();
      if (exactName.length < 2) continue;
      const exactRes = maskExactMatches(maskedText, exactName);
      if (exactRes.matched) {
        maskedText = exactRes.masked;
        exactMatchedIds.add(member.id);
      }
    }

    const missingCastNames: string[] = [];
    const seenMissingIds = new Set<string>();

    for (const member of activeCast) {
      const exactName = (member.name || '').trim();
      if (!exactName || exactName.length < 2) continue;
      if (exactMatchedIds.has(member.id) || seenMissingIds.has(member.id)) continue;

      // Double-check directly in current body in case another member didn't match by id
      if (new RegExp(`\\b${escapeRegExp(exactName)}\\b`, 'i').test(body)) {
        continue;
      }

      if (
        hasUniqueSurnameAlias(
          exactName,
          maskedText,
          castTrailingWordCounts,
          locationSettingWords
        )
      ) {
        const nameTokens = exactName
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(Boolean);
        const surname = nameTokens[nameTokens.length - 1];
        const aliasReplace = replaceStandaloneAliasOutsideExact(body, exactName, surname);
        if (aliasReplace.replaced) {
          body = aliasReplace.text;
          maskedText = maskExactMatches(maskedText, surname).masked;
          continue;
        }
      }

      if (!isTightCloseUp) {
        seenMissingIds.add(member.id);
        missingCastNames.push(exactName);
      }
    }

    if (missingCastNames.length > 0) {
      additions.push(`featuring ${joinNaturalNames(missingCastNames)}`);
    }
  }

  if (additions.length > 0) {
    const { mainBody, styleSuffix } = splitTrailingStyleSuffix(body, params.artStyle);
    let target = mainBody;
    let trailingPunct = '';
    const punctMatch = target.match(/([.!?]+)$/);
    if (punctMatch) {
      trailingPunct = punctMatch[1];
      target = target.slice(0, -trailingPunct.length).trimEnd();
    }
    target = target.replace(/[,;:\s]+$/, '');
    body = `${target}, ${additions.join(', ')}${trailingPunct}${styleSuffix}`;
  }

  body = body.replace(/\s{2,}/g, ' ').replace(/\s+([.,;!?])/g, '$1').trim();
  return `${body}${subtitleSuffix}${arSuffix}`;
}

