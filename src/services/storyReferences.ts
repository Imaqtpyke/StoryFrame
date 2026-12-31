import {
  Beat,
  Scene,
  StoryArchetype,
  StoryBible,
  StoryBibleCastAgeStage,
  StoryBibleCastMember,
} from '../types';
import { escapeRegExp } from './pipeline/lockSanitizers';

export interface BeatReferenceSummary {
  cast: string[];
  location?: string;
  props: string[];
  all: string[];
}

export interface SharedStoryCheckIssue {
  sceneIndex: number;
  beatIndex: number;
  code:
    | 'withheld_spoiler'
    | 'missing_named_entity'
    | 'prop_state_contradiction'
    | 'location_state_contradiction';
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
  for (const member of bible.cast || []) {
    if (seenCastIds.has(member.id)) continue;
    const name = (member.name || '').trim();
    if (name.length < 2) continue;
    if (new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i').test(promptText)) {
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
  for (const prop of bible.props || []) {
    const pname = (prop.name || '').trim();
    if (pname.length < 3 || seenProps.has(prop.id)) continue;
    const escapedFull = escapeRegExp(pname);
    const fullMatch = new RegExp(`\\b${escapedFull}\\b`, 'i').test(promptAndSpan);
    let partialMatch = false;
    if (!fullMatch) {
      const words = pname
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w));
      if (words.length >= 2) {
        const matched = words.filter((w) =>
          new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i').test(promptText)
        );
        partialMatch = matched.length >= 2;
      }
    }
    if (fullMatch || partialMatch) {
      seenProps.add(prop.id);
      props.push(pname);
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
